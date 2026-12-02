// 区域截图：没有可滚动小窗口时，按住鼠标拖动框选，松手截取该矩形
import { chromium } from "file:///Users/wuwu/D%E7%9B%98/%E4%B8%80%E5%8F%B7%E5%AE%9E%E9%AA%8C%E4%B9%A6/node_modules/playwright/index.mjs";

const EXT = "/Users/wuwu/D盘/bilibili-auto-speed/extension";
const EXE = "/Users/wuwu/Library/Caches/ms-playwright/chromium-1194/chrome-mac/Chromium.app/Contents/MacOS/Chromium";
const ctx = await chromium.launchPersistentContext("/tmp/rect-drag-" + Date.now(), {
  headless: true, executablePath: EXE,
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, "--no-first-run"],
  viewport: { width: 1000, height: 700 },
});
const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent("serviceworker");
let fail = 0;
const ck = (ok, m) => { console.log((ok ? "PASS " : "FAIL ") + m); if (!ok) fail++; };
const waitPage = async (frag, timeout = 20000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    const hit = ctx.pages().find(x => x.url().includes(frag));
    if (hit) return hit;
    await new Promise(r => setTimeout(r, 200));
  }
  return null;
};

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>框选测试</title></head>
<body style="margin:0;font:18px sans-serif;background:#f5f7fa">
<h1 style="margin:80px 60px">没有可滚动小区域的普通网页</h1>
<p style="margin:0 60px;color:#667">按住鼠标拖一个框，松手就截这一块。</p></body></html>`;
await ctx.route("https://rect.test/**", r => r.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: PAGE }));
const p = await ctx.newPage();
const errs = [];
p.on("pageerror", e => errs.push(e.message.slice(0, 160)));
await p.goto("https://rect.test/page", { waitUntil: "load" });
await p.waitForTimeout(500);
const tabId = await sw.evaluate(async () => {
  const [t] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return t.id;
});

await sw.evaluate(async tid => {
  try { await chrome.tabs.sendMessage(tid, { type: "ASC_PING" }); }
  catch (_) { await chrome.scripting.executeScript({ target: { tabId: tid }, files: ["shot/content.js"] }); }
  await chrome.tabs.sendMessage(tid, { type: "ASC_BEGIN_PICK" });
}, tabId);
await p.waitForTimeout(350);
ck(await p.evaluate(() => /按住鼠标拖动框选/.test(document.getElementById("__ASC_HUD__")?.textContent || "")), "框选态提示拖动兜底");

await p.mouse.move(180, 140);
await p.mouse.down();
await p.mouse.move(580, 420, { steps: 12 });
await p.waitForTimeout(120);
const drag = await p.evaluate(() => {
  const b = document.getElementById("__ASC_OVERLAY__");
  const l = document.getElementById("__ASC_LABEL__");
  return b && { display: getComputedStyle(b).display, left: b.style.left, top: b.style.top, w: b.style.width, h: b.style.height, label: l?.textContent || "" };
});
ck(!!drag && drag.display === "block" && drag.left === "180px" && drag.top === "140px" && drag.w === "400px" && drag.h === "280px",
  "拖动时显示 400×280 框选矩形");
ck(/400 × 280/.test(drag?.label || ""), "框选标签显示实时尺寸");
await p.mouse.up();
await p.waitForTimeout(700);

let picked = null;
for (let i = 0; i < 40 && !picked; i++) {
  picked = await sw.evaluate(async () => (await chrome.storage.session.get("ascPicked")).ascPicked);
  if (!picked) await p.waitForTimeout(50);
}
ck(picked && picked.kind === "rect" && picked.rect && picked.rect.width === 400 && picked.rect.height === 280,
  "松手回报矩形区域（400×280）");

const cap = await waitPage("capture.html");
ck(!!cap && /mode=rect/.test(cap.url()) && /rect=180%2C140%2C400%2C280/.test(cap.url()), "采集窗进入 rect 模式");
const editor = await waitPage("editor.html", 20000);
ck(!!editor, "框选图打开编辑器");
if (editor) {
  await editor.waitForFunction(() => /编辑截图/.test(document.body.innerText), null, { timeout: 15000 }).catch(() => {});
  const txt = await editor.evaluate(() => document.body.innerText.slice(0, 120));
  const m = txt.match(/(\d+)\s*×\s*(\d+)/);
  ck(m && +m[1] === 400 && +m[2] === 280, "编辑器拿到 400×280 框选图（" + (m ? m[1] + "×" + m[2] : txt.slice(0, 80)) + "）");
}
ck(!errs.length, "页面无 JS 报错" + (errs.length ? "：" + errs[0] : ""));

console.log(fail ? `\n${fail} 项失败` : "\n全部通过");
await ctx.close();
process.exit(fail ? 1 : 0);
