import XCTest

/// 第三步验收：在模拟器里跑 HANDOFF 第二步的四项操作（1 倍速、偏移 0 ms）。
/// 调试台把 id 和 aria-label 写成同一个名字，XCUITest 可按 identifier 或 label 命中。
final class PlaybackLyricTests: XCTestCase {

    private let app = XCUIApplication()
    private var evidence: [[String: String]] = []

    override func setUp() {
        super.setUp()
        continueAfterFailure = false
        app.launch()
    }

    override func tearDown() {
        writeEvidence()
        app.terminate()
        super.tearDown()
    }

    func testFourPlaybackOperationsSyncLyrics() throws {
        let orientation = ProcessInfo.processInfo.environment["FOLIA_ORIENT"] ?? "portrait"
        XCUIDevice.shared.orientation = orientation == "landscape" ? .landscapeLeft : .portrait

        // 调试台出现即说明包内 Web 资产已加载、启动弹窗已被跳过。
        XCTAssertTrue(element("debug-play").waitForExistence(timeout: 90),
                      "90 秒内没有出现「播放测试曲」，说明 Web 包未加载或被弹窗挡住")
        element("debug-play").tap()

        // 操作 1：顺播，在 2 / 10 / 18 秒读当前歌词行
        try waitForTime(2.0)
        record("顺播到2秒", 2.0)
        try waitForTime(10.0)
        record("顺播到10秒", 10.0)
        try waitForTime(18.0)
        record("顺播到18秒", 18.0)

        // 操作 2：拖到 10 秒暂停，停 5 秒，状态应完全不变
        element("debug-seek-10").tap()
        try waitForTime(10.0)
        element("debug-pause").tap()
        let pausedState = stateText()
        record("10秒暂停", 10.0)
        Thread.sleep(forTimeInterval: 5.0)
        XCTAssertEqual(stateText(), pausedState, "暂停 5 秒后播放状态发生了变化")
        record("暂停5秒后", 10.0)

        // 操作 3：恢复并拖到 18 秒
        element("debug-resume").tap()
        element("debug-seek-18").tap()
        try waitForTime(18.0)
        record("恢复后拖到18秒", 18.0)

        // 操作 4：拖回 2 秒
        element("debug-seek-2").tap()
        try waitForTime(2.0)
        record("拖回2秒", 2.0)

        screenshot(named: "stage-\(orientation)")

        let verdict = value(of: element("debug-result"))
        XCTAssertTrue(verdict.contains("PASS"), "调试台结论不含 PASS: \(verdict)")
    }

    // MARK: - 调试台读取

    private func element(_ name: String) -> XCUIElement {
        let any = app.descendants(matching: .any)
        let byId = any.matching(identifier: name)
        if byId.count > 0 { return byId.elementBoundByIndex(0) }
        return any.matching(NSPredicate(format: "label == %@", name)).elementBoundByIndex(0)
    }

    private func stateText() -> String { value(of: element("debug-state")) }

    private func value(of el: XCUIElement) -> String {
        let label = el.label
        if !label.isEmpty { return label }
        return (el.value as? String) ?? ""
    }

    private func waitForTime(_ seconds: Double) throws {
        let deadline = Date().addingTimeInterval(25)
        while Date() < deadline {
            let text = stateText()
            if let t = parseTime(text), abs(t - seconds) < 0.6 { return }
            Thread.sleep(forTimeInterval: 0.25)
        }
        throw NSError(domain: "folia", code: 2,
                      userInfo: [NSLocalizedDescriptionKey: "等待 \(seconds)s 超时，当前状态: \(stateText())"])
    }

    private func parseTime(_ text: String) -> Double? {
        guard let range = text.range(of: "t=") else { return nil }
        let tail = text[range.upperBound...].prefix(while: { $0 != " " && $0 != "|" && $0 != "," })
        return Double(tail)
    }

    // MARK: - 证据

    private func record(_ op: String, _ checkpoint: Double) {
        evidence.append(["op": op, "checkpoint": String(checkpoint), "state": stateText(),
                         "line": value(of: element("debug-line"))])
    }

    private func evidenceDir() -> String? {
        let dir = ProcessInfo.processInfo.environment["FOLIA_EVIDENCE_DIR"] ?? ""
        return dir.isEmpty ? nil : dir
    }

    private func writeEvidence() {
        guard let dir = evidenceDir() else { return }
        try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
        let payload: [String: Any] = [
            "device": UIDevice.current.name,
            "orientation": ProcessInfo.processInfo.environment["FOLIA_ORIENT"] ?? "portrait",
            "records": evidence,
            "final": value(of: element("debug-result")),
        ]
        if let data = try? JSONSerialization.data(withJSONObject: payload, options: [.prettyPrinted]) {
            try? data.write(to: URL(fileURLWithPath: dir).appendingPathComponent("ops.json"))
        }
    }

    private func screenshot(named name: String) {
        guard let dir = evidenceDir() else { return }
        try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
        let shot = XCUIScreen.main.screenshot().representation
        let url = URL(fileURLWithPath: dir).appendingPathComponent("\(name).png")
        try? shot.pngRepresentation.write(to: url)
    }
}
