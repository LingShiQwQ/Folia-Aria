import { iosPlugin } from './iosRuntime.ts';
import { recordPageEvent } from './iosPageLog';
// folia-ios: iOS 本地导入层。构建时由 scripts/build-web.mjs 复制到上游检出的
// src/services/iosLocalMusic.ts，配合 localMusicService.ts 的原生分支使用。
//
// 共享目录记录只保存来源标识和相对路径，播放时读取原文件。旧库的平面 ref 仍可读取。
import type { LocalSong, SongResult } from '../types';
import { serializeEnhancedLrc } from '../utils/lyrics/enhancedLrcSerializer';
import { decodeLyricFileBytes } from '../utils/lyrics/lyricFileDecoding';
import { buildImportedMetadataSnapshot } from '../utils/localSongMetadata';
import { applyNativeTagsToSong, nativeTagRevisionFor, type NativeCoverUpdate, type NativeTagPayload } from './iosTagMerge';

export const MAX_NATIVE_COVER_BYTES = 8 * 1024 * 1024;

export interface FoliaNativeTrack {
    id: string;
    fileName: string;
    ref: string;
    fileSize: number;
    mimeType: string;
    title: string;
    addedAt: number;
    duration: number;
    lyricRef?: string;
    /** 整目录导入才有：所选根目录名 + 相对路径，曲目的稳定身份。 */
    rootName?: string;
    relativePath?: string;
    /** 源文件（选择器里的原文件）的大小与修改时间，用于重复扫描时判断是否要更新。 */
    sourceSize?: number;
    sourceModifiedAt?: number;
    lyricSize?: number;
    tagsDeferred?: boolean;
}

export interface FoliaPickResult {
    cancelled: boolean;
    picked: number;
    copied: number;
    tracks: FoliaNativeTrack[];
    failures: Array<{ file: string; error: string }>;
}

/** 整目录导入的返回：扫描到的音频数、成功入库数、目录数、是否被上限截断。 */
export interface FoliaFolderResult {
    cancelled: boolean;
    root: string;
    scanned: number;
    indexed: number;
    directories: number;
    truncated: boolean;
    tracks: FoliaNativeTrack[];
    failures: Array<{ file: string; error: string }>;
}

export type IosFolderImportOutcome =
    | { kind: 'cancelled' | 'failed' }
    | { kind: 'imported'; snapshot: Promise<LocalSong[]> };

export interface FoliaLibraryFile {
    ref: string;
    size: number;
    modifiedAt: number;
}

interface FoliaLocalPlugin {
    pickAudio?: (options?: { expectedRootName?: string }) => Promise<FoliaPickResult>;
    pickFolder?: (options?: { sourceID?: string }) => Promise<FoliaFolderResult>;
    trace?: (options: { line: string }) => Promise<void>;
    showDiagnostics?: () => Promise<void>;
    readFile?: (options: { ref: string }) => Promise<{ ref: string; data: string; size: number }>;
    readTags?: (options: { ref: string }) => Promise<NativeTagPayload>;
    coverAsset?: (options: NativeCoverRequest) => Promise<{ exists?: boolean; size?: number }>;
    searchMatchMetadata?: (options: { query: string; limit: number }) => Promise<{ tracks: DeezerTrack[] }>;
    writeMatch?: (options: { id: string; fileName: string; part: MatchPart; metadata?: string; lyrics?: string; cover?: string; ext?: string; removeCover?: boolean }) => Promise<void>;
    listLibrary?: () => Promise<{ files: FoliaLibraryFile[] }>;
    importFixture?: (options?: { audioName?: string; lyricName?: string }) => Promise<FoliaPickResult>;
    removeTrack?: (options: { ref: string }) => Promise<{ removed: boolean; ref: string }>;
}

type NativeCoverRequest =
    | { action: 'clear' }
    | { action: 'has' | 'remove'; assetId: string }
    | { action: 'write'; assetId: string; mime: string; data: string };

const LOG_PREFIX = '[folia-ios-local]';
const LOG_LIMIT = 60;

function nativePlugin(): FoliaLocalPlugin | null {
    return iosPlugin<FoliaLocalPlugin>('FoliaLocal');
}

/** 只在真的注入过原生插件时成立；Windows 浏览器验证时由测试代码注入同名假插件。 */
export function isIosNativeRuntime(): boolean {
    return nativePlugin() !== null;
}

export function hasIosDiagnostics(): boolean {
    return typeof nativePlugin()?.showDiagnostics === 'function';
}

export async function showIosDiagnostics(): Promise<void> {
    const plugin = nativePlugin();
    if (!plugin?.showDiagnostics) throw new Error('No native log viewer');
    await plugin.showDiagnostics();
}

export function hasNativeCoverStorage(): boolean {
    return typeof nativePlugin()?.coverAsset === 'function';
}

export function accessNativeCoverAsset(request: NativeCoverRequest): Promise<{ exists?: boolean; size?: number }> {
    const plugin = nativePlugin();
    if (!plugin?.coverAsset) return Promise.reject(new Error('iOS cover storage is unavailable'));
    return plugin.coverAsset(request);
}

export async function writeNativeCoverAsset(assetId: string, cover: Blob, mime: string): Promise<number> {
    if (cover.size > MAX_NATIVE_COVER_BYTES) throw new Error('iOS cover exceeds the storage limit');
    const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',', 2)[1]);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(cover);
    });
    const saved = await accessNativeCoverAsset({ action: 'write', assetId, mime, data });
    if (saved.size !== cover.size) throw new Error('iOS cover write returned an unexpected size');
    return saved.size;
}

interface DeezerTrack {
    id: number;
    title: string;
    duration?: number;
    artist?: { id: number; name: string };
    album?: { id: number; title: string; cover_medium?: string };
}

export async function searchIosMatchMetadata(query: string, limit: number): Promise<SongResult[]> {
    const plugin = nativePlugin();
    if (!plugin?.searchMatchMetadata) throw new Error('Deezer search requires the iOS match bridge');
    const { tracks } = await plugin.searchMatchMetadata({ query: query.replace(/\s+-\s+/g, ' '), limit });
    return tracks.filter(track => Number.isSafeInteger(track.id) && track.title).map(track => ({
        id: track.id,
        name: track.title,
        artists: track.artist?.name ? [{ id: track.artist.id, name: track.artist.name }] : [],
        album: {
            id: track.album?.id ?? 0,
            name: track.album?.title ?? '',
            coverUrl: track.album?.cover_medium,
        },
        durationMs: (track.duration ?? 0) * 1000,
    }));
}

const pageStartedAt = Math.round(performance.timeOrigin || (Date.now() - performance.now()));
export function traceIosLifecycle(message: string): void {
    const line = `page=${pageStartedAt} ${message}`;
    if (isIosNativeRuntime()) recordPageEvent(line);
    console.log(`[folia-lifecycle] ${line}`);
    void nativePlugin()?.trace?.({ line }).catch(() => undefined);
}

export function installIosLifecycleTrace(): void {
    if (!isIosNativeRuntime()) return;
    const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
    traceIosLifecycle(`document:start kind=${navigation?.type ?? 'unknown'}`);
    const recordTerminations = () => {
        const count = (window as Window & { foliaWebTerminations?: number }).foliaWebTerminations;
        if (count !== undefined) traceIosLifecycle(`app:web-terminations count=${count}`);
    };
    window.addEventListener('folia:web-terminations', recordTerminations);
    recordTerminations();
    window.addEventListener('folia:memory', () => traceIosLifecycle('app:memory-warning'));
    window.addEventListener('webglcontextlost', () => traceIosLifecycle('document:context-lost'), true);
    window.addEventListener('pagehide', () => traceIosLifecycle('document:pagehide'));
    document.addEventListener('visibilitychange', () => traceIosLifecycle(`document:visibility visible=${!document.hidden}`));
    window.addEventListener('folia-database-version-change', () => {
        traceIosLifecycle('document:database-reload');
    });
    window.addEventListener('error', event => {
        traceIosLifecycle(`document:error kind=${event.error?.name ?? 'Error'} line=${event.lineno} column=${event.colno}`);
    });
    window.addEventListener('unhandledrejection', event => {
        const kind = event.reason instanceof Error ? event.reason.name : typeof event.reason;
        traceIosLifecycle(`document:unhandled-rejection kind=${kind}`);
    });
}

let bravaisClickSequence = 0;

export function traceIosBravaisClick(layerKey: string, panelKey: string | null): number {
    const clickId = ++bravaisClickSequence;
    traceIosLifecycle(`bravais:play click=${clickId} open=${layerKey === panelKey}`);
    return clickId;
}

/** 步骤日志同时进控制台和 window 数组，供自动化断言导入到底走到哪一步。 */
export function noteNativeStep(message: string): void {
    const line = `${LOG_PREFIX} ${message}`;
    console.log(line);
    const store = window as unknown as { __foliaIosLocalLog?: string[] };
    const log = store.__foliaIosLocalLog ?? (store.__foliaIosLocalLog = []);
    log.push(line);
    if (log.length > LOG_LIMIT) log.splice(0, log.length - LOG_LIMIT);
}

export function nativeStepLog(): string[] {
    return (window as unknown as { __foliaIosLocalLog?: string[] }).__foliaIosLocalLog ?? [];
}

function requirePlugin(method: keyof FoliaLocalPlugin): never {
    throw new Error(`FoliaLocal.${String(method)} 不可用（原生插件没注册成功）`);
}

export async function pickNativeAudio(expectedRootName?: string): Promise<FoliaPickResult> {
    const plugin = nativePlugin();
    if (!plugin?.pickAudio) requirePlugin('pickAudio');
    noteNativeStep('pick:start');
    const result = await plugin!.pickAudio!({ expectedRootName });
    noteNativeStep(`pick:result cancelled=${result.cancelled} picked=${result.picked} copied=${result.copied} failures=${result.failures?.length ?? 0}`);
    return {
        cancelled: result.cancelled === true,
        picked: result.picked ?? 0,
        copied: result.copied ?? 0,
        tracks: result.tracks ?? [],
        failures: result.failures ?? [],
    };
}

/** 整目录导入：选一次音乐根目录，递归扫描与逐目录歌词配对都在原生侧完成。 */
export async function pickNativeFolder(sourceID?: string): Promise<FoliaFolderResult> {
    const plugin = nativePlugin();
    if (!plugin?.pickFolder) requirePlugin('pickFolder');
    noteNativeStep('folder:start');
    const result = await plugin.pickFolder!({ sourceID });
    noteNativeStep(`folder:result cancelled=${result.cancelled} root=${result.root} scanned=${result.scanned} indexed=${result.indexed} directories=${result.directories} truncated=${result.truncated} failures=${result.failures?.length ?? 0}`);
    return {
        cancelled: result.cancelled === true,
        root: result.root ?? '',
        scanned: result.scanned ?? 0,
        indexed: result.tracks?.length ?? 0,
        directories: result.directories ?? 0,
        truncated: result.truncated === true,
        tracks: result.tracks ?? [],
        failures: result.failures ?? [],
    };
}

/** 原生侧是否已经支持目录导入；不支持时上层退回多选文件的老路径。 */
export function hasNativeFolderPicker(): boolean {
    return nativePlugin()?.pickFolder !== undefined;
}

/** 把构建产物里自带的测试曲当作一次真实导入跑一遍（模拟器没有人工文件选择器）。 */
export async function importNativeFixture(audioName?: string, lyricName?: string): Promise<FoliaPickResult> {
    const plugin = nativePlugin();
    if (!plugin?.importFixture) requirePlugin('importFixture');
    noteNativeStep('fixture:start');
    const result = await plugin.importFixture!({ audioName, lyricName });
    noteNativeStep(`fixture:result cancelled=${result.cancelled} picked=${result.picked} copied=${result.copied} failures=${result.failures?.length ?? 0}`);
    return {
        cancelled: result.cancelled === true,
        picked: result.picked ?? 0,
        copied: result.copied ?? 0,
        tracks: result.tracks ?? [],
        failures: result.failures ?? [],
    };
}

export async function listNativeLibrary(): Promise<FoliaLibraryFile[]> {
    const plugin = nativePlugin();
    if (!plugin?.listLibrary) return [];
    const result = await plugin.listLibrary();
    return result?.files ?? [];
}

export async function removeNativeTrack(ref: string): Promise<boolean> {
    const plugin = nativePlugin();
    if (!plugin?.removeTrack) return false;
    const result = await plugin.removeTrack({ ref });
    noteNativeStep(`remove:${ref} removed=${result?.removed === true}`);
    return result?.removed === true;
}

function decodeBase64(base64: string): ArrayBuffer {
    const binary = atob(base64);
    const buffer = new ArrayBuffer(binary.length);
    const bytes = new Uint8Array(buffer);
    for (let index = 0; index < binary.length; index += 1) {
        bytes[index] = binary.charCodeAt(index);
    }
    return buffer;
}

export async function nativeBytesForRef(ref: string): Promise<ArrayBuffer | null> {
    const plugin = nativePlugin();
    if (!plugin?.readFile) return null;
    try {
        const result = await plugin.readFile({ ref });
        if (!result?.data) return null;
        return decodeBase64(result.data);
    } catch (error) {
        noteNativeStep(`read:${ref} 失败 ${String(error)}`);
        if (ref.startsWith('shared/')) throw error;
        return null;
    }
}

/** 歌词文本：去掉 BOM，统一换行，交给上游 parseLyricsByFormat。 */
export async function nativeLyricText(ref: string): Promise<string | null> {
    const buffer = await nativeBytesForRef(ref);
    if (!buffer) return null;
    const text = await decodeLyricFileBytes(new Uint8Array(buffer));
    return text.trim() ? text : null;
}

export async function nativeFileForRef(ref: string, fileName: string, mimeType: string): Promise<File | null> {
    const buffer = await nativeBytesForRef(ref);
    if (!buffer) return null;
    return new File([buffer], fileName, { type: mimeType || 'application/octet-stream' });
}

export async function nativeAudioUrlForRef(ref: string, mimeType: string): Promise<string | null> {
    const buffer = await nativeBytesForRef(ref);
    if (!buffer) return null;
    const url = URL.createObjectURL(new Blob([buffer], { type: mimeType || 'application/octet-stream' }));
    // The upstream audio deck owns and revokes each playback URL on track change.
    noteNativeStep(`blob:${ref} ${buffer.byteLength} 字节`);
    return url;
}

/**
 * 异步补读原生曲目的文件标签（文档第 2 节）：标题/艺术家/专辑经 buildImportedMetadataSnapshot
 * 逐字段回退，曲号/碟号/内嵌歌词/译文歌词按读取结果写回，封面走内容寻址资源模型
 * （localCoverAssetId，列表只传引用）。修订未变化直接跳过；读取失败由调用方记录，旧值保留。
 */
export async function refreshNativeTags(
    song: LocalSong, fallback: { title?: string; artist?: string },
): Promise<NativeCoverUpdate | undefined> {
    const plugin = nativePlugin();
    if (!song.nativeAudioRef || !plugin?.readTags) return;
    const revision = nativeTagRevisionFor(song.fileSize, song.fileLastModified);
    if (song.nativeTagRevision === revision && !song.localCoverNeedsAssetMigration) return;
    const tags = await plugin.readTags({ ref: song.nativeAudioRef });
    const snapshot = buildImportedMetadataSnapshot({
        fileName: song.fileName, fallbackTitle: fallback.title, fallbackArtist: fallback.artist,
        embeddedTitle: tags.title, embeddedArtists: tags.artists, embeddedAlbum: tags.album,
    });
    applyNativeTagsToSong(song, tags, revision, snapshot);
    if (tags.lyricsLanguage || tags.lyricsHasTimeline !== undefined) {
        noteNativeStep(`标签 ${song.fileName} 歌词语言=${tags.lyricsLanguage ?? '-'} 时间轴=${tags.lyricsHasTimeline ? '有' : '无'}`);
    }
    if (song.localCoverSource === 'folder') return 'preserve';
    if (tags.coverStatus && tags.coverStatus !== 'present') return tags.coverStatus;
    if (tags.coverBase64) {
        if (tags.coverBase64.length > Math.ceil(MAX_NATIVE_COVER_BYTES / 3) * 4) return 'oversized';
        try {
            const bytes = decodeBase64(tags.coverBase64);
            if (bytes.byteLength > MAX_NATIVE_COVER_BYTES) return 'oversized';
            if (bytes.byteLength > 0) {
                return new Blob([bytes], { type: tags.coverMime || 'image/jpeg' });
            }
        } catch (error) {
            noteNativeStep(`封面 ${song.fileName} 处理失败 ${String(error)}`);
        }
    }
    return 'unavailable';
}

/** 原生曲目 → LocalSong 的初始记录。标签为空时按文件名生成初始快照；refreshNativeTags
 * 成功后 importedMetadata 会整体换成内嵌标签快照。`localLyricsFormat` 有意留空：
 * 上游的类型里没有 'lrc' 这一项，旁挂歌词由调用方补 hasLocalLyrics / localLyricsContent。 */
export function buildNativeSong(track: FoliaNativeTrack, meta: { title?: string; artist?: string }): LocalSong {
    const snapshot = buildImportedMetadataSnapshot({
        fileName: track.fileName,
        fallbackTitle: meta.title || track.title,
        fallbackArtist: meta.artist,
    });
    return {
        id: track.id,
        fileName: track.fileName,
        filePath: track.relativePath ? `${track.rootName}/${track.relativePath}` : `iOS/FoliaLibrary/${track.ref}`,
        duration: track.duration,
        fileSize: track.fileSize,
        fileLastModified: track.sourceModifiedAt ?? track.addedAt,
        mimeType: track.mimeType,
        addedAt: track.addedAt,
        title: snapshot.title,
        titleOrigin: 'import',
        importedMetadata: snapshot,
        folderName: track.rootName ? `iOS 目录：${track.rootName}` : 'iOS 文件选择器',
        nativeAudioRef: track.ref,
        nativeLyricRef: track.lyricRef,
        nativeRootName: track.rootName,
        nativeRelativePath: track.relativePath,
        hasManualLyricSelection: false,
        noAutoMatch: false,
    };
}

const matchParts = ['metadata', 'lyrics', 'cover'] as const;
export type MatchPart = typeof matchParts[number];
type MatchOutput = { part: MatchPart; state: 'written' | 'absent' | 'failed' };
const pendingExports = new Map<string, Promise<MatchOutput[]>>();
const exportBySong = new WeakMap<LocalSong, Promise<MatchOutput[]>>();

async function writeMatchPart(
    plugin: FoliaLocalPlugin, song: LocalSong, part: MatchPart,
): Promise<MatchOutput> {
    const request = { id: song.id, fileName: song.fileName, part };
    const write = (value: Partial<Parameters<NonNullable<FoliaLocalPlugin['writeMatch']>>[0]>) => {
        if (!plugin.writeMatch) throw new Error('Missing iOS match export bridge');
        return plugin.writeMatch({ ...request, ...value });
    };
    try {
        if (part === 'metadata') {
            const metadata = JSON.stringify({ fileName: song.fileName, title: song.title, onlineMetadata: song.onlineMetadata,
                useOnlineCover: song.useOnlineCover, lyricsSource: song.lyricsSource,
                lyricSource: song.matchedLyricsSource, lyricSongId: song.matchedLyricsSongId,
                instrumental: song.matchedIsPureMusic }, null, 2);
            await write({ metadata });
        } else if (part === 'lyrics') {
            const lyrics = song.matchedLyrics && (song.lyricsSource === 'online' || song.lyricsSource === undefined)
                ? serializeEnhancedLrc(song.matchedLyrics) : undefined;
            await write({ lyrics });
            if (!lyrics) return { part, state: 'absent' };
        } else {
            const url = song.useOnlineCover !== false ? song.onlineMetadata?.coverUrl : undefined;
            if (!url) {
                if (song.useOnlineCover === false) await write({ removeCover: true });
                return { part, state: 'absent' };
            }
            const { fetchCoverBlob } = await import('./coverCache');
            const image = await fetchCoverBlob(url);
            const extensions: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png',
                'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif' };
            const ext = extensions[image.type.split(';')[0].toLowerCase()];
            if (!ext || !image.size || image.size > 16 * 1024 * 1024) throw new Error('Unsupported or oversized cover');
            const cover = await new Promise<string>((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(String(reader.result).split(',')[1]);
                reader.onerror = () => reject(reader.error);
                reader.readAsDataURL(image);
            });
            await write({ cover, ext });
        }
        return { part, state: 'written' };
    } catch (error) {
        noteNativeStep(`导出匹配文件失败 id=${song.id} part=${part}：${String(error)}`);
        return { part, state: 'failed' };
    }
}

/** 同一曲目的完整导出和重试共用队列。 */
function queueMatchExport(id: string, run: () => Promise<MatchOutput[]>) {
    const work = (pendingExports.get(id) ?? Promise.resolve([])).then(run);
    pendingExports.set(id, work);
    void work.finally(() => { if (pendingExports.get(id) === work) pendingExports.delete(id); });
    return work;
}

export function exportIosMatch(song: LocalSong | undefined): void {
    const plugin = nativePlugin();
    if (!plugin || !song?.nativeAudioRef) return;
    const work = queueMatchExport(song.id, async () => {
        const outputs: MatchOutput[] = [];
        for (const part of matchParts) outputs.push(await writeMatchPart(plugin, song, part));
        return outputs;
    });
    exportBySong.set(song, work);
}

export interface IosMatchExport {
    title: string;
    result: Promise<MatchOutput[]>;
    retry: (part: MatchPart) => Promise<MatchOutput>;
}

let exportNotice: IosMatchExport | null = null;
const exportListeners = new Set<() => void>();
export function getIosMatchExport() { return exportNotice; }
export function subscribeIosMatchExport(listener: () => void) {
    exportListeners.add(listener);
    return () => { exportListeners.delete(listener); };
}
export function dismissIosMatchExport() {
    exportNotice = null;
    exportListeners.forEach(listener => listener());
}

export function reportIosMatchExport(song: LocalSong | undefined): void {
    const plugin = nativePlugin();
    const result = song && exportBySong.get(song);
    if (!plugin || !song || !result) return;
    exportNotice = {
        title: song.title,
        result,
        async retry(part) {
            const [output] = await queueMatchExport(song.id, async () => {
                try {
                    const { readLocalSong } = await import('./repositories/localSongRepository');
                    const latest = await readLocalSong(song.id);
                    if (latest?.nativeAudioRef) return [await writeMatchPart(plugin, latest, part)];
                } catch (error) {
                    noteNativeStep(`读取匹配记录失败 id=${song.id}：${String(error)}`);
                }
                return [{ part, state: 'failed' }];
            });
            return output;
        },
    };
    exportListeners.forEach(listener => listener());
}
