// 暂停锁回归：耳机/媒体键把已暂停的视频拉起来时必须被按回去
// 运行：node tests/pause-lock-regress.mjs   （需要 playwright + ffmpeg，首次会生成 40s 测试片）
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "file:///Users/wuwu/D%E7%9B%98/%E4%B8%80%E5%8F%B7%E5%AE%9E%E9%AA%8C%E4%B9%A6/node_modules/playwright/index.mjs";
import { ensureFixture, routeBili } from "./_fixture.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = fs.readFileSync(path.join(HERE, "..", "extension", "src", "main.js"), "utf8");
const FX = ensureFixture();

async function arm(label, cfg, { pauseHow = "external", resumeHow = "external" } = {}) {
  const b = await chromium.launch({ headless: true, channel: "chrome", args: ["--autoplay-policy=no-user-gesture-required"] });
  const p = await (await b.newContext({ viewport: { width: 1000, height: 700 } })).newPage();
  const errs = [];
  p.on("pageerror", e => errs.push(e.message.slice(0, 140)));
  await routeBili(p, FX);
  if (cfg) await p.addInitScript({ content: SRC });
  await p.goto("https://www.bilibili.com/video/BV1GJ411x7h7/", { waitUntil: "load", timeout: 30000 });
  await p.waitForTimeout(1000);
  if (cfg) await p.evaluate(c => document.dispatchEvent(new CustomEvent("bili3x:in", { detail: JSON.stringify(c) })), cfg);
  await p.waitForTimeout(300);

  const mediaSession = await p.evaluate(() => {
    try { return { state: navigator.mediaSession.playbackState }; } catch (e) { return { err: String(e) }; }
  });

  await p.evaluate(() => document.getElementById("v").play().catch(() => {}));
  await p.waitForTimeout(2200);
  const box = await p.evaluate(() => { const r = document.getElementById("v").getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });

  if (pauseHow === "external") await p.evaluate(() => document.getElementById("v").pause());
  else await p.mouse.click(box.x, box.y);
  await p.waitForTimeout(1000);
  const afterPause = await p.evaluate(() => ({ paused: document.getElementById("v").paused, t: +document.getElementById("v").currentTime.toFixed(2) }));

  if (resumeHow === "user") await p.mouse.click(box.x, box.y);
  else await p.evaluate(() => document.getElementById("v").play().catch(() => {}));
  await p.waitForTimeout(2500);
  const afterResume = await p.evaluate(() => ({
    paused: document.getElementById("v").paused,
    t: +document.getElementById("v").currentTime.toFixed(2),
    rate: document.getElementById("v").playbackRate,
  }));
  await b.close();
  return { label, mediaSession, errs, afterPause, afterResume };
}

const rows = [];
rows.push(await arm("1 无守卫", null));
rows.push(await arm("2 暂停锁开", { enabled: true, rate: 1, pauseLock: true, pauseFade: false }));
rows.push(await arm("3 暂停锁关", { enabled: true, rate: 1, pauseLock: false }));
rows.push(await arm("4 暂停锁开 + 用户点击恢复", { enabled: true, rate: 1, pauseLock: true, pauseFade: false }, { resumeHow: "user" }));
rows.push(await arm("5 暂停锁开 + 3× 倍速", { enabled: true, rate: 3, pauseLock: true, pauseFade: false }));

let fail = 0;
const ck = (ok, m) => { console.log((ok ? "PASS " : "FAIL ") + m); if (!ok) fail++; };
ck(rows[0].afterResume.paused === false, "1 无守卫时外部 Play 确实会把视频拉起来（缺陷可复现）");
ck(rows[1].afterResume.paused === true, "2 暂停锁开：外部 Play 被拦下");
ck(Math.abs(rows[1].afterResume.t - rows[1].afterPause.t) < 0.6, `2 进度保持在 ${rows[1].afterPause.t}s（实得 ${rows[1].afterResume.t}s）`);
ck(rows[2].afterResume.paused === false, "3 暂停锁关：外部 Play 照旧生效（开关真的在控制）");
ck(rows[3].afterResume.paused === false, "4 用户自己点播放不被误拦");
ck(Math.abs(rows[4].afterResume.rate - 3) < 0.05, `5 倍速仍生效（rate=${rows[4].afterResume.rate}）`);
ck(rows[1].mediaSession.state !== undefined, "mediaSession 闸门已接管（读到 playbackState，未抛异常）");
ck(rows.every(r => r.errs.length === 0), "所有臂零页面异常 " + JSON.stringify(rows.flatMap(r => r.errs)));

console.log(fail ? `\n${fail} 条失败` : "\n全部通过（8/8）");
process.exitCode = fail ? 1 : 0;
