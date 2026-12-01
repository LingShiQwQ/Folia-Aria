// scripts/ios-sim-list.mjs
// 记录 macOS 环境里可用的 iPhone / iPad 模拟器：名称、系统版本、UDID。
// 用法：node scripts/ios-sim-list.mjs [--out docs/handoff/m3-sim-devices.json]
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const outArg = flag('--out');

function flag(name) {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : undefined;
}

const listing = execFileSync('xcrun', ['simctl', 'list', 'devices', 'available'], { encoding: 'utf8' });

const devices = [];
let runtime = '';
for (const raw of listing.split(/\r?\n/)) {
    const header = raw.match(/^==\s+(.+?)\s*==$/);
    if (header) {
        runtime = header[1];
        continue;
    }
    const m = raw.match(/^\s+(.+?)\s+\(([0-9A-Fa-f-]{20,})\)\s+\(available(?:[^)]*)\)/);
    if (m) devices.push({ name: m[1].trim(), udid: m[2], runtime });
}

const iphones = devices.filter((d) => d.name.startsWith('iPhone'));
const ipads = devices.filter((d) => d.name.startsWith('iPad'));
if (iphones.length === 0 || ipads.length === 0) {
    console.error(`[error] 可用模拟器里没同时找到 iPhone 和 iPad（找到 ${devices.length} 台）`);
    console.error(listing);
    process.exit(1);
}

// 同一型号可能出现在多个系统版本里，取最新的运行时。
function pickLatest(list) {
    return list.reduce((best, d) => (best.runtime.localeCompare(d.runtime, undefined, { numeric: true }) >= 0 ? best : d));
}

const chosen = { iphone: pickLatest(iphones), ipad: pickLatest(ipads) };
const report = {
    generatedAt: new Date().toISOString(),
    xcodebuildVersion: execFileSync('xcodebuild', ['-version'], { encoding: 'utf8' }).trim(),
    runtimes: [...new Set(devices.map((d) => d.runtime))],
    availableCount: devices.length,
    chosen,
    available: devices,
};

const outPath = outArg ? resolve(outArg) : resolve(ROOT, 'docs/handoff/m3-sim-devices.json');
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, JSON.stringify(report, null, 2), 'utf8');
console.log(`[ok] 可用模拟器 ${devices.length} 台，系统：${report.runtimes.join(', ')}`);
console.log(`[ok] iPhone → ${chosen.iphone.name} (${chosen.iphone.runtime}) ${chosen.iphone.udid}`);
console.log(`[ok] iPad   → ${chosen.ipad.name} (${chosen.ipad.runtime}) ${chosen.ipad.udid}`);
console.log(`[ok] 写入 ${outPath}`);
console.log(`FOLIA_IPHONE_UDID=${chosen.iphone.udid}`);
console.log(`FOLIA_IPAD_UDID=${chosen.ipad.udid}`);
