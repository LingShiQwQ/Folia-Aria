// 第三步调试台：把包内测试曲灌进上游播放链路，并暴露可被 XCUITest 读取的状态。
// 由 scripts/build-web.mjs 写进上游检出的 src/debug/foliaIosHarness.tsx，
// 只在 VITE_FOLIA_FIXTURE === '1' 时被 src/index.tsx 动态引入。
//
// 它不重写歌词逻辑：灌进去之后，走的是上游自己的链路
//   <audio> onPlay/onPlaying → motionSignals.currentTime → usePlaybackVisualizerBridge
//   → findLatestActiveLineIndex → showLine → classic Visualizer 的 DOM 文本。
// 播放/暂停/拖动模仿 App.tsx 的 resumePlayback / pausePlayback / seekMainAudio
// (src/App.tsx:2039-2061, src/components/app/playback/bridges/usePlaybackTransportController.ts:196-199)。
import {
    setActiveLocalLyricsSource,
    setAudioSrc,
    setCurrentSong,
    setDuration,
    setLyricsState,
    setPlayerState,
    setPlayQueue,
    usePlaybackStore,
} from '../stores/usePlaybackStore';
import { useAppViewStore } from '../stores/useAppViewStore';
import { PlayerState, type LyricData, type SongResult } from '../types';
import { parseLyricsByFormat } from '../utils/lyrics/parserCore';
import { findLatestActiveLineIndex } from '../utils/appPlaybackHelpers';
import { LRC_TEXT, WAV_BASE64 } from './fixtureData';

const FIXTURE_AUDIO = '/debug/m2-sync.wav';
const FIXTURE_LRC = '/debug/m2-sync.lrc';
const FIXTURE_NAME = '调试测试曲';
// m2-sync.wav 的实测时长（test/fixtures/make-m2-fixture.mjs 生成 24 s）；真正加载后以音轨为准。
const FIXTURE_DURATION_SEC = 24;
const CHECKPOINTS = [2, 10, 18];

interface DebugState {
    ready: boolean;
    loaded: boolean;
    playedOnce: boolean;
    failures: string[];
    checkpoints: Record<string, string>;
}

const debug: DebugState = {
    ready: false,
    loaded: false,
    playedOnce: false,
    failures: [],
    checkpoints: {},
};

let lyrics: LyricData | null = null;
let panel: HTMLElement | null = null;
let durationSynced = false;
// 第一次观察到暂停时的位置与时刻；连续 4 s 以上位置不变才算“暂停保持”。
let pauseAnchor: { t: number; at: number } | null = null;

/** 活动音轨：认 store 里 audioSrc 对应的 <audio>，其次认测试曲，最后取第一个音轨。 */
function audioElement(): HTMLAudioElement | null {
    const nodes = Array.from(document.querySelectorAll('audio'));
    const src = usePlaybackStore.getState().audioSrc;
    if (src) {
        const mine = nodes.find((el) => el.currentSrc === src || el.src === src);
        if (mine) return mine as HTMLAudioElement;
    }
    const legacy = nodes.find((el) => (el.currentSrc || el.src || '').includes('m2-sync'));
    return (legacy ?? nodes[0]) as HTMLAudioElement | null;
}

function buildSong(durationSec: number): SongResult {
    return {
        id: 'folia-ios-fixture-1',
        name: FIXTURE_NAME,
        artists: [{ id: 'folia-ios-fixture-artist', name: 'Folia iOS 调试' }],
        album: { id: 'folia-ios-fixture-album', name: '第三步验收' },
        durationMs: Math.round(durationSec * 1000),
    };
}

/** base64 → 字节数组（WKWebView 里 fetch 拿不到包内静态文件，测试曲以 base64 编进 bundle）。 */
function decodeBase64(base64: string): Uint8Array {
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    return bytes;
}

async function loadFixture(): Promise<void> {
    if (debug.loaded) return;
    let parsed: LyricData | null = null;
    let wavBytes: Uint8Array | null = null;
    if (LRC_TEXT && WAV_BASE64) {
        parsed = parseLyricsByFormat('lrc', LRC_TEXT);
        wavBytes = decodeBase64(WAV_BASE64);
    } else {
        // 兜底：Windows 静态服务器验证时仍能直接读 public/debug/。
        const [audioRes, lrcRes] = await Promise.all([fetch(FIXTURE_AUDIO), fetch(FIXTURE_LRC)]);
        if (!audioRes.ok) throw new Error(`测试曲 HTTP ${audioRes.status}`);
        if (!lrcRes.ok) throw new Error(`测试歌词 HTTP ${lrcRes.status}`);
        parsed = parseLyricsByFormat('lrc', await lrcRes.text());
        wavBytes = new Uint8Array(await audioRes.arrayBuffer());
    }
    if (!parsed || !parsed.lines?.length) throw new Error('LRC 解析不出任何行');
    // 拷进一个干净的 ArrayBuffer：TS 7 不把 Uint8Array<ArrayBufferLike> 当 BlobPart。
    const buffer = new ArrayBuffer(wavBytes.length);
    new Uint8Array(buffer).set(wavBytes);
    const blob = new Blob([buffer], { type: 'audio/wav' });
    const url = URL.createObjectURL(blob);
    lyrics = parsed;
    setCurrentSong(buildSong(FIXTURE_DURATION_SEC));
    setPlayQueue([buildSong(FIXTURE_DURATION_SEC)]);
    setLyricsState(parsed);
    setActiveLocalLyricsSource('local');
    setDuration(FIXTURE_DURATION_SEC);
    setAudioSrc(url);
    setPlayerState(PlayerState.PAUSED);
    debug.loaded = true;
}

function currentLineText(time: number): string {
    if (!lyrics) return '';
    const index = findLatestActiveLineIndex(lyrics.lines, time);
    if (index < 0) return '';
    return lyrics.lines[index]?.fullText ?? '';
}

/** 应用自己认定的当前行（显示层 + currentLineIndex）：舞台渲染的就是这一行。 */
function appLineText(): string {
    const store = usePlaybackStore.getState();
    const data = store.transitionDisplay?.lyrics ?? store.lyrics;
    if (!data?.lines?.length) return '';
    return data.lines[store.currentLineIndex]?.fullText ?? '';
}

function play(): void {
    const audio = audioElement();
    if (!audio) { debug.failures.push('找不到 <audio> 元素'); return; }
    void audio.play().then(() => setPlayerState(PlayerState.PLAYING), (error: unknown) => {
        debug.failures.push(`play() 拒绝: ${String(error)}`);
    });
    debug.playedOnce = true;
}

function pause(): void {
    audioElement()?.pause();
    setPlayerState(PlayerState.PAUSED);
}

/** 模仿 App.tsx:2039 seekMainAudio：设位置，暂停中则顺带恢复。 */
function seek(seconds: number): void {
    const audio = audioElement();
    if (!audio) { debug.failures.push('找不到 <audio> 元素'); return; }
    audio.currentTime = seconds;
    if (audio.paused) {
        void audio.play().then(() => setPlayerState(PlayerState.PLAYING));
    }
}

function stateLine(): string {
    const audio = audioElement();
    const store = usePlaybackStore.getState();
    const t = audio ? audio.currentTime : 0;
    const paused = audio ? audio.paused : true;
    return [
        `t=${t.toFixed(2)}`,
        `paused=${paused ? 1 : 0}`,
        `line=${appLineText()}`,
        `pick=${currentLineText(t)}`,
        `store=${store.playerState}`,
        `idx=${store.currentLineIndex}`,
    ].join('|');
}

/** 四项操作的期望歌词行：起点 / 中段 / 终段。 */
function verdict(): string {
    const want = ['起点', '中段', '终段'];
    const got = CHECKPOINTS.map((sec) => debug.checkpoints[String(sec)] ?? '');
    const matched = want.every((text, i) => got[i] === text);
    const pauseHeld = debug.checkpoints.pausedHeld === 'yes';
    return matched && pauseHeld ? 'PASS' : `FAIL got=${JSON.stringify(got)} pauseHeld=${pauseHeld ? 'yes' : 'no'}`;
}

function mount(): void {
    if (panel) return;
    panel = document.createElement('div');
    panel.id = 'folia-debug-panel';
    panel.style.cssText = 'position:fixed;left:12px;bottom:12px;z-index:99999;font:12px/1.5 monospace;background:rgba(0,0,0,.72);color:#fff;padding:8px 10px;border-radius:8px;max-width:60vw';
    const buttons: Array<[string, string, () => void]> = [
        ['debug-play', '播放测试曲', () => { void loadFixture().then(play, (e: unknown) => debug.failures.push(String(e))); }],
        ['debug-pause', '暂停', pause],
        ['debug-resume', '恢复', play],
        ['debug-seek-2', '拖到2秒', () => seek(2)],
        ['debug-seek-10', '拖到10秒', () => seek(10)],
        ['debug-seek-18', '拖到18秒', () => seek(18)],
    ];
    for (const [name, label, onClick] of buttons) {
        const b = document.createElement('button');
        b.id = name;
        b.setAttribute('aria-label', label);
        b.textContent = label;
        b.style.cssText = 'display:block;margin:2px 0;padding:4px 8px;font:12px monospace';
        b.addEventListener('click', onClick);
        panel.appendChild(b);
    }
    const state = document.createElement('div');
    state.id = 'debug-state';
    state.setAttribute('aria-label', 'empty');
    panel.appendChild(state);
    const line = document.createElement('div');
    line.id = 'debug-line';
    panel.appendChild(line);
    const result = document.createElement('div');
    result.id = 'debug-result';
    panel.appendChild(result);
    document.body.appendChild(panel);

    window.setInterval(() => {
        if (!panel) return;
        const audio = audioElement();
        // 时长以音轨实测为准（WAV 头里的 24 s），进度条和歌词行都用它。
        if (!durationSynced && audio && Number.isFinite(audio.duration) && audio.duration > 0) {
            durationSynced = true;
            if (Math.abs(audio.duration - FIXTURE_DURATION_SEC) > 0.2) setDuration(audio.duration);
        }
        const text = stateLine();
        state.textContent = text;
        state.setAttribute('aria-label', text);
        // 启动流程或弹窗可能把视图改回 home，验收期间坚持停在舞台。
        if (debug.ready && useAppViewStore.getState().view !== 'player') {
            useAppViewStore.getState().setView('player');
        }
        if (audio && debug.playedOnce) {
            const t = audio.currentTime;
            const appLine = appLineText();
            for (const sec of CHECKPOINTS) {
                if (Math.abs(t - sec) < 0.35 && debug.checkpoints[String(sec)] === undefined) {
                    // 记录应用自己认定的行：舞台上显示的就是它。
                    debug.checkpoints[String(sec)] = appLine;
                }
            }
            // 暂停保持：第一次看到暂停时记下位置，之后连续 4 s 以上仍暂停且位置不动才算 yes。
            if (audio.paused) {
                pauseAnchor ??= { t, at: Date.now() };
                if (Date.now() - pauseAnchor.at >= 4000 && Math.abs(t - pauseAnchor.t) < 0.2) {
                    debug.checkpoints.pausedHeld = 'yes';
                }
            } else {
                pauseAnchor = null;
            }
        }
        line.textContent = `${appLineText()} / ${currentLineText(audio ? audio.currentTime : 0)}`;
        line.setAttribute('aria-label', line.textContent ?? '');
        result.textContent = verdict();
        result.setAttribute('aria-label', result.textContent ?? '');
        const failures = debug.failures.slice(0, 3).join(' ; ');
        if (failures) {
            result.textContent = `FAIL ${failures}`;
            result.setAttribute('aria-label', result.textContent);
        }
    }, 200);
}

export async function installFoliaDebugHarness(): Promise<void> {
    mount();
    try {
        await loadFixture();
        debug.ready = true;
        // App 挂载完（<audio> 出现）再切舞台，免得启动流程把视图改回 home。
        for (let i = 0; i < 120 && !audioElement(); i += 1) {
            await new Promise((resolve) => window.setTimeout(resolve, 100));
        }
    } catch (error) {
        debug.failures.push(`调试台初始化失败: ${String(error)}`);
    }
    // 就算测试曲没灌进去也要停在舞台上，截图才看得到歌词舞台。
    useAppViewStore.getState().setView('player');
}
