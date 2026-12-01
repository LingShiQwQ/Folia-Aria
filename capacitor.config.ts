import type { CapacitorConfig } from '@capacitor/cli';

// 容器只做两件事：把包内 Web 舞台加载起来，并保留全屏无滚动的画布。
// 音频自动播放与 Range 请求由 Capacitor 容器默认满足：
//   node_modules/@capacitor/ios/Sources/Capacitor/CAPBridgeViewController.swift:129 allowsInlineMediaPlayback = true
//   node_modules/@capacitor/ios/Sources/Capacitor/CAPBridgeViewController.swift:132 mediaTypesRequiringUserActionForPlayback = []
//   node_modules/@capacitor/ios/Sources/Capacitor/WebViewAssetHandler.swift:71-85 处理 Range 请求
const config: CapacitorConfig = {
    appId: 'top.izuna.folia.ios',
    appName: 'Folia-Aria',
    webDir: 'app/web',
    backgroundColor: '#09090b',
    ios: {
        scheme: 'localhost',
        contentInset: 'never',
        scrollEnabled: false,
        loggingBehavior: 'debug',
    },
};

export default config;
