import { useLayoutEffect, useMemo, useState, type RefObject } from 'react';
import { getSizedCoverUrl } from '../utils/coverUrl';
import { artworkQueue } from './iosArtworkQueue';
import { useWallPressure } from './iosWallPower';

const previews = artworkQueue(5);
const details = artworkQueue(1);

export function useIosWallArtwork(
    cover: string | undefined, pixels: number, settled: boolean,
    element?: RefObject<HTMLElement | null>, delay = 0, previewMargin?: number,
) {
    const pressure = useWallPressure();
    const [visible, setVisible] = useState(!element);
    const [shown, show] = useState({ cover, url: '' });
    const size = pixels <= 256 ? 256 : 512;
    const preview = useMemo(() => getSizedCoverUrl(cover, size), [cover, size]);
    const upgrade = visible && settled && pressure < 2;
    const detail = useMemo(() => upgrade ? getSizedCoverUrl(cover, 1024) : '', [cover, upgrade]);
    const current = shown.cover === cover ? shown.url : '';
    // Bravais keeps both halves of the wall laid out beyond the viewport.
    // Limit artwork independently of hit testing, reflow and camera culling.
    // An expanded card still needs actual intersection for its detail image.
    const margin = !settled && !pressure ? previewMargin ?? 0 : 0;

    useLayoutEffect(() => {
        const node = element?.current;
        if (!node || !cover) return;
        const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), {
            // The field clips its children before the viewport margin applies.
            root: margin ? node.closest('.lattice-field') : null,
            rootMargin: `${margin}px`,
        });
        observer.observe(node);
        return () => observer.disconnect();
    }, [element, cover, margin]);

    useLayoutEffect(() => {
        if (!cover || !preview || (previewMargin !== undefined && !visible && !settled)) {
            if (shown.url) show({ cover, url: '' });
            return;
        }
        // Decode the preview first. Keep the existing picture until a decoded
        // replacement is available, even when returning from the detail gear.
        const high = Boolean(detail && current);
        const url = high ? detail : preview;
        if (current === url || (!visible && pressure && !current)) return;
        let live = true;
        let unsubscribe: (() => void) | undefined;
        const start = () => {
            unsubscribe = (high ? details : previews)(url, visible ? 1 : 0, ok => {
                if (!live) return;
                if (ok) show({ cover, url });
                else if (!high && current) show({ cover, url: '' });
            });
        };
        // One turn for IntersectionObserver to promote on-screen previews.
        const wait = high ? delay : visible || current ? 0 : 65;
        const timer = wait ? window.setTimeout(start, wait) : undefined;
        if (!wait) start();
        return () => {
            live = false;
            window.clearTimeout(timer);
            unsubscribe?.();
        };
    }, [cover, current, delay, detail, pressure, preview, previewMargin, settled, shown.url, visible]);
    return current;
}
