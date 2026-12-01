// 第三步：把上游 Web 打成可复现的 iOS 包内资产。
// 流程：核对锁定提交 → 拷测试素材 → 写调试台并给 src/index.tsx 打开关 → 上游构建
// → 去掉 service worker 注册 → 拷进 app/web → cap sync ios。
// 用法: node scripts/build-web.mjs [--no-sync]
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REF = process.env.FOLIA_WEB_REF || 'D:\\Data\\Projects\\folia-web-reference';
const PINNED_SHA = 'a82d000d077e4731427bff895db5dc6b3c3c8c7b';
const HARNESS_MARKER = 'folia-ios-debug-harness';
const DIST = path.join(REF, 'dist');
const OUT = path.join(REPO, 'app', 'web');
const noSync = process.argv.includes('--no-sync');

// 沙箱里 harness 注入的 GIT_CONFIG_COUNT 没有配套 KEY，git 会报
// "missing config key GIT_CONFIG_KEY_0"，给子进程清掉。
function cleanEnv(extra = {}) {
    const env = { ...process.env, ...extra };
    delete env.GIT_CONFIG_COUNT;
    for (const key of Object.keys(env)) {
        if (key.startsWith('GIT_CONFIG_VALUE_') || key.startsWith('GIT_CONFIG_KEY_')) delete env[key];
    }
    return env;
}

function git(args) {
    return execFileSync('git', args, { cwd: REF, env: cleanEnv(), encoding: 'utf8' }).trim();
}

function step(msg) {
    console.log(`\n[build-web] ${msg}`);
}

if (!fs.existsSync(REF)) throw new Error(`找不到上游检出 ${REF}`);

step('1/6 核对锁定提交');
const head = git(['rev-parse', 'HEAD']);
if (head !== PINNED_SHA) throw new Error(`上游检出 HEAD=${head}，与锁定的 ${PINNED_SHA} 不一致`);
console.log(`  HEAD ${head} ✓`);

step('2/6 写入测试素材与调试台');
const publicDebug = path.join(REF, 'public', 'debug');
fs.mkdirSync(publicDebug, { recursive: true });
for (const file of ['m2-sync.wav', 'm2-sync.lrc']) {
    const src = path.join(REPO, 'test', 'fixtures', 'm2', file);
    if (!fs.existsSync(src)) throw new Error(`缺少测试素材 ${src}（先跑 node test/fixtures/make-m2-fixture.mjs）`);
    fs.copyFileSync(src, path.join(publicDebug, file));
}
const srcDebug = path.join(REF, 'src', 'debug');
fs.mkdirSync(srcDebug, { recursive: true });
fs.copyFileSync(path.join(REPO, 'overlay', 'foliaIosHarness.tsx'), path.join(srcDebug, 'foliaIosHarness.tsx'));
const entryPath = path.join(REF, 'src', 'index.tsx');
let entry = fs.readFileSync(entryPath, 'utf8');
// 重写时先摘掉旧的补丁块，保证补丁内容总是最新的。
const begin = entry.indexOf(`// ${HARNESS_MARKER}:begin`);
const endMark = entry.indexOf(`// ${HARNESS_MARKER}:end`);
if (begin >= 0 && endMark > begin) entry = entry.slice(0, begin) + entry.slice(endMark + `// ${HARNESS_MARKER}:end`.length);
const patch = `\n// ${HARNESS_MARKER}:begin 第三步验收调试台，只在 VITE_FOLIA_FIXTURE=1 时装载。\nif (import.meta.env.VITE_FOLIA_FIXTURE === '1') {\n    // 首启会弹版本更新、播放入口选择、凝彩引导，都会挡住舞台：在 bootstrap 求值前标记为已看过。\n    localStorage.setItem('folia_last_seen_guide_version', '0.8.2');\n    localStorage.setItem('folia_last_seen_ponder_onboarding_version', '0.8.2');\n    localStorage.setItem('playback_entry_view_chosen', 'true');\n    localStorage.setItem('playback_entry_view', 'player');\n    localStorage.setItem('library_suite_prompt_seen', 'true');\n    localStorage.setItem('folia_local_folder_access_checked', 'true');\n    localStorage.setItem('visualizer_mode', 'classic');\n    void import('./debug/foliaIosHarness').then((m) => m.installFoliaDebugHarness());\n}\n// ${HARNESS_MARKER}:end\n`;
fs.writeFileSync(entryPath, entry + patch, 'utf8');
console.log(`  public/debug/{m2-sync.wav,m2-sync.lrc} + src/debug/foliaIosHarness.tsx ✓`);

// WKWebView 里 fetch('/debug/...') 返回 HTTP 0（包内静态资源走自定义 scheme，不是 http），
// 所以测试曲和歌词直接编进 bundle：生成 src/debug/fixtureData.ts。
const fixtureLrc = fs.readFileSync(path.join(REPO, 'test', 'fixtures', 'm2', 'm2-sync.lrc'), 'utf8');
const fixtureWavB64 = fs.readFileSync(path.join(REPO, 'test', 'fixtures', 'm2', 'm2-sync.wav')).toString('base64');
fs.writeFileSync(
    path.join(REF, 'src', 'debug', 'fixtureData.ts'),
    '// 由 Folia-iOS/scripts/build-web.mjs 生成，勿手改。\n'
    + `export const LRC_TEXT = ${JSON.stringify(fixtureLrc)};\n`
    + `export const WAV_BASE64 = ${JSON.stringify(fixtureWavB64)};\n`,
    'utf8',
);
console.log(`  src/debug/fixtureData.ts ✓（wav base64 ${fixtureWavB64.length} 字符）`);

// Windows 下 .cmd 垫片必须经 shell 启动，否则 spawnSync 报 EINVAL；macOS/Linux 没有 .cmd。
const IS_WIN = process.platform === 'win32';
const NPM = IS_WIN ? 'npm.cmd' : 'npm';
const NPX = IS_WIN ? 'npx.cmd' : 'npx';
function run(cmd, args, opts = {}) {
    return execFileSync(cmd, args, { shell: IS_WIN, ...opts });
}

step('3/6 类型检查');
{
    let out = '';
    let code = 0;
    try {
        out = run(NPX, ['tsc', '--noEmit', '-p', 'tsconfig.json'], {
            cwd: REF,
            env: cleanEnv({ VITE_FOLIA_FIXTURE: '1' }),
            encoding: 'utf8',
            maxBuffer: 64 * 1024 * 1024,
        });
    } catch (error) {
        out = `${error.stdout ?? ''}${error.stderr ?? ''}`;
        code = error.status ?? 1;
    }
    const lines = out.split('\n').filter(Boolean);
    const mine = lines.filter((l) => l.includes('foliaIosHarness'));
    console.log(`  tsc 退出码 ${code}，共 ${lines.length} 行输出；调试台相关 ${mine.length} 行`);
    for (const l of mine.slice(0, 20)) console.log(`    ${l}`);
    if (code !== 0 && mine.length === 0) console.log('    （基线本身有报错，与调试台无关，前 5 行：）');
    if (code !== 0 && mine.length === 0) for (const l of lines.slice(0, 5)) console.log(`    ${l}`);
}

step('4/6 构建（ELECTRON=true 让 base 变相对路径）');
run(NPM, ['run', 'build'], {
    cwd: REF,
    env: cleanEnv({ ELECTRON: 'true', VITE_FOLIA_FIXTURE: '1' }),
    stdio: 'inherit',
    maxBuffer: 64 * 1024 * 1024,
});

step('5/6 清理产物并拷进 app/web');
const indexHtml = path.join(DIST, 'index.html');
let html = fs.readFileSync(indexHtml, 'utf8');
const swTag = html.match(/<script id="vite-plugin-pwa:register-sw"[^>]*><\/script>/);
if (swTag) {
    html = html.replace(swTag[0], '');
    fs.writeFileSync(indexHtml, html, 'utf8');
    console.log('  已去掉 registerSW 注册（包内资产不需要 service worker）');
}
if (!html.includes('src="/debug/m2-sync') && !fs.existsSync(path.join(DIST, 'debug', 'm2-sync.wav'))) {
    throw new Error('dist 里没有 debug/m2-sync.wav，测试素材没进包');
}
fs.rmSync(OUT, { recursive: true, force: true });
fs.cpSync(DIST, OUT, { recursive: true });
const fileCount = countFiles(OUT);
const bytes = countBytes(OUT);
console.log(`  app/web: ${fileCount} 个文件, ${(bytes / 1048576).toFixed(1)} MB`);

const report = {
    builtAt: new Date().toISOString(),
    upstreamSha: PINNED_SHA,
    upstreamDirty: git(['status', '--porcelain']).split('\n').filter(Boolean).map((l) => l.slice(0, 60)),
    env: { ELECTRON: 'true', VITE_FOLIA_FIXTURE: '1' },
    webFiles: fileCount,
    webBytes: bytes,
    entry: 'index.html',
    fixture: ['debug/m2-sync.wav', 'debug/m2-sync.lrc'],
    serviceWorkerRemoved: Boolean(swTag),
};
fs.mkdirSync(path.join(REPO, 'docs', 'handoff'), { recursive: true });
fs.writeFileSync(path.join(REPO, 'docs', 'handoff', 'm3-web-build.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');

step('6/6 cap sync ios');
if (noSync) {
    console.log('  跳过（--no-sync）');
} else {
    run(NPX, ['cap', 'sync', 'ios'], { cwd: REPO, env: cleanEnv(), stdio: 'inherit' });
}

console.log('\n[build-web] 完成');

function countFiles(dir) {
    let n = 0;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        n += ent.isDirectory() ? countFiles(path.join(dir, ent.name)) : 1;
    }
    return n;
}

function countBytes(dir) {
    let n = 0;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, ent.name);
        n += ent.isDirectory() ? countBytes(p) : fs.statSync(p).size;
    }
    return n;
}
