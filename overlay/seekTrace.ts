// 拖动进度后的音轨跳转计时（docs/移动端待解决问题.md 第 3 条）。
//
// 记录四个环节的相对时间，落在哪一环再决定怎么修：
//   松手（release）→ 提交跳转（commit，JS 写 currentTime）→ 活动音轨定位（seeking/seeked）→ 恢复播放（playing/首次推进）
//
// 装载条件：只在 iOS 原生运行时由 src/services/iosAudioBridge.ts 调 installSeekTrace()，浏览器里零影响。
// 读数出口：
//   window.__foliaSeekLog —— 最近 12 条 trace（对象数组，含每条环节时间戳）
//   window.__foliaSeekDump() —— 人类可读的文本行
//   原生 NSLog（FoliaAudio.trace）—— 侧载真机在 Console.app 里直接看 `[folia-seek] …`
//
// 事件都在 <audio> 元素上触发且不冒泡，所以用 document 的捕获阶段监听；
// 页面上可能同时存在多个 deck（舞台混合、切歌尾音），故给每个元素打标签并在提交时记录全部音轨，
// 用来判断「请求是不是送给了当前发声音轨」。

import type { IosPlaybackSnapshot } from './nativePlaybackClock';

export type SeekPhase = 'release' | 'commit' | 'seeking' | 'seeked' | 'waiting' | 'stalled' | 'playing' | 'progress' | 'superseded' | 'timeout';

export interface SeekEntry {
    phase: SeekPhase;
    /** performance.now() 毫秒 */
    t: number;
    /** 事件发生时音轨位置（秒） */
    pos: number | null;
    note?: string;
}

export interface SeekTrace {
    id: number;
    source: string;
    target: number;
    /** 松手时刻（没有松手就等于提交时刻） */
    start: number;
    commitAt: number;
    audioTag: string;
    srcKind: string;
    readyAtCommit: number;
    pausedAtCommit: boolean;
    duration: number;
    bufferedNear: boolean;
    audioInventory: string;
    entries: SeekEntry[];
    finished: boolean;
}

let installed = false;
let traceSeq = 0;
let tagSeq = 0;
let active: SeekTrace | null = null;
let lastRelease: { t: number; target: number; source: string; gestureId?: number } | null = null;
let finishTimer: number | null = null;
let progressFrame: number | null = null;
let lastNativePhase = '';
let lastDisplayPhase = '';
let nativePhaseReceivedAt = 0;

export function traceNativeSeekSnapshot(snapshot: IosPlaybackSnapshot): void {
    const { seek, generation, sequence, position } = snapshot;
    if (!seek) return;
    const phase = `${generation}:${seek.serial}:${seek.phase}`;
    if (phase === lastNativePhase) return;
    lastNativePhase = phase;
    nativePhaseReceivedAt = performance.now();
    emit(`web snapshot item=${generation} sequence=${sequence} request=${seek.id} phase=${seek.phase} confirmed=${position} target=${seek.target}`);
}

export function traceNativeSeekDisplay(snapshot: IosPlaybackSnapshot, elapsed: number): void {
    const { seek, generation, sequence } = snapshot;
    if (!seek || (seek.phase === 'pending' && Math.abs(elapsed - seek.target) > 0.001)) return;
    const phase = `${generation}:${seek.serial}:${seek.phase}`;
    if (phase !== lastNativePhase || phase === lastDisplayPhase) return;
    lastDisplayPhase = phase;
    emit(`web progress item=${generation} sequence=${sequence} request=${seek.id} phase=${seek.phase} elapsed=${elapsed.toFixed(3)} snapshotToUiMs=${(performance.now() - nativePhaseReceivedAt).toFixed(1)}`);
}

function holder(): { log: SeekTrace[]; lines: string[] } {
    const win = window as unknown as { __foliaSeekLog?: SeekTrace[]; __foliaSeekLines?: string[] };
    win.__foliaSeekLog ??= [];
    win.__foliaSeekLines ??= [];
    return { log: win.__foliaSeekLog, lines: win.__foliaSeekLines };
}

function audioKind(audio: HTMLAudioElement): string {
    const src = audio.currentSrc || audio.src || '';
    if (!src) return 'empty';
    if (src.startsWith('blob:')) return 'blob';
    if (src.startsWith('data:')) return 'data';
    try {
        return new URL(src).protocol.replace(':', '');
    } catch {
        return src.slice(0, 24);
    }
}

function tagOf(audio: HTMLAudioElement): string {
    const tagged = audio.dataset.foliaAudioTag;
    if (tagged) return tagged;
    const tag = `a${++tagSeq}`;
    audio.dataset.foliaAudioTag = tag;
    return tag;
}

function bufferedNear(audio: HTMLAudioElement, target: number): boolean {
    for (let i = 0; i < audio.buffered.length; i++) {
        if (target >= audio.buffered.start(i) && target <= audio.buffered.end(i)) return true;
    }
    return false;
}

function inventory(): string {
    const list = Array.from(document.querySelectorAll('audio')).map((el) => {
        return `${tagOf(el)}:${audioKind(el)},${el.paused ? 'paused' : 'playing'},t=${el.currentTime.toFixed(2)},ready=${el.readyState}`;
    });
    return list.length ? list.join(' | ') : 'none';
}

function pluginTrace(line: string): void {
    const plugin = (window as unknown as { Capacitor?: { Plugins?: Record<string, unknown> } }).Capacitor?.Plugins?.FoliaAudio;
    const trace = (plugin as { trace?: (o: { line: string }) => Promise<unknown> } | undefined)?.trace;
    if (typeof trace === 'function') void trace.call(plugin, { line }).catch(() => undefined);
}

function emit(line: string): void {
    console.log(`[folia-seek] ${line}`);
    const { lines } = holder();
    lines.push(line);
    if (lines.length > 80) lines.shift();
    pluginTrace(line);
}

function delta(trace: SeekTrace, phase: SeekPhase): number | null {
    const entry = trace.entries.find((item) => item.phase === phase);
    return entry ? Math.round(entry.t - trace.start) : null;
}

function summary(trace: SeekTrace): string {
    const parts: string[] = [];
    const push = (label: string, base: SeekPhase, to: SeekPhase): void => {
        const a = delta(trace, base);
        const b = delta(trace, to);
        if (a !== null && b !== null) parts.push(`${label} ${b - a}ms`);
    };
    const release = delta(trace, 'release');
    const commit = Math.round(trace.commitAt - trace.start);
    if (release !== null) parts.push(`松手→提交 ${commit - release}ms`);
    push('提交→seeking', 'commit', 'seeking');
    push('seeking→seeked', 'seeking', 'seeked');
    push('seeked→playing', 'seeked', 'playing');
    push('seeked→首次推进', 'seeked', 'progress');
    const seeked = delta(trace, 'seeked');
    if (seeked === null) parts.push('未见 seeked');
    const progress = delta(trace, 'progress');
    if (progress === null) parts.push('未见推进');
    const from = trace.entries.find(entry => entry.phase === 'commit')?.pos;
    return `#${trace.id} ${trace.source} from=${from?.toFixed(2) ?? '?'} target=${trace.target.toFixed(2)} src=${trace.srcKind} tag=${trace.audioTag} ready=${trace.readyAtCommit} paused=${trace.pausedAtCommit} dur=${trace.duration.toFixed(1)} bufferedNear=${trace.bufferedNear} audios=${trace.audioInventory} || ${parts.join(' ') || '只有提交'}`;
}

function finish(trace: SeekTrace, phase: SeekPhase, note?: string): void {
    if (trace.finished) return;
    trace.finished = true;
    if (finishTimer !== null) {
        window.clearTimeout(finishTimer);
        finishTimer = null;
    }
    if (progressFrame !== null) {
        window.cancelAnimationFrame(progressFrame);
        progressFrame = null;
    }
    if (phase === 'timeout' || phase === 'superseded') trace.entries.push({ phase, t: performance.now(), pos: null, note });
    emit(summary(trace) + (phase === 'superseded' ? ' 被下一次跳转取代' : phase === 'timeout' ? ' 计时超时' : ''));
}

/** 松手（真机上「松开进度条」的那一刻）。 */
export function markSeekRelease(source: string, target: number, t = performance.now(), gestureId?: number): void {
    if (!installed) return;
    const release = { t, target, source, gestureId };
    lastRelease = release;
    // Both transports submit synchronously. A later lyric or remote seek belongs to a different action.
    queueMicrotask(() => {
        if (lastRelease !== release) return;
        lastRelease = null;
        emit(`松手 source=${source} target=${target.toFixed(2)} 未提交定位`);
    });
}

export function markNativeSeekCommit(request: string, trackId: string | undefined, generation: number | undefined, target: number): void {
    const release = lastRelease?.target === target ? lastRelease : null;
    lastRelease = null;
    if (active && !active.finished) finish(active, 'superseded');
    const elapsed = release ? (performance.now() - release.t).toFixed(1) : '-';
    emit(`web commit track=${trackId ?? '-'} item=${generation ?? '-'} gesture=${release?.gestureId ?? '-'} request=${request} target=${target.toFixed(3)} releaseToCommitMs=${elapsed}`);
}

/** 提交跳转：JS 真正把 currentTime 写下去的那一行之前调用。 */
export function markSeekCommit(source: string, target: number, audio: HTMLAudioElement): void {
    const now = performance.now();
    const release = source !== 'remote' && lastRelease?.target === target ? lastRelease : null;
    lastRelease = null;
    if (active && !active.finished) finish(active, 'superseded');
    const trace: SeekTrace = {
        id: ++traceSeq,
        source,
        target,
        start: release?.t ?? now,
        commitAt: now,
        audioTag: tagOf(audio),
        srcKind: audioKind(audio),
        readyAtCommit: audio.readyState,
        pausedAtCommit: audio.paused,
        duration: audio.duration,
        bufferedNear: bufferedNear(audio, target),
        audioInventory: inventory(),
        entries: [],
        finished: false,
    };
    active = trace;
    if (release) {
        trace.entries.push({ phase: 'release', t: release.t, pos: target, note: release.source });
        emit(`#${trace.id} 松手 source=${release.source} target=${target.toFixed(2)}`);
    }
    trace.entries.push({ phase: 'commit', t: now, pos: audio.currentTime, note: source });
    const { log } = holder();
    log.push(trace);
    if (log.length > 12) log.shift();
    emit(`#${trace.id} 提交跳转 source=${source} from=${audio.currentTime.toFixed(2)} target=${target.toFixed(2)} 音轨=${trace.audioTag} src=${trace.srcKind} ready=${trace.readyAtCommit} paused=${trace.pausedAtCommit} 缓冲含目标=${trace.bufferedNear}`);
    if (finishTimer !== null) window.clearTimeout(finishTimer);
    // 10 秒还没恢复播放就收尾，避免 trace 永远挂着。
    finishTimer = window.setTimeout(() => finish(trace, 'timeout', '10 秒内没等到恢复播放'), 10000);
}

function sampleSeekProgress(trace: SeekTrace, audio: HTMLAudioElement): void {
    if (trace.finished || progressFrame !== null || !window.requestAnimationFrame) return;
    progressFrame = window.requestAnimationFrame(() => {
        progressFrame = null;
        if (trace.finished) return;
        observe('progress', audio);
        sampleSeekProgress(trace, audio);
    });
}

function observe(phase: SeekPhase, audio: HTMLAudioElement): void {
    const trace = active;
    if (!trace || trace.finished || trace.audioTag !== tagOf(audio)) return;
    if (phase === 'seeked' && audio.seeking) return;
    if (phase === 'progress') {
        const located = trace.entries.find(entry => entry.phase === 'seeked');
        if (located?.pos == null || audio.seeking || audio.paused || audio.readyState < 2 ||
            (audio.currentTime - located.pos) * Math.sign(audio.playbackRate) <= 0.001) return;
    }
    trace.entries.push({ phase, t: performance.now(), pos: audio.currentTime });
    const commit = Math.round(trace.commitAt - trace.start);
    emit(`#${trace.id} ${phase} +${Math.round(performance.now() - trace.start)}ms（提交后 ${Math.round(performance.now() - trace.commitAt)}ms）pos=${audio.currentTime.toFixed(2)} src=${audioKind(audio)} ready=${audio.readyState} paused=${audio.paused} 松手基准=${commit}ms`);
    if (phase === 'progress' || (phase === 'seeked' && audio.paused && trace.source === 'remote')) finish(trace, phase);
    else if (phase === 'seeked') sampleSeekProgress(trace, audio);
}

/** 人类可读的最近读数，负责人真机上可在调试台里读。 */
export function dumpSeekTrace(): string[] {
    return holder().lines.slice(-20);
}

export function installSeekTrace(): boolean {
    if (installed) return true;
    installed = true;
    const onMedia = (phase: SeekPhase) => (event: Event) => {
        const target = event.target as HTMLElement | null;
        if (target instanceof HTMLAudioElement) observe(phase, target);
    };
    const handlers: Array<[string, EventListener, SeekPhase]> = [
        ['seeking', onMedia('seeking'), 'seeking'],
        ['seeked', onMedia('seeked'), 'seeked'],
        ['waiting', onMedia('waiting'), 'waiting'],
        ['stalled', onMedia('stalled'), 'stalled'],
        ['playing', onMedia('playing'), 'playing'],
        ['timeupdate', onMedia('progress'), 'progress'],
    ];
    // 媒体事件不冒泡，捕获阶段才能在一个监听器里收全。
    for (const [name, handler] of handlers) document.addEventListener(name, handler, true);
    const win = window as unknown as {
        __foliaSeekCommit?: (source: string, target: number, audio: HTMLAudioElement) => void;
        __foliaSeekRelease?: (source: string, target: number) => void;
        __foliaSeekDump?: () => string[];
    };
    win.__foliaSeekCommit = markSeekCommit;
    win.__foliaSeekRelease = markSeekRelease;
    win.__foliaSeekDump = dumpSeekTrace;
    emit('跳转计时已装上（松手/提交/定位/恢复播放）');
    return true;
}
