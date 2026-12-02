// 暂停淡出：1 秒线性把音量拉到 0 再暂停，停稳后音量还原（参数与五五客厅「听音乐」一致）
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "file:///Users/wuwu/D%E7%9B%98/%E4%B8%80%E5%8F%B7%E5%AE%9E%E9%AA%8C%E4%B9%A6/node_modules/playwright/index.mjs";
import { ensureFixture, routeBili } from "./_fixture.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = fs.readFileSync(path.join(HERE, "..", "extension", "src", "main.js"), "utf8");
const FX = ensureFixture();

let fail = 0;
const ck = (ok, m) => { console.log((ok ? "PASS " : "FAIL ") + m); if (!ok) fail++; };

async function open(cfg) {
  const b = await chromium.launch({ headless: true, channel: "chrome", args: ["--autoplay-policy=no-user-gesture-required"] });
  const p = await (await b.newContext({ viewport: { width: 1000, height: 700 } })).newPage();
  const errs = [];
  p.on("pageerror", e => errs.push(e.message.slice(0, 140)));
  await routeBili(p, FX);
  await p.addInitScript({ content: SRC });
  await p.goto("https://www.bilibili.com/video/BV1GJ411x7h7/", { waitUntil: "load" });
  await p.evaluate(c => document.dispatchEvent(new CustomEvent("bili3x:in", { detail: JSON.stringify(c) })), cfg);
  await p.evaluate(() => document.getElementById("v").play().catch(() => {}));
  await p.waitForTimeout(900);
  return { b, p, errs };
}

// 在页面里逐 30ms 采样「暂停后」的音量与暂停状态
const tracePause = (p, ms, { hard = false } = {}) => p.evaluate(({ ms, hard }) => new Promise(res => {
  const v = document.getElementById("v");
  const out = [];
  const t0 = performance.now();
  if (hard) v.__bili3xHardPause = true;
  v.pause();
  if (hard) v.__bili3xHardPause = false;
  const iv = setInterval(() => {
    out.push({ t: Math.round(performance.now() - t0), paused: v.paused, vol: +v.volume.toFixed(3) });
    if (performance.now() - t0 > ms) { clearInterval(iv); res(out); }
  }, 30);
}), { ms, hard });

const firstPaused = tr => { const s = tr.find(x => x.paused); return s ? s.t : -1; };
const volAt = (tr, ms) => { const s = tr.find(x => x.t >= ms); return s ? s.vol : -1; };

/* ---- 1. 默认 1 秒 ---- */
{
  const { b, p, errs } = await open({ enabled: true, rate: 1, pauseFade: true, pauseFadeSec: 1, pauseLock: false });
  const tr = await tracePause(p, 1500);
  const at = firstPaused(tr);
  ck(at >= 930 && at <= 1150, `1 秒淡出：约 1000ms 后才真正暂停（实测 ${at}ms）`);
  ck(volAt(tr, 480) > 0.3 && volAt(tr, 480) < 0.7, `中途音量在减弱（0.5s 时 vol=${volAt(tr, 480)}）`);
  const before = tr.filter(x => !x.paused).map(x => x.vol);
  ck(before.every((v, i) => i === 0 || v <= before[i - 1] + 1e-6), "音量单调下降，没有回弹");
  ck(tr[0].vol > 0.95, `起点音量没被压低（${tr[0].vol}）`);
  ck(tr[tr.length - 1].vol === 1, `停稳后音量已还原（vol=${tr[tr.length - 1].vol}）`);
  ck(errs.length === 0, "1 秒臂零页面异常 " + JSON.stringify(errs));
  await b.close();
}

/* ---- 2. 改成 2 秒 ---- */
{
  const { b, p } = await open({ enabled: true, rate: 1, pauseFade: true, pauseFadeSec: 2, pauseLock: false });
  const tr = await tracePause(p, 2500);
  const at = firstPaused(tr);
  ck(at >= 1900 && at <= 2200, `2 秒淡出：约 2000ms 后才暂停（实测 ${at}ms）`);
  ck(volAt(tr, 1000) > 0.35 && volAt(tr, 1000) < 0.65, `2 秒档半程音量 ≈0.5（实得 ${volAt(tr, 1000)}）`);
  await b.close();
}

/* ---- 3. 关掉开关 → 立刻暂停 ---- */
{
  const { b, p } = await open({ enabled: true, rate: 1, pauseFade: false, pauseLock: false });
  const tr = await tracePause(p, 600);
  const at = firstPaused(tr);
  ck(at >= 0 && at <= 120, `关掉淡出：立刻暂停（实测 ${at}ms）`);
  ck(tr.every(x => x.vol > 0.95), "关掉淡出：音量不动");
  await b.close();
}

/* ---- 4. 淡出途中又播 → 撤销淡出、音量还原、不暂停 ---- */
{
  const { b, p } = await open({ enabled: true, rate: 1, pauseFade: true, pauseFadeSec: 1, pauseLock: false });
  await p.evaluate(() => document.getElementById("v").pause());
  await p.waitForTimeout(420);
  const mid = await p.evaluate(() => ({ paused: document.getElementById("v").paused, vol: +document.getElementById("v").volume.toFixed(2) }));
  ck(mid.paused === false && mid.vol < 0.8, `淡出进行中还没暂停（paused=${mid.paused}, vol=${mid.vol}）`);
  await p.evaluate(() => document.getElementById("v").play().catch(() => {}));
  await p.waitForTimeout(1200);
  const after = await p.evaluate(() => ({ paused: document.getElementById("v").paused, vol: +document.getElementById("v").volume.toFixed(2) }));
  ck(after.paused === false, "淡出途中重新播放：不会再被暂停");
  ck(after.vol > 0.95, `音量已还原（vol=${after.vol}）`);
  await b.close();
}

/* ---- 5. 暂停锁自己按的暂停要立刻生效（不走淡出） ---- */
{
  const { b, p } = await open({ enabled: true, rate: 1, pauseFade: true, pauseFadeSec: 2, pauseLock: true });
  const tr = await tracePause(p, 500, { hard: true });
  const at = firstPaused(tr);
  ck(at >= 0 && at <= 120, `硬暂停（锁/守卫用）不等淡出（实测 ${at}ms）`);
  ck(tr.every(x => x.vol > 0.95), "硬暂停不动音量");
  await b.close();
}

console.log(fail ? `\n${fail} 条失败` : "\n全部通过（15/15）");
process.exitCode = fail ? 1 : 0;
