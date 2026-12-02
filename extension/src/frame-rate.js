/* 大肥猪 · iframe 轻量倍速（只跑在子 frame，MAIN world）
 * 顶层仍然用完整的 main.js。子 frame 只保留「把 playbackRate 按住」这一件事：
 * 不建悬浮球、不挂面板、不跑片头片尾、不写 storage、不占隔离世界。
 * 配置由顶层 bridge / main 通过 postMessage 下发，逐层转发。
 *
 * 这样做的原因：每个 iframe 都注入一份隔离世界桥接，会为每个空 iframe
 * 多付一份独立 JS 上下文；页面里几十个广告/嵌入 frame 时，内存和事件监听
 * 都会成倍上涨。子 frame 改成一份很小的主世界脚本后，只有真的有视频的 frame
 * 才付出倍速逻辑的成本，悬浮球和设置仍然只在顶层。
 */
(function () {
  'use strict';
  if (window.top === window.self) return;
  if (window.__bili3xFrameRate) return;
  window.__bili3xFrameRate = true;

  var MIN_W = 200, MIN_H = 110;
  var HOST = '';
  try { HOST = location.hostname || ''; } catch (e) { /* 忽略 */ }
  var IS_BILI = /(^|\.)bilibili\.com$/.test(HOST);

  /* 顶层是 B 站时，iframe 里的本站/第三方播放器也跟着「只加速 B 站」走 */
  var TOP_HOST = HOST;
  try {
    if (location.ancestorOrigins && location.ancestorOrigins.length) {
      var top = String(location.ancestorOrigins[location.ancestorOrigins.length - 1] || '');
      TOP_HOST = top.replace(/^[a-z]+:\/\//i, '').split('/')[0].split(':')[0];
    }
  } catch (e) { /* 忽略 */ }
  var IS_BILI_SITE = IS_BILI || /(^|\.)bilibili\.com$/.test(TOP_HOST);

  var config = { enabled: true, allSites: true, rate: 3, preservePitch: true };
  var ready = false;
  var active = false;

  function siteOn() { return IS_BILI_SITE || config.allSites; }
  function clamp(v) {
    v = Number(v);
    if (!isFinite(v)) return 3;
    if (v < 0.25) v = 0.25;
    if (v > 16) v = 16;
    return Math.round(v * 100) / 100;
  }
  function rectOf(v) {
    try { return v.getBoundingClientRect(); } catch (e) { return { width: 0, height: 0 }; }
  }
  function speedable(v) {
    if (!v || v.tagName !== 'VIDEO' || !v.isConnected) return false;
    var r = rectOf(v);
    if (r.width < MIN_W || r.height < MIN_H) return false;
    try {
      var cs = getComputedStyle(v);
      if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return false;
    } catch (e) { /* 忽略 */ }
    return true;
  }
  function pick() {
    var list = document.querySelectorAll('video');
    var best = null, score = -1;
    for (var i = 0; i < list.length; i++) {
      var v = list[i];
      if (!speedable(v)) continue;
      var r = rectOf(v);
      var s = r.width * r.height;
      if (s > score) { score = s; best = v; }
    }
    return best;
  }
  function pitch(v) {
    try {
      if ('preservesPitch' in v) v.preservesPitch = config.preservePitch;
      if ('webkitPreservesPitch' in v) v.webkitPreservesPitch = config.preservePitch;
      if ('mozPreservesPitch' in v) v.mozPreservesPitch = config.preservePitch;
    } catch (e) { /* 忽略 */ }
  }
  function restore() {
    var list = document.querySelectorAll('video');
    for (var i = 0; i < list.length; i++) {
      if (!speedable(list[i])) continue;
      try { list[i].playbackRate = 1; } catch (e) { /* 忽略 */ }
    }
  }
  function enforce() {
    if (!ready) return;
    if (!siteOn() || !config.enabled) {
      /* 只在「从开到关」时还原一次，避免关掉后每 500ms 反复改站点自己的值 */
      if (active) { active = false; restore(); }
      return;
    }
    active = true;
    var v = pick();
    if (!v) return;
    pitch(v);
    if (v.duration === Infinity) return;
    if (Math.abs(v.playbackRate - config.rate) > 0.01) {
      try { v.playbackRate = config.rate; } catch (e) { /* 忽略 */ }
    }
  }

  var activated = false;
  var native = null;

  function activate() {
    if (activated) return;
    activated = true;
    try { document.removeEventListener('play', onMedia, true); } catch (e) { /* 忽略 */ }
    try { document.removeEventListener('loadedmetadata', onMedia, true); } catch (e) { /* 忽略 */ }
    try { native = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'playbackRate'); } catch (e) { native = null; }
    install();
    ['play', 'playing', 'ratechange', 'loadedmetadata', 'canplay', 'durationchange', 'seeked'].forEach(function (ev) {
      document.addEventListener(ev, function () { setTimeout(enforce, 0); }, true);
    });
    setInterval(enforce, 500);
    window.addEventListener('message', onMessage);
    ask();
    setTimeout(function () { if (!ready) { ready = true; enforce(); } }, 2500);
    enforce();
  }

  function onMedia(ev) {
    var t = ev && ev.target;
    if (t && t.tagName === 'VIDEO') activate();
  }

  function install() {
    if (native && native.set && native.get) {
      try {
        Object.defineProperty(HTMLMediaElement.prototype, 'playbackRate', {
          configurable: true,
          enumerable: native.enumerable,
          get: function () { return native.get.call(this); },
          set: function (v) {
            var target = v;
            if (ready && config.enabled && siteOn() && speedable(this)) target = config.rate;
            try { native.set.call(this, target); }
            catch (e) { try { native.set.call(this, config.enabled ? config.rate : 1); } catch (e2) { /* 放弃 */ } }
          }
        });
      } catch (e) { /* 某些环境不允许改写，靠轮询兜底 */ }
    }
  }

  function apply(next) {
    if (!next || typeof next !== 'object') return;
    if (typeof next.enabled === 'boolean') config.enabled = next.enabled;
    if (typeof next.allSites === 'boolean') config.allSites = next.allSites;
    if (next.rate !== undefined) config.rate = clamp(next.rate);
    if (typeof next.preservePitch === 'boolean') config.preservePitch = next.preservePitch;
    ready = true;
    enforce();
  }

  function onMessage(ev) {
    var d = ev.data;
    if (!d || typeof d.type !== 'string') return;
    if (d.type === 'BILI3X_CONFIG_REQ') {
      try { ev.source.postMessage({ type: 'BILI3X_CONFIG', detail: JSON.stringify(config) }, '*'); } catch (e) { /* 忽略 */ }
      return;
    }
    if (d.type !== 'BILI3X_CONFIG' || typeof d.detail !== 'string') return;
    if (ev.source !== window.parent) return;
    try { apply(JSON.parse(d.detail)); } catch (e) { /* 忽略 */ }
    /* 继续往下发一层，嵌套 iframe 也能收到 */
    try {
      for (var i = 0; i < window.frames.length; i++) {
        try { window.frames[i].postMessage(d, '*'); } catch (e) { /* 忽略 */ }
      }
    } catch (e) { /* 忽略 */ }
  }

  function ask() {
    try { window.parent.postMessage({ type: 'BILI3X_CONFIG_REQ' }, '*'); } catch (e) { /* 忽略 */ }
  }

  /* 空 iframe 不启动：只留一个极轻的观察，等真的出现视频再装倍速。
     很多页面有几十个广告/嵌入 frame，这一步是省内存的关键。 */
  if (pick()) {
    activate();
  } else {
    document.addEventListener('play', onMedia, true);
    document.addEventListener('loadedmetadata', onMedia, true);
    [300, 1000, 2500, 5000].forEach(function (ms) {
      setTimeout(function () { if (!activated && pick()) activate(); }, ms);
    });
  }
})();
