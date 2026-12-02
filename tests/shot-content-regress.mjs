// 并入后的 shot/content.js：框选、滚动回报、恢复（不依赖真实扩展环境）
import fs from "node:fs";
import { chromium } from "file:///Users/wuwu/D%E7%9B%98/%E4%B8%80%E5%8F%B7%E5%AE%9E%E9%AA%8C%E4%B9%A6/node_modules/playwright/index.mjs";

const SRC = fs.readFileSync(new URL("../extension/shot/content.js", import.meta.url), "utf8");

const PAGE = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
  body{margin:0;font:14px sans-serif}
  #box{position:absolute;left:40px;top:60px;width:300px;height:200px;overflow:auto;border:1px solid #ccc}
  #inner{height:900px;background:linear-gradient(#fff,#eee)}
</style></head><body><div id="box"><div id="inner">可滚动内容</div></div></body></html>`;

const b = await chromium.launch({ headless: true, channel: "chrome" });
const p = await (await b.newContext({ viewport: { width: 800, height: 600 } })).newPage();
const errs = [];
p.on("pageerror", e => errs.push(e.message.slice(0, 140)));
await p.setContent(PAGE);
await p.addScriptTag({ content: `
  window.__listeners = [];
  window.__sent = [];
  window.chrome = { runtime: {
    onMessage: { addListener: function (f) { window.__listeners.push(f); } },
    sendMessage: function (m) { window.__sent.push(m); }
  }};
` });
await p.addScriptTag({ content: SRC });
await p.waitForTimeout(100);

let fail = 0;
const ck = (ok, m) => { console.log((ok ? "PASS " : "FAIL ") + m); if (!ok) fail++; };
const send = msg => p.evaluate(m => new Promise(res => {
  let done = false;
  const reply = x => { if (!done) { done = true; res(x); } };
  window.__listeners.forEach(f => { try { f(m, {}, reply); } catch (e) { reply({ ok: false, error: String(e) }); } });
  setTimeout(() => reply(null), 2500);
}), msg);

ck((await p.evaluate(() => window.__listeners.length)) === 1, "content.js 注册了一个消息监听");

/* 框选：高亮可滚动容器 → 点击 → 回报 ASC_PICKED */
let r = await send({ type: "ASC_BEGIN_PICK", range: { mode: "all" } });
ck(r && r.ok, "收到框选指令");
await p.mouse.move(180, 150);
await p.waitForTimeout(80);
ck(await p.evaluate(() => {
  const o = document.getElementById("__ASC_OVERLAY__");
  return !!o && getComputedStyle(o).display === "block";
}), "鼠标移到可滚动窗口上出现高亮框");
await p.mouse.click(180, 150);
await p.waitForTimeout(120);
const picked = await p.evaluate(() => window.__sent.find(m => m.type === "ASC_PICKED"));
ck(!!picked && picked.auto === true && picked.info && picked.info.maxTop > 0,
  "点选后回报 ASC_PICKED 与小窗口尺寸（maxTop=" + (picked && picked.info && picked.info.maxTop) + "）");
ck(!(await p.evaluate(() => document.getElementById("__ASC_OVERLAY__"))), "选完把高亮框清掉");

/* 滚动回报：滚到 120，回报真实位置和内容区矩形 */
r = await send({ type: "ASC_SCROLL", top: 120, delay: 60 });
ck(!!r && r.ok && Math.abs(r.actualTop - 120) <= 2, "ASC_SCROLL 滚到 120 并回报（actualTop=" + (r && r.actualTop) + "）");
ck(!!r && r.rect && r.rect.width > 0 && r.rect.height > 0, "回报内容区矩形给采集页裁剪");

/* 位置查询：区域 / 全屏（要在 RESTORE 之前，RESTORE 会清掉选中目标） */
const posR = await send({ type: "ASC_POS_REGION" });
ck(!!posR && posR.ok && posR.maxTop > 0, "ASC_POS_REGION 能读到小窗口当前位置");
const posF = await send({ type: "ASC_POS_FULL" });
ck(!!posF && posF.ok && posF.clientHeight > 0, "ASC_POS_FULL 能读到整页位置");

/* 恢复：scrollTop 回到点选前 */
r = await send({ type: "ASC_RESTORE" });
const top = await p.evaluate(() => document.getElementById("box").scrollTop);
ck(!!r && r.ok && top === 0, "ASC_RESTORE 把滚动位置还原（scrollTop=" + top + "）");

ck(errs.length === 0, "页面无 JS 报错" + (errs.length ? "：" + errs[0] : ""));

await b.close();
console.log(fail ? `\n${fail} 项失败` : "\n全部通过");
process.exit(fail ? 1 : 0);
