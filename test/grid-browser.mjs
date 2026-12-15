// Serve the production Sonnet build (VITE_FOLIA_FIXTURE=0) on port 5187.
// The fixture build automatically opens its lyric player during startup.
import assert from 'node:assert/strict';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true });
const base = 'http://127.0.0.1:5187/';
try {
    const page = await browser.newPage({
        locale: 'zh-CN', viewport: { width: 430, height: 932 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true,
    });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => route.request().url().startsWith(base) ? route.continue() : route.abort());
    await page.addInitScript(() => {
        localStorage.setItem('library_suite', 'grid');
        localStorage.setItem('library_suite_prompt_seen', 'true');
        localStorage.setItem('folia_last_seen_guide_version', '0.8.2');
        localStorage.setItem('folia_last_seen_ponder_onboarding_version', '0.8.2');
        localStorage.setItem('playback_entry_view_chosen', 'true');
        localStorage.setItem('folia_local_folder_access_checked', 'true');
        localStorage.setItem('last_home_view_tab', 'local');
        localStorage.setItem('open_player_on_launch', 'false');
        const tracks = Array.from({ length: 240 }, (_, index) => {
            const title = 'Grid ' + String(index).padStart(3, '0');
            const fileName = title + '.wav';
            return {
                id: 'song-' + index, fileName, ref: 'shared/test/' + fileName,
                rootName: 'Test', relativePath: fileName, title, mimeType: 'audio/wav',
                fileSize: 1, duration: 30000, addedAt: 1,
            };
        });
        window.Capacitor = { getPlatform: () => 'ios', Plugins: { FoliaLocal: {
            trace: async () => {},
            readTags: async () => ({}),
            pickFolder: async () => ({
                root: 'Test', scanned: tracks.length, indexed: tracks.length, directories: 1, truncated: false, tracks, failures: [],
            }),
        } } };
    });
    await page.goto(base);

    await page.getByRole('button', { name: '导入文件夹' }).first().click();
    const panel = page.getByTestId('side-panel-list');
    await panel.waitFor();
    await page.keyboard.press('Escape');
    await panel.waitFor({ state: 'detached' });
    const canvas = page.locator('[data-grid-canvas]');
    await canvas.locator('.folia-grid-card-frame').first().waitFor({ state: 'attached' });
    await canvas.evaluate(el => {
        window.gridPeak = el.childElementCount;
        new MutationObserver(() => {
            window.gridPeak = Math.max(window.gridPeak, el.childElementCount);
        }).observe(el, { childList: true });
    });
    const cdp = await page.context().newCDPSession(page);
    const touch = (type, y) => cdp.send('Input.dispatchTouchEvent', {
        type, touchPoints: type === 'touchEnd' ? [] : [{ x: 200, y }],
    });
    for (let swipe = 0; swipe < 3; swipe++) {
        await touch('touchStart', 720);
        for (let y = 690; y >= 150; y -= 30) await touch('touchMove', y);
        await touch('touchEnd');
    }
    const peak = await page.evaluate(() => window.gridPeak);
    assert.ok(peak <= 40, `430×932 grid mounted ${peak} cards during pan`);
    assert.ok(await canvas.evaluate(el => new DOMMatrix(getComputedStyle(el).transform).m42 < -500));
    assert.ok(await canvas.locator('.folia-grid-card-frame:visible').count() > 0);
    assert.deepEqual(errors, []);
    console.log(`Three grid swipes with 240 tracks peaked at ${peak} mounted cards`);
} finally {
    await browser.close();
}
