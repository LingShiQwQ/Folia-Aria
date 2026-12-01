# 共享目录原位索引轮（2026-12-02）

代码提交：`a87ef4d`「更名为 Folia-Aria，支持共享目录曲库并修复进度条跳转」（26 个文件，+538/−187），由负责人在本地提交；本文与构建日志随后单独入库。它取代 `docs/handoff/directory-import-round.md` 里的复制方案。

结论：整目录导入从「复制进沙盒」改为「原位索引原文件」，并按 `AGENTS.md` 第 2 条补齐四件事——「文件」里的 `Folia-Aria/Music`、用户授权的任意目录、移除共享曲目只删索引、在线匹配结果导出到 `Folia-Aria/Matches`。应用显示名与包名同步改为 Folia-Aria（`capacitor.config.ts` 的 `appName`、`package.json`、`Info.plist` 的 `CFBundleDisplayName`／`CFBundleName`、`scripts/build-web.mjs` 里对 `index.html` 标题的替换、出包默认文件名 `Folia-Aria-sonnet-preview.ipa` / `Folia-Aria-unsigned.ipa`）。

## 曲目身份与读取路径

- 引用形态：目录曲目的 `nativeAudioRef` 是 `shared/<来源id>/<相对路径>`，歌词同构。来源 id 是每次授权目录的稳定标识，存在 `ApplicationSupport/FoliaSources/.sources.json`（`[String: Data]`，值为 security-scoped bookmark 数据）；同一目录重新授权时复用旧 id，书签过期就刷新。两个同名根目录（都叫 `MusicRoot`）因此互不覆盖。
- 曲目 id：`stableId(sourceID:relativePath:)` = FNV-1a 64 位 → `dir-%016llx`。同一首歌重复扫描仍是同一个 `LocalSong.id`，队列引用存活。
- 播放读取：`readFile` 见到 `shared/` 前缀走 `FoliaDirectoryScanner.readShared`——解析引用、校验末段是音频或 `.lrc` 且路径里没有空段／`.` 段、解析书签、`startAccessingSecurityScopedResource`、用 `canonicalPath` 确认仍在根目录内（挡住 `shared/<id>/../escape.mp3` 这种越界），再用 `NSFileCoordinator` 读字节。读不到时抛错并带「无法访问原文件，请检查文件或重新选择目录：…」，Web 层不再把它当成「没有文件」静默返回 null。
- 扫描本身也在 `NSFileCoordinator().coordinate(readingItemAt: root)` 里跑；不再复制文件，`fileSize`／`sourceSize` 直接取原文件，iCloud 未下载（`ubiquitousItemDownloadingStatus == .notDownloaded`）的歌记 `duration = 0` 而不是失败。
- 旧的平面引用（`Documents/FoliaLibrary/<ref>`，`00cada4` 那版复制方案）仍可读取，`libraryURL(for:)` 收紧成 `name == ref`，防止 `shared/…` 在新路径上穿越。

## 移除与导出

- `removeTrack` 对 `shared/` 引用只回 `{removed: true}`，不碰磁盘；沙盒副本引用仍删文件。曲库里的「移除」因此不会删用户的共享原文件。
- 新增插件方法 `writeMatch`：写 `Documents/Matches/track-<文件名主干>-<曲目id>/`，内容是 `metadata.json`（原子写）、`lyrics.lrc`（没有歌词时删除旧文件）、`cover.<jpg|png|webp|gif|avif>`（base64 解码写入，换封面时先清掉其它扩展名的旧图，`coverUrl` 变化且新元数据没封面时清空封面）。id 用 `^[A-Za-z0-9-]{1,80}$` 校验。
- Web 侧 `exportIosMatch(song)`（`overlay/iosLocalMusic.ts`）在 Dexie 提交成功后调用，同一曲目的写入串行排队；元数据取 `onlineMetadata`／`matchedLyricsSource`／`matchedLyricsSongId`／`matchedIsPureMusic`，歌词用 `serializeEnhancedLrc`，封面走 `coverCache.fetchCoverBlob` 并按 MIME 定扩展名、超过 16 MiB 跳过。挂接点在 `scripts/build-web.mjs` 给 `src/services/localLibraryCatalogService.ts` 两条匹配更新路径加的 `.then(song => { exportIosMatch(song); return song; })`。用户原音频与原歌词文件不动。

## 入口与文案

- 「文件」共享：`Info.plist` 打开 `UIFileSharingEnabled` + `LSSupportsOpeningDocumentsInPlace`，`AppDelegate.didFinishLaunchingWithOptions` 启动时建 `Documents/Music`（也就是「文件」里的 `Folia-Aria/Music`）。目录选择器默认 `picker.directoryURL = Documents/Music`，用户可以就地选它，也可以去别的提供方选目录。
- `overlay/IosMusic.tsx` 按钮文案改为「扫描文件夹」，空曲库提示改为「在“文件”中把歌曲放入 Folia-Aria/Music，再点“扫描文件夹”。也可以直接选择已有音乐目录。」
- 重扫不再需要重新弹选择器：`scripts/build-web.mjs` 给 `localMusicService.ts` 加了 `rescanIosFolder(folder)`，从曲库里按 `folderName` 收集来源 id，逐个 `importIosNativeLibrary('picker', undefined, id)`；`importFolder(expectedRootName)` 与 `resyncFolder(folderName)` 在 iOS 上都走它（`resyncFolder` 之前直接 `return null`）。
- 返回字段 `copied` 改成 `indexed`，`buildNativeSong.filePath` 显示 `<根目录名>/<相对路径>` 而不是沙盒副本路径。

## 跳转计时与进度条手势（同工作树）

- `overlay/rangeSeek.ts`（新增）统一 `<input type=range>` 的松手／末次 input 顺序：拖动中不提交，松手只在数值变化时提交并记下 `performance.now()`，点按场景 WebKit 会把末次 `input` 排在 `pointerup` 之后，也照样只提交一次。
- 两个进度条都接上：`overlay/IosMusic.tsx` 的 Scrubber 用 `gesture.start/input/release/reset` + `setPointerCapture`；`src/components/ProgressBar.tsx`（`scripts/build-web.mjs` 的 `replaceMobileAnchor` 补丁）同样接 `createRangeSeekGesture` + `markSeekRelease('player-range', …)`。
- `overlay/seekTrace.ts` 改为按「真正接收跳转的那条音轨」计时：`markSeekCommit(source, target, audio)` 由构建补丁插在 `src/App.tsx` 两处真实写入之前（`audioRef.current.currentTime = time;` 与 `tailElement.currentTime = seekTarget;`），未完成的上一条计时被标记 `superseded`；`seeked` 只在不再 `seeking` 且位置到位时记录，`progress`（时钟首次推进）要求已定位、未暂停、`readyState>=2` 且时钟确实越过定位点。锁屏跳转 `overlay/iosAudioBridge.ts` 传 `audio` 且带 `remote` 来源。

## 验证（Windows + 单测）

- `node --test test/seek.test.mjs`：2 个用例通过——手势在两种 WebKit 事件顺序下都只提交最终值（提交序列 `[12, 7]`、松手时间戳有效）；埋点在模拟 DOM 下按 deck 走 `release → commit → waiting → superseded`，再 `release → commit → seeked → progress`，其中定位到首次推进间隔 3000 ms 被正确测出。
- `VITE_FOLIA_FIXTURE=0` 的两次构建（`npm run web:build -- --no-sync`，`FOLIA_WEB_REF=D:\Data\Projects\folia-web-reference`）：`upstream` 布局 `tsc 退出码 0，共 0 行输出`、`app/web: 1906 个文件`、`移动样式锚点标记 17 处 ✓`、`校验：跳转计时 3 个标记都在产物里 ✓`；`sonnet` 布局 `tsc` 同样干净、`app/web: 1907 个文件`、`校验：预览 CSS 与全部 12 个标记都在产物里 ✓`。构建日志 `docs/handoff/build-upstream-aria.log`。
- 产物内容核对（`node` 遍历 `app/web`，压缩后函数名会被改写，所以按字符串与属性名查）：`db-*.js` 里有 `startsWith(\`shared/\``、`writeMatch`、`pickFolder({sourceID:…})`、`indexed=`；`bootstrap-*.js` 里有 `player-range`、`__foliaSeekCommit`、「扫描文件夹」；`index.html` 标题 `Folia-Aria`。
- Swift 侧新增／改名的四条扫描单测（同目录配对 + `readShared` 原字节、重复扫描保身份、同名根目录互不干扰、缺失原文件与越界引用抛错）只能靠 CI 的 `scan-tests` 真编译验证，本轮尚未跑（见下）。

## 待 CI 与待真机

- 本轮改动推送后应看：`scan-tests`（现在 6 条用例）、两个布局包的 `Build version` 同号、包里 `shared/` 引用与 `writeMatch` 仍在。run 19（head `2fd4bc4`）已全绿出包，但那是改造前的代码，别拿它验证这一版。
- 负责人真机需要判断：
  1. 「文件」里是否出现 `Folia-Aria/Music`，往里放歌后点「扫描文件夹」能否读到（含子目录）。
  2. 选外部目录（本地／iCloud Drive）后能否扫描；iCloud 未下载的歌是否被记为时长 0 而不是失败，播放时提示是否可理解。
  3. 重启 App 后不重新授权能否继续播放共享曲目（书签是否够长命）；失效时是否给出可操作的提示。
  4. 从曲库移除一首共享歌：原文件是否还在「文件」里，重新扫描能否再索引回来。
  5. 在线匹配成功后 `Folia-Aria/Matches/track-…/` 里是否有 `metadata.json` / `lyrics.lrc` / 封面，原音频与原歌词是否未被改写。
  6. 拖动进度条松手后是否还提交到旧位置；两套界面（旧布局 Scrubber、Sonnet 预览的 ProgressBar）都要试点按与拖动。
  7. 慢跳转读数：USB 连 Mac 用 Console.app 搜 `folia-seek`，把 `#n … 松手→提交 … seeked→首次推进 …` 那行发回来。
