// scripts/ios-smoke.mjs
// 模拟器冒烟：启动已构建的 App，截图舞台，确认应用能起来并停在歌词舞台。
// 四项播放操作的正确性由 AppTests（XCUITest）负责，这里只证明“能启动、能看到舞台”。
// 用法：node scripts/ios-smoke.mjs --udid <UDID> --label iphone-portrait [--app <App.app>] [--out docs/handoff/ios-sim]
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);

function flag(name, fallback) {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : fallback;
}

const udid = flag('--udid');
const label = flag('--label', 'sim');
const outDir = resolve(ROOT, flag('--out', 'docs/handoff/ios-sim'));
if (!udid) {
    console.error('[error] 缺少 --udid <模拟器 UDID>');
    process.exit(1);
}
const bundleId = flag('--bundle-id', 'top.izuna.folia.ios');

function simctl(args, allowFail = false) {
    try {
        return execFileSync('xcrun', ['simctl', ...args], { encoding: 'utf8' });
    } catch (error) {
        const text = `${error.stdout ?? ''}${error.stderr ?? ''}`;
        if (allowFail && /already booted|has already been booted|found nothing to terminate/i.test(text)) return text;
        console.error(`[error] xcrun simctl ${args.join(' ')} 失败：\n${text || error.message}`);
        throw error;
    }
}

// xcodebuild -derivedDataPath <dir> 把产物放到 <dir>/Build/Products/<config>-iphonesimulator/
function findApp(derived) {
    const candidates = [
        resolve(derived, 'Build/Products/Debug-iphonesimulator/App.app'),
        resolve(derived, 'Debug-iphonesimulator/App.app'),
    ];
    for (const c of candidates) if (existsSync(c)) return c;
    return candidates[0];
}

function deviceState(target) {
    const json = JSON.parse(simctl(['list', 'devices', '-j']));
    for (const list of Object.values(json.devices ?? {})) {
        for (const d of list ?? []) if (d.udid === target) return d.state ?? 'unknown';
    }
    return 'unknown';
}

const appPath = flag('--app') ?? findApp(resolve(ROOT, flag('--derived', 'ios/App/build')));
if (!existsSync(appPath)) {
    console.error(`[error] 找不到已构建的 App：${appPath}\n先跑 xcodebuild -project ios/App/App.xcodeproj -scheme App -configuration Debug -sdk iphonesimulator -destination "platform=iOS Simulator,id=${udid}" build`);
    process.exit(1);
}

mkdirSync(outDir, { recursive: true });

console.log(`[sim] boot ${udid}`);
simctl(['boot', udid], true);
console.log(`[sim] install ${appPath}`);
simctl(['install', udid, appPath]);
console.log(`[sim] launch ${bundleId}`);
simctl(['terminate', udid, bundleId], true);
const launchOut = simctl(['launch', udid, bundleId]);
console.log(launchOut.trim());

// 等前端装载完（首屏 splash 淡出 + 测试曲歌词解析），再截图。
const settleMs = Number(flag('--settle', '8000'));
execFileSync('node', ['-e', `Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,${settleMs})`]);

const shot = resolve(outDir, `smoke-${label}.png`);
simctl(['io', udid, 'screenshot', shot]);

// 进程还在，说明启动后没有闪退（真正的播放断言由 AppTests 负责）。
const launchctlOut = simctl(['spawn', udid, 'launchctl', 'list'], true);
const processAlive = launchctlOut.includes(bundleId);

const report = {
    label,
    udid,
    bundleId,
    appPath,
    launchedAt: new Date().toISOString(),
    settleMs,
    screenshot: shot,
    deviceStatus: deviceState(udid),
    processAlive,
};
writeFileSync(resolve(outDir, `smoke-${label}.json`), JSON.stringify(report, null, 2), 'utf8');
console.log(`[ok] 截图：${shot}`);
console.log(`[ok] 设备状态 ${report.deviceStatus}，应用进程 ${processAlive ? '存活' : '已退出'}`);
if (!processAlive) {
    console.error('[error] 启动后应用进程不在，可能闪退');
    process.exit(1);
}
