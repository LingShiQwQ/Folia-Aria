# Sonnet 移动样式预览轮（2026-12-02）

结论：预览布局已接通并可在真机上试用；不带参数时的构建仍是原来的移动端布局。代码与构建证据在提交 `6cc2b69`，文档随下一条提交入库。

## 生效值

- 布局开关：`FOLIA_IOS_LAYOUT=sonnet`（缺省 `upstream`，其它值直接报错）。
- 参照提交：https://github.com/Folia-CE/folia-sonnet/tree/7bc025c19827cf8f8683cb6ec27b56c8b5639a47 （`src/styles/androidPhoneFit.css`、`src/services/androidPhoneLayout.ts`、`src/services/phoneInsets.ts`）。
- 上游 Web：`a82d000d077e4731427bff895db5dc6b3c3c8c7b`，由 `scripts/build-web.mjs` 打补丁。
- 注意：上游播放主题里本来就有个叫 sonnet 的视觉主题（`sonnetTuning`、`sonnetDebug-*.js`），和这次移动端布局无关，别混淆。

## 改了哪些文件

- `overlay/iosSonnet.css`（新增）：全部规则挂在 `html[data-folia-ios-layout='sonnet']` 下，覆盖一律带 `!important`——上游 Tailwind 工具类是 (0,1,0)，而 bootstrap 分包的 CSS 比入口 CSS 后到，不能靠顺序取胜。
- `scripts/build-web.mjs`：读 `FOLIA_IOS_LAYOUT`；sonnet 时把 `overlay/iosSonnet.css` 复制进上游检出并在 `src/index.tsx` 末尾追加带 `folia-ios-sonnet` 标记的块（导入 CSS + 设根标记：只在 Capacitor iOS 或 URL 带 `sonnet=1` 时生效）；注入 17 处 `data-*` 锚点；构建后校验 12 个标记必须落在产物里；第 1 步现在会把上游检出复位到干净的锁定提交再打补丁，补丁文本改动不会重复插入。
- `scripts/build-device-ipa.sh`：新增 `FOLIA_IOS_LAYOUT` / `FOLIA_IPA_NAME` / `FOLIA_IPA_BUILD` 三个环境变量旋钮，打包脚本把布局值透传给 Web 构建，`SOURCE.txt` 记录布局、Sonnet 参照提交与构建号。
- `.github/workflows/device-ipa.yml`：`workflow_dispatch` 输入 `layout`（upstream|sonnet）、`ipa_name`、`build_number`，产物路径改成 `dist/*.ipa`。

## 预览模式的行为差异

- 首屏直接进上游曲库，不再先进 `IosMusic` 独立首页（`mobileDevice` 在 sonnet 构建里折叠成 false，`.ios-return` 按钮隐藏），播放胶囊与歌词舞台沿用上游同一条路径。
- 内容层在系统安全区内再留 12px 视觉边距（`--folia-ios-edge`），背景仍铺满；标题条、目录页头部、居中歌名条、右侧墙面工具、播放胶囊分别按 `env(safe-area-inset-*)` 让位。
- 播放胶囊的整宽悬停层改为放行触摸，只有可见胶囊接收点击；胶囊整体抬到 home indicator 之上。
- 密度分两档（媒体查询，不用 JS 属性，旋转时不会重挂播放器）：窄屏档（宽 ≤700px，竖屏 iPhone / Split View）只把侧栏收进安全区并让面板自己滚动，字号与封面沿用上游；矮屏档（高 ≤520px，横屏 iPhone）才把封面压到 64px、收紧操作按钮与歌单弹窗行距、首页轮播上下留白从 96px 降到 20px；iPad 宽屏两档都不命中，保持上游密度。
- 左下角有 `sonnet 预览` 小角标，用来一眼分辨装的是哪一版；负责人决定采用后可删。

## Windows 侧验证

- sonnet 构建：`tsc` 退出码 0、本次改动相关 0 行；产物 1905 个文件，12 个标记校验全部命中 → `docs/handoff/m3-web-build-sonnet.json`。
- 浏览器实测 `http://127.0.0.1:5199/?sonnet=1`：角标出现、弹窗四边内缩，说明根标记与预览 CSS 都真的生效 → `docs/handoff/sonnet-preview-browser.png`（页面里「本地」页签未禁用，说明 Capacitor 本地库补丁仍在）。
- 默认构建（不带 `FOLIA_IOS_LAYOUT`）：产物 1904 个文件，与上一轮基线一致，且产物里搜不到 `folia-ios-layout` / `--folia-ios-safe-top` / 角标文本 → `docs/handoff/m3-web-build.json`。

## 打包与回退

`device-ipa` 工作流现在有两个 job：推送分支时 `device-upstream` 与 `device-sonnet` 各跑一次 macOS 构建，分别产出工件 `Folia-device-IPA`（`Folia-unsigned.ipa`，旧布局）与工件 `Folia-sonnet-preview-IPA`（`Folia-sonnet-preview.ipa`，新样式）；两个 job 还都 `needs: scan-tests`，整目录扫描单测不过就不出包。手动 Run workflow 时 `layout` 选 `sonnet` 就只出预览包，`ipa_name` / `build_number` 可覆盖默认值。构建号规则改了：两个 job 的 `FOLIA_IPA_BUILD` 默认都取本次 run 序号，两包同号——构建号不同会让后装的那包被当成降级，A/B 与回退就得先卸载，区分两包靠文件名与 `SOURCE.txt` 的 `Layout:` 行。app id 仍是 `top.izuna.folia.ios`，负责人可覆盖安装并与上一版对比，旧布局包保留；重签仍由负责人侧完成。触发方式更正：之前记录的「本机对 `workflow_dispatch` 一律 404」其实是 git 凭据没取到（进程里的 `GIT_CONFIG_COUNT` 让 `git credential fill` 失败，请求带着空 token 打 API）；清掉 `GIT_*` 再取凭据后，`POST /actions/workflows/device-ipa.yml/dispatches` 返回 204、`POST /actions/runs/<id>/rerun-failed-jobs` 返回 201，推送之外的手动触发与重跑失败 job 都可用，工件下载也带这个 Bearer 直接拿到 zip。

已出包（运行 46737451793，run 序号 13，源码 `aac849680dfbe85c1f3d75849847abc0c5588572`，macos-15，`scan-tests` 与两个出包 job 均 success；同号规则已生效，两包 `Build version: 13`，逐项核对见 `docs/handoff/ci-run-46737451793/verify.txt`）：

- 预览包 `dist/Folia-sonnet-preview.ipa`（工件 zip 13,926,483 字节，内层 ipa 14,315,812 字节）：`SOURCE.txt` 记 `Layout: sonnet` + Sonnet 参照提交；解包后 `Payload/App.app/public/assets/main-CIqU6t1Z.css` 同时命中根标记、`--folia-ios-safe-top` 与角标文本；`assets/bootstrap-BXJR4g_j.js` 有 `__foliaSeekCommit` 与「导入目录」，`assets/iosAudioBridge-CAqoGLny.js` 有 `folia-seek`，`assets/localMusicService-DsPdRkQe.js` 有 `pickFolder`；`index.html` 带 `viewport-fit=cover`。这版按设计不含 `IosMusic` 首页，所以没有 `ios-scrubber`，松手基准打点只在旧布局包里齐全。
- 旧布局包 `dist/Folia-unsigned.ipa`（工件 zip 13,926,965 字节，内层 ipa 14,316,109 字节）：`SOURCE.txt` 记 `Layout: upstream`；`assets/bootstrap-BZJyvjEF.js` 有 `ios-scrubber`、`播放进度`、`data-folia-player-bar-layer`，`assets/seekTrace-DTYwMUi7.js` 有 `folia-seek`、`__foliaSeekRelease` 与 `pickFolder`；产物里搜不到 `data-folia-ios-layout` 与角标文本，回退包确实不带预览样式。
- 上一版两包（运行 46730305355，源码 `edb7d79`，构建号 3／2）仍可用；这一版同号 13，比两者都大，装过旧包的设备覆盖安装即可，不需要先卸载。
- 两个包的 `build-device-ipa.sh` 第 4 步都跑过带 12 项布局标记 + 3 项跳转计时标记校验的 Web 构建，校验不过就构建失败，所以包内一定带着对应布局的样式与埋点。
- 两包 `Info.plist` 一致：`CFBundleIdentifier = top.izuna.folia.ios`、`CFBundleShortVersionString = 1.0`、`UIBackgroundModes = [audio]`、`UIDeviceFamily = [1, 2]`（iPhone + iPad）、`MinimumOSVersion = 16.0`、`UIRequiredDeviceCapabilities = [arm64]`；`index.html` 带 `viewport-fit=cover`，安全区样式才有意义。
- 只有文档的那次推送（运行 46742640628，run 序号 14，head `25165f9`）没出包：`scan-tests` 排队 15 分钟（20:52:50 → 21:07:52）被 GitHub 判 `cancelled`，`steps=0`、日志 blob 返回 `BlobNotFound`，也就是根本没拿到 runner，不是代码问题；两个出包 job 因此 `skipped`。用 `rerun-failed-jobs` 重跑又被取消一次（同样 `steps=0`），原因看起来是这个账号同一时刻只有一个 macOS runner 可用——同时并发的运行 46746034083 占着它，排队超过 15 分钟就被取消。结论：macOS job 别并发，一次只发一个 run。
- 同一时间手动 `workflow_dispatch`（运行 46746034083，只选 `layout=upstream`）跑绿了：`scan-tests` success（21:11:17 → 21:20:46）、`device-upstream` success（→ 21:24:12，工件 `Folia-device-IPA`），说明 HEAD `25165f9` 的代码与扫描单测都是好的，只是这一版按输入只出旧布局包（构建号 15），不与任何预览包同号，先别把它和 13／14 号包混着装。
- 交付仍以 run 13 的两个 13 号包为准（HEAD 代码与其一致）；下一次推送（文档改动）会出同号的一对新包，构建号取该次 run 序号，装新的即可。
- 运行 46749313976（run 序号 16，head `f24784f`）：`scan-tests` success（21:29:00 → 21:37:25，工件 `ios-scan-tests`），但两个出包 job 从 21:37:25 起排队 15 分钟同样被判 `cancelled`（`steps=0`，无日志）。当时仓库里只有这一个 run，所以那是 GitHub macOS runner 池本身排队，不是我们的并发问题；结论是出包这步得重试，代码验证靠已经跑绿的 `scan-tests`。
- 手动触发还有两个坑（运行 46753838603 / 46754010319 三个 job 全 `skipped` 就是踩了第二个）：一是 API dispatch 的 `inputs` 值必须全是字符串（布尔会被忽略）；二是两个出包 job 的 `if` 必须带 `always()`——没有它，只要 `scan-tests` 被跳过，依赖它的 job 也一起被跳过，跟 `needs.scan-tests.result == 'skipped'` 无关。已在 `device-ipa.yml` 补回 `always()`，之后可以 `scan_tests=false` 只编一个布局并用 `build_number` 把两包钉成同一个构建号。

## 仍需真机确认（负责人）

1. 松手前后：底部透明层是否不再拦截触摸、可见胶囊是否接得住点击。
2. 胶囊是否高于 home indicator，且不挡列表最后一项。
3. 横版矮屏下专辑/艺术家侧栏是否成为单一滚动区、最后一项与操作按钮是否可达。
4. 歌单选择弹窗最后一项与「创建歌单」按钮在横版下是否可达。
5. 标题与控件是否不再贴边；旋转后播放器是否不重建。
6. 角标要不要保留。

同分支随后接入整目录导入（`docs/handoff/directory-import-round.md`）与松手后音轨跳转延迟埋点（`docs/handoff/seek-latency-round.md`），两者都在这版两个包里；读延迟优先用旧布局包，松手基准打得全。
