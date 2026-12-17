import { useEffect, useMemo, useState } from 'react';
import { getSizedCoverUrl } from '../../../utils/coverUrl';
import { BRAVAIS_REFLOW_MS } from './bravaisReflowMotion';

// Use the original slot, not the changing rectangle of a neighbour making room.
// On a 3x phone a two-cell tile is 137 CSS pixels across.
export function useIosBravaisArtwork(cover: string | undefined, slotPixels: number, expanded: boolean) {
    const previewSize = slotPixels <= 416 ? 256 : 512;
    const preview = useMemo(() => getSizedCoverUrl(cover, previewSize), [cover, previewSize]);
    const detail = useMemo(() => expanded ? getSizedCoverUrl(cover, 1024) : '', [cover, expanded]);
    const [decoded, setDecoded] = useState('');

    useEffect(() => {
        setDecoded('');
        if (!detail || detail === preview) return;
        // Keep the existing bitmap through the spring. Quickly crossing several
        // tracks should not start a full set of high-resolution ImageIO jobs.
        let image: HTMLImageElement | undefined;
        const timer = window.setTimeout(() => {
            image = new Image();
            image.decoding = 'async';
            image.src = detail;
            void image.decode().then(() => {
                if (image) setDecoded(detail);
            }, () => { /* Keep the preview if the larger variant fails. */ });
        }, BRAVAIS_REFLOW_MS);
        return () => {
            window.clearTimeout(timer);
            image?.removeAttribute('src');
            image = undefined;
        };
    }, [detail, preview]);

    return detail && decoded === detail ? detail : preview;
}
