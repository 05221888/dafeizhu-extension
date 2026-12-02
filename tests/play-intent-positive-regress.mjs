// 正向臂：暂停后用户自己点播放器，必须能恢复（防止收得太紧把用户也拦住）
import { chromium } from "file:///Users/wuwu/D%E7%9B%98/%E4%B8%80%E5%8F%B7%E5%AE%9E%E9%AA%8C%E4%B9%A6/node_modules/playwright/index.mjs";
import fs from "node:fs";
const SRC = fs.readFileSync("/Users/wuwu/D盘/bilibili-auto-speed/extension/src/main.js","utf8");

async function run(label, how) {
  const b = await chromium.launch({ headless:true, channel: "chrome", args:["--autoplay-policy=no-user-gesture-required"] });
  const p = await (await b.newContext({viewport:{width:1400,height:900}})).newPage();
  const errs=[]; p.on("pageerror", e=>errs.push(e.message.slice(0,140)));
  await p.addInitScript({content:SRC});
  await p.goto("https://www.bilibili.com/video/BV1GJ411x7h7/",{waitUntil:"domcontentloaded",timeout:90000});
  await p.waitForTimeout(8000);
  await p.evaluate(()=>document.dispatchEvent(new CustomEvent("bili3x:in",{detail:JSON.stringify({enabled:true,rate:1,pauseLock:true,pauseFade:false})})));
  await p.waitForTimeout(1000);
  await p.evaluate(()=>{const v=document.querySelector("video"); if(v.paused) v.play().catch(()=>{});});
  await p.waitForTimeout(2500);

  const box = await p.evaluate(()=>{const r=document.querySelector("video").getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2};});
  /* B 站播放器第一次点击常常只唤出控件、不切换播放状态，
     所以「点一下就暂停」不是可靠前置。重试到真的暂停为止（最多 4 次）。 */
  let paused = false;
  for (let i = 0; i < 4 && !paused; i++) {
    await p.mouse.click(box.x, box.y);
    await p.waitForTimeout(1000);
    paused = await p.evaluate(()=>document.querySelector("video").paused);
  }

  if (how==="click") await p.mouse.click(box.x, box.y);           // 再点画面恢复
  else await p.keyboard.press("Space");                            // 空格恢复
  await p.waitForTimeout(1800);
  const after = await p.evaluate(()=>{const v=document.querySelector("video");return{paused:v.paused,t:+v.currentTime.toFixed(2)};});
  const ver = await p.evaluate(() => ({
    global: window.__bili3xVersion,
    attr: document.documentElement.getAttribute("data-bili3x-ver"),
    hasStatus: typeof window.__bili3xStatus === "function",
    status: typeof window.__bili3xStatus === "function" ? window.__bili3xStatus() : null,
  }));
  await b.close();
  return {label, paused, after, errs, ver};
}

const a = await run("点画面恢复","click");
const b2 = await run("空格恢复","space");
let fail=0; const ck=(ok,m)=>{console.log((ok?"PASS ":"FAIL ")+m); if(!ok)fail++;};
ck(a.paused===true, "前置：点击画面能把视频暂停（最多重试 4 次）");
ck(a.after.paused===false, `点击画面能恢复（paused=${a.after.paused}）`);
ck(b2.after.paused===false, `空格键能恢复（paused=${b2.after.paused}）`);
/* B 站自己的埋点会间歇抛 "COLS: response timeout" —— 无扩展的对照组也会出现，
   所以只把「不是站点自带错误」的异常算失败。 */
const SITE_NOISE = /^COLS: /;
const realErrs = [...a.errs, ...b2.errs].filter(m => !SITE_NOISE.test(m));
ck(realErrs.length === 0, "零扩展自身异常 " + JSON.stringify(realErrs));

/* 版本自证：页面上必须能读到版本号与状态函数，
   否则「改完不生效」这类问题无法从外部发现。 */
ck(!!a.ver.global && a.ver.global === a.ver.attr,
   `页面版本自证一致（global=${a.ver.global}, dom=${a.ver.attr}）`);
ck(a.ver.hasStatus && b2.ver.hasStatus, "页面暴露 __bili3xStatus 状态函数");
console.log(JSON.stringify({a,b2},null,1));
console.log(fail?`\n${fail} 失败`:"\n全部通过（6/6）");
process.exitCode=fail?1:0;
