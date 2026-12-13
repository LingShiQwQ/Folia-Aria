import test from 'node:test';
import assert from 'node:assert/strict';
import { createRangeSeekGesture, rangePosition } from '../overlay/rangeSeek.ts';
import { installSeekTrace, markSeekRelease, markSeekCommit } from '../overlay/seekTrace.ts';
import { createNativePlaybackClock } from '../overlay/nativePlaybackClock.ts';
import { identifyIosQueue } from '../overlay/iosQueueItems.ts';

test('native clock interpolates sparse ticks and resyncs after a background track change', () => {
    const clock = createNativePlaybackClock();
    const playing = { state: 'playing', rate: 1, duration: 180 };
    clock.accept({ ...playing, trackId: 'A', generation: 1, sequence: 1, position: 5 }, 0);
    assert.equal(clock.displayPosition('A', 1, 450), 5.45);
    clock.accept({ ...playing, trackId: 'B', generation: 2, sequence: 2, position: 25 }, 200000);
    assert.equal(clock.displayPosition('A', 1, 200000), null);
    assert.equal(clock.displayPosition('B', 2, 200250), 25.25);
});

test('native seek shows the latest target until the matching request settles', () => {
    const clock = createNativePlaybackClock();
    const song = { trackId: 'A', generation: 1, duration: 120 };
    const seek = (id, serial, target, phase = 'pending') => ({ id, serial, target, phase });
    const snapshot = (sequence, position, state, transition) => ({
        ...song, sequence, position, state, rate: state === 'playing' ? 1 : 0, seek: transition,
    });
    clock.accept(snapshot(1, 10, 'playing'), 0);
    clock.beginSeek('first', 60, 'A', 1);
    assert.equal(clock.displayPosition('A', 1, 0), 60);
    clock.accept(snapshot(2, 10, 'playing'), 10);
    assert.equal(clock.displayPosition('A', 1, 10), 60);
    clock.accept(snapshot(3, 10, 'waiting', seek('first', 1, 60)), 20);
    assert.equal(clock.position('A', 1, 1000), 10);
    assert.equal(clock.displayPosition('A', 1, 1000), 60);
    clock.beginSeek('latest', 25, 'A', 1);
    assert.equal(clock.clearSeek('first'), false);
    clock.accept(snapshot(4, 60.01, 'playing', seek('first', 1, 60, 'completed')), 40);
    assert.equal(clock.displayPosition('A', 1, 40), 25);
    clock.accept(snapshot(5, 60.01, 'waiting', seek('latest', 2, 25)), 50);
    assert.equal(clock.accept(snapshot(4, 60.01, 'playing'), 60), false);
    clock.accept(snapshot(6, 24.99, 'playing', seek('latest', 2, 25, 'completed')), 70);
    assert.equal(clock.displayPosition('A', 1, 1070), 25.99);
});

test('remote seeks stay fixed while paused and a failed seek or a new track clears the preview', () => {
    const clock = createNativePlaybackClock();
    const base = { trackId: 'A', generation: 1, duration: 120, rate: 0 };
    const seek = { id: 'remote-1', serial: 1, target: 60, phase: 'pending' };
    clock.accept({ ...base, sequence: 1, position: 10, state: 'paused', seek }, 0);
    assert.equal(clock.displayPosition('A', 1, 1000), 60);
    assert.equal(clock.position('A', 1, 1000), 10);
    clock.accept({ ...base, sequence: 2, position: 59.98, state: 'paused', seek: { ...seek, phase: 'completed' } }, 25);
    assert.equal(clock.displayPosition('A', 1, 1000), 59.98);
    clock.accept({ ...base, sequence: 3, position: 59.98, state: 'failed', seek: { ...seek, phase: 'failed' } }, 26);
    assert.equal(clock.displayPosition('A', 1, 1000), 59.98);
    clock.beginSeek('web', 44, 'A', 1);
    clock.accept({ ...base, trackId: 'B', generation: 2, sequence: 4, position: 0, state: 'paused' }, 30);
    assert.equal(clock.displayPosition('A', 1, 1000), null);
    assert.equal(clock.displayPosition('B', 2, 1000), 0);
});

test('surviving duplicate queue entries retain identity through deletion, insertion, move and metadata refresh', () => {
    const byKey = row => row.key;
    const a = { key: 'A' };
    const initial = identifyIosQueue([], [a, { key: 'B' }, a, { key: 'C' }, a], byKey);
    const playing = initial[2].iosQueueItemId;
    const edited = identifyIosQueue(initial, initial.slice(1), byKey);
    assert.equal(edited[1].iosQueueItemId, playing);
    assert.equal(edited[2].key, 'C');
    const moved = identifyIosQueue(edited, [a, edited[3], edited[0], edited[1], edited[2]], byKey);
    assert.equal(moved[3].iosQueueItemId, playing);
    assert.equal(new Set(moved.map(row => row.iosQueueItemId)).size, moved.length);
    const rebuilt = identifyIosQueue(moved, moved.map(({ key }) => ({ key })), byKey);
    assert.deepEqual(rebuilt, moved);
});

test('one drag commits the release coordinate even when WebKit emits two different values', () => {
    const gesture = createRangeSeekGesture();
    const commits = [];
    let paint;
    const afterPaint = callback => { paint = callback; };
    const input = value => { if (gesture.acceptsInput()) commits.push(value); };
    assert.ok(gesture.start(3));
    input(59.3);
    assert.equal(gesture.finish(8, afterPaint), null);
    assert.ok(gesture.finish(3, afterPaint));
    commits.push(rangePosition(310, 10, 500, 100));
    input(60);
    assert.equal(gesture.finish(3, afterPaint), null);
    assert.deepEqual(commits, [60]);
    paint();
    input(60.1);
    assert.deepEqual(commits, [60, 60.1]);
});

test('range handles taps, cancellation, keyboard and a second pointer independently', () => {
    const gesture = createRangeSeekGesture();
    const paint = [];
    assert.equal(gesture.start(7), true);
    assert.equal(gesture.start(8), false);
    assert.equal(rangePosition(4, 10, 100, 24), 0);
    assert.equal(rangePosition(120, 10, 100, 24.03), 24.03);
    const tapId = gesture.finish(7, reset => paint.push(reset));
    assert.ok(tapId);
    assert.equal(gesture.start(8), true);
    paint.shift()();
    assert.equal(gesture.acceptsInput(), false);
    assert.ok(gesture.finish(8, reset => paint.push(reset)) > tapId);
    assert.equal(gesture.owns(8), false);
    gesture.allowKeyboardInput();
    assert.equal(gesture.acceptsInput(), true);
});

test('native clock freezes while waiting, seeking or paused and ignores delayed item events', () => {
    const clock = createNativePlaybackClock();
    const a = { trackId: 'A', generation: 1, duration: 24 };
    assert.equal(clock.accept({ ...a, sequence: 10, position: 4, rate: 1, state: 'playing' }, 1000), true);
    assert.equal(clock.position('A', 1, 1500), 4.5);
    assert.equal(clock.accept({ ...a, sequence: 11, position: 4.6, rate: 0, state: 'waiting' }, 1600), true);
    assert.equal(clock.position('A', 1, 11000), 4.6);
    assert.equal(clock.accept({ ...a, sequence: 12, position: 19.8, rate: 0, state: 'paused' }, 12000), true);
    assert.equal(clock.accept({ ...a, sequence: 11, position: 8, rate: 1, state: 'playing' }, 12100), false);
    assert.equal(clock.position('A', 1, 12600), 19.8);
    assert.equal(clock.accept({ trackId: 'B', generation: 2, sequence: 13, position: 0, rate: 0, state: 'loading' }, 13000), true);
    assert.equal(clock.accept({ ...a, sequence: 14, position: 19.9, rate: 1, state: 'playing' }, 13100), false);
    assert.equal(clock.position('A', 1, 13200), null);
    assert.equal(clock.position('B', 2, 13200), 0);
    assert.equal(clock.position('B', 1, 13200), null);
});

test('each seek follows the addressed deck through positioning and subsequent clock advance', (t) => {
    let now = 0;
    t.mock.method(performance, 'now', () => now);
    class Audio {
        currentSrc = 'blob:song';
        currentTime = 0;
        dataset = {};
        buffered = { length: 0 };
        paused = false;
        seeking = false;
        playbackRate = 1;
        readyState = 4;
        duration = 100;
    }
    const deck = new Audio();
    const other = new Audio();
    const handlers = {};
    let frame;
    globalThis.HTMLAudioElement = Audio;
    globalThis.window = {
        setTimeout,
        clearTimeout,
        requestAnimationFrame: callback => { frame = callback; return 1; },
        cancelAnimationFrame: () => { frame = undefined; },
    };
    globalThis.document = {
        querySelectorAll: () => [other, deck],
        addEventListener: (name, fn) => (handlers[name] ??= []).push(fn),
    };
    const fire = (name, target = deck) => handlers[name].forEach(fn => fn({ target }));
    installSeekTrace();
    markSeekRelease('range', 20);
    markSeekCommit('player', 20, deck);
    fire('waiting');
    fire('timeupdate');
    markSeekRelease('range', 40);
    markSeekCommit('player', 40, deck);
    const [old, current] = window.__foliaSeekLog;
    assert.deepEqual(old.entries.map(e => e.phase), ['release', 'commit', 'waiting', 'superseded']);
    assert.notEqual(old.id, current.id);
    other.currentTime = 40;
    fire('seeked', other);
    deck.currentTime = 40;
    fire('timeupdate');
    assert.equal(current.entries.length, 2);
    now = 30;
    deck.currentTime = 39;
    fire('seeked');
    fire('timeupdate');
    deck.paused = true;
    deck.currentTime += 0.1;
    fire('timeupdate');
    assert.equal(current.finished, false);
    now = 3030;
    deck.paused = false;
    deck.currentTime += 0.2;
    const tick = frame;
    frame = undefined;
    tick();
    assert.deepEqual(current.entries.map(e => e.phase), ['release', 'commit', 'seeked', 'progress']);
    assert.equal(current.entries[2].pos, 39);
    assert.equal(current.finished, true);
    assert.equal(current.entries.at(-1).t - current.entries.at(-2).t, 3000);
    assert.match(window.__foliaSeekDump().at(-1), /from=0\.00 target=40\.00/);
    assert.equal(frame, undefined);
});
