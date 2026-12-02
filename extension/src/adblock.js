/* 大肥猪 · 全站倍速 —— B 站广告清除（注入页面主世界）
 *
 * v3.7 新增。和倍速是两件独立的事：倍速总开关关掉，广告清除仍按自己的开关走。
 *
 * 三个开关：
 *   adBlock       总开关，默认开
 *   adBlockFeed   信息流（首页 / 搜索 / 动态 / 直播），默认开
 *   adBlockPlayer 播放页（播放器贴片、推荐位、活动卡），默认开
 *   adBlockExtra  自定义 CSS 选择器数组（设置页「自定义规则」），默认空
 *
 * 实现分三层，任何一层都能单独关掉：
 *   1) document_start 就注入 CSS：开关状态写在 <html data-b3x-ad*> 上，
 *      关闭时规则整体失效，被隐藏的卡片立刻还原，不刷新页面。
 *   2) 只扫描「新插入的节点」找「广告」角标（B 站改类名时的兜底），
 *      命中打 data-b3x-ad-hit，交给 CSS 隐藏 —— 不 remove 节点，
 *      不会和 React/vue 的列表复用打架。
 *   3) 播放器贴片：点「跳过」按钮；没有跳过按钮才暂停并静音广告视频。
 *      出现「开通大会员」字样的按钮一律不点。
 */
(function () {
  'use strict';
  if (window.__bili3xAd) return;

  var HOST = '';
  try { HOST = location.hostname || ''; } catch (e) { /* 忽略 */ }
  /* 只清 B 站的广告；别的站点本脚本直接不加载逻辑 */
  if (!/(^|\.)bilibili\.com$/.test(HOST)) return;
  window.__bili3xAd = true;

  var VER = '3.12.0';
  var ATTR = 'data-bili3x';
  var MAX_EXTRA = 40;
  var MAX_RULE_LEN = 240;

  var cfg = {
    adBlock: true,
    adBlockFeed: true,
    adBlockPlayer: true,
    adBlockExtra: []
  };

  var hits = 0;
  var lastSig = '';
  var lastSent = -1;
  var sendTimer = 0;
  var styleBase = null;
  var styleCustom = null;

  /* 会承载「广告」角标的卡片容器：B 站换版时优先在这里找，找不到再看自定义规则 */
  var CARD_SEL = [
    '.bili-video-card',
    '.video-page-card-small',
    '.feed-card',
    '.bili-dyn-list__item',
    '.bili-live-card',
    '.floor-single-card',
    '.adcard'
  ].join(',');

  var SKIP_SEL = [
    '.bpx-player-advideo-skip',
    '.bpx-player-video-ad-skip',
    '.bpx-player-ad-skip',
    '.bilibili-player-video-ad-skip',
    '.bilibili-player-advideo-skip',
    '.bilibili-player-video-btn-ad-skip',
    '[class*="advideo-skip"]',
    '[class*="ad-skip"]'
  ];

  var AD_BOX_SEL = [
    '.bpx-player-video-ad',
    '.bilibili-player-video-ad',
    '[class*="advideo"]'
  ].join(',');

  /* ---------------- 基础样式 ---------------- */

  var CSS = [
    /* 扫描命中的卡片按分类分开记：关掉某一类，只有这一类还原 */
    'html[data-b3x-ad="1"][data-b3x-ad-feed="1"] [data-b3x-ad-hit="feed"],',
    'html[data-b3x-ad="1"][data-b3x-ad-player="1"] [data-b3x-ad-hit="player"],',
    /* 「广告」角标本身也一起藏，避免只剩两个字露在外面 */
    'html[data-b3x-ad="1"][data-b3x-ad-feed="1"] .bili-video-card__info--ad,',
    'html[data-b3x-ad="1"][data-b3x-ad-feed="1"] .bili-video-card__info--ad-tag,',
    'html[data-b3x-ad="1"][data-b3x-ad-feed="1"] .bili-video-card__info--creative-ad,',
    'html[data-b3x-ad="1"][data-b3x-ad-player="1"] .bili-video-card__info--ad,',
    'html[data-b3x-ad="1"][data-b3x-ad-player="1"] .bili-video-card__info--ad-tag{display:none!important}',

    /* ---- 信息流：首页 / 搜索 / 分区 / 动态 / 直播 ---- */
    'html[data-b3x-ad="1"][data-b3x-ad-feed="1"] :is(.bili-video-card,.feed-card,.video-page-card-small,.bili-live-card):has(.bili-video-card__info--ad),',
    'html[data-b3x-ad="1"][data-b3x-ad-feed="1"] :is(.bili-video-card,.feed-card):has(.bili-video-card__info--ad-tag),',
    'html[data-b3x-ad="1"][data-b3x-ad-feed="1"] :is(.bili-video-card,.feed-card):has(.bili-video-card__info--creative-ad),',
    /* 广告卡片的链接一定跳 cm.bilibili.com，这条在类名改版后最耐用 */
    'html[data-b3x-ad="1"][data-b3x-ad-feed="1"] :is(.bili-video-card,.feed-card):has(a[href*="cm.bilibili.com"]),',
    'html[data-b3x-ad="1"][data-b3x-ad-feed="1"] .bili-video-card.is-activity,',
    'html[data-b3x-ad="1"][data-b3x-ad-feed="1"] .bili-video-card.is-ad,',
    'html[data-b3x-ad="1"][data-b3x-ad-feed="1"] .floor-single-card,',
    'html[data-b3x-ad="1"][data-b3x-ad-feed="1"] .adcard,',
    'html[data-b3x-ad="1"][data-b3x-ad-feed="1"] .video-card-ad,',
    'html[data-b3x-ad="1"][data-b3x-ad-feed="1"] .video-card-ad-small,',
    'html[data-b3x-ad="1"][data-b3x-ad-feed="1"] [data-adb],',
    'html[data-b3x-ad="1"][data-b3x-ad-feed="1"] .gg-floor-module,',
    'html[data-b3x-ad="1"][data-b3x-ad-feed="1"] .adblock-tips,',
    'html[data-b3x-ad="1"][data-b3x-ad-feed="1"] .bili-dyn-list__item:has(.bili-dyn-card-ad),',
    'html[data-b3x-ad="1"][data-b3x-ad-feed="1"] .bili-live-card:has(.bili-live-card__info--ad),',
    'html[data-b3x-ad="1"][data-b3x-ad-feed="1"] .live-card-ad{display:none!important}',

    /* ---- 播放页：推荐位 / 活动卡 / 播放器贴片 ---- */
    'html[data-b3x-ad="1"][data-b3x-ad-player="1"] #bannerAd,',
    'html[data-b3x-ad="1"][data-b3x-ad-player="1"] .video-page-special-card,',
    'html[data-b3x-ad="1"][data-b3x-ad-player="1"] .video-page-special-card-small,',
    'html[data-b3x-ad="1"][data-b3x-ad-player="1"] .ad-floor-exp,',
    'html[data-b3x-ad="1"][data-b3x-ad-player="1"] .video-page-card-small:has(.bili-video-card__info--ad),',
    'html[data-b3x-ad="1"][data-b3x-ad-player="1"] .video-page-activity-card,',
    'html[data-b3x-ad="1"][data-b3x-ad-player="1"] .activity-m-v1,',
    'html[data-b3x-ad="1"][data-b3x-ad-player="1"] .ad-report,',
    'html[data-b3x-ad="1"][data-b3x-ad-player="1"] #slide_ad,',
    'html[data-b3x-ad="1"][data-b3x-ad-player="1"] .slide-ad-exp,',
    'html[data-b3x-ad="1"][data-b3x-ad-player="1"] .bpx-player-video-ad,',
    'html[data-b3x-ad="1"][data-b3x-ad-player="1"] .bpx-player-ads,',
    'html[data-b3x-ad="1"][data-b3x-ad-player="1"] .bpx-player-ad-report,',
    'html[data-b3x-ad="1"][data-b3x-ad-player="1"] .bilibili-player-video-ad,',
    'html[data-b3x-ad="1"][data-b3x-ad-player="1"] .bilibili-player-video-ad-notice,',
    'html[data-b3x-ad="1"][data-b3x-ad-player="1"] .bilibili-player-advideo{display:none!important}'
  ].join('');

  function mount(el) {
    try {
      (document.head || document.documentElement).appendChild(el);
    } catch (e) { /* 忽略 */ }
  }

  function injectBase() {
    if (!styleBase) {
      styleBase = document.createElement('style');
      styleBase.id = 'bili3x-ad-style';
      styleBase.textContent = CSS;
    }
    if (!styleBase.parentNode) mount(styleBase);
  }

  /* ---------------- 自定义规则 ---------------- */

  function normExtra(v) {
    if (!Array.isArray(v)) return [];
    var out = [];
    var seen = {};
    for (var i = 0; i < v.length && out.length < MAX_EXTRA; i++) {
      var s = String(v[i] == null ? '' : v[i]).replace(/[\r\n\t]+/g, ' ').trim();
      if (!s || s.length > MAX_RULE_LEN) continue;
      if (/[{}<>;]/.test(s)) continue;   /* 只收选择器，不收声明，避免写出奇怪的东西 */
      if (seen[s]) continue;
      seen[s] = 1;
      out.push(s);
    }
    return out;
  }

  function buildCustom() {
    if (!styleCustom) {
      styleCustom = document.createElement('style');
      styleCustom.id = 'bili3x-ad-custom';
    }
    var css = '';
    if (cfg.adBlock) {
      for (var i = 0; i < cfg.adBlockExtra.length; i++) {
        /* :is() 会各自作用域化，写错的单条规则只废自己，不影响其它规则 */
        css += 'html[data-b3x-ad="1"] :is(' + cfg.adBlockExtra[i] + '){display:none!important}\n';
      }
    }
    styleCustom.textContent = css;
    if (!styleCustom.parentNode && css) mount(styleCustom);
  }

  /* ---------------- 开关落到 <html> 上，CSS 立即生效/失效 ---------------- */

  function gate() {
    var root = document.documentElement;
    if (!root) return false;
    root.setAttribute('data-b3x-ad', cfg.adBlock ? '1' : '0');
    root.setAttribute('data-b3x-ad-feed', cfg.adBlock && cfg.adBlockFeed ? '1' : '0');
    root.setAttribute('data-b3x-ad-player', cfg.adBlock && cfg.adBlockPlayer ? '1' : '0');
    return true;
  }

  /* ---------------- 计数与上报 ---------------- */

  function note(n) {
    if (!n) return;
    hits += n;
    if (sendTimer) return;
    sendTimer = setTimeout(flush, 400);
  }

  function flush() {
    sendTimer = 0;
    if (hits === lastSent) return;
    lastSent = hits;
    try {
      document.documentElement.setAttribute('data-b3x-ad-count', String(hits));
    } catch (e) { /* 忽略 */ }
    try {
      document.dispatchEvent(new CustomEvent('bili3x:adstat', {
        detail: JSON.stringify({ n: hits, v: VER })
      }));
    } catch (e) { /* 忽略 */ }
  }

  function markHit(el, n, kind) {
    if (!el) return;
    var k = kind === 'player' ? 'player' : 'feed';
    if (el.getAttribute('data-b3x-ad-hit') === k) return;
    el.setAttribute('data-b3x-ad-hit', k);
    note(n || 1);
  }

  /* ---------------- 扫「广告」角标 ---------------- */

  function checkCard(card) {
    if (!card || card.nodeType !== 1) return;
    if (card.getAttribute('data-b3x-ad-scanned') === '1') return;
    card.setAttribute('data-b3x-ad-scanned', '1');
    if (card.getAttribute('data-b3x-ad-hit')) return;
    if (card.classList && (card.classList.contains('is-ad') || card.classList.contains('is-activity'))) {
      markHit(card, 1);
      return;
    }
    var nodes = card.querySelectorAll('*');
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      if (n.childElementCount) continue;
      var t = (n.textContent || '').replace(/[\s\u00a0]+/g, '');
      if (t === '广告' || t === '广告·' || t === '广告|') {
        markHit(card, 1);
        return;
      }
    }
  }

  function scanNode(el) {
    if (!cfg.adBlock || !cfg.adBlockFeed || !el || el.nodeType !== 1) return;
    if (el.matches && el.matches(CARD_SEL)) checkCard(el);
    if (!el.querySelectorAll) return;
    var found = el.querySelectorAll(CARD_SEL);
    for (var i = 0; i < found.length; i++) checkCard(found[i]);
  }

  function sweep() {
    if (!cfg.adBlock || !cfg.adBlockFeed) return;
    var all = document.querySelectorAll(CARD_SEL);
    for (var i = 0; i < all.length; i++) checkCard(all[i]);
  }

  /* ---------------- 播放器贴片 ---------------- */

  function clickSkip() {
    for (var i = 0; i < SKIP_SEL.length; i++) {
      var list = null;
      try { list = document.querySelectorAll(SKIP_SEL[i]); } catch (e) { continue; }
      for (var k = 0; k < list.length; k++) {
        var btn = list[k];
        if (btn.getAttribute('data-b3x-ad-hit')) continue;
        var label = (btn.textContent || '') + ' ' +
          (btn.getAttribute('title') || '') + ' ' + (btn.getAttribute('aria-label') || '');
        if (/大会员|开通|充值|购买|会员/.test(label)) continue;   /* 只跳广告，不点付费入口 */
        var plain = label.replace(/[\s\u00a0]+/g, '');
        if (plain && plain.indexOf('跳过') < 0) continue;
        try { btn.click(); } catch (e) { continue; }
        markHit(btn, 1, 'player');
      }
    }
  }

  /* 贴片广告只静音、不暂停：
     暂停会让「等广告播完才进正片」的播放器卡死，静音 + CSS 隐藏已经等于看不见；
     有跳过按钮的走 clickSkip，让播放器自己完成切换。 */
  function silenceAdVideo() {
    var boxes = null;
    try { boxes = document.querySelectorAll(AD_BOX_SEL); } catch (e) { return; }
    for (var i = 0; i < boxes.length; i++) {
      var box = boxes[i];
      if (box.getAttribute('data-b3x-ad-hit')) continue;
      /* 只处理「确认为广告容器」的节点：有 advideo 字样，或带跳过/倒计时元素 */
      var isAd = /advideo/i.test(box.className || '') ||
        !!box.querySelector('[class*="skip"],[class*="ad-time"],[class*="countdown"]');
      if (!isAd) continue;
      var vids = box.querySelectorAll('video');
      if (!vids.length) continue;
      for (var j = 0; j < vids.length; j++) {
        try { if (!vids[j].muted) vids[j].muted = true; } catch (e) { /* 忽略 */ }
      }
      markHit(box, 1, 'player');
    }
  }

  function checkPlayerAd() {
    if (!cfg.adBlock || !cfg.adBlockPlayer) return;
    clickSkip();
    silenceAdVideo();
  }

  /* ---------------- 新节点监听 ---------------- */

  var queue = [];
  var scheduled = false;

  function drain() {
    scheduled = false;
    var list = queue;
    queue = [];
    for (var i = 0; i < list.length; i++) {
      try { scanNode(list[i]); } catch (e) { /* 单个节点出错不影响其它 */ }
    }
    checkPlayerAd();
  }

  function onMutations(muts) {
    if (!cfg.adBlock) return;
    for (var i = 0; i < muts.length; i++) {
      var m = muts[i];
      if (m.type !== 'childList') continue;
      for (var j = 0; j < m.addedNodes.length; j++) {
        var n = m.addedNodes[j];
        if (n && n.nodeType === 1) queue.push(n);
      }
    }
    if (queue.length > 400) queue = queue.slice(-400);
    if (!scheduled && queue.length) {
      scheduled = true;
      setTimeout(drain, 120);
    }
  }

  /* ---------------- 配置 ---------------- */

  function boolOf(v, def) {
    return typeof v === 'boolean' ? v : def;
  }

  /* document_start 阶段 <html> 可能还没建出来：样式挂不上、开关属性也没处写。
     ensure() 可以反复调用，谁先就绪谁补齐（样式 / 属性 / MutationObserver）。 */
  var observing = false;

  function ensure() {
    injectBase();
    buildCustom();
    gate();
    if (observing) return;
    try {
      var root = document.documentElement;
      if (!root) return;
      new MutationObserver(onMutations).observe(root, { childList: true, subtree: true });
      observing = true;
    } catch (e) { /* 忽略 */ }
  }

  function apply(next) {
    if (!next || typeof next !== 'object') return;
    cfg.adBlock = boolOf(next.adBlock, cfg.adBlock);
    cfg.adBlockFeed = boolOf(next.adBlockFeed, cfg.adBlockFeed);
    cfg.adBlockPlayer = boolOf(next.adBlockPlayer, cfg.adBlockPlayer);
    if (next.adBlockExtra !== undefined) {
      var ex = normExtra(next.adBlockExtra);
      if (JSON.stringify(ex) !== JSON.stringify(cfg.adBlockExtra)) cfg.adBlockExtra = ex;
    }
    /* 倍速每滚一格都会带一份完整配置过来，广告相关没变就别重复扫页面 */
    var sig = (cfg.adBlock ? '1' : '0') + (cfg.adBlockFeed ? '1' : '0') +
      (cfg.adBlockPlayer ? '1' : '0') + '|' + cfg.adBlockExtra.join('\n');
    if (sig === lastSig) return;
    lastSig = sig;
    ensure();
    if (cfg.adBlock) {
      sweep();
      checkPlayerAd();
    }
  }

  function readAttr() {
    try {
      var raw = document.documentElement && document.documentElement.getAttribute(ATTR);
      if (raw) apply(JSON.parse(raw));
    } catch (e) { /* 首帧没有配置，等桥接推 */ }
  }

  /* ---------------- 启动 ---------------- */

  ensure();

  document.addEventListener('bili3x:in', function (ev) {
    try { apply(JSON.parse(ev.detail)); } catch (e) { /* 忽略 */ }
  });

  /* 面板里点「广告」会走 out → 桥接落盘 → in；同时监听 out 让开关立刻生效 */
  document.addEventListener('bili3x:out', function (ev) {
    try {
      var s = ev.detail;
      if (typeof s === 'string') apply(JSON.parse(s));
    } catch (e) { /* 忽略 */ }
  });

  readAttr();
  document.addEventListener('DOMContentLoaded', function () { ensure(); readAttr(); }, true);
  document.addEventListener('readystatechange', function () { ensure(); readAttr(); }, true);

  /* 首屏 / 懒加载：补扫几次，之后靠 MutationObserver */
  [0, 120, 400, 1200, 3000].forEach(function (ms) {
    setTimeout(function () { ensure(); sweep(); checkPlayerAd(); }, ms);
  });
  window.addEventListener('load', function () { ensure(); sweep(); checkPlayerAd(); });

  /* 贴片广告没有可靠的 DOM 事件，低频轮询就够（只查几个选择器） */
  setInterval(function () {
    if (!cfg.adBlock || !cfg.adBlockPlayer) return;
    checkPlayerAd();
  }, 1000);

  /* 调试入口：控制台 __bili3xAdStatus() 看开关与命中数 */
  try {
    window.__bili3xAdStatus = function () {
      return {
        version: VER,
        adBlock: cfg.adBlock,
        feed: cfg.adBlockFeed,
        player: cfg.adBlockPlayer,
        extra: cfg.adBlockExtra.length,
        hits: hits
      };
    };
  } catch (e) { /* 忽略 */ }
})();
