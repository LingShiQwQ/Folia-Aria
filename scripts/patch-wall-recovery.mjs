// Keep playback restoration in the existing session controller. Only reopen
// the page if the user hasn't navigated anywhere while the library was read.
export function patchWallRecovery(replace) {
    const backgrounds = 'src/components/visualizer/backgrounds/';
    const renderer = backgrounds + 'VisualizerBackgroundRenderer.tsx';
    replace(renderer, "import React from 'react';", "import React from 'react';\nimport { useWallPressure } from '../../../services/iosWallPower';");
    replace(renderer, '    if (props.config?.transparent) {', `    const pressure = useWallPressure();
    if (pressure >= 2) props = { ...props, paused: true, staticMode: true };
    if (props.config?.transparent) {`);
    const sora = backgrounds + 'sora/SoraBackground.tsx';
    replace(sora, "import * as twgl from 'twgl.js';", "import * as twgl from 'twgl.js';\nimport { wallPressure } from '../../../../services/iosWallPower';");
    replace(sora, '      twgl.resizeCanvasToDisplaySize(canvas);',
        '      twgl.resizeCanvasToDisplaySize(canvas, wallPressure() >= 2 ? 0.65 : 1);');
    // Neither playback surface needs a temporary library or a second lyric scene.
    const store = 'src/stores/useAppViewStore.ts';
    replace(store, "import { create } from 'zustand';",
        "import { create } from 'zustand';\nimport { retryBlocked, recoveryView } from '../services/iosWallRecovery';");
    replace(store, "    view: 'home',", "    view: recoveryView ?? 'home',");
    replace(store, '    isPanelOpen: false,', '    isPanelOpen: retryBlocked,');
    replace(store, "    panelTab: 'controls',", "    panelTab: retryBlocked ? 'queue' : 'controls',");
    replace('src/App.tsx', "import { useAppViewStore } from './stores/useAppViewStore';",
        `import { useAppViewStore } from './stores/useAppViewStore';
import { isIosPlatform } from './services/iosRuntime';
import { useLibraryWallLookStore } from './stores/useLibraryWallLookStore';
import { traceIosLifecycle } from './services/iosLocalMusic';
import { retryBlocked } from './services/iosWallRecovery';`);
    // A cross-fade still keeps both walls alive. On iOS leave one wall before
    // constructing the other. Collection cover flights have their own owner.
    const director = 'src/components/app/presentation/wallHandoffDirector.ts';
    replace(director, "import { useEffect } from 'react';",
        "import { useEffect } from 'react';\nimport { isIosPlatform } from '../../../services/iosRuntime';");
    replace(director, '        const unsubscribe = useAppViewStore.subscribe(',
        '        if (isIosPlatform()) return;\n        const unsubscribe = useAppViewStore.subscribe(');
    replace('src/App.tsx', '        currentView,\n        focusedPlaylistIndex,',
        '        currentView,\n        waitingForLattice,\n        focusedPlaylistIndex,');
    replace('src/App.tsx', '            <AnimatePresence\n                initial={false}', `            {waitingForLattice && currentView === 'lattice' && (
                <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-4">
                    <span role="status">{t('playlist.loading')}</span>
                    <button className="rounded-full border px-5 py-3" onClick={navigateToHome}>{t('wallTools.goHome')}</button>
                </div>
            )}
            <AnimatePresence
                initial={false}`);
    replace('src/App.tsx', '                onExitComplete={wallExitCompleted}',
        '                key={releaseLattice ? "released" : "wall"}\n                onExitComplete={wallExitCompleted}');
    replace('src/App.tsx', "{(currentView === 'lattice' || wallHandoff.keepsLattice) && (",
        "{((currentView === 'lattice' && !waitingForLattice) || wallHandoff.keepsLattice) && (");
    replace('src/App.tsx', "currentView === 'home' || currentView === 'player' || wallHandoff.keepsHome",
        "currentView === 'home' || (currentView === 'player' && !releaseLibrary) || wallHandoff.keepsHome");
    replace('src/App.tsx', 'const shouldMountVisualizer = shouldMountPlayerVisualizer({',
        `const [protectingQueue, setProtectingQueue] = useState(retryBlocked);
    const recoveryPanel = protectingQueue && currentView === 'player' && isPanelOpen;
    useEffect(() => {
        if (protectingQueue && !recoveryPanel) setProtectingQueue(false);
    }, [protectingQueue, recoveryPanel]);
    const releaseLibrary = recoveryPanel || (isIosPlatform() && isWallLibrarySuite(activeLibrarySuiteId));
    const flyingToPage = useAppViewStore(state => state.isLatticeLeftForPage);
    // Replacing AnimatePresence skips its 620 ms exit and its completion callback.
    const releaseLattice = isIosPlatform() && !flyingToPage &&
        (currentView === 'player' || (currentView === 'home' && releaseLibrary));
    useEffect(() => {
        if (releaseLattice && !visualizerAroundWall.hasWallLeft) wallExitCompleted();
    }, [releaseLattice, visualizerAroundWall.hasWallLeft]);
    // The default solid Bravais wall only exposes a narrow transparent seam.
    // Preserve user-selected windows, background lyrics and blur, and the
    // full scene behind panels opened by the user.
    const simpleWall = useLibraryWallLookStore(state =>
        state.look === 'solid' && !state.backdropLyrics && !state.backdropBlur);
    const staticSeam = isIosPlatform() && isWallLibrarySuite(activeLibrarySuiteId)
        && shouldRevealHomeSurface && simpleWall;
    const shouldMountVisualizer = !staticSeam && !recoveryPanel && shouldMountPlayerVisualizer({`);
    replace('src/App.tsx', '        handoffKeepsVisualizer: wallHandoff.keepsVisualizer,\n    });',
        `        handoffKeepsVisualizer: wallHandoff.keepsVisualizer,
    });
    const activePanelTab = useAppViewStore(state => state.isPanelOpen ? state.panelTab : 'closed');
    useEffect(() => {
        if (isIosPlatform() && currentView === 'player') {
            traceIosLifecycle(\`app:panel tab=\${activePanelTab} recovery=\${recoveryPanel} visible=\${shouldMountVisualizer}\`);
        }
    }, [currentView, activePanelTab, recoveryPanel, shouldMountVisualizer]);`);
    replace('src/App.tsx', '                data-testid="player-visual-surface"',
        '                data-testid="player-visual-surface"\n                data-ios-static-seam={staticSeam || undefined}\n                data-ios-recovery-panel={recoveryPanel || undefined}');
    const nav = 'src/hooks/useAppNavigation.ts';
    replace(nav, "import { isIosNativeRuntime, traceIosLifecycle }", `import { armVisit, playbackRestored, recordRoute, recovering, recoveryView, restoredVisit, retryBlocked } from '../services/iosWallRecovery';
import { isIosNativeRuntime, traceIosLifecycle }`);
    replace(nav, '        localStorage.setItem(LAST_APP_VIEW_KEY, state.view);',
        '        recordRoute(state);\n        localStorage.setItem(LAST_APP_VIEW_KEY, state.view);');
    replace(nav, '    const [historyJournal] = useState(createNavigationHistoryJournal);', `    const [historyJournal] = useState(createNavigationHistoryJournal);
    const [waitingForLattice, setWaitingForLattice] = useState(recoveryView === 'lattice');
    useEffect(() => {
        if (waitingForLattice && currentView !== 'lattice') setWaitingForLattice(false);
    }, [waitingForLattice, currentView]);`);
    replace(nav, '        currentView,\n        focusedPlaylistIndex,',
        '        currentView,\n        waitingForLattice,\n        focusedPlaylistIndex,');
    replace(nav, '        const initialView = getStartupView();', '        const initialView = recoveryView ?? getStartupView();');
    replace(nav, "if (initialView === 'player' && isStartupLatticeDeferred(startupOptions))",
        "if (!recovering && initialView === 'player' && isStartupLatticeDeferred(startupOptions))");
    replace(nav, '        historyJournal.reset(initialState);\n        restoreHistoryState(initialState);',
        `        historyJournal.reset(initialState);
        restoreHistoryState(initialState);
        let live = true;
        const stillHere = () => live && getAppHistoryIndex(history.state) === 0 &&
            history.state?.view === initialView && !history.state?.collection && !history.state?.search;
        const fallback = () => {
            if (!stillHere()) return;
            pushNavigationState({ view: 'player', hash: '#player', replace: true });
            useAppViewStore.getState().setPanelTab('queue');
            useAppViewStore.getState().setIsPanelOpen(true);
        };
        if (retryBlocked) {
            traceIosLifecycle('app:recovery-skipped reason=repeat');
        }
        const visit = restoredVisit;
        if (visit) {
            armVisit();
            void playbackRestored.then(async () => {
                if (!stillHere()) return;
                if (visit.view === 'lattice' && !usePlaybackStore.getState().playQueue.length) {
                    fallback();
                    return;
                }
                const destination = visit.back ?? visit;
                const collection = destination.id ? await import('../services/iosRestoreCollection')
                    .then(m => m.restoreCollection(destination.id!, destination.kind)).catch(() => null) : null;
                if (!stillHere()) return;
                if (visit.id && !collection) {
                    fallback();
                    return;
                }
                traceIosLifecycle(\`app:recovery view=\${visit.view} collection=\${Boolean(collection)}\`);
                // Rebuild Back without rendering Home or its covers on the way.
                const context = collection ? { origin: 'home' as const, stack: [collection] } : null;
                const homeHash = collection ? collectionHashPath(collection) : '#home';
                if (visit.view === 'lattice') armVisit();
                if (visit.view !== 'home') {
                    const back = buildHistoryState('home', null, context);
                    history.replaceState(back, '', homeHash);
                    historyJournal.reset(back);
                }
                pushNavigationState({
                    view: visit.view, replace: visit.view === 'home' && !collection,
                    hash: visit.view === 'home' ? homeHash : '#' + visit.view,
                    collection: visit.back ? null : context,
                });
            }).catch(fallback).finally(() => {
                if (live) setWaitingForLattice(false);
            });
        }`);
    replace(nav, '            cancelDeferredLattice();\n            finishCollectionTraversal();',
        '            live = false;\n            cancelDeferredLattice();\n            finishCollectionTraversal();');

    const session = 'src/components/app/playback/restore/useSessionRestoreController.ts';
    replace(session, "import { refreshIosRestoreSnapshot }", `import { markPlaybackRestored } from '../../../../services/iosWallRecovery';
import { refreshIosRestoreSnapshot }`);
    replace(session, "                if (!handedToSourceRestore) releaseUnclaimedHifiTrack('nothing to restore');",
        "                markPlaybackRestored();\n                if (!handedToSourceRestore) releaseUnclaimedHifiTrack('nothing to restore');");
    replace(session, '                const autoPlayOnLaunch = useAudioSettingsStore.getState().autoPlayOnLaunch;',
        '                const autoPlayOnLaunch = !native?.trackId && useAudioSettingsStore.getState().autoPlayOnLaunch;');
    replace(session, '                    if (running) lastSong = { ...running, iosQueueItemId: native.queueItemId };',
        '                    if (!running) return;\n                    lastSong = { ...running, iosQueueItemId: native.queueItemId };');

    const grid = 'src/library/suites/grid/collection/GridView.tsx';
    replace(grid, "import { useFoliaHexViewport } from '../shared/useFoliaHexViewport';", `import { rememberGrid, restoredGrid, rememberPanel, panelOpen } from '../../../../services/iosWallRecovery';
import { useFoliaHexViewport } from '../shared/useFoliaHexViewport';`);
    replace(grid, 'resolveGridRestoreTarget(readStoredGridViewState(navigationStorageKey),',
        'resolveGridRestoreTarget(restoredGrid(collection?.id) ?? readStoredGridViewState(navigationStorageKey),');
    replace(grid, '        sessionStorage.setItem(navigationStorageKey, JSON.stringify(state));',
        '        rememberGrid(state);\n        sessionStorage.setItem(navigationStorageKey, JSON.stringify(state));');
    replace(grid, "useState(() => isIosNativeRuntime() && collection?.source === 'local' && collection.id === LOCAL_ALL_SONGS_ID);",
        `useState(() => panelOpen(collection?.id, isIosNativeRuntime() && collection?.source === 'local' && collection.id === LOCAL_ALL_SONGS_ID));
    useEffect(() => rememberPanel(collection?.id, showSidePanel), [collection?.id, showSidePanel]);`);
    const side = 'src/components/shared/SidePanelList.tsx';
    replace(side, '                    if (!list) return;', `                    if (!list) return;
                    if (isInitialOpen && list.element && list.element.closest('[data-testid="side-panel-list"]')) {
                        const restoredTop = takeScrollTop();
                        if (restoredTop !== undefined) {
                            list.element.scrollTop = restoredTop;
                            lastScrollTargetRef.current = focusedIndex;
                            return;
                        }
                    }`);
    replace(side, '                                listRef={virtualListRef}', `                                listRef={virtualListRef}
                                onScroll={event => rememberScrollTop(event.currentTarget.scrollTop)}`);
    replace(side, 'import { motion, AnimatePresence }', "import { takeScrollTop, rememberScrollTop } from '../../services/iosWallRecovery';\nimport { motion, AnimatePresence }");

    const wall = 'src/components/app/lattice/PosterWall.tsx';
    replace(wall, "import LatticePoster from", "import { takeCamera, saveCamera } from '../../../services/iosWallRecovery';\nimport LatticePoster from");
    replace(wall, '    const applyCamera = useCallback((next:', `    const selectedId = useRef<string | undefined>(undefined);
    selectedId.current = activePoster?.tile.id;
    const applyCamera = useCallback((next:`);
    replace(wall, '        cameraWatchRef.current(next);', `        cameraWatchRef.current(next);
        saveCamera('lattice', { x: (viewportRef.current.width / 2 - next.x) / next.scale,
            y: (viewportRef.current.height / 2 - next.y) / next.scale, scale: next.scale, expanded: selectedId.current });`);
    replace(wall, '        if (measured) setOpened(true);', `        if (measured) {
            if (openInPlace) setBounds(getWorldBounds(cameraRef.current, viewportRef.current));
            setOpened(true);
        }
        if (!measured || !tiles.length || sections) return;
        const saved = takeCamera('lattice');
        if (!saved) return;
        const index = tiles.findIndex(tile => tile.id === saved.expanded);
        if (saved.expanded && index < 0) return;
        stopPan();
        const scale = cameraRef.current.scale;
        const instance = index < 0 ? null : wallLayout.nearest(index, saved);
        setActivePoster(instance ? { instance, tile: tiles[index] } : null);
        setFocused(instance);
        applyCamera({ x: viewportRef.current.width / 2 - saved.x * scale,
            y: viewportRef.current.height / 2 - saved.y * scale, scale }, true);
        setBounds(getWorldBounds(cameraRef.current, viewportRef.current));`);
    replace(wall, '    const grownId = activePoster?.tile.id ?? null;', `    const grownId = activePoster?.tile.id ?? null;
    useEffect(() => {
        if (measured && !sections) saveCamera('lattice', { ...getViewportCenter(),
            scale: cameraRef.current.scale, expanded: grownId ?? undefined });
    }, [getViewportCenter, grownId, measured, sections]);`);

    const base = 'src/library/suites/bravais/';
    const stage = base + 'BravaisStage.tsx';
    replace(stage, 'import { isIosNativeRuntime, traceIosLifecycle }',
        "import { saveCamera, takeCamera, rememberPanel, panelOpen } from '../../../services/iosWallRecovery';\nimport { isIosNativeRuntime, traceIosLifecycle }");
    replace(stage, '    const showIosSongList = isIosNativeRuntime() && owned && display?.layer.key === iosSongListKey && display.layer.entries?.hasPanel;',
        `    const restoreLayer = useRef<string | null>(null);
    const showIosSongList = isIosNativeRuntime() && owned && Boolean(display?.layer.entries?.hasPanel);
    const panelKey = showIosSongList ? display?.layer.key : undefined;
    useEffect(() => {
        if (!panelKey) return;
        const top = history.state?.collection?.stack?.at(-1);
        if (top && collectionKey(top) === panelKey && panelOpen(top.id, panelKey === iosSongListKey)
            && useBravaisUiStore.getState().panelFor !== panelKey) {
            openList();
            rememberPanel(top.id, true);
        }
    }, [panelKey, openList]);
    useEffect(() => {
        if (!display || !view || !owned || settling) return;
        const key = display.layer.key;
        const top = history.state?.collection?.stack?.at(-1);
        if (top && collectionKey(top) !== key) return;
        const id = top?.id;
        if (restoreLayer.current !== key) {
            restoreLayer.current = key;
            const saved = takeCamera('home', key);
            if (saved) {
                camera.stopCamera();
                camera.moveTo({ x: saved.x, y: saved.y }, true);
                camera.settle();
                const slot = bravaisSlotFromKey(saved.slot ?? null, display.shape);
                if (slot && saved.expanded && resolveSlotItem(display, slot)?.key === saved.expanded) {
                    focus.expand(slot, { centered: false });
                }
            }
        }
        if (showIosSongList) rememberPanel(id, panelFor === key);
    }, [display, owned, settling, view, showIosSongList, panelFor, openList]);`);
    replace(stage, `        if (showIosSongList && useBravaisUiStore.getState().panelFor !== iosSongListKey) openList();
    }, [openList, showIosSongList]);`, `        if (!display || !view || !owned || settling) return;
        const slot = bravaisSlotFromKey(focus.expandedSlotKey, display.shape);
        camera.capture.current = () => saveCamera('home', { ...frameRef.current.center, scale: view.scale,
            layer: display.layer.key, slot: focus.expandedSlotKey ?? undefined,
            expanded: slot ? resolveSlotItem(display, slot)?.key : undefined });
        camera.capture.current();
        return () => { camera.capture.current = null; };
    }, [display, owned, settling, view, focus.expandedSlotKey]);`);
    const camera = base + 'useBravaisCamera.ts';
    replace(camera, '    const moveTo = useCallback((center:', '    const capture = useRef<(() => void) | null>(null);\n    const moveTo = useCallback((center:');
    replace(camera, '        frameRef.current.center = center;',
        "        frameRef.current.center = center;\n        capture.current?.();");
    replace(camera, '    return { bounds, moveTo, tweenTo,', '    return { capture, bounds, moveTo, tweenTo,');
    const list = base + 'BravaisListPanel.tsx';
    replace(list, 'const iosListScrollPositions =', "import { takeScrollTop, rememberScrollTop } from '../../../services/iosWallRecovery';\nconst iosListScrollPositions =");
    replace(list, 'scrollElement.scrollTop = iosListScrollPositions.get(layer.key) ?? 0;',
        'scrollElement.scrollTop = takeScrollTop() ?? iosListScrollPositions.get(layer.key) ?? 0;');
    replace(list, '                            iosListScrollPositions.set(layer.key, event.currentTarget.scrollTop);',
        '                            rememberScrollTop(event.currentTarget.scrollTop);\n                            iosListScrollPositions.set(layer.key, event.currentTarget.scrollTop);');
}
