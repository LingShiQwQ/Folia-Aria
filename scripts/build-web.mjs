// 第三步：把上游 Web 打成可复现的 iOS 包内资产。
// 流程：核对锁定提交 → 拷测试素材 → 写调试台并给 src/index.tsx 打开关 → 上游构建
// → 去掉 service worker 注册 → 拷进 app/web → cap sync ios。
// 用法: node scripts/build-web.mjs [--no-sync]
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { patchNativeAudio } from './patch-native-audio.mjs';
import { patchOnlineMatch } from './patch-online-match.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REF = process.env.FOLIA_WEB_REF || 'D:\\Data\\Projects\\folia-web-reference';
const PINNED_SHA = 'a82d000d077e4731427bff895db5dc6b3c3c8c7b';
const HARNESS_MARKER = 'folia-ios-debug-harness';
const AUDIO_MARKER = 'folia-ios-audio';
const SONNET_MARKER = 'folia-ios-sonnet';
const LIFECYCLE_MARKER = 'folia-ios-lifecycle';
// Sonnet 移动样式参照提交（Folia-CE/folia-sonnet），写进构建证据里方便回溯。
const SONNET_SHA = '7bc025c19827cf8f8683cb6ec27b56c8b5639a47';
const DIST = path.join(REF, 'dist');
const OUT = path.join(REPO, 'app', 'web');
const noSync = process.argv.includes('--no-sync');
const fixtureMode = process.env.VITE_FOLIA_FIXTURE ?? '1';
const iosAudio = process.env.FOLIA_IOS_AUDIO ?? 'native';
if (iosAudio !== 'native' && iosAudio !== 'web') throw new Error('FOLIA_IOS_AUDIO 只接受 native 或 web');
// 两种布局共用上游曲库和播放舞台，Sonnet另加移动密度与安全区样式。
// 只影响构建产物，运行时由 VITE_FOLIA_IOS_LAYOUT 决定。
const iosLayout = (process.env.FOLIA_IOS_LAYOUT ?? 'sonnet').trim().toLowerCase();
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
entry = stripMarkerBlock(entry, LIFECYCLE_MARKER);
const patch = `\n// ${HARNESS_MARKER}:begin 第三步验收调试台，只在 VITE_FOLIA_FIXTURE=1 时装载。\nif (import.meta.env.VITE_FOLIA_FIXTURE === '1') {\n    // 首启会弹版本更新、播放入口选择、凝彩引导，都会挡住舞台：在 bootstrap 求值前标记为已看过。\n    localStorage.setItem('folia_last_seen_guide_version', '0.8.2');\n    localStorage.setItem('folia_last_seen_ponder_onboarding_version', '0.8.2');\n    localStorage.setItem('playback_entry_view_chosen', 'true');\n    localStorage.setItem('playback_entry_view', 'player');\n    localStorage.setItem('library_suite_prompt_seen', 'true');\n    localStorage.setItem('folia_local_folder_access_checked', 'true');\n    localStorage.setItem('visualizer_mode', 'classic');\n    void import('./debug/foliaIosHarness').then((m) => m.installFoliaDebugHarness());\n}\n// ${HARNESS_MARKER}:end\n` + `\n// ${AUDIO_MARKER}:begin iOS 系统音频桥：检测到原生插件才装载，浏览器里零影响。\nif ((window as unknown as { Capacitor?: { Plugins?: Record<string, unknown> } }).Capacitor?.Plugins?.FoliaAudio) {\n    void import('./services/iosAudioBridge').then((m) => m.installIosAudioBridge());\n}\n// ${AUDIO_MARKER}:end\n`;
// Sonnet样式块：只有 FOLIA_IOS_LAYOUT=sonnet 的构建才有这一段；CSS 静态导入排在
// bootstrap 动态导入之前，标记在 React 挂载前写好。浏览器里可用 ?sonnet=1 自查样式。
const sonnetPatch = sonnetLayout
    ? `\n// ${SONNET_MARKER}:begin Sonnet 移动样式（构建参数 FOLIA_IOS_LAYOUT=sonnet）。\nimport './iosSonnet.css';\nif (import.meta.env.VITE_FOLIA_IOS_LAYOUT === 'sonnet' && (window.location.search.includes('sonnet=1') || (window as unknown as { Capacitor?: { getPlatform?: () => string } }).Capacitor?.getPlatform?.() === 'ios')) {\n    document.documentElement.dataset.foliaIosLayout = 'sonnet';\n}\n// ${SONNET_MARKER}:end\n`
    : '';
const lifecyclePatch = `// ${LIFECYCLE_MARKER}:begin
import './iosTopControls.css';
import { installIosLifecycleTrace, isIosNativeRuntime } from './services/iosLocalMusic';
if (isIosNativeRuntime()) document.documentElement.dataset.foliaIos = 'true';
installIosLifecycleTrace();
// ${LIFECYCLE_MARKER}:end
`;
fs.writeFileSync(entryPath, lifecyclePatch + entry + patch + sonnetPatch, 'utf8');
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
fs.copyFileSync(path.join(REPO, 'overlay', 'iosProviderMatch.ts'), path.join(REF, 'src', 'services', 'iosProviderMatch.ts'));
fs.copyFileSync(path.join(REPO, 'overlay', 'neteaseSearch.ts'), path.join(REF, 'src', 'services', 'neteaseSearch.ts'));
fs.copyFileSync(path.join(REPO, 'overlay', 'iosTopControls.css'), path.join(REF, 'src', 'iosTopControls.css'));
fs.copyFileSync(path.join(REPO, 'overlay', 'iosAudioBridge.ts'), path.join(REF, 'src', 'services', 'iosAudioBridge.ts'));
fs.copyFileSync(path.join(REPO, 'overlay', 'rangeSeek.ts'), path.join(REF, 'src', 'services', 'rangeSeek.ts'));
fs.copyFileSync(path.join(REPO, 'overlay', 'seekTrace.ts'), path.join(REF, 'src', 'services', 'seekTrace.ts'));
fs.copyFileSync(path.join(REPO, 'overlay', 'iosTagMerge.ts'), path.join(REF, 'src', 'services', 'iosTagMerge.ts'));
fs.copyFileSync(path.join(REPO, 'overlay', 'iosLibraryPersistence.ts'), path.join(REF, 'src', 'services', 'iosLibraryPersistence.ts'));
for (const name of ['iosNativePlayback.ts', 'nativePlaybackClock.ts', 'iosQueueItems.ts']) {
    fs.copyFileSync(path.join(REPO, 'overlay', name), path.join(REF, 'src', 'services', name));
}
fs.copyFileSync(path.join(REPO, 'overlay', 'lyricLineIndex.ts'), path.join(REF, 'src', 'utils', 'lyricLineIndex.ts'));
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
            '  nativeTagRevision?: string;',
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
            "import { isIosNativeRuntime, pickNativeAudio, pickNativeFolder, hasNativeFolderPicker, importNativeFixture, listNativeLibrary, buildNativeSong, refreshNativeTags, nativeLyricText, nativeAudioUrlForRef, nativeFileForRef, removeNativeTrack, noteNativeStep, traceIosLifecycle, type IosFolderImportOutcome } from './iosLocalMusic';",
            "import { readLocalSong, readLocalSongs } from './repositories/localSongRepository';",
            "import { mergeIosNativeSong, type NativeCoverUpdate } from './iosTagMerge';",
            "import { saveIosImportRows, type IosImportRow } from './iosLibraryPersistence';",
            '// folia-ios-native:end',
        ],
    },
    {
        anchor: 'export async function importFolder(expectedRootName?: string): Promise<LocalSong[]> {',
        position: 'before',
        addition: [
            '// folia-ios-native:begin iOS 导入与取回（整目录扫描 / 多选文件 + 沙盒副本 + Blob URL 喂 <audio>）',
            'function describeIosWriteFailure(count: number, error: unknown): string {',
            '    return `已写入 ${count} 首，其余曲目因批次保存失败未完成，请重试（${String(error)}）`;',
            '}',
            'async function rescanIosFolder(folder: string, report?: (message: string, failed: boolean) => void): Promise<LocalSong[]> {',
            '    const songs = await readLocalSongs();',
            '    const ids = new Set(songs.filter(song => song.folderName === folder && song.nativeAudioRef?.startsWith("shared/")).map(song => song.nativeAudioRef!.split("/")[1]));',
            '    const updated: LocalSong[] = [];',
            '    const failures: string[] = [];',
            '    for (const id of ids) {',
            '        try {',
            '            updated.push(...await importIosNativeLibraryContents("picker", (message, failed) => {',
            '                if (failed) failures.push(message);',
            '                else report?.(message, false);',
            '            }, id));',
            '        } catch (error) { failures.push(folder + " (" + id + ") " + String(error)); }',
            '    }',
            '    const flat = songs.filter(row => row.folderName === folder && row.nativeAudioRef && !row.nativeAudioRef.startsWith("shared/"));',
            '    if (flat.length > 0) {',
            '        const files = await listNativeLibrary().catch(error => {',
            '            failures.push("读取曲库文件状态失败 " + String(error));',
            '            return [];',
            '        });',
            '        const byRef = new Map(files.map(file => [file.ref, file]));',
            '        async function* rows(): AsyncGenerator<IosImportRow> {',
            '            for (const prior of flat) {',
            '                const file = prior.nativeAudioRef ? byRef.get(prior.nativeAudioRef) : undefined;',
            '                const song = file ? { ...prior, fileSize: file.size, fileLastModified: file.modifiedAt * 1000 } : { ...prior };',
            '                try {',
            '                    const cover = await refreshNativeTags(song, extractMetadataFromFilename(song.fileName));',
            '                    if (cover !== undefined) yield { song, prior, cover, shared: false };',
            '                } catch (error) { failures.push("读取标签失败 " + song.fileName + " " + String(error)); }',
            '            }',
            '        }',
            '        const { songs: committed, failure } = await saveIosImportRows(rows());',
            '        updated.push(...committed);',
            '        if (failure) failures.push(describeIosWriteFailure(committed.length, failure.error));',
            '    }',
            '    if (updated.length > 0) notifyLocalMusicUpdated();',
            '    if (failures.length) {',
            '        const text = "重扫遇到 " + failures.length + " 项错误：" + failures[0];',
            '        if (report) report(text, true);',
            '        else setStatusMessage({ type: "error", text });',
            '    }',
            '    return updated;',
            '}',
            '/**',
            ' * 把原生侧选中的曲目写成 LocalSong 并存库。',
            ' * 容器里有 pickFolder 时走整目录扫描（递归 + 同目录配对歌词 + 稳定 id），否则退回多选文件选择器。',
            ' */',
            'export async function importIosNativeLibrary(source: \'picker\' | \'fixture\' = \'picker\', report?: (message: string, failed: boolean) => void, sourceID?: string, onOutcome?: (result: IosFolderImportOutcome) => void): Promise<LocalSong[]> {',
            '    return runLocalFolderMutation(() => importIosNativeLibraryContents(source, report, sourceID, onOutcome, true));',
            '}',
            'async function importIosNativeLibraryContents(source: "picker" | "fixture", report?: (message: string, failed: boolean) => void, sourceID?: string, onOutcome?: (result: IosFolderImportOutcome) => void, notify = false): Promise<LocalSong[]> {',
            '    const folderMode = source !== \'fixture\' && hasNativeFolderPicker();',
            '    const result = source === \'fixture\' ? await importNativeFixture() : folderMode ? await pickNativeFolder(sourceID) : await pickNativeAudio();',
            '    if (result.cancelled) {',
            '        onOutcome?.({ kind: "cancelled" });',
            '        noteNativeStep(`${source}:用户在文件选择器里取消了`);',
            '        return [];',
            '    }',
            '    if (result.tracks.length === 0) {',
            '        onOutcome?.({ kind: "failed" });',
            '        report?.(result.failures[0] ? `${result.failures[0].file}：${result.failures[0].error}` : folderMode ? "这个目录里没有能读的音频文件。" : "请选择音频文件，歌词可以和音频一起导入。", true);',
            '        noteNativeStep(`${source}:没拿到可导入的音频`);',
            '        return [];',
            '    }',
            '    traceIosLifecycle(`folder:index-start tracks=${result.tracks.length}`);',
            '    const existing = await readLocalSongs();',
            '    const byId = new Map(existing.map((song) => [song.id, song] as const));',
            '    const knownRefs = new Set(existing.map((song) => song.nativeAudioRef).filter(Boolean));',
            '    async function* rows(): AsyncGenerator<IosImportRow> {',
            '        for (const track of result.tracks) {',
            '            // 文件选择器路径没有相对路径，副本名相同就跳过；目录扫描的 id 由根目录+相对路径决定，必须走更新分支。',
            '            const prior = track.relativePath ? byId.get(track.id) : undefined;',
            '            if (!track.relativePath && knownRefs.has(track.ref)) {',
            '                noteNativeStep(`${source}:跳过已导入的 ${track.fileName}`);',
            '                continue;',
            '            }',
            '            const fallback = extractMetadataFromFilename(track.fileName);',
            '            const fresh = buildNativeSong(track, fallback);',
            '            if (track.lyricRef) {',
            '                try {',
            '                    const lyric = await nativeLyricText(track.lyricRef);',
            '                    if (lyric) {',
            '                        fresh.hasLocalLyrics = true;',
            '                        fresh.localLyricsContent = lyric;',
            '                        fresh.localLyricsOrigin = \'sidecar\';',
            '                        noteNativeStep(`${source}:歌词 ${track.relativePath || track.fileName} ${lyric.length} 字符`);',
            '                    }',
            '                } catch (error) {',
            '                    result.failures.push({ file: track.relativePath || track.fileName, error: `读取歌词失败：${String(error)}` });',
            '                    fresh.nativeLyricRef = prior?.nativeLyricRef ?? fresh.nativeLyricRef;',
            '                    fresh.hasLocalLyrics = prior?.hasLocalLyrics ?? false;',
            '                    fresh.localLyricsContent = prior?.localLyricsContent;',
            '                    fresh.localLyricsOrigin = prior?.localLyricsOrigin;',
            '                }',
            '            }',
            '            const song = prior ? mergeIosNativeSong(prior, fresh) : fresh;',
            '            let cover: NativeCoverUpdate | undefined;',
            '            if (!track.tagsDeferred) {',
            '                try { cover = await refreshNativeTags(song, fallback); }',
            '                catch (error) { result.failures.push({ file: track.fileName, error: "读取标签失败：" + String(error) }); }',
            '            }',
            '            if (!track.relativePath) knownRefs.add(track.ref);',
            '            yield { song, prior, cover, shared: Boolean(track.relativePath) };',
            '        }',
            '    }',
            '    const { songs: changed, added, failure } = await saveIosImportRows(rows());',
            '    const updated = changed.length - added;',
            '    if (failure && changed.length === 0) onOutcome?.({ kind: "failed" });',
            '    const snapshot = onOutcome && (!failure || changed.length > 0) ? readLocalSongs() : undefined;',
            '    if (snapshot) onOutcome?.({ kind: "imported", snapshot });',
            '    if (notify && changed.length > 0) notifyLocalMusicUpdated(snapshot);',
            '    traceIosLifecycle(`folder:index-finish added=${added} updated=${updated} failures=${result.failures.length}`);',
            '    noteNativeStep(`${source}:入库 新增 ${added} 首 / 更新 ${updated} 首`);',
            '    const parts: string[] = [];',
            '    if (failure) parts.push(describeIosWriteFailure(changed.length, failure.error));',
            '    else {',
            '        if (added) parts.push(`新增 ${added} 首`);',
            '        if (updated) parts.push(`更新 ${updated} 首`);',
            '    }',
            '    if (!parts.length) parts.push("曲库没有变化");',
            '    if (\'truncated\' in result && result.truncated) parts.push("音频超过单次上限，只导入了一部分");',
            '    if (result.failures.length) parts.push(`${result.failures.length} 个文件失败：${result.failures[0].file} ${result.failures[0].error}`);',
            '    if (report) report(parts.join("；"), Boolean(failure) || result.failures.length > 0);',
            '    else if (failure) setStatusMessage({ type: "error", text: parts.join("；") });',
            '    return changed;',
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
            '        return expectedRootName ? runLocalFolderMutation(() => rescanIosFolder(expectedRootName, report)) : importIosNativeLibrary(\'picker\', report, undefined, onIosOutcome);',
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
    "import { createRangeSeekGesture, rangePosition } from '../services/rangeSeek';\n" +
    "import { markSeekRelease } from '../services/seekTrace';\n" +
    "import { isIosNativeRuntime } from '../services/iosLocalMusic';\n" + progressSource);
patchNativeAudio(replaceMobileAnchor);

// 查行索引（文档第 4(a) 节）：语义不变，每帧 O(log n)；原倒扫实现保留在
// overlay/lyricLineIndex.ts 的 findLatestActiveLineIndexLinear 里作测试对照。
replaceMobileAnchor('src/utils/appPlaybackHelpers.ts',
`export const findLatestActiveLineIndex = (lines: LyricData['lines'], time: number) => {
    for (let index = lines.length - 1; index >= 0; index -= 1) {
        const line = lines[index];
        if (!line || time < line.startTime) {
            continue;
        }
        if (time <= (line.renderHints?.renderEndTime ?? line.endTime)) {
            return index;
        }
    }
    return -1;
};`,
`// folia-ios-native:begin 查行改走时间索引（overlay/lyricLineIndex.ts）：9 个调用点零改动全受益。
import { findLatestActiveLineIndexIndexed } from './lyricLineIndex';

export const findLatestActiveLineIndex = (lines: LyricData['lines'], time: number): number =>
    findLatestActiveLineIndexIndexed(lines, time);
// folia-ios-native:end`);

// iOS 后台 hold（文档第 4(b) 节）：上游只认 Electron 节流接口，iOS 上提前 return，
// hold 永不生效。没有接口时改用页面可见性驱动同一个 store。
replaceMobileAnchor('src/components/app/backgroundThrottling/useBackgroundLyricHold.ts',
`        const electron = window.electron;
        if (!electron?.getBackgroundThrottlingState) {
            return;
        }`,
`        const electron = window.electron;
        if (!electron?.getBackgroundThrottlingState) {
            // folia-ios-native:begin iOS 没有 Electron 节流接口：页面可见性直接驱动 hold。
            // 退后台后桥按 250ms 时钟保活（进度条、舞台结束、mods 播放时间），渲染器按
            // held 暂停绘制；回前台时 installIosNativePlaybackSync 已拉取新原生快照，
            // hold 解除订阅会立即跑一帧把歌词定位到当前行。
            const syncVisibility = () => {
                setLyricHoldReason('background', document.visibilityState === 'hidden');
            };
            syncVisibility();
            document.addEventListener('visibilitychange', syncVisibility);
            return () => {
                document.removeEventListener('visibilitychange', syncVisibility);
                setLyricHoldReason('background', false);
            };
            // folia-ios-native:end
        }`);
for (const name of ['iosMatchDialog.ts', 'iosMatchDialog.css', 'IosMatchExportNotice.tsx']) {
    fs.copyFileSync(path.join(REPO, 'overlay', name), path.join(REF, 'src', 'components', 'modal', name));
}
patchOnlineMatch(replaceMobileAnchor);

if (sonnetLayout) {
    for (const name of ['iosSonnet', 'iosBase', 'iosPlayer', 'iosLibrary', 'iosLandscape', 'iosDialogs']) {
        fs.copyFileSync(path.join(REPO, 'overlay', name + '.css'), path.join(REF, 'src', name + '.css'));
    }
    // 几何计算与虚拟墙使用同一面板宽度，避免只拉伸 DOM 导致点击错位。
    replaceMobileAnchor('src/library/suites/bravais/bravaisSeamTarget.ts',
        'viewportWidth - BRAVAIS_PANEL_VIEWPORT_MARGIN',
        "viewportWidth - (typeof document !== 'undefined' && document.documentElement.dataset.foliaIosLayout === 'sonnet' ? 24 : BRAVAIS_PANEL_VIEWPORT_MARGIN)");
    replaceMobileAnchor('src/components/app/dialogs/AppDialogs.tsx',
        '<div className="pointer-events-none fixed inset-x-0 top-[30px]',
        '<div data-ios-notices className="pointer-events-none fixed inset-x-0 top-[30px]');
    replaceMobileAnchor('src/types.ts', 'export interface StatusMessage {',
        'export interface StatusMessage {\n  iosMatching?: boolean;');
    replaceMobileAnchor('src/components/app/playback/start/useLibraryPlaybackController.ts',
        "type: 'info', text: t('status.matchingLyricsAndCover')",
        "type: 'info', iosMatching: true, text: t('status.matchingLyricsAndCover')");
    replaceMobileAnchor('src/components/app/dialogs/StatusToast.tsx', 'ref={toastLayoutRef}',
        'ref={toastLayoutRef} data-ios-status={toast.iosMatching ? "matching" : toast.type}');
}
function replaceMobileAnchor(file, before, after, count = 1) {
    const target = path.join(REF, file);
    const source = fs.readFileSync(target, 'utf8').replace(/\r\n/g, '\n');
    if (source.includes(after)) return;
    if (source.split(before).length !== count + 1) throw new Error(`补丁锚点数量有误: ${file}: ${before}`);
    fs.writeFileSync(target, source.replaceAll(before, () => after));
}
const coverBinaryStore = 'src/services/localCoverBinaryStore.ts';
replaceMobileAnchor('src/types/localCover.ts', "export type LocalCoverAssetBackend = 'electron' | 'opfs';",
    "export type LocalCoverAssetBackend = 'electron' | 'opfs' | 'ios';");
replaceMobileAnchor(coverBinaryStore, "import { isBlob } from '../utils/blobGuards';",
    "import { isBlob } from '../utils/blobGuards';\nimport { accessNativeCoverAsset, hasNativeCoverStorage, writeNativeCoverAsset } from './iosLocalMusic';");
replaceMobileAnchor(coverBinaryStore, '  if (hasElectronBridge()) return false;',
    '  if (hasElectronBridge() || hasNativeCoverStorage()) return false;');
replaceMobileAnchor(coverBinaryStore, '  hasElectronBridge() || isLocalCoverWebRuntimeSupported()',
    '  hasNativeCoverStorage() || hasElectronBridge() || isLocalCoverWebRuntimeSupported()');
replaceMobileAnchor(coverBinaryStore, '  if (hasElectronBridge()) return window.electron!.hasLocalCoverAsset(assetId);',
    "  if (hasNativeCoverStorage()) return (await accessNativeCoverAsset({ action: 'has', assetId })).exists === true;\n  if (hasElectronBridge()) return window.electron!.hasLocalCoverAsset(assetId);");
replaceMobileAnchor(coverBinaryStore,
    '  if (hasElectronBridge()) {\n    await window.electron!.saveLocalCoverAsset',
    `  if (hasNativeCoverStorage()) {
    const size = await writeNativeCoverAsset(assetId, value as Blob, mimeType);
    return { backend: 'ios', size, mimeType };
  }
  if (hasElectronBridge()) {
    await window.electron!.saveLocalCoverAsset`);
replaceMobileAnchor(coverBinaryStore,
    '  if (hasElectronBridge()) {\n    await window.electron!.removeLocalCoverAsset',
    `  if (hasNativeCoverStorage()) {
    await accessNativeCoverAsset({ action: 'remove', assetId });
    return;
  }
  if (hasElectronBridge()) {
    await window.electron!.removeLocalCoverAsset`);
replaceMobileAnchor(coverBinaryStore,
    '  if (hasElectronBridge()) {\n    await window.electron!.clearLocalCoverAssets',
    `  if (hasNativeCoverStorage()) {
    await accessNativeCoverAsset({ action: 'clear' });
    return;
  }
  if (hasElectronBridge()) {
    await window.electron!.clearLocalCoverAssets`);
const coverAssetUrl = 'src/services/localCoverAssetUrl.ts';
replaceMobileAnchor(coverAssetUrl, "import { getSizedCoverUrl } from '../utils/coverUrl';",
    "import { getSizedCoverUrl } from '../utils/coverUrl';\nimport { hasNativeCoverStorage } from './iosLocalMusic';");
replaceMobileAnchor(coverAssetUrl, '  let url: string;',
    "  if (hasNativeCoverStorage()) return `folia-cover://asset/${encodeURIComponent(assetId)}`;\n  let url: string;");
replaceMobileAnchor('src/services/localCoverAssetService.ts',
    `  const records = await appDatabase.local_cover_assets.bulkGet(assetIds);
  const available = new Set<string>();

  await persistAssetsWithConcurrency(assetIds, records, available);`,
    `  const available = new Set<string>();
  try {
    const records = await appDatabase.local_cover_assets.bulkGet(assetIds);
    await persistAssetsWithConcurrency(assetIds, records, available);
  } finally {
    // Release staged payloads even when descriptor lookup fails before the writers start.
    for (const assetId of assetIds) pendingPayloads.delete(assetId);
  }`);
const catalog = 'src/services/localLibraryCatalogService.ts';
replaceMobileAnchor(catalog, "import type { LocalSong } from '../types';",
    "import type { LocalSong } from '../types';\nimport { exportIosMatch } from './iosLocalMusic';");
replaceMobileAnchor(catalog, '      return updatedSong;\n    },\n  );',
    '      return updatedSong;\n    },\n  ).then(song => { exportIosMatch(song); return song; });');
replaceMobileAnchor(catalog, '    return restored;\n  },\n);',
    '    return restored;\n  },\n).then(song => { exportIosMatch(song); return song; });');
replaceMobileAnchor('src/services/localLibraryAvailability.ts', '  if (window.electron)',
    '  if ((window as Window & { Capacitor?: { Plugins?: { FoliaLocal?: { pickAudio?: unknown } } } }).Capacitor?.Plugins?.FoliaLocal?.pickAudio) return { supported: true, reason: null };\n  if (window.electron)');
replaceMobileAnchor('src/services/localMusicService.ts',
    'export async function importFolder(expectedRootName?: string): Promise<LocalSong[]> {',
    'export async function importFolder(expectedRootName?: string, report?: (message: string, failed: boolean) => void, onIosOutcome?: (result: IosFolderImportOutcome) => void): Promise<LocalSong[]> {');
replaceMobileAnchor('src/services/localMusicService.ts',
    'function notifyLocalMusicUpdated() {\n    window.dispatchEvent(new CustomEvent(LOCAL_MUSIC_UPDATED_EVENT));',
    'function notifyLocalMusicUpdated(snapshot?: Promise<LocalSong[]>) {\n    window.dispatchEvent(new CustomEvent(LOCAL_MUSIC_UPDATED_EVENT, { detail: snapshot }));');

const uiEffects = 'src/components/app/playback/bridges/usePlaybackUiEffects.ts';
replaceMobileAnchor(uiEffects, "import type { StatusMessage } from '../../../../types';",
    "import type { LocalSong, StatusMessage } from '../../../../types';");
replaceMobileAnchor(uiEffects, '    loadLocalSongs: () => void | Promise<void>;',
    '    loadLocalSongs: (snapshot?: Promise<LocalSong[]>) => void | Promise<void>;');
replaceMobileAnchor(uiEffects, '        const handleLocalMusicUpdated = () => {\n            void loadLocalSongs();',
    `        const handleLocalMusicUpdated = (event: Event) => {
            const snapshot = event instanceof CustomEvent && event.detail instanceof Promise ? event.detail as Promise<LocalSong[]> : undefined;
            void loadLocalSongs(snapshot);`);
replaceMobileAnchor('src/components/app/playback/start/useLibraryPlaybackController.ts',
    '    const loadLocalSongs = useCallback(async () => {\n        try {\n            const songs = await getLocalSongs();',
    '    const loadLocalSongs = useCallback(async (snapshot?: Promise<LocalSong[]>) => {\n        try {\n            const songs = await (snapshot ?? getLocalSongs());');

const homePort = 'src/library/app/createLibraryHomePort.ts';
replaceMobileAnchor(homePort, "import i18n from '../../i18n/config';", `import i18n from '../../i18n/config';
import { isIosNativeRuntime, traceIosLifecycle, type IosFolderImportOutcome } from '../../services/iosLocalMusic';
import { sortLocalFolderSongs } from '../../utils/localSongSorting';
import { currentTime } from '../../stores/motionSignals';
import { usePlaybackStore } from '../../stores/usePlaybackStore';
import { LOCAL_ALL_SONGS_ID } from '../core/home/localHomeModel';
import type { LibraryCollectionDescriptor } from '../core/collection/collection.contract';`);
replaceMobileAnchor(homePort, 'export const createLibraryHomePort = (getSurface: () => HomePortSurface): LibraryHomePort => {',
    'export const createLibraryHomePort = (getSurface: () => HomePortSurface, openCollection?: (collection: LibraryCollectionDescriptor) => void): LibraryHomePort => {');
replaceMobileAnchor(homePort, '        importFolder: async () => (await importFolder()).length,', `        importFolder: async () => {
            if (!isIosNativeRuntime()) return (await importFolder()).length;
            const playbackPosition = () => {
                const { currentSong, playerState } = usePlaybackStore.getState();
                return \`song=\${currentSong?.id ?? '-'} state=\${playerState} position=\${currentTime.get().toFixed(2)}\`;
            };
            traceIosLifecycle(\`folder:open-from-library \${playbackPosition()}\`);
            const outcome: { result?: IosFolderImportOutcome } = {};
            let importedCount: number;
            try {
                importedCount = (await importFolder(undefined, (text, failed) => {
                    getSurface().onStatusMessage?.({ type: failed ? 'error' : 'success', text, durationMs: failed ? 8000 : 3000 });
                }, result => { outcome.result = result; })).length;
            } catch (error) {
                traceIosLifecycle('folder:import-failed');
                getSurface().onStatusMessage?.({
                    type: 'error',
                    text: error instanceof Error ? error.message : String(error),
                    durationMs: 8000,
                });
                return 'failed';
            }
            if (outcome.result?.kind !== 'imported') return outcome.result?.kind ?? 'failed';
            try {
                const songs = sortLocalFolderSongs(await outcome.result.snapshot);
                openCollection?.(createLocalGridViewCollection({
                    id: LOCAL_ALL_SONGS_ID,
                    type: 'folder',
                    name: i18n.t('localMusic.allSongs'),
                    songs,
                    isVirtual: true,
                }));
                traceIosLifecycle(\`folder:return-to-library imported=\${importedCount} \${playbackPosition()}\`);
                return importedCount;
            } catch (error) {
                traceIosLifecycle(\`folder:navigation-failed imported=\${importedCount}\`);
                console.warn('[folia-local] Imported folder, but failed to open the library', error);
                getSurface().onStatusMessage?.({ type: 'error', text: i18n.t('localMusic.importNavigationFailed'), durationMs: 8000 });
                return 'navigation-failed';
            }
        },`);
const homeResources = 'src/library/app/useLibraryHomeResources.ts';
replaceMobileAnchor(homeResources, "import { createLibraryHomePort } from './createLibraryHomePort';",
    "import { createLibraryHomePort } from './createLibraryHomePort';\nimport type { LibraryCollectionDescriptor } from '../core/collection/collection.contract';");
replaceMobileAnchor(homeResources, '        active = true,', '        active = true,\n        openCollection,');
replaceMobileAnchor(homeResources, '        active?: boolean;', '        active?: boolean;\n        openCollection?: (collection: LibraryCollectionDescriptor) => void;');
replaceMobileAnchor(homeResources, '    surfaceRef.current = surface;', '    surfaceRef.current = surface;\n    const openCollectionRef = useRef(openCollection);\n    openCollectionRef.current = openCollection;');
replaceMobileAnchor(homeResources, 'createLibraryHomePort(() => surfaceRef.current)', 'createLibraryHomePort(() => surfaceRef.current, collection => openCollectionRef.current?.(collection))');
replaceMobileAnchor('src/components/app/Home.tsx', '{ active: !isHomeFullyHidden }', '{ active: !isHomeFullyHidden, openCollection: model.onOpenCollection }');
replaceMobileAnchor('src/library/core/home/homeModel.contract.ts', '    importFolder(): Promise<number>;',
    "    importFolder(): Promise<number | 'cancelled' | 'failed' | 'navigation-failed'>;\n    refreshesAfterImport?: boolean;");
replaceMobileAnchor('src/library/core/home/homeModel.contract.ts', "reason: 'busy' | 'unsupported' | 'failed'",
    "reason: 'busy' | 'unsupported' | 'failed' | 'cancelled' | 'navigation-failed'");
replaceMobileAnchor(homePort, '        localAvailability: () => getLocalLibraryAvailability(),',
    '        localAvailability: () => getLocalLibraryAvailability(),\n        refreshesAfterImport: isIosNativeRuntime(),');
const homeActions = 'src/library/core/home/libraryHomeActions.service.ts';
replaceMobileAnchor(homeActions, 'const imported = await port.importFolder();\n                if (imported > 0) void port.refreshLocalSongs();',
    "const imported = await port.importFolder();\n                if (typeof imported !== 'number') return { ok: false, reason: imported };\n                if (imported > 0 && !port.refreshesAfterImport) void port.refreshLocalSongs();");

const bravaisStage = 'src/library/suites/bravais/BravaisStage.tsx';
replaceMobileAnchor(bravaisStage, "import { resolveCurrentLayer, useBravaisStageStore } from './bravaisStageStore';",
    `import { resolveCurrentLayer, useBravaisStageStore } from './bravaisStageStore';
import { isIosNativeRuntime, traceIosBravaisClick } from '../../../services/iosLocalMusic';
import { collectionKey } from '../../core/collection/collectionIdentity';
import { LOCAL_ALL_SONGS_ID } from '../../core/home/localHomeModel';`);
replaceMobileAnchor(bravaisStage, 'const BravaisStage: React.FC<LibrarySuiteStageProps> = ({',
    "const iosSongListKey = collectionKey({ source: 'local', type: 'folder', id: LOCAL_ALL_SONGS_ID });\n\nconst BravaisStage: React.FC<LibrarySuiteStageProps> = ({");
replaceMobileAnchor(bravaisStage, '    }, [displayRef]);\n    // 定位到墙上的一份', `    }, [displayRef]);
    const showIosSongList = isIosNativeRuntime() && owned && display?.layer.key === iosSongListKey && display.layer.entries?.hasPanel;
    useEffect(() => {
        if (showIosSongList && useBravaisUiStore.getState().panelFor !== iosSongListKey) openList();
    }, [openList, showIosSongList]);
    // 定位到墙上的一份`);
replaceMobileAnchor(bravaisStage, '        play: itemKey => displayRef.current?.layer.onPlayItem?.(itemKey),',
    `        play: itemKey => {
            const layer = displayRef.current?.layer;
            if (!layer?.onPlayItem) return;
            if (isIosNativeRuntime() && layer.keepListOnPlay) {
                const click = traceIosBravaisClick(itemKey, layer.key, useBravaisUiStore.getState().panelFor);
                layer.onPlayItem(itemKey, { shouldNavigateToPlayer: false, iosBravaisClickId: click });
                return;
            }
            layer.onPlayItem(itemKey);
        },`);
const bravaisLayer = 'src/library/suites/bravais/bravaisLayer.ts';
replaceMobileAnchor(bravaisLayer, "import type { BravaisLayerShape } from './bravaisWallShape';",
    "import type { BravaisLayerShape } from './bravaisWallShape';\nimport type { PlaybackNavigationOptions } from '../../../types/appPlayback';");
replaceMobileAnchor(bravaisLayer, '    onPlayItem?: (key: string) => void;',
    '    keepListOnPlay?: boolean;\n    onPlayItem?: (key: string, options?: PlaybackNavigationOptions) => void;');
const bravaisCollection = 'src/library/suites/bravais/BravaisCollection.tsx';
replaceMobileAnchor(bravaisCollection, "import type { SongResult } from '../../../types';",
    "import type { SongResult } from '../../../types';\nimport type { PlaybackNavigationOptions } from '../../../types/appPlayback';");
replaceMobileAnchor(bravaisCollection, '            onPlayItem: (key: string) => {',
    '            onPlayItem: (key: string, options?: PlaybackNavigationOptions) => {');
replaceMobileAnchor(bravaisCollection, '                latest.current.actions.playTrack(track);',
    '                latest.current.actions.playTrack(track, options);');
replaceMobileAnchor(bravaisCollection, '        onPlayItem: callbacks.onPlayItem,',
    "        keepListOnPlay: collection.source === 'local',\n        onPlayItem: callbacks.onPlayItem,");
replaceMobileAnchor(bravaisCollection, '    }), [callbacks, entries, focus.initialKey,',
    '    }), [callbacks, collection.source, entries, focus.initialKey,');

const collectionActions = 'src/library/core/collection/mutations/useCollectionActions.ts';
replaceMobileAnchor(collectionActions, "import type { SongResult } from '../../../../types';",
    "import type { SongResult } from '../../../../types';\nimport type { PlaybackNavigationOptions } from '../../../../types/appPlayback';");
replaceMobileAnchor(collectionActions, '    playTrack: (track: SongResult) => void;',
    '    playTrack: (track: SongResult, options?: PlaybackNavigationOptions) => void;');
replaceMobileAnchor(collectionActions, '        playTrack: (track: SongResult) => latest.current.port.playTrack(track, latest.current.view.contextTracks),',
    '        playTrack: (track: SongResult, options?: PlaybackNavigationOptions) => latest.current.port.playTrack(track, latest.current.view.contextTracks, options),');
const libraryPorts = 'src/library/core/shared/ports.contract.ts';
replaceMobileAnchor(libraryPorts, "import type { SongResult, StatusMessage } from '../../../types';",
    "import type { SongResult, StatusMessage } from '../../../types';\nimport type { PlaybackNavigationOptions } from '../../../types/appPlayback';");
replaceMobileAnchor(libraryPorts, '    playTrack(track: SongResult, queue: SongResult[]): void;',
    '    playTrack(track: SongResult, queue: SongResult[], options?: PlaybackNavigationOptions): void;');
replaceMobileAnchor('src/library/app/createLibraryPlaybackPort.ts', '    playTrack: (track, queue) => surface.onPlaySong(track, queue),',
    '    playTrack: (track, queue, options) => surface.onPlaySong(track, queue, undefined, undefined, options),');
replaceMobileAnchor('src/library/app/GridViewOverlayHost.tsx',
    '                onPlaySong: (track, queue) => surfaceProps.onPlaySong(track, queue, false, selectedCollection),',
    '                onPlaySong: (track, queue, _asFm, _from, options) => surfaceProps.onPlaySong(track, queue, false, selectedCollection, options),');
const libraryHomeContract = 'src/library/core/home/home.contract.ts';
replaceMobileAnchor(libraryHomeContract, "import type { FoliaPlaylistSummary } from '../../../types/foliaPlaylist';",
    "import type { FoliaPlaylistSummary } from '../../../types/foliaPlaylist';\nimport type { PlaybackNavigationOptions } from '../../../types/appPlayback';");
replaceMobileAnchor(libraryHomeContract, 'from?: GridViewCollectionDescriptor) => void;',
    'from?: GridViewCollectionDescriptor, options?: PlaybackNavigationOptions) => void;');
const homeModel = 'src/components/app/home/buildHomeModel.ts';
replaceMobileAnchor(homeModel, "import type { SongResult, StageSource } from '../../../types';",
    "import type { SongResult, StageSource } from '../../../types';\nimport type { PlaybackNavigationOptions } from '../../../types/appPlayback';");
replaceMobileAnchor(homeModel, '    playSong: (song: SongResult, queue?: SongResult[], isFmCall?: boolean) => void;',
    '    playSong: (song: SongResult, queue?: SongResult[], isFmCall?: boolean, options?: PlaybackNavigationOptions) => void;');
replaceMobileAnchor(homeModel, '            onPlaySong: (song, queue, isFmCall, from) => {',
    '            onPlaySong: (song, queue, isFmCall, from, options) => {');
replaceMobileAnchor(homeModel, '                playSong(song, queue, isFmCall);', '                playSong(song, queue, isFmCall, options);');

const appNavigation = 'src/hooks/useAppNavigation.ts';
replaceMobileAnchor(appNavigation, "import { useAppViewStore } from '../stores/useAppViewStore';",
    "import { useAppViewStore } from '../stores/useAppViewStore';\nimport { isIosNativeRuntime, traceIosLifecycle } from '../services/iosLocalMusic';");
replaceMobileAnchor(appNavigation, '    const restoreHistoryState = useCallback((state: NavigationHistoryState) => {',
    `    const restoreHistoryState = useCallback((state: NavigationHistoryState) => {
        if (isIosNativeRuntime()) {
            traceIosLifecycle(\`app:route view=\${state.view} index=\${getAppHistoryIndex(state)} collections=\${state.collection?.stack.length ?? 0}\`);
        }`);
const bootstrap = 'src/bootstrap.tsx';
replaceMobileAnchor(bootstrap, "import { installNativeDragGuard } from './utils/nativeDragGuard';",
    "import { installNativeDragGuard } from './utils/nativeDragGuard';\nimport { isIosNativeRuntime, traceIosLifecycle } from './services/iosLocalMusic';");
replaceMobileAnchor(bootstrap, '        noteFoliumFirstScreenMounted();',
    `        if (isIosNativeRuntime()) {
            traceIosLifecycle('app:mounted');
        }
        noteFoliumFirstScreenMounted();`);

const bravaisList = 'src/library/suites/bravais/BravaisListPanel.tsx';
replaceMobileAnchor(bravaisList, "import React, { useEffect, useMemo } from 'react';",
    "import React, { useEffect, useLayoutEffect, useMemo } from 'react';");
replaceMobileAnchor(bravaisList, "import { List, useListRef, type RowComponentProps } from 'react-window';",
    "import { List, useListCallbackRef, type RowComponentProps } from 'react-window';");
replaceMobileAnchor(bravaisList, "import { useTranslation } from 'react-i18next';",
    "import { useTranslation } from 'react-i18next';\nimport { isIosNativeRuntime } from '../../../services/iosLocalMusic';");
replaceMobileAnchor(bravaisList, 'export const BRAVAIS_LIST_ROW_HEIGHT = 44;',
    'export const BRAVAIS_LIST_ROW_HEIGHT = 44;\n\nconst iosListScrollPositions = new Map<string, number>();');
replaceMobileAnchor(bravaisList, '    const listRef = useListRef(null);',
    '    const [list, setList] = useListCallbackRef(null);');
replaceMobileAnchor(bravaisList, '    const items = layer.items;',
    `    const items = layer.items;
    const rememberScroll = isIosNativeRuntime() && layer.keepListOnPlay;
    const scrollElement = list?.element;
    useLayoutEffect(() => {
        if (rememberScroll && scrollElement) {
            scrollElement.scrollTop = iosListScrollPositions.get(layer.key) ?? 0;
        }
    }, [rememberScroll, layer.key, scrollElement]);`);
replaceMobileAnchor(bravaisList, '        if (!wallHoverKey) return;',
    "        if (!wallHoverKey || (rememberScroll && !window.matchMedia('(hover: hover)').matches)) return;");
replaceMobileAnchor(bravaisList, "        if (index >= 0) listRef.current?.scrollToRow({ index, align: 'smart', behavior: 'smooth' });\n    }, [items, listRef, wallHoverKey]);",
    "        if (index >= 0) list?.scrollToRow({ index, align: 'smart', behavior: 'smooth' });\n    }, [items, list, rememberScroll, wallHoverKey]);");
replaceMobileAnchor(bravaisList, '                        listRef={listRef}',
    `                        listRef={setList}
                        onScroll={rememberScroll ? event => {
                            iosListScrollPositions.set(layer.key, event.currentTarget.scrollTop);
                        } : undefined}`);
replaceMobileAnchor(bravaisList, '    const classes = [', "    const playOnTap = isIosNativeRuntime() && item.kind === 'track';\n    const classes = [");
replaceMobileAnchor(bravaisList, '            onClick={() => actions.locate(item.key)}\n            onDoubleClick={() => actions.play(item.key)}',
    '            onClick={() => playOnTap ? actions.play(item.key) : actions.locate(item.key)}\n            onDoubleClick={playOnTap ? undefined : () => actions.play(item.key)}');
const gridCollection = 'src/library/suites/grid/collection/GridView.tsx';
replaceMobileAnchor(gridCollection, "import { SidePanelList, TrackListItem } from '../../../../components/shared/SidePanelList';",
    `import { SidePanelList, TrackListItem } from '../../../../components/shared/SidePanelList';
import { isIosNativeRuntime } from '../../../../services/iosLocalMusic';
import { LOCAL_ALL_SONGS_ID } from '../../../core/home/localHomeModel';`);
replaceMobileAnchor(gridCollection, '    const [showSidePanel, setShowSidePanel] = useState(false);',
    "    const [showSidePanel, setShowSidePanel] = useState(() => isIosNativeRuntime() && collection?.source === 'local' && collection.id === LOCAL_ALL_SONGS_ID);");

const ponderHost = 'src/components/ponder/PonderHost.tsx';
replaceMobileAnchor(ponderHost, "import PagePonderTouchButton from './PagePonderTouchButton';",
    "import PagePonderTouchButton from './PagePonderTouchButton';\nimport { isIosNativeRuntime } from '../../services/iosLocalMusic';");
replaceMobileAnchor(ponderHost, '            <PagePonderTouchButton theme={theme} isDaylight={isDaylight} />',
    '            {!isIosNativeRuntime() && <PagePonderTouchButton theme={theme} isDaylight={isDaylight} />}');
const startupGate = 'src/hooks/useStartupExperienceGate.ts';
replaceMobileAnchor(startupGate, "import { useCallback, useEffect, useState } from 'react';",
    "import { useCallback, useEffect, useState } from 'react';\nimport { isIosNativeRuntime } from '../services/iosLocalMusic';");
replaceMobileAnchor(startupGate, '        hasSeenPonder: lastSeenPonderVersion !== null,',
    '        hasSeenPonder: isIosNativeRuntime() || lastSeenPonderVersion !== null,');
const generalSettings = 'src/components/modal/settings/pages/GeneralPage.tsx';
replaceMobileAnchor(generalSettings, 'export const OPTIONS: SettingsOptionDef[] = Object.values(O);',
    'export const OPTIONS: SettingsOptionDef[] = Object.values(O).filter(option => !isIosNativeRuntime() || option !== O.ponderTouchButton);');
replaceMobileAnchor(generalSettings, '                <Row option={O.ponderTouchButton} hint={t(\'options.ponderTouchButtonDesc\')}>',
    '                {!isIosNativeRuntime() && <Row option={O.ponderTouchButton} hint={t(\'options.ponderTouchButtonDesc\')}>');
replaceMobileAnchor(generalSettings, '                    <Toggle checked={ponder.showPonderTouchButton} onChange={ponder.setShowPonderTouchButton} />\n                </Row>',
    '                    <Toggle checked={ponder.showPonderTouchButton} onChange={ponder.setShowPonderTouchButton} />\n                </Row>}');
replaceMobileAnchor(generalSettings, "import { useTranslation } from 'react-i18next';",
    "import { useTranslation } from 'react-i18next';\nimport { isIosNativeRuntime } from '../../../../services/iosLocalMusic';");
const pagePonder = 'src/services/ponder/pagePonderTarget.ts';
replaceMobileAnchor(pagePonder, 'export const readVisiblePagePonderScope = (): PagePonderScope | null => {',
    'export const readVisiblePagePonderScope = (skipSettings = false): PagePonderScope | null => {');
replaceMobileAnchor(pagePonder, '        const targetId = element.dataset.ponderPageScope;',
    "        const targetId = element.dataset.ponderPageScope;\n        if (skipSettings && (targetId === 'settings-page' || targetId === 'help-page')) continue;");
replaceMobileAnchor(pagePonder, 'export const openPonderNavigation = (): void => {',
    `export const getPagePonderFromSettings = () => resolvePagePonderTarget(useAppViewStore.getState().view, readVisiblePagePonderScope(true));

export const openPagePonderFromSettings = (): void => {
    const target = getPagePonderFromSettings();
    if (!target) return;
    useSettingsModalStore.getState().closeSettings();
    usePonderStore.getState().openPonder(target);
};

export const openPonderNavigation = (): void => {`);
const helpPage = 'src/components/modal/settings/pages/HelpPage.tsx';
replaceMobileAnchor(helpPage, "import { openPonderNavigation } from '../../../../services/ponder/pagePonderTarget';",
    "import { getPagePonderFromSettings, openPagePonderFromSettings, openPonderNavigation } from '../../../../services/ponder/pagePonderTarget';\nimport { isIosNativeRuntime } from '../../../../services/iosLocalMusic';");
replaceMobileAnchor(helpPage, '                    onClick={openPonderNavigation}\n                />', `                    onClick={openPonderNavigation}
                />
                {isIosNativeRuntime() && getPagePonderFromSettings() && <Tile
                    testId="help-current-page-ponder"
                    icon={CircleHelp}
                    title={t('ponder.openPage')}
                    line={t('help.iosPageHint')}
                    onClick={openPagePonderFromSettings}
                />}`);
const ponderBasics = 'src/components/ponder/targets/basics/ponderBasics.target.ts';
replaceMobileAnchor(ponderBasics, "import type { PonderSceneScript, PonderTargetDefinition } from '../../../../types/ponder';",
    "import type { PonderSceneScript, PonderStep, PonderTargetDefinition } from '../../../../types/ponder';\nimport { isIosNativeRuntime } from '../../../../services/iosLocalMusic';");
const touchBulbSteps = `        { kind: 'highlight', id: 'markBulb', anchor: 'touchBulb', intensity: [0, 0.9], durationMs: 440, withPrevious: true },
        {
            kind: 'caption', id: 'touch',
            textKey: 'ponder.captions.onboarding.touchBulb',
            pointTo: { anchor: 'touchBulb' }, durationMs: 6200, withPrevious: true,
        },`;
replaceMobileAnchor(ponderBasics, touchBulbSteps, `        ...(isIosNativeRuntime() ? [
            { kind: 'caption', id: 'touch', textKey: 'help.iosGuideLocation', pointTo: { anchor: 'page' }, durationMs: 6200, withPrevious: true },
        ] satisfies PonderStep[] : [
${touchBulbSteps.split('\n').map(line => '    ' + line).join('\n')}
        ] satisfies PonderStep[]),`);
replaceMobileAnchor('src/i18n/locales/zh-CN.ts', '    "ponderDescription": "了解 Folia 的基本操作与运行逻辑",',
    '    "ponderDescription": "了解 Folia 的基本操作与运行逻辑",\n    "iosPageHint": "查看打开设置前所在页面的操作说明。",\n    "iosGuideLocation": "在 iPhone 或 iPad 上，打开「设置 → 帮助 → 思索当前页面」查看所在页面的操作说明。",');
replaceMobileAnchor('src/i18n/locales/en.ts', `    "ponderDescription": "Learn Folia's basic controls and operating model",`,
    `    "ponderDescription": "Learn Folia's basic controls and operating model",
    "iosPageHint": "Learn how to use the page you opened Settings from.",
    "iosGuideLocation": "On iPhone or iPad, open Settings → Help → Ponder this page for a guide to the page you were using.",`);
replaceMobileAnchor('src/i18n/locales/zh-CN.ts', '  "localMusic": {\n    "iosMatch":', '  "localMusic": {\n    "importNavigationFailed": "歌曲已导入。当前无法打开曲库，请从首页进入。",\n    "iosMatch":');
replaceMobileAnchor('src/i18n/locales/en.ts', '  "localMusic": {\n    "iosMatch":', '  "localMusic": {\n    "importNavigationFailed": "Songs were imported. Open your library from Home.",\n    "iosMatch":');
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
for (const [file, anchor] of [
    ['src/components/visualizer/usePlayerChrome.tsx', "className={`absolute ${lowerBackButton ? 'top-12' : 'top-6'}"],
    ['src/library/suites/grid/collection/GridView.tsx', "className={`absolute left-6 ${lowerBackButton"],
    ['src/library/suites/grid/artist/ArtistGridView.tsx', "className={`absolute ${lowerBackButton ? 'top-6' : 'top-0'}"],
    ['src/library/suites/grid/collection/GridView.tsx', 'className="absolute right-6 top-5 z-[70]'],
    ['src/library/suites/grid/artist/ArtistGridView.tsx', 'className="absolute right-6 top-5 z-[70]'],
]) replaceMobileAnchor(file, anchor, 'data-ios-top-control ' + anchor);
replaceMobileAnchor('src/components/modal/settings/navigation/SettingsCompactNav.tsx',
    '<div className="relative z-20 flex shrink-0', '<div data-ios-settings-nav className="relative z-20 flex shrink-0');
const gridHome = 'src/library/suites/grid/home/Grid3D.tsx';
replaceMobileAnchor(gridHome, 'className="items-center w-full max-w-7xl mx-auto',
    'data-ios-grid-toolbar className="items-center w-full max-w-7xl mx-auto');
replaceMobileAnchor(gridHome, 'className="absolute inset-0 flex items-center px-4 md:px-8 transition-transform',
    'data-ios-grid-search className="absolute inset-0 flex items-center px-4 md:px-8 transition-transform');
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
            env: cleanEnv({ VITE_FOLIA_FIXTURE: fixtureMode, VITE_FOLIA_IOS_LAYOUT: iosLayout, VITE_FOLIA_IOS_AUDIO: iosAudio }),
            encoding: 'utf8',
            maxBuffer: 64 * 1024 * 1024,
        });
    } catch (error) {
        out = `${error.stdout ?? ''}${error.stderr ?? ''}`;
        code = error.status ?? 1;
    }
    const lines = out.split('\n').filter(Boolean);
    const patchedSources = new Set(git(['ls-files', '-m', '-o', '--exclude-standard', 'src']).split('\n'));
    const mine = lines.filter(line => patchedSources.has(line.split('(')[0].replaceAll('\\', '/')));
    console.log(`  tsc 退出码 ${code}，共 ${lines.length} 行输出；本次改动相关 ${mine.length} 行`);
    for (const l of mine.slice(0, 20)) console.log(`    ${l}`);
    if (code !== 0 && mine.length > 0) throw new Error('iOS 补丁未通过类型检查');
    if (code !== 0 && mine.length === 0) console.log('    （基线本身有报错，与本次改动无关，前 5 行：）');
    if (code !== 0 && mine.length === 0) for (const l of lines.slice(0, 5)) console.log(`    ${l}`);
    if (mine.length > 0) throw new Error(`tsc 报在本次改动的文件上，见上面 ${mine.length} 行`);
}

step('4/6 构建（ELECTRON=true 让 base 变相对路径）');
console.log(`  移动样式布局: ${iosLayout}`);
run(NPM, ['run', 'build'], {
    cwd: REF,
    env: cleanEnv({ ELECTRON: 'true', VITE_FOLIA_FIXTURE: fixtureMode, VITE_FOLIA_IOS_LAYOUT: iosLayout, VITE_FOLIA_IOS_AUDIO: iosAudio }),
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

// 校验：移动样式与它依赖的标记都进了产物。规则全部挂在 html[data-folia-ios-layout='sonnet'] 下，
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
        baseCss: '--folia-ios-safe-top',
        playerCss: '--ios-bar-lift',
        landscapeCss: '--ios-landscape-bar',
        notices: 'data-ios-notices',
        status: 'data-ios-status',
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
    if (missing.length) throw new Error(`产物里缺少移动样式要用的标记: ${missing.join(', ')}`);
    layoutChecks = hits;
    console.log(`  校验：移动 CSS 与全部 ${Object.keys(tokens).length} 个标记都在产物里 ✓`);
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
    env: { ELECTRON: 'true', VITE_FOLIA_FIXTURE: fixtureMode, VITE_FOLIA_IOS_LAYOUT: iosLayout, VITE_FOLIA_IOS_AUDIO: iosAudio },
    sonnetRef: SONNET_SHA,
    webFiles: fileCount,
    webBytes: bytes,
    entry: 'index.html',
    fixture: ['debug/m2-sync.wav', 'debug/m2-sync.lrc'],
    serviceWorkerRemoved: Boolean(swTag),
    layoutChecks,
};
fs.mkdirSync(path.join(REPO, '.ai'), { recursive: true });
fs.writeFileSync(path.join(REPO, '.ai', 'm3-web-build.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');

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
