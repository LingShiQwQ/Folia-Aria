import assert from 'node:assert/strict';
import test from 'node:test';
import { safePageEvent } from '../overlay/iosPageLog.ts';

function installStorage(t, value) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value });
    t.after(() => {
        if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
        else delete globalThis.localStorage;
    });
}

test('page logs exclude paths, identifiers and free text', () => {
    assert.equal(safePageEvent('page=7 playback:load click=1 track=file:///song.wav row=secret queue=240'),
        'page=7 playback:load click=1 queue=240');
    assert.equal(safePageEvent('page=8 document:error kind=TypeError line=23 column=1 secret'),
        'page=8 document:error kind=TypeError line=23 column=1');
    assert.equal(safePageEvent('page=8 app:web-terminations count=1'), 'page=8 app:web-terminations count=1');
    assert.equal(safePageEvent('console error'), undefined);
});

test('a fresh document recovers only valid entries and keeps at most 120', async t => {
    let data = '2026-01-01T00:00:00.000Z page=1 playback:load track=private';
    installStorage(t, { getItem: () => data, setItem: (_, text) => { data = text; } });
    const first = await import('../overlay/iosPageLog.ts?first');
    first.recordPageEvent('page=1 bravais:play click=1');
    assert.doesNotMatch(data, /private/);
    const next = await import('../overlay/iosPageLog.ts?reload');
    next.recordPageEvent('page=2 document:start kind=reload');
    assert.match(next.pageLogSnapshot().text, /bravais:play click=1\n.*document:start kind=reload/);
    for (let i = 1; i <= 122; i++) next.recordPageEvent('page=2 app:route index=' + i);
    assert.equal(data.split('\n').length, 120);
    assert.match(data.split('\n')[0], /index=3$/);
    assert.deepEqual(next.pageLogSnapshot(), { saved: true, text: data });
});

test('a blocked or full local store still allows copying the current page log', async t => {
    const fail = () => { throw new Error('unavailable'); };
    installStorage(t, { getItem: fail, setItem: fail });
    const log = await import('../overlay/iosPageLog.ts?volatile');
    log.recordPageEvent('page=3 app:memory-warning');
    assert.equal(log.pageLogSnapshot().saved, false);
    assert.match(log.pageLogSnapshot().text, /page=3 app:memory-warning/);
});
