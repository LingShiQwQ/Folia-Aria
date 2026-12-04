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
    seek?: { id: string; serial: number; target: number; phase: 'pending' | 'completed' | 'cancelled' | 'failed' };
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
    let preview: { id: string; target: number; trackId: string; generation?: number } | null = null;
    function confirmedPosition(current: IosPlaybackSnapshot, now: number) {
        const position = current.position ?? 0;
        const seconds = current.state === 'playing'
            ? position + Math.max(0, now - receivedAt) / 1000 * (current.rate ?? 0)
            : position;
        return Math.max(0, current.duration ? Math.min(current.duration, seconds) : seconds);
    }
    return {
        get snapshot() { return snapshot; },
        accept(next: IosPlaybackSnapshot, now: number) {
            if (snapshot && (next.generation < snapshot.generation || next.sequence <= snapshot.sequence)) return false;
            if (preview && (next.seek?.id === preview.id
                || (preview.generation !== undefined && next.generation > preview.generation))) {
                preview = null;
            }
            snapshot = next;
            receivedAt = now;
            return true;
        },
        position(trackId: string, generation: number, now: number) {
            if (snapshot?.trackId !== trackId || snapshot.generation !== generation) return null;
            return confirmedPosition(snapshot, now);
        },
        beginSeek(id: string, target: number, trackId: string, generation?: number) {
            preview = { id, target, trackId, generation };
        },
        clearSeek(id?: string) {
            if (!preview || (id !== undefined && preview.id !== id)) return false;
            preview = null;
            return true;
        },
        displayPosition(trackId: string, generation: number | undefined, now: number) {
            if (preview?.trackId === trackId && (preview.generation === undefined || preview.generation === generation)) {
                return preview.target;
            }
            if (snapshot?.trackId !== trackId || snapshot.generation !== generation) return null;
            return snapshot.seek?.phase === 'pending' ? snapshot.seek.target : confirmedPosition(snapshot, now);
        },
    };
}
