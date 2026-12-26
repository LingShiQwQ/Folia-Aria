import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');

const lyric = await readFile(new URL('../test/fixtures/m2/m2-sync.lrc', import.meta.url), 'utf8');
const browser = await chromium.launch({
    executablePath: process.env.BROWSER_PATH,
    headless: true,
    args: ['--disable-crash-reporter', '--disable-breakpad', '--no-first-run'],
});
const base = 'http://127.0.0.1:5187/';
const forceWeb = process.argv.includes('--forced-web');
const netease = process.argv.includes('--netease');

try {
    const context = await browser.newContext({ locale: 'zh-CN', viewport: { width: 430, height: 932 }, hasTouch: true, isMobile: true });
    const item = {
        id: 123, filename: 'fixture.ttml', createdAt: 1700000000000, musicNames: ['Folia Fixture'],
        artistNames: ['Fixture'], albumNames: [], ncmMusicIds: ['123'], qqMusicIds: [],
        appleMusicIds: [], spotifyIds: [], isrcs: [], authorIds: [], authorUsernames: [],
    };
    const amllSearch = JSON.stringify({ status: 200, data: { items: [item] } });
    const amllLyrics = JSON.stringify({ status: 200, data: {
        ...item, format: 'ttml',
        lyrics: '<tt xmlns="http://www.w3.org/ns/ttml"><body dur="24s"><div><p begin="00:01.000" end="00:04.000">Fixture first</p><p begin="00:04.000" end="00:12.000">Fixture second</p></div></body></tt>',
    } });
    await context.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (url.hostname === 'y.gtimg.cn' && url.pathname.endsWith('album.jpg')) {
            return route.fulfill({ contentType: 'image/svg+xml', headers: { 'Access-Control-Allow-Origin': '*' },
                body: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#346"/></svg>' });
        }
        if (url.hostname === 'api.amll.dev') {
            const request = url.pathname.endsWith('/search') ? url.searchParams.get('musicName') ?? url.searchParams.get('q') ?? '' : '';
            const fail = request.includes('folia-failure');
            const body = url.pathname.endsWith('/get') ? amllLyrics : request.includes('Folia Fixture') ? amllSearch : '{"status":200,"data":{"items":[]}}';
            return route.fulfill({ status: fail ? 503 : 200, contentType: 'application/json', headers: {'Access-Control-Allow-Origin': '*'}, body });
        }
        return url.href.startsWith(base) ? route.continue() : route.abort();
    });
    await context.addInitScript(({ lyric, forceWeb, netease }) => {
        window.__clients = [];
        window.__ready = [];
        window.webkit = { messageHandlers: { foliaReady: { postMessage: value => window.__ready.push(value) } } };
        window.addEventListener('folia-ios-client', event => window.__clients.push(event.detail));
        window.__matchWrites = [];
        window.__matchReads = [];
        const fetchInPage = window.fetch;
        window.fetch = (...args) => {
            try { const url = new URL(args[0]); if(url.hostname === 'api.amll.dev') window.__matchReads.push(url.pathname); } catch {}
            return fetchInPage(...args);
        };
        let failLyrics = true;
        let seekSerial = 0;
        localStorage.setItem('player_loop_mode', 'off');
        localStorage.setItem('enable_now_playing_stage', 'true');
        if (!forceWeb) localStorage.setItem('local_replaygain_mode', 'auto');
        if (netease && !localStorage.getItem('subtitle_overlay_layout')) localStorage.setItem('subtitle_overlay_layout', 'translation');
        const listeners = new Map();
        const reads = [];
        const calls = [];
        let queue = [];
        let state = { generation: 0, sequence: 0, state: 'idle' };
        let visible = true;
        let deferLoad = false;
        let releaseLoad;
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visible ? 'visible' : 'hidden' });
        let startedAt = performance.now();
        const base64 = btoa(String.fromCharCode(...new TextEncoder().encode(lyric)));
        const rows = ['m2-sync', 'second'].map((name, index) => ({
            id: 'm2-' + index,
            fileName: name + '.wav',
            ref: index ? 'shared/directory/' + name + '.wav' : name + '.wav',
            title: name, mimeType: 'audio/wav', fileSize: 1, duration: 24000, addedAt: Date.now(),
            lyricRef: name + '.lrc',
        }));
        const picked = () => ({ cancelled: false, picked: rows.length, copied: rows.length, tracks: rows, failures: [] });
        const event = (name, data) => { for (const listener of listeners.get(name) ?? []) listener(data); };
        const payload = () => {
            const timestamp = performance.now();
            if (state.rate === 1) state.position += (timestamp - startedAt) / 1000;
            startedAt = timestamp;
            state.sequence++;
            return { ...state };
        };
        const publish = () => {
            const snapshot = payload();
            if (visible && !releaseLoad) event('folia-audio-snapshot', snapshot);
            return snapshot;
        };
        const load = (row, automatic = false) => {
            state = {
                generation: state.generation + 1,
                sequence: state.sequence,
                state: row.autoplay ? 'playing' : 'paused',
                trackId: row.trackId,
                queueItemId: row.queueItemId ?? queue.find(item => item.trackId === row.trackId)?.queueItemId,
                ref: row.ref,
                position: row.position || 0,
                duration: row.duration,
                rate: row.autoplay ? 1 : 0,
                wantsPlayback: row.autoplay,
                automatic,
            };
            startedAt = performance.now();
            if (deferLoad && !automatic) {
                deferLoad = false;
                const old = payload();
                return new Promise(resolve => {
                    releaseLoad = () => {
                        event('folia-audio-snapshot', old);
                        releaseLoad = undefined;
                        resolve(old);
                    };
                });
            }
            return publish();
        };
        const play = value => {
            payload();
            state.interrupted = false;
            state.wantsPlayback = value;
            state.rate = value ? 1 : 0;
            state.state = value ? 'playing' : 'paused';
            return publish();
        };
        const seek = options => {
            calls.push(['seek', options]);
            state.state = 'waiting';
            state.rate = 0;
            state.seek = {id: options.requestId, serial: ++seekSerial, target: options.seconds, phase: 'pending'};
            startedAt = performance.now();
            return publish();
        };
        const step = (direction, natural = false) => {
            const current = queue.find(item => item.queueItemId === state.queueItemId);
            const next = queue.find(row => row.queueItemId === current?.[direction]);
            if (!next && !natural) return payload();
            if (next?.ref) return load({ ...next, autoplay: true, position: 0 }, true);
            payload();
            Object.assign(state, {
                state: 'ended', wantsPlayback: !!next, rate: 0, queueEnded: !next,
                handoffTrackId: next?.trackId, handoffQueueItemId: next?.queueItemId, handoffSequence: state.sequence + 1,
            });
            return publish();
        };
        const periodic = setInterval(() => { if (visible && state.trackId && !releaseLoad) publish(); }, 500);
        window.__mockNativeAudio = {
            calls, reads,
            interrupt: () => {
                Object.assign(state, { interrupted: true, state: 'paused', wantsPlayback: false, rate: 0 });
                publish();
                event('folia-audio-interruption', { type: 'began', handledNative: true });
            },
            completeSeek: (position, phase = 'completed') => {
                state.position = position;
                state.seek.phase = phase;
                state.state = 'paused';
                return publish();
            },
            advance: () => step('next', true),
            step,
            queue: () => queue,
            state: () => ({ ...state }),
            stop: () => clearInterval(periodic),
            defer: () => { deferLoad = true; },
            release: () => releaseLoad?.(),
            visibility: value => {
                visible = value;
                document.dispatchEvent(new Event('visibilitychange'));
            },
        };
        window.Capacitor = {
            getPlatform: () => 'ios',
            Plugins: {
                CapacitorHttp: {
                    get: async ({ url }) => {
                        const { pathname, searchParams } = new URL(url);
                        const ok = data => ({ status: 200, headers: {}, data: { code: 200, ...data } });
                        if (pathname === '/soso/fcgi-bin/client_search_cp') {
                            const list = searchParams.get('w') === 'QQ Fixture' ? [{
                                songid: 42, songmid: 'qq-fixture', songname: 'QQ Fixture', interval: 24,
                                singer: [{ id: 8, name: 'QQ Artist' }], albummid: 'album', albumname: 'QQ Album',
                            }] : [];
                            return ok({ code: 0, data: { song: { list } } });
                        }
                        if (pathname === '/music/photo_new/T002R500x500M000album.jpg') {
                            const data = document.createElement('canvas').toDataURL('image/jpeg').split(',')[1];
                            return { status: 200, headers: { 'Content-Type': 'image/jpeg' }, data };
                        }
                        if (pathname === '/api/cloudsearch/pc') {
                            if (searchParams.get('s') === '十年 Eason Chan') throw new Error('CloudSearch offline');
                            const song = (id, name, artist) => ({
                                id, name, ar: [{ id, name: artist, tns: artist === 'YOASOBI' ? ['夜游'] : [] }],
                                al: { id, name: 'THE BOOK' }, dt: 24000,
                            });
                            if (searchParams.get('s') === '晴天 周杰倫') {
                                return ok({ result: { songs: [song(9, '晴天', '翻唱'), song(8, '晴天', '周杰伦')] } });
                            }
                            return ok({ result: { songs: searchParams.get('s') === '夜に駆ける 夜游' ? [
                                song(1, '群青', 'YOASOBI'), song(2, '夜に駆ける', 'Cover'), song(3, '夜に駆ける', 'YOASOBI'),
                            ] : [] } });
                        }
                        if (pathname === '/api/search/get' && searchParams.get('s') === '十年 Eason Chan') {
                            return ok({ result: { songs: [{ id: 4, name: '十年', artists: [{ id: 5, name: '陈奕迅' }] }] } });
                        }
                        if (pathname === '/api/song/lyric' && searchParams.get('id') === '3') {
                            window.__matchReads.push(pathname);
                            return ok({
                                lrc: { lyric: '[00:01.00]NetEase fixture\n[00:04.00]第二句' },
                                tlyric: { lyric: '[00:01.00]首句译文\n[00:04.00]第二句译文' },
                                romalrc: searchParams.get('rv') === '1'
                                    ? { lyric: '[00:01.00]first line\n[00:04.00]di er ju' } : undefined,
                            });
                        }
                        throw new Error('Unexpected request ' + url);
                    },
                },
                FoliaLocal: {
                    searchMatchMetadata: async () => ({ tracks: [] }),
                    importFixture: async () => picked(),
                    pickAudio: async () => picked(),
                    writeMatch: async item => {
                        window.__matchWrites.push(item);
                        if (item.part === 'lyrics' && failLyrics) {
                            failLyrics = false;
                            throw new Error('injected LRC write failure');
                        }
                    },
                    readFile: async ({ ref }) => {
                        reads.push(ref);
                        if (ref.endsWith('.lrc')) return { ref, data: base64, size: base64.length };
                        if (!forceWeb) return { ref, data: '', size: 0 };
                        const bytes = new Uint8Array(await (await fetch('/debug/m2-sync.wav')).arrayBuffer());
                        let binary = '';
                        for (let offset = 0; offset < bytes.length; offset += 8192) {
                            binary += String.fromCharCode(...bytes.slice(offset, offset + 8192));
                        }
                        return { ref, data: btoa(binary), size: bytes.length };
                    },
                    listLibrary: async () => ({ files: rows.map(row => ({ ref: row.ref })) }),
                    trace: async () => undefined,
                },
                FoliaAudio: {
                    start: async () => ({ active: true, commandsInstalled: true, category: 'playback', backgroundMode: ['audio'] }),
                    status: async () => ({ nowPlayingTitle: state.trackId, nowPlayingRate: state.rate, nowPlayingElapsed: state.position }),
                    update: async () => ({}),
                    addListener: async (name, callback) => {
                        const set = listeners.get(name) ?? new Set();
                        set.add(callback);
                        listeners.set(name, set);
                        return { remove: async () => set.delete(callback) };
                    },
                    trace: async () => ({}),
                    getSnapshot: async () => {
                        calls.push(['snapshot', visible]);
                        return payload();
                    },
                    setVolume: async () => ({}),
                    setQueue: async options => {
                        queue = options.tracks;
                        if (!queue.some(item => item.queueItemId === state.queueItemId && item.trackId === state.trackId)) {
                            state.queueItemId = queue.find(item => item.trackId === state.trackId)?.queueItemId;
                            if (state.trackId) publish();
                        }
                    },
                    loadTrack: async options => {
                        calls.push(['load', options]);
                        if (options.adoptGeneration !== undefined) {
                            assertGeneration(state, options);
                            return payload();
                        }
                        return load(options);
                    },
                    play: async options => {
                        calls.push(['play', options]);
                        return play(true);
                    },
                    pause: async options => {
                        calls.push(['pause', options]);
                        return play(false);
                    },
                    seek: async options => seek(options),
                    stop: async () => {
                        state = { generation: state.generation + 1, sequence: state.sequence, state: 'idle' };
                        return publish();
                    },
                    simulateCommand: async ({ command, position }) => {
                        if (command === 'pause' && state.handoffTrackId) {
                            state.wantsPlayback = false;
                            publish();
                        } else if (command === 'pause') play(false);
                        if (command === 'seek') seek({ seconds: position, requestId: 'remote' });
                        if (command === 'next') step('next');
                        if (command === 'prev') step('previous');
                        return {};
                    },
                },
            },
        };
        function assertGeneration(current, options) {
            if (current.generation !== options.adoptGeneration || current.trackId !== options.trackId) {
                throw new Error('Adopting another item');
            }
        }
    }, { lyric: lyric.replace('中段', '中段\n[00:08.00]zhong duan\n[00:08.00]测试译文'), forceWeb, netease });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
        if (message.text().startsWith('[Folium:more-progress-buttons]') && message.text().includes(' mount:')) {
            errors.push(message.text());
        }
    });
    await page.goto(base);
    await page.waitForFunction(() => window.__clients.length >= 3);
    assert.deepEqual(await page.evaluate(() => window.__clients),
        ['sample-aurora-visualizer', 'k3panel', 'more-progress-buttons'].map(id => ({ id, failed: false })));
    assert.equal(await page.evaluate(() => Boolean(window.electron)), false);
    await page.waitForFunction(() => window.__foliaIosPlayLocal && document.querySelector('#debug-import'));
    await page.waitForFunction(() => window.__ready.includes('mounted'));
    await page.locator('[data-folium-entry="more-progress-buttons:like"] button').first().waitFor({ state: 'attached' });
    assert.deepEqual(errors, []);
    await page.locator('#debug-import').click();
    await page.waitForFunction(() => document.querySelector('#debug-op-import')?.textContent.includes('2 首'));
    if (!forceWeb) await page.evaluate(() => window.__mockNativeAudio.defer());
    await page.locator('#debug-import-play').click();
    if (forceWeb) {
        await page.waitForFunction(() => document.querySelector('#debug-op-importplay')?.textContent.includes('backend=Web'));
        assert.ok(await page.locator('audio[src^="blob:"]').count());
        assert.deepEqual(await page.evaluate(() => window.__mockNativeAudio.calls), []);
        console.log('FOLIA_IOS_AUDIO=web: a native-capable bridge remained on the Web backend');
    } else {
    await page.waitForFunction(() => window.__mockNativeAudio.calls.some(([call]) => call === 'load'));
    await page.evaluate(() => window.__foliaIosReviewControls.toggle());
    await page.waitForFunction(() => window.__mockNativeAudio.calls.some(([call]) => call === 'pause'));
    assert.deepEqual(await page.evaluate(() => window.__mockNativeAudio.calls.filter(([call]) => call === 'play')), []);
    await page.evaluate(() => window.__mockNativeAudio.release());
    await page.waitForFunction(() => {
        const line = document.querySelector('#debug-state')?.textContent ?? '';
        return line.includes('store=PAUSED') && line.includes('paused=1') && !window.__mockNativeAudio.state().wantsPlayback;
    });
    await page.evaluate(() => window.__foliaIosReviewControls.toggle());
    await page.waitForFunction(() => document.querySelector('#debug-op-importplay')?.textContent.includes('backend=AVPlayer'));
    assert.equal(await page.locator('audio[src]').count(), 0);
    assert.equal(await page.evaluate(() => window.__mockNativeAudio.reads.some(ref => ref.endsWith('.wav'))), false);
    await page.evaluate(() => window.__mockNativeAudio.interrupt());
    await page.waitForFunction(() => document.querySelector('#debug-state')?.textContent.includes('store=PAUSED'));
    await page.evaluate(() => window.__foliaIosReviewControls.toggle());
    await page.waitForFunction(() => window.__mockNativeAudio.state().rate === 1);
    assert.equal(await page.evaluate(() => window.__mockNativeAudio.state().interrupted), false);
    console.log('Manual play after interruption without an end notification reached the native bridge');
    await page.locator('#debug-remote-pause').click();
    await page.waitForFunction(() => window.__mockNativeAudio.state().rate === 0);
    await page.locator('#folia-debug-panel').evaluate(panel => panel.style.visibility = 'hidden');
    await page.evaluate(async () => {
        await window.Capacitor.Plugins.FoliaAudio.simulateCommand({ command: 'seek', position: 10 });
        window.__mockNativeAudio.completeSeek(10);
    });
    await page.waitForFunction(() => /t=10.00\|paused=1\|.*中段/.test(document.querySelector('#debug-state')?.textContent));
    const surface = page.locator('[data-testid="player-visual-surface"]');
    const checkRows = async () => {
        await page.waitForFunction(() => {
            const panel = document.querySelector('[data-testid="player-visual-surface"] [data-ios-subtitles]');
            if (!panel || Number(getComputedStyle(panel).opacity) < 0.1) return false;
            const bar = document.querySelector('[data-ponder="player-bar"]');
            return !bar || panel.getBoundingClientRect().bottom <= bar.getBoundingClientRect().top;
        });
        assert.deepEqual(await surface.locator('[data-subtitle-track]').allTextContents(), ['zhong duan', '测试译文']);
    };
    await checkRows();
    const restored = await surface.evaluate(async element => {
        const scene = element.firstElementChild;
        const canvases = [...element.querySelectorAll('canvas')];
        const mock = window.__mockNativeAudio;
        const audio = window.Capacitor.Plugins.FoliaAudio;
        const snapshot = audio.getSnapshot;
        const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
        const progress = () => Number(document.querySelector('[data-folium-part="progress.track"] input').value);
        document.dispatchEvent(new Event('pause'));
        mock.visibility(false);
        mock.completeSeek(9);
        const frames = [];
        requestAnimationFrame(() => frames.push(progress()));
        const cancelled = requestAnimationFrame(() => frames.push(-1));
        cancelAnimationFrame(cancelled);
        await delay(80);
        const hidden = { frames: frames.length, connected: scene.isConnected };
        let release;
        const pending = new Promise(resolve => { release = resolve; });
        audio.getSnapshot = async () => { await pending; return snapshot(); };
        document.dispatchEvent(new Event('resume'));
        mock.visibility(true);
        await delay(80);
        const waiting = frames.length;
        release();
        await new Promise(resolve => requestAnimationFrame(resolve));
        audio.getSnapshot = snapshot;
        return { hidden, waiting, frames, retained: element.firstElementChild === scene && canvases.every(c => c.isConnected) };
    });
    assert.deepEqual(restored, { hidden: { frames: 0, connected: true }, waiting: 0, frames: [9], retained: true });
    await checkRows();
    console.log('Scene retained, first resumed frame uses the refreshed clock and both subtitle rows');
    const recovery = await page.evaluate(async () => {
        const audio = window.Capacitor.Plugins.FoliaAudio;
        const snapshot = audio.getSnapshot;
        const visibility = window.__mockNativeAudio.visibility;
        const pending = [];
        audio.getSnapshot = () => new Promise(resolve => pending.push(() => resolve(snapshot())));
        visibility(false);
        visibility(true);
        visibility(false);
        visibility(true);
        let painted = false;
        requestAnimationFrame(() => { painted = true; });
        pending[0]();
        await new Promise(resolve => setTimeout(resolve, 70));
        const staleReleased = painted;
        // Leave the second snapshot pending. A lost bridge response must not
        // hang the UI. Timers still run while the animation queue is held.
        const recovered = await Promise.race([
            new Promise(resolve => requestAnimationFrame(() => resolve(true))),
            new Promise(resolve => setTimeout(() => resolve(false), 2000)),
        ]);
        audio.getSnapshot = snapshot;
        pending[1]();
        return { staleReleased, recovered };
    });
    assert.deepEqual(recovery, { staleReleased: false, recovered: true });
    const progress = page.locator('[data-folium-part="progress.track"] input[type=range]').first();
    const box = await progress.boundingBox();
    assert.ok(box);
    const drag = async target => {
        await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.5);
        await page.mouse.down();
        await page.mouse.move(box.x + box.width * target / 24, box.y + box.height * 0.5);
        await page.mouse.up();
    };
    await drag(18);
    await page.waitForFunction(() => window.__mockNativeAudio.state().seek?.target === 18);
    assert.equal(Number(await progress.inputValue()), 18);
    assert.ok(await page.evaluate(() => window.__mockNativeAudio.state().position === 9));
    await drag(6);
    await page.waitForFunction(() => window.__mockNativeAudio.state().seek?.target === 6);
    assert.equal(Number(await progress.inputValue()), 6);
    await page.evaluate(() => window.__mockNativeAudio.completeSeek(5.9));
    await page.waitForFunction(() => Number(document.querySelector('[data-folium-part="progress.track"] input').value) === 5.9);
    await page.evaluate(() => window.Capacitor.Plugins.FoliaAudio.simulateCommand({command: 'seek', position: 10}));
    await page.waitForFunction(() => Number(document.querySelector('[data-folium-part="progress.track"] input').value) === 10);
    await page.evaluate(() => window.__mockNativeAudio.completeSeek(5.9, 'cancelled'));
    await page.waitForFunction(() => Number(document.querySelector('[data-folium-part="progress.track"] input').value) === 5.9);
    console.log('Progress shows each latest target, accepts the actual landing, and recovers on cancellation');

    const cdp = await context.newCDPSession(page);
    await page.setViewportSize({ width: 932, height: 430 });
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { left: 59, right: 59, bottom: 21, top: 0 } });
    await page.waitForFunction(() => {
        const stage = document.querySelector('[data-testid="player-visual-surface"]')?.getBoundingClientRect();
        const back = document.querySelector('[data-ios-top-control].left-6')?.getBoundingClientRect();
        return stage?.left === 0 && stage.width === 932 && back?.left >= 59;
    });
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: {} });
    await cdp.detach();
    await page.setViewportSize({ width: 430, height: 932 });
    console.log('Landscape stage spans the viewport and back control clears the simulated inset');

    const readFixtureSong = () => page.evaluate(async () => {
        const request = indexedDB.open('KineticPlayerDB');
        const database = await new Promise((resolve,reject) => {
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
        const song = database.transaction('local_music').objectStore('local_music').get('m2-0');
        return new Promise((resolve,reject) => {
            song.onsuccess = () => { database.close(); resolve(song.result); };
            song.onerror = () => reject(song.error);
        });
    });
    const original = await readFixtureSong();
    await page.getByRole('button', {name:'展开歌曲卡片'}).click();
    await page.getByRole('button', {name:'本地', exact:true}).click();
    await page.getByRole('button', {name:'匹配歌词', exact:true}).click();
    const lyrics = page.locator('[data-ios-match="lyrics"]');
    const heading = lyrics.locator('h2').first();
    await heading.waitFor({state:'visible'});
    assert.equal(await heading.evaluate(el => document.activeElement === el), true);
    const query = lyrics.getByRole('textbox').first();
    assert.equal(await query.evaluate(input => getComputedStyle(input).fontSize), '16px');
    assert.equal(await query.evaluate(input => input.getBoundingClientRect().width > 0), true);
    const submit = lyrics.getByRole('button',{name:'搜索',exact:true});
    await query.fill('folia-empty-0000');
    await submit.click();
    await lyrics.getByText('未找到结果，请尝试不同的关键词。').waitFor();
    await query.fill('folia-failure-0000');
    await submit.click();
    await lyrics.getByRole('alert').getByText('来源请求失败，请重试。').waitFor();
    if (netease) {
        await lyrics.getByRole('button', { name: /网易云|NetEase|Netease/ }).first().click();
        for (const [text, artist] of [['晴天 周杰倫', '周杰伦'], ['十年 Eason Chan', '陈奕迅']]) {
            await query.fill(text);
            await submit.click();
            await lyrics.locator('[data-match-scroll] button').filter({ hasText: artist }).waitFor();
            assert.equal(await lyrics.locator('[data-match-scroll] button').count(), 1);
        }
    }
    const keyword = netease ? '夜に駆ける 夜游' : 'Folia Fixture';
    await query.fill(keyword);
    await submit.click();
    const candidate = lyrics.locator('[data-match-scroll] button').first();
    await candidate.waitFor();
    assert.match(await candidate.innerText(), netease ? /夜に駆ける/ : /Folia Fixture/);
    if (netease) assert.equal(await lyrics.locator('[data-match-scroll] button').count(), 1);
    await candidate.click();
    await lyrics.getByRole('button',{name:'返回搜索结果',exact:true}).waitFor();
    assert.equal(await lyrics.locator('[data-match-list]').isVisible(), false);
    await lyrics.getByRole('button',{name:'返回搜索结果',exact:true}).click();
    assert.equal(await query.inputValue(), keyword);
    await candidate.click();
    await page.setViewportSize({width:1024,height:690});
    await lyrics.locator('[data-match-list]').waitFor({state:'visible'});
    assert.equal(await lyrics.locator('[data-match-preview]').isVisible(), true);
    await page.setViewportSize({width:430,height:380});
    await lyrics.locator('[data-match-list]').waitFor({state:'hidden'});
    const apply = lyrics.getByRole('button',{name:'应用到此歌曲',exact:true});
    const applyBox = await apply.boundingBox();
    assert.ok(applyBox.height >= 44 && applyBox.y + applyBox.height <= 380);
    await page.waitForFunction(path => window.__matchReads.includes(path), netease ? '/api/song/lyric' : '/v1/lyrics/get');
    if (netease) {
        await lyrics.getByText('di er ju', { exact: true }).waitFor();
        await lyrics.getByText('第二句译文', { exact: true }).waitFor();
    }
    const loadsBefore = await page.evaluate(() => window.__mockNativeAudio.calls.filter(row => row[0] === 'load').length);
    await apply.click();
    await lyrics.waitFor({state:'hidden'});
    await page.getByRole('button',{name:'重试 LRC 歌词'}).click();
    await page.getByText('LRC 歌词 · 已导出', {exact:true}).waitFor();
    const writes = await page.evaluate(() => window.__matchWrites.slice());
    // Major keeps an untouched cover when applying lyrics, even for a platform with metadata.
    assert.deepEqual(writes.map(item => item.part), ['metadata','lyrics','lyrics']);
    assert.equal(JSON.parse(writes[0].metadata).title, original.title);
    if (netease) {
        assert.match(writes.at(-1).lyrics, /NetEase fixture/);
        assert.match(writes.at(-1).lyrics, /第二句译文/);
        assert.match(writes.at(-1).lyrics, /di er ju/);
    }
    assert.match(writes.at(-1).lyrics,/\[00:/);
    assert.equal(await page.evaluate(() => window.__mockNativeAudio.calls.filter(row => row[0] === 'load').length), loadsBefore);
    assert.equal(await query.count(), 0);
    assert.equal(await page.evaluate(() => document.documentElement.style.overflow), '');
    console.log(netease ? 'NetEase search, preview and LRC retry passed' : 'AMLL preview and LRC retry passed');

    if (netease) {
        await page.setViewportSize({ width: 430, height: 932 });
        await page.getByRole('button', { name: '展开歌曲卡片' }).click();
        await page.getByRole('button', { name: '本地', exact: true }).click();
        await page.getByRole('button', { name: '匹配元数据', exact: true }).click();
        const metadata = page.locator('[data-ios-match="metadata"]');
        await metadata.getByRole('button', { name: 'QQ 音乐' }).click();
        await metadata.getByRole('textbox').fill('QQ Fixture');
        await metadata.getByRole('button', { name: '搜索', exact: true }).click();
        await metadata.locator('[data-match-scroll] button').filter({ hasText: 'QQ Artist' }).click();
        await metadata.locator('[data-match-preview]').getByText('QQ Album', { exact: true }).waitFor();
        await metadata.getByRole('switch', { name: /使用在线封面/ }).click();
        await metadata.locator('[data-match-preview] img').evaluate(image => image.decode());
        await metadata.locator('[data-match-apply]').click();
        await metadata.waitFor({ state: 'hidden' });
        await page.getByText('封面 · 已导出', { exact: true }).waitFor();
        const updated = await page.evaluate(offset => window.__matchWrites.slice(offset), writes.length);
        assert.deepEqual(updated.map(item => item.part), ['metadata', 'lyrics', 'cover']);
        const exported = JSON.parse(updated[0].metadata);
        assert.equal(exported.onlineMetadata.source, 'qq');
        assert.equal(exported.onlineMetadata.songId, 'qq-fixture');
        assert.equal(exported.title, 'QQ Fixture');
        assert.equal(updated[1].lyrics, writes.at(-1).lyrics);
        assert.ok(updated[2].cover && updated[2].ext === 'jpg');
        assert.equal(await page.evaluate(() => window.__mockNativeAudio.calls.filter(row => row[0] === 'load').length), loadsBefore);
        console.log('QQ metadata and cover exported while preserving lyrics and native playback');
    }

    const goal = await page.evaluate(() => {
        const mock = window.__mockNativeAudio;
        const start = mock.calls.length;
        mock.visibility(false);
        const snapshot = mock.advance();
        mock.visibility(true);
        window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
        return { ...snapshot, snapshots: mock.calls.slice(start).filter(([method]) => method === 'snapshot') };
    });
    assert.deepEqual(goal.snapshots, [['snapshot', true]]);
    await page.waitForFunction(generation => window.__mockNativeAudio.calls.some(([call, options]) =>
        call === 'load' && options.adoptGeneration === generation), goal.generation);
    assert.equal(await page.evaluate(() => window.__mockNativeAudio.calls.filter(([method, options]) =>
        method === 'load' && options.adoptGeneration === undefined).length), 1);
    console.log('Background queue advance adopted without reloading audio');

    await page.setViewportSize({width:430,height:932});
    await page.evaluate(() => localStorage.setItem('subtitle_overlay_layout', 'translation'));
    await page.reload();
    await page.waitForFunction(() => !!window.__foliaIosPlayLocal);
    assert.equal(await page.evaluate(() => localStorage.getItem('subtitle_overlay_layout')), 'translation');
    const saved = await readFixtureSong();
    assert.equal(saved.matchedLyricsSource, netease ? 'netease' : 'amll');
    assert.ok(saved.matchedLyrics.lines.length);
    if (netease) {
        assert.equal(saved.title, 'QQ Fixture');
        assert.equal(saved.useOnlineCover, true);
        const second = saved.matchedLyrics.lines.find(line => line.fullText === '第二句');
        assert.equal(second?.translation, '第二句译文');
        assert.equal(second?.romanization, 'di er ju');
    }
    assert.equal(saved.nativeAudioRef, 'm2-sync.wav');
    console.log('Reload finds the match under the same local track ID with the original audio reference');
    assert.deepEqual(errors, []);
    }
} finally {
    await browser.close();
}
