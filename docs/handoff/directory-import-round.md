# 整目录导入轮（2026-12-02）

> 已被取代：本文描述的是「把音频复制进沙盒 `Documents/FoliaLibrary`」的第一版（提交 `00cada4`），它仍然能读，但不再是当前方案。按修订后的 `AGENTS.md` 第 2 条，曲库改成共享目录原位索引（`Folia-Aria/Music` + 用户授权目录、`shared/<来源id>/<相对路径>` 引用、移除只删索引、匹配结果导出 `Folia-Aria/Matches`），见 `docs/handoff/shared-library-round.md`。本文保留下来记录入口链路与 CI 出包经过。

结论：iOS 侧「选择一次音乐根目录 → 递归导入」已接通，曲库记录与队列引用在重复扫描时保持；歌词只在音频所在目录按同名配对。代码为 `ios/App/App/FoliaDirectoryScan.swift` + `ios/App/App/FoliaLocal.swift` 的 `pickFolder`，Web 侧由 `scripts/build-web.mjs` 把补丁写进上游 `src/services/localMusicService.ts`。本轮未改上游按钮语义，仍复用「本地」页签里的导入入口。

## 入口链路（没有新增按钮）

- 上游曲库「本地」页签的导入按钮 → `homeActions.importFolder()`（`src/features/player-home/library/HomeLibraryPanels.tsx`）→ `libraryHomeActions.service.ts` → `createLibraryHomePort.ts` → `src/services/localMusicService.ts` 的 `importFolder()`。
- iOS 构建里 `importFolder()` 已被替换为 `importIosNativeLibrary("picker")`（`scripts/build-web.mjs` 的 `folia-ios-native` 补丁块），所以真机上点同一个按钮就走原生目录选择器。
- `overlay/IosMusic.tsx` 的按钮文案按 `hasNativeFolderPicker()` 切成「导入目录」；iOS 14+ 为真，iOS 13 回落成「导入歌曲」（文件选择器）。

## 原生层

- `ios/App/App/FoliaLocal.swift` 新增插件方法 `pickFolder`：`UIDocumentPickerViewController(forOpeningContentTypes: [.folder], asCopy: false)` + `startAccessingSecurityScopedResource()`；扫描放在 `DispatchQueue.global(qos: .userInitiated)`，回到主线程 resolve，避免整库时长探测卡住界面。返回 `{cancelled, root, scanned, copied, directories, truncated, tracks, failures}`。
- `ios/App/App/FoliaDirectoryScan.swift`（新增，只依赖 AVFoundation/Foundation/UniformTypeIdentifiers，因此能同时编进 App 与 AppTests）：
  - 身份：`stableId(rootName:relativePath:)` = FNV-1a 64 位散列 → `dir-%016x`。同一首歌重复扫描得到同一个 `LocalSong.id`，播放队列引用因此存活。
  - 遍历：自己写的 DFS（`contentsOfDirectory(at:includingPropertiesForKeys:options:[])` + 显式按名字跳过 `.` 开头的隐藏项）。不用 `FileManager.enumerator`，它会跟进符号链接目录导致重复计数；符号链接用 `lstat` 判定（`URL.resourceValues` 已经把链接解析掉，`canonicalPathKey` 在 macOS 临时目录下还会因 `/var` → `/private/var` 误判）。
  - 配对：`.lrc` 只在同一目录内按文件名（小写化）配对，两个专辑各有一首《Intro》各自使用本目录的 `Intro.lrc`，不跨目录串词。
  - 副本：音频与歌词复制到沙盒 `Documents/FoliaLibrary/<id>.<ext>`，先删同名旧文件；记录里同时保留 `sourceSize` / `sourceModifiedAt` / `relativePath` / `rootName`，供后续增量同步与失败报告使用。
  - 上限：单次 2000 个音频，超出时按相对路径排序取前 2000（保证每次导入的是同一批），`truncated=true` 并在 `failures` 里给出说明行。读大小、改期、时长失败的文件逐个记 `{file, error}`，不整批失败。

## Web 层

- `importIosNativeLibrary("picker")`：目录模式下把返回的曲目分成「新增」和「更新」两桶，`mergeIosNativeSong(prior, fresh)` 只覆盖技术字段（路径、MIME、大小、时长、改期、原生引用、目录名），手动改过的歌名与手动选过的歌词保留（`hasManualLyricSelection`）；反馈文案汇总为「新增 n 首 / 更新 n 首 / 曲库没有变化 / 音频超过单次上限 / n 个文件失败：…」并带上第一条失败原因。
- 旧的按引用跳过逻辑只对文件选择器生效（`!track.relativePath && knownRefs.has(track.ref)`）：目录曲目引用是确定的根＋相对路径散列，重复导入必须走更新分支，否则改过的文件不会刷新副本。
- `overlay/iosLocalMusic.ts` 新增 `pickNativeFolder()`、`hasNativeFolderPicker()`、`FoliaFolderResult`，`buildNativeSong` 填 `nativeRootName` / `nativeRelativePath`，`folderName` 显示为 `iOS 目录：<根目录名>`。

## 工程接入与验证

- `scripts/ios-add-native.mjs` 把 `FoliaDirectoryScan.swift` 编进 App 目标；`scripts/ios-add-tests.mjs` 新增一段无条件补写，把 `ios/App/AppTests/DirectoryScanTests.swift` 与 `../App/FoliaDirectoryScan.swift` 一起加进 AppTests（UI-testing bundle 不能 `@testable import App`，所以扫描器直接编进测试目标）。两个脚本在 `scripts/build-device-ipa.sh` 里每次构建前都会跑，`cap sync` 重建 `ios/` 后条目也不会丢。
- `ios/App/AppTests/DirectoryScanTests.swift`：稳定 id、同目录配对、重复扫描保持身份并反映新文件大小、符号链接目录不重复计入。
- `.github/workflows/device-ipa.yml` 新增 `scan-tests` job（macos-15 模拟器，`-only-testing:AppTests/DirectoryScanTests`，工件 `ios-scan-tests`）；`device-upstream` / `device-sonnet` 都 `needs: scan-tests`，扫描测试不过就不出 IPA。Swift 编译与扫描行为因此每次推送都被真实验证一次。
- Windows 侧：`FOLIA_IOS_LAYOUT=sonnet` 构建 `tsc` 退出码 0、1905 个文件、12 项标记校验通过；默认构建 1904 个文件干净。产物 `app/web/assets/localMusicService-*.js` 里有 `pickFolder` 调用，说明目录分支已打进包。

## 仍需真机确认（负责人）

1. 系统选择器是否给出目录选择项，选根目录后是否真能读到子目录内容（iCloud Drive 未下载的文件会进 `failures`，看提示是否够用）。
2. 几百首歌的首次导入耗时与界面是否仍可操作；进度反馈只有「导入中」一个状态，需要的话再补发现计数。
3. 重复导入同一目录：歌名/歌词手动修改是否保留、队列是否不断链、更新提示是否可读。
4. 同名不同专辑的歌是否各自配对到本目录歌词。
5. iOS 13 设备是否退化成文件多选而不是崩在 `pickFolder`。

## CI 首轮结果（run 46724767005，head 00cada4）

`scan-tests` 失败在 Swift 编译，两个出包任务因 `needs: scan-tests` 被跳过，所以这一版没有出 IPA。报错原文（`docs/handoff/ci-run-46724767005/ios-scan-tests/test.log`，全部在 `ios/App/App/FoliaDirectoryScan.swift`）：

- `:32:25: error: value of type 'UInt64' has no member 'multiplied'`
- `:60:108: error: type 'FileManager.DirectoryEnumerationOptions' ... has no member 'skipsHiddenKeys'`
- `:164:23: error: value of type '[FileAttributeKey : Any]' has no member 'type'`

已修：溢出乘改用 `hash &* 0x1000_0000_01b3` 并把 id 格式写成 `%016llx`（`%016x` 配 UInt64 可变参数不对）；列目录用 `options: []` 加显式按名字过滤隐藏项（`skipsHiddenKeys` 是 `URLDirectoryOptions` 的成员，不是 `FileManager.DirectoryEnumerationOptions`）；属性字典按 `attrs?[.type] as? FileAttributeType` 取。这些 API 差异只有真编译才有，Windows 侧看不到，所以扫描单测 job 挡出包这条保留。

## CI 第二轮结果（run 46730305355，head `edb7d79`，三个 job 全绿）

- `scan-tests`：模拟器上 `Test Suite 'DirectoryScanTests' passed`，`Executed 4 tests, with 0 failures (0 unexpected) in 37.845 seconds`，`** TEST SUCCEEDED **`；原始日志 `docs/handoff/ci-run-46730305355/test.log`，设备清单 `sim-devices.json`。稳定 id、同目录配对、重复扫描保身份、符号链接不重复计入四条都在真机上验过了。
- `device-upstream` 与 `device-sonnet` 都因此跑起来并 success，两包里确实带着目录导入：预览包 `assets/localMusicService-DsPdRkQe.js` 有 `pickFolder`、`assets/bootstrap-BXJR4g_j.js` 有「导入目录」；旧布局包 `assets/seekTrace-DTYwMUi7.js` 有 `pickFolder`、`assets/bootstrap-BZJyvjEF.js` 有「导入目录」。也就是说真机点「导入目录」这条路径在包里是活的，剩下的就是负责人手感。
- 构建号规则同日改了：两个 job 的 `FOLIA_IPA_BUILD` 默认都取 `github.run_number`，两包同号（见 `docs/handoff/sonnet-preview-round.md`）。这一版仍是 3／2，从下一次推送起同号。

## CI 第三轮结果（run 46737451793，head `aac8496`，run 序号 13，三个 job 全绿）

- 同号规则生效：两包 `SOURCE.txt` 都写 `Build version: 13`，`Info.plist` 的 `CFBundleVersion` 同为 13，因此预览包与回退包可以互相覆盖安装而不被判降级。
- 目录导入仍在两包里：预览包 `assets/localMusicService-DsPdRkQe.js` 有 `pickFolder`、`assets/bootstrap-BXJR4g_j.js` 有「导入目录」；旧布局包 `assets/seekTrace-DTYwMUi7.js` 有 `pickFolder`、`assets/bootstrap-BZJyvjEF.js` 有「导入目录」。
- 逐包核对记录在 `docs/handoff/ci-run-46737451793/verify.txt`（下载的 ipa 与解包目录放在被忽略的 `dist/ci-run-46737451793/`，不进仓库）。


