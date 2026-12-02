/** Keep each occurrence addressable while metadata is refreshed or other songs move. */
export function iosQueueItemIds(trackIds: readonly string[]): string[] {
    const occurrences = new Map<string, number>();
    return trackIds.map(trackId => {
        const index = occurrences.get(trackId) ?? 0;
        occurrences.set(trackId, index + 1);
        return JSON.stringify([trackId, index]);
    });
}
