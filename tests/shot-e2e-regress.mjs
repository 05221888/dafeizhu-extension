// 长截图端到端（必须真扩展环境）：区域截图 → 采集窗 → 编辑器；整页截图 → 编辑器
import fs from "node:fs";
import { chromium } from "file:///Users/wuwu/D%E7%9B%98/%E4%B8%80%E5%8F%B7%E5%AE%9E%E9%AA%8C%E4%B9%A6/node_modules/playwright/index.mjs";
import { ensureFixture } from "./_fixture.mjs";

const EXT = "/Users/wuwu/D盘/bilibili-auto-speed/extension";
const EXE = "/Users/wuwu/Library/Caches/ms-playwright/chromium-1194/chrome-mac/Chromium.app/Contents/MacOS/Chromium";
if (!fs.existsSync(EXE)) {
  console.log("SKIP 本机没有 Playwright Chromium（" + EXE + "），跳过真扩展端到端");
  process.exit(0);
}

const FX = ensureFixture();
const ctx = await chromium.launchPersistentContext("/tmp/shot-e2e-" + Date.now(), {
  headless: true, executablePath: EXE,
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, "--no-first-run", "--autoplay-policy=no-user-gesture-required"],
});
const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent("serviceworker");
const id = new URL(sw.url()).host;

const PAGE = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>shot e2e</title><style>
body{margin:0;height:3000px;font:14px sans-serif;background:linear-gradient(#fff,#ddd)}
#box{position:absolute;left:60px;top:100px;width:320px;height:220px;overflow:auto;border:2px solid #ccc}
#inner{height:1000px;background:repeating-linear-gradient(#fff 0 40px,#f3f3f3 40px 80px)}
video{position:fixed;left:-9999px;width:320px;height:180px}
</style></head><body><div id="box"><div id="inner">滚动内容</div></div><video id="v" src="/v.mp4" muted></video></body></html>`;

const p = await ctx.newPage();
await p.route("https://shot.test/**", r => {
  const u = r.request().url();
  if (u.endsWith(".mp4")) {
    const m = /bytes=(\d*)-(\d*)/.exec(r.request().headers()["range"] || "");
    if (m) {
      const s = m[1] ? +m[1] : 0, e = m[2] ? +m[2] : FX.mp4.length - 1;
      return r.fulfill({ status: 206, headers: { "Content-Type": "video/mp4", "Accept-Ranges": "bytes", "Content-Range": `bytes ${s}-${e}/${FX.mp4.length}`, "Content-Length": String(e - s + 1) }, body: FX.mp4.subarray(s, e + 1) });
    }
    return r.fulfill({ status: 200, headers: { "Content-Type": "video/mp4", "Content-Length": String(FX.mp4.length) }, body: FX.mp4 });
  }
  r.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: PAGE });
});
await p.goto("https://shot.test/page", { waitUntil: "load" });
await p.evaluate(() => document.getElementById("v").play().catch(() => {}));
await p.waitForTimeout(900);

let fail = 0;
const ck = (ok, m) => { console.log((ok ? "PASS " : "FAIL ") + m); if (!ok) fail++; };

const findPage = frag => ctx.pages().find(x => x.url().includes(frag));
const waitPage = async (frag, timeout = 40000) => {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const hit = findPage(frag);
    if (hit) return hit;
    await new Promise(r => setTimeout(r, 250));
  }
  return null;
};

async function openPanel() {
  await p.mouse.move(20, 20);
  await p.waitForTimeout(120);
  await p.click(".bili3x-badge");
  await p.waitForSelector(".bili3x-shot-row", { state: "visible", timeout: 5000 }).catch(() => {});
}

/* ---- 区域截图 ---- */
await openPanel();
ck(await p.isVisible(".bili3x-shot-row"), "面板有截图入口");
await p.click('[data-shot="region"]');
await p.waitForFunction(() => !!document.getElementById("__ASC_HUD__"), null, { timeout: 5000 }).catch(() => {});
await p.mouse.move(150, 180);
await p.waitForTimeout(250);
ck(await p.evaluate(() => {
  const o = document.getElementById("__ASC_OVERLAY__");
  return !!o && getComputedStyle(o).display === "block";
}), "区域截图进入框选态（高亮可滚动窗口）");
await p.mouse.click(150, 180);

const cap = await waitPage("capture.html");
ck(!!cap, "打开采集小窗");
if (!cap) { console.log("没有采集窗，后续跳过"); await ctx.close(); process.exit(1); }
await cap.waitForFunction(() => /编辑截图|截图失败|已保存/.test(document.body.innerText), null, { timeout: 30000 }).catch(() => {});
const editor = await waitPage("editor.html", 10000);
ck(!!editor, "区域截图完成后打开编辑器");
if (editor) {
  const info = await editor.evaluate(() => ({
    text: document.body.innerText.slice(0, 200),
    dims: document.body.innerText.match(/(\d+)\s*×\s*(\d+)/)
  }));
  ck(/编辑截图/.test(info.text) && info.dims && +info.dims[1] > 0 && +info.dims[2] > 0,
    "编辑器拿到图片（" + (info.dims ? info.dims[1] + "×" + info.dims[2] : "无尺寸") + "）");
  await editor.click('#expBtn');
  await editor.waitForTimeout(150);
  await editor.click('[data-act="download"]');
  await editor.waitForTimeout(350);
  const dls = await editor.evaluate(() => chrome.downloads.search({})).catch(() => []);
  /* Playwright 会把下载重定向到临时目录，filename 看不到原文件名，改看 mime/状态 */
  const shotDl = (dls || []).find(d => /^image\//.test(d.mime || "") && d.state !== "interrupted");
  ck(!!shotDl, "编辑器能导出图片文件（" + (shotDl ? shotDl.mime + " / " + shotDl.state : "无下载记录") + "）");
}
const capErr = cap ? await cap.evaluate(() => document.body.innerText).catch(() => "") : "";
ck(!/all_urls|permission is required/i.test(capErr), "采集窗没有权限报错");

/* ---- 整页长截图 ---- */
if (editor && !editor.isClosed()) await editor.close();
await p.bringToFront();
await openPanel();
await p.click('[data-shot="full"]');
const cap2 = await waitPage("capture.html");
ck(!!cap2 && /mode=full/.test(cap2.url()), "整页截图打开 full 采集窗");
if (!cap2) { console.log("没有 full 采集窗，后续跳过"); await ctx.close(); process.exit(1); }
await cap2.waitForFunction(() => /编辑截图|截图失败|已保存/.test(document.body.innerText), null, { timeout: 60000 }).catch(() => {});
const editor2 = await waitPage("editor.html", 15000);
ck(!!editor2, "整页截图完成后打开编辑器");
if (editor2) {
  const txt = await editor2.evaluate(() => document.body.innerText.slice(0, 200));
  const m = txt.match(/(\d+)\s*×\s*(\d+)/);
  ck(m && +m[2] > 700, "整页图高度大于视口（" + (m ? m[1] + "×" + m[2] : "无尺寸") + "）");
  await editor2.close();
}

console.log(fail ? `\n${fail} 项失败` : "\n全部通过");
await ctx.close();
process.exit(fail ? 1 : 0);
