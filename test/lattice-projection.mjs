// Sample the first resize in WebKit. End-state screenshots miss a frame
// where an uninitialized Motion variable invalidates the entire transform.
import assert from 'node:assert/strict';
import { base, importTracks, mobilePage, startSong } from './mobile-fixture.mjs';

const { chromium, webkit } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const wk = Boolean(process.env.WEBKIT);
const browser = await (wk ? webkit : chromium).launch({ executablePath: wk ? undefined : process.env.BROWSER_PATH });
try {
    const { page, errors } = await mobilePage(browser, { suite: 'bravais', dpr: 1, covers: !wk });
    page.setDefaultTimeout(45000);
    await page.goto(base);
    await startSong(page, await importTracks(page, false));
    await page.waitForTimeout(2500);
    if (!page.url().endsWith('#lattice')) {
        await page.locator('[data-ponder="player-bar"]:visible').first().dispatchEvent('click');
    }
    const card = page.locator('.lattice-poster[aria-label^="Bravais 181"]').first();
    await card.waitFor();
    await page.waitForTimeout(1200);
    await card.evaluate(el => {
        window.samples = [];
        const record = () => {
            if (!el.isConnected) return;
            if (el.hasAttribute('data-ios-project')) {
                const style = getComputedStyle(el);
                window.samples.push(['--poster-w', '--poster-h', '--target-w', '--target-h']
                    .map(key => Number(style.getPropertyValue(key))));
            }
            window.probe = requestAnimationFrame(record);
        };
        record();
    });
    await card.tap();
    await page.waitForTimeout(1600);
    const samples = await page.evaluate(() => {
        cancelAnimationFrame(window.probe);
        return window.samples;
    });
    assert.ok(samples.length > 1);
    assert.ok(samples.every(frame => frame.every(n => Number.isFinite(n) && n > 0)), 'invalid projection size');
    const [w, h, width, height] = samples.at(-1);
    assert.ok(Math.abs(w - width) < 1 && Math.abs(h - height) < 1);
    assert.match(await card.getAttribute('class'), /is-expanded/);
    assert.deepEqual(errors, []);
    console.log(wk ? 'WebKit' : 'Edge', samples.length, 'valid frames, final size', width, height);
} finally {
    await browser.close();
}
