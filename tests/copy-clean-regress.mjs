// 对外文案不出现其他项目的名字 / 对比话术
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const BAD = /(OneTab|GoFullPage|Tampermonkey|Bilibili-Evolved|h5player|BiliSpeedUp|bili-overdrive|bilibili-speed-enhancer)/i;
let fail = 0;
const ck = (ok, m) => { console.log((ok ? "PASS " : "FAIL ") + m); if (!ok) fail++; };

function walk(dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    const st = fs.statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (/\.(js|html|css|json|md)$/i.test(name)) out.push(p);
  }
  return out;
}

const extFiles = walk(path.join(ROOT, "extension"));
const extHits = extFiles.filter(f => BAD.test(fs.readFileSync(f, "utf8"))).map(f => path.relative(ROOT, f));
ck(extHits.length === 0, "扩展界面与代码无其他项目名" + (extHits.length ? "（" + extHits.join(", ") + "）" : ""));

for (const name of ["README.md", "tests/README.md"]) {
  const txt = fs.readFileSync(path.join(ROOT, name), "utf8");
  ck(!BAD.test(txt), name + " 无其他项目名");
}

const html = fs.readFileSync(path.join(ROOT, "extension/collector/collector.html"), "utf8");
ck(!/像 .{0,20}一样/.test(html), "收纳设置不再写「像某某一样」");
ck(/标签栏最左侧/.test(html), "自动固定文案改为「固定在标签栏最左侧」");

console.log(fail ? `\n${fail} 项失败` : "\n全部通过");
process.exit(fail ? 1 : 0);
