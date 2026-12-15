import { iosPlugin } from './iosRuntime.ts';
// iOS 系统音频桥：把上游播放状态推给原生锁屏信息，并把原生遥控命令灌回播放链路。
//
// 由 scripts/build-web.mjs 写进上游检出的 src/services/iosAudioBridge.ts，
// src/index.tsx 里只在检测到 FoliaAudio 原生插件时装载（浏览器里没有这个插件，零影响）。
//
// 为什么不直接用上游的 navigator.mediaSession（src/hooks/useMediaSessionBridge.ts）：
// 那条链路在舞台接管播放时会被关掉（src/App.tsx:1602 isNowPlayingControlDisabled =
// isNowPlayingStageActive，src/components/app/playback/useStagePlaybackController.ts:205），
// 而首版的主要场景就是舞台播放，所以遥控命令由原生 MPRemoteCommandCenter 直接打进来。
//
// 原生侧契约（ios/App/App/FoliaAudio.swift）：
//   start({play?}) / update({title,artist,album,duration,elapsed,rate,artworkBase64?}) /
//   stop() / status() / simulateCommand({command,position?})
//   事件 folia-remote-command {command,position?}、folia-audio-interruption {type,shouldResume}
//
// window.__foliaIosAudio 是给调试台读的快照（started/lastMeta/commands/interruptions/status）。
import {
    setActiveLocalLyricsSource,
    setAudioSrc,
    setCurrentSong,
    setDuration,
    setLyricsState,
    setPlayerState,
    usePlaybackStore,
} from '../stores/usePlaybackStore';
import { PlayerState, type LocalSong } from '../types';
import { resolveLocalSongLyrics } from '../utils/lyrics/localSongLyrics';
import { useLyricSettingsStore } from '../stores/useLyricSettingsStore';
import { getAudioFromLocalSong } from '../services/localMusicService';
import { readLocalSongs } from '../services/repositories/localSongRepository';
import { installSeekTrace, markSeekCommit } from './seekTrace';
import { traceIosLifecycle } from './iosLocalMusic';
import {
    acceptIosPlaybackSnapshot, getIosPlaybackPosition, isIosNativeSource,
    installIosNativePlaybackSync, IOS_SNAPSHOT_EVENT,
} from './iosNativePlayback';
import type { IosPlaybackSnapshot } from './nativePlaybackClock';

export const COMMAND_EVENT = 'folia-remote-command';
export const INTERRUPTION_EVENT = 'folia-audio-interruption';

export interface FoliaAudioStatus {
    category?: string;
    active?: boolean;
    sampleRate?: number;
    commandsInstalled?: boolean;
    interrupted?: boolean;
    startedAt?: number;
    backgroundMode?: string[];
    nowPlayingTitle?: string;
    nowPlayingElapsed?: number;
    nowPlayingRate?: number;
}

export interface FoliaRemoteCommand {
    command: string;
    position?: number;
    handledNative?: boolean;
}

export interface FoliaInterruption {
    type?: string;
    shouldResume?: boolean;
    handledNative?: boolean;
}

interface NativeAudioPlugin {
    start(options?: Record<string, unknown>): Promise<FoliaAudioStatus>;
    update(options?: Record<string, unknown>): Promise<Record<string, unknown>>;
    stop(): Promise<Record<string, unknown>>;
    status(): Promise<FoliaAudioStatus>;
    simulateCommand(options: { command: string; position?: number }): Promise<Record<string, unknown>>;
    trace(options: { line: string }): Promise<Record<string, unknown>>;
    addListener(event: string, handler: (payload: never) => void): Promise<{ remove(): Promise<void> }>;
}

/** 调试台读的快照：Swift 断言只看这里和读数行，不去追时间点。 */
export interface FoliaAudioProbe {
    started: boolean;
    mediaSession: boolean;
    lastMeta?: Record<string, unknown>;
    commands: Array<{ command: string; position?: number; at: number; ok: boolean; note?: string }>;
    interruptions: Array<{ type: string; shouldResume: boolean; at: number; resumed: boolean }>;
    status?: FoliaAudioStatus;
}

function probe(): FoliaAudioProbe {
    const holder = window as unknown as { __foliaIosAudio?: FoliaAudioProbe };
    holder.__foliaIosAudio ??= {
        started: false,
        mediaSession: typeof navigator !== 'undefined' && 'mediaSession' in navigator,
        commands: [],
        interruptions: [],
    };
    return holder.__foliaIosAudio;
}

export function noteAudioStep(message: string): void {
    console.log(`[folia-ios-audio] ${message}`);
    const log = (window as unknown as { __foliaIosAudioLog?: string[] }).__foliaIosAudioLog ??= [];
    log.push(`${new Date().toISOString()} ${message}`);
    if (log.length > 60) log.shift();
}

export function nativeAudioPlugin(): NativeAudioPlugin | null {
    const plugin = iosPlugin<NativeAudioPlugin>('FoliaAudio');
    if (!plugin || typeof (plugin as NativeAudioPlugin).start !== 'function') return null;
    return plugin as NativeAudioPlugin;
}

export function isIosAudioRuntime(): boolean {
    return nativeAudioPlugin() !== null;
}

function requirePlugin(method: string): NativeAudioPlugin {
    const plugin = nativeAudioPlugin();
    if (!plugin) throw new Error(`FoliaAudio.${method} 不可用（原生插件没注册成功）`);
    return plugin;
}

/** 舞台用的是同一个 <audio>；自动切歌时可能有两个 deck，挑真正有源的那个。 */
export function playbackAudio(): HTMLAudioElement | null {
    const list = Array.from(document.querySelectorAll('audio'));
    const withSource = list.find((el) => el.currentSrc || el.src);
    return (withSource ?? list[0]) as HTMLAudioElement | null;
}

export async function startNativeAudio(play = false): Promise<FoliaAudioStatus> {
    const status = await requirePlugin('start').start({ play });
    probe().started = true;
    probe().status = status;
    noteAudioStep(`会话启动 category=${status.category ?? '?'} active=${status.active ?? '?'} 遥控已装=${status.commandsInstalled ?? '?'} 后台模式=${JSON.stringify(status.backgroundMode ?? [])}`);
    return status;
}

export async function nativeAudioStatus(): Promise<FoliaAudioStatus> {
    const status = await requirePlugin('status').status();
    probe().status = status;
    return status;
}

export async function stopNativeAudio(): Promise<void> {
    await requirePlugin('stop').stop();
    probe().started = false;
    noteAudioStep('锁屏信息已清除，音频会话已释放');
}

/** 把当前曲目/进度推到锁屏。 */
export async function pushNowPlaying(): Promise<Record<string, unknown>> {
    const state = usePlaybackStore.getState();
    const song = state.currentSong;
    const audio = playbackAudio();
    const meta = {
        title: song?.name ?? '',
        artist: (song?.artists ?? []).map((artist) => artist.name).join(' / '),
        album: song?.album?.name ?? '',
        artworkUrl: song?.album?.coverUrl,
        duration: state.duration > 0 ? state.duration : (audio?.duration ?? 0),
        elapsed: audio?.currentTime ?? 0,
        rate: audio && !audio.paused ? audio.playbackRate : 0,
    };
    probe().lastMeta = meta;
    return requirePlugin('update').update(meta);
}

export function startNowPlayingSync(intervalMs = 1000): () => void {
    let timer: number | undefined;
    const tick = () => {
        void pushNowPlaying().catch((error: unknown) => noteAudioStep(`锁屏信息更新失败 ${String(error)}`));
    };
    const reconcile = () => {
        const { currentSong, audioSrc } = usePlaybackStore.getState();
        if (!currentSong || isIosNativeSource(audioSrc)) {
            if (timer !== undefined) window.clearInterval(timer);
            timer = undefined;
        } else if (timer === undefined) {
            timer = window.setInterval(tick, intervalMs);
        }
    };
    const unsubscribe = usePlaybackStore.subscribe((next, prev) => {
        if (next.audioSrc !== prev.audioSrc || next.currentSong !== prev.currentSong) reconcile();
    });
    reconcile();
    return () => {
        unsubscribe();
        window.clearInterval(timer);
    };
}

/** 模拟锁屏/控制中心的遥控命令（模拟器里点不到控制面板，只能这样喂）。 */
export async function simulateNativeCommand(command: string, position?: number): Promise<Record<string, unknown>> {
    return requirePlugin('simulateCommand').simulateCommand({ command, position });
}

function recordCommand(command: string, position: number | undefined, ok: boolean, note?: string): void {
    const list = probe().commands;
    list.push({ command, position, at: Date.now(), ok, note });
    if (list.length > 30) list.shift();
}

/** 队列前进/后退：只在本地曲库上有效（在线音源还没接）。 */
async function stepQueue(delta: number): Promise<string> {
    const state = usePlaybackStore.getState();
    const queue = state.playQueue ?? [];
    if (queue.length === 0) return '队列是空的';
    const index = queue.findIndex((item) => item.id === state.currentSong?.id);
    const target = queue[(index + delta + queue.length) % queue.length];
    const songs = await readLocalSongs();
    const song = songs.find((item: LocalSong) => item.id === target.id && item.nativeAudioRef);
    if (!song?.nativeAudioRef) return `下一首不是本地导入曲目（${target.name}）`;
    const src = await getAudioFromLocalSong(song);
    if (!src) return `取不到 ${song.fileName} 的可播资源`;
    const resolved = await resolveLocalSongLyrics(song, useLyricSettingsStore.getState().localLyricsPriority);
    const durationSec = song.duration > 0 ? song.duration / 1000 : target.durationMs / 1000;
    setLyricsState(resolved.lyrics);
    setActiveLocalLyricsSource(resolved.source);
    setCurrentSong(target);
    setDuration(durationSec);
    setAudioSrc(src);
    noteAudioStep(`切到 ${song.fileName}`);
    return `已切到 ${song.fileName}`;
}

async function handleCommand(event: FoliaRemoteCommand): Promise<void> {
    if (event.handledNative) {
        recordCommand(event.command, event.position, true, 'AVPlayer');
        return;
    }
    const audio = playbackAudio();
    noteAudioStep(`遥控 ${event.command}${event.position !== undefined ? ` 到 ${event.position.toFixed(2)}s` : ''}`);
    try {
        switch (event.command) {
            case 'play':
                if (!audio) throw new Error('没有音轨');
                await audio.play();
                setPlayerState(PlayerState.PLAYING);
                break;
            case 'pause':
                audio?.pause();
                setPlayerState(PlayerState.PAUSED);
                break;
            case 'togglePlayPause':
            case 'toggle':
                if (!audio) throw new Error('没有音轨');
                if (audio.paused) {
                    await audio.play();
                    setPlayerState(PlayerState.PLAYING);
                } else {
                    audio.pause();
                    setPlayerState(PlayerState.PAUSED);
                }
                break;
            case 'seek':
                if (!audio || event.position === undefined) throw new Error('没有音轨或没给位置');
                markSeekCommit('remote', event.position, audio);
                audio.currentTime = event.position;
                break;
            case 'skipForward':
                if (!audio) throw new Error('没有音轨');
                audio.currentTime = Math.min(audio.duration || audio.currentTime + 15, audio.currentTime + 15);
                break;
            case 'skipBackward':
                if (!audio) throw new Error('没有音轨');
                audio.currentTime = Math.max(0, audio.currentTime - 15);
                break;
            case 'next':
            case 'previous':
            case 'prev':
                noteAudioStep(await stepQueue(event.command === 'next' ? 1 : -1));
                break;
            default:
                throw new Error(`没处理的命令 ${event.command}`);
        }
        recordCommand(event.command, event.position, true);
    } catch (error) {
        recordCommand(event.command, event.position, false, String(error));
        noteAudioStep(`遥控 ${event.command} 失败 ${String(error)}`);
    }
}

function handleInterruption(event: FoliaInterruption): void {
    const audio = playbackAudio();
    const resumed = !event.handledNative && event.type === 'ended' && !!event.shouldResume && !!audio;
    if (resumed) void audio!.play().catch(() => undefined);
    const list = probe().interruptions;
    list.push({ type: event.type ?? '未知', shouldResume: !!event.shouldResume, at: Date.now(), resumed });
    if (list.length > 20) list.shift();
    noteAudioStep(`音频中断 ${event.type ?? '?'} shouldResume=${event.shouldResume ?? false}${resumed ? ' 已自动续播' : ''}`);
}

/** 装上桥：注册事件监听 + 锁屏信息同步。没有原生插件时什么都不做。
 *  幂等：index.tsx 装载过一次后调试台再调用不会重复注册（否则 next/prev 会一次跳两首）。 */
let installing: Promise<(() => void) | null> | null = null;

export function installIosAudioBridge(): Promise<(() => void) | null> {
    installing ??= connectIosAudioBridge().catch(error => {
        installing = null;
        throw error;
    });
    return installing;
}

async function connectIosAudioBridge(): Promise<(() => void) | null> {
    const plugin = nativeAudioPlugin();
    if (!plugin) return null;
    installSeekTrace();
    const handles = await Promise.all([
        plugin.addListener(COMMAND_EVENT, (payload: never) => void handleCommand(payload as FoliaRemoteCommand)),
        plugin.addListener(INTERRUPTION_EVENT, (payload: never) => handleInterruption(payload as FoliaInterruption)),
        plugin.addListener(IOS_SNAPSHOT_EVENT, (payload: never) => acceptIosPlaybackSnapshot(payload as IosPlaybackSnapshot)),
    ]);
    const stopNativeSync = installIosNativePlaybackSync();
    const stopSync = startNowPlayingSync();
    const logPlayback = (event: string) => {
        const { currentSong, playerState } = usePlaybackStore.getState();
        const audio = playbackAudio();
        traceIosLifecycle(`${event} song=${currentSong?.id ?? '-'} state=${playerState} position=${(getIosPlaybackPosition() ?? audio?.currentTime ?? 0).toFixed(2)}`);
    };
    logPlayback('player:boot');
    const stopPlaybackTrace = usePlaybackStore.subscribe((next, previous) => {
        if (next.currentSong?.id !== previous.currentSong?.id || next.audioSrc !== previous.audioSrc) {
            logPlayback(`player:source-changed hasSource=${Boolean(next.audioSrc)}`);
        }
    });
    probe().started = true;
    noteAudioStep(`桥已装上（mediaSession=${probe().mediaSession}）`);
    return () => {
        stopSync();
        stopNativeSync();
        stopPlaybackTrace();
        for (const handle of handles) void handle.remove().catch(() => undefined);
        probe().started = false;
        installing = null;
    };
}
