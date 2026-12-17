// Run against the Sonnet build (VITE_FOLIA_FIXTURE=0) served on port 5187.
import assert from 'node:assert/strict';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true });
const base = 'http://127.0.0.1:5187/';
try {
    const page = await browser.newPage({
        locale: 'zh-CN', viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true,
    });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.setDefaultTimeout(10000);
    await page.route('**/*', route => route.request().url().startsWith(base) ? route.continue() : route.abort());
    await page.addInitScript(() => {
        Object.assign(localStorage, {
            library_suite: 'bravais', library_suite_prompt_seen: 'true', playback_entry_view_chosen: 'true',
            playback_entry_view: 'player', open_player_on_launch: 'false', folia_local_folder_access_checked: 'true',
            folia_last_seen_guide_version: '0.8.2', folia_last_seen_ponder_onboarding_version: '0.8.2',
        });
        const tracks = Array.from({ length: 25 }, (_, index) => {
            const title = 'Track ' + String(index).padStart(2, '0');
            const fileName = title + '.wav';
            return {
                id: 'song-' + index, title, fileName, ref: 'shared/test/' + fileName, relativePath: fileName,
                rootName: 'Test', mimeType: 'audio/wav', fileSize: 1, duration: 30000, addedAt: 1,
            };
        });
        let state = { generation: 0, sequence: 0, state: 'idle' };
        window.loads = [];
        window.queueTitles = [];
        window.Capacitor = { getPlatform: () => 'ios', Plugins: {
            FoliaLocal: {
                trace: async () => {},
                pickFolder: async () => ({
                    root: 'Test', scanned: tracks.length, indexed: tracks.length, directories: 1,
                    truncated: false, tracks, failures: [],
                }),
            },
            FoliaAudio: {
                addListener: async () => ({ remove() {} }),
                getSnapshot: async () => ({ ...state, sequence: ++state.sequence }),
                setVolume: async () => {},
                setQueue: async ({ tracks }) => { window.queueTitles = tracks.map(track => track.title); },
                loadTrack: async row => {
                    window.loads.push(row.title);
                    state = {
                        ...row, state: 'playing', wantsPlayback: true, rate: 1, duration: 30,
                        generation: state.generation + 1, sequence: state.sequence + 1,
                    };
                    return { ...state };
                },
            },
        } };
    });
    await page.goto(base);
    await page.locator('[data-bravais-tab="local"]:visible').first().click();
    await page.locator('[data-bravais-seam-action="more"]:visible').first().click();
    await page.locator('[data-bravais-seam-action="home-import-folder"]').first().click();
    await page.locator('[data-bravais-list-row]').filter({ hasText: 'Track 00' }).first().tap();
    await page.waitForFunction(() => window.queueTitles.length === 25);
    await page.locator('[data-ponder="player-bar"]:visible').first().dispatchEvent('click');
    await page.waitForFunction(() => location.hash === '#player');
    await page.getByTestId('panel-toggle').locator('button').tap();
    await page.locator('[data-ponder-panel-tab-button="queue"]').first().tap();
    const rows = page.locator('[data-ios-queue-row]');
    const open = page.locator('[data-ios-queue-row="open"]');
    const row = title => rows.filter({ hasText: title });
    const cdp = await page.context().newCDPSession(page);
    const swipe = async (target, dx, dy = 0, end = 'touchEnd') => {
        await target.waitFor();
        const box = await target.boundingBox();
        const touch = (type, fraction) => cdp.send('Input.dispatchTouchEvent', {
            type, touchPoints: fraction == null ? [] : [{
                x: box.x + box.width * (dx > 0 ? 0.3 : 0.75) + dx * fraction,
                y: box.y + box.height / 2 + dy * fraction,
            }],
        });
        await touch('touchStart', 0);
        for (let i = 1; i <= 7; i++) await touch('touchMove', i / 7);
        await touch(end);
    };

    // Let the panel finish sliding into place before computing absolute coordinates.
    await row('Track 03').waitFor();
    await page.waitForTimeout(500);
    await swipe(row('Track 03'), -20);
    assert.equal(await open.count(), 0);
    await swipe(row('Track 03'), -110, 0, 'touchCancel');
    assert.equal(await open.count(), 0);
    await swipe(row('Track 03'), -110);
    await open.waitFor();
    assert.equal(await open.getByRole('button').count(), 3);
    await swipe(row('Track 04'), -95);
    assert.equal(await open.count(), 1);
    assert.match(await open.innerText(), /Track 04/);
    await swipe(open, 80);
    assert.equal(await open.count(), 0);
    await swipe(row('Track 02'), -95);
    await open.tap({ position: { x: 40, y: 24 } });
    await open.waitFor({ state: 'detached' });

    const act = async (title, name) => {
        await swipe(row(title), -100);
        // Tap as soon as the strip has opened, without auto-scrolling the list.
        await page.waitForFunction(() => document.querySelector(
            '[data-ios-queue-row="open"] [data-ios-queue-actions]',
        )?.clientWidth === 132);
        const box = await open.getByRole('button', { name }).boundingBox();
        assert.ok(box.width >= 44 && box.height >= 44);
        await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
        await open.waitFor({ state: 'detached' });
    };
    await act('Track 04', '下一首播放');
    await page.waitForFunction(() => window.queueTitles[1] === 'Track 04');
    await act('Track 04', '移到队尾');
    await page.waitForFunction(() => window.queueTitles.at(-1) === 'Track 04');
    await act('Track 03', '从队列中删除');
    await page.waitForFunction(() => window.queueTitles.length === 24 && !window.queueTitles.includes('Track 03'));
    assert.deepEqual(await page.evaluate(() => window.loads), ['Track 00']);
    await row('Track 02').tap();
    await page.waitForFunction(() => window.loads.at(-1) === 'Track 02');
    // The panel automatically scrolls to the row above the current song.
    await page.waitForFunction(() => document.querySelector('[data-ios-queue-row]').parentElement.scrollTop === 48);
    await swipe(row('Track 05'), -110);
    await open.waitFor();
    await swipe(open, -10, -140);
    await page.waitForFunction(() => document.querySelector('[data-ios-queue-row]').parentElement.scrollTop > 80);
    assert.equal(await open.count(), 0);
    assert.deepEqual(await page.evaluate(() => window.loads), ['Track 00', 'Track 02']);
    assert.deepEqual(errors, []);
    console.log('Queue swipe, cancel, close, play next, move to end, remove, tap and vertical scroll passed');
} finally {
    await browser.close();
}
