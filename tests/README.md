# 回归测试

需要：`playwright`（本机在 `~/D盘/一号实验书/node_modules/playwright`，已硬链接进测试）与 `ffmpeg`。
其中 `pause-lock-stale-input-regress` / `repeated-play-blocked-regress` / `play-intent-positive-regress`
直接跑**真实 B 站视频页**（只读播放，不登录）；其余几套把 `https://www.bilibili.com/**` 本地化
（含 Range 请求），不访问真实 B 站。

| 命令 | 作用 | 通过标准 |
|---|---|---|
| `node tests/pause-lock-regress.mjs` | 暂停锁主回归（含开关关闭、用户点击、倍速共存） | 8/8 |
| `node tests/mediasession-chain-regress.mjs` | 证明耳机命令的真实落点是 mediaSession，且闸门能拦 | 5/5 |
| `node tests/pause-lock-stale-input-regress.mjs` | 暂停后滚动/点别处，不能把后续设备 Play 当用户意图放行（v3.1 漏判现场） | 4/4 |
| `node tests/repeated-play-blocked-regress.mjs` | 设备连发 4 次 Play 全部被拦（没有「再按一次放行」后门） | 4/4 |
| `node tests/play-intent-positive-regress.mjs` | 用户点画面 / 按空格能正常恢复，不被误拦 | 4/4 |
| `node tests/headset-pause-still-works.mjs` | 闸门不能把耳机暂停键一起废掉 | 4/4 |
| `node tests/multi-video-regress.mjs` | 小窗预览/广告位不被主视频的锁连坐 | 4/4 |

回滚：`bash tests/rollback.sh`
