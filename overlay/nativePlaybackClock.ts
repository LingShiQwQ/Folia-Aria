export interface IosPlaybackSnapshot {
    trackId?: string;
    queueItemId?: string;
    ref?: string;
    generation: number;
    sequence: number;
    state: 'idle' | 'loading' | 'playing' | 'paused' | 'waiting' | 'ended' | 'failed';
    position?: number;
    duration?: number;
    rate?: number;
    wantsPlayback?: boolean;
    interrupted?: boolean;
    automatic?: boolean;
    queueEnded?: boolean;
    error?: string;
    handoffTrackId?: string;
    handoffQueueItemId?: string;
    handoffSequence?: number;
}

export function createNativePlaybackClock() {
    let snapshot: IosPlaybackSnapshot | null = null;
    let receivedAt = 0;
    return {
        get snapshot() { return snapshot; },
        accept(next: IosPlaybackSnapshot, now: number) {
            if (snapshot && (next.generation < snapshot.generation || next.sequence <= snapshot.sequence)) return false;
            snapshot = next;
            receivedAt = now;
            return true;
        },
        position(trackId: string, generation: number, now: number) {
            if (snapshot?.trackId !== trackId || snapshot.generation !== generation) return null;
            const position = snapshot.position ?? 0;
            const seconds = snapshot.state === 'playing'
                ? position + Math.max(0, now - receivedAt) / 1000 * (snapshot.rate ?? 0)
                : position;
            return Math.max(0, snapshot.duration ? Math.min(snapshot.duration, seconds) : seconds);
        },
    };
}
