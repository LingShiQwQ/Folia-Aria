import { useLayoutEffect, useMemo, useRef, type MutableRefObject } from 'react';
import { cancelFrame, frame, type MotionValue } from 'framer-motion';

export function useIosGridMotion(
    x: MotionValue<number>, y: MotionValue<number>, dragging: MutableRefObject<boolean>,
    moving: MutableRefObject<boolean>, commit: () => void,
) {
    const latest = useRef(commit);
    useLayoutEffect(() => { latest.current = commit; });
    const control = useMemo(() => {
        let timer: number | undefined;
        let active = false;
        let pressed = false;
        const cancel = () => window.clearTimeout(timer);
        const settle = () => {
            if (!active || pressed || dragging.current || !moving.current) return;
            if (x.isAnimating() || y.isAnimating()) {
                schedule();
                return;
            }
            moving.current = false;
            latest.current();
        };
        function schedule() {
            cancel();
            if (active && !pressed && !dragging.current) timer = window.setTimeout(settle, 80);
        }
        const start = () => {
            if (moving.current && (x.isAnimating() || y.isAnimating())) return;
            moving.current = true;
            schedule();
        };
        const pointerUp = () => {
            pressed = false;
            schedule();
        };
        const release = () => {
            pressed = dragging.current = false;
            schedule();
        };
        return {
            press() {
                pressed = true;
                cancel();
            },
            begin() {
                dragging.current = true;
                start();
            },
            release,
            attach() {
                active = true;
                const unsubscribe = [x, y].flatMap(axis => [
                    axis.on('animationStart', start),
                    axis.on('animationComplete', schedule),
                    axis.on('animationCancel', schedule),
                    axis.on('change', start),
                ]);
                window.addEventListener('pointerup', pointerUp);
                window.addEventListener('pointercancel', release);
                window.addEventListener('blur', release);
                return () => {
                    active = false;
                    cancel();
                    window.removeEventListener('pointerup', pointerUp);
                    window.removeEventListener('pointercancel', release);
                    window.removeEventListener('blur', release);
                    unsubscribe.forEach(fn => fn());
                    moving.current = dragging.current = false;
                };
            },
        };
    }, [x, y, dragging, moving]);
    useLayoutEffect(control.attach, [control]);
    return control;
}

// Repaint the committed nodes with the latest camera before the first paint.
// The pending React transition may already be targeting a different window.
export function useIosGridPaint(
    x: MotionValue<number>, y: MotionValue<number>, moving: MutableRefObject<boolean>,
    paint: (moving: boolean) => void, cards: unknown,
) {
    const latest = useRef(paint);
    useLayoutEffect(() => { latest.current = paint; });
    useLayoutEffect(() => { latest.current(moving.current); }, [cards, moving]);
    useLayoutEffect(() => {
        const pan = () => latest.current(true);
        const update = () => { frame.preRender(pan); };
        const stopX = x.on('change', update);
        const stopY = y.on('change', update);
        return () => {
            stopX();
            stopY();
            cancelFrame(pan);
        };
    }, [x, y]);
}
