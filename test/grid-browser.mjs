// Serve the production Sonnet build (VITE_FOLIA_FIXTURE=0) on port 5187.
// The fixture build automatically opens its lyric player during startup.
import assert from 'node:assert/strict';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true });
const base = 'http://127.0.0.1:5187/';
try {
    await checkCollection('grid');
    await checkCollection('bravais');
} finally {
    await browser.close();
}

async function checkCollection(suite) {
    const page = await browser.newPage({
        locale: 'zh-CN', viewport: { width: 430, height: 932 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true,
    });
    const errors = [];
    page.setDefaultTimeout(12000);
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => route.request().url().startsWith(base) ? route.continue() : route.abort());
    await page.addInitScript(suite => {
        localStorage.setItem('library_suite', suite);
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
        window.coverFetches = [];
        const fetch = window.fetch;
        window.fetch = (input, init) => {
            if (String(input).startsWith('folia-cover:')) window.coverFetches.push(String(input));
            return fetch(input, init);
        };
        // Let the expanded card complete its async upgrade without a WKURLSchemeHandler.
        const decode = HTMLImageElement.prototype.decode;
        HTMLImageElement.prototype.decode = function () {
            return this.src.startsWith('folia-cover:') ? Promise.resolve() : decode.call(this);
        };
        // Distinct local assets exercise thumbnail selection and prefetch.
        // The native scheme itself is unavailable in desktop Chromium.
        const pixel = atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8gIAAMEAQL+h/0iAAAAAElFTkSuQmCC');
        window.Capacitor = { getPlatform: () => 'ios', Plugins: { FoliaLocal: {
            trace: async () => {},
            readTags: async ({ ref }) => ({
                coverStatus: 'present', coverMime: 'image/png', coverBase64: btoa(pixel + ref),
            }),
            coverAsset: async ({ data }) => ({ exists: true, size: data ? atob(data).length : 0 }),
            pickFolder: async () => ({
                root: 'Test', scanned: tracks.length, indexed: tracks.length, directories: 1, truncated: false, tracks, failures: [],
            }),
        } } };
    }, suite);
    await page.goto(base);

    const grid = suite === 'grid';
    if (grid) {
        await page.getByRole('button', { name: '导入文件夹' }).first().click();
    } else {
        await page.locator('[data-bravais-tab="local"]:visible').first().click();
        await page.locator('[data-bravais-seam-action="more"]:visible').first().click();
        await page.locator('[data-bravais-seam-action="home-import-folder"]').first().click();
    }
    const panel = grid ? page.getByTestId('side-panel-list') : page.locator('[data-bravais-list]');
    await panel.waitFor();
    await page.keyboard.press('Escape');
    await panel.waitFor({ state: 'detached' });
    if (grid) await checkGridPan(page);
    else await checkBravaisExpansion(page);
    assert.deepEqual(errors, []);
    await page.close();
}

async function checkGridPan(page) {
    const canvas = page.locator('[data-grid-canvas]');
    await canvas.locator('.folia-grid-card-frame').first().waitFor({ state: 'attached' });
    await page.waitForFunction(() => document.querySelector('[data-grid-canvas] img[src^="folia-cover:"]'));
    await page.waitForFunction(() => !document.querySelector('[data-testid="player-visual-surface"] canvas'));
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
    assert.deepEqual(await page.evaluate(() => window.coverFetches), []);
    await page.evaluate(() => history.back());
    await canvas.waitFor({ state: 'detached' });
    await page.locator('[data-testid="player-visual-surface"] canvas').first().waitFor({ state: 'attached' });
    console.log(`Three grid swipes with 240 tracks peaked at ${peak} mounted cards`);
}

async function checkBravaisExpansion(page) {
    const origin = await page.evaluate(() => performance.timeOrigin);
    await page.waitForFunction(() => !document.querySelector('[data-bravais-settling]')
        && document.querySelector('.bravais-tile-face[style*="folia-cover:"]'));
    const point = await page.evaluate(() => {
        for (const tile of document.querySelectorAll('[data-bravais-kind="track"]')) {
            const box = tile.getBoundingClientRect();
            const x = box.left + box.width / 2;
            const y = box.top + box.height / 2;
            if (x < 32 || x > innerWidth - 32 || y < 120 || y > innerHeight - 120) continue;
            if (!tile.contains(document.elementFromPoint(x, y))) continue;
            window.tileResizes = 0;
            new ResizeObserver(() => window.tileResizes++).observe(tile);
            return { x, y };
        }
    });
    assert.ok(point);
    await page.touchscreen.tap(point.x, point.y);
    await page.locator('[data-bravais-expanded] [data-bravais-action="play"]').waitFor();
    await page.waitForFunction(() => !document.querySelector('[data-bravais-reflowing]'));
    await page.locator('[data-bravais-expanded] .bravais-tile-face[style*="size=1024"]').waitFor();
    assert.equal(await page.evaluate(() => performance.timeOrigin), origin);
    const resizes = await page.evaluate(() => window.tileResizes);
    assert.ok(resizes > 0 && resizes <= 2, `expanded card laid out ${resizes} times`);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('[data-bravais-expanded], [data-bravais-reflowing]'));
    assert.equal(await page.locator('.bravais-tile-face[style*="size=1024"]').count(), 0);
    console.log(`Bravais expansion completed with ${resizes} size notifications`);
}
