/* 大肥猪 · 全站倍速 —— 隔离世界桥接
 * 职责：在 chrome.storage（扩展）与页面主世界（main.js）之间搬运配置。
 * 通道：documentElement 的 data-bili3x 属性（首帧）+ CustomEvent（运行期）。
 * v3.0 起所有 frame 都会注入，iframe 里的播放器同样能拿到同一份配置。
 */
(function () {
  'use strict';
  if (window.__bili3xBridge) return;
  window.__bili3xBridge = true;

  var KEY = 'bili3xConfig';
  var COLLECT_KEY = 'bili3xCollect';
  var COLLECT_PREFS_KEY = 'bili3xCollectPrefs';
  var DEFAULTS = {
    enabled: true,
    allSites: true,
    rate: 3,
    showBadge: true,
    preservePitch: true,
    introSkip: true,
    introSec: 15,
    outroSkip: true,
    outroSec: 20,
    chainOnly: false,
    pauseLock: true,
    allowHeadsetResume: false,
    pauseFade: true,
    pauseFadeSec: 1,
    adBlock: true,
    adBlockFeed: true,
    adBlockPlayer: true,
    adBlockExtra: [],
    badgeIdleHide: true,
    idleOnlyFullscreen: true,
    shotBtn: true
  };
  var last = null;

  function merge(obj) {
    var out = {};
    for (var k in DEFAULTS) {
      if (Object.prototype.hasOwnProperty.call(DEFAULTS, k)) out[k] = DEFAULTS[k];
    }
    if (obj && typeof obj === 'object') {
      for (var j in obj) {
        if (Object.prototype.hasOwnProperty.call(obj, j) && obj[j] !== undefined) out[j] = obj[j];
      }
    }
    return out;
  }

  function fanout(s) {
    /* iframe 不再各带一份隔离世界桥接：顶层把配置 postMessage 给直接子 frame，
       子 frame 里的 frame-rate.js 再往下转发。跨域也允许。 */
    try {
      for (var i = 0; i < window.frames.length; i++) {
        try { window.frames[i].postMessage({ type: 'BILI3X_CONFIG', detail: s }, '*'); } catch (e) { /* 忽略 */ }
      }
    } catch (e) { /* 忽略 */ }
  }

  function deliver(cfg) {
    var s = JSON.stringify(cfg);
    last = s;
    try { document.documentElement.setAttribute('data-bili3x', s); } catch (e) { /* 忽略 */ }
    try { document.dispatchEvent(new CustomEvent('bili3x:in', { detail: s })); } catch (e) { /* 忽略 */ }
    fanout(s);
  }

  /* 收纳夹计数 / 设置 → 页面左上角图标 */
  function deliverCollect() {
    try {
      chrome.storage.local.get([COLLECT_KEY, COLLECT_PREFS_KEY], function (res) {
        if (chrome.runtime.lastError) return;
        var list = Array.isArray(res && res[COLLECT_KEY]) ? res[COLLECT_KEY] : [];
        var n = list.reduce(function (sum, g) { return sum + (g && g.tabs ? g.tabs.length : 0); }, 0);
        var p = (res && res[COLLECT_PREFS_KEY]) || {};
        var groups = list.map(function (g) {
          return {
            id: (g && g.id) || '',
            title: (g && g.title) || '',
            tabs: ((g && g.tabs) || []).map(function (t) {
              return { id: (t && t.id) || '', title: (t && t.title) || '', url: (t && t.url) || '' };
            })
          };
        });
        var detail = JSON.stringify({
          count: n,
          mode: (p.mode === 'current' || p.mode === 'others') ? p.mode : 'all',
          autoOpen: p.autoOpen === true,
          dedupe: p.dedupe !== false,
          removeOnOpen: p.removeOnOpen === true,
          groups: groups
        });
        try { document.dispatchEvent(new CustomEvent('bili3x:collectinfo', { detail: detail })); } catch (e) { /* 忽略 */ }
      });
    } catch (e) { /* 忽略 */ }
  }

  /* ---- 页面取色：给工具栏弹层做同色系玻璃 ----
     浏览器弹层在网页之外，没法像悬浮球那样真正 backdrop-filter 透出网页，
     所以从页面里取一个有代表性的颜色（theme-color / 大块页头 / 首屏采样），
     弹层再用这个色做一层很淡的染色。只取颜色，不碰页面内容。 */
  function parseColor(v) {
    if (!v) return null;
    var s = String(v).trim();
    if (!s || s === 'transparent') return null;
    if (s.charAt(0) === '#') {
      var h = s.slice(1);
      if (h.length === 3 || h.length === 4) {
        h = h.split('').map(function (x) { return x + x; }).join('');
      }
      if (h.length !== 6 && h.length !== 8) return null;
      var n = parseInt(h.slice(0, 6), 16);
      if (!isFinite(n)) return null;
      return {
        r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255,
        a: h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1
      };
    }
    var m = s.match(/^rgba?\(([^)]+)\)$/i);
    if (!m) return null;
    var p = m[1].split(',').map(function (x) { return parseFloat(x); });
    if (p.length < 3 || !isFinite(p[0]) || !isFinite(p[1]) || !isFinite(p[2])) return null;
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 && isFinite(p[3]) ? p[3] : 1 };
  }

  function toneInfo(c) {
    var r = c.r / 255, g = c.g / 255, b = c.b / 255;
    var max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    var l = (max + min) / 2;
    return {
      lum: 0.2126 * r + 0.7152 * g + 0.0722 * b,
      sat: d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1))
    };
  }

  function bgOf(el) {
    var depth = 0;
    while (el && el.nodeType === 1 && depth < 6) {
      var c = null;
      try { c = parseColor(getComputedStyle(el).backgroundColor); } catch (e) { c = null; }
      if (c && c.a >= 0.45) return c;
      el = el.parentElement;
      depth++;
    }
    return null;
  }

  function pageTone() {
    if (window.top !== window.self) return { mode: 'neutral' };
    var picks = [];
    var seen = [];
    function add(c, w) {
      if (!c || c.a < 0.45) return;
      var i = toneInfo(c);
      if (i.lum > 0.965 && i.sat < 0.06) return;
      if (i.lum < 0.028 && i.sat < 0.06) return;
      picks.push({ c: c, w: w, info: i });
    }

    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) add(parseColor(meta.getAttribute('content')), 2.2);

    var nodes = document.querySelectorAll('header,nav,[role="banner"],[class*="hero"],[class*="banner"],[class*="header"]');
    var vw = Math.max(1, window.innerWidth), vh = Math.max(1, window.innerHeight);
    for (var i = 0; i < nodes.length && i < 30; i++) {
      var el = nodes[i];
      var r = el.getBoundingClientRect();
      if (r.width < vw * 0.32 || r.height < 36 || r.bottom < 0 || r.top > vh * 0.9) continue;
      if (seen.indexOf(el) >= 0) continue;
      seen.push(el);
      add(bgOf(el), 1.1 + Math.min(0.9, (r.width * r.height) / (vw * vh)));
    }

    var pts = [[0.5, 0.03], [0.1, 0.07], [0.9, 0.07], [0.5, 0.13], [0.5, 0.32], [0.2, 0.72], [0.8, 0.72]];
    for (var j = 0; j < pts.length; j++) {
      var node = document.elementFromPoint(Math.round(vw * pts[j][0]), Math.round(vh * pts[j][1]));
      if (!node || seen.indexOf(node) >= 0) continue;
      seen.push(node);
      add(bgOf(node), 0.8);
    }

    var best = null, bestScore = 0;
    for (var k = 0; k < picks.length; k++) {
      var p = picks[k], t = p.info;
      var score = p.w * (0.22 + t.sat * 2.4 + (1 - Math.abs(t.lum - 0.55)) * 0.45);
      if (t.sat < 0.055 && t.lum > 0.2) score *= 0.5;
      if (score > bestScore) { bestScore = score; best = p; }
    }
    if (!best || best.info.sat < 0.06) return { mode: 'neutral' };

    /* 往品牌暖灰里和一下，避免取到纯红/纯蓝后弹层太艳 */
    var c = best.c, mix = 0.55;
    return {
      mode: 'tint',
      rgb: [
        Math.round(c.r * mix + 141 * (1 - mix)),
        Math.round(c.g * mix + 115 * (1 - mix)),
        Math.round(c.b * mix + 101 * (1 - mix))
      ],
      lum: Math.round(best.info.lum * 100) / 100,
      sat: Math.round(best.info.sat * 100) / 100
    };
  }

  if (window.top === window.self) {
    try {
      chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
        if (!msg || msg.type !== 'BILI3X_PAGE_TONE') return;
        var out = { ok: true, tone: { mode: 'neutral' } };
        try { out.tone = pageTone(); } catch (e) { /* 忽略 */ }
        sendResponse(out);
      });
    } catch (e) { /* 忽略 */ }
  }

  var VER = '3.13.0';

  /* 版本自证：扩展加载时把自己的版本写进 storage。
     页面跑的是哪一版、什么时候加载的，都能从 storage 里读出来，
     不需要靠浏览器的 last_update_time（那个字段对 unpacked 扩展不准）。 */
  function stampVersion() {
    try {
      chrome.storage.local.set({ bili3xRuntime: { version: VER, at: Date.now() } });
    } catch (e) { /* 忽略 */ }
  }

  function load() {
    deliverCollect();
    setTimeout(deliverCollect, 300);
    try {
      chrome.storage.local.get(KEY, function (res) {
        if (chrome.runtime.lastError) {
          deliver(merge(null));
          return;
        }
        deliver(merge(res && res[KEY]));
      });
    } catch (e) {
      deliver(merge(null));
    }
  }

  /* 页面内改动 → 落盘 */
  document.addEventListener('bili3x:out', function (ev) {
    var s = ev.detail;
    if (typeof s !== 'string' || s === last) return;
    last = s;
    try {
      var cfg = merge(JSON.parse(s));
      var patch = {};
      patch[KEY] = cfg;
      chrome.storage.local.set(patch);
      document.documentElement.setAttribute('data-bili3x', s);
    } catch (e) { /* 忽略 */ }
  });

  /* 设置面板改动 → 推给页面 */
  try {
    chrome.storage.onChanged.addListener(function (changes, area) {
      if (area !== 'local') return;
      if (changes[COLLECT_KEY] || changes[COLLECT_PREFS_KEY]) deliverCollect();
      if (!changes[KEY]) return;
      var cfg = merge(changes[KEY].newValue);
      if (JSON.stringify(cfg) !== last) deliver(cfg);
    });
  } catch (e) { /* 忽略 */ }

  /* 广告清理计数 → storage，设置页显示「最近清理 N 处」。
     只认顶层 frame，iframe 里的计数不上报；同一个数字 3 秒内不重复写盘。 */
  var statN = -1;
  var statAt = 0;
  document.addEventListener('bili3x:adstat', function (ev) {
    try {
      if (window.top !== window.self) return;
    } catch (e) { return; }
    var d = null;
    try { d = JSON.parse(ev.detail); } catch (e) { return; }
    if (!d || typeof d.n !== 'number') return;
    var now = Date.now();
    if (d.n === statN && now - statAt < 3000) return;
    statN = d.n;
    statAt = now;
    try {
      chrome.storage.local.set({ bili3xAdStat: { n: d.n, v: d.v || VER, at: now } });
    } catch (e) { /* 忽略 */ }
  });

  document.addEventListener('bili3x:collectrefresh', deliverCollect);

  /* 左上角收纳图标：打开/聚焦收纳夹 */
  document.addEventListener('bili3x:opencollector', function () {
    try {
      chrome.runtime.sendMessage({ type: 'BILI3X_OPEN_COLLECTOR' }, function () {
        if (chrome.runtime.lastError) return;
      });
    } catch (e) { /* 忽略 */ }
  });

  /* 悬浮球悬停列表：点某一条直接开网页 */
  document.addEventListener('bili3x:openurl', function (ev) {
    var d = null;
    try { d = typeof ev.detail === 'string' ? JSON.parse(ev.detail) : ev.detail; } catch (e) { d = null; }
    var url = d && typeof d === 'object' ? String(d.url || '') : String(ev.detail || '');
    if (!/^https?:\/\//i.test(url)) return;
    var msg = { type: 'BILI3X_OPEN_URL', url: url };
    if (d && typeof d === 'object') {
      if (d.groupId) msg.groupId = String(d.groupId);
      if (d.tabId) msg.tabId = String(d.tabId);
    }
    try {
      chrome.runtime.sendMessage(msg, function () {
        if (chrome.runtime.lastError) return;
      });
    } catch (e) { /* 忽略 */ }
  });

  /* 悬浮窗内单条移除 */
  document.addEventListener('bili3x:collectdelete', function (ev) {
    var d = null;
    try { d = typeof ev.detail === 'string' ? JSON.parse(ev.detail) : ev.detail; } catch (e) { d = null; }
    if (!d || !d.groupId || !d.tabId) return;
    try {
      chrome.runtime.sendMessage({ type: 'BILI3X_COLLECT_DELETE', groupId: String(d.groupId), tabId: String(d.tabId) }, function (res) {
        var payload = res && typeof res === 'object' ? res : { ok: false, error: chrome.runtime.lastError ? chrome.runtime.lastError.message : '后台无响应' };
        try { document.dispatchEvent(new CustomEvent('bili3x:collectdelres', { detail: JSON.stringify(payload) })); } catch (e) { /* 忽略 */ }
      });
    } catch (e) { /* 忽略 */ }
  });

  /* 悬浮窗内的收纳设置：只写允许的字段，由后台校验 */
  document.addEventListener('bili3x:collectprefs', function (ev) {
    var patch = null;
    try { patch = typeof ev.detail === 'string' ? JSON.parse(ev.detail) : ev.detail; } catch (e) { patch = null; }
    if (!patch || typeof patch !== 'object') return;
    try {
      chrome.runtime.sendMessage({ type: 'BILI3X_COLLECT_PREFS_SET', patch: patch }, function () {
        if (chrome.runtime.lastError) return;
      });
    } catch (e) { /* 忽略 */ }
  });

  /* 双击悬浮球：收纳当前窗口（后台用 sender.tab.windowId） */
  document.addEventListener('bili3x:collect', function () {
    var done = function (res) {
      var payload = res && typeof res === 'object' ? res : { ok: false, error: '后台无响应' };
      try {
        document.dispatchEvent(new CustomEvent('bili3x:collectres', { detail: JSON.stringify(payload) }));
      } catch (e) { /* 忽略 */ }
    };
    try {
      chrome.runtime.sendMessage({ type: 'BILI3X_COLLECT' }, function (res) {
        if (chrome.runtime.lastError) { done({ ok: false, error: chrome.runtime.lastError.message }); return; }
        done(res);
      });
    } catch (e) {
      done({ ok: false, error: String((e && e.message) || e) });
    }
  });

  /* 页面面板 / 快捷键的截图请求 → 后台（主世界拿不到 chrome.*，统一从这里转） */
  document.addEventListener('bili3x:shot', function (ev) {
    var d = null;
    try { d = JSON.parse(ev.detail); } catch (e) { d = null; }
    var mode = d && d.mode === 'full' ? 'full' : 'region';
    var done = function (res) {
      var payload = res && typeof res === 'object' ? res : { ok: false, error: '后台无响应' };
      try {
        document.dispatchEvent(new CustomEvent('bili3x:shotres', { detail: JSON.stringify(payload) }));
      } catch (e) { /* 忽略 */ }
    };
    try {
      chrome.runtime.sendMessage({ type: 'BILI3X_SHOT', mode: mode }, function (res) {
        if (chrome.runtime.lastError) { done({ ok: false, error: chrome.runtime.lastError.message }); return; }
        done(res);
      });
    } catch (e) {
      done({ ok: false, error: String((e && e.message) || e) });
    }
  });

  /* 子 frame 晚于顶层加载时，向父级要一次配置 */
  window.addEventListener('message', function (ev) {
    var d = ev.data;
    if (!d || d.type !== 'BILI3X_CONFIG_REQ') return;
    var s = last || JSON.stringify(DEFAULTS);
    try { ev.source.postMessage({ type: 'BILI3X_CONFIG', detail: s }, '*'); } catch (e) { /* 忽略 */ }
  });

  stampVersion();
  load();

  window.addEventListener('DOMContentLoaded', function () {
    if (!last) load();
  });
})();
