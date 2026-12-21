import test from 'node:test';
import assert from 'node:assert/strict';
import { gridWindow, retainGridCards } from '../overlay/iosGridWindow.ts';
import { artworkQueue } from '../overlay/iosArtworkQueue.ts';

test('Grid pans each axis independently and covers the rectangular corners', () => {
    const box = { viewportWidth: 430, viewportHeight: 932, cardWidth: 180, cardHeight: 280 };
    const at = (previous, x, y) => gridWindow(previous, x, y, box, 205, 270);
    const start = at(null, 0, 0);
    assert.deepEqual([start.width, start.height, start.capacity], [489, 838, 40]);
    assert.equal(at(start, 87, -119), null);
    const next = at(start, 87, -120);
    assert.deepEqual([next.x, next.y], [0, -120]);
    assert.equal(at(next, -87, -1), null);
    assert.equal(at(next, -88, -1).y, -120);
    // At the last frame before recentering, even the paint buffer fits.
    assert.ok(start.width - 88 >= (box.viewportWidth + box.cardWidth) / 2 + 96);
    assert.ok(start.height - 120 >= (box.viewportHeight + box.cardHeight) / 2 + 96);
    assert.ok(next.radius > Math.hypot(next.width, next.height));
    assert.ok(next.ring > next.width / 205 + next.height / 540);
    assert.equal(at(null, 42, -25).x, 42);
});

test('Grid reuses the nearest departing cards, never displacing a required card', () => {
    const box = { viewportWidth: 430, viewportHeight: 932, cardWidth: 180, cardHeight: 280 };
    const window = gridWindow(null, 0, 0, box, 205, 270);
    const coords = [600, 0, 500, -1200, 540, 100].map(baseX => ({ baseX, baseY: 0 }));
    const previous = [0, 1, 2, 3, 4, 9];
    const at = (required, capacity) => retainGridCards(required, previous, coords, { ...window, capacity }, 205, 270);
    assert.deepEqual(at([1, 5], 4), [1, 2, 4, 5]);
    assert.deepEqual(at([1, 5], 40), [0, 1, 2, 4, 5]);
    assert.deepEqual(at([1, 5], 1), [1, 5]);
    assert.deepEqual(at([], 40), []);
    assert.deepEqual(previous, [0, 1, 2, 3, 4, 9]);
});

test('Grid keeps a bounded set on repeated diagonal reversals and drops old cards on jumps', () => {
    const box = { viewportWidth: 430, viewportHeight: 932, cardWidth: 180, cardHeight: 280 };
    const coords = [];
    for (let row = -6; row <= 6; row++) {
        for (let col = -6; col <= 6; col++) {
            coords.push({ baseX: (col + (row % 2) / 2) * 205, baseY: row * 270 });
        }
    }
    let active = [];
    let added = 0;
    for (let i = 0; i < 20; i++) {
        const w = gridWindow(null, i % 2 * 100, i % 2 * 180, box, 205, 270);
        const required = coords.flatMap(({ baseX, baseY }, index) =>
            Math.abs(baseX - w.x) <= w.width && Math.abs(baseY - w.y) <= w.height ? [index] : []);
        const next = retainGridCards(required, active, coords, w, 205, 270);
        assert.ok(next.length <= w.capacity && next.length <= required.length + 14);
        assert.ok(required.every(index => next.includes(index)));
        assert.deepEqual(next, [...new Set(next)].sort((a, b) => a - b));
        if (i > 1) added += next.filter(index => !active.includes(index)).length;
        active = next;
    }
    assert.equal(added, 0);
    const jump = gridWindow(null, coords[0].baseX, coords[0].baseY, box, 205, 270);
    assert.deepEqual(retainGridCards([0], active, coords, jump, 205, 270), [0]);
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
