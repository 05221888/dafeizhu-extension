/* 大肥猪 · 全站倍速 —— service worker
 * 两件事：
 *  1) 截图模块的路由（采集工作页架构：SW 只开窗口，不在 SW 里截图）
 *  2) 页面面板 / 设置弹层发来的「开始截图」请求
 * 截图/拼接/导出都在 shot/capture.html 这个扩展页里做，原因见 shot/README 注释。
 */

const S = { picked: null };

const SHOT_DEFAULTS = {
  overlap: 16, delay: 120, format: 'png',
  saveAs: false, editorOn: true, copyClip: false,
  rangeMode: 'all', fromY: '', toY: '',
};

/* ---------------- 工具 ---------------- */

function openCapture(tabId, mode, opts) {
  const o = opts || {};
  const outMode = mode === 'full' ? 'full' : (mode === 'rect' ? 'rect' : 'region');
  const qs = new URLSearchParams({
    tabId: String(tabId),
    mode: outMode,
    overlap: String(Number.isFinite(o.overlap) ? o.overlap : 16),
    delay: String(Number.isFinite(o.delay) ? o.delay : 120),
    format: o.format === 'jpeg' ? 'jpeg' : 'png',
    saveAs: o.saveAs ? '1' : '0',
    editor: o.editor === false ? '0' : '1',
    copy: o.copy ? '1' : '0',
  });
  if (Number.isFinite(o.from)) qs.set('from', String(o.from));
  if (Number.isFinite(o.to)) qs.set('to', String(o.to));
  if (outMode === 'rect' && o.rect) {
    const r = o.rect;
    qs.set('rect', [r.left, r.top, r.width, r.height].map(n => Math.round(Number(n) || 0)).join(','));
  }
  return chrome.windows.create({
    url: chrome.runtime.getURL('shot/capture.html?' + qs.toString()),
    type: 'popup', width: 420, height: 320, left: 40, top: 40, focused: false,
  });
}

async function openEditor(key, opts) {
  const o = opts || {};
  const qs = new URLSearchParams({
    key: String(key),
    format: o.format === 'jpeg' ? 'jpeg' : 'png',
    saveAs: o.saveAs ? '1' : '0',
    copy: o.copy ? '1' : '0',
  });
  const url = chrome.runtime.getURL('shot/editor.html?' + qs.toString());

  /* 不给 left/top：由 Chrome 自己摆，屏幕小 / 多屏 / 缩放怪的时候不会因为
     「bounds 至少 50% 要在可见屏幕内」直接开窗失败。 */
  return chrome.windows.create({ url, type: 'popup', width: 1200, height: 820, focused: true });
}

/* 设置弹层 / 页面面板共用一份 ascSettings（键名与旧「长截图」插件保持一致） */
async function shotOptions() {
  let s = {};
  try {
    const r = await chrome.storage.local.get('ascSettings');
    s = r.ascSettings || {};
  } catch (_) {}
  const o = Object.assign({}, SHOT_DEFAULTS, s);
  return {
    overlap: Math.max(0, Math.min(400, Number(o.overlap) || 0)),
    delay: Math.max(0, Math.min(3000, Number(o.delay) || 0)),
    format: o.format === 'jpeg' ? 'jpeg' : 'png',
    saveAs: !!o.saveAs,
    editor: o.editorOn !== false,
    copy: !!o.copyClip,
    rangeMode: ['all', 'view', 'custom'].includes(o.rangeMode) ? o.rangeMode : 'all',
    fromY: o.fromY,
    toY: o.toY,
  };
}

/* 页面在扩展安装/重载前就打开时，静态注入不存在；按需补一次 */
async function ensureShot(tabId) {
  try {
    const r = await chrome.tabs.sendMessage(tabId, { type: 'ASC_PING' });
    if (r && r.ok) return;
  } catch (_) { /* 没注入过 */ }
  await chrome.scripting.executeScript({ target: { tabId }, files: ['shot/content.js'] });
}

function pickRangeOf(o) {
  const range = { mode: o.rangeMode };
  if (o.rangeMode === 'custom') {
    const f = String(o.fromY == null ? '' : o.fromY).trim();
    const t = String(o.toY == null ? '' : o.toY).trim();
    if (f !== '' && Number.isFinite(+f)) range.from = Math.max(0, +f);
    if (t !== '' && Number.isFinite(+t)) range.to = Math.max(0, +t);
  }
  return range;
}

async function startShot(mode, tabId) {
  if (!tabId) throw new Error('找不到目标标签页');
  const o = await shotOptions();

  if (mode === 'full') {
    let from = null;
    if (o.rangeMode === 'custom') {
      if (Number.isFinite(+o.fromY)) from = Math.max(0, +o.fromY);
    } else if (o.rangeMode === 'view') {
      await ensureShot(tabId);
      const pos = await chrome.tabs.sendMessage(tabId, { type: 'ASC_POS_FULL' });
      if (!pos || !pos.ok) throw new Error('页面没响应位置查询');
      if (pos.maxTop - pos.scrollY < 40) throw new Error('已经在页面最底部，没有可截内容');
      from = pos.scrollY;
    }
    const opts = { ...o, from };
    if (o.rangeMode === 'custom' && Number.isFinite(+o.toY)) opts.to = Math.max(0, +o.toY);
    await openCapture(tabId, 'full', opts);
    return { ok: true, mode: 'full' };
  }

  await ensureShot(tabId);
  await chrome.storage.session.set({ ascOptions: o }).catch(() => {});
  const r = await chrome.tabs.sendMessage(tabId, {
    type: 'ASC_BEGIN_PICK',
    range: pickRangeOf(o),
  });
  if (!r || !r.ok) throw new Error('页面没响应框选指令');
  return { ok: true, mode: 'region' };
}

/* ---------------- 网页收纳（整窗收纳） ---------------- */

const COLLECT_KEY = 'bili3xCollect';
const COLLECT_PREFS_KEY = 'bili3xCollectPrefs';
const COLLECT_MODES = ['all', 'current', 'others'];
const SKIP_URL = /^(chrome|edge|about|devtools|chrome-extension|moz-extension|view-source):/i;

function uid(prefix) {
  return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

function groupTitle(n) {
  const d = new Date(), p = x => String(x).padStart(2, '0');
  return `${d.getMonth() + 1}月${d.getDate()}日 ${p(d.getHours())}:${p(d.getMinutes())} · ${n} 个页面`;
}

async function readGroups() {
  const r = await chrome.storage.local.get(COLLECT_KEY);
  return Array.isArray(r[COLLECT_KEY]) ? r[COLLECT_KEY] : [];
}

async function readCollectPrefs() {
  const r = await chrome.storage.local.get(COLLECT_PREFS_KEY);
  const p = (r && r[COLLECT_PREFS_KEY]) || {};
  return {
    mode: COLLECT_MODES.indexOf(p.mode) >= 0 ? p.mode : 'all',
    autoOpen: p.autoOpen === true,
    dedupe: p.dedupe !== false,
    removeOnOpen: p.removeOnOpen === true,
  };
}

function safeFavicon(u) {
  try {
    const x = new URL(String(u || ''));
    if (x.protocol === 'http:' || x.protocol === 'https:' || x.protocol === 'data:') return x.href;
  } catch (_) { /* 忽略非法地址 */ }
  return '';
}

function urlKey(u) {
  try {
    const x = new URL(String(u || ''));
    x.hash = '';
    return x.href;
  } catch (_) {
    return String(u || '').split('#')[0];
  }
}

async function writeGroups(groups) {
  await chrome.storage.local.set({ [COLLECT_KEY]: groups });
  updateActionBadge(groups);
  return groups;
}

function updateActionBadge() {
  /* v3.9.2：工具栏扩展图标不再显示收纳页数，只保留图标本身 */
  try {
    chrome.action.setBadgeText({ text: '' });
  } catch (_) { /* 忽略 */ }
}

/* 把当前窗口里能收的标签页打包成一组；先开收纳夹再关标签，窗口不会空。
 * mode: all=全部 / current=只收当前 / others=保留当前、收其他 */
async function collectWindow(windowId, opts) {
  const o = opts || {};
  const mode = COLLECT_MODES.indexOf(o.mode) >= 0 ? o.mode : 'all';
  const prefs = await readCollectPrefs();
  if (!Number.isFinite(windowId)) {
    const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    windowId = active && active.windowId;
  }
  if (!Number.isFinite(windowId)) return { ok: false, error: '找不到当前窗口' };
  const tabs = await chrome.tabs.query({ windowId });
  const active = Number.isFinite(o.activeTabId) ? o.activeTabId : (tabs.find(t => t.active) || {}).id;
  const candidates = tabs.filter(t => t && t.url && !SKIP_URL.test(t.url) && !t.pinned && t.id != null);
  let picked = candidates;
  if (mode === 'current') picked = candidates.filter(t => t.id === active);
  if (mode === 'others') picked = candidates.filter(t => t.id !== active);
  const rawPicked = picked.slice();
  if (!picked.length) {
    return {
      ok: false,
      error: mode === 'current'
        ? '当前网页不能收纳（固定标签或浏览器内部页面）'
        : (mode === 'others' ? '除了当前网页，没有可收纳的网页' : '这个窗口里没有可收纳的网页（固定标签会保留）')
    };
  }

  const groups = await readGroups();
  let dupes = 0;
  if (prefs.dedupe) {
    const seen = new Set();
    (groups || []).forEach(g => (g.tabs || []).forEach(t => seen.add(urlKey(t.url))));
    const before = picked.length;
    picked = picked.filter(t => {
      const k = urlKey(t.url);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    dupes = before - picked.length;
  }

  let group = null;
  if (picked.length) {
    group = {
      id: uid('g_'),
      title: groupTitle(picked.length),
      createdAt: Date.now(),
      tabs: picked.map(t => ({
        id: uid('t_'),
        title: (t.title || t.url || '').slice(0, 300),
        url: t.url,
        favIconUrl: safeFavicon(t.favIconUrl),
      })),
    };
    groups.unshift(group);
    await writeGroups(groups);
  }

  /* 收纳夹只留一个：有就复用，没有才新建；autoOpen 时顺带固定到标签栏 */
  const collectorUrl = chrome.runtime.getURL('collector/collector.html');
  const existing = tabs.find(t => t.url && t.url.split('?')[0] === collectorUrl);
  if (existing) {
    if (prefs.autoOpen && !existing.pinned) {
      await chrome.tabs.update(existing.id, { pinned: true }).catch(() => {});
    }
    if (mode !== 'others') await chrome.tabs.update(existing.id, { active: true }).catch(() => {});
  } else {
    await chrome.tabs.create({
      windowId,
      url: collectorUrl,
      /* 「保留当前网页」模式下不抢焦点，收纳夹在后台打开 */
      active: mode !== 'others',
      pinned: prefs.autoOpen,
    });
  }
  const ids = rawPicked.map(t => t.id);
  if (ids.length) await chrome.tabs.remove(ids);
  return { ok: true, count: picked.length, dupes, groupId: group ? group.id : null, removedTabs: ids.length };
}

async function restoreGroup(groupId, remove) {
  const groups = await readGroups();
  const g = groups.find(x => x.id === groupId);
  if (!g) throw new Error('这一组已经不在收纳夹里了');
  for (const t of g.tabs) {
    await chrome.tabs.create({ url: t.url, active: false });
  }
  if (remove) {
    await writeGroups(groups.filter(x => x.id !== groupId));
  }
  return { ok: true, count: g.tabs.length };
}

async function deleteFromGroup(groupId, tabId) {
  let groups = await readGroups();
  const g = groups.find(x => x.id === groupId);
  if (!g) return { ok: false, error: '这一组已经不在了' };
  if (!tabId) {
    groups = groups.filter(x => x.id !== groupId);
  } else {
    g.tabs = g.tabs.filter(t => t.id !== tabId);
    if (!g.tabs.length) groups = groups.filter(x => x.id !== groupId);
  }
  await writeGroups(groups);
  return { ok: true };
}

/* ---------------- 消息入口 ---------------- */

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || !msg.type) return;

  /* 网页收纳 */
  if (msg.type === 'BILI3X_COLLECT') {
    (async () => {
      const win = msg.windowId || (sender.tab && sender.tab.windowId);
      if (!win) throw new Error('找不到当前窗口');
      const prefs = await readCollectPrefs();
      const mode = COLLECT_MODES.indexOf(msg.mode) >= 0 ? msg.mode : prefs.mode;
      const activeTabId = Number.isFinite(msg.activeTabId) ? msg.activeTabId : (sender.tab && sender.tab.id);
      return collectWindow(win, { mode, activeTabId });
    })().then(sendResponse).catch(e => sendResponse({ ok: false, error: String((e && e.message) || e) }));
    return true;
  }

  if (msg.type === 'BILI3X_OPEN_COLLECTOR') {
    (async () => {
      const url = chrome.runtime.getURL('collector/collector.html');
      const prefs = await readCollectPrefs();
      const tabs = await chrome.tabs.query({});
      const hit = tabs.find(t => t.url && t.url.split('?')[0] === url);
      if (hit) {
        if (prefs.autoOpen && !hit.pinned) await chrome.tabs.update(hit.id, { pinned: true }).catch(() => {});
        await chrome.tabs.update(hit.id, { active: true });
        if (hit.windowId != null) await chrome.windows.update(hit.windowId, { focused: true }).catch(() => {});
        return { ok: true, reused: true };
      }
      await chrome.tabs.create({ url, active: true, pinned: prefs.autoOpen });
      return { ok: true, reused: false };
    })().then(sendResponse).catch(e => sendResponse({ ok: false, error: String((e && e.message) || e) }));
    return true;
  }

  if (msg.type === 'BILI3X_OPEN_URL') {
    (async () => {
      const url = String(msg.url || '');
      if (!/^https?:\/\//i.test(url)) throw new Error('只能打开普通网页');
      const t = await chrome.tabs.create({ url, active: true });
      const prefs = await readCollectPrefs();
      let removed = false;
      if (prefs.removeOnOpen && msg.groupId && msg.tabId) {
        const r = await deleteFromGroup(String(msg.groupId), String(msg.tabId));
        removed = !!(r && r.ok);
      }
      return { ok: true, tabId: t.id, removed };
    })().then(sendResponse).catch(e => sendResponse({ ok: false, error: String((e && e.message) || e) }));
    return true;
  }

  if (msg.type === 'BILI3X_COLLECT_LIST') {
    readGroups().then(groups => sendResponse({ ok: true, groups })).catch(e => sendResponse({ ok: false, error: String(e && e.message || e) }));
    return true;
  }

  if (msg.type === 'BILI3X_COLLECT_RESTORE') {
    (async () => {
      const prefs = await readCollectPrefs();
      return restoreGroup(msg.groupId, msg.remove === true || prefs.removeOnOpen);
    })()
      .then(r => { updateActionBadge(null); readGroups().then(updateActionBadge); return r; })
      .then(sendResponse)
      .catch(e => sendResponse({ ok: false, error: String((e && e.message) || e) }));
    return true;
  }

  if (msg.type === 'BILI3X_COLLECT_PREFS_SET') {
    (async () => {
      const cur = await readCollectPrefs();
      const p = (msg.patch && typeof msg.patch === 'object') ? msg.patch : {};
      const next = { ...cur };
      if (p.mode === 'all' || p.mode === 'current' || p.mode === 'others') next.mode = p.mode;
      if (typeof p.autoOpen === 'boolean') next.autoOpen = p.autoOpen;
      if (typeof p.dedupe === 'boolean') next.dedupe = p.dedupe;
      if (typeof p.removeOnOpen === 'boolean') next.removeOnOpen = p.removeOnOpen;
      await chrome.storage.local.set({ [COLLECT_PREFS_KEY]: next });
      return { ok: true, prefs: next };
    })().then(sendResponse).catch(e => sendResponse({ ok: false, error: String((e && e.message) || e) }));
    return true;
  }

  if (msg.type === 'BILI3X_COLLECT_DELETE') {
    deleteFromGroup(msg.groupId, msg.tabId)
      .then(sendResponse)
      .catch(e => sendResponse({ ok: false, error: String((e && e.message) || e) }));
    return true;
  }

  if (msg.type === 'BILI3X_COLLECT_CLEAR') {
    writeGroups([]).then(() => sendResponse({ ok: true })).catch(e => sendResponse({ ok: false, error: String(e && e.message || e) }));
    return true;
  }

  /* 页面面板 / 设置弹层：开始截图 */
  if (msg.type === 'BILI3X_SHOT') {
    const tabId = msg.tabId || (sender.tab && sender.tab.id);
    startShot(msg.mode === 'full' ? 'full' : 'region', tabId)
      .then(r => sendResponse(r))
      .catch(e => sendResponse({ ok: false, error: String((e && e.message) || e) }));
    return true;
  }

  /* 区域截图：用户点选小窗口 / 拖动框选完了 → 开采集窗 */
  if (msg.type === 'ASC_PICKED') {
    const tabId = sender.tab && sender.tab.id;
    S.picked = { ...msg.info, tabId, mode: 'region' };
    chrome.storage.session.set({ ascPicked: S.picked }).catch(() => {});
    if (msg.auto !== false && tabId) {
      chrome.storage.session.get('ascOptions').then(st => {
        const merged = { ...(st.ascOptions || {}), ...(msg.options || {}) };
        const mode = msg.info && msg.info.kind === 'rect' ? 'rect' : 'region';
        if (mode === 'rect') merged.rect = msg.info.rect;
        return openCapture(tabId, mode, merged);
      }).catch(e => {
        chrome.storage.session.set({ ascLastResult: { ok: false, error: String((e && e.message) || e), ts: Date.now() } }).catch(() => {});
      });
    }
    sendResponse({ ok: true });
    return;
  }

  if (msg.type === 'ASC_SAVE_OPTIONS') {
    chrome.storage.session.set({ ascOptions: msg.options || {} }).catch(() => {});
    sendResponse({ ok: true });
    return;
  }

  if (msg.type === 'ASC_FULL_START') {
    const tabId = msg.tabId;
    if (!tabId) { sendResponse({ ok: false, error: '找不到目标标签页' }); return; }
    openCapture(tabId, 'full', msg.options)
      .then(() => sendResponse({ ok: true }))
      .catch(e => sendResponse({ ok: false, error: String((e && e.message) || e) }));
    return true;
  }

  if (msg.type === 'ASC_START') {
    chrome.storage.session.get('ascPicked').then(st => {
      const info = st.ascPicked;
      if (!info || !info.tabId) { sendResponse({ ok: false, error: '还没框选小窗口' }); return; }
      const mode = info.kind === 'rect' ? 'rect' : 'region';
      const opts = { ...(msg.options || {}) };
      if (mode === 'rect') opts.rect = info.rect;
      openCapture(info.tabId, mode, opts)
        .then(() => sendResponse({ ok: true }))
        .catch(e => sendResponse({ ok: false, error: String((e && e.message) || e) }));
    });
    return true;
  }

  if (msg.type === 'ASC_EDIT') {
    if (!msg.key) { sendResponse({ ok: false, error: '缺少图片 key' }); return; }
    openEditor(msg.key, msg.options)
      .then(() => sendResponse({ ok: true }))
      .catch(e => sendResponse({ ok: false, error: String((e && e.message) || e) }));
    return true;
  }

  if (msg.type === 'ASC_CLEAR') {
    S.picked = null;
    chrome.storage.session.remove(['ascPicked', 'ascProgress', 'ascLastResult']).catch(() => {});
    sendResponse({ ok: true });
    return;
  }

  if (msg.type === 'ASC_STATE') {
    sendResponse({ picked: S.picked });
    return;
  }

  if (msg.type === 'BILI3X_SHOT_PICKED') {
    sendResponse({ ok: true });
    return;
  }
});

/* 打开浏览器时自动固定收纳夹：每个普通窗口一个，已在就只补固定 */
async function ensureAutoCollector() {
  const prefs = await readCollectPrefs();
  if (!prefs.autoOpen) return { ok: true, skipped: true };
  const url = chrome.runtime.getURL('collector/collector.html');
  const wins = await chrome.windows.getAll({ windowTypes: ['normal'] });
  let created = 0;
  for (const w of wins) {
    if (w.id == null) continue;
    const tabs = await chrome.tabs.query({ windowId: w.id });
    const hit = tabs.find(t => t.url && t.url.split('?')[0] === url);
    if (hit) {
      if (!hit.pinned) await chrome.tabs.update(hit.id, { pinned: true }).catch(() => {});
    } else {
      await chrome.tabs.create({ windowId: w.id, url, pinned: true, active: false }).catch(() => {});
      created++;
    }
  }
  return { ok: true, created };
}

/* 每次 Service Worker 启动都清一次，防止升级前残留的页数角标继续显示 */
try { chrome.action.setBadgeText({ text: '' }); } catch (_) { /* 忽略 */ }

chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.session.set({ ascProgress: { phase: 'idle' } }).catch(() => {});
  readGroups().then(updateActionBadge).catch(() => {});
  ensureAutoCollector().catch(() => {});
});

chrome.runtime.onStartup.addListener(() => {
  readGroups().then(updateActionBadge).catch(() => {});
  ensureAutoCollector().catch(() => {});
});

/* storage 同步（多窗口收纳夹）：角标跟着变 */
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes[COLLECT_KEY]) {
    updateActionBadge(changes[COLLECT_KEY].newValue || []);
  }
});
