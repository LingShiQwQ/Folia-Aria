import CryptoKit
import XCTest

final class WebPackageTests: XCTestCase {
    private let signingKey = Curve25519.Signing.PrivateKey()
    private let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)

    override func tearDown() {
        try? FileManager.default.removeItem(at: root)
        super.tearDown()
    }

    private func store() throws -> FoliaWebPackage {
        try FoliaWebPackage(root: root, key: signingKey.publicKey)
    }

    private func archive(_ text: String, dataVersion: Int = 1, asset: String = "assets/test.js") throws -> Data {
        let bytes = Data(text.utf8)
        let hash = SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined()
        let files: [[String: Any]] = ["index.html", asset].map { ["path": $0, "sha256": hash, "size": bytes.count] }
        let manifest: [String: Any] = [
            "files": files, "format": 1, "minNative": 1, "dataVersion": dataVersion,
            "upstreamSha": String(repeating: "a", count: 40)
        ]
        let header = try JSONSerialization.data(withJSONObject: manifest)
        var length = UInt32(header.count).bigEndian
        var result = withUnsafeBytes(of: &length) { Data($0) }
        result.append(header)
        result.append(try signingKey.signature(for: header))
        result.append(bytes)
        result.append(bytes)
        return result
    }

    func testRollbackUntilMountAndKeepLastGoodVersion() throws {
        let first = try store()
        XCTAssertNil(try first.launch())
        try first.stage(archive("broken"))
        XCTAssertNotNil(try store().launch())
        XCTAssertNil(try store().launch())
        try store().stage(archive("good"))
        let second = try store()
        let good = try XCTUnwrap(second.launch())
        try second.confirm()
        try second.stage(archive("broken-again"))
        XCTAssertNotEqual(try store().launch(), good)
        XCTAssertEqual(try store().launch(), good)
        XCTAssertEqual(try String(contentsOf: good.appendingPathComponent("index.html"), encoding: .utf8), "good")
    }

    func testUnusableTrialImmediatelyFallsBackToConfirmedDirectory() throws {
        let instance = try store()
        try instance.stage(archive("good"))
        let good = try XCTUnwrap(instance.launch())
        try instance.confirm()
        try instance.stage(archive("incomplete"))
        let pending = root.appendingPathComponent("b/index.html")
        try Data().write(to: pending)
        let next = try store()
        XCTAssertEqual(try next.launch(), good)
        try next.confirm()
        XCTAssertEqual(try store().launch(), good)
    }

    func testRejectsTamperingTraversalAndIncompatibleData() throws {
        let instance = try store()
        var bytes = try archive("ok")
        bytes[bytes.count - 1] ^= 1
        XCTAssertThrowsError(try instance.stage(bytes))
        bytes = try archive("ok")
        bytes[5] ^= 1
        XCTAssertThrowsError(try instance.stage(bytes))
        XCTAssertThrowsError(try instance.stage(archive("ok", asset: "../outside")))
        XCTAssertThrowsError(try instance.stage(archive("ok", dataVersion: 2)))
        XCTAssertNil(try store().launch())
    }
}
