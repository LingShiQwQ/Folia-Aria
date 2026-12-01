// scripts/ios-sim-list.mjs
// 记录 macOS 环境里可用的 iPhone / iPad 模拟器：名称、系统版本、UDID。
// 用 `simctl list ... -j` 的 JSON，不解析文本（Xcode 的文本标题在不同版本里是
// "== iOS 17.5 ==" 或 "-- iOS 18.5 --"，设备行也不一定带 "available" 字样）。
// 用法：node scripts/ios-sim-list.mjs [--out docs/handoff/m3-sim-devices.json] [--kind iphone|ipad]
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const outArg = flag('--out');
const kindArg = flag('--kind');

function flag(name) {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : undefined;
}

function simctlJson(args) {
    return JSON.parse(execFileSync('xcrun', ['simctl', 'list', ...args, '--json'], { encoding: 'utf8' }));
}

const devicesJson = simctlJson(['devices', 'available']);
const runtimesJson = simctlJson(['runtimes']);
const runtimeName = new Map();
for (const rt of runtimesJson.runtimes ?? []) {
    runtimeName.set(rt.identifier, rt.name ?? rt.identifier);
}

// 运行时 id 形如 com.apple.CoreSimulator.SimRuntime.iOS-26-2，拿版本号排序。
function runtimeVersion(id) {
    const m = String(id).match(/\.SimRuntime\.[A-Za-z]+-([\d._-]+)/);
    if (!m) return [0, 0, 0];
    return m[1].split(/[-_.]/).map((n) => Number(n) || 0);
}
function versionKey(v) {
    return v.map((n) => String(n).padStart(6, '0')).join('.');
}

const devices = [];
for (const [runtimeId, list] of Object.entries(devicesJson.devices ?? {})) {
    if (!runtimeId.includes('SimRuntime.iOS-')) continue;
    for (const d of list ?? []) {
        if (d.isAvailable === false) continue;
        devices.push({
            name: d.name,
            udid: d.udid,
            runtime: runtimeName.get(runtimeId) ?? runtimeId,
            runtimeId,
            state: d.state ?? 'Unknown',
            version: runtimeVersion(runtimeId),
        });
    }
}

const iphones = devices.filter((d) => d.name.startsWith('iPhone'));
const ipads = devices.filter((d) => d.name.startsWith('iPad'));
if (iphones.length === 0 || ipads.length === 0) {
    console.error(`[error] 可用 iOS 模拟器里没同时找到 iPhone 和 iPad（iPhone ${iphones.length} 台，iPad ${ipads.length} 台）`);
    console.error(`运行时：${[...new Set(devices.map((d) => d.runtime))].join(', ') || '无'}`);
    process.exit(1);
}

// 先取最新运行时，同运行时里偏好大一点的机型（截图更好读），否则取第一台。
function pick(list, preferred) {
    const sorted = [...list].sort((a, b) => versionKey(b.version).localeCompare(versionKey(a.version)));
    const newestKey = versionKey(sorted[0].version);
    const sameRuntime = sorted.filter((d) => versionKey(d.version) === newestKey);
    const wanted = sameRuntime.find((d) => d.name.includes(preferred));
    const picked = wanted ?? sameRuntime[0];
    return { name: picked.name, udid: picked.udid, runtime: picked.runtime, runtimeId: picked.runtimeId, state: picked.state };
}

const chosen = { iphone: pick(iphones, 'Pro'), ipad: pick(ipads, 'Pro') };
const report = {
    generatedAt: new Date().toISOString(),
    xcodebuildVersion: execFileSync('xcodebuild', ['-version'], { encoding: 'utf8' }).trim(),
    macosVersion: execFileSync('sw_vers', ['-productVersion'], { encoding: 'utf8' }).trim(),
    runtimes: [...new Set(devices.map((d) => d.runtime))].sort((a, b) => versionKey(runtimeVersion(b)).localeCompare(versionKey(runtimeVersion(a)))),
    availableCount: devices.length,
    chosen,
    available: devices.map((d) => ({ name: d.name, udid: d.udid, runtime: d.runtime, state: d.state })),
};

const outPath = outArg ? resolve(outArg) : resolve(ROOT, 'docs/handoff/m3-sim-devices.json');
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, JSON.stringify(report, null, 2), 'utf8');
console.log(`[ok] 可用 iOS 模拟器 ${devices.length} 台，运行时：${report.runtimes.join(', ')}`);
console.log(`[ok] iPhone → ${chosen.iphone.name} (${chosen.iphone.runtime}) ${chosen.iphone.udid}`);
console.log(`[ok] iPad   → ${chosen.ipad.name} (${chosen.ipad.runtime}) ${chosen.ipad.udid}`);
console.log(`[ok] 写入 ${outPath}`);
console.log(`FOLIA_IPHONE_UDID=${chosen.iphone.udid}`);
console.log(`FOLIA_IPAD_UDID=${chosen.ipad.udid}`);
if (kindArg) {
    const c = kindArg === 'ipad' ? chosen.ipad : chosen.iphone;
    console.log(`FOLIA_PICK_UDID=${c.udid}`);
    console.log(`FOLIA_PICK_NAME=${c.name}`);
}
