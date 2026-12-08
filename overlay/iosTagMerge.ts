// folia-ios: 原生标签写回 LocalSong 的纯决策逻辑。从 iosLocalMusic.ts / build-web.mjs 拆出，
// 让 node --test 能直接 import 断言「首次导入、旧库补扫、重启读回、手改后重扫」的字段行为。
// 仅 type-only import，运行时零依赖。
import type { LocalSong } from '../types';

/** 对齐 localMusicService.ts 的 EMBEDDED_METADATA_VERSION；字段契约变化时一起升级。 */
export const NATIVE_EMBEDDED_METADATA_VERSION = 7;

/**
 * 提取器版本：readTags 的字段契约（曲号/碟号/封面/译文歌词）变化时升级，
 * 旧修订自然失配，下次扫描自动补读。
 */
export const NATIVE_TAG_EXTRACTOR_VERSION = '5';

/** Swift FoliaDirectoryScanner.audioTags / FoliaLocal.readTags 的返回负载。 */
export interface NativeTagPayload {
    title?: string;
    artists?: string[];
    album?: string;
    trackNumber?: number;
    discNumber?: number;
    /** 原文歌词（USLT/©lyr/FLAC LYRICS），可能带或不带时间轴。 */
    lyrics?: string;
    /** 译文歌词（语言或描述判定为翻译的候选）。 */
    translationLyrics?: string;
    /** 歌词语言（BCP-47 小写，如 eng/chi）。 */
    lyricsLanguage?: string;
    /** 歌词是否含 [mm:ss] 时间轴标记。 */
    lyricsHasTimeline?: boolean;
    /** 内嵌封面（Base64，解码后按上游资源模型落 local_cover_assets）。 */
    coverBase64?: string;
    coverMime?: string;
    coverStatus?: 'present' | 'absent' | 'unavailable' | 'oversized';
}

export type PreparedNativeCoverStatus = NonNullable<NativeTagPayload['coverStatus']> | 'preserve';
export type NativeCoverUpdate = Exclude<PreparedNativeCoverStatus, 'present'> | Blob;

/** buildImportedMetadataSnapshot 的返回（此处只声明用到的形状，避免运行时依赖）。 */
export interface NativeTagSnapshot {
    title: string;
    titleSource: 'embedded' | 'filename';
    artistNames: string[];
    albumName?: string;
}

/** 修订 = 提取器版本 + 音频大小 + 修改时间；任一变化即需要重读标签。 */
export const nativeTagRevisionFor = (fileSize: number | undefined, fileLastModified: number | undefined): string => (
    `${NATIVE_TAG_EXTRACTOR_VERSION}:${fileSize}:${fileLastModified}`
);

/**
 * 把一次成功的 readTags 结果写入曲目记录。判定镜像上游 hydrateSongMetadata：
 * - importedMetadata 整体覆盖（逐字段回退已由 buildImportedMetadataSnapshot 完成）；
 * - 标题只在 titleOrigin === 'import' 时跟随新值，保留手改标题与在线覆盖；
 * - 曲号/碟号/内嵌歌词/译文歌词以「成功读取」为准：字段缺失即视为已删除；
 * - 读取失败不走这里，旧值保留（只有成功扫描才能确认字段删除）。
 */
export function applyNativeTagsToSong(
    song: LocalSong,
    tags: NativeTagPayload,
    revision: string,
    snapshot: NativeTagSnapshot,
): void {
    song.importedMetadata = snapshot;
    if (song.titleOrigin === 'import') {
        song.title = snapshot.title;
    }
    song.trackNumber = tags.trackNumber;
    song.discNumber = tags.discNumber;
    song.embeddedMetadataVersion = NATIVE_EMBEDDED_METADATA_VERSION;
    const lyrics = tags.lyrics?.trim() || undefined;
    song.embeddedLyricsContent = lyrics;
    song.hasEmbeddedLyrics = Boolean(lyrics);
    const translationLyrics = tags.translationLyrics?.trim() || undefined;
    song.embeddedTranslationLyricsContent = translationLyrics;
    song.hasEmbeddedTranslationLyrics = Boolean(translationLyrics);
    song.nativeTagRevision = revision;
}

/**
 * 将本次扫描的标签并回事务内读取的最新记录。封面读取或写盘失败时保留旧引用，
 * 并清空修订号，让下一次扫描重试同一个源文件。
 */
export function copyIosTags(
    target: LocalSong,
    source: LocalSong,
    coverStatus: PreparedNativeCoverStatus,
    prior?: LocalSong,
): void {
    target.importedMetadata = source.importedMetadata;
    if (target.titleOrigin === 'import') {
        target.title = source.importedMetadata.title;
    }
    target.nativeTagRevision = source.nativeTagRevision;
    target.trackNumber = source.trackNumber;
    target.discNumber = source.discNumber;
    target.embeddedMetadataVersion = source.embeddedMetadataVersion;
    target.hasEmbeddedLyrics = source.hasEmbeddedLyrics;
    target.embeddedLyricsContent = source.embeddedLyricsContent;
    target.hasEmbeddedTranslationLyrics = source.hasEmbeddedTranslationLyrics;
    target.embeddedTranslationLyricsContent = source.embeddedTranslationLyricsContent;
    if (coverStatus === 'unavailable'
        || (coverStatus === 'present' && (source.localCoverNeedsAssetMigration || !source.localCoverAssetId))) {
        target.nativeTagRevision = undefined;
        return;
    }
    if (target.localCoverSource === 'folder'
        || target.localCoverAssetId !== prior?.localCoverAssetId
        || target.localCoverSource !== prior?.localCoverSource) return;
    if (coverStatus === 'present') {
        target.localCoverAssetId = source.localCoverAssetId;
        target.localCoverSource = 'embedded';
        target.localCoverNeedsAssetMigration = undefined;
    } else if (coverStatus === 'absent' && target.localCoverSource === 'embedded') {
        target.localCoverAssetId = undefined;
        target.localCoverSource = undefined;
        target.localCoverNeedsAssetMigration = undefined;
    }
}

/** 目录重扫时把技术字段并回既有记录；用户手选歌词与前台标题不被覆盖。 */
export function mergeIosNativeSong(prior: LocalSong, fresh: LocalSong): LocalSong {
    const merged: LocalSong = { ...prior };
    merged.filePath = fresh.filePath;
    merged.mimeType = fresh.mimeType;
    merged.fileSize = fresh.fileSize;
    merged.duration = fresh.duration;
    merged.fileLastModified = fresh.fileLastModified;
    merged.nativeAudioRef = fresh.nativeAudioRef;
    merged.nativeLyricRef = fresh.nativeLyricRef;
    merged.nativeRootName = fresh.nativeRootName;
    merged.nativeRelativePath = fresh.nativeRelativePath;
    merged.folderName = fresh.folderName;
    if (!prior.hasManualLyricSelection) {
        merged.hasLocalLyrics = fresh.hasLocalLyrics;
        merged.localLyricsContent = fresh.localLyricsContent;
        merged.localLyricsOrigin = fresh.localLyricsOrigin;
    }
    return merged;
}
