// Seek commands can advance by less than one frame, even within a line.
export let seekRevision = 0;
export function noteLatticeSeek() { seekRevision++; }

// Only the lyric renderer's steady clock notifications are coalesced. Input
// changes, spring continuations and visibility changes always win the next RAF.
export function createIosLatticeFrames(draw: (delta: number) => boolean, interval: () => number,
    urgent: () => boolean, request = requestAnimationFrame, cancel = cancelAnimationFrame) {
    let frame: number | null = null;
    let previous: number | null = null;
    let deadline = 0;
    let forced = false, visible = true, destroyed = false;

    const clock = () => {
        if (visible && !destroyed && frame === null) frame = request(tick);
    };
    const wake = () => { forced = true; clock(); };
    const tick: FrameRequestCallback = now => {
        frame = null;
        if (destroyed || !visible) return;
        const step = interval();
        if (!forced && now + 0.5 < deadline && !urgent()) {
            clock();
            return;
        }
        // Accumulate deadlines, avoiding a catch-up burst after a stall.
        deadline = (forced || now < deadline - 0.5 || now >= deadline + step ? now : deadline) + step;
        forced = false;
        const dt = previous === null ? 1 / 60 : Math.min(0.05, (now - previous) / 1000);
        previous = now;
        if (draw(dt)) wake();
    };
    const stop = () => {
        if (frame !== null) cancel(frame);
        frame = null;
        previous = null;
        deadline = 0;
        forced = false;
    };
    return {
        clock, wake,
        setVisible(value: boolean) { visible = value; if (value) wake(); else stop(); },
        destroy() { destroyed = true; stop(); },
    };
}
