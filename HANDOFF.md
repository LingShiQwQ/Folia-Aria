# Folia-Aria iOS / iPadOS 开发交接

## 当前进度与交付目标

目标是给负责人一份能自行重签、同时侧载到 iPhone 和 iPad 的本地音乐播放器 IPA。Capacitor 容器、本地文件选择器、曲库索引和系统音频桥均已有实现。

**最新一轮真机包（含 Sonnet 移动样式预览）**：`device-ipa` 工作流已拆成 `device-upstream` 与 `device-sonnet` 两个 job，分支每次推送都会各跑一次 macOS 构建，分别产出工件 `Folia-device-IPA`（`Folia-unsigned.ipa`，旧布局）和 `Folia-sonnet-preview-IPA`（`Folia-sonnet-preview.ipa`，`CURRENT_PROJECT_VERSION=3`）。app id 仍是 `top.izuna.folia.ios`，预览包可覆盖安装并与旧布局对比；实施与验证记录见 `docs/handoff/sonnet-preview-round.md`，样式方案见 `docs/Sonnet移动样式试行方案.md`，待办清单见 `docs/移动端待解决问题.md`。采用与否由负责人在真机判断，不满意就换回旧布局包。注：本机 GitHub API 对 `workflow_dispatch` 返回 404，靠推送触发即可，不要等手动运行。

**旧布局包（上一版）：GitHub Actions「Build unsigned device IPA」第 5 轮，run 46669453726，源码 `6192cf8`（分支顶端），macos-15，成功。** 产物为构建工件 `Folia-device-IPA`（13,905,068 字节），解压后是 `Folia-unsigned.ipa`（14,294,351 字节），`Payload/App.app` 齐全，`App.app/SOURCE.txt` 记录源码提交 `6192cf80…` 与上游 `a82d000d…`。仓库内另存了一份副本 `dist/Folia-unsigned-6192cf8.ipa`；上一轮 run 46668164938（源码 `40f676f`）内容与它一致，副本在 `dist/Folia-unsigned-40f676f.ipa`。`dist/Folia-unsigned.ipa` 是更早的本地包（不含移动端修复，见「移动端「本地」页签为什么点不动」），不要拿它侧载。仓库是公开仓库，macOS 运行器可用，不存在计费阻塞。分支顶端每次推送都会再出一版（默认 `layout=upstream`，即旧布局），应用代码只随源码提交变化，文档提交不影响包内容，取最新一轮即可。

## 下一位开发者从这里开始

1. **拿齐工作区变更。** 基于分支 `codex/device-ipa-handoff` 顶端（当前 `6192cf8`；应用代码自 `e2cfbec` 起未变，其后的提交只改文档与构建证据），确认根目录有 `codemagic.yaml`、`scripts/build-device-ipa.sh`，并确认 `scripts/build-web.mjs` 从环境读取 `VITE_FOLIA_FIXTURE`。`device-ipa.yml` 由对分支 `codex/device-ipa-handoff` 的推送或 `workflow_dispatch` 触发（PR #1 合并时 GitHub 删过这个分支，重新推送即可再触发）。
2. **只在需要新包时再构建一次。** 有 Mac 时，从仓库根目录执行 `bash scripts/build-device-ipa.sh`（Node 24、npm、Git、含 iPhoneOS SDK 的 Xcode，以及可访问 GitHub 和 npm 的网络）；只有 Windows 时推送分支或直接手动运行 `device-ipa` 工作流。脚本另读三个环境变量：`FOLIA_IOS_LAYOUT`（`upstream` 默认，`sonnet` 出预览布局）、`FOLIA_IPA_NAME`（默认 `Folia-Aria-unsigned.ipa`）、`FOLIA_IPA_BUILD`（覆盖 `CURRENT_PROJECT_VERSION`），并把布局与 Sonnet 参照提交写进 `App.app/SOURCE.txt`。脚本自行检出固定版本的 Folia，构建 Web 资源，关闭调试台，同步 Capacitor，再以 Release、generic iOS device、关闭签名编译。若失败，保存第一个失败命令及原始错误，只修阻塞出包的问题。
3. **交付文件后结束本轮。** 成功产物为 `dist/Folia-Aria-unsigned.ipa`，内含 `Payload/App.app`，并由 `actions/upload-artifact` 以名字 `Folia-Aria-device-IPA` 上传。把实际文件或构建工件、对应源码提交、构建平台和 Xcode 版本交给负责人。负责人用现有侧载工具重签和安装，再自行手测。无需安排模拟器矩阵、截图或模型操控界面。

## 首版仍有的不确定项

- **曲库与恢复。** 原生导入、沙盒文件和索引已有实现；当前曲目、播放队列、位置在应用重启后的恢复情况尚未确认。若负责人报告丢失，从上游状态持久化与 iOS 原生引用的恢复路径排查。
- **系统音频。** `ios/App/App/FoliaAudio.swift` 与 `overlay/iosAudioBridge.ts` 已接入音频会话、锁屏指令和中断事件。听感、后台连续性、实际锁屏控制由负责人在设备上判断。
- **双端布局。** 同一应用 target 已覆盖 iPhone/iPad；负责人使用中出现的横屏或分屏问题按具体机型和窗口尺寸修复。在线音源与商店发布留待另行安排。

## 开发入口

- 上游 Web 检出为 `D:\Data\Projects\folia-web-reference`，固定提交 `a82d000d077e4731427bff895db5dc6b3c3c8c7b`。Android 参考检出为 `D:\Data\Projects\folia-android-reference`，固定提交 `698e117a8fc6cf7c2f4e926bc130c69b51c1e4a8`。
- Windows 使用 Node 24。在本仓库根目录依次运行 `npm.cmd ci` 和 `npm.cmd run web:build`，构建脚本从固定上游生成 `app/web` 并同步 iOS 工程。`FOLIA_WEB_REF` 可指定上游检出目录；本地预览使用 `npm.cmd run web:serve`。
- Capacitor 配置位于 `capacitor.config.ts`，Xcode 工程位于 `ios/App/App.xcodeproj`，共享 scheme 为 `App`。原生构建在 macOS 和 Xcode 上执行。
- 当前内置曲由调试入口装载，使用 Blob URL 供 Web 音轨播放。正式导入使用 FoliaLocal 原生引用读取音频，再生成 Blob URL。

## 歌词链路（上游 commit a82d000）

从选曲到歌词行的完整链路，iOS 原生层要等价推进的是「时钟」而不是动画：

- 入口：`index.html:344` → `src/index.tsx:30` → `src/bootstrap.tsx:147 renderApp()` → `src/App.tsx`（装配播放器）。
- 时钟是 framer-motion MotionValue，不是 React state：`src/stores/motionSignals.ts:31 currentTime`、`:34 lyricCurrentTime`。写入点：`src/App.tsx:2452` 两个 `<audio>` deck（automix）、`src/App.tsx:2485`/`:2495` `onPlay`/`onPlaying` → `currentTime.set(e.currentTarget.currentTime)`。
- 每帧循环：`src/components/app/playback/bridges/usePlaybackVisualizerBridge.ts:229 updateLoop`，`:453 requestAnimationFrame(tick)`，后台节流改 `window.setTimeout(tick, HELD_TICK_MS)`（`:462`）。Web deck 分支 `:330-338`：`time = audioElement.currentTime`，`effectiveLyricTime = time + lyricClipStartSec(audioElement) - displayOffsetMsRef.current/1000`，再 `showLine(findLatestActiveLineIndex(lyrics.lines, effectiveLyricTime))`，`:240 setCurrentLineIndex`。其它位置来源：`:303` external、`:318` HiFi(mpv)、`:340` now-playing、`:362` playercap、`:370` stage lyrics。
- 选行：`src/utils/appPlaybackHelpers.ts:21-32 findLatestActiveLineIndex(lines, time)`，从尾往前的线性扫描，边界用 `line.renderHints?.renderEndTime ?? line.endTime`，未命中返回 `-1`。Lattice 墙复用同一函数（`src/components/app/lattice/lyrics/latticeLyricTimeline.ts:22`）。
- 解析：`src/utils/lyrics/parserCore.ts:369 parseLRC`、`:424 parseYRC`、`:505 parseQRC`、`:715 parseVTT`、`:789 parseTTML`、`:809 parseEnhancedLRC`、`:924 parseKRC`、`:1125 parseAwlrc`、`:1205 parseLyricsByFormat(format,text)`、`:106 finalizeParsedLyricLines`；格式探测 `src/utils/lyrics/formatDetection.ts:17`；逐字行缺渲染时长由 `src/utils/lyrics/renderHints.ts:139`/`:165` 补全（阈值 `0.10/0.18/0.067` 在 `:134-135`）；离线解析走 Worker `src/utils/lyrics/workerClient.ts:24`；偏移写入 `src/components/app/playback/bridges/useLyricReadHead.ts:64 lyricCurrentTime.set(-(nextOffsetMs + globalLyricTimelineOffsetMs)/1000)`。
- 舞台挂载：`src/App.tsx:2877 {shouldMountVisualizer && <SceneHost .../>}`，渲染条件 `src/App.tsx:2432` + `src/components/app/presentation/playerVisualizerMount.ts:25-36`；信号 `src/components/visualizer/useVisualizerRendererModel.ts:152 currentTime: lyricCurrentTime`、`:109 currentLineIndex`；契约 `src/components/visualizer/definition.ts:61-69`；样式自发现 `src/components/visualizer/registry.tsx:15 import.meta.glob('./*/entry.tsx', {eager:true})`；宿主 `src/components/scenes/engine/SceneHost.tsx`（失败回退歌词样式 `:110`，GL context lost 重载一次 `:124`）。
- 动画驱动：classic 样式 `src/components/visualizer/classic/Visualizer.tsx:335-361` 用 framer-motion `motion.div` + transition（无自建 RAF）；Pixi 系自建 RAF（`src/components/visualizer/tempera/createTemperaPixiRuntime.ts:205`、`src/components/visualizer/lumiere/createLumierePixiRuntime.ts:142`、`src/components/visualizer/sonnet/createSonnetPixiRuntime.ts:185`、`src/components/visualizer/hanabi/createHanabiPixiRuntime.ts:146`）；Lattice 墙订阅 MotionValue 唤醒 RAF（`src/components/app/lattice/lyrics/createLatticeLyricRuntime.ts:147`）。
- 视图与导航：`src/stores/useAppViewStore.ts:17 AppView = 'home'|'player'|'lattice'`（默认 `:129 'home'`），`src/hooks/useAppNavigation.ts:335-346 navigateToPlayer` → `pushNavigationState({view:'player', hash:'#player'})`；按「播放后进入的视图」分流的是 `src/hooks/useAppNavigation.ts:392-402 navigateToPlaybackView`。
- 音源模组 Folium 直接复用同一解析：`src/mods/folium/lyricsSource.ts:5` import `parseLRC/parseLyricsByFormat`、`:241` krc 映射。

## 原生能力清单（对照安卓桥，commit 698e117a）

安卓链路：`Folia React/Vite 前端 → Capacitor Android WebView → FoliaNativeBridge JavaScript 兼容层 → FoliaNative Capacitor 插件 → Android CookieManager / OkHttp`（`ANDROID_PORT.md:7-13`）。桥在 `src/index.tsx:10`/`:58 installNativeAndroidBridge()`，实现于 `src/services/nativeAndroidBridge.ts:516-543`，插件句柄是 `window.Capacitor?.Plugins?.FoliaNative`（`:110-113`）。三种暴露面：伪造 `globalThis.chrome`（cookies → `plugin.cookiesGetAll/GetBatch/Get/Set/Remove/RemoveBatch`，`:299-335`）、覆写 `window.fetch`（主机白名单 `API_HOSTS` `:25-89` → `plugin.httpRequest`；`Set-Cookie` 是 forbidden header，镜像成 `x-folia-set-cookie` `:417-433`；超时 15s，可传 `foliaTimeoutMs`，上限 120s）、`window.postMessage` 协议 `FOLIA_API_REQUEST/RESPONSE`（`:115-117`、`:476-492`）。

下面「安卓侧对应实现」里的 `src/services/native*`、`src/hooks/useNativeMediaActions.ts`、`android/**`、`ANDROID_PORT.md` 路径都属于安卓参考仓 `D:\Data\Projects\folia-android-reference`，上游 Web 仓没有这些文件。

上游 Web 直接依赖的浏览器/桌面能力（iOS 必须补齐等价物）：

| 上游依赖 | 位置（上游 Web 仓 `D:\Data\Projects\folia-web-reference`） | iOS 等价 |
| --- | --- | --- |
| HTMLMediaElement `play()/pause()/currentTime` 写入 | `src/App.tsx:2452`、`src/components/app/playback/bridges/usePlaybackTransportController.ts:196`/`:236`、`src/App.tsx:2654` | 原生 AVPlayer 或确认可用的 WKWebView HTMLAudio + 原生 seek |
| `loadedmetadata` / `seeked` capture 监听（媒体事件不冒泡） | `src/components/app/playback/bridges/usePlaybackVisualizerBridge.ts:221-222` | 原生层给出元数据就绪与 seek 完成通知 |
| `window.AudioContext`、`createMediaElementSource` 只能调一次、`getByteFrequencyData` | `src/components/app/playback/bridges/usePlaybackAudioBridge.ts:186-187`、`:179`、同桥 `:260` | AVAudioEngine tap + 原生 FFT，或严格单源 WebAudio |
| WaveShaper 均衡、`OfflineAudioContext`、输出设备选择 | `src/services/audioEffects/effectNodes.ts:11-12`、`src/services/analysis/trackAudio.ts:155`、`src/hooks/useAudioOutputDevice.ts:44` | 原生均衡与路由 |
| `navigator.mediaSession`、`setActionHandler`、`setPositionState` | `src/hooks/useMediaSessionBridge.ts:62`、`:66/:72`、`:124` | `MPNowPlayingInfoCenter` + `MPRemoteCommandCenter`，事件回传成原生版 `mediaAction` |
| `document.fullscreenElement` / `requestFullscreen`、Electron `toggleFullscreenWindow()` | `src/App.tsx:1702-1707`、`:1693`、`src/components/app/playback/bridges/usePlaybackInteractionBridge.ts:272` | 原生全屏与方向控制 |
| `visibilitychange` / `document.hidden` 后台节流 | `src/components/app/backgroundThrottling/useBackgroundLyricHold.ts:39`、`src/components/app/lattice/lyrics/useLatticeLyricCanvas.ts:59` | AppState / 生命周期回调 |
| `requestAnimationFrame`、`OffscreenCanvas`、WebGL2 | `usePlaybackVisualizerBridge.ts:453`、`src/components/visualizer/monet/monetBackground.worker.ts:27`、`src/components/visualizer/nebbia/nebbiaGl.ts:78`、`src/components/visualizer/pixi/pixiWebGLContext.ts:58`、`src/components/visualizer/pendolo/pendoloClockworkWebGL.ts:504` | WKWebView 上实测 WebGL2/OffscreenCanvas 性能 |
| `window.showDirectoryPicker`、`navigator.storage.getDirectory` | `src/services/localMusicService.ts:287/:2135`、`src/services/localLibraryAvailability.ts:18` | 系统文件选择器 + security-scoped bookmark，回环 HTTP 喂 `<audio>` |
| IndexedDB（速记簿、主题同步） | `src/components/song-notes/musicNotesModDatabase.ts:11-24`、`src/services/sync/themeSyncRegistry.ts:21` | 接受 IDB 限制或原生持久化 |
| fetch/cookie/跨域（在线音源、缓存、prefetch、同步） | `src/services/onlineMusic/omni.ts`、`resourceCache.ts`、`externalPlayback.ts`、`playerCapProvider.ts`、`navidromeService.ts`、`sync/syncClient.ts` | 原生 URLSession + Cookie 语义 + CORS 处理 |
| Electron IPC（`stage-get-status`、`hifi:preload-next`、模组 IPC） | `electron/preload.cjs:342`、`:491`、`src/components/app/playback/useStagePlaybackController.ts:1112-1129`、`src/components/app/playback/bridges/useElectronPlaybackBridge.ts:390/:404/:540/:559`、`src/mods/ipc.ts:28-30` | 全部换成 Capacitor 插件或 WKScriptMessageHandler |
| HiFi(mpv) / external 位置来源与 WebEngine 让渡 | `usePlaybackVisualizerBridge.ts:303/:318`、`src/components/hifi/useWebEngineYield.ts:58/:66` | iOS 无 mpv，位置必须由原生播放器给 |
| `window.history` 导航 | `src/hooks/useAppNavigation.ts:338/:419` | 与原生导航协调 |

安卓侧对应实现（iOS 要复刻的行为契约）：

- 桥形态：`window.Capacitor?.Plugins?.FoliaNative`（`src/services/nativeAndroidBridge.ts:110-113`）；iOS 若不用 Capacitor 插件层，要自己复刻方法调用 + `addListener` 事件语义。
- 本地导入：前端 `src/services/localMusicService.ts:1276-1284` 安卓分支 → `src/services/nativeLocalMusic.ts:264-369 pickAndroidLocalMusic()` → 原生 `FoliaNativePlugin.java:742 pickAudioFolder()`（`ACTION_OPEN_DOCUMENT_TREE` + persistable 授权）→ `:1187-1264 completePickedAudioImport()` 复制进私有目录并起 `LocalAudioServer`，回包 `{tracks:[{id,fileName,fileSize,mimeType,url}], port, picked, copied, failures, resultCode}`，`url=http://127.0.0.1:<port>/audio/<safeName>`。前端只用 ref 存库，每次播放现拼 URL（`nativeLocalMusic.ts:159-164`，注释 221：端口每次启动都变）。
- 回环 HTTP 音频服务：`LocalAudioServer.java:130` 监听 127.0.0.1，`writeResponse:643-694` 带 `Accept-Ranges` + CORS + `Expose-Headers`（注释 36-46：WebView 播不了 `content://`，必须 Range），路由 `/audio/<id>`、`/audio/imported-*`、`/remote-audio/<token>`；平台 CDN 不下发 CORS，需带 UA/Referer（`LocalAudioServer.java:90-99`、`src/services/nativeRemoteAudio.ts:21-33`）。iOS ATS 默认拦非 https，需要 ATS 例外或 https 回环。
- 后台播放与锁屏：前端 `src/services/nativePlaybackBridge.ts:33-47 readPayload()` + 六元组去重（`:59-66`）+ 播放中每 1000ms 强推进度（`:103-108`）→ `FoliaNativePlugin.java:1298-1326 updatePlaybackState()` → `FoliaPlaybackService.java:87 MediaSession`、`:167 startForeground(31009, notification)`、`:247-266` actions 含 `ACTION_SEEK_TO`、`PARTIAL_WAKE_LOCK`+WifiLock（`:96-108`、`:397-414`）。控制事件回传：`emitMediaAction()` → Capacitor 事件 → `nativePlaybackBridge.ts:92-97 window.dispatchEvent(new CustomEvent('folia-native-media-action',{detail:{action}}))` → `src/hooks/useNativeMediaActions.ts:13-22` 调 App 播放控制。iOS 对应 `MPNowPlayingInfoCenter`/`MPRemoteCommandCenter` + 后台音频会话。
- 音源桥：伪主机 `https://folia-bridge.invalid/<platform>` + fetch shim 翻成原生请求（`ANDROID_PORT.md:1042-1067`），iOS 必须能拦这个 host。
- 第三方脚本沙箱（洛雪）：1×1 隐藏 WebView + 回环服务 + 出口白名单 + 限流（`FoliaLxSandboxPlugin.java`、`LxSandboxServer.java`、`LxEgress.java`、`LxLimits.java`）。
- 登录回环：Spotify OAuth/PKCE `127.0.0.1:5588/login`（`SpotifyAuth.java:281-289`）、YTM 登录页回传 cookie+UA（`MainActivity.java:169-178`）。
- WebView 等价设置：免手势播放（`mediaTypesRequiringUserActionForPlayback`）、混合内容放行（`capacitor.config.json:8`）、升级后清 WebView 缓存但保留 cookie/localStorage/IndexedDB（`MainActivity.java:71-72,114-145`）。
- 能力降级与不一致：MediaStore 全设备扫描（`FoliaNativePlugin.java:1343-1398`）iOS 没有等价公开 API，只能文件选择 + bookmark；`copyLocalAudio`、`requestAllFilesAccess` 只在 TS 契约里（`src/services/nativeLocalMusic.ts:62,67`），该 commit 的 Java 没有实现，别当成已有能力；Widevine → FairPlay；Vulkan 舞台（`ANDROID_PORT.md:573-998`）→ Metal。
- 版本约定：AGENTS.md 要求「一版只改一个变量」；安卓现在是 `package.json:11` = `0.8.2-android.522`，而 `ANDROID_PORT.md:1318-1320` 仍写 `0.8.0-android.502`（文档落后代码）。iOS 需自定 marketingVersion/buildNumber。

## 本地导入与曲库进展（模型记录，2026-12-01）

代码已落地的部分：

- 原生插件 `ios/App/App/FoliaLocal.swift`（JS 侧名字 `FoliaLocal`）：`pickAudio` 用 `UIDocumentPickerViewController(forOpeningContentTypes: [.audio, .lrc], asCopy: true)` + `allowsMultipleSelection`，取消返回 `{cancelled:true,picked:0,copied:0,tracks:[],failures:[]}`；`readFile`（base64）、`listLibrary`、`importFixture`、`removeTrack`。音频连同同名 `.lrc` 复制进 `Documents/FoliaLibrary`，曲目 ID 是 UUID，回包 `{id,fileName,ref,fileSize,mimeType,title,addedAt,duration,lyricRef}`，时长取自 `AVURLAsset`；`ref` 只留 `lastPathComponent`。注册点在 `ios/App/App/FoliaBridgeViewController.swift` 的 `capacitorDidLoad()`（Capacitor 9 不会自动注册 app 内 Swift 插件），工程条目由 `scripts/ios-add-native.mjs` 写入 `ios/App/App.xcodeproj/project.pbxproj`。
- Web 分支：`overlay/iosLocalMusic.ts` 加上 `scripts/build-web.mjs` 的 `2b/6 写入 iOS 原生分支补丁`，给 `src/types.ts` 的 `LocalSong` 加 `nativeAudioRef`/`nativeLyricRef`，并把 `src/services/localMusicService.ts` 的 `importFolder`、`getAudioFromLocalSong`、`getFileFromLocalSong`、`getLocalSongArrayBuffer`、`deleteLocalSong`、`deleteSongsByIds`、`querySavedHandlePermission`、`probeLocalRootAccess`、`resyncFolder`、`reauthorizeLocalRoot` 接原生分支；入库沿用上游 `putLocalSongs`（IndexedDB），可播放资源由原生字节拼成 Blob URL。
- 已知取舍：字节走 JSON 桥的 base64，JS 侧内存约 1.3× 文件大小，还没有回环 HTTP + `Range`。将来换成原生 scheme 或回环服务时只需改 `nativeAudioUrlForRef`（安卓侧 `LocalAudioServer.java:643-694` 是参照实现，iOS ATS 需例外）。

移动端「本地」页签为什么点不动（2026-12-01 定位，修复在提交 `e2cfbec`）：

- 页面链路：`src/library/core/home/homeSources.ts:130` 的 `resolveHomeTabs` 只要 `visibility.local`（默认开，`src/stores/useHomeLayoutSettingsStore.ts:77`）就输出「本地」页签，但会把 `resolveLocalUnavailableReason(localAvailability)` 写成 `disabledReason`；`src/library/suites/grid/home/Grid3DHomeTabs.tsx:44` 对 `target === null` 的页签渲染 `disabled` + `opacity-35`。上游 `src/services/localLibraryAvailability.ts` 只承认 electron、安全上下文与 File System Access API（`showDirectoryPicker` + `navigator.storage.getDirectory`），WKWebView 三者皆无，于是 iOS 上该页签永远禁用，点它没反应，「导入文件夹」也只提示不支持导入（`src/library/core/home/libraryHomeActions.service.ts:76-95`）。
- 修复两层，都在 `scripts/build-web.mjs` 步骤 2b 无条件注入，与 fixture 开关无关：一是把可用性判定第一个分支改成识别原生插件（`window.Capacitor?.Plugins?.FoliaLocal?.pickAudio` 存在即 `{supported:true}`，electron 分支保留在后），二是把移动端资料库首页换成 `IosMusic` 触屏曲库（启用条件 `VITE_FOLIA_FIXTURE !== '1' && Capacitor.getPlatform() === 'ios'`）。所以真机包里不再需要点「本地」：首页直接是曲库加「导入」按钮走系统文件选择器；要看上游原版页签（此时「本地」已解禁）点「完整界面」，返回点「返回曲库」。
- 原生插件会出现在 JS 侧，因为 Capacitor 的 iOS 运行时按注册插件生成 `window.Capacitor.Plugins.<jsName>.<method>`；`npx cap sync ios` 的插件发现列表不含 app 内 Swift 插件（只列出 `@capacitor/core` 这类），那个 0 不代表注册失败。`ios/App/App/App.swift` 用 `WindowGroup { CapacitorView() }`，`ios/App/App/CapacitorView.swift:5` 返回 `FoliaBridgeViewController()`，因此 `capacitorDidLoad()` 的注册一定会执行。
- Windows 侧已验证补丁链：`$env:VITE_FOLIA_FIXTURE='0'; node scripts/build-web.mjs --no-sync` → 类型检查 0 错误，`app/web`（1904 文件，28.7 MB）里 `assets/localLibraryAvailability-C053BUzI.js` 含原生判定分支，`assets/bootstrap-D2_cQ7o-.js` 含触屏曲库与「返回曲库」，`index.html` 含 `viewport-fit=cover`。此前交付的 `dist/Folia-unsigned.ipa`（打包于 20:11，早于 20:39 的该提交）内嵌的还是未打补丁的 `localLibraryAvailability-DQbm3_St.js`，这就是手机上进不去「本地」的直接原因。**重新打包已于 2026-12-01 由 GitHub Actions 完成**（脚本会自行以 `VITE_FOLIA_FIXTURE=0` 重建前端），核对如下：

- run 46668164938（源码 `40f676f`，`macos-15`，3 分 18 秒成功）的工件 `Folia-device-IPA` 解包后，`Payload/App.app/public/index.html` 含 `viewport-fit=cover`；`assets/localLibraryAvailability-C053BUzI.js` 含 `FoliaLocal` 与 `pickAudio`（与 Windows 重建产物同哈希，说明补丁确实注入）；`assets/bootstrap-BiUT4JKX.js` 含 `ios-music`、「返回曲库」、「完整界面」与 `getPlatform`；全包无 `m2-sync` 与 `folia-ios-harness`，即真机模式确实关掉了调试台内置曲。
- `Payload/App.app/App` 二进制含 `FoliaLocalPlugin`、`pickAudio`、`UIDocumentPicker`、`FoliaAudioPlugin`、`capacitorDidLoad`、`FoliaLibrary` 符号；`Info.plist` 含 `UIBackgroundModes`，无 `UIFileSharingEnabled`/`LSSupportsOpeningDocumentsInPlace`。
- 本地副本：`dist/Folia-unsigned-6192cf8.ipa`（分支顶端，14,294,351 字节）与 `dist/Folia-unsigned-40f676f.ipa`（14,294,354 字节），两者应用内容一致。工件 zip 需登录 GitHub 下载：https://github.com/LingShiQwQ/Folia-iOS/actions/runs/46669453726 （第 5 轮）· https://github.com/LingShiQwQ/Folia-iOS/actions/runs/46668164938 （第 4 轮）
