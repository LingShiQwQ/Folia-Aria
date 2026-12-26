import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, CopyButton } from '../kit';
import { pageLogSnapshot } from '../../../../services/iosPageLog';

export function IosPageLogPanel({ fallback }: { fallback: boolean }) {
    const { t } = useTranslation();
    const [{ text, saved }] = useState(pageLogSnapshot);
    const [failed, setFailed] = useState(false);
    const [file] = useState(() => {
        if (!navigator.share || !navigator.canShare) return;
        try {
            const log = new File([text], 'Folia-page.txt', { type: 'text/plain' });
            return navigator.canShare({ files: [log] }) ? log : undefined;
        } catch { return undefined; }
    });
    const share = async () => {
        if (!file) return;
        setFailed(false);
        try {
            await navigator.share({ files: [file] });
        } catch (error) {
            if (!(error instanceof DOMException && error.name === 'AbortError')) setFailed(true);
        }
    };
    return (
        <section className="col-span-full min-w-0 rounded-xl bg-[var(--st-card)] p-3 text-sm text-[color:var(--st-t1)]">
            <div className="flex flex-wrap items-center gap-2">
                <strong className="mr-auto">{t('help.iosPageLog')}</strong>
                <CopyButton text={text}>{t('options.settingsCopy')}</CopyButton>
                {file && <Button onClick={() => void share()}>{t('help.iosPageLogShare')}</Button>}
            </div>
            {fallback && <p role="status">{t('help.iosDiagnosticsFallback')}</p>}
            {!saved && <p role="status">{t('help.iosPageLogVolatile')}</p>}
            {failed && <p role="status">{t('help.iosPageLogShareFailed')}</p>}
            <textarea readOnly value={text} aria-label={t('help.iosPageLog')} data-testid="ios-page-log"
                className="mt-2 block w-full select-text rounded-lg bg-[var(--st-fill)] p-2 font-mono text-xs"
                rows={8} style={{ WebkitUserSelect: 'text' }} />
        </section>
    );
}
