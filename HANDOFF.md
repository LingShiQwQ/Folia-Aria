# 交接：先验证上游 Web 基线，再进入 iOS 工程

目标不变：把 Folia 移植到 iOS/iPadOS，播放音乐时进入全屏歌词舞台，歌词动画随播放进度同步。第一个可用版本先打通本地音乐播放，并让 iPhone 与 iPad 都完成导入、播放、拖动进度和锁屏续播。

## 当前环境事实

- 当前开发机是 Windows 11，可用 PowerShell 7.6.6、git 2.47.1.windows.1、Node v24.13.0、npm 11.6.2。
- 本机没有 Xcode、CocoaPods、Swift 或 Apple 设备签名环境。原生工程在云端 macOS runner 验证。
- 上游 `.nvmrc` 为 `24`，`package.json` 的 `engines.node` 为 `>=24.0.0`，本机 Node 满足；上游包 `folia-major` 版本 `0.8.2`。

## 第一步：上游 Web 基线（已完成，里程碑 1 验收通过）

参考检出与 iOS 仓库并列放在 `D:\Data\Projects`，不放进 iOS 仓库：

- 上游 Web：`D:\Data\Projects\folia-web-reference`，folia-major commit `a82d000d077e4731427bff895db5dc6b3c3c8c7b`（depth 1，5549 个文件）。
- Android 移植参考：`D:\Data\Projects\folia-android-reference`，folia-android commit `698e117a8fc6cf7c2f4e926bc130c69b51c1e4a8`（depth 1，5868 个文件）。

可复现命令（Windows PowerShell，每个调用都是独立进程，不要假设 `cd` 会延续）：

```powershell
Set-Location 'D:\Data\Projects\folia-web-reference'
npm.cmd ci
npm.cmd run dev -- --port 5173
```

`npm ci` 结果：added 1167 packages，audited 1168 packages，25 vulnerabilities（1 low / 14 moderate / 10 high），exit 0。唯一警告是 `npm warn Unknown project config "allow-remote"`，来自上游 `.npmrc`。启动输出 `VITE v8.3.1 ready in 1184 ms`，Local `http://localhost:5173/`。

端口必须显式换掉。上游 `vite.config.ts` 的 `server.port` 是 3000、`host` 是 0.0.0.0；本机 `127.0.0.1:3000` 已被 SnowLuma v2.2.0（PID 9140，`D:\SnowLuma-v2.2.0-win-x64\node.exe`）占用，Vite 仍能绑定 `0.0.0.0:3000`，但访问 `http://localhost:3000/` 得到的是 SnowLuma 的 `{"status":"failed","retcode":1401,"data":null,"wording":"unauthorized"}`。基线一律用 `--port 5173`，复验检出用 `--port 5174`；5173/5174/5175 在本机空闲。

干净检出复验（已做，通过）：`git clone --depth 1 https://github.com/chthollyphile/folia-major.git folia-web-verify` 后 `HEAD=a82d000d077e4731427bff895db5dc6b3c3c8c7b` 与记录一致；在该目录 `npm.cmd ci` exit 0（同样 1167 包、同样警告），`npm.cmd run dev -- --port 5174` 输出 `VITE v8.3.1 ready in 1831 ms`；按下面同一条点击路径进入 `http://localhost:5174/#player`，舞台同样挂载（截图 `docs/handoff/m1-clean-checkout-stage.png`）。

浏览器点击路径（首次加载 `http://localhost:5173/`）：

1. dialog「版本更新」v0.8.2「Severance Update SP2 · 重大更新」→ 点「关闭」。
2. dialog「资料库用哪种界面？（第 1 步，共 2 步）」→ 选「Grid 经典」→「下一步」。
3. dialog「点击播放后进入哪个视图？（第 2 步）」→ 选「可视化 单曲视图：多种歌词动画和背景搭配，自由定制的单曲歌词模式」→「就这样」。这一项等价于「设置 → 播放页 → 播放后进入的视图」。
4. dialog「认识思索模式」（Ctrl+G）→ 点「思索当前页面」→ 出现 dialog「认识 Folia」思索导览 → 点「Esc 退出」。
5. 资料库首页：页签 Folia / 网易云 / 本地，文案「还没有连接在线平台」。
6. 「本地」页签：文案「暂无本地音乐」+ 按钮「导入文件夹」。
7. 点「返回播放器」→ URL `http://localhost:5173/#player`，歌词舞台挂载（两个 canvas + 「返回主页」+「打开速记簿」），显示灰色流动渐变可视化背景。此时没有歌词文本。
8. 按 Esc 会取消未完成的目录选择器并回到首页。

结论：进入 player 视图不要求已选曲，舞台在无曲目时也能挂载；要看到歌词动画必须让 Web 时钟推进到某个曲目时间点（上游选行逻辑只按时间取行）。验证截图见 `docs/handoff/m1-web-library.png`（资料库首页）、`docs/handoff/m1-web-stage.png`（`#player` 舞台）、`docs/handoff/m1-web-local-import.png`（「本地」页签导入阻塞态）、`docs/handoff/m1-clean-checkout-stage.png`（干净检出复验的 `#player` 舞台）。

仍阻塞播放的依赖：

- 本地导入用 `window.showDirectoryPicker()`（`src/services/localMusicService.ts:287`、`:2135`），不是 `<input>`。DSH agent 浏览器的 CDP file chooser 无法脚本化喂入目录（点击「导入文件夹」只得到 `fileChooser:{"multiple":false}`，`fileChooser.input` 与 `<tab>:fileChooser` 都是 `Unsupported element id`）。真实 Edge/Chrome 手动选目录可用，里程碑 2 走手动导入。
- 在线音源未登录（网易云页签需要「登录」），所以歌词来源只能是本地文件或已登录的在线账号。
- 运行期依赖外网 importmap：`index.html:17-30` 从 aistudiocdn.com 取 react@19.2、react-dom、framer-motion@12.23.24、lucide-react@0.554、i18next@25.6.3、@google/genai。离线环境会失败，离线验证需要改 importmap。
- Vite dev 中间件 `/api/lyric-proxy` 只放行 `qq.com`、`y.gtimg.cn`、`kugou.com`、`kgimg.com`（`vite.config.ts:41-46`）。
- Stage API（默认 `http://127.0.0.1:32107` + Bearer token，端点见 `test/manual/stage-client/README.md`）属于 Electron/桌面，`npm run dev` 没有这个服务；外部舞台依赖 `window.electron.getStageStatus()`（上游 `src/components/app/playback/useStagePlaybackController.ts:1112-1129`）。
- 仓库内唯一音频素材是 `test/manual/stage-client/fixtures/stage-demo-tone.wav` 与 `stage-demo.lrc`、`stage-demo-enhanced.lrc`；歌词文件名与 wav 不配对，里程碑 2 需要自己造一对配好的素材。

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
| `navigator.mediaSession`、`setActionHandler`、`setPositionState` | `src/hooks/useMediaSessionBridge.ts:62`、`:66/:72`、`:124` | `MPNowPlayingInfoCenter` + `MPCommandCenter`，事件回传成原生版 `mediaAction` |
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
- 后台播放与锁屏：前端 `src/services/nativePlaybackBridge.ts:33-47 readPayload()` + 六元组去重（`:59-66`）+ 播放中每 1000ms 强推进度（`:103-108`）→ `FoliaNativePlugin.java:1298-1326 updatePlaybackState()` → `FoliaPlaybackService.java:87 MediaSession`、`:167 startForeground(31009, notification)`、`:247-266` actions 含 `ACTION_SEEK_TO`、`PARTIAL_WAKE_LOCK`+WifiLock（`:96-108`、`:397-414`）。控制事件回传：`emitMediaAction()` → Capacitor 事件 → `nativePlaybackBridge.ts:92-97 window.dispatchEvent(new CustomEvent('folia-native-media-action',{detail:{action}}))` → `src/hooks/useNativeMediaActions.ts:13-22` 调 App 播放控制。iOS 对应 `MPNowPlayingInfoCenter`/`MPCommandCenter` + 后台音频会话。
- 音源桥：伪主机 `https://folia-bridge.invalid/<platform>` + fetch shim 翻成原生请求（`ANDROID_PORT.md:1042-1067`），iOS 必须能拦这个 host。
- 第三方脚本沙箱（洛雪）：1×1 隐藏 WebView + 回环服务 + 出口白名单 + 限流（`FoliaLxSandboxPlugin.java`、`LxSandboxServer.java`、`LxEgress.java`、`LxLimits.java`）。
- 登录回环：Spotify OAuth/PKCE `127.0.0.1:5588/login`（`SpotifyAuth.java:281-289`）、YTM 登录页回传 cookie+UA（`MainActivity.java:169-178`）。
- WebView 等价设置：免手势播放（`mediaTypesRequiringUserActionForPlayback`）、混合内容放行（`capacitor.config.json:8`）、升级后清 WebView 缓存但保留 cookie/localStorage/IndexedDB（`MainActivity.java:71-72,114-145`）。
- 能力降级与不一致：MediaStore 全设备扫描（`FoliaNativePlugin.java:1343-1398`）iOS 没有等价公开 API，只能文件选择 + bookmark；`copyLocalAudio`、`requestAllFilesAccess` 只在 TS 契约里（`src/services/nativeLocalMusic.ts:62,67`），该 commit 的 Java 没有实现，别当成已有能力；Widevine → FairPlay；Vulkan 舞台（`ANDROID_PORT.md:573-998`）→ Metal。
- 版本约定：AGENTS.md 要求「一版只改一个变量」；安卓现在是 `package.json:11` = `0.8.2-android.522`，而 `ANDROID_PORT.md:1318-1320` 仍写 `0.8.0-android.502`（文档落后代码）。iOS 需自定 marketingVersion/buildNumber。

## 只有 Windows 时的工作方式

没有 Xcode 不等于不能推进。在 Windows 上用 DSH 的 macOS 云端 runner 做原生验证；Windows 负责上游源码、Web 基线、歌词链路和交接。云端命令只从 macOS runner 执行：

```bash
cd Folia-iOS
xcrun xcodebuild -version
pod --version
swift --version
```

Web 基线在 Windows 上跑 `npm.cmd ci` + `npm.cmd run dev -- --port 5173`，然后用浏览器按上面的点击路径进入 `#player`。

## 下一步：第二步（里程碑 2）

1. 造一对能随仓分发的测试素材：一段时长已知的音频（可用仓库 fixture 或自己生成的短音）和与其**同基名**的 LRC（上游按基名匹配歌词），记录三个时间点及该时间点应出现的歌词行。
2. 在真实 Edge/Chrome 手动点「本地」→「导入文件夹」→ 选该目录，播放该曲，验证播放、暂停、拖动进度后歌词定位是否与时间点一致（AGENTS.md 要求注明测试曲、操作时间点、预期歌词）。
3. 记录拖动后的歌词定位行为与任何偏移语义差异（`lyricTimelineOffsetMs` + `lyricClipStartSec` + `displayOffsetMsRef` 三个语义需在原生层等价复刻，否则行切换时刻会偏）。
4. 素材与脚本放进仓库，随工程提交保存。
