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
    private let updates = FoliaWebPackage.configured()

    override open func instanceDescriptor() -> InstanceDescriptor {
        let descriptor = super.instanceDescriptor()
        if let location = try? updates?.launch() {
            descriptor.appLocation = location
        }
        return descriptor
    }

    override open func webViewConfiguration(for instanceConfiguration: InstanceConfiguration) -> WKWebViewConfiguration {
        let configuration = super.webViewConfiguration(for: instanceConfiguration)
        configuration.setURLSchemeHandler(FoliaCoverSchemeHandler(), forURLScheme: "folia-cover")
        return configuration
    }

    override open func capacitorDidLoad() {
        super.capacitorDidLoad()
        if let updates, let bridge, let webView {
            let handler = FoliaWebReady(updates, origin: bridge.config.serverURL)
            webView.configuration.userContentController.add(handler, name: "foliaReady")
        }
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

private final class FoliaWebReady: NSObject, WKScriptMessageHandler {
    private let updates: FoliaWebPackage
    private let origin: URL
    private var mounted = false

    init(_ updates: FoliaWebPackage, origin: URL) {
        self.updates = updates
        self.origin = origin
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard !mounted, message.frameInfo.isMainFrame, message.body as? String == "mounted",
              let url = message.frameInfo.request.url, url.scheme == origin.scheme,
              url.host == origin.host, url.port == origin.port else { return }
        mounted = true
        DispatchQueue.global(qos: .utility).async { [updates] in
            do {
                try updates.confirm()
                try updates.importFromDocuments()
            } catch {
                NSLog("[folia-web] Update rejected: %@", error.localizedDescription)
            }
        }
    }
}

private final class FoliaCoverSchemeHandler: NSObject, WKURLSchemeHandler {
    // Keep only one ImageIO decode in flight. WKURLSchemeTask callbacks and
    // cancellation stay on the main queue, including after a page reload.
    private let reads: OperationQueue = {
        let queue = OperationQueue()
        queue.maxConcurrentOperationCount = 1
        queue.qualityOfService = .userInitiated
        return queue
    }()
    private var active: [ObjectIdentifier: (operation: BlockOperation, task: WKURLSchemeTask)] = [:]

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url, url.host == "asset",
              task.request.httpMethod == "GET" || task.request.httpMethod == "HEAD",
              let path = URLComponents(url: url, resolvingAgainstBaseURL: false)?.percentEncodedPath,
              let assetId = String(path.dropFirst()).removingPercentEncoding,
              let digest = FoliaCoverStore.digest(assetId) else {
            task.didFailWithError(URLError(.unsupportedURL))
            return
        }
        let key = ObjectIdentifier(task)
        let operation = BlockOperation()
        active[key] = (operation, task)
        operation.addExecutionBlock { [weak self, weak operation] in
            guard let operation, !operation.isCancelled else { return }
            let result = autoreleasepool {
                Result { try Self.readCover(digest, url: url) }
            }
            guard !operation.isCancelled else { return }
            DispatchQueue.main.async { [weak self] in
                guard let self, let entry = self.active[key], entry.operation === operation else { return }
                self.active[key] = nil
                self.respond(to: entry.task, url: url, result: result)
            }
        }
        reads.addOperation(operation)
    }

    private nonisolated static func readCover(_ digest: String, url: URL) throws -> (data: Data, mime: String) {
        guard let asset = try FoliaCoverStore.asset(digest) else { throw URLError(.fileDoesNotExist) }
        if let size = FoliaCoverThumbnail.size(for: url),
           let thumbnail = try FoliaCoverThumbnail.render(asset.url, maxPixel: size) {
            return thumbnail
        }
        return (try Data(contentsOf: asset.url, options: .mappedIfSafe), asset.mime)
    }

    private func respond(to task: WKURLSchemeTask, url: URL, result: Result<(data: Data, mime: String), Error>) {
        do {
            let (data, mime) = try result.get()
            let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: [
                "Content-Type": mime,
                "Content-Length": String(data.count),
                "Access-Control-Allow-Origin": "*",
                "Content-Security-Policy": "sandbox; frame-ancestors 'none'",
            ])
            guard let response else { throw URLError(.badServerResponse) }
            task.didReceive(response)
            if task.request.httpMethod == "GET" { task.didReceive(data) }
            task.didFinish()
        } catch {
            task.didFailWithError(error)
        }
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {
        active.removeValue(forKey: ObjectIdentifier(task))?.operation.cancel()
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
