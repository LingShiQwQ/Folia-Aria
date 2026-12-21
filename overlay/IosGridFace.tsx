import { memo, useCallback, useLayoutEffect, useMemo, useRef, type HTMLAttributes, type MutableRefObject, type ReactElement } from 'react';
import { motion, type HTMLMotionProps } from 'framer-motion';
import { playFlyIn } from '../transitions/morphFlyIn';

import type { HexCardFrameStyleCache } from '../shared/hexCardTransform';

// A viewport change only needs to build the incoming cards. Keep the existing
// motion wrappers and their handlers when the card model has not changed.
export const IosGridCell = memo(function IosGridCell({ index, renderCard }: {
    index: number;
    renderCard: (index: number) => ReactElement | null;
}) {
    return renderCard(index);
});

type FrameProps = HTMLAttributes<HTMLDivElement> & {
    index: number;
    nodes: MutableRefObject<(HTMLDivElement | null)[]>;
    caches: MutableRefObject<(HexCardFrameStyleCache | undefined)[]>;
};

// React owns identity and layout. The pre-paint pass exclusively owns the
// dynamic styles, including the first frame after a transition commits.
export function IosGridFrame({ index, nodes, caches, ...props }: FrameProps) {
    const bind = useCallback((node: HTMLDivElement | null) => {
        nodes.current[index] = node;
        caches.current[index] = node ? {} : undefined;
    }, [index, nodes, caches]);
    return <div {...props} ref={bind}
        className="absolute select-none pointer-events-auto folia-grid-card-frame"
        style={{ transformOrigin: 'center center', contain: 'layout style',
            backfaceVisibility: 'hidden', perspective: '1200px' }} />;
}

type Props = HTMLMotionProps<'div'> & {
    removing: boolean;
    fly: Parameters<typeof playFlyIn>[1] | null;
};

// A first-appearance decision can outlive the actual animation by minutes.
// Keep ownership on the mounted face, independent of parent list re-renders.
export function IosGridFace({ removing, fly, animate, ...props }: Props) {
    const face = useRef<HTMLDivElement>(null);
    const entrance = useRef({ fly, flip: Boolean(props.initial) });
    const finish = useRef<() => void>(() => {});
    // The animation targets are constant within each phase. Motion reports
    // this object back on completion, including after an interruption.
    const phase = useMemo(() => animate, [removing]);
    useLayoutEffect(() => {
        const node = face.current!;
        const frame = node.parentElement!;
        const first = entrance.current;
        entrance.current = { fly: null, flip: false };
        if (!removing && !first.fly && !first.flip) return;
        frame.setAttribute('data-ios-flip', '');
        node.style.willChange = 'transform, opacity';
        let live = true;
        const stop = () => {
            if (!live) return;
            live = false;
            frame.removeAttribute('data-ios-flip');
            node.style.removeProperty('will-change');
            window.clearTimeout(timer);
        };
        // Motion may omit completion on a cancelled or reduced-motion tween.
        const timer = window.setTimeout(stop, 1000);
        const animation = !removing && first.fly ? playFlyIn(node, first.fly) : undefined;
        finish.current = animation ? () => {} : stop;
        if (animation) void animation.finished.then(stop, stop);
        return () => {
            stop();
            animation?.cancel();
        };
    }, [phase, removing]);
    return <motion.div {...props} ref={face} animate={phase}
        onAnimationComplete={definition => { if (definition === phase) finish.current(); }} />;
}
