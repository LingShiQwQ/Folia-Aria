import Capacitor
import UIKit
import WebKit

/// 在 Capacitor 建好 bridge、还没加载 web 之前注册应用自带的插件。
///
/// Capacitor 只自动注册它自带的插件和 `capacitor.config.json` 里 `packageClassList`
/// 列出的 npm 插件；本仓库的原生插件没有 npm 包，所以必须手动注册。
/// 选 `registerPluginInstance` 而不是 `registerPluginType`：后者在
/// `autoRegisterPlugins == true` 时直接返回，永远注册不上。
public class FoliaBridgeViewController: CAPBridgeViewController {
    private var navigationTrace: FoliaNavigationTrace?

    override open func capacitorDidLoad() {
        super.capacitorDidLoad()
        bridge?.registerPluginInstance(FoliaLocalPlugin())
        bridge?.registerPluginInstance(FoliaAudioPlugin())
        if let webView, let delegate = webView.navigationDelegate {
            let trace = FoliaNavigationTrace(forwardingTo: delegate)
            navigationTrace = trace
            webView.navigationDelegate = trace
        }
    }

    override open func didReceiveMemoryWarning() {
        super.didReceiveMemoryWarning()
        NSLog("[folia-lifecycle] memory:warning pid=%d", ProcessInfo.processInfo.processIdentifier)
    }
}

/// Keep Capacitor's navigation policies and recovery while capturing Release logs.
private final class FoliaNavigationTrace: NSObject, WKNavigationDelegate {
    private let original: WKNavigationDelegate

    init(forwardingTo original: WKNavigationDelegate) {
        self.original = original
    }

    override func responds(to selector: Selector!) -> Bool {
        super.responds(to: selector) || original.responds(to: selector)
    }

    override func forwardingTarget(for selector: Selector!) -> Any? {
        original.responds(to: selector) ? original : super.forwardingTarget(for: selector)
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        NSLog("[folia-lifecycle] web:load-start pid=%d", ProcessInfo.processInfo.processIdentifier)
        original.webView?(webView, didStartProvisionalNavigation: navigation)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        NSLog("[folia-lifecycle] web:load-finish pid=%d", ProcessInfo.processInfo.processIdentifier)
        original.webView?(webView, didFinish: navigation)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        NSLog("[folia-lifecycle] web:process-terminated pid=%d", ProcessInfo.processInfo.processIdentifier)
        original.webViewWebContentProcessDidTerminate?(webView)
    }
}
