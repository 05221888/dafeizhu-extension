// 小窗预览 / 广告位不该被主视频的暂停锁连坐
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "file:///Users/wuwu/D%E7%9B%98/%E4%B8%80%E5%8F%B7%E5%AE%9E%E9%AA%8C%E4%B9%A6/node_modules/playwright/index.mjs";
import { ensureFixture } from "./_fixture.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = fs.readFileSync(path.join(HERE, "..", "extension", "src", "main.js"), "utf8");
const FX = ensureFixture();

const PAGE = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>multi</title></head>
<body style="margin:0;background:#111">
  <video id="main" src="/v.mp4" width="640" height="360" controls></video>
  <video id="preview" src="/v.mp4" width="160" height="90" muted></video>
</body></html>`;

const b = await chromium.launch({ headless: true, channel: "chrome", args: ["--autoplay-policy=no-user-gesture-required"] });
const p = await (await b.newContext({ viewport: { width: 1000, height: 700 } })).newPage();
const errs = []; p.on("pageerror", e => errs.push(e.message.slice(0, 140)));
await p.route("https://www.bilibili.com/**", route => {
  const req = route.request(), u = req.url();
  if (u.endsWith(".mp4")) {
    const m = /bytes=(\d*)-(\d*)/.exec(req.headers()["range"] || "");
    if (m) { const s = m[1] ? +m[1] : 0, e = m[2] ? +m[2] : FX.mp4.length - 1;
      return route.fulfill({ status: 206, headers: { "Content-Type": "video/mp4", "Accept-Ranges": "bytes", "Content-Range": `bytes ${s}-${e}/${FX.mp4.length}`, "Content-Length": String(e - s + 1) }, body: FX.mp4.subarray(s, e + 1) }); }
    return route.fulfill({ status: 200, headers: { "Content-Type": "video/mp4", "Accept-Ranges": "bytes", "Content-Length": String(FX.mp4.length) }, body: FX.mp4 });
  }
  route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: PAGE });
});
await p.addInitScript({ content: SRC });
await p.goto("https://www.bilibili.com/video/BV1GJ411x7h7/", { waitUntil: "load" });
await p.waitForTimeout(900);
await p.evaluate(() => document.dispatchEvent(new CustomEvent("bili3x:in", { detail: JSON.stringify({ enabled: true, rate: 1, pauseLock: true, pauseFade: false }) })));
await p.waitForTimeout(250);

// 主视频播放 → 用户暂停（上锁）
await p.evaluate(() => document.getElementById("main").play());
await p.waitForTimeout(1800);
const box = await p.evaluate(() => { const r = document.getElementById("main").getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
await p.mouse.click(box.x, box.y);
await p.waitForTimeout(900);
const mainPaused = await p.evaluate(() => document.getElementById("main").paused);

// 小窗预览自己播（不应被锁牵连）
await p.evaluate(() => document.getElementById("preview").play().catch(() => {}));
await p.waitForTimeout(1500);
const previewState = await p.evaluate(() => ({ paused: document.getElementById("preview").paused, t: +document.getElementById("preview").currentTime.toFixed(2) }));

// 主视频外部拉起（应被拦）
await p.evaluate(() => document.getElementById("main").play().catch(() => {}));
await p.waitForTimeout(1500);
const mainAfter = await p.evaluate(() => document.getElementById("main").paused);

await b.close();
let fail = 0;
const ck = (ok, m) => { console.log((ok ? "PASS " : "FAIL ") + m); if (!ok) fail++; };
ck(mainPaused === true, "前置：主视频被暂停并上锁");
ck(previewState.paused === false, `小窗预览照常播放，没被主视频的锁连坐（paused=${previewState.paused}, t=${previewState.t}）`);
ck(mainAfter === true, "主视频的外部 Play 仍被拦下");
ck(errs.length === 0, "零页面异常 " + JSON.stringify(errs));
console.log(fail ? `\n${fail} 条失败` : "\n全部通过（4/4）");
process.exitCode = fail ? 1 : 0;
