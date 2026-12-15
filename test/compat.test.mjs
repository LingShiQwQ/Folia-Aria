import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, verify } from 'node:crypto';
import { checkBuiltin } from '../scripts/ios-folium.mjs';
import { webDigest, webPackage } from '../scripts/sign-web.mjs';
import { iosPlugin, observeIosVisibility } from '../overlay/iosRuntime.ts';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('availability follows plugin injection and visibility subscriptions detach', t => {
    t.after(() => {
        delete globalThis.window;
        delete globalThis.document;
        delete globalThis.Capacitor;
    });
    assert.equal(iosPlugin('FoliaLocal'), null);
    globalThis.Capacitor = { Plugins: { FoliaLocal: {} } };
    assert.equal(iosPlugin('FoliaLocal'), Capacitor.Plugins.FoliaLocal);
    globalThis.window = new EventTarget();
    globalThis.document = new EventTarget();
    document.visibilityState = 'visible';
    const observations = [];
    const dispose = observeIosVisibility(hidden => observations.push(hidden));
    document.visibilityState = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
    document.visibilityState = 'visible';
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
    document.dispatchEvent(new Event('visibilitychange'));
    document.visibilityState = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
    document.visibilityState = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
    dispose();
    document.visibilityState = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
    assert.deepEqual(observations, [false, true, false, true, false]);
});

test('scene and page must both resume before restarting playback UI', t => {
    globalThis.window = new EventTarget();
    globalThis.document = new EventTarget();
    t.after(() => {
        delete globalThis.window;
        delete globalThis.document;
    });
    document.visibilityState = 'visible';
    const observations = [];
    const dispose = observeIosVisibility(hidden => observations.push(hidden));
    const event = name => document.dispatchEvent(new Event(name));
    event('pause');
    event('visibilitychange');
    event('resume');
    document.visibilityState = 'hidden';
    event('visibilitychange');
    event('pause');
    event('resume');
    assert.deepEqual(observations, [false, true, false, true]);
    document.visibilityState = 'visible';
    event('visibilitychange');
    dispose();
    event('pause');
    assert.deepEqual(observations, [false, true, false, true, false]);
});

test('rejects unknown, changed or privileged Folium clients', () => {
    const id = 'sample-aurora-visualizer';
    const manifest = { id, folium: 1, client: 'client.mjs' };
    for (const extra of [{ main: 'main.js' }, { node: true }, { permissions: ['files'] }, { id: 'external' }]) {
        assert.throws(() => checkBuiltin(id, { ...manifest, ...extra }, ''), /Unsupported/);
    }
    assert.throws(() => checkBuiltin(id, manifest, 'changed'), /Unreviewed/);
});

test('signing rejects asset paths that alias on iOS', t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'folia-paths-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    fs.writeFileSync(path.join(dir, 'index.html'), 'hello');
    // Simulate a case-sensitive build host even on Windows.
    const read = fs.readdirSync;
    t.mock.method(fs, 'readdirSync', (root, options) => {
        const entries = read(root, options);
        if (root === dir) entries.push({ name: 'INDEX.HTML' });
        return entries;
    });
    assert.throws(() => webDigest(dir), /asset collision/);
});

test('Web package signs version constraints and each asset digest', t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'folia-web-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const keys = generateKeyPairSync('ed25519');
    const sha = 'a'.repeat(40);
    assert.throws(() => webPackage(dir, sha, keys.privateKey), /index/);
    fs.writeFileSync(path.join(dir, 'index.html'), 'hello');
    const expectedDigest = webDigest(dir);
    const bytes = webPackage(dir, sha, keys.privateKey, expectedDigest);
    fs.writeFileSync(path.join(dir, 'index.html'), 'different');
    assert.throws(() => webPackage(dir, sha, keys.privateKey, expectedDigest), /changed/);
    const end = 4 + bytes.readUInt32BE();
    const header = bytes.subarray(4, end);
    const sig = bytes.subarray(end, end + 64);
    assert.ok(verify(null, header, keys.publicKey, sig));
    const data = JSON.parse(header);
    assert.equal(data.upstreamSha, sha);
    assert.equal(data.minNative, 1);
    assert.equal(data.dataVersion, 1);
    assert.equal(data.files[0].sha256, createHash('sha256').update(bytes.subarray(end + 64)).digest('hex'));
    header[0] ^= 1;
    assert.equal(verify(null, header, keys.publicKey, sig), false);
});
