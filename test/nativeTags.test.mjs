// 原生标签写回回归（文档第 2 节验收）：首次导入、旧库补扫、手改后重扫、
// 无标签成功读取清字段、同名文件独立、事务合并保留手选歌词与封面引用。
import test from 'node:test';
import assert from 'node:assert/strict';
import {
    NATIVE_EMBEDDED_METADATA_VERSION,
    NATIVE_TAG_EXTRACTOR_VERSION,
    applyNativeTagsToSong,
    copyIosTags,
    mergeIosNativeSong,
    nativeTagRevisionFor,
} from '../overlay/iosTagMerge.ts';

const baseSong = (overrides = {}) => ({
    id: 'dir-1',
    fileName: '01.mp3',
    title: '01',
    titleOrigin: 'import',
    importedMetadata: { title: '01', titleSource: 'filename', artistNames: ['未知艺术家'] },
    nativeAudioRef: 'shared/u1/01.mp3',
    nativeTagRevision: undefined,
    hasManualLyricSelection: false,
    ...overrides,
});

const embeddedSnapshot = {
    title: '歌名',
    titleSource: 'embedded',
    artistNames: ['歌手甲', '歌手乙'],
    albumName: '专辑',
};

test('extractor revision pins the field contract and file identity', () => {
    assert.equal(NATIVE_TAG_EXTRACTOR_VERSION, '4');
    assert.equal(NATIVE_EMBEDDED_METADATA_VERSION, 7);
    assert.equal(nativeTagRevisionFor(1234, 5678), '4:1234:5678');
    // 提取器升级后旧修订必然失配 → 下次扫描补读；文件大小或修改时间变化同样失配。
    assert.notEqual(nativeTagRevisionFor(1234, 5678), '3:1234:5678');
    assert.notEqual(nativeTagRevisionFor(1234, 5678), nativeTagRevisionFor(1235, 5678));
    assert.notEqual(nativeTagRevisionFor(1234, 5678), nativeTagRevisionFor(1234, 5679));
});

test('first import writes tags and updates the filename-following title', () => {
    const song = baseSong();
    applyNativeTagsToSong(song, {
        title: '歌名',
        artists: ['歌手甲', '歌手乙'],
        album: '专辑',
        trackNumber: 3,
        discNumber: 1,
        lyrics: '[00:01.00]第一句',
        translationLyrics: 'first line',
        lyricsLanguage: 'eng',
        lyricsHasTimeline: true,
    }, '2:100:200', embeddedSnapshot);
    assert.equal(song.title, '歌名');
    assert.deepEqual(song.importedMetadata, embeddedSnapshot);
    assert.equal(song.trackNumber, 3);
    assert.equal(song.discNumber, 1);
    assert.equal(song.embeddedMetadataVersion, NATIVE_EMBEDDED_METADATA_VERSION);
    assert.equal(song.hasEmbeddedLyrics, true);
    assert.equal(song.embeddedLyricsContent, '[00:01.00]第一句');
    assert.equal(song.hasEmbeddedTranslationLyrics, true);
    assert.equal(song.embeddedTranslationLyricsContent, 'first line');
    assert.equal(song.nativeTagRevision, '2:100:200');
});

test('manual rename survives rescan while metadata still refreshes', () => {
    const song = baseSong({
        title: '我改的标题',
        titleOrigin: 'manual-match',
        localOnlineMetadata: { source: 'netease', songId: 's1', title: '在线标题' },
    });
    applyNativeTagsToSong(song, { title: '歌名', album: '专辑' }, '2:100:200', embeddedSnapshot);
    assert.equal(song.title, '我改的标题');            // 前台标题保留手改值
    assert.equal(song.importedMetadata.title, '歌名'); // 资料快照照常更新
    assert.equal(song.titleOrigin, 'manual-match');
});

test('successful read without tags clears stale embedded fields', () => {
    const song = baseSong({
        trackNumber: 9,
        discNumber: 2,
        hasEmbeddedLyrics: true,
        embeddedLyricsContent: '旧歌词',
        hasEmbeddedTranslationLyrics: true,
        embeddedTranslationLyricsContent: '旧译文',
        nativeTagRevision: '1:100:200',
    });
    applyNativeTagsToSong(song, {}, '2:100:200', {
        title: '01',
        titleSource: 'filename',
        artistNames: ['未知艺术家'],
    });
    assert.equal(song.trackNumber, undefined);
    assert.equal(song.discNumber, undefined);
    assert.equal(song.hasEmbeddedLyrics, false);
    assert.equal(song.embeddedLyricsContent, undefined);
    assert.equal(song.hasEmbeddedTranslationLyrics, false);
    assert.equal(song.embeddedTranslationLyricsContent, undefined);
    assert.equal(song.nativeTagRevision, '2:100:200'); // 已确认「无标签」，同修订不再重读
    // 空白歌词视同缺失。
    applyNativeTagsToSong(song, { lyrics: '   ', translationLyrics: '\n' }, '2:100:201', {
        title: '01', titleSource: 'filename', artistNames: ['未知艺术家'],
    });
    assert.equal(song.hasEmbeddedLyrics, false);
    assert.equal(song.hasEmbeddedTranslationLyrics, false);
});

test('two files both named 01 keep independent identities', () => {
    const first = baseSong({ id: 'dir-1', fileName: '01.mp3' });
    const second = baseSong({ id: 'dir-2', fileName: '01.mp3', nativeAudioRef: 'shared/u2/01.mp3' });
    applyNativeTagsToSong(first, { title: '甲曲', artists: ['甲'] }, '2:1:1',
        { title: '甲曲', titleSource: 'embedded', artistNames: ['甲'] });
    applyNativeTagsToSong(second, { title: '乙曲', artists: ['乙'], trackNumber: 7 }, '2:2:2',
        { title: '乙曲', titleSource: 'embedded', artistNames: ['乙'] });
    assert.equal(first.title, '甲曲');
    assert.equal(second.title, '乙曲');
    assert.equal(second.trackNumber, 7);
    assert.equal(first.trackNumber, undefined);
    assert.equal(first.nativeTagRevision, '2:1:1');
    assert.equal(second.nativeTagRevision, '2:2:2');
});

test('copyIosTags carries every new field including a persisted cover reference', () => {
    const target = baseSong();
    const source = baseSong({
        title: '歌名',
        importedMetadata: embeddedSnapshot,
        trackNumber: 3,
        discNumber: 1,
        embeddedMetadataVersion: NATIVE_EMBEDDED_METADATA_VERSION,
        hasEmbeddedLyrics: true,
        embeddedLyricsContent: '[00:01]第一句',
        hasEmbeddedTranslationLyrics: true,
        embeddedTranslationLyricsContent: 'first line',
        localCoverAssetId: 'sha256:abc',
        localCoverSource: 'embedded',
        nativeTagRevision: '2:100:200',
    });
    copyIosTags(target, source, 'present');
    assert.equal(target.title, '歌名');
    assert.equal(target.trackNumber, 3);
    assert.equal(target.discNumber, 1);
    assert.equal(target.embeddedMetadataVersion, NATIVE_EMBEDDED_METADATA_VERSION);
    assert.equal(target.hasEmbeddedLyrics, true);
    assert.equal(target.embeddedLyricsContent, '[00:01]第一句');
    assert.equal(target.hasEmbeddedTranslationLyrics, true);
    assert.equal(target.embeddedTranslationLyricsContent, 'first line');
    assert.equal(target.localCoverAssetId, 'sha256:abc');
    assert.equal(target.localCoverSource, 'embedded');
    assert.equal(target.localCoverNeedsAssetMigration, undefined);
    assert.equal(target.nativeTagRevision, '2:100:200');

    // 手改标题的目标不因复制而改标题，但资料快照照抄。
    const manual = baseSong({ title: '我改的标题', titleOrigin: 'manual-match' });
    copyIosTags(manual, source, 'present');
    assert.equal(manual.title, '我改的标题');
    assert.equal(manual.importedMetadata.title, '歌名');
});

test('confirmed cover removal clears only an unchanged embedded cover', () => {
    const prior = baseSong({
        localCoverAssetId: 'old', localCoverSource: 'embedded', localCoverNeedsAssetMigration: true,
    });
    const source = baseSong({ nativeTagRevision: '3:1234:5678' });
    const removed = { ...prior };
    copyIosTags(removed, source, 'absent', prior);
    assert.equal(removed.localCoverAssetId, undefined);
    assert.equal(removed.localCoverSource, undefined);
    assert.equal(removed.localCoverNeedsAssetMigration, undefined);
    assert.equal(removed.nativeTagRevision, source.nativeTagRevision);
    for (const [status, latest] of [
        ['unavailable', { ...prior }],
        ['absent', { ...prior, localCoverAssetId: 'changed' }],
        ['absent', { ...prior, localCoverSource: 'folder' }],
        ['present', { ...prior, localCoverSource: 'folder' }],
    ]) {
        const oldId = latest.localCoverAssetId;
        const oldSource = latest.localCoverSource;
        copyIosTags(latest, { ...source, localCoverAssetId: 'new' }, status, prior);
        assert.equal(latest.localCoverAssetId, oldId);
        assert.equal(latest.localCoverSource, oldSource);
    }
});

test('failed cover write retains a valid reference and invalidates the scan revision', () => {
    const old = baseSong({ localCoverAssetId: 'old', localCoverSource: 'embedded', nativeTagRevision: '3:1234:5678' });
    const candidate = baseSong({
        localCoverAssetId: 'new', localCoverNeedsAssetMigration: true, nativeTagRevision: old.nativeTagRevision,
    });
    const row = { ...old };
    copyIosTags(row, candidate, 'present', old);
    assert.equal(row.localCoverAssetId, 'old');
    assert.equal(row.localCoverNeedsAssetMigration, undefined);
    assert.equal(row.nativeTagRevision, undefined);
    copyIosTags(row, { ...candidate, localCoverNeedsAssetMigration: undefined }, 'present', row);
    assert.equal(row.localCoverAssetId, 'new');
    assert.equal(row.nativeTagRevision, old.nativeTagRevision);
});

test('only an unavailable cover invalidates the current revision when keeping the old asset', () => {
    const revision = nativeTagRevisionFor(1234, 5678);
    const prior = baseSong({ localCoverAssetId: 'old', localCoverSource: 'embedded' });
    const source = baseSong({ importedMetadata: embeddedSnapshot, nativeTagRevision: revision });
    for (const [status, expectedRevision] of [['unavailable', undefined], ['oversized', revision], ['preserve', revision]]) {
        const row = { ...prior };
        copyIosTags(row, source, status, prior);
        assert.equal(row.importedMetadata, embeddedSnapshot);
        assert.equal(row.localCoverAssetId, 'old');
        assert.equal(row.nativeTagRevision, expectedRevision);
    }
});

test('mergeIosNativeSong keeps user lyric selection and takes technical fields', () => {
    const prior = baseSong({
        filePath: '旧路径',
        fileSize: 100,
        duration: 1000,
        hasManualLyricSelection: true,
        hasLocalLyrics: true,
        localLyricsContent: '手选歌词',
        localLyricsOrigin: 'local',
        title: '手改标题',
    });
    const fresh = baseSong({
        filePath: '新路径',
        fileSize: 200,
        duration: 2000,
        fileLastModified: 300,
        hasLocalLyrics: true,
        localLyricsContent: '旁挂歌词',
        localLyricsOrigin: 'local',
        title: '文件名标题',
    });
    const merged = mergeIosNativeSong(prior, fresh);
    assert.equal(merged.filePath, '新路径');
    assert.equal(merged.fileSize, 200);
    assert.equal(merged.duration, 2000);
    assert.equal(merged.fileLastModified, 300);
    assert.equal(merged.title, '手改标题');            // 前台标题保留
    assert.equal(merged.localLyricsContent, '手选歌词'); // 手选歌词保留
    assert.equal(merged.localLyricsOrigin, 'local');
});

test('mergeIosNativeSong adopts sidecar lyrics when nothing was manually chosen', () => {
    const prior = baseSong({
        hasManualLyricSelection: false,
        hasLocalLyrics: true,
        localLyricsContent: '旧旁挂歌词',
    });
    const fresh = baseSong({
        hasLocalLyrics: true,
        localLyricsContent: '新旁挂歌词',
        localLyricsOrigin: 'local',
    });
    const merged = mergeIosNativeSong(prior, fresh);
    assert.equal(merged.localLyricsContent, '新旁挂歌词');
    assert.equal(merged.localLyricsOrigin, 'local');
});
