import test from 'node:test';
import assert from 'node:assert/strict';
import { gridWindow } from '../overlay/iosGridWindow.ts';
import { artworkQueue } from '../overlay/iosArtworkQueue.ts';

test('Grid pans each axis independently and covers the rectangular corners', () => {
    const box = { viewportWidth: 430, viewportHeight: 932, cardWidth: 180, cardHeight: 280 };
    const at = (previous, x, y) => gridWindow(previous, x, y, box, 205, 270);
    const start = at(null, 0, 0);
    assert.deepEqual([start.width, start.height], [505, 881]);
    assert.equal(at(start, 159, -219), null);
    const next = at(start, 159, -220);
    assert.deepEqual([next.x, next.y], [0, -220]);
    assert.equal(at(next, -159, -1), null);
    assert.equal(at(next, -160, -1).y, -220);
    assert.ok(next.radius > Math.hypot(next.width, next.height));
    assert.ok(next.ring > next.width / 205 + next.height / 540);
    assert.equal(at(null, 42, -25).x, 42);
});

test('one visible detail wins and cancelling a shared request cannot finish the replacement', async t => {
    const requests = [];
    const events = [];
    const previous = globalThis.Image;
    globalThis.Image = class {
        decode() {
            requests.push(this);
            return new Promise((resolve, reject) => Object.assign(this, { resolve, reject }));
        }
        removeAttribute() { this.cancelled = true; }
    };
    t.after(() => { globalThis.Image = previous; });
    const load = artworkQueue(1);
    load('far', 0, ok => events.push(['far', ok]));
    const one = load('A', 1, () => events.push('old A'));
    const two = load('A', 1, () => events.push('duplicate'));
    const b = load('B', 1, () => events.push('old B'));
    await Promise.resolve();
    assert.deepEqual(requests.map(job => job.src), ['A']);
    one();
    assert.ok(!requests[0].cancelled);
    two();
    assert.equal(requests[0].cancelled, true);
    assert.equal(requests[1].src, 'B');
    load('A', 1, ok => events.push(['A', ok]));
    b();
    requests[0].resolve();
    requests[1].reject();
    await Promise.resolve();
    assert.equal(requests[2].src, 'A');
    assert.equal(requests.length, 3);
    requests[2].resolve();
    await Promise.resolve();
    requests[3].reject();
    await Promise.resolve();
    assert.deepEqual(events, [['A', true], ['far', false]]);
});
