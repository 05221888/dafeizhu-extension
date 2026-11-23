/* 全站倍速 · 任意调速 —— 注入页面主世界（MAIN world）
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

  var VERSION = '3.3.1';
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

  var config = {
    enabled: true,
    rate: DEF,
    showBadge: true,
    preservePitch: true,
    introSkip: true,
    introSec: 15,
    outroSkip: true,
    outroSec: 20,
    chainOnly: false,
    pauseLock: true,
    allowHeadsetResume: false
  };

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
    console.info('[全站倍速] v' + VERSION + ' · 暂停锁 ' + (config.pauseLock ? 'on' : 'off') + ' · ' + (IS_BILI ? 'B站' : HOST));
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
      v.pause();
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
          if (config.enabled && isSpeedable(this)) {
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
    var s = JSON.stringify(config);
    try { document.dispatchEvent(new CustomEvent('bili3x:out', { detail: s })); } catch (e) { /* 忽略 */ }
  }

  function apply(next) {
    if (!next || typeof next !== 'object') return;
    if (typeof next.enabled === 'boolean') config.enabled = next.enabled;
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
  var toastTimer = 0;
  var sliderDragging = false;

  function injectStyle() {
    if (document.getElementById('bili3x-style')) return;
    var css = [
      '.bili3x-badge{position:fixed;right:16px;bottom:104px;z-index:2147483000;display:flex;align-items:center;gap:4px;',
      'height:30px;padding:0 11px;border-radius:15px;background:rgba(23,24,28,.82);color:#fff;',
      'font:600 13px/30px -apple-system,"PingFang SC","Microsoft YaHei",sans-serif;',
      'cursor:pointer;user-select:none;-webkit-user-select:none;backdrop-filter:blur(6px);',
      'box-shadow:0 4px 14px rgba(0,0,0,.28);transition:background .16s,opacity .16s;touch-action:none}',
      '.bili3x-badge:hover{background:rgba(23,24,28,.94)}',
      '.bili3x-dot{width:7px;height:7px;border-radius:50%;background:#fb7299;',
      'box-shadow:0 0 0 3px rgba(251,114,153,.22);flex:none;transition:background .16s}',
      '.bili3x-badge[data-on="0"] .bili3x-dot{background:#7d838d;box-shadow:none}',
      '.bili3x-num{font-variant-numeric:tabular-nums}',
      '.bili3x-x{font-size:11px;opacity:.72;margin-left:-3px}',
      '.bili3x-toast{position:fixed;left:50%;bottom:150px;transform:translateX(-50%);z-index:2147483002;',
      'padding:7px 15px;border-radius:8px;background:rgba(23,24,28,.86);color:#fff;',
      'font:600 13px/1.4 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif;',
      'pointer-events:none;opacity:0;transition:opacity .18s}',
      '.bili3x-toast[data-show="1"]{opacity:1}',
      /* ---- 调节面板 ---- */
      '.bili3x-panel{position:fixed;z-index:2147483001;width:262px;padding:12px 13px 11px;',
      'border-radius:14px;background:#fff;color:#1B1D22;',
      'box-shadow:0 12px 34px rgba(0,0,0,.34),0 2px 8px rgba(0,0,0,.18);',
      'font:400 13px/1.5 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif;',
      'opacity:0;visibility:hidden;pointer-events:none;transform:translateY(6px);',
      'transition:opacity .16s,transform .16s;user-select:none;-webkit-user-select:none}',
      '.bili3x-panel[data-open="1"]{opacity:1;visibility:visible;pointer-events:auto;transform:none}',
      '.bili3x-pnl-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px}',
      '.bili3x-pnl-title{display:flex;align-items:center;gap:7px;font-weight:700;font-size:13px}',
      '.bili3x-pnl-title .lg{width:24px;height:24px;border-radius:7px;',
      'background:linear-gradient(135deg,#FF8FAE,#E9557F);color:#fff;',
      'font:800 12px/24px "Segoe UI",sans-serif;text-align:center;letter-spacing:-.3px}',
      '.bili3x-pnl-tools{display:flex;align-items:center;gap:8px}',
      '.bili3x-power{position:relative;width:40px;height:22px;flex:none;padding:0;border:0;',
      'border-radius:11px;background:#D9DBDF;cursor:pointer;transition:background .18s}',
      '.bili3x-power[data-on="1"]{background:#E9557F}',
      '.bili3x-power .k{position:absolute;top:3px;left:3px;width:16px;height:16px;border-radius:50%;',
      'background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.18);transition:transform .18s}',
      '.bili3x-power[data-on="1"] .k{transform:translateX(18px)}',
      '.bili3x-close{width:22px;height:22px;padding:0;border:0;background:transparent;color:#86898F;',
      'font-size:19px;line-height:22px;cursor:pointer;border-radius:6px}',
      '.bili3x-close:hover{background:#F2F3F5;color:#1B1D22}',
      '.bili3x-pnl-val{text-align:center;font:800 34px/1 "Segoe UI",-apple-system,sans-serif;',
      'color:#E9557F;font-variant-numeric:tabular-nums;letter-spacing:-1px;margin:3px 0 2px}',
      '.bili3x-pnl-val .u{font-size:17px;margin-left:1px}',
      '.bili3x-pnl-slider{-webkit-appearance:none;width:100%;height:22px;margin:2px 0;background:transparent;cursor:pointer}',
      '.bili3x-pnl-slider::-webkit-slider-runnable-track{height:5px;border-radius:3px;background:#F1DCE3}',
      '.bili3x-pnl-slider::-webkit-slider-thumb{-webkit-appearance:none;width:17px;height:17px;margin-top:-6px;',
      'border:0;border-radius:50%;background:#E9557F;box-shadow:0 1px 4px rgba(233,85,127,.42)}',
      '.bili3x-pnl-scale{display:flex;justify-content:space-between;font-size:10px;color:#B4B7BC;margin-bottom:9px}',
      '.bili3x-pnl-presets{display:flex;gap:4px;margin-bottom:9px}',
      '.bili3x-pnl-presets button{flex:1;min-width:0;height:26px;padding:0;border:1px solid #ECEDEF;',
      'border-radius:7px;background:#fff;color:#55585E;font:600 11px/1 inherit;cursor:pointer;transition:all .14s}',
      '.bili3x-pnl-presets button:hover{border-color:#F6C6D5;color:#E9557F}',
      '.bili3x-pnl-presets button[data-active="1"]{border-color:#E9557F;background:#FDEEF3;color:#E9557F}',
      '.bili3x-pnl-fine{display:flex;align-items:center;gap:7px}',
      '.bili3x-pnl-fine button{width:30px;height:28px;padding:0;border:1px solid #ECEDEF;border-radius:8px;',
      'background:#fff;color:#55585E;font:600 15px/1 inherit;cursor:pointer}',
      '.bili3x-pnl-fine button:hover{border-color:#F6C6D5;color:#E9557F}',
      '.bili3x-pnl-input{flex:1;min-width:0;height:28px;padding:0 8px;border:1px solid #ECEDEF;',
      'border-radius:8px;background:#fff;color:#1B1D22;font:600 13px/1 inherit;text-align:center;',
      'outline:none;font-variant-numeric:tabular-nums}',
      '.bili3x-pnl-input:focus{border-color:#F3B7CA}',
      '.bili3x-pnl-sep{height:1px;background:#F0F1F3;margin:10px 0 9px}',
      '.bili3x-pnl-skips{display:flex;flex-direction:column;gap:7px}',
      '.bili3x-sk-row{display:flex;align-items:center;gap:6px}',
      '.bili3x-sk-chip{height:24px;padding:0 9px;border:1px solid #ECEDEF;border-radius:12px;background:#fff;',
      'color:#86898F;font:600 11px/1 inherit;cursor:pointer;transition:all .14s;white-space:nowrap;flex:none}',
      '.bili3x-sk-chip[data-on="1"]{border-color:#E9557F;background:#FDEEF3;color:#E9557F}',
      '.bili3x-sk-num{width:44px;height:24px;padding:0 4px;border:1px solid #ECEDEF;border-radius:7px;',
      'background:#fff;color:#1B1D22;font:600 12px/1 inherit;text-align:center;outline:none;font-variant-numeric:tabular-nums}',
      '.bili3x-sk-num:focus{border-color:#F3B7CA}',
      '.bili3x-sk-btn{width:22px;height:22px;flex:none;padding:0;border:1px solid #ECEDEF;border-radius:6px;background:#fff;',
      'color:#55585E;font:600 13px/1 inherit;cursor:pointer}',
      '.bili3x-sk-btn:hover{border-color:#F6C6D5;color:#E9557F}',
      '.bili3x-sk-unit{font-size:10px;color:#9A9DA3}',
      '.bili3x-sk-chain{display:flex;align-items:center;gap:6px;font-size:11px;color:#6E7178;cursor:pointer}',
      '.bili3x-sk-chain input{width:13px;height:13px;margin:0;accent-color:#E9557F;cursor:pointer}',
      '.bili3x-pnl-hint{margin:9px 0 0;font-size:10px;color:#9A9DA3;text-align:center}',
      '.bili3x-panel[data-off="1"] .bili3x-pnl-body{opacity:.5;pointer-events:none}'
    ].join('');

    var style = document.createElement('style');
    style.id = 'bili3x-style';
    style.textContent = css;
    (document.head || document.documentElement).appendChild(style);
  }

  function buildBadge() {
    injectStyle();
    badge = document.createElement('div');
    badge.className = 'bili3x-badge';
    badge.setAttribute('data-on', '1');
    badge.title = '单击打开倍速面板 · 滚轮调速 · 拖动移位 · 双击复位';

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

    bindBadge();
    (document.fullscreenElement || document.body || document.documentElement).appendChild(badge);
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
      dragging = true;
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
      setRate(DEF);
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
      '</div>',
      '<p class="bili3x-pnl-hint">v3.0 · 任意网站视频 · 滚轮调速</p>'
    ].join('');

    wirePanel();
    (document.fullscreenElement || document.body || document.documentElement).appendChild(panel);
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
    panel.setAttribute('data-open', '1');
    positionPanel();
    renderPanel();
  }

  function closePanel() {
    if (panel) panel.setAttribute('data-open', '0');
  }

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
  }

  function renderBadge() {
    if (!badge) return;
    badge.setAttribute('data-on', config.enabled ? '1' : '0');
    badge.setAttribute('title', '全站倍速 v' + VERSION + ' · 暂停锁' + (config.pauseLock ? '开' : '关'));
    var num = badge.querySelector('.bili3x-num');
    if (num) num.textContent = config.enabled ? fmt(config.rate) : '关';
    var x = badge.querySelector('.bili3x-x');
    if (x) x.style.display = config.enabled ? '' : 'none';
    var show = config.showBadge && hasMainVideo;
    badge.style.display = show ? '' : 'none';
    if (panel) {
      panel.style.display = show ? '' : 'none';
      if (!show) panel.setAttribute('data-open', '0');
      renderPanel();
    }
  }

  function mountBadge() {
    if (!IS_TOP) return;
    if (!hasMainVideo) {
      renderBadge();
      return;
    }
    if (!badge) {
      if (!document.body && !document.documentElement) return;
      buildBadge();
      buildPanel();
      return;
    }
    var host = document.fullscreenElement || document.body;
    if (host) {
      if (badge.parentNode !== host) host.appendChild(badge);
      if (panel && panel.parentNode !== host) host.appendChild(panel);
      if (toastEl && toastEl.parentNode !== host) host.appendChild(toastEl);
    }
    renderBadge();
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
      (document.fullscreenElement || document.body || document.documentElement).appendChild(toastEl);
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
