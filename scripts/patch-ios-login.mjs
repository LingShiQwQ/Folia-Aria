// Only public service roots belong in a Vite bundle. Never echo the
// supplied string on failure (it might accidentally contain credentials).
export function loginServices(env) {
    const services = {};
    for (const key of ['VITE_QQ_API_BASE', 'VITE_KUGOU_API_BASE']) {
        const value = env[key]?.trim();
        if (!value) {
            services[key] = '';
            continue;
        }
        const url = URL.parse(value);
        if (!url || url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
            throw new Error(`${key} 需要不含凭据、查询参数或片段的 HTTPS 服务地址`);
        }
        services[key] = url.href.replace(/\/$/, '');
    }
    return services;
}

export function patchIosLogin(replace) {
    // Reading a profile must not claim or upgrade a membership.
    replace('sources/kugou/core/kugouProvider.ts', 'const claimedYouthVip = await ensureKugouYouthVip(user.id);',
        "const claimedYouthVip = transport.runtime !== 'web' && await ensureKugouYouthVip(user.id);");
    // The QQ backend supports its opaque session in a header. Keep it
    // out of request URLs, including on cross-origin iOS requests.
    replace('sources/qq/core/qqTransport.ts', '        if (isSameOriginBase(base)) {',
        "        if (isSameOriginBase(base) || !isQqDesktop()) {");
    const window = 'src/components/login/window/';
    const screen = window + 'LoginScreen.tsx';
    const column = window + 'PlatformColumn.tsx';
    for (const [locale, unavailable, open, missing] of [
        ['zh-CN', '此版本暂未配置登录服务，仍可使用本地曲库', '打开本地曲库', '未配置登录服务'],
        ['en', 'Sign-in is not configured in this build. You can still use your local library.', 'Open local library', 'Sign-in not configured'],
        ['in', 'Login belum diatur pada versi ini. Pustaka lokal tetap tersedia.', 'Buka pustaka lokal', 'Login belum diatur'],
        ['vi', 'Phiên bản này chưa thiết lập đăng nhập. Bạn vẫn có thể dùng thư viện cục bộ.', 'Mở thư viện cục bộ', 'Chưa thiết lập đăng nhập'],
    ]) {
        const file = 'src/i18n/locales/' + locale + '.ts';
        replace(file, '    "rowSignedOut":', `    "iosSignInUnavailable": "${unavailable}",
    "iosOpenLocal": "${open}",
    "rowSignedOut":`);
        replace(file, '    "providerNotConfigured":', `    "iosLoginMissing": "${missing}",
    "providerNotConfigured":`);
    }
    replace(screen, "import PlatformColumn from './PlatformColumn';",
        "import PlatformColumn from './PlatformColumn';\nimport { useSearchNavigationStore } from '../../../stores/useSearchNavigationStore';");
    replace(screen, "    if (scene === 'setup' && shownSetup) {",
        `    const noService = scene === 'none' && rows.every(row => rowStatus(row) === 'off');
    if (noService) {
        headline = t('login.iosSignInUnavailable');
        actions = [{ label: t('login.iosOpenLocal'), primary: true, onClick: () => {
            onClose();
            useSearchNavigationStore.getState().setHomeViewTab('local');
        } }];
    } else if (scene === 'setup' && shownSetup) {`);
    replace(screen, '            tile={(\n                <LoginTile',
        '            tile={noService ? null : (\n                <LoginTile');
    // Keep platform-specific explanations and the upstream keyboard, click,
    // QR, cancellation and logout guards. Compact rows need the note too.
    replace(column, "t(row.availability.messageKey ?? 'home.providerNotConfigured')",
        "t(row.availability.messageKey ?? 'home.iosLoginMissing')");
    replace(column, "t(messageKey ?? 'home.providerNotConfigured')",
        "t(messageKey ?? 'home.iosLoginMissing')");
    replace(column, "text={t('home.providerNotConfigured')}", "text={state ?? t('home.iosLoginMissing')}");
    replace(column, 'h-9 max-w-[168px] shrink-0 gap-2.5 px-2', 'min-h-12 shrink-0 gap-2 px-2');
    replace(column, 'opacity-[0.42]', 'opacity-[0.72]');
    replace(column, '                            {tall ? (\n                                <span className="flex min-w-0 flex-1 flex-col gap-0.5">',
        `                            {tall || status === 'off' ? (
                                <span className="flex min-w-0 flex-1 flex-col gap-0.5">`);
    // Expose the configured adapter's individual declarations to the
    // diagnostics/tests without publishing account or session information.
    replace(column, "import { filterRows } from './loginView';",
        `import { filterRows } from './loginView';
import { getOnlineMusicProvider } from '../../../services/onlineMusic/providerRegistry';

function iosCapabilities(row: ProviderAccountSummary) {
    const provider = row.availability.configured && getOnlineMusicProvider(row.providerId);
    if (!provider) return '';
    const caps = provider.capabilities;
    return [
        caps.auth && row.requiresAccount !== false && provider.auth && 'auth',
        provider.auth?.getLoginStatus && 'profile',
        caps.playlists && provider.library?.getUserPlaylists && 'playlists',
        caps.search && provider.search && 'search',
        caps.playback && (provider.playback || provider.externalPlayback) && 'playback',
    ].filter(Boolean).join(' ');
}`);
    replace(column, '                            data-row={row.providerId}',
        '                            data-row={row.providerId}\n                            data-ios-capabilities={iosCapabilities(row)}');
}
