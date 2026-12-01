import AVFoundation
import Capacitor
import Foundation
import UIKit
import UniformTypeIdentifiers

/// 把 Apple 系统文件选择器选中的音频和同名歌词复制进应用沙盒，返回给 Web 曲库。
///
/// 设计约束（与交接文档一致）：
/// - 只记稳定 ref（沙盒内相对路径），不记一次性 URL，重启后仍能播放。
/// - 音频字节由 `readFile` 以 base64 交给页面，页面拼成 Blob URL 喂 `<audio>`；
///   自定义 URL scheme 上的 `fetch` 在模拟器里实测不可用，Blob 路径已验证能播能拖动。
@objc(FoliaLocalPlugin)
public class FoliaLocalPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "FoliaLocalPlugin"
    public let jsName = "FoliaLocal"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "pickAudio", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pickFolder", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "readFile", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "listLibrary", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "importFixture", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "removeTrack", returnType: CAPPluginReturnPromise)
    ]

    static let libraryDirName = "FoliaLibrary"

    /// UIDocumentPickerViewController 的代理只在该次选取期间存活，由插件持有。
    private var activePickerDelegate: FoliaPickerDelegate?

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
    /// 曲目 id 由「根目录名 + 相对路径」决定，重复扫描同一棵树会原地更新已有记录。
    @objc func pickFolder(_ call: CAPPluginCall) {
        DispatchQueue.main.async { self.presentFolderPicker(call) }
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
        // asCopy: false —— 要的是目录本身，逐个文件由扫描器复制，目录结构保留在相对路径里。
        let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.folder], asCopy: false)
        picker.allowsMultipleSelection = false
        let delegate = FoliaPickerDelegate { [weak self] urls, cancelled in
            guard let self = self else { return }
            self.activePickerDelegate = nil
            let empty: [String: Any] = ["cancelled": true, "root": "", "scanned": 0, "copied": 0,
                                        "directories": 0, "truncated": false, "tracks": [], "failures": []]
            guard !cancelled, let root = urls.first else {
                call.resolve(empty)
                return
            }
            let scoped = root.startAccessingSecurityScopedResource()
            // 扫描 + 拷贝 + 时长探测都放在后台队列：整库可能上千首，主线程会卡住界面。
            DispatchQueue.global(qos: .userInitiated).async {
                let result = FoliaDirectoryScanner.scan(root: root, libraryDir: FoliaLibraryStore.directory())
                if scoped { root.stopAccessingSecurityScopedResource() }
                DispatchQueue.main.async {
                    call.resolve([
                        "cancelled": false,
                        "root": root.lastPathComponent,
                        "scanned": result.audioCount,
                        "copied": result.tracks.count,
                        "directories": result.directories,
                        "truncated": result.truncated,
                        "tracks": result.tracks,
                        "failures": result.failures
                    ])
                }
            }
        }
        activePickerDelegate = delegate
        picker.delegate = delegate
        presenter.present(picker, animated: true)
    }

    /// 读取沙盒里的曲目资源，base64 返回。ref 只允许曲库目录内的文件名。
    @objc func readFile(_ call: CAPPluginCall) {
        guard let ref = call.getString("ref") else {
            call.reject("缺少 ref")
            return
        }
        guard let url = libraryURL(for: ref) else {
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
        guard let ref = call.getString("ref"), let url = libraryURL(for: ref) else {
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

    private func libraryURL(for ref: String) -> URL? {
        let name = (ref as NSString).lastPathComponent
        // 只允许曲库目录内的普通文件名，避免越权读写。
        guard !name.isEmpty, name != ".", !name.contains("/"), !name.contains("..") else { return nil }
        return FoliaLibraryStore.directory().appendingPathComponent(name)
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

enum FoliaLibraryStore {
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
