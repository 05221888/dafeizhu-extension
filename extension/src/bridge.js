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

  function deliver(cfg) {
    var s = JSON.stringify(cfg);
    last = s;
    try { document.documentElement.setAttribute('data-bili3x', s); } catch (e) { /* 忽略 */ }
    try { document.dispatchEvent(new CustomEvent('bili3x:in', { detail: s })); } catch (e) { /* 忽略 */ }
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

  var VER = '3.11.0';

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

  stampVersion();
  load();

  window.addEventListener('DOMContentLoaded', function () {
    if (!last) load();
  });
})();
