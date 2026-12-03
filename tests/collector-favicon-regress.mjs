// 收纳夹图标：chrome:// 内部图标不能直接塞进 img.src，必须回退成首字母
import { chromium } from "file:///Users/wuwu/D%E7%9B%98/%E4%B8%80%E5%8F%B7%E5%AE%9E%E9%AA%8C%E4%B9%A6/node_modules/playwright/index.mjs";

const EXT = "/Users/wuwu/D盘/bilibili-auto-speed/extension";
const EXE = "/Users/wuwu/Library/Caches/ms-playwright/chromium-1194/chrome-mac/Chromium.app/Contents/MacOS/Chromium";
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZQmcAAAAASUVORK5CYII=";

const ctx = await chromium.launchPersistentContext("/tmp/collect-fav-" + Date.now(), {
  headless: true,
  executablePath: EXE,
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, "--no-first-run"],
});
const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent("serviceworker");
const id = new URL(sw.url()).host;

const page = await ctx.newPage();
const errors = [];
page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
await page.goto(`chrome-extension://${id}/collector/collector.html`, { waitUntil: "domcontentloaded" });

await page.evaluate(async ({ png }) => {
  await chrome.storage.local.set({
    bili3xCollect: [{
      id: "g_test",
      title: "测试组",
      createdAt: Date.now(),
      tabs: [
        { id: "t_bad", title: "新标签页", url: "https://example.com/ntp", favIconUrl: "chrome://new-tab-page/dbx_ic_page.png" },
        { id: "t_good", title: "正常图标", url: "https://example.com/good", favIconUrl: png },
      ],
    }],
  });
}, { png: PNG });

await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForFunction(() => document.querySelectorAll(".tab-row").length === 2);

let fail = 0;
const ck = (ok, m) => { console.log((ok ? "PASS " : "FAIL ") + m); if (!ok) fail++; };

const imgs = await page.$$eval(".tab-row img.fav", els => els.map(e => e.getAttribute("src")));
ck(imgs.length === 1, "只有可加载的 data: 图标被渲染成 img（实际 " + imgs.length + " 个）");
ck(imgs[0] && imgs[0].startsWith("data:image/"), "data: 图标保留");
ck((await page.$$eval(".tab-row .fav-fallback", els => els.length)) === 1,
  "chrome:// 图标回退成首字母占位");
ck(!errors.some(e => /Not allowed to load local resource/.test(e)),
  "控制台没有 Not allowed to load local resource");

console.log(fail ? `\n${fail} 项失败` : "\n全部通过");
await ctx.close();
process.exit(fail ? 1 : 0);
