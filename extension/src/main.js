/* 大肥猪 · 全站倍速 —— 注入页面主世界（MAIN world）
 * 思路：重写 HTMLMediaElement.prototype.playbackRate 的 setter，
 *      让播放器写进来的任何值都被替换成用户设定的倍速。
 *      配置由 bridge.js 通过 data 属性 + CustomEvent 搬运。
 * v3.0：从「只在 B 站生效」升级为「任意网站的视频页生效」。
 *      - 按视频实际显示尺寸挑选主视频（>=200×110），小窗预览/广告不加速；
 *      - 所有 frame 都注入（iframe 里的播放器也能加速），但悬浮球/快捷键只在顶层页面；
 *      - 跳片头/片尾只对时长 >=60s / >=120s 的视频生效，短视频与广告不误伤；
 *      - B 站额外保留「切下一集」、连播时跳片头与播放器倍速标签同步。
 * v2.1：悬浮球「单击」弹出「倍速调节面板」，面板与悬浮球一起挂到 fullscreenElement。
 */
(function () {
  'use strict';
  if (window.__bili3xMain) return;
  window.__bili3xMain = true;

  var VERSION = '3.13.0';
  var MIN = 0.25;
  var MAX = 16;
  var DEF = 3;
  var ATTR = 'data-bili3x';

  /* 只看「够大」的视频：小窗预览、广告位、画中画缩略图不参与调速 */
  var MIN_W = 200;
  var MIN_H = 110;

  var IS_TOP = (function () {
    try { return window.top === window.self; } catch (e) { return false; }
  })();

  var HOST = (function () {
    try { return location.hostname || ''; } catch (e) { return ''; }
  })();

  var IS_BILI = /(^|\.)bilibili\.com$/.test(HOST);

  /* 顶层页面是不是 B 站：iframe 里的播放器（本站子域/第三方播放器）跟着顶层走，
     避免「B 站页面里嵌的播放器在只用 B 站模式下反而不加速」 */
  var TOP_HOST = (function () {
    try {
      if (window.top === window.self) return HOST;
      var ao = location.ancestorOrigins;
      if (ao && ao.length) {
        var top = String(ao[ao.length - 1] || '');
        return top.replace(/^[a-z]+:\/\//i, '').split('/')[0].split(':')[0];
      }
    } catch (e) { /* 忽略 */ }
    return HOST;
  })();

  var IS_BILI_SITE = IS_BILI || /(^|\.)bilibili\.com$/.test(TOP_HOST);

  var config = {
    enabled: true,
    allSites: true,   /* false = 只加速 B 站视频 */
    rate: DEF,
    showBadge: true,
    preservePitch: true,
    introSkip: true,
    introSec: 15,
    outroSkip: true,
    outroSec: 20,
    chainOnly: false,
    pauseLock: true,
    allowHeadsetResume: false,
    pauseFade: true,      /* 暂停前先淡出（参数同五五客厅听音乐：默认开、1 秒、1–5 秒） */
    pauseFadeSec: 1,
    /* 广告清除：v3.7 起与倍速互不影响，adblock.js 读同一份配置 */
    adBlock: true,
    adBlockFeed: true,
    adBlockPlayer: true,
    adBlockExtra: [],
    badgeIdleHide: true,
    /* 闲置淡出是否只在全屏生效：普通页面常显，避免以为扩展没生效 */
    idleOnlyFullscreen: true,
    /* 面板里是否显示「区域截图 / 整页长截图」两个按钮 */
    shotBtn: true
  };

  /* 当前页面是否归本扩展管：
     · B 站（含 B 站嵌套的 frame）永远管；
     · 其他站点看「全视频加速」开关，关掉就完全不管（不调速、不跳片头、不上锁） */
  function siteOn() {
    return IS_BILI_SITE || config.allSites;
  }

  function clamp(v) {
    v = Number(v);
    if (!isFinite(v)) return DEF;
    if (v < MIN) v = MIN;
    if (v > MAX) v = MAX;
    return Math.round(v * 100) / 100;
  }

  function clampSec(v, def) {
    v = Number(v);
    if (!isFinite(v)) return def;
    if (v < 0) v = 0;
    if (v > 600) v = 600;
    return Math.round(v);
  }

  function fmt(v) {
    var s = v.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
    return s === '' ? '0' : s;
  }

  /* document_start 阶段 documentElement 可能是 null，setAttribute 会抛；
     所以做一个小函数，并在 DOMContentLoaded 再补一次。 */
  function markVersion() {
    try {
      if (document.documentElement) document.documentElement.setAttribute('data-bili3x-ver', VERSION);
    } catch (e) { /* 忽略 */ }
  }

  /* 启动指纹：确认页面里跑的是哪一版。用户报「还是有问题」时，
     先在控制台看这一行，能立刻区分「代码没生效」与「代码生效但仍有洞」。 */
  try {
    window.__bili3xVersion = VERSION;
    window.__bili3xStatus = function () {
      return {
        version: VERSION,
        allSites: !!config.allSites,
        siteOn: siteOn(),
        badgeIdleHide: !!config.badgeIdleHide,
        idleOnlyFullscreen: !!config.idleOnlyFullscreen,
        fullscreen: isFullscreen(),
        pauseLock: !!config.pauseLock,
        locked: !!lock.on,
        lockedAt: lock.at,
        lockKey: lock.id,
        blocked: lock.blocks,
        inputSinceLock: inputSeq - lock.armSeq,
        mainVideo: !!hasMainVideo
      };
    };
    markVersion();
    document.addEventListener('DOMContentLoaded', markVersion, true);
    console.info('[大肥猪] v' + VERSION + ' · 暂停锁 ' + (config.pauseLock ? 'on' : 'off') + ' · ' + (IS_BILI ? 'B站' : HOST));
  } catch (e) { /* 忽略 */ }

  /* ---------------- 1. 拦截 setter ---------------- */

  var proto = HTMLMediaElement.prototype;
  var native = Object.getOwnPropertyDescriptor(proto, 'playbackRate');

  /* 装饰性背景视频（循环 + 静音 + 无控件）不参与调速，
     否则首页大图视频、各类 hero 视频会被莫名加速 */
  function isDecorative(v) {
    try {
      return !!(v.loop && v.muted && !v.controls);
    } catch (e) {
      return false;
    }
  }

  /* 该 video 是否属于「正在被观看的主视频」：尺寸够大即可；
     文档里刚创建、还没布局的 video 先放过，轮询会在它变大后再校正 */
  function isSpeedable(el) {
    if (!el || el.tagName !== 'VIDEO') return false;
    if (!el.isConnected) return false;
    if (el.duration === Infinity) return false; /* 直播不改速，避免追帧 */
    if (isDecorative(el)) return false;
    var w = el.clientWidth || el.offsetWidth || 0;
    var h = el.clientHeight || el.offsetHeight || 0;
    return w >= MIN_W && h >= MIN_H;
  }

  /* ---------------- 1.5 耳机 / 媒体键 → 网页播放的闸门 ----------------
   * 蓝牙耳机（AVRCP Play）、媒体键会经 macOS mediaremote 直接回调页面的
   * navigator.mediaSession action handler；B 站注册了 play，于是暂停中的视频被拉起。
   *
   * v3.1 的做法是**闸门而不是拔线**：
   *   A. mediaSession 换成透传代理 —— metadata / playbackState / 位置上报照旧，
   *      页面注册的 pause / next / seek 等命令照旧转发（耳机暂停键仍然可用）；
   *      只有 play / playpause 走闸门，由暂停锁决定是否真的放行。
   *   B. 兜底守卫 —— 万一播放器绕过 action handler 自己恢复，也按回原位置。 */

  /* 暂停锁状态放在这里，mediaSession 闸门与兜底守卫共用 */
  var lock = { on: false, at: 0, id: '', el: null, blockedAt: 0, selfPauseAt: 0, judged: false, armSeq: 0, rebase: false, blocks: 0 };
  var inputSeq = 0;   /* 每次真人输入 +1；用来区分「暂停之前那次点击」和「暂停之后的新操作」 */
  var lastInput = 0;

  function armLock(v) {
    lock.on = true;
    lock.at = v.currentTime;
    lock.id = lockKey();
    lock.el = v;
    lock.judged = false;
    lock.blockedAt = 0;
    lock.rebase = false;
    lock.blocks = 0;
    lock.armSeq = inputSeq;   /* 上锁这一刻的输入序号：只有更晚的新输入才算「用户自己要播」 */
  }

  function disarmLock() {
    lock.on = false;
    lock.el = null;
    lock.judged = false;
    lock.blockedAt = 0;
    lock.rebase = false;
  }

  /* 我们为了拦住外部播放而自己按的暂停，不能被当成「又一次暂停」去重置锁 */
  function selfPause(v, at) {
    /* pause 事件是异步派发的，所以用一个短窗口标记，而不是等回调复位 */
    lock.selfPauseAt = Date.now();
    lock.blocks++;
    try {
      v.__bili3xHardPause = true;   /* 锁自己按的暂停要立刻生效，不能陪 1 秒淡出 */
      try {
        v.pause();
      } finally {
        v.__bili3xHardPause = false;
      }
      v.currentTime = at;
    } catch (e) { /* 忽略 */ }
  }

  /* 闸门裁决：返回 true = 放行这次播放
   *
   * v3.2 的判定原则：**只认真人操作，不认设备命令**。
   *   · 放行条件：暂停之后、1.5 秒内，用户在播放器上点过 / 按过播放键；
   *   · 其余一切（耳机 Play、媒体键、系统默认动作、站点自己续播）一律拦下。
   *
   * 放弃 v3.1 的「6 秒内再按一次就放行」：耳机与系统抖动时会在几秒内连发
   * 2–3 次 Play，那条通道正好被抖动命中，等于把锁整个绕开 —— 这正是
   * 「改了还是有问题」的直接原因。
   * 需要继续看时，点一下播放器画面（或按空格）就行，比耳机键更可靠。 */
  function gateAllowsPlay() {
    if (!config.pauseLock) return true;
    if (!lock.on) return true;
    /* 两个条件同时成立才算用户意图：
       ① 暂停**之后**确实又产生过新的真人操作（inputSeq 涨了）；
       ② 那次操作就在刚才（1.5 秒内）。
       只看①会漏（滚动页面几十秒后耳机发 Play 被放行）；
       只看②也会漏（暂停那一下的点击残留 1.5 秒窗口）。 */
    if (inputSeq > lock.armSeq && Date.now() - lastInput < 1500) {
      disarmLock();
      return true;
    }

    /* 可选的耳机放行通道：默认关闭。打开后，被拦下 6 秒内再按一次耳机键才放行。
       默认关的理由：耳机/系统抖动时常在几秒内连发 2–3 次 Play，
       这条通道会被抖动命中，等于整把锁失效。 */
    if (config.allowHeadsetResume) {
      var t = Date.now();
      if (lock.blockedAt && t - lock.blockedAt < 6000) { disarmLock(); return true; }
      lock.blockedAt = t;
    }
    return false;
  }

  if (IS_BILI) {
    (function installMediaSessionGate() {
      var real;
      try { real = navigator.mediaSession; } catch (e) { real = null; }
      if (!real || typeof real.setActionHandler !== 'function') return;

      var pageHandlers = {};
      var lastToast = 0;

      function nativeCall(action, fn) {
        try { real.setActionHandler(action, fn); } catch (e) { /* 忽略 */ }
      }

      function playPicked() {
        var v = pickVideo();
        if (!v) return;
        try { v.play().catch(function () {}); } catch (e) { /* 忽略 */ }
      }

      function pausePicked() {
        var v = pickVideo();
        if (!v) return;
        try { v.pause(); } catch (e) { /* 忽略 */ }
      }

      var proxy = {
        setActionHandler: function (action, fn) {
          pageHandlers[action] = fn;
          if (action === 'play') {
            nativeCall('play', function () {
              if (!gateAllowsPlay()) {
                var now = Date.now();
                if (now - lastToast > 2500) {
                  lastToast = now;
                  toast('已拦下外部播放（耳机 / 媒体键）· 再按一次就放行');
                }
                return;
              }
              if (typeof pageHandlers.play === 'function') pageHandlers.play();
              else playPicked();
            });
            return;
          }
          if (action === 'playpause') {
            nativeCall('playpause', function () {
              var v = pickVideo();
              var playing = !!(v && !v.paused);
              if (playing) {
                if (typeof pageHandlers.pause === 'function') pageHandlers.pause();
                else pausePicked();
                return;
              }
              if (!gateAllowsPlay()) {
                var now = Date.now();
                if (now - lastToast > 2500) {
                  lastToast = now;
                  toast('已拦下外部播放（耳机 / 媒体键）· 再按一次就放行');
                }
                return;
              }
              if (typeof pageHandlers.play === 'function') pageHandlers.play();
              else playPicked();
            });
            return;
          }
          if (action === 'pause') {
            nativeCall('pause', function () {
              if (typeof pageHandlers.pause === 'function') pageHandlers.pause();
              else pausePicked();
            });
            return;
          }
          nativeCall(action, fn);
        },
        setPositionState: function (s) {
          try { real.setPositionState(s); } catch (e) { /* 忽略 */ }
        }
      };

      /* metadata / playbackState 双向透传，别让站点以为自己在跟死对象说话 */
      try {
        Object.defineProperty(proxy, 'metadata', {
          configurable: true,
          get: function () { try { return real.metadata; } catch (e) { return null; } },
          set: function (v) { try { real.metadata = v; } catch (e) { /* 忽略 */ } }
        });
        Object.defineProperty(proxy, 'playbackState', {
          configurable: true,
          get: function () { try { return real.playbackState; } catch (e) { return 'none'; } },
          set: function (v) { try { real.playbackState = v; } catch (e) { /* 忽略 */ } }
        });
      } catch (e) { /* 忽略 */ }

      try {
        Object.defineProperty(navigator, 'mediaSession', {
          configurable: true,
          get: function () { return proxy; }
        });
      } catch (e) { /* 忽略 */ }
    })();
  }

  (function installPauseGuard() {
    /* 只有「明确表达播放意图」的输入才算用户操作。
     * 不能把所有输入都算数：暂停后滚动页面、点侧栏、点笔记都很常见，
     * 把它们当成「我要继续播」，几十秒后耳机发来的 Play 就会被放行 —— 这正是漏判现场。
     * 因此只认两类：
     *   ① 点在播放器上（video 本体或播放器容器）
     *   ② 播放控制键（空格 / k / j / l / ← → / 媒体键）
     */
    var playerRoots = '.bpx-player-container, #bilibili-player, #bilibiliPlayer, .bilibili-player';

    function isOnPlayer(node) {
      if (!node) return false;
      var el = node.nodeType === 1 ? node : node.parentElement;
      if (!el) return false;
      if (el.tagName === 'VIDEO') return true;
      try {
        if (el.closest && el.closest(playerRoots)) return true;
        if (el.closest && el.closest('video')) return true;
      } catch (e) { /* 忽略 */ }
      return false;
    }

    var PLAY_KEYS = {
      ' ': 1, 'Spacebar': 1, 'k': 1, 'K': 1, 'j': 1, 'J': 1, 'l': 1, 'L': 1,
      'ArrowLeft': 1, 'ArrowRight': 1, 'MediaPlayPause': 1, 'Enter': 1
    };

    function noteIntent() {
      lastInput = Date.now();
      inputSeq++;
    }

    var clickEvts = ['mousedown', 'pointerdown', 'touchstart'];
    for (var i = 0; i < clickEvts.length; i++) {
      window.addEventListener(clickEvts[i], function (ev) {
        if (isOnPlayer(ev.target)) noteIntent();
      }, true);
    }
    window.addEventListener('keydown', function (ev) {
      if (ev && PLAY_KEYS[ev.key]) noteIntent();
    }, true);

    var lastToast = 0;

    document.addEventListener('pause', function (ev) {
      var v = ev.target;
      if (!v || v.tagName !== 'VIDEO') return;
      if (!siteOn()) return;
      if (!v.isConnected) return;
      if (!config.pauseLock) return;
      if (Date.now() - lock.selfPauseAt < 400) return; /* 这一下是我们自己按的，保持原锁与时间点 */
      /* 小窗预览 / 广告位不是「正在看的视频」，不给它们上锁，
         否则首页悬停预览被暂停后，它自己的 play 会被误拦 */
      if ((v.clientWidth || 0) < MIN_W || (v.clientHeight || 0) < MIN_H) return;
      /* 非 B 站仍按「用户主动暂停」判定，避免误伤站点的自动续播 */
      if (!IS_BILI && Date.now() - lastInput > 1500) return;
      armLock(v);
    }, true);

    /* 兜底：万一播放器绕过 mediaSession action handler 自己恢复，也按回原位置 */
    document.addEventListener('play', function (ev) {
      var v = ev.target;
      if (!v || v.tagName !== 'VIDEO' || !lock.on) return;
      if (!siteOn()) return;
      if (lock.el && v !== lock.el) return;                            /* 别的视频（预览/广告）不归这条锁管 */
      if (!v.isConnected) return;                                      /* 元素被换掉时交给 pollGuard 重新指向 */
      if (lockKey() !== lock.id) { disarmLock(); return; }             /* 换集/连播，不算外部唤醒 */
      if (!gateAllowsPlay()) selfPause(v, lock.at);
      return;
    }, true);

    /* 播完才解锁；而且必须是真的播到结尾。
     * 播放器在换源 / 切清晰度 / 出错时也可能抛一个假的 ended，
     * 那种情况下解锁等于把锁白送掉。 */
    document.addEventListener('ended', function (ev) {
      var v = ev.target;
      if (!v || v.tagName !== 'VIDEO') return;
      var dur = v.duration;
      var atEnd = isFinite(dur) && dur > 0 && (dur - v.currentTime) < 2;
      if (v.ended || atEnd) disarmLock();
    }, true);

    /* 换源（emptied）**不能**直接解锁。
     * B 站切清晰度、播放器重挂、HLS 重载、SPA 重渲染都会发 emptied；
     * 一解锁，几十秒后耳机发来的 Play 就没人拦 —— 这正是「过一会儿又自己播」的现场。
     * 改成挂起：等同一视频重新就绪后，按新位置继续守着。 */
    document.addEventListener('emptied', function (ev) {
      var v = ev.target;
      if (!v || v.tagName !== 'VIDEO') return;
      if (!config.pauseLock || !lock.on) return;
      lock.el = null;
      lock.judged = false;
      lock.rebase = true;
    }, true);
  })();

  if (native && native.set && native.get) {
    try {
      Object.defineProperty(proto, 'playbackRate', {
        configurable: true,
        enumerable: native.enumerable,
        get: function () {
          return native.get.call(this);
        },
        set: function (v) {
          var target = v;
          if (config.enabled && siteOn() && isSpeedable(this)) {
            target = config.rate;
          }
          try {
            native.set.call(this, target);
          } catch (e) {
            try { native.set.call(this, config.enabled ? config.rate : 1); } catch (e2) { /* 放弃 */ }
          }
        }
      });
    } catch (e) {
      /* 某些环境不允许改写，靠下面的轮询兜底 */
    }
  }

  /* ---------------- 1.6 暂停淡出（参数照搬五五客厅「听音乐」） ----------------
   * 点暂停时不立刻静音，而是按设定秒数把音量线性拉到 0，再真正暂停，
   * 停稳后把音量还原（下次播放照常）。
   * 参数与原实现一致：默认开，1 秒，可调 1–5 秒，40ms 一跳，线性。
   * 例外：暂停锁自己按的暂停走 __bili3xHardPause，必须立刻生效。 */
  var nativePause = proto.pause;
  var FADE_STEP_MS = 40;

  function cancelPauseFade(el) {
    var f = el && el.__bili3xFade;
    if (!f) return false;
    clearInterval(f.timer);
    el.__bili3xFade = null;
    try { el.volume = f.from; } catch (e) { /* 忽略 */ }
    return true;
  }

  function fadeThenPause(el) {
    var from = Number(el.volume);
    if (!isFinite(from) || from <= 0) { try { nativePause.call(el); } catch (e) { /* 忽略 */ } return; }
    var sec = Math.round(Number(config.pauseFadeSec) || 1);
    if (sec < 1) sec = 1;
    if (sec > 5) sec = 5;
    var ms = sec * 1000;
    var started = Date.now();
    var f = { from: from, timer: 0, sec: sec };
    el.__bili3xFade = f;
    lastFadeEl = el;
    f.timer = setInterval(function () {
      var t = Math.min(1, (Date.now() - started) / ms);
      try { el.volume = Math.max(0, from * (1 - t)); } catch (e) { /* 忽略 */ }
      if (t < 1) return;
      clearInterval(f.timer);
      if (el.__bili3xFade === f) el.__bili3xFade = null;
      try { nativePause.call(el); } catch (e) { /* 忽略 */ }
      try { el.volume = from; } catch (e) { /* 忽略 */ }
    }, FADE_STEP_MS);
  }

  if (nativePause) {
    proto.pause = function () {
      try {
        if (!config.enabled || !config.pauseFade || !siteOn()) return nativePause.call(this);
        if (this.__bili3xHardPause) return nativePause.call(this);   /* 锁自己按的，立刻停 */
        if (this.__bili3xFade) return;                                /* 已经在淡出 */
        if (this.paused || this.ended) return nativePause.call(this);
        if (this.muted) return nativePause.call(this);
        if (!isSpeedable(this)) return nativePause.call(this);        /* 小窗预览 / 广告不淡出 */
        var from = Number(this.volume);
        if (!(from > 0.01)) return nativePause.call(this);
        fadeThenPause(this);
        return;
      } catch (e) {
        return nativePause.call(this);
      }
    };
  }

  var lastFadeEl = null;

  function cancelAllPauseFade() {
    if (lastFadeEl) cancelPauseFade(lastFadeEl);
    lastFadeEl = null;
  }

  /* 淡出途中用户又要播：把淡出撤掉、音量还原（play() 对正在播的元素是空操作，
     不会派发 play 事件，所以必须在入口拦） */
  var nativePlay = proto.play;
  if (nativePlay) {
    proto.play = function () {
      if (this.__bili3xFade) cancelPauseFade(this);
      return nativePlay.apply(this, arguments);
    };
  }

  /* 淡出途中又播了 / 换源了 / 播完了：撤销淡出并把音量还原 */
  ['play', 'emptied', 'ended'].forEach(function (ev) {
    document.addEventListener(ev, function (e) {
      var v = e.target;
      if (v && v.tagName === 'VIDEO' && v.__bili3xFade) cancelPauseFade(v);
    }, true);
  });

  /* ---------------- 2. 兜底校正 ---------------- */

  function rectOf(v) {
    try { return v.getBoundingClientRect(); } catch (e) { return { width: 0, height: 0, top: 0, bottom: 0 }; }
  }

  function isVisible(v) {
    var r = rectOf(v);
    if (r.width < 1 || r.height < 1) return false;
    var cs;
    try { cs = getComputedStyle(v); } catch (e) { return false; }
    if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return false;
    var vh = window.innerHeight || 0;
    if (r.bottom < -120 || r.top > vh + 120) return false;
    return true;
  }

  /* 页面上可能有多个 video（预览、广告、弹幕画中画…）：
     取「面积最大且可见」的那个当主视频 */
  function pickVideo() {
    var list = document.querySelectorAll('video');
    var best = null;
    var bestScore = -1;
    for (var i = 0; i < list.length; i++) {
      var v = list[i];
      var r = rectOf(v);
      if (r.width < MIN_W || r.height < MIN_H) continue;
      if (isDecorative(v)) continue;
      var score = r.width * r.height;
      if (isVisible(v)) score += 1000000;
      if (v.readyState > 0 || v.currentSrc) score += 1;
      if (score > bestScore) {
        bestScore = score;
        best = v;
      }
    }
    return best;
  }

  function applyPitch(v) {
    try {
      if ('preservesPitch' in v) v.preservesPitch = config.preservePitch;
      if ('webkitPreservesPitch' in v) v.webkitPreservesPitch = config.preservePitch;
      if ('mozPreservesPitch' in v) v.mozPreservesPitch = config.preservePitch;
    } catch (e) { /* 忽略 */ }
  }

  var hasMainVideo = false;

  function enforce(v) {
    if (!siteOn()) { hasMainVideo = false; return; }
    v = v || pickVideo();
    hasMainVideo = !!v;
    if (!v) return;
    applyPitch(v);
    if (!config.enabled) return;
    if (v.duration === Infinity) return; /* 直播 */
    if (Math.abs(v.playbackRate - config.rate) > 0.01) {
      try { v.playbackRate = config.rate; } catch (e) { /* 忽略 */ }
    }
  }

  /* 从「全视频加速」切回「只加速 B 站」时，把当前页已经加速的视频还原成站点自己的 1×，
     不然会留下一个卡在 3× 的播放器 */
  function restoreLocal() {
    var list = document.querySelectorAll('video');
    for (var i = 0; i < list.length; i++) {
      try { list[i].playbackRate = 1; } catch (e) { /* 忽略 */ }
    }
    hasMainVideo = false;
  }

  ['play', 'playing', 'ratechange', 'loadedmetadata', 'canplay', 'durationchange', 'emptied', 'seeking', 'seeked', 'timeupdate', 'progress'].forEach(function (ev) {
    document.addEventListener(ev, function () {
      setTimeout(enforce, 0);
      setTimeout(enforce, 60);
      /* 跳过判断跟着播放器事件走：metadata/canplay 阶段就 seek，
         视频第一帧直接从片头之后开始，不用等轮询 */
      setTimeout(handleSkip, 0);
      setTimeout(handleSkip, 30);
    }, true);
  });

  /* ---------------- 2.5 自动跳过片头 / 片尾 ---------------- */

  /* 当前视频身份：完整地址（含 query / hash）。
     站点换集基本都会改地址；B 站站内切 P 会改 ?p，也能识别 */
  function videoId() {
    try {
      return (location.origin || '') + (location.pathname || '') + (location.search || '') + (location.hash || '');
    } catch (e) {
      return String(location.href || '');
    }
  }

  /* 锁的「视频身份」必须稳定：B 站点评论会改 hash、SPA 跳转会换 vd_source/spm 这类一次性参数，
     用完整 URL 做身份会在暂停很久之后对不上，于是把锁自己解掉 —— 这解释了「过了挺久才失效」。
     这里只取 origin + pathname + 分 P 号，其它一律忽略。 */
  function lockKey() {
    try {
      var m = /[?&]p=(\d+)/.exec(location.search || '');
      return (location.origin || '') + (location.pathname || '') + (m ? '?p=' + m[1] : '');
    } catch (e) {
      return '';
    }
  }

  /* 同一标签页里连续播放的第几个视频（存 sessionStorage，整页刷新也能接上） */
  function loadNav() {
    var st = null;
    try { st = JSON.parse(sessionStorage.getItem('speed3xNav') || 'null'); } catch (e) { st = null; }
    if (!st || typeof st !== 'object') st = { id: '', seq: 0 };
    var id = videoId();
    if (st.id && st.id !== id) st.seq = (Number(st.seq) || 0) + 1;
    st.id = id;
    try { sessionStorage.setItem('speed3xNav', JSON.stringify(st)); } catch (e) { /* 忽略 */ }
    nav.id = id;
    nav.seq = Number(st.seq) || 0;
  }

  var nav = { id: '', seq: 0 };
  var skipState = { id: '', src: '', introDone: false, outroDone: false };

  function resetForVideo(id, src) {
    if (skipState.id === id && skipState.src === src) return;
    skipState.id = id;
    skipState.src = src;
    skipState.introDone = false;
    skipState.outroDone = false;
  }

  function seekTo(v, t) {
    try { v.currentTime = t; } catch (e) { /* 忽略 */ }
  }

  function maybeSkipIntro(v, dur) {
    if (!config.introSkip || config.introSec <= 0) return;
    if (skipState.introDone) return;
    /* 短视频 / 广告不跳：片头秒数最多占全片 1/3，且至少 60 秒才启用 */
    if (dur < 60 || dur < config.introSec * 3) {
      skipState.introDone = true;
      return;
    }
    if (config.chainOnly && nav.seq < 1) return;
    if (v.currentTime >= config.introSec) {
      skipState.introDone = true;
      return;
    }
    /* 不等 playing：metadata 一有就 seek，播放前就落到片头之后，
       视频第一帧即从目标位置开始；readyState>=1 即可 seek */
    if (v.seeking || v.readyState < 1) return;
    if (v.currentTime < 0) return;
    var target = Math.min(config.introSec, Math.max(0, dur - 2));
    skipState.introDone = true;
    if (target <= v.currentTime + 0.3) return;
    seekTo(v, target);
    toast('已跳过片头 ' + fmt(config.introSec) + ' 秒');
  }

  function visible(el) {
    if (!el) return false;
    if (el.disabled) return false;
    if (el.getAttribute && el.getAttribute('aria-disabled') === 'true') return false;
    if (el.classList) {
      if (el.classList.contains('bpx-player-ctrl-btn--disabled')) return false;
      if (el.classList.contains('disable') || el.classList.contains('disabled')) return false;
    }
    var r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  /* 只在 B 站找「下一集」；其他站点没有可靠的通用选择器，
     直接跳到结尾让站点自己处理（多数站点会在结尾弹推荐/下一集） */
  function goNext() {
    var root = document.querySelector('.bpx-player-container, #bilibili-player, #bilibiliPlayer') || document;
    var sels = [
      '.bpx-player-ctrl-next',
      '.bilibili-player-video-btn-next',
      '.next-button',
      '[aria-label="下一集"]'
    ];
    for (var i = 0; i < sels.length; i++) {
      var list = root.querySelectorAll(sels[i]);
      for (var j = 0; j < list.length; j++) {
        if (visible(list[j])) {
          try { list[j].click(); return true; } catch (e) { /* 忽略 */ }
        }
      }
    }
    var act = document.querySelector('.video-pod__item.active, .video-pod__item--active, .ep-item.ep-item--active, .ep-item.active');
    if (act && act.nextElementSibling && act.nextElementSibling.classList) {
      var nx = act.nextElementSibling;
      if (nx.classList.contains('video-pod__item') || nx.classList.contains('ep-item')) {
        try { nx.click(); return true; } catch (e) { /* 忽略 */ }
      }
    }
    return false;
  }

  function maybeSkipOutro(v, dur) {
    if (!config.outroSkip || config.outroSec <= 0) return;
    if (skipState.outroDone) return;
    /* 长视频才跳片尾：至少 2 分钟，且掐掉片尾后还剩至少 45 秒正片 */
    if (dur < 120 || dur < config.introSec + config.outroSec + 45) return;
    if (v.paused || v.seeking || v.readyState < 2) return;
    if (v.currentTime < 5) return;
    var remain = dur - v.currentTime;
    if (remain < 0 || remain > config.outroSec) return;
    skipState.outroDone = true;
    if (IS_BILI && goNext()) {
      toast('已跳过片尾 ' + fmt(config.outroSec) + ' 秒 · 已切下一集');
    } else {
      seekTo(v, Math.max(0, dur - 0.15));
      toast('已跳过片尾 ' + fmt(config.outroSec) + ' 秒');
    }
  }

  /* B 站只在真正的播放页生效，避免首页悬停预览等小视频被误跳；
     其他站点靠尺寸 + 时长门槛过滤 */
  function onPlayerPage() {
    if (!IS_BILI) return true;
    var p = location.pathname || '';
    if (/^\/(video|bangumi\/play|list|festival|cheese)\//.test(p)) return true;
    return !!document.querySelector('.bpx-player-container, #bilibili-player, #bilibiliPlayer');
  }

  function handleSkip(v) {
    /* iframe 里只调速、不跳片头片尾：避免把嵌入的广告 / 预览跳过去 */
    if (!IS_TOP) return;
    if (!siteOn()) return;
    v = v || pickVideo();
    if (!v) return;
    if (!onPlayerPage()) return;
    if (!isVisible(v)) return;
    var id = videoId();
    if (id !== nav.id) loadNav();
    resetForVideo(id, String(v.currentSrc || ''));
    if (!config.enabled) return;
    var dur = v.duration;
    if (!isFinite(dur) || dur <= 0) return; /* 直播 / 还没拿到时长 */
    maybeSkipIntro(v, dur);
    maybeSkipOutro(v, dur);
  }

  /* 轮询守卫：不依赖 play 事件是否送达、也不依赖 mediaSession 有没有回调。
     只要「锁着 + 暂停后没有真人输入 + 视频在播」，就按回去。
     同一次拉起只裁决一次（lock.judged），否则 60ms 一次会把「双按放行」永远按死。 */
  /* 换源后把锁重新指到新的 <video> 上；如果播放器趁换源自己播起来了，同样按回去 */
  function rearmIfNeeded() {
    if (!config.pauseLock || !lock.on || !lock.rebase) return;
    var v = pickVideo();
    if (!v || !v.isConnected || v.readyState < 1) return;
    if (lockKey() !== lock.id) { disarmLock(); return; }
    lock.el = v;
    lock.rebase = false;
    lock.judged = false;
    if (v.paused) { lock.at = v.currentTime; return; }
    if (gateAllowsPlay()) { lock.at = v.currentTime; return; }
    selfPause(v, v.currentTime);
  }

  function pollGuard() {
    if (!config.pauseLock || !lock.on) return;
    if (!siteOn()) return;
    if (lock.rebase) { rearmIfNeeded(); return; }
    var v = lock.el;
    if (!v || !v.isConnected) {
      /* B 站换清晰度/播放器重挂会把 <video> 整个替换掉。
         这时锁必须跟着新元素走，而不是自己解掉。 */
      var nv = pickVideo();
      if (nv && lockKey() === lock.id) { lock.el = nv; lock.judged = false; return; }
      disarmLock();
      return;
    }
    if (v.paused) { lock.judged = false; return; }
    if (lock.judged) return;
    lock.judged = true;
    if (gateAllowsPlay()) return;
    selfPause(v, lock.at);
  }

  var tickCount = 0;
  setInterval(function () {
    /* 没有视频的页面降到 240ms 巡检一次，避免空跑 */
    var quick = hasMainVideo || tickCount % 4 === 0;
    tickCount++;
    if (!quick) return;
    var v = pickVideo();
    enforce(v);
    handleSkip(v);
    rearmIfNeeded();
    pollGuard();
    if (IS_TOP) {
      syncPlayerLabel();
      mountBadge();
    }
  }, 60);

  /* 播完（含单曲循环）：允许重播时再跳一次 */
  document.addEventListener('ended', function () {
    setTimeout(function () {
      if (videoId() === skipState.id) {
        skipState.introDone = false;
        skipState.outroDone = false;
      }
    }, 1200);
  }, true);

  if (IS_TOP) loadNav();

  /* ---------------- 3. 状态输出 ---------------- */

  function push() {
    if (!IS_TOP) return;
    var s = JSON.stringify(config);
    try { document.dispatchEvent(new CustomEvent('bili3x:out', { detail: s })); } catch (e) { /* 忽略 */ }
  }

  function apply(next) {
    if (!next || typeof next !== 'object') return;
    var wasOn = siteOn();
    if (typeof next.enabled === 'boolean') config.enabled = next.enabled;
    if (typeof next.allSites === 'boolean') config.allSites = next.allSites;
    if (next.rate !== undefined) config.rate = clamp(next.rate);
    if (typeof next.showBadge === 'boolean') config.showBadge = next.showBadge;
    if (typeof next.preservePitch === 'boolean') config.preservePitch = next.preservePitch;
    if (typeof next.introSkip === 'boolean') config.introSkip = next.introSkip;
    if (next.introSec !== undefined) config.introSec = clampSec(next.introSec, 15);
    if (typeof next.outroSkip === 'boolean') config.outroSkip = next.outroSkip;
    if (next.outroSec !== undefined) config.outroSec = clampSec(next.outroSec, 20);
    if (typeof next.chainOnly === 'boolean') config.chainOnly = next.chainOnly;
    if (typeof next.pauseLock === 'boolean') config.pauseLock = next.pauseLock;
    if (typeof next.allowHeadsetResume === 'boolean') config.allowHeadsetResume = next.allowHeadsetResume;
    if (typeof next.pauseFade === 'boolean') {
      config.pauseFade = next.pauseFade;
      if (!config.pauseFade) cancelAllPauseFade();
    }
    if (next.pauseFadeSec !== undefined) {
      var fs = Math.round(Number(next.pauseFadeSec));
      config.pauseFadeSec = isFinite(fs) ? Math.max(1, Math.min(5, fs)) : 1;
    }
    if (typeof next.adBlock === 'boolean') config.adBlock = next.adBlock;
    if (typeof next.adBlockFeed === 'boolean') config.adBlockFeed = next.adBlockFeed;
    if (typeof next.adBlockPlayer === 'boolean') config.adBlockPlayer = next.adBlockPlayer;
    if (Array.isArray(next.adBlockExtra)) config.adBlockExtra = next.adBlockExtra.slice(0, 40);
    if (typeof next.badgeIdleHide === 'boolean') {
      if (next.badgeIdleHide !== config.badgeIdleHide) badgeShown = false;   /* 重新开启：让计时器重新武装 */
      config.badgeIdleHide = next.badgeIdleHide;
    }
    if (typeof next.idleOnlyFullscreen === 'boolean') {
      if (next.idleOnlyFullscreen !== config.idleOnlyFullscreen) badgeShown = false;
      config.idleOnlyFullscreen = next.idleOnlyFullscreen;
    }
    if (typeof next.shotBtn === 'boolean') config.shotBtn = next.shotBtn;
    if (wasOn && !siteOn()) restoreLocal();
    enforce();
    renderBadge();
  }

  /* noPush：拖动滑块时只改内存/画面，不落盘，等 change 再持久化 */
  function setRate(v, silent, noPush) {
    config.rate = clamp(v);
    enforce();
    renderBadge();
    if (!noPush) push();
    if (!silent) toast('倍速 ' + fmt(config.rate) + '×');
  }

  function toggle() {
    config.enabled = !config.enabled;
    if (!config.enabled) {
      cancelAllPauseFade();
      /* 关闭后把主视频还原本站自己的 1×，不留一个卡住的 3× */
      var v = pickVideo();
      if (v) {
        try { v.playbackRate = 1; } catch (e) { /* 忽略 */ }
      }
    }
    enforce();
    renderBadge();
    push();
    toast(config.enabled ? '已开启 · ' + fmt(config.rate) + '×' : '已关闭');
  }

  /* ---------------- 4. 悬浮球 + 调节面板 ---------------- */

  var badge = null;
  var panel = null;
  var toastEl = null;
  var collectInfo = { count: 0, mode: 'all' };
  var collectPrefs = { mode: 'all', autoOpen: false, dedupe: true, removeOnOpen: false };
  var collectGroups = [];
  var toastTimer = 0;
  var sliderDragging = false;
  var adHits = 0;

  /* 面板自动收起：无操作 1 秒开始虚化，2 秒时完全消失。
     鼠标移动 / 点击 / 滚轮 / 键盘都算「有操作」；虚化途中动一下会立刻还原；
     拖滑块期间不进入虚化。 */
  var PANEL_FADE_MS = 2000;
  var PANEL_GONE_MS = 3000;
  var fadeTimer = 0;
  var hideTimer = 0;

  function injectStyle() {
    if (document.getElementById('bili3x-style')) return;
    var css = [
      '.bili3x-badge{position:fixed;right:16px;bottom:104px;z-index:2147483000;display:flex;align-items:center;gap:5px;',
      'height:34px;padding:0 13px 0 12px;border-radius:18px;color:#3B2F29;isolation:isolate;overflow:hidden;',
      'font:650 13px/34px -apple-system,"PingFang SC","Microsoft YaHei",sans-serif;',
      'cursor:pointer;user-select:none;-webkit-user-select:none;touch-action:none;',
      'background:linear-gradient(135deg,rgba(255,255,255,.78),rgba(255,255,255,.32) 38%,rgba(255,255,255,.18) 72%),',
      'linear-gradient(120deg,rgba(255,250,245,.72),rgba(246,232,221,.5));',
      'border:1px solid rgba(255,255,255,.72);',
      'backdrop-filter:blur(18px) saturate(180%);-webkit-backdrop-filter:blur(18px) saturate(180%);',
      'box-shadow:0 8px 24px rgba(95,70,58,.15),0 2px 6px rgba(95,70,58,.08),0 0 22px rgba(205,173,155,.16),',
      'inset 0 1px 0 rgba(255,255,255,.85),inset 0 -10px 18px rgba(255,255,255,.14);',
      'transition:background .25s ease,box-shadow .25s ease,opacity .35s ease,transform .5s cubic-bezier(.22,1,.36,1),filter .35s ease}',
      '.bili3x-badge::before{content:"";position:absolute;inset:0;border-radius:inherit;padding:1px;pointer-events:none;',
      'background:linear-gradient(145deg,rgba(255,255,255,.96),rgba(255,255,255,.18) 42%,rgba(200,168,150,.52));',
      '-webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);-webkit-mask-composite:xor;mask-composite:exclude;opacity:.72}',
      '.bili3x-badge::after{content:"";position:absolute;left:7%;top:-45%;width:62%;height:110%;border-radius:50%;',
      'background:radial-gradient(ellipse at center,rgba(255,255,255,.62),rgba(255,255,255,0) 68%);filter:blur(5px);',
      'transform:rotate(-8deg);pointer-events:none;animation:bili3x-sheen 9s ease-in-out infinite}',
      '@keyframes bili3x-sheen{0%,100%{transform:translateX(-8%) rotate(-8deg);opacity:.55}50%{transform:translateX(14%) rotate(-8deg);opacity:.8}}',
      '.bili3x-badge > *{position:relative;z-index:1}',
      '.bili3x-badge:hover{background:linear-gradient(135deg,rgba(255,255,255,.9),rgba(255,255,255,.44) 38%,rgba(255,255,255,.26) 72%),',
      'linear-gradient(120deg,rgba(255,250,245,.9),rgba(247,234,224,.66));transform:translateY(-1px);',
      'box-shadow:0 12px 30px rgba(95,70,58,.18),0 3px 9px rgba(95,70,58,.09),inset 0 1px 0 rgba(255,255,255,.95)}',
      '.bili3x-badge:active{transform:scale(.97)}',
      /* 闲置时淡出并让出点击：鼠标一滑就回来 */
      '.bili3x-badge[data-idle="1"]{opacity:0;pointer-events:none;transform:translateY(5px) scale(.9);filter:blur(5px)}',
      '.bili3x-dot{width:8px;height:8px;border-radius:50%;background:radial-gradient(circle at 35% 30%,#EAF4FB,#B9D2E5 55%,#86A5BE);',
      'box-shadow:0 0 0 3px rgba(200,168,150,.16),0 0 14px rgba(200,168,150,.42);flex:none;transition:background .16s,box-shadow .16s}',
      '.bili3x-badge[data-on="0"] .bili3x-dot{background:#8B786B;box-shadow:none}',
      '.bili3x-num{font-variant-numeric:tabular-nums;text-shadow:0 1px 8px rgba(255,255,255,.75)}',
      '.bili3x-x{font-size:11px;opacity:.64;margin-left:-3px}',
      '@media (prefers-reduced-motion:reduce){.bili3x-badge::after{animation:none}}',
      '.bili3x-toast{position:fixed;left:50%;bottom:150px;transform:translateX(-50%);z-index:2147483002;',
      'padding:9px 17px;border-radius:14px;color:#fff;border:1px solid rgba(255,255,255,.22);',
      'background:linear-gradient(135deg,rgba(55,42,35,.78),rgba(35,28,24,.62));',
      'backdrop-filter:blur(18px) saturate(170%);-webkit-backdrop-filter:blur(18px) saturate(170%);',
      'box-shadow:0 12px 34px rgba(70,48,40,.24),inset 0 1px 0 rgba(255,255,255,.32);',
      'font:600 13px/1.4 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif;',
      'pointer-events:none;opacity:0;transition:opacity .18s}',
      '.bili3x-toast[data-show="1"]{opacity:1}',
      /* ---- 调节面板 ---- */
      '.bili3x-panel{position:fixed;z-index:2147483001;width:262px;padding:13px 14px 12px;',
      'border-radius:18px;color:#3B2F29;isolation:isolate;overflow:hidden;',
      'background:linear-gradient(155deg,rgba(255,255,255,.88),rgba(252,243,235,.72) 56%,rgba(255,255,255,.74));',
      'border:1px solid rgba(255,255,255,.76);',
      'backdrop-filter:blur(24px) saturate(180%);-webkit-backdrop-filter:blur(24px) saturate(180%);',
      'box-shadow:0 20px 52px rgba(70,48,40,.26),0 4px 14px rgba(70,48,40,.13),inset 0 1px 0 rgba(255,255,255,.95);',
      'font:400 13px/1.5 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif;',
      'opacity:0;visibility:hidden;pointer-events:none;transform:translateY(8px) scale(.97);filter:blur(9px);',
      'transform-origin:50% 100%;',
      'transition:opacity .22s ease .14s,transform .24s cubic-bezier(.22,1,.36,1) .14s,filter .16s ease-out,visibility 0s linear .37s;',
      'user-select:none;-webkit-user-select:none}',
      '.bili3x-panel::before{content:"";position:absolute;inset:0;border-radius:inherit;pointer-events:none;z-index:0;',
      'background:radial-gradient(120% 70% at 12% 0%,rgba(255,255,255,.78),rgba(255,255,255,0) 58%)}',
      '.bili3x-panel > *{position:relative;z-index:1}',
      '.bili3x-panel[data-open="1"]{opacity:1;visibility:visible;pointer-events:auto;transform:none;filter:blur(0);',
      'transition:opacity .18s ease,transform .22s cubic-bezier(.22,1,.36,1),filter .18s ease,visibility 0s}',
      /* 静止 1 秒后的「慢慢虚化掉」：模糊先走、不透明度后走，
         整个 1 秒内从清晰糊到看不见；中途有动作就撤掉这个标记，面板会自己回来 */
      '.bili3x-panel[data-idle="1"]{opacity:0;pointer-events:none;transform:translateY(3px) scale(.985);filter:blur(10px);',
      'transition:filter .8s cubic-bezier(.33,0,.2,1),opacity .62s cubic-bezier(.45,0,.55,1) .38s,transform .95s ease,visibility 0s}',
      '.bili3x-pnl-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px}',
      '.bili3x-pnl-title{display:flex;align-items:center;gap:7px;font-weight:700;font-size:13px}',
      '.bili3x-pnl-title .lg{width:30px;height:30px;overflow:visible;margin:-3px 0;',
      'background:url("data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAIG0lEQVR4nO1XW4xdVRn+/rXW3mef65wz02k7vQCdtjjSi4IUSWPigLExGCGGUI0PPmgiiTE+EROfGh+JUcILGo0SiVE6oMbEBFvEOZFqgNhKb9BSUtsRW2ZO53LmXPZ1rd+stc8MU0RCfdWVrLPO3vuc//L93/+ttYH/9UHv95CZ3XMi4v/G+OD/dvIN2eBDhwQzy9XrqSm5YtDe52lW+ZxW09PTbl25ZmaR28jXNcHIlYTe2ymQG1/jeHb6TGVmaqq4NogbyByvPnWkHF6Y3WGDXH22Jkg73jOipVfOj/sl7xEVBA8QybS3uPit+p0TU+2XXxvxK+XbSWI3Z/pmZgwRRIGI+2x4jgnnJHCqsGf85MJL5z9SaZSfFaXS1qzffyNLo+9fmTG/vPW+W+O1vshmDma8ffRkaWhj9QHhqc8y+P6gMVLpXb6E4lANseFYx/ER5fv7g1J5HQqFNbFbCwJgAxiNpNtBEsevENHm8lB989ypk2b9rtsEPIVwuXvO84OjvU77qaE7Jk5YIwrTLIkoW/7r+S8Vt2z5EbodxL0ewk5bvzX1tChu3pJt+PyDfjEo3p8ZRj+KDKLYEBHYOs8ht0x1CQkIWSlX7mIpsXDhjezKz38q5VceNpXt4+wpOaFG102ofnc/Ee2zpRKYzPMQxLsR9XUYJTGVKxxdfVuY1iylc3MyC0PTj2Mdp4l1JYigGGzr6iYRKbIrIJnBvSTNYmaTXGsJlWnqnD5F8ApS+wWtFxc1Ed3UOnasSkRGodkcIEnDICmiq2+J8PIMdf92HLJaxfC9nxRCEttGsp5dtteT10JgW3WFVUQklIki1Pbs4Wxhgdt/fpGuJCmCW26h2u69NoAad4IKgI7AAALO0pdQKFD3tTM8/+tngDjkdQ8+xKVbPwzOBmCv8e3csXGrK4dN/Tp2SZD0aN1n7qP65L0cvnoCSy88bzwhbC6XR4NOy5bAtp6zNdc8W66MFE+WGsPjM88+nRa3bfOqe+9gDiOCFM4B5ZoC41CwVyZ3/q5m4hVEBlELpfja0d9zZefOtH77HYX2pYtfrN+157Bt+TyRQyzoO2SunThzW7XU+I0ICjuyOAEbLXJXLk235s4H8jZwsBLOytVqOVZQIwZ5ni4IJXrz89+u7Zt41OoKHTyonSBY51YcRn6761y03O4LYwRbeC2nVwzbrISA53mrzqz1XGvzjhBSQCl1HR42FoIAZ5kNn4ShWXu/OTqa54WBOtE992Sdl1//ZmXzpsf7nbYmkFXFvLsMA1IiDEOO4hjD9YZlpbvngtHaBdDrdV2g1UoN2mSAGQRp6w6YoBSIcGHx7W4r3LHxwEf7rjwuzMlJ7SAR/FWTpmzJZZIYHEcwcYQsChEERfyx+Qc89vijCGoVJL2uiWcuIZ75O5LOEoqNBqZ+ddj8+MkfclAuIuv3wHEITqyNEMgyEYWRrtQbG4OqOGCp02w2pSWhsP04O318R6VeOyeLgcziGJzGYG3yOtsGVz4So2GUgGovY+lPxxhRTlBSHqr77gRv2cS630c5KJJOEhhjHAeEyH9DvpeVGw3Z+eeVJ2of3/UNu4EJPJOXwff8rUFQlFpnxkGaapgohulHMGEMncQoKIVadQjdU6ehFxZJZ5kLMF1aQu/0GZSUT7VyhXSSwsQpOIzB/Rg6SmC0LYkhaEOCxESOPIxojjZdAIJQFsqWnVlnGibJgEznvW6RsHFlKbIsgb91K1Oh4AgqDEMWfPibxqCZkVjnljNZZrfXvA0yiwTnIpbrhd1M3FCTrUnXTASzbNLU/ifvIvvb1VYi137Cdq02KE98CP5wA9nCvCOorNXhj21cI1DXK4MLIzdsGQkD03IPmk2h8JC1zeLCc8+9vMH350pDtfVhEjP7ijiykRuwJyELnlU2Kz0gA/I3jqEwtmlVIY22aDGgJMhxReYoWJx8ZcXIdQ0bA07M804Am/lmQpaE88dOfaogldJpaoTn54lI4TIkSzRPAULmaNjeTrX96vZzB6oVKhuNUBBerpAm024lqw3KAwsB3e2AkaYWjenp6Rypay+e+nR1pH6E2FC/vcxefYhspNDZADppqeyIkndurg/2CPAO7u98ZcsB1rl+2BtCgaRE1umw50njVauy37p2sL5/7zN0Zmq6Mr5z68nihg3j/eV2ll6bF2RzbQy5mr1zjhPO2HW74apOv2sMjgfs9gm7eRjWyx1ClpA3MmLKI+tENDs7c2Xu4l5KT1880O51jyx1e8mW8e0iWVrk+OosqaAovGpVsC81pHQmXT5O+sTg/JGLreV3nj1Z9UvZFcnyIoOIEy/r9409UxTWrzfBcENcevMNM9oY9qtB4XNK7d62+LOHvw6j2X/ke0+g0O0hqNXQ6/XRb7WSRr3hq0LBiUrKDC3J1XLQYCudQmR45aTi26eSBNI4RntxIS36vlet1oS1g3oDh3/yA2wYG8PXHvvuvCUgXnzyFwduHtvysXp9pJL0wmVBmOtH4ZuipN6SGe724H2CjZ5gNpuZeRiMEggBrA4KAaMtYSglEj0iarHAP4RSr6cm/YvJ8Aq03u4pNc5kRr1C4M8vzevW0vzxu7/8hd+974vJv5WWWcxfuFAxV5fLcZxWpD2GSSGkQSr9Uigbte7Qnpvatqs+qE1lP6ampuTo6ChNutPR4IjWajHOnuXm5KRwZ6Zm0wwMLw/mfw7UvpRMNoW1NNlsGuzaRRhsv1Z/m2ii1WrxwYMH9Y0AsPLyks9DbN+e8mm/529TOVH/P/DBx78A8IeE3wYB3x0AAAAASUVORK5CYII=") center/contain no-repeat;color:transparent;',
      'filter:drop-shadow(0 2px 3px rgba(150,100,115,.2));',
      'font-size:0;letter-spacing:0}',
      '.bili3x-pnl-tools{display:flex;align-items:center;gap:8px}',
      '.bili3x-power{position:relative;width:40px;height:22px;flex:none;padding:0;border:1px solid rgba(255,255,255,.55);',
      'border-radius:11px;background:rgba(190,178,168,.36);cursor:pointer;transition:background .18s,box-shadow .18s;',
      'box-shadow:inset 0 1px 2px rgba(70,48,40,.08)}',
      '.bili3x-power[data-on="1"]{background:linear-gradient(135deg,#D8B9A9,#8D7365);box-shadow:0 3px 10px rgba(150,120,105,.3),inset 0 1px 0 rgba(255,255,255,.35)}',
      '.bili3x-power .k{position:absolute;top:3px;left:3px;width:16px;height:16px;border-radius:50%;',
      'background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.18);transition:transform .18s}',
      '.bili3x-power[data-on="1"] .k{transform:translateX(18px)}',
      '.bili3x-close{width:22px;height:22px;padding:0;border:0;background:transparent;color:#8B786B;',
      'font-size:19px;line-height:22px;cursor:pointer;border-radius:7px;transition:background .16s,color .16s}',
      '.bili3x-close:hover{background:rgba(255,255,255,.55);color:#3B2F29}',
      '.bili3x-pnl-val{text-align:center;font:800 34px/1 "Segoe UI",-apple-system,sans-serif;',
      'color:#8D7365;font-variant-numeric:tabular-nums;letter-spacing:-1px;margin:3px 0 2px}',
      '.bili3x-pnl-val .u{font-size:17px;margin-left:1px}',
      '.bili3x-pnl-slider{-webkit-appearance:none;width:100%;height:22px;margin:2px 0;background:transparent;cursor:pointer}',
      '.bili3x-pnl-slider::-webkit-slider-runnable-track{height:5px;border-radius:3px;background:linear-gradient(90deg,rgba(150,120,105,.16),rgba(200,168,150,.3))}',
      '.bili3x-pnl-slider::-webkit-slider-thumb{-webkit-appearance:none;width:18px;height:18px;margin-top:-6.5px;',
      'border:2px solid rgba(255,255,255,.9);border-radius:50%;background:linear-gradient(145deg,#E3CABC,#8D7365);',
      'box-shadow:0 2px 8px rgba(150,120,105,.36),0 0 0 3px rgba(150,120,105,.08)}',
      '.bili3x-pnl-scale{display:flex;justify-content:space-between;font-size:10px;color:#B5A398;margin-bottom:9px}',
      '.bili3x-pnl-presets{display:flex;gap:4px;margin-bottom:9px}',
      '.bili3x-pnl-presets button{flex:1;min-width:0;height:27px;padding:0;border:1px solid rgba(255,255,255,.62);',
      'border-radius:8px;background:rgba(255,255,255,.38);color:#5E4B41;font:600 11px/1 inherit;cursor:pointer;',
      'backdrop-filter:blur(8px);transition:all .16s}',
      '.bili3x-pnl-presets button:hover{border-color:rgba(188,158,140,.9);background:rgba(255,255,255,.62);color:#8D7365}',
      '.bili3x-pnl-presets button[data-active="1"]{border-color:rgba(150,120,105,.5);background:linear-gradient(145deg,rgba(255,255,255,.62),rgba(250,238,229,.62));color:#8D7365;box-shadow:0 3px 10px rgba(150,120,105,.1),inset 0 1px 0 rgba(255,255,255,.7)}',
      '.bili3x-pnl-fine{display:flex;align-items:center;gap:7px}',
      '.bili3x-pnl-fine button{width:30px;height:28px;padding:0;border:1px solid rgba(255,255,255,.62);border-radius:9px;',
      'background:rgba(255,255,255,.38);color:#5E4B41;font:600 15px/1 inherit;cursor:pointer;backdrop-filter:blur(8px);transition:all .16s}',
      '.bili3x-pnl-fine button:hover{border-color:rgba(188,158,140,.9);background:rgba(255,255,255,.62);color:#8D7365}',
      '.bili3x-pnl-input{flex:1;min-width:0;height:28px;padding:0 8px;border:1px solid rgba(255,255,255,.62);',
      'border-radius:9px;background:rgba(255,255,255,.38);color:#3B2F29;font:600 13px/1 inherit;text-align:center;',
      'outline:none;font-variant-numeric:tabular-nums;transition:border-color .16s,background .16s}',
      '.bili3x-pnl-input:focus{border-color:rgba(185,154,136,.95);background:rgba(255,255,255,.6)}',
      '.bili3x-pnl-sep{height:1px;background:linear-gradient(90deg,transparent,rgba(90,65,50,.09),transparent);margin:10px 0 9px}',
      '.bili3x-pnl-skips{display:flex;flex-direction:column;gap:7px}',
      '.bili3x-sk-row{display:flex;align-items:center;gap:6px}',
      '.bili3x-sk-chip{height:24px;padding:0 9px;border:1px solid rgba(255,255,255,.62);border-radius:12px;background:rgba(255,255,255,.36);',
      'color:#8B786B;font:600 11px/1 inherit;cursor:pointer;transition:all .16s;white-space:nowrap;flex:none;backdrop-filter:blur(8px)}',
      '.bili3x-sk-chip[data-on="1"]{border-color:rgba(150,120,105,.5);background:linear-gradient(145deg,rgba(255,255,255,.62),rgba(250,238,229,.6));color:#8D7365}',
      '.bili3x-sk-num{width:44px;height:24px;padding:0 4px;border:1px solid rgba(255,255,255,.62);border-radius:8px;',
      'background:rgba(255,255,255,.38);color:#3B2F29;font:600 12px/1 inherit;text-align:center;outline:none;font-variant-numeric:tabular-nums}',
      '.bili3x-sk-num:focus{border-color:rgba(185,154,136,.95);background:rgba(255,255,255,.6)}',
      '.bili3x-sk-btn{width:22px;height:22px;flex:none;padding:0;border:1px solid rgba(255,255,255,.62);border-radius:7px;background:rgba(255,255,255,.38);',
      'color:#5E4B41;font:600 13px/1 inherit;cursor:pointer;transition:all .16s}',
      '.bili3x-sk-btn:hover{border-color:rgba(188,158,140,.9);background:rgba(255,255,255,.62);color:#8D7365}',
      '.bili3x-sk-unit{font-size:10px;color:#9B887B}',
      '.bili3x-sk-chain{display:flex;align-items:center;gap:6px;font-size:11px;color:#5E4B41;cursor:pointer}',
      '.bili3x-sk-chain input{width:13px;height:13px;margin:0;accent-color:#8D7365;cursor:pointer}',
      '.bili3x-ad-chip{height:20px;padding:0 8px;border-radius:10px;font-size:10.5px;align-self:center}',
      '.bili3x-ad-note{color:#9B887B;font-variant-numeric:tabular-nums}',
      '.bili3x-pnl-hint{margin:9px 0 0;font-size:10px;color:#9B887B;text-align:center}',
      '.bili3x-panel[data-off="1"] .bili3x-pnl-body{opacity:.5;pointer-events:none}',
      /* 面板里的截图入口 */
      '.bili3x-shot-row{display:flex;gap:6px;margin-top:2px}',
      '.bili3x-shot-row button{flex:1;min-width:0;height:28px;padding:0;border:1px solid rgba(255,255,255,.62);border-radius:9px;',
      'background:rgba(255,255,255,.38);color:#5E4B41;font:600 11.5px/1 inherit;cursor:pointer;backdrop-filter:blur(8px);transition:all .16s}',
      '.bili3x-shot-row button:hover{border-color:rgba(188,158,140,.9);background:rgba(255,255,255,.62);color:#8D7365}',
      '.bili3x-shot-row button:active{transform:scale(.98)}',
      '.bili3x-shot-tip{font-size:10px;color:#B5A398;text-align:center;margin:5px 0 0}',
      /* 悬浮球悬停 1 秒：收纳长条列表 */
      '.bili3x-hoverlist{position:fixed;z-index:2147483646;display:none;flex-direction:column;width:300px;max-height:min(62vh,460px);',
      'border-radius:18px;border:1px solid rgba(255,255,255,.74);color:#3B2F29;isolation:isolate;overflow:hidden;',
      'background:linear-gradient(155deg,rgba(255,255,255,.9),rgba(255,249,244,.72) 58%,rgba(255,255,255,.76));',
      'backdrop-filter:blur(24px) saturate(180%);-webkit-backdrop-filter:blur(24px) saturate(180%);',
      'box-shadow:0 22px 56px rgba(70,48,40,.26),0 4px 14px rgba(70,48,40,.13),inset 0 1px 0 rgba(255,255,255,.95);',
      'opacity:0;transform:translateY(8px) scale(.98);transition:opacity .18s ease,transform .3s cubic-bezier(.22,1,.36,1);pointer-events:none;',
      'font:400 12px/1.4 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif}',
      '.bili3x-hoverlist::before{content:"";position:absolute;inset:0;border-radius:inherit;pointer-events:none;z-index:0;',
      'background:radial-gradient(120% 55% at 10% 0%,rgba(255,255,255,.82),rgba(255,255,255,0) 60%)}',
      '.bili3x-hoverlist > *{position:relative;z-index:1}',
      '.bili3x-hoverlist[data-show="1"]{opacity:1;transform:none;pointer-events:auto}',
      '.bili3x-hl-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:11px 13px 9px;border-bottom:1px solid rgba(90,65,50,.08);flex:none}',
      '.bili3x-hl-head b{font-size:12.5px;letter-spacing:.1px}',
      '.bili3x-hl-head span{font-size:10.5px;color:#9B887B;font-variant-numeric:tabular-nums}',
      '.bili3x-hl-body{overflow:auto;padding:5px 7px 7px;flex:1;min-height:0;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:rgba(150,120,105,.3) transparent}',
      '.bili3x-hl-body::-webkit-scrollbar{width:6px}',
      '.bili3x-hl-body::-webkit-scrollbar-thumb{border-radius:99px;background:rgba(150,120,105,.28)}',
      '.bili3x-hl-body::-webkit-scrollbar-track{background:transparent}',
      '.bili3x-hl-gtitle{font-size:10px;color:#9B887B;padding:7px 9px 4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.bili3x-hl-item{display:flex;flex-direction:column;gap:2px;width:100%;padding:7px 9px;border:1px solid transparent;border-radius:10px;',
      'background:transparent;text-align:left;cursor:pointer;font:inherit;color:inherit;transition:background .16s,border-color .16s,box-shadow .16s}',
      '.bili3x-hl-item:hover{background:rgba(150,120,105,.09);border-color:rgba(255,255,255,.58);box-shadow:inset 0 1px 0 rgba(255,255,255,.55)}',
      '.bili3x-hl-site{font-size:9.5px;line-height:1.2;color:#8D7365}',
      '.bili3x-hl-title{font-size:11.5px;line-height:1.35;color:#3B2F29;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.bili3x-hl-empty{padding:24px 12px;text-align:center;color:#9B887B;font-size:11.5px}',
      '.bili3x-hl-row{display:flex;align-items:center;gap:4px;border-radius:10px}',
      '.bili3x-hl-row:hover{background:rgba(150,120,105,.09)}',
      '.bili3x-hl-item{flex:1;min-width:0;width:auto}',
      '.bili3x-hl-row:hover .bili3x-hl-item{background:transparent;border-color:transparent;box-shadow:none}',
      '.bili3x-hl-del{flex:none;height:24px;padding:0 5px;border:1px solid transparent;border-radius:7px;',
      'background:transparent;color:#8B6A5A;font:600 10px/1 inherit;cursor:pointer;opacity:.9;transition:all .16s}',
      '.bili3x-hl-del:hover{opacity:1;color:#C94F4F;border-color:rgba(201,79,79,.22);background:rgba(201,79,79,.08)}',
      '.bili3x-hl-foot{flex:none;display:flex;gap:6px;padding:8px 9px 9px;border-top:1px solid rgba(90,65,50,.08)}',
      '.bili3x-hl-foot button{flex:1;height:30px;border:1px solid rgba(255,255,255,.6);border-radius:10px;',
      'background:linear-gradient(145deg,rgba(255,255,255,.56),rgba(250,238,229,.58));color:#8D7365;',
      'font:600 11.5px/1 inherit;cursor:pointer;box-shadow:inset 0 1px 0 rgba(255,255,255,.65);transition:background .16s}',
      '.bili3x-hl-foot button[data-act="settings"]{flex:.68}',
      '.bili3x-hl-foot button:hover{background:linear-gradient(145deg,rgba(255,255,255,.76),rgba(243,229,219,.72))}',
      '.bili3x-hl-settings{display:none;flex-direction:column;gap:8px;padding:9px 10px 10px;overflow:auto;flex:1;min-height:0}',
      '.bili3x-hoverlist[data-view="settings"] .bili3x-hl-body,.bili3x-hoverlist[data-view="settings"] .bili3x-hl-foot{display:none}',
      '.bili3x-hoverlist[data-view="settings"] .bili3x-hl-settings{display:flex}',
      '.bili3x-hls-hd{display:flex;align-items:center;justify-content:space-between;gap:8px}',
      '.bili3x-hls-hd b{font-size:12px}',
      '.bili3x-hls-hd button{height:24px;padding:0 9px;border:1px solid rgba(188,158,140,.48);border-radius:8px;',
      'background:rgba(255,255,255,.5);color:#8D7365;font:600 10.5px/1 inherit;cursor:pointer}',
      '.bili3x-hls-label{font-size:10px;color:#9B887B;margin:2px 0 -2px}',
      '.bili3x-hls-seg{display:flex;gap:4px}',
      '.bili3x-hls-seg button{flex:1;height:27px;padding:0 4px;border:1px solid rgba(255,255,255,.66);border-radius:8px;',
      'background:rgba(255,255,255,.38);color:#7D6A5F;font:600 10.5px/1 inherit;cursor:pointer;transition:all .16s}',
      '.bili3x-hls-seg button[data-on="1"]{border-color:rgba(160,125,105,.62);background:rgba(255,255,255,.82);color:#5E4B41;',
      'box-shadow:0 1px 5px rgba(70,48,40,.08),inset 0 1px 0 rgba(255,255,255,.9)}',
      '.bili3x-hls-toggle{display:flex;align-items:flex-start;gap:8px;padding:6px 2px;cursor:pointer;border-top:1px solid rgba(90,65,50,.06)}',
      '.bili3x-hls-toggle input{margin:2px 0 0;accent-color:#9C7A66;flex:none}',
      '.bili3x-hls-toggle b{display:block;font-size:11px;color:#4E3E35}',
      '.bili3x-hls-toggle em{display:block;margin-top:1px;font-style:normal;font-size:9.5px;line-height:1.45;color:#9B887B}'
    ].join('');

    var style = document.createElement('style');
    style.id = 'bili3x-style';
    style.textContent = css;
    (document.head || document.documentElement).appendChild(style);
  }

  function collectModeLabel() {
    if (collectInfo.mode === 'current') return '只收当前网页';
    if (collectInfo.mode === 'others') return '保留当前、收其他';
    return '全部收纳';
  }

  /* ---------------- 4.8 悬浮球悬停收纳列表 ----------------
     鼠标停在胶囊上 1 秒，弹出长条列表；点任意一条直接开网页。 */
  var hoverList = null;
  var hoverTimer = 0;
  var hoverHideTimer = 0;
  var hoverShown = false;
  var hoverGuardUntil = 0;

  function hostOf(url) {
    try { return new URL(url).hostname.replace(/^www\./, ''); } catch (e) { return ''; }
  }

  function hideHoverList() {
    clearTimeout(hoverTimer);
    hoverTimer = 0;
    clearTimeout(hoverHideTimer);
    hoverHideTimer = 0;
    hoverShown = false;
    if (hoverList) {
      hoverList.setAttribute('data-show', '0');
      hoverList.style.display = 'none';
    }
    armBadgeIdle();
  }

  function scheduleHideHover() {
    clearTimeout(hoverHideTimer);
    if (Date.now() < hoverGuardUntil) {
      hoverHideTimer = setTimeout(hideHoverList, Math.max(50, hoverGuardUntil - Date.now()));
      return;
    }
    hoverHideTimer = setTimeout(hideHoverList, 180);
  }

  function positionHoverList() {
    if (!hoverList || !badge) return;
    var w = Math.min(300, window.innerWidth - 16);
    hoverList.style.width = w + 'px';
    var r = badge.getBoundingClientRect();
    var left = Math.min(Math.max(8, r.right - w), window.innerWidth - w - 8);
    hoverList.style.left = left + 'px';
    var maxH = Math.min(460, Math.max(160, window.innerHeight * 0.62));
    hoverList.style.maxHeight = maxH + 'px';
    var h = hoverList.offsetHeight || 0;
    var gap = 8;
    var top = r.top - gap - h;
    if (top < 8) top = Math.min(window.innerHeight - h - 8, r.bottom + gap);
    hoverList.style.top = Math.max(8, top) + 'px';
  }

  function renderHoverSettings() {
    if (!hoverList) return;
    var seg = hoverList.querySelectorAll('[data-mode]');
    Array.prototype.forEach.call(seg, function (b) {
      b.setAttribute('data-on', b.getAttribute('data-mode') === collectPrefs.mode ? '1' : '0');
    });
    var dedupe = hoverList.querySelector('[data-pref="dedupe"]');
    if (dedupe) dedupe.checked = collectPrefs.dedupe !== false;
    var removeOpen = hoverList.querySelector('[data-pref="removeOnOpen"]');
    if (removeOpen) removeOpen.checked = collectPrefs.removeOnOpen === true;
    var auto = hoverList.querySelector('[data-pref="autoOpen"]');
    if (auto) auto.checked = collectPrefs.autoOpen === true;
  }

  function saveCollectPrefs(patch) {
    collectPrefs = Object.assign({}, collectPrefs, patch);
    if (patch && patch.mode) collectInfo.mode = patch.mode;
    renderHoverSettings();
    try {
      document.dispatchEvent(new CustomEvent('bili3x:collectprefs', { detail: JSON.stringify(patch || {}) }));
    } catch (e) { /* 忽略 */ }
  }

  function deleteHoverTab(groupId, tabId) {
    try {
      document.dispatchEvent(new CustomEvent('bili3x:collectdelete', {
        detail: JSON.stringify({ groupId: groupId, tabId: tabId })
      }));
    } catch (e) { /* 忽略 */ }
  }

  function renderHoverList() {
    if (!hoverList) return;
    var body = hoverList.querySelector('.bili3x-hl-body');
    var countEl = hoverList.querySelector('.bili3x-hl-head span');
    if (!body) return;
    body.textContent = '';
    var total = 0;
    (collectGroups || []).forEach(function (g) {
      var tabs = (g && g.tabs) || [];
      if (!tabs.length) return;
      var gt = document.createElement('div');
      gt.className = 'bili3x-hl-gtitle';
      gt.textContent = g.title || '';
      body.appendChild(gt);
      tabs.forEach(function (t) {
        var url = (t && t.url) || '';
        if (!/^https?:\/\//i.test(url)) return;
        var row = document.createElement('div');
        row.className = 'bili3x-hl-row';

        var item = document.createElement('button');
        item.type = 'button';
        item.className = 'bili3x-hl-item';
        item.setAttribute('data-url', url);
        if (g.id && t.id) {
          item.setAttribute('data-gid', g.id);
          item.setAttribute('data-tid', t.id);
        }
        var site = document.createElement('span');
        site.className = 'bili3x-hl-site';
        site.textContent = hostOf(url) || '网页';
        var title = document.createElement('span');
        title.className = 'bili3x-hl-title';
        title.textContent = (t && t.title) || url;
        item.appendChild(site);
        item.appendChild(title);

        var del = document.createElement('button');
        del.type = 'button';
        del.className = 'bili3x-hl-del';
        del.title = '从收纳夹移除';
        del.setAttribute('aria-label', '从收纳夹移除');
        del.textContent = '移除';
        if (g.id && t.id) {
          del.setAttribute('data-del-gid', g.id);
          del.setAttribute('data-del-tid', t.id);
        }

        row.appendChild(item);
        row.appendChild(del);
        body.appendChild(row);
        total++;
      });
    });
    if (!total) {
      var empty = document.createElement('div');
      empty.className = 'bili3x-hl-empty';
      empty.textContent = '收纳夹还是空的，双击悬浮球收一批网页';
      body.appendChild(empty);
    }
    if (countEl) countEl.textContent = total + ' 个页面';
  }

  function showHoverList() {
    hoverTimer = 0;
    if (!badge || badgeDragging || badge.style.display === 'none') return;
    if (panel && panel.getAttribute('data-open') === '1') return;
    if (!hoverList) buildHoverList();
    hoverList.setAttribute('data-view', 'list');
    renderHoverList();
    renderHoverSettings();
    var host = document.fullscreenElement || document.documentElement;
    if (host && hoverList.parentNode !== host) host.appendChild(hoverList);
    hoverList.style.display = 'flex';
    hoverList.setAttribute('data-show', '0');
    hoverShown = true;
    stopBadgeIdle();
    positionHoverList();
    requestAnimationFrame(function () {
      if (!hoverList) return;
      hoverList.setAttribute('data-show', '1');
      positionHoverList();
    });
  }

  function buildHoverList() {
    if (hoverList) return;
    hoverList = document.createElement('div');
    hoverList.className = 'bili3x-hoverlist';
    hoverList.setAttribute('data-view', 'list');
    hoverList.innerHTML = '<div class="bili3x-hl-head"><b>网页收纳</b><span>0 个页面</span></div>' +
      '<div class="bili3x-hl-body"></div>' +
      '<div class="bili3x-hl-settings">' +
        '<div class="bili3x-hls-hd"><b>收纳设置</b><button type="button" data-act="back">完成</button></div>' +
        '<div class="bili3x-hls-label">收纳方式</div>' +
        '<div class="bili3x-hls-seg">' +
          '<button type="button" data-mode="all">全部</button>' +
          '<button type="button" data-mode="current">仅当前</button>' +
          '<button type="button" data-mode="others">保留当前</button>' +
        '</div>' +
        '<label class="bili3x-hls-toggle"><input type="checkbox" data-pref="dedupe">' +
          '<span><b>相同网页只留一个</b><em>重复标签自动去重，不再重复收纳</em></span></label>' +
        '<label class="bili3x-hls-toggle"><input type="checkbox" data-pref="removeOnOpen">' +
          '<span><b>打开后从收纳夹移除</b><em>点开网页或恢复一组后，自动移出收纳夹</em></span></label>' +
        '<label class="bili3x-hls-toggle"><input type="checkbox" data-pref="autoOpen">' +
          '<span><b>启动时固定收纳夹</b><em>打开浏览器后自动固定收纳夹标签</em></span></label>' +
      '</div>' +
      '<div class="bili3x-hl-foot">' +
        '<button type="button" data-act="settings">设置</button>' +
        '<button type="button" data-act="open">打开收纳夹</button>' +
      '</div>';
    hoverList.addEventListener('mouseenter', function () {
      clearTimeout(hoverHideTimer);
      hoverHideTimer = 0;
    });
    hoverList.addEventListener('mouseleave', scheduleHideHover);
    hoverList.addEventListener('click', function (ev) {
      var del = ev.target && ev.target.closest ? ev.target.closest('[data-del-gid]') : null;
      if (del) {
        ev.preventDefault();
        ev.stopPropagation();
        deleteHoverTab(del.getAttribute('data-del-gid'), del.getAttribute('data-del-tid'));
        return;
      }
      var mode = ev.target && ev.target.closest ? ev.target.closest('[data-mode]') : null;
      if (mode) {
        ev.preventDefault();
        saveCollectPrefs({ mode: mode.getAttribute('data-mode') });
        return;
      }
      var act = ev.target && ev.target.closest ? ev.target.closest('[data-act]') : null;
      var actName = act && act.getAttribute('data-act');
      if (actName === 'settings') {
        hoverGuardUntil = Date.now() + 700;
        hoverList.setAttribute('data-view', 'settings');
        renderHoverSettings();
        positionHoverList();
        return;
      }
      if (actName === 'back') {
        hoverGuardUntil = Date.now() + 700;
        hoverList.setAttribute('data-view', 'list');
        positionHoverList();
        return;
      }
      if (actName === 'open') {
        hideHoverList();
        try { document.dispatchEvent(new CustomEvent('bili3x:opencollector')); } catch (e) { /* 忽略 */ }
        return;
      }
      var item = ev.target && ev.target.closest ? ev.target.closest('[data-url]') : null;
      if (item) {
        var url = item.getAttribute('data-url') || '';
        if (/^https?:\/\//i.test(url)) {
          try {
            document.dispatchEvent(new CustomEvent('bili3x:openurl', {
              detail: JSON.stringify({
                url: url,
                groupId: item.getAttribute('data-gid') || '',
                tabId: item.getAttribute('data-tid') || ''
              })
            }));
          } catch (e) { /* 忽略 */ }
        }
        hideHoverList();
      }
    });
    hoverList.addEventListener('change', function (ev) {
      var input = ev.target && ev.target.closest ? ev.target.closest('input[data-pref]') : null;
      if (!input) return;
      var key = input.getAttribute('data-pref');
      if (key === 'dedupe' || key === 'removeOnOpen' || key === 'autoOpen') {
        var patch = {};
        patch[key] = input.checked;
        saveCollectPrefs(patch);
      }
    });
    (document.fullscreenElement || document.documentElement).appendChild(hoverList);
  }

  window.addEventListener('scroll', function () {
    if (hoverShown) positionHoverList();
  }, { capture: true, passive: true });

  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape') hideHoverList();
  }, true);

  function buildBadge() {
    injectStyle();
    badge = document.createElement('div');
    badge.className = 'bili3x-badge';
    badge.setAttribute('data-on', '1');
    badge.title = '单击打开倍速面板 · 双击：' + collectModeLabel() + ' · 滚轮调速 · 拖动移位';

    var dot = document.createElement('span');
    dot.className = 'bili3x-dot';

    var num = document.createElement('span');
    num.className = 'bili3x-num';

    var x = document.createElement('span');
    x.className = 'bili3x-x';
    x.textContent = 'x';

    badge.appendChild(dot);
    badge.appendChild(num);
    badge.appendChild(x);

    var saved = null;
    try { saved = JSON.parse(localStorage.getItem('bili3x-badge') || 'null'); } catch (e) { saved = null; }
    if (saved && typeof saved.x === 'number' && typeof saved.y === 'number') {
      badge.style.left = saved.x + 'px';
      badge.style.top = saved.y + 'px';
      badge.style.right = 'auto';
      badge.style.bottom = 'auto';
    }

    badge.addEventListener('mouseenter', function () {
      if (badgeDragging) return;
      clearTimeout(hoverTimer);
      hoverTimer = setTimeout(showHoverList, 1000);
    });
    badge.addEventListener('mouseleave', scheduleHideHover);

    bindBadge();
    (document.fullscreenElement || document.documentElement).appendChild(badge);
    renderBadge();
  }

  function bindBadge() {
    var dragging = false;
    var moved = false;
    var startX = 0;
    var startY = 0;
    var originX = 0;
    var originY = 0;

    badge.addEventListener('pointerdown', function (ev) {
      if (ev.button !== 0) return;
      hideHoverList();
      dragging = true;
      badgeDragging = true;
      moved = false;
      startX = ev.clientX;
      startY = ev.clientY;
      var rect = badge.getBoundingClientRect();
      originX = rect.left;
      originY = rect.top;
      try { badge.setPointerCapture(ev.pointerId); } catch (e) { /* 合成事件/环境不支持时忽略 */ }
      ev.preventDefault();
    });

    badge.addEventListener('pointermove', function (ev) {
      if (!dragging) return;
      var dx = ev.clientX - startX;
      var dy = ev.clientY - startY;
      if (!moved && Math.abs(dx) + Math.abs(dy) < 4) return;
      moved = true;
      var x = Math.max(0, Math.min(window.innerWidth - 60, originX + dx));
      var y = Math.max(0, Math.min(window.innerHeight - 36, originY + dy));
      badge.style.left = x + 'px';
      badge.style.top = y + 'px';
      badge.style.right = 'auto';
      badge.style.bottom = 'auto';
    });

    badge.addEventListener('pointerup', function (ev) {
      if (!dragging) return;
      dragging = false;
      badgeDragging = false;
      armBadgeIdle();
      try { badge.releasePointerCapture(ev.pointerId); } catch (e) { /* 忽略 */ }
      if (moved) {
        var rect = badge.getBoundingClientRect();
        try {
          localStorage.setItem('bili3x-badge', JSON.stringify({ x: Math.round(rect.left), y: Math.round(rect.top) }));
        } catch (e) { /* 忽略 */ }
      } else {
        togglePanel();
      }
    });

    badge.addEventListener('dblclick', function (ev) {
      ev.preventDefault();
      ev.stopPropagation();
      /* Alt+双击：复位倍速；双击：把当前窗口收进收纳夹 */
      if (ev.altKey) { setRate(DEF); toast('已复位到 ' + fmt(DEF) + '×'); return; }
      toast('正在收纳当前窗口…');
      try {
        document.dispatchEvent(new CustomEvent('bili3x:collect'));
      } catch (e) {
        toast('收纳失败：' + ((e && e.message) || e));
      }
    });

    badge.addEventListener('wheel', function (ev) {
      ev.preventDefault();
      ev.stopPropagation();
      var step = ev.shiftKey ? 0.05 : 0.25;
      var dir = ev.deltaY > 0 ? -1 : 1;
      setRate(config.rate + dir * step);
    }, { passive: false });

    badge.addEventListener('click', function (ev) {
      ev.stopPropagation();
    });
  }

  /* ---- 调节面板 ---- */

  function buildPanel() {
    injectStyle();
    panel = document.createElement('div');
    panel.className = 'bili3x-panel';
    panel.setAttribute('data-open', '0');
    panel.innerHTML = [
      '<div class="bili3x-pnl-head">',
      '<span class="bili3x-pnl-title"><span class="lg">n×</span>倍速调节</span>',
      '<span class="bili3x-pnl-tools">',
      '<button class="bili3x-sk-chip bili3x-ad-chip" data-k="adBlock" type="button" title="清除 B 站广告">广告</button>',
      '<button class="bili3x-power" data-on="1" type="button" title="总开关"><span class="k"></span></button>',
      '<button class="bili3x-close" type="button" title="关闭">×</button>',
      '</span></div>',
      '<div class="bili3x-pnl-body">',
      '<div class="bili3x-pnl-val"><span class="bili3x-pnl-num">3</span><span class="u">×</span></div>',
      '<input class="bili3x-pnl-slider" type="range" min="25" max="1600" step="5" value="300">',
      '<div class="bili3x-pnl-scale"><span>0.25×</span><span>4×</span><span>8×</span><span>16×</span></div>',
      '<div class="bili3x-pnl-presets">',
      '<button data-rate="1" type="button">1×</button>',
      '<button data-rate="1.5" type="button">1.5×</button>',
      '<button data-rate="2" type="button">2×</button>',
      '<button data-rate="2.5" type="button">2.5×</button>',
      '<button data-rate="3" type="button">3×</button>',
      '<button data-rate="4" type="button">4×</button>',
      '<button data-rate="8" type="button">8×</button>',
      '</div>',
      '<div class="bili3x-pnl-fine">',
      '<button data-act="minus" type="button" aria-label="减">−</button>',
      '<input class="bili3x-pnl-input" type="number" min="0.25" max="16" step="0.05" value="3">',
      '<button data-act="plus" type="button" aria-label="加">+</button>',
      '</div>',
      '<div class="bili3x-pnl-sep"></div>',
      '<div class="bili3x-pnl-skips">',
      '<div class="bili3x-sk-row">',
      '<button class="bili3x-sk-chip" data-k="introSkip" type="button">片头</button>',
      '<button class="bili3x-sk-btn" data-act="introDown" type="button" aria-label="片头减">−</button>',
      '<input class="bili3x-sk-num" data-k="introSec" type="number" min="0" max="600" step="1" value="15">',
      '<span class="bili3x-sk-unit">秒</span>',
      '<button class="bili3x-sk-btn" data-act="introUp" type="button" aria-label="片头加">+</button>',
      '</div>',
      '<div class="bili3x-sk-row">',
      '<button class="bili3x-sk-chip" data-k="outroSkip" type="button">片尾</button>',
      '<button class="bili3x-sk-btn" data-act="outroDown" type="button" aria-label="片尾减">−</button>',
      '<input class="bili3x-sk-num" data-k="outroSec" type="number" min="0" max="600" step="1" value="20">',
      '<span class="bili3x-sk-unit">秒</span>',
      '<button class="bili3x-sk-btn" data-act="outroUp" type="button" aria-label="片尾加">+</button>',
      '</div>',
      '<label class="bili3x-sk-chain"><input type="checkbox" data-k="chainOnly"><span>只在连播时跳片头</span></label>',
      '</div>',
      '<div class="bili3x-shot-row">',
      '<button type="button" data-shot="region">区域截图</button>',
      '<button type="button" data-shot="full">整页长截图</button>',
      '</div>',
      '<p class="bili3x-shot-tip">Alt+Shift+S 区域 · Alt+Shift+F 整页</p>',
      '</div>',
      '<p class="bili3x-pnl-hint">v3.12.1 · <span class="bili3x-ad-note">已清 0 处广告</span> · 面板 2 秒虚化 / 3 秒收起</p>'
    ].join('');

    wirePanel();
    (document.fullscreenElement || document.documentElement).appendChild(panel);
    renderPanel();
  }

  function wirePanel() {
    var q = function (s) { return panel.querySelector(s); };

    q('.bili3x-close').addEventListener('click', function (ev) {
      ev.stopPropagation();
      closePanel();
    });

    q('.bili3x-power').addEventListener('click', function (ev) {
      ev.stopPropagation();
      toggle();
    });

    var slider = q('.bili3x-pnl-slider');
    slider.addEventListener('pointerdown', function () { sliderDragging = true; });
    slider.addEventListener('input', function () {
      setRate(Number(slider.value) / 100, true, true);
    });
    slider.addEventListener('change', function () {
      setRate(Number(slider.value) / 100);
    });

    q('.bili3x-pnl-presets').addEventListener('click', function (ev) {
      var btn = ev.target.closest('button');
      if (!btn) return;
      ev.stopPropagation();
      setRate(Number(btn.getAttribute('data-rate')));
    });

    var num = q('.bili3x-pnl-input');
    num.addEventListener('change', function () {
      var v = num.value;
      num.blur();
      setRate(v);
    });
    num.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter') {
        var v = num.value;
        num.blur();
        setRate(v);
      }
      ev.stopPropagation();
    });

    q('[data-act="minus"]').addEventListener('click', function (ev) {
      ev.stopPropagation();
      setRate(config.rate - 0.25);
    });
    q('[data-act="plus"]').addEventListener('click', function (ev) {
      ev.stopPropagation();
      setRate(config.rate + 0.25);
    });

    /* ---- 跳片头 / 片尾 ---- */

    function setSec(key, value, def) {
      config[key] = clampSec(value, def);
      renderPanel();
      push();
    }

    function bindChip(key, onText, offText) {
      var chip = q('[data-k="' + key + '"]');
      if (!chip) return;
      chip.addEventListener('click', function (ev) {
        ev.stopPropagation();
        config[key] = !config[key];
        renderPanel();
        push();
        toast(config[key] ? onText : offText);
      });
    }

    bindChip('introSkip', '片头跳过已开', '片头跳过已关');
    bindChip('outroSkip', '片尾跳过已开', '片尾跳过已关');
    bindChip('adBlock', '清除广告已开', '广告已恢复显示');

    var introNum = q('[data-k="introSec"]');
    introNum.addEventListener('change', function () { setSec('introSec', introNum.value, 15); });

    var outroNum = q('[data-k="outroSec"]');
    outroNum.addEventListener('change', function () { setSec('outroSec', outroNum.value, 20); });

    q('[data-act="introDown"]').addEventListener('click', function (ev) {
      ev.stopPropagation();
      setSec('introSec', config.introSec - 5, 15);
    });
    q('[data-act="introUp"]').addEventListener('click', function (ev) {
      ev.stopPropagation();
      setSec('introSec', config.introSec + 5, 15);
    });
    q('[data-act="outroDown"]').addEventListener('click', function (ev) {
      ev.stopPropagation();
      setSec('outroSec', config.outroSec - 5, 20);
    });
    q('[data-act="outroUp"]').addEventListener('click', function (ev) {
      ev.stopPropagation();
      setSec('outroSec', config.outroSec + 5, 20);
    });

    var chain = q('[data-k="chainOnly"]');
    chain.addEventListener('change', function (ev) {
      ev.stopPropagation();
      config.chainOnly = !!chain.checked;
      push();
      toast(config.chainOnly ? '只在连播时跳片头：单独打开的视频不跳' : '每个视频都会跳片头');
    });

    var shotRow = q('.bili3x-shot-row');
    var shotTip = q('.bili3x-shot-tip');
    if (shotRow) shotRow.addEventListener('click', function (ev) {
      var btn = ev.target.closest('button[data-shot]');
      if (!btn) return;
      ev.stopPropagation();
      requestShot(btn.getAttribute('data-shot'));
    });

    /* 面板内交互不要冒泡到站点播放器（避免误触暂停/隐藏控件） */
    panel.addEventListener('keydown', function (ev) { ev.stopPropagation(); }, true);
    panel.addEventListener('click', function (ev) { ev.stopPropagation(); });
    panel.addEventListener('dblclick', function (ev) { ev.stopPropagation(); });
    panel.addEventListener('wheel', function (ev) { ev.stopPropagation(); }, { passive: true });
  }

  function positionPanel() {
    if (!badge || !panel) return;
    var r = badge.getBoundingClientRect();
    var pw = panel.offsetWidth || 262;
    var ph = panel.offsetHeight || 250;
    var left = r.left + r.width / 2 - pw / 2;
    left = Math.max(8, Math.min(left, window.innerWidth - pw - 8));
    var top = r.top - ph - 10;
    if (top < 8) top = r.bottom + 10;
    top = Math.max(8, Math.min(top, window.innerHeight - ph - 8));
    panel.style.left = left + 'px';
    panel.style.top = top + 'px';
    panel.style.right = 'auto';
    panel.style.bottom = 'auto';
  }

  function openPanel() {
    if (!panel) return;
    hideHoverList();
    panel.removeAttribute('data-idle');
    panel.setAttribute('data-open', '1');
    positionPanel();
    renderPanel();
    armIdle();
    wakeBadge();
  }

  function closePanel() {
    stopIdle();
    if (panel) {
      panel.removeAttribute('data-idle');
      panel.setAttribute('data-open', '0');
    }
    armBadgeIdle();
  }

  function stopIdle() {
    if (fadeTimer) { clearTimeout(fadeTimer); fadeTimer = 0; }
    if (hideTimer) { clearTimeout(hideTimer); hideTimer = 0; }
  }

  /* 第一阶段：静止 1 秒 → 挂 data-idle，CSS 开始慢慢糊掉 */
  function armIdle() {
    stopIdle();
    if (!panel || panel.getAttribute('data-open') !== '1') return;
    fadeTimer = setTimeout(startFade, PANEL_FADE_MS);
  }

  function startFade() {
    fadeTimer = 0;
    if (!panel || panel.getAttribute('data-open') !== '1') return;
    if (sliderDragging) { armIdle(); return; }   /* 手还在滑块上：松手后再计时 */
    panel.setAttribute('data-idle', '1');
    hideTimer = setTimeout(finishHide, PANEL_GONE_MS - PANEL_FADE_MS);
  }

  /* 第二阶段：到 2 秒，动画刚好走完，正式收起并清掉标记 */
  function finishHide() {
    hideTimer = 0;
    if (!panel) return;
    closePanel();
  }

  function noteActivity() {
    if (!panel || panel.getAttribute('data-open') !== '1') return;
    if (panel.getAttribute('data-idle') === '1') panel.removeAttribute('data-idle');  /* 虚化途中回来 */
    armIdle();
  }

  /* 鼠标一动就把倒计时清零：静止 2 秒才收起，读的时候晃一下鼠标就还在 */
  ['pointermove', 'pointerdown', 'wheel', 'keydown'].forEach(function (ev) {
    window.addEventListener(ev, noteActivity, { capture: true, passive: true });
  });

  /* ---------------- 4.5 悬浮球闲置隐藏 ----------------
     「有动静才在」：静止 2 秒淡出，同时让出点击；鼠标一动立刻回来。
     默认**只全屏时生效** —— 普通页面里悬浮球常显，不然容易以为扩展没生效；
     想普通页面也淡出，把设置里的「只在全屏淡出」关掉。 */
  var BADGE_IDLE_MS = 2000;
  var badgeIdleTimer = 0;
  var badgeDragging = false;
  var badgeWakeAt = 0;
  var badgeShown = false;

  function isFullscreen() {
    return !!(document.fullscreenElement || document.webkitFullscreenElement);
  }

  /* 上次在更大的窗口/全屏里拖过悬浮球，坐标可能落在当前视口外；
     每次挂载和窗口尺寸变化都夹回可视区域，否则会「只有全屏才看得到」。 */
  function clampBadgeToViewport() {
    if (!badge) return;
    if (!badge.style.left || badge.style.right !== 'auto') return;
    var r = badge.getBoundingClientRect();
    if (!r.width || !r.height) return;
    var maxX = Math.max(0, window.innerWidth - r.width - 4);
    var maxY = Math.max(0, window.innerHeight - r.height - 4);
    var x = Math.min(Math.max(0, r.left), maxX);
    var y = Math.min(Math.max(0, r.top), maxY);
    if (Math.abs(x - r.left) > 0.5 || Math.abs(y - r.top) > 0.5) {
      badge.style.left = x + 'px';
      badge.style.top = y + 'px';
      try {
        localStorage.setItem('bili3x-badge', JSON.stringify({ x: Math.round(x), y: Math.round(y) }));
      } catch (e) { /* 忽略 */ }
    }
  }

  window.addEventListener('resize', function () {
    clampBadgeToViewport();
    if (hoverShown) positionHoverList();
  }, { passive: true });

  function idleAllowed() {
    /* v3.9.3：鼠标静止 2 秒就淡出，所有页面一致；一动就回来 */
    return true;
  }

  function stopBadgeIdle() {
    if (badgeIdleTimer) { clearTimeout(badgeIdleTimer); badgeIdleTimer = 0; }
  }

  function sleepBadge() {
    badgeIdleTimer = 0;
    if (!badge || !idleAllowed()) return;
    if (badge.style.display === 'none') return;
    if (badgeDragging) return;
    if (hoverShown) return;
    if (panel && panel.getAttribute('data-open') === '1') return;
    badge.setAttribute('data-idle', '1');
  }

  function armBadgeIdle() {
    stopBadgeIdle();
    if (!badge) return;
    if (badge.style.display === 'none') { badge.removeAttribute('data-idle'); return; }
    if (!idleAllowed()) { badge.removeAttribute('data-idle'); return; }
    if (badgeDragging) return;
    if (hoverShown) return;
    if (panel && panel.getAttribute('data-open') === '1') return;
    badgeIdleTimer = setTimeout(sleepBadge, BADGE_IDLE_MS);
  }

  function wakeBadge() {
    if (!badge) return;
    if (badge.getAttribute('data-idle') === '1') badge.removeAttribute('data-idle');
    var now = Date.now();
    if (now - badgeWakeAt < 200) return;   /* 高频 mousemove 不必每次都重排定时器 */
    badgeWakeAt = now;
    armBadgeIdle();
  }

  ['pointermove', 'pointerdown', 'wheel', 'keydown', 'touchmove'].forEach(function (ev) {
    window.addEventListener(ev, wakeBadge, { capture: true, passive: true });
  });

  /* ---------------- 4.7 截图入口 ----------------
     主世界没有 chrome.*，把请求交给 bridge.js 转发给后台；后台再调 shot/ 模块。 */
  function requestShot(mode) {
    if (!IS_TOP) return;
    closePanel();
    try {
      document.dispatchEvent(new CustomEvent('bili3x:shot', { detail: JSON.stringify({ mode: mode === 'full' ? 'full' : 'region' }) }));
    } catch (e) { /* 忽略 */ }
    toast(mode === 'full' ? '正在准备整页长截图…' : '点可滚动区域长截图；没有就按住拖动框选，Esc 取消');
  }

  /* 双击悬浮球收纳：后台把当前窗口收进收纳夹（失败时给提示） */
  document.addEventListener('bili3x:collectres', function (ev) {
    var d = null;
    try { d = JSON.parse(ev.detail); } catch (e) { d = null; }
    if (!d) return;
    if (d.ok) {
      if (d.count) toast('已收纳 ' + d.count + ' 个页面' + (d.dupes ? '，跳过 ' + d.dupes + ' 个重复网页' : ''));
      else if (d.dupes) toast('这些网页都已在收纳夹里，没有重复收纳');
      else toast('已收纳');
    } else toast('收纳失败：' + (d.error || '未知原因'));
  });

  document.addEventListener('bili3x:shotres', function (ev) {
    var d = null;
    try { d = JSON.parse(ev.detail); } catch (e) { return; }
    if (d && d.ok === false) toast('截图没启动：' + (d.error || '未知原因'));
  });

  function togglePanel() {
    if (!panel) return;
    if (panel.getAttribute('data-open') === '1') closePanel();
    else openPanel();
  }

  function renderPanel() {
    if (!panel) return;
    panel.setAttribute('data-off', config.enabled ? '0' : '1');
    var pw = panel.querySelector('.bili3x-power');
    if (pw) pw.setAttribute('data-on', config.enabled ? '1' : '0');
    var n = panel.querySelector('.bili3x-pnl-num');
    if (n) n.textContent = fmt(config.rate);
    var s = panel.querySelector('.bili3x-pnl-slider');
    if (s && !sliderDragging) s.value = String(Math.round(config.rate * 100));
    var num = panel.querySelector('.bili3x-pnl-input');
    if (num && document.activeElement !== num) num.value = fmt(config.rate);
    var chips = panel.querySelectorAll('.bili3x-pnl-presets button');
    for (var i = 0; i < chips.length; i++) {
      var rv = Number(chips[i].getAttribute('data-rate'));
      chips[i].setAttribute('data-active', Math.abs(rv - config.rate) < 0.001 ? '1' : '0');
    }

    var introChip = panel.querySelector('[data-k="introSkip"]');
    if (introChip) introChip.setAttribute('data-on', config.introSkip ? '1' : '0');
    var outroChip = panel.querySelector('[data-k="outroSkip"]');
    if (outroChip) outroChip.setAttribute('data-on', config.outroSkip ? '1' : '0');

    var introNum = panel.querySelector('[data-k="introSec"]');
    if (introNum && document.activeElement !== introNum) introNum.value = String(config.introSec);
    var outroNum = panel.querySelector('[data-k="outroSec"]');
    if (outroNum && document.activeElement !== outroNum) outroNum.value = String(config.outroSec);

    var chain = panel.querySelector('[data-k="chainOnly"]');
    if (chain) chain.checked = !!config.chainOnly;

    var adChip = panel.querySelector('[data-k="adBlock"]');
    if (adChip) adChip.setAttribute('data-on', config.adBlock ? '1' : '0');
    try {
      var seen = Number(document.documentElement.getAttribute('data-b3x-ad-count'));
      if (isFinite(seen) && seen > adHits) adHits = seen;
    } catch (e) { /* 忽略 */ }
    var adNote = panel.querySelector('.bili3x-ad-note');
    if (adNote) adNote.textContent = config.adBlock ? ('已清 ' + adHits + ' 处广告') : '广告已关';

    var shotRow = panel.querySelector('.bili3x-shot-row');
    if (shotRow) shotRow.style.display = config.shotBtn ? '' : 'none';
    var shotTip = panel.querySelector('.bili3x-shot-tip');
    if (shotTip) shotTip.style.display = config.shotBtn ? '' : 'none';
  }

  /* 收纳夹计数 / 收纳方式（bridge 从 storage 推过来） */
  document.addEventListener('bili3x:collectinfo', function (ev) {
    try {
      var d = JSON.parse(ev.detail);
      if (!d) return;
      collectInfo = {
        count: Math.max(0, Number(d.count) || 0),
        mode: (d.mode === 'current' || d.mode === 'others') ? d.mode : 'all'
      };
      collectPrefs = {
        mode: collectInfo.mode,
        autoOpen: d.autoOpen === true,
        dedupe: d.dedupe !== false,
        removeOnOpen: d.removeOnOpen === true
      };
      collectGroups = Array.isArray(d.groups) ? d.groups : [];
      if (hoverShown) { renderHoverList(); renderHoverSettings(); positionHoverList(); }
    } catch (e) { /* 忽略 */ }
  });

  document.addEventListener('bili3x:collectdelres', function (ev) {
    try {
      var d = JSON.parse(ev.detail);
      if (d && d.ok === false) toast('移除失败：' + (d.error || '未知原因'));
    } catch (e) { /* 忽略 */ }
  });

  /* adblock.js 清一处就报一次（400ms 合并）；面板开着时数字跟着走 */
  document.addEventListener('bili3x:adstat', function (ev) {
    try {
      var d = JSON.parse(ev.detail);
      if (d && typeof d.n === 'number') adHits = d.n;
    } catch (e) { return; }
    renderPanel();
  });

  function renderBadge() {
    if (!badge) return;
    badge.setAttribute('data-on', config.enabled ? '1' : '0');
    badge.setAttribute('title', '大肥猪 v' + VERSION + ' · 暂停锁' + (config.pauseLock ? '开' : '关') + ' · 双击：' + collectModeLabel() + ' · 滚轮调速');
    var num = badge.querySelector('.bili3x-num');
    if (num) num.textContent = config.enabled ? fmt(config.rate) : '关';
    var x = badge.querySelector('.bili3x-x');
    if (x) x.style.display = config.enabled ? '' : 'none';
    /* 悬浮球不再依赖「页面里必须有视频」：普通网页/首页/搜索页也常显 */
    var show = config.showBadge && siteOn();
    badge.style.display = show ? '' : 'none';
    /* 只在「从无到有」时重新计时：renderBadge 会被轮询频繁调用，
       每次都 arm 的话闲置计时永远走不到点 */
    if (!show) {
      stopBadgeIdle();
      badge.removeAttribute('data-idle');
      hideHoverList();
    } else if (!badgeShown) {
      badge.removeAttribute('data-idle');
      wakeBadge();
    }
    badgeShown = show;
    if (panel) {
      panel.style.display = show ? '' : 'none';
      if (!show) { stopIdle(); panel.removeAttribute('data-idle'); panel.setAttribute('data-open', '0'); }
      renderPanel();
    }
  }

  function mountBadge() {
    if (!IS_TOP) return;
    if (!config.showBadge || !siteOn()) {
      if (badge) renderBadge();
      return;
    }
    if (!badge) {
      if (!document.documentElement) return;
      buildBadge();
      buildPanel();
    }
    /* 普通页面挂到 documentElement 而不是 body：B 站等站点会给 body/播放器
       造层叠上下文，挂 body 时 fixed 的悬浮球可能被播放器整块盖住，
       看起来就像「只有全屏（top layer）才看得到」。 */
    var host = document.fullscreenElement || document.documentElement;
    if (host) {
      if (badge.parentNode !== host) host.appendChild(badge);
      if (panel && panel.parentNode !== host) host.appendChild(panel);
      if (hoverList && hoverList.parentNode !== host) host.appendChild(hoverList);
      if (toastEl && toastEl.parentNode !== host) host.appendChild(toastEl);
    }
    renderBadge();
    clampBadgeToViewport();
  }

  /* 点击面板/悬浮球以外的地方 → 收起面板 */
  document.addEventListener('pointerdown', function (ev) {
    if (!panel || panel.getAttribute('data-open') !== '1') return;
    if (panel.contains(ev.target) || (badge && badge.contains(ev.target))) return;
    closePanel();
  }, true);

  window.addEventListener('pointerup', function () { sliderDragging = false; });

  /* 进入/退出全屏：把面板一起搬过去并重定位 */
  ['fullscreenchange', 'webkitfullscreenchange'].forEach(function (ev) {
    document.addEventListener(ev, function () {
      setTimeout(function () {
        mountBadge();
          if (panel && panel.getAttribute('data-open') === '1') positionPanel();
      }, 0);
    });
  });

  /* ---------------- 5. 提示条 ---------------- */

  function toast(text) {
    if (!IS_TOP) return;
    if (!toastEl) {
      toastEl = document.createElement('div');
      toastEl.className = 'bili3x-toast';
      (document.fullscreenElement || document.documentElement).appendChild(toastEl);
    }
    toastEl.textContent = text;
    toastEl.setAttribute('data-show', '1');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      if (toastEl) toastEl.setAttribute('data-show', '0');
    }, 1100);
  }

  /* ---------------- 6. 同步 B 站播放器上的倍速标签 ---------------- */

  function syncPlayerLabel() {
    if (!IS_BILI || !config.enabled) return;
    var label = fmt(config.rate) + 'x';
    var nodes = ['.bpx-player-ctrl-playbackrate-result', '.bpx-player-ctrl-playbackrate-menu .bpx-state'];
    for (var i = 0; i < nodes.length; i++) {
      var el = document.querySelector(nodes[i]);
      if (el && el.textContent !== label) el.textContent = label;
    }
  }

  /* ---------------- 7. 键盘快捷键（只在顶层页面） ---------------- */

  if (IS_TOP) {
    document.addEventListener('keydown', function (ev) {
      if (!ev.altKey || ev.ctrlKey || ev.metaKey) return;
      var code = ev.code || '';
      var key = ev.key || '';

      /* 截图和「只加速 B 站」无关：任何站点都能截 */
      if (ev.shiftKey && (code === 'KeyS' || key === 'S' || key === 's')) {
        requestShot('region');
        ev.preventDefault();
        return;
      }
      if (ev.shiftKey && (code === 'KeyF' || key === 'F' || key === 'f')) {
        requestShot('full');
        ev.preventDefault();
        return;
      }

      if (!siteOn()) return;

      if (code === 'Digit3' || key === '3') {
        toggle();
        ev.preventDefault();
      } else if (key === 'ArrowUp') {
        setRate(config.rate + 0.25);
        ev.preventDefault();
      } else if (key === 'ArrowDown') {
        setRate(config.rate - 0.25);
        ev.preventDefault();
      } else if (code === 'Digit0' || key === '0') {
        setRate(DEF);
        ev.preventDefault();
      }
    }, true);
  }

  /* ---------------- 8. 接收配置 ---------------- */

  document.addEventListener('bili3x:in', function (ev) {
    try {
      apply(JSON.parse(ev.detail));
    } catch (e) { /* 忽略 */ }
  });

  /* 子 frame 的 frame-rate.js 会来要配置：只回当前值，不往页面里塞别的东西 */
  window.addEventListener('message', function (ev) {
    var d = ev.data;
    if (!d || d.type !== 'BILI3X_CONFIG_REQ') return;
    try { ev.source.postMessage({ type: 'BILI3X_CONFIG', detail: JSON.stringify(config) }, '*'); } catch (e) { /* 忽略 */ }
  });

  /* 首帧 bridge 的收纳信息可能比 main 的监听更早，主动要一次 */
  if (IS_TOP) {
    try { document.dispatchEvent(new CustomEvent('bili3x:collectrefresh')); } catch (e) { /* 忽略 */ }
  }

  try {
    var raw = document.documentElement.getAttribute(ATTR);
    if (raw) apply(JSON.parse(raw));
  } catch (e) {
    /* 首帧还没拿到配置，等桥接推 */
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () {
      enforce();
      mountBadge();
    });
  } else {
    enforce();
    mountBadge();
  }
})();
