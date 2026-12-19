import AVFoundation
import Capacitor
import Foundation
import ImageIO
import MediaPlayer
import UIKit

/// Hosts local AVPlayer playback and the shared iOS audio session. Web tracks
/// continue to publish their Now Playing metadata and receive remote commands.
@objc(FoliaAudioPlugin)
public class FoliaAudioPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "FoliaAudioPlugin"
    public let jsName = "FoliaAudio"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "update", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "loadTrack", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "play", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pause", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "seek", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setQueue", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setVolume", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getSnapshot", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "simulateCommand", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "trace", returnType: CAPPluginReturnPromise)
    ]

    /// 事件名：页面用 `FoliaAudio.addListener('folia-remote-command', …)` 接收遥控命令。
    static let commandEvent = "folia-remote-command"
    /// 事件名：音频会话被电话/闹钟打断或恢复。
    static let interruptionEvent = "folia-audio-interruption"
    static let snapshotEvent = "folia-audio-snapshot"

    private var commandsInstalled = false
    private var interruptionObserver: NSObjectProtocol?
    private var routeChangeObserver: NSObjectProtocol?
    /// `AVAudioSession` 不公开 `isActive`，自己记一份激活状态。
    private var sessionActive = false
    private var lastInterruption = "none"
    private var lastNowPlaying: [String: Any] = [:]
    private var artworkURL: URL?
    private var artworkTask: Task<Void, Never>?
    private var artwork: MPMediaItemArtwork?
    private var startedAt = Date()
    private var lifecycleObservers: [NSObjectProtocol] = []
    private var nativeProgress = FoliaNowPlayingProgress()
    var writeNativeNowPlaying: ([String: Any]) -> Void = { MPNowPlayingInfoCenter.default().nowPlayingInfo = $0 }
    private lazy var native = FoliaNativePlayback(openAudio: FoliaLibraryStore.openAudio(ref:), activateSession: { [weak self] in
        if let self { try self.activateSession() }
    }, didChange: { [weak self] snapshot in
        self?.publish(snapshot)
    })

    deinit {
        artworkTask?.cancel()
        let center = NotificationCenter.default
        if let interruptionObserver { center.removeObserver(interruptionObserver) }
        if let routeChangeObserver { center.removeObserver(routeChangeObserver) }
        lifecycleObservers.forEach { center.removeObserver($0) }
    }

    private func activateSession() throws {
        let session = AVAudioSession.sharedInstance()
        // A cached successful activation does not guarantee iOS still grants output.
        let configure = !sessionActive || session.category != .playback || session.mode != .default
        sessionActive = false
        if configure { try session.setCategory(.playback, mode: .default, options: []) }
        try session.setActive(true, options: [])
        sessionActive = true
        if configure { startedAt = Date() }
    }

    /// 打开 `.playback` 会话并注册遥控命令。Info.plist 里必须有 `UIBackgroundModes: audio`，
    /// 否则锁屏后 `<audio>` 会被系统停掉。
    @objc func start(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            do {
                try self.activateSession()
                self.installCommands()
                self.installObservers()
                call.resolve(self.statusPayload())
            } catch {
                call.reject("音频会话设置失败: \(error.localizedDescription)")
            }
        }
    }

    /// 页面每次播放状态变化（起播、暂停、拖动、换曲）都推一次锁屏信息。
    @objc func update(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.updateWebMetadata(call)
        }
    }

    private func updateWebMetadata(_ call: CAPPluginCall) {
        guard native.track == nil else {
            call.resolve(["ok": true])
            return
        }
        let title = call.getString("title") ?? ""
        let artist = call.getString("artist") ?? ""
        let album = call.getString("album") ?? ""
        let duration = call.getDouble("duration") ?? 0
        let elapsed = call.getDouble("elapsed") ?? 0
        let rate = call.getDouble("rate") ?? 0

        var info: [String: Any] = [
            MPMediaItemPropertyTitle: title,
            MPMediaItemPropertyArtist: artist,
            MPMediaItemPropertyAlbumTitle: album,
            MPMediaItemPropertyPlaybackDuration: duration,
            MPNowPlayingInfoPropertyElapsedPlaybackTime: elapsed,
            MPNowPlayingInfoPropertyPlaybackRate: rate,
            MPNowPlayingInfoPropertyDefaultPlaybackRate: 1
        ]
        refreshArtwork(call.getString("artworkUrl").flatMap { URL(string: $0) })
        info[MPMediaItemPropertyArtwork] = artwork
        if let artworkBase64 = call.getString("artworkBase64"),
           let data = Data(base64Encoded: artworkBase64),
           let image = UIImage(data: data) {
            info[MPMediaItemPropertyArtwork] = MPMediaItemArtwork(boundsSize: image.size) { _ in image }
        }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
        lastNowPlaying = info
        call.resolve(["ok": true, "title": title, "elapsed": elapsed, "rate": rate])
    }

    @objc func loadTrack(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let options = call.options as? [String: Any],
                  let track = FoliaPlaybackTrack(options), track.ref?.isEmpty == false else {
                call.reject("缺少曲目或文件引用")
                return
            }
            if let expected = call.getInt("adoptGeneration") {
                // A background advance may overtake the page while it prepares lyrics.
                // Adoption only acknowledges the exact item already sounding.
                guard self.native.generation == expected, self.native.track?.id == track.id,
                      self.native.track?.ref == track.ref,
                      self.native.queueItemId == nil || self.native.queueItemId == call.getString("queueItemId") else {
                    call.reject("播放项已切换")
                    return
                }
            } else {
                self.installCommands()
                self.installObservers()
                self.native.load(track, at: call.getDouble("position") ?? 0,
                                 autoplay: call.getBool("autoplay") ?? false, queueItemId: call.getString("queueItemId"))
            }
            call.resolve(self.native.snapshot())
        }
    }

    @objc func play(_ call: CAPPluginCall) {
        nativeCommand(call) { $0.play() }
    }

    @objc func pause(_ call: CAPPluginCall) {
        nativeCommand(call) { $0.pause() }
    }

    @objc func seek(_ call: CAPPluginCall) {
        guard let seconds = call.getDouble("seconds"), seconds.isFinite, let id = call.getString("requestId") else {
            call.reject("无效的跳转请求")
            return
        }
        nativeCommand(call) { $0.seek(to: seconds, id: id) }
    }

    @objc func setQueue(_ call: CAPPluginCall) {
        nativeCommand(call) { playback in
            playback.setQueue(call.getArray("tracks", JSObject.self) ?? [], repeatOne: call.getBool("repeatOne") ?? false)
        }
    }

    @objc func setVolume(_ call: CAPPluginCall) {
        nativeCommand(call) { playback in
            playback.setVolume(call.getDouble("volume") ?? 1, muted: call.getBool("muted") ?? false)
        }
    }

    @objc func getSnapshot(_ call: CAPPluginCall) {
        nativeCommand(call) { _ in }
    }

    private func nativeCommand(_ call: CAPPluginCall, perform: @escaping (FoliaNativePlayback) -> Void) {
        DispatchQueue.main.async {
            if let expected = call.getInt("generation"), expected != self.native.generation {
                call.resolve(self.native.snapshot())
                return
            }
            perform(self.native)
            call.resolve(self.native.snapshot())
        }
    }

    /// Stop the original-file player and yield the session if no Web track is taking over.
    @objc func stop(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.native.stop()
            self.clearNowPlaying()
            if self.sessionActive, call.getBool("keepSession") != true {
                do {
                    try AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
                    self.sessionActive = false
                } catch {
                    call.reject("无法释放音频会话。\(error.localizedDescription)")
                    return
                }
            }
            call.resolve(self.statusPayload())
        }
    }

    /// 冒烟与 XCUITest 读这个来判断链路是否通。
    @objc func status(_ call: CAPPluginCall) {
        DispatchQueue.main.async { call.resolve(self.statusPayload()) }
    }

    /// 自动化没法在模拟器里点控制中心的媒体面板，用同一个分发函数模拟一次遥控命令。
    @objc func simulateCommand(_ call: CAPPluginCall) {
        guard let name = call.getString("command") else {
            call.reject("缺少 command")
            return
        }
        let position = call.getDouble("position")
        DispatchQueue.main.async {
            self.handleRemote(name, position)
            call.resolve(["sent": true, "command": name, "delivered": self.commandsInstalled])
        }
    }

    /// 跳转计时（松手→提交→定位→恢复播放）的读数出口。侧载真机没有调试台，
    /// 只能把每环节的时间打进系统日志，负责人在 Console.app 里过滤 `[folia-seek]` 就能看。
    @objc func trace(_ call: CAPPluginCall) {
        let line = call.getString("line") ?? ""
        NSLog("[folia-seek] %@", line)
        call.resolve(["ok": true])
    }

    private func clearNowPlaying() {
        refreshArtwork(nil)
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
        lastNowPlaying = [:]
    }

    private func refreshArtwork(_ url: URL?) {
        guard url != artworkURL else { return }
        artworkTask?.cancel()
        artworkURL = url
        artwork = nil
        guard let url else { return }
        artworkTask = Task.detached(priority: .utility) { [weak self] in
            do {
                let file: URL
                var temporaryFile: URL?
                defer { if let temporaryFile { try? FileManager.default.removeItem(at: temporaryFile) } }
                if url.scheme == "folia-cover", url.host == "asset",
                   let id = String(url.path.dropFirst()).removingPercentEncoding,
                   let digest = FoliaCoverStore.digest(id), let asset = try FoliaCoverStore.asset(digest) {
                    file = asset.url
                } else if url.scheme?.lowercased() == "https" {
                    let (download, response) = try await URLSession.shared.download(from: url)
                    temporaryFile = download
                    guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else { return }
                    file = download
                } else { return }
                try Task.checkCancellation()
                let options: [CFString: Any] = [
                    kCGImageSourceCreateThumbnailFromImageAlways: true,
                    kCGImageSourceCreateThumbnailWithTransform: true,
                    kCGImageSourceThumbnailMaxPixelSize: 600
                ]
                guard let source = CGImageSourceCreateWithURL(file as CFURL, nil),
                      let thumbnail = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return }
                await MainActor.run {
                    guard let self, !Task.isCancelled, self.artworkURL == url else { return }
                    let image = UIImage(cgImage: thumbnail)
                    self.artwork = MPMediaItemArtwork(boundsSize: image.size) { _ in image }
                    if self.native.track != nil {
                        self.publish(self.native.snapshot(), artworkChanged: true)
                    }
                    // Web playback includes the image in its next progress update.
                }
            } catch { return }
        }
    }

    private func publish(_ snapshot: [String: Any], artworkChanged: Bool = false) {
        let now = ProcessInfo.processInfo.systemUptime
        if let track = native.track {
            let metadataChanged = artworkChanged || artworkURL != track.artworkURL
                || lastNowPlaying[MPMediaItemPropertyTitle] as? String != track.title
                || lastNowPlaying[MPMediaItemPropertyArtist] as? String != track.artist
                || lastNowPlaying[MPMediaItemPropertyAlbumTitle] as? String != track.album
            refreshArtwork(track.artworkURL)
            if let progress = nativeProgress.update(snapshot, at: now, metadataChanged: metadataChanged) {
                lastNowPlaying = [
                    MPMediaItemPropertyTitle: track.title,
                    MPMediaItemPropertyArtist: track.artist,
                    MPMediaItemPropertyAlbumTitle: track.album,
                    MPMediaItemPropertyPlaybackDuration: snapshot["duration"] as? Double ?? 0,
                    MPNowPlayingInfoPropertyElapsedPlaybackTime: progress.elapsed,
                    MPNowPlayingInfoPropertyPlaybackRate: progress.rate,
                    MPNowPlayingInfoPropertyDefaultPlaybackRate: 1
                ]
                lastNowPlaying[MPMediaItemPropertyArtwork] = artwork
                writeNativeNowPlaying(lastNowPlaying)
                if progress.seekChanged, let seek = snapshot["seek"] as? [String: Any], let request = seek["id"] as? String {
                    NSLog("[folia-seek] now-playing track=%@ item=%ld request=%@ phase=%@ sequence=%ld elapsed=%.3f rate=%.3f uptime=%.3f",
                          track.id, native.generation, request, seek["phase"] as? String ?? "-",
                          snapshot["sequence"] as? Int ?? -1, progress.elapsed, progress.rate, now)
                }
            }
        }
        // AVPlayer and Now Playing own background playback. The page pulls a
        // fresh snapshot on resume, including any intervening queue changes.
        if !native.backgrounded {
            notifyListeners(Self.snapshotEvent, data: snapshot)
        }
    }

    private func statusPayload() -> [String: Any] {
        let session = AVAudioSession.sharedInstance()
        // 系统返回的是 `AVAudioSessionCategoryPlayback` 这种常量名，读数里统一成短词，
        // 便于调试台与测试断言对齐；原始值另存一份方便排查。
        let rawCategory = session.category.rawValue
        var payload: [String: Any] = [
            "category": rawCategory.contains("Playback") ? "playback" : rawCategory,
            "categoryRaw": rawCategory,
            "active": sessionActive,
            "sampleRate": session.sampleRate,
            "commandsInstalled": commandsInstalled,
            "interrupted": lastInterruption,
            "startedAt": startedAt.timeIntervalSince1970,
            "backgroundMode": Bundle.main.object(forInfoDictionaryKey: "UIBackgroundModes") as? [String] ?? []
        ]
        if let title = lastNowPlaying[MPMediaItemPropertyTitle] as? String {
            payload["nowPlayingTitle"] = title
            payload["nowPlayingElapsed"] = lastNowPlaying[MPNowPlayingInfoPropertyElapsedPlaybackTime] as? Double ?? 0
            payload["nowPlayingRate"] = lastNowPlaying[MPNowPlayingInfoPropertyPlaybackRate] as? Double ?? 0
        }
        return payload
    }

    private func installCommands() {
        guard !commandsInstalled else { return }
        let center = MPRemoteCommandCenter.shared()
        center.playCommand.isEnabled = true
        center.playCommand.addTarget { [weak self] _ in
            self?.dispatch("play", nil)
            return .success
        }
        center.pauseCommand.isEnabled = true
        center.pauseCommand.addTarget { [weak self] _ in
            self?.dispatch("pause", nil)
            return .success
        }
        center.togglePlayPauseCommand.isEnabled = true
        center.togglePlayPauseCommand.addTarget { [weak self] _ in
            self?.dispatch("toggle", nil)
            return .success
        }
        center.nextTrackCommand.isEnabled = true
        center.nextTrackCommand.addTarget { [weak self] _ in
            self?.dispatch("next", nil)
            return .success
        }
        center.previousTrackCommand.isEnabled = true
        center.previousTrackCommand.addTarget { [weak self] _ in
            self?.dispatch("prev", nil)
            return .success
        }
        center.changePlaybackPositionCommand.isEnabled = true
        center.changePlaybackPositionCommand.addTarget { [weak self] event in
            let position = (event as? MPChangePlaybackPositionCommandEvent)?.positionTime ?? 0
            self?.dispatch("seek", position)
            return .success
        }
        center.skipForwardCommand.isEnabled = false
        center.skipBackwardCommand.isEnabled = false
        commandsInstalled = true
    }

    private func installObservers() {
        if interruptionObserver == nil {
            interruptionObserver = NotificationCenter.default.addObserver(
                forName: AVAudioSession.interruptionNotification,
                object: AVAudioSession.sharedInstance(),
                queue: .main
            ) { [weak self] notice in
                guard let self = self else { return }
                guard let raw = (notice.userInfo?[AVAudioSessionInterruptionTypeKey] as? NSNumber)?.uintValue,
                      let type = AVAudioSession.InterruptionType(rawValue: raw) else { return }
                let handled = self.native.track != nil
                switch type {
                case .began:
                    self.sessionActive = false
                    self.lastInterruption = "began"
                    self.native.setInterrupted(true)
                    self.notifyListeners(FoliaAudioPlugin.interruptionEvent, data: ["type": "began", "handledNative": handled])
                case .ended:
                    let rawOptions = (notice.userInfo?[AVAudioSessionInterruptionOptionKey] as? NSNumber)?.uintValue ?? 0
                    let shouldResume = AVAudioSession.InterruptionOptions(rawValue: rawOptions).contains(.shouldResume)
                    self.lastInterruption = shouldResume ? "ended-should-resume" : "ended"
                    self.native.setInterrupted(false, shouldResume: shouldResume)
                    self.notifyListeners(FoliaAudioPlugin.interruptionEvent, data: [
                        "type": "ended", "shouldResume": shouldResume, "handledNative": handled
                    ])
                @unknown default:
                    self.lastInterruption = "unknown"
                }
            }
        }
        if routeChangeObserver == nil {
            routeChangeObserver = NotificationCenter.default.addObserver(
                forName: AVAudioSession.routeChangeNotification,
                object: AVAudioSession.sharedInstance(),
                queue: .main
            ) { [weak self] notice in
                guard let self = self else { return }
                if self.native.track != nil {
                    let reason = (notice.userInfo?[AVAudioSessionRouteChangeReasonKey] as? NSNumber)?.uintValue
                    if reason == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue {
                        self.native.pause()
                    } else {
                        self.publish(self.native.snapshot())
                    }
                }
                self.notifyListeners(FoliaAudioPlugin.interruptionEvent, data: ["type": "route-change"])
            }
        }
        if lifecycleObservers.isEmpty {
            native.setBackgrounded(MainActor.assumeIsolated { UIApplication.shared.applicationState == .background })
            lifecycleObservers = [UIApplication.didBecomeActiveNotification, UIApplication.didEnterBackgroundNotification].map { name in
                NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                    guard let self else { return }
                    self.native.setBackgrounded(name == UIApplication.didEnterBackgroundNotification)
                    guard self.native.track != nil else { return }
                    self.publish(self.native.snapshot())
                }
            }
            lifecycleObservers.append(NotificationCenter.default.addObserver(
                forName: AVAudioSession.mediaServicesWereResetNotification, object: nil, queue: .main
            ) { [weak self] _ in
                guard let self else { return }
                self.sessionActive = false
                self.lastInterruption = "media-services-reset"
                self.native.mediaServicesWereReset()
            })
        }
    }

    private func dispatch(_ name: String, _ position: Double?) {
        DispatchQueue.main.async { [weak self] in self?.handleRemote(name, position) }
    }

    private func handleRemote(_ name: String, _ position: Double?) {
        let handled = native.track != nil
        if handled {
            switch name {
            case "play": native.play()
            case "pause": native.pause()
            case "toggle", "togglePlayPause":
                if native.wantsPlayback { native.pause() } else { native.play() }
            case "seek": if let position { native.remotelySeek(position) }
            case "skipForward": native.skip(by: 15)
            case "skipBackward": native.skip(by: -15)
            case "next": native.step(next: true)
            case "prev", "previous": native.step(next: false)
            default: break
            }
        }
        if handled && native.backgrounded { return }
        var data: [String: Any] = ["command": name, "handledNative": handled]
        if let position = position {
            data["position"] = position
        }
        notifyListeners(FoliaAudioPlugin.commandEvent, data: data)
    }
}
