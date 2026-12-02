let nextGesture = 0;

/** Match the visible progress track, with the same 100 ms steps as the range input. */
export function rangePosition(clientX: number, left: number, width: number, duration: number): number {
    if (width <= 0 || !Number.isFinite(duration) || duration <= 0) return 0;
    const fraction = Math.max(0, Math.min(1, (clientX - left) / width));
    if (fraction === 1) return duration;
    return Math.min(duration, Math.round(fraction * duration * 10) / 10);
}

export function createRangeSeekGesture() {
    let activePointer: number | null = null;
    let gestureId = 0;
    let ignorePointerInput = false;
    return {
        start(pointer: number) {
            if (activePointer !== null) return false;
            activePointer = pointer;
            ignorePointerInput = true;
            gestureId = ++nextGesture;
            return true;
        },
        owns(pointer: number) { return activePointer === pointer; },
        acceptsInput() { return !ignorePointerInput; },
        allowKeyboardInput() {
            if (activePointer === null) ignorePointerInput = false;
        },
        finish(pointer: number, afterPaint: (reset: () => void) => void) {
            if (pointer !== activePointer) return null;
            activePointer = null;
            const finished = gestureId;
            // A WebKit range may emit its final input after pointerup.
            afterPaint(() => { if (gestureId === finished) ignorePointerInput = false; });
            return finished;
        },
    };
}
