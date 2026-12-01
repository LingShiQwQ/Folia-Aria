// scripts/ios-smoke.mjs
// 模拟器冒烟：启动已构建的 App，截图舞台，确认应用能起来并停在歌词舞台。
// 四项播放操作的正确性由 AppTests（XCUITest）负责，这里只证明“能启动、能看到舞台”。
// 失败时把设备日志与崩溃报告一起写进证据目录，避免只留下一句“进程不在”。
// 用法：node scripts/ios-smoke.mjs --udid <UDID> --label iphone-portrait [--app <App.app>] [--out docs/handoff/ios-sim]
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';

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

function sleep(ms) {
    execFileSync('node', ['-e', `Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,${ms})`]);
}

/// simctl boot 只是发起开机；真机壳层（launchd）就绪前要等，否则 launch 会打空。
function waitUntil(description, probe, timeoutMs, stepMs = 3000) {
    const deadline = Date.now() + timeoutMs;
    let last = '';
    while (Date.now() < deadline) {
        last = probe();
        if (last === 'ok') {
            console.log(`[wait] ${description}：就绪`);
            return true;
        }
        sleep(stepMs);
    }
    console.error(`[error] ${description} 超时（${timeoutMs / 1000}s），最后状态：${last || '无输出'}`);
    return false;
}

function processList(target) {
    return simctl(['spawn', target, 'launchctl', 'list'], true);
}

const appPath = flag('--app') ?? findApp(resolve(ROOT, flag('--derived', 'ios/App/build')));
if (!existsSync(appPath)) {
    console.error(`[error] 找不到已构建的 App：${appPath}\n先跑 xcodebuild -project ios/App/App.xcodeproj -scheme App -configuration Debug -sdk iphonesimulator -destination "platform=iOS Simulator,id=${udid}" build`);
    process.exit(1);
}

mkdirSync(outDir, { recursive: true });

const report = {
    label,
    udid,
    bundleId,
    appPath,
    launchedAt: new Date().toISOString(),
    settleMs: Number(flag('--settle', '8000')),
    bootWaitMs: Number(flag('--boot-wait', '120000')),
    steps: [],
};

function note(step, value) {
    report.steps.push({ step, value });
    console.log(`[smoke] ${step}: ${value}`);
}

// 崩溃现场：设备日志 + DiagnosticReports，失败时一并落盘。
function captureCrashContext(reason) {
    const logFile = resolve(outDir, `crash-context-${label}.txt`);
    try {
        const log = execFileSync('xcrun', ['simctl', 'spawn', udid, 'log', 'show', '--style', 'compact', '--last', '4m',
            '--predicate', `process == "App" or process == "${bundleId}"`], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
        writeFileSync(logFile, `原因: ${reason}\n\n${log}`, 'utf8');
        note('设备日志', `${logFile}（${log.split('\n').length} 行）`);
    } catch (error) {
        note('设备日志', `抓取失败: ${error.message.slice(0, 200)}`);
    }
    const reportsDir = resolve(homedir(), 'Library/Developer/CoreSimulator/Devices', udid, 'data/Library/Logs/DiagnosticReports');
    if (existsSync(reportsDir)) {
        const names = readdirSync(reportsDir).filter((n) => n.endsWith('.ips') || n.endsWith('.crash'));
        for (const name of names.slice(0, 5)) {
            const dest = resolve(outDir, `crash-report-${label}-${name}`);
            try {
                copyFileSync(resolve(reportsDir, name), dest);
                const text = readFileSync(dest, 'utf8');
                const reasonLine = text.split('\n').find((l) => /Exception Type|Termination|Exception Codes/.test(l)) ?? '';
                note('崩溃报告', `${name} ${reasonLine.slice(0, 200)}`);
            } catch (error) {
                note('崩溃报告', `${name} 读取失败: ${error.message.slice(0, 160)}`);
            }
        }
        if (!names.length) note('崩溃报告', '没有 .ips/.crash 文件');
    } else {
        note('崩溃报告', '目录不存在（可能没崩溃）');
    }
}

let failed = null;
try {
    console.log(`[sim] boot ${udid}`);
    simctl(['boot', udid], true);
    if (!waitUntil(`设备 ${udid} 进入 Booted`, () => (deviceState(udid) === 'Booted' ? 'ok' : deviceState(udid)), report.bootWaitMs)) {
        throw new Error(`设备没进入 Booted，最后状态 ${deviceState(udid)}`);
    }
    if (!waitUntil('模拟器壳层就绪（launchctl 有输出）', () => (processList(udid).trim() ? 'ok' : '无输出'), report.bootWaitMs)) {
        throw new Error('模拟器 launchd 一直没输出，界面还停在开机动画');
    }
    note('设备状态', deviceState(udid));

    console.log(`[sim] install ${appPath}`);
    simctl(['install', udid, appPath]);
    note('安装', appPath);

    simctl(['terminate', udid, bundleId], true);
    const launchOut = simctl(['launch', udid, bundleId]);
    note('launch', launchOut.trim() || 'ok');

    // 等前端装载完（首屏 splash 淡出 + 测试曲歌词解析），再截图。
    sleep(report.settleMs);
    const shot = resolve(outDir, `smoke-${label}.png`);
    simctl(['io', udid, 'screenshot', shot]);
    report.screenshot = shot;
    note('截图', shot);

    // 进程还在，说明启动后没有闪退（真正的播放断言由 AppTests 负责）。
    let alive = false;
    for (let i = 0; i < 5 && !alive; i += 1) {
        alive = processList(udid).includes(bundleId);
        if (!alive) sleep(2000);
    }
    report.processAlive = alive;
    note('应用进程', alive ? '存活' : '已退出');
    if (!alive) throw new Error(`启动后应用进程不在（等待 10 秒后 launchctl list 里没有 ${bundleId}）`);
} catch (error) {
    failed = error.message;
    captureCrashContext(failed);
    try {
        const shot = resolve(outDir, `smoke-fail-${label}.png`);
        simctl(['io', udid, 'screenshot', shot]);
        report.screenshot = shot;
        note('失败截图', shot);
    } catch {
        /* 截图失败不改变结论 */
    }
} finally {
    report.deviceStatus = deviceState(udid);
    report.finishedAt = new Date().toISOString();
    if (failed) report.error = failed;
    const reportPath = resolve(outDir, `smoke-${label}.json`);
    writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');
    console.log(`[ok] 冒烟报告：${reportPath}`);
}

if (failed) {
    console.error(`[error] 冒烟失败：${failed}`);
    process.exit(1);
}
