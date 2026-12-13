type PluginName = 'FoliaAudio' | 'FoliaLocal' | 'CapacitorHttp';
function runtime() {
    return (globalThis as { Capacitor?: {
        getPlatform?: () => string;
        Plugins?: Partial<Record<PluginName, unknown>>;
    } }).Capacitor;
}

export function iosPlugin<T>(name: PluginName): T | null {
    return (runtime()?.Plugins?.[name] as T | undefined) ?? null;
}

export function isIosPlatform() {
    return runtime()?.getPlatform?.() === 'ios';
}

export function nativeTransportEnabled() {
    return isIosPlatform() && import.meta.env.VITE_FOLIA_IOS_AUDIO !== 'web'
        && typeof iosPlugin<{ loadTrack?: unknown }>('FoliaAudio')?.loadTrack === 'function';
}

export function observeIosVisibility(update: (hidden: boolean) => void) {
    let previous: boolean | undefined;
    const sync = () => {
        const hidden = document.visibilityState === 'hidden';
        if (previous === hidden) return;
        previous = hidden;
        update(hidden);
    };
    const restore = (event: PageTransitionEvent) => { if (event.persisted) sync(); };
    document.addEventListener('visibilitychange', sync);
    window.addEventListener('pageshow', restore);
    sync();
    return () => {
        document.removeEventListener('visibilitychange', sync);
        window.removeEventListener('pageshow', restore);
    };
}
