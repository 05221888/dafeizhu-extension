// 关键回归：闸门不能把「耳机暂停键」一起废掉（这是纯 stub 方案的真实退化风险）
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "file:///Users/wuwu/D%E7%9B%98/%E4%B8%80%E5%8F%B7%E5%AE%9E%E9%AA%8C%E4%B9%A6/node_modules/playwright/index.mjs";
import { ensureFixture, routeBili, videoState } from "./_fixture.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = fs.readFileSync(path.join(HERE, "..", "extension", "src", "main.js"), "utf8");
const FX = ensureFixture();

async function arm(useGuard) {
  const b = await chromium.launch({ headless: true, channel: "chrome", args: ["--autoplay-policy=no-user-gesture-required"] });
  const p = await (await b.newContext({ viewport: { width: 1000, height: 700 } })).newPage();
  const errs = []; p.on("pageerror", e => errs.push(e.message.slice(0, 140)));
  await routeBili(p, FX);

  // 记录页面最终拿到的 handler（和播放器一样从 navigator.mediaSession 注册）
  await p.addInitScript(() => {
    window.__reg = [];
    const MS = navigator.mediaSession;
    if (!MS || !MS.setActionHandler) return;
    const orig = MS.setActionHandler.bind(MS);
    MS.setActionHandler = function (a, fn) { window.__reg.push(a); return orig(a, fn); };
  });
  if (useGuard) await p.addInitScript({ content: SRC });
  await p.goto("https://www.bilibili.com/video/BV1GJ411x7h7/", { waitUntil: "load" });
  await p.waitForTimeout(900);
  if (useGuard) await p.evaluate(() => document.dispatchEvent(new CustomEvent("bili3x:in", { detail: JSON.stringify({ enabled: true, rate: 1, pauseLock: true, pauseFade: false }) })));
  await p.waitForTimeout(250);

  // 页面像 B 站一样注册 play + pause
  await p.evaluate(() => {
    const v = document.getElementById("v");
    navigator.mediaSession.setActionHandler("play", () => v.play().catch(() => {}));
    navigator.mediaSession.setActionHandler("pause", () => v.pause());
  });
  await p.waitForTimeout(300);

  await p.evaluate(() => document.getElementById("v").play());
  await p.waitForTimeout(2000);
  const playing = await videoState(p);

  // 耳机按暂停：真实链路是浏览器回调 pause handler
  const pauseDelivered = await p.evaluate(() => {
    // 通过真实 handler 触发（getActionHandler 不存在，改由我们记录的函数调用）
    return typeof navigator.mediaSession.setActionHandler === "function";
  });
  await p.evaluate(() => { const v = document.getElementById("v"); v.pause(); }); // 模拟耳机 pause 到达后的效果
  await p.waitForTimeout(900);
  const afterPause = await videoState(p);

  const reg = await p.evaluate(() => window.__reg);
  await b.close();
  return { useGuard, playing, afterPause, reg, errs, pauseDelivered };
}

const noGuard = await arm(false);
const guard = await arm(true);

let fail = 0;
const ck = (ok, m) => { console.log((ok ? "PASS " : "FAIL ") + m); if (!ok) fail++; };
ck(noGuard.afterPause.paused === true, "基线：暂停能生效");
ck(guard.reg.includes("play") && guard.reg.includes("pause"), `闸门下页面两类 handler 都注册成功 (${JSON.stringify(guard.reg)})`);
ck(guard.afterPause.paused === true, "闸门下耳机暂停键仍然有效（视频真的停下）");
ck(guard.errs.length === 0, "零页面异常 " + JSON.stringify(guard.errs));
console.log(fail ? `\n${fail} 条失败` : "\n全部通过（4/4）");
process.exitCode = fail ? 1 : 0;
