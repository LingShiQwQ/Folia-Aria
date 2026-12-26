import type { LocalSong } from '../types';
import { appDatabase } from './appDatabase';
import { MAX_NATIVE_COVER_BYTES, noteNativeStep } from './iosLocalMusic';
import { copyIosTags, mergeIosNativeSong, type NativeCoverUpdate, type PreparedNativeCoverStatus } from './iosTagMerge';
import {
    deleteUnreferencedLocalCoverAssets, prepareLocalCoverBlob, prepareLocalSongsCoverAssets,
} from './localCoverAssetService';
import { putLocalSongs } from './repositories/localSongRepository';
import { prefetchImportAssignmentLookup } from './localLibraryImportLookup';
import { computeImportedAssignments } from '../utils/localLibraryImportAssignment';
import { createLocalLibraryEntityId } from './localLibraryCatalogInternals';

const BATCH_TRACK_LIMIT = 16;
const BATCH_COVER_LIMIT = 16 * 1024 * 1024;

export interface IosImportRow {
    song: LocalSong;
    prior?: LocalSong;
    cover?: NativeCoverUpdate;
    shared: boolean;
}

async function prepareIosCovers(batch: IosImportRow[]): Promise<LocalSong[]> {
    const coverRows: LocalSong[] = [];
    for (const { song, cover } of batch) {
        if (!(cover instanceof Blob)) continue;
        const prepared = await prepareLocalCoverBlob(cover);
        coverRows.push({
            ...song,
            localCoverAssetId: prepared?.assetId,
            localCoverNeedsAssetMigration: !prepared?.assetId,
        });
    }
    if (coverRows.length === 0) return coverRows;
    try {
        return await prepareLocalSongsCoverAssets(coverRows);
    } catch (error) {
        noteNativeStep(`批次封面写入失败 ${String(error)}`);
        return coverRows.map(row => ({ ...row, localCoverNeedsAssetMigration: true }));
    }
}

/** 平面重扫和共享目录共用批次。这里只跨批累计可入库的轻量记录。 */
export async function saveIosImportRows(rows: AsyncIterable<IosImportRow>): Promise<{
    songs: LocalSong[];
    added: number;
    failure?: { error: unknown };
}> {
    const songs: LocalSong[] = [];
    let added = 0;
    let batch: IosImportRow[] = [];
    let bytes = 0;

    async function flush(): Promise<void> {
        if (batch.length === 0) return;
        const pending = batch;
        const batchSize = pending.length;
        const stagedBytes = bytes;
        batch = [];
        bytes = 0;
        const covers = await prepareIosCovers(pending);
        const coverById = new Map(covers.map(song => [song.id, song]));
        const cleanup = new Set(covers.flatMap(row => row.localCoverAssetId ? [row.localCoverAssetId] : []));
        const committed = await appDatabase.transaction('rw', [
            appDatabase.local_music, appDatabase.local_library_entities, appDatabase.local_library_assignments,
        ], async () => {
            const latestRows = await appDatabase.local_music.bulkGet(pending.map(({ song }) => song.id));
            const records: LocalSong[] = [];
            const inserted: LocalSong[] = [];
            pending.forEach(({ song, prior, cover, shared }, index) => {
                const latest = latestRows[index];
                if (!latest && prior) return;
                if (latest && latest.nativeAudioRef !== song.nativeAudioRef) return;
                if (latest && prior && (latest.fileSize !== prior.fileSize
                    || latest.fileLastModified !== prior.fileLastModified)) return;
                let target = { ...song };
                if (latest) {
                    target = shared ? mergeIosNativeSong(latest, song) : {
                        ...latest, fileSize: song.fileSize, fileLastModified: song.fileLastModified,
                    };
                }
                if (cover !== undefined) {
                    const status: PreparedNativeCoverStatus = cover instanceof Blob ? 'present' : cover;
                    const prepared = coverById.get(song.id) ?? song;
                    copyIosTags(target, prepared, status, prior);
                    if (status === 'present' && prepared.localCoverNeedsAssetMigration) {
                        noteNativeStep(`封面 ${song.fileName} 写入失败，重扫时重试`);
                    }
                }
                const oldId = latest?.localCoverAssetId;
                if (oldId && oldId !== target.localCoverAssetId) cleanup.add(oldId);
                records.push(target);
                if (!latest) inserted.push(target);
            });
            // Commit new rows with their catalog entries. A reload between batches
            // must not start a whole-library repair. Leave rescans' assignments alone.
            if (inserted.length) {
                const lookup = await prefetchImportAssignmentLookup(inserted, true);
                const { assignments, created } = computeImportedAssignments(
                    inserted, lookup, true, createLocalLibraryEntityId,
                );
                if (created.length) await appDatabase.local_library_entities.bulkPut(created);
                await appDatabase.local_library_assignments.bulkPut(assignments);
            }
            await putLocalSongs(records);
            return { records, inserted: inserted.length };
        }).then(result => {
            for (const row of result.records) {
                if (row.localCoverAssetId) cleanup.delete(row.localCoverAssetId);
            }
            return result;
        }).finally(async () => {
            pending.length = 0;
            await deleteUnreferencedLocalCoverAssets(cleanup).catch(error => {
                noteNativeStep(`清理旧封面失败 ${String(error)}`);
            });
        });
        songs.push(...committed.records);
        added += committed.inserted;
        noteNativeStep(`封面批次 曲目=${batchSize} 暂存字节=${stagedBytes} 写入可用=${covers.filter(row => !row.localCoverNeedsAssetMigration).length} 入库=${committed.records.length}`);
    }

    try {
        for await (const row of rows) {
            batch.push(row);
            bytes += row.cover instanceof Blob ? row.cover.size : 0;
            // 为下一次原生读取预留一张图的容量。
            if (batch.length >= BATCH_TRACK_LIMIT || bytes > BATCH_COVER_LIMIT - MAX_NATIVE_COVER_BYTES) {
                await flush();
                await new Promise(resolve => setTimeout(resolve, 0));
            }
        }
        await flush();
        return { songs, added };
    } catch (error) {
        return { songs, added, failure: { error } };
    }
}
