# Repository Guidelines

Folia-Aria 是 Folia 音乐播放器的 iOS / iPadOS 移植。上游 Web 界面负责曲库和同步歌词舞台，Capacitor 桥接 Swift 实现的文件访问、音频会话与锁屏控制。

## 工程结构

- `overlay/` 存放注入上游的 TypeScript、React 和 CSS。`scripts/build-web.mjs` 应用补丁并生成 `app/web/`。修改界面或播放逻辑时，编辑对应的 overlay 或补丁脚本。
- `ios/App/App/` 存放 Swift 插件和应用入口，图标及启动图位于 `Assets.xcassets/`。`test/fixtures/m2/` 提供互相配套的 WAV 和 LRC 测试素材。
- 后续交接文档统一放在 Git 忽略的 `.ai/`。在这里记录当前任务、复现条件和未验证项。

## 构建与本地开发

使用 Node.js 24。在仓库根目录运行 `npm ci`。Windows 上准备一份专用于构建的 `chthollyphile/folia-major` 检出，将其切到 `scripts/build-web.mjs` 中的 `PINNED_SHA`。构建脚本会还原该检出中已跟踪文件的修改。以下命令使用 PowerShell，路径按本机调整。

```powershell
$env:FOLIA_WEB_REF = 'D:\Data\Projects\folia-web-reference'
npm --prefix "$env:FOLIA_WEB_REF" ci
npm run web:build -- --no-sync
npm run web:serve
```

`--no-sync` 仅生成 Web 资源，`web:serve` 用于本地预览。默认构建 Sonnet 布局，设备 IPA 工作流只打 Sonnet 包。在装有 Xcode 的 Mac 上运行 `bash scripts/build-device-ipa.sh`，可在 `dist/` 取得用于重签侧载的 IPA。

## 编码与测试

沿用所在模块的格式。Swift 和 overlay TypeScript 通常使用四空格缩进，类型用 PascalCase，函数和变量用 camelCase。注入上游的补丁与目标文件对齐。Web 构建包含 TypeScript 类型检查。

- JavaScript 回归测试使用 Node 测试运行器，文件名采用 `*.test.mjs`。运行 `node --test test/seek.test.mjs` 检查拖动事件顺序和播放时钟。
- Swift XCTest 位于 `ios/App/AppTests/*Tests.swift`。推送到 `master` 或 `codex/device-ipa-handoff` 会触发 `device-ipa.yml`，构建 Web 并运行目录扫描和系统播放进度单测，通过后打包 Sonnet IPA。
- 需要排查交互问题时，在 Actions 手动运行「iOS 模拟器验收」。触控手感、布局和实际出声时刻由负责人在真机确认。

## 提交与拉取请求

提交标题沿用中文动词短句，例如「统一 iOS 曲库入口」。PR 写明影响平台、复现步骤、已运行的测试及待真机确认的行为，并关联相关议题。布局变更附设备尺寸和截图，歌词时序问题注明测试曲、跳转时间点和预期歌词。
