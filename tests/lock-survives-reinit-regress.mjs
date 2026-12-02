// 回归：切清晰度/播放器重建（emptied + <video> 被替换）+ hash 变化之后，暂停锁必须仍然有效
// 运行：node tests/lock-survives-reinit-regress.mjs
// 真实页：切清晰度（B 站会重建 video 元素 + 发 emptied）之后，耳机 Play 还能不能拦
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

// 用户主动暂停
await p.evaluate(()=>document.querySelector("video").pause());
await p.waitForTimeout(1200);
const paused = await p.evaluate(()=>document.querySelector("video").paused);

// 模拟「过一阵」：hash 变化 + 换源事件 + video 元素被替换（B 站切清晰度就是这样）
await p.evaluate(()=>{
  location.hash = '#reply123';
  const old = document.querySelector("video");
  old.dispatchEvent(new Event("emptied"));
  // 造一个新的 video 元素（模拟播放器重建），替换掉旧的
  const nv = old.cloneNode(true);
  old.parentNode.replaceChild(nv, old);
});
await p.waitForTimeout(2500);
const afterReinit = await p.evaluate(()=>{
  const v=document.querySelector("video");
  return {paused:v.paused, t:+v.currentTime.toFixed(2)};
});

// 耳机发 Play
await p.evaluate(()=>document.querySelector("video").play().catch(()=>{}));
await p.waitForTimeout(2000);
const afterExt = await p.evaluate(()=>{
  const v=document.querySelector("video");
  return {paused:v.paused, t:+v.currentTime.toFixed(2)};
});

await b.close();
let fail=0; const ck=(ok,m)=>{console.log((ok?"PASS ":"FAIL ")+m); if(!ok)fail++;};
ck(paused===true, "前置：用户暂停");
ck(afterReinit.paused===true, `换源+hash 变化后仍是暂停（paused=${afterReinit.paused}）`);
ck(afterExt.paused===true, `换源后耳机 Play 仍被拦（paused=${afterExt.paused}）`);
console.log(JSON.stringify({paused, afterReinit, afterExt},null,1));
console.log(fail?`\n${fail} 失败`:"\n全部通过（3/3）");
process.exitCode=fail?1:0;
