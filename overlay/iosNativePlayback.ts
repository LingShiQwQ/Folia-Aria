import { iosPlugin, nativeTransportEnabled, observeIosVisibility } from './iosRuntime.ts';
import { useEffect, useRef } from 'react';
import { getPlaybackSongKey } from '../utils/appPlaybackGuards';
import { PlayerState, type LocalSong, type SongResult, type StageLoopMode } from '../types';
import { usePlaybackStore } from '../stores/usePlaybackStore';
import { setStatusMessage } from '../stores/useStatusMessageStore';
import { useAudioSettingsStore } from '../stores/useAudioSettingsStore';
import { announceQueueEnd } from '../components/scenes/engine/queueEnd';
import { isQueueSongPlayable } from '../components/app/playback/playableSong';
import { nextPlayableQueueIndex, prevQueueIndex, queueLoopMode } from '../utils/playbackNeighbors';
import { createNativePlaybackClock, type IosPlaybackSnapshot } from './nativePlaybackClock';
import { noteLatticeSeek } from './iosLatticeFrames';
import { traceIosLifecycle } from './iosLocalMusic';
import { markNativeSeekCommit, traceNativeSeekDisplay, traceNativeSeekSnapshot } from './seekTrace';
import type { PlaybackNavigationOptions } from '../types/appPlayback';

const sourcePrefix = 'folia-native-audio:';
export const IOS_SNAPSHOT_EVENT = 'folia-audio-snapshot';

type Track = ReturnType<typeof trackInfo>;
type QueueTrack = Track & { queueItemId: string; next?: string; previous?: string };

interface PlaybackPlugin {
    loadTrack(options: Track & { position: number; autoplay: boolean; adoptGeneration?: number; queueItemId?: string }): Promise<IosPlaybackSnapshot>;
    getSnapshot(): Promise<IosPlaybackSnapshot>;
    play(options: { generation?: number }): Promise<IosPlaybackSnapshot>;
    pause(options: { generation?: number }): Promise<IosPlaybackSnapshot>;
    seek(options: { seconds: number; requestId: string; generation?: number }): Promise<IosPlaybackSnapshot>;
    stop(options: { keepSession: boolean }): Promise<unknown>;
    setQueue(options: { tracks: QueueTrack[]; repeatOne: boolean }): Promise<unknown>;
    setVolume(options: { volume: number; muted: boolean }): Promise<unknown>;
}

function plugin(): PlaybackPlugin | null {
    return nativeTransportEnabled() ? iosPlugin<PlaybackPlugin>('FoliaAudio') : null;
}

export function iosNativeAudioRef(song: LocalSong): string | null {
    return plugin() ? song.nativeAudioRef ?? null : null;
}

export function isIosNativeSource(source: string | null | undefined): boolean {
    return source?.startsWith(sourcePrefix) ?? false;
}

export function hasIosNativePlayback(): boolean {
    return isIosNativeSource(usePlaybackStore.getState().audioSrc);
}

const clock = createNativePlaybackClock();
const subscribers = new Set<() => void>();
interface Selection {
    trackId: string;
    generation?: number;
    queueItemId?: string;
    lastPosition: number;
    wantsPlayback: boolean;
    pendingIntent?: object;
    bravaisClickId?: number;
    tracedSnapshot?: boolean;
}

let selected: Selection | null = null;
// FoliaNativePlayback.load changes the selected row but retains the queue.
let sentQueue: { rows: SongResult[]; mode: StageLoopMode; current: string; tracks: QueueTrack[] } | undefined;
let lastQueueEnd = -1;
const requestScope = Date.now().toString(36);
let requestSequence = 0;
let lastError = '';
let sourceSubscribed = false;
let resyncing = false;
let backgrounded = false;

function trackInfo(song: SongResult, ref = song.iosAudioRef) {
    return {
        trackId: getPlaybackSongKey(song),
        ref,
        title: song.name,
        artist: song.artists.map(artist => artist.name).join(' / '),
        album: song.album?.name ?? '',
        artworkUrl: song.album?.coverUrl,
        duration: song.durationMs / 1000,
    };
}

function publish() {
    const snapshot = clock.snapshot;
    const state = usePlaybackStore.getState();
    if (!selected || !snapshot || !isIosNativeSource(state.audioSrc)) return;
    if (selected.trackId === snapshot.trackId && selected.generation !== undefined && snapshot.generation >= selected.generation) {
        if (selected.bravaisClickId !== undefined && !selected.tracedSnapshot) {
            selected.tracedSnapshot = true;
            traceIosLifecycle(`playback:snapshot click=${selected.bravaisClickId} generation=${snapshot.generation} state=${snapshot.state}`);
        }
        selected.generation = snapshot.generation;
        selected.queueItemId = snapshot.queueItemId;
        if (snapshot.queueItemId && state.currentSong && getPlaybackSongKey(state.currentSong) === snapshot.trackId
            && state.currentSong.iosQueueItemId !== snapshot.queueItemId) {
            state.setCurrentSong({ ...state.currentSong, iosQueueItemId: snapshot.queueItemId });
        }
        if (snapshot.position !== undefined) selected.lastPosition = snapshot.position;
        if (!selected.pendingIntent) selected.wantsPlayback = snapshot.wantsPlayback === true;
        if (snapshot.duration && snapshot.duration !== state.duration) state.setDuration(snapshot.duration);
        const playerState = snapshot.state === 'failed' || snapshot.interrupted ? PlayerState.PAUSED
            : snapshot.state === 'ended' ? PlayerState.IDLE
            : selected.wantsPlayback ? PlayerState.PLAYING
            : PlayerState.PAUSED;
        if (state.playerState !== playerState) state.setPlayerState(playerState);
        if (snapshot.error && lastError !== `${snapshot.generation}:${snapshot.error}`) {
            lastError = `${snapshot.generation}:${snapshot.error}`;
            setStatusMessage({ type: 'error', text: snapshot.error, durationMs: 8000 });
        }
        if (snapshot.queueEnded && lastQueueEnd !== snapshot.generation) {
            lastQueueEnd = snapshot.generation;
            announceQueueEnd();
        } else if (!snapshot.queueEnded) {
            lastQueueEnd = -1;
        }
    }
    subscribers.forEach(handler => handler());
}

export function acceptIosPlaybackSnapshot(snapshot: IosPlaybackSnapshot): void {
    if (clock.accept(snapshot, performance.now())) {
        traceNativeSeekSnapshot(snapshot);
        publish();
    }
}

export async function refreshIosPlaybackSnapshot(isCurrent = () => true): Promise<IosPlaybackSnapshot | null> {
    const audio = plugin();
    if (!audio) return null;
    try {
        const snapshot = await audio.getSnapshot();
        if (!isCurrent() || !Number.isSafeInteger(snapshot?.generation) || !Number.isSafeInteger(snapshot?.sequence)
            || (!snapshot.trackId && snapshot.state !== 'idle')) return null;
        acceptIosPlaybackSnapshot(snapshot);
        return clock.snapshot;
    } catch (error) {
        console.warn('[folia-ios-audio] getSnapshot failed', error);
        return null;
    }
}

// An explicit idle snapshot permits restoring the saved song. A silent native
// bridge may still be playing, so never replace its item on a failed read.
export async function refreshIosRestoreSnapshot(isCurrent: () => boolean) {
    if (!plugin()) return undefined;
    for (let attempt = 0; attempt < 2 && isCurrent(); attempt++) {
        let live = true;
        let timer: number | undefined;
        try {
            const snapshot = await Promise.race([
                refreshIosPlaybackSnapshot(() => live && isCurrent()),
                new Promise<null>(resolve => {
                    timer = window.setTimeout(() => resolve(null), 600);
                }),
            ]);
            if (snapshot) return snapshot;
        } finally {
            live = false;
            window.clearTimeout(timer);
        }
        if (attempt === 0) await new Promise(resolve => window.setTimeout(resolve, 100));
    }
    return null;
}

export function subscribeIosPlayback(handler: () => void): () => void {
    subscribers.add(handler);
    return () => { subscribers.delete(handler); };
}

export function getIosPlaybackSnapshot(): IosPlaybackSnapshot | null {
    return clock.snapshot;
}

export function getIosPlaybackPosition(): number | null {
    if (resyncing || selected?.generation === undefined) return null;
    return clock.position(selected.trackId, selected.generation, performance.now());
}

export function getIosConfirmedPlaybackPosition(): number | null {
    return selected?.lastPosition ?? null;
}

export function getIosProgressPosition(): number | null {
    if (resyncing || !selected || !hasIosNativePlayback()) return null;
    return clock.displayPosition(selected.trackId, selected.generation, performance.now()) ?? selected.lastPosition;
}

export function traceIosProgressPosition(seconds: number): void {
    const snapshot = clock.snapshot;
    if (!selected || !snapshot || snapshot.generation !== selected.generation || snapshot.trackId !== selected.trackId) return;
    traceNativeSeekDisplay(snapshot, seconds);
}

export function iosPlaybackWantsPlay(): boolean {
    return selected?.wantsPlayback === true;
}

export function getIosQueueItemId(): string | undefined {
    return selected?.queueItemId;
}

export function getIosHandoffAutoplay(sequence: number | undefined, fallback: boolean): boolean {
    const snapshot = clock.snapshot;
    if (sequence === undefined || snapshot?.handoffSequence !== sequence) return fallback;
    return selected?.pendingIntent ? selected.wantsPlayback : snapshot.wantsPlayback === true;
}

export function canAdoptIosPlayback(song: SongResult, ref: string, generation: number): boolean {
    return clock.snapshot?.generation === generation && clock.snapshot.trackId === getPlaybackSongKey(song) && clock.snapshot.ref === ref
        && (!song.iosQueueItemId || !clock.snapshot.queueItemId || song.iosQueueItemId === clock.snapshot.queueItemId);
}

export function startIosNativeTrack(
    song: SongResult, ref: string, position: number, autoplay: boolean,
    options: { adoptGeneration?: number; queueItemId?: string; bravaisClickId?: number } = {},
): void {
    const audio = plugin();
    if (!audio) return;
    if (!sourceSubscribed) {
        sourceSubscribed = true;
        usePlaybackStore.subscribe((next, old) => {
            if (!isIosNativeSource(old.audioSrc) || isIosNativeSource(next.audioSrc)) return;
            selected = null;
            sentQueue = undefined;
            clock.clearSeek();
            void audio.stop({ keepSession: true }).catch(reportCommandError);
        });
    }
    const track = trackInfo(song, ref);
    const { adoptGeneration, queueItemId, bravaisClickId } = options;
    const adoptPlayback = adoptGeneration !== undefined && canAdoptIosPlayback(song, ref, adoptGeneration);
    const selection: Selection = {
        trackId: track.trackId,
        queueItemId,
        bravaisClickId,
        lastPosition: adoptPlayback ? clock.snapshot?.position ?? position : position,
        wantsPlayback: adoptPlayback ? clock.snapshot?.wantsPlayback === true : autoplay,
    };
    clock.clearSeek();
    selected = selection;
    const state = usePlaybackStore.getState();
    state.setDuration(track.duration || 0);
    state.setPlayerState(selection.wantsPlayback ? PlayerState.PLAYING : PlayerState.PAUSED);
    // Keep a source identity for upstream's source/lyrics-only checks. It is
    // intercepted before React assigns an address to either HTML deck.
    state.setAudioSrc(sourcePrefix + encodeURIComponent(ref));
    const { volume, isMuted } = useAudioSettingsStore.getState();
    void audio.setVolume({ volume, muted: isMuted }).catch(reportCommandError);
    if (bravaisClickId !== undefined) {
        traceIosLifecycle(`playback:load click=${bravaisClickId} queue=${state.playQueue.length}`);
    }
    if (adoptPlayback) {
        traceIosLifecycle(`playback:adopt generation=${adoptGeneration}`);
    }
    void audio.loadTrack({ ...track, position, autoplay, adoptGeneration, queueItemId }).then(snapshot => {
        if (selected !== selection) return;
        selection.generation = snapshot.generation;
        acceptIosPlaybackSnapshot(snapshot);
        publish();
    }).catch(error => {
        if (selected !== selection) return;
        if (adoptGeneration === undefined) {
            selection.wantsPlayback = false;
            usePlaybackStore.getState().setPlayerState(PlayerState.PAUSED);
            reportCommandError(error);
        } else {
            selection.generation = adoptGeneration;
            void refreshIosPlaybackSnapshot().then(publish);
        }
    });
}

// The lyric bridge samples the clock synchronously when its hold is released.
// Keep the last frame until the same visibility transition has a fresh clock.
export function installIosNativePlaybackSync(setHeld: (held: boolean) => void): () => void {
    let revision = 0;
    let timer: number | undefined;
    const dispose = observeIosVisibility(hidden => {
        const request = ++revision;
        window.clearTimeout(timer);
        backgrounded = hidden;
        if (hidden) {
            resyncing = false;
            setHeld(true);
            return;
        }
        const isCurrent = () => request === revision;
        resyncing = hasIosNativePlayback();
        const refresh = refreshIosPlaybackSnapshot(isCurrent);
        if (!resyncing) {
            setHeld(false);
            return;
        }
        const resume = () => {
            if (!isCurrent() || !resyncing) return;
            window.clearTimeout(timer);
            resyncing = false;
            setHeld(false);
            publish();
        };
        // A stalled native call must never leave the entire interface frozen.
        timer = window.setTimeout(resume, 500);
        void refresh.finally(resume);
    });
    return () => {
        ++revision;
        window.clearTimeout(timer);
        backgrounded = false;
        resyncing = false;
        dispose();
        setHeld(false);
    };
}

function reportCommandError(error: unknown): void {
    setStatusMessage({ type: 'error', text: error instanceof Error ? error.message : String(error), durationMs: 8000 });
}

export function controlIosPlayback(action: 'play' | 'pause'): boolean {
    if (!hasIosNativePlayback()) return false;
    const selection = selected;
    const audio = plugin();
    if (!selection || !audio) return true;
    const intent = {};
    selection.wantsPlayback = action === 'play';
    selection.pendingIntent = intent;
    usePlaybackStore.getState().setPlayerState(selection.wantsPlayback ? PlayerState.PLAYING : PlayerState.PAUSED);
    const generation = selection.generation === undefined ? undefined : clock.snapshot?.generation;
    void audio[action]({ generation }).then(acceptIosPlaybackSnapshot).catch(reportCommandError).finally(() => {
        if (selected !== selection || selection.pendingIntent !== intent) return;
        selection.pendingIntent = undefined;
        publish();
    });
    return true;
}

export function seekIosPlayback(seconds: number): boolean {
    if (!hasIosNativePlayback()) return false;
    if (!Number.isFinite(seconds)) return true;
    const selection = selected;
    const audio = plugin();
    if (!selection || !audio) return true;
    const requestId = `web-${requestScope}-${++requestSequence}`;
    const duration = usePlaybackStore.getState().duration;
    const target = Math.max(0, duration > 0 ? Math.min(duration, seconds) : seconds);
    markNativeSeekCommit(requestId, selection.trackId, selection.generation, target);
    noteLatticeSeek();
    clock.beginSeek(requestId, target, selection.trackId, selection.generation);
    subscribers.forEach(handler => handler());
    void audio.seek({ seconds: target, requestId, generation: selection.generation })
        .then(acceptIosPlaybackSnapshot)
        .catch(reportCommandError)
        .finally(() => {
            if (selected === selection && clock.clearSeek(requestId)) publish();
        });
    return true;
}

export function setIosPlaybackVolume(volume: number, muted: boolean): boolean {
    if (!hasIosNativePlayback()) return false;
    void plugin()?.setVolume({ volume, muted }).catch(reportCommandError);
    return true;
}

function sameQueueTrack(a: QueueTrack, b: QueueTrack): boolean {
    return a.queueItemId === b.queueItemId && a.trackId === b.trackId && a.ref === b.ref
        && a.next === b.next && a.previous === b.previous && a.duration === b.duration
        && a.title === b.title && a.artist === b.artist && a.album === b.album && a.artworkUrl === b.artworkUrl;
}

export function syncIosQueue(queue: SongResult[], current: SongResult | null, loop: StageLoopMode, isFmMode: boolean): void {
    if (!hasIosNativePlayback() || !current) return;
    const mode = queueLoopMode(loop, isFmMode);
    // The first native snapshot can replace currentSong without changing any
    // native metadata. Avoid building and bridging the entire queue twice.
    // Provider availability can change independently for non-local rows.
    const selection = selected;
    const currentId = getPlaybackSongKey(current);
    const metadata = JSON.stringify([trackInfo(current), selection?.queueItemId]);
    const last = sentQueue;
    if (last?.rows === queue && last.mode === mode && last.current === metadata) return;
    const ids = queue.map(getPlaybackSongKey);
    const queueItems = queue.map(song => song.iosQueueItemId!);
    const playableIds = new Set(queueItems.filter((_, index) => isQueueSongPlayable(queue[index])));
    const makeRow = (song: SongResult, index: number, queueItemId: string) => ({
        ...trackInfo(song),
        queueItemId,
        next: queueItems[nextPlayableQueueIndex(queueItems, index, mode, id => playableIds.has(id))],
        previous: queueItems[prevQueueIndex(queueItems.length, index, mode)],
    });
    const tracks = queue.map((song, index) => makeRow(ids[index] === currentId ? current : song, index, queueItems[index]));
    if (!ids.includes(currentId)) tracks.push(makeRow(current, -1, selected?.queueItemId ?? JSON.stringify(['detached', currentId])));
    const local = selection?.trackId === currentId && queue.every(song => song.iosAudioRef);
    if (local && last?.mode === mode && last.tracks.length === tracks.length
        && tracks.every((track, i) => sameQueueTrack(track, last.tracks[i]))) {
        // Keep the object identity so a pending bridge rejection invalidates the cache.
        last.rows = queue;
        last.current = metadata;
        return;
    }
    const sent = local ? { rows: queue, mode, current: metadata, tracks } : undefined;
    sentQueue = sent;
    if (selected?.trackId === currentId && selected.bravaisClickId !== undefined) {
        traceIosLifecycle(`playback:queue click=${selected.bravaisClickId} queue=${tracks.length}`);
    }
    void plugin()?.setQueue({ tracks, repeatOne: mode === 'one' }).catch(error => {
        if (sentQueue === sent) sentQueue = undefined;
        reportCommandError(error);
    });
}

export function useIosNativeQueue(
    source: string | null, queue: SongResult[], current: SongResult | null, loop: StageLoopMode, isFm: boolean,
    playSong: (song: SongResult, queue: SongResult[], isFm: boolean, options: PlaybackNavigationOptions) => Promise<void>,
) {
    const playRef = useRef(playSong);
    playRef.current = playSong;
    const lastTransition = useRef('');
    useEffect(() => {
        if (!isIosNativeSource(source)) return;
        const reconcile = () => {
            if (backgrounded || resyncing || !hasIosNativePlayback()) return;
            const snapshot = clock.snapshot;
            if (!snapshot || selected?.generation === undefined) return;
            const { currentSong, playQueue, isFmMode } = usePlaybackStore.getState();
            const shown = currentSong && getPlaybackSongKey(currentSong);
            const handoff = snapshot.handoffTrackId;
            const target = handoff ?? (snapshot.automatic && shown !== snapshot.trackId ? snapshot.trackId : null);
            if (!target) return;
            const key = handoff ? `handoff:${snapshot.handoffSequence}` : `item:${snapshot.generation}`;
            if (lastTransition.current === key) return;
            const queueItemId = handoff ? snapshot.handoffQueueItemId : snapshot.queueItemId;
            const targetIndex = queueItemId === undefined ? -1 : playQueue.findIndex(row => row.iosQueueItemId === queueItemId);
            const song = playQueue[targetIndex] ?? playQueue.find(row => getPlaybackSongKey(row) === target);
            if (!song) return;
            lastTransition.current = key;
            void playRef.current(song, playQueue, isFmMode, {
                shouldNavigateToPlayer: false,
                quietLoadedToast: true,
                iosAdoptGeneration: handoff ? undefined : snapshot.generation,
                iosQueueItemId: queueItemId,
                iosHandoffSequence: handoff ? snapshot.handoffSequence : undefined,
                autoplay: handoff ? snapshot.wantsPlayback === true : undefined,
            }).catch(reportCommandError);
        };
        const unsubscribe = subscribeIosPlayback(reconcile);
        syncIosQueue(queue, current, loop, isFm);
        reconcile();
        return unsubscribe;
    }, [source, queue, current, loop, isFm]);
}
