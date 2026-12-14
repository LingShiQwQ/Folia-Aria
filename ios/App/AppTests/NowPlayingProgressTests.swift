import XCTest

final class NowPlayingProgressTests: XCTestCase {
    // Hold the track before file attachment so interruption ordering is
    // deterministic and independent of simulator audio devices.
    private func makePlayback() -> FoliaNativePlayback {
        FoliaNativePlayback(openAudio: { _ in throw CocoaError(.fileReadUnknown) },
                            activateSession: {}, didChange: { _ in })
    }

    @MainActor
    func testExplicitPlaySupersedesMissingOrLateInterruptionEnd() async throws {
        let playback = makePlayback()
        let track = try XCTUnwrap(FoliaPlaybackTrack(["trackId": "A"]))
        playback.load(track, at: 0, autoplay: true)
        playback.setInterrupted(true)
        XCTAssertFalse(playback.wantsPlayback)
        XCTAssertEqual(playback.snapshot()["interrupted"] as? Bool, true)
        playback.play()
        playback.setInterrupted(false, shouldResume: false)
        XCTAssertTrue(playback.wantsPlayback)
        XCTAssertEqual(playback.snapshot()["interrupted"] as? Bool, false)
    }

    @MainActor
    func testResumeHonorsSystemAndUserPause() async throws {
        let playback = makePlayback()
        let track = try XCTUnwrap(FoliaPlaybackTrack(["trackId": "A"]))
        playback.load(track, at: 0, autoplay: true)
        playback.setInterrupted(true)
        playback.setInterrupted(true)
        playback.setInterrupted(false, shouldResume: true)
        XCTAssertTrue(playback.wantsPlayback)
        playback.setInterrupted(true)
        playback.setInterrupted(false)
        XCTAssertFalse(playback.wantsPlayback)
        playback.play()
        playback.setInterrupted(true)
        playback.pause()
        playback.setInterrupted(false, shouldResume: true)
        XCTAssertFalse(playback.wantsPlayback)
    }

    @MainActor
    func testTrackChangeAndMediaResetDiscardOldInterruption() async throws {
        let playback = makePlayback()
        let a = try XCTUnwrap(FoliaPlaybackTrack(["trackId": "A"]))
        let b = try XCTUnwrap(FoliaPlaybackTrack(["trackId": "B"]))
        playback.load(a, at: 0, autoplay: true)
        playback.setInterrupted(true)
        playback.load(b, at: 12, autoplay: true, queueItemId: "row-B")
        playback.setInterrupted(false)
        XCTAssertTrue(playback.wantsPlayback)
        XCTAssertEqual(playback.snapshot()["interrupted"] as? Bool, false)
        let generation = playback.generation
        playback.mediaServicesWereReset()
        let snapshot = playback.snapshot()
        XCTAssertGreaterThan(playback.generation, generation)
        XCTAssertEqual(snapshot["queueItemId"] as? String, "row-B")
        XCTAssertEqual((snapshot["seek"] as? [String: Any])?["target"] as? Double, 12)
        XCTAssertFalse(playback.wantsPlayback)
        playback.play()
        XCTAssertTrue(playback.wantsPlayback)
    }

    func testSteadyPlaybackNeedsNoHeartbeatAndDriftIsCorrected() {
        var progress = FoliaNowPlayingProgress()
        func send(_ sequence: Int, at now: Double, position: Double, rate: Double = 1) -> FoliaNowPlayingProgress.Update? {
            progress.update([
                "generation": 1, "sequence": sequence, "state": rate == 0 ? "paused" : "playing",
                "position": position, "rate": rate
            ], at: now, metadataChanged: false)
        }
        XCTAssertNotNil(send(1, at: 0, position: 5))
        XCTAssertNil(send(2, at: 1, position: 6))
        XCTAssertNil(send(3, at: 180, position: 185.1))
        XCTAssertEqual(send(4, at: 181, position: 184)?.elapsed, 184)
        XCTAssertEqual(send(5, at: 181.1, position: 184.1, rate: 0)?.rate, 0)
        XCTAssertNil(send(6, at: 190, position: 184.1, rate: 0))
    }

    func testSeekUpdatesSkipThrottleAndIgnoreStaleEvents() {
        var progress = FoliaNowPlayingProgress()
        var writes: [FoliaNowPlayingProgress.Update] = []
        func send(_ sequence: Int, elapsed: Double, rate: Double, state: String = "waiting",
                  serial: Int? = nil, target: Double = 0, phase: String = "pending", generation: Int = 1) {
            var snapshot: [String: Any] = [
                "generation": generation, "sequence": sequence, "state": state,
                "position": elapsed, "rate": rate
            ]
            if let serial {
                snapshot["seek"] = ["serial": serial, "target": target, "phase": phase] as [String: Any]
            }
            if let update = progress.update(snapshot, at: Double(sequence) / 100, metadataChanged: false) {
                writes.append(update)
            }
        }
        send(1, elapsed: 10, rate: 1, state: "playing")
        send(2, elapsed: 10, rate: 0, serial: 1, target: 60)
        send(3, elapsed: 10, rate: 0, serial: 1, target: 60)
        send(5, elapsed: 10, rate: 0, serial: 2, target: 25)
        send(4, elapsed: 60, rate: 1, state: "playing", serial: 1, target: 60, phase: "completed")
        send(6, elapsed: 24.99, rate: 0, serial: 2, target: 25, phase: "completed")
        send(7, elapsed: 24.99, rate: 1, state: "playing", serial: 2, target: 25, phase: "completed")
        send(8, elapsed: 24.99, rate: 0, state: "paused", serial: 3, target: 42)
        send(9, elapsed: 24.99, rate: 0, state: "paused", serial: 3, target: 42, phase: "cancelled")
        send(10, elapsed: 24.99, rate: 0, serial: 4, target: 45)
        send(11, elapsed: 24.99, rate: 0, state: "failed", serial: 4, target: 45, phase: "failed")
        send(12, elapsed: 0, rate: 0, state: "paused", generation: 2)
        XCTAssertEqual(writes.map(\.elapsed), [10, 60, 25, 24.99, 24.99, 42, 24.99, 45, 24.99, 0])
        XCTAssertEqual(writes.map(\.rate), [1, 0, 0, 0, 1, 0, 0, 0, 0, 0])
    }
}
