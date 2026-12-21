import type { RefObject } from 'react';
import { useIosWallArtwork } from '../../../services/useIosWallArtwork';
import { BRAVAIS_REFLOW_MS } from './bravaisReflowMotion';

// Preserve the original preview buckets and the single reflow delay.
export function useIosBravaisArtwork(cover: string | undefined, slotPixels: number, expanded: boolean, element: RefObject<HTMLElement | null>) {
    return useIosWallArtwork(cover, slotPixels <= 416 ? 256 : 512, expanded, element, BRAVAIS_REFLOW_MS, 112);
}
