// 广告清除：默认开、可分类关、可自定义规则、关掉立刻还原
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "file:///Users/wuwu/D%E7%9B%98/%E4%B8%80%E5%8F%B7%E5%AE%9E%E9%AA%8C%E4%B9%A6/node_modules/playwright/index.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = fs.readFileSync(path.join(HERE, "..", "extension", "src", "adblock.js"), "utf8");

const PAGE = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>adblock</title>
<style>
  .bili-video-card{width:200px;height:80px;margin:4px;background:#eee}
  .floor-single-card{width:400px;height:60px;background:#ddd}
</style></head>
<body style="margin:0">
  <!-- 正常卡片：标题里带「广告」两个字，不能被误伤 -->
  <div class="bili-video-card" id="normal"><span class="t">广告学入门</span></div>
  <div class="bili-video-card" id="normal2"><span class="t">高等数学</span></div>

  <!-- 信息流广告 1：标准广告角标类名 -->
  <div class="bili-video-card" id="ad1">
    <span class="t">某品牌</span><span class="bili-video-card__info--ad">广告</span>
  </div>

  <!-- 信息流广告 2：类名换了，只剩「广告」两个字 -->
  <div class="bili-video-card" id="ad2">
    <span class="t">推广内容</span><span class="x-tag">广告</span>
  </div>

  <!-- 广告楼层 + 活动卡 -->
  <div class="floor-single-card" id="ad3">整层广告</div>
  <div class="bili-video-card is-activity" id="ad4">活动推广</div>

  <!-- 播放页贴片：广告容器 + 跳过按钮 + 广告视频 -->
  <div class="bpx-player-video-ad" id="adbox">
    <video id="adv"></video>
    <button class="bpx-player-advideo-skip" id="skip">跳过广告 5</button>
  </div>

  <!-- 用户自定义规则要藏的元素 -->
  <div class="custom-ad" id="custom">自定义广告位</div>

  <script>
    window.__skipped = 0;
    document.getElementById('skip').addEventListener('click', function () {
      window.__skipped++;
    });
  </script>
</body></html>`;

const b = await chromium.launch({ headless: true, channel: "chrome" });
const p = await (await b.newContext({ viewport: { width: 1000, height: 700 } })).newPage();
const errs = [];
p.on("pageerror", e => errs.push(e.message.slice(0, 160)));
await p.route("https://www.bilibili.com/**", route =>
  route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: PAGE }));
await p.addInitScript({ content: SRC });
await p.goto("https://www.bilibili.com/", { waitUntil: "load" });

const shown = id => p.evaluate(i => {
  const el = document.getElementById(i);
  return !!el && getComputedStyle(el).display !== "none";
}, id);

let fail = 0;
const ck = (ok, m) => { console.log((ok ? "PASS " : "FAIL ") + m); if (!ok) fail++; };

/* ---- 1. 默认开：广告藏、正常内容留 ---- */
await p.waitForTimeout(500);
ck(!(await shown("ad1")), "标准广告角标卡片被隐藏");
ck(!(await shown("ad2")), "换类名、只剩「广告」二字的卡片也被隐藏");
ck(!(await shown("ad3")), "广告楼层被隐藏");
ck(!(await shown("ad4")), "活动推广卡被隐藏");
ck(await shown("normal"), "标题含「广告」的正常卡片没有被误伤");
ck(await shown("normal2"), "普通卡片正常显示");
ck(await shown("custom"), "自定义规则未配置时不受影响");

/* ---- 2. 播放页：广告容器隐藏、跳过按钮被点、广告视频静音 ---- */
ck(!(await shown("adbox")), "播放器广告容器被隐藏");
ck((await p.evaluate(() => window.__skipped)) >= 1, "带「跳过」的广告按钮被自动点击");
ck(await p.evaluate(() => document.getElementById("adv").muted), "广告视频被静音（不暂停，避免卡住正片）");

/* ---- 3. 计数上报 ---- */
const cnt = await p.evaluate(() => Number(document.documentElement.getAttribute("data-b3x-ad-count")));
ck(Number.isFinite(cnt) && cnt >= 5, "命中计数已上报（" + cnt + " 处）");

/* ---- 4. 关掉总开关：立刻还原，不刷新 ---- */
await p.evaluate(() => document.dispatchEvent(new CustomEvent("bili3x:in", { detail: JSON.stringify({ adBlock: false }) })));
await p.waitForTimeout(60);
ck(await shown("ad1"), "关掉总开关后信息流广告立刻还原");
ck(await shown("ad3"), "关掉总开关后广告楼层立刻还原");
ck(await shown("adbox"), "关掉总开关后播放器广告位立刻还原");

/* ---- 5. 再开 + 只关信息流：播放页仍然清 ---- */
await p.evaluate(() => document.dispatchEvent(new CustomEvent("bili3x:in", {
  detail: JSON.stringify({ adBlock: true, adBlockFeed: false, adBlockPlayer: true })
})));
await p.waitForTimeout(60);
ck(await shown("ad1"), "关闭「信息流广告」后信息流广告不再隐藏");
ck(await shown("ad2"), "关闭「信息流广告」后文字角标卡片不再隐藏");
ck(!(await shown("adbox")), "信息流关掉不影响播放页广告清除");

/* ---- 6. 只关播放页：信息流仍然清 ---- */
await p.evaluate(() => document.dispatchEvent(new CustomEvent("bili3x:in", {
  detail: JSON.stringify({ adBlock: true, adBlockFeed: true, adBlockPlayer: false })
})));
await p.waitForTimeout(60);
ck(!(await shown("ad1")), "只关播放页时信息流广告依旧隐藏");
ck(await shown("adbox"), "关闭「播放页广告」后播放器广告位不再隐藏");

/* ---- 7. 自定义规则：一行一个选择器 ---- */
await p.evaluate(() => document.dispatchEvent(new CustomEvent("bili3x:in", {
  detail: JSON.stringify({ adBlock: true, adBlockFeed: true, adBlockPlayer: true, adBlockExtra: [".custom-ad", "div[data-x='1']"] })
})));
await p.waitForTimeout(80);
ck(!(await shown("custom")), "自定义选择器命中的元素被隐藏");

/* ---- 8. 坏规则不能拖垮其它规则 ---- */
await p.evaluate(() => document.dispatchEvent(new CustomEvent("bili3x:in", {
  detail: JSON.stringify({ adBlockExtra: [".custom-ad{color:red}", ".custom-ad"] })
})));
await p.waitForTimeout(80);
ck(!(await shown("custom")), "写坏的规则被丢弃，后面好的规则仍生效");

/* ---- 9. 非 B 站不加载 ---- */
const p2 = await (await b.newContext()).newPage();
await p2.addInitScript({ content: SRC });
await p2.goto("https://example.com/", { waitUntil: "load" });
ck(await p2.evaluate(() => !window.__bili3xAd), "非 B 站页面不加载广告逻辑");

ck(errs.length === 0, "页面无 JS 报错" + (errs.length ? "：" + errs[0] : ""));

await b.close();
console.log(fail ? `\n${fail} 项失败` : "\n全部通过");
process.exit(fail ? 1 : 0);
