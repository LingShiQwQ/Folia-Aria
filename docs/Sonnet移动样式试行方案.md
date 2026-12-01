# Folia-Aria：先试用 Sonnet 的移动样式

## 这次想看什么

先做一份侧载预览包，让负责人在自己的手机和平板上判断：**保留 Folia 原有曲库、播放胶囊和歌词舞台，采用 Sonnet 的触屏布局后，操作是否连贯，上下是否有足够空间。** 这是待实施方案。原生 UI 重写留到看过这版效果之后再决定。

CSS 能改变布局、留白和触摸命中区域。递归导入文件夹需要改原生选择器与扫描逻辑；松手几秒后音轨才跳转，需要查媒体播放链路。这两项继续独立跟踪，滑块动画的变化不能代表声音跳转已经改善。[移动端待解决问题](移动端待解决问题.md)

## 1. 固定参照，选对要适配的页面

以 Sonnet 开发分支提交 `7bc025c` 为参照，以本项目锁定的 Folia `a82d000` 为移植目标。Sonnet 当前使用设备类型、界面密度和运行平台等属性控制布局。早期文档中的 `data-folia-phone-fit` 已废弃。移入的规则旁注明来源提交和本地改动。[Sonnet 移动样式](https://github.com/Folia-CE/folia-sonnet/blob/7bc025c19827cf8f8683cb6ec27b56c8b5639a47/src/styles/androidPhoneFit.css) · [设备和密度设置](https://github.com/Folia-CE/folia-sonnet/blob/7bc025c19827cf8f8683cb6ec27b56c8b5639a47/src/services/androidPhoneLayout.ts)

目前 Release 包默认渲染自制的 `IosMusic`，上游资料库只在“完整界面”中挂载。直接把 Sonnet CSS 引到这个首页，大部分规则找不到目标元素。建议在构建脚本中增加预览参数 `FOLIA_IOS_LAYOUT=sonnet`：仅在 iOS 且选中该模式时，首屏直接进入上游资料库，沿用同一套播放控件与返回路径。已有原生导入桥、队列、音轨和歌词舞台继续工作。接线通过本仓库的 overlay 和构建补丁维护，便于从干净的上游检出重建。[现有构建入口](../scripts/build-web.mjs) · [当前移动首页](../overlay/IosMusic.tsx)

## 2. 把 Sonnet 的选择器对到实际控件

新建独立的 `overlay/iosSonnet.css`，在上游基础样式之后加载，在文档根设置 iOS 预览标记。先用 `rg` 在固定上游定位每个元素和现有属性；没有稳定属性时，只在所属组件的目标节点补 `data-*`。当前上游检出中未找到下表若干 Sonnet 属性，整份复制会静默失效。

| 首批移植对象 | Sonnet 的做法 | iOS 接线要点 |
| --- | --- | --- |
| 底部播放胶囊 | 全宽悬停层让触摸穿过，可见胶囊接收点击 | 对齐 `data-folia-player-bar-hitbox-host`、`data-folia-player-bar-hitbox` 和可见胶囊。规则限定在 iOS 预览根节点；播放键、进度条保留命中能力，左右透明区域可点到列表。 |
| 专辑、歌手等侧面板 | 矮屏缩短封面，面板作为单一滚动区 | 从 `GridView.tsx`、`GridMap.tsx`、`ArtistGridInfoCutInPanel.tsx` 定位面板和封面，对应 `data-folia-cut-in-panel`、`data-folia-cut-in-cover`。底部为可见播放胶囊让位。 |
| 歌单选择弹层 | 按可用高度约束弹层，允许内容滚动 | 对齐弹层外壳、歌曲列表和底部操作区。横屏时最后一项与操作按钮仍可滚动到达。 |

先移植这三组直接影响操作的规则。歌曲列表和播放器共用 Folia 现有主题；首轮保留可读字号，优先节省封面、空白层和面板占用的高度。Sonnet 对透明命中层的处理可直接对照。[播放条命中区源码](https://github.com/Folia-CE/folia-sonnet/blob/7bc025c19827cf8f8683cb6ec27b56c8b5639a47/src/styles/androidPhoneFit.css#L184)

## 3. 给 iPhone 与 iPad 分配空间

- **安全区与视觉留白分开计算。** 当前 SwiftUI 容器使用 `.ignoresSafeArea()`，Capacitor 的 `contentInset` 为 `never`，Web 入口启用了 `viewport-fit=cover`。首版由 Web 控件层统一消费四边的 `env(safe-area-inset-*, 0px)`。例如标题上方用 `calc(env(safe-area-inset-top, 0px) + 12px)`，底部控制区同理。12px 是本轮建议起点。现有 `max(安全区, 边距)` 在安全区较大时会吃掉额外留白。歌词背景仍可铺满，列表末尾另外预留迷你播放器占用的高度。Sonnet 的 Android 原生 inset 桥解决的是 Android WebView 的取值问题。[Sonnet 安全区实现](https://github.com/Folia-CE/folia-sonnet/blob/7bc025c19827cf8f8683cb6ec27b56c8b5639a47/src/services/phoneInsets.ts) · [当前 iOS 样式](../overlay/iosMusic.css)
- **按可用窗口决定密度。** iPhone 竖屏优先让列表、播放键和返回入口容易触及；横屏高度不足时启用紧凑面板，为封面设置高度上限。iPad 宽屏保留正常密度，分屏变窄时复用窄窗口规则。通过媒体查询响应尺寸变化，避免旋转时重新挂载播放器。限高值先用 `vh`，随后用 `dvh` 覆盖。
- **保持触控路径一致。** 首轮关注“曲库点歌 → 展开播放胶囊 → 进入歌词舞台 → 回到原列表”。同一功能使用同一入口；可见播放键与进度条有独立触摸区域。若仍有明显网页感，记录具体页面和动作，作为是否改原生交互的依据。

## 4. 交付一份可以比较的 IPA

1. 在独立提交中接入预览参数，默认构建仍可产出原布局。让参数经过 Web 构建和 IPA 打包脚本，并记录生效值、Sonnet 参照 SHA 与本仓库提交。
2. 在 Windows 上先运行带预览参数的 `npm.cmd run web:build -- --no-sync`，检查生成的资源是否包含预览样式，并核对根节点设置和组件属性配套。参数接入后这条命令才具有预览含义。
3. 使用已有真机打包脚本生成一次 Release 构建。交付文件命名为 `Folia-Aria-sonnet-preview.ipa`，提高构建号；保持现有应用标识，便于负责人用相同侧载身份覆盖安装。沿用旧布局的包单独保留。
4. 负责人实际使用后决定是否采用。重点看底部透明区会不会抢点击、上下边缘是否舒展、返回曲库是否自然。若方向不合适，下次构建关闭预览参数即可恢复原入口。交付阶段沿用已有构建检查，触屏手感由负责人判断。
