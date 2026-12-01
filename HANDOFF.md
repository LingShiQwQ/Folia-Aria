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

- 本地导入用 `window.showDirectoryPicker()`（`src/services/localMusicService.ts:287`、`:2135`），不是 `<input>`。DSH agent 浏览器的 CDP file chooser 无法脚本化喂入目录（点击「导入文件夹」只得到 `fileChooser:{"multiple":false}`，`fileChooser.input` 与 `<tab>:fileChooser` 都是 `Unsupported element id`）。里程碑 2 需在真实 Edge/Chrome 手动选择素材目录，首次导入结果待验。
- 在线音源未登录（网易云页签需要「登录」），所以歌词来源只能是本地文件或已登录的在线账号。
- 运行期依赖外网 importmap：`index.html:17-30` 从 aistudiocdn.com 取 react@19.2、react-dom、framer-motion@12.23.24、lucide-react@0.554、i18next@25.6.3、@google/genai。是否实际请求 CDN 取决于浏览器加载的模块；尚无断网复验证据，先检查 Network 请求再决定是否调整 importmap。
- Vite dev 中间件 `/api/lyric-proxy` 只放行 `qq.com`、`y.gtimg.cn`、`kugou.com`、`kgimg.com`（`vite.config.ts:41-46`）。
- Stage API（默认 `http://127.0.0.1:32107` + Bearer token，端点见 `test/manual/stage-client/README.md`）属于 Electron/桌面，`npm run dev` 没有这个服务；外部舞台依赖 `window.electron.getStageStatus()`（上游 `src/components/app/playback/useStagePlaybackController.ts:1112-1129`）。
- 仓库内唯一音频素材是 `test/manual/stage-client/fixtures/stage-demo-tone.wav` 与 `stage-demo.lrc`、`stage-demo-enhanced.lrc`；标准 LRC 的时间戳为 0、1.20、2.60、4.00 秒，而 WAV 实长仅 1.20 秒。即使改为同名，也无法播放到后三行的内部检查点。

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

## 只有 Windows 时的工作方式

没有 Xcode 不等于不能推进。本机（Windows 11）负责上游源码、Web 基线、歌词链路和交接；原生验证改在 **GitHub Actions 的 macOS runner** 上跑（`.github/workflows/ios-simulator.yml`，`macos-15`，Xcode 16.4 / Build 16F6，`/Applications/Xcode_16.4.app`）。仓库里没有 macOS 云端 DSH runner：`192.168.1.5` 是路由器/NAS（SSH `Permission denied`，10 次尝试锁 120 分钟），`~/.dsh` 也没有 runner 配置。CI 上采集实际环境的命令：

```bash
xcodebuild -version
xcrun simctl list devices available --json
xcodebuild -list -project ios/App/App.xcodeproj
node scripts/ios-sim-list.mjs --out docs/handoff/ios-sim/sim-devices.json
```

Web 基线在 Windows 上跑 `npm.cmd ci` + `npm.cmd run dev -- --port 5173`；容器形态的验收用 `npm.cmd run web:build` 生成 `app/web`，再用 `npm.cmd run web:serve` 起本地静态服务（带 `Range`/`206`，与容器里的 `WebViewAssetHandler` 一致），在浏览器里按上面的点击路径进入 `#player`。注意 `npm.cmd`/`npx.cmd` 只在 Windows 有效，脚本里按 `process.platform` 分支，bash 里直接用 `npm`/`npx`。

## 第二步清单：Windows 单曲播放与歌词同步（素材已验证，浏览器验收待测）

第一步已有两份检出进入空舞台的记录及截图。第二步验收从资料库导入一直覆盖到舞台显示当前行，后续 iPhone 和 iPad 模拟器复用同一素材和检查点。

1. [x] **固定素材已验证。** 从本仓库根目录运行 `node test/fixtures/make-m2-fixture.mjs` 可重新生成 `test/fixtures/m2/m2-sync.wav` 和同目录同名 LRC。WAV 为 24 秒、44.1 kHz、16 位单声道 PCM；歌词在 0、8、16 秒开始。上游会估算短句结束时间，前三个有效区间分别为 0–3、8–11、16–21 秒，检查点取 2、10、18 秒。
2. [x] **启动已验收版本。** 浏览器实测走的是容器形态的产物：`npm.cmd run web:build`（`ELECTRON=true`、`VITE_FOLIA_FIXTURE=1`）生成 `app/web`，`npm.cmd run web:serve` 起 `127.0.0.1:5173`，Edge（DSH 浏览器通道）打开 `http://127.0.0.1:5173/?debug=1`。播放速度 1×、歌词偏移 0 ms、样式 `visualizer_mode=classic`（新装默认）。上游 SHA `a82d000d077e4731427bff895db5dc6b3c3c8c7b`，构建记录 `docs/handoff/m3-web-build.json`。
3. [ ] **通过真实资料库导入（待验）。** 「本地 → 导入文件夹」依赖 `window.showDirectoryPicker()`（上游 `src/services/localMusicService.ts:287`），浏览器自动化通道只能喂单文件、喂不了目录，这条在 Windows 上判不了；留到里程碑 2 的曲库阶段人工验证。四组操作改由内置测试曲验证（调试台「播放测试曲」按钮直接喂同一份 WAV/LRC），播放、时钟和歌词链路走的是上游的 `<audio>` + `usePlaybackStore`。
4. [x] **完成下表并记录实际结果。** 暂停和拖动均点调试台的真实播放控件（等价于播放器控件），判定在页面里做：调试台以 200 ms 采样，按位置所属的歌词段落判定（`parseLRC` 会在句间补 `......` 幕间行，直接比对显示行会在幕间处误判）。整轮结论 `PASS` 写在 `#debug-result`。

| 操作 | 预期结果 | 实测 |
| --- | --- | --- |
| 从头连续播放，依次观察 00:02、00:10、00:18 | 当前行依次为「起点」「中段」「终段」，音频持续播放 | 通过：`检查点 结果: 2秒=起点 10秒=中段 18秒=终段` |
| 回到 00:10 附近暂停，等待 5 秒 | 音频停止，播放位置保持，当前行仍为「中段」 | 通过：`暂停5秒 结果: 保持 中段区间 t=12.58 歌词=...... 未变化`（位置不动、显示行不变；12.58 秒正落在句间幕间行，所属段落仍是中段） |
| 恢复播放，再向后段拖至 00:18 | 继续有声播放，当前行更新为「终段」 | 通过：`拖到18秒 结果: 终段 t=18.19` |
| 趁仍在播放，向开头拖回 00:02 | 播放位置回退，当前行回到「起点」，随后按顺序继续 | 通过：`拖回2秒 结果: 起点 t=2.02` |

5. [x] **保留能复判的证据。** 上表读数是调试台自动记录的位置与歌词，`#debug-state` 同时给出 `t`、`paused`、显示行、选择器行和 `PlayerState`。截图：`docs/handoff/m3-web/stage-checkpoint-2s.png`（舞台显示「中段」、进度约 3 秒）、`docs/handoff/m3-web/stage-pass-drag-back.png`（拖回 2 秒后 `PASS`）。素材 `test/fixtures/m2/m2-sync.{wav,lrc}`（24 s、44.1 kHz、16 bit 单声道；歌词在 0/8/16 秒）。同一套操作在容器形态产物上连续三轮 `PASS`。
6. [x] **完成交接（浏览器侧）。** 导入路径仍是待验项（见第 3 条）；四组操作在容器形态产物上有实测结果且通过，素材与读数格式已交给模拟器阶段（`overlay/foliaIosHarness.tsx` 的读数契约 + `ios/App/AppTests/PlaybackLyricTests.swift`）。

## 第三步清单：在 iPhone 和 iPad 模拟器复验（待执行）

**目标。** 同一个 iOS 应用包在两种模拟器上加载 Folia 原有歌词舞台，播放与 Windows 相同的 WAV/LRC，复验连续播放、暂停和双向拖动。当前仓库还没有 Xcode 工程或模拟器结果。第二步的浏览器实测补齐后，再比较双端结果。

1. [ ] **固定可重建的 Web 产物。** 从第一步记录的 Folia 提交构建，保留锁文件；用 `npm ci`、`npm run build` 生成前端资源并核实入口和静态文件。将测试曲与歌词随调试包内置，提供一个点按即可播放该曲目的测试入口，沿用上游播放时钟、LRC 解析和舞台。正式文件导入留到曲库阶段。
2. [ ] **建立 Capacitor 容器。** 在本仓库记录实际使用的 Node、Capacitor 和 Xcode 版本，锁定匹配的 core、CLI 和 iOS 包版本。设置应用标识及指向 Web 产物的 `webDir`；首次运行 `npx cap add ios`，以后每次 Web 构建后运行 `npx cap sync ios`。将原生工程和共享 scheme 纳入版本控制。关闭 Windows 开发服务器后启动应用，以确认舞台及测试素材从包内加载。
3. [ ] **准备 macOS 执行环境。** 在可用的远程 Mac 或 macOS CI 上运行 `xcodebuild -version`、`xcrun simctl list devices available`。用 `xcodebuild -list` 配合实际工程或 workspace 找到共享 scheme；分别记录一台 iPhone、一台 iPad 的设备名、系统版本和 UDID。当前仓库尚未配置远端或 CI，首次交接需记录实际使用的运行环境。
4. [ ] **分别构建和启动。** 用实际 scheme 与 `-destination "platform=iOS Simulator,id=<UDID>"` 指定设备。交互验证可在 Xcode 中选对应模拟器运行；CI 使用包含启动及播放断言的 UI 测试目标，分别运行 `xcodebuild test`，给两次运行指定不同的 `-resultBundlePath`。逐台确认可打开测试曲、进入歌词舞台、看到进度推进。
5. [ ] **逐台复跑第二步四组操作。** 在 1×、0 ms 偏移下，核对 2/10/18 秒三行歌词；在 10 秒暂停 5 秒；恢复后拖到 18 秒，再反向拖回 2 秒。每次记下操作后的播放位置、实际高亮行和是否继续播放。iPhone 竖屏和 iPad 横屏分别留一份位置与歌词可辨认的截图或录屏。无可监听音频输出的 runner 单列听感为待测。
6. [ ] **完成交接。** 记录提交 SHA、构建命令、两台设备的结果及证据路径。只有构建日志时登记为“已构建”；两端各自通过四组操作后登记为“模拟器播放验收通过”。任一端失败时，保留首次出错的位置、实际歌词及控制台错误。锁屏、系统中断和真机后台播放在后续里程碑验证。

| 平台 | 启动舞台 | 连续播放 | 暂停保持 | 向后段拖动 | 向开头拖动 | 证据 |
| --- | --- | --- | --- | --- | --- | --- |
| iPhone 模拟器 | 待测 | 待测 | 待测 | 待测 | 待测 | — |
| iPad 模拟器 | 待测 | 待测 | 待测 | 待测 | 待测 | — |
