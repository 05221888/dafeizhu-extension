// 面板自动收起：无操作 2 秒开始虚化，3 秒完全消失；中途有动作会还原
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "file:///Users/wuwu/D%E7%9B%98/%E4%B8%80%E5%8F%B7%E5%AE%9E%E9%AA%8C%E4%B9%A6/node_modules/playwright/index.mjs";
import { ensureFixture } from "./_fixture.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = fs.readFileSync(path.join(HERE, "..", "extension", "src", "main.js"), "utf8");
const FX = ensureFixture();

const PAGE = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>idle</title></head>
<body style="margin:0;background:#111"><video id="v" src="/v.mp4" width="640" height="360" controls></video></body></html>`;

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
await p.evaluate(() => document.dispatchEvent(new CustomEvent("bili3x:in", { detail: JSON.stringify({ enabled: true, rate: 3, showBadge: true, allSites: true }) })));
await p.evaluate(() => document.getElementById("v").play().catch(() => {}));

const badgeBox = await p.waitForFunction(() => {
  const el = document.querySelector(".bili3x-badge");
  if (!el || getComputedStyle(el).display === "none") return null;
  const r = el.getBoundingClientRect();
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
}, null, { timeout: 5000 }).then(h => h.jsonValue());

const isOpen = () => p.evaluate(() => document.querySelector(".bili3x-panel")?.getAttribute("data-open") === "1");
const snap = () => p.evaluate(() => {
  const el = document.querySelector(".bili3x-panel");
  const cs = getComputedStyle(el);
  const m = /blur\(([\d.]+)px\)/.exec(cs.filter);
  return { o: Number(cs.opacity), b: m ? Number(m[1]) : 0, idle: el.getAttribute("data-idle"), v: cs.visibility };
});

let fail = 0;
const ck = (ok, m) => { console.log((ok ? "PASS " : "FAIL ") + m); if (!ok) fail++; };

/* ---- 1. 完整时间线：2 秒起虚化，3 秒时没影 ---- */
/* 先起采样（rAF）+ 属性变更日志，再点开面板，避免「点击耗时」污染 1s/2s 的判定 */
await p.evaluate(() => {
  const el = document.querySelector(".bili3x-panel");
  window.__t0 = performance.now();
  window.__log = [];
  window.__samples = [];
  new MutationObserver(() => {
    window.__log.push({ t: Math.round(performance.now() - window.__t0), open: el.getAttribute("data-open"), idle: el.getAttribute("data-idle") });
  }).observe(el, { attributes: true, attributeFilter: ["data-open", "data-idle"] });
  (function tick() {
    const cs = getComputedStyle(el);
    const m = /blur\(([\d.]+)px\)/.exec(cs.filter);
    window.__samples.push({ t: Math.round(performance.now() - window.__t0), o: Number(cs.opacity), b: m ? Number(m[1]) : 0, v: cs.visibility });
    if (performance.now() - window.__t0 < 3700) requestAnimationFrame(tick);
  })();
});
await p.mouse.click(badgeBox.x, badgeBox.y);
await p.waitForTimeout(3750);
const trace = await p.evaluate(() => ({ log: window.__log, samples: window.__samples }));

const openT = trace.log.find(e => e.open === "1").t;
const idleT = trace.log.find(e => e.idle === "1").t;
const closeT = trace.log.find(e => e.open === "0").t;
const at = ms => trace.samples.find(s => s.t >= ms) || {};

ck(!!openT && !!idleT && !!closeT, "打开 → 虚化 → 收起三个状态都发生");
ck(idleT - openT >= 1900 && idleT - openT <= 2200, `打开后约 2 秒开始虚化（实测 ${idleT - openT}ms）`);
ck(closeT - openT >= 2900 && closeT - openT <= 3200, `打开后约 3 秒完全消失（实测 ${closeT - openT}ms）`);
ck(closeT - idleT >= 850 && closeT - idleT <= 1150, `虚化到消失约 1 秒（实测 ${closeT - idleT}ms）`);

/* +450ms：给机器负载下的过渡留一点余量（正常 180ms 就完成了） */
const sharp = at(openT + 450);
ck(sharp.o > 0.9 && sharp.b < 0.6, `打开后清晰可见（opacity=${sharp.o}, blur=${sharp.b}px）`);

const early = at(idleT + 340);
ck(early.o > 0.85 && early.b > 2, `虚化前段：先糊、几乎不淡（opacity=${early.o.toFixed(2)}, blur=${early.b.toFixed(1)}px）`);

const mid = at(idleT + 700);
ck(mid.o < 0.85 && mid.b > 8, `虚化中段：糊满并开始溶解（opacity=${mid.o.toFixed(2)}, blur=${mid.b.toFixed(1)}px）`);

const beforeClose = trace.samples.filter(s => s.t > openT && s.t < closeT).pop();
ck(beforeClose.o < 0.1, `收起那一刻已经看不见了（opacity=${beforeClose.o.toFixed(2)}）`);
ck(trace.samples.filter(s => s.t > openT && s.t < closeT).every(s => s.v === "visible"), "淡出全程没有提前隐藏");

/* ---- 2. 虚化途中动鼠标 → 面板复原，不收起 ---- */
await p.mouse.click(badgeBox.x, badgeBox.y);
await p.waitForTimeout(2250);
const fading = await snap();
ck(fading.idle === "1" && fading.b > 1, `静置 2.25 秒：正在虚化（blur=${fading.b.toFixed(1)}px）`);
await p.mouse.move(160, 650);
await p.waitForTimeout(260);
const back = await snap();
ck(back.idle === null && back.b < 1.5 && back.o > 0.85, `动一下鼠标：立刻还原成清晰（blur=${back.b.toFixed(1)}px, opacity=${back.o.toFixed(2)}）`);
ck(await isOpen(), "虚化途中被救回，面板没有关掉");

/* ---- 3. 再次静止 → 依然按 2 秒 / 3 秒收起 ---- */
await p.waitForTimeout(3300);
ck(!(await isOpen()), "重新计时后 3 秒收起");

/* ---- 4. 拖滑块期间不虚化 ---- */
await p.mouse.click(badgeBox.x, badgeBox.y);
await p.waitForTimeout(400);
const sliderBox = await p.evaluate(() => {
  const r = document.querySelector(".bili3x-pnl-slider").getBoundingClientRect();
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
});
await p.mouse.move(sliderBox.x, sliderBox.y);
await p.mouse.down();
await p.waitForTimeout(2400);
const dragging = await snap();
ck(dragging.idle === null && dragging.b < 0.5, "按住滑块 2.4 秒：完全不虚化（手在滑块上）");
await p.mouse.up();
await p.mouse.move(150, 640);
await p.waitForTimeout(3400);
ck(!(await isOpen()), "松手并移开 3 秒后正常收起");

ck(errs.length === 0, "零页面异常 " + JSON.stringify(errs));

await b.close();
console.log(fail ? `\n${fail} 条失败` : "\n全部通过（16/16）");
process.exitCode = fail ? 1 : 0;
