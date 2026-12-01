import AVFoundation
import Capacitor
import Foundation
import MediaPlayer
import UIKit

/// 把 Web 播放接到 iOS 系统音频层：后台音频会话、锁屏/控制中心信息、遥控器命令、中断恢复。
///
/// 设计约束（与交接文档一致）：
/// - `<audio>` 仍是唯一的时钟与发声源，原生层只做会话与系统信息，不复制一份播放器。
/// - 上游 `useMediaSessionBridge` 用的是浏览器 Media Session API，WKWebView 是否把它接到
///   `MPRemoteCommandCenter` 尚无实测结论，因此这里自己写一份锁屏信息并直接注册遥控命令；
///   页面通过 `folia-remote-command` 事件收到命令后驱动 `<audio>`。
/// - 真机锁屏/控制中心的交互由项目负责人手动验收；自动化只验证「命令能送到页面」这条链路
///   （`simulateCommand` 走的是和真实命令同一个分发函数）。
@objc(FoliaAudioPlugin)
public class FoliaAudioPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "FoliaAudioPlugin"
    public let jsName = "FoliaAudio"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "update", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "simulateCommand", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "trace", returnType: CAPPluginReturnPromise)
    ]

    /// 事件名：页面用 `FoliaAudio.addListener('folia-remote-command', …)` 接收遥控命令。
    static let commandEvent = "folia-remote-command"
    /// 事件名：音频会话被电话/闹钟打断或恢复。
    static let interruptionEvent = "folia-audio-interruption"

    private var commandsInstalled = false
    private var interruptionObserver: NSObjectProtocol?
    private var routeChangeObserver: NSObjectProtocol?
    /// `AVAudioSession` 不公开 `isActive`，自己记一份激活状态。
    private var sessionActive = false
    private var lastInterruption = "none"
    private var lastNowPlaying: [String: Any] = [:]
    private var startedAt = Date()

    /// 打开 `.playback` 会话并注册遥控命令。Info.plist 里必须有 `UIBackgroundModes: audio`，
    /// 否则锁屏后 `<audio>` 会被系统停掉。
    @objc func start(_ call: CAPPluginCall) {
        let session = AVAudioSession.sharedInstance()
        do {
            try session.setCategory(.playback, mode: .default, options: [])
            try session.setActive(true, options: [])
        } catch {
            call.reject("音频会话设置失败: \(error.localizedDescription)")
            return
        }
        installCommands()
        installObservers()
        sessionActive = true
        startedAt = Date()
        call.resolve(statusPayload())
    }

    /// 页面每次播放状态变化（起播、暂停、拖动、换曲）都推一次锁屏信息。
    @objc func update(_ call: CAPPluginCall) {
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
        // 封面在容器里取不到（`/__folia_cover/` 在包内不渲染），先留空，属于已知限制。
        if let artworkBase64 = call.getString("artworkBase64"),
           let data = Data(base64Encoded: artworkBase64),
           let image = UIImage(data: data) {
            info[MPMediaItemPropertyArtwork] = MPMediaItemArtwork(boundsSize: image.size) { _ in image }
        }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
        lastNowPlaying = info
        call.resolve(["ok": true, "title": title, "elapsed": elapsed, "rate": rate])
    }

    /// 停止时清掉锁屏信息并把会话交还给其它 app。
    @objc func stop(_ call: CAPPluginCall) {
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
        lastNowPlaying = [:]
        do {
            try AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        } catch {
            call.resolve(["ok": false, "error": error.localizedDescription])
            return
        }
        sessionActive = false
        call.resolve(statusPayload())
    }

    /// 冒烟与 XCUITest 读这个来判断链路是否通。
    @objc func status(_ call: CAPPluginCall) {
        call.resolve(statusPayload())
    }

    /// 自动化没法在模拟器里点控制中心的媒体面板，用同一个分发函数模拟一次遥控命令。
    @objc func simulateCommand(_ call: CAPPluginCall) {
        guard let name = call.getString("command") else {
            call.reject("缺少 command")
            return
        }
        let position = call.getDouble("position")
        dispatch(name, position)
        call.resolve(["sent": true, "command": name, "delivered": commandsInstalled])
    }

    /// 跳转计时（松手→提交→定位→恢复播放）的读数出口。侧载真机没有调试台，
    /// 只能把每环节的时间打进系统日志，负责人在 Console.app 里过滤 `[folia-seek]` 就能看。
    @objc func trace(_ call: CAPPluginCall) {
        let line = call.getString("line") ?? ""
        NSLog("[folia-seek] %@", line)
        call.resolve(["ok": true])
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
        center.skipForwardCommand.isEnabled = true
        center.skipForwardCommand.preferredIntervals = [15]
        center.skipForwardCommand.addTarget { [weak self] _ in
            self?.dispatch("skipForward", nil)
            return .success
        }
        center.skipBackwardCommand.isEnabled = true
        center.skipBackwardCommand.preferredIntervals = [15]
        center.skipBackwardCommand.addTarget { [weak self] _ in
            self?.dispatch("skipBackward", nil)
            return .success
        }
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
                let rawType = (notice.userInfo?[AVAudioSessionInterruptionTypeKey] as? NSNumber)?.intValue ?? 0
                switch rawType {
                case 1: // AVAudioSessionInterruptionTypeBegan
                    self.sessionActive = false
                    self.lastInterruption = "began"
                    self.notifyListeners(FoliaAudioPlugin.interruptionEvent, data: ["type": "began"])
                case 2: // AVAudioSessionInterruptionTypeEnded
                    let rawOptions = (notice.userInfo?[AVAudioSessionInterruptionOptionKey] as? NSNumber)?.intValue ?? 0
                    let shouldResume = (rawOptions & 1) != 0 // AVAudioSessionInterruptionOptionShouldResume
                    self.lastInterruption = shouldResume ? "ended-should-resume" : "ended"
                    self.notifyListeners(FoliaAudioPlugin.interruptionEvent, data: ["type": "ended", "shouldResume": shouldResume])
                default:
                    self.lastInterruption = "unknown"
                }
            }
        }
        if routeChangeObserver == nil {
            routeChangeObserver = NotificationCenter.default.addObserver(
                forName: AVAudioSession.routeChangeNotification,
                object: AVAudioSession.sharedInstance(),
                queue: .main
            ) { [weak self] _ in
                guard let self = self else { return }
                self.notifyListeners(FoliaAudioPlugin.interruptionEvent, data: ["type": "route-change"])
            }
        }
    }

    private func dispatch(_ name: String, _ position: Double?) {
        var data: [String: Any] = ["command": name]
        if let position = position {
            data["position"] = position
        }
        notifyListeners(FoliaAudioPlugin.commandEvent, data: data)
    }
}
