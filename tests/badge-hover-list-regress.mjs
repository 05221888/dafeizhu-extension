// 悬浮球悬停 1 秒：弹出收纳长条列表，点条目直接开网页
import { chromium } from "file:///Users/wuwu/D%E7%9B%98/%E4%B8%80%E5%8F%B7%E5%AE%9E%E9%AA%8C%E4%B9%A6/node_modules/playwright/index.mjs";

const EXT = "/Users/wuwu/D盘/bilibili-auto-speed/extension";
const EXE = "/Users/wuwu/Library/Caches/ms-playwright/chromium-1194/chrome-mac/Chromium.app/Contents/MacOS/Chromium";
const ctx = await chromium.launchPersistentContext("/tmp/hover-list-" + Date.now(), {
  headless: true, executablePath: EXE,
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, "--no-first-run"],
});
const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent("serviceworker");
const id = new URL(sw.url()).host;
let fail = 0;
const ck = (ok, m) => { console.log((ok ? "PASS " : "FAIL ") + m); if (!ok) fail++; };

const pageHtml = t => `<!doctype html><html><head><meta charset="utf-8"><title>${t}</title></head>
<body style="margin:0;background:#f5f6f8;font:16px sans-serif"><h1 style="margin:90px">${t}</h1></body></html>`;
await ctx.route("https://hover.test/**", r => {
  const n = new URL(r.request().url()).pathname.slice(1) || "page";
  r.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: pageHtml(n) });
});
await sw.evaluate(async () => {
  await chrome.storage.local.set({
    bili3xCollectPrefs: { mode: "all", fab: true, autoOpen: false },
    bili3xCollect: [
      { id: "g1", title: "今天收的网页 · 2 个页面", createdAt: Date.now(), tabs: [
        { id: "t1", title: "点我直接打开", url: "https://hover.test/open-me" },
        { id: "t2", title: "另一个页面", url: "https://hover.test/other" }
      ]}
    ]
  });
});

const p = await ctx.newPage();
await p.goto("https://hover.test/page", { waitUntil: "load" });
await p.waitForTimeout(1200);
await p.mouse.move(20, 20);
await p.waitForTimeout(200);
await p.hover(".bili3x-badge");
await p.waitForTimeout(600);
ck(await p.evaluate(() => {
  const l = document.querySelector(".bili3x-hoverlist");
  return !l || l.getAttribute("data-show") !== "1";
}), "悬停不到 1 秒不弹列表");
await p.waitForTimeout(650);
const state = await p.evaluate(() => {
  const l = document.querySelector(".bili3x-hoverlist");
  const items = [...document.querySelectorAll(".bili3x-hl-item")];
  return {
    show: !!l && l.getAttribute("data-show") === "1" && getComputedStyle(l).display !== "none",
    count: items.length,
    text: l ? l.textContent : "",
    first: items[0] ? items[0].getAttribute("data-url") : ""
  };
});
ck(state.show, "悬停 1 秒后长条列表出现");
ck(state.count === 2, "列表里有 2 条收纳网页（实际 " + state.count + "）");
ck(/今天收的网页/.test(state.text), "列表带收纳分组标题");
ck(state.first === "https://hover.test/open-me", "第一条是待打开的网页");

await p.click('.bili3x-hl-item[data-url="https://hover.test/open-me"]');
await p.waitForTimeout(900);
const opened = await sw.evaluate(async () => (await chrome.tabs.query({})).map(t => t.url));
ck(opened.includes("https://hover.test/open-me"), "点列表条目直接打开网页（标签列表含目标 URL）");
ck(await p.evaluate(() => getComputedStyle(document.querySelector(".bili3x-hoverlist")).display === "none"), "点完列表收起");

/* 再悬停，点「打开收纳夹」 */
const p2 = await ctx.newPage();
await p2.goto("https://hover.test/second", { waitUntil: "load" });
await p2.waitForTimeout(1200);
await p2.mouse.move(20, 20);
await p2.waitForTimeout(200);
await p2.hover(".bili3x-badge");
await p2.waitForTimeout(1200);
await p2.click('.bili3x-hl-foot button[data-act="open"]');
await p2.waitForTimeout(1500);
ck(!!ctx.pages().find(x => x.url().includes("collector/collector.html")), "列表底部「打开收纳夹」可用");

console.log(fail ? `\n${fail} 项失败` : "\n全部通过");
await ctx.close();
process.exit(fail ? 1 : 0);
