/** Assign an identity to each queue row. Edits carry the ID with the surviving row. */
export function identifyIosQueue<T extends { iosQueueItemId?: string }>(
    previous: T[], next: T[], keyOf: (song: T) => string,
): T[] {
    if (previous === next) return next;
    const reserved = new Set(next.map(song => song.iosQueueItemId));
    const remaining = new Map<string, string[]>();
    // Reverse order so pop() reuses the first unmatched occurrence after a metadata rebuild.
    for (let index = previous.length - 1; index >= 0; index--) {
        const song = previous[index];
        const id = song.iosQueueItemId;
        if (!id || reserved.has(id)) continue;
        const key = keyOf(song);
        const ids = remaining.get(key) ?? [];
        ids.push(id);
        remaining.set(key, ids);
    }
    const used = new Set<string>();
    return next.map(song => {
        if (song.iosQueueItemId && !used.has(song.iosQueueItemId)) {
            used.add(song.iosQueueItemId);
            return song;
        }
        const id = remaining.get(keyOf(song))?.pop() ?? crypto.randomUUID();
        used.add(id);
        return { ...song, iosQueueItemId: id };
    });
}
