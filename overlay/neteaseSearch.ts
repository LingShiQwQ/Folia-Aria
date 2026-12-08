interface SearchSong {
    name: string;
    artists?: { name: string }[];
    album?: { name: string };
    alias?: string[];
    transNames?: string[];
}

function words(value: string) {
    return value.normalize('NFKC').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
}

export function rankNeteaseSongs<T extends SearchSong>(rows: T[], query: string): T[] {
    const terms = words(query);
    if (!terms.length) return rows;
    const phrase = terms.join(' ');
    const ranked = rows.map(row => {
        const titles = [row.name, ...(row.alias ?? []), ...(row.transNames ?? [])].map(title => words(title).join(' '));
        const artists = (row.artists ?? []).map(artist => words(artist.name).join(' '));
        const fields = [...titles, ...artists, words(row.album?.name ?? '').join(' ')];
        const matched = terms.filter(term => fields.some(field => field.includes(term))).length;
        const exact = titles.some(title => title === phrase || artists.some(artist =>
            phrase === title + ' ' + artist || phrase === artist + ' ' + title));
        return { row, matched, exact };
    });
    return ranked.filter(item => item.matched > 0)
        .sort((a, b) => b.matched - a.matched || Number(b.exact) - Number(a.exact))
        .map(item => item.row);
}
