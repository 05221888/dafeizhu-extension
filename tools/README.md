# 工具

| 命令 | 作用 |
|---|---|
| `bash tools/verify-live.sh` | **最重要**：对比「磁盘版本」与「扩展自己写进 storage 的版本戳」，判断浏览器里跑的是不是最新代码 |
| `bash tools/reload-extension.sh [URL]` | 重启豆包浏览器让未打包扩展重新读磁盘，并在结束后自动跑一次 verify-live |
| `bash tools/avrcp-watch.sh 24h` | 打印蓝牙耳机的 AVRCP Play/Pause 时间线，把「距上次 Pause >30s 的 Play」标成**自发播放** |
| `bash tools/wait-verify.sh 30` | 观察 30 分钟：有耳机命令就打印，结束时汇总 AVRCP 与播放状态变化 |
| `python3 tools/avrcp-parse.py` | 上面两个脚本共用的解析器（stdin 读 `log show` 输出） |

## 为什么 verify-live 不看浏览器的 last_update_time

`Secure Preferences` 里的 `last_update_time` 对**未打包扩展**在重启后不会更新（实测两次重启都是同一个值），
用它判断版本会得出「永远没生效」的错误结论。所以改成让扩展自己把 `{version, at}` 写进
`chrome.storage.local`（key = `bili3xRuntime`），工具读 storage 里的这一条。
