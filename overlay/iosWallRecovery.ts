import type { NavigationHistoryState } from '../hooks/navigationHistoryJournal';
import { isIosPlatform } from './iosRuntime';

type Camera = { x: number; y: number; scale: number; expanded?: string; slot?: string; layer?: string };
type Grid = { focusedEntryKey?: string; focusedIndex: number; dragX: number; dragY: number };
type Visit = {
    host: string; version: 1; view: 'home' | 'lattice' | 'player';
    id?: string; kind?: string; panel?: boolean; scroll?: number;
    back?: { id: string; kind?: string };
    camera?: Camera; grid?: Grid; attempt?: number;
};
const key = 'folia.ios.visit.v1';
const attemptKey = 'folia.ios.recovery.v1';
const host = (window as Window & { foliaHost?: string }).foliaHost;
const storage = () => host ? localStorage : sessionStorage;
const token = host ?? 'preview';
let current: Visit | undefined;
let timer: number | undefined;
let pendingCamera: Camera | undefined;
let replayScroll: number | undefined;
let armed: Visit | undefined;
let resolveReady!: () => void;
export const playbackRestored = new Promise<void>(resolve => { resolveReady = resolve; });
export const markPlaybackRestored = () => resolveReady();

function write() {
    try {
        if (current) storage().setItem(key, JSON.stringify(current));
        else storage().removeItem(key);
    } catch { /* Playback and navigation remain usable with storage disabled. */ }
}

function read(): Visit | undefined {
    try {
        if (!isIosPlatform()) return;
        const raw = storage().getItem(key);
        if (!raw || raw.length > 8192) return;
        const visit: Visit = JSON.parse(raw);
        if (visit.version !== 1 || visit.host !== token || !['home', 'lattice', 'player'].includes(visit.view)) return;
        if (visit.camera && ![visit.camera.x, visit.camera.y, visit.camera.scale].every(Number.isFinite)) return;
        return visit;
    } catch { return; }
}

// The first history replacement writes a new route. Keep its crash guard
// separate, and never prolong it by reloading the fallback itself.
function recentlyAttempted() {
    try {
        const last = JSON.parse(storage().getItem(attemptKey) || 'null');
        const age = Date.now() - last?.time;
        return last?.host === token && age >= 0 && age < 30000;
    } catch { return false; }
}

const saved = read();
export const recovering = Boolean(saved);
export const retryBlocked = recovering && recentlyAttempted();
export const restoredVisit = retryBlocked ? undefined : saved;
export const recoveryView = retryBlocked ? 'player' : restoredVisit?.view;

export function armVisit() {
    if (!restoredVisit) return;
    armed = { ...restoredVisit, attempt: Date.now() };
    try {
        storage().setItem(attemptKey, JSON.stringify({ host: token, time: armed.attempt }));
    } catch { /* Storage is optional. */ }
    current = armed;
    write();
}

export function recordRoute(state: NavigationHistoryState) {
    if (!isIosPlatform()) return;
    window.clearTimeout(timer);
    const top = state.collection?.stack.at(-1);
    // Lattice clears the collection store. Remember the local destination
    // for Back separately, without making it the wall's active collection.
    const back = state.view === 'lattice' && current?.view === 'home' && current.id
        ? { id: current.id, kind: current.kind } : undefined;
    current = state.search || (top && top.source !== 'local') || state.latticeSource === 'explore'
        ? undefined : {
            version: 1, host: token, view: state.view,
            id: top?.id, kind: top?.type, back,
        };
    if (armed && current && armed.view === current.view && armed.id === current.id && armed.kind === current.kind) {
        current = armed;
        pendingCamera = armed.camera;
        replayScroll = armed.panel ? armed.scroll : undefined;
    } else {
        replayScroll = undefined;
        pendingCamera = undefined;
    }
    armed = undefined;
    write();
}

function deferWrite() {
    window.clearTimeout(timer);
    timer = window.setTimeout(write, 180);
}

export function saveCamera(view: 'home' | 'lattice', camera: Camera) {
    if (current?.view !== view || pendingCamera || current === armed) return;
    if (view === 'home' && current.id && camera.layer !== 'local:' + current.kind + ':' + current.id) return;
    current.camera = camera;
    deferWrite();
}

export function takeCamera(view: 'home' | 'lattice', layer?: string) {
    if (current?.view !== view || pendingCamera?.layer !== layer) return;
    const camera = pendingCamera;
    pendingCamera = undefined;
    return camera;
}

export function rememberGrid(grid: Grid) {
    if (current?.id) {
        current.grid = grid;
        write();
    }
}

export function restoredGrid(id?: string | number) {
    return id && current?.id === id ? current.grid : undefined;
}

export function panelOpen(id: string | number | undefined, fallback: boolean) {
    return current?.attempt && current.id === id ? current.panel ?? fallback : fallback;
}

export function rememberPanel(id: string | number | undefined, open: boolean) {
    if (!current || !id || current.id !== id || current.panel === open) return;
    current.panel = open;
    deferWrite();
}

export function rememberScrollTop(value: number) {
    // A virtual list can emit its first scroll before the wall settles and
    // reports the open panel. Keep that offset even during the opening wave.
    if (!current?.id || replayScroll !== undefined) return;
    current.scroll = value;
    deferWrite();
}

export function takeScrollTop() {
    const value = replayScroll;
    replayScroll = undefined;
    return value;
}
