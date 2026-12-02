// 回归：设备/系统在短时间内连发多次 Play，不能被任何「再按一次放行」通道绕过
// 运行：node tests/repeated-play-blocked-regress.mjs
// 抖动场景：设备在 10 秒内连发 3 次 Play，不应被「二按放行」绕过
import { chromium } from "file:///Users/wuwu/D%E7%9B%98/%E4%B8%80%E5%8F%B7%E5%AE%9E%E9%AA%8C%E4%B9%A6/node_modules/playwright/index.mjs";
import fs from "node:fs";
const SRC = fs.readFileSync("/Users/wuwu/D盘/bilibili-auto-speed/extension/src/main.js","utf8");

const b = await chromium.launch({ headless:true, args:["--autoplay-policy=no-user-gesture-required"] });
const p = await (await b.newContext({viewport:{width:1400,height:900}})).newPage();
await p.addInitScript({content:SRC});
await p.goto("https://www.bilibili.com/video/BV1GJ411x7h7/",{waitUntil:"domcontentloaded",timeout:90000});
await p.waitForTimeout(8000);
await p.evaluate(()=>document.dispatchEvent(new CustomEvent("bili3x:in",{detail:JSON.stringify({enabled:true,rate:1,pauseLock:true,pauseFade:false})})));
await p.waitForTimeout(1000);
await p.evaluate(()=>{const v=document.querySelector("video"); if(v.paused) v.play().catch(()=>{});});
await p.waitForTimeout(2500);
await p.evaluate(()=>document.querySelector("video").pause());
await p.waitForTimeout(1000);

const rounds=[];
for (let i=0;i<4;i++){
  await p.evaluate(()=>document.querySelector("video").play().catch(()=>{}));
  await p.waitForTimeout(1200);
  rounds.push(await p.evaluate(()=>document.querySelector("video").paused));
  await p.waitForTimeout(300);
}
await b.close();

let fail=0; const ck=(ok,m)=>{console.log((ok?"PASS ":"FAIL ")+m); if(!ok)fail++;};
console.log("每轮是否仍暂停:", JSON.stringify(rounds));
ck(rounds[0]===true, "第1次被拦");
ck(rounds[1]===true, "第2次（6秒内）被拦 —— 抖动不算双按");
ck(rounds[2]===true, "第3次被拦");
ck(rounds[3]===true, "第4次被拦");
console.log(fail?`\n${fail} 失败`:"\n全部通过（4/4）");
process.exitCode=fail?1:0;
