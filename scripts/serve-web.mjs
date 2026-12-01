// 本地静态服务器：验证 app/web 产物本身能跑通播放（不依赖上游 dev server）。
// 带 Range 支持，模拟 Capacitor WebViewAssetHandler 的行为——拖动进度要靠它。
// 用法: node scripts/serve-web.mjs [--port 5173] [--dir app/web]
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
function arg(name, fallback) {
    const i = process.argv.indexOf(`--${name}`);
    return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
const DIR = path.resolve(REPO, arg('dir', 'app/web'));
const PORT = Number(arg('port', '5173'));

const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.webmanifest': 'application/manifest+json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
    '.ttf': 'font/ttf',
    '.wav': 'audio/wav',
    '.mp3': 'audio/mpeg',
    '.flac': 'audio/flac',
    '.m4a': 'audio/mp4',
    '.lrc': 'text/plain; charset=utf-8',
    '.txt': 'text/plain; charset=utf-8',
    '.wasm': 'application/wasm',
    '.ico': 'image/x-icon',
};

const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    let rel = decodeURIComponent(url.pathname);
    if (rel === '/' || rel === '') rel = '/index.html';
    const file = path.join(DIR, path.normalize(rel).replace(/^([/\\])+/, ''));
    if (!file.startsWith(DIR)) {
        res.writeHead(403).end('forbidden');
        return;
    }
    fs.stat(file, (error, stat) => {
        if (error || !stat.isFile()) {
            res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end(`404 ${rel}`);
            return;
        }
        const ext = path.extname(file).toLowerCase();
        const type = MIME[ext] ?? 'application/octet-stream';
        const range = req.headers.range;
        const headers = {
            'Content-Type': type,
            'Accept-Ranges': 'bytes',
            'Cache-Control': 'no-store',
            'Access-Control-Allow-Origin': '*',
        };
        if (range) {
            const m = /bytes=(\d*)-(\d*)/.exec(range);
            const start = m && m[1] ? Number(m[1]) : 0;
            const end = m && m[2] ? Number(m[2]) : stat.size - 1;
            if (Number.isFinite(start) && start < stat.size && end >= start) {
                res.writeHead(206, {
                    ...headers,
                    'Content-Range': `bytes ${start}-${end}/${stat.size}`,
                    'Content-Length': String(end - start + 1),
                });
                fs.createReadStream(file, { start, end }).pipe(res);
                return;
            }
        }
        res.writeHead(200, { ...headers, 'Content-Length': String(stat.size) });
        if (req.method === 'HEAD') res.end();
        else fs.createReadStream(file).pipe(res);
    });
});

server.listen(PORT, '127.0.0.1', () => {
    console.log(`[serve-web] ${DIR} → http://127.0.0.1:${PORT}/`);
});
