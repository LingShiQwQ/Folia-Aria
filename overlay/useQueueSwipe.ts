import { useEffect, useLayoutEffect, useRef, useState, type FocusEvent, type MouseEvent, type PointerEvent } from 'react';
import './iosQueueSwipe.css';

const ACTIONS_WIDTH = 3 * 44;
const SLOP = 8;
const SNAP = 36;

type Gesture = {
    id: number;
    x: number;
    y: number;
    axis?: 'x' | 'y';
};

export function useQueueSwipe(item: string | object) {
    const row = useRef<HTMLDivElement>(null);
    const gesture = useRef<Gesture | null>(null);
    const suppressClick = useRef(false);
    const [touch, setTouch] = useState(false);
    const [open, setOpen] = useState(false);
    const [width, setWidth] = useState<number | null>(null);

    // react-window 按位置复用行，队列改序后不能把操作栏留给另一首歌。
    useLayoutEffect(() => {
        gesture.current = null;
        setWidth(null);
        setOpen(false);
    }, [item]);

    useEffect(() => {
        // 避免浏览器将横扫当成惯性滚动，吞掉紧接着点按钮的 click。纵向仍交给列表。
        const element = row.current;
        const preventFling = (event: TouchEvent) => {
            if (event.cancelable && gesture.current?.axis === 'x') event.preventDefault();
        };
        element?.addEventListener('touchmove', preventFling, { passive: false });
        return () => element?.removeEventListener('touchmove', preventFling);
    }, []);

    useEffect(() => {
        if (!open) return;
        const close = () => setOpen(false);
        const outside = (event: globalThis.PointerEvent) => {
            if (!row.current?.contains(event.target as Node)) close();
        };
        document.addEventListener('pointerdown', outside, true);
        const list = row.current?.parentElement;
        list?.addEventListener('scroll', close);
        return () => {
            document.removeEventListener('pointerdown', outside, true);
            list?.removeEventListener('scroll', close);
        };
    }, [open]);

    function onPointerDown(event: PointerEvent<HTMLDivElement>) {
        if (!event.isPrimary) return;
        suppressClick.current = false;
        if (event.pointerType === 'mouse') return;
        setTouch(true);
        gesture.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
    }

    function onPointerMove(event: PointerEvent<HTMLDivElement>) {
        const start = gesture.current;
        if (!start || start.id !== event.pointerId) return;
        const dx = start.x - event.clientX;
        const dy = start.y - event.clientY;
        if (!start.axis) {
            if (Math.max(Math.abs(dx), Math.abs(dy)) < SLOP) return;
            start.axis = Math.abs(dx) > Math.abs(dy) * 1.25 ? 'x' : 'y';
            suppressClick.current = true;
        }
        if (start.axis === 'x') {
            setWidth(Math.min(ACTIONS_WIDTH, Math.max(0, (open ? ACTIONS_WIDTH : 0) + dx)));
        }
    }

    function finish(event: PointerEvent<HTMLDivElement>) {
        const start = gesture.current;
        if (!start || start.id !== event.pointerId) return;
        gesture.current = null;
        setWidth(null);
        if (event.type === 'pointercancel' || start.axis === 'y') {
            setOpen(false);
        } else if (start.axis === 'x') {
            const dx = start.x - event.clientX;
            setOpen(open ? dx > -SNAP : dx >= SNAP);
        } else if (open && !(event.target as Element).closest('button')) {
            // 快速滑动后浏览器可能不派发 click。点标题在抬手时收起，并拦住可能补发的播放。
            suppressClick.current = true;
            setOpen(false);
        }
    }

    function onClickCapture(event: MouseEvent<HTMLDivElement>) {
        // 滑动结束可能补发 click，连从按钮上起手的滑动也不能触发操作。
        if (event.detail && suppressClick.current) {
            event.stopPropagation();
            return;
        }
        if (open) {
            setOpen(false);
            if (!(event.target as Element).closest('button')) event.stopPropagation();
        }
    }

    return {
        row: {
            ref: row,
            'data-ios-queue-row': open ? 'open' : 'closed',
            onPointerEnter: (event: PointerEvent<HTMLDivElement>) => {
                if (event.pointerType === 'mouse') setTouch(false);
            },
            onFocusCapture: (event: FocusEvent<HTMLDivElement>) => {
                if (event.target.matches(':focus-visible')) setTouch(false);
            },
            onPointerDown, onPointerMove, onPointerUp: finish, onPointerCancel: finish, onClickCapture,
        },
        actions: {
            'data-ios-queue-actions': touch || open ? (width === null ? 'idle' : 'drag') : undefined,
            style: touch || open ? { width: width ?? (open ? ACTIONS_WIDTH : 0) } : undefined,
        },
    };
}
