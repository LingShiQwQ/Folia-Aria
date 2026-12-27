import test from 'node:test';
import assert from 'node:assert/strict';
import { createIosLatticeFrames } from '../overlay/iosLatticeFrames.ts';
import { loginServices } from '../scripts/patch-ios-login.mjs';

function harness() {
    const state = { clock: 0, rate: 60, moving: false, urgent: false, draws: [] };
    const pending = new Map();
    let serial = 0;
    const loop = createIosLatticeFrames(dt => {
        state.draws.push([state.clock, dt]);
        return state.moving;
    }, () => 1000 / state.rate, () => state.urgent, cb => {
        pending.set(++serial, cb);
        return serial;
    }, id => pending.delete(id));
    const tick = time => {
        assert.ok(pending.size <= 1);
        const callbacks = [...pending.values()];
        pending.clear();
        for (const callback of callbacks) callback(time);
    };
    return { state, loop, tick, pending };
}

test('steady Lattice clocks accumulate 60/30 deadlines, without throttling the source', () => {
    for (const rate of [60, 30]) {
        for (const hz of [60, 103, 120]) {
            const { state, loop, tick } = harness();
            state.rate = rate;
            for (let i = 0; i < hz * 60; i++) {
                state.clock = i / hz;
                loop.clock();
                tick(state.clock * 1000);
            }
            assert.equal(state.draws.length, rate * 60);
            assert.ok(state.clock - state.draws.at(-1)[0] < 1 / rate);
        }
    }
});

test('a pending clock keeps its last value, and spring steps use actual draw intervals', () => {
    const { state, loop, tick, pending } = harness();
    state.rate = 30;
    loop.wake();
    tick(0);
    for (const ms of [8, 16, 24]) {
        state.clock = ms;
        loop.clock();
        tick(ms);
    }
    assert.equal(state.draws.length, 1);
    state.moving = true;
    tick(34);
    assert.deepEqual(state.draws.at(-1), [24, 0.034]);
    state.moving = false;
    tick(42);
    assert.deepEqual(state.draws.at(-1), [24, 0.008]);
    assert.equal(pending.size, 0);
});

test('forced changes, line boundaries and seeks preempt waiting, and visibility cancels the last RAF', () => {
    const { state, loop, tick, pending } = harness();
    loop.wake();
    tick(100);
    loop.clock();
    tick(104);
    assert.equal(state.draws.length, 1);
    state.urgent = true;
    tick(108);
    state.urgent = false;
    loop.clock();
    loop.wake();
    tick(112);
    assert.equal(state.draws.length, 3);
    loop.clock();
    tick(115);
    loop.setVisible(false);
    loop.wake();
    loop.clock();
    assert.equal(pending.size, 0);
    loop.setVisible(true);
    tick(9000);
    assert.equal(state.draws.length, 4);
    assert.equal(state.draws.at(-1)[1], 1 / 60);
    loop.clock();
    loop.destroy();
    loop.wake();
    assert.equal(pending.size, 0);
});

test('iOS login accepts only public HTTPS roots and keeps credentials out of build diagnostics', () => {
    assert.deepEqual(loginServices({ VITE_QQ_API_BASE: ' https://qq.test.invalid/api/ ' }),
        { VITE_QQ_API_BASE: 'https://qq.test.invalid/api', VITE_KUGOU_API_BASE: '' });
    for (const bad of ['http://example.org', '/api', 'https://secret@example.org', 'https://example.org/?secret', 'https://example.org/#secret']) {
        assert.throws(() => loginServices({ VITE_KUGOU_API_BASE: bad }),
            error => error.message.includes('VITE_KUGOU_API_BASE') && !error.message.includes('secret'));
    }
});
