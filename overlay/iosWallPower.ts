import { useSyncExternalStore } from 'react';

// Native publishes once after navigation, on foreground and on changes.
// Drop optional work promptly and restore one level per cool interval.
// didFinish may run before this module is loaded. Read the value captured
// alongside the event in this document, without another async bridge trip.
const initial = (window as Window & { foliaThermalLevel?: number }).foliaThermalLevel;
let thermal = typeof initial === 'number' && [0, 1, 2, 3].includes(initial) ? initial : 0;
let level = thermal;
let memoryUntil = 0;
let timer: number | undefined;
const listeners = new Set<() => void>();
function update() {
    window.clearTimeout(timer);
    const target = Date.now() < memoryUntil ? Math.max(2, thermal) : thermal;
    if (level !== target) {
        level = Math.max(target, level - 1);
        for (const listener of listeners) listener();
    }
    if (level > target || memoryUntil > Date.now()) timer = window.setTimeout(update, 30000);
}
function report(next: number) {
    if (![0, 1, 2, 3].includes(next)) return;
    thermal = next;
    if (next >= level) update();
    else {
        window.clearTimeout(timer);
        timer = window.setTimeout(update, 30000);
    }
}
window.addEventListener('folia:thermal', event => report((event as CustomEvent<number>).detail));
window.addEventListener('folia:memory', () => {
    memoryUntil = Date.now() + 30000;
    update();
});
const subscribe = (fn: () => void) => {
    listeners.add(fn);
    return () => { listeners.delete(fn); };
};
export const wallPressure = () => level;
export const useWallPressure = () => useSyncExternalStore(subscribe, wallPressure);
