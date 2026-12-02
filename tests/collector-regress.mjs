// 网页收纳（OneTab 式）：真扩展环境里收纳整窗标签、恢复、删除
import { chromium } from "file:///Users/wuwu/D%E7%9B%98/%E4%B8%80%E5%8F%B7%E5%AE%9E%E9%AA%8C%E4%B9%A6/node_modules/playwright/index.mjs";

const EXT = "/Users/wuwu/D盘/bilibili-auto-speed/extension";
const EXE = "/Users/wuwu/Library/Caches/ms-playwright/chromium-1194/chrome-mac/Chromium.app/Contents/MacOS/Chromium";

const ctx = await chromium.launchPersistentContext("/tmp/collect-" + Date.now(), {
  headless: true,
  executablePath: EXE,
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, "--no-first-run"],
});
const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent("serviceworker");
const id = new URL(sw.url()).host;
const base = "https://collect.test/";
const pageHtml = t => `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${t}</title></head><body><h1>${t}</h1></body></html>`;

await ctx.route(base + "**", r => {
  const name = new URL(r.request().url()).pathname.slice(1) || "page";
  r.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: pageHtml(name) });
});

async function newPage(name) {
  const p = await ctx.newPage();
  await p.goto(base + name, { waitUntil: "domcontentloaded" });
  return p;
}

let fail = 0;
const ck = (ok, m) => { console.log((ok ? "PASS " : "FAIL ") + m); if (!ok) fail++; };

const tabsWith = async (frag) => ctx.pages().filter(p => p.url().includes(frag));

/* 4 个网页，其中 1 个固定标签 */
const a = await newPage("a");
await newPage("b");
await newPage("c");
const pin = await newPage("pinned");

const popup = await ctx.newPage();
await popup.goto(`chrome-extension://${id}/popup/popup.html`, { waitUntil: "load" });
await popup.waitForTimeout(300);
await popup.evaluate(async (url) => {
  const tabs = await chrome.tabs.query({});
  const t = tabs.find(x => x.url === url);
  if (t) await chrome.tabs.update(t.id, { pinned: true });
}, base + "pinned");

/* 点「收纳当前窗口」 */
await popup.click("#collectNow").catch(() => {});
await new Promise(r => setTimeout(r, 1400));
if (!popup.isClosed()) await popup.close();

const collector = (await tabsWith("collector/collector.html"))[0];
ck(!!collector, "收纳后自动打开收纳夹页面");
await collector.waitForFunction(() => document.querySelectorAll(".group").length > 0);

const tabsNow = await ctx.pages();
const httpTabs = tabsNow.filter(p => p.url().startsWith(base));
ck(httpTabs.length === 1 && httpTabs[0].url().endsWith("/pinned"),
  "普通标签页都被收走，只剩固定标签（实际 " + httpTabs.map(p => p.url().split("/").pop()).join(",") + "）");

const rows = await collector.$$eval(".tab-row", els => els.length);
ck(rows === 3, "收纳夹里有 3 个页面（固定标签不收）");

const sum = await collector.textContent("#summary");
ck(/3 个页面/.test(sum), "顶部统计显示 3 个页面（" + sum.trim() + "）");

/* 恢复全部：开回 3 个标签，列表保留 */
await collector.click(".group .btn.primary");
await collector.waitForTimeout(900);
/* 后台开的标签 Playwright 路由接不住，用 chrome.tabs 读真实 URL 判断 */
const tabUrls = await collector.evaluate(() => chrome.tabs.query({}).then(ts => ts.map(t => t.url)));
const restoredCount = tabUrls.filter(u => u && u.startsWith(base) && !u.endsWith("/pinned")).length;
ck(restoredCount === 3, "恢复后固定标签之外又开回 3 个（实际 " + restoredCount + "）");
ck((await collector.$$eval(".group", e => e.length)) === 1, "恢复后收纳夹里的分组还在（不会丢失）");

/* 删除单条 */
await collector.hover(".tab-row");
await collector.click(".tab-row .mini-btn.del");
await collector.waitForTimeout(400);
ck((await collector.$$eval(".tab-row", e => e.length)) === 2, "单条删除：列表变 2 条");

/* 删除整组 */
collector.on("dialog", d => d.accept());
await collector.click(".group .icon-btn.del");
await collector.waitForTimeout(500);
ck((await collector.$$eval(".group", e => e.length)) === 0, "删除整组：分组消失");
ck(await collector.isVisible("#empty"), "删空后显示空状态");

/* 直接再收一次，验证空/非空切换 + 清空 */
await collector.close();
const d1 = await newPage("d1");
await newPage("d2");
const popup2 = await ctx.newPage();
await popup2.goto(`chrome-extension://${id}/popup/popup.html`, { waitUntil: "load" });
await popup2.waitForTimeout(300);
await popup2.click("#collectNow").catch(() => {});
await new Promise(r => setTimeout(r, 1400));
if (!popup2.isClosed()) await popup2.close();
const c2 = (await tabsWith("collector/collector.html"))[0];
await c2.waitForFunction(() => document.querySelectorAll(".tab-row").length >= 2);
c2.on("dialog", d => d.accept());
await c2.click("#clearAll");
await c2.waitForTimeout(500);
ck(await c2.isVisible("#empty"), "清空后显示空状态");

console.log(fail ? `\n${fail} 项失败` : "\n全部通过");
await ctx.close();
process.exit(fail ? 1 : 0);
