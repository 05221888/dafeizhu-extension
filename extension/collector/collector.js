/* 网页收纳：列表渲染、恢复、删除（所有标题/网址都用 textContent，避免注入） */
(function () {
  'use strict';

  var KEY = 'bili3xCollect';
  var PREFS_KEY = 'bili3xCollectPrefs';
  var MODE_TEXT = { all: '全部收纳', current: '只收纳当前网页', others: '保留当前，收纳其他' };
  var groups = [];
  var prefs = { mode: 'all', autoOpen: false, dedupe: true, removeOnOpen: false };
  var query = '';
  var el = {
    list: document.getElementById('list'),
    empty: document.getElementById('empty'),
    summary: document.getElementById('summary'),
    q: document.getElementById('q'),
    restoreAll: document.getElementById('restoreAll'),
    clearAll: document.getElementById('clearAll'),
    prefsBtn: document.getElementById('prefsBtn'),
    prefsEl: document.getElementById('prefs'),
    prefsClose: document.getElementById('prefsClose'),
    prefAuto: document.getElementById('prefAuto'),
    prefDedupe: document.getElementById('prefDedupe'),
    prefRemoveOpen: document.getElementById('prefRemoveOpen'),
    prefsRadios: Array.prototype.slice.call(document.querySelectorAll('input[name="collectMode"]')),
    toast: document.getElementById('toast')
  };
  var toastTimer = 0;

  function toast(text) {
    el.toast.textContent = text;
    el.toast.setAttribute('data-show', '1');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.toast.removeAttribute('data-show'); }, 1600);
  }

  function hostOf(url) {
    try { return new URL(url).hostname.replace(/^www\./, ''); } catch (e) { return ''; }
  }

  /* 只允许能直接加载的图标地址；chrome://new-tab-page/... 这类内部资源会被浏览器拦截 */
  function safeIcon(url) {
    try {
      var x = new URL(String(url || ''));
      if (x.protocol === 'http:' || x.protocol === 'https:' || x.protocol === 'data:') return x.href;
    } catch (e) { /* 忽略非法地址 */ }
    return '';
  }

  function total() {
    return groups.reduce(function (n, g) { return n + g.tabs.length; }, 0);
  }

  function renderPrefs() {
    el.prefsRadios.forEach(function (r) { r.checked = r.value === prefs.mode; });
    if (el.prefAuto) el.prefAuto.checked = prefs.autoOpen === true;
    if (el.prefDedupe) el.prefDedupe.checked = prefs.dedupe !== false;
    if (el.prefRemoveOpen) el.prefRemoveOpen.checked = prefs.removeOnOpen === true;
    if (el.prefsBtn) el.prefsBtn.title = '收纳设置 · ' + (MODE_TEXT[prefs.mode] || MODE_TEXT.all);
  }

  function pinCurrentTab(pin) {
    try {
      chrome.tabs.getCurrent(function (tab) {
        if (chrome.runtime.lastError || !tab || tab.id == null) return;
        chrome.tabs.update(tab.id, { pinned: !!pin });
      });
    } catch (e) { /* 忽略 */ }
  }

  function loadPrefs() {
    chrome.storage.local.get(PREFS_KEY, function (r) {
      var p = (r && r[PREFS_KEY]) || {};
      prefs = {
        mode: MODE_TEXT[p.mode] ? p.mode : 'all',
        autoOpen: p.autoOpen === true,
        dedupe: p.dedupe !== false,
        removeOnOpen: p.removeOnOpen === true
      };
      renderPrefs();
      if (prefs.autoOpen) pinCurrentTab(true);
      if (new URLSearchParams(location.search).get('settings') === '1') openPrefs();
    });
  }

  function savePrefs(patch) {
    prefs = Object.assign({}, prefs, patch);
    var out = {};
    out[PREFS_KEY] = prefs;
    chrome.storage.local.set(out);
    renderPrefs();
  }

  function openPrefs() {
    if (!el.prefsEl) return;
    el.prefsEl.hidden = false;
    el.prefsBtn.setAttribute('aria-expanded', 'true');
  }

  function closePrefs() {
    if (!el.prefsEl) return;
    el.prefsEl.hidden = true;
    el.prefsBtn.setAttribute('aria-expanded', 'false');
  }

  function send(msg) {
    return new Promise(function (resolve, reject) {
      try {
        chrome.runtime.sendMessage(msg, function (res) {
          if (chrome.runtime.lastError) { reject(new Error(chrome.runtime.lastError.message)); return; }
          if (!res || res.ok === false) { reject(new Error((res && res.error) || '操作失败')); return; }
          resolve(res);
        });
      } catch (e) { reject(e); }
    });
  }

  function load() {
    chrome.storage.local.get(KEY, function (r) {
      groups = Array.isArray(r && r[KEY]) ? r[KEY] : [];
      render();
    });
  }

  function matches(g, t) {
    if (!query) return true;
    var q = query.toLowerCase();
    return (t.title || '').toLowerCase().indexOf(q) >= 0 || (t.url || '').toLowerCase().indexOf(q) >= 0;
  }

  function render() {
    var q = query.trim().toLowerCase();
    query = q;
    el.list.textContent = '';

    var shown = 0;
    groups.forEach(function (g) {
      var tabs = g.tabs.filter(function (t) { return matches(g, t); });
      if (q && !tabs.length) return;
      shown += tabs.length;
      el.list.appendChild(card(g, tabs));
    });

    var n = total();
    el.summary.textContent = n
      ? ('共 ' + groups.length + ' 组 · ' + n + ' 个页面' + (q ? ('，匹配 ' + shown + ' 个') : ''))
      : '还没有收纳的网页';

    var empty = n === 0;
    el.empty.hidden = !empty;
    el.list.hidden = empty;
    if (empty) {
      el.empty.querySelector('h2').textContent = '收纳夹是空的';
      el.empty.querySelector('p').innerHTML = '点扩展图标 →「收纳当前窗口」，所有标签页会收进这里，<br>窗口变干净，随时能一组一组恢复。';
    } else if (q && !shown) {
      el.empty.hidden = false;
      el.list.hidden = true;
      el.empty.querySelector('h2').textContent = '没有匹配的页面';
      el.empty.querySelector('p').textContent = '换个关键词试试，标题和网址都能搜。';
    }
  }

  function card(g, tabs) {
    var box = document.createElement('article');
    box.className = 'group';
    box.setAttribute('data-gid', g.id);

    var head = document.createElement('header');
    head.className = 'group-head';

    var title = document.createElement('div');
    title.className = 'g-title';
    title.textContent = g.title || '未命名分组';
    title.title = title.textContent;

    var count = document.createElement('span');
    count.className = 'g-count';
    count.textContent = g.tabs.length + ' 页';

    var acts = document.createElement('div');
    acts.className = 'g-actions';

    var restore = document.createElement('button');
    restore.className = 'btn primary';
    restore.type = 'button';
    restore.textContent = '恢复全部';
    restore.style.height = '26px';
    restore.style.padding = '0 10px';
    restore.style.fontSize = '11.5px';
    restore.addEventListener('click', function () { doRestore(g); });

    var del = document.createElement('button');
    del.className = 'icon-btn del';
    del.type = 'button';
    del.title = '删除这一组';
    del.setAttribute('aria-label', '删除这一组');
    del.textContent = '🗑';
    del.style.fontSize = '12px';
    del.addEventListener('click', function () { doDeleteGroup(g); });

    acts.appendChild(restore);
    acts.appendChild(del);
    head.appendChild(title);
    head.appendChild(count);
    head.appendChild(acts);

    var ul = document.createElement('ul');
    ul.className = 'tabs';
    tabs.forEach(function (t) { ul.appendChild(row(g, t)); });

    box.appendChild(head);
    box.appendChild(ul);
    return box;
  }

  function row(g, t) {
    var li = document.createElement('li');
    li.className = 'tab-row';
    li.setAttribute('data-tid', t.id);

    var icon;
    var iconUrl = safeIcon(t.favIconUrl);
    if (iconUrl) {
      icon = document.createElement('img');
      icon.className = 'fav';
      icon.alt = '';
      icon.referrerPolicy = 'no-referrer';
      icon.src = iconUrl;
      icon.addEventListener('error', function () {
        var fb = fallback(t);
        if (icon.parentNode) icon.parentNode.replaceChild(fb, icon);
      });
    } else {
      icon = fallback(t);
    }

    var main = document.createElement('div');
    main.className = 'tab-main';

    var a = document.createElement('a');
    a.className = 'tab-title';
    a.href = t.url;
    a.target = '_blank';
    a.rel = 'noreferrer';
    a.textContent = t.title || t.url;
    a.title = t.title || t.url;

    var host = document.createElement('span');
    host.className = 'tab-host';
    host.textContent = hostOf(t.url);

    main.appendChild(a);
    main.appendChild(host);

    var acts = document.createElement('div');
    acts.className = 'row-actions';

    var open = document.createElement('button');
    open.className = 'mini-btn';
    open.type = 'button';
    open.textContent = '打开';
    open.addEventListener('click', function () {
      send({ type: 'BILI3X_OPEN_URL', url: t.url, groupId: g.id, tabId: t.id })
        .then(function (r) {
          toast(r && r.removed ? '已打开，并从收纳夹移除' : '已打开网页');
        })
        .catch(function (e) { toast('打开失败：' + e.message); });
    });

    var del = document.createElement('button');
    del.className = 'mini-btn del';
    del.type = 'button';
    del.title = '从收纳夹删除';
    del.setAttribute('aria-label', '从收纳夹删除');
    del.textContent = '移除';
    del.addEventListener('click', function () { doDeleteTab(g, t); });

    acts.appendChild(open);
    acts.appendChild(del);

    li.appendChild(icon);
    li.appendChild(main);
    li.appendChild(acts);
    return li;
  }

  function fallback(t) {
    var s = document.createElement('span');
    s.className = 'fav-fallback';
    s.textContent = (hostOf(t.url)[0] || '•').toUpperCase();
    return s;
  }

  function doRestore(g) {
    send({ type: 'BILI3X_COLLECT_RESTORE', groupId: g.id, remove: false })
      .then(function (r) { toast('已恢复 ' + ((r && r.count) || g.tabs.length) + ' 个页面'); })
      .catch(function (e) { toast('恢复失败：' + e.message); });
  }

  function doDeleteGroup(g) {
    if (!confirm('删除「' + (g.title || '这一组') + '」？其中 ' + g.tabs.length + ' 个页面会从收纳夹移除（已打开的网页不受影响）。')) return;
    send({ type: 'BILI3X_COLLECT_DELETE', groupId: g.id })
      .then(function () { toast('已删除这一组'); })
      .catch(function (e) { toast('删除失败：' + e.message); });
  }

  function doDeleteTab(g, t) {
    send({ type: 'BILI3X_COLLECT_DELETE', groupId: g.id, tabId: t.id })
      .then(function () { toast('已从收纳夹移除'); })
      .catch(function (e) { toast('删除失败：' + e.message); });
  }

  if (el.prefsBtn) {
    el.prefsBtn.addEventListener('click', function (ev) {
      ev.stopPropagation();
      if (el.prefsEl.hidden) openPrefs();
      else closePrefs();
    });
    el.prefsEl.addEventListener('click', function (ev) { ev.stopPropagation(); });
    el.prefsClose.addEventListener('click', function () { closePrefs(); });
    document.addEventListener('click', function () { closePrefs(); });
    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape') closePrefs();
    });
    el.prefsRadios.forEach(function (r) {
      r.addEventListener('change', function () {
        if (!r.checked) return;
        savePrefs({ mode: r.value });
        toast('收纳方式：' + (MODE_TEXT[r.value] || MODE_TEXT.all));
      });
    });
    if (el.prefAuto) {
      el.prefAuto.addEventListener('change', function () {
        savePrefs({ autoOpen: el.prefAuto.checked });
        pinCurrentTab(el.prefAuto.checked);
        toast(el.prefAuto.checked ? '已固定，下次打开浏览器会自动出现' : '已取消自动固定');
      });
    }
    if (el.prefDedupe) {
      el.prefDedupe.addEventListener('change', function () {
        savePrefs({ dedupe: el.prefDedupe.checked });
        toast(el.prefDedupe.checked ? '相同网页只留一个' : '允许收纳重复网页');
      });
    }
    if (el.prefRemoveOpen) {
      el.prefRemoveOpen.addEventListener('change', function () {
        savePrefs({ removeOnOpen: el.prefRemoveOpen.checked });
        toast(el.prefRemoveOpen.checked ? '打开网页后会自动移出收纳夹' : '打开网页后仍保留在收纳夹');
      });
    }
  }

  el.q.addEventListener('input', function () {
    query = el.q.value.trim();
    render();
  });

  el.restoreAll.addEventListener('click', function () {
    if (!groups.length) return;
    var all = groups.slice();
    var i = 0;
    (function next() {
      if (i >= all.length) { toast('全部恢复完成'); return; }
      var g = all[i++];
      send({ type: 'BILI3X_COLLECT_RESTORE', groupId: g.id, remove: false })
        .then(next)
        .catch(function (e) { toast('恢复失败：' + e.message); });
    })();
  });

  el.clearAll.addEventListener('click', function () {
    if (!groups.length) return;
    if (!confirm('清空收纳夹？' + total() + ' 个页面会全部移除，已打开的网页不受影响。')) return;
    send({ type: 'BILI3X_COLLECT_CLEAR' })
      .then(function () { toast('收纳夹已清空'); })
      .catch(function (e) { toast('清空失败：' + e.message); });
  });

  chrome.storage.onChanged.addListener(function (changes, area) {
    if (area !== 'local') return;
    if (changes[PREFS_KEY]) {
      var p = changes[PREFS_KEY].newValue || {};
      prefs = {
        mode: MODE_TEXT[p.mode] ? p.mode : 'all',
        autoOpen: p.autoOpen === true,
        dedupe: p.dedupe !== false,
        removeOnOpen: p.removeOnOpen === true
      };
      renderPrefs();
    }
    if (!changes[KEY]) return;
    groups = Array.isArray(changes[KEY].newValue) ? changes[KEY].newValue : [];
    render();
  });

  renderPrefs();
  loadPrefs();
  load();
})();
