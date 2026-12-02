// 胶囊悬浮球：鼠标静止 2 秒淡出，任何页面一致；一动就回来；面板/拖动期间不隐藏
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "file:///Users/wuwu/D%E7%9B%98/%E4%B8%80%E5%8F%B7%E5%AE%9E%E9%AA%8C%E4%B9%A6/node_modules/playwright/index.mjs";
import { ensureFixture } from "./_fixture.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = fs.readFileSync(path.join(HERE, "..", "extension", "src", "main.js"), "utf8");
const FX = ensureFixture();

const PAGE = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>badge idle</title></head>
<body style="margin:0;background:#f4f4f5"><video id="v" src="/v.mp4" width="640" height="360" controls></video></body></html>`;

const b = await chromium.launch({ headless: true, channel: "chrome", args: ["--autoplay-policy=no-user-gesture-required"] });
const p = await (await b.newContext({ viewport: { width: 1000, height: 700 } })).newPage();
const errs = [];
p.on("pageerror", e => errs.push(e.message.slice(0, 140)));
await p.route("https://www.bilibili.com/**", route => {
  const req = route.request(), u = req.url();
  if (u.endsWith(".mp4")) {
    const m = /bytes=(\d*)-(\d*)/.exec(req.headers()["range"] || "");
    if (m) {
      const s = m[1] ? +m[1] : 0, e = m[2] ? +m[2] : FX.mp4.length - 1;
      return route.fulfill({ status: 206, headers: { "Content-Type": "video/mp4", "Accept-Ranges": "bytes", "Content-Range": `bytes ${s}-${e}/${FX.mp4.length}`, "Content-Length": String(e - s + 1) }, body: FX.mp4.subarray(s, e + 1) });
    }
    return route.fulfill({ status: 200, headers: { "Content-Type": "video/mp4", "Accept-Ranges": "bytes", "Content-Length": String(FX.mp4.length) }, body: FX.mp4 });
  }
  route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: PAGE });
});
await p.addInitScript({ content: SRC });
await p.goto("https://www.bilibili.com/video/BV1GJ411x7h7/", { waitUntil: "load" });
await p.evaluate(() => document.dispatchEvent(new CustomEvent("bili3x:in", { detail: JSON.stringify({ enabled: true, rate: 3, showBadge: true, allSites: true, badgeIdleHide: true, idleOnlyFullscreen: true }) })));
await p.evaluate(() => document.getElementById("v").play().catch(() => {}));

const box = await p.waitForFunction(() => {
  const el = document.querySelector(".bili3x-badge");
  if (!el || getComputedStyle(el).display === "none") return null;
  const r = el.getBoundingClientRect();
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
}, null, { timeout: 5000 }).then(h => h.jsonValue());

const snap = () => p.evaluate(() => {
  const el = document.querySelector(".bili3x-badge");
  const cs = getComputedStyle(el);
  return { idle: el.getAttribute("data-idle"), o: Number(cs.opacity), pe: cs.pointerEvents, display: cs.display };
});
const visible = async () => {
  const s = await snap();
  return s.display !== "none" && s.o > 0.9 && s.idle === null;
};
const hidden = async () => {
  const s = await snap();
  return s.idle === "1" && s.o < 0.2 && s.pe === "none";
};

let fail = 0;
const ck = (ok, m) => { console.log((ok ? "PASS " : "FAIL ") + m); if (!ok) fail++; };

/* ---- 1. 静止 2 秒 → 淡出并让出点击 ---- */
ck(await visible(), "刚出现时胶囊可见");
await p.mouse.move(300, 300);
await p.waitForTimeout(2600);
ck(await hidden(), "静止 2.6 秒：胶囊淡出并让出点击");

/* ---- 2. 鼠标一动 → 立刻回来 ---- */
await p.mouse.move(520, 320);
await p.waitForTimeout(500);
ck(await visible(), "鼠标一滑：胶囊立刻回来");

/* ---- 3. 面板打开期间不隐藏；面板收起后重新计时 ---- */
await p.mouse.click(box.x, box.y);
await p.waitForTimeout(250);
ck(await p.evaluate(() => document.querySelector(".bili3x-panel")?.getAttribute("data-open") === "1"), "点胶囊打开面板");
await p.waitForTimeout(2600);
ck(await visible(), "面板开着、鼠标不动：胶囊不隐藏");
await p.waitForTimeout(3600);
ck(await p.evaluate(() => document.querySelector(".bili3x-panel")?.getAttribute("data-open") !== "1"), "面板闲置后自动收起");
await p.waitForTimeout(2600);
ck(await hidden(), "面板收起后再静止 2.6 秒：胶囊才淡出");

/* ---- 4. 拖动期间不隐藏；松手后重新计时 ---- */
await p.mouse.move(box.x, box.y);
await p.waitForTimeout(400);
await p.mouse.down();
await p.mouse.move(box.x + 40, box.y + 12);
await p.waitForTimeout(2400);
ck(await visible(), "按住拖动 2.4 秒：胶囊不隐藏");
await p.mouse.up();
await p.waitForTimeout(2600);
ck(await hidden(), "松手后静止 2.6 秒：胶囊淡出");

/* ---- 5. 旧配置关掉闲置隐藏也仍然生效（v3.9.3 固定行为） ---- */
await p.evaluate(() => document.dispatchEvent(new CustomEvent("bili3x:in", { detail: JSON.stringify({ badgeIdleHide: false }) })));
await p.mouse.move(200, 200);
await p.waitForTimeout(500);
ck(await visible(), "旧配置 badgeIdleHide=false：鼠标一动仍回来");
await p.waitForTimeout(2600);
ck(await hidden(), "旧配置 badgeIdleHide=false：静止后仍然淡出");

ck(errs.length === 0, "页面无 JS 报错" + (errs.length ? "：" + errs[0] : ""));

await Promise.race([b.close(), new Promise(r => setTimeout(r, 3000))]);
console.log(fail ? `\n${fail} 项失败` : "\n全部通过");
process.exit(fail ? 1 : 0);
