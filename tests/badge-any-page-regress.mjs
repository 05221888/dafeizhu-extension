// 胶囊悬浮球：没有视频的普通网页也要出现，且只保留胶囊、不再有左上角图标
import { chromium } from "file:///Users/wuwu/D%E7%9B%98/%E4%B8%80%E5%8F%B7%E5%AE%9E%E9%AA%8C%E4%B9%A6/node_modules/playwright/index.mjs";

const EXT = "/Users/wuwu/D盘/bilibili-auto-speed/extension";
const EXE = "/Users/wuwu/Library/Caches/ms-playwright/chromium-1194/chrome-mac/Chromium.app/Contents/MacOS/Chromium";
const ctx = await chromium.launchPersistentContext("/tmp/any-page-" + Date.now(), {
  headless: true, executablePath: EXE,
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, "--no-first-run"],
});
const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent("serviceworker");
const id = new URL(sw.url()).host;
const PAGE = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>普通网页</title></head>
<body style="margin:0;background:#f5f6f8;font:16px sans-serif"><h1 style="margin:90px">这里没有视频</h1>
<p style="margin:0 90px;color:#666">悬浮球应该出现，左上角不再有收纳图标。</p></body></html>`;
await ctx.route("https://plain.test/**", r => r.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: PAGE }));
const p = await ctx.newPage();
const errs = [];
p.on("pageerror", e => errs.push(e.message.slice(0, 160)));
await p.goto("https://plain.test/page", { waitUntil: "load" });
await p.waitForTimeout(1300);

let fail = 0;
const ck = (ok, m) => { console.log((ok ? "PASS " : "FAIL ") + m); if (!ok) fail++; };

const seen = await p.evaluate(() => {
  const b = document.querySelector(".bili3x-badge");
  const f = document.querySelector(".bili3x-cfab");
  return {
    badge: b ? { d: getComputedStyle(b).display, o: Number(getComputedStyle(b).opacity), title: b.title } : null,
    fab: !!f
  };
});
ck(!!seen.badge && seen.badge.d !== "none" && seen.badge.o > 0.9, "没有视频的页面也显示胶囊悬浮球");
ck(!seen.fab, "不再显示左上角收纳图标");
ck(/双击：全部收纳/.test((seen.badge || {}).title || ""), "悬浮球提示带收纳方式");

/* 鼠标静止 2 秒后淡出；一动立刻回来 */
await p.mouse.move(500, 300);
await p.waitForTimeout(2600);
const slept = await p.evaluate(() => {
  const b = document.querySelector(".bili3x-badge");
  const cs = getComputedStyle(b);
  return { idle: b.getAttribute("data-idle"), o: Number(cs.opacity), pe: cs.pointerEvents };
});
ck(slept.idle === "1" && slept.o < 0.2 && slept.pe === "none", "普通页面静止 2.6 秒悬浮球淡出并让出点击");
await p.mouse.move(520, 320);
await p.waitForTimeout(800);
ck(await p.evaluate(() => Number(getComputedStyle(document.querySelector(".bili3x-badge")).opacity) > 0.9), "鼠标一动悬浮球立即回来");

/* 点悬浮球能打开面板 */
await p.click(".bili3x-badge");
await p.waitForTimeout(400);
ck(await p.evaluate(() => document.querySelector(".bili3x-panel")?.getAttribute("data-open") === "1"), "无视频页面也能打开倍速面板");
await p.keyboard.press("Escape");

/* 模拟「上次全屏里把悬浮球拖到很右下角」：普通窗口里必须夹回可视区域 */
await p.evaluate(() => localStorage.setItem("bili3x-badge", JSON.stringify({ x: 1900, y: 1000 })));
await p.reload({ waitUntil: "load" });
await p.waitForTimeout(1300);
const clamped = await p.evaluate(() => {
  const b = document.querySelector(".bili3x-badge");
  if (!b) return null;
  const r = b.getBoundingClientRect();
  return { x: r.x, y: r.y, right: r.right, bottom: r.bottom, w: innerWidth, h: innerHeight, display: getComputedStyle(b).display };
});
ck(!!clamped && clamped.display !== "none" && clamped.x >= 0 && clamped.y >= 0 && clamped.right <= clamped.w && clamped.bottom <= clamped.h,
  "上次拖到屏幕外的坐标会被夹回当前视口");

ck(errs.length === 0, "页面无 JS 报错" + (errs.length ? "：" + errs.join(" | ") : ""));

console.log(fail ? `\n${fail} 项失败` : "\n全部通过");
await ctx.close();
process.exit(fail ? 1 : 0);
