interface Point { x: number; y: number }
interface Box { viewportWidth: number; viewportHeight: number; cardWidth: number; cardHeight: number }

// Check each axis independently, before the 96px paint buffer reaches the
// edge of the mounted cards. Only a change of actual indexes reaches React.
export function gridWindow(previous: Point | null, x: number, y: number, box: Box, sx: number, sy: number) {
    if (previous) {
        if (Math.abs(x - previous.x) < 88) x = previous.x;
        if (Math.abs(y - previous.y) < 120) y = previous.y;
        if (x === previous.x && y === previous.y) return null;
    }
    const width = (box.viewportWidth + box.cardWidth) / 2 + 184;
    const height = (box.viewportHeight + box.cardHeight) / 2 + 232;
    // In cube space z = y/sy and x = x/sx - z/2. Allow one cell for rounding.
    const ring = Math.ceil(Math.max(height / sy, width / sx + height / sy / 2)) + 1;
    const capacity = Math.ceil(4 * width * height / (sx * sy)) + 10;
    return { x, y, width, height, ring, radius: Math.hypot(width, height) + 1, capacity };
}

// Keep nearby, already mounted cards for reversals. Never evict an incoming
// card to make room for a cached one, or carry a fallback across empty space.
export function retainGridCards(
    required: number[], previous: readonly number[], coords: readonly { baseX: number; baseY: number }[],
    window: NonNullable<ReturnType<typeof gridWindow>>, sx: number, sy: number,
) {
    const budget = Math.min(14, window.capacity - required.length);
    if (!required.length || budget <= 0) return required;
    const inside = new Set(required);
    const candidates: { index: number; distance: number }[] = [];
    for (const index of previous) {
        const coord = coords[index];
        if (!coord || inside.has(index)) continue;
        const distance = Math.max(
            (Math.abs(coord.baseX - window.x) - window.width) / sx,
            (Math.abs(coord.baseY - window.y) - window.height) / sy,
        );
        if (distance <= 1.5) candidates.push({ index, distance });
    }
    if (!candidates.length) return required;
    candidates.sort((a, b) => a.distance - b.distance);
    return required.concat(candidates.slice(0, budget).map(card => card.index)).sort((a, b) => a - b);
}
