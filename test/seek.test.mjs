import test from 'node:test';
import assert from 'node:assert/strict';
import { createRangeSeekGesture } from '../overlay/rangeSeek.ts';
import { installSeekTrace, markSeekRelease, markSeekCommit } from '../overlay/seekTrace.ts';

test('range commits the final input in either WebKit event order', () => {
    const gesture = createRangeSeekGesture();
    const commits = [];
    const commit = (value, release) => commits.push([value, release]);
    gesture.start(5);
    gesture.input(10, commit);
    gesture.input(12, commit);
    gesture.release(12, commit);
    gesture.input(12, commit);
    gesture.start(12);
    gesture.release(12, commit);
    gesture.input(7, commit);
    assert.deepEqual(commits.map(([value]) => value), [12, 7]);
    assert.ok(commits.every(([, release]) => Number.isFinite(release)));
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
    assert.equal(current.finished, true);
    assert.equal(current.entries.at(-1).t - current.entries.at(-2).t, 3000);
    assert.match(window.__foliaSeekDump().at(-1), /from=0\.00 target=40\.00/);
    assert.equal(frame, undefined);
});
