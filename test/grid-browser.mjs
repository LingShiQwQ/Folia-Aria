// Serve the production Sonnet build (VITE_FOLIA_FIXTURE=0) on port 5187.
// The fixture build automatically opens its lyric player during startup.
import assert from 'node:assert/strict';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true });
const base = 'http://127.0.0.1:5187/';
try {
    await checkCollection('diagnostics');
    await checkCollection('grid');
    await checkCollection('bravais');
    await checkCollection('bravais-player');
    await checkCollection('lattice');
    await checkCollection('restore');
    await checkCollection('grid-keys');
    await checkCollection('hot');
    await checkCollection('reject');
    await checkCollection('timeout');
    await checkCollection('retry');
} finally {
    await browser.close();
}

async function checkCollection(suite) {
    const page = await browser.newPage({
        locale: 'zh-CN', viewport: { width: 430, height: 932 }, deviceScaleFactor: 3,
        isMobile: suite !== 'grid-keys', hasTouch: suite !== 'grid-keys',
    });
    const errors = [];
    page.setDefaultTimeout(12000);
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => route.request().url().startsWith(base) ? route.continue() : route.abort());
    await page.addInitScript(suite => {
        localStorage.setItem('library_suite', suite.startsWith('grid') ? 'grid' : 'bravais');
        localStorage.setItem('playback_entry_view', suite === 'bravais-player' ? 'player' : 'lattice');
        window.details = [];
        if (['restore', 'reject', 'timeout', 'retry', 'bravais-player'].includes(suite)) window.foliaHost = 'same-app';
        if (suite === 'bravais-player') {
            window.wallMounted = false;
            new MutationObserver(() => {
                if (document.querySelector('[data-library-stage="bravais"]')) window.wallMounted = true;
            }).observe(document, { childList: true, subtree: true });
        }
        if (suite === 'hot') {
            window.foliaThermalLevel = 2;
            window.dispatchEvent(new CustomEvent('folia:thermal', { detail: window.foliaThermalLevel }));
        }
        localStorage.setItem('library_suite_prompt_seen', 'true');
        localStorage.setItem('folia_last_seen_guide_version', '0.8.2');
        localStorage.setItem('folia_last_seen_ponder_onboarding_version', '0.8.2');
        localStorage.setItem('playback_entry_view_chosen', 'true');
        localStorage.setItem('folia_local_folder_access_checked', 'true');
        localStorage.setItem('last_home_view_tab', 'local');
        localStorage.setItem('open_player_on_launch', 'false');
        const tracks = Array.from({ length: suite === 'bravais-player' ? 13 : 240 }, (_, index) => {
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
            if (this.src.startsWith('folia-cover:') && this.src.includes('size=1024')) window.details.push(this.src);
            return this.src.startsWith('folia-cover:') ? Promise.resolve() : decode.call(this);
        };
        // Distinct local assets exercise thumbnail selection and prefetch.
        // The native scheme itself is unavailable in desktop Chromium.
        const pixel = atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8gIAAMEAQL+h/0iAAAAAElFTkSuQmCC');
        let audio = JSON.parse(sessionStorage.getItem('mockAudio') || '{"state":"idle","generation":0,"sequence":0}');
        window.commands = [];
        window.lateSnapshots = [];
        window.failedReads = 0;
        const FoliaAudio = {
            async start() { return {}; },
            async status() { return {}; },
            async update() {},
            async trace() {},
            async addListener(name, callback) {
                if (name === 'folia-audio-snapshot') window.nativeSnapshot = callback;
                return { remove() {} };
            },
            async getSnapshot() {
                const snapshot = { ...audio, sequence: ++audio.sequence };
                const fault = sessionStorage.snapshotFault;
                if (fault === 'timeout') {
                    return new Promise(resolve => window.lateSnapshots.push(() => resolve(snapshot)));
                }
                // Both the initial visibility sync and session restore query the bridge.
                if (fault === 'reject' || (fault === 'retry' && window.failedReads < 2)) {
                    window.failedReads++;
                    throw new Error('injected snapshot failure');
                }
                return snapshot;
            },
            async setVolume() {},
            async setQueue() {},
            async loadTrack(row) {
                window.commands.push(row);
                if (row.adoptGeneration === undefined) {
                    audio = { ...row, state: 'playing', wantsPlayback: true, rate: 1, duration: 30,
                        generation: audio.generation + 1, sequence: ++audio.sequence };
                    sessionStorage.setItem('mockAudio', JSON.stringify(audio));
                }
                return { ...audio, sequence: ++audio.sequence };
            },
        };
        window.Capacitor = { getPlatform: () => 'ios', Plugins: { FoliaAudio, FoliaLocal: {
            trace: async ({ line }) => {
                if (suite === 'bravais-player') {
                    sessionStorage.logProbe = (sessionStorage.logProbe || '') + line + '\n';
                }
            },
            showDiagnostics: suite === 'diagnostics' ? async () => { window.openedDiagnostics = true; } : undefined,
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

    if (suite === 'diagnostics') {
        await page.locator('[data-bravais-seam-action="settings"]:visible').first().tap();
        await page.getByTestId('settings-nav-toggle').tap();
        await page.getByTestId('settings-nav-drawer').getByText('帮助', { exact: true }).tap();
        const logs = page.getByTestId('help-ios-diagnostics');
        assert.match(await logs.innerText(), /设备日志/);
        await logs.tap();
        await page.waitForFunction(() => window.openedDiagnostics);
        assert.deepEqual(errors, []);
        await page.close();
        console.log('Settings → Help → Device logs reached the native preview');
        return;
    }

    const grid = suite.startsWith('grid');
    if (grid) {
        await page.getByRole('button', { name: '导入文件夹' }).first().click();
    } else {
        await page.locator('[data-bravais-tab="local"]:visible').first().click();
        await page.locator('[data-bravais-seam-action="more"]:visible').first().click();
        await page.locator('[data-bravais-seam-action="home-import-folder"]').first().click();
    }
    const panel = grid ? page.getByTestId('side-panel-list') : page.locator('[data-bravais-list]');
    await panel.waitFor();
    if (suite === 'restore') {
        const list = panel.locator('.custom-scrollbar');
        await list.evaluate(node => { node.scrollTop = 2772; });
        await page.waitForFunction(() => JSON.parse(localStorage.getItem('folia.ios.visit.v1'))?.scroll === 2772);
        await page.reload();
        await panel.waitFor();
        await page.waitForFunction(() => document.querySelector('[data-bravais-list] .custom-scrollbar')?.scrollTop === 2772);
        console.log('Bravais list returned to row offset 2772 after reload');
        await checkRepeatReload(page, false);
    } else if (['lattice', 'reject', 'timeout', 'retry'].includes(suite)) {
        await panel.getByText('Grid 000', { exact: true }).first().tap();
        await page.waitForFunction(() => window.commands.length);
        await page.locator('[data-ponder="player-bar"]:visible').first().dispatchEvent('click');
        if (suite === 'lattice') await checkLattice(page);
        else await checkSnapshotFailure(page, suite);
    } else {
        await page.keyboard.press('Escape');
        await panel.waitFor({ state: 'detached' });
        if (suite === 'grid-keys') {
            await page.locator('[data-grid-canvas] .folia-grid-card-frame').first().waitFor({ state: 'attached' });
            await page.waitForTimeout(1300);
            assert.ok(await page.locator('[data-grid-canvas] [data-grid-card-quick="collect"]').count() > 1,
                'Pointer users can still hover an unfocused card');
            await page.keyboard.press('ArrowDown');
            await page.waitForTimeout(300);
            await page.keyboard.press('Enter');
            await page.waitForFunction(() => window.commands.length);
            assert.equal(await page.evaluate(() => window.commands[0].title), 'Grid 004');
            console.log('Enter selected Grid 004 while the arrow-key animation was running');
        } else if (grid) await checkGridPan(page);
        else await checkBravaisExpansion(page, suite);
    }
    assert.deepEqual(errors, []);
    await page.close();
}

async function checkRepeatReload(page, hasQueue) {
    for (let reload = 2; reload <= 3; reload++) {
        await page.reload();
        await page.waitForFunction(() => location.hash === '#player');
        if (hasQueue) await page.locator('[data-ios-queue-row]').first().waitFor();
        else await page.getByText('播放列表为空', { exact: true }).waitFor();
        await page.waitForTimeout(500);
        assert.equal(await page.locator('.lattice-poster, .bravais-tile, [data-testid="player-visual-surface"] canvas').count(), 0);
        assert.match(await page.locator('[data-ios-recovery-panel]').evaluate(node => getComputedStyle(node).backgroundImage), /gradient/);
    }
    if (hasQueue) {
        const toggle = page.getByTestId('panel-toggle').locator('button');
        await toggle.tap();
        await checkQueueBackdrop(page);
        assert.deepEqual(await page.evaluate(() => window.commands.map(row => row.adoptGeneration)), [1]);
    }
    console.log(`Repeat reloads kept both walls unmounted (queue populated: ${hasQueue})`);
}

async function checkQueueBackdrop(page) {
    const canvas = page.getByTestId('player-visual-surface').locator('canvas').first();
    await canvas.waitFor({ state: 'visible' });
    const original = await canvas.elementHandle();
    await page.getByTestId('panel-toggle').locator('button').tap();
    await page.locator('[data-ponder-panel-tab-button="queue"]').first().tap();
    await page.locator('[data-ios-queue-row]').first().waitFor();
    assert.equal(await page.locator('[data-ios-recovery-panel]').count(), 0);
    assert.ok(await original.evaluate(node => node.isConnected && node.clientWidth > 0 && node.clientHeight > 0));
    await original.dispose();
}

async function checkSnapshotFailure(page, fault) {
    await page.locator('.lattice-poster.is-expanded').first().waitFor();
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('folia.ios.visit.v1'))?.view === 'lattice');
    await page.evaluate(value => { sessionStorage.snapshotFault = value; }, fault);
    await page.reload();
    if (fault === 'retry') {
        await page.locator('.lattice-poster.is-expanded').first().waitFor();
        assert.equal(await page.evaluate(() => window.failedReads), 2);
        assert.deepEqual(await page.evaluate(() => window.commands.map(row => row.adoptGeneration)), [1]);
    } else {
        await page.waitForFunction(() => location.hash === '#player', null, { timeout: 4500 });
        if (fault === 'timeout') {
            assert.ok(await page.evaluate(() => window.lateSnapshots.length >= 2));
            await page.evaluate(() => {
                const next = { ...JSON.parse(sessionStorage.mockAudio), title: 'Grid 001',
                    trackId: 'song-1', ref: 'shared/test/Grid 001.wav', generation: 2, sequence: 100 };
                sessionStorage.mockAudio = JSON.stringify(next);
                window.nativeSnapshot(next);
                window.lateSnapshots.forEach(resolve => resolve());
            });
        } else {
            assert.ok(await page.evaluate(() => window.failedReads >= 2));
        }
        await page.waitForTimeout(400);
        assert.deepEqual(await page.evaluate(() => window.commands), []);
    }
    assert.equal(await page.evaluate(() => JSON.parse(sessionStorage.mockAudio).generation), fault === 'timeout' ? 2 : 1);
    console.log(`Native playback generation survived snapshot ${fault}`);
}

async function checkGridPan(page) {
    const canvas = page.locator('[data-grid-canvas]');
    await canvas.locator('.folia-grid-card-frame').first().waitFor({ state: 'attached' });
    await page.waitForFunction(() => document.querySelector('[data-grid-canvas] img[src^="folia-cover:"]'));
    await page.waitForFunction(() => !document.querySelector('[data-testid="player-visual-surface"] canvas'));
    await page.waitForTimeout(1100);
    assert.equal(await canvas.locator('[data-ios-flip]').count(), 0);
    const quick = canvas.locator('[data-grid-card-quick="collect"]');
    assert.equal(await quick.count(), 1);
    const focusedId = () => quick.evaluate(button =>
        button.closest('.folia-grid-card-frame').getAttribute('data-folia-grid-item-id'));
    const initialId = await focusedId();
    assert.ok(initialId);
    const shadow = () => canvas.locator('.theme-polaroid-card:visible').first()
        .evaluate(card => getComputedStyle(card).boxShadow);
    const restingShadow = await shadow();
    const previews = canvas.locator('.folia-grid-card-frame[style*="display: none"] img[src^="folia-cover:"]');
    assert.ok(await previews.count() > 0);
    assert.ok(await previews.evaluateAll(images => images.every(img => img.loading === 'eager'
        && new URL(img.src).searchParams.get('size') === '512')));
    assert.deepEqual(await canvas.locator('.folia-grid-card-frame').first().evaluate(frame => [
        getComputedStyle(frame).perspective, getComputedStyle(frame.firstElementChild).willChange,
        getComputedStyle(frame.firstElementChild).transformStyle,
    ]), ['none', 'auto', 'flat']);
    await canvas.evaluate(el => {
        window.gridPeak = el.childElementCount;
        window.gridBatches = 0;
        window.gridMeasures = 0;
        const measure = el.getBoundingClientRect;
        el.getBoundingClientRect = function () {
            window.gridMeasures++;
            return measure.call(this);
        };
        new MutationObserver(() => {
            window.gridBatches++;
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
        if (swipe === 0) {
            assert.equal(await page.locator('[data-ios-grid-moving] [data-grid-canvas]').count(), 1);
            assert.notEqual(await shadow(), restingShadow);
        }
        await touch('touchEnd');
    }
    const [peak, batches, measures] = await page.evaluate(() =>
        [window.gridPeak, window.gridBatches, window.gridMeasures]);
    assert.ok(peak <= 40, `430×932 grid mounted ${peak} cards during pan`);
    assert.ok(batches > 1);
    assert.ok(measures < batches, `Canvas measured ${measures} times for ${batches} card updates`);
    assert.ok(await canvas.evaluate(el => new DOMMatrix(getComputedStyle(el).transform).m42 < -500));
    assert.ok(await canvas.locator('.folia-grid-card-frame:visible').count() > 0);
    assert.deepEqual(await page.evaluate(() => window.coverFetches), []);
    await page.waitForFunction(() => JSON.parse(sessionStorage.getItem('folia.ios.visit.v1'))?.grid?.dragY < -500);
    const savedId = await page.evaluate(() =>
        JSON.parse(sessionStorage.getItem('folia.ios.visit.v1')).grid.focusedEntryKey);
    assert.notEqual(savedId, initialId);
    assert.equal(await focusedId(), savedId);
    assert.equal(await page.locator('[data-ios-grid-moving]').count(), 0);
    assert.equal(await shadow(), restingShadow);
    await page.evaluate(() => window.dispatchEvent(new Event('folia:memory')));
    await page.waitForFunction(() => {
        const images = document.querySelectorAll('[data-grid-canvas] img[src^="folia-cover:"]');
        // A 430×932 viewport fits at most five columns by seven rows without retained cards.
        return images.length > 0 && [...images].every(image => image.loading === 'lazy')
            && document.querySelectorAll('.folia-grid-card-frame').length <= 35;
    });
    await page.reload();
    await canvas.waitFor();
    await page.waitForFunction(() => {
        const node = document.querySelector('[data-grid-canvas]');
        return node && new DOMMatrix(getComputedStyle(node).transform).m42 < -350;
    });
    assert.equal(await page.getByTestId('side-panel-list').count(), 0);
    await page.keyboard.press('Tab');
    await page.waitForFunction(() =>
        document.querySelectorAll('[data-grid-canvas] [data-grid-card-quick="collect"]').length > 1);
    await page.evaluate(() => history.back());
    await canvas.waitFor({ state: 'detached' });
    await page.locator('[data-testid="player-visual-surface"] canvas').first().waitFor({ state: 'attached' });
    console.log(`Three grid swipes with 240 tracks peaked at ${peak} cards, ${measures} canvas reads for ${batches} updates`);
}

async function checkBravaisExpansion(page, suite) {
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
    if (suite === 'hot') {
        await page.waitForTimeout(650);
        assert.deepEqual(await page.evaluate(() => window.details), []);
        assert.equal(await page.locator('[data-bravais-expanded]').count(), 1);
        console.log('Early thermal state suppressed detail decodes on expansion');
        return;
    }
    await page.locator('[data-bravais-expanded] .bravais-tile-face[style*="size=1024"]').waitFor();
    assert.equal(await page.evaluate(() => performance.timeOrigin), origin);
    const resizes = await page.evaluate(() => window.tileResizes);
    assert.ok(resizes > 0 && resizes <= 2, `expanded card laid out ${resizes} times`);
    if (suite === 'bravais-player') {
        const collection = await page.evaluate(() => location.hash);
        await page.locator('[data-bravais-expanded] [data-bravais-action="play"]').tap();
        await page.waitForFunction(() => location.hash === '#player');
        assert.equal(await page.locator('.bravais-tile').count(), 0);
        await checkQueueBackdrop(page);
        assert.equal(await page.evaluate(() => performance.timeOrigin), origin);
        assert.equal(await page.evaluate(() => window.commands.length), 1);
        assert.deepEqual(await page.evaluate(() => window.coverFetches), []);
        await page.reload();
        await page.waitForFunction(() => location.hash === '#player' && history.state?.appHistoryIndex === 1);
        await page.waitForFunction(() => window.commands.length);
        assert.deepEqual(await page.evaluate(() => window.commands.map(row => row.adoptGeneration)), [1]);
        assert.equal(await page.evaluate(() => window.wallMounted), false);
        const log = await page.evaluate(() => sessionStorage.logProbe);
        assert.match(log, /bravais:play click=1[\s\S]*playback:load click=1[\s\S]*app:panel tab=queue recovery=false visible=true[\s\S]*document:start[\s\S]*playback:adopt/);
        assert.equal(new Set([...log.matchAll(/page=(\d+) document:start/g)].map(match => match[1])).size, 2);
        await page.goBack();
        await page.waitForFunction(hash => location.hash === hash, collection);
        await page.locator('[data-bravais-kind="track"]').first().waitFor({ state: 'attached' });
        console.log('Bravais card entered player, kept the queue backdrop and restored Back without loading a hidden wall');
        return;
    }
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('folia:thermal', { detail: 2 })));
    await page.waitForFunction(() => !document.querySelector('.bravais-tile-face[style*="size=1024"]'));
    assert.equal(await page.locator('[data-bravais-expanded]').count(), 1);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('[data-bravais-expanded], [data-bravais-reflowing]'));
    assert.equal(await page.locator('.bravais-tile-face[style*="size=1024"]').count(), 0);
    console.log(`Bravais expansion completed with ${resizes} size notifications`);
}

async function checkLattice(page) {
    const expanded = page.locator('.lattice-poster.is-expanded[style*="size=1024"]');
    await expanded.waitFor();
    assert.equal(await page.locator('.lattice-poster:not(.is-expanded)[style*="size=1024"]').count(), 0);
    const cdp = await page.context().newCDPSession(page);
    const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', {
        type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }],
    });
    await page.evaluate(() => { window.details = []; });
    for (let i = 0; i < 5; i++) {
        const x = 48 + 80 * i;
        await touch('touchStart', x, 750);
        await page.waitForTimeout(35);
        for (let j = 1; j <= 9; j++) {
            await touch('touchMove', x, 750 - 37 * j);
            await page.waitForTimeout(17);
        }
        await touch('touchEnd', x, 0);
        await page.waitForTimeout(400);
    }
    await page.waitForTimeout(750);
    assert.deepEqual(await page.evaluate(() => window.details), []);
    assert.equal(await expanded.count(), 0);
    const before = await page.evaluate(() => JSON.parse(sessionStorage.getItem('folia.ios.visit.v1')));
    assert.equal(before.view, 'lattice');
    assert.ok(before.camera);
    await page.reload();
    await page.locator('.lattice-poster[data-instance-id]').first().waitFor();
    await page.waitForTimeout(1200);
    const after = await page.evaluate(() => JSON.parse(sessionStorage.getItem('folia.ios.visit.v1')));
    assert.ok(Math.abs(before.camera.y - after.camera.y) < 2);
    assert.deepEqual(await page.evaluate(() => window.commands.map(row => row.adoptGeneration)), [1]);
    await checkRepeatReload(page, true);
    console.log('Lattice swipes issued no detail decodes. Reload restored the camera and adopted playback. Repeat reload opened the queue.');
}
