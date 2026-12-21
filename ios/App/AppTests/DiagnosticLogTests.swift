import XCTest

final class DiagnosticLogTests: XCTestCase {
    private let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)

    override func tearDown() {
        try? FileManager.default.removeItem(at: root)
        super.tearDown()
    }

    func testReloadAndRelaunchKeepEarlierEvents() throws {
        let files = FoliaDiagnosticFiles(directory: root)
        try files.append("page=123 bravais:play click=1")
        try files.append("web:process-terminated")
        let reopened = FoliaDiagnosticFiles(directory: root)
        try reopened.append("page=456 document:start")
        XCTAssertEqual(String(decoding: try reopened.snapshot(), as: UTF8.self),
                       "page=123 bravais:play click=1\nweb:process-terminated\npage=456 document:start\n")
    }

    func testRolloverAndUserRemoval() throws {
        let files = FoliaDiagnosticFiles(directory: root, limit: 8)
        for line in ["one", "two", "three", "four"] { try files.append(line) }
        XCTAssertEqual(String(decoding: try files.snapshot(), as: UTF8.self), "three\nfour\n")
        try FileManager.default.removeItem(at: root)
        XCTAssertTrue(try files.snapshot().isEmpty)
        try files.append("five")
        XCTAssertEqual(String(decoding: try files.snapshot(), as: UTF8.self), "five\n")
    }

    func testWebEventsOmitLibraryIdentifiersAndFreeText() {
        XCTAssertEqual(FoliaDiagnostics.safeWebEvent("page=123 bravais:play click=1 item=\"song name\" layer=\"private\" panel=null"),
                       "page=123 bravais:play click=1")
        XCTAssertEqual(FoliaDiagnostics.safeWebEvent("page=456 playback:load click=1 track=file:///song.wav row=secret queue=13"),
                       "page=456 playback:load click=1 queue=13")
        XCTAssertEqual(FoliaDiagnostics.safeWebEvent("page=456 document:error kind=TypeError line=23 column=1 secret"),
                       "page=456 document:error kind=TypeError line=23 column=1")
        XCTAssertNil(FoliaDiagnostics.safeWebEvent("arbitrary console text"))
    }
}
