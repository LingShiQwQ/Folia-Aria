import { useLayoutEffect, useRef, useState } from 'react';
import { isIosNativeRuntime } from '../../services/iosLocalMusic';
import './iosMatchDialog.css';

export function useIosMatchDialog(kind: 'lyrics' | 'metadata') {
    const ios = isIosNativeRuntime();
    const rootRef = useRef<HTMLDivElement>(null);
    const headingRef = useRef<HTMLHeadingElement>(null);
    const previewRef = useRef<HTMLButtonElement>(null);
    const resultsRef = useRef<HTMLDivElement>(null);
    const lastCandidate = useRef<HTMLElement | null>(null);
    const resultsScroll = useRef(0);
    const [previewOpen, setPreviewOpen] = useState(false);

    useLayoutEffect(() => {
        const root = rootRef.current;
        if (!ios || !root) return;
        const opener = document.activeElement;
        const viewport = window.visualViewport;
        const style = document.documentElement.style;
        const oldOverflow = style.getPropertyValue('overflow');
        const oldPriority = style.getPropertyPriority('overflow');
        const record = (event: string) => {
            const active = document.activeElement;
            const html = document.documentElement;
            console.info('[folia-match]', kind, event, {
                scale: viewport?.scale, width: viewport?.width, height: viewport?.height, top: viewport?.offsetTop,
                active: active?.tagName, fontSize: active ? getComputedStyle(active).fontSize : undefined,
                clientWidth: html.clientWidth, scrollWidth: html.scrollWidth,
            });
        };
        const fit = () => {
            if (!viewport) return;
            root.style.setProperty('--match-height', `${viewport.height}px`);
            root.style.setProperty('--match-width', `${viewport.width}px`);
            root.style.setProperty('--match-top', `${viewport.offsetTop}px`);
            root.style.setProperty('--match-left', `${viewport.offsetLeft}px`);
            root.toggleAttribute('data-match-keyboard', viewport.height * viewport.scale < window.innerHeight - 100);
        };
        let frame = 0;
        const onViewport = () => {
            fit();
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(() => record('viewport'));
        };
        const onFocus = () => record('focus');
        record('open');
        fit();
        style.setProperty('overflow', 'hidden');
        root.addEventListener('focusin', onFocus);
        headingRef.current?.focus({ preventScroll: true });
        record('mounted');
        viewport?.addEventListener('resize', onViewport);
        viewport?.addEventListener('scroll', onViewport);
        return () => {
            cancelAnimationFrame(frame);
            root.removeEventListener('focusin', onFocus);
            viewport?.removeEventListener('resize', onViewport);
            viewport?.removeEventListener('scroll', onViewport);
            if (oldOverflow) style.setProperty('overflow', oldOverflow, oldPriority);
            else style.removeProperty('overflow');
            if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
            requestAnimationFrame(() => record('close'));
        };
    }, [ios, kind]);

    useLayoutEffect(() => {
        if (!ios || !lastCandidate.current) return;
        if (!previewOpen && resultsRef.current) resultsRef.current.scrollTop = resultsScroll.current;
        const target = previewOpen ? previewRef.current : lastCandidate.current;
        if (target?.getClientRects().length) target.focus({ preventScroll: true });
    }, [ios, previewOpen]);

    return {
        ios, rootRef, headingRef, previewRef, resultsRef, previewOpen,
        showPreview(candidate: HTMLElement) {
            if (!ios) return;
            lastCandidate.current = candidate;
            resultsScroll.current = resultsRef.current?.scrollTop ?? 0;
            setPreviewOpen(true);
        },
        showSearch: () => setPreviewOpen(false),
    };
}

export function describeMatchFailure(error: unknown): 'offline' | 'login' | 'timeout' | 'failed' {
    if (!navigator.onLine) return 'offline';
    const detail = error as { name?: string; code?: string };
    if (detail?.code === 'offline') return 'offline';
    if (detail?.name === 'TimeoutError' || detail?.code === 'timeout') return 'timeout';
    if (detail?.code === 'auth-required' || detail?.code === '401' || detail?.code === '403') return 'login';
    return 'failed';
}

export function iosMatchSources<T extends string>(offered: T[]): (T | 'netease' | 'qq')[] {
    return isIosNativeRuntime() ? [...new Set<T | 'netease' | 'qq'>([...offered, 'netease', 'qq'])] : offered;
}
