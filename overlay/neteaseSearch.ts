interface SearchSong {
    name: string;
    artists?: { name: string }[];
    album?: { name: string };
    alias?: string[];
    transNames?: string[];
    tns?: string[];
    alia?: string[];
}

function words(value: string) {
    return value.normalize('NFKC').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
}

function contains(field: string, term: string) {
    // Keep short Latin words and track numbers from matching inside unrelated words.
    return /^[a-z0-9]{1,2}$/.test(term) ? field.split(' ').includes(term) : field.includes(term);
}

export function rankNeteaseSongs<T extends SearchSong>(rows: T[], query: string, requiredTitle = ''): T[] {
    const terms = words(query);
    if (!terms.length) return query.trim() ? rows.filter(row => row.name.trim() === query.trim()) : [];
    const phrase = terms.join(' ');
    const titleTerms = words(requiredTitle);
    const ranked = rows.map(row => {
        const titles = [row.name, ...(row.alias ?? []), ...(row.transNames ?? []), ...(row.tns ?? []), ...(row.alia ?? [])]
            .map(title => words(title).join(' ')).filter(Boolean);
        const artists = (row.artists ?? []).map(artist => words(artist.name).join(' '));
        const album = words(row.album?.name ?? '').join(' ');
        const exactPair = titles.some(title => artists.some(artist =>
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
        const priority = exactPair ? 5 : exactTitle ? 4 : exactArtist ? 3
            : terms.some(inArtist) && terms.some(inTitle) ? 2 : 1;
        return { row, matches, priority };
    });
    return ranked.filter(item => item.matches)
        .sort((a, b) => b.priority - a.priority)
        .map(item => item.row);
}
