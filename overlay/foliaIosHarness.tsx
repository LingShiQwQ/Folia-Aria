// 第三步调试台：把包内测试曲灌进上游播放链路，并暴露可被 XCUITest 读取的状态。
// 由 scripts/build-web.mjs 写进上游检出的 src/debug/foliaIosHarness.tsx，
// 只在 VITE_FOLIA_FIXTURE === '1' 时被 src/index.tsx 动态引入。
//
// 判定全部在页面里做（200ms 采样）并写成持久读数：模拟器里 XCUITest 每次控件查询要
// 0.5 秒以上，赶不上 0.6 秒的时间窗，让 Swift 追时间点必然漏窗（iPad 横屏就是这么超时的）。
// 读数约定（每条都是持久 aria-label，Swift 按 `… 结果:` 片段定位）：
//   #debug-state       t=<秒>|paused=<0|1>|line=<当前行>|pick=<选择器行>|store=<PlayerState>|idx=<currentLineIndex>
//   #debug-checkpoints 检查点 结果: 2秒=<行> 10秒=<行> 18秒=<行>
//   #debug-op-forward  拖到10秒 结果: 中段 t=10.04 | 未达成 … | 等待中
//   #debug-op-pause    暂停5秒 结果: 保持 中段区间 t=10.04 歌词=…… 未变化 | 未达成 … | 等待中
//   #debug-op-back18   拖到18秒 结果: 终段 t=18.03 | 未达成 … | 等待中
//   #debug-op-back2    拖回2秒 结果: 起点 t=2.01 | 未达成 … | 等待中
//   #debug-result      PASS | FAIL <原因>
//   #debug-op-import     导入 结果: 1 首 m2-sync.wav 时长=24000ms 歌词=有 ref=<沙盒文件名>
//   #debug-op-library    曲库 结果: 1 首 原生=1 沙盒文件=2 歌词=有
//   #debug-op-importplay 导入曲播放 结果: 起点 t=2.03 显示=起点 src=blob:…
//   #debug-op-audio    系统音频 结果: category=playback active=true commands=true background=["audio"] mediaSession=… bridge=已装
//   #debug-op-remote   遥控 结果: 已生效暂停 t=… paused=1 store=PAUSED | 已生效拖到10秒 … | 等待中 | 未达成 | 未完成
//   #debug-op-lockinfo 锁屏信息 结果: title=… elapsed=… rate=1 interrupted=false 实际t=…
// Windows 浏览器验收时加 `&mocknative=1`，用静态服务器当替身沙盒；真机上是 FoliaLocalPlugin。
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
import { PlayerState, type LocalSong, type LyricData, type SongResult } from '../types';
import { parseLyricsByFormat } from '../utils/lyrics/parserCore';
import { resolveLocalSongLyrics } from '../utils/lyrics/localSongLyrics';
import { useLyricSettingsStore } from '../stores/useLyricSettingsStore';
import { findLatestActiveLineIndex } from '../utils/appPlaybackHelpers';
import { importIosNativeLibrary } from '../services/localMusicService';
import { readLocalSongs } from '../services/repositories/localSongRepository';
import { isIosNativeRuntime, listNativeLibrary, type FoliaPickResult } from '../services/iosLocalMusic';
import {
    installIosAudioBridge,
    nativeAudioStatus,
    pushNowPlaying,
    simulateNativeCommand,
    startNativeAudio,
} from '../services/iosAudioBridge';
import { LRC_TEXT, WAV_BASE64 } from './fixtureData';
import {
    controlIosPlayback, getIosPlaybackPosition, getIosPlaybackSnapshot, hasIosNativePlayback, seekIosPlayback,
} from '../services/iosNativePlayback';

const FIXTURE_AUDIO = '/debug/m2-sync.wav';
const FIXTURE_LRC = '/debug/m2-sync.lrc';
const FIXTURE_NAME = '调试测试曲';
// m2-sync.wav 的实测时长（test/fixtures/make-m2-fixture.mjs 生成 24 s）；真正加载后以音轨为准。
const FIXTURE_DURATION_SEC = 24;
const CHECKPOINTS = [2, 10, 18];
// parseLRC 会在两句之间补 `......` 幕间行，所以某个时刻“正在显示的行”不等于“这句所在的那一段”。
// 判定用段落：位置落在哪一段，就该命中那句歌词。
const INTERLUDE = '......';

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
// 第一次观察到暂停时的位置、时刻与当时的歌词行；连续 4 s 以上位置不变才算“暂停保持”。
let pauseAnchor: { t: number; at: number; line: string; segment: string } | null = null;

// 四项操作各留一条持久读数：target 是拖动后的期望位置，want 是该位置应命中的歌词行。
const OPS = {
    forward: { readout: 'debug-op-forward', label: '拖到10秒', want: '中段', target: 10 as number | null },
    pause: { readout: 'debug-op-pause', label: '暂停5秒', want: '中段', target: null as number | null },
    back18: { readout: 'debug-op-back18', label: '拖到18秒', want: '终段', target: 18 as number | null },
    back2: { readout: 'debug-op-back2', label: '拖回2秒', want: '起点', target: 2 as number | null },
};
type OpKey = keyof typeof OPS;
const OP_KEYS = Object.keys(OPS) as OpKey[];
let activeOp: OpKey | null = null;
const opResults: Partial<Record<OpKey, string>> = {};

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
        artists: [{ id: 'folia-ios-fixture-artist', name: 'Folia-Aria 调试' }],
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

/** 位置所属的歌词段落：跳过幕间行往前找最近的有字歌词。判定按段落，不受幕间行影响。 */
function segmentLineText(time: number): string {
    if (!lyrics) return '';
    const index = findLatestActiveLineIndex(lyrics.lines, time);
    for (let i = index; i >= 0; i -= 1) {
        const text = lyrics.lines[i]?.fullText ?? '';
        if (text && text !== INTERLUDE) return text;
    }
    return '';
}

/** 应用自己认定的当前行（显示层 + currentLineIndex）：舞台渲染的就是这一行。 */
function appLineText(): string {
    const store = usePlaybackStore.getState();
    const data = store.transitionDisplay?.lyrics ?? store.lyrics;
    if (!data?.lines?.length) return '';
    return data.lines[store.currentLineIndex]?.fullText ?? '';
}

/** 把一条读数写成持久文本（textContent + aria-label），Swift 端读 aria-label。 */
function setReadout(id: string, text: string): void {
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = text;
    el.setAttribute('aria-label', text);
}

/** 一项操作从触发到命中的过程记录，用于「点了没生效就再点一次」。 */
type OpAttempt = { lastSeekAt: number; seeks: number };
const opAttempts = new Map<OpKey, OpAttempt>();

/** 挂载时每条操作读数的占位文本；Swift 用它判断点击是否真的进了页面。 */
function placeholderText(key: OpKey): string {
    return `${OPS[key].label} 结果: 等待中`;
}

/** 开始观察一项操作：读数带上请求位置和当前 t，命中时由采样循环改写为结果。 */
function startOp(key: OpKey): void {
    activeOp = key;
    delete opResults[key];
    opAttempts.set(key, { lastSeekAt: Date.now(), seeks: 0 });
    const t = audioElement()?.currentTime ?? 0;
    setReadout(
        OPS[key].readout,
        `${OPS[key].label} 结果: 等待中（请求 ${OPS[key].target ?? '—'} 当前 t=${t.toFixed(2)}）`,
    );
}

function finishOp(key: OpKey, text: string): void {
    opResults[key] = text;
    setReadout(OPS[key].readout, text);
    if (activeOp === key) activeOp = null;
}

function play(): void {
    // 暂停还没撑满 4 s 就被恢复，这项操作按未达成记录，免得读数一直停在等待中。
    if (activeOp === 'pause' && opResults.pause === undefined) {
        finishOp('pause', '暂停5秒 结果: 未达成 提前恢复');
    }
    if (controlIosPlayback('play')) {
        debug.playedOnce = true;
        return;
    }
    const audio = audioElement();
    if (!audio) { debug.failures.push('找不到 <audio> 元素'); return; }
    void audio.play().then(() => setPlayerState(PlayerState.PLAYING), (error: unknown) => {
        debug.failures.push(`play() 拒绝: ${String(error)}`);
    });
    debug.playedOnce = true;
}

function pause(): void {
    if (!controlIosPlayback('pause')) {
        audioElement()?.pause();
        setPlayerState(PlayerState.PAUSED);
    }
    // 每次按下暂停都重新测一遍“暂停保持”，Swift 按这条读数断言。
    delete debug.checkpoints.pausedHeld;
    pauseAnchor = null;
    startOp('pause');
}

/** 模仿 App.tsx:2039 seekMainAudio：设位置，暂停中则顺带恢复。 */
function seek(seconds: number): void {
    const key = OP_KEYS.find((k) => OPS[k].target === seconds);
    if (seekIosPlayback(seconds)) {
        if (key) startOp(key);
        return;
    }
    const audio = audioElement();
    if (!audio) { debug.failures.push('找不到 <audio> 元素'); return; }
    try {
        audio.currentTime = seconds;
    } catch (error) {
        if (key) finishOp(key, `${OPS[key].label} 结果: 未完成 位置设置失败 ${String(error)}`);
        debug.failures.push(`seek(${seconds}) 失败: ${String(error)}`);
        return;
    }
    if (audio.paused) {
        void audio.play().then(() => setPlayerState(PlayerState.PLAYING));
    }
    if (key) startOp(key);
}

/** 目标位置迟迟不到就自己再设一次位置：WKWebView 的 seek 偶发不落地，
 *  单靠 Swift 重拍按钮没用（按钮点了，是媒体元素没接受位置）。 */
function retrySeek(activeKey: OpKey, t: number): void {
    const op = OPS[activeKey];
    if (op.target === null) return;
    const attempt = opAttempts.get(activeKey) ?? { lastSeekAt: Date.now(), seeks: 0 };
    if (Date.now() - attempt.lastSeekAt < 3000 || attempt.seeks >= 5) return;
    attempt.seeks += 1;
    attempt.lastSeekAt = Date.now();
    const audio = audioElement();
    if (!audio) return;
    try {
        audio.currentTime = op.target;
        if (audio.paused) void audio.play().then(() => setPlayerState(PlayerState.PLAYING));
    } catch {
        /* 设位置失败就等下一轮采样 */
    }
    setReadout(
        op.readout,
        `${op.label} 结果: 等待中（重试 ${attempt.seeks} 请求 ${op.target} 当前 t=${t.toFixed(2)}）`,
    );
}

function stateLine(): string {
    const audio = audioElement();
    const store = usePlaybackStore.getState();
    const native = hasIosNativePlayback();
    const t = native ? getIosPlaybackPosition() ?? 0 : audio?.currentTime ?? 0;
    const paused = native ? getIosPlaybackSnapshot()?.state !== 'playing' : audio?.paused ?? true;
    return [
        `t=${t.toFixed(2)}`,
        `paused=${paused ? 1 : 0}`,
        `line=${appLineText()}`,
        `pick=${currentLineText(t)}`,
        `store=${store.playerState}`,
        `idx=${store.currentLineIndex}`,
        `backend=${native ? 'AVPlayer' : 'Web'}`,
    ].join('|');
}

/** 顺播检查点 + 四项操作读数全部达成才是 PASS。 */
function verdict(): string {
    const want = ['起点', '中段', '终段'];
    const got = CHECKPOINTS.map((sec) => debug.checkpoints[String(sec)] ?? '');
    const matched = want.every((text, i) => got[i] === text);
    const pauseHeld = debug.checkpoints.pausedHeld === 'yes';
    const ops = OP_KEYS.map((k) => opResults[k] ?? '未完成');
    const opsOk = ops.every((s) => !s.includes('未完成') && !s.includes('未达成'));
    if (matched && pauseHeld && opsOk) return 'PASS';
    return `FAIL got=${JSON.stringify(got)} pauseHeld=${pauseHeld ? 'yes' : 'no'} ops=${JSON.stringify(ops)}`;
}

function mount(): void {
    if (panel) return;
    panel = document.createElement('div');
    panel.id = 'folia-debug-panel';
    // 面板高度写死：读数每 200 ms 改写文本，高度若跟着内容长，XCUITest 查到的按钮
    // 矩形就会过期——上一版 iPhone 就是这么把「拖到18秒」点成了上一行的「拖到10秒」。
    panel.style.cssText = 'position:fixed;left:8px;right:8px;bottom:8px;height:38vh;z-index:99999;display:flex;flex-direction:column;gap:6px;background:rgba(0,0,0,.78);color:#fff;padding:8px;border-radius:10px;font:12px/1.4 monospace';
    const actions = document.createElement('div');
    actions.id = 'debug-actions';
    actions.style.cssText = 'flex:0 0 auto;display:flex;flex-wrap:wrap;gap:6px';
    panel.appendChild(actions);
    const buttons: Array<[string, string, () => void]> = [
        ['debug-play', '播放测试曲', () => { void loadFixture().then(play, (e: unknown) => debug.failures.push(String(e))); }],
        ['debug-pause', '暂停', pause],
        ['debug-resume', '恢复', play],
        ['debug-seek-2', '拖到2秒', () => seek(2)],
        ['debug-seek-10', '拖到10秒', () => seek(10)],
        ['debug-seek-18', '拖到18秒', () => seek(18)],
        ['debug-import', '导入测试曲到曲库', () => { void importFixtureToLibrary(); }],
        ['debug-library', '读曲库', () => { void readLibraryState(); }],
        ['debug-import-play', '播放导入曲', () => { void playImportedSong(); }],
        [AUDIO_IDS.session, '启动系统音频', () => { void startSystemAudio(); }],
        [AUDIO_IDS.remotePause, '模拟锁屏暂停', () => { void simulateRemote('pause'); }],
        [AUDIO_IDS.remoteSeek, '模拟锁屏拖到10秒', () => { void simulateRemote('seek'); }],
        [AUDIO_IDS.info, '读锁屏信息', () => { void readLockScreenInfo(); }],
    ];
    for (const [name, label, onClick] of buttons) {
        const b = document.createElement('button');
        b.id = name;
        b.setAttribute('aria-label', label);
        b.textContent = label;
        b.style.cssText = 'padding:6px 10px;font:12px monospace;border:1px solid #555;border-radius:6px;background:#111;color:#fff';
        b.addEventListener('click', onClick);
        actions.appendChild(b);
    }
    // 读数区高度固定、内部滚动：文本变长不会挪动上面那排按钮。
    const readouts = document.createElement('div');
    readouts.id = 'debug-readouts';
    readouts.style.cssText = 'flex:1 1 auto;overflow-y:auto;overflow-x:hidden';
    panel.appendChild(readouts);
    const rowStyle = 'white-space:nowrap;overflow:hidden;text-overflow:ellipsis';
    const state = document.createElement('div');
    state.id = 'debug-state';
    state.setAttribute('aria-label', 'empty');
    state.style.cssText = rowStyle;
    readouts.appendChild(state);
    const line = document.createElement('div');
    line.id = 'debug-line';
    line.style.cssText = rowStyle;
    readouts.appendChild(line);
    const checkpoints = document.createElement('div');
    checkpoints.id = 'debug-checkpoints';
    checkpoints.setAttribute('aria-label', '检查点 结果: 等待中');
    checkpoints.style.cssText = rowStyle;
    readouts.appendChild(checkpoints);
    for (const key of OP_KEYS) {
        const row = document.createElement('div');
        row.id = OPS[key].readout;
        row.setAttribute('aria-label', placeholderText(key));
        row.style.cssText = rowStyle;
        readouts.appendChild(row);
    }
    for (const [name, placeholder] of Object.entries(IMPORT_PLACEHOLDERS)) {
        const row = document.createElement('div');
        row.id = IMPORT_READOUTS[name as keyof typeof IMPORT_READOUTS];
        row.setAttribute('aria-label', placeholder);
        row.style.cssText = rowStyle;
        readouts.appendChild(row);
    }
    for (const [name, placeholder] of Object.entries(AUDIO_PLACEHOLDERS)) {
        const row = document.createElement('div');
        row.id = AUDIO_READOUTS[name as keyof typeof AUDIO_READOUTS];
        row.setAttribute('aria-label', placeholder);
        row.style.cssText = rowStyle;
        readouts.appendChild(row);
    }
    const result = document.createElement('div');
    result.id = 'debug-result';
    result.style.cssText = rowStyle;
    readouts.appendChild(result);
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
        if (hasIosNativePlayback()) {
            const snapshot = getIosPlaybackSnapshot();
            const t = getIosPlaybackPosition();
            if (t !== null && snapshot) {
                if (snapshot.state === 'failed' && importPlayArmed) {
                    importPlayArmed = false;
                    setReadout(IMPORT_READOUTS.play, `导入曲播放 结果: 未完成 ${snapshot.error ?? 'AVPlayer 播放失败'}`);
                } else {
                    checkImportPlay(snapshot.state !== 'playing', t, undefined);
                }
                checkRemoteOp(snapshot.state === 'paused', t);
            }
        } else if (audio && debug.playedOnce) {
            const t = audio.currentTime;
            const appLine = appLineText();
            for (const sec of CHECKPOINTS) {
                if (Math.abs(t - sec) < 0.35 && debug.checkpoints[String(sec)] === undefined) {
                    // 记录应用自己认定的行：舞台上显示的就是它；正落在幕间行时退回该位置所属的段落。
                    debug.checkpoints[String(sec)] = (appLine && appLine !== INTERLUDE ? appLine : segmentLineText(t)) || '空';
                }
            }
            // 放完就从头续播：应用会在片尾转 IDLE，测试中途停在片尾会让后面的操作没意义。
            if (!audio.paused && Number.isFinite(audio.duration) && audio.duration > 0 && t >= audio.duration - 0.25) {
                try {
                    audio.currentTime = 0;
                } catch {
                    /* 位置设置失败就等下一次采样 */
                }
            }
            // 暂停保持：第一次看到暂停时记下位置、显示行与所属段落，之后连续 4 s 以上仍暂停且位置不动才算 yes。
            if (audio.paused) {
                pauseAnchor ??= { t, at: Date.now(), line: appLineText(), segment: segmentLineText(t) };
                if (Date.now() - pauseAnchor.at >= 4000 && Math.abs(t - pauseAnchor.t) < 0.2) {
                    debug.checkpoints.pausedHeld = 'yes';
                    if (activeOp === 'pause') {
                        const sameLine = appLineText() === pauseAnchor.line;
                        finishOp(
                            'pause',
                            pauseAnchor.segment.includes(OPS.pause.want) && sameLine
                                ? `暂停5秒 结果: 保持 ${OPS.pause.want}区间 t=${pauseAnchor.t.toFixed(2)} 歌词=${pauseAnchor.line || '空'} 未变化`
                                : `暂停5秒 结果: 未达成 位置=${pauseAnchor.t.toFixed(2)} 区间=${pauseAnchor.segment || '空'} 歌词=${pauseAnchor.line || '空'}${sameLine ? '' : ' 已变化'}`,
                        );
                    }
                }
            } else {
                pauseAnchor = null;
            }
            // 拖动类操作：命中目标位置 ±0.6 s 且该位置属于期望歌词段落即达成。
            if (activeOp) {
                const op = OPS[activeOp];
                if (op.target !== null && Math.abs(t - op.target) < 0.6) {
                    const segment = segmentLineText(t);
                    if (segment.includes(op.want)) {
                        finishOp(activeOp, `${op.label} 结果: ${op.want} t=${t.toFixed(2)}`);
                    }
                } else {
                    retrySeek(activeOp, t);
                }
            }
            checkImportPlay(audio.paused, t, audio);
            checkRemoteOp(audio.paused, t);
        }
        setReadout('debug-checkpoints', `检查点 结果: ${CHECKPOINTS.map((sec) => `${sec}秒=${debug.checkpoints[String(sec)] ?? '未命中'}`).join(' ')}`);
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

// ── 本地导入验收（HANDOFF「本地导入与曲库」）──────────────────────────
// 额外三条读数（同样是持久 aria-label，Swift 按 `… 结果:` 定位）：
//   #debug-import      导入 结果: 1 首 m2-sync.wav 时长=24000ms 歌词=有 ref=<沙盒文件名>
//   #debug-library     曲库 结果: 1 首 原生=1 沙盒文件=2 歌词=有
//   #debug-import-play 导入曲播放 结果: 起点 t=2.03 显示=起点 backend=AVPlayer
// 导入走的是上游真实入口被打上的 iOS 分支：importFolder() → importIosNativeLibrary()，
// 播放走 App 的点歌入口，歌词用曲库记录里的
// localLyricsContent，不再经过调试台内置的 fixture。
const IMPORT_IDS = { import: 'debug-import', library: 'debug-library', play: 'debug-import-play' };
// 读数行单独一套 id：跟按钮 id 撞了的话 getElementById 会先命中按钮，文本就写到按钮上。
const IMPORT_READOUTS = { import: 'debug-op-import', library: 'debug-op-library', play: 'debug-op-importplay' };
const IMPORT_PLACEHOLDERS = {
    import: '导入 结果: 等待中',
    library: '曲库 结果: 等待中',
    play: '导入曲播放 结果: 等待中',
};
let importedSongId = '';
let importPlayArmed = false;
let importPlayRetryAt = 0;
let importPlayRetries = 0;

/** 点「导入测试曲到曲库」：走 importIosNativeLibrary('fixture')，把沙盒曲目写成曲库记录。 */
async function importFixtureToLibrary(): Promise<void> {
    try {
        const songs = await importIosNativeLibrary('fixture');
        if (songs.length === 0) {
            // 沙盒引用去重：同一首已经导入过就返回空数组，这不算失败（重复点按钮的场景）。
            const existing = (await readLocalSongs()).find((song) => song.nativeAudioRef);
            if (existing) {
                importedSongId = existing.id;
                setReadout(
                    IMPORT_READOUTS.import,
                    `导入 结果: 去重 曲库里已有 ${existing.fileName} ref=${existing.nativeAudioRef} 歌词=${existing.hasLocalLyrics ? '有' : '无'}`,
                );
                return;
            }
            setReadout(IMPORT_READOUTS.import, '导入 结果: 未达成 曲库没新增曲目（取消或沙盒没拷到）');
            return;
        }
        const song = songs[0]!;
        importedSongId = song.id;
        setReadout(
            IMPORT_READOUTS.import,
            `导入 结果: ${songs.length} 首 ${song.fileName} 时长=${song.duration}ms 歌词=${song.hasLocalLyrics ? '有' : '无'} ref=${song.nativeAudioRef ?? '空'}`,
        );
    } catch (error) {
        setReadout(IMPORT_READOUTS.import, `导入 结果: 未完成 ${String(error)}`);
    }
}

/** 点「读曲库」：IndexedDB 里的记录 + 原生沙盒里的文件数，重启后仍应一致。 */
async function readLibraryState(): Promise<void> {
    try {
        const songs = await readLocalSongs();
        const native = songs.filter((song) => song.nativeAudioRef);
        const files = isIosNativeRuntime() ? await listNativeLibrary() : [];
        setReadout(
            IMPORT_READOUTS.library,
            `曲库 结果: ${songs.length} 首 原生=${native.length} 沙盒文件=${files.length} 歌词=${native.some((song) => song.hasLocalLyrics) ? '有' : '无'}`,
        );
    } catch (error) {
        setReadout(IMPORT_READOUTS.library, `曲库 结果: 未完成 ${String(error)}`);
    }
}

/** 走 App 的点歌入口并检查歌词和实际播放后端。 */
async function playImportedSong(): Promise<void> {
    try {
        const songs = await readLocalSongs();
        const song = songs.find((s) => s.nativeAudioRef && (!importedSongId || s.id === importedSongId)) ?? songs.find((s) => s.nativeAudioRef);
        if (!song?.nativeAudioRef) {
            setReadout(IMPORT_READOUTS.play, '导入曲播放 结果: 未达成 曲库里没有带原生引用的曲目');
            return;
        }
        importedSongId = song.id;
        const { lyrics: parsed } = await resolveLocalSongLyrics(song, useLyricSettingsStore.getState().localLyricsPriority);
        if (!parsed?.lines?.length) {
            setReadout(IMPORT_READOUTS.play, `导入曲播放 结果: 未达成 曲库记录里的歌词解析不出行 ${song.fileName}`);
            return;
        }
        const playLocal = (window as Window & {
            __foliaIosPlayLocal?: (song: LocalSong, queue: LocalSong[]) => Promise<void>;
        }).__foliaIosPlayLocal;
        if (!playLocal) throw new Error('App 点歌入口未准备好');
        lyrics = parsed;
        await playLocal(song, songs);
        debug.playedOnce = true;
        importPlayArmed = true;
        importPlayRetryAt = Date.now();
        importPlayRetries = 0;
        setReadout(IMPORT_READOUTS.play, `导入曲播放 结果: 等待中（曲目=${song.fileName}）`);
    } catch (error) {
        importPlayArmed = false;
        setReadout(IMPORT_READOUTS.play, `导入曲播放 结果: 未完成 ${String(error)}`);
    }
}

/** 采样里等到「起点」真正被播出来才写成功读数（Swift 只等读数，不追时间点）。 */
function checkImportPlay(paused: boolean, t: number, audio: HTMLAudioElement | undefined): void {
    if (!importPlayArmed) return;
    if (paused) {
        // 点过一次没播起来就自己再播：WKWebView 里 mediaTypesRequiringUserActionForPlayback=[]，
        // 程序化 play 合法，不必赌那一次调用。
        if (Date.now() - importPlayRetryAt > 1500) {
            importPlayRetryAt = Date.now();
            importPlayRetries += 1;
            if (importPlayRetries > 5) {
                importPlayArmed = false;
                setReadout(IMPORT_READOUTS.play, `导入曲播放 结果: 未达成 音轨起不来（重播 ${importPlayRetries} 次仍 paused）`);
                return;
            }
            if (audio) void audio.play().catch(() => undefined);
            setReadout(IMPORT_READOUTS.play, `导入曲播放 结果: 等待中（重播 ${importPlayRetries} 次，曲目=${usePlaybackStore.getState().currentSong?.name ?? '空'}）`);
        }
        return;
    }
    if (segmentLineText(t).includes('起点') && t < 4) {
        importPlayArmed = false;
        const appLine = appLineText();
        setReadout(
            IMPORT_READOUTS.play,
            `导入曲播放 结果: 起点 t=${t.toFixed(2)} 显示=${appLine || '空'} backend=${audio ? 'Web' : 'AVPlayer'}`,
        );
    } else if (t >= 4) {
        importPlayArmed = false;
        setReadout(IMPORT_READOUTS.play, `导入曲播放 结果: 未达成 没在 4 秒内看到起点 t=${t.toFixed(2)}`);
    }
}

// ── 系统音频验收（HANDOFF「系统音频」）───────────────────────────────
// 三条读数（同样持久 aria-label，Swift 按 `… 结果:` 定位）：
//   #debug-op-audio    系统音频 结果: category=playback active=true commands=true background=["audio"] mediaSession=false bridge=已装
//   #debug-op-remote   遥控 结果: 已生效暂停 t=… paused=1 store=PAUSED | 已生效拖到10秒 … | 等待中 | 未达成 | 未完成
//   #debug-op-lockinfo 锁屏信息 结果: title=… elapsed=… rate=1 interrupted=false 实际t=…
// 遥控命令走原生 MPRemoteCommandCenter → folia-remote-command 事件 → src/services/iosAudioBridge.ts
// → 同一个 <audio>。模拟器点不到控制面板，所以用 FoliaAudio.simulateCommand 走同一条 dispatch，
// 真机锁屏/控制中心的手动验证留给业主。
const AUDIO_IDS = { session: 'debug-audio', remotePause: 'debug-remote-pause', remoteSeek: 'debug-remote-seek', info: 'debug-lockinfo' };
const AUDIO_READOUTS = { session: 'debug-op-audio', remote: 'debug-op-remote', info: 'debug-op-lockinfo' };
const AUDIO_PLACEHOLDERS = { session: '系统音频 结果: 等待中', remote: '遥控 结果: 等待中', info: '锁屏信息 结果: 等待中' };

let audioBridge: (() => void) | null = null;
let remoteOp: { kind: 'pause' | 'seek'; deadline: number } | null = null;

async function startSystemAudio(): Promise<void> {
    try {
        audioBridge ??= await installIosAudioBridge();
        const status = await startNativeAudio(false);
        setReadout(
            AUDIO_READOUTS.session,
            `系统音频 结果: category=${status.category ?? '?'} active=${status.active ?? '?'} commands=${status.commandsInstalled ?? '?'} background=${JSON.stringify(status.backgroundMode ?? [])} mediaSession=${'mediaSession' in navigator} bridge=${audioBridge ? '已装' : '未装'}`,
        );
    } catch (error) {
        setReadout(AUDIO_READOUTS.session, `系统音频 结果: 未完成 ${String(error)}`);
    }
}

async function readLockScreenInfo(): Promise<void> {
    try {
        if (!hasIosNativePlayback()) await pushNowPlaying();
        const status = await nativeAudioStatus();
        const audio = audioElement();
        setReadout(
            AUDIO_READOUTS.info,
            `锁屏信息 结果: title=${status.nowPlayingTitle ?? '空'} elapsed=${(status.nowPlayingElapsed ?? 0).toFixed(2)} rate=${status.nowPlayingRate ?? 0} interrupted=${status.interrupted ?? '?'} 实际t=${(getIosPlaybackPosition() ?? audio?.currentTime ?? 0).toFixed(2)}`,
        );
    } catch (error) {
        setReadout(AUDIO_READOUTS.info, `锁屏信息 结果: 未完成 ${String(error)}`);
    }
}

/** 发出遥控命令；成没成由 200ms 采样判定，Swift 只等读数。 */
async function simulateRemote(kind: 'pause' | 'seek'): Promise<void> {
    const audio = audioElement();
    const native = hasIosNativePlayback();
    if (!native && !audio) {
        setReadout(AUDIO_READOUTS.remote, `遥控 结果: 未达成 ${kind === 'pause' ? '暂停' : '拖动'}时没有音轨`);
        return;
    }
    if (!native && kind === 'seek' && audio?.paused) await audio.play().catch(() => undefined);
    remoteOp = { kind, deadline: Date.now() + 8000 };
    setReadout(AUDIO_READOUTS.remote, `遥控 结果: 等待中（发出 ${kind === 'pause' ? 'pause' : 'seek 10 秒'}）`);
    try {
        await simulateNativeCommand(kind === 'pause' ? 'pause' : 'seek', kind === 'seek' ? 10 : undefined);
    } catch (error) {
        remoteOp = null;
        setReadout(AUDIO_READOUTS.remote, `遥控 结果: 未完成 ${String(error)}`);
    }
}

function checkRemoteOp(paused: boolean, t: number): void {
    if (!remoteOp) return;
    const store = usePlaybackStore.getState().playerState;
    if (remoteOp.kind === 'pause') {
        if (paused) {
            setReadout(AUDIO_READOUTS.remote, `遥控 结果: 已生效暂停 t=${t.toFixed(2)} paused=1 store=${store}`);
            remoteOp = null;
            return;
        }
    } else if (Math.abs(t - 10) < 0.6 && segmentLineText(t).includes('中段')) {
        setReadout(AUDIO_READOUTS.remote, `遥控 结果: 已生效拖到10秒 t=${t.toFixed(2)} 歌词=中段`);
        remoteOp = null;
        return;
    }
    if (Date.now() > remoteOp.deadline) {
        const want = remoteOp.kind === 'pause' ? '暂停' : '拖到 10 秒并落在中段歌词';
        setReadout(AUDIO_READOUTS.remote, `遥控 结果: 未达成 8 秒内没${want}（最后 t=${t.toFixed(2)} paused=${paused ? 1 : 0}）`);
        remoteOp = null;
    }
}

function base64FromBytes(bytes: Uint8Array): string {
    let bin = '';
    const chunk = 8192;
    for (let i = 0; i < bytes.length; i += chunk) {
        bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(bin);
}

/** Windows 浏览器验收用的替身：静态服务器上的 /debug/m2-sync.{wav,lrc} 当作沙盒。
 *  真机上是 FoliaLocalPlugin；判定链路（导入→入库→取回→播放→重启）完全一样。 */
function installMockNativePlugin(): void {
    const sandbox = new Map<string, { data: string; size: number }>();
    const holder = window as unknown as { Capacitor?: { Plugins?: Record<string, unknown> } };
    holder.Capacitor = holder.Capacitor ?? {};
    const plugins = (holder.Capacitor.Plugins ??= {});
    // 替身沙盒一装好就去取素材：真机上沙盒文件跨重启还在，这里也要「重启后仍有文件」，
    // 否则重启后的播放验收会被替身自己的空沙盒假失败。
    let seeded: Promise<void> | null = null;
    const seed = async (): Promise<void> => {
        const [audioRes, lrcRes] = await Promise.all([fetch('/debug/m2-sync.wav'), fetch('/debug/m2-sync.lrc')]);
        if (!audioRes.ok) throw new Error(`替身沙盒取音频 HTTP ${audioRes.status}`);
        if (!lrcRes.ok) throw new Error(`替身沙盒取歌词 HTTP ${lrcRes.status}`);
        const wavBytes = new Uint8Array(await audioRes.arrayBuffer());
        const lrcText = await lrcRes.text();
        sandbox.set('m2-sync.wav', { data: base64FromBytes(wavBytes), size: wavBytes.length });
        sandbox.set('m2-sync.lrc', { data: base64FromBytes(new TextEncoder().encode(lrcText)), size: lrcText.length });
    };
    const ensureSeed = (): Promise<void> => {
        seeded ??= seed();
        return seeded;
    };
    const pickResult = async (): Promise<FoliaPickResult> => {
        await ensureSeed();
        const wav = sandbox.get('m2-sync.wav')!;
        return {
            cancelled: false,
            picked: 1,
            copied: 1,
            tracks: [
                {
                    id: `mock-${Date.now()}`,
                    fileName: 'm2-sync.wav',
                    ref: 'm2-sync.wav',
                    fileSize: wav.size,
                    mimeType: 'audio/wav',
                    title: 'm2-sync',
                    addedAt: Date.now(),
                    duration: 24000,
                    lyricRef: 'm2-sync.lrc',
                },
            ],
            failures: [],
        };
    };
    void ensureSeed().catch(() => undefined);
    // 替身系统音频：只验 JS 侧接线（事件派发、命令效果、读数格式）；
    // MPNowPlayingInfoCenter/MPRemoteCommandCenter 的真实行为归模拟器验收。
    const audioState = {
        category: 'playback(mock)',
        active: false,
        sampleRate: 48000,
        commandsInstalled: false,
        interrupted: false,
        startedAt: 0,
        backgroundMode: ['audio'],
        nowPlayingTitle: '',
        nowPlayingElapsed: 0,
        nowPlayingRate: 0,
    };
    const commandListeners: Array<(payload: never) => void> = [];
    plugins.FoliaAudio = {
        start: async () => {
            audioState.active = true;
            audioState.commandsInstalled = true;
            audioState.startedAt = Date.now();
            return { ...audioState };
        },
        update: async (options: Record<string, unknown>) => {
            audioState.nowPlayingTitle = String(options.title ?? '');
            audioState.nowPlayingElapsed = Number(options.elapsed ?? 0);
            audioState.nowPlayingRate = Number(options.rate ?? 0);
            return { ok: true, ...options };
        },
        stop: async () => {
            audioState.active = false;
            audioState.commandsInstalled = false;
            audioState.nowPlayingTitle = '';
            return { ok: true };
        },
        status: async () => ({ ...audioState }),
        simulateCommand: async (options: { command: string; position?: number }) => {
            for (const handler of commandListeners) handler(options as never);
            return { sent: true, command: options.command, delivered: audioState.commandsInstalled };
        },
        addListener: async (event: string, handler: (payload: never) => void) => {
            if (event === 'folia-remote-command') commandListeners.push(handler);
            return {
                remove: async () => {
                    const at = commandListeners.indexOf(handler);
                    if (at >= 0) commandListeners.splice(at, 1);
                },
            };
        },
    };
    plugins.FoliaLocal = {
        pickAudio: pickResult,
        importFixture: pickResult,
        readFile: async (options: { ref: string }) => {
            await ensureSeed();
            const hit = sandbox.get(options.ref);
            if (!hit) throw new Error(`替身沙盒里没有 ${options.ref}`);
            return { ref: options.ref, data: hit.data, size: hit.size };
        },
        listLibrary: async () => {
            await ensureSeed();
            return { files: Array.from(sandbox.entries()).map(([ref, value]) => ({ ref, size: value.size, modifiedAt: Date.now() })) };
        },
        removeTrack: async (options: { ref: string }) => {
            sandbox.delete(options.ref);
            return { removed: true, ref: options.ref };
        },
    };
}

export async function installFoliaDebugHarness(): Promise<void> {
    mount();
    if (new URLSearchParams(window.location.search).has('mocknative')) installMockNativePlugin();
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
