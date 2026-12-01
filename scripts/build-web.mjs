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
const AUDIO_MARKER = 'folia-ios-audio';
const DIST = path.join(REF, 'dist');
const OUT = path.join(REPO, 'app', 'web');
const noSync = process.argv.includes('--no-sync');
const fixtureMode = process.env.VITE_FOLIA_FIXTURE ?? '1';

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
function stripMarkerBlock(content, marker) {
    let out = content;
    for (;;) {
        const at = out.indexOf(`// ${marker}:begin`);
        if (at < 0) return out;
        const endText = `// ${marker}:end`;
        const end = out.indexOf(endText, at);
        if (end < 0) throw new Error(`${marker}:begin 没有配对的 :end`);
        out = out.slice(0, at) + out.slice(end + endText.length + 1);
    }
}
entry = stripMarkerBlock(entry, HARNESS_MARKER);
entry = stripMarkerBlock(entry, AUDIO_MARKER);
const patch = `\n// ${HARNESS_MARKER}:begin 第三步验收调试台，只在 VITE_FOLIA_FIXTURE=1 时装载。\nif (import.meta.env.VITE_FOLIA_FIXTURE === '1') {\n    // 首启会弹版本更新、播放入口选择、凝彩引导，都会挡住舞台：在 bootstrap 求值前标记为已看过。\n    localStorage.setItem('folia_last_seen_guide_version', '0.8.2');\n    localStorage.setItem('folia_last_seen_ponder_onboarding_version', '0.8.2');\n    localStorage.setItem('playback_entry_view_chosen', 'true');\n    localStorage.setItem('playback_entry_view', 'player');\n    localStorage.setItem('library_suite_prompt_seen', 'true');\n    localStorage.setItem('folia_local_folder_access_checked', 'true');\n    localStorage.setItem('visualizer_mode', 'classic');\n    void import('./debug/foliaIosHarness').then((m) => m.installFoliaDebugHarness());\n}\n// ${HARNESS_MARKER}:end\n` + `\n// ${AUDIO_MARKER}:begin iOS 系统音频桥：检测到原生插件才装载，浏览器里零影响。\nif ((window as unknown as { Capacitor?: { Plugins?: Record<string, unknown> } }).Capacitor?.Plugins?.FoliaAudio) {\n    void import('./services/iosAudioBridge').then((m) => m.installIosAudioBridge());\n}\n// ${AUDIO_MARKER}:end\n`;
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

// 第四步：iOS 原生分支。把 overlay/iosLocalMusic.ts 放进上游 src/services/，
// 再给 types.ts 和 localMusicService.ts 打上标记化的补丁块（可重复运行：每次先摘掉旧的
// folia-ios-native 块再插入，所以改这里的补丁内容不会被上一次构建污染）。
step('2b/6 写入 iOS 原生分支补丁');
fs.copyFileSync(path.join(REPO, 'overlay', 'iosLocalMusic.ts'), path.join(REF, 'src', 'services', 'iosLocalMusic.ts'));
fs.copyFileSync(path.join(REPO, 'overlay', 'iosAudioBridge.ts'), path.join(REF, 'src', 'services', 'iosAudioBridge.ts'));
const IOS_MARKER = 'folia-ios-native';

function stripIosBlocks(content) {
    let out = content;
    for (;;) {
        const begin = out.indexOf(`// ${IOS_MARKER}:begin`);
        if (begin < 0) return out;
        const endText = `// ${IOS_MARKER}:end`;
        const end = out.indexOf(endText, begin);
        if (end < 0) throw new Error(`${IOS_MARKER}:begin 没有配对的 :end`);
        out = out.slice(0, begin) + out.slice(end + endText.length + 1);
    }
}

// edits: [{ anchor: 唯一整行, addition: 多行文本（自带 begin/end 标记）, position: 'after'|'before' }]
function applyIosEdits(relFile, edits) {
    const file = path.join(REF, relFile);
    if (!fs.existsSync(file)) throw new Error(`找不到 ${file}`);
    const original = fs.readFileSync(file, 'utf8');
    let lines = stripIosBlocks(original).split('\n');
    const report = [];
    for (const edit of edits) {
        const hits = lines.map((l, i) => (l.trimEnd() === edit.anchor.trimEnd() ? i : -1)).filter((i) => i >= 0);
        if (hits.length !== 1) {
            throw new Error(`${relFile} 里锚点命中 ${hits.length} 次（需要恰好 1 次）: ${JSON.stringify(edit.anchor.slice(0, 80))}`);
        }
        const at = edit.position === 'before' ? hits[0] : hits[0] + 1;
        lines = [...lines.slice(0, at), ...edit.addition, ...lines.slice(at)];
        report.push(`  ${relFile} :${hits[0] + 1} ${edit.position === 'before' ? '之前' : '之后'} ← ${edit.addition[1] ?? edit.addition[0]}`);
    }
    fs.writeFileSync(file, lines.join('\n'), 'utf8');
    for (const line of report) console.log(line);
}

const TYPES_EDITS = [
    {
        anchor: '  folderName?: string; // Name of the folder if imported via folder import',
        position: 'after',
        addition: [
            '  // folia-ios-native:begin iOS 沙盒引用（不是 URL：URL 不跨启动稳定）',
            '  nativeAudioRef?: string; // Documents/FoliaLibrary 里的音频文件名',
            '  nativeLyricRef?: string; // 同一目录里的歌词文件名',
            '  // folia-ios-native:end',
        ],
    },
];

const SERVICE_EDITS = [
    {
        anchor: "import { LocalSong, LyricData, LocalLibrarySnapshot, LocalLibrarySnapshotFile, LocalLibrarySnapshotNode, type SongResult } from '../types';",
        position: 'after',
        addition: [
            '// folia-ios-native:begin iOS 本地导入依赖',
            "import { isIosNativeRuntime, pickNativeAudio, importNativeFixture, buildNativeSong, nativeLyricText, nativeAudioUrlForRef, nativeFileForRef, removeNativeTrack, noteNativeStep } from './iosLocalMusic';",
            "import { putLocalSongs, readLocalSong, readLocalSongs } from './repositories/localSongRepository';",
            '// folia-ios-native:end',
        ],
    },
    {
        anchor: 'export async function importFolder(expectedRootName?: string): Promise<LocalSong[]> {',
        position: 'before',
        addition: [
            '// folia-ios-native:begin iOS 导入与取回（系统文件选择器 + 沙盒副本 + Blob URL 喂 <audio>）',
            '/** 把原生选择器（或构建产物里的测试曲）复制进来的曲目写成 LocalSong 并存库。 */',
            'export async function importIosNativeLibrary(source: \'picker\' | \'fixture\' = \'picker\', report?: (message: string) => void): Promise<LocalSong[]> {',
            '    const result = source === \'fixture\' ? await importNativeFixture() : await pickNativeAudio();',
            '    if (result.cancelled) {',
            '        noteNativeStep(`${source}:用户在文件选择器里取消了`);',
            '        return [];',
            '    }',
            '    if (result.tracks.length === 0) {',
            '        report?.(result.failures[0]?.error || "请选择音频文件，歌词可以和音频一起导入。");',
            '        noteNativeStep(`${source}:没拿到可导入的音频`);',
            '        return [];',
            '    }',
            '    const existing = await readLocalSongs();',
            '    const known = new Set(existing.map((song) => song.nativeAudioRef).filter(Boolean));',
            '    const songs: LocalSong[] = [];',
            '    for (const track of result.tracks) {',
            '        if (known.has(track.ref)) {',
            '            noteNativeStep(`${source}:跳过已导入的 ${track.fileName}`);',
            '            continue;',
            '        }',
            '        const song = buildNativeSong(track, extractMetadataFromFilename(track.fileName));',
            '        if (track.lyricRef) {',
            '            const lyric = await nativeLyricText(track.lyricRef);',
            '            if (lyric) {',
            '                song.hasLocalLyrics = true;',
            '                song.localLyricsContent = lyric;',
            '                song.localLyricsOrigin = \'sidecar\';',
            '                noteNativeStep(`${source}:歌词 ${track.fileName} ${lyric.length} 字符`);',
            '            }',
            '        }',
            '        songs.push(song);',
            '    }',
            '    if (songs.length > 0) {',
            '        await putLocalSongs(songs);',
            '        notifyLocalMusicUpdated();',
            '    }',
            '    noteNativeStep(`${source}:入库 ${songs.length} 首`);',
            '    report?.((songs.length ? `已导入 ${songs.length} 首` : "所选歌曲已在曲库中") + (result.failures.length ? `；${result.failures.length} 个文件失败：${result.failures[0].error}` : ""));',
            '    return songs;',
            '}',
            '',
            'async function iosAudioUrlForSong(song: LocalSong): Promise<string | null> {',
            '    if (!song.nativeAudioRef) return null;',
            '    return nativeAudioUrlForRef(song.nativeAudioRef, song.mimeType);',
            '}',
            '',
            'async function iosFileForSong(song: LocalSong): Promise<File | null> {',
            '    if (!song.nativeAudioRef) return null;',
            '    return nativeFileForRef(song.nativeAudioRef, song.fileName, song.mimeType);',
            '}',
            '// folia-ios-native:end',
            '',
        ],
    },
    {
        anchor: 'export async function importFolder(expectedRootName?: string): Promise<LocalSong[]> {',
        position: 'after',
        addition: [
            '    // folia-ios-native:begin iOS 没有 File System Access API，直接走系统文件选择器',
            '    if (isIosNativeRuntime()) {',
            '        return runLocalFolderMutation(() => importIosNativeLibrary(\'picker\'));',
            '    }',
            '    // folia-ios-native:end',
        ],
    },
    {
        anchor: 'export async function getAudioFromLocalSong(song: LocalSong): Promise<string | null> {',
        position: 'after',
        addition: [
            '    // folia-ios-native:begin 原生曲目：沙盒字节 → Blob URL（浏览器分支不变）',
            '    if (song.nativeAudioRef) {',
            '        const url = await iosAudioUrlForSong(song);',
            '        if (url) return url;',
            '    }',
            '    // folia-ios-native:end',
        ],
    },
    {
        anchor: 'export async function getFileFromLocalSong(song: LocalSong): Promise<File | null> {',
        position: 'after',
        addition: [
            '    // folia-ios-native:begin 封面/内嵌歌词扫描需要 File，也从沙盒读',
            '    if (song.nativeAudioRef) {',
            '        return await iosFileForSong(song);',
            '    }',
            '    // folia-ios-native:end',
        ],
    },
    {
        anchor: 'export async function getLocalSongArrayBuffer(song: LocalSong): Promise<ArrayBuffer | null> {',
        position: 'after',
        addition: [
            '    // folia-ios-native:begin 同上，ArrayBuffer 版',
            '    if (song.nativeAudioRef) {',
            '        const file = await iosFileForSong(song);',
            '        if (file) return await file.arrayBuffer();',
            '    }',
            '    // folia-ios-native:end',
        ],
    },
    {
        anchor: 'export async function querySavedHandlePermission(handle: FileSystemDirectoryHandle, rootFolderName?: string): Promise<PermissionState | \'dead\'> {',
        position: 'after',
        addition: [
            '    // folia-ios-native:begin iOS 没有句柄权限可问，沙盒副本永远可读',
            '    if (isIosNativeRuntime()) return \'granted\';',
            '    // folia-ios-native:end',
        ],
    },
    {
        anchor: 'export async function probeLocalRootAccess(): Promise<Array<{ rootFolderName: string; songCount: number; access: LocalRootAccess }>> {',
        position: 'after',
        addition: [
            '    // folia-ios-native:begin iOS 不保存目录句柄，没有根目录可探',
            '    if (isIosNativeRuntime()) return [];',
            '    // folia-ios-native:end',
        ],
    },
    {
        anchor: 'export async function resyncFolder(folderName: string, options: LocalFolderRescanOptions = {}): Promise<LocalSong[] | null> {',
        position: 'after',
        addition: [
            '    // folia-ios-native:begin iOS 的沙盒副本不是某个目录的镜像，重扫没有意义',
            '    if (isIosNativeRuntime()) return null;',
            '    // folia-ios-native:end',
        ],
    },
    {
        anchor: 'export async function reauthorizeLocalRoot(rootFolderName: string): Promise<LocalRootReauthorizeResult> {',
        position: 'after',
        addition: [
            '    // folia-ios-native:begin iOS 没有目录句柄要重新授权，按「用户取消」返回最安全（不会误删曲目）',
            '    if (isIosNativeRuntime()) return \'cancelled\';',
            '    // folia-ios-native:end',
        ],
    },
    {
        anchor: 'export async function deleteLocalSong(id: string): Promise<void> {',
        position: 'after',
        addition: [
            '    // folia-ios-native:begin 删掉沙盒里的副本，别留孤儿文件',
            '    if (isIosNativeRuntime()) {',
            '        const song = await readLocalSong(id);',
            '        if (song?.nativeAudioRef) await removeNativeTrack(song.nativeAudioRef);',
            '    }',
            '    // folia-ios-native:end',
        ],
    },
    {
        anchor: 'export async function deleteSongsByIds(songIds: string[]): Promise<void> {',
        position: 'after',
        addition: [
            '    // folia-ios-native:begin 批量删除同样清掉沙盒副本',
            '    if (isIosNativeRuntime()) {',
            '        for (const id of songIds) {',
            '            const song = await readLocalSong(id);',
            '            if (song?.nativeAudioRef) await removeNativeTrack(song.nativeAudioRef);',
            '        }',
            '    }',
            '    // folia-ios-native:end',
        ],
    },
];

applyIosEdits('src/types.ts', TYPES_EDITS);
applyIosEdits('src/services/localMusicService.ts', SERVICE_EDITS);

for (const name of ['IosMusic.tsx', 'iosMusic.css']) {
    fs.copyFileSync(path.join(REPO, 'overlay', name), path.join(REF, 'src', name));
}
function replaceMobileAnchor(file, before, after) {
    const target = path.join(REF, file);
    const source = fs.readFileSync(target, 'utf8').replace(/\r\n/g, '\n');
    if (source.includes(after)) return;
    if (source.split(before).length !== 2) throw new Error(`移动界面锚点不唯一: ${file}: ${before}`);
    fs.writeFileSync(target, source.replace(before, () => after));
}
replaceMobileAnchor('src/services/localLibraryAvailability.ts', '  if (window.electron)',
    '  if ((window as Window & { Capacitor?: { Plugins?: { FoliaLocal?: { pickAudio?: unknown } } } }).Capacitor?.Plugins?.FoliaLocal?.pickAudio) return { supported: true, reason: null };\n  if (window.electron)');
replaceMobileAnchor('src/App.tsx', 'export default function App() {', `import IosMusic from './IosMusic';
export default function App() {
    const mobileDevice = import.meta.env.VITE_FOLIA_FIXTURE !== '1' && (window as Window & { Capacitor?: { getPlatform?: () => string } }).Capacitor?.getPlatform?.() === 'ios';
    const [fullInterface, setFullInterface] = useState(false);`);
replaceMobileAnchor('src/App.tsx', '            <WallToolsDockHost host={wallToolsHost}>', `            {mobileDevice && !fullInterface ? (
                <IosMusic songs={localSongs} song={displaySong} playing={displayPlayerState === PlayerState.PLAYING}
                    stage={currentView === 'player' && !!displaySong} duration={displayDuration}
                    refresh={loadLocalSongs} play={async song => {
                        await onPlayLocalSong(song, localSongs, { shouldNavigateToPlayer: false });
                        const active = usePlaybackStore.getState().currentSong;
                        if (isLocalPlaybackSong(active) && active.localRef.songId === song.id) navigateToPlayer();
                        else if (!active || !isLocalPlaybackSong(active)) throw new Error('未能打开这首歌，请确认文件可读。');
                    }} openLibrary={navigateToHome} openStage={navigateToPlayer} openFull={() => setFullInterface(true)}
                    toggle={togglePlay} previous={() => { void handlePrevTrack(); }} next={() => { void handleNextTrack(); }} seek={seekMainAudio}>
                    <SceneHost {...visualizerRendererModel} songThemePair={songThemePair} animateStyleSwitch />
                </IosMusic>
            ) : <>
            {mobileDevice && <button className="ios-return" onClick={() => { setFullInterface(false); navigateToHome(); }}>返回曲库</button>}
            <WallToolsDockHost host={wallToolsHost}>`);
replaceMobileAnchor('src/App.tsx', '        </AppShell>', '            </>}\n        </AppShell>');
replaceMobileAnchor('index.html', 'width=device-width, initial-scale=1.0', 'width=device-width, initial-scale=1.0, viewport-fit=cover');
console.log(`  src/services/iosLocalMusic.ts + 上游原生分支补丁 ✓`);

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
            env: cleanEnv({ VITE_FOLIA_FIXTURE: fixtureMode }),
            encoding: 'utf8',
            maxBuffer: 64 * 1024 * 1024,
        });
    } catch (error) {
        out = `${error.stdout ?? ''}${error.stderr ?? ''}`;
        code = error.status ?? 1;
    }
    const lines = out.split('\n').filter(Boolean);
    const mine = lines.filter((l) => /IosMusic\.tsx|src\/App\.tsx|localLibraryAvailability|foliaIosHarness|iosLocalMusic|iosAudioBridge|folia-ios-native|folia-ios-audio|localMusicService|types\.ts|index\.tsx/.test(l));
    console.log(`  tsc 退出码 ${code}，共 ${lines.length} 行输出；本次改动相关 ${mine.length} 行`);
    for (const l of mine.slice(0, 20)) console.log(`    ${l}`);
    if (code !== 0 && mine.length === 0) console.log('    （基线本身有报错，与本次改动无关，前 5 行：）');
    if (code !== 0 && mine.length === 0) for (const l of lines.slice(0, 5)) console.log(`    ${l}`);
    if (mine.length > 0) throw new Error(`tsc 报在本次改动的文件上，见上面 ${mine.length} 行`);
}

step('4/6 构建（ELECTRON=true 让 base 变相对路径）');
run(NPM, ['run', 'build'], {
    cwd: REF,
    env: cleanEnv({ ELECTRON: 'true', VITE_FOLIA_FIXTURE: fixtureMode }),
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
    env: { ELECTRON: 'true', VITE_FOLIA_FIXTURE: fixtureMode },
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
