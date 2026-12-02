// 设置页「开关收纳」：默认收起、点开可调、是否默认展开可自定义
import { chromium } from "file:///Users/wuwu/D%E7%9B%98/%E4%B8%80%E5%8F%B7%E5%AE%9E%E9%AA%8C%E4%B9%A6/node_modules/playwright/index.mjs";

const URL = "file:///Users/wuwu/D盘/bilibili-auto-speed/extension/popup/popup.html";

const STUB = `
  try { window.__store = JSON.parse(localStorage.getItem('__store') || '{}'); } catch (e) { window.__store = {}; }
  window.__sets = [];
  window.chrome = { storage: {
    local: {
      get: function (k, cb) {
        var out = {};
        if (typeof k === 'string') out[k] = window.__store[k];
        else if (Array.isArray(k)) k.forEach(function (x) { out[x] = window.__store[x]; });
        if (cb) cb(out);
      },
      set: function (obj, cb) {
        window.__sets.push(obj);
        Object.assign(window.__store, obj);
        try { localStorage.setItem('__store', JSON.stringify(window.__store)); } catch (e) {}
        if (cb) cb();
      }
    },
    onChanged: { addListener: function (f) { window.__onChanged = f; }, removeListener: function () {} }
  }};
`;

const b = await chromium.launch({ headless: true, channel: "chrome" });
const p = await (await b.newContext({ viewport: { width: 360, height: 760 } })).newPage();
const errs = [];
p.on("pageerror", e => errs.push(e.message.slice(0, 140)));
await p.addInitScript({ content: STUB });
await p.goto(URL);
await p.waitForTimeout(250);

let fail = 0;
const ck = (ok, m) => { console.log((ok ? "PASS " : "FAIL ") + m); if (!ok) fail++; };
const hidden = () => p.evaluate(() => document.getElementById("foldBody").hidden);
const count = () => p.textContent("#foldCount");
const lastConfig = () => p.evaluate(() => window.__sets.filter(o => o.bili3xConfig).at(-1)?.bili3xConfig);

/* ---- 1. 默认收起，但仍能看到「已开 N 项」 ---- */
ck(await hidden(), "默认收起：收纳区不展开");
ck((await count()) === "12", "收起时也能看到「已开 12 项」（实际 " + (await count()) + "）");

/* ---- 2. 点标题展开 ---- */
await p.click("#foldHead");
await p.waitForTimeout(80);
ck(!(await hidden()), "点收纳标题展开");
ck((await p.getAttribute("#foldHead", "aria-expanded")) === "true", "aria-expanded 同步");
ck((await p.getAttribute("#fold", "data-open")) === "1", "展开状态写到 data-open");

/* ---- 3. 计数跟着开关走 ---- */
await p.uncheck("#allSites");
await p.waitForTimeout(50);
ck((await count()) === "11", "关掉一个开关，计数变 11");
await p.check("#allSites");

/* ---- 4. 「默认展开」偏好可自定义，重开弹层生效 ---- */
ck(!(await p.isChecked("#foldDefault")), "「默认展开」初始关闭");
await p.check("#foldDefault");
await p.waitForTimeout(50);
const uiSets = await p.evaluate(() => window.__sets);
ck(uiSets.some(o => o.bili3xUi && o.bili3xUi.foldOpen === true), "打开「默认展开」写入 bili3xUi");

await p.reload();
await p.waitForTimeout(300);
ck(!(await hidden()), "重开弹层：按偏好直接展开");

await p.uncheck("#foldDefault");
await p.waitForTimeout(50);
await p.reload();
await p.waitForTimeout(300);
ck(await hidden(), "关掉偏好后重开：恢复收起");

/* ---- 5. 收纳里的开关照常生效 ---- */
await p.click("#foldHead");
await p.uncheck("#adBlock");
await p.waitForTimeout(50);
ck((await lastConfig())?.adBlock === false, "收纳里的广告开关照常生效");
ck((await count()) === "11", "广告总开关关掉后计数 -1");

ck(errs.length === 0, "无 JS 报错" + (errs.length ? "：" + errs[0] : ""));

await b.close();
console.log(fail ? `\n${fail} 项失败` : "\n全部通过");
process.exit(fail ? 1 : 0);
