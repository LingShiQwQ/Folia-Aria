import Foundation

/// Keep the recovery timeline outside WebKit. Only low-frequency lifecycle
/// events belong here, never the player clock, cover requests or console dump.
enum FoliaDiagnostics {
    private static let queue = DispatchQueue(label: "Folia.diagnostics", qos: .utility)
    private static let log = FoliaDiagnosticLog(directory: FileManager.default
        .urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("Diagnostics"))
    private static let clock: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter
    }()

    static func record(_ event: String) {
        let pid = ProcessInfo.processInfo.processIdentifier
        NSLog("[folia-lifecycle] pid=%d %@", pid, event)
        let time = Date()
        queue.async {
            do {
                try log.append("\(clock.string(from: time)) pid=\(pid) \(event)")
            } catch {
                NSLog("[folia-lifecycle] log write failed: %ld", (error as NSError).code)
            }
        }
    }

    static func recordWeb(_ line: String) {
        guard let event = safeWebEvent(line) else { return }
        record(event)
    }

    // Keep correlation numbers and state changes, not track IDs, library
    // keys, URLs, paths or arbitrary text from a rejected promise.
    static func safeWebEvent(_ line: String) -> String? {
        let parts = line.prefix(512).split(separator: " ")
        guard parts.count >= 2, parts[0].hasPrefix("page="),
              UInt64(parts[0].dropFirst(5)) != nil,
              parts[1].range(of: #"^(document|app|folder|bravais|playback|player):[a-z-]+$"#,
                             options: .regularExpression) != nil else { return nil }
        let fields = parts.dropFirst(2).filter { field in
            field.range(of: #"^(click|generation|queue|tracks|failures|imported|added|updated|tiles|position|index|collections|line|column|count)=-?[0-9]+(\.[0-9]+)?$"#, options: .regularExpression) != nil ||
            field.range(of: #"^(state|view|reason|tab|kind)=[a-zA-Z-]{1,32}$"#, options: .regularExpression) != nil ||
            field.range(of: #"^(backdrop|collection|hasSource|recovery|open|visible)=(true|false)$"#, options: .regularExpression) != nil
        }
        return (Array(parts.prefix(2)) + fields).joined(separator: " ")
    }

    static func snapshot(_ completion: @escaping (Result<Data, Error>) -> Void) {
        queue.async {
            let result = Result { try log.snapshot() }
            DispatchQueue.main.async { completion(result) }
        }
    }
}

/// Confined to FoliaDiagnostics.queue. Keep a short backlog across WebKit
/// reloads when Documents is temporarily unavailable, including the event
/// that first failed. Retry on the next event or when opening the preview.
final class FoliaDiagnosticLog {
    private let files: FoliaDiagnosticFiles
    private var pending: [String] = []

    init(directory: URL) {
        files = FoliaDiagnosticFiles(directory: directory)
    }

    func append(_ line: String) throws {
        pending.append(line)
        do {
            try flush()
        } catch {
            // Give a full backlog a chance to reach disk when storage returns.
            if pending.count > 120 { pending.removeFirst() }
            throw error
        }
    }

    private func flush() throws {
        while let line = pending.first {
            try files.append(line)
            pending.removeFirst()
        }
    }

    func snapshot() throws -> Data {
        do {
            try flush()
        } catch {
            var data = (try? files.snapshot()) ?? Data()
            data.append(contentsOf: "diagnostics:unsaved count=\(pending.count) code=\((error as NSError).code)\n".utf8)
            for line in pending { data.append(contentsOf: (line + "\n").utf8) }
            return data
        }
        return try files.snapshot()
    }
}

/// Open each file for one append so a user can remove logs from Files.
/// The previous segment still contains the lead-up if a reload crosses a roll.
struct FoliaDiagnosticFiles {
    let directory: URL
    let limit: Int
    private var current: URL { directory.appendingPathComponent("Folia.txt") }
    private var previous: URL { directory.appendingPathComponent("Folia-previous.txt") }
    private let manager = FileManager.default

    init(directory: URL, limit: Int = 128 * 1024) {
        self.directory = directory
        self.limit = limit
    }

    private func size(_ url: URL, type: FileAttributeType = .typeRegular) throws -> Int? {
        guard manager.fileExists(atPath: url.path) else { return nil }
        let attributes = try manager.attributesOfItem(atPath: url.path)
        guard attributes[.type] as? FileAttributeType == type,
              let size = attributes[.size] as? NSNumber else { throw CocoaError(.fileReadUnknown) }
        return size.intValue
    }

    func append(_ line: String) throws {
        let data = Data((line + "\n").utf8)
        guard data.count <= limit else { throw CocoaError(.fileWriteUnknown) }
        if try size(directory, type: .typeDirectory) == nil {
            try manager.createDirectory(at: directory, withIntermediateDirectories: true)
            var folder = directory
            var values = URLResourceValues()
            values.isExcludedFromBackup = true
            try? folder.setResourceValues(values)
        }
        if let bytes = try size(current) {
            if bytes <= limit - data.count {
                let handle = try FileHandle(forWritingTo: current)
                defer { try? handle.close() }
                try handle.seekToEnd()
                try handle.write(contentsOf: data)
                return
            }
            if try size(previous) != nil { try manager.removeItem(at: previous) }
            try manager.moveItem(at: current, to: previous)
        }
        try data.write(to: current, options: [.withoutOverwriting, .completeFileProtectionUntilFirstUserAuthentication])
    }

    func snapshot() throws -> Data {
        guard try size(directory, type: .typeDirectory) != nil else { return Data() }
        var result = Data()
        for file in [previous, current] {
            guard let bytes = try size(file), bytes <= limit else { continue }
            let handle = try FileHandle(forReadingFrom: file)
            defer { try? handle.close() }
            if let data = try handle.read(upToCount: limit) { result.append(data) }
        }
        return result
    }
}
