// Both range controls receive input before pointerup on a drag, but WebKit can
// deliver the final input after pointerup on a tap.
export function createRangeSeekGesture() {
    let initial: number | null = null;
    let releasedAt: number | null = null;
    let committed: number | null = null;
    return {
        get dragging() { return initial !== null; },
        start(value: number) {
            initial = value;
            releasedAt = null;
            committed = null;
        },
        reset() {
            initial = null;
            releasedAt = null;
            committed = null;
        },
        input(value: number, commit: (value: number, releasedAt?: number) => void) {
            if (initial !== null || (releasedAt !== null && committed === value)) return;
            commit(value, releasedAt ?? undefined);
            committed = value;
        },
        release(value: number, commit: (value: number, releasedAt?: number) => void) {
            if (initial === null) return;
            releasedAt = performance.now();
            const changed = initial !== value;
            initial = null;
            if (changed) {
                commit(value, releasedAt);
                committed = value;
            }
        },
    };
}
