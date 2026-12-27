// Serve a production build on 5187. Compare identical runs with FOLIA_TEST_URL.
import assert from 'node:assert/strict';
import { base, importTracks, mobilePage, startSong } from './mobile-fixture.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true });
try {
    for (let run = 1; run <= Number(process.env.ROUNDS || 1); run++) {
        const { page, errors } = await mobilePage(browser, { suite: 'bravais', covers: !process.env.NO_IMAGES });
        const requests = [];
        page.on('request', req => {
            if (req.url().startsWith('https://asset/')) requests.push(new URL(req.url()).searchParams.get('size'));
        });
        const cdp = await page.context().newCDPSession(page);
        await cdp.send('Performance.enable');
        const metrics = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value]));
        await page.goto(base);
        const panel = await importTracks(page, false);
        await page.waitForTimeout(1600);
        const start = await page.evaluate(() => performance.now());
        await startSong(page, panel);
        if (!page.url().endsWith('#lattice')) {
            await page.locator('[data-ponder="player-bar"]:visible').first().dispatchEvent('click');
        }
        await page.waitForFunction(() => window.draws.at(-1)?.[0] >= 7.7, null, { timeout: 20000 });
        const stats = await page.evaluate(start => {
            const stable = draws.filter(([time]) => time >= 5.2 && time < 7.7);
            return { first: Math.round(draws[0][1] - start), frames: stable.length,
                active: stable.filter(row => row[3]).length,
                drawMs: Math.round(stable.reduce((total, row) => total + row[2], 0)) };
        }, start);
        console.log('stable', run, stats);
        assert.ok(stats.frames > 0);
        if (!process.env.BASELINE) assert.ok(stats.frames - stats.active <= 152);
        await page.evaluate(() => {
            const world = document.querySelector('.lattice-world');
            const sizes = new WeakSet();
            const resize = new ResizeObserver(entries => {
                for (const { target } of entries) {
                    if (sizes.has(target)) sample.resized++;
                    sizes.add(target);
                }
            });
            window.reset = () => {
                window.sample = { resized: 0, added: 0, removed: 0, peak: world.childElementCount,
                    frames: [], batches: [], decoded: [] };
            };
            reset();
            for (const child of world.children) resize.observe(child);
            const observer = new MutationObserver(changes => {
                for (const change of changes) {
                    sample.added += change.addedNodes.length;
                    sample.removed += change.removedNodes.length;
                    for (const child of change.addedNodes) resize.observe(child);
                    for (const child of change.removedNodes) resize.unobserve(child);
                }
                sample.batches.push(performance.now());
                sample.peak = Math.max(sample.peak, world.childElementCount);
            });
            observer.observe(world, { childList: true });
            let gesture = 0;
            document.addEventListener('pointerdown', () => gesture++, true);
            new MutationObserver(() => sample.frames.push([gesture, performance.now()]))
                .observe(world, { attributes: true, attributeFilter: ['style'] });
            const decode = HTMLImageElement.prototype.decode;
            HTMLImageElement.prototype.decode = function () {
                const promise = decode.call(this);
                if (this.src.startsWith('https://asset/')) promise.then(() => sample.decoded.push(performance.now()), () => {});
                return promise;
            };
        });
        async function measure(label, action) {
            await page.evaluate(() => reset());
            requests.length = 0;
            const before = await metrics();
            await action();
            const after = await metrics();
            const { frames, batches, decoded, ...summary } = await page.evaluate(() => sample);
            const gaps = frames.slice(1).flatMap(([gesture, end], i) =>
                gesture === frames[i][0] ? [{ end, dt: end - frames[i][1] }] : []);
            const slow = gaps.filter(g => g.dt > 33);
            const near = stamps => slow.filter(g => stamps.some(t => t > g.end - g.dt - 16 && t <= g.end)).length;
            const durations = gaps.map(g => g.dt).sort((a, b) => a - b);
            const preview = requests.filter(size => size === '512').length;
            const hd = requests.filter(size => size === '1024').length;
            console.log(label, JSON.stringify({ ...summary, preview, hd, layouts: after.LayoutCount - before.LayoutCount,
                styles: after.RecalcStyleCount - before.RecalcStyleCount, taskMs: Math.round((after.TaskDuration - before.TaskDuration) * 1000),
                frames: gaps.length, p95: Math.round(durations[Math.floor(durations.length * .95)]),
                slow: slow.length, batches: batches.length, decoded: decoded.length, nearBatch: near(batches), nearDecode: near(decoded) }));
            return { ...summary, hd };
        }
        const card = id => page.locator('.lattice-poster[aria-label^="Bravais ' + id + '"]').first();
        const sequence = process.env.EXTENDED
            ? ['181', '182', '181', '000', '181', '182', '181', '182', '181', '000']
            : ['181', '182', '181', '000'];
        for (const id of sequence) {
            const summary = await measure('expand-' + id, async () => {
                await card(id).tap();
                await page.waitForTimeout(1500);
                assert.match(await card(id).getAttribute('class'), /is-expanded/);
            });
            if (!process.env.BASELINE) assert.ok(summary.resized < 30);
        }
        const drag = async (direction, diagonal = false) => {
            await page.mouse.move(201, direction > 0 ? 766 : 190);
            await page.mouse.down();
            for (let step = 1; step <= 9; step++) {
                await page.mouse.move(201 + (diagonal ? step * 12 : 0), (direction > 0 ? 766 : 190) - direction * step * 64);
            }
            if (!diagonal) await page.waitForTimeout(125);
            await page.mouse.up();
        };
        for (const [label, direction] of [['cold', 1], ['reverse', -1], ['warm', 1]]) {
            const summary = await measure(label, async () => {
                for (let i = 0; i < 5; i++) await drag(direction);
                await page.waitForTimeout(400);
            });
            if (direction > 0) {
                assert.equal(summary.hd, 0);
                const count = await page.evaluate(() => draws.length);
                await page.waitForTimeout(400);
                assert.equal(await page.evaluate(() => draws.length), count);
            }
        }
        await measure('inertia', async () => { await drag(-1, true); await page.waitForTimeout(1200); });
        assert.equal(await page.evaluate(() => window.queues.length), 1);
        if (process.env.EXTENDED) {
            await page.locator('[data-ponder="player-bar"]:visible').first().dispatchEvent('click');
            await page.locator('.lattice-poster.is-expanded .lattice-lyrics-canvas canvas').waitFor();
            await page.waitForTimeout(1100);
            const active = page.locator('.lattice-poster.is-expanded');
            const seek = async fraction => {
                const bar = await active.locator('.lattice-progress').boundingBox();
                await page.touchscreen.tap(bar.x + fraction * bar.width, bar.y + bar.height / 2);
                await page.waitForFunction(fraction => Math.abs(draws.at(-1)[0] - fraction * 30) < 0.4, fraction);
            };
            await seek(0.35);
            await active.locator('button[aria-label="暂停"]').tap();
            // A paused seek can still have an active spring. Its final frame
            // must arrive, then the renderer must stop until another input.
            const settled = () => page.waitForFunction(() => draws.at(-1)?.[3] === false, null, { timeout: 4000 });
            await settled();
            const paused = await page.evaluate(() => draws.length);
            await page.waitForTimeout(400);
            assert.equal(await page.evaluate(() => draws.length), paused);
            await seek(0.62);
            await page.waitForFunction(() => document.querySelector('.lattice-lyrics .sr-only')?.textContent === '终段');
            await page.evaluate(() => window.dispatchEvent(new CustomEvent('folia:thermal', { detail: 2 })));
            await page.waitForFunction(() => document.querySelector('.lattice-lyrics canvas')?.width === 760);
            await seek(0.1);
            await settled();
            await page.evaluate(() => { draws.length = 0; });
            await active.locator('button[aria-label="播放"]').tap();
            await page.waitForFunction(() => draws.at(-1)?.[0] >= 7.7);
            const [first, pressure] = await page.evaluate(() => [draws[0][0],
                draws.filter(([time, , , moving]) => time >= 5.2 && time < 7.7 && !moving).length]);
            console.log('resume', first, 'pressure', pressure);
            assert.ok(Math.abs(first - 3) < 0.4 && pressure > 0 && pressure <= 77);
            const hidden = await page.evaluate(() => {
                Object.defineProperty(document, 'hidden', { configurable: true, value: true });
                document.dispatchEvent(new Event('visibilitychange'));
                return draws.length;
            });
            await page.waitForTimeout(600);
            assert.equal(await page.evaluate(() => draws.length), hidden);
            await page.evaluate(() => {
                delete document.hidden;
                document.dispatchEvent(new Event('visibilitychange'));
            });
            await page.waitForFunction(count => draws.length > count, hidden);
            await page.waitForFunction(() => document.querySelector('.lattice-lyrics .sr-only')?.textContent === '中段');
            // Interrupt an in-flight expansion, then play two different
            // cards and return. A song change must reuse the native queue.
            await card('181').dispatchEvent('click');
            await page.waitForTimeout(90);
            await card('000').dispatchEvent('click');
            await page.waitForTimeout(1300);
            assert.match(await card('000').getAttribute('class'), /is-expanded/);
            for (const id of ['181', '182', '181', '000']) {
                await card(id).tap();
                await page.waitForTimeout(1000);
                await card(id).locator('button[aria-label="播放"]').tap();
                await card(id).locator('button[aria-label="暂停"]').waitFor();
                await card(id).locator('.lattice-lyrics.is-ready canvas').waitFor();
                assert.equal(await page.locator('.lattice-poster.is-expanded').count(), 1);
            }
        }
        assert.deepEqual(errors, []);
        const queues = await page.evaluate(() => window.queues);
        for (let i = 1; i < queues.length; i++) {
            assert.notDeepEqual(queues[i], queues[i - 1], 'unchanged native queue sent twice');
        }
        console.log('native queues', queues.length);
        await page.close();
    }
} finally {
    await browser.close();
}
