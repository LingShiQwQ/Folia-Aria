// The iOS app renders the same collection in two different suites. Keep
// their patches local to these surfaces, away from the player and queue.
export function patchLibraryMotion(replace, block) {
    const bravais = 'src/library/suites/bravais/';
    const tile = bravais + 'BravaisTile.tsx';
    const driver = bravais + 'useBravaisReflowDriver.ts';
    const grid = 'src/library/suites/grid/collection/GridView.tsx';
    const host = 'src/library/app/GridViewOverlayHost.tsx';

    const lattice = 'src/components/app/lattice/';
    const poster = lattice + 'LatticePoster.tsx';
    const wall = lattice + 'PosterWall.tsx';
    replace(wall, "import { EXPANSION_SPAN } from '../../wall/blockTemplates';",
        "import { isIosPlatform } from '../../../services/iosRuntime';");
    // Keep room for pointer pan's 180-unit recull margin. Delay the first
    // batch until the focus effect has moved the camera to the playing song.
    replace(wall, 'const OVERSCAN = 500;', 'const OVERSCAN = isIosPlatform() ? 320 : 500;');
    replace(wall, '    const [entranceDone, setEntranceDone] = useState(isReturn);\n    const [opened, setOpened] = useState(!isReturn);\n    const hasDrawnRef = useRef(!isReturn);',
        `    const openInPlace = isReturn || (isIosPlatform() && !sections);
    const [entranceDone, setEntranceDone] = useState(openInPlace);
    const [opened, setOpened] = useState(!openInPlace);
    const hasDrawnRef = useRef(!openInPlace);`);
    block(wall, '// Longest edge a card can reach', '// Where the wall', '');
    replace(wall, 'expandedSize={EXPANDED_SIZE}', 'slotEdge={Math.max(instance.width, instance.height)}');
    replace(poster, "import { prewarmWallPosterArtwork, useWallPosterArtwork } from '../../wall/useWallPosterArtwork';",
        "import { useIosWallArtwork } from '../../../services/useIosWallArtwork';");
    block(poster, '    /** World-space edge of the gear', '    /** Seconds this poster', '    slotEdge: number;\n');
    replace(poster, '    expandedSize,', '    slotEdge,');
    block(poster, '    // The artwork only has to cover', '    // Hover and press', `    const coverUrl = useIosWallArtwork(tile.coverUrl, slotEdge * pixelScale,
        expanded && expansionSettled, chrome.articleRef, 0, 112);
`);
    block(poster, '    // Deliberately not on hover:', '    // Frozen at mount:', '');
    replace(poster, 'warmLyrics(); warmExpandedArtwork(); chrome.', 'warmLyrics(); /* no speculative decode */ chrome.');

    // Keep x/y and the visual dimensions in the same Framer spring, including
    // interruptions and the expansion completion callback. The layout box
    // changes once. Only queue songs use this path (no collection flights).
    replace(poster, "import { WallTitle } from '../../wall/WallTitle';",
        "import { WallTitle } from '../../wall/WallTitle';\nimport { useState } from 'react';\nimport { isIosPlatform } from '../../../services/iosRuntime';");
    replace(poster, '    const pressKey = `lattice:',
        `    const queueBox = isIosPlatform() && tile.kind === 'song' && tile.label === undefined;
    // Most posters only enter and leave the cull window. Keep their original
    // background and transform until the first actual resize.
    const [original, setOriginal] = useState<typeof rect | null>(rect);
    if (queueBox && original && (original.width !== rect.width || original.height !== rect.height)) setOriginal(null);
    const project = queueBox && original === null;
    // Seed both Motion values at mount. Adding them on the first resize can
    // leave WebKit with an invalid transform for one frame.
    const box = {
        x: rect.x, y: rect.y,
        [queueBox ? '--poster-w' : 'width']: rect.width,
        [queueBox ? '--poster-h' : 'height']: rect.height,
    };
    const target = !queueBox ? {} : project ? {
        width: rect.width, height: rect.height,
        '--target-w': rect.width, '--target-h': rect.height,
    } : { width: rect.width, height: rect.height };
    const transform = (values: TransformProperties, generated: string) => {
        const base = flipping ? handoffTransform(values, generated) : generated;
        if (!project) return base;
        // Correct for Framer's centred transform origin before the focus lift.
        return 'translate(calc((var(--poster-w) - var(--target-w)) * .5px), calc((var(--poster-h) - var(--target-h)) * .5px)) '
            + (base === 'none' ? '' : base) + ' scale(var(--poster-sx), var(--poster-sy))';
    };

    const pressKey = \`lattice:`);
    replace(poster, '{ ...rect, opacity: 1, scale: 1, rotateY: -90 }', '{ ...box, opacity: 1, scale: 1, rotateY: -90 }');
    replace(poster, '{ ...rect, opacity: 0, scale: 0.94 }', '{ ...box, opacity: 0, scale: 0.94 }');
    replace(poster, '{ ...rect, y: rect.y - ENTRANCE_LIFT', '{ ...box, y: rect.y - ENTRANCE_LIFT');
    replace(poster, '                x: rect.x,\n                y: rect.y,\n                width: rect.width,\n                height: rect.height,',
        '                ...box,');
    replace(poster, 'transformTemplate={flipping ? handoffTransform : undefined}',
        'transformTemplate={project || flipping ? transform : undefined}\n            data-ios-project={project || undefined}');
    replace(poster, '                backgroundImage: coverUrl ?', '                ...target,\n                backgroundImage: coverUrl ?');
    replace(poster, '            <span className="lattice-poster-shade"',
        '            {project && <span className="ios-poster-art" />}\n            <span className="lattice-poster-shade"');

    // A zoomed-out card used the full 2x offscreen buffer plus multisampling
    // and kept the WebGL renderer parked for 2s even after leaving Lattice.
    const lyrics = lattice + 'lyrics/';
    const runtime = lyrics + 'createLatticeLyricRuntime.ts';
    const canvas = lyrics + 'useLatticeLyricCanvas.ts';
    replace(runtime, "import { createLatticeLyricFrameLoop } from './latticeLyricFrameLoop';",
        `import { createIosLatticeFrames, seekRevision } from '../../../../services/iosLatticeFrames';
import { wallPressure } from '../../../../services/iosWallPower';`);
    replace(runtime, '    const draw = (delta: number) => {',
        '    let drawnSeek = seekRevision;\n    const draw = (delta: number) => {\n        drawnSeek = seekRevision;');
    replace(runtime, '    const loop = createLatticeLyricFrameLoop(draw);',
        `    const ios = isIosPlatform();
    const loop = createIosLatticeFrames(draw, () => ios ? 1000 / (wallPressure() >= 2 ? 30 : 60) : 0, () => {
        const time = input.currentTime.get();
        return input.paused || drawnSeek !== seekRevision || time < lastTime || time - lastTime > 0.075
            || timeline(time) !== lastEntries;
    });`);
    replace(runtime, "currentTime.on('change', loop.wake)", "currentTime.on('change', loop.clock)", 2);
    replace(runtime, "import { cubicBezier } from 'framer-motion';",
        "import { cubicBezier } from 'framer-motion';\nimport { isIosPlatform } from '../../../../services/iosRuntime';");
    replace(runtime, '    Math.min(2, Math.max(1, Number.isFinite(devicePixelRatio)',
        '    Math.min(isIosPlatform() ? 1.5 : 2, Math.max(1, Number.isFinite(devicePixelRatio)');
    replace(runtime, "preference: 'webgl', backgroundAlpha: 0, antialias: true,",
        "preference: 'webgl', backgroundAlpha: 0, antialias: !isIosPlatform(),");
    replace(canvas, "import { useDevicePixelRatio } from '../../../../hooks/useMediaQuery';",
        `import { useDevicePixelRatio } from '../../../../hooks/useMediaQuery';
import { useAppViewStore } from '../../../../stores/useAppViewStore';
import { useWallPressure, wallPressure } from '../../../../services/iosWallPower';`);
    replace(canvas, '    const devicePixelRatio = useDevicePixelRatio();',
        '    const screenRatio = useDevicePixelRatio();\n    const devicePixelRatio = useWallPressure() >= 2 ? 1 : screenRatio;');
    replace(canvas, 'if (released && runtimeRef.current === released) parkRuntime(initial.currentTime, released);',
        `if (released && runtimeRef.current === released && useAppViewStore.getState().view === 'lattice' && wallPressure() < 2) {
                parkRuntime(initial.currentTime, released);
            }`);

    // Both halves of the wall already have a camera transform. Reuse its
    // raster scale instead of forcing a separate 3D layer for every tile.
    replace(tile, "import { useWallPosterArtwork } from '../../../components/wall/useWallPosterArtwork';",
        "import { useIosBravaisArtwork } from './useIosBravaisArtwork';\nimport { useIosWallArtwork } from '../../../services/useIosWallArtwork';");
    replace(tile, '    pixelScale: number;', '    pixelScale: number;\n    slotPixels: number;');
    replace(tile, '    pixelScale,', '    pixelScale,\n    slotPixels,');
    replace(bravais + 'BravaisWall.tsx', 'pixelScale={pixelScale}',
        'pixelScale={pixelScale}\n                slotPixels={Math.max(slot.width, slot.height) * pixelScale}');
    // Only the old and new playing tiles need the badge change. A flipping
    // tile can still be showing the previous item, so keep its full key.
    replace(bravais + 'BravaisWall.tsx', '                nowPlayingKey={nowPlayingKey}',
        '                nowPlayingKey={item?.key === nowPlayingKey || display?.flips.has(slot.key) ? nowPlayingKey : null}');
    replace(tile, `    const coverUrl = useWallPosterArtwork(
        face.seeThrough ? undefined : display?.coverUrl,
        Math.max(rect.width, rect.height) * pixelScale,
    );`, `    const coverUrl = useIosBravaisArtwork(
        face.seeThrough ? undefined : display?.coverUrl, slotPixels, expanded, faceRef,
    );`);
    block(tile, "import { getSizedCoverUrl } from '../../../utils/coverUrl';", '\n', '');
    block(tile, '    // 拼贴整块只有一张图', '    const artPlacement =', `    const mosaic = art?.mode === 'mosaic';
    const artUrl = useIosWallArtwork(art?.url, mosaic ? BRAVAIS_ALBUM_COVER_PX : Math.min(512, slotPixels * 2.75),
        mosaic && BRAVAIS_ALBUM_MOSAIC_PX * pixelScale > 512, faceRef);
    const artImage = \`url("\${artUrl}")\`;
`);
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

    // The > * following :has() can invalidate the whole document on every
    // card insertion. The direct child selector already requires that slider.
    replace('src/components/modal/settings/kit/kit.css',
        '.st-row > div[inert]:has(> .st-slider-stacked) > .st-slider-stacked > *',
        '.st-row > div[inert] > .st-slider-stacked > *');

    // Nearby images are already requested by <img>. fetch() on a custom
    // WKURLSchemeHandler competes with those images on the single ImageIO queue.
    replace('src/hooks/useLocalCoverPreloader.ts', '  renderedIndexes: number[],\n): void => {',
        '  renderedIndexes: number[],\n  enabled = true,\n): void => {');
    replace('src/hooks/useLocalCoverPreloader.ts', '    const indexes = new Set<number>();',
        '    if (!enabled) return [];\n    const indexes = new Set<number>();');
    replace('src/hooks/useLocalCoverPreloader.ts', '[coverCount, getCoverUrl, renderedIndexes]',
        '[enabled, coverCount, getCoverUrl, renderedIndexes]');
    replace(grid, "import { useLocalCoverPreloader } from '../../../../hooks/useLocalCoverPreloader';",
        "import { useMediaQuery } from '../../../../hooks/useMediaQuery';");
    block(grid, '    // 封面按需取：预加载只需要', '    const dragBounds = useMemo(', '');

    const shared = 'src/library/suites/grid/shared/';
    const viewport = shared + 'useFoliaHexViewport.ts';
    replace(viewport, 'import { startTransition, useCallback, useEffect,',
        "import { gridWindow, retainGridCards } from './iosGridWindow';\nimport { startTransition, useCallback,");
    replace(viewport, '    coords?: HexGridCoord[];', `    coords?: HexGridCoord[];
    cardWindow?: Parameters<typeof gridWindow>[3];
    keepNearby?: boolean;
    items?: readonly unknown[];`);
    replace(viewport, '    coords: customCoords,', '    coords: customCoords, cardWindow, keepNearby, items,');
    block(viewport, '    useEffect(() => {', '        const fallbackIndex = fallbackIndexRef', `    const requested = useRef<number[]>([]);
    const anchor = useRef<ReturnType<typeof gridWindow>>(null);
    // The collection's list owns its React state below the draggable canvas.
    // Replay the latest request if it arrived before mount or while loading.
    const list = useRef<((indexes: number[]) => void) | null>(null);
    const subscribeGrid = useCallback((update: (indexes: number[]) => void) => {
        list.current = update;
        update(requested.current);
        return () => {
            list.current = null;
            renderedIndexesRef.current = [];
        };
    }, []);

    const updateRenderedIndexesForViewport = useCallback((dx: number, dy: number, force = false) => {
        const publish = cardWindow ? list.current : setRenderedIndexes;
        if (!coords.length) {
            anchor.current = null;
            lastVisibleCoordsRef.current = null;
            if (requested.current.length) {
                requested.current = [];
                publish?.(requested.current);
            }
            return;
        }
        const reset = force || coords !== lastVisibleCoordsRef.current;
        const window = cardWindow ? gridWindow(reset ? null : anchor.current, -dx, -dy, cardWindow, spacingX, spacingY) : null;
        if (cardWindow && !window) return;
        anchor.current = window;
        const x = window?.x ?? -dx;
        const y = window?.y ?? -dy;
        const centerCube = pixelToCubeCenter(x, y, spacingX, spacingY);
        const centerKey = toCubeKey(centerCube);
        if (!window && !reset && centerKey === lastVisibleCenterKeyRef.current) return;
        lastVisibleCoordsRef.current = coords;
        const nearby = resolveVisibleHexIndexes(centerCube, window?.ring ?? renderRing, coordByKey,
            coords, x, y, window?.radius ?? renderRadius);
        const required = window ? nearby.filter(index =>
            Math.abs(coords[index].baseX - x) <= window.width &&
            Math.abs(coords[index].baseY - y) <= window.height) : nearby;
        const nextIndexes = window && keepNearby && !reset
            ? retainGridCards(required, renderedIndexesRef.current, coords, window, spacingX, spacingY)
            : required;
`);
    replace(viewport, 'areIndexListsEqual(renderedIndexesRef.current,', 'areIndexListsEqual(requested.current,');
    replace(viewport, '        renderedIndexesRef.current = nextIndexes;', '        requested.current = nextIndexes;');
    replace(viewport, '            setRenderedIndexes(nextIndexes);', '            publish?.(nextIndexes);');
    replace(viewport, '}, [coordByKey, coords, fallbackIndexRef,', '}, [items, cardWindow, keepNearby, coordByKey, coords, fallbackIndexRef,');
    // Keep the original synchronous ref contract on the other hex surfaces.
    replace(viewport, '        renderedIndexesRef,\n        updateRenderedIndexesForViewport,',
        '        subscribeGrid,\n        renderedIndexesRef: cardWindow ? renderedIndexesRef : requested,\n        updateRenderedIndexesForViewport,');
    replace(grid, '    const {\n        coords: baseCoords,', `    const pressure = useWallPressure();
    const keepNearby = isIosNativeRuntime() && pressure < 2;
    const [tabNavigation, setTabNavigation] = useState(false);
    const touchOnly = useMediaQuery('(pointer: coarse) and (any-hover: none)') && !tabNavigation;
    const {
        coords: baseCoords,`);
    replace(grid, '        renderedIndexes,\n        renderedIndexesRef,', '        subscribeGrid,\n        renderedIndexesRef,');
    replace(grid, '        fallbackIndexRef: focusedIndexRef,', '        fallbackIndexRef: focusedIndexRef,\n        cardWindow: cardFrameOptions, items: gridItems, keepNearby,');
    replace(grid, "import { playFlyIn } from '../transitions/morphFlyIn';",
        `import { IosGridCards, IosGridFace, IosGridFrame } from './IosGridFace';
import { useWallPressure } from '../../../../services/iosWallPower';
import { useIosGridMotion, useIosGridPaint } from './useIosGridMotion';`);
    block(grid, '    // Refs for direct DOM manipulation', '    // Cleanup deferred focus state commits', '');
    replace(grid, '    const memoizedCards = useMemo(() => {\n        return renderedIndexes.map((idx) => {', `    const cardWrapperRefs = useRef<(HTMLDivElement | null)[]>([]);
    const cardFrameStyleCachesRef = useRef<(HexCardFrameStyleCache | undefined)[]>([]);
    const renderCard = useCallback((idx: number) => {`);
    replace(grid, '        });\n    }, [\n        renderedIndexes,\n        gridItems,', `    }, [
        keepNearby,
        touchOnly,
        showTrackSource,
        sourcesVersion,
        centerOnIndex,
        gridItems,`);
    replace(grid, '                        {memoizedCards}', `                        <IosGridCards subscribe={subscribeGrid} items={gridItems} mode={mode}
                            renderCard={renderCard} onCommit={indexes => {
                                renderedIndexesRef.current = indexes;
                                paintCards(movingRef.current);
                                if (standIn) updateStandIn();
                            }} />`);
    replace(grid, '    useLayoutEffect(() => {\n        const standInCard = standInCardRef.current;',
        '    function updateStandIn() {\n        const standInCard = standInCardRef.current;');
    replace(grid, 'gridItems.length === 0 || renderedIndexes.length > 0',
        'gridItems.length === 0 || renderedIndexesRef.current.length > 0');
    replace(grid, '        if (!morphPlan) standInHandoverRef.current?.land();\n    });',
        '        if (!morphPlan) standInHandoverRef.current?.land();\n    }\n    useLayoutEffect(updateStandIn);');
    // Touch shows these actions on the focused card only. Retain hover
    // controls for a connected mouse or trackpad, including on an iPad.
    replace(grid, '            const isRemovingTrack = removingTrackKeys.has(trackKey);',
        `            const isRemovingTrack = removingTrackKeys.has(trackKey);
            const quickActions = !touchOnly || idx === focusedIndex;`);
    replace(grid, "onCollect={mode === 'tracks' && onCollectTrack", "onCollect={quickActions && mode === 'tracks' && onCollectTrack");
    replace(grid, "onSaveToPlaylist={mode === 'tracks' && saveToPlaylist", "onSaveToPlaylist={quickActions && mode === 'tracks' && saveToPlaylist");
    block(grid, '    createHexCardFrameStyleCache,', '\n', '');
    block(grid, '                <div\n                    key={`${mode}-${item.id}`}', '                    <motion.div\n                        // The fly-in',
        '                <IosGridFrame index={idx} nodes={cardWrapperRefs} caches={cardFrameStyleCachesRef}\n                    {...{ [GRID_CARD_ITEM_ID_ATTR]: String(item.id) }}>\n');
    const fly = 'src/library/suites/grid/transitions/morphFlyIn.ts';
    replace(fly, 'flyIn: CollectionMorphFlyIn): void => {', 'flyIn: CollectionMorphFlyIn): Animation | undefined => {');
    replace(fly, '    card.animate(keyframes, timing);', '    return card.animate(keyframes, timing);');
    block(grid, '                    <motion.div\n                        // The fly-in', '                        initial={isMorphHero',
        '                    <IosGridFace removing={isRemovingTrack} fly={morphFlyIn}\n');
    replace(grid, '                        </div>}\n                    </motion.div>\n                </div>', '                        </div>}\n                    </IosGridFace>\n                </IosGridFrame>');
    replace(grid, "                            willChange: 'transform, opacity',", '                            // IosGridFace owns the temporary compositing hint.');
    // A drag only needs to move and shade cards. Z order and inherited
    // button variables fan out to the entire card subtree in WebKit.
    const styles = 'src/library/suites/grid/shared/hexCardTransform.ts';
    replace(styles, '    cache: HexCardFrameStyleCache\n): boolean => {',
        '    cache: HexCardFrameStyleCache,\n    moving = false,\n): boolean => {');
    replace(styles, '    if (cache.zIndex !== frame.zIndex) {',
        `    const sameControls = cache.playPointerEvents === frame.playPointerEvents
        && cache.queuePointerEvents === frame.queuePointerEvents;
    if (moving && sameControls) return didWrite;

    if (cache.zIndex !== frame.zIndex) {`);
    replace(styles, '    if (cache.display !== frame.display) {',
        "    if (cache.display === 'none') moving = false;\n    if (cache.display !== frame.display) {");
    replace(grid, '                    dragControls.start(event);',
        '                    keyboardTarget.current = null;\n                    gridMotion.press();\n                    dragControls.start(event);');
    replace(grid, '    const pendingFocusCommitTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);',
        '    const movingRef = useRef(false);');
    replace(grid, 'if (isDraggingRef.current || pendingFocusCommitTimeoutRef.current) return;',
        'if (movingRef.current) return;');
    replace(grid, 'holdBackground: () => isDraggingRef.current', 'holdBackground: () => movingRef.current');
    replace(grid, '&& !isDraggingRef.current && !dragX.isAnimating()', '&& !movingRef.current && !dragX.isAnimating()');
    block(grid, '        if (pendingFocusCommitTimeoutRef.current) {\n            clearTimeout(pendingFocusCommitTimeoutRef.current);\n            pendingFocusCommitTimeoutRef.current = null;',
        '        const safeIndex =', '');
    block(grid, '    const scheduleFocusedIndexCommit =', '    // Keep the focused card', `    const keyboardTarget = useRef<{ index: number; id: string } | null>(null);
    const gridMotion = useIosGridMotion(dragX, dragY, isDraggingRef, movingRef, containerRef, () => {
        keyboardTarget.current = null;
        paintCards(false);
        commitFocusedIndex();
        flushHeldResourceSnapshot();
        persistNavigationState(focusedIndexRef.current);
    });

`);
    block(grid, '        scheduleFocusedIndexCommit(240);', '    }, [\n        containerSize.height,', '');
    replace(grid, '        scheduleFocusedIndexCommit,', '        // Motion completion owns the final focus.');
    replace(grid, '        const deltaScale = (event.deltaMode === 1',
        '        keyboardTarget.current = null;\n        const deltaScale = (event.deltaMode === 1');
    // Arrow keys and Enter share the intended destination while a spring is
    // moving. Keep React focus and persistence on the normal settle path.
    replace(grid, '        const handleKeyDown = (e: KeyboardEvent) => {', `        const handleKeyDown = (e: KeyboardEvent) => {
            // An external keyboard can be present without a hovering pointer.
            if (e.key === 'Tab') setTabNavigation(true);
            const targetCard = keyboardTarget.current;
            const focusedIndex = targetCard && gridItems[targetCard.index] && String(gridItems[targetCard.index].id) === targetCard.id
                ? targetCard.index : focusedIndexRef.current;
            if (!gridItems[focusedIndex] || !baseCoords[focusedIndex]) return;`);
    replace(grid, '                    centerOnIndex(bestNextIdx, true);',
        '                    keyboardTarget.current = { index: bestNextIdx, id: String(gridItems[bestNextIdx].id) };\n                    centerOnIndex(bestNextIdx, true);');
    block(grid, '        commitFocusedIndex(index);\n        updateRenderedIndexesForViewport(targetX, targetY, true);',
        '            animate(dragX, targetX,', '        if (snap) {\n');
    replace(grid, '        } else {\n            dragX.set(targetX);', `        } else {
            dragX.stop();
            dragY.stop();
            commitFocusedIndex(index);
            updateRenderedIndexesForViewport(targetX, targetY, true);
            dragX.set(targetX);`);
    replace(grid, '    const centerOnIndex = (index: number, snap = true) => {',
        '    const centerOnIndex = useCallback((index: number, snap = true) => {');
    replace(grid, '            dragY.set(targetY);\n        }\n    };',
        '            dragY.set(targetY);\n        }\n    }, [baseCoords, dragX, dragY, commitFocusedIndex, updateRenderedIndexesForViewport]);');
    block(grid, '                        onDragStart={() => {', '                        style={{ x: dragX, y: dragY,',
        '                        onDragStart={gridMotion.begin}\n                        onDragEnd={gridMotion.release}\n');
    block(grid, '    // Cleanup deferred focus state commits on unmount', '                const dx = dragX.get();',
        '    function paintCards(moving: boolean) {\n');
    replace(grid, '                    const frame = computeHexCardFrame(coord, dx, dy, cardFrameOptions);', `                    const cx = coord.baseX + dx;
                    const cy = coord.baseY + dy;
                    const { viewportWidth, viewportHeight, cardWidth, cardHeight, visibilityBuffer } = cardFrameOptions;
                    if (Math.abs(cx) > (viewportWidth + cardWidth) / 2 + visibilityBuffer ||
                        Math.abs(cy) > (viewportHeight + cardHeight) / 2 + visibilityBuffer) {
                        const cache = cardFrameStyleCachesRef.current[i];
                        const el = cardWrapperRefs.current[i];
                        if (el && cache && cache.display !== 'none') el.style.display = cache.display = 'none';
                        continue;
                    }
                    const frame = computeHexCardFrame(coord, dx, dy, cardFrameOptions);
                    if (frame.playOpacity === '0') frame.playPointerEvents = 'none';
                    if (frame.queueOpacity === '0') frame.queuePointerEvents = 'none';`);
    replace(grid, 'applyHexCardFrameStyles(el, frame, cache);', 'applyHexCardFrameStyles(el, frame, cache, moving);');
    block(grid, '                focusedIndexRef.current = closestIdx;\n            });',
        '    // Setup arrow keyboard navigation',
        '                focusedIndexRef.current = closestIdx;\n    }\n    useIosGridPaint(dragX, dragY, paintCards);\n\n');
    const parts = shared + 'polaroidCardParts.tsx';
    // Let the mounted image itself warm the native thumbnail. Lazy images
    // under display:none don't start loading until the paint buffer opens.
    const polaroid = shared + 'PolaroidCard.tsx';
    replace(grid, '                                fullBleedCover={fullBleedCover}',
        `                                fullBleedCover={fullBleedCover}
                                eagerCover={keepNearby && Boolean(item.coverUrl?.startsWith('folia-cover://asset/'))}`);
    replace(polaroid, '    fullBleedCover?: boolean;', '    fullBleedCover?: boolean;\n    eagerCover?: boolean;');
    replace(polaroid, '        fullBleedCover = false,', '        fullBleedCover = false,\n        eagerCover,');
    replace(polaroid, '            prev.fullBleedCover === next.fullBleedCover &&',
        '            prev.fullBleedCover === next.fullBleedCover &&\n            prev.eagerCover === next.eagerCover &&');
    replace(polaroid, '<PolaroidCardCover item={item}', '<PolaroidCardCover eager={eagerCover} item={item}', 2);
    replace(parts, '    spinnerSize?: number;\n}> = ({ item, isUnavailable, spinnerSize = 48 })',
        '    spinnerSize?: number;\n    eager?: boolean;\n}> = ({ item, isUnavailable, eager, spinnerSize = 48 })');
    replace(parts, '                loading="lazy"', `                loading={eager ? 'eager' : 'lazy'}`);
    replace(parts, '                src={getSizedCoverUrl(item.coverUrl, 512)}',
        '                key={item.coverUrl}\n                src={getSizedCoverUrl(item.coverUrl, 512)}');
    replace(parts, '                    if (el && el.complete) {', '                    if (el && el.complete && el.naturalWidth) {');
    replace(parts, '                        setTimeout(() => {',
        `                        if (eager) placeholder.style.display = 'none';
                        else setTimeout(() => {`);
    replace(parts, '            <div className="absolute inset-0 bg-zinc-300/40 dark:bg-zinc-700/40 transition-opacity duration-350',
        '            <div key={item.coverUrl + "-placeholder"} className="absolute inset-0 bg-zinc-300/40 dark:bg-zinc-700/40 transition-opacity duration-350');
}
