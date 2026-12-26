<p align="center">
  <img src="ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png" width="96" height="96" alt="Folia-Aria 应用图标">
</p>

<h1 align="center">Folia-Aria</h1>

<p align="center"><strong>在 iPhone 和 iPad 上听本地音乐，看全屏同步歌词。</strong></p>

<p align="center">
  <a href="#获取与安装">获取与安装</a> ·
  <a href="#导入音乐">导入音乐</a> ·
  <a href="#从源码构建">从源码构建</a> ·
  <a href="#ai-使用披露">AI 使用披露</a> ·
  <a href="https://github.com/LingShiQwQ/Folia-Aria/issues">反馈问题</a>
</p>

**Folia-Aria 是 [Folia-Major](https://github.com/chthollyphile/folia-major) 的非官方 iOS / iPadOS 移植版**，由社区独立维护。移动端页面设计参考了 [Folia-Sonnet](https://github.com/Folia-CE/folia-sonnet)，包括底部播放条、曲库面板和小屏布局。

你可以从系统「文件」中选择已有的音乐目录，保留原来的文件夹结构，在封面墙上浏览专辑和歌曲。打开播放页，歌词随音乐滚动。锁屏或切到其他应用后，仍可通过系统的「正在播放」控制音乐。

## 主要功能

| 功能 | 在 Folia-Aria 中可以做什么 |
| --- | --- |
| 本地曲库 | 递归扫描文件夹，读取歌名、歌手、专辑、内嵌封面和歌词。重新扫描同一目录时，按相对路径更新已有记录。 |
| 歌词与画面 | 在全屏播放页查看跟随进度滚动的歌词和动态背景。歌词源提供译文或罗马音时，可与原文分行显示。 |
| 曲库浏览 | 在 Bravais 封面墙上点按展开歌曲，或拖动 Grid 六边形网格浏览歌单。横竖屏分别调整面板和控件位置，为刘海、圆角和底部手势区留出空间。 |
| 播放队列 | 打开播放页底部面板的「播放列表」，在歌曲上左滑，选择「下一首播放」「移到队尾」或「从队列中删除」。右滑收起。移出队列不会删除音乐文件。 |
| 系统播放 | 本地音乐默认由原生播放器播放。支持后台续播，可在锁屏界面和控制中心播放、暂停、切歌或拖动进度条。 |
| 在线匹配 | 在网易云音乐和 QQ 音乐中搜索与本地歌曲匹配的版本，预览并选择要保存的歌曲资料、封面和歌词。 |

## 获取与安装

当前提供**未签名的 IPA 预览包**，适用于运行 **iOS 16.0、iPadOS 16.0 或更高版本**的设备。

1. 登录 GitHub，打开 [IPA 构建记录](https://github.com/LingShiQwQ/Folia-Aria/actions/workflows/device-ipa.yml)，选择 `master` 分支最近一次成功的构建。
2. 在页面底部的 **Artifacts** 下载 `Folia-Aria-sonnet-preview-IPA`，解压得到 `Folia-Aria-sonnet-preview.ipa`。
3. 使用自己的签名和侧载工具为 IPA 签名后安装。若构建产物已过期，可[从源码构建](#从源码构建)。

## 导入音乐

1. 在「文件」中准备一个音乐文件夹。可以直接选择已有目录，也可以在首次启动后把歌曲放到「我的 iPhone」或「我的 iPad」下的 `Folia-Aria/Music`。
2. 如果已有 LRC 歌词，将歌词和音频放在同一目录，并使用相同的文件名，例如 `夜航.flac` 和 `夜航.lrc`。
3. 打开曲库的「本地」页，选择「导入文件夹」。在 Bravais 中可从「更多」菜单进入。选中音乐所在的根目录，扫描完成后即可在「全部歌曲」里点播。

**导入文件夹时，音乐仍留在原处。** 应用保存目录授权和歌曲索引，播放时读取原文件。移动文件或撤销访问权限后，可能需要重新选择目录并扫描。离线收听前，请先确认云端文件已下载到设备。

单次扫描最多导入 **2,000 首**。如果曲库更大，可以分别选择几个子目录，分批导入。

### 补全歌词和封面

播放本地歌曲时，在播放面板的「本地」页选择「匹配歌词」或「匹配元数据」。搜索歌名或歌手，在预览里确认要更新的内容，再点「应用到此歌曲」。只匹配歌词时，保持元数据和封面开关不动即可保留原资料。

应用先保存到曲库，再将可用的 `metadata.json`、`lyrics.lrc` 和封面图片导出到「文件」中的 `Folia-Aria/Matches`。导出失败的项目可以单独重试，原音频文件保持不变。

在线匹配会向相应的第三方服务发送搜索词或歌曲标识。匹配结果和可用性取决于来源、网络和账号状态。

## 项目来源与实现

感谢 Folia-Major 和 Folia-Sonnet 的作者及贡献者。

| 来源 | 作用 |
| --- | --- |
| [Folia-Major v0.8.5 · chthollyphile](https://github.com/chthollyphile/folia-major/tree/5e539b7f8655045241d56353c8cdf1b748be712b) | 提供曲库、播放界面、歌词渲染和可视化等核心 Web 功能。构建脚本取用固定版本，在其上应用 iOS 补丁。 |
| [Folia-Sonnet · Folia-CE](https://github.com/Folia-CE/folia-sonnet/blob/7bc025c19827cf8f8683cb6ec27b56c8b5639a47/src/styles/androidPhoneFit.css) | 提供移动页面设计参考。Aria 根据 iPhone、iPad 的屏幕比例、触控方式和安全区重新适配布局。构建产物名中的 `sonnet` 指这套布局。 |
| [Folia-Aria 的 iOS 实现](ios/App/App/) | 通过 Capacitor 连接包内 Web 页面与 Swift。Swift 管理系统文件选择器、目录授权、封面缩略图、AVPlayer、音频会话和系统媒体控制。 |

本仓库维护 [移动端组件和样式](overlay/)、[构建与补丁脚本](scripts/) 及 [iOS 工程](ios/App/)。[Web 构建脚本](scripts/build-web.mjs) 将适配代码注入上游检出，生成 `app/web/`，再同步到 iOS 工程。修改界面时请编辑对应的组件或补丁，重新构建会覆盖生成文件。

当前移植以本地音乐为主。依赖桌面运行环境的功能、第三方扩展和在线音源与上游的支持范围可能不同。遇到 iOS 相关问题，请优先在[本仓库的 Issues](https://github.com/LingShiQwQ/Folia-Aria/issues) 反馈。

## 从源码构建

### 在 macOS 上生成 IPA

需要 Git、Node.js 24、npm 和装有 iOS SDK 的 Xcode。在终端运行以下命令。

```bash
git clone https://github.com/LingShiQwQ/Folia-Aria.git
cd Folia-Aria
bash scripts/build-device-ipa.sh
```

[打包脚本](scripts/build-device-ipa.sh) 会在临时目录取用锁定版本的 Folia-Major，安装依赖、构建 Web 资源并编译真机版本。默认输出 `dist/Folia-Aria-sonnet-preview.ipa`。包内的 `Payload/App.app/SOURCE.txt` 记录了源码版本、上游版本、布局和构建号。

### 在 Windows 上预览 Web 界面

在本仓库根目录打开 PowerShell，使用 Node.js 24。首次运行时为 Folia-Major 准备独立的构建目录。

> [!WARNING]
> 构建脚本会还原上游检出中已跟踪文件的修改。请将 `FOLIA_WEB_REF` 指向专用副本，避免丢失正在开发的改动。

```powershell
npm ci
$env:FOLIA_WEB_REF = Join-Path $PWD '.ai/folia-major-build'
$ref = '5e539b7f8655045241d56353c8cdf1b748be712b'
git init "$env:FOLIA_WEB_REF"
git -C "$env:FOLIA_WEB_REF" fetch --depth 1 https://github.com/chthollyphile/folia-major.git $ref
git -C "$env:FOLIA_WEB_REF" checkout --detach FETCH_HEAD
npm --prefix "$env:FOLIA_WEB_REF" ci
$env:VITE_FOLIA_FIXTURE = '0'
npm run web:build -- --no-sync
npm run web:serve
```

打开 [本地预览](http://127.0.0.1:5173/?sonnet=1) 查看移动端布局。`VITE_FOLIA_FIXTURE=0` 关闭测试曲和调试面板，`--no-sync` 跳过与 iOS 工程的同步。浏览器预览无法验证系统文件授权、后台音频和锁屏控制。

### 测试与反馈

在仓库根目录运行 `node --test test/*.test.mjs` 执行 JavaScript 回归测试。[设备构建工作流](.github/workflows/device-ipa.yml) 在打包前运行目录扫描、系统播放进度和签名资源包的 XCTest。另可手动运行 [iOS 模拟器验收](https://github.com/LingShiQwQ/Folia-Aria/actions/workflows/ios-simulator.yml)。

反馈问题时，请附上设备型号、系统版本、构建号和复现步骤。界面问题请注明使用 Bravais 还是 Grid、横屏还是竖屏。歌词同步问题请注明音频格式、歌词来源、跳转时间点和预期显示的歌词。

## 目前已知问题

1. Bravais和Lattice界面**极其频繁**出现UI重启的现象，不建议使用。
2. 从流媒体平台获取歌词、元数据、封面目前只支持网易云音乐、QQ音乐和AMLLDB。
3. 获取封面时，提示获取失败，但实际上已经获取成功了。
4. 由于性能问题，目前**画布默认分辨率为0.75x**。（需要更多数据，做优化）
5. 不支持插件功能。（预期在未来加入）
6. 不支持配置AI API，因此无法使用相关功能。（预期在未来加入）

## AI 使用披露

**Folia-Aria 的移植工作大量使用了 AI。** AI 参与了方案分析，编写和修改了 Swift、TypeScript、React 组件、CSS、构建脚本及测试，也参与了录屏分析、故障排查、代码审查和本 README 的绝大部分撰写。

项目维护者提出需求、决定功能取舍、提供真机反馈，并对发布内容负责。AI 生成的实现和分析可能存在错误。自动化测试通过只说明覆盖到的场景符合预期，触控手感、长时间播放、设备发热和音画同步仍需在真机上验证。

以上披露仅针对 Folia-Aria 的移植与维护工作。两个上游项目的开发方式请以各自的说明为准。

## 许可证

本项目采用 [GNU Affero General Public License v3.0](LICENSE)（`AGPL-3.0-only`）。请确保你有权使用相关音乐、歌词与封面，并遵守相应服务的使用条款。

## 碎碎念环节

项目只是一时兴起想做的（），因为我本身想要个好看点的iOS端的本地播放器，然后PC端Folia用的比较多，所以就想vibe个移动端移植，方便点。至少我基本天天会用的喵＞_＜
