// 网页收纳设置：重复网页去重、打开后移除、悬浮窗内联设置与单条移除
import { chromium } from "file:///Users/wuwu/D%E7%9B%98/%E4%B8%80%E5%8F%B7%E5%AE%9E%E9%AA%8C%E4%B9%A6/node_modules/playwright/index.mjs";

const EXT = "/Users/wuwu/D盘/bilibili-auto-speed/extension";
const EXE = "/Users/wuwu/Library/Caches/ms-playwright/chromium-1194/chrome-mac/Chromium.app/Contents/MacOS/Chromium";
const ctx = await chromium.launchPersistentContext("/tmp/collect-prefs-" + Date.now(), {
  headless: true, executablePath: EXE,
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, "--no-first-run"],
});
const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent("serviceworker");
const id = new URL(sw.url()).host;
let fail = 0;
const ck = (ok, m) => { console.log((ok ? "PASS " : "FAIL ") + m); if (!ok) fail++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

const pageHtml = t => `<!doctype html><html><head><meta charset="utf-8"><title>${t}</title></head>
<body style="margin:0;background:#f5f6f8;font:16px sans-serif"><h1 style="margin:90px">${t}</h1></body></html>`;
await ctx.route("https://prefs.test/**", r => {
  const n = new URL(r.request().url()).pathname.slice(1) || "page";
  r.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: pageHtml(n) });
});

await sw.evaluate(async () => {
  await chrome.storage.local.set({
    bili3xCollect: [],
    bili3xCollectPrefs: { mode: "all", autoOpen: false, dedupe: true, removeOnOpen: false }
  });
});

async function newPage(name) {
  const p = await ctx.newPage();
  await p.goto("https://prefs.test/" + name, { waitUntil: "domcontentloaded" });
  return p;
}

/* ---- 1. 重复网页只收一个 ---- */
await newPage("dup");
await newPage("dup");
await newPage("unique");

const popup = await ctx.newPage();
await popup.goto(`chrome-extension://${id}/popup/popup.html`, { waitUntil: "load" });
await popup.waitForTimeout(350);
const collectorsBeforePopup = ctx.pages().filter(p => p.url().includes("collector/collector.html")).length;
await popup.click("#collectPrefs");
await popup.waitForTimeout(250);
ck(await popup.isVisible("#collectSettings"), "弹层设置直接内联展开");
ck(ctx.pages().filter(p => p.url().includes("collector/collector.html")).length === collectorsBeforePopup, "弹层点设置没有打开收纳夹网页");
await popup.click("#collectPrefs");
await popup.click("#collectNow").catch(() => {});
await sleep(1600);
if (!popup.isClosed()) await popup.close();

const collector = ctx.pages().find(p => p.url().includes("collector/collector.html"));
ck(!!collector, "收纳后打开收纳夹");
if (!collector) { console.log("没有收纳夹，后续跳过"); await ctx.close(); process.exit(1); }
await collector.waitForFunction(() => document.querySelectorAll(".tab-row").length > 0, null, { timeout: 10000 }).catch(() => {});

const g1 = await sw.evaluate(async () => (await chrome.storage.local.get("bili3xCollect")).bili3xCollect);
const tabs1 = g1.flatMap(g => g.tabs || []);
ck(tabs1.length === 2, "重复网页只保留一个（实际 " + tabs1.length + " 条）");
ck(tabs1.filter(t => /\/dup$/.test(t.url)).length === 1, "两次打开的 dup 只留 1 条");
ck((await collector.$$eval(".tab-row", e => e.length)) === 2, "收纳夹显示 2 条");

/* ---- 2. 打开后从收纳夹移除 ---- */
await sw.evaluate(async () => {
  const r = await chrome.storage.local.get("bili3xCollectPrefs");
  await chrome.storage.local.set({ bili3xCollectPrefs: { ...(r.bili3xCollectPrefs || {}), removeOnOpen: true } });
});
const target = tabs1.find(t => /\/unique$/.test(t.url));
const row = collector.locator(`.tab-row[data-tid="${target.id}"]`);
ck(await row.count() === 1, "找到目标网页行");
await row.locator(".mini-btn").first().click();
await sleep(1200);
const g2 = await sw.evaluate(async () => (await chrome.storage.local.get("bili3xCollect")).bili3xCollect);
const tabs2 = g2.flatMap(g => g.tabs || []);
ck(tabs2.length === 1 && !tabs2.some(t => t.id === target.id), "打开网页后自动从收纳夹移除");
ck(await collector.evaluate(() => document.querySelectorAll(".tab-row").length) === 1, "收纳夹界面同步少一条");

/* ---- 3. 悬浮窗内联设置 + 单条移除 ---- */
await sw.evaluate(async () => {
  await chrome.storage.local.set({
    bili3xCollectPrefs: { mode: "all", autoOpen: false, dedupe: true, removeOnOpen: false },
    bili3xCollect: [{ id: "hg", title: "悬浮窗测试", tabs: [
      { id: "ht1", title: "第一条", url: "https://prefs.test/h1" },
      { id: "ht2", title: "第二条", url: "https://prefs.test/h2" }
    ] }]
  });
});

const p = await newPage("hover");
await p.waitForTimeout(1100);
await p.mouse.move(20, 20);
await p.waitForTimeout(200);
await p.hover(".bili3x-badge");
await p.waitForTimeout(1500);
ck(await p.evaluate(() => document.querySelectorAll(".bili3x-hl-row").length === 2), "悬浮窗列出 2 条");
ck(await p.evaluate(() => document.querySelectorAll(".bili3x-hl-del").length === 2), "悬浮窗每条都有移除按钮");

const collectorsBefore = ctx.pages().filter(x => x.url().includes("collector/collector.html")).length;
await p.click('.bili3x-hl-foot button[data-act="settings"]');
await p.waitForTimeout(250);
const setUi = await p.evaluate(() => {
  const l = document.querySelector(".bili3x-hoverlist");
  const s = l.querySelector(".bili3x-hl-settings");
  return { view: l.getAttribute("data-view"), settings: getComputedStyle(s).display, body: getComputedStyle(l.querySelector(".bili3x-hl-body")).display };
});
ck(setUi.view === "settings" && setUi.settings === "flex" && setUi.body === "none", "设置直接在悬浮窗内展开");
ck(ctx.pages().filter(x => x.url().includes("collector/collector.html")).length === collectorsBefore, "点设置没有打开收纳夹网页");

await p.uncheck('[data-pref="dedupe"]');
await sleep(1200);
const prefAfter = await sw.evaluate(async () => (await chrome.storage.local.get("bili3xCollectPrefs")).bili3xCollectPrefs);
ck(prefAfter.dedupe === false, "悬浮窗关闭去重后写入设置");

await p.click('[data-act="back"]');
await p.waitForTimeout(400);
await p.click(".bili3x-hl-del");
await sleep(700);
const g3 = await sw.evaluate(async () => (await chrome.storage.local.get("bili3xCollect")).bili3xCollect);
const tabs3 = g3.flatMap(g => g.tabs || []);
ck(tabs3.length === 1, "悬浮窗移除一条后只剩 1 条");
ck(await p.evaluate(() => document.querySelectorAll(".bili3x-hl-row").length === 1), "悬浮窗界面同步少一条");

console.log(fail ? `\n${fail} 项失败` : "\n全部通过");
await ctx.close();
process.exit(fail ? 1 : 0);
