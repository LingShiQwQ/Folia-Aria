import { iosPlugin } from './iosRuntime.ts';
import type { Artist, LyricProviderSource, SongResult } from '../types';
import type { LyricSourceAccess, LyricMatchSearchTarget } from '../utils/lyrics/lyricSources';
import { buildLyricSearchQuery, normalizeSongTitleForLyricSearch } from '../utils/lyrics/searchQuery';
import { LyricParserFactory } from '../utils/lyrics/LyricParserFactory';
import { calculateMatchScoreDetails, normalizeLyricMatchText } from '../utils/lyrics/matchScore';
import { rankNeteaseSongs, readNeteaseSongs, type NeteaseReply } from './neteaseSearch';

type Source = 'netease' | 'qq';
export const isIosMatchProvider = (source: string): source is Source => source === 'qq' || source === 'netease';

// Keep automatic matching on the upstream provider and only replace the two
// manual operations that need the native HTTP transport.
export function manualMatchAccess(source: LyricProviderSource, access: LyricSourceAccess): LyricSourceAccess {
    if (!isIosMatchProvider(source) || !iosPlugin('FoliaLocal') || !iosPlugin<HttpBridge>('CapacitorHttp')?.get) return access;
    return {
        ...access,
        search: (query, limit, target) => searchIosProvider(source, query, limit, target),
        fetch: song => fetchIosProviderLyrics(source, song),
    };
}
const origins = { netease: 'https://music.163.com/', qq: 'https://y.qq.com/' };
const qqApi = 'https://c.y.qq.com/';

interface HttpReply {
    status: number;
    data: unknown;
    headers: Record<string, string>;
}
interface HttpBridge {
    get(options: { url: string; headers: Record<string, string>; responseType: string; readTimeout: number; connectTimeout: number }): Promise<HttpReply>;
}

async function get(url: URL, source: Source, responseType = 'json', timeout = 8000) {
    const bridge = iosPlugin<HttpBridge>('CapacitorHttp');
    if (!bridge) throw new Error('Native HTTP bridge unavailable');
    const reply = await bridge.get({ url: url.href, headers: { Referer: origins[source] }, responseType, readTimeout: timeout, connectTimeout: timeout });
    if (reply.status < 200 || reply.status >= 300) throw Object.assign(new Error('Match HTTP ' + reply.status), { code: String(reply.status) });
    return reply;
}

async function query<T extends { code: number }>(source: Source, path: string, params: Record<string, string>, timeout?: number): Promise<T> {
    const url = new URL(path, source === 'qq' ? qqApi : origins.netease);
    url.search = new URLSearchParams(params).toString();
    const { data } = await get(url, source, 'json', timeout);
    const body = (typeof data === 'string' ? JSON.parse(data) : data) as T;
    if (body?.code !== (source === 'qq' ? 0 : 200)) throw new Error(source + ' request failed: ' + body?.code);
    return body;
}

interface QqSong { songid: number; songmid: string; songname: string; singer: Artist[]; albummid: string; albumname: string; interval: number }

export async function searchIosProvider(source: Source, text: string, limit: number, target?: LyricMatchSearchTarget): Promise<SongResult[]> {
    const search = text.trim().replace(/\s+-\s+/g, ' ');
    if (!search || limit <= 0) return [];
    if (source === 'qq') {
        const reply = await query<{ code: number; data: { song: { list: QqSong[] } } }>('qq', 'soso/fcgi-bin/client_search_cp',
            { w: search, n: String(limit), p: '1', format: 'json' });
        return reply.data.song.list.filter(row => row.songmid && row.songname).map(row => ({
            id: row.songid, qqMid: row.songmid, name: row.songname, artists: row.singer,
            album: { id: row.albummid, name: row.albumname, coverUrl: row.albummid ? 'https://y.gtimg.cn/music/photo_new/T002R500x500M000' + row.albummid + '.jpg' : undefined },
            durationMs: row.interval * 1000,
            sourceRef: { kind: 'online', providerId: 'qq', mediaId: row.songmid, providerData: { songId: row.songid } },
        }));
    }
    const preset = target && text.trim() === buildLyricSearchQuery(target.title, target.artist, target.album) ? target : null;
    const title = preset ? normalizeSongTitleForLyricSearch(preset.title, preset.artist) : '';
    const core = title ? [title, preset?.artist?.trim()].filter(Boolean).join(' ') : search;
    const find = async (keyword: string) => {
        const params = { s: keyword, type: '1', limit: String(Math.max(50, limit)), offset: '0' };
        // Leave time for a fallback within the metadata dialog's 10s deadline.
        const request = async (path: string) => readNeteaseSongs((await query<NeteaseReply>('netease', path, params, 4500)).result);
        // Same direct CloudSearch route as Folia-Major's LX catalog. Its response
        // includes artwork and artist aliases, without blocking on song/detail.
        const songs = await request('api/cloudsearch/pc').catch(() => request('api/search/get'));
        const ranked = rankNeteaseSongs(songs, core, title, normalizeLyricMatchText);
        if (ranked.length || !preset || !title) return ranked.slice(0, limit);
        // Let Folia handle bracketed credits and title variants in local tags.
        return songs.filter(song => calculateMatchScoreDetails({ ...preset, title }, song).titleMatched).slice(0, limit);
    };
    let rows = await find(search);
    // Only the generated query may be shortened. The upstream matcher scores
    // artist, album and duration against the original target after this step.
    if (!rows.length && title && title !== search) rows = await find(title);
    return rows.map(row => ({
        ...row,
        sourceRef: { kind: 'online', providerId: 'netease', mediaId: String(row.id) },
    }));
}

export async function fetchIosProviderLyrics(source: Source, song: SongResult) {
    let text: string | undefined, translation: string | undefined, romanization: string | undefined;
    if (source === 'qq') {
        const mid = song.qqMid || (song.sourceRef?.kind === 'online' ? song.sourceRef.mediaId : undefined);
        if (!mid) throw new Error('Missing QQ song MID');
        const reply = await query<{ code: number; retcode?: number; lyric?: string; trans?: string; roma?: string }>('qq', 'lyric/fcgi-bin/fcg_query_lyric_new.fcg',
            { songmid: String(mid), format: 'json', nobase64: '1', roma: '1' });
        if (reply.retcode) throw new Error('QQ lyric request failed: ' + reply.retcode);
        text = reply.lyric;
        translation = reply.trans;
        if (typeof reply.roma === 'string') romanization = reply.roma;
    } else {
        type Track = { lyric: string };
        const reply = await query<{ code: number; nolyric?: boolean; lrc?: Track; tlyric?: Track; romalrc?: Track }>('netease', 'api/song/lyric',
            { id: String(song.id), lv: '1', tv: '1', rv: '1' });
        if (reply.nolyric) return { lyrics: null, isPureMusic: true };
        text = reply.lrc?.lyric;
        translation = reply.tlyric?.lyric;
        romanization = reply.romalrc?.lyric;
    }
    // The local adapter handles both separate tracks and interleaved same-time LRC.
    const lyrics = text ? await LyricParserFactory.parse({
        type: 'local', lrcContent: text, tLrcContent: translation, rLrcContent: romanization,
    }) : null;
    return { lyrics, isPureMusic: false };
}

export async function fetchIosProviderCover(raw: string): Promise<Blob | null> {
    if (!/^https:\/\//i.test(raw)) return null;
    const url = new URL(raw);
    const source = url.hostname.endsWith('.music.126.net') ? 'netease' : url.hostname === 'y.gtimg.cn' ? 'qq' : null;
    if (!source) return null;
    const reply = await get(url, source, 'arraybuffer');
    const type = Object.entries(reply.headers).find(([key]) => key.toLowerCase() === 'content-type')?.[1].split(';')[0];
    if (!type?.startsWith('image/') || typeof reply.data !== 'string' || reply.data.length > 22400000) throw new Error('Invalid provider cover');
    return new Blob([Uint8Array.from(atob(reply.data), char => char.charCodeAt(0))], { type });
}
