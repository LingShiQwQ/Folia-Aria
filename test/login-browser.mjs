// The only allowed remote origins in this test are intercepted .invalid
// endpoints. Set MOCK_LOGIN=qq,kugou on a candidate built with those roots.
import assert from 'node:assert/strict';
import { base, mobilePage } from './mobile-fixture.mjs';
const { chromium, webkit } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const wk = Boolean(process.env.WEBKIT);
const browser = await (wk ? webkit : chromium).launch({ executablePath: wk ? undefined : process.env.BROWSER_PATH });
const configured = (process.env.MOCK_LOGIN || '').split(',').filter(Boolean);
const mockKey = 'fixture-qr-only';
const mockSession = 'fixture-session-only';
const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8gIAAMEAQL+h/0iAAAAAElFTkSuQmCC';
try {
    for (const id of configured.length ? configured : ['none']) {
        const { page, errors } = await mobilePage(browser, { count: 2, dpr: 1 });
        const paths = [], leaks = [];
        let state = 'waiting';
        page.on('console', message => {
            if ([mockKey, mockSession].some(value => message.text().includes(value))) leaks.push(message.type());
        });
        await page.route(/^https:\/\/(qq|kugou)\.test\.invalid\//, async route => {
            const req = route.request();
            const { hostname, pathname } = new URL(req.url());
            const qq = hostname.startsWith('qq.');
            const name = hostname.split('.')[0];
            const headers = { 'Access-Control-Allow-Origin': new URL(base).origin, 'Access-Control-Allow-Credentials': 'true',
                'Access-Control-Allow-Headers': 'Content-Type, X-QQ-Session', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' };
            if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
            paths.push(name + pathname);
            if (pathname.startsWith('/youth/')) leaks.push('unexpected membership action');
            if (qq && req.url().includes(mockSession)) leaks.push('session in URL');
            if (qq && pathname === '/login/status' && req.headers()['x-qq-session'] !== mockSession) {
                leaks.push('missing session header');
            }
            const profile = { id: '92', userid: '92', nickname: 'Fixture listener' };
            const list = [{ id: '73', name: 'Fixture playlist', listname: 'Fixture playlist', global_collection_id: '73', count: 2 }];
            const responses = {
                '/login/channels': { data: { channels: ['qqmusic'] } },
                '/login/qr/key': { data: { unikey: mockKey, key: mockKey } },
                '/login/qr/create': { data: { qrimg: image } },
                '/login/qr/check': state === 'confirmed'
                    ? qq ? { code: 803, cookie: 'qqmusic_session=' + mockSession }
                        : { data: { status: 4, userid: '92', token: mockSession } }
                    : qq ? { code: state === 'waiting' ? 801 : state === 'scanned' ? 802 : 800 }
                        : { data: { status: state === 'waiting' ? 1 : state === 'scanned' ? 2 : 0 } },
                '/login/status': { data: { profile } },
                '/user/detail': { data: profile },
                '/user/playlist': { playlist: list, data: { list, total: 1 }, total: 1 },
                '/user/liked-songs': { songs: [], total: 0 },
            };
            await route.fulfill({ headers, json: responses[pathname] ?? { data: {} } });
        });
        const open = async () => {
            await page.getByTestId('online-provider-switcher').locator('button').first().tap();
            await page.locator('#login-row-qq').waitFor();
            await page.waitForTimeout(600);
        };
        try {
            if (id === 'none') await page.addInitScript(() => { localStorage.last_home_view_tab = 'folia'; });
            await page.goto(base);
            if (id === 'none') await page.getByTestId('home-folia').waitFor();
            await open();
            for (const source of ['qq', 'kugou']) {
                const row = page.locator('#login-row-' + source);
                const enabled = configured.includes(source);
                assert.equal(await row.getAttribute('aria-disabled'), enabled ? null : 'true');
                if (!enabled) {
                    assert.match(await row.innerText(), /未配置/);
                    const box = await row.boundingBox();
                    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
                    assert.equal(await row.getAttribute('aria-selected'), 'false');
                } else {
                    assert.match(await row.getAttribute('data-ios-capabilities'), /auth profile playlists/);
                }
            }
            if (id === 'none') {
                await page.getByText('此版本暂未配置登录服务，仍可使用本地曲库', { exact: true }).waitFor();
                await page.getByRole('button', { name: '打开本地曲库' }).tap();
                await page.locator('#login-row-qq').waitFor({ state: 'detached' });
                await page.getByRole('button', { name: '导入文件夹' }).first().waitFor();
                assert.deepEqual(paths, []);
            } else {
                const row = page.locator('#login-row-' + id);
                await row.tap();
                const until = async path => {
                    for (let i = 0; i < 80 && !paths.includes(id + path); i++) await page.waitForTimeout(125);
                    assert.ok(paths.includes(id + path), id + path);
                };
                await until('/login/qr/create');
                await until('/login/qr/check');
                await page.keyboard.press('Escape');
                await row.waitFor({ state: 'detached' });
                const count = paths.filter(path => path.endsWith('/check')).length;
                await page.waitForTimeout(2600);
                assert.equal(paths.filter(path => path.endsWith('/check')).length, count);
                paths.length = 0;
                state = 'expired';
                await open();
                await row.tap();
                await page.getByText('二维码已过期', { exact: true }).first().waitFor();
                await page.keyboard.press('Escape');
                await row.waitFor({ state: 'detached' });
                paths.length = 0;
                state = 'scanned';
                await open();
                await row.tap();
                await until('/login/qr/create');
                await until('/login/qr/check');
                await page.waitForTimeout(300);
                state = 'confirmed';
                await until('/user/playlist');
                await row.waitFor({ state: 'detached' });
                const cached = await page.evaluate(async id => {
                    const db = await new Promise(resolve => {
                        const req = indexedDB.open('KineticPlayerDB');
                        req.onsuccess = () => resolve(req.result);
                    });
                    const values = await Promise.all(['api_cache', 'user_cache'].map(table => new Promise(resolve => {
                        const req = db.transaction(table).objectStore(table).get('online_provider_' + id + '_user_home_snapshot');
                        req.onsuccess = () => resolve(req.result?.data);
                    })));
                    db.close();
                    const snapshot = values.find(Boolean);
                    return [snapshot?.user.nickname, snapshot?.collections.some(item => item.name === 'Fixture playlist')];
                }, id);
                assert.deepEqual(cached, ['Fixture listener', true]);
                assert.deepEqual(leaks, []);
                paths.length = 0;
                await page.reload();
                await until(id === 'qq' ? '/login/status' : '/user/detail');
                await open();
                await row.tap();
                await page.getByRole('button', { name: '退出登录' }).first().tap();
                await page.waitForTimeout(550);
                const confirm = page.getByRole('button', { name: /退出|确认/ }).last();
                if (await confirm.isVisible()) await confirm.tap();
                await page.waitForTimeout(800);
                paths.length = 0;
                await page.reload();
                await page.waitForTimeout(1500);
                assert.ok(!paths.some(path => /\/(login\/status|user\/detail)$/.test(path)));
            }
            assert.ok(paths.every(path => configured.some(name => path.startsWith(name + '/'))));
            assert.deepEqual(leaks, []);
            assert.deepEqual(errors, []);
            console.log('login', id, 'passed');
        } catch (error) {
            console.error(id, paths, errors, (await page.locator('[role=dialog]').allInnerTexts()).map(s => s.slice(0, 250)));
            throw error;
        } finally { await page.close(); }
    }
} finally { await browser.close(); }
