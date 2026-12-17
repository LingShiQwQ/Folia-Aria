// The iOS app renders the same collection in two different suites. Keep
// their patches local to these surfaces, away from the player and queue.
export function patchLibraryMotion(replace) {
    const bravais = 'src/library/suites/bravais/';
    const tile = bravais + 'BravaisTile.tsx';
    const driver = bravais + 'useBravaisReflowDriver.ts';
    const grid = 'src/library/suites/grid/collection/GridView.tsx';
    const host = 'src/library/app/GridViewOverlayHost.tsx';

    // Both halves of the wall already have a camera transform. Reuse its
    // raster scale instead of forcing a separate 3D layer for every tile.
    replace(tile, "import { useWallPosterArtwork }",
        "import { useIosBravaisArtwork } from './useIosBravaisArtwork';\nimport { useWallPosterArtwork }");
    replace(tile, '    pixelScale: number;', '    pixelScale: number;\n    slotPixels: number;');
    replace(tile, '    pixelScale,', '    pixelScale,\n    slotPixels,');
    replace(bravais + 'BravaisWall.tsx', 'pixelScale={pixelScale}',
        'pixelScale={pixelScale}\n                slotPixels={Math.max(slot.width, slot.height) * pixelScale}');
    replace(tile, `    const coverUrl = useWallPosterArtwork(
        face.seeThrough ? undefined : display?.coverUrl,
        Math.max(rect.width, rect.height) * pixelScale,
    );`, `    const coverUrl = useIosBravaisArtwork(
        face.seeThrough ? undefined : display?.coverUrl, slotPixels, expanded,
    );`);
    replace(tile, '        (art?.mode === \'mosaic\' ? BRAVAIS_ALBUM_MOSAIC_PX : Math.max(rect.width, rect.height) * 2.75) * pixelScale,',
        "        art?.mode === 'mosaic' ? BRAVAIS_ALBUM_MOSAIC_PX * pixelScale : Math.min(512, slotPixels * 2.75),");
    replace(tile, 'transform: `translate3d(${rect.x}px, ${rect.y}px, 0)`,',
        'transform: `translate(${rect.x}px, ${rect.y}px)`,\n        transformOrigin: \'0 0\',');

    // React owns the final dimensions. Interpolate the same rectangles as
    // the plate holes, including when another tap interrupts the spring.
    replace(driver, `const writeTileRect = (tile: HTMLElement, rect: PlateRect) => {
    tile.style.transform = \`translate3d(\${rect.x}px, \${rect.y}px, 0)\`;
    tile.style.width = \`\${rect.width}px\`;
    tile.style.height = \`\${rect.height}px\`;
};`, `const writeTileRect = (tile: HTMLElement, rect: PlateRect, target: PlateRect = rect) => {
    const translation = \`translate(\${rect.x}px, \${rect.y}px)\`;
    tile.style.transform = rect === target || !target.width || !target.height
        ? translation
        : \`\${translation} scale(\${rect.width / target.width}, \${rect.height / target.height})\`;
};`);
    replace(driver, '                writeTileRect(tile, rect);',
        '                writeTileRect(tile, rect, track.to);');
    replace(driver, "                else tile.setAttribute(BRAVAIS_REFLOWING_ATTRIBUTE, '');",
        "                else if (!tile.hasAttribute(BRAVAIS_REFLOWING_ATTRIBUTE)) tile.setAttribute(BRAVAIS_REFLOWING_ATTRIBUTE, '');");
    const stage = bravais + 'BravaisStage.tsx';
    replace(stage, '    const platesRef = useRef(plates);',
        `    useEffect(() => {
        if (!isIosNativeRuntime() || !focus.expandedSlotKey) return;
        const tiles = fieldRef.current?.querySelectorAll('[data-bravais-slot]').length;
        traceIosLifecycle(\`bravais:expand tiles=\${tiles} backdrop=\${backdropOpen}\`);
    }, [focus.expandedSlotKey, backdropOpen]);
    const platesRef = useRef(plates);`);

    // The full-screen Grid collection has an opaque background. Let the
    // existing 300ms occlusion gate release the hidden visualizer. Never
    // take ownership from a stage (e.g. a transparent Bravais wall).
    replace(host, "import { getLocalCoverAssetUrl } from '../../services/localCoverAssetUrl';",
        `import { getLocalCoverAssetUrl } from '../../services/localCoverAssetUrl';
import { isIosPlatform } from '../../services/iosRuntime';
import { useLibraryPlayerOcclusionReporter } from './useLibraryPlayerOcclusionReporter';`);
    replace(host, '    const matchingSongAssignment = matchingSongId',
        `    const opaqueGrid = isIosPlatform() && !stage && Boolean(displaySelectedCollection)
        && transitionSurface === 'collection' && transitionOwner.suiteId === 'grid';
    const { reportPlayerOcclusion } = useLibraryPlayerOcclusionReporter(opaqueGrid ? 'grid' : null);
    useEffect(() => {
        if (opaqueGrid) reportPlayerOcclusion(true);
    }, [opaqueGrid, reportPlayerOcclusion]);

    const matchingSongAssignment = matchingSongId`);

    // Nearby images are already requested by <img>. fetch() on a custom
    // WKURLSchemeHandler competes with those images on the single ImageIO queue.
    replace('src/hooks/useLocalCoverPreloader.ts', '  renderedIndexes: number[],\n): void => {',
        '  renderedIndexes: number[],\n  enabled = true,\n): void => {');
    replace('src/hooks/useLocalCoverPreloader.ts', '    const indexes = new Set<number>();',
        '    if (!enabled) return [];\n    const indexes = new Set<number>();');
    replace('src/hooks/useLocalCoverPreloader.ts', '[coverCount, getCoverUrl, renderedIndexes]',
        '[enabled, coverCount, getCoverUrl, renderedIndexes]');
    replace(grid, 'useLocalCoverPreloader(gridItems.length, getItemCoverUrl, renderedIndexes);',
        'useLocalCoverPreloader(gridItems.length, getItemCoverUrl, renderedIndexes, !isIosNativeRuntime());');

    replace(grid, 'className="absolute select-none pointer-events-auto folia-grid-card-frame"',
        'data-ios-flip={isRemovingTrack || animateEntrance || isMorphFlyIn || undefined}\n                    className="absolute select-none pointer-events-auto folia-grid-card-frame"');
    // A drag only needs to move and shade cards. Z order and inherited
    // button variables fan out to the entire card subtree in WebKit.
    const styles = 'src/library/suites/grid/shared/hexCardTransform.ts';
    replace(styles, '    cache: HexCardFrameStyleCache\n): boolean => {',
        '    cache: HexCardFrameStyleCache,\n    moving = false,\n): boolean => {');
    replace(styles, '    if (cache.zIndex !== frame.zIndex) {',
        `    if (moving && cache.playPointerEvents === frame.playPointerEvents
        && cache.queuePointerEvents === frame.queuePointerEvents) return didWrite;

    if (cache.zIndex !== frame.zIndex) {`);
    // Match the canvas's Motion render pass. A second requestAnimationFrame
    // leaves card falloff one frame behind the finger, including during inertia.
    replace(grid, 'import { motion, useMotionValue, animate, AnimatePresence, useDragControls, useIsPresent }',
        'import { frame, cancelFrame, motion, useMotionValue, animate, AnimatePresence, useDragControls, useIsPresent }');
    replace(grid, `        let rafId: number | null = null;

        const update = () => {
            if (rafId !== null) return;
            rafId = requestAnimationFrame(() => {
                rafId = null;`,
        `        let settleTimer: number | undefined;
        const paintCards = (moving: boolean) => {`);
    replace(grid, 'applyHexCardFrameStyles(el, frame, cache);', 'applyHexCardFrameStyles(el, frame, cache, moving);');
    replace(grid, `                focusedIndexRef.current = closestIdx;
            });
        };

        // Run once immediately to position all cards
        update();`, `                focusedIndexRef.current = closestIdx;
        };
        const settle = () => paintCards(false);
        const pan = () => {
            paintCards(true);
            window.clearTimeout(settleTimer);
            settleTimer = window.setTimeout(settle, 80);
        };
        const update = () => { frame.preRender(pan); };
        settle();`);
    replace(grid, '            if (rafId !== null) cancelAnimationFrame(rafId);',
        '            window.clearTimeout(settleTimer);\n            cancelFrame(pan);');
}
