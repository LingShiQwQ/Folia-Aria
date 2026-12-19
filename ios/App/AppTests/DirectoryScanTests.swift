// 整目录导入扫描器的单元测试。
//
// FoliaDirectoryScan.swift 不依赖 Capacitor，被同时编进 App 与 AppTests 两个目标，
// 所以这里可以直接调用扫描器，不需要启动 App（模拟器 CI 里跑的就是这个目标）。
import Foundation
import ImageIO
import CoreGraphics
import XCTest

final class DirectoryScanTests: XCTestCase {
    func testCoverThumbnailSizeIsBoundedAndOriginalRemainsAvailable() throws {
        let url = try XCTUnwrap(URL(string: "folia-cover://asset/test"))
        XCTAssertNil(FoliaCoverThumbnail.size(for: url))
        for (requested, expected) in [(128, 256), (256, 256), (512, 512), (4096, 1024)] {
            XCTAssertEqual(FoliaCoverThumbnail.size(for: url.appending(queryItems: [
                URLQueryItem(name: "size", value: String(requested))
            ])), expected)
        }
        let file = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".png")
        defer { try? FileManager.default.removeItem(at: file) }
        let context = try XCTUnwrap(CGContext(data: nil, width: 800, height: 400, bitsPerComponent: 8,
                                             bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(),
                                             bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
        let image = try XCTUnwrap(context.makeImage())
        let output = try XCTUnwrap(CGImageDestinationCreateWithURL(file as CFURL, "public.png" as CFString, 1, nil))
        CGImageDestinationAddImage(output, image, nil)
        XCTAssertTrue(CGImageDestinationFinalize(output))
        let original = try Data(contentsOf: file)
        let small = try XCTUnwrap(FoliaCoverThumbnail.render(file, maxPixel: 256))
        XCTAssertEqual(small.mime, "image/png")
        let source = try XCTUnwrap(CGImageSourceCreateWithData(small.data as CFData, nil))
        let preview = try XCTUnwrap(CGImageSourceCreateImageAtIndex(source, 0, nil))
        XCTAssertEqual(preview.width, 256)
        XCTAssertEqual(preview.height, 128)
        XCTAssertNil(try FoliaCoverThumbnail.render(file, maxPixel: 1024))
        XCTAssertEqual(try Data(contentsOf: file), original)
    }

    func testCachedCoverEvictionCorruptionAndInvalidation() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let cache = FoliaThumbnailCache(root: root, budget: (png.count + 32) * 2)
        let version = cache.generation
        cache.store(png, digest: "a", size: 256, generation: version)
        XCTAssertEqual(cache.read("a", size: 256)?.data, png)
        XCTAssertNil(cache.read("a", size: 512))
        let file = try XCTUnwrap(FileManager.default.contentsOfDirectory(at: root, includingPropertiesForKeys: nil).first)
        try Data(repeating: 0, count: png.count + 32).write(to: file)
        XCTAssertNil(cache.read("a", size: 256))
        cache.store(png, digest: "a", size: 256, generation: version)
        cache.store(png, digest: "b", size: 512, generation: version)
        try FileManager.default.setAttributes([.modificationDate: Date(timeIntervalSince1970: 1)], ofItemAtPath: file.path)
        cache.store(png, digest: "c", size: 1024, generation: version)
        XCTAssertNil(cache.read("a", size: 256))
        cache.invalidate("c")
        cache.store(png, digest: "c", size: 1024, generation: version)
        XCTAssertNil(cache.read("c", size: 1024))
        let beforeClear = cache.generation
        cache.invalidate()
        cache.store(png, digest: "b", size: 512, generation: beforeClear)
        XCTAssertNil(cache.read("b", size: 512))
        cache.store(png, digest: "b", size: 512, generation: cache.generation)
        XCTAssertEqual(cache.read("b", size: 512)?.mime, "image/png")
    }

    func testSharedCoverReadCancellationAndLateCompletion() throws {
        let jobs = FoliaCoverRequests<Int>()
        let first = try XCTUnwrap(jobs.join("a", 1))
        XCTAssertNil(jobs.join("a", 2))
        jobs.cancel("a", 1)
        XCTAssertFalse(first.isCancelled)
        XCTAssertEqual(jobs.finish("a", first), [2])
        XCTAssertTrue(jobs.finish("a", first).isEmpty)
        let cancelled = try XCTUnwrap(jobs.join("a", 3))
        jobs.cancel("a", 3)
        XCTAssertTrue(cancelled.isCancelled)
        let retry = try XCTUnwrap(jobs.join("a", 4))
        XCTAssertTrue(jobs.finish("a", cancelled).isEmpty)
        XCTAssertEqual(jobs.finish("a", retry), [4])
    }

    private let png = Data(base64Encoded: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8gIAAMEAQL+h/0iAAAAAElFTkSuQmCC")!

    private func flacPicture(_ image: Data, type: Int = 3, description: String = "",
                             declaredSize: Int? = nil, declaredMime: String = "image/png") -> Data {
        func be32(_ value: Int) -> Data {
            var n = UInt32(value).bigEndian
            return withUnsafeBytes(of: &n) { Data($0) }
        }
        let mime = Data(declaredMime.utf8)
        let detail = Data(description.utf8)
        var picture = be32(type) + be32(mime.count) + mime
        picture.append(be32(detail.count) + detail)
        for value in [1, 1, 24, 0, declaredSize ?? image.count] {
            picture.append(be32(value))
        }
        picture.append(image)
        return picture
    }

    private func flacFile(comments: [String], before: [Data] = [], after: [Data] = []) -> Data {
        func le32(_ value: Int) -> Data {
            var n = UInt32(value).littleEndian
            return withUnsafeBytes(of: &n) { Data($0) }
        }
        var vorbis = le32(0) + le32(comments.count)
        for entry in comments {
            let bytes = Data(entry.utf8)
            vorbis.append(le32(bytes.count) + bytes)
        }
        var blocks: [(UInt8, Data)] = [(0, Data(repeating: 0, count: 34))]
        blocks += before.map { (6, $0) }
        blocks.append((4, vorbis))
        blocks += after.map { (6, $0) }
        var file = Data("fLaC".utf8)
        for (index, (type, block)) in blocks.enumerated() {
            let size = block.count
            file.append(contentsOf: [type | (index == blocks.count - 1 ? 0x80 : 0),
                                     UInt8((size >> 16) & 0xFF), UInt8((size >> 8) & 0xFF), UInt8(size & 0xFF)])
            file.append(block)
        }
        return file
    }

    func testFlacCommentTags() throws {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("\(UUID()).flac")
        defer { try? FileManager.default.removeItem(at: url) }
        let entries = [
            "TITLE=真实标题", "ALBUM=专辑", "ARTIST=甲", "ARTIST=乙",
            "LYRICS=[00:00.00]正文", "TRANSLATED-LYRICS=[00:00.00]译文",
            "TRACKNUMBER=3/12", "DISCNUMBER=2",
            "METADATA_BLOCK_PICTURE=\(flacPicture(png).base64EncodedString())",
        ]
        let file = flacFile(comments: entries)
        try file.write(to: url)
        let tags = try FoliaDirectoryScanner.audioTags(at: url)
        XCTAssertEqual(tags["title"] as? String, "真实标题")
        XCTAssertEqual(tags["album"] as? String, "专辑")
        XCTAssertEqual(tags["artists"] as? [String], ["甲", "乙"])
        XCTAssertEqual(tags["lyrics"] as? String, "[00:00.00]正文")
        XCTAssertEqual(tags["translationLyrics"] as? String, "[00:00.00]译文")
        XCTAssertEqual(tags["trackNumber"] as? Int, 3)
        XCTAssertEqual(tags["discNumber"] as? Int, 2)
        XCTAssertEqual(tags["coverMime"] as? String, "image/png")
        XCTAssertEqual(tags["coverStatus"] as? String, "present")
        XCTAssertEqual((tags["coverBase64"] as? String).flatMap { Data(base64Encoded: $0) }, png)
        try Data(file.dropLast()).write(to: url)
        XCTAssertThrowsError(try FoliaDirectoryScanner.audioTags(at: url))
    }

    func testFlacTagsAndCoverAfterLeadingID3Padding() throws {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("\(UUID()).flac")
        defer { try? FileManager.default.removeItem(at: url) }
        let prefix = Data([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 1, 0]) + Data(repeating: 0, count: 128)
        let file = flacFile(comments: ["TITLE=内嵌标题", "ARTIST=甲"], after: [flacPicture(png)])
        try (prefix + file).write(to: url)
        let tags = try FoliaDirectoryScanner.audioTags(at: url)
        XCTAssertEqual(tags["title"] as? String, "内嵌标题")
        XCTAssertEqual(tags["artists"] as? [String], ["甲"])
        XCTAssertEqual(tags["coverBase64"] as? String, png.base64EncodedString())
    }

    func testFlacNativePicturesBeforeAndAfterComment() throws {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("\(UUID()).flac")
        defer { try? FileManager.default.removeItem(at: url) }
        let front = flacPicture(png, description: "正面")
        let back = flacPicture(Data([1, 2, 3]), type: 4)
        let comments = ["TITLE=真实标题", "ARTIST=甲"]
        for (before, after) in [([front], [back]), ([back], [front]), ([], [front])] {
            try flacFile(comments: comments, before: before, after: after).write(to: url)
            let tags = try FoliaDirectoryScanner.audioTags(at: url)
            XCTAssertEqual(tags["title"] as? String, "真实标题")
            XCTAssertEqual(tags["artists"] as? [String], ["甲"])
            XCTAssertEqual(tags["coverStatus"] as? String, "present")
            XCTAssertEqual((tags["coverBase64"] as? String).flatMap { Data(base64Encoded: $0) }, png)
        }
        try flacFile(comments: comments).write(to: url)
        let tags = try FoliaDirectoryScanner.audioTags(at: url)
        XCTAssertEqual(tags["title"] as? String, "真实标题")
        XCTAssertEqual(tags["coverStatus"] as? String, "absent")
    }

    func testFlacMalformedPicturesKeepTextTags() throws {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("\(UUID()).flac")
        defer { try? FileManager.default.removeItem(at: url) }
        let comments = ["TITLE=真实标题", "ARTIST=甲"]
        let valid = flacPicture(png)
        let malformed = flacPicture(png, description: "正面", declaredSize: png.count + 1)
        let oversize = Data(repeating: 0, count: 9 * 1024 * 1024 + 1)
        for (file, status) in [
            (flacFile(comments: comments + ["METADATA_BLOCK_PICTURE="]), "unavailable"),
            (flacFile(comments: comments + ["METADATA_BLOCK_PICTURE=\(malformed.base64EncodedString())"]), "unavailable"),
            (flacFile(comments: comments, before: [Data(valid.prefix(12))]), "unavailable"),
            (flacFile(comments: comments, before: [oversize]), "oversized"),
            (Data(flacFile(comments: comments, after: [valid]).dropLast()), "unavailable"),
        ] {
            try file.write(to: url)
            let tags = try FoliaDirectoryScanner.audioTags(at: url)
            XCTAssertEqual(tags["title"] as? String, "真实标题")
            XCTAssertEqual(tags["artists"] as? [String], ["甲"])
            XCTAssertEqual(tags["coverStatus"] as? String, status)
            XCTAssertNil(tags["coverBase64"])
        }
    }

    func testFlacCorruptFrontCoverFallsBackToDecodableBackCover() throws {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("\(UUID()).flac")
        defer { try? FileManager.default.removeItem(at: url) }
        // The PNG headers, chunk lengths and CRCs are intact, but IDAT has an invalid zlib header.
        let corruptPNG = try XCTUnwrap(Data(base64Encoded: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVQAnGP4z8gIAAMEAQLcwQooAAAAAElFTkSuQmCC"))
        let front = flacPicture(corruptPNG)
        let back = flacPicture(png, type: 4, declaredMime: "image/jpeg")
        let comments = ["TITLE=真实标题"]
        for (before, after) in [([front], [back]), ([back], [front])] {
            try flacFile(comments: comments, before: before, after: after).write(to: url)
            let tags = try FoliaDirectoryScanner.audioTags(at: url)
            XCTAssertEqual(tags["coverStatus"] as? String, "present")
            XCTAssertEqual(tags["coverMime"] as? String, "image/png")
            XCTAssertEqual((tags["coverBase64"] as? String).flatMap { Data(base64Encoded: $0) }, png)
        }
        try flacFile(comments: comments, after: [front]).write(to: url)
        let tags = try FoliaDirectoryScanner.audioTags(at: url)
        XCTAssertEqual(tags["title"] as? String, "真实标题")
        XCTAssertEqual(tags["coverStatus"] as? String, "unavailable")
        XCTAssertNil(tags["coverBase64"])
    }

    private func id3Tags(lyrics: [(String, String)]) throws -> [String: Any] {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("\(UUID()).mp3")
        defer { try? FileManager.default.removeItem(at: url) }
        func be32(_ value: Int) -> Data {
            var n = UInt32(value).bigEndian
            return withUnsafeBytes(of: &n) { Data($0) }
        }
        func synchsafe(_ value: Int) -> Data {
            Data([21, 14, 7, 0].map { UInt8((value >> $0) & 0x7F) })
        }
        XCTAssertEqual(synchsafe(128), Data([0, 0, 1, 0]))
        func utf16le(_ text: String) -> Data {
            var data = Data()
            for unit in text.utf16 {
                data.append(UInt8(unit & 0xFF))
                data.append(UInt8(unit >> 8))
            }
            return data
        }
        // ID3v2.3 帧：帧 ID(4B) + 长度(4B 大端，非 synchsafe) + 标志(2B) + 内容。
        func textFrame(_ id: String, encoding: UInt8, text: String) -> Data {
            var body = Data([encoding])
            if encoding == 0x01 { body.append(contentsOf: [0xFF, 0xFE]) }
            body.append(encoding == 0x01 ? utf16le(text) : Data(text.utf8))
            return Data(id.utf8) + be32(body.count) + Data([0, 0]) + body
        }
        func usltFrame(language: String, encoding: UInt8, text: String) -> Data {
            var body = Data([encoding])
            body.append(Data(language.utf8))
            body.append(encoding == 0x01 ? Data([0xFF, 0xFE, 0x00, 0x00]) : Data([0x00]))
            if encoding == 0x01 { body.append(contentsOf: [0xFF, 0xFE]) }
            body.append(encoding == 0x01 ? utf16le(text) : Data(text.utf8))
            return Data("USLT".utf8) + be32(body.count) + Data([0, 0]) + body
        }
        var apicBody = Data([0x00])
        apicBody.append(Data("image/png".utf8))
        apicBody.append(0x00)
        apicBody.append(0x03)
        apicBody.append(0x00)
        apicBody.append(png)
        var frames = Data()
        frames.append(textFrame("TIT2", encoding: 0x01, text: "真实标题"))
        frames.append(textFrame("TALB", encoding: 0x01, text: "专辑"))
        frames.append(textFrame("TPE1", encoding: 0x01, text: "甲"))
        frames.append(textFrame("TRCK", encoding: 0x00, text: "3/12"))
        frames.append(textFrame("TPOS", encoding: 0x00, text: "2"))
        for (language, text) in lyrics {
            frames.append(usltFrame(language: language, encoding: language == "eng" ? 0x00 : 0x01, text: text))
        }
        frames.append(Data("APIC".utf8) + be32(apicBody.count) + Data([0, 0]) + apicBody)
        var file = Data("ID3".utf8)
        file.append(contentsOf: [0x03, 0x00, 0x00])
        file.append(synchsafe(frames.count))
        file.append(frames)
        // 静音 MPEG-1 Layer III 帧（128kbps/44.1kHz，帧长 417B）。
        let frame = Data([0xFF, 0xFB, 0x90, 0x00]) + Data(repeating: 0, count: 413)
        for _ in 0..<12 { file.append(frame) }
        try file.write(to: url)
        return try FoliaDirectoryScanner.audioTags(at: url)
    }

    func testId3Mp3Tags() throws {
        let tags = try id3Tags(lyrics: [("eng", "[00:05.00]original line"), ("chi", "你好世界")])
        XCTAssertEqual(tags["title"] as? String, "真实标题")
        XCTAssertEqual(tags["album"] as? String, "专辑")
        XCTAssertEqual(tags["artists"] as? [String], ["甲"])
        XCTAssertEqual(tags["trackNumber"] as? Int, 3)
        XCTAssertEqual(tags["discNumber"] as? Int, 2)
        XCTAssertEqual(tags["coverMime"] as? String, "image/png")
        XCTAssertEqual(tags["coverBase64"] as? String, png.base64EncodedString())
        XCTAssertEqual(tags["lyrics"] as? String, "[00:05.00]original line")
        XCTAssertEqual(tags["translationLyrics"] as? String, "你好世界")
        let language = tags["lyricsLanguage"] as? String
        XCTAssertTrue(["en", "eng"].contains(language ?? ""), "AVFoundation language: \(language ?? "<nil>")")
        XCTAssertEqual(tags["lyricsHasTimeline"] as? Bool, true)
    }

    func testId3LyricsWithTimedTranslation() throws {
        let tags = try id3Tags(lyrics: [("chi", "[00:05.00]译文"), ("eng", "original line")])
        XCTAssertEqual(tags["lyrics"] as? String, "original line")
        XCTAssertEqual(tags["translationLyrics"] as? String, "[00:05.00]译文")
        XCTAssertEqual(tags["lyricsHasTimeline"] as? Bool, false)
    }

    func testId3SingleLanguageAndDuplicateLyrics() throws {
        let chinese = try id3Tags(lyrics: [("chi", "[00:05.00]正文")])
        XCTAssertEqual(chinese["lyrics"] as? String, "[00:05.00]正文")
        XCTAssertNil(chinese["translationLyrics"])
        let duplicate = try id3Tags(lyrics: [("eng", "1234"), ("chi", "1234")])
        XCTAssertEqual(duplicate["lyrics"] as? String, "1234")
        XCTAssertNil(duplicate["translationLyrics"])
    }

    /// 造一棵小目录树：两首带歌词/无歌词的音频、一个非音频文件、一个隐藏目录、一个符号链接。
    private func makeTree() throws -> (root: URL, library: URL) {
        let base = FileManager.default.temporaryDirectory.appendingPathComponent("folia-scan-\(UUID().uuidString)")
        let root = base.appendingPathComponent("MusicRoot")
        let album = root.appendingPathComponent("专辑 A")
        let nested = album.appendingPathComponent("子目录")
        let other = root.appendingPathComponent("文本")
        let hidden = root.appendingPathComponent(".隐藏")
        let real = root.appendingPathComponent("真实")
        for dir in [album, nested, other, hidden, real] {
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        }
        func write(_ url: URL, _ text: String) throws {
            try Data(text.utf8).write(to: url)
        }
        try write(album.appendingPathComponent("带歌词.mp3"), "audio-a")
        try write(album.appendingPathComponent("带歌词.lrc"), "[00:00.00]第一行")
        try write(nested.appendingPathComponent("无歌词.mp3"), "audio-b")
        try write(other.appendingPathComponent("说明.txt"), "not audio")
        // 同名歌词在另一个目录里，不能跨目录配对。
        try write(other.appendingPathComponent("带歌词.lrc"), "[00:00.00]别的目录")
        try write(hidden.appendingPathComponent("隐藏.mp3"), "audio-hidden")
        try write(real.appendingPathComponent("链接目标.mp3"), "audio-c")
        try FileManager.default.createSymbolicLink(at: root.appendingPathComponent("链接"),
                                                  withDestinationURL: real)
        let library = base.appendingPathComponent("FoliaLibrary")
        return (root, library)
    }

    func test稳定id只取决于来源与相对路径() {
        let a = FoliaDirectoryScanner.stableId(sourceID: "MusicRoot", relativePath: "专辑 A/带歌词.mp3")
        let b = FoliaDirectoryScanner.stableId(sourceID: "MusicRoot", relativePath: "专辑 A/带歌词.mp3")
        let c = FoliaDirectoryScanner.stableId(sourceID: "MusicRoot", relativePath: "专辑 B/带歌词.mp3")
        let d = FoliaDirectoryScanner.stableId(sourceID: "别的根", relativePath: "专辑 A/带歌词.mp3")
        XCTAssertEqual(a, b)
        XCTAssertNotEqual(a, c)
        XCTAssertNotEqual(a, d)
        XCTAssertTrue(a.hasPrefix("dir-"))
    }

    func test扫描只认音频并按同目录配对歌词() throws {
        let (root, library) = try makeTree()
        defer { try? FileManager.default.removeItem(at: root.deletingLastPathComponent()) }

        let result = FoliaDirectoryScanner.scan(root: root, libraryDir: library)

        // 三个音频：带歌词.mp3、无歌词.mp3、链接目标.mp3；隐藏目录里的、txt、符号链接都不算。
        XCTAssertEqual(result.tracks.count, 3, "音频计数应该只含真实音频文件: \(result.tracks)")
        XCTAssertEqual(result.audioCount, 3)
        XCTAssertFalse(result.truncated)
        XCTAssertTrue(result.failures.isEmpty, "不应该有失败: \(result.failures)")

        let byName = Dictionary(uniqueKeysWithValues: result.tracks.map { ($0["fileName"] as? String ?? "", $0) })
        let withLyric = byName["带歌词.mp3"]
        XCTAssertNotNil(withLyric?["lyricRef"] as? String, "同目录同名 .lrc 应该配上")
        XCTAssertNil(byName["无歌词.mp3"]?["lyricRef"], "没有同名歌词时不该有 lyricRef")
        XCTAssertEqual(withLyric?["relativePath"] as? String, "专辑 A/带歌词.mp3")
        XCTAssertEqual(withLyric?["rootName"] as? String, "MusicRoot")
        XCTAssertNotNil(withLyric?["sourceModifiedAt"])

        let ref = try XCTUnwrap(withLyric?["ref"] as? String)
        XCTAssertEqual(try FoliaDirectoryScanner.readShared(ref: ref, libraryDir: library), Data("audio-a".utf8))
        let lyric = try XCTUnwrap(withLyric?["lyricRef"] as? String)
        XCTAssertEqual(try FoliaDirectoryScanner.readShared(ref: lyric, libraryDir: library), Data("[00:00.00]第一行".utf8))
        XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: library.path), [".sources.json"])
    }

    func test重复扫描保持同一身份并读取原文件() throws {
        let (root, library) = try makeTree()
        defer { try? FileManager.default.removeItem(at: root.deletingLastPathComponent()) }

        let first = FoliaDirectoryScanner.scan(root: root, libraryDir: library)
        let second = FoliaDirectoryScanner.scan(root: root, libraryDir: library)
        XCTAssertEqual(first.tracks.count, second.tracks.count)
        let firstIds = Set(first.tracks.map { $0["id"] as? String ?? "" })
        let secondIds = Set(second.tracks.map { $0["id"] as? String ?? "" })
        XCTAssertEqual(firstIds, secondIds, "重复扫描必须拿到同一批 id，队列引用才不会失效")

        // 源文件改了就反映到新记录里。
        let target = root.appendingPathComponent("专辑 A/带歌词.mp3")
        try Data("audio-a-changed-longer".utf8).write(to: target)
        let third = FoliaDirectoryScanner.scan(root: root, libraryDir: library)
        let updated = third.tracks.first { ($0["fileName"] as? String ?? "") == "带歌词.mp3" }
        XCTAssertEqual(updated?["sourceSize"] as? Int, Data("audio-a-changed-longer".utf8).count)
    }

    func testSameNameRootsRemainIndependent() throws {
        let (first, library) = try makeTree()
        let (second, _) = try makeTree()
        defer {
            try? FileManager.default.removeItem(at: first.deletingLastPathComponent())
            try? FileManager.default.removeItem(at: second.deletingLastPathComponent())
        }
        let a = FoliaDirectoryScanner.scan(root: first, libraryDir: library)
        let b = FoliaDirectoryScanner.scan(root: second, libraryDir: library)
        XCTAssertEqual(a.tracks.count, 3)
        XCTAssertEqual(b.tracks.count, 3)
        XCTAssertTrue(Set(a.tracks.compactMap { $0["ref"] as? String })
            .isDisjoint(with: b.tracks.compactMap { $0["ref"] as? String }))
    }

    func testMissingOriginalAndTraversalFail() throws {
        let (root, library) = try makeTree()
        defer { try? FileManager.default.removeItem(at: root.deletingLastPathComponent()) }
        let record = try XCTUnwrap(FoliaDirectoryScanner.scan(root: root, libraryDir: library).tracks.first)
        let ref = try XCTUnwrap(record["ref"] as? String)
        let prefix = ref.split(separator: "/").prefix(2).joined(separator: "/")
        XCTAssertThrowsError(try FoliaDirectoryScanner.readShared(ref: prefix + "/../escape.mp3", libraryDir: library))
        let relative = try XCTUnwrap(record["relativePath"] as? String)
        let file = root.appendingPathComponent(relative)
        let opened = try FoliaDirectoryScanner.openShared(ref: ref, libraryDir: library)
        XCTAssertEqual(opened.url.resolvingSymlinksInPath(), file.resolvingSymlinksInPath())
        let outside = root.deletingLastPathComponent().appendingPathComponent("outside.mp3")
        try Data("outside".utf8).write(to: outside)
        try FileManager.default.createSymbolicLink(at: root.appendingPathComponent("link.mp3"), withDestinationURL: outside)
        XCTAssertThrowsError(try FoliaDirectoryScanner.openShared(ref: prefix + "/link.mp3", libraryDir: library))
        try FileManager.default.removeItem(at: file)
        XCTAssertThrowsError(try FoliaDirectoryScanner.readShared(ref: ref, libraryDir: library))
    }

    func test符号链接目录不被重复计入() throws {
        let (root, library) = try makeTree()
        defer { try? FileManager.default.removeItem(at: root.deletingLastPathComponent()) }
        let result = FoliaDirectoryScanner.scan(root: root, libraryDir: library)
        let names = result.tracks.map { $0["relativePath"] as? String ?? "" }
        XCTAssertFalse(names.contains { $0.hasPrefix("链接/") }, "符号链接目录里的文件不应该再算一遍: \(names)")
    }
}
