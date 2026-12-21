import AVFoundation
import Capacitor
import Foundation
import QuickLook
import UIKit
import UniformTypeIdentifiers

/// Share a stable copy of both segments, even if WebKit reloads mid-preview.
private final class FoliaLogPreview: NSObject, QLPreviewControllerDataSource, QLPreviewControllerDelegate {
    private let file = FileManager.default.temporaryDirectory
        .appendingPathComponent("Folia-\(UUID().uuidString).txt")

    init(_ data: Data) throws {
        super.init()
        try data.write(to: file, options: [.atomic, .completeFileProtection])
    }

    func numberOfPreviewItems(in controller: QLPreviewController) -> Int { 1 }
    func previewController(_ controller: QLPreviewController, previewItemAt index: Int) -> QLPreviewItem {
        file as NSURL
    }
    func previewControllerDidDismiss(_ controller: QLPreviewController) {
        try? FileManager.default.removeItem(at: file)
    }
    deinit { try? FileManager.default.removeItem(at: file) }
}

/// 目录曲目由书签和相对路径原位访问；旧版沙盒文件继续按原引用读取。
@objc(FoliaLocalPlugin)
public class FoliaLocalPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "FoliaLocalPlugin"
    public let jsName = "FoliaLocal"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "pickAudio", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pickFolder", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "trace", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "showDiagnostics", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "readFile", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "readTags", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "coverAsset", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "searchMatchMetadata", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "writeMatch", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "listLibrary", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "importFixture", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "removeTrack", returnType: CAPPluginReturnPromise)
    ]

    private static let scanQueue = DispatchQueue(label: "FoliaLocal.directoryScan", qos: .userInitiated)
    private static let coverQueue = DispatchQueue(label: "FoliaLocal.coverAsset", qos: .utility)
    private static let matchSession = URLSession(configuration: .ephemeral)
    static let libraryDirName = "FoliaLibrary"

    /// UIDocumentPickerViewController 的代理只在该次选取期间存活，由插件持有。
    private var activePickerDelegate: FoliaPickerDelegate?

    @objc func trace(_ call: CAPPluginCall) {
        FoliaDiagnostics.recordWeb(call.getString("line") ?? "")
        call.resolve()
    }

    private var logPreview: FoliaLogPreview?

    @objc func showDiagnostics(_ call: CAPPluginCall) {
        FoliaDiagnostics.snapshot { result in
            guard let presenter = self.bridge?.viewController, presenter.presentedViewController == nil else {
                call.reject("Cannot present diagnostics")
                return
            }
            do {
                let data = try result.get()
                guard !data.isEmpty else { call.reject("No diagnostic events"); return }
                let source = try FoliaLogPreview(data)
                self.logPreview = source
                let preview = QLPreviewController()
                preview.dataSource = source
                preview.delegate = source
                presenter.present(preview, animated: true)
                call.resolve()
            } catch {
                call.reject("Cannot open diagnostics")
            }
        }
    }

    @objc func pickAudio(_ call: CAPPluginCall) {
        DispatchQueue.main.async { self.presentAudioPicker(call) }
    }

    private func presentAudioPicker(_ call: CAPPluginCall) {
        guard let presenter = bridge?.viewController else {
            call.reject("没有可用于弹出文件选择器的视图控制器")
            return
        }
        guard activePickerDelegate == nil, presenter.presentedViewController == nil else {
            call.reject("请关闭当前弹窗后再导入歌曲")
            return
        }
        var types: [UTType] = [.audio]
        if let lrcType = UTType(filenameExtension: "lrc") {
            types.append(lrcType)
        }
        let picker = UIDocumentPickerViewController(forOpeningContentTypes: types, asCopy: true)
        picker.allowsMultipleSelection = true
        let delegate = FoliaPickerDelegate { [weak self] urls, cancelled in
            guard let self = self else { return }
            self.activePickerDelegate = nil
            if cancelled {
                call.resolve(["cancelled": true, "picked": 0, "copied": 0, "tracks": [], "failures": []])
                return
            }
            let result = self.copySelection(urls)
            call.resolve([
                "cancelled": false,
                "picked": urls.count,
                "copied": result.tracks.count,
                "tracks": result.tracks,
                "failures": result.failures
            ])
        }
        activePickerDelegate = delegate
        picker.delegate = delegate
        presenter.present(picker, animated: true)
    }

    /// 整目录导入：选一个音乐根目录，递归扫描子目录里的音频，在各自目录内配对同名歌词。
    /// 曲目 id 由「来源标识 + 相对路径」决定，重复扫描同一棵树会原地更新已有记录。
    @objc func pickFolder(_ call: CAPPluginCall) {
        FoliaDiagnostics.record("folder:request")
        if let sourceID = call.getString("sourceID") {
            Self.scanQueue.async {
                do {
                    let root = try FoliaDirectoryScanner.sourceRoot(id: sourceID, libraryDir: FoliaLibraryStore.sourceIndex)
                    self.scanFolder(root, call: call)
                } catch {
                    call.reject("请重新选择音乐文件夹：\(error.localizedDescription)")
                }
            }
        } else {
            DispatchQueue.main.async { self.presentFolderPicker(call) }
        }
    }

    private func presentFolderPicker(_ call: CAPPluginCall) {
        guard let presenter = bridge?.viewController else {
            call.reject("没有可用于弹出文件选择器的视图控制器")
            return
        }
        guard activePickerDelegate == nil, presenter.presentedViewController == nil else {
            call.reject("请关闭当前弹窗后再导入文件夹")
            return
        }
        // 默认打开“文件”里的 Folia-Aria/Music，也允许选择其他文件提供方。
        let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.folder], asCopy: false)
        picker.directoryURL = FoliaLibraryStore.music
        picker.allowsMultipleSelection = false
        let delegate = FoliaPickerDelegate { [weak self] urls, cancelled in
            guard let self = self else { return }
            self.activePickerDelegate = nil
            let empty: [String: Any] = ["cancelled": true, "root": "", "scanned": 0, "indexed": 0,
                                        "directories": 0, "truncated": false, "tracks": [], "failures": []]
            guard !cancelled, let root = urls.first else {
                FoliaDiagnostics.record("folder:cancelled")
                call.resolve(empty)
                return
            }
            FoliaDiagnostics.record("folder:selected")
            Self.scanQueue.async { self.scanFolder(root, call: call) }
        }
        activePickerDelegate = delegate
        picker.delegate = delegate
        FoliaDiagnostics.record("folder:present")
        presenter.present(picker, animated: true) {
            FoliaDiagnostics.record("folder:presented")
        }
    }

    private func scanFolder(_ root: URL, call: CAPPluginCall) {
        let start = ProcessInfo.processInfo.systemUptime
        FoliaDiagnostics.record("folder:scan-start")
        let scoped = root.startAccessingSecurityScopedResource()
        defer { if scoped { root.stopAccessingSecurityScopedResource() } }
        let result = FoliaDirectoryScanner.scan(root: root, libraryDir: FoliaLibraryStore.sourceIndex)
        let elapsed = (ProcessInfo.processInfo.systemUptime - start) * 1_000
        FoliaDiagnostics.record("folder:scan-finish elapsedMs=\(Int(elapsed)) tracks=\(result.tracks.count) failures=\(result.failures.count)")
        call.resolve(["cancelled": false, "root": root.lastPathComponent, "scanned": result.audioCount,
                      "indexed": result.tracks.count, "directories": result.directories,
                      "truncated": result.truncated, "tracks": result.tracks, "failures": result.failures])
    }

    /// 读取沙盒里的曲目资源，base64 返回。ref 只允许曲库目录内的文件名。
    @objc func readTags(_ call: CAPPluginCall) {
        guard let ref = call.getString("ref") else { call.reject("缺少音频引用"); return }
        Self.scanQueue.async {
            do {
                let access = try FoliaLibraryStore.openAudio(ref: ref)
                let tags = try withExtendedLifetime(access) {
                    try FoliaDirectoryScanner.coordinateRead(at: access.url) { url in
                        try FoliaDirectoryScanner.audioTags(at: url)
                    }
                }
                call.resolve(tags)
            } catch {
                call.reject("无法读取音频标签：\(error.localizedDescription)")
            }
        }
    }

    @objc func coverAsset(_ call: CAPPluginCall) {
        Self.coverQueue.async {
            do {
                let action = call.getString("action")
                if action == "clear" {
                    try FoliaCoverStore.removeIfPresent(FoliaCoverStore.directory())
                    FoliaThumbnailCache.shared.invalidate()
                    call.resolve()
                    return
                }
                guard let assetId = call.getString("assetId"), let digest = FoliaCoverStore.digest(assetId) else {
                    call.reject("封面引用不合法")
                    return
                }
                switch action {
                case "has":
                    let exists = try FoliaCoverStore.asset(digest) != nil
                    call.resolve(["exists": exists])
                case "write":
                    let size = try FoliaCoverStore.write(digest, mime: call.getString("mime"), base64: call.getString("data"))
                    call.resolve(["size": size])
                case "remove":
                    if let asset = try FoliaCoverStore.asset(digest) {
                        try FoliaCoverStore.removeIfPresent(asset.url)
                    }
                    FoliaThumbnailCache.shared.invalidate(digest)
                    call.resolve()
                default:
                    call.reject("未知封面操作")
                }
            } catch {
                call.reject("封面存储操作失败：\(error.localizedDescription)")
            }
        }
    }

    @objc func readFile(_ call: CAPPluginCall) {
        guard let ref = call.getString("ref") else {
            call.reject("缺少 ref")
            return
        }
        if ref.hasPrefix("shared/") {
            DispatchQueue.global(qos: .userInitiated).async {
                do {
                    let data = try FoliaDirectoryScanner.readShared(ref: ref, libraryDir: FoliaLibraryStore.sourceIndex)
                    call.resolve(["ref": ref, "data": data.base64EncodedString(), "size": data.count])
                } catch {
                    call.reject("无法访问原文件，请检查文件或重新选择目录：\(error.localizedDescription)")
                }
            }
            return
        }
        guard let url = FoliaLibraryStore.libraryURL(for: ref) else {
            call.reject("ref 不合法: \(ref)")
            return
        }
        guard FileManager.default.fileExists(atPath: url.path) else {
            call.reject("文件不存在: \(ref)")
            return
        }
        do {
            let data = try Data(contentsOf: url)
            call.resolve(["ref": ref, "data": data.base64EncodedString(), "size": data.count])
        } catch {
            call.reject("读取 \(ref) 失败: \(error.localizedDescription)")
        }
    }

    /// Deezer 的公开搜索接口未对 WKWebView 来源开放 CORS。
    @objc func searchMatchMetadata(_ call: CAPPluginCall) {
        guard let query = call.getString("query")?.trimmingCharacters(in: .whitespacesAndNewlines),
              !query.isEmpty, query.count <= 250,
              var endpoint = URLComponents(string: "https://api.deezer.com/search/track") else {
            call.reject("无效的搜索词")
            return
        }
        let limit = min(25, max(1, call.getInt("limit") ?? 10))
        endpoint.queryItems = [URLQueryItem(name: "q", value: query), URLQueryItem(name: "limit", value: String(limit))]
        guard let url = endpoint.url else { call.reject("无法构建搜索请求"); return }
        let started = ProcessInfo.processInfo.systemUptime
        Self.matchSession.dataTask(with: URLRequest(url: url, timeoutInterval: 8)) { data, response, error in
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            let elapsed = (ProcessInfo.processInfo.systemUptime - started) * 1000
            NSLog("[folia-match] deezer search URLSession status=%ld elapsedMs=%.1f", status, elapsed)
            if let error = error as? URLError {
                let code = error.code == .timedOut ? "timeout" : error.code == .notConnectedToInternet ? "offline" : "transport"
                call.reject(error.localizedDescription, code)
                return
            }
            guard status == 200, let data, data.count <= 512 * 1024,
                  let decoded = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
                  let tracks = decoded["data"] as? [[String: Any]] else {
                call.reject("Deezer 搜索请求失败", String(status))
                return
            }
            NSLog("[folia-match] deezer search results=%ld", tracks.count)
            call.resolve(["tracks": tracks])
        }.resume()
    }

    /// 匹配输出始终写到应用公开的 Documents/Matches；外部音乐来源只需要读权限。
    @objc func writeMatch(_ call: CAPPluginCall) {
        guard let id = call.getString("id"), !id.isEmpty, id.count <= 80,
              id.allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-") }),
              let filename = call.getString("fileName"), let part = call.getString("part") else {
            call.reject("匹配文件缺少有效的曲目标识")
            return
        }
        let title = ((filename as NSString).lastPathComponent as NSString).deletingPathExtension
        let stem = String(decoding: title.utf8.prefix(100), as: UTF8.self).replacingOccurrences(of: ":", with: "-")
        let name = "track-" + stem + "-" + id
        Self.scanQueue.async {
            do {
                let base = FoliaLibraryStore.documents.resolvingSymlinksInPath().standardizedFileURL
                let folder = base.appendingPathComponent("Matches").appendingPathComponent(name)
                guard folder.resolvingSymlinksInPath().standardizedFileURL.path ==
                        folder.path
                    else { throw CocoaError(.fileWriteNoPermission) }
                try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
                let fm = FileManager.default
                let formats = ["jpg", "png", "webp", "gif", "avif"]
                func removeOutput(_ filename: String) throws {
                    let output = folder.appendingPathComponent(filename)
                    if fm.fileExists(atPath: output.path) { try fm.removeItem(at: output) }
                }
                switch part {
                case "metadata":
                    guard let metadata = call.getString("metadata") else { throw CocoaError(.fileWriteUnknown) }
                    try Data(metadata.utf8).write(to: folder.appendingPathComponent("metadata.json"), options: .atomic)
                case "lyrics":
                    if let lyrics = call.getString("lyrics") {
                        try Data(lyrics.utf8).write(to: folder.appendingPathComponent("lyrics.lrc"), options: .atomic)
                    } else {
                        try removeOutput("lyrics.lrc")
                    }
                case "cover":
                    if call.getBool("removeCover") == true {
                        for ext in formats { try removeOutput("cover." + ext) }
                    } else {
                        guard let base64 = call.getString("cover"), let ext = call.getString("ext"),
                              formats.contains(ext), let image = Data(base64Encoded: base64), !image.isEmpty,
                              image.count <= 16 * 1024 * 1024 else { throw CocoaError(.fileWriteUnknown) }
                        try image.write(to: folder.appendingPathComponent("cover." + ext), options: .atomic)
                        for old in formats where old != ext { try removeOutput("cover." + old) }
                    }
                default:
                    throw CocoaError(.fileWriteUnknown)
                }
                call.resolve()
            } catch {
                call.reject("写入匹配文件失败：\(error.localizedDescription)")
            }
        }
    }

    /// 列出曲库目录，供页面比对索引，清理沙盒里没人记录的残留文件。
    @objc func listLibrary(_ call: CAPPluginCall) {
        let dir = FoliaLibraryStore.directory()
        guard let entries = try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: [.fileSizeKey, .contentModificationDateKey]) else {
            call.resolve(["files": []])
            return
        }
        let files = entries.compactMap { url -> [String: Any]? in
            let values = try? url.resourceValues(forKeys: [.fileSizeKey, .contentModificationDateKey])
            let name = url.lastPathComponent
            guard !name.hasPrefix(".") else { return nil }
            var record: [String: Any] = ["ref": name]
            record["size"] = values?.fileSize ?? 0
            record["modifiedAt"] = values?.contentModificationDate?.timeIntervalSince1970 ?? 0
            return record
        }
        call.resolve(["files": files])
    }

    /// 自动化验收用：把包内调试测试曲复制进曲库，等价于手动选中同一个文件。
    @objc func importFixture(_ call: CAPPluginCall) {
        let audioName = call.getString("audioName") ?? "m2-sync.wav"
        let lyricName = call.getString("lyricName") ?? "m2-sync.lrc"
        guard let audioURL = FoliaLibraryStore.bundleWebFile(named: audioName) else {
            call.reject("包内找不到 debug/\(audioName)")
            return
        }
        let lyricURL = FoliaLibraryStore.bundleWebFile(named: lyricName)
        let track = FoliaLibraryStore.importFile(from: audioURL, lyric: lyricURL, fallbackTitle: (audioName as NSString).deletingPathExtension)
        switch track {
        case .ok(let record):
            call.resolve(["cancelled": false, "picked": 1, "copied": 1, "tracks": [record], "failures": []])
        case .failed(let message):
            call.resolve(["cancelled": false, "picked": 1, "copied": 0, "tracks": [], "failures": [["file": audioName, "error": message]]])
        }
    }

    @objc func removeTrack(_ call: CAPPluginCall) {
        if call.getString("ref")?.hasPrefix("shared/") == true {
            call.resolve(["removed": true])
            return
        }
        guard let ref = call.getString("ref"), let url = FoliaLibraryStore.libraryURL(for: ref) else {
            call.reject("缺少或非法的 ref")
            return
        }
        let lyricURL = FoliaLibraryStore.lyricURL(forAudio: url)
        do {
            if FileManager.default.fileExists(atPath: url.path) {
                try FileManager.default.removeItem(at: url)
            }
            if FileManager.default.fileExists(atPath: lyricURL.path) {
                try FileManager.default.removeItem(at: lyricURL)
            }
            call.resolve(["removed": true])
        } catch {
            call.reject("删除 \(ref) 失败: \(error.localizedDescription)")
        }
    }

    private func copySelection(_ urls: [URL]) -> (tracks: [[String: Any]], failures: [[String: Any]]) {
        var lyrics: [String: URL] = [:]
        var audios: [URL] = []
        for url in urls {
            if url.pathExtension.lowercased() == "lrc" {
                lyrics[url.deletingPathExtension().lastPathComponent.lowercased()] = url
            } else {
                audios.append(url)
            }
        }
        var tracks: [[String: Any]] = []
        var failures: [[String: Any]] = []
        for audioURL in audios {
            let stem = audioURL.deletingPathExtension().lastPathComponent
            let lyric = lyrics[stem.lowercased()]
            switch FoliaLibraryStore.importFile(from: audioURL, lyric: lyric, fallbackTitle: stem) {
            case .ok(let record):
                tracks.append(record)
            case .failed(let message):
                failures.append(["file": audioURL.lastPathComponent, "error": message])
            }
        }
        return (tracks, failures)
    }

}

final class FoliaPickerDelegate: NSObject, UIDocumentPickerDelegate {
    private let completion: ([URL], Bool) -> Void
    private var delivered = false

    init(completion: @escaping ([URL], Bool) -> Void) {
        self.completion = completion
    }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        deliver(urls, cancelled: false)
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        deliver([], cancelled: true)
    }

    private func deliver(_ urls: [URL], cancelled: Bool) {
        guard !delivered else { return }
        delivered = true
        completion(urls, cancelled)
    }
}

enum FoliaImportResult {
    case ok([String: Any])
    case failed(String)
}

enum FoliaCoverStore {
    private static let maxBytes = 8 * 1024 * 1024
    private static let formats = [
        "image/avif": "avif", "image/bmp": "bmp", "image/gif": "gif",
        "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp",
    ]

    static func directory() throws -> URL {
        try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask,
                                    appropriateFor: nil, create: false)
            .appendingPathComponent("FoliaCoverAssets", isDirectory: true)
    }

    static func digest(_ assetId: String) -> String? {
        guard assetId.utf8.count == 71, assetId.hasPrefix("sha256:") else { return nil }
        let hex = assetId.dropFirst(7)
        guard hex.utf8.allSatisfy({ (48...57).contains($0) || (97...102).contains($0) }) else { return nil }
        return String(hex)
    }

    static func asset(_ digest: String) throws -> (url: URL, mime: String)? {
        let dir = try directory()
        for (mime, ext) in formats {
            let url = dir.appendingPathComponent(digest).appendingPathExtension(ext)
            if FileManager.default.fileExists(atPath: url.path) { return (url, mime) }
        }
        return nil
    }

    static func write(_ digest: String, mime: String?, base64: String?) throws -> Int {
        guard let mime, let ext = formats[mime], let base64,
              base64.utf8.count <= ((maxBytes + 2) / 3) * 4,
              let data = Data(base64Encoded: base64), !data.isEmpty, data.count <= maxBytes else {
            throw CocoaError(.fileWriteUnknown)
        }
        let dir = try directory()
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let url = dir.appendingPathComponent(digest).appendingPathExtension(ext)
        // The digest identifies the bytes, so an existing asset can retain its original MIME.
        if try asset(digest) == nil {
            try data.write(to: url, options: .atomic)
        }
        return data.count
    }

    static func removeIfPresent(_ url: URL) throws {
        do {
            try FileManager.default.removeItem(at: url)
        } catch let error as CocoaError where error.code == .fileNoSuchFile {
            return
        }
    }
}

enum FoliaLibraryStore {
    static let documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
    static let music = documents.appendingPathComponent("Music", isDirectory: true)
    static let sourceIndex = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        .appendingPathComponent("FoliaSources", isDirectory: true)

    static func libraryURL(for ref: String) -> URL? {
        let name = (ref as NSString).lastPathComponent
        guard name == ref, !name.isEmpty, !name.hasPrefix("."), !name.contains("/"), !name.contains("..") else { return nil }
        let root = directory()
        let file = root.appendingPathComponent(name)
        guard file.resolvingSymlinksInPath().deletingLastPathComponent().standardizedFileURL.path ==
            root.resolvingSymlinksInPath().standardizedFileURL.path else { return nil }
        return file
    }

    static func openAudio(ref: String) throws -> FoliaFileAccess {
        guard FoliaDirectoryScanner.isAudioExtension((ref as NSString).pathExtension) else {
            throw CocoaError(.fileReadInvalidFileName)
        }
        let access: FoliaFileAccess
        if ref.hasPrefix("shared/") {
            access = try FoliaDirectoryScanner.openShared(ref: ref, libraryDir: sourceIndex)
        } else if let url = libraryURL(for: ref) {
            access = FoliaFileAccess(url: url)
        } else {
            throw CocoaError(.fileReadInvalidFileName)
        }
        // Coordinate once to give file providers a chance to materialize the file.
        // AVPlayer reads from the URL while the directory grant remains held.
        try FoliaDirectoryScanner.coordinateRead(at: access.url) { url in
            guard try url.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile == true else {
                throw CocoaError(.fileReadNoSuchFile)
            }
            try FileHandle(forReadingFrom: url).close()
        }
        return access
    }

    /// 曲库目录固定在 Documents/FoliaLibrary，重启后路径不变。
    static func directory() -> URL {
        let base = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first
            ?? FileManager.default.temporaryDirectory
        let dir = base.appendingPathComponent(FoliaLocalPlugin.libraryDirName, isDirectory: true)
        if !FileManager.default.fileExists(atPath: dir.path) {
            try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        }
        return dir
    }

    static func lyricURL(forAudio audio: URL) -> URL {
        audio.deletingPathExtension().appendingPathExtension("lrc")
    }

    /// 包内 web 资源（cap sync 把 app/web 复制成 App/public）。
    static func bundleWebFile(named name: String) -> URL? {
        let candidates = [
            Bundle.main.resourceURL?.appendingPathComponent("public/debug/\(name)"),
            Bundle.main.resourceURL?.appendingPathComponent("App/public/debug/\(name)")
        ].compactMap { $0 }
        return candidates.first { FileManager.default.fileExists(atPath: $0.path) }
    }

    static func importFile(from audioURL: URL, lyric: URL?, fallbackTitle: String) -> FoliaImportResult {
        let id = UUID().uuidString
        let ext = audioURL.pathExtension.lowercased()
        let dest = directory().appendingPathComponent("\(id).\(ext)")
        let fm = FileManager.default
        // asCopy: true 的选择器已经把文件复制到我们的临时目录；直接移动最省事。
        do {
            if fm.fileExists(atPath: dest.path) { try fm.removeItem(at: dest) }
            try fm.copyItem(at: audioURL, to: dest)
        } catch {
            return .failed("复制失败: \(error.localizedDescription)")
        }
        var lyricRef: String?
        if let lyric = lyric {
            let lyricDest = lyricURL(forAudio: dest)
            do {
                try fm.copyItem(at: lyric, to: lyricDest)
                lyricRef = lyricDest.lastPathComponent
            } catch {
                lyricRef = nil
            }
        }
        var record: [String: Any] = [
            "id": id,
            "fileName": audioURL.lastPathComponent,
            "ref": dest.lastPathComponent,
            "fileSize": ((try? fm.attributesOfItem(atPath: dest.path))?[.size] as? Int) ?? 0,
            "mimeType": UTType(filenameExtension: ext)?.preferredMIMEType ?? "application/octet-stream",
            "title": fallbackTitle,
            "addedAt": Date().timeIntervalSince1970 * 1000
        ]
        record["duration"] = durationMilliseconds(of: dest)
        if let lyricRef = lyricRef {
            record["lyricRef"] = lyricRef
        }
        return .ok(record)
    }

    static func durationMilliseconds(of url: URL) -> Int {
        let asset = AVURLAsset(url: url)
        let seconds = CMTimeGetSeconds(asset.duration)
        guard seconds.isFinite, seconds > 0 else { return 0 }
        return Int(seconds * 1000)
    }
}
