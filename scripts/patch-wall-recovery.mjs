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
    // Restoring the player must not construct a temporary library wall.
    const store = 'src/stores/useAppViewStore.ts';
    replace(store, "import { create } from 'zustand';",
        "import { create } from 'zustand';\nimport { retryBlocked, startInPlayer } from '../services/iosWallRecovery';");
    replace(store, "    view: 'home',", "    view: startInPlayer ? 'player' : 'home',");
    replace(store, '    isPanelOpen: false,', '    isPanelOpen: retryBlocked,');
    replace(store, "    panelTab: 'controls',", "    panelTab: retryBlocked ? 'queue' : 'controls',");
    replace('src/App.tsx', "import { useAppViewStore } from './stores/useAppViewStore';",
        `import { useAppViewStore } from './stores/useAppViewStore';
import { isIosPlatform } from './services/iosRuntime';
import { traceIosLifecycle } from './services/iosLocalMusic';
import { retryBlocked } from './services/iosWallRecovery';`);
    // Release Bravais in the same commit that presents the player. Keep
    // explicit wall handoffs and cover flights under their own controllers.
    replace('src/App.tsx', "currentView === 'home' || currentView === 'player' || wallHandoff.keepsHome",
        "currentView === 'home' || (currentView === 'player' && !releaseLibrary) || wallHandoff.keepsHome");
    replace('src/App.tsx', 'const shouldMountVisualizer = shouldMountPlayerVisualizer({',
        `const [protectingQueue, setProtectingQueue] = useState(retryBlocked);
    const recoveryPanel = protectingQueue && currentView === 'player' && isPanelOpen;
    useEffect(() => {
        if (protectingQueue && !recoveryPanel) setProtectingQueue(false);
    }, [protectingQueue, recoveryPanel]);
    const releaseLibrary = recoveryPanel || (isIosPlatform() && isWallLibrarySuite(activeLibrarySuiteId));
    const shouldMountVisualizer = !recoveryPanel && shouldMountPlayerVisualizer({`);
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
        '                data-testid="player-visual-surface"\n                data-ios-recovery-panel={recoveryPanel || undefined}');
    const nav = 'src/hooks/useAppNavigation.ts';
    replace(nav, "import { isIosNativeRuntime, traceIosLifecycle }", `import { armVisit, playbackRestored, recordRoute, recovering, restoredVisit, retryBlocked, startInPlayer } from '../services/iosWallRecovery';
import { isIosNativeRuntime, traceIosLifecycle }`);
    replace(nav, '        localStorage.setItem(LAST_APP_VIEW_KEY, state.view);',
        '        recordRoute(state);\n        localStorage.setItem(LAST_APP_VIEW_KEY, state.view);');
    replace(nav, '        const initialView = getStartupView();', `        const initialView = startInPlayer ? 'player' : recovering ? 'home' : getStartupView();`);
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
                const collection = visit.id ? await import('../services/iosRestoreCollection')
                    .then(m => m.restoreCollection(visit.id!, visit.kind)) : null;
                if (!stillHere()) return;
                if ((visit.id && !collection) || (visit.view === 'lattice' && !usePlaybackStore.getState().playQueue.length)) {
                    fallback();
                    return;
                }
                traceIosLifecycle(\`app:recovery view=\${visit.view} collection=\${Boolean(collection)}\`);
                // Rebuild Back without rendering Home or its covers on the way.
                const context = collection ? { origin: 'home' as const, stack: [collection] } : null;
                const homeHash = collection ? collectionHashPath(collection) : '#home';
                if (visit.view === 'player') {
                    const back = buildHistoryState('home', null, context);
                    history.replaceState(back, '', homeHash);
                    historyJournal.reset(back);
                }
                pushNavigationState({
                    view: visit.view, replace: visit.view === 'home' && !collection,
                    hash: visit.view === 'home' ? homeHash : '#' + visit.view,
                    collection: context,
                });
            }).catch(fallback);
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
    replace(wall, '        if (measured) setOpened(true);', `        if (measured) setOpened(true);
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
            y: viewportRef.current.height / 2 - saved.y * scale, scale }, true);`);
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
