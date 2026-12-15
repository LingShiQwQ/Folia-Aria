export function patchOnlineMatch(replace) {
    const lyricDir = 'src/components/modal/lyric-match/';
    const lyrics = lyricDir + 'LyricMatchWindow.tsx';
    const preview = lyricDir + 'LyricPreviewPanel.tsx';
    replace(preview, "    let subLineText = '';",
        `    const shownLine = currentLine ?? lyricData.lines[0];
    const romanization = shownLine?.romanization?.trim();
    const showRomanization = romanization && romanization !== shownLine?.fullText.trim()
        && romanization !== shownLine?.translation?.trim();
    let subLineText = '';`);
    replace(preview, '                        {/* 第二行：翻译或下一句 (带有行切换淡入淡出动效) */}',
        `                        {showRomanization && (
                            <p data-subtitle-track="romanization" className="w-full truncate text-xs leading-5 opacity-80">
                                {romanization}
                            </p>
                        )}
                        {/* Prefer the current line's tracks to an unrelated next line. */}`);
    replace(preview, 'className="w-full h-5 flex items-center justify-center overflow-hidden mt-1.5"',
        'hidden={!!showRomanization && !isTranslation} className="w-full h-5 flex items-center justify-center overflow-hidden mt-1.5"');
    const metadata = 'src/components/modal/LocalSongMetadataMatchDialog.tsx';
    replace(lyrics, "import { useTranslation } from 'react-i18next';",
        "import { useTranslation } from 'react-i18next';\nimport { useIosMatchDialog } from '../iosMatchDialog';");
    replace(metadata, "import { useMemo, useRef, useState } from 'react';",
        "import { useEffect, useMemo, useRef, useState } from 'react';\nimport { describeMatchFailure, iosMatchSources, useIosMatchDialog } from './iosMatchDialog';");
    replace(lyrics, '    const [isSaving, setIsSaving] = useState(false);',
        "    const match = useIosMatchDialog('lyrics');\n    const [isSaving, setIsSaving] = useState(false);");
    replace(metadata, '    const { t } = useTranslation();',
        "    const { t } = useTranslation();\n    const match = useIosMatchDialog('metadata');");
    replace(metadata, "    const [useOnlineMetadata, setUseOnlineMetadata] = useState(song.titleOrigin !== 'import');",
        "    const [useOnlineMetadata, setUseOnlineMetadata] = useState(match.ios || song.titleOrigin !== 'import');");
    replace(metadata, `    const previewTitle = useOnlineMetadata && selected?.title ? selected.title : currentTitle;
    const previewArtist = useOnlineMetadata && selectedArtist ? selectedArtist : currentArtist;
    const previewAlbum = useOnlineMetadata && selected?.album?.name ? selected.album.name : currentAlbum;
    const previewCoverUrl = useOnlineCover && selected?.coverUrl ? selected.coverUrl : currentCoverUrl;`,
        `    const previewTitle = (useOnlineMetadata ? selected?.title : song.importedMetadata.title) || currentTitle;
    const previewArtist = (useOnlineMetadata ? selectedArtist : song.importedMetadata.artistNames.join(', ')) || t('localMusic.unknownArtist');
    const previewAlbum = (useOnlineMetadata ? selected?.album?.name : song.importedMetadata.albumName) || t('localMusic.unknownAlbum');
    const previewCoverUrl = useOnlineCover && selected?.coverUrl ? selected.coverUrl : localCoverUrl;`);

    for (const [file, kind, candidate] of [[lyrics, 'lyrics', 'selectedResult'], [metadata, 'metadata', 'selected']]) {
        const outer = kind === 'lyrics' ? '            data-folia-keyboard-window=' : '        <div data-folia-keyboard-window=';
        const attributes = `ref={match.rootRef} data-ios-match={match.ios ? '${kind}' : undefined} data-match-page={match.previewOpen && ${candidate} ? 'preview' : 'search'}`;
        replace(file, outer, kind === 'lyrics' ? `            ${attributes}\n${outer}` : `        <div ${attributes} data-folia-keyboard-window=`);
    }

    replace(lyrics, '                data-ponder="lyric-match"',
        '                data-match-window role="dialog" aria-modal="true" aria-labelledby="folia-lyric-match-title" data-ponder="lyric-match"');
    replace(lyrics, "overAllLayers ? 'z-[200]' : 'z-50'",
        "overAllLayers ? 'z-[200]' : match.ios ? 'z-[160]' : 'z-50'");
    replace(lyrics, '<div className={`px-6 py-4 border-b', '<div data-match-header className={`px-6 py-4 border-b');
    replace(lyrics, '<h2 className=', '<h2 id="folia-lyric-match-title" ref={match.headingRef} tabIndex={match.ios ? -1 : undefined} className=');
    replace(lyrics, '                        onClick={onClose}\n                        className={`p-2',
        "                        aria-label={t('localMusic.cancel')}\n                        onClick={onClose}\n                        className={`p-2");
    replace(lyrics, '<div className="flex-1 flex min-h-0 overflow-hidden">',
        '<div data-match-body className="flex-1 flex min-h-0 overflow-hidden">');
    replace(lyrics, '<div className={`w-[62%]', '<div data-match-list className={`w-[62%]');
    replace(lyrics, '<div className="p-4">', '<div data-match-search className="p-4">');
    replace(lyrics, '<div className={`flex border-b', '<div data-match-source className={`flex border-b');
    replace(lyrics, '                                            onClick={() => search.setSource(id)}',
        '                                            aria-pressed={source === id} disabled={isSaving}\n                                            onClick={() => search.setSource(id)}');
    replace(lyrics, '                                className="flex gap-3"', '                                data-match-form className="flex gap-3"');
    replace(lyrics, '<div className={`flex-1 flex items-center gap-3 rounded-2xl', '<div data-match-field className={`flex-1 flex items-center gap-3 rounded-2xl');
    replace(lyrics, '                                        autoFocus', '                                        autoFocus={!match.ios}\n                                        aria-label={t(\'localMusic.searchForSong\')}');
    replace(lyrics, '                                    disabled={isSearching}', '                                    disabled={isSearching || isSaving || !query.trim()}');
    replace(lyrics, '<div className="flex-1 overflow-y-auto custom-scrollbar px-4 pb-4">',
        '<div data-match-scroll ref={match.resultsRef} className="flex-1 overflow-y-auto custom-scrollbar px-4 pb-4">');
    replace(lyrics, '                            ) : results.length === 0 ? (',
        `                            ) : search.failure ? (
                                <p role="alert" className="p-4 text-sm">{t('localMusic.iosMatch.' + search.failure)}</p>
                            ) : results.length === 0 ? (`);
    replace(lyrics, '                                            <div\n                                                key={resultKey}\n                                                onClick={() => search.setSelectedResult(result)}',
        `                                            <button
                                                key={resultKey}
                                                type="button" aria-pressed={selectedKey === resultKey} disabled={isSaving}
                                                onClick={event => {
                                                    search.setSelectedResult(result);
                                                    match.showPreview(event.currentTarget);
                                                }}`);
    replace(lyrics, 'className={`flex items-center gap-3 p-3 rounded-lg cursor-pointer', 'className={`flex w-full text-left items-center gap-3 p-3 rounded-lg cursor-pointer');
    replace(lyrics, '                                            </div>\n                                        );', '                                            </button>\n                                        );');
    replace(lyrics, '<div className={`w-[38%]', '<div data-match-preview className={`w-[38%]');
    replace(lyrics, '                        {/* Upper section:', `                        {match.ios && <button type="button" data-match-back ref={match.previewRef} onClick={match.showSearch}>
                            {t('localMusic.iosMatch.back')}
                        </button>}
                        {/* Upper section:`);
    replace(lyrics, '<div className="flex flex-col items-center justify-start w-full flex-1', '<div data-match-preview-info className="flex flex-col items-center justify-start w-full flex-1');
    replace(lyrics, '<div className="w-32 h-32 min-h-[64px]', '<div data-match-cover className="w-32 h-32 min-h-[64px]');
    replace(lyrics, '<div className={`px-6 py-4 border-t', '<div data-match-footer className={`px-6 py-4 border-t');
    replace(lyrics, '<div className="mr-auto flex flex-wrap gap-3">', '<div data-match-secondary className="mr-auto flex flex-wrap gap-3">');
    replace(lyrics, '                                    onClick={() => void whileSaving(noMatch.run)}',
        '                                    disabled={isSaving} onClick={() => void whileSaving(noMatch.run)}');
    replace(lyrics, '                        disabled={!selectedResult || isSaving}', '                        data-match-apply disabled={!selectedResult || isSaving}');
    replace(lyrics, "                            t('localMusic.save')", "                            t(match.ios ? 'localMusic.iosMatch.apply' : 'localMusic.save')");

    replace(metadata, "    const sources = useCrossSourceParticipants('metadata').ready as OnlineMetadataSource[];",
        `    const participants = useCrossSourceParticipants('metadata');
    const sources: OnlineMetadataSource[] = match.ios
        ? Array.from(new Set(['deezer', ...iosMatchSources(participants.ready)]))
        : participants.ready;`);
    replace(metadata, '    const requestIdRef = useRef(0);', `    const currentRequest = useRef<AbortController | null>(null);
    const [searched, setSearched] = useState(false);
    const [failure, setFailure] = useState<ReturnType<typeof describeMatchFailure> | null>(null);
    useEffect(() => {
        setQuery(buildLocalSongMetadataSearchQuery(song));
        setResults([]);
        setSelected(null);
        setSearched(false);
        setFailure(null);
    }, [song.id]);
    useEffect(() => {
        setSearching(false);
        setResults([]);
        setSelected(null);
        setSearched(false);
        setFailure(null);
        return () => {
            currentRequest.current?.abort();
            currentRequest.current = null;
        };
    }, [song.id, source]);`);
    replace(metadata, '        const requestId = ++requestIdRef.current;\n        setSearching(true);\n        setSelected(null);',
        `        currentRequest.current?.abort();
        const request = new AbortController();
        currentRequest.current = request;
        const timeout = window.setTimeout(() => request.abort(new DOMException('Search timed out', 'TimeoutError')), 10000);
        setSearching(true);
        setSearched(true);
        setFailure(null);
        setResults([]);
        setSelected(null);`);
    replace(metadata, `            const next = await searchOnlineMetadata(source, safeQuery, target);
            if (requestId === requestIdRef.current) setResults(next);
        } catch (error) {
            console.error('[LocalMusic] Manual metadata search failed:', error);
            if (requestId === requestIdRef.current) setResults([]);
        } finally {
            if (requestId === requestIdRef.current) setSearching(false);`,
        `            const next = await searchOnlineMetadata(source, safeQuery, target, { signal: request.signal, manual: true });
            if (currentRequest.current === request) setResults(next);
        } catch (error) {
            if (currentRequest.current === request) {
                setFailure(describeMatchFailure(request.signal.reason ?? error));
                console.warn('[folia-match] metadata search failed', { source, track: song.id, error });
            }
        } finally {
            window.clearTimeout(timeout);
            if (currentRequest.current === request) setSearching(false);`);
    replace(metadata, '<div role="dialog" aria-modal="true"', '<div data-match-window role="dialog" aria-modal="true" aria-labelledby="folia-metadata-match-title"');
    replace(metadata, '<header className=', '<header data-match-header className=');
    replace(metadata, '<h3 className="truncate text-lg font-bold">',
        '<h3 id="folia-metadata-match-title" ref={match.headingRef} tabIndex={match.ios ? -1 : undefined} className="truncate text-lg font-bold">');
    replace(metadata, '<button type="button" onClick={onClose}', "<button type=\"button\" aria-label={t('localMusic.cancel')} onClick={onClose}");
    replace(metadata, `                <div className="flex min-h-0 flex-1 flex-col gap-4 p-5">
                    <div className="flex gap-2">`, `                <div className="flex min-h-0 flex-1 flex-col gap-4 p-5" data-match-body>
                    <div data-match-list className="contents">
                    <div data-match-search className="contents">
                    <div data-match-source className="flex gap-2">`);
    replace(metadata, 'onClick={() => { setSource(item); setResults([]); setSelected(null); }}',
        `aria-pressed={source === item} disabled={busy} onClick={() => {
                                if (item === source) return;
                                currentRequest.current?.abort();
                                currentRequest.current = null;
                                setSource(item);
                                setResults([]);
                                setSelected(null);
                            }}`);
    replace(metadata, '{SOURCE_LABEL_KEYS[item] ? t(SOURCE_LABEL_KEYS[item]) : omni.getProviderLabel(item)}',
        "{item === 'deezer' ? 'Deezer' : SOURCE_LABEL_KEYS[item] ? t(SOURCE_LABEL_KEYS[item]) : omni.getProviderLabel(item)}");
    replace(metadata, '<form onSubmit=', '<form data-match-form onSubmit=');
    replace(metadata, '<label className="flex min-w-0', '<label data-match-field className="flex min-w-0');
    replace(metadata, '<input value={query}', "<input aria-label={t('localMusic.searchForSong')} value={query}");
    replace(metadata, 'disabled={searching || !query.trim()}', 'disabled={!source || searching || busy || !query.trim()}');
    replace(metadata, '<div className="min-h-48 flex-1 space-y-2 overflow-y-auto custom-scrollbar">',
        `</div>
                    <div data-match-scroll ref={match.resultsRef} className="min-h-48 flex-1 space-y-2 overflow-y-auto custom-scrollbar">`);
    replace(metadata, 'onClick={() => { setSelected(candidate); if (!candidate.coverUrl) setUseOnlineCover(false); }}',
        'aria-pressed={selected === candidate} disabled={busy} onClick={event => { setSelected(candidate); match.showPreview(event.currentTarget); }}');
    replace(metadata, `                        {!searching && results.length === 0 && <div className="flex h-48 items-center justify-center text-sm opacity-40">{t('localMusic.enterMetadataSearch')}</div>}
                    </div>
                    {selected && (
                        <div className="grid gap-3 sm:grid-cols-2">`,
        `                        {failure && <p role="alert" className="p-4 text-sm">{t('localMusic.iosMatch.' + failure)}</p>}
                        {!searching && !failure && results.length === 0 &&
                            <p className="p-4 text-sm opacity-65">{t(!source
                                ? participants.skipped.some(item => item.reason === 'needs-account') ? 'localMusic.iosMatch.login' : 'localMusic.iosMatch.unavailable'
                                : searched ? 'localMusic.noResults' : 'localMusic.enterMetadataSearch')}</p>}
                    </div>
                    </div>
                    <div data-match-preview className="contents">
                    {match.ios && <button type="button" data-match-back ref={match.previewRef} onClick={match.showSearch}>
                        {t('localMusic.iosMatch.back')}
                    </button>}
                    {selected && (
                        <div data-match-preview-cards className="grid gap-3 sm:grid-cols-2">`);
    replace(metadata, `                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-3">`,
        `                    </div>
                </div>
                    <div data-match-footer className="flex flex-wrap items-center justify-between gap-3 px-5 pb-5">
                        <div data-match-secondary className="flex flex-wrap items-center gap-3">`);
    replace(metadata, '                        <button type="button" disabled={!selected || busy}',
        '                        <button data-match-apply type="button" disabled={!selected || busy}');
    replace(metadata, "}{t('localMusic.applyMetadataMatch')}", "}{t(match.ios ? 'localMusic.iosMatch.apply' : 'localMusic.applyMetadataMatch')}");
    replace(metadata, '                    </div>\n                </div>\n            </div>\n            {confirmDialog}',
        '                    </div>\n            </div>\n            {confirmDialog}');
    replace(metadata, "            console.error('[LocalMusic] Failed to apply manual metadata match:', error);",
        `            console.error('[LocalMusic] Failed to apply manual metadata match:', error);
            setStatusMessage({ type: 'error', text: t('localMusic.matchFailed') });`);

    patchMatchSearch(replace, lyricDir);
    const playback = 'src/components/app/playback/start/useLibraryPlaybackController.ts';
    replace('src/utils/localSongRecordEquality.ts', 'const isDeepEqual =',
        'export const isDeepEqual =');
    replace(playback, 'import { isSameLocalSongRecord }', 'import { isDeepEqual, isSameLocalSongRecord }');
    replace(playback, 'canAdoptIosPlayback, getIosHandoffAutoplay, iosNativeAudioRef, startIosNativeTrack',
        'canAdoptIosPlayback, getIosHandoffAutoplay, isIosNativeSource, iosNativeAudioRef, startIosNativeTrack');
    replace(playback, '    const onRefreshLocalSongs = useCallback(async () => {',
        `    const libraryRefreshRevision = useRef(0);
    const onRefreshLocalSongs = useCallback(async () => {
        const revision = ++libraryRefreshRevision.current;`);
    replace(playback, '        setLocalSongs(songs);\n        const songsById =',
        '        if (revision !== libraryRefreshRevision.current) return;\n        setLocalSongs(songs);\n        const songsById =');
    replace(playback, '        if (!record || !rebuilt || Boolean(rebuilt.isPureMusic) === Boolean(playingBefore.isPureMusic)) return;',
        `        const nativePlayback = isIosNativeSource(usePlaybackStore.getState().audioSrc);
        if (!record || !rebuilt || (!nativePlayback && Boolean(rebuilt.isPureMusic) === Boolean(playingBefore.isPureMusic))) return;
        if (nativePlayback && rebuilt.album?.coverUrl !== playingBefore.album?.coverUrl) {
            setManagedCachedCoverUrl(rebuilt.album?.coverUrl ?? null);
        }`);
    replace(playback, '        if (!isSamePlaybackSong(shown.currentSong, playingBefore)) return;\n        // The screen',
        '        if (revision !== libraryRefreshRevision.current || !isSamePlaybackSong(shown.currentSong, playingBefore)) return;\n        // The screen');
    replace(playback, `        // The screen has this source and these lyrics or none already (a stale flag in a snapshot
        // "flipping"): nothing changes, so the current line is not cleared.
        if (resolvedLyrics.source === shown.activeLocalLyricsSource
            && Boolean(resolvedLyrics.lyrics?.lines.length) === Boolean(shown.lyrics?.lines.length)) return;
        setLyrics(resolvedLyrics.lyrics);
        setActiveLocalLyricsSource(resolvedLyrics.source);
        setCurrentLineIndex(-1);`,
        `        if (nativePlayback && (!isIosNativeSource(shown.audioSrc)
            || (playingBefore.iosQueueItemId && playingBefore.iosQueueItemId !== shown.currentSong?.iosQueueItemId))) return;
        if (resolvedLyrics.source === shown.activeLocalLyricsSource) {
            if (nativePlayback) {
                // The raw lyrics also identify an extension's empty input when its output has lines.
                const original = lyricsBeforeRules(untransformedLyrics(shown.lyrics));
                const previous = original?.lines.length ? original : null;
                const incoming = resolvedLyrics.lyrics?.lines.length ? resolvedLyrics.lyrics : null;
                if (isDeepEqual(previous, incoming)) return;
            } else if (Boolean(resolvedLyrics.lyrics?.lines.length) === Boolean(shown.lyrics?.lines.length)) {
                return;
            }
        }
        setLyrics(resolvedLyrics.lyrics);
        setActiveLocalLyricsSource(resolvedLyrics.source);
        setCurrentLineIndex(-1);
        if (nativePlayback) supplyLyricsAfterEmptyLoad();`);
    replace(playback, '    }, [loadFoliaPlaylists, setCurrentSong, setIsLyricsLoading, setLyrics, setPlayQueue, shouldAutoPlayRef]);',
        '    }, [loadFoliaPlaylists, setCurrentSong, setIsLyricsLoading, setLyrics, setManagedCachedCoverUrl, setPlayQueue, shouldAutoPlayRef]);');
    replace(playback, '            if (isLocalPlaybackSong(matchedFor)) {\n                await loadLocalSongs();',
        `            if (isLocalPlaybackSong(matchedFor)) {
                if (isIosNativeSource(usePlaybackStore.getState().audioSrc)) {
                    await onRefreshLocalSongs();
                    reloaded = true;
                    return;
                }
                await loadLocalSongs();`);
    replace(playback, '    }, [closeLyricMatchOf, loadLocalSongs, localSongs, onPlayLocalSong, setStatusMsg]);',
        '    }, [closeLyricMatchOf, loadLocalSongs, localSongs, onPlayLocalSong, onRefreshLocalSongs, setStatusMsg]);');
    const selection = 'src/services/localSongMatchSelectionService.ts';
    replace(selection, "import { applyMatchedMetadata, restoreImportedMetadata } from './localLibraryCatalogService';",
        "import { applyMatchedMetadata, restoreImportedMetadata } from './localLibraryCatalogService';\nimport { reportIosMatchExport } from './iosLocalMusic';");
    replace(selection, "  if (input.metadata === 'online' && input.candidate) {",
        "  let savedSong: LocalSong | undefined;\n  if (input.metadata === 'online' && input.candidate) {");
    replace(selection, '    await applyMatchedMetadata(input.songId,', '    savedSong = await applyMatchedMetadata(input.songId,', 2);
    replace(selection, '    await restoreImportedMetadata(input.songId,', '    savedSong = await restoreImportedMetadata(input.songId,');
    replace(selection, "  const coverAttempted = input.cover === 'online'",
        "  if (input.matchMode !== 'automatic') reportIosMatchExport(savedSong);\n  const coverAttempted = input.cover === 'online'");

    const dialogs = 'src/components/app/dialogs/AppDialogs.tsx';
    replace(dialogs, "import { StatusToast } from './StatusToast';",
        "import { StatusToast } from './StatusToast';\nimport { IosMatchExportNotice } from '../../modal/IosMatchExportNotice';");
    replace(dialogs, '                    </AnimatePresence>\n                </div>,',
        '                    </AnimatePresence>\n                    <IosMatchExportNotice />\n                </div>,');
    for (const [locale, strings] of Object.entries({
        'zh-CN': {
            back: '返回搜索结果', apply: '应用到此歌曲', offline: '当前离线，请联网后重试。',
            login: '此来源需要登录。', timeout: '搜索超时，请重试。', failed: '来源请求失败，请重试。',
            unavailable: '当前没有可用的元数据来源。',
            librarySaved: '已保存到曲库', exporting: '正在导出', exportFolder: '文件 › Folia-Aria › Matches',
            metadata: '元数据', lyrics: 'LRC 歌词', cover: '封面', written: '已导出', absent: '无内容',
            exportFailed: '导出失败', retry: '重试',
        },
        en: {
            back: 'Back to results', apply: 'Apply to this song', offline: 'You are offline. Reconnect and try again.',
            login: 'Sign in to use this source.', timeout: 'The search timed out. Try again.',
            failed: 'The source request failed. Try again.', unavailable: 'No metadata source is available.',
            librarySaved: 'Saved to your library', exporting: 'Exporting', exportFolder: 'Files › Folia-Aria › Matches',
            metadata: 'Metadata', lyrics: 'LRC lyrics', cover: 'Cover', written: 'Exported', absent: 'None',
            exportFailed: 'Export failed', retry: 'Retry',
        },
    })) {
        replace(`src/i18n/locales/${locale}.ts`, '  "localMusic": {',
            `  "localMusic": {\n    "iosMatch": ${JSON.stringify(strings)},`);
    }
}

function patchMatchSearch(replace, lyricDir) {
    const metadata = 'src/services/onlineMetadataSearchService.ts';
    replace(metadata, 'import { getLyricSourceAccess }', 'import { getIosManualMatchAccess, getLyricSourceAccess }');
    replace(metadata, 'options: { limit?: number; signal?: AbortSignal }', 'options: { limit?: number; signal?: AbortSignal; manual?: boolean }');
    replace(metadata, "import type { LocalSongMetadataSource } from '../types/localLibrary';",
        "import type { LocalSongMetadataSource } from '../types/localLibrary';\nimport { searchIosMatchMetadata } from './iosLocalMusic';");
    replace(metadata, '    const results = await waitForProvider(getLyricSourceAccess(source).search(safeQuery, limit, target), options.signal);',
        `    const request = source === 'deezer'
        ? searchIosMatchMetadata(safeQuery, limit)
        : (options.manual ? getIosManualMatchAccess(source) : getLyricSourceAccess(source)).search(safeQuery, limit, target);
    const results = await waitForProvider(request, options.signal);`);
    replace(metadata, '    return results\n        .map(result => normalizeOnlineMetadataCandidate(source, result, target))',
        `    const candidates = results.map(result => normalizeOnlineMetadataCandidate(source, result, target));
    if (source === 'netease' && options.manual && isIosNativeRuntime()
        && safeQuery !== buildLyricSearchQuery(target.title, target.artist, target.album)) return candidates.slice(0, limit);
    return candidates`);
    replace(metadata, 'import { searchIosMatchMetadata }', 'import { isIosNativeRuntime, searchIosMatchMetadata }');

    const coverCache = 'src/services/coverCache.ts';
    replace(coverCache, "import { isCoverFetchedThroughProxy } from '../utils/coverUrl';",
        "import { isCoverFetchedThroughProxy } from '../utils/coverUrl';\nimport { isIosNativeRuntime } from './iosLocalMusic';\nimport { fetchIosProviderCover } from './iosProviderMatch';");
    replace(coverCache, `    const response = await fetch(buildCoverRequestUrl(coverUrl), { mode: 'cors' });
    if (response.ok === false) throw new Error(\`Cover request failed: \${response.status}\`);
    return await response.blob();`, `    if (isIosNativeRuntime()) {
        const nativeCover = await fetchIosProviderCover(coverUrl);
        if (nativeCover) return nativeCover;
    }
    const abort = isIosNativeRuntime() ? new AbortController() : null;
    const timeout = abort ? setTimeout(() => abort.abort(), 8000) : undefined;
    try {
        const response = await fetch(buildCoverRequestUrl(coverUrl), { mode: 'cors', signal: abort?.signal });
        if (response.ok === false) throw new Error(\`Cover request failed: \${response.status}\`);
        return await response.blob();
    } finally {
        clearTimeout(timeout);
    }`);

    const hook = lyricDir + 'useLyricMatchSearch.ts';
    replace(hook, "import { useEffect, useRef, useState } from 'react';",
        "import { useEffect, useRef, useState } from 'react';\nimport { describeMatchFailure, iosMatchSources } from '../iosMatchDialog';\nimport { isIosNativeRuntime } from '../../../services/iosLocalMusic';");
    replace(hook, '    const offered = useLyricMatchSources();', '    const offered = iosMatchSources(useLyricMatchSources());');
    replace(hook, 'useState<LyricProviderSource>(LYRIC_SOURCES[0].id);',
        "useState<LyricProviderSource>(() => isIosNativeRuntime() ? 'amll' : LYRIC_SOURCES[0].id);");
    replace(hook, '    const [isSearching, setIsSearching] = useState(false);',
        "    const [isSearching, setIsSearching] = useState(false);\n    const [failure, setFailure] = useState<ReturnType<typeof describeMatchFailure> | null>(null);");
    replace(hook, '        const text = typed.trim();', '        const text = typed.trim();\n        setFailure(null);');
    replace(hook, '            console.error(\'[LyricMatch] Search failed:\', error);',
        `            if (requestId === requestIdRef.current) {
                setFailure(describeMatchFailure(error));
                console.warn('[folia-match] lyric search failed', { source: activeSource, error });
            }`);
    replace(hook, '    }, [song]);', '        return () => { requestIdRef.current += 1; };\n    }, [song]);');
    replace(hook, '        setSource,\n        sources,', `        setSource: (next: LyricProviderSource) => {
            if (next === source) return;
            requestIdRef.current += 1;
            setSelectedResult(null);
            setResults([]);
            setSource(next);
        },
        sources,`);
    replace(hook, '        isSearching,\n        selectedResult,', '        isSearching,\n        failure,\n        selectedResult,');

    const amll = 'src/utils/lyrics/providers/amllApi.ts';
    replace(amll, "import type { AmllDbPlatform } from '../../../types';",
        "import type { AmllDbPlatform } from '../../../types';\nimport { isIosNativeRuntime } from '../../../services/iosLocalMusic';");
    replace(amll, 'getAmllApiData<T>(url: string)', 'getAmllApiData<T>(url: string, reportErrors = false)');
    replace(amll, '    const { status, bodyText } = await requestAmllApi(url);',
        `    const { status, bodyText } = await requestAmllApi(url);
    if (isIosNativeRuntime()) {
        const phase = url.includes('/search?') ? 'search' : 'lyrics';
        console.info('[folia-match] amll', phase, 'HTTPS status', status);
    }
    if (reportErrors && status !== 200 && (url.includes('/search?') || status !== 404)) {
        throw Object.assign(new Error('AMLL HTTP ' + status), { code: String(status) });
    }`);
    const provider = 'src/utils/lyrics/providers/amllDbProvider.ts';
    replace(provider, "import type { AmllDbPlatform, LyricData, SongResult } from '../../../types';",
        "import type { AmllDbPlatform, LyricData, SongResult } from '../../../types';\nimport { isIosNativeRuntime } from '../../../services/iosLocalMusic';");
    replace(provider, 'buildAmllApiLyricsUrl(platform, musicId));', 'buildAmllApiLyricsUrl(platform, musicId), isIosNativeRuntime());');
    replace(provider, '        console.warn(`[AMLLDB] Failed to fetch ${platform}/${musicId}:`, error);',
        '        if (isIosNativeRuntime()) throw error;\n        console.warn(`[AMLLDB] Failed to fetch ${platform}/${musicId}:`, error);');
    replace(provider, '    lyricsCache.set(cacheKey, request);',
        `    lyricsCache.set(cacheKey, request);
    const expire = () => { if (lyricsCache.get(cacheKey) === request) lyricsCache.delete(cacheKey); };
    void request.then(lyrics => { if (!lyrics) expire(); }, expire);`);
    replace(provider, 'musicId: AmllDbMusicId | readonly AmllDbMusicId[],\n): Promise<LyricData | null> {',
        'musicId: AmllDbMusicId | readonly AmllDbMusicId[],\n    reportErrors = false,\n): Promise<LyricData | null> {\n    let failure: unknown;');
    replace(provider, '        const lyrics = await fetchAmllDbLyricsCached(platform, id);',
        `        const lyrics = await fetchAmllDbLyricsCached(platform, id).catch(error => {
            failure = error;
            return null;
        });`);
    replace(provider, '    return null;\n}\n\n// 官方搜索',
        '    if (reportErrors && failure) throw failure;\n    return null;\n}\n\n// 官方搜索');
    replace(provider, 'searchAmllDbSongs(\n    params: AmllApiSearchParams,\n    pageSize: number,',
        'searchAmllDbSongs(\n    params: AmllApiSearchParams,\n    pageSize: number,\n    reportErrors = false,');
    replace(provider, 'buildAmllApiSearchUrl(params, pageSize));', 'buildAmllApiSearchUrl(params, pageSize), reportErrors);');
    replace(provider, "        console.warn('[AMLLDB] Search failed:', params, error);",
        "        if (reportErrors) throw error;\n        console.warn('[AMLLDB] Search failed:', params, error);");

    const sources = 'src/utils/lyrics/lyricMatchSources.ts';
    replace(sources, "import { calculateMatchScore } from './matchScore';",
        "import { calculateMatchScore } from './matchScore';\nimport { buildLyricSearchQuery } from './searchQuery';");
    replace(sources, "import { getOnlineMusicProvider } from '../../services/onlineMusic/providerRegistry';",
        "import { getOnlineMusicProvider } from '../../services/onlineMusic/providerRegistry';\nimport { isIosNativeRuntime } from '../../services/iosLocalMusic';\nimport { manualMatchAccess } from '../../services/iosProviderMatch';");
    replace(sources, 'export async function searchLyricsByMatchSource(', `export function getIosManualMatchAccess(source: LyricProviderSource): LyricSourceAccess {
    return manualMatchAccess(source, getLyricSourceAccess(source));
}

export async function searchLyricsByMatchSource(`);
    replace(sources, '    target: LyricMatchSearchTarget,\n): Promise<SongResult[]> {\n    for (const params',
        '    target: LyricMatchSearchTarget,\n    reportErrors = false,\n): Promise<SongResult[]> {\n    for (const params');
    replace(sources, 'searchAmllDbSongs(params, AMLL_DB_SEARCH_PAGE_SIZE)', 'searchAmllDbSongs(params, AMLL_DB_SEARCH_PAGE_SIZE, reportErrors)');
    replace(sources, 'async function fetchAmllDbCandidateLyrics(song: SongResult)', 'async function fetchAmllDbCandidateLyrics(song: SongResult, reportErrors = false)');
    replace(sources, 'fetchAmllDbLyrics(platform, getAmllDbMusicIds(platform, song))',
        'fetchAmllDbLyrics(platform, getAmllDbMusicIds(platform, song), reportErrors)');
    replace(sources, '    return sortByMatchScore(await getLyricSourceAccess(source).search(query, MATCH_WINDOW_SEARCH_LIMIT, target), target);',
        `    if (source === 'amll' && isIosNativeRuntime()) return searchAmllDbLyricCandidates(query, target, true);
    const candidates = await getIosManualMatchAccess(source).search(query, MATCH_WINDOW_SEARCH_LIMIT, target);
    if (source === 'netease' && isIosNativeRuntime()
        && query.trim() !== buildLyricSearchQuery(target.title, target.artist, target.album)) {
        return candidates;
    }
    return sortByMatchScore(candidates, target);`);
    replace(sources, '    const result = await getLyricSourceAccess(source).fetch(selectedResult, { chorusRanges: [] });',
        `    const result = source === 'amll' && isIosNativeRuntime()
        ? await fetchAmllDbCandidateLyrics(selectedResult, true)
        : await getIosManualMatchAccess(source).fetch(selectedResult, { chorusRanges: [] });`);
}
