(function () {
  'use strict';

  var KEY = 'bili3xConfig';
  var DEFAULTS = {
    enabled: true, rate: 3, showBadge: true, preservePitch: true,
    introSkip: true, introSec: 15, outroSkip: true, outroSec: 20, chainOnly: false, pauseLock: true, allowHeadsetResume: false
  };
  var MIN = 0.25;
  var MAX = 16;

  var state = {
    enabled: true,
    rate: 3,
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

  var el = {
    power: document.getElementById('power'),
    val: document.getElementById('val'),
    slider: document.getElementById('slider'),
    presets: document.getElementById('presets'),
    num: document.getElementById('num'),
    minus: document.getElementById('minus'),
    plus: document.getElementById('plus'),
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
    allowHeadsetResume: document.getElementById('allowHeadsetResume')
  };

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

  function save() {
    if (typeof chrome === 'undefined' || !chrome.storage) return;
    var patch = {};
    patch[KEY] = {
      enabled: state.enabled,
      rate: state.rate,
      showBadge: state.showBadge,
      preservePitch: state.preservePitch,
      introSkip: state.introSkip,
      introSec: state.introSec,
      outroSkip: state.outroSkip,
      outroSec: state.outroSec,
      chainOnly: state.chainOnly,
      pauseLock: state.pauseLock,
      allowHeadsetResume: state.allowHeadsetResume
    };
    chrome.storage.local.set(patch);
  }

  function render() {
    el.val.textContent = fmt(state.rate);
    el.slider.value = String(Math.round(state.rate * 100));
    el.num.value = fmt(state.rate);
    el.power.setAttribute('data-on', state.enabled ? '1' : '0');
    el.badge.checked = state.showBadge;
    el.pitch.checked = state.preservePitch;
    el.introOn.checked = state.introSkip;
    el.outroOn.checked = state.outroSkip;
    el.chainOnly.checked = state.chainOnly;
    el.pauseLock.checked = state.pauseLock;
    el.allowHeadsetResume.checked = state.allowHeadsetResume;
    el.introSec.value = String(state.introSec);
    el.outroSec.value = String(state.outroSec);
    el.introStep.setAttribute('data-off', state.introSkip ? '0' : '1');
    el.outroStep.setAttribute('data-off', state.outroSkip ? '0' : '1');
    document.body.setAttribute('data-off', state.enabled ? '0' : '1');

    var chips = el.presets.querySelectorAll('button');
    for (var i = 0; i < chips.length; i++) {
      var r = Number(chips[i].getAttribute('data-rate'));
      chips[i].setAttribute('data-active', Math.abs(r - state.rate) < 0.001 ? '1' : '0');
    }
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
    chrome.storage.local.get(KEY, function (res) {
      var cfg = (res && res[KEY]) || {};
      state.enabled = typeof cfg.enabled === 'boolean' ? cfg.enabled : DEFAULTS.enabled;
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
      render();
    });
  }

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

  el.badge.addEventListener('change', function () {
    state.showBadge = el.badge.checked;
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

  render();
})();
