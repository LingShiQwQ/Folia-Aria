// Integrate the iOS transport at Folia's source, transport and clock entry points.
// The build restores the pinned checkout before these substitutions.
export function patchNativeAudio(replace) {
    const root = 'src/components/app/playback/';
    const service = '../../../../services/iosNativePlayback';
    const imports = (file, anchor, names, from = service) => {
        replace(file, anchor, `${anchor}\nimport { ${names} } from '${from}';`);
    };

    const adapters = 'src/services/playbackAdapters.ts';
    const types = 'src/types.ts';
    replace(types, '  durationMs: number;\n  isPureMusic?: boolean;', '  durationMs: number;\n  iosAudioRef?: string;\n  iosQueueItemId?: string;\n  isPureMusic?: boolean;');
    replace(adapters, '        sourceRef: { kind: \'local\', mediaId: localSong.id },',
        '        sourceRef: { kind: \'local\', mediaId: localSong.id },\n        iosAudioRef: localSong.nativeAudioRef,');

    // Queue edits and session restore also enter the prefetcher. AVPlayer
    // doesn't use Web Audio's mix profiles. Reading both files through the
    // base64 bridge and decoding them here can exhaust a recovering page.
    const prefetch = 'src/services/prefetchService.ts';
    imports(prefetch, "import { readCachedPlaybackLyrics } from './onlineMusic/cachedPlaybackLyrics';",
        'nativeTransportEnabled', './iosRuntime');
    const profile = 'const analyseForAutomix = (song: SongResult, audioUrl: string | null | undefined) => {';
    replace(prefetch, profile, profile + '\n    if (song.iosAudioRef && nativeTransportEnabled()) return;');

    const store = 'src/stores/usePlaybackStore.ts';
    imports(store, "import { create } from 'zustand';", 'identifyIosQueue', '../services/iosQueueItems');
    imports(store, "import { create } from 'zustand';", 'getPlaybackSongKey', '../utils/appPlaybackGuards');
    imports(store, "import { create } from 'zustand';", 'nativeTransportEnabled', '../services/iosRuntime');
    replace(store, 'export const usePlaybackStore = create', `function prepareQueue(previous: SongResult[], next: SongResult[]) {
    return nativeTransportEnabled() ? identifyIosQueue(previous, next, getPlaybackSongKey) : next;
}

export const usePlaybackStore = create`);
    replace(store, 'playQueue: resolve(next, get().playQueue)', 'playQueue: prepareQueue(get().playQueue, resolve(next, get().playQueue))');
    replace(store, 'set({ playQueue: queue, isFmMode })', 'set({ playQueue: prepareQueue(get().playQueue, queue), isFmMode })');
    replace(store, '    setCurrentSong: (next) => set({ currentSong: resolve(next, get().currentSong) }),',
        `    setCurrentSong: (next) => set(state => {
        const previous = state.currentSong;
        const song = resolve(next, previous);
        const keepRow = state.audioSrc?.startsWith('folia-native-audio:') && previous?.iosQueueItemId
            && song && !song.iosQueueItemId && getPlaybackSongKey(song) === getPlaybackSongKey(previous);
        return { currentSong: keepRow ? { ...song, iosQueueItemId: previous.iosQueueItemId } : song };
    }),`);
    replace('src/utils/appPlaybackGuards.ts', '        replaced = true;\n        return replacement;',
        '        replaced = true;\n        return song.iosQueueItemId ? { ...replacement, iosQueueItemId: song.iosQueueItemId } : replacement;', 2);
    replace('src/utils/playbackNeighbors.ts', `): number => (
    song ? queueIndexOfKey(queue, getPlaybackSongKey(song)) : -1
);`, `): number => {
    if (!song) return -1;
    const key = getPlaybackSongKey(song);
    if (song.iosQueueItemId) {
        const index = queue.findIndex(row => row.iosQueueItemId === song.iosQueueItemId && getPlaybackSongKey(row) === key);
        if (index >= 0) return index;
    }
    return queueIndexOfKey(queue, key);
};`);

    const navigationTypes = 'src/types/appPlayback.ts';
    replace(navigationTypes, 'export type PlaybackNavigationOptions = {', `export type PlaybackNavigationOptions = {
    iosBravaisClickId?: number;
    /** Adopt the item AVPlayer already advanced to while the page was suspended. */
    iosAdoptGeneration?: number;
    iosQueueItemId?: string;
    iosHandoffSequence?: number;`);

    const fromQueue = root + 'start/usePlaybackQueueController.ts';
    imports(fromQueue, "import { announceQueueEnd } from '../../../scenes/engine/queueEnd';",
        'controlIosPlayback, getIosHandoffAutoplay');
    replace(fromQueue, 'const pauseWhatIsSounding = (audio: HTMLAudioElement | null) => {',
        'const pauseWhatIsSounding = (audio: HTMLAudioElement | null) => {\n    if (controlIosPlayback(\'pause\')) return;');
    replace(fromQueue, "'startAtSec' | 'autoplay' | 'quietLoadedToast'> = {",
        `'startAtSec' | 'autoplay' | 'quietLoadedToast' | 'iosAdoptGeneration' | 'iosQueueItemId' | 'iosHandoffSequence' | 'iosBravaisClickId'> = {
            iosBravaisClickId: options.iosBravaisClickId,
            iosAdoptGeneration: options.iosAdoptGeneration,
            iosQueueItemId: options.iosQueueItemId ?? song.iosQueueItemId,
            iosHandoffSequence: options.iosHandoffSequence,`);
    replace(fromQueue, '            isAutomixAdvance: undefined,\n            queueRewritten: undefined,',
        `            isAutomixAdvance: undefined,
            iosAdoptGeneration: undefined,
            iosQueueItemId: undefined,
            iosHandoffSequence: undefined,
            queueRewritten: undefined,`);
    replace(fromQueue, 'const allowedSong = !options.isAutomixAdvance && hasBeforePlayHook()',
        'const allowedSong = options.iosAdoptGeneration === undefined && !options.isAutomixAdvance && hasBeforePlayHook()');
    replace(fromQueue, 'const playedAs = options.isAutomixAdvance ? null : askPlayedSong(allowedSong);',
        'const playedAs = options.isAutomixAdvance || options.iosAdoptGeneration !== undefined ? null : askPlayedSong(allowedSong);');
    replace(fromQueue, '        shouldAutoPlayRef.current = true;\n        pendingResumeTimeRef.current = null;',
        `        const autoplay = getIosHandoffAutoplay(options.iosHandoffSequence, options.autoplay ?? true);
        shouldAutoPlayRef.current = autoplay;
        pendingResumeTimeRef.current = null;`);
    replace(fromQueue, '        startLoadingToPlay();\n        // The song is on screen:',
        '        if (autoplay) startLoadingToPlay();\n        else setPlayerState(PlayerState.PAUSED);\n        // The song is on screen:');
    const local = root + 'start/useLibraryPlaybackController.ts';
    imports(local, "import { beginHifiTrack, hifiRouteFor } from '../../../../services/hifi/hifiPlayback';",
        'queueIndexOf', '../../../../utils/playbackNeighbors');
    imports(local, "import { beginHifiTrack, hifiRouteFor } from '../../../../services/hifi/hifiPlayback';",
        'canAdoptIosPlayback, getIosHandoffAutoplay, iosNativeAudioRef, startIosNativeTrack');
    replace(local, '        const audio = onHifi ? await loadLocalSongHifiSource(localSong) : await loadLocalSongAudio(localSong);',
        `        const nativeRef = iosNativeAudioRef(localSong);
        const audio = nativeRef ? { localSong } : onHifi ? await loadLocalSongHifiSource(localSong) : await loadLocalSongAudio(localSong);`);
    replace(local, '        const initialSongKey = getPlaybackSongKey(initialMeta.unifiedSong);', `        if (options.iosAdoptGeneration !== undefined
            && (!nativeRef || !canAdoptIosPlayback(initialMeta.unifiedSong, nativeRef, options.iosAdoptGeneration))) {
            stillWanted.abandon();
            return;
        }
        const initialSongKey = getPlaybackSongKey(initialMeta.unifiedSong);`);
    replace(local, '        shouldAutoPlayRef.current = start.autoplay;\n        askForSong(initialMeta.unifiedSong);',
        `        const autoplay = getIosHandoffAutoplay(options.iosHandoffSequence, start.autoplay);
        shouldAutoPlayRef.current = autoplay && !nativeRef;
        askForSong(initialMeta.unifiedSong);`);
    replace(local, "const blobUrl = 'blobUrl' in audio ? audio.blobUrl : null;", "const blobUrl = 'blobUrl' in audio ? audio.blobUrl ?? null : null;");
    replace(local, "const recoveredRepresentation = 'blobUrl' in audio ? audio.recoveredCopy(initialSongKey) : null;",
        "const recoveredRepresentation = 'blobUrl' in audio ? audio.recoveredCopy?.(initialSongKey) ?? null : null;");
    replace(local, 'start.startAtSec > 0 && !onHifi ? start.startAtSec : null;\n        lastAudioRecoverySourceRef.current = null;\n        setLyrics(initialMeta.lyrics);',
        'start.startAtSec > 0 && !onHifi && !nativeRef ? start.startAtSec : null;\n        lastAudioRecoverySourceRef.current = null;\n        setLyrics(initialMeta.lyrics);');
    replace(local, '        showSong(initialMeta.unifiedSong);', `        let playingSong = initialMeta.unifiedSong;
        if (nativeRef) {
            const { playQueue } = usePlaybackStore.getState();
            const requestedSong = { ...playingSong, iosQueueItemId: options.iosQueueItemId };
            const row = playQueue[queueIndexOf(playQueue, requestedSong)];
            playingSong = { ...playingSong, iosQueueItemId: row?.iosQueueItemId ?? options.iosQueueItemId };
        }
        showSong(playingSong);`);
    const landLocalQueue = `        const landed = landingQueue(queueRewritten(), options.unifiedQueue
            ? replacePlaybackSongInQueue(options.unifiedQueue, initialMeta.unifiedSong)
            : queue.length > 0
                ? buildLocalQueue(queue, initialMeta.unifiedSong, initialMeta.catalog)
                : [initialMeta.unifiedSong], initialMeta.unifiedSong, providerDropsAtStart);
        const finalQueue = landed.queue;
        if (landed.write) setPlayQueue(landed.write);`;
    replace(local, '        let playingSong = initialMeta.unifiedSong;',
        `${landLocalQueue}\n        let playingSong = initialMeta.unifiedSong;`);
    replace(local, `${landLocalQueue}\n        void persistLastPlaybackCache(initialMeta.unifiedSong, finalQueue);`,
        '        void persistLastPlaybackCache(playingSong, finalQueue);');
    replace(local, "        if ('file' in audio) {", `        if (nativeRef) {
            startIosNativeTrack(playingSong, nativeRef, start.startAtSec, autoplay, {
                adoptGeneration: options.iosAdoptGeneration,
                queueItemId: playingSong.iosQueueItemId,
                bravaisClickId: options.iosBravaisClickId,
            });
        } else if ('file' in audio) {`);
    replace(local, '        if (finalQueue.length > 0) {\n            void prefetchNearbySongs(initialMeta.unifiedSong',
        '        if (!nativeRef && finalQueue.length > 0) {\n            void prefetchNearbySongs(initialMeta.unifiedSong');
    replace(local, '        settlePlayerStateForStart(start.autoplay);\n        if (shouldReportShiftedLyricFile',
        '        if (!nativeRef) settlePlayerStateForStart(autoplay);\n        if (shouldReportShiftedLyricFile');
    replace(local, '            shouldAutoPlayRef.current = start.autoplay;\n            askForSong(unifiedSong);',
        `            const autoplay = getIosHandoffAutoplay(options.iosHandoffSequence, start.autoplay);
            shouldAutoPlayRef.current = autoplay;
            askForSong(unifiedSong);`);
    replace(local, '            settlePlayerStateForStart(start.autoplay);', '            settlePlayerStateForStart(autoplay);');

    const restore = root + 'restore/restorePlaybackSource.ts';
    imports(restore, "import { loadLocalSongAudio, loadLocalSongHifiSource, loadNavidromeSongAudio, loadOnlineSongAudio } from '../source/songAudioSource';",
        'canAdoptIosPlayback, getIosPlaybackSnapshot, iosNativeAudioRef, startIosNativeTrack');
    replace(restore, '    pendingResumeTimeRef?: MutableRefObject<number | null>;',
        '    pendingResumeTimeRef?: MutableRefObject<number | null>;\n    iosAutoplay?: boolean;\n    iosResumeGeneration?: number;\n    iosQueueItemId?: string;');
    replace(restore, '        pendingResumeTimeRef,\n    }: RestorePlaybackSourceParams,',
        '        pendingResumeTimeRef,\n        iosAutoplay,\n        iosResumeGeneration,\n        iosQueueItemId,\n    }: RestorePlaybackSourceParams,');
    replace(restore, "if (audio && 'blobUrl' in audio) URL.revokeObjectURL(audio.blobUrl);",
        "if (audio && 'blobUrl' in audio && audio.blobUrl) URL.revokeObjectURL(audio.blobUrl);");
    replace(restore, "const blobUrl = 'blobUrl' in audio ? audio.blobUrl : null;",
        "const blobUrl = 'blobUrl' in audio ? audio.blobUrl ?? null : null;");
    replace(restore, '        const audio = onHifi ? await loadLocalSongHifiSource(songToRestore) : await loadLocalSongAudio(songToRestore);',
        `        const nativeRef = iosNativeAudioRef(songToRestore);
        const audio = nativeRef ? { localSong: songToRestore } : onHifi ? await loadLocalSongHifiSource(songToRestore) : await loadLocalSongAudio(songToRestore);`);
    replace(restore, '        }), catalog);\n        replaceShownSong(song, restoredSong);',
        `        }), catalog);
        if (nativeRef && getPlaybackSongKey(song) === getPlaybackSongKey(restoredSong)) {
            restoredSong.iosQueueItemId = iosQueueItemId ?? song.iosQueueItemId;
        }
        replaceShownSong(song, restoredSong);`);
    replace(restore, "        if ('file' in audio) {", `        if (nativeRef) {
            const snapshot = getIosPlaybackSnapshot();
            const adopt = snapshot && canAdoptIosPlayback(restoredSong, nativeRef, snapshot.generation);
            startIosNativeTrack(restoredSong, nativeRef, takeResumeTime(pendingResumeTimeRef), iosAutoplay ?? false, {
                adoptGeneration: adopt ? snapshot.generation : iosResumeGeneration,
                queueItemId: restoredSong.iosQueueItemId,
            });
        } else if ('file' in audio) {`);
    replace(restore, '            setAudioSrc(audio.blobUrl);', '            setAudioSrc(blobUrl);');
    replace(restore, 'import { getLocalSongs }', 'import { getLocalSong, getLocalSongs }');
    replace(restore, `        const songs = await getLocalSongs();
        if (overtaken()) return 'stale';

        if (localSongId) {
            songToRestore = songs.find(candidate => candidate.id === localSongId);
        }

        if (!songToRestore) {
            songToRestore = songs.find(candidate =>`, `        if (localSongId) songToRestore = await getLocalSong(localSongId);
        if (overtaken()) return 'stale';
        if (!songToRestore) {
            const songs = await getLocalSongs();
            if (overtaken()) return 'stale';
            songToRestore = songs.find(candidate =>`);
    // Older iOS imports may have no catalog rows yet. Share the in-flight
    // repair across Home, the catalog hook and session restore, including errors.
    replace('src/services/localLibraryImportCatalog.ts',
        'export const ensureLocalLibraryInitialized = async (): Promise<void> => {',
        `let pendingInitialization: Promise<void> | undefined;
export const ensureLocalLibraryInitialized = (): Promise<void> => {
  return pendingInitialization ??= initializeCatalog().finally(() => { pendingInitialization = undefined; });
};

const initializeCatalog = async (): Promise<void> => {`);
    const session = root + 'restore/useSessionRestoreController.ts';
    // Both paths rebuild a mixed queue one local row at a time. Building the
    // artist/album maps inside that loop indexed the whole library per row.
    replace(adapters, '    const catalogIndex = catalog\n        ? buildLocalLibraryIndex(catalog.entities, catalog.assignments)\n        : undefined;',
        '    const catalogIndex = preparedIndex ?? (catalog ? buildLocalLibraryIndex(catalog.entities, catalog.assignments) : undefined);');
    replace(adapters, '    coverSize: number = QUEUE_COVER_SIZE,\n): UnifiedSong[] {',
        '    coverSize: number = QUEUE_COVER_SIZE,\n    preparedIndex?: LocalLibraryIndex,\n): UnifiedSong[] {');
    for (const [file, rows] of [[local, 'songs'], [session, 'localSongs']]) {
        const anchor = `const songsById = new Map(${rows}.map(song => [song.id, song]));`;
        replace(file, anchor, anchor + '\n' + (file === local ? '        ' : '                    ') +
            'const catalogIndex = buildLocalLibraryIndex(catalog.entities, catalog.assignments);');
        replace(file, "from '../../../../services/playbackAdapters';",
            "from '../../../../services/playbackAdapters';\nimport { buildLocalLibraryIndex } from '../../../../utils/localLibraryIndex';");
    }
    replace(local, 'buildLocalQueue([localSong], undefined, catalog)[0]',
        'buildLocalQueue([localSong], undefined, catalog, undefined, catalogIndex)[0]');
    replace(session, '                        return buildLocalQueue([localSong], undefined, catalog)[0] || null;',
        `                        const rebuilt = buildLocalQueue([localSong], undefined, catalog, undefined, catalogIndex)[0];
                        return rebuilt && cached.iosQueueItemId ? { ...rebuilt, iosQueueItemId: cached.iosQueueItemId } : rebuilt ?? null;`);
    const cache = root + 'persistPlaybackCache.ts';
    imports(cache, "import type { SongResult, UnifiedSong } from '../../../types';",
        'usePlaybackStore', '../../../stores/usePlaybackStore');
    imports(cache, "import type { SongResult, UnifiedSong } from '../../../types';",
        'getPlaybackSongKey', '../../../utils/appPlaybackGuards');
    replace(cache, '    const sanitizedQueue = queue', `    // Some callers persist the input array immediately after the store assigned its row IDs.
    const liveQueue = usePlaybackStore.getState().playQueue;
    const sameRows = liveQueue.length === queue.length && queue.some(row => !row.iosQueueItemId)
        && liveQueue.some(row => row.iosQueueItemId)
        && queue.every((row, index) => getPlaybackSongKey(row) === getPlaybackSongKey(liveQueue[index]));
    const savedQueue = sameRows ? queue.map((row, index) => ({ ...row, iosQueueItemId: row.iosQueueItemId ?? liveQueue[index].iosQueueItemId })) : queue;
    const sanitizedQueue = savedQueue`);
    imports(session, "import { restorePlaybackSourceForSong, type RestorePlaybackSourceOutcome } from './restorePlaybackSource';",
        'refreshIosRestoreSnapshot');
    replace(session, '                if (!lastSong) {\n                    return;\n                }', `                const native = await refreshIosRestoreSnapshot(() => askedSongKeyRef.current === null);
                if (native === null) return;
                const nativeSongs = native?.trackId ? await getLocalSongs() : undefined;
                if (native?.trackId && nativeSongs) {
                    const records = nativeSongs.filter(song => song.nativeAudioRef === native.ref);
                    const [running] = buildLocalQueue(records).filter(song => getPlaybackSongKey(song) === native.trackId);
                    if (running) lastSong = { ...running, iosQueueItemId: native.queueItemId };
                }
                if (!lastSong) return;`);
    replace(session, '                        getLocalSongs(),', '                        nativeSongs ?? getLocalSongs(),');
    replace(session, '                    outcome = await restorePlaybackSourceForSong(lastSong, sourceRestoreOptions);',
        `                    outcome = await restorePlaybackSourceForSong(lastSong, {
                        ...sourceRestoreOptions,
                        iosAutoplay: autoPlayOnLaunch,
                        iosResumeGeneration: native?.trackId ? native.generation : undefined,
                        iosQueueItemId: lastSong.iosQueueItemId,
                    });`);
    const stage = root + 'useStagePlaybackController.ts';
    // External stage sockets can otherwise keep reconnecting behind local music.
    imports(stage, "import { usePlaybackStore } from '../../../stores/usePlaybackStore';",
        'useBackgroundLyricHoldStore', '../backgroundThrottling/backgroundLyricHoldStore');
    replace(stage, '    const stageSource: StageSource | null = isElectronWindow',
        `    const backgrounded = useBackgroundLyricHoldStore(state => state.background);
    const suspendStage = backgrounded && isIosNativeSource(audioSrc) && activePlaybackContext !== 'stage';
    const stageSource: StageSource | null = suspendStage ? null : isElectronWindow`);
    imports(stage, "import { useCallback, useEffect, useRef, useState } from 'react';",
        'getIosConfirmedPlaybackPosition, getIosPlaybackPosition, getIosQueueItemId, isIosNativeSource', '../../../services/iosNativePlayback');
    replace(stage, 'type RoutedPlaybackSnapshot = PlaybackSnapshot & { route?: PlaybackRoute };',
        'type RoutedPlaybackSnapshot = PlaybackSnapshot & { route?: PlaybackRoute; iosQueueItemId?: string };');
    replace(stage, '            currentTime: onHifi ? getHifiPosition() : onExternal ? getExternalPosition() : audioRef.current?.currentTime ?? currentTime.get(),',
        `            iosQueueItemId: isIosNativeSource(audioSrc) ? getIosQueueItemId() : undefined,
            currentTime: isIosNativeSource(audioSrc)
                ? getIosPlaybackPosition() ?? getIosConfirmedPlaybackPosition() ?? currentTime.get()
                : onHifi ? getHifiPosition() : onExternal ? getExternalPosition() : audioRef.current?.currentTime ?? currentTime.get(),`);
    replace(stage, "&& (snapshot.route === 'hifi' || !snapshot.audioSrc),", "&& (snapshot.route === 'hifi' || !snapshot.audioSrc || isIosNativeSource(snapshot.audioSrc)),");
    replace(stage, '            queue: snapshot.playQueue,\n            stillWanted,\n            pendingResumeTimeRef,',
        '            queue: snapshot.playQueue,\n            stillWanted,\n            pendingResumeTimeRef,\n            iosAutoplay: shouldAutoPlayRef.current,\n            iosQueueItemId: snapshot.iosQueueItemId,');
    replace(stage, '    const clearMainPlaybackContext = useCallback(() => {',
        '    const clearMainPlaybackContext = useCallback((preserveNativeSnapshot = false) => {');
    replace(stage, '        mainPlaybackSnapshotRef.current = null;\n        lastKnownMainSongRef.current = null;',
        '        if (!preserveNativeSnapshot) mainPlaybackSnapshotRef.current = null;\n        lastKnownMainSongRef.current = null;');
    replace(stage, "            clearMainPlaybackContext();\n            stagePlaybackSnapshotRef.current = null;\n            setActivePlaybackContext('stage');",
        "            clearMainPlaybackContext(isIosNativeSource(mainPlaybackSnapshotRef.current?.audioSrc));\n            stagePlaybackSnapshotRef.current = null;\n            setActivePlaybackContext('stage');", 2);
    replace(stage, "            stagePlaybackSnapshotRef.current = null;\n            setActivePlaybackContext('main');\n            clearMainPlaybackContext();\n            return;",
        `            stagePlaybackSnapshotRef.current = null;
            setActivePlaybackContext('main');
            const saved = mainPlaybackSnapshotRef.current;
            if (isIosNativeSource(saved?.audioSrc)) applyPlaybackSnapshot(saved);
            else clearMainPlaybackContext();
            return;`);
    replace(stage, "        clearMainPlaybackContext();\n    }, [activePlaybackContext, clearMainPlaybackContext, setActivePlaybackContext, stageSource]);",
        `        const saved = mainPlaybackSnapshotRef.current;
        if (isIosNativeSource(saved?.audioSrc)) applyPlaybackSnapshot(saved);
        else clearMainPlaybackContext();
    }, [activePlaybackContext, applyPlaybackSnapshot, clearMainPlaybackContext, setActivePlaybackContext, stageSource]);`);

    const transport = root + 'bridges/usePlaybackTransportController.ts';
    imports(transport, "import { hifiTransport, isHifiRoute } from '../../../../services/hifi/hifiPlayback';", 'controlIosPlayback');
    replace(transport, '        wantsPlayback.current = true;', "        wantsPlayback.current = true;\n        if (controlIosPlayback('play')) return;");
    replace(transport, '        transportRevision.current++;\n        wantsPlayback.current = false;\n\n        // Before the fade logic',
        "        transportRevision.current++;\n        wantsPlayback.current = false;\n        if (controlIosPlayback('pause')) return;\n\n        // Before the fade logic");
    const interaction = root + 'bridges/usePlaybackInteractionBridge.ts';
    imports(interaction, "import { hifiTransport, isHifiRoute } from '../../../../services/hifi/hifiPlayback';",
        'hasIosNativePlayback, iosPlaybackWantsPlay, seekIosPlayback');
    replace(interaction, '        // mpv plays this song: the deck below is silent and has no source. No fades on that route.',
        `        if (hasIosNativePlayback()) {
            if (iosPlaybackWantsPlay()) pausePlayback();
            else startPlaybackFromInteraction();
            return;
        }

        // mpv plays this song: the deck below is silent and has no source. No fades on that route.`);
    replace(interaction, 'if (!seekExternalPlayback(nextTime) && !seekHifiRoute(nextTime)',
        'if (!seekIosPlayback(nextTime) && !seekExternalPlayback(nextTime) && !seekHifiRoute(nextTime)', 2);

    // The Web Audio gain graph has no signal while AVPlayer owns the source.
    const audioGraph = root + 'bridges/usePlaybackAudioBridge.ts';
    imports(audioGraph, "import { usePlaybackStore } from '../../../../stores/usePlaybackStore';", 'isIosNativeSource');
    replace(audioGraph, "        if (replayGainMode !== 'auto') return undefined;",
        "        if (isIosNativeSource(audioSrc) || replayGainMode !== 'auto') return undefined;");
    replace(audioGraph, '    }, [applyReplayGain, replayGainMode]);',
        '    }, [applyReplayGain, replayGainMode, audioSrc]);');

    const visualizer = root + 'bridges/usePlaybackVisualizerBridge.ts';
    imports(visualizer, "import { useCallback, useEffect, useRef } from 'react';", 'getIosPlaybackPosition, hasIosNativePlayback, isIosNativeSource');
    replace(visualizer, 'if (!ownsClock || getDisplayElement?.()) return;', 'if (!ownsClock || hasIosNativePlayback() || getDisplayElement?.()) return;');
    replace(visualizer, '        const isActuallyPlaying = !isHifiActive',
        '        const nativePlaying = hasIosNativePlayback();\n        const isActuallyPlaying = !nativePlaying && !isHifiActive');
    replace(visualizer, '        if (isExternalRouteActive) {\n            // A frame', `        if (nativePlaying) {
            const time = getIosPlaybackPosition();
            if (time === null || lyrics !== selectDisplayLyrics(usePlaybackStore.getState())) return;
            currentTime.set(time);
            const effectiveLyricTime = time - displayOffsetMsRef.current / 1000;
            showLyricTime(effectiveLyricTime);
            showLine(lyrics ? findLatestActiveLineIndex(lyrics.lines, effectiveLyricTime) : -1);
        } else if (isExternalRouteActive) {
            // A frame`);
    // Native queue advancement doesn't need the hidden Web clock. Restart the
    // effect on route changes so a hidden HTML deck still gets its timer.
    replace(visualizer, '    const duration = usePlaybackStore(state => state.duration);',
        `    const duration = usePlaybackStore(state => state.duration);
    const nativeClock = usePlaybackStore(state => isIosNativeSource(state.audioSrc));
    const nextNativeBreath = useRef(0);`);
    replace(visualizer, '                heldTimer = window.setTimeout(tick, HELD_TICK_MS);',
        '                if (!nativeClock) heldTimer = window.setTimeout(tick, HELD_TICK_MS);');
    replace(visualizer, '    }, [animationFrameRef, updateLoop]);',
        '    }, [animationFrameRef, updateLoop, nativeClock]);');
    replace(visualizer, 'const HELD_TICK_MS = 250;', 'const HELD_TICK_MS = 250;\nconst IDLE_EMPTY_SIGNAL = new Uint8Array(0);');
    replace(visualizer, `        } else {
            const time = Date.now() / 2000;
            const breath = (Math.sin(time) + 1) * 20;
            audioPower.set(breath);
            audioBands.bass.set(breath);
            audioBands.lowMid.set(breath);
            audioBands.mid.set(breath);
            audioBands.vocal.set(breath);
            audioBands.treble.set(breath);
            audioBands.spectrum?.set(new Uint8Array(0));
        }`, `        } else {
            const idleSpectrum = audioBands.spectrum;
            if (idleSpectrum && idleSpectrum.get().length !== 0) idleSpectrum.set(IDLE_EMPTY_SIGNAL);
            // AVPlayer supplies no analyser. Only sample the slow synthetic
            // breathing signal at 15 Hz. Lyrics and transport still run every frame.
            if (document.visibilityState !== 'hidden' && (!nativePlaying || performance.now() >= nextNativeBreath.current)) {
                if (nativePlaying) nextNativeBreath.current = performance.now() + 1000 / 15;
                const time = Date.now() / 2000;
                const breath = (Math.sin(time) + 1) * 20;
                audioPower.set(breath);
                audioBands.bass.set(breath);
                audioBands.lowMid.set(breath);
                audioBands.mid.set(breath);
                audioBands.vocal.set(breath);
                audioBands.treble.set(breath);
            }
        }`);

    const mediaSession = 'src/hooks/useMediaSessionBridge.ts';
    imports(mediaSession, "import { useEffect } from 'react';", 'isIosNativeSource', '../services/iosNativePlayback');
    replace(mediaSession, '    const playbackRoute = usePlaybackStore(state => state.playbackRoute);',
        '    const playbackRoute = usePlaybackStore(state => state.playbackRoute);\n    const nativeAudio = isIosNativeSource(audioSrc);');
    replace(mediaSession, "        if (!('mediaSession' in navigator)) {",
        "        if (nativeAudio || !('mediaSession' in navigator)) {", 3);
    replace(mediaSession, '    }, [audioRef, isNowPlayingControlDisabledRef,',
        '    }, [nativeAudio, audioRef, isNowPlayingControlDisabledRef,');
    replace(mediaSession, '    }, [audioRef, audioSrc, cachedCoverUrl,',
        '    }, [nativeAudio, audioRef, audioSrc, cachedCoverUrl,');
    replace(mediaSession, '    }, [currentSong, isNowPlayingStageActive, playerState]);',
        '    }, [nativeAudio, currentSong, isNowPlayingStageActive, playerState]);');

    const yieldWeb = 'src/components/hifi/useWebEngineYield.ts';
    imports(yieldWeb, "import { usePlaybackStore } from '../../stores/usePlaybackStore';", 'isIosNativeSource', '../../services/iosNativePlayback');
    replace(yieldWeb, "    let lastRoute: PlaybackRoute = 'web';", "    let lastRoute: PlaybackRoute | 'ios' = 'web';");
    replace(yieldWeb, '        const route = usePlaybackStore.getState().playbackRoute;',
        "        const { playbackRoute, audioSrc } = usePlaybackStore.getState();\n        const route = isIosNativeSource(audioSrc) ? 'ios' : playbackRoute;");
    replace(yieldWeb, "        if (route === 'hifi') yieldWebEngine(ports);", "        if (route === 'hifi' || route === 'ios') yieldWebEngine(ports);");
    replace(yieldWeb, "console.info('[HiFi] the Web engine yielded to mpv',", "console.info('[Playback] yielded the Web audio decks',");

    const decks = 'src/services/automix/useAutomixDecks.ts';
    imports(decks, "import { usePlaybackStore, type TransitionDisplay } from '../../stores/usePlaybackStore';",
        'isIosNativeSource', '../iosNativePlayback');
    replace(decks, "const balancing = usePlaybackStore(state => state.replayGainMode === 'auto');",
        "const balancing = usePlaybackStore(state => state.replayGainMode === 'auto' && !isIosNativeSource(state.audioSrc));");

    // Keep SceneHost and the last composited theme. Pause the existing frame
    // queue (including Latent's shader callbacks) even with the FPS cap off.
    const limiter = 'src/utils/frameRateLimiter.ts';
    imports(limiter, "import type { VisualizerFrameRate } from '../types';", 'isIosPlatform', '../services/iosRuntime');
    replace(limiter, '    getFrameRate: () => VisualizerFrameRate;',
        '    setSuspended: (value: boolean) => void;\n    getFrameRate: () => VisualizerFrameRate;');
    replace(limiter, '    let nextHandle = 1;', '    let suspended = false;\n    let nextHandle = 1;');
    replace(limiter, 'if (nativeFrameHandle !== null || callbacks.size === 0)', 'if (suspended || nativeFrameHandle !== null || callbacks.size === 0)');
    replace(limiter, '        getFrameRate: () => frameRate,', `        setSuspended: value => {
            if (suspended === value) return;
            suspended = value;
            if (nativeFrameHandle !== null) nativeCancelAnimationFrame(nativeFrameHandle);
            nativeFrameHandle = null;
            lastProcessedTimestamp = 0;
            scheduleNativeFrame();
        },
        getFrameRate: () => frameRate,`);
    replace(limiter, 'let installedLimiter: FrameRateLimitedRaf | null = null;',
        `let installedLimiter: FrameRateLimitedRaf | null = null;
export const suspendIosFrames = (held: boolean) => {
    if (isIosPlatform()) installedLimiter?.setSuspended(held);
};`);
    for (const rate of ['frameRate', 'initialFrameRate']) {
        replace(limiter, `if (${rate} === 'off') {\n        restoreGlobalVisualizerFrameRateLimiter();`,
            `if (${rate} === 'off' && !isIosPlatform()) {\n        restoreGlobalVisualizerFrameRateLimiter();`);
    }

    const app = 'src/App.tsx';
    imports(app, "import { useWebEngineYield } from './components/hifi/useWebEngineYield';",
        'hasIosNativePlayback, isIosNativeSource, seekIosPlayback, setIosPlaybackVolume, useIosNativeQueue', './services/iosNativePlayback');
    replace(app, '        const clampedVolume = clampMediaVolume(targetVolume);',
        '        const clampedVolume = clampMediaVolume(targetVolume);\n        if (setIosPlaybackVolume(clampedVolume, isMuted)) return;');
    replace(app, '        isEnabled: automixEnabled && !isNowPlayingStageActive',
        '        isEnabled: automixEnabled && !isIosNativeSource(audioSrc) && !isNowPlayingStageActive');
    replace(app, '        hifiBlocked: hifiBlocksAutomix,', '        hifiBlocked: hifiBlocksAutomix || isIosNativeSource(audioSrc),');
    replace(app, '    useWebEngineYield({ audioRef, audioContextRef, automix });',
        `    useWebEngineYield({ audioRef, audioContextRef, automix });
    useIosNativeQueue(audioSrc, playQueue, currentSong, effectiveLoopMode, isFmMode, playSong);
    if (import.meta.env.VITE_FOLIA_FIXTURE === '1') {
        (window as Window & { __foliaIosPlayLocal?: typeof onPlayLocalSong }).__foliaIosPlayLocal = onPlayLocalSong;
    }
    useEffect(() => { setIosPlaybackVolume(volume, isMuted); }, [audioSrc, volume, isMuted]);`);
    replace(app, '    const { personalFmSelection, personalFmSelectionLabel,',
        `    if (import.meta.env.VITE_FOLIA_FIXTURE === '1') {
        (window as Window & { __foliaIosReviewControls?: Record<string, () => unknown> }).__foliaIosReviewControls = {
            toggle: togglePlay, enterStage: openStagePlayer, leaveStage: leaveStagePlayback,
        };
    }

    const { personalFmSelection, personalFmSelectionLabel,`);
    replace(app, '        if (element) currentTime.set(element.currentTime);',
        '        if (element && !hasIosNativePlayback()) currentTime.set(element.currentTime);');
    replace(app, '    const seekMainAudio = useCallback((time: number) => {',
        '    const seekMainAudio = useCallback((time: number) => {\n        if (seekIosPlayback(time)) return;');
    replace(app, "src={playbackRoute === 'hifi' ? undefined : automix.deckSrc(deck)}",
        "src={playbackRoute === 'hifi' || isIosNativeSource(audioSrc) ? undefined : automix.deckSrc(deck)}");
    replace(app, '                if (isHifiRoute()) return;', '                if (isHifiRoute() || hasIosNativePlayback()) return;', 8);
    replace(app, '                if (automix.isTransitionAudible() || !audioSrc) return;',
        '                if (hasIosNativePlayback() || automix.isTransitionAudible() || !audioSrc) return;');

    const playbackPage = 'src/components/modal/settings/pages/PlaybackPage.tsx';
    imports(playbackPage, "import { transitionCapabilities } from '../../../../services/automix/stems';",
        'isIosNativeSource');
    imports(playbackPage, "import { transitionCapabilities } from '../../../../services/automix/stems';",
        'usePlaybackStore', '../../../../stores/usePlaybackStore');
    replace(playbackPage, '    const { t } = useTranslation();', `    const { t, i18n } = useTranslation();
    const nativeAudio = usePlaybackStore(state => isIosNativeSource(state.audioSrc));`);
    replace(playbackPage, '    return (\n        <>', `    return (
        <>
            {nativeAudio && <p role="status" className="text-sm opacity-70">
                {i18n.language.startsWith('zh')
                    ? '当前曲目使用 iOS 原生播放。频谱、均衡器、音效和混音选项仅在 Web 播放时生效。'
                    : 'This track uses iOS playback. Spectrum, equalizer, effects and mixing apply to Web playback only.'}
            </p>}`);

    patchProgressBar(replace, imports);
}

function patchProgressBar(replace, imports) {
    const file = 'src/components/ProgressBar.tsx';
    imports(file, "import { useChorusMarkerFraction } from './progressChorusMarker';",
        'getIosProgressPosition, subscribeIosPlayback, traceIosProgressPosition', '../services/iosNativePlayback');
    replace(file, '        const safeValue = Number.isFinite(value)', `        const nativePosition = !disabled && !bypassDrag ? getIosProgressPosition() : null;
        value = nativePosition ?? value;
        const safeValue = Number.isFinite(value)`);
    replace(file, '    }, [duration, edgeStyle]);', `        if (nativePosition !== null) traceIosProgressPosition(clampedValue);
    }, [duration, edgeStyle, disabled]);`);
    replace(file, '        updateUI(currentTime.get(), true);\n    }, [currentTime, updateUI]);', `        updateUI(currentTime.get(), true);
        return subscribeIosPlayback(() => {
            if (getIosProgressPosition() !== null) updateUI(currentTime.get());
        });
    }, [currentTime, updateUI]);`, 1);
    replace(file, '        updateUI(value, true);\n        onSeek(value);', '        updateUI(value, true, true, true);\n        onSeek(value);');
    replace(file, '    const isDraggingRef = useRef(false);', `    const isDraggingRef = useRef(false);
    const gesture = useRef(createRangeSeekGesture()).current;
    const iosPointer = isIosNativeRuntime();
    const valueAt = (event: React.PointerEvent<HTMLInputElement>) => {
        const rect = event.currentTarget.getBoundingClientRect();
        return rangePosition(event.clientX, rect.left, rect.width, duration || 100);
    };
    const afterPaint = (reset: () => void) => requestAnimationFrame(() => requestAnimationFrame(reset));`);
    replace(file, '    const handleInput = (e: React.FormEvent<HTMLInputElement>) => {', `    const handleInput = (e: React.FormEvent<HTMLInputElement>) => {
        if (iosPointer && !gesture.acceptsInput()) return;`);
    replace(file, '        isDraggingRef.current = true;\n        e.currentTarget.setPointerCapture', `        if (iosPointer) {
            if (e.button !== 0 || !gesture.start(e.pointerId)) return;
            e.preventDefault();
        }
        isDraggingRef.current = true;
        if (iosPointer) updateUI(valueAt(e), true, true, true);
        e.currentTarget.setPointerCapture`);
    replace(file, '    const handleSeekEnd = (e: React.PointerEvent<HTMLInputElement>) => {\n        if (disabled) return;\n        const value = Number(e.currentTarget.value);', `    const handleSeekEnd = (e: React.PointerEvent<HTMLInputElement>) => {
        const gestureId = iosPointer ? gesture.finish(e.pointerId, afterPaint) : null;
        if (iosPointer && gestureId === null) return;
        if (disabled) {
            isDraggingRef.current = false;
            onSeekEnd?.();
            return;
        }
        const value = iosPointer ? valueAt(e) : e.currentTarget.valueAsNumber;`);
    replace(file, '        onSeek(value);\n        onSeekEnd?.();', `        if (gestureId !== null) markSeekRelease('player-range', value, performance.now(), gestureId);
        onSeek(value);
        onSeekEnd?.();`);
    replace(file, '    const handleSeekCancel = () => {', `    const handleSeekCancel = (e: React.PointerEvent<HTMLInputElement>) => {
        if (iosPointer && gesture.finish(e.pointerId, afterPaint) === null) return;`);
    replace(file, '                    onPointerDown={handleSeekStart}', `                    onKeyDown={() => gesture.allowKeyboardInput()}
                    onPointerDown={handleSeekStart}
                    onPointerMove={event => {
                        if (iosPointer && gesture.owns(event.pointerId)) updateUI(valueAt(event), true, true, true);
                    }}
                    onLostPointerCapture={iosPointer ? handleSeekCancel : undefined}
                    style={iosPointer ? { touchAction: 'none' } : undefined}`);
}
