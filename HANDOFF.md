# 交接：先验证上游 Web 基线，再进入 iOS 工程

目标不变：把 Folia 移植到 iOS/iPadOS，播放音乐时进入全屏歌词舞台，歌词动画随播放进度同步。第一个可用版本先打通本地音乐播放，并让 iPhone 与 iPad 都完成导入、播放、拖动进度和锁屏续播。

## 当前环境事实

- 当前开发机是 Windows 11，可用 PowerShell 7.6.6、git 2.47.1.windows.1、Node v24.13.0、npm 11.6.2。
- 本机没有 Xcode、CocoaPods、Swift 或 Apple 设备签名环境。原生工程在 GitHub Actions 的 macOS runner（`macos-15`，Xcode 16.4）验证，仓库远端为 `https://github.com/LingShiQwQ/Folia-iOS`（私有，工作分支 `master`，push 即触发模拟器 workflow）。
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

## 第二步清单：Windows 单曲播放与歌词同步（素材已验证，容器形态产物实测通过；导入路径待人工验证）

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

## 第三步清单：在 iPhone 和 iPad 模拟器复验（模拟器播放验收通过）

**目标。** 同一个 iOS 应用包在两种模拟器上加载 Folia 原有歌词舞台，播放与 Windows 相同的 WAV/LRC，复验连续播放、暂停和双向拖动。

**结论。** **模拟器播放验收通过**：提交 `495126b` 的 workflow 运行 46581920360 里，iPhone 17 Pro 竖屏与 iPad Pro 13-inch (M5) 横屏各自跑完四组操作，两台 `#debug-result` 都是 `PASS`，XCUITest 均 `Executed 1 test, with 0 failures (0 unexpected)`；随后的运行 46583086654 与 46583774882 两个 job 仍 `success`（同一套测试代码，连续三轮两台通过）。此前修前的通过运行是 46578019490，但它偶发失败过一次（运行 46579387591，iPhone 误点相邻按钮），修复经过见下方「稳定性复验」。听感、锁屏、系统中断、真机后台播放和文件导入仍是待验项（见第 6 条）。

1. [x] **固定可重建的 Web 产物。** `npm.cmd run web:build`（`scripts/build-web.mjs`）先断言上游检出等于锁定提交 `a82d000d077e4731427bff895db5dc6b3c3c8c7b`，把测试曲与 LRC 复制进上游 `public/debug/`、把调试台写入 `src/debug/foliaIosHarness.tsx`，并在 `src/index.tsx` 追加 `// folia-ios-debug-harness:begin/end` 补丁（预置 localStorage 关掉首次启动弹窗，只在 `VITE_FOLIA_FIXTURE=1` 时挂载调试台），以 `ELECTRON=true` 构建相对路径资源（上游 `vite.config.ts:208`），剥掉 `<script id="vite-plugin-pwa:register-sw">`（WKWebView 内没有 Service Worker；代价是封面走 `/__folia_cover/` 的路径不渲染，已接受），拷进 `app/web`，最后 `npx cap sync ios`。CI 用 `FOLIA_WEB_REF` 指向它自己按固定提交检出的副本。构建记录 `docs/handoff/m3-web-build.json`，`package-lock.json` 已入库。测试曲不经文件选择器：`scripts/build-web.mjs` 生成 `src/debug/fixtureData.ts`（LRC 文本 + WAV base64 共 2,822,460 字符），调试台把 base64 解码成干净 `ArrayBuffer` 的 `Blob` 再 `URL.createObjectURL`（可 seek），因为在 `localhost://` 自定义 scheme 下 `fetch` 包内文件返回 `Error: 测试曲 HTTP 0`。播放入口是调试台的「播放测试曲」按钮，播放时钟、LRC 解析和舞台全部沿用上游的 `<audio>` + `usePlaybackStore`。
2. [x] **建立 Capacitor 容器。** Node 24（runner 实测 `v24.22.3`）、Capacitor 9.0.0（`@capacitor/core`、`@capacitor/ios`、`@capacitor/cli` 全部锁死）、Xcode 16.4（Build 16F6）。`capacitor.config.ts` 是唯一事实来源：`appId: top.izuna.folia.ios`、`appName: Folia`、`webDir: app/web`、`ios.scheme: 'localhost'`。iOS 工程用 SwiftPM，`ios/App/CapApp-SPM/Package.swift` 以 `path: "../../../node_modules/@capacitor/ios"` 解析 Capacitor，所以 CI 必须先 `npm ci`；`@capacitor/ios` 的 `Package.swift` 是 `swift-tools-version: 6.0`，需要 Xcode 16+，因此 runner 标签定为 `macos-15`。原生工程、共享 scheme `ios/App/App.xcodeproj/xcshareddata/xcschemes/App.xcscheme` 与 UI 测试目标都已入库；`scripts/ios-add-tests.mjs` 改写 `ios/App/App.xcodeproj/project.pbxproj`（新增 `AppTests` XCUITest 目标：Manual signing、`CODE_SIGN_IDENTITY "-"`、`TEST_TARGET_NAME App`）并无条件重写 `ios/App/AppTests/PlaybackLyricTests.swift`，脚本本身就是测试代码的事实来源。容器能力已核对：`node_modules/@capacitor/ios/Sources/Capacitor/CAPBridgeViewController.swift:129,132` 免手势播放、`WebViewAssetHandler.swift:71-85` 把 `Range` 转成 `Content-Range`/`Accept-Ranges`（拖动可用）。Windows 开发服务器关闭后模拟器仍能从包内加载舞台与测试曲。
3. [x] **macOS 执行环境（GitHub Actions macOS runner）。** workflow `.github/workflows/ios-simulator.yml`：push 到 `master` 自动触发，也可手动指定 runner 标签。实测环境 `macos-15-arm64`、macOS 15.8.2（24H232）、镜像 20261123.0558.1、Runner 2.338.2、Xcode 16.4（Build 16F6，`/Applications/Xcode_16.4.app`）、node v24.22.3、git 2.56.1。`scripts/ios-sim-list.mjs` 改用 `simctl list devices available --json` + `list runtimes --json`（文本输出里运行时标题写作 `-- iOS 18.5 --`、没有 `available` 标记，按文本解析会报 `可用模拟器里没同时找到 iPhone 和 iPad（找到 0 台）`），报告写入 `docs/handoff/ci-run13/ios-sim-iphone-portrait/sim-devices-iphone-portrait.json`：可用 93 台，运行时 iOS 18.5/18.6/26.0/26.1/26.2；选定 **iPhone 17 Pro**（iOS 26.2，UDID `40A21894-B2EA-46E8-86C3-96B6C28B749F`）与 **iPad Pro 13-inch (M5)**（iOS 26.2，UDID `E90749F9-1A49-4D08-B760-75F104D88418`）。`xcodebuild -list` 确认 scheme `App` 覆盖 `App` 与 `AppTests`。本机没有 macOS，`192.168.1.5` 是路由器/NAS（SSH `Permission denied`，10 次尝试锁 120 分钟），`~/.dsh` 也没有 macOS runner 配置，因此模拟器验证由 macOS CI 承担。
4. [x] **分别构建和启动。** 两台分别执行 `xcodebuild build -project ios/App/App.xcodeproj -scheme App -configuration Debug -sdk iphonesimulator -destination "platform=iOS Simulator,id=$SIM_UDID" -derivedDataPath ios/App/build CODE_SIGNING_ALLOWED=NO`（产物落在 `ios/App/build/Build/Products/Debug-iphonesimulator/App.app`），`node scripts/ios-smoke.mjs` 安装并启动 `top.izuna.folia.ios`、截图并断言进程存活：两台 `deviceStatus: Booted`、`processAlive: true`。冒烟证据 `docs/handoff/ci-run13/ios-sim-iphone-portrait/smoke-iphone-portrait.png`（竖屏舞台 + 调试台按钮）与 `docs/handoff/ci-run13/ios-sim-ipad-landscape/smoke-ipad-landscape.png`；对应的 `smoke-*.json` 记录 UDID、启动时刻与进程状态。随后分别 `xcodebuild test`，各用独立 `-resultBundlePath`。
5. [x] **逐台复跑第二步四组操作（1×、0 ms 偏移）。** 判定放在页面里：调试台以 200 ms 采样，按位置所属歌词段落判行，把每条结果写成持久读数；Swift 只负责点按钮再等读数（`waitForReadout`），因为 XCUITest 每次取元素约 0.55 s，用它卡 ±0.6 s 时间窗会跑穿 24 秒测试曲并让应用停在 `store=IDLE`。方向按设备 idiom 判定：step `env` 里的 `FOLIA_ORIENT` 传不进模拟器里的测试进程（run 9/10 两台都读到空，iPad 实际跑成竖屏），故 `.pad → landscape`，日志 `FOLIA-EVIDENCE 生效方向 landscape（FOLIA_ORIENT=空）` 证明 iPad 这轮确为横屏。点击也要验送达：`tapOp` 点完确认该操作读数离开挂载占位文本 `xx 结果: 等待中`，没收到就重拍（最多 3 次）；`tapUntilState` 用 `debug-state` 的 `paused=0` 确认播放与恢复真的生效；页面侧 `retrySeek` 在 3 秒内没到达目标位置时自己重设 `currentTime`（最多 5 次）。逐条读数和结论见下表（运行 46581920360），两台 `FOLIA-EVIDENCE 最终结论 PASS`。截图：`docs/handoff/ci-run13/ios-sim-iphone-portrait/stage-portrait.png`（iPhone 竖屏，舞台显示「起点」、进度约 00:02、调试台读数与 `PASS` 同框）、`docs/handoff/ci-run13/ios-sim-ipad-landscape/stage-landscape.png`（iPad Pro 13 英寸横屏，显示「起点」与进度条 `00:02 / 00:24`）、暂停态 `stage-pause-portrait.png` 与 `stage-pause-landscape.png`。runner 没有可监听音频输出，听感单列待测。
6. [x] **完成交接（模拟器侧）。** 最终通过的提交 `495126b`（判定内置于调试台：`b284125`；证据落盘：`b3fcd91`；方向修正：`50ccd58`；固定调试台布局 + 点击送达校验：`495126b`），workflow 运行 46581920360 两个 job 均 `success`（修前通过的是 46578019490，见下方稳定性复验），构建命令见第 4 条，两台结果与证据路径见第 5 条与下表。**待验项**：runner 无音频输出 → 听感未评；锁屏信息、媒体控制、系统音频中断与恢复、真机后台播放留到后续里程碑；正式文件导入（`window.showDirectoryPicker()`，上游 `src/services/localMusicService.ts:287`）在浏览器自动化通道里喂不进目录，仍属里程碑 2 的人工验证项。

| 平台 | 启动舞台 | 连续播放 | 暂停保持 | 向后段拖动 | 向开头拖动 | 证据 |
| --- | --- | --- | --- | --- | --- | --- |
| iPhone 17 Pro（iOS 26.2，竖屏，UDID `40A21894-…B749F`） | 通过（冒烟截图见舞台与调试台） | 通过：`检查点 结果: 2秒=起点 10秒=中段 18秒=终段`，记录时 `t=18.35\|paused=0\|store=PLAYING\|idx=4` | 通过：`暂停5秒 结果: 保持 中段区间 t=10.93 歌词=中段 未变化`（`paused=1\|store=PAUSED`） | 通过：`拖到10秒 结果: 中段 t=10.09`、`拖到18秒 结果: 终段 t=18.00` | 通过：`拖回2秒 结果: 起点 t=2.07`，随后继续播放 | `docs/handoff/ci-run13/ios-sim-iphone-portrait/`：`ops-iphone-portrait.json`、`test-iphone-portrait.log`（`passed (40.667 seconds)`）、`stage-portrait.png`、`stage-pause-portrait.png`、`smoke-iphone-portrait.png`、`build-iphone-portrait.log` |
| iPad Pro 13-inch (M5)（iOS 26.2，横屏，UDID `E90749F9-…88418`） | 通过（冒烟截图见舞台与调试台） | 通过：`检查点 结果: 2秒=起点 10秒=中段 18秒=终段`，记录时 `t=18.15\|paused=0\|store=PLAYING\|idx=4` | 通过：`暂停5秒 结果: 保持 中段区间 t=10.93 歌词=中段 未变化`（`paused=1\|store=PAUSED`） | 通过：`拖到10秒 结果: 中段 t=10.03`、`拖到18秒 结果: 终段 t=18.01` | 通过：`拖回2秒 结果: 起点 t=2.09`，随后继续播放 | `docs/handoff/ci-run13/ios-sim-ipad-landscape/`：`ops-ipad-landscape.json`、`test-ipad-landscape.log`（`passed (41.365 seconds)`、`生效方向 landscape`）、`stage-landscape.png`、`stage-pause-landscape.png`、`smoke-ipad-landscape.png`、`build-ipad-landscape.log`（`ops-*.json` 里的 `orientation` 字段回显的是传不进测试进程的环境变量，横屏以日志里的 `生效方向 landscape` 为准） |

**稳定性复验（运行 12 的偶发误点与修复）。** 修后的代码在运行 46581920360 两台通过，但同一套测试代码在此之前偶发失败过一次，必须记录：运行 46579387591（提交 `bd74e2a`，只改文档）iPad 通过，iPhone 在 step `跑四项播放操作 XCUITest` 失败，首次出错位置与原文 `ios/App/AppTests/PlaybackLyricTests.swift:174: error: -[AppTests.PlaybackLyricTests testFourPlaybackOperationsSyncLyrics] : failed: caught error: "Error Domain=folia Code=2 "拖到18秒 结果: 在 45 秒内没达成 终段，最后读数: 拖到18秒 结果: 等待中"`，`Test Case ... failed (83.123 seconds)`；实际歌词停在 `检查点 结果: 2秒=起点 10秒=中段 18秒=终段` 之后（`ops-iphone-portrait.json`：前三项通过 `拖到10秒 结果: 中段 t=10.00`、`暂停5秒 结果: 保持 中段区间 t=10.70 歌词=中段 未变化`，后两项 `未完成`）。控制台/系统日志证据：`docs/handoff/ci-run12/ios-sim-iphone-portrait/syslog-iphone-portrait.txt` 里整轮只出现过 `HTMLMediaElement::seek` 的 `{"value":10}`（05:00:02.885 与 05:00:10.015）和两次自动回卷的 `{"value":0}`，从未出现 `{"value":18}`；没有任何 JS 控制台异常。结论：点击送到了页面，但点的是相邻的「拖到10秒」——调试台每 200 ms 改写读数文本，面板高度随之变化，XCUITest 查到的按钮矩形在点击时已过期。修复（`495126b`，只改这一个变量）：面板高度固定为 `38vh`、按钮排进顶部固定的 `#debug-actions` 行、读数放进内部滚动的 `#debug-readouts`（`text-overflow:ellipsis` 只截断显示，不影响 aria-label 文本），并加上 `tapOp`/`tapUntilState` 点击送达校验与页面侧 `retrySeek`。证据目录 `docs/handoff/ci-run12/ios-sim-iphone-portrait/`（`ops-iphone-portrait.json`、`test-iphone-portrait.log`、`stage-pause-portrait.png`；该轮 syslog 因体积不入库）。

同一轮四组操作此前已在 Windows 的容器形态产物上连续三轮 `PASS`（第二步表），模拟器两条链路是独立复现，不是复用同一份读数。

**CI 迭代记录（一次只改一个变量，失败原文）。** 运行 1 `/bin/sh: npx.cmd: command not found` + `Command failed: npm.cmd run build` status 127 → 脚本按 `process.platform` 分支（Windows 才用 `.cmd` 且需 `shell: true`）。运行 2 `可用模拟器里没同时找到 iPhone 和 iPad（找到 0 台）` → 改 JSON 解析。运行 3 `[error] 找不到已构建的 App：ios/App/build/Debug-iphonesimulator/App.app` → 产物路径含 `Build/Products`。运行 4 `simctl terminate … found nothing to terminate`（NSPOSIXErrorDomain code 3）→ 容忍空进程。运行 5 `Unrecognized subcommand: listdevices` 与 `FAIL 调试台初始化失败: Error: 测试曲 HTTP 0` → 修正设备状态查询、并把测试曲内置进包。运行 6/7 `Testing cancelled because the build failed.` exit 65，`'elementBoundByIndex' has been renamed to 'element(boundBy:)'`、`Value of type 'XCUIScreenshot' has no member 'representation'` → 修 Swift 写法并按 label 定位 WKWebView 控件。运行 8 iPhone `passed (40.497 s)`、iPad `failed (42.220 s)`：`Error Domain=folia Code=2 "等待 2.0s 超时，当前状态: t=24.00|paused=1|line=|pick=|store=IDLE|idx=-1"` → 把判定移进调试台读数（运行 9 起两台通过）。运行 10 通过但两台方向都记为 `portrait` → 按设备 idiom 判方向。运行 11（46578019490）两台通过且 iPad 记为横屏 → 写入交接（`bd74e2a`）。运行 12（46579387591，同一套测试代码、只改文档）iPhone 偶发失败：`ios/App/AppTests/PlaybackLyricTests.swift:174: error: … "拖到18秒 结果: 在 45 秒内没达成 终段，最后读数: 拖到18秒 结果: 等待中"`、`failed (83.123 s)`，而 syslog 里只有 `seek {"value":10}`、从未出现 `{"value":18}` → 判定为面板每 200 ms 改写文本使按钮矩形过期、点击落到相邻按钮，于是固定面板高度、把按钮排进独立行、加点击送达校验（`495126b`）。运行 13（46581920360）两台通过：iPhone `passed (40.667 s)`、iPad `passed (41.365 s)`。运行 14（46583086654，提交 `a06d4b5`，只改文档与证据）与运行 15（46583774882，提交 `e62c30b`，仍是文档改动）两个 job 都是 `success`，即修复后连续三轮两台通过。注意：任何 push（包括只改文档）都会再触发一轮同一套测试，所以交接里的“绿”总是指向最近一次运行。另有推送被拒 `! [remote rejected] master -> master (pre-receive hook declined)`，原因是 `.xcresult` 里单个数据块 145,756,033 B 超过 GitHub 100 MB 上限，现已把 `docs/handoff/**/*.xcresult/` 与 `syslog-*.txt` 加入 `.gitignore`。
