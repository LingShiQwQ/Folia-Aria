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
const SONNET_MARKER = 'folia-ios-sonnet';
// Sonnet 移动样式参照提交（Folia-CE/folia-sonnet），写进构建证据里方便回溯。
const SONNET_SHA = '7bc025c19827cf8f8683cb6ec27b56c8b5639a47';
const DIST = path.join(REF, 'dist');
const OUT = path.join(REPO, 'app', 'web');
const noSync = process.argv.includes('--no-sync');
const fixtureMode = process.env.VITE_FOLIA_FIXTURE ?? '1';
// 移动样式布局开关：upstream（默认，沿用现有 IosMusic 首页）或 sonnet
// （首屏直接进上游曲库，套用 Sonnet 提交的移动密度与安全区做法）。
// 只影响构建产物，运行时由 VITE_FOLIA_IOS_LAYOUT 决定。
const iosLayout = (process.env.FOLIA_IOS_LAYOUT ?? 'upstream').trim().toLowerCase();
if (iosLayout !== 'upstream' && iosLayout !== 'sonnet') {
    throw new Error(`FOLIA_IOS_LAYOUT 只接受 upstream 或 sonnet，收到 ${process.env.FOLIA_IOS_LAYOUT}`);
}
const sonnetLayout = iosLayout === 'sonnet';
let layoutChecks = null;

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
// 补丁全部从干净检出重建：先把上次构建留下的跟踪文件改动还原，避免换布局时
// 旧补丁文本还在文件里导致重复插入。src/debug 与拷贝进去的 overlay 文件是未跟踪的，
// 每次构建都会重新写入。
const dirtyBefore = git(['status', '--porcelain']);
if (dirtyBefore) {
    git(['checkout', '--', '.']);
    console.log(`  HEAD ${head} ✓（已还原 ${dirtyBefore.split('\n').filter(Boolean).length} 个上次构建的改动）`);
} else {
    console.log(`  HEAD ${head} ✓`);
}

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
entry = stripMarkerBlock(entry, SONNET_MARKER);
const patch = `\n// ${HARNESS_MARKER}:begin 第三步验收调试台，只在 VITE_FOLIA_FIXTURE=1 时装载。\nif (import.meta.env.VITE_FOLIA_FIXTURE === '1') {\n    // 首启会弹版本更新、播放入口选择、凝彩引导，都会挡住舞台：在 bootstrap 求值前标记为已看过。\n    localStorage.setItem('folia_last_seen_guide_version', '0.8.2');\n    localStorage.setItem('folia_last_seen_ponder_onboarding_version', '0.8.2');\n    localStorage.setItem('playback_entry_view_chosen', 'true');\n    localStorage.setItem('playback_entry_view', 'player');\n    localStorage.setItem('library_suite_prompt_seen', 'true');\n    localStorage.setItem('folia_local_folder_access_checked', 'true');\n    localStorage.setItem('visualizer_mode', 'classic');\n    void import('./debug/foliaIosHarness').then((m) => m.installFoliaDebugHarness());\n}\n// ${HARNESS_MARKER}:end\n` + `\n// ${AUDIO_MARKER}:begin iOS 系统音频桥：检测到原生插件才装载，浏览器里零影响。\nif ((window as unknown as { Capacitor?: { Plugins?: Record<string, unknown> } }).Capacitor?.Plugins?.FoliaAudio) {\n    void import('./services/iosAudioBridge').then((m) => m.installIosAudioBridge());\n}\n// ${AUDIO_MARKER}:end\n`;
// Sonnet 预览样式块：只有 FOLIA_IOS_LAYOUT=sonnet 的构建才有这一段；CSS 静态导入排在
// bootstrap 动态导入之前，标记在 React 挂载前写好。浏览器里可用 ?sonnet=1 自查样式。
const sonnetPatch = sonnetLayout
    ? `\n// ${SONNET_MARKER}:begin Sonnet 移动样式预览（构建参数 FOLIA_IOS_LAYOUT=sonnet）。\nimport './iosSonnet.css';\nif (import.meta.env.VITE_FOLIA_IOS_LAYOUT === 'sonnet' && (window.location.search.includes('sonnet=1') || (window as unknown as { Capacitor?: { getPlatform?: () => string } }).Capacitor?.getPlatform?.() === 'ios')) {\n    document.documentElement.dataset.foliaIosLayout = 'sonnet';\n}\n// ${SONNET_MARKER}:end\n`
    : '';
fs.writeFileSync(entryPath, entry + patch + sonnetPatch, 'utf8');
console.log(`  public/debug/{m2-sync.wav,m2-sync.lrc} + src/debug/foliaIosHarness.tsx ✓`);

// WKWebView 里 fetch('/debug/...') 返回 HTTP 0（包内静态资源走自定义 scheme，不是 http），
// 所以测试曲和歌词直接编进 bundle：生成 src/debug/fixtureData.ts。
const fixtureLrc = fs.readFileSync(path.join(REPO, 'test', 'fixtures', 'm2', 'm2-sync.lrc'), 'utf8');
const fixtureWavB64 = fs.readFileSync(path.join(REPO, 'test', 'fixtures', 'm2', 'm2-sync.wav')).toString('base64');
fs.writeFileSync(
    path.join(REF, 'src', 'debug', 'fixtureData.ts'),
    '// 由 Folia-Aria/scripts/build-web.mjs 生成，勿手改。\n'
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
fs.copyFileSync(path.join(REPO, 'overlay', 'rangeSeek.ts'), path.join(REF, 'src', 'services', 'rangeSeek.ts'));
fs.copyFileSync(path.join(REPO, 'overlay', 'seekTrace.ts'), path.join(REF, 'src', 'services', 'seekTrace.ts'));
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
            '  nativeRootName?: string; // 整目录导入时的根目录显示名',
            '  nativeRelativePath?: string; // 相对根目录的路径（曲目身份的另一半，队列引用靠它稳定）',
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
            "import { isIosNativeRuntime, pickNativeAudio, pickNativeFolder, hasNativeFolderPicker, importNativeFixture, buildNativeSong, nativeLyricText, nativeAudioUrlForRef, nativeFileForRef, removeNativeTrack, noteNativeStep } from './iosLocalMusic';",
            "import { putLocalSongs, readLocalSong, readLocalSongs } from './repositories/localSongRepository';",
            '// folia-ios-native:end',
        ],
    },
    {
        anchor: 'export async function importFolder(expectedRootName?: string): Promise<LocalSong[]> {',
        position: 'before',
        addition: [
            '// folia-ios-native:begin iOS 导入与取回（整目录扫描 / 多选文件 + 沙盒副本 + Blob URL 喂 <audio>）',
            'async function rescanIosFolder(folder: string): Promise<LocalSong[]> {',
            '    const songs = await readLocalSongs();',
            '    const ids = new Set(songs.filter(song => song.folderName === folder && song.nativeAudioRef?.startsWith("shared/")).map(song => song.nativeAudioRef!.split("/")[1]));',
            '    const updated: LocalSong[] = [];',
            '    for (const id of ids) updated.push(...await importIosNativeLibrary("picker", undefined, id));',
            '    return updated;',
            '}',
            '/** 目录重扫时把技术字段并回已有记录，保留用户手工改过的标题与歌词选择。 */',
            'function mergeIosNativeSong(prior: LocalSong, fresh: LocalSong): LocalSong {',
            '    const merged: LocalSong = { ...prior };',
            '    merged.filePath = fresh.filePath;',
            '    merged.mimeType = fresh.mimeType;',
            '    merged.fileSize = fresh.fileSize;',
            '    merged.duration = fresh.duration;',
            '    merged.fileLastModified = fresh.fileLastModified;',
            '    merged.nativeAudioRef = fresh.nativeAudioRef;',
            '    merged.nativeLyricRef = fresh.nativeLyricRef;',
            '    merged.nativeRootName = fresh.nativeRootName;',
            '    merged.nativeRelativePath = fresh.nativeRelativePath;',
            '    merged.folderName = fresh.folderName;',
            '    if (!prior.hasManualLyricSelection) {',
            '        merged.hasLocalLyrics = fresh.hasLocalLyrics;',
            '        merged.localLyricsContent = fresh.localLyricsContent;',
            '        merged.localLyricsOrigin = fresh.localLyricsOrigin;',
            '    }',
            '    return merged;',
            '}',
            '/**',
            ' * 把原生侧选中的曲目写成 LocalSong 并存库。',
            ' * 容器里有 pickFolder 时走整目录扫描（递归 + 同目录配对歌词 + 稳定 id），否则退回多选文件选择器。',
            ' */',
            'export async function importIosNativeLibrary(source: \'picker\' | \'fixture\' = \'picker\', report?: (message: string) => void, sourceID?: string): Promise<LocalSong[]> {',
            '    const folderMode = source !== \'fixture\' && hasNativeFolderPicker();',
            '    const result = source === \'fixture\' ? await importNativeFixture() : folderMode ? await pickNativeFolder(sourceID) : await pickNativeAudio();',
            '    if (result.cancelled) {',
            '        noteNativeStep(`${source}:用户在文件选择器里取消了`);',
            '        return [];',
            '    }',
            '    if (result.tracks.length === 0) {',
            '        report?.(result.failures[0] ? `${result.failures[0].file}：${result.failures[0].error}` : folderMode ? "这个目录里没有能读的音频文件。" : "请选择音频文件，歌词可以和音频一起导入。");',
            '        noteNativeStep(`${source}:没拿到可导入的音频`);',
            '        return [];',
            '    }',
            '    const existing = await readLocalSongs();',
            '    const byId = new Map(existing.map((song) => [song.id, song] as const));',
            '    const knownRefs = new Set(existing.map((song) => song.nativeAudioRef).filter(Boolean));',
            '    const added: LocalSong[] = [];',
            '    const updated: LocalSong[] = [];',
            '    for (const track of result.tracks) {',
            '        // 文件选择器路径没有相对路径，副本名相同就跳过；目录扫描的 id 由根目录+相对路径决定，必须走更新分支。',
            '        const prior = track.relativePath ? byId.get(track.id) : undefined;',
            '        if (!track.relativePath && knownRefs.has(track.ref)) {',
            '            noteNativeStep(`${source}:跳过已导入的 ${track.fileName}`);',
            '            continue;',
            '        }',
            '        const fresh = buildNativeSong(track, extractMetadataFromFilename(track.fileName));',
            '        if (track.lyricRef) {',
            '            const lyric = await nativeLyricText(track.lyricRef);',
            '            if (lyric) {',
            '                fresh.hasLocalLyrics = true;',
            '                fresh.localLyricsContent = lyric;',
            '                fresh.localLyricsOrigin = \'sidecar\';',
            '                noteNativeStep(`${source}:歌词 ${track.relativePath || track.fileName} ${lyric.length} 字符`);',
            '            }',
            '        }',
            '        if (prior) updated.push(mergeIosNativeSong(prior, fresh));',
            '        else added.push(fresh);',
            '    }',
            '    if (added.length > 0) await putLocalSongs(added);',
            '    if (updated.length > 0) await putLocalSongs(updated);',
            '    if (added.length > 0 || updated.length > 0) notifyLocalMusicUpdated();',
            '    noteNativeStep(`${source}:入库 新增 ${added.length} 首 / 更新 ${updated.length} 首`);',
            '    const parts: string[] = [];',
            '    if (added.length) parts.push(`新增 ${added.length} 首`);',
            '    if (updated.length) parts.push(`更新 ${updated.length} 首`);',
            '    if (!parts.length) parts.push("曲库没有变化");',
            '    if (\'truncated\' in result && result.truncated) parts.push("音频超过单次上限，只导入了一部分");',
            '    if (result.failures.length) parts.push(`${result.failures.length} 个文件失败：${result.failures[0].file} ${result.failures[0].error}`);',
            '    report?.(parts.join("；"));',
            '    return [...added, ...updated];',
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
            '        return runLocalFolderMutation(() => expectedRootName ? rescanIosFolder(expectedRootName) : importIosNativeLibrary(\'picker\'));',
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
            '    // folia-ios-native:begin 用保存的书签重新扫描共享目录',
            '    if (isIosNativeRuntime()) return runLocalFolderMutation(() => rescanIosFolder(folderName));',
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

// Record the actual recipient immediately before each HTML media seek.
const deckWrites = [
    ['            audioRef.current.currentTime = time;', 'time', 'audioRef.current'],
    ['        tailElement.currentTime = seekTarget;', 'seekTarget', 'tailElement'],
];
applyIosEdits('src/App.tsx', deckWrites.map(([anchor, target, deck]) => ({
    anchor,
    position: 'before',
    addition: [
        '        // folia-ios-native:begin media seek',
        `        (window as unknown as { __foliaSeekCommit?: (source: string, target: number, deck: HTMLAudioElement) => void }).__foliaSeekCommit?.("player", ${target}, ${deck});`,
        '        // folia-ios-native:end',
    ],
})));

const progressBar = 'src/components/ProgressBar.tsx';
const progressSource = fs.readFileSync(path.join(REF, progressBar), 'utf8');
fs.writeFileSync(path.join(REF, progressBar),
    "import { createRangeSeekGesture } from '../services/rangeSeek';\n" +
    "import { markSeekRelease } from '../services/seekTrace';\n" + progressSource);
replaceMobileAnchor(progressBar, '    const isDraggingRef = useRef(false);', `    const isDraggingRef = useRef(false);
    const gesture = useRef(createRangeSeekGesture()).current;
    const commitRange = (value: number, releasedAt?: number) => {
        markSeekRelease('player-range', value, releasedAt);
        onSeek(value);
    };`);
replaceMobileAnchor(progressBar, '            onSeek(val);', '            gesture.input(val, commitRange);');
replaceMobileAnchor(progressBar, '        isDraggingRef.current = true;', '        gesture.start(e.currentTarget.valueAsNumber);\n        isDraggingRef.current = true;');
replaceMobileAnchor(progressBar, '        onSeek(value);\n        onSeekEnd?.();', '        gesture.release(value, commitRange);\n        onSeekEnd?.();');
replaceMobileAnchor(progressBar, '    const handleSeekCancel = () => {', '    const handleSeekCancel = () => {\n        gesture.reset();');
replaceMobileAnchor(progressBar, '                    onPointerDown={handleSeekStart}', '                    onKeyDown={() => gesture.reset()}\n                    onPointerDown={handleSeekStart}');

for (const name of ['IosMusic.tsx', 'iosMusic.css']) {
    fs.copyFileSync(path.join(REPO, 'overlay', name), path.join(REF, 'src', name));
}
if (sonnetLayout) fs.copyFileSync(path.join(REPO, 'overlay', 'iosSonnet.css'), path.join(REF, 'src', 'iosSonnet.css'));
else fs.rmSync(path.join(REF, 'src', 'iosSonnet.css'), { force: true });
function replaceMobileAnchor(file, before, after) {
    const target = path.join(REF, file);
    const source = fs.readFileSync(target, 'utf8').replace(/\r\n/g, '\n');
    if (source.includes(after)) return;
    if (source.split(before).length !== 2) throw new Error(`移动界面锚点不唯一: ${file}: ${before}`);
    fs.writeFileSync(target, source.replace(before, () => after));
}
const catalog = 'src/services/localLibraryCatalogService.ts';
replaceMobileAnchor(catalog, "import type { LocalSong } from '../types';",
    "import type { LocalSong } from '../types';\nimport { exportIosMatch } from './iosLocalMusic';");
replaceMobileAnchor(catalog, '      return updatedSong;\n    },\n  );',
    '      return updatedSong;\n    },\n  ).then(song => { exportIosMatch(song); return song; });');
replaceMobileAnchor(catalog, '    return restored;\n  },\n);',
    '    return restored;\n  },\n).then(song => { exportIosMatch(song); return song; });');
replaceMobileAnchor('src/services/localLibraryAvailability.ts', '  if (window.electron)',
    '  if ((window as Window & { Capacitor?: { Plugins?: { FoliaLocal?: { pickAudio?: unknown } } } }).Capacitor?.Plugins?.FoliaLocal?.pickAudio) return { supported: true, reason: null };\n  if (window.electron)');
replaceMobileAnchor('src/App.tsx', 'export default function App() {', `import IosMusic from './IosMusic';
export default function App() {
    // sonnet 预览模式：首屏直接进上游曲库，播放条与返回路径都走上游那套；IosMusic 首页只在默认布局里出现。
    const iosSonnetPreview = import.meta.env.VITE_FOLIA_IOS_LAYOUT === 'sonnet';
    const mobileDevice = !iosSonnetPreview && import.meta.env.VITE_FOLIA_FIXTURE !== '1' && (window as Window & { Capacitor?: { getPlatform?: () => string } }).Capacitor?.getPlatform?.() === 'ios';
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
for (const label of ['<title>Folia</title>', 'name="apple-mobile-web-app-title" content="Folia"', 'aria-label="Loading Folia"']) {
    replaceMobileAnchor('index.html', label, label.replace('Folia', 'Folia-Aria'));
}
replaceMobileAnchor('index.html', 'width=device-width, initial-scale=1.0', 'width=device-width, initial-scale=1.0, viewport-fit=cover');

// 样式锚点：Sonnet 那份 androidPhoneFit.css 靠 data-* 定位控件，锁定上游里大多没有这些属性，
// 照抄选择器会静默失效。这里只在目标组件的目标节点上补标记，默认布局里没有对应规则，等于惰性。
// 播放条：命中层（整宽、吃掉点击）与定位层（framer-motion 写 bottom，靠 margin-bottom 抬离主屏指示条）。
replaceMobileAnchor('src/components/FloatingPlayerControls.tsx', 'style={{ bottom: bottomBarBottomPx }}',
    'data-folia-player-bar-layer="position" style={{ bottom: bottomBarBottomPx }}');
replaceMobileAnchor('src/components/FloatingPlayerControls.tsx', 'className="pointer-events-auto relative w-full flex justify-center"',
    'data-folia-player-bar-hitbox-host="true" className="pointer-events-auto relative w-full flex justify-center"');
// 集合页：侧切面板 / 封面 / 内层滚动 / 操作区 / 悬浮标题钮。
replaceMobileAnchor('src/library/suites/grid/collection/GridView.tsx', 'className="absolute left-6 top-24 w-80 rounded-3xl z-[80] overflow-y-auto overscroll-contain hide-scrollbar flex flex-col p-6 shadow-2xl border backdrop-blur-2xl pointer-events-auto theme-glass-panel"',
    'data-folia-cut-in-panel="true" className="absolute left-6 top-24 w-80 rounded-3xl z-[80] overflow-y-auto overscroll-contain hide-scrollbar flex flex-col p-6 shadow-2xl border backdrop-blur-2xl pointer-events-auto theme-glass-panel"');
replaceMobileAnchor('src/library/suites/grid/collection/GridView.tsx', 'className="w-full aspect-square rounded-2xl overflow-hidden shadow-lg mb-4 bg-zinc-800/20 relative shrink-0"',
    'data-folia-cut-in-cover="true" className="w-full aspect-square rounded-2xl overflow-hidden shadow-lg mb-4 bg-zinc-800/20 relative shrink-0"');
replaceMobileAnchor('src/library/suites/grid/collection/GridView.tsx', 'className="min-h-0 flex-1 overflow-y-auto overscroll-contain custom-scrollbar pr-1 space-y-4 text-left min-w-0"',
    'data-folia-cut-in-scroll="true" className="min-h-0 flex-1 overflow-y-auto overscroll-contain custom-scrollbar pr-1 space-y-4 text-left min-w-0"');
replaceMobileAnchor('src/library/suites/grid/collection/GridView.tsx', 'className="space-y-2 mt-4 pt-4 border-t shrink-0"',
    'data-folia-cut-in-actions="true" className="space-y-2 mt-4 pt-4 border-t shrink-0"');
replaceMobileAnchor('src/library/suites/grid/collection/GridView.tsx', 'className={`group/grid-title absolute left-1/2 top-5',
    'data-folia-cut-in-title="true" className={`group/grid-title absolute left-1/2 top-5');
// 目录页：顶部玻璃头 / 侧切面板 / 封面 / 操作区。
replaceMobileAnchor('src/library/suites/grid/directory/GridMap.tsx', 'className="absolute top-0 left-0 right-0 flex items-center justify-between px-6 py-5 z-[70] bg-gradient-to-b from-black/10 to-transparent"',
    'data-folia-gridmap-header="true" className="absolute top-0 left-0 right-0 flex items-center justify-between px-6 py-5 z-[70] bg-gradient-to-b from-black/10 to-transparent"');
replaceMobileAnchor('src/library/suites/grid/directory/GridMap.tsx', 'className="absolute left-6 top-24 w-80 rounded-3xl z-[80] flex flex-col p-6 shadow-2xl border backdrop-blur-2xl pointer-events-auto theme-glass-panel"',
    'data-folia-cut-in-panel="true" className="absolute left-6 top-24 w-80 rounded-3xl z-[80] flex flex-col p-6 shadow-2xl border backdrop-blur-2xl pointer-events-auto theme-glass-panel"');
replaceMobileAnchor('src/library/suites/grid/directory/GridMap.tsx', 'className="relative mb-4 aspect-square shrink-0 overflow-hidden rounded-2xl shadow-lg"',
    'data-folia-cut-in-cover="true" className="relative mb-4 aspect-square shrink-0 overflow-hidden rounded-2xl shadow-lg"');
replaceMobileAnchor('src/library/suites/grid/directory/GridMap.tsx', 'className="mt-auto space-y-2 border-t pt-4"',
    'data-folia-cut-in-actions="true" className="mt-auto space-y-2 border-t pt-4"');
// 艺人页：侧切面板 / 封面 / 内层滚动 / 操作区 / 悬浮标题钮。
replaceMobileAnchor('src/library/suites/grid/artist/ArtistGridInfoCutInPanel.tsx', 'className="absolute left-6 top-24 z-[80] flex w-80 flex-col overflow-y-auto rounded-3xl border p-6 shadow-2xl backdrop-blur-2xl pointer-events-auto theme-glass-panel"',
    'data-folia-cut-in-panel="true" className="absolute left-6 top-24 z-[80] flex w-80 flex-col overflow-y-auto rounded-3xl border p-6 shadow-2xl backdrop-blur-2xl pointer-events-auto theme-glass-panel"');
replaceMobileAnchor('src/library/suites/grid/artist/ArtistGridInfoCutInPanel.tsx', 'className="relative mb-4 aspect-square w-full shrink-0 overflow-hidden rounded-2xl bg-zinc-800/20 shadow-lg"',
    'data-folia-cut-in-cover="true" className="relative mb-4 aspect-square w-full shrink-0 overflow-hidden rounded-2xl bg-zinc-800/20 shadow-lg"');
replaceMobileAnchor('src/library/suites/grid/artist/ArtistGridInfoCutInPanel.tsx', 'className="min-h-0 flex-1 space-y-3 overflow-y-auto text-left custom-scrollbar"',
    'data-folia-cut-in-scroll="true" className="min-h-0 flex-1 space-y-3 overflow-y-auto text-left custom-scrollbar"');
replaceMobileAnchor('src/library/suites/grid/artist/ArtistGridInfoCutInPanel.tsx', 'className="mt-4 border-t pt-4"',
    'data-folia-cut-in-actions="true" className="mt-4 border-t pt-4"');
replaceMobileAnchor('src/library/suites/grid/artist/ArtistGridView.tsx', 'className="group/grid-title absolute left-1/2 top-5',
    'data-folia-cut-in-title="true" className="group/grid-title absolute left-1/2 top-5');
// 首页顶部控制行（标签 + 动作药丸）。
replaceMobileAnchor('src/library/suites/grid/home/DesktopGrid3DSurface.tsx', 'className="pointer-events-none absolute inset-x-0 top-2 z-10"',
    'data-folia-home-header="true" className="pointer-events-none absolute inset-x-0 top-2 z-10"');
console.log(`  移动样式锚点标记 17 处 ✓`);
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
            env: cleanEnv({ VITE_FOLIA_FIXTURE: fixtureMode, VITE_FOLIA_IOS_LAYOUT: iosLayout }),
            encoding: 'utf8',
            maxBuffer: 64 * 1024 * 1024,
        });
    } catch (error) {
        out = `${error.stdout ?? ''}${error.stderr ?? ''}`;
        code = error.status ?? 1;
    }
    const lines = out.split('\n').filter(Boolean);
    const mine = lines.filter((l) => /IosMusic\.tsx|src\/App\.tsx|localLibraryAvailability|foliaIosHarness|iosLocalMusic|iosAudioBridge|seekTrace|rangeSeek|ProgressBar\.tsx|folia-ios-native|folia-ios-audio|localMusicService|types\.ts|index\.tsx/.test(l));
    console.log(`  tsc 退出码 ${code}，共 ${lines.length} 行输出；本次改动相关 ${mine.length} 行`);
    for (const l of mine.slice(0, 20)) console.log(`    ${l}`);
    if (code !== 0 && mine.length === 0) console.log('    （基线本身有报错，与本次改动无关，前 5 行：）');
    if (code !== 0 && mine.length === 0) for (const l of lines.slice(0, 5)) console.log(`    ${l}`);
    if (mine.length > 0) throw new Error(`tsc 报在本次改动的文件上，见上面 ${mine.length} 行`);
}

step('4/6 构建（ELECTRON=true 让 base 变相对路径）');
console.log(`  移动样式布局: ${iosLayout}${sonnetLayout ? '（Sonnet 预览）' : ''}`);
run(NPM, ['run', 'build'], {
    cwd: REF,
    env: cleanEnv({ ELECTRON: 'true', VITE_FOLIA_FIXTURE: fixtureMode, VITE_FOLIA_IOS_LAYOUT: iosLayout }),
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

// 校验：预览样式与它依赖的标记都进了产物。规则全部挂在 html[data-folia-ios-layout='sonnet'] 下，
// 少一个标记就是一条静默失效的规则，所以这里逐个查。
function walkFiles(dir, base = dir, out = []) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walkFiles(full, base, out);
        else out.push(path.relative(base, full));
    }
    return out;
}
if (sonnetLayout) {
    const tokens = {
        previewCss: '--folia-ios-safe-top',
        rootMarkerAssign: 'foliaIosLayout',
        rootMarkerSelector: 'data-folia-ios-layout',
        playerHitbox: 'data-folia-player-bar-hitbox-host',
        playerLayer: 'data-folia-player-bar-layer',
        cutInPanel: 'data-folia-cut-in-panel',
        cutInCover: 'data-folia-cut-in-cover',
        cutInScroll: 'data-folia-cut-in-scroll',
        cutInActions: 'data-folia-cut-in-actions',
        cutInTitle: 'data-folia-cut-in-title',
        homeHeader: 'data-folia-home-header',
        gridmapHeader: 'data-folia-gridmap-header',
    };
    const hits = Object.fromEntries(Object.keys(tokens).map((k) => [k, false]));
    for (const rel of walkFiles(DIST)) {
        if (!/\.(js|css|html)$/.test(rel)) continue;
        const text = fs.readFileSync(path.join(DIST, rel), 'utf8');
        for (const [key, token] of Object.entries(tokens)) {
            if (!hits[key] && text.includes(token)) hits[key] = true;
        }
    }
    const missing = Object.entries(hits).filter(([, ok]) => !ok).map(([key]) => key);
    if (missing.length) throw new Error(`产物里缺少预览样式要用的标记: ${missing.join(', ')}`);
    layoutChecks = hits;
    console.log(`  校验：预览 CSS 与全部 ${Object.keys(tokens).length} 个标记都在产物里 ✓`);
}

// 跳转计时必须进包：真机读数全靠它，静默失效等于这轮白跑。
const seekTokens = ['folia-seek', '__foliaSeekCommit', '__foliaSeekRelease'];
const seekHits = Object.fromEntries(seekTokens.map((token) => [token, false]));
for (const rel of walkFiles(DIST)) {
    if (!/\.(js|css|html)$/.test(rel)) continue;
    const text = fs.readFileSync(path.join(DIST, rel), 'utf8');
    for (const token of seekTokens) {
        if (!seekHits[token] && text.includes(token)) seekHits[token] = true;
    }
}
const seekMissing = seekTokens.filter((token) => !seekHits[token]);
if (seekMissing.length) throw new Error(`产物里缺少跳转计时的标记: ${seekMissing.join(', ')}`);
console.log(`  校验：跳转计时 ${seekTokens.length} 个标记都在产物里 ✓`);

const report = {
    builtAt: new Date().toISOString(),
    upstreamSha: PINNED_SHA,
    upstreamDirty: git(['status', '--porcelain']).split('\n').filter(Boolean).map((l) => l.slice(0, 60)),
    env: { ELECTRON: 'true', VITE_FOLIA_FIXTURE: fixtureMode, VITE_FOLIA_IOS_LAYOUT: iosLayout },
    sonnetRef: SONNET_SHA,
    webFiles: fileCount,
    webBytes: bytes,
    entry: 'index.html',
    fixture: ['debug/m2-sync.wav', 'debug/m2-sync.lrc'],
    serviceWorkerRemoved: Boolean(swTag),
    layoutChecks,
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
