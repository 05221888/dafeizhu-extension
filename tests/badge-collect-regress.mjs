// 双击胶囊悬浮球 = OneTab 式收纳当前窗口（替代上一轮的「收成侧边小条」）
import { chromium } from "file:///Users/wuwu/D%E7%9B%98/%E4%B8%80%E5%8F%B7%E5%AE%9E%E9%AA%8C%E4%B9%A6/node_modules/playwright/index.mjs";
import { ensureFixture } from "./_fixture.mjs";

const EXT = "/Users/wuwu/D盘/bilibili-auto-speed/extension";
const EXE = "/Users/wuwu/Library/Caches/ms-playwright/chromium-1194/chrome-mac/Chromium.app/Contents/MacOS/Chromium";
const FX = ensureFixture();
const ctx = await chromium.launchPersistentContext("/tmp/badge-collect-" + Date.now(), {
  headless: true, executablePath: EXE,
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, "--no-first-run", "--autoplay-policy=no-user-gesture-required"],
});
const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent("serviceworker");
const id = new URL(sw.url()).host;
const base = "https://badgecollect.test/";
const pageHtml = t => `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${t}</title></head>
<body style="margin:0;background:#111"><video id="v" src="/v.mp4" width="640" height="360" muted></video><h1 style="color:#fff">${t}</h1></body></html>`;

await ctx.route(base + "**", r => {
  const u = r.request().url();
  if (u.endsWith(".mp4")) {
    const m = /bytes=(\d*)-(\d*)/.exec(r.request().headers()["range"] || "");
    if (m) {
      const s = m[1] ? +m[1] : 0, e = m[2] ? +m[2] : FX.mp4.length - 1;
      return r.fulfill({ status: 206, headers: { "Content-Type": "video/mp4", "Accept-Ranges": "bytes", "Content-Range": `bytes ${s}-${e}/${FX.mp4.length}`, "Content-Length": String(e - s + 1) }, body: FX.mp4.subarray(s, e + 1) });
    }
    return r.fulfill({ status: 200, headers: { "Content-Type": "video/mp4", "Content-Length": String(FX.mp4.length) }, body: FX.mp4 });
  }
  const name = new URL(u).pathname.slice(1).replace(".html", "") || "page";
  r.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: pageHtml(name) });
});

async function newPage(name) {
  const p = await ctx.newPage();
  await p.goto(base + name, { waitUntil: "domcontentloaded" });
  await p.evaluate(() => document.getElementById("v").play().catch(() => {}));
  return p;
}

let fail = 0;
const ck = (ok, m) => { console.log((ok ? "PASS " : "FAIL ") + m); if (!ok) fail++; };

const a = await newPage("a");
await newPage("b");
await newPage("c");
const pin = await newPage("pinned");
await pin.bringToFront();
await sw.evaluate(async (url) => {
  const tabs = await chrome.tabs.query({});
  const t = tabs.find(x => x.url === url);
  if (t) await chrome.tabs.update(t.id, { pinned: true });
}, base + "pinned");

/* 悬浮球出现后双击 */
const box = await a.waitForFunction(() => {
  const el = document.querySelector(".bili3x-badge");
  if (!el || getComputedStyle(el).display === "none") return null;
  const r = el.getBoundingClientRect();
  return { x: r.x + r.width / 2, y: r.y + r.height / 2, title: el.title };
}, null, { timeout: 8000 }).then(h => h.jsonValue());
ck(/双击：全部收纳/.test(box.title), "悬浮球提示已带当前收纳方式");
ck(await a.evaluate(() => !document.querySelector(".bili3x-cfab")), "左上角不再显示收纳图标");
await a.mouse.move(box.x, box.y);   /* 闲置淡出后先唤醒，再双击 */
await new Promise(r => setTimeout(r, 250));

/* 站点给整页盖一层同 z-index 的遮罩：悬浮球必须仍在最上层（不能只靠全屏 top layer） */
await a.evaluate(() => {
  const o = document.createElement("div");
  o.id = "__cover";
  o.style.cssText = "position:fixed;inset:0;z-index:2147483000;background:transparent";
  document.body.appendChild(o);
});
const onTop = await a.evaluate(() => {
  const b = document.querySelector(".bili3x-badge");
  const r = b.getBoundingClientRect();
  const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
  return !!hit && (hit === b || b.contains(hit));
});
ck(onTop, "站点高 z-index 遮罩盖住整页时，悬浮球仍在最上层");
await a.evaluate(() => document.getElementById("__cover")?.remove());

await a.mouse.dblclick(box.x, box.y).catch(() => {});
await new Promise(r => setTimeout(r, 1600));

const collector = ctx.pages().find(p => p.url().includes("collector/collector.html"));
ck(!!collector, "双击后自动打开收纳夹");
if (collector) {
  await collector.waitForFunction(() => document.querySelectorAll(".group").length > 0).catch(() => {});
  const rows = await collector.$$eval(".tab-row", els => els.length);
  ck(rows === 3, "收纳夹里有 3 个网页（固定标签保留，实际 " + rows + "）");
  const badgeText = await collector.evaluate(() => chrome.action.getBadgeText({}));
  ck(badgeText === "", "扩展图标不再显示收纳页数角标（" + badgeText + "）");
}
const left = ctx.pages().filter(p => p.url().startsWith(base));
ck(left.length === 1 && left[0].url().endsWith("/pinned"), "普通标签已收走，只剩固定标签");

console.log(fail ? `\n${fail} 项失败` : "\n全部通过");
await ctx.close();
process.exit(fail ? 1 : 0);
