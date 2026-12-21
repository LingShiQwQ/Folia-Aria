interface Point { x: number; y: number }
interface Box { viewportWidth: number; viewportHeight: number; cardWidth: number; cardHeight: number }

// Keep the axes independent. A vertical pan across staggered rows must not
// change either edge of the horizontal window. Leave room for scale 1.1.
export function gridWindow(previous: Point | null, x: number, y: number, box: Box, sx: number, sy: number) {
    const horizontal = Math.min(160, 200 - box.cardWidth * 0.05 - 24);
    const vertical = Math.min(220, 275 - box.cardHeight * 0.05 - 24);
    if (previous) {
        if (Math.abs(x - previous.x) < horizontal) x = previous.x;
        if (Math.abs(y - previous.y) < vertical) y = previous.y;
        if (x === previous.x && y === previous.y) return null;
    }
    const width = (box.viewportWidth + box.cardWidth) / 2 + 200;
    const height = (box.viewportHeight + box.cardHeight) / 2 + 275;
    // In cube space z = y/sy and x = x/sx - z/2. Allow one cell for rounding.
    const ring = Math.ceil(Math.max(height / sy, width / sx + height / sy / 2)) + 1;
    return { x, y, width, height, ring, radius: Math.hypot(width, height) + 1 };
}
