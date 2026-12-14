interface Names {
    alias?: string[];
    transNames?: string[];
    tns?: string[];
    alia?: string[];
}

interface SearchSong {
    name: string;
    aliases?: string[];
    translatedNames?: string[];
    artists?: (Names & { name: string })[];
    album?: { name: string };
}

type Artist = Names & { id: number; name: string };
type Album = { id: number; name: string; picUrl?: string };
interface RawSong extends Names {
    id: number;
    name: string;
    ar?: Artist[];
    artists?: Artist[];
    al?: Album;
    album?: Album;
    dt?: number;
    duration?: number;
}

function names(value: Names) {
    return [value.alia, value.alias, value.tns, value.transNames]
        .flatMap(list => Array.isArray(list) ? list.filter(name => typeof name === 'string') : []);
}

export interface NeteaseReply { code: number; result?: { songs?: RawSong[]; songCount?: number } }

export function readNeteaseSongs(result: NeteaseReply['result']) {
    if (!Array.isArray(result?.songs) && result?.songCount !== 0) throw new Error('Invalid NetEase search response');
    return (result.songs ?? []).flatMap(row => {
        if (!row?.id || typeof row.name !== 'string' || !row.name.trim()) return [];
        const album = row.al ?? row.album;
        const artists = row.ar ?? row.artists;
        return [{
            id: row.id, name: row.name,
            artists: Array.isArray(artists) ? artists.filter(artist => typeof artist?.name === 'string') : [],
            album: {
                id: album?.id ?? 0, name: album?.name ?? '',
                coverUrl: album?.picUrl?.replace(/^http:/, 'https:'),
            },
            durationMs: row.dt ?? row.duration ?? 0,
            aliases: names({ alia: row.alia, alias: row.alias }),
            translatedNames: names({ tns: row.tns, transNames: row.transNames }),
        }];
    });
}

function contains(field: string, term: string) {
    // Keep short Latin words and track numbers from matching inside unrelated words.
    return /^[a-z0-9]{1,2}$/.test(term) ? field.split(' ').includes(term) : field.includes(term);
}

export function rankNeteaseSongs<T extends SearchSong>(
    rows: T[], query: string, requiredTitle = '', normalize: (value: string) => string = value => value.toLowerCase(),
): T[] {
    const words = (value: string) => normalize(value.normalize('NFKC')).match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
    const terms = words(query);
    if (!terms.length) return query.trim() ? rows.filter(row => row.name.trim() === query.trim()) : [];
    const phrase = terms.join(' ');
    const titleTerms = words(requiredTitle);
    const ranked = rows.map(row => {
        const titles = [row.name, ...(row.aliases ?? []), ...(row.translatedNames ?? [])]
            .map(title => words(title).join(' ')).filter(Boolean);
        const primaryArtists = (row.artists ?? []).map(artist => words(artist.name).join(' ')).filter(Boolean);
        const artists = [...primaryArtists, ...(row.artists ?? []).flatMap(names)
            .map(name => words(name).join(' ')).filter(Boolean)];
        const album = words(row.album?.name ?? '').join(' ');
        const exactPair = (performers: string[]) => titles.some(title => performers.some(artist =>
            phrase === title + ' ' + artist || phrase === artist + ' ' + title));
        const exactTitle = titles.includes(phrase);
        const exactArtist = artists.includes(phrase);
        const inTitle = (term: string) => titles.some(title => contains(title, term));
        const inArtist = (term: string) => artists.some(artist => contains(artist, term));
        // NetEase suggests other songs by the artist even for very specific queries.
        // Album words may narrow a title match but cannot establish it.
        const matches = titleTerms.every(inTitle) && (
            (terms.some(inTitle) && terms.every(term => inTitle(term) || inArtist(term) || contains(album, term)))
            || terms.every(inArtist)
        );
        const priority = exactPair(primaryArtists) ? 6 : exactPair(artists) ? 5 : exactTitle ? 4
            : primaryArtists.includes(phrase) ? 3 : exactArtist ? 2
            : terms.some(inArtist) && terms.some(inTitle) ? 2 : 1;
        // Local tags often include extra performers or release notes. Only relax
        // those constraints when no full match exists, retaining the song title.
        const titleMatch = titleTerms.length
            ? titleTerms.every(inTitle)
            : titles.some(title => title.length >= 2 && (phrase.startsWith(title + ' ') || phrase.endsWith(' ' + title)));
        return { row, matches, titleMatch, priority };
    });
    const strict = ranked.filter(item => item.matches);
    return (strict.length ? strict : ranked.filter(item => item.titleMatch))
        .sort((a, b) => b.priority - a.priority)
        .map(item => item.row);
}
