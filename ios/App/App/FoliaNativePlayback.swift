import AVFoundation
import Foundation
import UIKit

struct FoliaPlaybackTrack {
    let id: String
    let ref: String?
    let title: String
    let artist: String
    let album: String
    let artworkURL: URL?
    let duration: Double

    init?(_ data: [String: Any]) {
        guard let id = data["trackId"] as? String, !id.isEmpty else { return nil }
        self.id = id
        ref = data["ref"] as? String
        title = data["title"] as? String ?? ""
        artist = data["artist"] as? String ?? ""
        album = data["album"] as? String ?? ""
        artworkURL = (data["artworkUrl"] as? String).flatMap { URL(string: $0) }
        let length = data["duration"] as? Double ?? 0
        duration = length.isFinite ? max(0, length) : 0
    }
}

/// All player state lives on the main queue. A file provider may open slowly, so
/// opening runs off the main queue and returns to the item generation that asked for it.
final class FoliaNativePlayback {
    private struct Seek {
        let id: String
        let serial: Int
        let target: Double
        let positionBefore: Double
        let receivedAt = ProcessInfo.processInfo.systemUptime
    }

    private var player = AVPlayer()
    private let openAudio: (String) throws -> FoliaFileAccess
    private let activateSession: () throws -> Void
    private let didChange: ([String: Any]) -> Void
    private var fileAccess: FoliaFileAccess?
    private var observation: NSKeyValueObservation?
    private var controlObservation: NSKeyValueObservation?
    private var playerObservation: NSKeyValueObservation?
    private var endObservers: [NSObjectProtocol] = []
    private var timeObserver: Any?
    private var transitionTask: UIBackgroundTaskIdentifier = .invalid
    private(set) var track: FoliaPlaybackTrack?
    private(set) var generation = 0
    private var sequence = 0
    private var seekSerial = 0
    private var ready = false
    private(set) var wantsPlayback = false
    // nil means no outstanding interruption. A user command supersedes any
    // pending automatic resume, even when iOS never sends the matching end.
    private var resumeAfterInterruption: Bool?
    private var interrupted: Bool { resumeAfterInterruption != nil }
    private var retryPosition = 0.0
    private var volume: Float = 1
    private var muted = false
    private var ended = false
    private var automaticallySelected = false
    private var error: String?
    private var pendingSeek: Seek?
    private var seekResult: (seek: Seek, phase: String)?
    private var firstProgress: (seek: Seek, actual: Double)?
    private struct QueueItem {
        let track: FoliaPlaybackTrack
        let next: String?
        let previous: String?
    }

    private var handoff: (trackId: String, queueItemId: String, sequence: Int)?
    private(set) var queueItemId: String?
    private var queue: [String: QueueItem] = [:]
    private var firstItemByTrack: [String: String] = [:]
    private var repeatOne = false
    private var queueEndReported = false

    init(openAudio: @escaping (String) throws -> FoliaFileAccess,
         activateSession: @escaping () throws -> Void, didChange: @escaping ([String: Any]) -> Void) {
        self.openAudio = openAudio
        self.activateSession = activateSession
        self.didChange = didChange
    }

    deinit {
        if let timeObserver { player.removeTimeObserver(timeObserver) }
        endObservers.forEach { NotificationCenter.default.removeObserver($0) }
        let task = transitionTask
        if task != .invalid {
            DispatchQueue.main.async { UIApplication.shared.endBackgroundTask(task) }
        }
    }

    func load(_ track: FoliaPlaybackTrack, at seconds: Double, autoplay: Bool, queueItemId: String? = nil,
              automatic: Bool = false, resetPlayer: Bool = false) {
        discardItem(resetPlayer: resetPlayer)
        resumeAfterInterruption = nil
        retryPosition = 0
        generation += 1
        self.track = track
        self.queueItemId = queueItemId ?? firstItemByTrack[track.id]
        wantsPlayback = autoplay
        automaticallySelected = automatic
        ended = false
        ready = false
        error = nil
        handoff = nil
        queueEndReported = false
        if seconds.isFinite, seconds > 0 {
            seekSerial += 1
            pendingSeek = Seek(id: "start-\(generation)", serial: seekSerial, target: seconds, positionBefore: 0)
        }
        emit()
        guard let ref = track.ref else { return }
        let requestedGeneration = generation
        if automatic, autoplay, transitionTask == .invalid {
            MainActor.assumeIsolated {
                transitionTask = UIApplication.shared.beginBackgroundTask(withName: "Folia track transition") { [weak self] in
                    self?.finishTransition()
                }
            }
        }
        DispatchQueue.global(qos: .userInitiated).async { [weak self, openAudio] in
            let result = Result { try openAudio(ref) }
            DispatchQueue.main.async { [weak self] in
                guard let self, self.generation == requestedGeneration else { return }
                switch result {
                case .success(let access): self.installItem(access, generation: requestedGeneration)
                case .failure(let failure): self.fail("无法打开音频。请检查文件是否仍在原目录，或重新授权该目录。\(failure.localizedDescription)")
                }
            }
        }
    }

    func setQueue(_ rows: [[String: Any]], repeatOne: Bool) {
        queue.removeAll(keepingCapacity: true)
        firstItemByTrack.removeAll(keepingCapacity: true)
        self.repeatOne = repeatOne
        for row in rows {
            guard let track = FoliaPlaybackTrack(row), let id = row["queueItemId"] as? String else { continue }
            queue[id] = QueueItem(track: track, next: row["next"] as? String, previous: row["previous"] as? String)
            if firstItemByTrack[track.id] == nil { firstItemByTrack[track.id] = id }
        }
        guard let current = track else { return }
        let oldItemId = queueItemId
        if oldItemId.flatMap({ queue[$0]?.track.id }) != current.id {
            queueItemId = firstItemByTrack[current.id]
        }
        let updated = queueItemId.flatMap { queue[$0]?.track }
        let metadataChanged = updated.map {
            current.ref == $0.ref && (current.title != $0.title || current.artist != $0.artist
                || current.album != $0.album || current.artworkURL != $0.artworkURL)
        } ?? false
        if metadataChanged, let updated {
            track = updated
        }
        if metadataChanged || oldItemId != queueItemId { emit() }
    }

    func setVolume(_ volume: Double, muted: Bool) {
        if volume.isFinite { self.volume = Float(min(1, max(0, volume))) }
        self.muted = muted
        player.volume = self.volume
        player.isMuted = muted
    }

    private func rebuildPlayer() {
        player = AVPlayer()
        player.volume = volume
        player.isMuted = muted
    }

    func mediaServicesWereReset() {
        guard let track else {
            rebuildPlayer()
            return
        }
        let resumeAt = pendingSeek?.target ?? (error == nil ? position : retryPosition)
        load(track, at: resumeAt, autoplay: false, queueItemId: queueItemId,
             automatic: automaticallySelected, resetPlayer: true)
    }

    func play() {
        guard let track else { return }
        resumeAfterInterruption = nil
        if error != nil || player.status == .failed {
            let resumeAt = error == nil ? (pendingSeek?.target ?? position) : retryPosition
            load(track, at: resumeAt, autoplay: true, queueItemId: queueItemId, automatic: automaticallySelected)
            return
        }
        wantsPlayback = true
        if handoff != nil {
            emit()
        } else if ended {
            seek(to: 0, id: "replay-\(sequence + 1)")
        } else {
            playIfReady()
            emit()
        }
    }

    func pause() {
        resumeAfterInterruption = nil
        wantsPlayback = false
        player.pause()
        finishTransition()
        emit()
    }

    func stop() {
        resumeAfterInterruption = nil
        discardItem()
        generation += 1
        track = nil
        queueItemId = nil
        wantsPlayback = false
        error = nil
        handoff = nil
        queueEndReported = false
        setQueue([], repeatOne: false)
        emit()
    }

    func setInterrupted(_ active: Bool, shouldResume: Bool = false) {
        guard track != nil else { return }
        if active {
            guard !interrupted else { return }
            resumeAfterInterruption = wantsPlayback
            wantsPlayback = false
            player.pause()
            finishTransition()
        } else {
            guard let resume = resumeAfterInterruption else { return }
            resumeAfterInterruption = nil
            wantsPlayback = resume && shouldResume
            if wantsPlayback { playIfReady() }
        }
        emit()
    }

    func seek(to seconds: Double, id: String) {
        guard seconds.isFinite, track != nil, error == nil else { return }
        let before = pendingSeek?.positionBefore ?? position
        if let previous = pendingSeek { trace("superseded", seek: previous, at: position) }
        seekSerial += 1
        let seek = Seek(id: id, serial: seekSerial, target: clampedPosition(seconds), positionBefore: before)
        pendingSeek = seek
        seekResult = nil
        player.currentItem?.cancelPendingSeeks()
        firstProgress = nil
        ended = false
        queueEndReported = false
        handoff = nil
        trace("received", seek: seek, at: position)
        emit()
        if ready { performSeek(seek) }
    }

    func step(next forward: Bool) {
        guard let id = queueItemId, let item = queue[id],
              let target = (forward ? item.next : item.previous) else { return }
        selectQueueTrack(target)
    }

    func remotelySeek(_ seconds: Double) {
        seek(to: seconds, id: "remote-\(sequence + 1)")
    }

    func skip(by seconds: Double) {
        remotelySeek(position + seconds)
    }

    func snapshot() -> [String: Any] {
        sequence += 1
        guard let track else { return ["generation": generation, "sequence": sequence, "state": "idle"] }
        let state: String
        if error != nil { state = "failed" }
        else if ended { state = "ended" }
        else if interrupted { state = "paused" }
        else if !ready { state = "loading" }
        else if pendingSeek != nil || player.timeControlStatus == .waitingToPlayAtSpecifiedRate { state = "waiting" }
        else if player.timeControlStatus == .playing { state = "playing" }
        else { state = "paused" }
        var data: [String: Any] = [
            "trackId": track.id, "ref": track.ref ?? "", "generation": generation, "sequence": sequence,
            "state": state, "position": pendingSeek?.positionBefore
                ?? (seekResult?.phase == "failed" ? seekResult?.seek.positionBefore : nil)
                ?? (error == nil ? position : retryPosition),
            "duration": duration,
            "rate": state == "playing" ? Double(player.rate) : 0,
            "wantsPlayback": wantsPlayback, "automatic": automaticallySelected,
            "queueEnded": queueEndReported, "interrupted": interrupted
        ]
        if let pendingSeek {
            data["seek"] = seekPayload(pendingSeek, phase: "pending")
        } else if let seekResult {
            data["seek"] = seekPayload(seekResult.seek, phase: seekResult.phase)
        }
        if let error { data["error"] = error }
        if let queueItemId { data["queueItemId"] = queueItemId }
        if let handoff {
            data["handoffTrackId"] = handoff.trackId
            data["handoffQueueItemId"] = handoff.queueItemId
            data["handoffSequence"] = handoff.sequence
        }
        return data
    }

    private var position: Double {
        let value = player.currentTime().seconds
        return value.isFinite ? max(0, value) : 0
    }

    private var duration: Double {
        let value = player.currentItem?.duration.seconds ?? 0
        return value.isFinite && value > 0 ? value : track?.duration ?? 0
    }

    private func clampedPosition(_ seconds: Double) -> Double {
        max(0, duration > 0 ? min(duration, seconds) : seconds)
    }

    private func seekPayload(_ seek: Seek, phase: String) -> [String: Any] {
        ["id": seek.id, "serial": seek.serial, "target": clampedPosition(seek.target), "phase": phase]
    }

    private func emit() {
        didChange(snapshot())
    }

    private func installItem(_ access: FoliaFileAccess, generation: Int) {
        fileAccess = access
        let item = AVPlayerItem(url: access.url)
        player.replaceCurrentItem(with: item)
        observation = item.observe(\.status, options: [.initial, .new]) { [weak self] _, _ in
            DispatchQueue.main.async { [weak self] in
                guard let self, self.generation == generation, let item = self.player.currentItem else { return }
                switch item.status {
                case .readyToPlay:
                    guard !self.ready else { return }
                    self.ready = true
                    if let seek = self.pendingSeek { self.performSeek(seek) }
                    else { self.playIfReady() }
                    self.emit()
                case .failed:
                    self.fail("无法解码此音频。\(item.error?.localizedDescription ?? "")")
                default: break
                }
            }
        }
        playerObservation = player.observe(\.status, options: [.initial, .new]) { [weak self] player, _ in
            guard player.status == .failed else { return }
            DispatchQueue.main.async { [weak self] in
                guard let self, self.generation == generation, self.player.currentItem != nil else { return }
                self.fail("播放器不可用，请点播放重试。\(self.player.error?.localizedDescription ?? "")")
            }
        }
        controlObservation = player.observe(\.timeControlStatus, options: [.new]) { [weak self] _, _ in
            DispatchQueue.main.async { [weak self] in
                guard let self, self.generation == generation, self.player.currentItem != nil else { return }
                if self.player.timeControlStatus == .playing { self.finishTransition() }
                self.emit()
            }
        }
        let center = NotificationCenter.default
        endObservers = [
            center.addObserver(forName: AVPlayerItem.didPlayToEndTimeNotification, object: item, queue: .main) { [weak self] _ in
                guard let self, self.generation == generation, self.pendingSeek == nil, !self.ended,
                      self.wantsPlayback else { return }
                let end = self.player.currentItem?.duration.seconds ?? .nan
                if end.isFinite, self.position < end - 0.1 { return }
                self.onEnd()
            },
            center.addObserver(forName: AVPlayerItem.failedToPlayToEndTimeNotification, object: item, queue: .main) { [weak self] notice in
                guard let self, self.generation == generation, self.player.currentItem != nil else { return }
                let failure = notice.userInfo?[AVPlayerItemFailedToPlayToEndTimeErrorKey] as? Error
                self.fail("音频播放失败。\(failure?.localizedDescription ?? "")")
            }
        ]
        updateProgressObserver()
    }

    // Transport, end-of-item, and seek callbacks remain active without Web UI ticks.
    private(set) var backgrounded = false

    func setBackgrounded(_ value: Bool) {
        guard value != backgrounded else { return }
        backgrounded = value
        updateProgressObserver()
    }

    private func updateProgressObserver() {
        if backgrounded {
            removeProgressObserver()
            return
        }
        guard timeObserver == nil, player.currentItem != nil else { return }
        let generation = self.generation
        timeObserver = player.addPeriodicTimeObserver(forInterval: CMTime(value: 1, timescale: 2), queue: .main) { [weak self] _ in
            guard let self, !self.backgrounded, self.generation == generation, self.player.currentItem != nil else { return }
            if let progress = self.firstProgress, self.pendingSeek == nil, self.player.timeControlStatus == .playing,
               self.position > progress.actual + 0.001 {
                self.trace("first-progress", seek: progress.seek, at: self.position)
                self.firstProgress = nil
            }
            self.emit()
        }
    }

    private func playIfReady() {
        guard wantsPlayback, ready, !interrupted, pendingSeek == nil, error == nil else { return }
        do {
            try activateSession()
            player.play()
        } catch {
            fail("无法启动音频会话。\(error.localizedDescription)")
        }
    }

    private func onEnd() {
        guard track != nil else { return }
        if repeatOne {
            seek(to: 0, id: "repeat-\(sequence + 1)")
        } else if let id = queueItemId, let target = queue[id]?.next {
            selectQueueTrack(target)
        } else {
            player.pause()
            ended = true
            wantsPlayback = false
            queueEndReported = true
            emit()
        }
    }

    private func selectQueueTrack(_ id: String) {
        guard let target = queue[id]?.track else { return }
        if target.ref != nil {
            load(target, at: 0, autoplay: true, queueItemId: id, automatic: true)
        } else {
            player.pause()
            ended = true
            wantsPlayback = true
            handoff = (target.id, id, sequence + 1)
            emit()
        }
    }

    private func performSeek(_ seek: Seek) {
        guard let item = player.currentItem else { return }
        let id = generation
        let target = clampedPosition(seek.target)
        // One seek with a symmetric 20 ms tolerance. Measure actual landing on device.
        let tolerance = CMTime(value: 20, timescale: 1000)
        player.seek(to: CMTime(seconds: target, preferredTimescale: 1000),
                    toleranceBefore: tolerance, toleranceAfter: tolerance) { [weak self, weak item] finished in
            DispatchQueue.main.async { [weak self, weak item] in
                guard let self, let item, self.generation == id, self.player.currentItem === item,
                      self.pendingSeek?.serial == seek.serial else { return }
                self.pendingSeek = nil
                self.seekResult = (seek, finished ? "completed" : "cancelled")
                let actual = self.position
                self.trace(finished ? "completed" : "cancelled", seek: seek, at: actual)
                if finished { self.firstProgress = (seek, actual) }
                let end = item.duration.seconds
                if finished, self.wantsPlayback, end.isFinite, end > 0, target >= end, actual >= end - 0.001 {
                    self.emit()
                    self.onEnd()
                    return
                }
                self.playIfReady()
                self.emit()
            }
        }
    }

    private func trace(_ event: String, seek: Seek, at position: Double) {
        let elapsed = (ProcessInfo.processInfo.systemUptime - seek.receivedAt) * 1000
        NSLog("[folia-seek] native %@ track=%@ item=%ld request=%@ target=%.3f actual=%.3f elapsedMs=%.1f",
              event, track?.id ?? "-", generation, seek.id, seek.target, position, elapsed)
    }

    private func fail(_ message: String) {
        retryPosition = pendingSeek?.target ?? position
        resumeAfterInterruption = nil
        let failedSeek = pendingSeek
        discardItem()
        if let failedSeek {
            seekResult = (failedSeek, "failed")
            trace("failed", seek: failedSeek, at: failedSeek.positionBefore)
        }
        wantsPlayback = false
        ready = false
        error = message
        emit()
    }

    private func finishTransition() {
        guard transitionTask != .invalid else { return }
        MainActor.assumeIsolated { UIApplication.shared.endBackgroundTask(transitionTask) }
        transitionTask = .invalid
    }

    private func discardItem(resetPlayer: Bool = false) {
        if let pendingSeek, error == nil { trace("discarded", seek: pendingSeek, at: position) }
        pendingSeek = nil
        seekResult = nil
        firstProgress = nil
        observation = nil
        controlObservation = nil
        playerObservation = nil
        endObservers.forEach { NotificationCenter.default.removeObserver($0) }
        endObservers.removeAll()
        removeProgressObserver()
        player.pause()
        player.currentItem?.cancelPendingSeeks()
        if resetPlayer || player.status == .failed {
            rebuildPlayer()
        } else {
            player.replaceCurrentItem(with: nil)
        }
        fileAccess = nil
        finishTransition()
    }

    private func removeProgressObserver() {
        guard let timeObserver else { return }
        player.removeTimeObserver(timeObserver)
        self.timeObserver = nil
    }
}
