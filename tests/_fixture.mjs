// 共享：生成/复用本地测试视频与页面（无需外部服务器，走 Playwright 路由拦截）
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const TMP = path.join(HERE, ".fixture");
export const MP4_PATH = path.join(TMP, "clip.mp4");
export const PAGE_PATH = path.join(TMP, "page.html");

export function ensureFixture() {
  fs.mkdirSync(TMP, { recursive: true });
  if (!fs.existsSync(MP4_PATH)) {
    execFileSync("ffmpeg", ["-y", "-f", "lavfi", "-i", "testsrc=size=640x360:rate=25:duration=40",
      "-f", "lavfi", "-i", "sine=frequency=440:duration=40",
      "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac",
      "-movflags", "+faststart", MP4_PATH], { stdio: "ignore" });
  }
  fs.writeFileSync(PAGE_PATH, `<!DOCTYPE html><html><head><meta charset="utf-8"><title>fixture</title></head>
<body style="margin:0;background:#111"><video id="v" src="/v.mp4" width="640" height="360" controls></video></body></html>`);
  return { mp4: fs.readFileSync(MP4_PATH), page: fs.readFileSync(PAGE_PATH, "utf8") };
}

// 把 https://www.bilibili.com/** 全部本地化：HTML + 支持 Range 的 mp4
export async function routeBili(page, fx) {
  await page.route("https://www.bilibili.com/**", route => {
    const req = route.request(), u = req.url();
    if (u.endsWith(".mp4")) {
      const m = /bytes=(\d*)-(\d*)/.exec(req.headers()["range"] || "");
      if (m) {
        const s = m[1] ? +m[1] : 0, e = m[2] ? +m[2] : fx.mp4.length - 1;
        return route.fulfill({ status: 206, headers: {
          "Content-Type": "video/mp4", "Accept-Ranges": "bytes",
          "Content-Range": `bytes ${s}-${e}/${fx.mp4.length}`,
          "Content-Length": String(e - s + 1) }, body: fx.mp4.subarray(s, e + 1) });
      }
      return route.fulfill({ status: 200, headers: {
        "Content-Type": "video/mp4", "Accept-Ranges": "bytes",
        "Content-Length": String(fx.mp4.length) }, body: fx.mp4 });
    }
    route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: fx.page });
  });
}

// 统一的「外部拉起」与「用户点击」动作，供各回归复用
export async function clickCenter(page) {
  const box = await page.evaluate(() => { const r = document.getElementById("v").getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
  await page.mouse.click(box.x, box.y);
  return box;
}
export const externalPlay = page => page.evaluate(() => document.getElementById("v").play().catch(() => {}));
export const externalPause = page => page.evaluate(() => document.getElementById("v").pause());
export const videoState = page => page.evaluate(() => {
  const v = document.getElementById("v");
  return { paused: v.paused, t: +v.currentTime.toFixed(2), rate: v.playbackRate };
});
