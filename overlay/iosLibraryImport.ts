import type { LocalSong } from '../types';
import { setStatusMessage } from '../stores/useStatusMessageStore';
import { runLocalFolderMutation } from './localLibraryFolderIgnore';
import { pickNativeAudio, pickNativeFolder, hasNativeFolderPicker, importNativeFixture, listNativeLibrary, buildNativeSong, refreshNativeTags, nativeLyricText, nativeAudioUrlForRef, nativeFileForRef, noteNativeStep, traceIosLifecycle, type IosFolderImportOutcome } from './iosLocalMusic';
import { readLocalSongs } from './repositories/localSongRepository';
import { mergeIosNativeSong, type NativeCoverUpdate } from './iosTagMerge';
import { saveIosImportRows, type IosImportRow } from './iosLibraryPersistence';

export function createIosLibraryImport(
    extractMetadataFromFilename: (name: string) => { title?: string; artist?: string },
    notifyLocalMusicUpdated: (snapshot?: Promise<LocalSong[]>) => void,
) {
    function describeIosWriteFailure(count: number, error: unknown): string {
        return `已写入 ${count} 首，其余曲目因批次保存失败未完成，请重试（${String(error)}）`;
    }
    async function rescanIosFolder(folder: string, report?: (message: string, failed: boolean) => void): Promise<LocalSong[]> {
        const songs = await readLocalSongs();
        const ids = new Set(songs.filter(song => song.folderName === folder && song.nativeAudioRef?.startsWith("shared/")).map(song => song.nativeAudioRef!.split("/")[1]));
        const updated: LocalSong[] = [];
        const failures: string[] = [];
        for (const id of ids) {
            try {
                updated.push(...await importIosNativeLibraryContents("picker", (message, failed) => {
                    if (failed) failures.push(message);
                    else report?.(message, false);
                }, id));
            } catch (error) { failures.push(folder + " (" + id + ") " + String(error)); }
        }
        const flat = songs.filter(row => row.folderName === folder && row.nativeAudioRef && !row.nativeAudioRef.startsWith("shared/"));
        if (flat.length > 0) {
            const files = await listNativeLibrary().catch(error => {
                failures.push("读取曲库文件状态失败 " + String(error));
                return [];
            });
            const byRef = new Map(files.map(file => [file.ref, file]));
            async function* rows(): AsyncGenerator<IosImportRow> {
                for (const prior of flat) {
                    const file = prior.nativeAudioRef ? byRef.get(prior.nativeAudioRef) : undefined;
                    const song = file ? { ...prior, fileSize: file.size, fileLastModified: file.modifiedAt * 1000 } : { ...prior };
                    try {
                        const cover = await refreshNativeTags(song, extractMetadataFromFilename(song.fileName));
                        if (cover !== undefined) yield { song, prior, cover, shared: false };
                    } catch (error) { failures.push("读取标签失败 " + song.fileName + " " + String(error)); }
                }
            }
            const { songs: committed, failure } = await saveIosImportRows(rows());
            updated.push(...committed);
            if (failure) failures.push(describeIosWriteFailure(committed.length, failure.error));
        }
        if (updated.length > 0) notifyLocalMusicUpdated();
        if (failures.length) {
            const text = "重扫遇到 " + failures.length + " 项错误：" + failures[0];
            if (report) report(text, true);
            else setStatusMessage({ type: "error", text });
        }
        return updated;
    }
    /**
     * 把原生侧选中的曲目写成 LocalSong 并存库。
     * 容器里有 pickFolder 时走整目录扫描（递归 + 同目录配对歌词 + 稳定 id），否则退回多选文件选择器。
     */
    async function importIosNativeLibrary(source: 'picker' | 'fixture' = 'picker', report?: (message: string, failed: boolean) => void, sourceID?: string, onOutcome?: (result: IosFolderImportOutcome) => void): Promise<LocalSong[]> {
        return runLocalFolderMutation(() => importIosNativeLibraryContents(source, report, sourceID, onOutcome, true));
    }
    async function importIosNativeLibraryContents(source: "picker" | "fixture", report?: (message: string, failed: boolean) => void, sourceID?: string, onOutcome?: (result: IosFolderImportOutcome) => void, notify = false): Promise<LocalSong[]> {
        const folderMode = source !== 'fixture' && hasNativeFolderPicker();
        const result = source === 'fixture' ? await importNativeFixture() : folderMode ? await pickNativeFolder(sourceID) : await pickNativeAudio();
        if (result.cancelled) {
            onOutcome?.({ kind: "cancelled" });
            noteNativeStep(`${source}:用户在文件选择器里取消了`);
            return [];
        }
        if (result.tracks.length === 0) {
            onOutcome?.({ kind: "failed" });
            report?.(result.failures[0] ? `${result.failures[0].file}：${result.failures[0].error}` : folderMode ? "这个目录里没有能读的音频文件。" : "请选择音频文件，歌词可以和音频一起导入。", true);
            noteNativeStep(`${source}:没拿到可导入的音频`);
            return [];
        }
        traceIosLifecycle(`folder:index-start tracks=${result.tracks.length}`);
        const existing = await readLocalSongs();
        const byId = new Map(existing.map((song) => [song.id, song] as const));
        const knownRefs = new Set(existing.map((song) => song.nativeAudioRef).filter(Boolean));
        async function* rows(): AsyncGenerator<IosImportRow> {
            for (const track of result.tracks) {
                // 文件选择器路径没有相对路径，副本名相同就跳过；目录扫描的 id 由根目录+相对路径决定，必须走更新分支。
                const prior = track.relativePath ? byId.get(track.id) : undefined;
                if (!track.relativePath && knownRefs.has(track.ref)) {
                    noteNativeStep(`${source}:跳过已导入的 ${track.fileName}`);
                    continue;
                }
                const fallback = extractMetadataFromFilename(track.fileName);
                const fresh = buildNativeSong(track, fallback);
                if (track.lyricRef) {
                    try {
                        const lyric = await nativeLyricText(track.lyricRef);
                        if (lyric) {
                            fresh.hasLocalLyrics = true;
                            fresh.localLyricsContent = lyric;
                            fresh.localLyricsOrigin = 'sidecar';
                            noteNativeStep(`${source}:歌词 ${track.relativePath || track.fileName} ${lyric.length} 字符`);
                        }
                    } catch (error) {
                        result.failures.push({ file: track.relativePath || track.fileName, error: `读取歌词失败：${String(error)}` });
                        fresh.nativeLyricRef = prior?.nativeLyricRef ?? fresh.nativeLyricRef;
                        fresh.hasLocalLyrics = prior?.hasLocalLyrics ?? false;
                        fresh.localLyricsContent = prior?.localLyricsContent;
                        fresh.localLyricsOrigin = prior?.localLyricsOrigin;
                    }
                }
                const song = prior ? mergeIosNativeSong(prior, fresh) : fresh;
                let cover: NativeCoverUpdate | undefined;
                if (!track.tagsDeferred) {
                    try { cover = await refreshNativeTags(song, fallback); }
                    catch (error) { result.failures.push({ file: track.fileName, error: "读取标签失败：" + String(error) }); }
                }
                if (!track.relativePath) knownRefs.add(track.ref);
                yield { song, prior, cover, shared: Boolean(track.relativePath) };
            }
        }
        const { songs: changed, added, failure } = await saveIosImportRows(rows());
        const updated = changed.length - added;
        if (failure && changed.length === 0) onOutcome?.({ kind: "failed" });
        const snapshot = onOutcome && (!failure || changed.length > 0) ? readLocalSongs() : undefined;
        if (snapshot) onOutcome?.({ kind: "imported", snapshot });
        if (notify && changed.length > 0) notifyLocalMusicUpdated(snapshot);
        traceIosLifecycle(`folder:index-finish added=${added} updated=${updated} failures=${result.failures.length}`);
        noteNativeStep(`${source}:入库 新增 ${added} 首 / 更新 ${updated} 首`);
        const parts: string[] = [];
        if (failure) parts.push(describeIosWriteFailure(changed.length, failure.error));
        else {
            if (added) parts.push(`新增 ${added} 首`);
            if (updated) parts.push(`更新 ${updated} 首`);
        }
        if (!parts.length) parts.push("曲库没有变化");
        if ('truncated' in result && result.truncated) parts.push("音频超过单次上限，只导入了一部分");
        if (result.failures.length) parts.push(`${result.failures.length} 个文件失败：${result.failures[0].file} ${result.failures[0].error}`);
        if (report) report(parts.join("；"), Boolean(failure) || result.failures.length > 0);
        else if (failure) setStatusMessage({ type: "error", text: parts.join("；") });
        return changed;
    }

    return { importIosNativeLibrary, rescanIosFolder };
}

export async function iosAudioUrlForSong(song: LocalSong): Promise<string | null> {
    if (!song.nativeAudioRef) return null;
    return nativeAudioUrlForRef(song.nativeAudioRef, song.mimeType);
}

export async function iosFileForSong(song: LocalSong): Promise<File | null> {
    if (!song.nativeAudioRef) return null;
    return nativeFileForRef(song.nativeAudioRef, song.fileName, song.mimeType);
}
