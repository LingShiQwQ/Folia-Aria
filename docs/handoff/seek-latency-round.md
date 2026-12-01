# 松手后音轨跳转延迟 · 埋点轮（2026-12-02）

当前工作树已修正两种进度条的事件顺序，以及连续跳转、音轨选择和首次推进的计时。真机复查时关注同一条记录的「松手→提交」「提交→seeking」「seeking→seeked」「seeked→首次推进」。首次推进指定位后媒体时钟开始向前走；实际出声仍由负责人判断。下文记录旧包 build 13 的行为和当时的诊断假设。

对应 `docs/移动端待解决问题.md` 第 3 条。本轮只做计时埋点，不改播放行为：先把「几秒」测出来落在哪个环节，再决定修哪里。

## 记的四个时刻

| 环节 | 打点位置 |
| --- | --- |
| 松手 | `overlay/IosMusic.tsx` Scrubber 的 `onPointerUp` / `onKeyUp` → `markSeekRelease("ios-scrubber", value)` |
| 提交跳转 | `scripts/build-web.mjs` 给上游 `src/App.tsx` 的 `seekMainAudio` 注入 `window.__foliaSeekCommit("player", time)`；锁屏遥控 seek 走 `overlay/iosAudioBridge.ts` 的 `markSeekCommit("remote", position)` |
| 活动音轨定位 | `overlay/seekTrace.ts` 在 document 捕获阶段监听 `seeking` / `seeked` / `waiting` / `stalled` |
| 恢复播放与首次推进 | 同上的 `playing`，以及位置进入目标 ±0.75 秒的第一次 `timeupdate` |

`seekMainAudio` 是界面上所有跳转的汇聚点（播放胶囊、进度条、歌词行跳转、草稿台），所以一处打点覆盖全部入口。走 `window` 上的函数而不是给上游组件加 import，浏览器里该函数不存在，调用是空操作。

## 读数出口

- 真机（侧载 IPA，没有调试台）：Console.app 过滤 `[folia-seek]`。每条媒体事件一行，最后一行是汇总。
- 浏览器 / 模拟器：`window.__foliaSeekDump()` 读文本行，`window.__foliaSeekLog` 读结构化 trace（最近 12 次）。

汇总行长这样：

```
#3 player target=42.00 src=blob tag=a1 ready=3 paused=true dur=210.0 bufferedNear=true audios=a1:blob,paused,t=12.34,ready=3 | a2:empty,paused,t=0.00,ready=0 || 松手→提交 8ms 提交→seeking 15ms seeking→seeked 210ms seeked→playing 1900ms seeked→首次推进 2100ms
```

## 怎么判

- `提交→seeking` 大：请求没被立刻接走。看同一行 `tag=` 与事件行里的音轨标签是否一致，出现「其它音轨 a2」就是请求送给了另一条 deck，不是当前发声音轨。
- `seeking→seeked` 大：WKWebView 自己定位慢。`src=blob` 且 `bufferedNear=true` 还慢，说明不是取数据，是跳转时的重新解码。
- `seeked→playing` 大：定位完但迟迟不恢复播放，指向音频会话／播放状态，而不是媒体定位。
- `seeked→首次推进` 明显大于 `seeked→playing`：状态说在播、声音还没出来，属于出声延迟。
- 出现「未见 seeked」：写入 `currentTime` 后媒体元素根本没开始定位，回到请求是否送给了当前音轨这条线。
- `waiting` / `stalled` 行的时间点能区分「等缓冲」和「等解码」。

## 顺带修的一处 bug

原生 `FoliaAudio.swift` 派发的是 `toggle` 与 `prev`，而 `overlay/iosAudioBridge.ts` 的 `handleCommand` 只认 `togglePlayPause` 与 `previous`，两者落进 `default` 分支报「没处理的命令」。控制中心的 ⏯ 与上一首因此在真机上失败。已补上 `toggle` / `prev` 别名。

## 构建证据（Windows，真机用的开关）

- 默认布局 `VITE_FOLIA_FIXTURE=0 FOLIA_IOS_LAYOUT=upstream npm run web:build -- --no-sync`：`tsc 退出码 0，共 0 行输出`；产物 `app/web` 1904 个文件；`assets/bootstrap-CVqRXZsW.js` 里有 `ios-scrubber`、`__foliaSeekCommit`、`getPlatform`，`assets/seekTrace-DAS4UTA9.js` 里有 `folia-seek`。
- Sonnet 预览 `VITE_FOLIA_FIXTURE=0 FOLIA_IOS_LAYOUT=sonnet`：`tsc 退出码 0`；12 个布局标记与跳转计时标记都在产物里（`assets/main-CIqU6t1Z.css`、`assets/bootstrap-CIJr5C85.js`、`assets/iosAudioBridge-CyURQnjv.js`）。
- `scripts/build-web.mjs` 新增校验：产物里必须同时有 `folia-seek` / `__foliaSeekCommit` / `__foliaSeekRelease`，缺一个就构建失败，埋点不会静默失效。
- 注意：`VITE_FOLIA_FIXTURE=1`（调试台包）会把 `mobileDevice` 折成常量假，整个 IosMusic 首页连带 Scrubber 被摇掉，产物里查不到 `ios-scrubber`。判断埋点是否进包要用真机开关 `VITE_FOLIA_FIXTURE=0`。
- Sonnet 预览布局里没有 IosMusic 首页，松手基准那条线取不到，读 `提交→seeking→seeked→playing` 各段即可；上游进度条的松手与提交在同一次事件里，差值本来就近乎为零。

## 已随包发布（run 46737451793，run 序号 13，head `aac8496`；核对记录 `docs/handoff/ci-run-46737451793/verify.txt`）

- 旧布局包 `dist/Folia-unsigned.ipa`（内层 ipa 14,316,109 字节，`Build version: 13`）：`Payload/App.app/public/assets/bootstrap-BZJyvjEF.js` 有 `ios-scrubber` 与 `__foliaSeekCommit`，`assets/seekTrace-DTYwMUi7.js` 有 `folia-seek` 与 `__foliaSeekRelease` —— 松手基准在这包里取得全，优先用它读数。
- 预览包 `dist/Folia-sonnet-preview.ipa`（内层 ipa 14,315,812 字节，`Build version: 13`）：`assets/bootstrap-BXJR4g_j.js` 有 `__foliaSeekCommit`，`assets/iosAudioBridge-CAqoGLny.js` 有 `folia-seek` 与 `__foliaSeekRelease`（预览布局没有 IosMusic 首页，只有 `提交→…` 各段）。
- 两包 `Info.plist` 均为 `top.izuna.folia.ios`、`UIBackgroundModes: [audio]`、`UIDeviceFamily: [1,2]`、`MinimumOSVersion: 16.0`，锁屏与后台续播的前提条件在包里是齐的。
- 读法：设备用 USB 连 Mac，Console.app 搜 `folia-seek`（原生侧 `FoliaAudio.trace` 把它 NSLog 成 `[folia-seek] #…`）。没有 Mac 可连时，在浏览器里跑 `window.__foliaSeekDump()` 把文本贴回来。

## 仍需真机读数

1. 真机松手一次，把 Console.app 里 `[folia-seek]` 的几行发回来（含汇总行），据此确定修哪一环。
2. 同一首歌连续松手多次、以及拖到很靠后的位置各试一次，看是否只有第一次慢（首次解码）。
3. 确认控制中心 ⏯ 与上一首在补了别名后能用。
