// 回归：暂停后用户滚动/点别处，不能把「后续耳机白发 Play」当成用户意图放行（v3.1 漏判现场）
// 运行：node tests/pause-lock-stale-input-regress.mjs
// 复现用户真实场景：耳机暂停 → 用户滚动/点别处 → 几十秒后耳机白发 Play
import { chromium } from "file:///Users/wuwu/D%E7%9B%98/%E4%B8%80%E5%8F%B7%E5%AE%9E%E9%AA%8C%E4%B9%A6/node_modules/playwright/index.mjs";
import fs from "node:fs";
const SRC = fs.readFileSync("/Users/wuwu/D盘/bilibili-auto-speed/extension/src/main.js","utf8");

async function run(useGuard, {scrollAfterPause, waitMs}) {
  const b = await chromium.launch({ headless:true, args:["--autoplay-policy=no-user-gesture-required"] });
  const p = await (await b.newContext({viewport:{width:1400,height:900}})).newPage();
  if (useGuard) await p.addInitScript({content:SRC});
  await p.goto("https://www.bilibili.com/video/BV1GJ411x7h7/",{waitUntil:"domcontentloaded",timeout:90000});
  await p.waitForTimeout(8000);
  if (useGuard) await p.evaluate(()=>document.dispatchEvent(new CustomEvent("bili3x:in",{detail:JSON.stringify({enabled:true,rate:1,pauseLock:true,pauseFade:false})})));
  await p.waitForTimeout(1000);
  await p.evaluate(()=>{const v=document.querySelector("video"); if(v.paused) v.play().catch(()=>{});});
  await p.waitForTimeout(2500);

  await p.evaluate(()=>document.querySelector("video").pause());   // 耳机按暂停
  await p.waitForTimeout(800);
  const paused = await p.evaluate(()=>{const v=document.querySelector("video");return{paused:v.paused,t:+v.currentTime.toFixed(2)};});

  if (scrollAfterPause) {
    await p.mouse.wheel(0, 400);        // 用户随手滚一下
    await p.waitForTimeout(500);
    await p.mouse.click(200, 850);      // 再点一下页面空白
  }
  await p.waitForTimeout(900);          // 让输入离得远一点

  await p.waitForTimeout(waitMs);
  await p.evaluate(()=>document.querySelector("video").play().catch(()=>{}));  // 耳机白发 Play
  await p.waitForTimeout(1500);
  const after = await p.evaluate(()=>{const v=document.querySelector("video");return{paused:v.paused,t:+v.currentTime.toFixed(2)};});
  await b.close();
  return {useGuard, scrollAfterPause, paused, after};
}

const out=[];
out.push(await run(false,{scrollAfterPause:false, waitMs:0}));
out.push(await run(true, {scrollAfterPause:false, waitMs:0}));
out.push(await run(true, {scrollAfterPause:true,  waitMs:0}));
out.push(await run(true, {scrollAfterPause:true,  waitMs:20000}));

let fail=0; const ck=(ok,m)=>{console.log((ok?"PASS ":"FAIL ")+m); if(!ok)fail++;};
const [A,B,C,D]=out;
ck(A.after.paused===false, "无扩展：外部 Play 能拉起（基线）");
ck(B.after.paused===true,  "有扩展：暂停后立刻外部 Play 被拦");
ck(C.after.paused===true,  "有扩展：暂停后滚动/点别处，外部 Play 仍被拦");
ck(D.after.paused===true,  "有扩展：暂停 20 秒后再被拉起，仍被拦（v3.1 漏判现场）");
console.log(JSON.stringify(out,null,1));
console.log(fail?`\n${fail} 失败`:"\n全部通过（4/4）");
process.exitCode=fail?1:0;
