// Production Sonnet bundle, with the same native boundary as grid-browser.
export const base = process.env.FOLIA_TEST_URL || 'http://127.0.0.1:5187/';

export async function mobilePage(browser, { suite = 'grid', player = 'lattice', covers = true, count = 240, duration = 30,
    lyrics = '[00:00.00]起点\n[00:08.00]中段\n[00:16.00]终段', dpr = 3 } = {}) {
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 430, height: 932 },
        deviceScaleFactor: dpr, hasTouch: true, isMobile: true });
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const assets = await page.evaluate(() => [256, 512, 1024].map(size => {
        const c = document.createElement('canvas');
        c.width = c.height = size;
        const ctx = c.getContext('2d');
        for (let x = 0; x < size; x += 5) {
            ctx.fillStyle = 'hsl(' + x + ' 60% 50%)';
            ctx.fillRect(x, 0, 5, size);
        }
        return [size, c.toDataURL('image/jpeg', 0.9).split(',')[1]];
    }));
    const jpeg = new Map(assets.map(([size, data]) => [String(size), Buffer.from(data, 'base64')]));
    await page.route('**/*', async route => {
        const url = route.request().url();
        if (url.startsWith('https://asset/')) {
            return route.fulfill({ contentType: 'image/jpeg', headers: { 'Access-Control-Allow-Origin': '*' },
                body: jpeg.get(new URL(url).searchParams.get('size')) ?? jpeg.get('1024') });
        }
        if (!url.startsWith(base)) return route.abort();
        if (!url.endsWith('.js')) return route.continue();
        const response = await route.fetch();
        let body = (await response.text()).replaceAll('folia-cover:', 'https:');
        // Instrument the local Pixi renderer only. Fail visibly on a changed bundler shape.
        if (/\/LatticeLyrics-[^/]+\.js$/.test(url)) {
            body = body.replace(/let (\w+)=(\w+)\.currentTime\.get\(\),(\w+)=!!\(\2\.reducedMotion/,
                'window.lyricLines=$2.lines;let started=performance.now(),$1=$2.currentTime.get(),$3=!!($2.reducedMotion')
                .replace(/return (\w+)\.render\(\),(\w+)\}catch/, (match, app, moving) => {
                    const time = body.match(/let (\w+)=\w+\.currentTime\.get\(\),\w+=!!\(\w+\.reducedMotion/)?.[1];
                    return `return ${app}.render(),window.draws.push([${time},started,performance.now()-started,${moving}]),${moving}}catch`;
                });
        }
        return route.fulfill({ response, body });
    });
    await page.addInitScript(({ suite, player, covers, data, count, duration }) => {
        Object.assign(localStorage, { library_suite: suite, last_home_view_tab: 'local',
            library_suite_prompt_seen: 'true', folia_last_seen_guide_version: '0.8.5',
            folia_last_seen_ponder_onboarding_version: '0.8.5', playback_entry_view_chosen: 'true',
            folia_local_folder_access_checked: 'true', playback_entry_view: player, open_player_on_launch: 'false' });
        window.foliaHost = 'same-app';
        window.draws = [];
        window.commands = [];
        const tracks = Array.from({ length: count }, (_, index) => {
            const title = 'Bravais ' + String(index).padStart(3, '0');
            const fileName = title + '.wav';
            return { id: 'song-' + index, fileName, ref: 'shared/test/' + fileName,
                lyricRef: data ? 'shared/test/m2-sync.lrc' : undefined,
                rootName: 'Test', relativePath: fileName, title, mimeType: 'audio/wav',
                fileSize: 1, duration: duration * 1000, addedAt: 1 };
        });
        let state = { generation: 0, sequence: 0, state: 'idle', position: 0, rate: 0 };
        let anchor = performance.now(), serial = 0;
        const snapshot = () => ({ ...state, sequence: ++state.sequence,
            position: Math.min(state.duration ?? 0, state.position + state.rate * (performance.now() - anchor) / 1000) });
        const setState = patch => {
            state = { ...snapshot(), seek: undefined, ...patch };
            anchor = performance.now();
            return snapshot();
        };
        const pixel = atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8gIAAMEAQL+h/0iAAAAAElFTkSuQmCC');
        window.Capacitor = { getPlatform: () => 'ios', Plugins: {
            FoliaLocal: {
                async trace() {},
                async pickAudio() { return {}; },
                async readFile({ ref }) { return ref.endsWith('.lrc') ? { data } : {}; },
                async readTags({ ref }) {
                    return covers ? { coverStatus: 'present', coverMime: 'image/png', coverBase64: btoa(pixel + ref) } : {};
                },
                async coverAsset({ data }) { return { exists: true, size: data ? atob(data).length : 0 }; },
                async pickFolder() {
                    return { root: 'Test', scanned: tracks.length, indexed: tracks.length, directories: 1,
                        truncated: false, tracks, failures: [] };
                },
            },
            FoliaAudio: {
                async addListener(name, fn) {
                    if (name === 'folia-audio-snapshot') window.nativeSnapshot = patch => fn(setState(patch));
                    return { remove() {} };
                },
                async getSnapshot() { return snapshot(); },
                async setVolume({ volume }) { window.volume = volume; },
                async setQueue({ tracks, repeatOne }) {
                    window.commands.push(['queue', tracks.length]);
                    (window.queues ??= []).push({ tracks, repeatOne });
                },
                async loadTrack(row) {
                    window.commands.push(['load', row.trackId]);
                    return setState({ ...row, state: row.autoplay ? 'playing' : 'paused',
                        wantsPlayback: row.autoplay, rate: row.autoplay ? 1 : 0,
                        duration, generation: state.generation + 1 });
                },
                async seek({ seconds, requestId }) {
                    window.commands.push(['seek', seconds]);
                    return setState({ position: seconds, seek: { id: requestId, serial: ++serial, target: seconds, phase: 'completed' } });
                },
                async pause() { return setState({ state: 'paused', wantsPlayback: false, rate: 0 }); },
                async play() { return setState({ state: 'playing', wantsPlayback: true, rate: 1 }); },
                async stop() { return setState({ state: 'idle', wantsPlayback: false, rate: 0 }); },
            },
        } };
    }, { suite, player, covers, count, duration, data: Buffer.from(lyrics).toString('base64') });
    return { page, errors };
}

export async function importTracks(page, grid) {
    if (grid) {
        await page.getByRole('button', { name: '导入文件夹' }).first().click();
    } else {
        await page.locator('[data-bravais-tab="local"]:visible').first().click();
        await page.locator('[data-bravais-seam-action="more"]:visible').first().click();
        await page.locator('[data-bravais-seam-action="home-import-folder"]').first().click();
    }
    const panel = grid ? page.getByTestId('side-panel-list') : page.locator('[data-bravais-list]');
    await panel.waitFor();
    return panel;
}

export async function startSong(page, panel) {
    await panel.getByText('Bravais 000', { exact: true }).first().tap();
    await page.waitForFunction(() => window.commands.some(([cmd]) => cmd === 'load'));
}
