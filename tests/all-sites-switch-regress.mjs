// 「全视频加速」开关：关掉后非 B 站页面完全不插手，B 站照常加速
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "file:///Users/wuwu/D%E7%9B%98/%E4%B8%80%E5%8F%B7%E5%AE%9E%E9%AA%8C%E4%B9%A6/node_modules/playwright/index.mjs";
import { ensureFixture } from "./_fixture.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = fs.readFileSync(path.join(HERE, "..", "extension", "src", "main.js"), "utf8");
const FX = ensureFixture();

const PAGE = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>switch</title></head>
<body style="margin:0;background:#111"><video id="v" src="/v.mp4" width="640" height="360" controls></video></body></html>`;

async function open(host) {
  const b = await chromium.launch({ headless: true, channel: "chrome", args: ["--autoplay-policy=no-user-gesture-required"] });
  const p = await (await b.newContext({ viewport: { width: 1000, height: 700 } })).newPage();
  const errs = [];
  p.on("pageerror", e => errs.push(e.message.slice(0, 140)));
  await p.route(host + "/**", route => {
    const req = route.request(), u = req.url();
    if (u.endsWith(".mp4")) {
      const m = /bytes=(\d*)-(\d*)/.exec(req.headers()["range"] || "");
      if (m) {
        const s = m[1] ? +m[1] : 0, e = m[2] ? +m[2] : FX.mp4.length - 1;
        return route.fulfill({ status: 206, headers: {
          "Content-Type": "video/mp4", "Accept-Ranges": "bytes",
          "Content-Range": `bytes ${s}-${e}/${FX.mp4.length}`,
          "Content-Length": String(e - s + 1) }, body: FX.mp4.subarray(s, e + 1) });
      }
      return route.fulfill({ status: 200, headers: {
        "Content-Type": "video/mp4", "Accept-Ranges": "bytes",
        "Content-Length": String(FX.mp4.length) }, body: FX.mp4 });
    }
    route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: PAGE });
  });
  await p.addInitScript({ content: SRC });
  return { b, p, errs };
}

const push = (p, cfg) => p.evaluate(c => {
  document.dispatchEvent(new CustomEvent("bili3x:in", { detail: JSON.stringify(c) }));
}, cfg);
const rate = p => p.evaluate(() => document.getElementById("v").playbackRate);
const badge = p => p.evaluate(() => {
  const el = document.querySelector(".bili3x-badge");
  return !!el && getComputedStyle(el).display !== "none";
});

let fail = 0;
const ck = (ok, m) => { console.log((ok ? "PASS " : "FAIL ") + m); if (!ok) fail++; };

/* ---- A. 非 B 站 + 关掉全视频加速：不管 ---- */
{
  const { b, p, errs } = await open("https://example.com");
  await p.goto("https://example.com/watch", { waitUntil: "load" });
  await push(p, { enabled: true, allSites: false, rate: 3, showBadge: true });
  await p.evaluate(() => document.getElementById("v").play().catch(() => {}));
  await p.waitForTimeout(1200);
  const r = await rate(p);
  ck(r === 1, `非 B 站：全视频加速关闭时保持站点原速（rate=${r}）`);
  ck((await badge(p)) === false, "非 B 站：全视频加速关闭时不挂悬浮球");
  await push(p, { enabled: true, allSites: true, rate: 3 });
  await p.waitForTimeout(400);
  const r2 = await rate(p);
  ck(Math.abs(r2 - 3) < 0.01, `非 B 站：打开开关后立即生效（rate=${r2}）`);
  ck((await badge(p)) === true, "非 B 站：打开开关后挂出悬浮球");
  await push(p, { enabled: true, allSites: false, rate: 3 });
  await p.waitForTimeout(400);
  const r3 = await rate(p);
  ck(r3 === 1, `非 B 站：中途关掉开关，已加速的视频还原 1×（rate=${r3}）`);
  ck(errs.length === 0, "A 段零页面异常 " + JSON.stringify(errs));
  await b.close();
}

/* ---- B. B 站 + 关掉全视频加速：照常加速 ---- */
{
  const { b, p, errs } = await open("https://www.bilibili.com");
  await p.goto("https://www.bilibili.com/video/BV1GJ411x7h7/", { waitUntil: "load" });
  await push(p, { enabled: true, allSites: false, rate: 3, showBadge: true });
  await p.evaluate(() => document.getElementById("v").play().catch(() => {}));
  await p.waitForTimeout(1200);
  const r = await rate(p);
  ck(Math.abs(r - 3) < 0.01, `B 站：全视频加速关闭时仍然 3×（rate=${r}）`);
  ck((await badge(p)) === true, "B 站：仍然挂悬浮球");
  ck(errs.length === 0, "B 段零页面异常 " + JSON.stringify(errs));
  await b.close();
}

console.log(fail ? `\n${fail} 条失败` : "\n全部通过（9/9）");
process.exitCode = fail ? 1 : 0;
