// Run against the non-fixture Sonnet build. WEBKIT=1 uses Playwright WebKit.
import assert from 'node:assert/strict';
import { base, importTracks, mobilePage, startSong } from './mobile-fixture.mjs';
const { chromium, webkit } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const wk = Boolean(process.env.WEBKIT);
const browser = await (wk ? webkit : chromium).launch({ executablePath: wk ? undefined : process.env.BROWSER_PATH });
const screens = [
    [430, 932], [320, 568, 20, 0], [375, 667, 20, 0], [393, 852],
    [507, 768, 24, 20, 16, 0], [768, 1024, 24, 20], [844, 390, 0, 21, 47, 21], [430, 932],
];
const near = (a, b, label) => assert.ok(Math.abs(a - b) <= 1, label + ' ' + a + ' vs ' + b);
const center = r => r.x + r.width / 2;
const bottom = r => r.y + r.height;
try {
    const count = wk ? 24 : 240;
    const { page, errors } = await mobilePage(browser, { player: 'player', dpr: wk ? 1 : 3, count, covers: !wk });
    page.on('pageerror', e => console.error(e.message));
    const wait = (ms = 650) => page.waitForTimeout(ms);
    const escape = async () => { await page.keyboard.press('Escape'); await wait(); };
    const tools = page.getByTestId('grid-list-search-button');
    const locate = tools.locator('[data-grid-locate]');
    const list = tools.getByRole('button', { name: '查看曲目' });
    const capsule = page.locator('[data-ponder="player-bar"]:visible').first();
    const resize = async ([width, height, top = 59, bottom = 34, left = 0, right = 0]) => {
        await page.setViewportSize({ width, height });
        await page.evaluate(insets => {
            for (const [edge, value] of Object.entries(insets)) {
                document.documentElement.style.setProperty('--folia-ios-safe-' + edge, value + 'px', 'important');
            }
        }, { top, bottom, left, right });
        await wait();
    };
    await page.goto(base);
    await resize(screens[0]);
    const panel = await importTracks(page, true);
    await wait(1400);
    await escape();
    near(center(await list.boundingBox()), 394, 'single tool');
    assert.equal(await locate.count(), 0);
    await page.locator('[data-grid-card-quick="save-to-playlist"]').first().dispatchEvent('click');
    await wait();
    await page.locator('[role=dialog] button').filter({ hasText: '我喜欢的音乐' }).first().tap();
    await wait();
    await list.tap();
    await wait();
    await startSong(page, panel);
    await page.getByTestId('player-visual-surface').waitFor();
    await wait(1200);
    await escape();
    const geometry = async (screen, phase) => {
        const [width, height, , , left = 0, right = 0] = screen;
        const bar = await capsule.boundingBox();
        const rect = await panel.boundingBox();
        if (width <= 700) {
            near(center(rect), (width + left - right) / 2, 'list center');
            near(rect.width, Math.min(320, width - left - right - 48), 'list width');
        }
        assert.ok(rect.x >= left && rect.x + rect.width <= width - right + 1);
        assert.equal(await tools.isVisible(), false);
        const area = await panel.locator('[role=list]').boundingBox();
        console.log('list', phase, width, height, rect.x, rect.width, area.height, 'gap', bar.y - bottom(rect));
        assert.ok(area.height >= 60 && bottom(area) <= bottom(rect));
        assert.ok(bar.y - bottom(rect) >= 9);
        if (width === 430) near(bar.y - bottom(rect), 10, 'capsule gap');
    };
    await geometry(screens[0], 'rest');
    await capsule.getByRole('button', { name: '暂停', exact: true }).tap();
    await wait();
    for (const screen of screens) {
        await resize(screen);
        await geometry(screen, 'expanded');
    }
    const rows = panel.locator('[role=list]');
    await rows.evaluate(el => { el.scrollTop = el.scrollHeight; });
    await wait();
    const last = panel.getByText('Bravais ' + String(count - 1).padStart(3, '0'), { exact: true }).first();
    assert.ok(bottom(await last.boundingBox()) < (await capsule.boundingBox()).y);
    await panel.locator('[data-list-locate]').tap();
    await wait(1000);
    await panel.getByText('Bravais 000', { exact: true }).first().waitFor();
    await rows.evaluate(el => { el.scrollTop = el.scrollHeight; });
    await wait();
    const loads = await page.evaluate(() => commands.filter(([cmd]) => cmd === 'load').length);
    await last.tap();
    await page.waitForFunction(n => commands.filter(([cmd]) => cmd === 'load').length > n, loads);
    await page.getByTestId('player-visual-surface').waitFor();
    await wait();
    await escape();
    await panel.waitFor();
    await escape();
    for (const screen of screens) {
        await resize(screen);
        const a = await locate.boundingBox(), b = await list.boundingBox();
        near(center(a), center(b), 'tools');
        near(b.x + b.width, screen[0] - (screen[5] || 0) - 12, 'right edge');
        assert.ok(Math.min(a.height, a.width, b.height, b.width) >= 44 && bottom(a) < b.y);
        assert.ok(bottom(b) <= (await capsule.boundingBox()).y - 9);
    }
    await locate.tap();
    await wait();
    const button = await list.boundingBox();
    const y = button.y + button.height / 2;
    await page.mouse.move(center(button), y);
    await page.mouse.down();
    await page.mouse.move(center(button) - 48, y, { steps: 6 });
    await page.mouse.up();
    const search = page.locator('[data-testid="command-palette-panel"], [data-testid="command-palette-filter"]').first();
    await search.waitFor();
    assert.ok(!await panel.isVisible());
    await escape();
    await search.waitFor({ state: 'hidden' });
    near(center(await list.boundingBox()), center(button), 'slide reset');
    await list.tap();
    await wait();
    await geometry(screens[0], 'reopened');
    await escape();
    await escape();
    const local = page.locator('[data-ios-local-grid]');
    const actions = local.locator('[data-ios-playlist-actions]');
    for (const screen of screens) {
        await resize(screen);
        const filter = await local.locator('[data-folia-home-header] > div > :nth-child(2)').boundingBox();
        const first = await actions.locator('button').first().boundingBox();
        const second = await actions.locator('button').nth(1).boundingBox();
        const slider = await local.locator('[data-grid3d-slider]').boundingBox();
        console.log('local', screen[0], first.width, second.width, slider.height);
        near(first.width, second.width, 'equal actions');
        near(first.y, second.y, 'same line');
        near(second.x - first.x - first.width, 8, 'action gap');
        near(center(filter), center(await actions.boundingBox()), 'filter');
        assert.ok(bottom(filter) <= first.y && first.height >= 44 && slider.height > 0);
        assert.ok(bottom(first) <= slider.y + 1 || second.x + second.width <= slider.x + 1);
    }
    for (const name of ['专辑', '艺术家', '文件夹']) {
        await local.locator('[data-folia-home-header] button[aria-label="' + name + '"]').first().tap();
        await wait(350);
        assert.ok(await actions.isVisible());
    }
    await page.evaluate(() => {
        const plugin = window.Capacitor.Plugins.FoliaLocal;
        const pick = plugin.pickFolder;
        plugin.pickFolder = () => new Promise((_, reject) => {
            window.failScan = () => {
                plugin.pickFolder = pick;
                reject(new Error('fixture scan failure'));
            };
        });
    });
    const refresh = actions.locator('button').nth(1);
    const idle = () => page.waitForFunction(() => {
        const buttons = document.querySelectorAll('[data-ios-local-grid] [data-ios-playlist-actions] button');
        return buttons.length === 2 && [...buttons].every(button => !button.disabled);
    }, null, { timeout: 20000 });
    await refresh.tap();
    await page.waitForFunction(() => !!window.failScan);
    assert.ok(await refresh.isDisabled() && await actions.locator('button').first().isDisabled());
    await page.evaluate(() => failScan());
    await idle();
    await refresh.tap();
    await idle();
    await page.getByTestId('home-tabs-menu-toggle').tap();
    await page.getByRole('button', { name: 'Folia', exact: true }).tap();
    const liked = page.locator('[data-testid="home-folia"] [data-grid3d-index="0"]').first();
    await liked.waitFor();
    await wait();
    await liked.tap();
    await list.waitFor();
    await wait();
    near(center(await list.boundingBox()), 394, 'liked songs tool');
    await list.tap();
    await panel.waitFor();
    await wait();
    assert.match(await panel.innerText(), /Liked Songs|我喜欢的音乐/);
    await geometry(screens[0], 'liked');
    await escape();
    await escape();
    await capsule.dispatchEvent('click');
    await wait();
    const toggle = page.getByTestId('panel-toggle').locator('button');
    await toggle.tap();
    await wait();
    await page.locator('[data-ponder-panel-tab-button="controls"]').first().tap();
    const scroll = page.locator('[data-ios-panel-scroll="controls"]');
    await scroll.waitFor();
    const transparent = scroll.getByLabel('播放页透明背景', { exact: true });
    await transparent.waitFor();
    const label = scroll.getByText('播放页透明背景', { exact: true });
    await label.evaluate(el => { el.textContent = 'Transparent background for the entire playback window'; });
    for (const screen of screens) {
        await resize(screen);
        const rect = await page.getByTestId('unified-panel-surface').boundingBox();
        const body = await scroll.locator(':scope > div').boundingBox();
        console.log('controls', screen[0], body.width, body.x - rect.x, rect.x + rect.width - body.x - body.width);
        near(body.x - rect.x, 12, 'control left');
        near(rect.x + rect.width - body.x - body.width, 12, 'control right');
        assert.ok(await scroll.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
        assert.ok(rect.x >= 0 && rect.x + rect.width <= screen[0] + 1);
    }
    await scroll.getByText('Transparent background for the entire playback window', { exact: true })
        .evaluate(el => { el.textContent = '播放页透明背景'; });
    const original = await transparent.getAttribute('aria-checked');
    await transparent.tap();
    await wait(300);
    assert.equal(await transparent.getAttribute('aria-checked'), String(original !== 'true'));
    await transparent.tap();
    await scroll.getByText('100%', { exact: true }).first().waitFor();
    const volume = scroll.getByRole('slider', { name: '音量' });
    await volume.scrollIntoViewIfNeeded();
    const v = await volume.boundingBox();
    await page.mouse.move(v.x + v.width - 2, v.y + v.height / 2);
    await page.mouse.down();
    await page.mouse.move(center(v), v.y + v.height / 2, { steps: 4 });
    await page.mouse.up();
    await page.waitForFunction(() => window.volume > 0.4 && window.volume < 0.6);
    await page.locator('[data-ponder-panel-tab-button="queue"]').first().tap();
    await page.locator('[data-ios-queue-row]').first().waitFor();
    await toggle.tap();
    await scroll.waitFor({ state: 'detached' });
    assert.deepEqual(errors, []);
} finally {
    await browser.close();
}
