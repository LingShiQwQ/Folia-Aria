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
            // Capacitor replaces the configuration's userContentController
            // before this hook. Use the installed controller, before first load.
            let launch = "window.foliaHost = '\(UUID().uuidString)'"
            webView.configuration.userContentController.addUserScript(
                WKUserScript(source: launch, injectionTime: .atDocumentStart, forMainFrameOnly: true)
            )
            let trace = FoliaNavigationTrace(forwardingTo: delegate)
            navigationTrace = trace
            webView.navigationDelegate = trace
            for event in [ProcessInfo.thermalStateDidChangeNotification, UIApplication.didBecomeActiveNotification] {
                NotificationCenter.default.addObserver(self, selector: #selector(syncThermalState),
                                                       name: event, object: nil)
            }
            syncThermalState()
        }
    }

    @objc private func syncThermalState() {
        DispatchQueue.main.async { [weak self] in
            if let webView = self?.webView { FoliaNavigationTrace.publishThermalState(webView) }
        }
    }

    override open func didReceiveMemoryWarning() {
        super.didReceiveMemoryWarning()
        webView?.evaluateJavaScript("window.dispatchEvent(new Event('folia:memory'))", completionHandler: nil)
        FoliaDiagnostics.record("memory:warning")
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
    private let requests = FoliaCoverRequests<ObjectIdentifier>()
    private var active: [ObjectIdentifier: (group: String, task: WKURLSchemeTask)] = [:]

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
        let size = FoliaCoverThumbnail.size(for: url)
        let group = "\(digest):\(size ?? 0)"
        active[key] = (group, task)
        guard let operation = requests.join(group, key) else { return }
        let queued = ProcessInfo.processInfo.systemUptime
        operation.addExecutionBlock { [weak self, weak operation] in
            guard let operation, !operation.isCancelled else { return }
            let start = ProcessInfo.processInfo.systemUptime
            var hit = false
            let result = autoreleasepool {
                Result { try Self.readCover(digest, size: size, hit: &hit) }
            }
            guard !operation.isCancelled else { return }
            let elapsed = ProcessInfo.processInfo.systemUptime - start
            let bytes = (try? result.get().data.count) ?? 0
            NSLog("[folia-cover] size=%ld wait=%.1fms read=%.1fms hit=%d bytes=%ld",
                  size ?? 0, (start - queued) * 1000, elapsed * 1000, hit ? 1 : 0, bytes)
            DispatchQueue.main.async { [weak self] in
                guard let self else { return }
                for id in self.requests.finish(group, operation) {
                    guard let entry = self.active[id], entry.group == group,
                          let target = entry.task.request.url else { continue }
                    self.respond(to: entry.task, url: target, result: result)
                    self.active[id] = nil
                }
            }
        }
        reads.addOperation(operation)
    }

    private nonisolated static func readCover(_ digest: String, size: Int?, hit: inout Bool) throws -> (data: Data, mime: String) {
        let cache = FoliaThumbnailCache.shared
        let generation = cache.generation
        guard let asset = try FoliaCoverStore.asset(digest) else { throw URLError(.fileDoesNotExist) }
        if let size {
            if let cached = cache.read(digest, size: size) {
                hit = true
                return cached
            }
            if let thumbnail = try FoliaCoverThumbnail.render(asset.url, maxPixel: size) {
                cache.store(thumbnail.data, digest: digest, size: size, generation: generation)
                return thumbnail
            }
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
            guard active[ObjectIdentifier(task)] != nil else { return }
            if task.request.httpMethod == "GET" { task.didReceive(data) }
            if active[ObjectIdentifier(task)] != nil { task.didFinish() }
        } catch {
            task.didFailWithError(error)
        }
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {
        let key = ObjectIdentifier(task)
        guard let entry = active.removeValue(forKey: key) else { return }
        requests.cancel(entry.group, key)
        NSLog("[folia-cover] cancelled")
    }
}

/// Keep Capacitor's navigation policies and recovery while capturing Release logs.
private final class FoliaNavigationTrace: NSObject, WKNavigationDelegate {
    private let original: WKNavigationDelegate
    private var terminationCount = 0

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
        FoliaDiagnostics.record("web:load-start")
        original.webView?(webView, didStartProvisionalNavigation: navigation)
    }

    @MainActor static func publishThermalState(_ webView: WKWebView) {
        let level = ProcessInfo.processInfo.thermalState.rawValue
        FoliaDiagnostics.record("thermal:state level=\(level)")
        webView.evaluateJavaScript("window.foliaThermalLevel=\(level);window.dispatchEvent(new CustomEvent('folia:thermal',{detail:window.foliaThermalLevel}))",
                                   completionHandler: nil)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        FoliaDiagnostics.record("web:load-finish")
        original.webView?(webView, didFinish: navigation)
        Self.publishThermalState(webView)
        // The in-page log is also usable when the Files preview isn't available.
        // A count belongs to this web view and survives its content processes.
        webView.evaluateJavaScript("window.foliaWebTerminations=\(terminationCount);window.dispatchEvent(new Event('folia:web-terminations'))",
                                   completionHandler: nil)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        terminationCount += 1
        FoliaDiagnostics.record("web:process-terminated")
        original.webViewWebContentProcessDidTerminate?(webView)
    }
}
