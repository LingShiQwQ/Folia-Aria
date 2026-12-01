# Folia iOS / iPadOS 开发交接

## 当前进度

Capacitor iOS 工程已建立，包内 Web 舞台和内置音频已在 iPhone、iPad 模拟器运行。本地导入与曲库已在两台模拟器通过自动化验收（见「本地导入与曲库进展」），下一步做系统音频。项目完成后，由项目负责人统一手动测试控件交互和实际使用体验。开发期间模型负责功能实现、构建和必要的代码级检查。

## 接下来做什么

1. **本地导入与曲库。** 下一项从资料库的「导入」入口接入 Apple 系统文件选择器，处理选取和取消。将音频及配套歌词复制到应用沙盒，用稳定的曲目 ID 和相对路径保存索引；让导入曲目沿用上游播放时钟和歌词舞台。随后接入队列、当前曲目和播放位置的持久化与恢复。
2. **系统音频。** 配置后台音频会话，接入锁屏曲目信息与媒体控制，并处理系统音频中断及恢复。锁屏和前台的播放状态共用同一数据来源。
3. **首版交付。** 完成 iPhone 竖屏和 iPad 横屏、分屏适配，整理可安装构建、安装方式和已知限制，交给负责人。在线音源扩展留到本地播放首版之后。

## 开发入口

- 上游 Web 检出为 `D:\Data\Projects\folia-web-reference`，固定提交 `a82d000d077e4731427bff895db5dc6b3c3c8c7b`。Android 参考检出为 `D:\Data\Projects\folia-android-reference`，固定提交 `698e117a8fc6cf7c2f4e926bc130c69b51c1e4a8`。
- Windows 使用 Node 24。在本仓库根目录依次运行 `npm.cmd ci` 和 `npm.cmd run web:build`，构建脚本从固定上游生成 `app/web` 并同步 iOS 工程。`FOLIA_WEB_REF` 可指定上游检出目录；本地预览使用 `npm.cmd run web:serve`。
- Capacitor 配置位于 `capacitor.config.ts`，Xcode 工程位于 `ios/App/App.xcodeproj`，共享 scheme 为 `App`。原生构建在 macOS 和 Xcode 上执行。
- 当前内置曲由调试入口装载，使用 Blob URL 供 Web 音轨播放。正式导入需要从曲库记录解析可播放资源；调试入口可用于参考。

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

脚本断言（Windows，容器形态产物 `app/web`，URL `?debug=1&mocknative=1`，用同名 mock 插件顶替 `FoliaLocal`）：

- `导入 结果: 去重 曲库里已有 m2-sync.wav ref=m2-sync.wav 歌词=有`（上一轮记录仍在 IndexedDB 即重启留存的等价证据）。
- `曲库 结果: 1 首 原生=1 沙盒文件=2 歌词=有`。
- `导入曲播放 结果: 起点 t=0.01 显示=起点 src=blob:http://127.0.`，随后 `t=4.82|paused=0|store=PLAYING|idx=1`。
- `npx tsc --noEmit` 0 行；`npm.cmd run web:build` → `precache 262 entries (20719.08 KiB)`、`app/web: 1904 个文件, 31.4 MB`、`Sync finished in 0.566s`。

界面实测（Windows 浏览器 lane 看到的真实画面）：播放条切到导入曲的标题，歌词舞台显示「起点」；调试台读数与按钮同屏可见。

iOS 模拟器验收（GitHub Actions `macos-15`，run 20 `46608341252`，提交 `b01f191`，两台各跑两个用例，`Executed 2 tests, with 0 failures`）：

- iPhone 17 Pro（竖屏，UDID `40A21894-B2EA-46E8-86C3-96B6C28B749F`，iOS 26.2）：`testImportedTrackSurvivesRelaunch passed (20.453 seconds)`，读数 `导入 结果: 1 首 m2-sync.wav 时长=24000ms 歌词=有 ref=FA44C2AF-1B81-49FE-A00C-2E2A238C09EC.wav`、`曲库 结果: 1 首 原生=1 沙盒文件=2 歌词=有`、`导入曲播放 结果: 起点 t=0.00 显示=起点 src=blob:capacitor://l`、`重启后读曲库 结果: 1 首 原生=1 沙盒文件=2 歌词=有`、`重启后播放导入曲 结果: 起点 t=0.00 显示=起点 src=blob:capacitor://l`、`导入验收 PASS`；播放器用例 `passed (38.107 seconds)`，`最终结论 PASS`。
- iPad Pro 13-inch (M5)（横屏，UDID `E90749F9-1A49-4D08-B760-75F104D88418`，iOS 26.2）：`testImportedTrackSurvivesRelaunch passed (21.113 seconds)`，同一组读数（`ref=8F14EE7C-D51A-4E8C-9301-526E7A724E7B.wav`、`导入曲播放 结果: 起点 t=0.10 显示=起点 src=blob:capacitor://l`、`导入验收 PASS`）；播放器用例 `passed (43.336 seconds)`，`生效方向 landscape`，`最终结论 PASS`。
- 界面实测（模拟器截图，导入用例现场）：`docs/handoff/ci-run20/ios-sim-iphone-portrait/stage-import-portrait.png`（竖屏舞台显示「起」，播放条标题 `m2 / sync` + 暂停按钮，调试台 8 个按钮两行排布、读数可读）、`docs/handoff/ci-run20/ios-sim-ipad-landscape/stage-import-landscape.png`（横屏舞台 + 单行按钮 + `NOW PLAYING` 播放条与进度条，无裁切）、重启后同帧的 `stage-relaunch-portrait.png` / `stage-relaunch-landscape.png`。
- 沙盒与索引证据：`importFixture` 落的是 UUID 文件名（`FA44C2AF-….wav` / `8F14EE7C-….wav`），曲库记录里的 `ref` 与之一致，`沙盒文件=2` 说明音频与同名 `.lrc` 都进了 `Documents/FoliaLibrary`；重启后 `原生=1 沙盒文件=2` 不变，证明重启后文件与 IndexedDB 记录都还在。
- 证据目录：`docs/handoff/ci-run20/ios-sim-{iphone-portrait,ipad-landscape}/`（`test-*.log`、`ops-*.json`、`stage-*.png`、`smoke-*.png/json`、`sim-devices-*.json`、`xcode-version-*.txt`、`xcodebuild-list-*.txt`）。原始 `.xcresult` 与 `syslog-*.txt` 体积过大（单个 145 MB / 15 MB），已在 `.gitignore` 排除，只留在 CI artifact 里。

待验证项（交接给下一步或负责人手测）：

- 系统文件选择器的真实选取与取消：CI 驱动不了 `UIDocumentPickerViewController`，模拟器测试走 `importFixture` 直接落沙盒；真机/模拟器手动导入一轮仍是必需验收项。
- 队列、当前曲目、播放位置的持久化与恢复：上游已有 `persistLastPlaybackCache` 与 `src/components/app/playback/restore/useSessionRestoreController.ts`，重启后会走 `restorePlaybackSourceForSong` → `getAudioFromLocalSong`，也就是原生 Blob 分支；这条恢复路径在 iOS 上的实测结果还没有（当前重启用例只断言曲库与可播放资源）。
- 真机：锁屏续播、音频中断恢复、iPhone/iPad 分屏下的长歌词布局都需要真机复验；模拟器只能证明链路与布局骨架。
