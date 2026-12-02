// 整目录导入扫描器的单元测试。
//
// FoliaDirectoryScan.swift 不依赖 Capacitor，被同时编进 App 与 AppTests 两个目标，
// 所以这里可以直接调用扫描器，不需要启动 App（模拟器 CI 里跑的就是这个目标）。
import Foundation
import XCTest

final class DirectoryScanTests: XCTestCase {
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
