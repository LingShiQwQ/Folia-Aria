import fs from 'node:fs';
import path from 'node:path';
import { createHash, createPrivateKey, createPublicKey, sign } from 'node:crypto';
import { pathToFileURL } from 'node:url';

function assets(root) {
    const files = [];
    const payload = [];
    const paths = new Set();
    function walk(dir) {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
            if (!/^[\w.-]+$/.test(entry.name)) throw new Error('Unsupported asset path ' + entry.name);
            const file = path.join(dir, entry.name);
            const folded = path.relative(root, file).toLowerCase();
            if (paths.has(folded)) throw new Error('Case-insensitive asset collision: ' + folded);
            paths.add(folded);
            if (entry.isDirectory()) { walk(file); continue; }
            if (!entry.isFile()) throw new Error('Regular files only');
            const data = fs.readFileSync(file);
            files.push({ path: path.relative(root, file).split(path.sep).join('/'), size: data.length,
                sha256: createHash('sha256').update(data).digest('hex') });
            payload.push(data);
        }
    }
    walk(root);
    if (!files.some(f => f.path === 'index.html' && f.size)) throw new Error('Missing index.html');
    return { files, payload };
}

function digest(files) {
    return createHash('sha256').update(JSON.stringify(files)).digest('hex');
}

export function webDigest(root) {
    return digest(assets(root).files);
}

export function webPackage(root, upstreamSha, key, expectedDigest) {
    if (key.asymmetricKeyType !== 'ed25519' || !/^[a-f0-9]{40}$/.test(upstreamSha)) throw new Error('Expected Ed25519 and full upstream SHA');
    const { files, payload } = assets(root);
    if (expectedDigest !== undefined && expectedDigest !== digest(files)) throw new Error('Resources changed since build');
    const manifest = Buffer.from(JSON.stringify({ format: 1, upstreamSha, minNative: 1, dataVersion: 1, files }));
    const length = Buffer.alloc(4);
    length.writeUInt32BE(manifest.length);
    const archive = Buffer.concat([length, manifest, sign(null, manifest, key), ...payload]);
    if (manifest.length > 2097152 || archive.length > 67108864) throw new Error('Package exceeds iOS limits');
    return archive;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const key = createPrivateKey(fs.readFileSync(process.env.FOLIA_SIGNING_KEY));
    const report = JSON.parse(fs.readFileSync('.ai/m3-web-build.json', 'utf8'));
    if (report.env.VITE_FOLIA_FIXTURE !== '0') throw new Error('Build production resources first');
    if (!report.webDigest) throw new Error('Rebuild before signing');
    const bundle = webPackage('app/web', report.upstreamSha, key, report.webDigest);
    fs.mkdirSync('dist', { recursive: true });
    fs.writeFileSync('dist/Folia.webpkg', bundle);
    console.log('FOLIA_WEB_PUBLIC_KEY=' + Buffer.from(createPublicKey(key).export({ format: 'jwk' }).x, 'base64url').toString('base64'));
}
