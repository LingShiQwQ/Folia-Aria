import { useEffect, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import {
    dismissIosMatchExport, getIosMatchExport, subscribeIosMatchExport,
    type IosMatchExport, type MatchPart,
} from '../../services/iosLocalMusic';

export function IosMatchExportNotice() {
    const item = useSyncExternalStore(subscribeIosMatchExport, getIosMatchExport);
    return item && <ExportNotice item={item} />;
}

function ExportNotice({ item }: { item: IosMatchExport }) {
    const { t } = useTranslation();
    const [report, setReport] = useState<{ item: IosMatchExport; outputs: Awaited<IosMatchExport['result']> }>();
    const [retrying, setRetrying] = useState<MatchPart | null>(null);
    const outputs = report?.item === item ? report.outputs : undefined;
    const complete = outputs && outputs.every(output => output.state !== 'failed');
    useEffect(() => {
        let active = true;
        void item.result.then(outputs => { if (active) setReport({ item, outputs }); });
        return () => { active = false; };
    }, [item]);
    useEffect(() => {
        if (!complete) return;
        const timer = window.setTimeout(dismissIosMatchExport, 6000);
        return () => window.clearTimeout(timer);
    }, [complete, item]);

    const retry = async (part: MatchPart) => {
        setRetrying(part);
        try {
            const output = await item.retry(part);
            setReport(current => current?.item === item
                ? { item, outputs: current.outputs.map(row => row.part === part ? output : row) }
                : current);
        } finally {
            setRetrying(null);
        }
    };

    return (
        <section className="pointer-events-auto w-full max-w-sm rounded-2xl border border-white/15 bg-zinc-900 p-3 text-white shadow-xl"
            style={{ marginTop: 'env(safe-area-inset-top)' }}>
            <div className="flex items-start gap-2">
                <div role="status" className="min-w-0 flex-1 p-1">
                    <p className="truncate text-sm font-medium">{item.title}</p>
                    <p className="text-xs opacity-80">{t('localMusic.iosMatch.librarySaved')} · {t(outputs ? 'localMusic.iosMatch.exportFolder' : 'localMusic.iosMatch.exporting')}</p>
                </div>
                <button type="button" className="grid size-11 shrink-0 place-items-center rounded-lg hover:bg-white/10"
                    aria-label={t('localMusic.cancel')} onClick={dismissIosMatchExport}><X size={18} /></button>
            </div>
            {outputs?.map(({ part, state }) => (
                <div key={part} className="flex items-center justify-between gap-2 px-1 text-xs">
                    <span>{t(`localMusic.iosMatch.${part}`)} · {t(`localMusic.iosMatch.${state === 'failed' ? 'exportFailed' : state}`)}</span>
                    {state === 'failed' && <button type="button" disabled={retrying !== null}
                        className="min-h-11 rounded-lg px-3 text-sky-300 disabled:opacity-50"
                        aria-label={`${t('localMusic.iosMatch.retry')} ${t(`localMusic.iosMatch.${part}`)}`}
                        onClick={() => void retry(part)}>
                        {t(retrying === part ? 'localMusic.iosMatch.exporting' : 'localMusic.iosMatch.retry')}
                    </button>}
                </div>
            ))}
        </section>
    );
}
