// v3.13.0：iframe 不再各带一份隔离世界桥接，子 frame 只在有视频时启用轻量倍速
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
let fail = 0;
const ck = (ok, m) => { console.log((ok ? "PASS " : "FAIL ") + m); if (!ok) fail++; };
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

const manifest = JSON.parse(read("extension/manifest.json"));
const cs = manifest.content_scripts;
const byFile = (name) => cs.find(c => (c.js || []).includes(name));

const bridge = byFile("src/bridge.js");
const main = byFile("src/main.js");
const frame = byFile("src/frame-rate.js");
const ad = byFile("src/adblock.js");

ck(!!bridge && bridge.all_frames === false, "顶层桥接不再注入所有 iframe");
ck(!!main && main.all_frames === false, "完整 main.js 只在顶层运行");
ck(!!frame && frame.all_frames === true && frame.world === "MAIN", "子 frame 只跑主世界轻量倍速");
ck(!!ad && ad.matches && ad.matches.every(m => m.includes("bilibili.com")), "广告脚本只在 B 站匹配");
ck(!!ad && ad.all_frames === true, "B 站 iframe 仍可清广告");

const frameSrc = read("extension/src/frame-rate.js");
ck(/window\.top === window\.self/.test(frameSrc), "轻量倍速在顶层自动退出");
ck(/if \(pick\(\)\) \{\s*activate\(\)/.test(frameSrc), "空 iframe 不启动倍速，等视频出现再激活");
ck(/BILI3X_CONFIG_REQ/.test(frameSrc) && /BILI3X_CONFIG/.test(frameSrc), "配置用 postMessage 下发");
ck(/playbackRate/.test(frameSrc) && /setInterval\(enforce, 500\)/.test(frameSrc), "保留 playbackRate 按住与兜底轮询");

const mainSrc = read("extension/src/main.js");
ck(/function push\(\) \{\s*if \(!IS_TOP\) return;/.test(mainSrc), "子 frame 不再回写配置");
ck(/BILI3X_CONFIG_REQ/.test(mainSrc), "顶层能回应 iframe 的配置请求");

const bridgeSrc = read("extension/src/bridge.js");
ck(/function fanout\(s\)/.test(bridgeSrc) && /postMessage\(\{ type: 'BILI3X_CONFIG'/.test(bridgeSrc), "顶层把配置广播给子 frame");

console.log(fail ? `\n${fail} 项失败` : "\n全部通过");
process.exit(fail ? 1 : 0);
