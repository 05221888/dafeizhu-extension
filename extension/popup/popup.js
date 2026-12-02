(function () {
  'use strict';

  var KEY = 'bili3xConfig';
  var UI_KEY = 'bili3xUi';
  var DEFAULTS = {
    enabled: true, allSites: true, rate: 3, showBadge: true, preservePitch: true,
    introSkip: true, introSec: 15, outroSkip: true, outroSec: 20, chainOnly: false, pauseLock: true, allowHeadsetResume: false,
    pauseFade: true, pauseFadeSec: 1,
    adBlock: true, adBlockFeed: true, adBlockPlayer: true, adBlockExtra: [], badgeIdleHide: true,
    idleOnlyFullscreen: true, shotBtn: true
  };
  var MIN = 0.25;
  var MAX = 16;

  var state = {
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
    shotBtn: true,
    foldOpen: false
  };

  var COLLECT_PREFS_KEY = 'bili3xCollectPrefs';
  var COLLECT_MODES = {
    all: { title: '收纳全部网页', sub: '当前窗口的标签页收进收纳夹' },
    current: { title: '收纳当前网页', sub: '只收当前标签页，再打开收纳夹' },
    others: { title: '收纳其他网页', sub: '保留当前网页，收走其余标签' }
  };
  var collectMode = 'all';

  /* 截图设置沿用旧「长截图」插件的键名，方便两边设置互通 */
  var SHOT_KEY = 'ascSettings';
  var shot = {
    overlap: 16, delay: 120, format: 'png', saveAs: false,
    editorOn: true, copyClip: false, rangeMode: 'all', fromY: '', toY: ''
  };

  var el = {
    power: document.getElementById('power'),
    val: document.getElementById('val'),
    slider: document.getElementById('slider'),
    presets: document.getElementById('presets'),
    num: document.getElementById('num'),
    minus: document.getElementById('minus'),
    plus: document.getElementById('plus'),
    allSites: document.getElementById('allSites'),
    badge: document.getElementById('badge'),
    pitch: document.getElementById('pitch'),
    introOn: document.getElementById('introOn'),
    introSec: document.getElementById('introSec'),
    introStep: document.getElementById('introStep'),
    introMinus: document.getElementById('introMinus'),
    introPlus: document.getElementById('introPlus'),
    outroOn: document.getElementById('outroOn'),
    outroSec: document.getElementById('outroSec'),
    outroStep: document.getElementById('outroStep'),
    outroMinus: document.getElementById('outroMinus'),
    outroPlus: document.getElementById('outroPlus'),
    chainOnly: document.getElementById('chainOnly'),
    pauseLock: document.getElementById('pauseLock'),
    allowHeadsetResume: document.getElementById('allowHeadsetResume'),
    pauseFade: document.getElementById('pauseFade'),
    fadeSec: document.getElementById('fadeSec'),
    fadeStep: document.getElementById('fadeStep'),
    fadeMinus: document.getElementById('fadeMinus'),
    fadePlus: document.getElementById('fadePlus'),
    adRows: document.getElementById('adRows'),
    adBlock: document.getElementById('adBlock'),
    adFeed: document.getElementById('adFeed'),
    adPlayer: document.getElementById('adPlayer'),
    adExtra: document.getElementById('adExtra'),
    adSave: document.getElementById('adSave'),
    adStat: document.getElementById('adStat'),
    fold: document.getElementById('fold'),
    foldHead: document.getElementById('foldHead'),
    foldBody: document.getElementById('foldBody'),
    foldCount: document.getElementById('foldCount'),
    foldDefault: document.getElementById('foldDefault'),
    shotOpts: document.getElementById('shotOpts'),
    shotRegion: document.getElementById('shotRegion'),
    shotFull: document.getElementById('shotFull'),
    shotRes: document.getElementById('shotRes'),
    shotOverlap: document.getElementById('shotOverlap'),
    shotDelay: document.getElementById('shotDelay'),
    shotRange: document.getElementById('shotRange'),
    shotCustom: document.getElementById('shotCustom'),
    shotFrom: document.getElementById('shotFrom'),
    shotTo: document.getElementById('shotTo'),
    shotFill: document.getElementById('shotFill'),
    shotFormat: document.getElementById('shotFormat'),
    shotEditor: document.getElementById('shotEditor'),
    shotCopy: document.getElementById('shotCopy'),
    shotSaveAs: document.getElementById('shotSaveAs'),
    shotBtn: document.getElementById('shotBtn'),
    collectNow: document.getElementById('collectNow'),
    collectMainTitle: document.getElementById('collectMainTitle'),
    collectMainSub: document.getElementById('collectMainSub'),
    collectPrefs: document.getElementById('collectPrefs'),
    collectSettings: document.getElementById('collectSettings'),
    collectDedupe: document.getElementById('collectDedupe'),
    collectRemoveOpen: document.getElementById('collectRemoveOpen'),
    openCollector: document.getElementById('openCollector'),
    collectCount: document.getElementById('collectCount'),
    collectTip: document.getElementById('collectTip')
  };

  /* 收纳区「这次」是开是合；state.foldOpen 是「以后默认」的偏好 */
  var foldOpen = false;

  function clamp(v) {
    v = Number(v);
    if (!isFinite(v)) return DEFAULTS.rate;
    if (v < MIN) v = MIN;
    if (v > MAX) v = MAX;
    return Math.round(v * 100) / 100;
  }

  function fmt(v) {
    var s = v.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
    return s === '' ? '0' : s;
  }

  function clampSec(v) {
    v = Number(v);
    if (!isFinite(v)) return 0;
    if (v < 0) v = 0;
    if (v > 600) v = 600;
    return Math.round(v);
  }

  function clampFadeSec(v) {
    v = Number(v);
    if (!isFinite(v)) return 1;
    return Math.max(1, Math.min(5, Math.round(v)));
  }

  /* 自定义规则：只收选择器，一行一条；写坏的行直接丢掉，不影响其它行 */
  function normExtra(v) {
    if (!Array.isArray(v)) return [];
    var out = [];
    for (var i = 0; i < v.length && out.length < 40; i++) {
      var s = String(v[i] == null ? '' : v[i]).replace(/[\r\n\t]+/g, ' ').trim();
      if (!s || s.length > 240 || /[{}<>;]/.test(s)) continue;
      if (out.indexOf(s) < 0) out.push(s);
    }
    return out;
  }

  function readExtra() {
    return normExtra(el.adExtra.value.split('\n'));
  }

  function saveUi() {
    if (typeof chrome === 'undefined' || !chrome.storage) return;
    chrome.storage.local.set({ bili3xUi: { foldOpen: state.foldOpen } });
  }

  function save() {
    if (typeof chrome === 'undefined' || !chrome.storage) return;
    var patch = {};
    patch[KEY] = {
      enabled: state.enabled,
      allSites: state.allSites,
      rate: state.rate,
      showBadge: state.showBadge,
      preservePitch: state.preservePitch,
      introSkip: state.introSkip,
      introSec: state.introSec,
      outroSkip: state.outroSkip,
      outroSec: state.outroSec,
      chainOnly: state.chainOnly,
      pauseLock: state.pauseLock,
      allowHeadsetResume: state.allowHeadsetResume,
      pauseFade: state.pauseFade,
      pauseFadeSec: state.pauseFadeSec,
      adBlock: state.adBlock,
      adBlockFeed: state.adBlockFeed,
      adBlockPlayer: state.adBlockPlayer,
      adBlockExtra: state.adBlockExtra,
      badgeIdleHide: state.badgeIdleHide,
      idleOnlyFullscreen: state.idleOnlyFullscreen,
      shotBtn: state.shotBtn
    };
    chrome.storage.local.set(patch);
  }

  function render() {
    el.val.textContent = fmt(state.rate);
    el.slider.value = String(Math.round(state.rate * 100));
    el.num.value = fmt(state.rate);
    el.power.setAttribute('data-on', state.enabled ? '1' : '0');
    el.allSites.checked = state.allSites;
    el.badge.checked = state.showBadge;
    el.shotBtn.checked = state.shotBtn;
    el.pitch.checked = state.preservePitch;
    el.introOn.checked = state.introSkip;
    el.outroOn.checked = state.outroSkip;
    el.chainOnly.checked = state.chainOnly;
    el.pauseLock.checked = state.pauseLock;
    el.allowHeadsetResume.checked = state.allowHeadsetResume;
    el.pauseFade.checked = state.pauseFade;
    if (document.activeElement !== el.fadeSec) el.fadeSec.value = String(state.pauseFadeSec);
    el.fadeStep.setAttribute('data-off', state.pauseFade ? '0' : '1');
    el.introSec.value = String(state.introSec);
    el.outroSec.value = String(state.outroSec);
    el.introStep.setAttribute('data-off', state.introSkip ? '0' : '1');
    el.outroStep.setAttribute('data-off', state.outroSkip ? '0' : '1');
    el.adBlock.checked = state.adBlock;
    el.adFeed.checked = state.adBlockFeed;
    el.adPlayer.checked = state.adBlockPlayer;
    el.adRows.setAttribute('data-off', state.adBlock ? '0' : '1');
    if (document.activeElement !== el.adExtra) el.adExtra.value = state.adBlockExtra.join('\n');
    document.body.setAttribute('data-off', state.enabled ? '0' : '1');

    var chips = el.presets.querySelectorAll('button');
    for (var i = 0; i < chips.length; i++) {
      var r = Number(chips[i].getAttribute('data-rate'));
      chips[i].setAttribute('data-active', Math.abs(r - state.rate) < 0.001 ? '1' : '0');
    }
    renderFold();
  }

  /* 收纳区：当前展开状态 + 里面有几个开关是开的 */
  function renderFold() {
    if (!el.fold || !el.foldBody) return;
    el.foldBody.hidden = !foldOpen;
    el.fold.setAttribute('data-open', foldOpen ? '1' : '0');
    el.foldHead.setAttribute('aria-expanded', foldOpen ? 'true' : 'false');
    el.foldDefault.checked = state.foldOpen;

    var n = 0;
    var boxes = el.foldBody.querySelectorAll('input[type="checkbox"]');
    for (var i = 0; i < boxes.length; i++) {
      if (boxes[i].id === 'foldDefault') continue;
      if (boxes[i].checked) n++;
    }
    el.foldCount.textContent = String(n);
  }

  function setRate(v, persist) {
    state.rate = clamp(v);
    render();
    if (persist !== false) save();
  }

  function hydrate() {
    if (typeof chrome === 'undefined' || !chrome.storage) {
      render();
      return;
    }
    chrome.storage.local.get([KEY, UI_KEY, SHOT_KEY], function (res) {
      var cfg = (res && res[KEY]) || {};
      var ui = (res && res[UI_KEY]) || {};
      readShot(res && res[SHOT_KEY]);
      state.enabled = typeof cfg.enabled === 'boolean' ? cfg.enabled : DEFAULTS.enabled;
      state.allSites = typeof cfg.allSites === 'boolean' ? cfg.allSites : DEFAULTS.allSites;
      state.rate = clamp(cfg.rate === undefined ? DEFAULTS.rate : cfg.rate);
      state.showBadge = typeof cfg.showBadge === 'boolean' ? cfg.showBadge : DEFAULTS.showBadge;
      state.preservePitch = typeof cfg.preservePitch === 'boolean' ? cfg.preservePitch : DEFAULTS.preservePitch;
      state.introSkip = typeof cfg.introSkip === 'boolean' ? cfg.introSkip : DEFAULTS.introSkip;
      state.introSec = clampSec(cfg.introSec === undefined ? DEFAULTS.introSec : cfg.introSec);
      state.outroSkip = typeof cfg.outroSkip === 'boolean' ? cfg.outroSkip : DEFAULTS.outroSkip;
      state.outroSec = clampSec(cfg.outroSec === undefined ? DEFAULTS.outroSec : cfg.outroSec);
      state.chainOnly = typeof cfg.chainOnly === 'boolean' ? cfg.chainOnly : DEFAULTS.chainOnly;
      state.pauseLock = typeof cfg.pauseLock === 'boolean' ? cfg.pauseLock : DEFAULTS.pauseLock;
      state.allowHeadsetResume = typeof cfg.allowHeadsetResume === 'boolean' ? cfg.allowHeadsetResume : DEFAULTS.allowHeadsetResume;
      state.pauseFade = typeof cfg.pauseFade === 'boolean' ? cfg.pauseFade : DEFAULTS.pauseFade;
      state.pauseFadeSec = clampFadeSec(cfg.pauseFadeSec === undefined ? DEFAULTS.pauseFadeSec : cfg.pauseFadeSec);
      state.adBlock = typeof cfg.adBlock === 'boolean' ? cfg.adBlock : DEFAULTS.adBlock;
      state.adBlockFeed = typeof cfg.adBlockFeed === 'boolean' ? cfg.adBlockFeed : DEFAULTS.adBlockFeed;
      state.adBlockPlayer = typeof cfg.adBlockPlayer === 'boolean' ? cfg.adBlockPlayer : DEFAULTS.adBlockPlayer;
      state.adBlockExtra = normExtra(cfg.adBlockExtra);
      state.badgeIdleHide = typeof cfg.badgeIdleHide === 'boolean' ? cfg.badgeIdleHide : DEFAULTS.badgeIdleHide;
      state.idleOnlyFullscreen = typeof cfg.idleOnlyFullscreen === 'boolean' ? cfg.idleOnlyFullscreen : DEFAULTS.idleOnlyFullscreen;
      state.shotBtn = typeof cfg.shotBtn === 'boolean' ? cfg.shotBtn : DEFAULTS.shotBtn;
      state.foldOpen = typeof ui.foldOpen === 'boolean' ? ui.foldOpen : false;
      foldOpen = state.foldOpen;
      render();
    });
  }

  /* 页面取色：让弹层外壳带上当前网页的主色（浏览器弹层无法真正透视网页） */
  function applyPageTone(tone) {
    var root = document.documentElement;
    if (!tone || tone.mode !== 'tint' || !tone.rgb || tone.rgb.length !== 3) {
      root.removeAttribute('data-tone');
      return;
    }
    root.style.setProperty('--page-tint', tone.rgb.join(', '));
    root.setAttribute('data-tone', 'tint');
  }

  function requestPageTone() {
    if (typeof chrome === 'undefined' || !chrome.tabs) return;
    chrome.tabs.query({ active: true, currentWindow: true }, function (tabs) {
      var tab = tabs && tabs[0];
      if (!tab || !tab.id) return;
      try {
        chrome.tabs.sendMessage(tab.id, { type: 'BILI3X_PAGE_TONE' }, { frameId: 0 }, function (res) {
          if (chrome.runtime.lastError) return;
          applyPageTone(res && res.tone);
        });
      } catch (e) { /* 忽略 */ }
    });
  }

  requestPageTone();
  hydrate();

  el.power.addEventListener('click', function () {
    state.enabled = !state.enabled;
    render();
    save();
  });

  el.slider.addEventListener('input', function () {
    setRate(Number(el.slider.value) / 100, false);
  });

  el.slider.addEventListener('change', function () {
    setRate(Number(el.slider.value) / 100);
  });

  el.presets.addEventListener('click', function (ev) {
    var btn = ev.target.closest('button');
    if (!btn) return;
    setRate(Number(btn.getAttribute('data-rate')));
  });

  el.num.addEventListener('change', function () {
    setRate(el.num.value);
  });

  el.num.addEventListener('keydown', function (ev) {
    if (ev.key === 'Enter') {
      setRate(el.num.value);
      el.num.blur();
    }
  });

  el.minus.addEventListener('click', function () {
    setRate(state.rate - 0.25);
  });

  el.plus.addEventListener('click', function () {
    setRate(state.rate + 0.25);
  });

  el.allSites.addEventListener('change', function () {
    state.allSites = el.allSites.checked;
    save();
  });

  el.badge.addEventListener('change', function () {
    state.showBadge = el.badge.checked;
    render();
    save();
  });

  el.shotBtn.addEventListener('change', function () {
    state.shotBtn = el.shotBtn.checked;
    save();
  });

  el.pitch.addEventListener('change', function () {
    state.preservePitch = el.pitch.checked;
    save();
  });

  function setSec(key, value, persist) {
    state[key] = clampSec(value);
    if (persist !== false) save();
    render();
  }

  el.introOn.addEventListener('change', function () {
    state.introSkip = el.introOn.checked;
    render();
    save();
  });

  el.outroOn.addEventListener('change', function () {
    state.outroSkip = el.outroOn.checked;
    render();
    save();
  });

  el.chainOnly.addEventListener('change', function () {
    state.chainOnly = el.chainOnly.checked;
    save();
  });

  el.pauseLock.addEventListener('change', function () {
    state.pauseLock = el.pauseLock.checked;
    save();
  });

  el.allowHeadsetResume.addEventListener('change', function () {
    state.allowHeadsetResume = el.allowHeadsetResume.checked;
    save();
  });

  el.pauseFade.addEventListener('change', function () {
    state.pauseFade = el.pauseFade.checked;
    render();
    save();
  });

  el.fadeSec.addEventListener('change', function () {
    state.pauseFadeSec = clampFadeSec(el.fadeSec.value);
    render();
    save();
  });

  el.fadeSec.addEventListener('keydown', function (ev) {
    if (ev.key === 'Enter') {
      state.pauseFadeSec = clampFadeSec(el.fadeSec.value);
      el.fadeSec.blur();
      render();
      save();
    }
  });

  el.fadeMinus.addEventListener('click', function () {
    state.pauseFadeSec = clampFadeSec(state.pauseFadeSec - 1);
    render();
    save();
  });

  el.fadePlus.addEventListener('click', function () {
    state.pauseFadeSec = clampFadeSec(state.pauseFadeSec + 1);
    render();
    save();
  });

  el.introSec.addEventListener('change', function () { setSec('introSec', el.introSec.value); });
  el.outroSec.addEventListener('change', function () { setSec('outroSec', el.outroSec.value); });

  el.introSec.addEventListener('keydown', function (ev) {
    if (ev.key === 'Enter') { setSec('introSec', el.introSec.value); el.introSec.blur(); }
  });

  el.outroSec.addEventListener('keydown', function (ev) {
    if (ev.key === 'Enter') { setSec('outroSec', el.outroSec.value); el.outroSec.blur(); }
  });

  el.introMinus.addEventListener('click', function () { setSec('introSec', state.introSec - 5, false); save(); });
  el.introPlus.addEventListener('click', function () { setSec('introSec', state.introSec + 5, false); save(); });
  el.outroMinus.addEventListener('click', function () { setSec('outroSec', state.outroSec - 5, false); save(); });
  el.outroPlus.addEventListener('click', function () { setSec('outroSec', state.outroSec + 5, false); save(); });

  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'ArrowUp') {
      setRate(state.rate + 0.25);
      ev.preventDefault();
    } else if (ev.key === 'ArrowDown') {
      setRate(state.rate - 0.25);
      ev.preventDefault();
    }
  });

  /* ---- 开关收纳 ---- */

  el.foldHead.addEventListener('click', function () {
    foldOpen = !foldOpen;
    renderFold();
  });

  el.foldDefault.addEventListener('change', function () {
    state.foldOpen = el.foldDefault.checked;
    saveUi();
    renderFold();
  });

  el.foldBody.addEventListener('change', function () { renderFold(); });

  /* ---- 广告清除 ---- */

  el.adBlock.addEventListener('change', function () {
    state.adBlock = el.adBlock.checked;
    render();
    save();
  });

  el.adFeed.addEventListener('change', function () {
    state.adBlockFeed = el.adFeed.checked;
    save();
  });

  el.adPlayer.addEventListener('change', function () {
    state.adBlockPlayer = el.adPlayer.checked;
    save();
  });

  el.adExtra.addEventListener('change', function () {
    state.adBlockExtra = readExtra();
    save();
  });

  el.adSave.addEventListener('click', function () {
    state.adBlockExtra = readExtra();
    save();
    render();
    el.adSave.textContent = '已保存';
    setTimeout(function () { el.adSave.textContent = '保存'; }, 1200);
  });

  function renderStat(n) {
    if (!el.adStat) return;
    el.adStat.innerHTML = '最近清理 <b>' + Number(n) + '</b> 处广告';
  }

  function loadStat() {
    if (typeof chrome === 'undefined' || !chrome.storage) {
      renderStat(0);
      return;
    }
    chrome.storage.local.get('bili3xAdStat', function (res) {
      var s = res && res.bili3xAdStat;
      renderStat(s && typeof s.n === 'number' ? s.n : 0);
    });
  }

  loadStat();

  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener(function (changes, area) {
      if (area !== 'local' || !changes.bili3xAdStat) return;
      var s = changes.bili3xAdStat.newValue;
      renderStat(s && typeof s.n === 'number' ? s.n : 0);
    });
  }

  /* ---- 截图 ---- */

  function readShot(s) {
    if (!s || typeof s !== 'object') return;
    shot.overlap = Math.max(0, Math.min(200, Number(s.overlap) || 0));
    shot.delay = Math.max(0, Math.min(2000, Number(s.delay) || 0));
    shot.format = s.format === 'jpeg' ? 'jpeg' : 'png';
    shot.saveAs = !!s.saveAs;
    shot.editorOn = s.editorOn !== false;
    shot.copyClip = !!s.copyClip;
    shot.rangeMode = ['all', 'view', 'custom'].indexOf(s.rangeMode) >= 0 ? s.rangeMode : 'all';
    shot.fromY = s.fromY == null ? '' : String(s.fromY);
    shot.toY = s.toY == null ? '' : String(s.toY);
    renderShot();
  }

  function readShotUI() {
    shot.overlap = Math.max(0, Math.min(200, Number(el.shotOverlap.value) || 0));
    shot.delay = Math.max(0, Math.min(2000, Number(el.shotDelay.value) || 0));
    shot.format = el.shotFormat.value === 'jpeg' ? 'jpeg' : 'png';
    shot.saveAs = el.shotSaveAs.checked;
    shot.editorOn = el.shotEditor.checked;
    shot.copyClip = el.shotCopy.checked;
    shot.rangeMode = el.shotRange.value;
    shot.fromY = el.shotFrom.value.trim();
    shot.toY = el.shotTo.value.trim();
  }

  var shotTimer = null;
  function saveShot() {
    readShotUI();
    clearTimeout(shotTimer);
    shotTimer = setTimeout(function () {
      var patch = {};
      patch[SHOT_KEY] = {
        overlap: shot.overlap, delay: shot.delay, format: shot.format,
        saveAs: shot.saveAs, editorOn: shot.editorOn, copyClip: shot.copyClip,
        rangeMode: shot.rangeMode, fromY: shot.fromY, toY: shot.toY
      };
      try { chrome.storage.local.set(patch); } catch (_) {}
    }, 120);
  }

  function renderShot() {
    if (!el.shotOverlap) return;
    el.shotOverlap.value = String(shot.overlap);
    el.shotDelay.value = String(shot.delay);
    el.shotFormat.value = shot.format;
    el.shotRange.value = shot.rangeMode;
    if (document.activeElement !== el.shotFrom) el.shotFrom.value = shot.fromY;
    if (document.activeElement !== el.shotTo) el.shotTo.value = shot.toY;
    el.shotEditor.checked = shot.editorOn;
    el.shotCopy.checked = shot.copyClip;
    el.shotSaveAs.checked = shot.saveAs;
    el.shotCustom.hidden = shot.rangeMode !== 'custom';
  }

  if (el.shotOpts) {
    ['shotOverlap', 'shotDelay', 'shotFrom', 'shotTo'].forEach(function (k) {
      el[k].addEventListener('input', saveShot);
      el[k].addEventListener('change', saveShot);
    });
    ['shotFormat', 'shotRange', 'shotEditor', 'shotCopy', 'shotSaveAs'].forEach(function (k) {
      el[k].addEventListener('change', function () { saveShot(); renderShot(); });
    });
    el.shotRange.addEventListener('change', renderShot);
    el.shotFill.addEventListener('click', fillCurrentPos);
  }

  async function targetTab() {
    var tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    var t = tabs && tabs[0];
    if (!t || !/^https?:|^file:/.test(t.url || '')) throw new Error('当前标签页不是网页');
    return t;
  }

  async function ensureShot(tabId) {
    try { await chrome.tabs.sendMessage(tabId, { type: 'ASC_PING' }); }
    catch (_) { await chrome.scripting.executeScript({ target: { tabId: tabId }, files: ['shot/content.js'] }); }
  }

  async function fillCurrentPos() {
    try {
      var t = await targetTab();
      await ensureShot(t.id);
      var r = await chrome.tabs.sendMessage(t.id, { type: 'ASC_POS_FULL' });
      if (!r || !r.ok) throw new Error('页面没响应');
      el.shotFrom.value = String(r.scrollY);
      el.shotTo.placeholder = String(r.maxTop);
      saveShot();
    } catch (e) {
      el.shotRes.textContent = '取当前位置失败：' + ((e && e.message) || e);
    }
  }

  async function startShot(mode) {
    el.shotRes.textContent = '';
    try {
      var t = await targetTab();
      var res = await chrome.runtime.sendMessage({ type: 'BILI3X_SHOT', mode: mode, tabId: t.id });
      if (!res || !res.ok) throw new Error((res && res.error) || '启动失败');
      if (mode === 'region') window.close();
      else window.close();
    } catch (e) {
      el.shotRes.textContent = '截图没启动：' + ((e && e.message) || e);
    }
  }

  if (el.shotRegion) {
    el.shotRegion.addEventListener('click', function () { startShot('region'); });
    el.shotFull.addEventListener('click', function () { startShot('full'); });
  }

  /* ---- 网页收纳 ---- */

  function renderCollect(n, groups) {
    if (!el.collectCount) return;
    el.collectCount.textContent = n ? ('已收 ' + n + ' 个页面 · ' + groups + ' 组') : '收纳夹为空';
  }

  function renderCollectMode() {
    var m = COLLECT_MODES[collectMode] || COLLECT_MODES.all;
    if (el.collectMainTitle) el.collectMainTitle.textContent = m.title;
    if (el.collectMainSub) el.collectMainSub.textContent = m.sub;
  }

  function applyCollectPrefs(p) {
    p = p || {};
    collectMode = COLLECT_MODES[p.mode] ? p.mode : 'all';
    renderCollectMode();
    if (el.collectDedupe) el.collectDedupe.checked = p.dedupe !== false;
    if (el.collectRemoveOpen) el.collectRemoveOpen.checked = p.removeOnOpen === true;
  }

  function loadCollectPrefs() {
    chrome.storage.local.get(COLLECT_PREFS_KEY, function (r) {
      applyCollectPrefs((r && r[COLLECT_PREFS_KEY]) || {});
    });
  }

  function saveCollectFlag(key, checked) {
    chrome.storage.local.get(COLLECT_PREFS_KEY, function (r) {
      var p = Object.assign({}, (r && r[COLLECT_PREFS_KEY]) || {});
      p[key] = !!checked;
      chrome.storage.local.set({ [COLLECT_PREFS_KEY]: p });
    });
  }

  function refreshCollect() {
    chrome.storage.local.get('bili3xCollect', function (r) {
      var list = Array.isArray(r && r.bili3xCollect) ? r.bili3xCollect : [];
      var n = list.reduce(function (sum, g) { return sum + (g.tabs ? g.tabs.length : 0); }, 0);
      renderCollect(n, list.length);
    });
  }

  function collectTip(text, isErr) {
    el.collectTip.textContent = text;
    el.collectTip.setAttribute('data-err', isErr ? '1' : '0');
  }

  if (el.collectNow) {
    el.collectNow.addEventListener('click', function () {
      collectTip('正在收纳…', false);
      /* action popup 里 chrome.windows.getCurrent 不一定指向浏览器主窗口；
         用「当前活动标签的 windowId」定位最稳。 */
      chrome.tabs.query({ active: true, currentWindow: true }, function (tabs) {
        var winId = tabs && tabs[0] && tabs[0].windowId;
        chrome.runtime.sendMessage({ type: 'BILI3X_COLLECT', windowId: winId, activeTabId: tabs && tabs[0] && tabs[0].id }, function (res) {
          if (chrome.runtime.lastError) { collectTip('收纳失败：' + chrome.runtime.lastError.message, true); return; }
          if (!res || !res.ok) { collectTip('收纳失败：' + ((res && res.error) || '未知原因'), true); return; }
          window.close();
        });
      });
    });

    el.openCollector.addEventListener('click', function () {
      chrome.tabs.create({ url: chrome.runtime.getURL('collector/collector.html') });
      window.close();
    });

    if (el.collectPrefs && el.collectSettings) {
      el.collectPrefs.setAttribute('aria-expanded', 'false');
      el.collectPrefs.addEventListener('click', function (ev) {
        ev.stopPropagation();
        var open = el.collectSettings.hidden;
        el.collectSettings.hidden = !open;
        el.collectPrefs.setAttribute('aria-expanded', open ? 'true' : 'false');
      });
      el.collectSettings.addEventListener('click', function (ev) { ev.stopPropagation(); });
      if (el.collectDedupe) {
        el.collectDedupe.addEventListener('change', function () {
          saveCollectFlag('dedupe', el.collectDedupe.checked);
          collectTip(el.collectDedupe.checked ? '相同网页只留一个' : '允许收纳重复网页', false);
        });
      }
      if (el.collectRemoveOpen) {
        el.collectRemoveOpen.addEventListener('change', function () {
          saveCollectFlag('removeOnOpen', el.collectRemoveOpen.checked);
          collectTip(el.collectRemoveOpen.checked ? '打开网页后会自动移出收纳夹' : '打开网页后仍保留在收纳夹', false);
        });
      }
    }
  }

  chrome.storage.onChanged.addListener(function (changes, area) {
    if (area === 'local' && changes[COLLECT_PREFS_KEY]) {
      applyCollectPrefs(changes[COLLECT_PREFS_KEY].newValue || {});
    }
    if (area === 'local' && changes.bili3xCollect) {
      var list = changes.bili3xCollect.newValue || [];
      var n = list.reduce(function (sum, g) { return sum + (g.tabs ? g.tabs.length : 0); }, 0);
      renderCollect(n, list.length);
    }
  });

  refreshCollect();
  loadCollectPrefs();
  renderCollectMode();
  render();
})();
