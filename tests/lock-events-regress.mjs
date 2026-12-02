// 回归：ended / emptied 等事件不能把暂停锁白送掉
// 运行：node tests/lock-events-regress.mjs   （本地夹具，逐事件对照）
import { chromium } from "file:///Users/wuwu/D%E7%9B%98/%E4%B8%80%E5%8F%B7%E5%AE%9E%E9%AA%8C%E4%B9%A6/node_modules/playwright/index.mjs";
import fs from "node:fs";
import { ensureFixture, routeBili } from "./_fixture.mjs";

const SRC = fs.readFileSync(new URL("../extension/src/main.js", import.meta.url), "utf8");
const FX = ensureFixture();

async function arm(after) {
  const b = await chromium.launch({ headless: true, channel: "chrome", args: ["--autoplay-policy=no-user-gesture-required"] });
  const p = await (await b.newContext({ viewport: { width: 1000, height: 700 } })).newPage();
  const errs = []; p.on("pageerror", e => errs.push(e.message.slice(0, 140)));
  await routeBili(p, FX);
  await p.addInitScript({ content: SRC });
  await p.goto("https://www.bilibili.com/video/BV1GJ411x7h7/", { waitUntil: "load" });
  await p.waitForTimeout(900);
  await p.evaluate(() => document.dispatchEvent(new CustomEvent("bili3x:in", { detail: JSON.stringify({ enabled: true, rate: 1, pauseLock: true, pauseFade: false }) })));
  await p.waitForTimeout(250);
  await p.evaluate(() => document.getElementById("v").play());
  await p.waitForTimeout(2000);
  await p.evaluate(() => document.getElementById("v").pause());
  await p.waitForTimeout(900);
  const paused = await p.evaluate(() => document.getElementById("v").paused);

  if (after === "emptied") await p.evaluate(() => document.getElementById("v").dispatchEvent(new Event("emptied")));
  if (after === "ended") await p.evaluate(() => document.getElementById("v").dispatchEvent(new Event("ended")));
  await p.waitForTimeout(800);

  await p.evaluate(() => document.getElementById("v").play().catch(() => {}));
  await p.waitForTimeout(1500);
  const out = await p.evaluate(() => ({ paused: document.getElementById("v").paused, t: +document.getElementById("v").currentTime.toFixed(2) }));
  await b.close();
  return { after, paused, out, errs };
}

const rows = [];
for (const a of ["none", "emptied", "ended"]) rows.push(await arm(a));

let fail = 0;
const ck = (ok, m) => { console.log((ok ? "PASS " : "FAIL ") + m); if (!ok) fail++; };
const [base, emp, end] = rows;
ck(base.paused, "前置：三个臂都能暂停");
ck(base.out.paused === true, "基准：外部 Play 被拦");
ck(emp.out.paused === true, `emptied（换源/重挂）之后外部 Play 仍被拦（paused=${emp.out.paused}）`);
ck(end.out.paused === true, `假 ended 之后外部 Play 仍被拦（paused=${end.out.paused}）`);
ck(rows.every(r => r.errs.length === 0), "零页面异常");
console.log(JSON.stringify(rows, null, 1));
console.log(fail ? `\n${fail} 失败` : "\n全部通过（5/5）");
process.exitCode = fail ? 1 : 0;
