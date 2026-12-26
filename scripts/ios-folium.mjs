import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

const trusted = new Map([
    ['sample-aurora-visualizer', '9648e2f5d4d421fe48e68f59a0f89f78e98d31e1df642377d308173ecb0b5234'],
    ['k3panel', '03d851b6ad6f04bd24fd3ceda52218fdd691bc046075c890da649ee94e31c8ad'],
    ['more-progress-buttons', 'fe3afef9dd4d41e604c3debca546c51e4ff4906a63da8db4d1e72dac104ad705'],
]);

export function checkBuiltin(id, manifest, source) {
    if (!trusted.has(id) || manifest.id !== id || manifest.folium !== 1 || manifest.client !== 'client.mjs'
        || manifest.main != null || manifest.node != null || manifest.sources || manifest.experimental
        || JSON.stringify(manifest.permissions ?? []) !== JSON.stringify(id === 'more-progress-buttons' ? ['playback.control'] : [])) {
        throw new Error('Unsupported iOS Folium client or permissions: ' + id);
    }
    const digest = createHash('sha256').update(source.replaceAll('\r\n', '\n')).digest('hex');
    if (digest !== trusted.get(id)) throw new Error('Unreviewed Folium code: ' + id);
}

export function installBuiltins(ref, replace, mode) {
    if (mode === 'off') return;
    if (!['aurora', 'all'].includes(mode)) throw new Error('FOLIA_IOS_FOLIUM expects off, aurora or all');
    const mods = [];
    const loaders = [];
    for (const id of trusted.keys()) {
        const dir = path.join(ref, 'mods', id);
        const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'mod.json'), 'utf8'));
        const source = fs.readFileSync(path.join(dir, 'client.mjs'), 'utf8');
        checkBuiltin(id, manifest, source);
        const clientUrl = 'builtin:' + id;
        fs.writeFileSync(path.join(ref, 'src/mods', id + '.ios.mjs'), source);
        loaders.push(`case '${clientUrl}': return import('./${id}.ios.mjs');`);
        mods.push({
            id, name: manifest.name, version: manifest.version, author: manifest.author,
            description: manifest.description, permissions: manifest.permissions ?? [],
            status: 'loaded', enabled: true, error: null, trustStale: false, devSource: false,
            signature: { status: 'builtin', reason: null, keyId: null, keyLabel: null, signedAt: null },
            experimental: [], embedOrigins: [], folia: null, hasMain: false, clientUrl,
            tier: 'builtin', folium: 1, contexts: ['main'], loadOrder: mods.length,
        });
        if (mode === 'aurora') break;
    }
    fs.writeFileSync(path.join(ref, 'src/mods/iosBuiltins.ts'), `
import type { ModRuntimeInfo } from './types';
export const iosBuiltins: ModRuntimeInfo[] = ${JSON.stringify(mods)};
export async function loadBuiltin(url: string) {
    switch (url) {
        ${loaders.join('\n')}
        default: throw new Error('External Folium clients are disabled on iOS');
    }
}
`);
    // Keep desktop management, RPC and marketplace unavailable.
    replace('src/mods/ipc.ts', '        return EMPTY_PAYLOAD;\n    }\n    try {\n        const payload = await api.listMods();',
        "        return { ...EMPTY_PAYLOAD, mods: (await import('./iosBuiltins')).iosBuiltins };\n    }\n    try {\n        const payload = await api.listMods();");
    const file = 'src/mods/runtime/clientLoader.ts';
    replace(file, '    startedListeners.forEach((listener) => {',
        `    if (import.meta.env.VITE_FOLIA_FIXTURE === '1') {
        window.dispatchEvent(new CustomEvent('folia-ios-client', { detail: { id: mod.id, failed } }));
    }
    startedListeners.forEach((listener) => {`);
    replace(file, '    if (!isModsBridgeAvailable()) {\n        markSourceClientsSettled();',
        "    if (!isModsBridgeAvailable()) {\n        try {\n            await reconcileFoliumClients((await listMods()).mods, 'main');\n        } finally { markSourceClientsSettled(); }");
    replace(file, '() => import(/* @vite-ignore */ url)', "() => import('../iosBuiltins').then(m => m.loadBuiltin(url))");
    // Built-ins can be ready on the first render. The Like button reads playback
    // in its mount effect, before the parent App's passive effects would run.
    if (mode === 'all') {
        const actions = 'src/mods/runtime/hostActions.ts';
        replace(actions, "import { useEffect, useRef } from 'react';",
            "import { useEffect, useLayoutEffect, useRef } from 'react';");
        replace(actions, '    useEffect(() => {\n        registerFoliumHostActions({',
            '    useLayoutEffect(() => {\n        registerFoliumHostActions({');
    }
}
