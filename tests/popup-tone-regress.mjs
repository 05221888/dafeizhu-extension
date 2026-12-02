// 工具栏弹层取色：页面主色 → 弹层同色系玻璃；纯白页面保持米白
import { chromium } from "file:///Users/wuwu/D%E7%9B%98/%E4%B8%80%E5%8F%B7%E5%AE%9E%E9%AA%8C%E4%B9%A6/node_modules/playwright/index.mjs";

const EXT = "/Users/wuwu/D盘/bilibili-auto-speed/extension";
const EXE = "/Users/wuwu/Library/Caches/ms-playwright/chromium-1194/chrome-mac/Chromium.app/Contents/MacOS/Chromium";
const ctx = await chromium.launchPersistentContext("/tmp/popup-tone-" + Date.now(), {
  headless: true, executablePath: EXE,
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, "--no-first-run"],
});
const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent("serviceworker");
const id = new URL(sw.url()).host;
let fail = 0;
const ck = (ok, m) => { console.log((ok ? "PASS " : "FAIL ") + m); if (!ok) fail++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

const pageHtml = (name, bg, theme) => `<!doctype html><html><head><meta charset="utf-8">${theme ? `<meta name="theme-color" content="${theme}">` : ""}
<style>body{margin:0;background:${bg};color:#fff;font:16px system-ui}header{height:90px;background:${bg};display:flex;align-items:center;padding:0 40px}</style>
</head><body><header><h1>${name}</h1></header></body></html>`;
await ctx.route("https://tone.test/**", r => {
  const u = new URL(r.request().url()).pathname;
  if (u === "/red") return r.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: pageHtml("红色站点", "#c0392b", "#c0392b") });
  if (u === "/white") return r.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: pageHtml("白色站点", "#ffffff", "") });
  return r.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: pageHtml("其他", "#ffffff", "") });
});

async function tabId(frag) {
  return sw.evaluate(async f => {
    const t = (await chrome.tabs.query({})).find(x => (x.url || "").includes(f));
    return t && t.id;
  }, frag);
}
async function toneOf(frag) {
  const tid = await tabId(frag);
  return sw.evaluate(async id => chrome.tabs.sendMessage(id, { type: "BILI3X_PAGE_TONE" }, { frameId: 0 }), tid);
}

const red = await ctx.newPage();
await red.goto("https://tone.test/red", { waitUntil: "load" });
await red.waitForTimeout(700);
const redTone = await toneOf("/red");
ck(redTone && redTone.ok && redTone.tone && redTone.tone.mode === "tint", "红色页面取到 tint");
ck(redTone.tone.rgb.length === 3 && redTone.tone.rgb[0] > redTone.tone.rgb[2], "取色偏向页面红色");

const white = await ctx.newPage();
await white.goto("https://tone.test/white", { waitUntil: "load" });
await white.waitForTimeout(500);
const whiteTone = await toneOf("/white");
ck(whiteTone && whiteTone.ok && whiteTone.tone.mode === "neutral", "纯白页面保持中性米白");

/* 弹层实际应用：把红色页设为活动标签，再加载弹层 */
const pop = await ctx.newPage();
await pop.goto(`chrome-extension://${id}/popup/popup.html`, { waitUntil: "load" });
await pop.waitForTimeout(300);
const redId = await tabId("/red");
await sw.evaluate(async id => { await chrome.tabs.update(id, { active: true }); }, redId);
await pop.reload({ waitUntil: "load" });
await sleep(700);
const redUi = await pop.evaluate(() => {
  const root = document.documentElement;
  const shell = document.querySelector(".shell");
  return {
    tone: root.getAttribute("data-tone"),
    tint: root.style.getPropertyValue("--page-tint"),
    bg: getComputedStyle(shell).backgroundImage,
    blur: getComputedStyle(shell).backdropFilter
  };
});
ck(redUi.tone === "tint" && !!redUi.tint, "弹层应用页面颜色（" + redUi.tint + "）");
ck(/radial-gradient/.test(redUi.bg), "外壳出现同色系渐变");
ck(redUi.blur === "none", "外壳不再使用昂贵的 backdrop 模糊");

/* 切到白页，弹层回到米白 */
const whiteId = await tabId("/white");
await sw.evaluate(async id => { await chrome.tabs.update(id, { active: true }); }, whiteId);
await pop.reload({ waitUntil: "load" });
await sleep(600);
const whiteUi = await pop.evaluate(() => ({
  tone: document.documentElement.getAttribute("data-tone"),
  tint: document.documentElement.style.getPropertyValue("--page-tint")
}));
ck(!whiteUi.tone && !whiteUi.tint, "白色页面弹层保持米白，不强行染色");

console.log(fail ? `\n${fail} 项失败` : "\n全部通过");
await ctx.close();
process.exit(fail ? 1 : 0);
