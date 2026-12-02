// 收纳设置：三种模式可切换、可记住；弹层主按钮文案跟随
import { chromium } from "file:///Users/wuwu/D%E7%9B%98/%E4%B8%80%E5%8F%B7%E5%AE%9E%E9%AA%8C%E4%B9%A6/node_modules/playwright/index.mjs";

const EXT = "/Users/wuwu/D盘/bilibili-auto-speed/extension";
const EXE = "/Users/wuwu/Library/Caches/ms-playwright/chromium-1194/chrome-mac/Chromium.app/Contents/MacOS/Chromium";
const ctx = await chromium.launchPersistentContext("/tmp/collector-modes-" + Date.now(), {
  headless: true, executablePath: EXE,
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, "--no-first-run"],
});
const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent("serviceworker");
const id = new URL(sw.url()).host;
let fail = 0;
const ck = (ok, m) => { console.log((ok ? "PASS " : "FAIL ") + m); if (!ok) fail++; };

await sw.evaluate(async () => {
  await chrome.storage.local.set({ bili3xCollectPrefs: { mode: "all" }, bili3xCollect: [] });
});

const p = await ctx.newPage();
await p.goto(`chrome-extension://${id}/collector/collector.html?settings=1`);
await p.waitForTimeout(500);
ck(await p.evaluate(() => !document.querySelector("#prefs").hidden), "?settings=1 自动打开收纳设置");
ck(await p.evaluate(() => document.querySelector('input[name="collectMode"][value="all"]').checked), "默认选中「全部收纳」");

await p.check('input[name="collectMode"][value="current"]');
await p.waitForTimeout(350);
let prefs = await sw.evaluate(async () => (await chrome.storage.local.get("bili3xCollectPrefs")).bili3xCollectPrefs);
ck(prefs && prefs.mode === "current", "切换「只收纳当前网页」后立即保存");

await p.check('input[name="collectMode"][value="others"]');
await p.waitForTimeout(350);
prefs = await sw.evaluate(async () => (await chrome.storage.local.get("bili3xCollectPrefs")).bili3xCollectPrefs);
ck(prefs && prefs.mode === "others", "切换「保留当前、收纳其他」后立即保存");

/* 自动固定：开启后当前收纳夹标签应被钉住 */
await p.check("#prefAuto");
await p.waitForTimeout(350);
prefs = await sw.evaluate(async () => (await chrome.storage.local.get("bili3xCollectPrefs")).bili3xCollectPrefs);
ck(prefs && prefs.autoOpen === true, "「打开浏览器时自动固定」开关可保存");
const pinned = await sw.evaluate(async () => {
  await ensureAutoCollector();
  const url = chrome.runtime.getURL("collector/collector.html");
  const tabs = await chrome.tabs.query({});
  const hit = tabs.find(t => t.url && t.url.split("?")[0] === url);
  return hit ? hit.pinned : null;
});
ck(pinned === true, "自动固定：收纳夹标签已固定到标签栏");
await p.uncheck("#prefAuto");
await p.waitForTimeout(300);

/* 弹层文案跟随设置 */
const pop = await ctx.newPage();
await pop.goto(`chrome-extension://${id}/popup/popup.html`);
await pop.waitForTimeout(450);
const popText = await pop.evaluate(() => ({
  title: document.querySelector("#collectMainTitle")?.textContent || "",
  sub: document.querySelector("#collectMainSub")?.textContent || ""
}));
ck(popText.title === "收纳其他网页", "弹层主按钮变成「收纳其他网页」（实际 " + popText.title + "）");

/* 改回全部，确认实时同步 */
await sw.evaluate(async () => {
  await chrome.storage.local.set({ bili3xCollectPrefs: { mode: "all" } });
});
await pop.waitForTimeout(350);
ck(await pop.evaluate(() => document.querySelector("#collectMainTitle").textContent === "收纳全部网页"), "弹层文案随存储实时同步");

/* 后台三种模式：只收当前 */
const base = "https://mode-test.local/";
await ctx.route(base + "**", r => {
  const n = new URL(r.request().url()).pathname.slice(1) || "x";
  r.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: `<!doctype html><title>${n}</title><body>${n}</body>` });
});
const tabs = [];
for (const n of ["a", "b", "c"]) { const q = await ctx.newPage(); await q.goto(base + n); tabs.push(q); }
const info = await sw.evaluate(async () => {
  const ts = await chrome.tabs.query({});
  const active = ts.find(t => t.url && t.url.startsWith("https://mode-test.local/") && t.active);
  return { win: active.windowId, active: active.id };
});
let res = await sw.evaluate(async ({ win, active }) => collectWindow(win, { mode: "current", activeTabId: active }), info);
await new Promise(r => setTimeout(r, 800));
let left = await sw.evaluate(async () => (await chrome.tabs.query({})).filter(t => t.url && t.url.startsWith("https://mode-test.local/")).map(t => t.url));
ck(res.ok && res.count === 1 && left.length === 2, "只收纳当前：收走 1 页，剩 2 页");

/* 后台：保留当前，收其他 */
for (const n of ["d", "e"]) { const q = await ctx.newPage(); await q.goto(base + n); }
const info2 = await sw.evaluate(async () => {
  const ts = await chrome.tabs.query({});
  const active = ts.find(t => t.url && t.url.startsWith("https://mode-test.local/") && t.active);
  return { win: active.windowId, active: active.id };
});
res = await sw.evaluate(async ({ win, active }) => collectWindow(win, { mode: "others", activeTabId: active }), info2);
await new Promise(r => setTimeout(r, 800));
left = await sw.evaluate(async () => (await chrome.tabs.query({})).filter(t => t.url && t.url.startsWith("https://mode-test.local/")).map(t => ({ url: t.url, active: t.active })));
ck(res.ok && res.count > 0 && left.some(t => t.url.endsWith("/e") && t.active), "保留当前：当前页仍在且保持焦点");

console.log(fail ? `\n${fail} 项失败` : "\n全部通过");
await ctx.close();
process.exit(fail ? 1 : 0);
