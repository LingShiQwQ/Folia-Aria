// folia-ios: iOS 本地导入层。构建时由 scripts/build-web.mjs 复制到上游检出的
// src/services/iosLocalMusic.ts，配合 localMusicService.ts 的原生分支使用。
//
// 分工：原生侧（ios/App/App/FoliaLocal.swift）用系统文件选择器把音频和同名歌词
// 复制进 Documents/FoliaLibrary，只回传沙盒相对引用（ref）；这里把 ref 变成
// LocalSong 记录存进 IndexedDB，播放时再把 ref 读成字节做成 Blob URL 喂给 <audio>。
// 为什么不存 URL：Capacitor 的 localhost:// 资源与 Blob URL 都不是跨启动稳定的标识，
// 只有沙盒路径可以长期保存（对照 Android 移植里「只记 ref：端口每次启动都变」）。
import type { LocalSong } from '../types';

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
}

export interface FoliaPickResult {
    cancelled: boolean;
    picked: number;
    copied: number;
    tracks: FoliaNativeTrack[];
    failures: Array<{ file: string; error: string }>;
}

export interface FoliaLibraryFile {
    ref: string;
    size: number;
    modifiedAt: number;
}

interface FoliaLocalPlugin {
    pickAudio?: (options?: { expectedRootName?: string }) => Promise<FoliaPickResult>;
    readFile?: (options: { ref: string }) => Promise<{ ref: string; data: string; size: number }>;
    listLibrary?: () => Promise<{ files: FoliaLibraryFile[] }>;
    importFixture?: (options?: { audioName?: string; lyricName?: string }) => Promise<FoliaPickResult>;
    removeTrack?: (options: { ref: string }) => Promise<{ removed: boolean; ref: string }>;
}

const LOG_PREFIX = '[folia-ios-local]';
const LOG_LIMIT = 60;

function nativePlugin(): FoliaLocalPlugin | null {
    const holder = (window as unknown as { Capacitor?: { Plugins?: Record<string, unknown> } }).Capacitor;
    const plugin = holder?.Plugins?.FoliaLocal as FoliaLocalPlugin | undefined;
    return plugin ?? null;
}

/** 只在真的注入过原生插件时成立；Windows 浏览器验证时由测试代码注入同名假插件。 */
export function isIosNativeRuntime(): boolean {
    return nativePlugin() !== null;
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
        return null;
    }
}

/** 歌词文本：去掉 BOM，统一换行，交给上游 parseLyricsByFormat。 */
export async function nativeLyricText(ref: string): Promise<string | null> {
    const buffer = await nativeBytesForRef(ref);
    if (!buffer) return null;
    const text = new TextDecoder('utf-8').decode(new Uint8Array(buffer)).replace(/^\uFEFF/, '');
    if (!text.trim()) return null;
    return text.replace(/\r\n?/g, '\n');
}

export async function nativeFileForRef(ref: string, fileName: string, mimeType: string): Promise<File | null> {
    const buffer = await nativeBytesForRef(ref);
    if (!buffer) return null;
    return new File([buffer], fileName, { type: mimeType || 'application/octet-stream' });
}

// Blob URL 按 ref 缓存：同一首重播、暂停、来回拖动都不必再跨桥读一遍字节。
const audioUrls = new Map<string, string>();

export async function nativeAudioUrlForRef(ref: string, mimeType: string): Promise<string | null> {
    const cached = audioUrls.get(ref);
    if (cached) return cached;
    const buffer = await nativeBytesForRef(ref);
    if (!buffer) return null;
    const url = URL.createObjectURL(new Blob([buffer], { type: mimeType || 'application/octet-stream' }));
    audioUrls.set(ref, url);
    noteNativeStep(`blob:${ref} ${buffer.byteLength} 字节`);
    return url;
}

export function dropNativeAudioUrl(ref: string): void {
    const url = audioUrls.get(ref);
    if (url) {
        URL.revokeObjectURL(url);
        audioUrls.delete(ref);
    }
}

/**
 * 原生曲目 → LocalSong。歌词不在这里填（要异步读），由调用方补 hasLocalLyrics /
 * localLyricsContent；`localLyricsFormat` 有意留空：上游的类型里没有 'lrc' 这一项。
 */
export function buildNativeSong(track: FoliaNativeTrack, meta: { title?: string; artist?: string }): LocalSong {
    const baseName = track.fileName.replace(/\.[^.]+$/, '');
    const title = meta.title || track.title || baseName;
    const artistNames = meta.artist ? [meta.artist] : [];
    return {
        id: track.id,
        fileName: track.fileName,
        filePath: `iOS/FoliaLibrary/${track.ref}`,
        duration: track.duration,
        fileSize: track.fileSize,
        fileLastModified: track.addedAt,
        mimeType: track.mimeType,
        addedAt: track.addedAt,
        title,
        titleOrigin: 'import',
        importedMetadata: { title, titleSource: 'filename', artistNames },
        folderName: 'iOS 文件选择器',
        nativeAudioRef: track.ref,
        nativeLyricRef: track.lyricRef,
        hasManualLyricSelection: false,
        noAutoMatch: false,
    };
}
