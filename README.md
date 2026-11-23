# B 站自动高倍速：现成项目调研与落地

需求：B 站网页播放器自带倍速上限 2.0×；长按 → 键能临时提速但一松手就回去，
不想一直按着，希望设一次就持续保持更高倍速（3× / 4× 及以上），跨视频、跨分 P 都保持。

> v2.2 追加（2026-11-15）：在倍速基础上加「自动跳过片头 / 片尾」，秒数自定义；
> 自动连播下一集时同样生效。设计与验收见「二·补」。当前扩展版本 **2.2.1**，
> 已装在 Chrome `Default` 配置（解压目录即本仓库 `extension/`）。
>
> v3.0 追加（2026-11-18）：扩成**全站通用**——任意网站的视频页都能 0.25×–16×，
> 悬浮球/面板/快捷键在全部站点可用；B 站专属的「切下一集、连播跳片头、播放器倍速标签同步」保留。
> 当前版本 **3.0.0**，已同时装在 **豆包浏览器** 与 **Chrome**（同一份解压目录，两个浏览器共用）。
> 改动与验证见「三·补」。


> v3.2 追加（2026-11-23）：修 v3.1 的漏判 —— 「暂停后出现过任何输入」这种无上限标记
> 会让「暂停后滚一下页面」把后续耳机命令当成用户意图。判据改为「暂停之后 1.5 秒内的
> 播放器点击 / 播放键」，并取消默认的「耳机键再按一次放行」。详见「二·补3」。
>
> v3.1 追加（2026-11-23）：修「已经暂停的视频过一会儿自己又开始播」。
> 真因是**蓝牙耳机的 AVRCP Play**（不是 B 站自动续播）：macOS 日志里 24 小时收到
> 15 条 Pause / 15 条 Play，且多条 Play 是**用户没按任何键就自己来的**
> （距上次 Pause 143s / 334s / 1714s）。Chrome 收到 Play 就会回调页面的
> `navigator.mediaSession` play handler，B 站注册了这个 handler ⇒ 视频被拉起。
> 旧版守卫只记「1.5 秒内有过输入的暂停」，耳机按下的暂停根本记不住，因此拦不住。
> v3.1 改法：暂停后按「有没有出现真人输入」判定，零输入被拉起一律按回去；
> 新增可见开关「暂停锁」（默认开）。回归 8 条臂 + mediaSession 链路 4 条臂全绿。

## 一、结论：有，而且不止一个

调研方式：GitHub REST API 四路检索（英文/中文/updated）共 45 个去重候选，
逐个取元数据 + README，并用 codeload 把 6 个重点仓库整包拉下来读源码（本机 macOS 可直连 github API / codeload）。
查证日期 2026-11-06。

### 能直接满足需求的成熟方案（按推荐度排序）

| 项目 | 形态 | 星/活跃 | 倍速范围 | 是否持久自动 | 依据 |
|---|---|---|---|---|---|
| **Yiheng-Hu-Henry/bilibili-speed** ⭐主选 | Chrome/Edge 扩展 MV3 | 2★，2026-11-03 新建 | 0.25×–16×，**默认 3×** | 是 | `extension/src/main.js:13` DEF=3；`:38` 覆写 `HTMLMediaElement.prototype.playbackRate` setter；`:89` 监听 play/ratechange/loadedmetadata；`:96` 500ms 轮询兜底；`bridge.js` 用 `chrome.storage.local` 记忆配置 |
| **ChrAlpha/bili-overdrive** | 油猴脚本 v2.1.0 | 5★，2026-07-23 | 0.25×–16×，预设含 3× | 是 | `bili-overdrive.user.js` 头部 metadata；`Object.defineProperty(proto,'playbackRate')` 锁住倍速；GM_setValue 记忆；`ratechange`/`loadedmetadata` 兜底；自带倍速菜单原位接管 |
| **timerring/BiliSpeedUp** | 油猴脚本 + Chrome 扩展双形态 | 24★，2025-11 | 0.07×–10× | 是 | `src/config/index.js` MAX_SPEED=10；`core/storage.js` localStorage 记忆；`core/video-monitor.js` MutationObserver 换视频重新应用；`dist/BiliSpeedUp.user.js` node --check 通过 |
| **huoyalong/BilibiliSpeedController** | Chrome 扩展 MV3 | 2★，2026-05 | 0.25×–16×（12 预设） | 是 | `content.js` MAX_RATE=16、MutationObserver + ratechange/loadedmetadata + `chrome.storage` 记忆 |
| **xxxily/h5player** | 通用 HTML5 视频油猴脚本 | 3797★，2026-08 | 无级调速 | 是 | README「Endless speed control / Speed control memory」，C 加速 / Z 恢复，覆盖 B 站等全部 H5 站点 |
| **the1812/Bilibili-Evolved** ⭐最成熟 | B 站综合增强脚本（需油猴） | 31019★，2026-11-05 | 「扩展倍速」0.0625×–16×，默认新增 2.5×/3.0× | 是 | 默认分支是 `master`（不是 main）；`registry/lib/components/video/player/extend-speed/index.md` 明写「突破原有播放倍数的上限」、可任意自定义；`remember-speed/index.md` 明写「跨页共享倍速、按视频分别记忆」；另有 `plugins/video/player/speed` 倍速快捷键插件 |

### 组合建议（油猴社区的标准答案）

Bilibili-Evolved 把这件事拆成了**两个独立组件 + 一个插件**，正好对应用户需求的两半：

- 「扩展倍速」`extend-speed` → 往菜单加 2.5× / 3.0× / 任意值（0.0625–16），解决「>2×」；
- 「记忆倍速」`remember-speed` → 跨页共享 / 按视频分别记忆，解决「不用每次都设、不用一直按键」；
- 「快捷键扩展 - 视频倍速」`plugins/video/player/speed` → 临时微调、清除记忆。

官方文档还明确警告「不推荐 >3.0×」（原生播放器未针对超高倍速优化，可能音画不同步 / 卡顿 / 声音消失）。
**本机没装 Tampermonkey**，所以主推免装管理器的 Chrome 扩展；若用户以后装了油猴，这套组件是生态里最成熟的替代。

### 只加菜单项、不解决"自动保持"的小项目（可参考，不推荐直接用）

`mark-x64/bilibili-speed-enhancer`（往菜单塞 3.0x/4.0x，点一次生效，切集易被重置）、
`Boy-yehuahua/BiliBili-Playback-Speed-Plugin`（最高 4×，2023 年后未更新）、
`lgldlk/bilibiliRateChange`（10★，README 仅一句）、
`xjuzhi/BilibiliCustomSpeed`（作者自述「考研看课，嫌 2 倍速太慢」）、
`ZhangTainan/skip-bilibili`（2022，还带跳过充电鸣谢）、
`Mzying2001/bilibili_speed`（1★）。

### 客户端/桌面端方案（本机 macOS 不适用，仅登记）

- `Q295746337/bilibili-speed-controller`（Python + CDP 改 B 站 Electron 客户端 app.asar，0.1–16×，
  带「持久倍速」MutationObserver；但 Release 是 Windows exe）→ 本机 Intel Mac 不能用。
- `257500691/bilibili-longpress-speed`（C#，长按左键临时倍速）→ **正是用户不想要的「一直按着」形态**，排除。
- `Tzhanq/speed`（PotPlayer 长按模拟 B 站效果）→ 同样排除。
- `realzza/bilibili-accelerator`（638★）、`a0972199950/biboost` 等是**网络 CDN 加速**（解决卡顿），不是播放倍速，别选错。

## 二、为什么这些方案能"自动保持"

三个技术要点（都在源码里核过，不是 README 宣传语）：

1. **覆写 `playbackRate` setter**：B 站播放器在切集/切清晰度/点原生倍速菜单时会把
   `video.playbackRate` 写回合法区间（≤2）。扩展在 `document_start` + `world: MAIN` 注入，
   `Object.defineProperty(HTMLMediaElement.prototype,'playbackRate',...)`，任何外部写入都被换成用户设定值。
   见 `extension/src/main.js:33-59`。
2. **事件 + 轮询双兜底**：监听 `play/playing/ratechange/loadedmetadata/canplay/emptied/seeking`，
   外加 500ms `setInterval` 检查并纠正，防止播放器绕过属性直接改。见 `main.js:89-100`。
3. **持久化记忆**：配置存 `chrome.storage.local`（扩展）/ `GM_setValue`（油猴）/ `localStorage`（BiliSpeedUp），
   换视频、刷新、开新标签页都自动套用，不需要再按任何键。

## 二·补、v2.2 的「跳片头 / 片尾」是怎么做的

| 能力 | 做法 | 失败时的兜底 |
|---|---|---|
| 识别换集 | `location.pathname + ?p=N` 作为视频身份；轮询发现身份变化就重置「本集只跳一次」的标记 | 同 URL 内换源（极少见）识别不到，但 B 站番剧/多P连播都会改 URL |
| 跳片头 | 播放中且 `currentTime < introSec` 时 seek 到 `introSec`，每视频一次 | 若 B 站记忆播放已恢复到更后面，则不回退（只在 `currentTime` 更小时才跳） |
| 跳片尾 | `duration - currentTime <= outroSec` 时先点「下一集」按钮，再试选集列表的下一项 | 点不到就 seek 到 `duration - 0.15`，让 `ended` 触发 B 站自动连播 |
| 「只在连播」 | `sessionStorage` 记当前标签页的上一个视频 ID，ID 变了就 `seq+1`；`seq≥1` 才跳片头 | 整页刷新时同 ID 不涨序号，换集才涨 |
| 避免误伤 | 仅播放页/含 `.bpx-player-container`；视频宽度 ≥200px；`duration` 有限（排除直播）；太短的视频不执行片尾 | — |

注意两点：
1. **片尾能不能自动进下一集，取决于 B 站播放器设置里的「自动连播」**。扩展只是把片尾提前结束；若自动连播是关的，会停在结束页。
2. B 站番剧自带的「跳过 OP」如果也开着，两者可能都触发；片头秒数按你自己的习惯设即可，重复跳不会把进度拉回去（只会往设定的秒数前进）。

## 二·补2、v3.1：暂停后自己又播放，真因是耳机而不是 B 站

### 证据链（全部可复算）
| 环节 | 证据 |
|---|---|
| 耳机确实在发命令 | macOS 日志 24h：`Received AVRCP Pause` 15 条 / `Received AVRCP Play` 15 条，设备 `A4:40:3D:9D:60:0A`（Baseus Bowie M2s Pro） |
| 有「没人按键也来的 Play」 | 距上次 Pause **143s / 334s / 1714s** 的 Play 各一条，说明不是用户按的 |
| 命令真的落到浏览器 | `mediaremoted` 日志把 now-playing 归属固定为 `client-com.bot.pc.doubao.browser-19901`（豆包浏览器），Play 后立刻 Posting `IsPlayingDidChange` |
| 页面侧落点是 mediaSession | 复刻实验：页面若注册 `mediaSession.setActionHandler('play')`，外部 Play 回调它 → 视频被拉起（`paused: true → false`）；换成闸门代理后 handler 仍能注册，但外部 Play 被裁决拦下，视频保持暂停 |

### 旧守卫为什么没拦住
旧逻辑只在「暂停发生在 1.5 秒内有过 DOM 输入」时才记忆这次暂停。耳机按下的 Pause 没有 DOM 输入 ⇒ 没记住 ⇒ 后面耳机发 Play 时无人拦。日志里 Pause→Play 间隔 2s/6s/17s 那些正好落在这个盲区。

### v3.1 改法
- 判断依据换成「**暂停之后**有没有出现真人输入」，与「离上次输入多久」解耦；
- B 站主视频只要被暂停就上锁，零输入被拉起即按回原位置并提示；
- 用户自己点播放 / 换集 / 播完 / 换源一律自动解锁，不误伤；
- 新增可见开关「暂停锁」（扩展弹层，默认开）；
- 耳机键不会变死键：**被拦下后 6 秒内再按一次就放行**（误触/双连切换与「我真要播」用这个区分）；
- 采用**闸门**而不是把 mediaSession 换空壳：页面照旧能注册 play/pause，**耳机暂停键仍然可用**，只有「零输入的 Play」被拦。

### 现场复查工具
`bash tools/avrcp-watch.sh 24h` —— 只读系统日志，打印耳机的 Play/Pause 时间线，
并把「距上次 Pause >30 秒的 Play」标成**自发播放**。24 小时实测：
30 条命令里有 **10 条自发播放**，最长一次距上次暂停 1714 秒。

### 验收
`node tests/pause-lock-regress.mjs` → 8/8；`node tests/mediasession-chain-regress.mjs` → 5/5；
`node tests/double-press-regress.mjs` → 6/6（双按放行）；`node tests/headset-pause-still-works.mjs` → 4/4（暂停键没被废掉）；
`node tests/multi-video-regress.mjs` → 4/4（小窗预览不被主视频的锁连坐）。
含负向臂：无守卫时缺陷可复现、`pauseLock:false` 时外部 Play 照旧生效。



## 二·补3、v3.2：为什么 v3.1 装了还是会被拉起来（真因）

v3.1 的判据是「**暂停之后出现过任何真人输入**就放行」。这是一个没有时间上限的布尔标记：
你按耳机暂停 → 随后滚动页面 / 点一下笔记 / 敲键盘 → 标记永久为真 →
几十秒后耳机白发一条 Play，就被当成「你自己要播」放行。

三个具体漏洞，全部实测复现：

| 漏洞 | 复现 | v3.2 的修法 |
|---|---|---|
| 输入标记无时间上限 | 暂停 → 滚一下页面 → 等 20 秒 → 外部 Play → **视频被拉起** | 改成「输入序号 + 上锁快照」：只有暂停**之后**产生的**新**操作、且发生在 1.5 秒内才算数 |
| 滚动也算「用户输入」 | `wheel` 被计入 | 只认「在播放器上点击」与「播放控制键（空格/K/J/L/←→）」 |
| 「6 秒内再按一次放行」被抖动命中 | 设备连发 4 次 Play → 第 2 次就被放行 | 该通道改为**默认关闭**（弹层「允许耳机键继续播放」可开）；默认下 4/4 全拦 |

另外补了一条不依赖事件的兜底：`pollGuard` 每 60ms 检查「锁着 + 零输入 + 在播」就按回去。
即使播放器绕过 `play` 事件或 `mediaSession` 根本不回调，也拦得住。

### 怎么确认跑的是 v3.2
打开 B 站视频页，F12 控制台应有一行：
```
[全站倍速] v3.2.0 · 暂停锁 on · B站
```
没有这一行 = 扩展还是旧代码（去 `doubao://extensions` 点刷新）。

### 取舍说明
默认「耳机键不能继续播放」是刻意的：耳机双连时它会在几秒内连发 Play，
任何「再按一次放行」的通道都会被抖动当成用户意图。想继续看就点播放器画面或按空格。


## 二·补4、v3.3：为什么「改了三次都没生效」——先说结论

前三轮（v3.1 / v3.2）的修复**一次都没进到浏览器里**。

| 时刻 | 事件 |
|---|---|
| 11-23 01:03 | v3.1 写入磁盘 |
| 11-23 06:21 | 豆包浏览器启动，装载扩展 → **跑的是 v3.1** |
| 11-23 13:49 | 我开始改 v3.2（磁盘变了，浏览器不知道） |
| 11-23 14:05 | v3.2 写入磁盘 |
| 11-23 15:22 | v3.3 写入磁盘 |
| 11-23 17:06 | 浏览器才第一次重启 → 但仍早于我 17:14 的最后一次改动 |
| 11-23 17:16 | 我写了个「重启脚本」，但它 `pkill` 匹配的是子进程路径，**主进程根本没死**（pid 13234 一直没变），却打印「✅ 浏览器已启动」 |
| 11-23 17:31 | 改成「kill 主进程 → 验证 pid 变化」后，才第一次真正重启成功（13234 → 16063），版本戳终于从 3.3.0 变成 3.3.1 |

**未打包扩展只在「加载 / 重新加载」那一刻读磁盘。** 之后改多少次文件，页面跑的都是那一份。
所以「依旧失败」不是修法无效，而是**跑的始终是 11-23 01:03 那一版**。

### 现在怎么确认跑的是哪一版

```bash
bash tools/verify-live.sh         # 看跑的是哪一版
bash tools/reload-extension.sh    # 需要更新时真重启并自动校验
```

`reload-extension.sh` 会用 **pid 是否变化** 作为「真的重启了」的硬证据——
上一版脚本 `pkill` 匹配子进程路径，主进程没死却报成功，这是第三次「改了没生效」的根因。

`verify-live.sh` 会对比「磁盘上的版本」与「扩展自己写进 storage 的版本戳」（`bili3xRuntime.version`）。
输出 `✅ 一致` 才算真的生效。

页面侧还有两道可直接看的标记：
- 控制台：`[全站倍速] v3.3.0 · 暂停锁 on · B站`
- 悬浮球悬停提示：`全站倍速 v3.3.0 · 暂停锁开`

### 改完代码后怎么让它生效（二选一）

```bash
bash tools/reload-extension.sh   # 自动重启浏览器并校验（会关掉当前窗口）
```
或手动：`doubao://extensions` → 「全站倍速」卡片上的刷新按钮 → 回页面按 ⌘R。

### v3.3 真正修的东西（v3.2 之上）

| 漏洞 | 后果 | v3.3 修法 |
|---|---|---|
| 锁身份用完整 URL | B 站点评论改 hash、SPA 换 `vd_source/spm`，几十秒后身份对不上 → **锁自己解掉** | 改成 `origin + pathname + ?p=N`，忽略 hash 与一次性参数 |
| `emptied` 直接解锁 | 切清晰度 / 播放器重挂 / HLS 重载都发 `emptied` → 锁白送 | 改成「挂起」：等同一视频重新就绪后按新位置继续守 |
| 假 `ended` 也解锁 | 播放器出错时会抛假 `ended` | 只有 `v.ended === true` 或真的播到结尾 2 秒内才解锁 |
| `<video>` 被整个替换 | 换清晰度后锁指向的元素消失 | `pollGuard` 发现元素失联时重新指向新元素（`rebase`） |

回归：`lock-events`(假 ended/emptied 不解锁) 5/5、`lock-survives-reinit`(换源+hash 变化后仍拦) 3/3，
其余 7 套保持全绿。

### 生效方式（v3.3 起用工具确认，别再靠肉眼）
```bash
bash tools/verify-live.sh        # 看跑的是哪一版
bash tools/reload-extension.sh   # 需要更新时重启浏览器并自动校验
```

## 三、本机落地（已放到本目录）

- `extension/` —— 主选：`Yiheng-Hu-Henry/bilibili-speed` v2.0.0 完整扩展目录，**已本地改造升级到 v2.1.0**。
  权限仅 `storage` + `*.bilibili.com`，无网络请求、无账号读取（源码里无 fetch/XHR）。
  默认 3×，可在弹层滑到 16×，带总开关、悬浮球、保持音调（preservesPitch）、Alt+3 开关、↑↓ 调速。
  **v2.1.0 改动**：悬浮球「单击」不再切换开关，而是弹出「倍速调节面板」——面板内含滑块、7 个预设、
  ±0.25 微调、数字输入、总开关；面板跟随 `document.fullscreenElement` 挂载，**全屏播放时也能直接调倍速**，
  不必退出全屏去点扩展图标。单击面板外自动收起；面板里点开关仍可一键停用/恢复。
  保留原有：悬浮球滚轮调速、拖动移位、双击复位、Alt+3 开关、Alt+↑↓ 调速、弹层设置。
  v2.0.0 原件完整备份在 `extension-backup-2.0.0/`，回滚只需把该目录内容拷回 `extension/`。
  验证：无头 Chrome + CDP 真实 DOM 交互 19 条断言全过（含负向对照：单击确实不再切开关/不改倍速）。
  **v2.2.0 改动（2026-11-15）**：新增「自动跳过片头/片尾」，秒数可自定义。
  - 片头：视频开始播放后，若当前进度仍在设定秒数以内，自动 seek 到设定秒数；每个视频只跳一次，手动回拖不会再次被拽走。
  - 片尾：剩余时间进入设定秒数后，优先点播放器/选集列表里的「下一集」；点不到就 seek 到结尾，交给 B 站「自动连播」接手。
  - 只在连播时跳片头：默认关；打开后同一标签页连续播放的第 2 个及以后视频才跳片头（识别靠 sessionStorage，整页刷新也能接上）。
  - 护栏：只在 `/video/`、`/bangumi/play/` 等播放页或存在 `.bpx-player-container` 时生效，首页悬停预览、小尺寸视频不跳；直播（duration=Infinity）不跳；视频太短（片尾秒数吃掉半段）不跳。
  - 配置项：`introSkip` / `introSec`（默认开、15 秒）、`outroSkip` / `outroSec`（默认开、20 秒）、`chainOnly`（默认关）。
  - 验证：本地假视频页 13 条断言全过（跳片头 10s、回拖不重跳、跳片尾、仅连播首集不跳/次集跳、面板与弹层控件）；
    另把 `main.js` 注入真实 B 站视频页（BV1GJ411x7h7）实测：倍速 3× 生效、片头 30 秒从 2.7s 跳到 33.6s、片尾 20 秒从 205s 跳到结尾并 `ended`、悬浮面板正常打开。
  **v2.2.1 改动（2026-11-15）—— 去掉跳转延迟**：
  - 片头不再等 `playing` + 500ms 轮询，改为 `loadedmetadata / canplay / play / seeked / timeupdate` 事件驱动，并在 **metadata 阶段、视频开始播放之前**就 seek 到设定秒数。
  - 轮询兜底从 500ms 收紧到 60ms；片尾在剩余时间刚进入设定值时即触发，不再多播半秒。
  - 实测同一课程页：旧版 `playing` 后约 72ms 才 seek，且 seek 后缓冲约 1.6s 才恢复画面；v2.2.1 在 `playing` 时 `currentTime` 已是 15.04s，**片头 0 帧、无二次缓冲卡顿**。
- `bilibili-speed-upstream.zip` —— 作者打包原件，便于对照。
- `userscripts/bili-overdrive.user.js` —— 备选 1：油猴版（无扩展时用，或用于未登录状态被锁倍速）。
- `userscripts/BiliSpeedUp.user.js` —— 备选 2：24★ 双形态项目，0.07–10× + 滚轮/触控板调速。

安装（Chrome 已装在本机 `/Applications/Google Chrome.app`）：
1. 打开 `chrome://extensions`，右上角打开「开发者模式」。
2. 点「加载已解压的扩展程序」，选本目录下的 `extension/` 文件夹。
3. 打开任意 B 站视频页，播放器右下角出现「3x」悬浮球即生效；**点悬浮球弹出倍速面板**（全屏内也能调），滚轮调速。
4. 想改默认倍速：在悬浮球面板里拖滑块/点预设，或点扩展图标在弹层里输入；配置自动记忆，之后每个视频都按新值来。
5. 跳片头/片尾：扩展弹层底部「自动跳过」里分别开关、改秒数；悬浮球面板里也有「片头/片尾」两个开关和秒数。默认**片头 15 秒、片尾 20 秒都开启**，每个视频只跳一次。
   如果不想让单独点开的视频也跳片头，勾上「只在连播时跳片头」。

升级已有安装：改完源码后到 `chrome://extensions` 找到本扩展，点卡片上的「重新加载」；已保存的倍速/跳过配置会保留（旧配置缺的新字段自动补默认值）。
**注意**：重新加载扩展不会替换已经打开的 B 站页面里的旧脚本，站内切 P / 点下一集也不会重新注入；
必须把 B 站标签页**整页刷新一次**（⌘R / F5），页面才会跑新代码。

回滚：在 `chrome://extensions` 里移除该扩展即可，不改 B 站任何数据、不改浏览器配置。

## 三·补、v3.0 全站通用版（2026-11-18）

需求：把只服务 B 站的倍速扩展，改造成「任何播放视频的网页都能用」，并同时装在豆包浏览器与 Chrome。

### 改了什么

| 项 | v2.2.1（B 站专用） | v3.0.0（全站通用） |
|---|---|---|
| 注入范围 | `*://*.bilibili.com/*` | `*://*/*`，`all_frames: true`（iframe 里的播放器也生效） |
| 主视频判定 | 页面上第一个 video | 面积最大且可见、≥200×110 的 video；小窗预览 / 广告位不加速 |
| 装饰视频 | — | `loop + muted + 无控件` 的背景视频跳过，不会被莫名加速 |
| 直播 | 跳片头片尾自动跳过 | 同上，并且不改速（`duration = Infinity`） |
| 跳片头 | 每个视频一次 | 只对时长 ≥60 秒、且片头不超过全片 1/3 的视频生效（广告、短片不误伤） |
| 跳片尾 | 点「下一集」/ 拉到结尾 | 只对时长 ≥120 秒的视频；B 站点「下一集」，其他站点拉到结尾交给站点自己处理 |
| UI 范围 | 所有页面 | 悬浮球 / 面板 / 快捷键只在顶层页面出现；iframe 内只调速不弹 UI |
| 存储键 | `bili3xConfig` | 不变——升级后原来的倍速、片头片尾设置全部保留 |
| 关闭总开关 | 视频停在设定倍速 | 顺手把主视频还原成 1×，不留一个卡住的 3× |

### 验证（真实浏览器 + 真实视频，不是纸面推演）

- 本地 Chrome 156/157 + 3 分钟 H.264 测试视频：
  - 默认 3× 生效；页面每 500ms 强行写回 `playbackRate = 1`，仍被压回 3×（setter + 轮询双兜底）；
  - 4× 预设、Alt+3 开关（关后回到 1×，再开恢复 4×）、悬浮球单击弹出面板均通过；
  - 片头 15 秒：`loadedmetadata` 阶段即 seek，`currentTime` 从 0 直接落到 15 秒；
  - 片尾 20 秒：从 170s 触发，seek 到 179.85s → `ended`，toast「已跳过片尾 20 秒」；
  - 160×90 小视频：保持 1× 且不出现悬浮球；动态插入的 640×360 视频 2 秒后被自动接管（3×）。
- 真实 B 站播放页（BV1GJ411x7h7，213 秒）：注入后 3×、悬浮球「3x」、播放器倍速标签同步「3x」、
  片头跳过生效、面板正常创建。
- `chrome --pack-extension` 打包通过，manifest 合法。

### 已知边界

- Chrome 137+ 的无头模式禁用了 `--load-extension`，扩展整体加载只能在浏览器 UI 里验证；
  因此上面用「把 `main.js` 注入真实页面」的方式验证页面内逻辑，再在两个浏览器里各装一次（见第四节）。
- 被站点放进**跨域 iframe 且尺寸 <200×110** 的播放器不会加速；这是为了不误伤广告/预览而做的取舍。
- 部分网站在检测到倍速异常时会暂停或提示（在线考试、强制观看类课程），这是站点行为，扩展不绕过。
- 直播不改速：`duration = Infinity` 的流会被跳过，避免追帧卡顿。

## 四、已知风险 / 未验证项（如实说明）

- **扩展整体加载未在用户浏览器里复验**：Chrome 137+ 已禁止 `--load-extension`（无头模式加载解压扩展会静默失败），
  所以这轮用「把 `main.js` 直接注入真实 B 站视频页」的方式验证了页面内逻辑；`bridge.js` / 弹层存储链路沿用 v2.1 未改结构。
  仍需你在 `chrome://extensions` 点一次「重新加载」，再真实打开一集确认。
- 3× 以上说话会变尖，扩展已带 `preservesPitch` 保持音调；再高（>4×）对听课内容理解会打折。
- 跳片尾只负责把进度拉到结尾；**能否自动进入下一集取决于 B 站播放器的「自动连播」设置**（番剧一般默认开，普通视频可能关）。
- 直播页 `live.bilibili.com` 的倍速本身不稳定，且 `duration=Infinity`，扩展的跳片头/片尾会自动跳过直播。
- 新仓库（2★、2026-11-03 首提交）意味着作者维护历史短；若哪天失效，换用 24★ 的 BiliSpeedUp 或 3797★ 的 h5player 即可。
- 桌面客户端（Electron 版 B 站）方案全是 Windows 向，本机 macOS 用不了；本交付只覆盖**网页版**。

## 五、来源

- GitHub REST API：`https://api.github.com/search/repositories?q=...`（四路）
- 各仓库 `/repos/<o>/<r>` 与 `/repos/<o>/<r>/readme`
- 源码整包：`https://codeload.github.com/<o>/<r>/tar.gz/refs/heads/main`
- 项目主页：`https://github.com/Yiheng-Hu-Henry/bilibili-speed`、`https://github.com/ChrAlpha/bili-overdrive`、
  `https://github.com/timerring/BiliSpeedUp`、`https://github.com/huoyalong/BilibiliSpeedController`、
  `https://github.com/xxxily/h5player`、`https://github.com/the1812/Bilibili-Evolved`
