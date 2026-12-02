// 需要先运行 fixtures/server.mjs（端口 18777），或设置 FIXTURE_DIR
// 运行：node tests/mediasession-chain-regress.mjs
import { chromium } from "file:///Users/wuwu/D%E7%9B%98/%E4%B8%80%E5%8F%B7%E5%AE%9E%E9%AA%8C%E4%B9%A6/node_modules/playwright/index.mjs";
import fs from "node:fs";
const SRC = fs.readFileSync("/Users/wuwu/D盘/bilibili-auto-speed/extension/src/main.js", "utf8");
const PAGE = fs.readFileSync("/tmp/fixture-page.html", "utf8").replace("guard-fixture.mp4", "/v.mp4");
const MP4 = fs.readFileSync("/tmp/guard-fixture.mp4");

// record what action handlers the page registers on the REAL mediaSession
const RECORDER = `
  window.__handlers = {};
  (function(){
    var MS = navigator.mediaSession;
    if (!MS || !MS.setActionHandler) { window.__msMissing = true; return; }
    var orig = MS.setActionHandler.bind(MS);
    MS.setActionHandler = function(action, fn) {
      window.__handlers[action] = fn;
      try { return orig(action, fn); } catch (e) { return undefined; }
    };
  })();
`;

async function arm(label, useGuard) {
  const b = await chromium.launch({ headless: true, channel: "chrome", args: ["--autoplay-policy=no-user-gesture-required"] });
  const p = await (await b.newContext({ viewport: { width: 1000, height: 700 } })).newPage();
  await p.route("https://www.bilibili.com/**", route => {
    const req = route.request(), u = req.url();
    if (u.endsWith(".mp4")) {
      const m = /bytes=(\d*)-(\d*)/.exec(req.headers()["range"] || "");
      if (m) { const s = m[1] ? +m[1] : 0, e = m[2] ? +m[2] : MP4.length - 1;
        return route.fulfill({ status: 206, headers: { "Content-Type": "video/mp4", "Accept-Ranges": "bytes", "Content-Range": `bytes ${s}-${e}/${MP4.length}`, "Content-Length": String(e - s + 1) }, body: MP4.subarray(s, e + 1) }); }
      return route.fulfill({ status: 200, headers: { "Content-Type": "video/mp4", "Accept-Ranges": "bytes", "Content-Length": String(MP4.length) }, body: MP4 });
    }
    route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: PAGE });
  });
  await p.addInitScript({ content: RECORDER });
  if (useGuard) await p.addInitScript({ content: SRC });
  await p.goto("https://www.bilibili.com/video/BV1GJ411x7h7/", { waitUntil: "load" });
  await p.waitForTimeout(1000);
  if (useGuard) await p.evaluate(() => document.dispatchEvent(new CustomEvent("bili3x:in", { detail: JSON.stringify({ enabled: true, rate: 1, pauseLock: true, pauseFade: false }) })));

  // the fixture page itself never registers handlers; emulate a player that does (like B站)
  await p.evaluate(() => {
    const MS = navigator.mediaSession;
    const v = document.getElementById("v");
    MS.setActionHandler("play", () => { v.play().catch(() => {}); });
    MS.setActionHandler("pause", () => { v.pause(); });
  });
  await p.waitForTimeout(400);
  const registered = await p.evaluate(() => Object.keys(window.__handlers || {}));

  await p.evaluate(() => document.getElementById("v").play());
  await p.waitForTimeout(2500);
  const box = await p.evaluate(() => { const r = document.getElementById("v").getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
  await p.mouse.click(box.x, box.y);           // user pause
  await p.waitForTimeout(1000);
  const afterPause = await p.evaluate(() => ({ paused: document.getElementById("v").paused, t: +document.getElementById("v").currentTime.toFixed(2) }));

  // exactly what Chrome does when an AVRCP Play arrives for the now-playing tab
  const invoked = await p.evaluate(() => {
    const fn = (window.__handlers || {}).play;
    if (typeof fn !== "function") return "no-handler";
    fn(); return "invoked";
  });
  await p.waitForTimeout(2500);
  const after = await p.evaluate(() => ({ paused: document.getElementById("v").paused, t: +document.getElementById("v").currentTime.toFixed(2) }));
  await b.close();
  return { label, registered, invoked, afterPause, after };
}

const noGuard = await arm("no guard", false);
const guard = await arm("with guard", true);

let fail = 0;
const ck = (ok, m) => { console.log((ok ? "PASS " : "FAIL ") + m); if (!ok) fail++; };
ck(noGuard.registered.includes("play"), `no-guard: page registered 'play' handler (${JSON.stringify(noGuard.registered)})`);
ck(noGuard.after.paused === false, `no-guard: mediaSession Play handler resumes the video (paused=${noGuard.after.paused})`);
ck(guard.registered.includes("play"), `with guard: page still registers handlers through the gate (${JSON.stringify(guard.registered)})`);
ck(guard.after.paused === true, `with guard: external Play is gated → video stays paused (paused=${guard.after.paused})`);
ck(Math.abs(guard.after.t - guard.afterPause.t) < 0.6, `with guard: position unchanged (${guard.afterPause.t} → ${guard.after.t})`);
console.log("\n" + JSON.stringify({ noGuard, guard }, null, 1));
console.log(fail ? `\n${fail} FAILED` : "\nALL PASS (5/5)");
process.exitCode = fail ? 1 : 0;
