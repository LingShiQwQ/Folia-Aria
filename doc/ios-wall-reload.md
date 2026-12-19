# iOS 封面墙发热、黑白屏与界面重载

2026-12-19 · Folia-iOS `3d325a5` · Capacitor 9.0.0 · Sonnet

**先限制 Lattice 的大图请求，保留现有裁剪范围。同时记录重载前后的进程和页面标识。** iPhone 15 Pro Max 上快速拖动、缩放或点开封面后出现黑屏或白屏，随后再次出现 Folia 启动画面，音乐一直播放。这与 Web 内容进程退出后自动重载相符。尚无本次故障的设备日志，不能据此判定发生了内存回收，也不能认定发热直接导致了退出。

第 1 节起保留基线诊断、临时实验和候选方案。设备的 iOS 版本、实际安装的 IPA 构建号及 Web 资源版本尚未确认。蜂窝状单曲卡片的拖动问题另见 [Grid 拍立得选歌页专项分析](grid-pan-performance.md)。

## 本次修复与验证

- Lattice 和 Bravais 先用预览图，卡片可见且展开稳定后才升到高清。相同请求合并，预览最多并发 5 个，高清同时处理 1 个。Swift 串行生成缩略图，磁盘缓存预算 128 MiB，可随原件删除或清空。这个预算只约束派生文件，不能当作 WebKit 内存上限。
- 宿主在投递热状态事件时同步存下当前值，页面即使稍后才加载监听器，也能在高温启动时停用高清升级。较高热档和内存警告会限制装饰背景，降温后逐级恢复。
- 同一宿主中重载时先查询播放状态，每次最多等 600 ms，失败后隔 100 ms 重试一次。正在播放时校验曲目、文件、播放代次和队列项。连续失败时放弃本次播放接管，避免用缓存曲目覆盖仍在出声的原生播放器。此时界面可能暂时没有当前歌曲。Lattice 无可用队列时打开队列面板。
- 首次恢复会重建本地歌单、相机或列表位置。30 秒内再次重载直接打开队列面板，即使队列为空也跳过首页墙和 Lattice。退避时间单独保存，第三次重载仍受保护。用户可以主动回到曲库。

Windows 下用 Sonnet 正式构建和模拟原生桥执行 `test/grid-browser.mjs`。五次 Lattice 快拖未新增高清解码，Bravais 列表回到 2772 px，连续重载在空队列和非空队列下都未挂载墙。模拟高温启动、快照拒绝与超时也已覆盖。Swift 缓存和宿主事件需要安装新 IPA，真机的温升、内存峰值和退出原因仍待核对。

## 1. 复现及对照

使用同一台已冷却、未充电的手机，固定屏幕亮度、音量、输出设备、低电量模式和曲目。记录系统版本、IPA 构建号、Web 包版本、歌单数量、曲库大小、封面尺寸分布、墙面外观及歌词样式。准备一份独立大封面较多的歌单，并用同样数量的共用封面、无封面歌曲作对照。原文件保持不变。

| 场景 | 操作 | 重点观察 |
|---|---|---|
| 播放基线 | 播放同一首本地歌曲，依次停在普通播放器、实色 Bravais、透光 Bravais、Lattice，每次从相近温度起测 | 静止状态的 CPU、GPU、图层、温度档位、后台是否还有画布提交 |
| Lattice | 从播放条进入队列墙，快速向不同方向拖动五次，连续点开不同封面，动画中打断再返回 | 普通卡高清请求数，展开和收起后的尺寸，是否有多张大图同时解码 |
| Bravais | 进入有封面的「我喜欢的音乐」或本地歌单，拖墙后放大正在播放的歌曲，连续切换展开目标 | `bravais:expand`、磁贴数、背景是否透出、普通单曲与专辑拼贴的差异 |
| 交接 | Bravais 和 Lattice 往返，分别在翻牌完成前和完成后反向返回 | 双墙和播放器是否短时共存，动画结束是否释放旧树，重载或白屏时间 |
| 冷热缓存 | 第一次访问陌生封面后，原路往返三轮，静止 30 秒再记录 | 短期峰值、重复缩略图生成次数、稳定后占用是否逐轮抬升 |

早先 Bravais 录屏中，约 3.17 秒放大播放中的 `Lostinsummer (feat. Kasane Teto)`，其后黑白屏并出现启动画面，约 4.5 秒回首页。这只提供操作顺序。近期用户反馈明确音乐连续播放。复测时记录故障前后各 10 秒，标注曲目、动作和系统时间，方便对齐跨进程日志。

## 2. 为什么音乐还在，界面却重新启动

原生音频由 Swift 管理，Web 界面由 WKWebView 承载。[Apple 的回调说明](https://developer.apple.com/documentation/webkit/wknavigationdelegate/webviewwebcontentprocessdidterminate%28_%3A%29)指出，管理网页的独立内容进程因任何原因结束都可能触发回调。

1. [FoliaBridgeViewController.swift](../ios/App/App/FoliaBridgeViewController.swift) 的 `FoliaNavigationTrace` 记录 `web:process-terminated` 后，把回调转给原始代理。
2. 安装依赖后的 `node_modules/@capacitor/ios/Sources/Capacitor/WebViewDelegationHandler.swift` 第 164 行附近先调用 `bridge?.reset()`，然后 `webView.reload()`。内容进程退出后会重新加载 Web 入口。原生播放可以在此期间继续。
3. [iosLocalMusic.ts](../overlay/iosLocalMusic.ts) 以 `Math.round(performance.timeOrigin)` 标记页面，记录 `document:start`、错误和数据库事件。[构建补丁](../scripts/build-web.mjs) 还记录 `app:mounted`、`app:route`。[AppDelegate.swift](../ios/App/App/AppDelegate.swift) 在 App 启动时记录 `app:launch`。
4. 另有主动刷新路径。上游 `src/services/appDatabase.ts` 在 IndexedDB `versionchange` 时关闭连接、发出版本变化事件，再安排 `window.location.reload()`。仅看到启动页不能排除这一分支。

在 Mac 的 Console 中选中手机，按 `folia-lifecycle` 过滤。保存完整时间顺序，并查找相同时间的系统终止或崩溃报告。日志中的 `pid` 来自宿主 App，不能把它直接当成 WebContent 的 PID。[FoliaLocal.swift](../ios/App/App/FoliaLocal.swift) 会将网页日志转发到原生控制台，进程突然退出时最后一批消息可能来不及送达。

| 同一时间窗口的证据 | 判断与下一步 |
|---|---|
| App PID 不变，`web:process-terminated` 后跟 `web:load-start` 和新 `page` 的 `document:start` | 可以确认内容进程退出并重新加载。再查系统报告区分内存终止、WebKit 崩溃或其他原因。 |
| `document:database-reload` 后开始新页面 | 优先查数据库版本变化、删除数据库或其他连接触发的更新，核对是否同时有进程退出。 |
| 有新 `page` 但没有上述两种记录 | 查网页主动导航、重载调用和日志缺失。保留“原因未知”。 |
| `page` 一直相同，仅 `app:route` 改变或重新出现 `app:mounted` | 查导航、React 根组件及错误恢复。重点检查点击与拖动的区分、点歌后自动导航。 |
| 新的 `app:launch` 与新 App PID | 查整应用退出及启动原因，结合宿主崩溃与内存报告。 |
| 仅 `memory:warning`、温度升高或屏幕瞬时闪白 | 这些信号单独都不能证明内容进程被杀。没有 App 内存警告也不能排除内容进程退出。 |

用 [Apple Jetsam 报告说明](https://developer.apple.com/documentation/xcode/identifying-high-memory-use-with-jetsam-event-reports) 核对故障时刻、真正被终止的进程、`reason`、`rpages` 和报告中的 `pageSize`。`per-process-limit` 指向该进程超限，`vm-pageshortage` 指向系统内存压力。`largestProcess` 可能只是占用最大的进程。设备若同时运行多个 WebView，应结合时间、进程归属及相关日志，不能看到任意 WebContent 记录就归因给 Folia。报告不足时保留同时间的 WebKit 崩溃报告和分析日志。

## 3. 哪些工作会产生峰值或持续发热

iOS 上 [Apple GPU 与 CPU 共享系统内存](https://developer.apple.com/documentation/metal/choosing-a-resource-storage-mode-for-apple-gpus)。解码位图、图层、中间渲染表面、JS 对象和原生缩略图处理可能同时占用资源。内存驻留、每秒读写量和 GPU 执行时间是不同指标。不要用设备 RAM 总量或宿主 [os_proc_available_memory](https://developer.apple.com/documentation/os/os_proc_available_memory) 推算网页进程还能分配多少内存。

### Lattice 的大图请求

上游以 `scripts/build-web.mjs` 固定的 `a82d000d077e4731427bff895db5dc6b3c3c8c7b` 为准。下列 `src/` 路径位于应用补丁后的构建检出。

- `src/components/app/lattice/PosterWall.tsx` 用相机缩放乘设备像素比得到 `pixelScale`，按视口外扩 `OVERSCAN = 500` 选择卡片。展开目标即使离开候选范围也可能额外保留。
- `LatticePoster.tsx` 用卡片长边乘 `pixelScale` 选择图片档位。三倍屏上约 279 CSS px 的卡片可能请求 1024 档。`onPointerDownCapture` 在确定这次手势是点击还是拖动之前，就调用 `warmExpandedArtwork`。展开还会驱动周边卡片的宽、高、位置和缩放动画。歌词场景已经等待 `expansionSettled`，可复用这一信号。
- `src/components/wall/useWallPosterArtwork.ts` 对同 URL 的主动解码去重，但已升级的同源卡片不会因缩小自动降档。组件清理时取消状态写回不等于立即停止解码。`decodedVariants` 保存最多 600 条 URL 标记，不能把它当成 600 张常驻位图。

### Bravais 的背景和特殊封面

- [useIosBravaisArtwork.ts](../overlay/useIosBravaisArtwork.ts) 已按原始槽位选择 256 或 512 预览，展开后等 `BRAVAIS_REFLOW_MS` 再请求 1024，取消时撤销待执行的任务。[动画补丁](../scripts/patch-library-motion.mjs) 已将普通磁贴逐帧宽高改为最终尺寸加位移与缩放。不要重复引入第二轮延时。
- `src/library/suites/bravais/BravaisTile.tsx` 中专辑拼贴另走 `useWallPosterArtwork`。`mosaic` 启用 `keepOriginal`，条件满足时可能使用原图并暂时叠加一张占位封面。还要分开检查碎片、歌手取色和切换时的临时图层。普通单曲的 512 上限不自动覆盖它们。
- `bravaisLook.ts` 只有在墙面为 `solid` 且 `seamClear` 为假时才报告完全遮挡。`src/components/app/presentation/playerVisualizerMount.ts` 等遮挡稳定后才卸载播放器，翻牌交接可要求它继续挂载。桌面样本中 Bravais 有两块 canvas，Lattice 稳定后和不透明 Grid 歌单均为零。节点数量无法说明绘制频率，应测每秒实际提交次数。
- [原生播放补丁](../scripts/patch-native-audio.mjs) 的 15 Hz 只控制模拟频谱的呼吸信号。歌词、播放进度、背景着色器、透明混合和墙面动画仍可有各自的更新频率。前后台切换与当前页面被遮挡也需要分别处理。

## 4. Lattice 对照结果与参数选择

Windows Edge 无头模式，430 × 932 CSS px、DPR 3、240 首模拟本地曲目，播放第一首后从 Bravais 进入 Lattice。每个变体新开页面，通过测试路由将本地协议映射到按尺寸生成的 JPEG。进入约 2.1 秒后读首屏，随后做五次向上拖动。第 i 次从 `(48 + 80i, 750)` 起手，i 为 0 到 4，按下等 35 ms，分 9 步每次向上 37 px、步间约 17 ms，松开等 400 ms。记录 `wallLayout.near` 调用数的增量。每组为一次探索性试验，惯性、时序和缓存可能改变绝对值。

“限制大图”组只让展开卡请求 1024，普通卡不超过 512，取消按下时的高清预热，保留歌词预热。实验没有实现收起后强制降档或新的解码队列。表中最后两列的统计从首屏读数之后开始。

| 预绘 / 边缘余量 | 限制大图 | 首屏可见 / 挂载 | 新图片请求 / 其中 1024 | 挂载的独立 512 / 1024 URL | 位图估算 | 五次拖动新增 1024 请求 | 五次拖动的 near 次数 |
|---|---|---:|---:|---:|---:|---:|---:|
| 500 / 180，当前 | 否 | 13 / 37 | 56 / 33 | 13 / 24 | 109 MiB | 13 | 19 |
| 500 / 180 | 是 | 13 / 37 | 38 / 1 | 36 / 1 | 40 MiB | 0 | 21 |
| 300 / 180 | 是 | 13 / 25 | 26 / 1 | 24 / 1 | 28 MiB | 0 | 46 |
| 300 / 90 | 是 | 13 / 25 | 26 / 1 | 24 / 1 | 28 MiB | 0 | 31 |
| 160 / 180，仅作反例 | 是 | 13 / 21 | 16 / 1 | 20 / 1 | 24 MiB | 0 | 276 |

估算使用同一时刻各独立 URL 对应的正方形图片，每像素 4 字节。`512² × 4 = 1 MiB`，`1024² × 4 = 4 MiB`，原版为 `13 × 1 + 24 × 4 = 109 MiB`。只计算挂载图像的一份未压缩像素，未计离屏缓存、图层和解码中的临时副本。浏览器也可能按不同分辨率解码、共享或释放资源。入口请求包含过渡期访问，部分图片在上一个页面已加载，不能将请求数、当前 URL 数和真实物理内存互相替代。

**为什么不建议直接把 500 改成 160。** `src/components/wall/useWallPointerPan.ts` 第 56 行按 `padding = overscan - CULL_EDGE_MARGIN_PX` 判断相机何时要更新边界。原边缘余量为 180，预绘设为 160 会得到 −20，正常平移也会频繁请求更新边界。实验中首屏像素量虽下降约 78%，五次拖动的 `near` 却从 19 次增至 276 次。`near` 是布局候选查询次数，不等于渲染帧数。

**首选顺序**　先保留 500 / 180，只改图片策略，估算像素量已下降约 63%。仍有资源压力时再把 300 / 90 作为第二组候选，检查甩动露白、候选集合更新、JS 耗时和内存。实验在测试页替换共享参数，正式实现应给 hook 增加可选的页面参数，要求 `0 < margin < overscan`。Bravais 同时使用该触控 hook 和本地 `needsRecull`，当前预绘 240、本地余量 100，共享触控余量 180，不能全局替换常量。

## 5. 实施方案

### A. 先减少无效高清请求

1. 在 `overlay/` 增加 iOS 封面选择逻辑，由 [patch-library-motion.mjs](../scripts/patch-library-motion.mjs) 注入 `LatticePoster.tsx`。普通卡按稳定槽位请求 256 或 512，动画期间沿用旧图。仅展开目标、仍在视口内且 `expansionSettled` 后可升级到 1024。移动时不触发高清预热，保留点击、拖动阈值、歌词预热、键盘与减弱动效路径。实验中的立即升级与建议的延后升级需要单独对比。
2. 每次展开更新请求序号，响应到达后核对条目、封面 URL、序号及组件是否仍挂载。收起后切回已准备好的预览，清掉高清引用。若预览已被淘汰，先等预览可显示再替换。快速 A → B → A 时，旧 B 结果不得覆盖 A，上一轮 A 的取消回调也不能清掉新 A。
3. 同一 URL 的在途解码按订阅者共享，最后一个订阅者离开才取消。优先可见卡，再处理靠近视口的预览。可从一个并行高清解码开始，按队列等待时间和峰值调整。单纯限制 `new Image().decode()` 管不到 CSS 背景和直接赋值的 `<img>`，两类入口都要服从图片选择策略。中止请求不能保证底层已开始的解码立即停止。
4. 单独给 Bravais 拼贴设置展示上限，先试 1024 对照原图，记录放大后清晰度。普通封面、专辑拼贴和导出原图必须区分用途。若帧记录确认 Lattice 展开时的大量布局来自宽高动画，再仿照 Bravais 用最终矩形和反向位移、缩放做动画。文字、歌词、封面裁切、点击区、翻牌交接和中途打断都要核对。

### B. 让原生缩略图复用已完成的工作

现有 [FoliaCoverSchemeHandler](../ios/App/App/FoliaBridgeViewController.swift) 用单并发后台队列读取本地图片。[FoliaCoverThumbnail](../ios/App/App/FoliaDirectoryScan.swift) 通过 ImageIO 缩放大图，再编码为 JPEG 或 PNG 返回。大小已合适的图片直接返回原始编码。当前链路未见生成结果的持久化缩略图缓存。相同请求若再次到达 Swift，可能重复做图像处理。先统计 `size`、排队和生成时间、命中、取消及返回字节，确认重做频率。

- 使用 `Library/Caches` 存派生图，键由已校验的封面摘要、目标尺寸和编码版本组成。先检查原资产仍存在。缓存命中直接读，未命中合并同键任务，生成后临时写入并原子替换。损坏缓存丢弃重建，缓存写失败仍返回已生成的数据。
- 对接 [FoliaLocal.swift](../ios/App/App/FoliaLocal.swift) 的删除和清空操作。清理时递增版本或失效序号，防止在途任务把清掉的文件写回来。对缓存设置可调整的磁盘字节预算和按最近使用时间淘汰，原曲、目录书签、封面原件和导出不受影响。
- 保持 WebKit 任务回调在主队列，每个未取消的任务只完成一次，`stop` 后不再响应。共享任务中一个消费者取消不应中断其他读取。内存警告时先放弃预热，清理可重建的内存引用。磁盘缓存不能限制 WebKit 已经保留的位图。
- 当前本地协议最终只有 256、512、1024 三档。128 会归到 256，768 会归到 1024。若增加新档位，同时修改 `src/utils/coverUrl.ts` 对应补丁、Swift 尺寸归一化、缓存键以及 [DirectoryScanTests.swift](../ios/App/AppTests/DirectoryScanTests.swift)。只改前端请求值不会得到期望的尺寸。

### C. 降低持续发热，保留操作响应

- Bravais 先用实色墙、关闭始终透明的缝做对照，再单独切换透明、模糊和背景歌词。若实色已完全遮挡，确认播放器在稳定后卸载。透光时可试拖动期间冻结背景最后一帧、稳定后恢复，或只把装饰背景限制到 15～24 FPS。比较同一主题的画质、能耗和返回播放页的第一帧。避免为冻结背景反复截图或重新上传纹理。
- 由 Swift 监听系统热状态变化，启动和回前台主动同步一次。先减少预取和后台装饰工作，达到 `serious` 时降低特效分辨率和更新频率，持续降温后分级恢复。保留用户原有画质设置，使用运行时覆盖层。具体档位为试验值，可参考 [Apple 热状态建议](https://developer.apple.com/documentation/foundation/processinfo/thermalstate-swift.enum/serious)。
- iOS 补丁包装了全局 `requestAnimationFrame`，现有可选上限为关闭、60、90、120。不要将背景限帧直接施加给整个页面。手势、进度拖动与歌词时钟保持独立，后台暂停和前台快照恢复沿用现有逻辑。发热时记录负载和温度的时间关系，区分持续发热与某次大图展开时突然退出。

### D. 退出后的界面恢复

保留 Capacitor 现有单次自动重载，避免再发第二个 `reload`。在页面还活着时，于导航完成和拖动停稳后保存小型、带版本的恢复记录。包含页面、歌单标识、相机中心或焦点条目、缩放、列表滚动位置，以及是否在展开态。使用宿主可读取的本地存储，禁止写入封面二进制、完整队列副本和授权凭据。

重新挂载后先取得 Swift 播放快照，复用 [iosNativePlayback.ts](../overlay/iosNativePlayback.ts) 中的 `adoptGeneration` 校验，核对曲目与队列条目。原生已经切歌时以新快照为准。恢复导航不额外发起播放、暂停或跳转。待曲库和视口尺寸可用后先恢复低清预览，再决定是否展开。歌曲被删、目录不可用或短时间内同一视图连续崩溃时，退到轻量列表，避免循环重载。

## 6. 验收与回退

| 目标 | 验证方法 | 通过条件或回退信号 |
|---|---|---|
| 定位退出原因 | 对齐 `folia-lifecycle`、Jetsam 和崩溃报告，分别模拟普通导航和主动刷新 | 报告能区分退出、主动重载和界面重挂载。手动刷新只能测试恢复路径。 |
| 封面正确性 | 连续打断展开、切曲、切页、离开后返回，覆盖重复封面、超大图、透明 PNG 和缺失图 | 无串图、黑块、残留高清引用、取消后回调或误触发播放。普通卡不发 1024 请求。 |
| 内存与发热 | 同机交替跑基线和候选，每组至少三轮。建议每轮静置 5 分钟，再连续操作 20 次并冷却复测 | 记录宿主、WebContent、GPU 相关进程峰值和稳定值，比较热档位变化及到达时间。若降画质后计算量上升、卡顿或露白，回退对应单项。 |
| 恢复与播放 | 在歌单、Lattice、Bravais 中刷新后核对位置，另测重载过程中切歌及后台再回前台 | 音乐不中断、不重复入队、不回跳，首帧位置与原生一致。复现窗口内无意外启动画面，仍需标注观察时长。 |
| 回归范围 | 正式 Sonnet 构建和 Node 测试，Mac 运行 Swift 单测及真机采样 | 缓存验证命中、并发合并、损坏、取消与清空竞态。新增 Swift 功能需新 IPA，纯 Web 实验可独立回退。 |

在允许检查的构建上用 [Web Inspector Timelines](https://webkit.org/web-inspector/timelines-tab/) 记录脚本、内存、布局与绘制，用 [Layers](https://webkit.org/web-inspector/layers-tab/) 查看图层和重绘，再分轮用 Instruments 核对进程占用与 GPU 活动。记录相同操作时间段，避免直接相加可能共享的内存或把 JS 堆当成全部占用。此次未在真机复现退出，未测设备温度和 GPU 使用率。
