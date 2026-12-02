// 整目录导入的原位索引。
//
// 这个文件只依赖 Foundation / AVFoundation / UniformTypeIdentifiers，不引入 Capacitor，
// 所以同一个文件可以既编进 App 目标又编进 AppTests 目标，在模拟器里直接单测。
//
// 曲目身份用「来源标识 + 相对路径」的哈希：重复扫描同一棵树时，同一首歌拿到同一个 id，
// 曲库记录原地更新，队列里的引用不会失效；歌词只在同一个目录里按文件名配对，
// 不再跨专辑用同名文件撞车。

import AVFoundation
import Foundation
import UniformTypeIdentifiers

/// 一次目录扫描的结果。
struct FoliaScanResult {
    var tracks: [[String: Any]] = []
    var failures: [[String: Any]] = []
    var audioCount = 0
    var directories = 0
    var truncated = false
}

/// Keeps the folder grant alive for as long as AVFoundation can read the original file.
final class FoliaFileAccess {
    let url: URL
    private let scopedRoot: URL?

    init(url: URL, scopedRoot: URL? = nil) {
        self.url = url
        self.scopedRoot = scopedRoot
    }

    deinit {
        scopedRoot?.stopAccessingSecurityScopedResource()
    }
}

enum FoliaDirectoryScanner {
    /// 单次导入的音频上限：真机上一次选整库可能上万首，逐首读取属性会拖慢导入。
    static let maxAudioFiles = 2000

    /// 稳定 id：FNV-1a 64 位哈希，输入是「来源标识/相对路径」。
    static func stableId(sourceID: String, relativePath: String) -> String {
        var hash: UInt64 = 0xcbf2_9ce4_8422_2325
        for byte in "\(sourceID)/\(relativePath)".utf8 {
            hash ^= UInt64(byte)
            hash = hash &* 0x1000_0000_01b3
        }
        return String(format: "dir-%016llx", hash)
    }

    // 书签可在容器路径改变后重新解析；显示名不能用来识别文件提供方。
    private static func sourceID(for root: URL, library: URL) throws -> String {
        let index = library.appendingPathComponent(".sources.json")
        let fm = FileManager.default
        var sources = fm.fileExists(atPath: index.path)
            ? try JSONDecoder().decode([String: Data].self, from: Data(contentsOf: index))
            : [:]
        for (id, bookmark) in sources {
            var stale = false
            guard let url = try? URL(resolvingBookmarkData: bookmark, options: [], relativeTo: nil,
                                     bookmarkDataIsStale: &stale),
                  url.resolvingSymlinksInPath().standardizedFileURL.path == root.resolvingSymlinksInPath().standardizedFileURL.path else { continue }
            if stale {
                sources[id] = try root.bookmarkData(options: .minimalBookmark, includingResourceValuesForKeys: nil, relativeTo: nil)
                try JSONEncoder().encode(sources).write(to: index, options: .atomic)
            }
            return id
        }
        let id = UUID().uuidString
        sources[id] = try root.bookmarkData(options: .minimalBookmark, includingResourceValuesForKeys: nil, relativeTo: nil)
        try JSONEncoder().encode(sources).write(to: index, options: .atomic)
        return id
    }

    static func sourceRoot(id: String, libraryDir: URL) throws -> URL {
        let index = libraryDir.appendingPathComponent(".sources.json")
        let bookmarks = try JSONDecoder().decode([String: Data].self, from: Data(contentsOf: index))
        guard let bookmark = bookmarks[id] else { throw CocoaError(.fileReadNoSuchFile) }
        var stale = false
        return try URL(resolvingBookmarkData: bookmark, options: [], relativeTo: nil, bookmarkDataIsStale: &stale)
    }

    static func openShared(ref: String, libraryDir: URL) throws -> FoliaFileAccess {
        let parts = ref.components(separatedBy: "/")
        guard parts.count >= 3, parts[0] == "shared", UUID(uuidString: parts[1]) != nil,
              parts.dropFirst(2).allSatisfy({ !$0.isEmpty && !$0.hasPrefix(".") }),
              let name = parts.last, name.lowercased().hasSuffix(".lrc") ||
                isAudioExtension((name as NSString).pathExtension) else { throw CocoaError(.fileReadInvalidFileName) }
        let root = try sourceRoot(id: parts[1], libraryDir: libraryDir)
        let scoped = root.startAccessingSecurityScopedResource()
        let file = parts.dropFirst(2).reduce(root) { $0.appendingPathComponent($1) }
        let access = FoliaFileAccess(url: file, scopedRoot: scoped ? root : nil)
        let prefix = root.resolvingSymlinksInPath().standardizedFileURL.path + "/"
        guard file.resolvingSymlinksInPath().standardizedFileURL.path.hasPrefix(prefix) else {
            throw CocoaError(.fileReadNoPermission)
        }
        return access
    }

    static func readShared(ref: String, libraryDir: URL) throws -> Data {
        let access = try openShared(ref: ref, libraryDir: libraryDir)
        return try withExtendedLifetime(access) { try coordinateRead(at: access.url) { try Data(contentsOf: $0) } }
    }

    static func coordinateRead<T>(at file: URL, read: (URL) throws -> T) throws -> T {
        var coordinationError: NSError?
        var result: Result<T, Error>?
        NSFileCoordinator().coordinate(readingItemAt: file, options: [], error: &coordinationError) { url in
            result = Result { try read(url) }
        }
        if let error = coordinationError { throw error }
        guard let result = result else { throw CocoaError(.fileReadUnknown) }
        return try result.get()
    }

    /// 扩展名是不是音频。
    static func isAudioExtension(_ ext: String) -> Bool {
        guard !ext.isEmpty, let type = UTType(filenameExtension: ext.lowercased()) else { return false }
        return type.conforms(to: .audio)
    }

    /// 递归扫描 root，只在 libraryDir 登记来源书签。
    /// 隐藏项、符号链接、非音频文件都跳过；每个失败都带上相对路径与原因。
    static func scan(root: URL, libraryDir: URL) -> FoliaScanResult {
        var result = FoliaScanResult()
        let fm = FileManager.default
        let sourceID: String
        do {
            try fm.createDirectory(at: libraryDir, withIntermediateDirectories: true)
            sourceID = try Self.sourceID(for: root, library: libraryDir)
        } catch {
            result.failures.append(["file": root.lastPathComponent, "error": "无法登记曲库来源：\(error.localizedDescription)"])
            return result
        }

        var coordinationError: NSError?
        NSFileCoordinator().coordinate(readingItemAt: root, options: [], error: &coordinationError) { directory in
            result = scanContents(root: directory, sourceID: sourceID)
        }
        if let error = coordinationError {
            result.failures.append(["file": root.lastPathComponent, "error": error.localizedDescription])
        }
        return result
    }

    private static func scanContents(root: URL, sourceID: String) -> FoliaScanResult {
        var result = FoliaScanResult()
        let fm = FileManager.default
        let keys: [URLResourceKey] = [.fileSizeKey, .contentModificationDateKey]
        var audio: [(url: URL, relativePath: String, ext: String, stem: String)] = []
        var lyrics: [String: [(url: URL, relativePath: String)]] = [:]
        var pending: [(dir: URL, relative: String)] = [(root, "")]

        // 自己写广度遍历：FileManager 的 enumerator 会跟随符号链接指向的目录，
        // 那样同一批歌会被数两遍，甚至绕出用户选的根目录。
        while let (dir, dirRelative) = pending.popLast() {
            let entries: [URL]
            do {
                // 不用 .skipsHiddenKeys（各 SDK 的 options 类型名不一致），显式按名字过滤隐藏项。
                entries = try fm.contentsOfDirectory(at: dir, includingPropertiesForKeys: keys, options: [])
            } catch {
                result.failures.append(["file": dirRelative.isEmpty ? root.lastPathComponent : dirRelative,
                                        "error": "读不了这个目录：\(error.localizedDescription)"])
                continue
            }
            for url in entries {
                let relative = dirRelative.isEmpty ? url.lastPathComponent : "\(dirRelative)/\(url.lastPathComponent)"
                if url.lastPathComponent.hasPrefix(".") { continue }
                if isSymlink(url) { continue }
                switch kind(of: url, fm: fm) {
                case .directory:
                    result.directories += 1
                    pending.append((url, relative))
                case .regular:
                    let ext = url.pathExtension.lowercased()
                    if ext == "lrc" {
                        let key = lyricKey(directory: dir.path, stem: url.deletingPathExtension().lastPathComponent)
                        lyrics[key, default: []].append((url, relative))
                    } else if isAudioExtension(ext) {
                        audio.append((url, relative, ext, url.deletingPathExtension().lastPathComponent))
                    }
                case .other:
                    continue
                }
            }
        }

        // 按相对路径排序：超过上限时每次导入的都是同一批歌，重扫也不会换人。
        audio.sort { $0.relativePath < $1.relativePath }
        result.audioCount = audio.count
        if audio.count > maxAudioFiles {
            result.truncated = true
            result.failures.append(["file": root.lastPathComponent,
                                    "error": "找到 \(audio.count) 个音频，超过单次上限 \(maxAudioFiles)，只导入前面的部分；请把曲库分成几个根目录导入"])
            audio = Array(audio.prefix(maxAudioFiles))
        }

        for item in audio {
            let id = stableId(sourceID: sourceID, relativePath: item.relativePath)
            let prefix = "shared/\(sourceID)/"
            var record: [String: Any] = [
                "id": id,
                "fileName": item.url.lastPathComponent,
                "ref": prefix + item.relativePath,
                "rootName": root.lastPathComponent,
                "relativePath": item.relativePath,
            ]
            record["fileSize"] = sizeOf(item.url)
            record["sourceSize"] = sizeOf(item.url)
            if let modified = modifiedDate(of: item.url) {
                record["sourceModifiedAt"] = modified.timeIntervalSince1970 * 1000
            }
            record["mimeType"] = UTType(filenameExtension: item.ext)?.preferredMIMEType ?? "application/octet-stream"
            record["title"] = item.stem
            record["addedAt"] = Date().timeIntervalSince1970 * 1000
            let download = try? item.url.resourceValues(forKeys: [.ubiquitousItemDownloadingStatusKey])
            record["duration"] = download?.ubiquitousItemDownloadingStatus == .notDownloaded ? 0 : autoreleasepool {
                durationMilliseconds(of: item.url)
            }

            // 歌词只认同一个目录里的同名 .lrc。
            let key = lyricKey(directory: item.url.deletingLastPathComponent().path, stem: item.stem)
            if let match = lyrics[key]?.first {
                record["lyricRef"] = prefix + match.relativePath
                record["lyricSize"] = sizeOf(match.url)
            }
            result.tracks.append(record)
        }

        return result
    }

    private enum Kind {
        case directory, regular, other
    }

    /// lstat 只看链接本身：URL.resourceValues 默认会解开符号链接，看不出「这是个替身」。
    private static func isSymlink(_ url: URL) -> Bool {
        var info = stat()
        guard lstat(url.path, &info) == 0 else { return false }
        return (info.st_mode & S_IFMT) == S_IFLNK
    }

    private static func kind(of url: URL, fm: FileManager) -> Kind {
        if let type = try? url.resourceValues(forKeys: [.fileResourceTypeKey]).fileResourceType {
            switch type {
            case .directory: return .directory
            case .regular: return .regular
            default: return .other
            }
        }
        let attrs = try? fm.attributesOfItem(atPath: url.path)
        switch attrs?[.type] as? FileAttributeType {
        case .typeDirectory: return .directory
        case .typeRegular: return .regular
        default: return .other
        }
    }

    private static func sizeOf(_ url: URL) -> Int {
        let attrs = try? FileManager.default.attributesOfItem(atPath: url.path)
        return (attrs?[.size] as? Int) ?? 0
    }

    private static func modifiedDate(of url: URL) -> Date? {
        if let date = try? url.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate {
            return date
        }
        let attrs = try? FileManager.default.attributesOfItem(atPath: url.path)
        return attrs?[.modificationDate] as? Date
    }

    /// 配对键：目录 + 小写文件名（不含扩展名）。
    private static func lyricKey(directory: String, stem: String) -> String {
        return "\(directory)\u{1}\(stem.lowercased())"
    }

    private static func durationMilliseconds(of url: URL) -> Int {
        let seconds = AVURLAsset(url: url).duration.seconds
        guard seconds.isFinite, seconds > 0 else { return 0 }
        return Int(seconds * 1000)
    }
}
