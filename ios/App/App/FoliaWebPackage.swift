import Foundation
import CryptoKit

/// Only a sideload build with a pinned Ed25519 public key accepts Web updates.
final class FoliaWebPackage {
    private struct Manifest: Decodable {
        struct Asset: Decodable {
            let path: String
            let size: Int
            let sha256: String
        }
        let format: Int
        let minNative: Int
        let dataVersion: Int
        let upstreamSha: String
        let files: [Asset]
    }

    private enum Slot: String, Codable {
        case a, b
    }

    private struct State: Codable {
        var active: Slot?
        var pending: Slot?
        var lastPackage: String?
    }

    private let key: Curve25519.Signing.PublicKey
    private let root: URL
    private var state: State
    private var trial: Slot?
    private static let limit = 64 * 1024 * 1024
    private static func digest(_ data: Data) -> String {
        SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }

    static func configured() -> FoliaWebPackage? {
        guard let value = Bundle.main.object(forInfoDictionaryKey: "FoliaWebPublicKey") as? String,
              let bytes = Data(base64Encoded: value),
              let key = try? Curve25519.Signing.PublicKey(rawRepresentation: bytes),
              let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
        else { return nil }
        let build = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? ""
        let folder = base.appendingPathComponent("FoliaWeb").appendingPathComponent(digest(bytes + Data(build.utf8)))
        return try? FoliaWebPackage(root: folder, key: key)
    }

    init(root: URL, key: Curve25519.Signing.PublicKey) throws {
        self.root = root
        self.key = key
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        let url = root.appendingPathComponent("state.json")
        state = FileManager.default.fileExists(atPath: url.path)
            ? try JSONDecoder().decode(State.self, from: Data(contentsOf: url)) : State()
    }

    private func save(_ next: State) throws {
        try JSONEncoder().encode(next).write(to: root.appendingPathComponent("state.json"), options: .atomic)
        state = next
    }

    // Consume pending before opening the WebView. A crash before React mounts
    // leaves active unchanged, including nil for the IPA's original resources.
    func launch() throws -> URL? {
        if let pending = state.pending {
            var next = state
            next.pending = nil
            try save(next)
            trial = pending
        }
        if let trial {
            if let url = usableDirectory(trial) { return url }
            self.trial = nil
        }
        return state.active.flatMap(usableDirectory)
    }

    private func usableDirectory(_ slot: Slot) -> URL? {
        let url = root.appendingPathComponent(slot.rawValue)
        let index = url.appendingPathComponent("index.html")
        guard let info = try? index.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey]),
              info.isRegularFile == true, (info.fileSize ?? 0) > 0 else { return nil }
        return url
    }

    func confirm() throws {
        guard let trial else { return }
        var next = state
        next.active = trial
        try save(next)
        self.trial = nil
    }

    func importFromDocuments() throws {
        guard let documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first else { return }
        let file = documents.appendingPathComponent("Folia.webpkg")
        guard FileManager.default.fileExists(atPath: file.path),
              try file.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey]).isRegularFile == true,
              try file.resourceValues(forKeys: [.isSymbolicLinkKey]).isSymbolicLink != true else { return }
        let handle = try FileHandle(forReadingFrom: file)
        defer { try? handle.close() }
        guard let data = try handle.read(upToCount: Self.limit + 1) else { return }
        try stage(data)
    }

    func stage(_ data: Data) throws {
        let invalid = CocoaError(.fileReadCorruptFile)
        guard data.count >= 68, data.count <= Self.limit, trial == nil, state.pending == nil else { throw invalid }
        let length = data.prefix(4).reduce(0) { $0 * 256 + Int($1) }
        guard length <= 2 * 1024 * 1024, length <= data.count - 68 else { throw invalid }
        let header = data.subdata(in: 4..<(4 + length))
        let signature = data.subdata(in: (4 + length)..<(68 + length))
        guard key.isValidSignature(signature, for: header) else { throw invalid }
        let manifest = try JSONDecoder().decode(Manifest.self, from: header)
        guard manifest.format == 1, manifest.minNative == 1, manifest.dataVersion == 1,
              manifest.upstreamSha.count == 40, manifest.upstreamSha.allSatisfy({ $0.isHexDigit }),
              manifest.files.contains(where: { $0.path == "index.html" && $0.size > 0 }) else { throw invalid }
        let identity = Self.digest(header)
        guard state.lastPackage != identity else { return }

        let slot: Slot = state.active == .a ? .b : .a
        let target = root.appendingPathComponent(slot.rawValue)
        let fm = FileManager.default
        if fm.fileExists(atPath: target.path) { try fm.removeItem(at: target) }
        var offset = 68 + length
        var seen = Set<String>()
        for file in manifest.files {
            let parts = file.path.components(separatedBy: "/")
            guard parts.allSatisfy({ !$0.isEmpty && $0 != "." && $0 != ".." }),
                  file.path.range(of: "[^a-zA-Z0-9._/-]", options: .regularExpression) == nil,
                  seen.insert(file.path.lowercased()).inserted,
                  file.size >= 0, file.size <= data.count - offset else { throw invalid }
            let bytes = data.subdata(in: offset..<(offset + file.size))
            guard Self.digest(bytes) == file.sha256 else { throw invalid }
            offset += file.size
            let url = target.appendingPathComponent(file.path)
            try fm.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            try bytes.write(to: url, options: .withoutOverwriting)
        }
        guard offset == data.count else { throw invalid }
        var next = state
        next.pending = slot
        next.lastPackage = identity
        try save(next)
    }
}
