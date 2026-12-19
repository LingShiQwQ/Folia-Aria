// 整目录导入的原位索引。
//
// 这个文件只依赖系统框架，不引入 Capacitor，
// 所以同一个文件可以既编进 App 目标又编进 AppTests 目标，在模拟器里直接单测。
//
// 曲目身份用「来源标识 + 相对路径」的哈希：重复扫描同一棵树时，同一首歌拿到同一个 id，
// 曲库记录原地更新，队列里的引用不会失效；歌词只在同一个目录里按文件名配对，
// 不再跨专辑用同名文件撞车。

import AVFoundation
import Foundation
import CryptoKit
import ImageIO
import UniformTypeIdentifiers

/// WebKit requests these sizes for the wall, lists and player. Keep originals
/// intact for export and leave small assets in their original encoding.
enum FoliaCoverThumbnail {
    static func size(for url: URL) -> Int? {
        let value = URLComponents(url: url, resolvingAgainstBaseURL: false)?
            .queryItems?.first(where: { $0.name == "size" })?.value
        guard let value, let size = Int(value), size > 0 else { return nil }
        return size <= 256 ? 256 : size <= 512 ? 512 : 1024
    }

    static func render(_ url: URL, maxPixel: Int) throws -> (data: Data, mime: String)? {
        let options = [kCGImageSourceShouldCache: false] as CFDictionary
        guard let source = CGImageSourceCreateWithURL(url as CFURL, options),
              let info = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let width = info[kCGImagePropertyPixelWidth] as? Int,
              let height = info[kCGImagePropertyPixelHeight] as? Int,
              max(width, height) > maxPixel else { return nil }
        let settings: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: maxPixel,
            kCGImageSourceShouldCacheImmediately: true,
        ]
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, settings as CFDictionary)
        else { throw CocoaError(.fileReadCorruptFile) }
        let alpha = info[kCGImagePropertyHasAlpha] as? Bool == true
        let type: UTType = alpha ? .png : .jpeg
        let bytes = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(bytes, type.identifier as CFString, 1, nil)
        else { throw CocoaError(.fileWriteUnknown) }
        CGImageDestinationAddImage(destination, image, [kCGImageDestinationLossyCompressionQuality: 0.86] as CFDictionary)
        guard CGImageDestinationFinalize(destination) else { throw CocoaError(.fileWriteUnknown) }
        return (bytes as Data, alpha ? "image/png" : "image/jpeg")
    }
}

/// Derived files only. ImageIO runs outside the lock. Removal invalidates
/// outstanding renders before touching the directory, even on a failed write.
final class FoliaThumbnailCache {
    static let shared = FoliaThumbnailCache(root: FileManager.default.urls(for: .cachesDirectory,
        in: .userDomainMask)[0].appendingPathComponent("FoliaThumbnails-v1", isDirectory: true))

    private let root: URL
    private let budget: Int
    private let lock = NSLock()
    private var epoch = 0
    private var sizes: [URL: Int]?
    private var total = 0
    private let files = FileManager.default

    init(root: URL, budget: Int = 128 * 1024 * 1024) {
        self.root = root
        self.budget = budget
    }

    var generation: Int {
        lock.lock()
        defer { lock.unlock() }
        return epoch
    }

    func invalidate(_ digest: String? = nil) {
        lock.lock()
        defer { lock.unlock() }
        epoch &+= 1
        if let digest {
            for size in [256, 512, 1024] {
                let url = path(digest, size)
                try? files.removeItem(at: url)
                total -= sizes?.removeValue(forKey: url) ?? 0
            }
        } else {
            try? files.removeItem(at: root)
            sizes = nil
            total = 0
        }
    }

    private func path(_ digest: String, _ size: Int) -> URL {
        root.appendingPathComponent("\(digest)-\(size)")
    }

    // Only generated PNG/JPEG bytes enter the cache. Check the payload without
    // decoding a bitmap or retaining any artwork in the host between reads.
    func read(_ digest: String, size: Int) -> (data: Data, mime: String)? {
        lock.lock()
        defer { lock.unlock() }
        let url = path(digest, size)
        guard let bytes = try? Data(contentsOf: url) else { return nil }
        let data = bytes.dropFirst(32)
        guard !data.isEmpty, bytes.prefix(32).elementsEqual(SHA256.hash(data: data)) else {
            try? files.removeItem(at: url)
            total -= sizes?.removeValue(forKey: url) ?? 0
            return nil
        }
        try? files.setAttributes([.modificationDate: Date()], ofItemAtPath: url.path)
        return (Data(data), data.first == 0x89 ? "image/png" : "image/jpeg")
    }

    func store(_ data: Data, digest: String, size: Int, generation: Int) {
        guard data.count + 32 <= budget else { return }
        var bytes = Data(SHA256.hash(data: data))
        bytes.append(data)
        lock.lock()
        defer { lock.unlock() }
        guard epoch == generation else { return }
        do {
            try files.createDirectory(at: root, withIntermediateDirectories: true)
            if sizes == nil { try indexFiles() }
            let url = path(digest, size)
            try bytes.write(to: url, options: .atomic)
            total += bytes.count - (sizes?.updateValue(bytes.count, forKey: url) ?? 0)
            if total > budget { try trim() }
        } catch {
            // Cache eviction by iOS or a full disk must not fail the scheme task.
            sizes = nil
        }
    }

    private func indexFiles() throws {
        let urls = try files.contentsOfDirectory(at: root, includingPropertiesForKeys: [.fileSizeKey])
        var index = [URL: Int]()
        for url in urls {
            index[url] = try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize
        }
        sizes = index
        total = index.values.reduce(0, +)
    }

    private func trim() throws {
        try indexFiles()
        guard let index = sizes else { return }
        let oldest = index.keys.map { url in
            (url, (try? url.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? Date.distantPast)
        }.sorted { $0.1 < $1.1 }
        for (url, _) in oldest where total > budget * 9 / 10 {
            try files.removeItem(at: url)
            total -= sizes?.removeValue(forKey: url) ?? 0
        }
    }
}

/// One operation per key, with independent consumers. All membership changes
/// and deliveries are serialized on the scheme handler's main queue.
final class FoliaCoverRequests<Consumer: Hashable> {
    private var operations: [String: BlockOperation] = [:]
    private var members: [String: Set<Consumer>] = [:]

    func join(_ key: String, _ consumer: Consumer) -> BlockOperation? {
        members[key, default: []].insert(consumer)
        guard operations[key] == nil else { return nil }
        let operation = BlockOperation()
        operations[key] = operation
        return operation
    }

    func cancel(_ key: String, _ consumer: Consumer) {
        members[key]?.remove(consumer)
        if members[key]?.isEmpty == true {
            members[key] = nil
            operations.removeValue(forKey: key)?.cancel()
        }
    }

    func finish(_ key: String, _ operation: BlockOperation) -> Set<Consumer> {
        guard operations[key] === operation else { return [] }
        operations[key] = nil
        return members.removeValue(forKey: key) ?? []
    }
}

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
            record["tagsDeferred"] = download?.ubiquitousItemDownloadingStatus == .notDownloaded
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

    static func audioTags(at url: URL) throws -> [String: Any] {
        if url.pathExtension.lowercased() == "flac", let tags = try flacComments(at: url) {
            return tags
        }
        return try assetTags(at: url)
    }

    private static func assetTags(at url: URL) throws -> [String: Any] {
        let asset = AVURLAsset(url: url)
        guard asset.isReadable else { throw CocoaError(.fileReadCorruptFile) }
        // commonMetadata 是归一化子集；asset.metadata 保留格式专属帧（ID3 USLT/SYLT、
        // iTunes trkn/disk/covr、QuickTime artwork）。两者合并后按值去重。
        let items = asset.metadata + asset.commonMetadata
        for key in ["metadata", "commonMetadata"] {
            var error: NSError?
            switch asset.statusOfValue(forKey: key, error: &error) {
            case .failed:
                if let error { throw error }
                throw CocoaError(.fileReadUnknown)
            case .cancelled:
                throw CancellationError()
            default:
                break
            }
        }
        // UTF-16(BOM) 文本帧可能带回前导 BOM，统一剥掉。
        func strippedText(_ value: String?) -> String? {
            guard var text = value?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty else { return nil }
            if text.first == "\u{FEFF}" { text.removeFirst() }
            return text.isEmpty ? nil : text
        }
        func texts(_ identifier: AVMetadataIdentifier) -> [String] {
            AVMetadataItem.metadataItems(from: items, filteredByIdentifier: identifier)
                .compactMap { strippedText($0.stringValue) }
        }
        var artists: [String] = []
        for identifier in [AVMetadataIdentifier.commonIdentifierArtist, .iTunesMetadataArtist, .id3MetadataLeadPerformer] {
            for value in texts(identifier) where !artists.contains(value) { artists.append(value) }
        }
        var tags: [String: Any] = ["artists": artists]
        tags["title"] = texts(.commonIdentifierTitle).first ?? texts(.iTunesMetadataSongName).first ?? texts(.id3MetadataTitleDescription).first
        tags["album"] = texts(.commonIdentifierAlbumName).first ?? texts(.iTunesMetadataAlbum).first ?? texts(.id3MetadataAlbumTitle).first
        // 曲号/碟号：值可能是数字，也可能是 "3/12" 这样的文本。
        for (key, identifiers) in [("trackNumber", [AVMetadataIdentifier.iTunesMetadataTrackNumber, .id3MetadataTrackNumber]),
                                   ("discNumber", [AVMetadataIdentifier.iTunesMetadataDiscNumber, .id3MetadataPartOfASet])] {
            for identifier in identifiers {
                guard let item = AVMetadataItem.metadataItems(from: items, filteredByIdentifier: identifier).first else { continue }
                if let number = item.numberValue?.intValue, number > 0 {
                    tags[key] = number
                    break
                }
                if let number = leadingTrackNumber(item.stringValue ?? ""), number > 0 {
                    tags[key] = number
                    break
                }
            }
        }
        var artworkUnavailable = false
        var artworkOversized = false
        for identifier in [AVMetadataIdentifier.commonIdentifierArtwork, .iTunesMetadataCoverArt,
                           .id3MetadataAttachedPicture, .quickTimeMetadataArtwork] {
            for item in AVMetadataItem.metadataItems(from: items, filteredByIdentifier: identifier) {
                let picture = item.dataValue ?? ((item.value as? NSDictionary)?["data"] as? Data)
                guard let data = picture, !data.isEmpty else {
                    artworkUnavailable = true
                    continue
                }
                guard data.count <= maxCoverBytes else {
                    artworkOversized = true
                    continue
                }
                guard let mime = imageMime(for: data) else {
                    artworkUnavailable = true
                    continue
                }
                guard storedCoverMimes.contains(mime) else { continue }
                tags["coverBase64"] = data.base64EncodedString()
                tags["coverMime"] = mime
                break
            }
            if tags["coverBase64"] != nil { break }
        }
        tags["coverStatus"] = coverStatus(present: tags["coverBase64"] != nil,
                                          unavailable: artworkUnavailable, oversized: artworkOversized)
        // 歌词：USLT/SYLT/©lyr。选择逻辑镜像上游 metadataParser.worker：
        // 先按语言或描述区分正文和译文，再各自优先选有时间轴的版本。
        struct LyricCandidate {
            let text: String
            let translation: Bool
            let timeline: Bool
            let language: String?
        }
        var candidates: [LyricCandidate] = []
        for identifier in [AVMetadataIdentifier.id3MetadataUnsynchronizedLyric, .id3MetadataSynchronizedLyric,
                           .iTunesMetadataLyrics] {
            for item in AVMetadataItem.metadataItems(from: items, filteredByIdentifier: identifier) {
                guard let raw = strippedText(item.stringValue) else { continue }
                let language = (strippedText(item.extendedLanguageTag) ?? item.locale?.identifier(.bcp47))?.lowercased()
                let descriptor = (item.extraAttributes?.values.compactMap { $0 as? String } ?? [])
                    .joined(separator: " ").lowercased()
                let primaryLanguage = language?.split(separator: "-").first.map(String.init) ?? ""
                let translation = ["chi", "zho", "zh"].contains(primaryLanguage)
                    || descriptor.contains("trans") || descriptor.contains("译")
                let timeline = lyricTimelinePattern.firstMatch(in: raw, range: NSRange(raw.startIndex..., in: raw)) != nil
                let candidate = LyricCandidate(text: raw, translation: translation, timeline: timeline, language: language)
                if let duplicate = candidates.firstIndex(where: { $0.text == raw }) {
                    if candidates[duplicate].language == nil, language != nil {
                        candidates[duplicate] = candidate
                    }
                } else {
                    candidates.append(candidate)
                }
            }
        }
        if !candidates.isEmpty {
            func best(_ group: [LyricCandidate]) -> LyricCandidate? {
                group.first(where: { $0.timeline }) ?? group.first
            }
            let originals = candidates.filter { !$0.translation }
            let translations = candidates.filter { $0.translation }
            let bestOriginal = best(originals) ?? best(translations)
            let bestTranslation = originals.isEmpty ? nil : best(translations)
            tags["lyrics"] = bestOriginal?.text
            tags["translationLyrics"] = bestTranslation?.text
            tags["lyricsLanguage"] = bestOriginal?.language
            tags["lyricsHasTimeline"] = bestOriginal?.timeline ?? false
        } else if let legacy = strippedText(asset.lyrics) {
            // 旧系统映射的兜底：AVAsset.lyrics 按 locale 匹配单一值（iOS 16 起 deprecated 仍可用）。
            tags["lyrics"] = legacy
            tags["lyricsHasTimeline"] = lyricTimelinePattern.firstMatch(in: legacy, range: NSRange(legacy.startIndex..., in: legacy)) != nil
        }
        return tags
    }

    /// "3" / "3/12" / " 12 " → 前导整数；非数字返回 nil。
    private static func leadingTrackNumber(_ value: String) -> Int? {
        let head = value.split(separator: "/").first.map(String.init) ?? value
        let digits = head.trimmingCharacters(in: .whitespaces).prefix(while: { $0.isNumber })
        return Int(digits)
    }

    private static let storedCoverMimes: Set<String> = ["image/avif", "image/bmp", "image/gif", "image/jpeg", "image/png", "image/webp"]

    // ImageIO may return a partial thumbnail even when the PNG decoder rejects
    // its zlib header. The first two stream bytes can span several IDAT chunks.
    private static func hasValidPNGStreamHeader(_ data: Data) -> Bool {
        var offset = 8
        var header: [UInt8] = []
        while offset + 12 <= data.count {
            let size = data[offset..<offset + 4].reduce(0) { ($0 << 8) | Int($1) }
            guard size <= data.count - offset - 12 else { return false }
            if data[offset + 4..<offset + 8].elementsEqual("IDAT".utf8) {
                let start = offset + 8
                header.append(contentsOf: data[start..<start + min(size, 2 - header.count)])
                if header.count == 2 {
                    let cmf = Int(header[0])
                    let flags = Int(header[1])
                    return cmf & 15 == 8 && cmf >> 4 <= 7 && flags & 32 == 0
                        && (cmf * 256 + flags) % 31 == 0
                }
            }
            offset += size + 12
        }
        return false
    }

    private static func imageMime(for data: Data) -> String? {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil),
              let identifier = CGImageSourceGetType(source),
              let type = UTType(identifier as String), type.conforms(to: .image),
              CGImageSourceGetCount(source) > 0 else { return nil }
        if type.conforms(to: .png), !hasValidPNGStreamHeader(data) { return nil }
        // 解码缩略图验证像素，限制解码后保留的尺寸。
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceThumbnailMaxPixelSize: 64,
            kCGImageSourceShouldCacheImmediately: true,
        ]
        guard CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) != nil,
              CGImageSourceGetStatusAtIndex(source, 0) == .statusComplete else { return nil }
        return type.preferredMIMEType
    }

    private static func coverStatus(present: Bool, unavailable: Bool, oversized: Bool) -> String {
        if present { return "present" }
        if unavailable { return "unavailable" }
        return oversized ? "oversized" : "absent"
    }

    private static let lyricTimelinePattern = try! NSRegularExpression(pattern: "\\[\\d{1,2}:\\d{2}")
    private static let maxCoverBytes = 8 * 1024 * 1024
    // FLAC 图片块还包含媒体类型、说明及图像属性。
    private static let maxPictureBlockBytes = maxCoverBytes + 1024 * 1024
    private typealias FlacPicture = (type: Int, mime: String, data: Data)
    private enum FlacPictureError: Error { case unavailable, oversized, unsupported }

    // 读取 Vorbis comment 和 PICTURE 块，按块长度跳过其余元数据。
    private static func flacComments(at url: URL) throws -> [String: Any]? {
        let file = try FileHandle(forReadingFrom: url)
        defer { try? file.close() }
        let fileEnd = try file.seekToEnd()
        var markerOffset: UInt64 = 0
        while true {
            try file.seek(toOffset: markerOffset)
            guard let header = try file.read(upToCount: 10), header.count >= 4 else { return nil }
            if header.prefix(4).elementsEqual("fLaC".utf8) { break }
            guard header.count == 10, header.prefix(3).elementsEqual("ID3".utf8),
                  (2...4).contains(header[3]), header[6...9].allSatisfy({ $0 < 128 }) else { return nil }
            let size = header[6...9].reduce(UInt64(0)) { ($0 << 7) | UInt64($1) }
            let footer: UInt64 = header[3] == 4 && header[5] & 0x10 != 0 ? 10 : 0
            markerOffset += 10 + size + footer
            guard markerOffset <= fileEnd else { return nil }
        }
        try file.seek(toOffset: markerOffset + 4)
        var tags: [String: Any] = [:]
        var artists: [String] = []
        var cover: FlacPicture?
        var artworkUnavailable = false
        var artworkOversized = false
        func considerPicture(_ read: () throws -> Data) {
            do {
                let picture = try flacPicture(from: read())
                if cover == nil || (picture.type == 3 && cover?.type != 3) { cover = picture }
            } catch FlacPictureError.unsupported {
                return
            } catch FlacPictureError.oversized {
                artworkOversized = true
            } catch {
                artworkUnavailable = true
            }
        }
        while true {
            guard let header = try file.read(upToCount: 4), header.count == 4 else {
                throw CocoaError(.fileReadCorruptFile)
            }
            let type = header[0] & 0x7f
            let size = Int(header[1]) << 16 | Int(header[2]) << 8 | Int(header[3])
            let end = try file.offset() + UInt64(size)
            let last = header[0] & 0x80 != 0
            if end > fileEnd {
                guard type == 6, last else { throw CocoaError(.fileReadCorruptFile) }
                artworkUnavailable = true
                break
            }
            if type == 4 {
                guard let block = try file.read(upToCount: size), block.count == size else {
                    throw CocoaError(.fileReadCorruptFile)
                }
                var cursor = 0
                func length() throws -> Int {
                    guard cursor + 4 <= size else { throw CocoaError(.fileReadCorruptFile) }
                    defer { cursor += 4 }
                    return (0..<4).reduce(0) { $0 | Int(block[cursor + $1]) << (8 * $1) }
                }
                let vendorLength = try length()
                cursor += vendorLength
                let count = try length()
                for _ in 0..<count {
                    let n = try length()
                    guard cursor + n <= size else { throw CocoaError(.fileReadCorruptFile) }
                    defer { cursor += n }
                    let parts = String(decoding: block[cursor..<cursor+n], as: UTF8.self)
                        .split(separator: "=", maxSplits: 1, omittingEmptySubsequences: false)
                    guard parts.count == 2 else { continue }
                    let key = parts[0].uppercased()
                    let value = String(parts[1])
                    if value.isEmpty, key != "METADATA_BLOCK_PICTURE" { continue }
                    switch key {
                    case "TITLE": tags["title"] = value
                    case "ARTIST": artists.append(value)
                    case "ALBUM": tags["album"] = value
                    case "LYRICS", "UNSYNCEDLYRICS": tags["lyrics"] = value
                    case "TRANSLATED-LYRICS", "TRANSLATEDLYRICS": tags["translationLyrics"] = value
                    case "TRACKNUMBER":
                        if let number = leadingTrackNumber(value) { tags["trackNumber"] = number }
                    case "DISCNUMBER":
                        if let number = leadingTrackNumber(value) { tags["discNumber"] = number }
                    case "METADATA_BLOCK_PICTURE":
                        considerPicture {
                            let limit = ((maxPictureBlockBytes + 2) / 3) * 4
                            guard value.utf8.count <= limit else { throw FlacPictureError.oversized }
                            guard let block = Data(base64Encoded: value) else { throw FlacPictureError.unavailable }
                            return block
                        }
                    default: break
                    }
                }
            } else if type == 6 {
                considerPicture {
                    guard size <= maxPictureBlockBytes else { throw FlacPictureError.oversized }
                    guard size > 0, let block = try file.read(upToCount: size), block.count == size else {
                        throw FlacPictureError.unavailable
                    }
                    return block
                }
            }
            if last { break }
            try file.seek(toOffset: end)
        }
        tags["artists"] = artists
        if let cover {
            tags["coverMime"] = cover.mime
            tags["coverBase64"] = cover.data.base64EncodedString()
        }
        tags["coverStatus"] = coverStatus(present: cover != nil, unavailable: artworkUnavailable,
                                          oversized: artworkOversized)
        // Some hybrid files store only part of their metadata in the FLAC blocks.
        if markerOffset > 0, let prefixTags = try? assetTags(at: url) {
            if artists.isEmpty { tags["artists"] = prefixTags["artists"] }
            if cover == nil, prefixTags["coverBase64"] != nil {
                tags["coverStatus"] = "present"
            }
            tags.merge(prefixTags) { flacValue, _ in flacValue }
        }
        return tags
    }

    // FLAC PICTURE 块与 METADATA_BLOCK_PICTURE 解码后的结构相同。
    private static func flacPicture(from block: Data) throws -> FlacPicture {
        guard block.count <= maxPictureBlockBytes else { throw FlacPictureError.oversized }
        var cursor = 0
        func take(_ count: Int) -> Data? {
            guard count >= 0, count <= block.count - cursor else { return nil }
            defer { cursor += count }
            return block.subdata(in: cursor..<(cursor + count))
        }
        func readLength() -> Int? {
            guard let bytes = take(4) else { return nil }
            return bytes.reduce(0) { $0 << 8 | Int($1) }
        }
        guard let type = readLength(), let mimeLength = readLength(),
              let mimeData = take(mimeLength),
              let mime = String(data: mimeData, encoding: .ascii),
              mime != "-->",
              let descriptionLength = readLength(), take(descriptionLength) != nil,
              take(16) != nil,  // 宽/高/色深/调色板数各 4B
              let imageLength = readLength(), imageLength > 0, imageLength <= block.count - cursor else {
            throw FlacPictureError.unavailable
        }
        guard imageLength <= maxCoverBytes else { throw FlacPictureError.oversized }
        guard let image = take(imageLength), let mediaType = imageMime(for: image) else {
            throw FlacPictureError.unavailable
        }
        guard storedCoverMimes.contains(mediaType) else { throw FlacPictureError.unsupported }
        return (type, mediaType, image)
    }

    private static func durationMilliseconds(of url: URL) -> Int {
        let seconds = AVURLAsset(url: url).duration.seconds
        guard seconds.isFinite, seconds > 0 else { return 0 }
        return Int(seconds * 1000)
    }
}
