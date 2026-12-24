/* Saldo UI: rendering, forms, import wizard and local persistence. */
(() => {
  'use strict';
  const C = SaldoCore;
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const SVG_OPEN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">';
  const ICONS = {
    overview: '<rect x="3" y="3" width="7.5" height="7.5" rx="2"/><rect x="13.5" y="3" width="7.5" height="7.5" rx="2"/><rect x="3" y="13.5" width="7.5" height="7.5" rx="2"/><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="2"/>',
    expenses: '<path d="M6 2.5h12a1 1 0 0 1 1 1V21l-2.3-1.4L14.4 21l-2.4-1.4L9.6 21 7.3 19.6 5 21V3.5a1 1 0 0 1 1-1Z"/><path d="M9 8h6M9 12h6M9 16h3.5"/>',
    insights: '<path d="M3.5 3.5v17h17"/><path d="m7 14.5 4-4 3 3 5.5-6.5"/>',
    categories: '<path d="M20.4 13.3 11.1 4H4v7.1l9.3 9.3a2 2 0 0 0 2.8 0l4.3-4.3a2 2 0 0 0 0-2.8Z"/><circle cx="7.6" cy="7.6" r="1.2" fill="currentColor" stroke="none"/>',
    data: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v6c0 1.7 3.6 3 8 3s8-1.3 8-3V5"/><path d="M4 11v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    moon: '<path d="M20.6 14.3A8.6 8.6 0 0 1 9.7 3.4a8.6 8.6 0 1 0 10.9 10.9Z"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M4.6 4.6 6 6M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4"/>',
    'chevron-left': '<path d="m15 18-6-6 6-6"/>',
    'chevron-right': '<path d="m9 18 6-6-6-6"/>',
    'arrow-right': '<path d="M5 12h14m0 0-6-6m6 6-6 6"/>',
    'arrow-up-right': '<path d="M7 17 17 7M7 7h10v10"/>',
    'arrow-down-right': '<path d="m7 7 10 10M17 7v10H7"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
    x: '<path d="M18 6 6 18M6 6l12 12"/>',
    edit: '<path d="M12 20h9"/><path d="M16.6 3.4a2.1 2.1 0 0 1 3 3L7.5 18.5 3 20l1.5-4.5Z"/>',
    trash: '<path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6"/>',
    repeat: '<path d="m17 2 4 4-4 4"/><path d="M3 11V9a3 3 0 0 1 3-3h15"/><path d="m7 22-4-4 4-4"/><path d="M21 13v2a3 3 0 0 1-3 3H3"/>',
    upload: '<path d="M12 16V4m0 0L7 9m5-5 5 5M4 20h16"/>',
    download: '<path d="M12 4v12m0 0 5-5m-5 5-5-5M4 20h16"/>',
    file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6M8 13h8M8 17h5"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    alert: '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4M12 17h.01"/>',
    info: '<circle cx="12" cy="12" r="9.5"/><path d="M12 16v-4M12 8h.01"/>',
    shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"/><path d="m9 12 2 2 4-4"/>',
    sparkles: '<path d="m12 3 1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9Z"/><path d="M19 16v4M17 18h4M5 3v3M3.5 4.5h3"/>',
    pause: '<path d="M9 5v14M15 5v14"/>',
    play: '<path d="m8 5 11 7-11 7Z"/>',
    'rotate-ccw': '<path d="M3 7v6h6"/><path d="M21 17a8 8 0 0 0-8-8H3"/>',
    circle: '<circle cx="12" cy="12" r="9"/>',
    wallet: '<path d="M19 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0 0 4h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5"/><path d="M16 12.5h2"/>',
    chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
    tag: '<path d="M20.4 13.3 11.1 4H4v7.1l9.3 9.3a2 2 0 0 0 2.8 0l4.3-4.3a2 2 0 0 0 0-2.8Z"/><circle cx="7.6" cy="7.6" r="1.2" fill="currentColor" stroke="none"/>',
    refresh: '<path d="M3 12a9 9 0 0 1 15.5-6.2L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-15.5 6.2L3 16"/><path d="M3 21v-5h5"/>',
    users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
    'chevron-down': '<path d="m6 9 6 6 6-6"/>'
  };
  function icon(name, extra) {
    const raw = ICONS[name] || ICONS.circle;
    return '<svg class="ico' + (extra ? ' ' + extra : '') + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' + raw + '</svg>';
  }
  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  }
  function today() { return C.todayISO(); }
  function monthNow() { return C.monthKeyFromISO(today()); }
  function categoryMonogram(name) {
    const s = String(name || '').replace(/\([^)]*\)/g, ' ').replace(/[^\p{L}\p{N}\s&]/gu, ' ').trim();
    const words = s.split(/\s+/).filter(w => w && w !== '&' && !['and', 'incl', 'the', 'of', 'for'].includes(w.toLowerCase()));
    if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
    return (words[0] || '?').slice(0, 2).toUpperCase();
  }
  function catTile(cat, extraClass) {
    const color = cat && cat.color ? cat.color : '#9A8F84';
    return '<span class="cat-tile ' + (extraClass || '') + '" style="--cat-color:' + esc(color) + '" aria-hidden="true">' + esc(categoryMonogram(cat ? cat.name : '?')) + '</span>';
  }
  const NAV_ITEMS = [
    { id: 'overview', label: 'Overview', icon: 'overview' },
    { id: 'expenses', label: 'Expenses', icon: 'expenses' },
    { id: 'insights', label: 'Insights', icon: 'insights' },
    { id: 'categories', label: 'Categories', icon: 'categories' },
    { id: 'data', label: 'Data', icon: 'data' }
  ];
  const ui = {
    tab: 'overview',
    viewMonth: monthNow(),
    filters: { query: '', categoryId: 'all', payment: 'all', channel: 'all', month: 'all', sort: 'newest' },
    expenseLimit: 80,
    showAllIncreases: false,
    modal: null,
    importWizard: null,
    serverInfo: null,
    authRequired: false,
    sync: { mode: 'local', status: 'local', revision: 0, dirty: false, pushing: false, pendingPush: false, failToastShown: false, base: null, conflicts: 0 },
    lastToday: today()
  };
  let state = null;
  let toastTimer = null;
  let toastHasAction = false;
  let lastFocus = null;
  let syncPushTimer = null;
  let stateVersion = 0;

  function resolvedTheme() {
    const pref = state && state.settings ? state.settings.theme : 'system';
    if (pref === 'light' || pref === 'dark') return pref;
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  function applyTheme() {
    const theme = resolvedTheme();
    document.documentElement.setAttribute('data-theme', theme);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#0E1411' : '#F4F1EA');
    $$('.side-theme, .mobile-theme').forEach(btn => {
      const ico = $('.theme-ico', btn);
      if (ico) ico.innerHTML = icon(theme === 'dark' ? 'sun' : 'moon');
      const label = $('.theme-label', btn);
      if (label) label.textContent = theme === 'dark' ? 'Light mode' : 'Dark mode';
      btn.setAttribute('aria-label', theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode');
      btn.setAttribute('title', theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode');
    });
  }
  function toggleTheme() {
    const next = resolvedTheme() === 'dark' ? 'light' : 'dark';
    state.settings.theme = next;
    saveState();
    applyTheme();
  }
  function loadInitialState() {
    let parsed = null, hadRaw = false, failed = false;
    try {
      const raw = localStorage.getItem(C.STORAGE_KEY);
      if (raw) { hadRaw = true; parsed = C.sanitizeState(JSON.parse(raw), today()); }
    } catch (err) { failed = true; }
    if (!parsed) { parsed = C.defaultState(); if (hadRaw) failed = true; }
    state = parsed;
    return failed;
  }

  /* ---------- local save + sync with the local server (shared by phone and laptop) ---------- */
  const SYNC_KEY = 'saldo.v1.sync';
  const CLOUD_USER_KEY = 'saldo.v1.cloudUser';
  const CLOUD_MODE_KEY = 'saldo.v1.cloudMode';
  function serverMode() { return location.protocol === 'http:' || location.protocol === 'https:'; }
  /** True when Saldo runs as the hosted website (cloud account + sign-in) instead of the local Node server. */
  function isHostedSite() {
    if (ui.serverInfo && ui.serverInfo.hosted === true) return true;
    if (ui.serverInfo && ui.serverInfo.hosted === false) return false;
    try { return localStorage.getItem(CLOUD_MODE_KEY) === '1'; } catch (err) { return false; }
  }
  function authUserId() {
    const u = ui.serverInfo && ui.serverInfo.user;
    return u ? String(u.id || u.email || u.name || 'cloud-user').trim().toLowerCase() : '';
  }
  function showAuthGate(message) {
    ui.authRequired = true;
    let gate = $('#auth-gate');
    if (!gate) {
      gate = document.createElement('div');
      gate.id = 'auth-gate';
      gate.className = 'auth-gate';
      document.body.appendChild(gate);
    }
    gate.innerHTML = '<div class="auth-card" role="dialog" aria-modal="true" aria-labelledby="auth-title">' +
      '<div class="auth-brand"><span class="brand-mark" aria-hidden="true">€</span><span class="brand-name">saldo<span class="brand-dot">.</span></span></div>' +
      '<h1 id="auth-title">Your expenses, on every device.</h1>' +
      '<p>Sign in with Freebuff to open Saldo on your phone or laptop. Your expenses and budgets stay in your private account and sync between devices.</p>' +
      (message ? '<p class="auth-msg" role="alert">' + esc(message) + '</p>' : '') +
      '<a class="btn btn-primary btn-lg auth-btn" href="/auth/freebuff/signin?returnTo=%2F">' + icon('shield') + '<span>Sign in with Freebuff</span></a>' +
      '<p class="auth-note">Saldo keeps your data private and never asks for a password.</p>' +
      '</div>';
    document.body.classList.add('auth-locked');
  }
  function hideAuthGate() {
    const gate = $('#auth-gate');
    if (gate) gate.remove();
    document.body.classList.remove('auth-locked');
    ui.authRequired = false;
  }
  function handleAuthRequired(message) {
    ui.sync.pendingPush = false;
    ui.sync.status = 'signed-out';
    showAuthGate(message || '');
    updateSyncUI();
  }
  function readSyncMeta() {
    try {
      const raw = JSON.parse(localStorage.getItem(SYNC_KEY) || '{}');
      return { revision: Number.isFinite(+raw.revision) ? Math.max(0, Math.round(+raw.revision)) : 0, dirty: raw.dirty === true };
    } catch (err) { return { revision: 0, dirty: false }; }
  }
  function writeSyncMeta(meta) {
    try { localStorage.setItem(SYNC_KEY, JSON.stringify(meta)); } catch (err) { /* ignore */ }
    ui.sync.revision = meta.revision || 0;
    ui.sync.dirty = !!meta.dirty;
  }
  function writeLocalState() {
    try {
      localStorage.setItem(C.STORAGE_KEY, JSON.stringify(state));
      return true;
    } catch (err) {
      showToast('Could not save in this browser. Export a backup now.', { duration: 7000 });
      return false;
    }
  }
  function saveState() {
    const ok = writeLocalState();
    if (!ok) return false;
    if (ui.sync.mode === 'http') queueServerPush();
    return true;
  }
  function queueServerPush() {
    if (ui.sync.mode !== 'http' || ui.authRequired) return;
    stateVersion++;
    const meta = readSyncMeta();
    meta.dirty = true;
    writeSyncMeta(meta);
    ui.sync.pendingPush = true;
    clearTimeout(syncPushTimer);
    syncPushTimer = setTimeout(flushServerPush, 150);
    updateSyncUI();
  }
  function cloneJSON(value) { return JSON.parse(JSON.stringify(value)); }
  function applyMergedState(merged, remoteState, revision) {
    let clean;
    try { clean = C.sanitizeState(merged, today()); } catch (err) { return; }
    state = clean;
    writeLocalState();
    try { ui.sync.base = C.sanitizeState(remoteState, today()); } catch (err) { ui.sync.base = null; }
    writeSyncMeta({ revision: Number(revision) || 0, dirty: true });
    if (ui.filters.categoryId !== 'all' && !state.categories.some(c => c.id === ui.filters.categoryId)) ui.filters.categoryId = 'all';
    if (!ui.modal) renderView();
    updateSyncUI();
  }
  function flushServerPush() {
    if (ui.sync.mode !== 'http' || ui.sync.pushing) return;
    const versionAtSend = stateVersion;
    const sentState = cloneJSON(state);
    const metaAtSend = readSyncMeta();
    const body = JSON.stringify({ state: sentState, baseRevision: metaAtSend.revision });
    ui.sync.pushing = true;
    let failed = false;
    fetch('/api/state', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body }).then(async res => {
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) { handleAuthRequired('Your session ended. Sign in again to keep syncing. Changes on this device are kept.'); return; }
      if (res.status === 413) {
        // Too large to store in one cloud row. Retrying cannot help, so stop and tell the user.
        ui.sync.pendingPush = false;
        ui.sync.status = 'too-large';
        updateSyncUI();
        showToast(data.error || 'Your tracker data is too large to save. Export a JSON backup, then remove some old entries.', { duration: 8000 });
        return;
      }
      if (res.status === 409 && data && data.state) {
        if ((ui.sync.conflicts || 0) >= 8) {
          // Stop auto-retrying for now; the next save, focus or online event starts again.
          ui.sync.pendingPush = false;
          ui.sync.conflicts = 0;
          showToast('Another device kept saving at the same time. Your changes are kept on this device. Make a change or reload the page to try again.', { duration: 7000 });
          return;
        }
        ui.sync.conflicts = (ui.sync.conflicts || 0) + 1;
        // Another device saved while this one had unsent changes: merge both sides, then push the result.
        const merged = C.mergeStates(ui.sync.base, state, data.state, today());
        applyMergedState(merged, data.state, data.revision);
        stateVersion++;
        ui.sync.pendingPush = true;
        // Do not replace an Undo toast; the merged expenses appear in the list either way.
        if (!toastHasAction) showToast('Changes from your other device were merged in.', { duration: 4000 });
        return;
      }
      if (!res.ok) throw new Error(data.error || 'Save failed');
      ui.sync.conflicts = 0;
      ui.sync.status = 'online';
      ui.sync.failToastShown = false;
      ui.sync.base = sentState;
      const meta = readSyncMeta();
      meta.revision = Math.max(meta.revision, Number(data.revision) || 0);
      if (versionAtSend === stateVersion) { meta.dirty = false; ui.sync.pendingPush = false; }
      writeSyncMeta(meta);
      updateSyncUI();
    }).catch(() => {
      failed = true;
      ui.sync.status = 'offline';
      updateSyncUI();
      if (!ui.sync.failToastShown) {
        ui.sync.failToastShown = true;
        showToast(isHostedSite() ? 'Saved on this device. Saldo is offline right now; changes will sync when the connection is back.' : 'Saved on this device. The local server is offline; changes will sync when it is back.', { duration: 5500 });
      }
    }).then(() => {
      ui.sync.pushing = false;
      // After a failed request, wait for the next save, focus or online event instead of retrying in a loop.
      if (!failed && ui.sync.pendingPush && (versionAtSend !== stateVersion || readSyncMeta().dirty) && ui.sync.mode === 'http') {
        clearTimeout(syncPushTimer);
        syncPushTimer = setTimeout(flushServerPush, 25);
      }
    });
  }
  function syncBannerExtra() {
    if (ui.sync.mode !== 'http') return 'You opened the HTML file directly, so phone sync is off. Run "npm start" and open http://localhost:3000.';
    const hosted = isHostedSite();
    if (ui.sync.status === 'signed-out') return 'Sign in with Freebuff to sync your data.';
    if (ui.sync.status === 'too-large') return 'This tracker is too large to save to the cloud. Export a JSON backup, then remove some old entries. Changes stay in this browser until then.';
    if (ui.sync.status === 'offline') return hosted ? 'Saldo is not reachable right now. Changes are saved in this browser and will sync when the connection is back.' : 'The local server is not reachable right now. Changes are saved in this browser and will sync when it is back.';
    if (hosted) return 'Private to your Freebuff account and synced between your phone and laptop.';
    return 'Shared between this browser and your phone through the local server.';
  }
  function updateSyncUI() {
    const el = $('#privacy-text');
    if (el) {
      const hosted = isHostedSite();
      if (ui.sync.mode !== 'http') el.textContent = 'Works offline. Your data stays in this browser.';
      else if (ui.sync.status === 'signed-out') el.textContent = 'Sign in to sync with your phone.';
      else if (ui.sync.status === 'too-large') el.textContent = 'Too large to sync. Saved in this browser only.';
      else if (ui.sync.status === 'offline') el.textContent = hosted ? 'Offline. Saved here and synced when the connection is back.' : 'Offline. Saved here and synced when the server is back.';
      else if (hosted) el.textContent = 'Synced across your devices.';
      else el.textContent = 'Synced with your phone.';
    }
    const extra = $('#sync-banner-extra');
    if (extra) extra.textContent = syncBannerExtra();
  }
  function hasMeaningfulLocalState(s) {
    if (!s) return false;
    if ((s.expenses && s.expenses.length) || (s.recurring && s.recurring.length)) return true;
    return (s.categories || []).some(c => {
      const def = C.DEFAULT_CATEGORIES.find(d => d.id === c.id);
      return (c.budget > 0) || (def && c.name !== def.name);
    });
  }
  function applyRemoteState(rawState, revision) {
    let next;
    try { next = C.sanitizeState(rawState, today()); } catch (err) { return false; }
    state = next;
    writeLocalState();
    try { ui.sync.base = cloneJSON(next); } catch (err) { ui.sync.base = null; }
    writeSyncMeta({ revision: Number(revision) || 0, dirty: false });
    applyTheme();
    const added = C.runRecurring(state, today());
    if (added > 0) saveState();
    if (ui.filters.categoryId !== 'all' && !state.categories.some(c => c.id === ui.filters.categoryId)) ui.filters.categoryId = 'all';
    renderView();
    updateSyncUI();
    return true;
  }
  function initServerSync() {
    if (!serverMode()) { ui.sync.mode = 'local'; ui.sync.status = 'local'; updateSyncUI(); return; }
    ui.sync.mode = 'http';
    updateSyncUI();
    const initialMeta = readSyncMeta();
    ui.sync.revision = initialMeta.revision; ui.sync.dirty = initialMeta.dirty;
    const statusPromise = fetch('/api/status', { cache: 'no-store' }).then(r => r.status === 401 ? { unauthorized: true } : (r.ok ? r.json() : null)).catch(() => null);
    fetch('/api/state', { cache: 'no-store' }).then(res => {
      if (res.status === 401) return { unauthorized: true };
      if (!res.ok) throw new Error('state ' + res.status);
      return res.json();
    }).then(async record => {
      if (record && record.unauthorized) { handleAuthRequired(''); return; }
      const status = await statusPromise;
      if (status && status.ok) ui.serverInfo = status;
      try {
        if (status && status.ok) { if (status.hosted) localStorage.setItem(CLOUD_MODE_KEY, '1'); else localStorage.removeItem(CLOUD_MODE_KEY); }
      } catch (err) { /* ignore */ }
      if (isHostedSite()) {
        hideAuthGate();
        if (document.head && !document.querySelector('link[rel="manifest"]')) {
          const link = document.createElement('link'); link.rel = 'manifest'; link.href = '/manifest.webmanifest'; document.head.appendChild(link);
        }
        if (document.head && !document.querySelector('link[rel="apple-touch-icon"]')) {
          const touch = document.createElement('link'); touch.rel = 'apple-touch-icon'; touch.href = '/icon-192.png'; document.head.appendChild(touch);
        }
        // Keep local data separate for each signed-in account on a shared browser.
        // The key is the stable account id; older versions used the email or name.
        const uid = authUserId();
        const statusUser = (status && status.ok && status.user) || (ui.serverInfo && ui.serverInfo.user) || {};
        const legacyKey = String(statusUser.email || statusUser.name || '').trim().toLowerCase();
        let prev = '';
        try { prev = localStorage.getItem(CLOUD_USER_KEY) || ''; } catch (err) { prev = ''; }
        if (prev && uid && prev !== uid && prev !== legacyKey) {
          try { localStorage.removeItem(C.STORAGE_KEY); localStorage.removeItem(SYNC_KEY); } catch (err) { /* ignore */ }
          state = C.defaultState();
          writeLocalState();
          writeSyncMeta({ revision: 0, dirty: false });
          ui.sync.base = null;
          ui.sync.conflicts = 0;
          renderView();
        }
        if (uid) { try { localStorage.setItem(CLOUD_USER_KEY, uid); } catch (err) { /* ignore */ } }
      }
      ui.sync.status = 'online';
      const meta = readSyncMeta();
      if (meta.dirty) {
        ui.sync.pendingPush = true;
        flushServerPush();
      } else if (!record.revision && hasMeaningfulLocalState(state)) {
        // First visit after updating from the single-file tracker: move this browser's data to the server once.
        stateVersion++;
        writeSyncMeta({ revision: 0, dirty: true });
        ui.sync.pendingPush = true;
        flushServerPush();
      } else if (record.revision > 0) {
        if (meta.revision !== record.revision || JSON.stringify(state) !== JSON.stringify(record.state)) {
          applyRemoteState(record.state, record.revision);
          ui.sync.status = 'online';
        } else {
          try { ui.sync.base = cloneJSON(state); } catch (err) { ui.sync.base = null; }
          writeSyncMeta({ revision: record.revision, dirty: false });
        }
      } else {
        try { ui.sync.base = cloneJSON(state); } catch (err) { ui.sync.base = null; }
        writeSyncMeta({ revision: 0, dirty: false });
      }
      updateSyncUI();
    }).catch(() => {
      ui.sync.status = 'offline';
      updateSyncUI();
    });
  }
  function pullServerState(showNotice) {
    if (ui.sync.mode !== 'http' || ui.modal || ui.authRequired) return;
    const meta = readSyncMeta();
    if (meta.dirty) { clearTimeout(syncPushTimer); syncPushTimer = setTimeout(flushServerPush, 10); return; }
    fetch('/api/state', { cache: 'no-store' }).then(res => {
      if (res.status === 401) return { unauthorized: true };
      if (!res.ok) throw new Error('state ' + res.status);
      return res.json();
    }).then(data => {
      if (!data) return;
      if (data.unauthorized) { handleAuthRequired('Your session ended. Sign in again to keep syncing.'); return; }
      if (ui.modal) return;
      ui.sync.status = 'online';
      ui.sync.failToastShown = false;
      if (data.revision > readSyncMeta().revision) {
        const changed = applyRemoteState(data.state, data.revision);
        if (changed && showNotice) showToast('Updated from your other device.', { duration: 3000 });
      }
      if (!ui.serverInfo) {
        fetch('/api/status', { cache: 'no-store' }).then(r => r.ok ? r.json() : null).then(st => { if (st && st.ok) { ui.serverInfo = st; updateSyncUI(); } }).catch(() => {});
      }
      updateSyncUI();
    }).catch(() => { ui.sync.status = 'offline'; updateSyncUI(); });
  }
  function reconnectSync() {
    if (ui.sync.mode !== 'http' || ui.authRequired) return;
    fetch('/api/status', { cache: 'no-store' }).then(r => r.status === 401 ? { unauthorized: true } : (r.ok ? r.json() : null)).then(st => {
      if (st && st.unauthorized) { handleAuthRequired('Your session ended. Sign in again to keep syncing.'); return; }
      if (st && st.ok) {
        ui.serverInfo = st;
        updateSyncUI();
      }
    }).catch(() => {});
    const meta = readSyncMeta();
    if (meta.dirty) { ui.sync.pendingPush = true; flushServerPush(); } else pullServerState(true);
  }
  function renderNav() {
    const side = $('#side-nav'), bottom = $('#bottom-nav');
    side.innerHTML = NAV_ITEMS.map(n => '<button class="nav-item" type="button" data-nav="' + n.id + '">' + icon(n.icon) + '<span>' + n.label + '</span>' + (n.id === 'expenses' ? '<span class="nav-badge" id="nav-expense-count" hidden></span>' : '') + '</button>').join('');
    bottom.innerHTML = NAV_ITEMS.map(n => '<button class="bottom-item" type="button" data-nav="' + n.id + '">' + icon(n.icon) + '<span>' + n.label + '</span></button>').join('');
    updateNavActive();
  }
  function updateNavActive() {
    $$('.nav-item, .bottom-item').forEach(el => {
      const active = el.dataset.nav === ui.tab;
      el.classList.toggle('is-active', active);
      if (active) el.setAttribute('aria-current', 'page'); else el.removeAttribute('aria-current');
    });
    const badge = $('#nav-expense-count');
    if (badge) {
      const n = state.expenses.length;
      badge.hidden = n === 0;
      badge.textContent = n > 999 ? '999+' : String(n);
    }
  }
  function go(tab) {
    if (!NAV_ITEMS.some(n => n.id === tab)) return;
    ui.tab = tab;
    ui.expenseLimit = 80;
    ui.showAllIncreases = false;
    updateNavActive();
    renderView();
    if (window.scrollY > 0) window.scrollTo(0, 0);
  }
  function showToast(message, opts) {
    opts = opts || {};
    const root = $('#toast-root');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = null;
    toastHasAction = !!opts.actionLabel;
    const duration = opts.duration || 5000;
    root.innerHTML = '<div class="toast" role="status"><span class="toast-msg">' + esc(message) + '</span>' + (opts.actionLabel ? '<button class="toast-btn" type="button" data-toast-action>' + esc(opts.actionLabel) + '</button>' : '') + '<span class="toast-progress" style="animation-duration:' + duration + 'ms"></span></div>';
    const btn = $('[data-toast-action]', root);
    if (btn) btn.addEventListener('click', () => {
      clearTimeout(toastTimer); toastTimer = null; root.innerHTML = '';
      if (typeof opts.onAction === 'function') opts.onAction();
    }, { once: true });
    toastTimer = setTimeout(() => { root.innerHTML = ''; toastTimer = null; toastHasAction = false; }, duration);
  }

  function renderView() {
    const t = today();
    ensureViewMonth();
    const root = $('#view-root');
    if (ui.tab === 'overview') root.innerHTML = renderOverview(t);
    else if (ui.tab === 'insights') root.innerHTML = renderInsights(t);
    else if (ui.tab === 'expenses') root.innerHTML = renderExpensesView(t);
    else if (ui.tab === 'categories') root.innerHTML = renderCategories(t);
    else root.innerHTML = renderDataView(t);
    updateNavActive();
  }
  function ensureViewMonth() {
    const cur = monthNow();
    if (!C.parseMonthKey(ui.viewMonth) || ui.viewMonth > cur) ui.viewMonth = cur;
  }
  function pageHead(title, sub, actions) {
    return '<header class="view-head"><div><h1 class="view-title">' + esc(title) + '</h1>' + (sub ? '<p class="view-sub">' + esc(sub) + '</p>' : '') + '</div>' + (actions ? '<div class="head-actions">' + actions + '</div>' : '') + '</header>';
  }
  function monthSwitcher() {
    const cur = monthNow();
    return '<div class="month-switch" role="group" aria-label="Month">' +
      '<button class="month-btn" type="button" data-action="month-prev" aria-label="Previous month" title="Previous month">' + icon('chevron-left') + '</button>' +
      '<div class="month-label" aria-live="polite">' + esc(C.monthLabel(ui.viewMonth)) + '</div>' +
      '<button class="month-btn" type="button" data-action="month-next" aria-label="Next month" title="Next month"' + (ui.viewMonth >= cur ? ' disabled' : '') + '>' + icon('chevron-right') + '</button>' +
      '</div>' + (ui.viewMonth !== cur ? '<button class="today-chip" type="button" data-action="month-today">This month</button>' : '');
  }
  function periodDescriptor(vm, comp) {
    return comp.partial ? 'days 1–' + comp.cutoffDay + ' ' + C.monthNameShort(vm) : 'full month';
  }

  /* ================= OVERVIEW ================= */
  function compareTile(kind, comp) {
    const partial = comp.partial;
    const deltaRaw = kind === 'prev' ? comp.prevDeltaCents : comp.avg6DeltaCents;
    const pct = kind === 'prev' ? comp.prevPct : comp.avg6Pct;
    const baseCents = kind === 'prev' ? comp.prevTotalCents : Math.round(comp.avg6Cents);
    const delta = Math.round(deltaRaw);
    const dir = delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat';
    const kicker = kind === 'prev' ? 'vs last month' : 'vs 6-month average';
    const win = partial ? (kind === 'prev' ? 'same days · 1–' + comp.cutoffDay : '6 months · same days') : (kind === 'prev' ? 'full month' : '6 months · full');
    let baseLine;
    if (kind === 'prev') baseLine = partial ? 'By ' + comp.prevThroughDay + ' ' + C.monthNameShort(comp.prevMonthKey) : C.monthName(comp.prevMonthKey) + ' total';
    else baseLine = partial ? 'Avg by day ' + comp.cutoffDay : '6-month average';
    const pctText = pct === null ? 'no baseline' : C.formatPercent(pct, { sign: true });
    return '<div class="compare-tile">' +
      '<div><span class="compare-kicker">' + kicker + '</span><span class="compare-window">' + win + '</span></div>' +
      '<div class="compare-delta ' + dir + '"><span class="delta-main">' + (dir !== 'flat' ? icon(dir === 'up' ? 'arrow-up-right' : 'arrow-down-right') : '') + C.formatEUR(delta, { sign: true }) + '</span><span class="compare-pct">' + pctText + '</span></div>' +
      '<div class="compare-base">' + baseLine + '<strong>' + C.formatEUR(baseCents) + '</strong></div>' +
      '</div>';
  }

  function renderBillsCard(bills, vm, comp) {
    const mName = C.monthName(vm);
    const items = bills.rows.map(r => {
      const meta = r.count ? (r.count + ' payment' + (r.count === 1 ? '' : 's')) : 'Not recorded yet';
      return '<div class="bill-item' + (r.count ? '' : ' is-empty') + '">' +
        '<div class="bill-top"><span class="cat-dot" style="--cat-color:' + esc(r.color) + '"></span><span class="bill-name" title="' + esc(r.name) + '">' + esc(r.name) + '</span></div>' +
        '<div class="bill-amt">' + C.formatEUR(r.cents) + '</div>' +
        '<div class="bill-meta">' + esc(meta) + '</div></div>';
    }).join('');
    const when = mName + (comp.partial ? ' so far' : '');
    const note = bills.totalCount
      ? 'Your fixed bills for ' + when + '.'
      : 'Nothing recorded yet for ' + when + '. Add these bills as expenses to track them here.';
    return '<section class="card bills-card" aria-label="Fixed bills">' +
      '<div class="card-head"><div><h2 class="card-title">Fixed bills</h2><p class="card-sub">Rent, electricity, internet and health insurance · separate from your everyday spending.</p></div></div>' +
      '<div class="bills-grid">' + items + '</div>' +
      '<div class="card-link bills-foot"><span class="bills-note">' + esc(note) + '</span></div></section>';
  }

  function renderTotalBillsCard(bills, vm, comp) {
    // The whole amount: fixed bills plus all other spending for the month.
    const when = C.monthLabel(vm) + (comp.partial ? ' so far' : '');
    const totalCents = bills.totalCents + comp.totalCents;
    const hasAny = bills.totalCount > 0 || comp.totalCents > 0;
    let note;
    if (!hasAny) note = 'Nothing recorded yet for ' + when + '. Add an expense to see the total here.';
    else if (bills.totalCount > 0 && comp.totalCents > 0) note = 'Includes ' + C.formatEUR(bills.totalCents) + ' fixed bills and ' + C.formatEUR(comp.totalCents) + ' other spending.';
    else if (bills.totalCount > 0) note = 'Includes ' + C.formatEUR(bills.totalCents) + ' fixed bills. No other spending yet.';
    else note = 'All your spending for ' + when + '. No fixed bills recorded yet.';
    return '<section class="total-bills-card' + (hasAny ? '' : ' is-empty') + '" aria-label="Total bills">' +
      '<div class="total-bills-main"><h2 class="total-bills-label">Total bills <span class="total-bills-when">' + esc(when) + '</span></h2>' +
      '<div class="total-bills-amount">' + C.formatEUR(totalCents) + '</div></div>' +
      '<div class="total-bills-side"><p class="total-bills-desc">Fixed bills plus all your other spending.</p><p class="total-bills-note">' + esc(note) + '</p></div></section>';
  }

  function renderOverview(t) {
    ensureViewMonth();
    const vm = ui.viewMonth, cur = C.monthKeyFromISO(t);
    const comp = C.compareSpending(state.expenses, vm, t);
    const monthAll = C.expensesInMonth(state.expenses, vm, comp.partial ? comp.cutoffDay : null);
    const periodList = C.spendingExpenses(monthAll);
    const bills = C.billsSummary(state.categories, monthAll);
    const count = periodList.length;
    const mName = C.monthName(vm), mShort = C.monthNameShort(vm);
    const tagText = comp.partial ? 'so far · ' + (comp.cutoffDay === 1 ? '1 ' + mShort : '1–' + comp.cutoffDay + ' ' + mShort) : 'full month';
    const caption = count === 0
      ? (bills.totalCount > 0 ? 'Only fixed bills recorded for ' + mName + (comp.partial ? ' so far' : '') + '.' : 'No expenses recorded for ' + mName + (comp.partial ? ' so far' : '') + '.')
      : '<strong>' + count + '</strong> ' + (count === 1 ? 'expense' : 'expenses') + ' <span class="sep">·</span> ' + (comp.partial ? (comp.cutoffDay === 1 ? '1 ' + mShort : '1–' + comp.cutoffDay + ' ' + mShort) + ' so far' : 'all ' + mShort);
    const hero = '<section class="hero-card" aria-label="Monthly spending summary">' +
      '<div class="hero-main"><div class="hero-label"><span class="hero-pulse"></span><span>Spent in ' + esc(mName) + '</span><span class="hero-tag">' + tagText + '</span></div>' +
      '<div class="hero-total">' + C.formatEUR(comp.totalCents) + '</div>' +
      '<div class="hero-caption">' + caption + '</div></div>' +
      '<div class="hero-compare">' + compareTile('prev', comp) + compareTile('avg', comp) + '</div></section>';
    const sideCard = vm === cur ? renderWeekCard(t) : renderTopMerchantsCard(periodList, vm, true);
    const pace = C.monthPace(state.expenses, vm, t);
    const paceLine = '<div class="hero-pace"><span>Daily average <strong>' + C.formatEUR(Math.round(pace.avgPerDayCents)) + '</strong></span>' + (pace.isCurrent ? '<span>Projected for ' + esc(mName) + ' <strong>' + C.formatEUR(pace.projectedCents) + '</strong></span>' : '') + '</div>';
    const heroWithPace = hero.replace('<div class="hero-caption">' + caption + '</div></div>', '<div class="hero-caption">' + caption + '</div>' + paceLine + '</div>');
    return pageHead('Overview', 'Your spending at a glance.', monthSwitcher()) + heroWithPace + renderBillsCard(bills, vm, comp) + renderTotalBillsCard(bills, vm, comp) +
      '<div class="overview-grid">' +
      '<div class="area-changes">' + renderChangesCard('compact', vm, t, bills.totalCount > 0) + '</div>' +
      '<div class="area-week">' + sideCard + '</div>' +
      '<div class="area-budget">' + renderBudgetCard('compact', vm, t) + '</div>' +
      '<div class="area-recent">' + renderRecentCard(periodList, vm, t, bills.totalCount > 0) + '</div>' +
      '</div>';
  }

  function baselineDescription(cc) {
    if (cc.partial) return 'vs 1–' + cc.prevThroughDay + ' ' + C.monthNameShort(cc.prevMonthKey) + ' (same days last month)';
    return 'vs ' + C.monthLabel(cc.prevMonthKey) + ' (full month)';
  }
  function increaseRowHTML(item, cc, today, maxChips) {
    const eChips = item.expenses.slice(0, maxChips).map(e =>
      '<button class="expense-chip" type="button" data-action="edit-expense" data-id="' + esc(e.id) + '" title="Edit expense: ' + esc(C.expenseTitle(e)) + '">' +
      '<span class="chip-m">' + esc(C.expenseTitle(e)) + '</span><span class="chip-d">' + C.formatDateDE(e.date) + '</span><span class="chip-a">' + C.formatEUR(C.expenseShareCents(e)) + '</span></button>'
    ).join('');
    const more = item.expenses.length > maxChips ? '<span class="chip-more">+' + (item.expenses.length - maxChips) + ' more</span>' : '';
    const pctPart = item.pct === null ? 'new this period' : C.formatPercent(item.pct, { sign: true });
    const baseText = cc.partial
      ? 'by day ' + cc.prevThroughDay + ': ' + C.formatEUR(item.baseCents)
      : C.monthNameShort(cc.prevMonthKey) + ': ' + C.formatEUR(item.baseCents);
    return '<div class="increase-item">' +
      '<div class="inc-top"><div class="cat-name"><span class="cat-dot" style="--cat-color:' + esc(item.color) + '"></span><span class="cat-text">' + esc(item.name) + '</span></div><span class="delta-badge up">' + icon('arrow-up-right') + C.formatEUR(item.deltaCents, { sign: true }) + '</span></div>' +
      '<div class="inc-meta">Now <strong>' + C.formatEUR(item.currCents) + '</strong> <span>·</span> ' + baseText + ' <span>·</span> ' + pctPart + '</div>' +
      (item.expenses.length ? '<div class="chip-row"><span class="chip-more">Largest:</span>' + eChips + more + '</div>' : '') +
      '</div>';
  }
  function renderChangesCard(mode, vm, t, hasBills) {
    const cc = C.categoryComparisons(state.categories, state.expenses, vm, t);
    const full = mode === 'full';
    const baseSub = full ? 'Categories ranked by increase, ' + baselineDescription(cc) + '. Largest expenses in each category are shown.' : 'Compared with last month at the same point.';
    let body = '';
    if (cc.increases.length === 0) {
      const monthHasSpend = C.spendingInMonth(state.expenses, vm, cc.partial ? Number(t.slice(8, 10)) : null).length > 0;
      if (!monthHasSpend) {
        body = hasBills
          ? '<div class="empty"><div class="empty-ico">' + icon('chart') + '</div><h3>No other expenses yet</h3><p>Fixed bills are left out of this comparison. Add another expense for ' + esc(C.monthName(vm)) + ' to see which categories are rising.</p><div class="empty-actions"><button class="btn btn-secondary btn-sm" type="button" data-action="open-add">' + icon('plus') + ' Add expense</button></div></div>'
          : '<div class="empty"><div class="empty-ico">' + icon('chart') + '</div><h3>Nothing to compare yet</h3><p>Add an expense for ' + esc(C.monthName(vm)) + ' to see which categories are rising.</p><div class="empty-actions"><button class="btn btn-secondary btn-sm" type="button" data-action="open-add">' + icon('plus') + ' Add expense</button></div></div>';
      } else {
        body = '<div class="empty"><div class="empty-ico">' + icon('check') + '</div><h3>No category is up</h3><p>Every category stayed at or below last month\u2019s level (' + esc(baselineDescription(cc)) + ').</p></div>';
      }
    } else {
      const limit = full ? (ui.showAllIncreases ? cc.increases.length : 5) : 3;
      const items = cc.increases.slice(0, limit);
      body = items.map(it => increaseRowHTML(it, cc, t, full ? 3 : 2)).join('');
      if (full && cc.increases.length > 5) {
        body += '<div class="load-more-wrap" style="margin-top:14px;justify-content:flex-start"><button class="btn btn-secondary btn-sm" type="button" data-action="toggle-increases">' + (ui.showAllIncreases ? 'Show fewer' : 'Show all ' + cc.increases.length + ' categories') + '</button></div>';
      } else if (!full && cc.increases.length > 3) {
        body += '<div class="inc-list-note">+' + (cc.increases.length - 3) + ' more categories are up. Open Insights for the full list.</div>';
      }
    }
    const link = full
      ? '<div class="card-link"><span class="card-sub" style="margin:0">' + (cc.increases.length ? cc.increases.length + ' ' + (cc.increases.length === 1 ? 'category' : 'categories') + ' up · ' + esc(baselineDescription(cc)) : 'No increases this period') + '</span></div>'
      : '<div class="card-link"><span class="card-sub" style="margin:0">' + (cc.increases.length ? cc.increases.length + ' ' + (cc.increases.length === 1 ? 'category' : 'categories') + ' up' : 'Nothing up') + ' · ' + esc(baselineDescription(cc)) + '</span><button class="text-btn" type="button" data-action="go-insights">Full insights ' + icon('arrow-right') + '</button></div>';
    return '<section class="card"><div class="card-head"><div><h2 class="card-title">Where am I spending more?</h2><p class="card-sub">' + baseSub + '</p></div></div>' + body + link + '</section>';
  }

  function renderRecentCard(periodList, vm, t, hasBills) {
    const cm = C.categoryMap(state.categories);
    const recent = C.sortExpenses(periodList, 'newest').slice(0, 6);
    let body;
    if (!recent.length) {
      body = hasBills
        ? '<div class="empty"><div class="empty-ico">' + icon('expenses') + '</div><h3>No other expenses in ' + esc(C.monthName(vm)) + '</h3><p>Fixed bills are listed above. Add another expense for this month to see it here.</p><div class="empty-actions"><button class="btn btn-secondary btn-sm" type="button" data-action="open-add">' + icon('plus') + ' Add expense</button></div></div>'
        : '<div class="empty"><div class="empty-ico">' + icon('expenses') + '</div><h3>No expenses in ' + esc(C.monthName(vm)) + '</h3><p>Add your first expense for this month to see it here.</p><div class="empty-actions"><button class="btn btn-secondary btn-sm" type="button" data-action="open-add">' + icon('plus') + ' Add expense</button></div></div>';
    } else {
      body = '<div class="mini-list">' + recent.map(e => {
        const cat = cm.get(e.categoryId) || { name: 'Uncategorised', color: '#9A8F84' };
        const n = C.expenseSplitCount(e);
        const extra = (C.expenseChannel(e) === 'online' ? ' · Online' : '') + (n > 1 ? ' · Split ' + n : '') + (e.recurringId ? ' · Recurring' : '');
        return '<div class="mini-row">' + catTile(cat, 'cat-tile-sm') + '<div class="mini-main"><div class="mini-merchant" title="' + esc(C.expenseTitle(e)) + '">' + esc(C.expenseTitle(e)) + '</div><div class="mini-meta">' + esc(cat.name) + (C.expenseName(e) ? ' · ' + esc(e.merchant) : '') + ' · ' + C.formatDateDE(e.date) + esc(extra) + '</div></div><div class="mini-amt">' + C.formatEUR(C.expenseShareCents(e)) + (n > 1 ? '<small>of ' + C.formatEUR(C.expenseFullCents(e)) + '</small>' : '') + '</div></div>';
      }).join('') + '</div>';
    }
    const sub = (periodList.length > 6 ? 'Latest ' + Math.min(6, periodList.length) + ' of ' + periodList.length + ' entries' : periodList.length + ' ' + (periodList.length === 1 ? 'entry' : 'entries')) + ' · ' + C.monthLabel(vm);
    const link = periodList.length ? '<div class="card-link"><span class="card-sub" style="margin:0">' + esc(sub) + '</span><button class="text-btn" type="button" data-action="go-expenses-month">View all ' + icon('arrow-right') + '</button></div>' : '';
    return '<section class="card"><div class="card-head"><div><h2 class="card-title">Recent expenses</h2><p class="card-sub">' + (recent.length ? 'Newest entries in ' + esc(C.monthName(vm)) : (hasBills ? 'Fixed bills are shown above' : 'Nothing recorded yet')) + '</p></div></div>' + body + link + '</section>';
  }

  function weekRangeLabel(w) {
    const s = w.days[0], e = w.days[6];
    const sd = +w.startISO.slice(8, 10), ed = +w.endISO.slice(8, 10);
    const sm = C.monthNameShort(w.startISO), em = C.monthNameShort(w.endISO);
    if (w.startISO.slice(0, 7) === w.endISO.slice(0, 7)) return 'Mon ' + sd + ' – Sun ' + ed + ' ' + em;
    return 'Mon ' + sd + ' ' + sm + ' – Sun ' + ed + ' ' + em;
  }
  function renderWeekCard(t) {
    const w = C.weekSpending(state.expenses, t);
    const max = Math.max(1, ...w.days.map(d => d.cents));
    const bars = w.days.map(d => {
      const h = d.cents > 0 ? Math.max(7, Math.round((d.cents / max) * 100)) : 0;
      const cls = 'week-day' + (d.isToday ? ' is-today' : '') + (d.isFuture ? ' is-future' : '');
      return '<div class="' + cls + '" title="' + esc(d.weekdayLong + ', ' + C.formatDateDE(d.iso) + ' · ' + C.formatEUR(d.cents)) + '"><div class="week-track"><div class="week-bar' + (d.cents === 0 ? ' is-zero' : '') + '" style="height:' + h + '%"></div></div><span class="week-lbl">' + d.weekday + '</span></div>';
    }).join('');
    return '<section class="card"><div class="card-head" style="margin-bottom:10px"><div><h2 class="card-title">This week</h2><p class="card-sub">Monday to Sunday</p></div></div>' +
      '<div class="week-top"><div class="week-amount">' + C.formatEUR(w.totalCents) + '</div><div class="week-range">' + esc(weekRangeLabel(w)) + '</div></div>' +
      '<div class="week-bars">' + bars + '</div>' +
      '<div class="week-foot"><span>Today <strong style="color:var(--ink)">' + C.formatEUR(w.todayCents) + '</strong></span><span>Weeks start on Monday</span></div></section>';
  }

  function merchantRowsHTML(data) {
    return data.merchants.map(m => '<div class="merchant-row"><div class="merchant-rank">' + String(m.rank).padStart(2, '0') + '</div><div style="min-width:0"><div class="merchant-name">' + esc(m.name) + '</div><div class="merchant-meta">' + m.count + ' ' + (m.count === 1 ? 'expense' : 'expenses') + '</div><div class="merchant-bar"><i style="width:' + Math.max(3, Math.round(m.share)).toFixed(1) + '%"></i></div></div><div><div class="merchant-amt">' + C.formatEUR(m.cents) + '</div><div class="merchant-share">' + C.formatPercent(m.share) + '</div></div></div>').join('');
  }
  function renderTopMerchantsCard(periodList, vm, compact) {
    const data = C.topMerchants(periodList, compact ? 4 : 5);
    let body;
    if (!data.merchants.length) {
      body = '<div class="empty"><div class="empty-ico">' + icon('wallet') + '</div><h3>No places yet</h3><p>Places appear here once you add expenses for ' + esc(C.monthName(vm)) + '.</p></div>';
    } else body = merchantRowsHTML(data);
    const moreCount = data.totalMerchants - data.merchants.length;
    const more = moreCount > 0 ? '<div class="inc-list-note">' + moreCount + ' more ' + (moreCount === 1 ? 'place is' : 'places are') + ' not shown.</div>' : '';
    const link = compact ? '<div class="card-link"><span class="card-sub" style="margin:0">' + data.totalMerchants + ' ' + (data.totalMerchants === 1 ? 'place' : 'places') + ' in ' + esc(C.monthName(vm)) + '</span><button class="text-btn" type="button" data-action="go-insights">Full insights ' + icon('arrow-right') + '</button></div>' : more;
    return '<section class="card"><div class="card-head"><div><h2 class="card-title">Top places</h2><p class="card-sub">Where the most money went in ' + esc(C.monthLabel(vm)) + '</p></div></div>' + body + link + '</section>';
  }

  function budgetAlertHTML(w) {
    const pctCls = w.status;
    let sub;
    if (w.status === 'over') sub = (w.overByCents > 0 ? 'Over by ' + C.formatEUR(w.overByCents) : 'Budget reached') + ' · ' + C.formatEUR(w.spentCents) + ' of ' + C.formatEUR(w.budgetCents);
    else sub = C.formatEUR(Math.max(0, w.remainingCents)) + ' left · ' + C.formatEUR(w.spentCents) + ' of ' + C.formatEUR(w.budgetCents);
    return '<div class="budget-alert ' + pctCls + '"><span class="ba-ico">' + icon(w.status === 'over' ? 'alert' : 'info') + '</span><div class="ba-text"><div class="ba-title">' + esc(w.name) + '</div><div class="ba-sub">' + sub + '</div></div><span class="ba-pct">' + C.formatPercent(w.pct) + '</span></div>';
  }
  function budgetMiniHTML(it) {
    const width = Math.min(100, Math.max(0, it.pct));
    const numCls = it.status === 'ok' ? '' : ' ' + it.status;
    return '<div class="bm-row"><div class="bm-top"><span class="bm-name"><span class="cat-dot" style="--cat-color:' + esc(it.color) + '"></span>' + esc(it.name) + '</span><span class="bm-num' + numCls + '"><strong>' + C.formatPercent(it.pct) + '</strong> · ' + C.formatEUR(it.spentCents) + ' / ' + C.formatEUR(it.budgetCents) + '</span></div><div class="progress thin ' + (it.status === 'ok' ? '' : it.status) + '" role="img" aria-label="' + esc(it.name + ': ' + C.formatPercent(it.pct) + ' of budget used') + '"><i style="width:' + width.toFixed(1) + '%"></i></div></div>';
  }
  function renderBudgetCard(mode, vm, t) {
    const full = mode === 'full';
    // Overview and Insights watch everyday budgets only: fixed bills have their own section and never count as spending.
    const everydayCats = state.categories.filter(c => !C.isBillCategory(c.id));
    const billBudgets = state.categories.filter(c => C.isBillCategory(c.id) && c.budget > 0).length;
    const b = C.budgetStatuses(everydayCats, state.expenses, vm, t);
    const partial = vm === C.monthKeyFromISO(t);
    const sub = C.monthLabel(vm) + (partial ? ' so far' : '') + ' · monthly budgets · without fixed bills';
    let body;
    if (b.items.length === 0) {
      body = billBudgets
        ? '<div class="empty"><div class="empty-ico">' + icon('wallet') + '</div><h3>No everyday budgets yet</h3><p>Fixed bill budgets are tracked on the Categories page. Set a budget for another category to get warnings here.</p><div class="empty-actions"><button class="btn btn-secondary btn-sm" type="button" data-action="go-categories">' + icon('tag') + ' Set budgets</button></div></div>'
        : '<div class="empty"><div class="empty-ico">' + icon('wallet') + '</div><h3>No budgets set yet</h3><p>Set a monthly budget per category to get warnings when you reach 80 % and 100 %.</p><div class="empty-actions"><button class="btn btn-secondary btn-sm" type="button" data-action="go-categories">' + icon('tag') + ' Set budgets</button></div></div>';
      return '<section class="card"><div class="card-head"><div><h2 class="card-title">Budget watch</h2><p class="card-sub">' + esc(sub) + '</p></div></div>' + body + '</section>';
    }
    const tot = b.totals;
    const overall = '<div class="budget-overall"' + (full ? ' style="margin-bottom:0"' : '') + '><div class="bo-top"><div><div class="bo-label">Across budgeted categories</div><div class="bo-nums"><strong>' + C.formatEUR(tot.spentCents) + '</strong> of ' + C.formatEUR(tot.budgetCents) + '</div></div><span class="bo-pct ' + (tot.status === 'ok' ? '' : tot.status) + '">' + C.formatPercent(tot.pct) + '</span></div><div class="progress ' + (tot.status === 'ok' ? '' : tot.status) + '" role="img" aria-label="Overall budget used: ' + C.formatPercent(tot.pct) + '"><i style="width:' + Math.min(100, Math.max(0, tot.pct)).toFixed(1) + '%"></i></div></div>';
    if (!full) {
      if (b.warnings.length) {
        body = overall + '<div class="budget-alerts">' + b.warnings.slice(0, 3).map(budgetAlertHTML).join('') + '</div>' + (b.warnings.length > 3 ? '<div class="inc-list-note">+' + (b.warnings.length - 3) + ' more ' + (b.warnings.length - 3 === 1 ? 'budget needs' : 'budgets need') + ' attention.</div>' : '');
      } else {
        body = overall + '<div class="budget-ok-note">' + icon('check') + '<span>All budgets are on track. Warnings start at 80 %.</span></div><div class="budget-mini-list">' + b.items.slice(0, 2).map(budgetMiniHTML).join('') + '</div>';
      }
    } else {
      const noteText = (b.warnings.length ? b.warnings.length + ' ' + (b.warnings.length === 1 ? 'budget needs' : 'budgets need') + ' attention.' : 'Every budget is on track.') + ' Warnings start at 80 % of a monthly budget and turn red at 100 %.';
      body = '<div class="budget-total-row">' + overall + '<div class="budget-total-note">' + esc(noteText) + '</div></div>' + (b.warnings.length ? '<div class="budget-alerts" style="margin-top:16px">' + b.warnings.map(budgetAlertHTML).join('') + '</div>' : '<div class="budget-ok-note" style="margin-top:16px;margin-bottom:0">' + icon('check') + '<span>All budgets are on track.</span></div>') + '<div class="budget-mini-grid">' + b.items.map(budgetMiniHTML).join('') + '</div>';
    }
    const link = '<div class="card-link"><span class="card-sub" style="margin:0">' + esc(sub) + '</span><button class="text-btn" type="button" data-action="go-categories">Edit budgets ' + icon('arrow-right') + '</button></div>';
    return '<section class="card"><div class="card-head"><div><h2 class="card-title">Budget watch</h2><p class="card-sub">' + (b.warnings.length ? b.warnings.length + ' ' + (b.warnings.length === 1 ? 'budget needs' : 'budgets need') + ' attention' : 'All budgets on track') + ' · ' + esc(sub) + '</p></div></div>' + body + link + '</section>';
  }

  /* ================= INSIGHTS ================= */
  function niceCeilCents(v) {
    if (!(v > 0)) return 10000;
    const exp = Math.floor(Math.log10(v));
    const base = Math.pow(10, exp);
    const candidates = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];
    for (const c of candidates) if (c * base >= v) return c * base;
    return 10 * base;
  }
  function renderDonutCard(periodList, vm, comp, hasBills) {
    const breakdown = C.categoryBreakdown(state.categories, periodList);
    const total = C.sumCents(periodList);
    const sub = (periodList.length ? periodList.length + ' ' + (periodList.length === 1 ? 'expense' : 'expenses') : (hasBills ? 'No other spending' : '0 expenses')) + ' · ' + C.monthLabel(vm) + (comp.partial ? ' so far' : '');
    if (!breakdown.length) {
      return '<section class="card"><div class="card-head"><div><h2 class="card-title">Spending by category</h2><p class="card-sub">' + esc(sub) + '</p></div></div><div class="empty"><div class="empty-ico">' + icon('chart') + '</div>' + (hasBills ? '<h3>No other spending to show</h3><p>Fixed bills are shown separately on Overview. Add another expense in ' + esc(C.monthName(vm)) + ' to see this chart.</p>' : '<h3>No spending to show</h3><p>Once you add expenses in ' + esc(C.monthName(vm)) + ', this chart splits them by category.</p>') + '</div></section>';
    }
    let slices = breakdown.map(b => ({ name: b.name, cents: b.cents, share: b.share, color: b.color }));
    let groupedNote = '';
    if (slices.length > 7) {
      const rest = slices.slice(6);
      const restCents = rest.reduce((s, x) => s + x.cents, 0);
      groupedNote = '<p class="legend-note">' + rest.length + ' smaller categories are grouped as “smaller categories”.</p>';
      slices = slices.slice(0, 6).concat([{ name: rest.length + ' smaller categories', cents: restCents, share: total > 0 ? (restCents / total) * 100 : 0, color: 'var(--chart-rest)', grouped: true }]);
    }
    const R = 70, CIRC = 2 * Math.PI * R;
    const gap = slices.length > 1 ? 3.4 : 0;
    let offset = 0;
    const segs = slices.map(s => {
      const len = total > 0 ? (s.cents / total) * CIRC : 0;
      const dash = Math.max(0.8, len - gap);
      const el = '<circle cx="100" cy="100" r="' + R + '" fill="none" stroke="' + s.color + '" stroke-width="25" stroke-dasharray="' + dash.toFixed(2) + ' ' + (CIRC - dash).toFixed(2) + '" stroke-dashoffset="' + (-offset).toFixed(2) + '" transform="rotate(-90 100 100)"><title>' + esc(s.name + ': ' + C.formatEUR(s.cents) + ' (' + C.formatPercent(s.share) + ')') + '</title></circle>';
      offset += len;
      return el;
    }).join('');
    const aria = 'Spending by category: ' + slices.map(s => s.name + ' ' + C.formatEUR(s.cents)).join(', ');
    const legend = slices.map(s => '<li class="legend-row"><span class="legend-dot" style="--cat-color:' + s.color + '"></span><span class="legend-name">' + esc(s.name) + '</span><span class="legend-pct">' + C.formatPercent(s.share) + '</span><span class="legend-amt">' + C.formatEUR(s.cents) + '</span></li>').join('');
    return '<section class="card"><div class="card-head"><div><h2 class="card-title">Spending by category</h2><p class="card-sub">' + esc(sub) + '</p></div></div>' +
      '<div class="donut-layout"><div class="donut-wrap"><svg class="donut" viewBox="0 0 200 200" role="img" aria-label="' + esc(aria) + '"><circle cx="100" cy="100" r="' + R + '" fill="none" stroke="var(--surface-3)" stroke-width="25"></circle>' + segs + '</svg><div class="donut-center"><span>Total</span><strong>' + C.formatEUR(total) + '</strong></div></div>' +
      '<ul class="legend">' + legend + '</ul></div>' + groupedNote + '</section>';
  }
  function renderTrendCard(t) {
    const trend = C.twelveMonthTrend(state.expenses, ui.viewMonth, t);
    const months = trend.months;
    const top = Math.max(10000, niceCeilCents(trend.maxCents * 1.14));
    const ticks = [top, top / 2, 0];
    let high = months[0];
    months.forEach(m => { if (m.cents > high.cents) high = m; });
    const hasPartial = months.some(m => m.isCurrent && m.isSelected);
    const bars = months.map(m => {
      const ratio = top > 0 ? Math.min(0.93, m.cents / top) : 0;
      const cls = 'trend-col' + (m.isSelected ? ' is-selected' : '') + (m.isCurrent && m.isSelected ? ' is-partial' : '') + (m.cents === 0 ? ' is-zero' : '');
      const tip = C.monthLabel(m.monthKey) + ' · ' + C.formatEUR(m.cents) + (m.isCurrent ? ' so far' : '');
      return '<div class="' + cls + '" style="--ratio:' + ratio.toFixed(4) + '" tabindex="0" role="img" aria-label="' + esc(tip) + '" data-tip="' + esc(tip) + '"><div class="trend-bar-wrap"><span class="trend-bar"></span></div><span class="trend-x">' + C.monthNameShort(m.monthKey) + '</span></div>';
    }).join('');
    const yTicks = ticks.map((v, i) => '<span style="top:' + (i === 0 ? '0' : i === 1 ? '50%' : '100%') + '">' + C.formatEUR(Math.round(v)) + '</span>').join('');
    const range = C.monthLabel(months[0].monthKey) + ' – ' + C.monthLabel(months[11].monthKey);
    return '<section class="card"><div class="card-head" style="margin-bottom:4px"><div><h2 class="card-title">12-month trend</h2><p class="card-sub">' + esc(range) + ' · monthly spending</p></div>' +
      '<div class="trend-stats"><div class="trend-stat">12-month average<strong>' + C.formatEUR(Math.round(trend.averageCents)) + '</strong></div><div class="trend-stat">Highest month<strong>' + (high.cents > 0 ? esc(C.monthNameShort(high.monthKey)) + ' ' + high.monthKey.slice(0, 4) + ' · ' + C.formatEUR(high.cents) : '—') + '</strong></div></div></div>' +
      '<div class="trend-chart" aria-label="Monthly spending for the last 12 months"><div class="trend-y" aria-hidden="true">' + yTicks + '</div><div class="trend-plot"><div class="trend-grid" aria-hidden="true"><i></i><i></i><i></i></div><div class="trend-bars">' + bars + '</div></div></div>' +
      '<div class="trend-foot"><span class="trend-key"><i></i>Earlier month</span><span class="trend-key is-selected"><i></i>' + (ui.viewMonth === monthNow() ? 'Selected · current month' : 'Selected month') + '</span>' + (hasPartial ? '<span class="trend-key is-partial"><i></i>Striped = month still in progress</span>' : '') + '<span style="margin-left:auto">Hover or focus a bar for its exact total</span></div></section>';
  }
  function renderFixedCard(periodList) {
    const fv = C.fixedVsVariable(state.categories, periodList);
    const head = '<div class="card-head"><div><h2 class="card-title">Fixed vs. variable costs</h2><p class="card-sub">How much of your everyday spending was predictable?</p></div></div>';
    if (fv.totalCents === 0) return '<section class="card">' + head + '<div class="empty"><div class="empty-ico">' + icon('wallet') + '</div><h3>Nothing to split yet</h3><p>Fixed bills are shown on Overview. Add other expenses to see how much of your spending was fixed and how much was variable.</p></div></section>';
    return '<section class="card">' + head + '<div class="split-bar" role="img" aria-label="Fixed costs ' + C.formatPercent(fv.fixedShare) + ', variable costs ' + C.formatPercent(fv.variableShare) + '"><span class="split-fixed" style="width:' + fv.fixedShare.toFixed(1) + '%"></span><span class="split-variable" style="width:' + fv.variableShare.toFixed(1) + '%"></span></div>' +
      '<div class="split-row"><div><div class="split-name"><span class="split-key fixed"></span>Fixed costs</div><div class="split-desc">Categories marked as fixed, plus recurring plans. ' + fv.fixedCount + ' ' + (fv.fixedCount === 1 ? 'expense' : 'expenses') + '.</div></div><div class="split-val"><strong>' + C.formatEUR(fv.fixedCents) + '</strong><span>' + C.formatPercent(fv.fixedShare) + '</span></div></div>' +
      '<div class="split-row"><div><div class="split-name"><span class="split-key variable"></span>Variable costs</div><div class="split-desc">Everyday spending that changes from month to month. ' + fv.variableCount + ' ' + (fv.variableCount === 1 ? 'expense' : 'expenses') + '.</div></div><div class="split-val"><strong>' + C.formatEUR(fv.variableCents) + '</strong><span>' + C.formatPercent(fv.variableShare) + '</span></div></div>' +
      '<p class="fixed-note">Fixed costs are categories marked as fixed, plus any recurring expense in a variable category. You can change the fixed setting when you edit a category. Fixed bills (rent, electricity, internet and insurance) are shown separately on Overview and are not part of this split.</p></section>';
  }
  function renderInsights(t) {
    ensureViewMonth();
    const vm = ui.viewMonth;
    const comp = C.compareSpending(state.expenses, vm, t);
    const monthAll = C.expensesInMonth(state.expenses, vm, comp.partial ? comp.cutoffDay : null);
    const periodList = C.spendingExpenses(monthAll);
    const bills = C.billsSummary(state.categories, monthAll);
    const summary = C.plainSummary(state, vm, t);
    const foot = comp.partial
      ? 'As of ' + C.formatDateDE(t) + ' · compared with days 1–' + comp.cutoffDay + ' of earlier months, so the unfinished month is judged fairly.'
      : 'Full month · compared with ' + C.monthLabel(comp.prevMonthKey) + ' and the six months before it.';
    const summaryCard = '<section class="summary-card"><div class="summary-eyebrow">' + icon('sparkles') + 'In short</div><p class="summary-text">' + esc(summary) + '</p><p class="summary-foot">' + esc(foot) + '</p></section>';
    return pageHead('Insights', 'The patterns behind your spending.', monthSwitcher()) + summaryCard +
      '<div class="grid-insights">' + renderChangesCard('full', vm, t, bills.totalCount > 0) + renderDonutCard(periodList, vm, comp, bills.totalCount > 0) + '</div>' +
      '<div class="stack" style="margin-top:20px">' + renderTrendCard(t) +
      '<div class="grid-2">' + renderTopMerchantsCard(periodList, vm, false) + renderWhereCard(periodList) + '</div>' +
      renderFixedCard(periodList) +
      renderBudgetCard('full', vm, t) + '</div>';
  }

  function renderWhereCard(periodList) {
    const data = C.channelBreakdown(periodList);
    const head = '<div class="card-head"><div><h2 class="card-title">Where you spent</h2><p class="card-sub">In store, online or other places</p></div></div>';
    if (!data.totalCents) return '<section class="card">' + head + '<div class="empty"><div class="empty-ico">' + icon('wallet') + '</div><h3>Nothing to show yet</h3><p>Add expenses to see how much you spend online and in stores.</p></div></section>';
    const rows = data.items.map(it => {
      const width = Math.max(3, Math.round(it.share));
      return '<div class="where-row"><div class="where-top"><span class="where-name">' + esc(it.label) + '</span><span class="where-amt">' + C.formatEUR(it.cents) + ' <small>' + C.formatPercent(it.share) + '</small></span></div><div class="where-bar"><i style="width:' + width + '%"></i></div><div class="where-meta">' + it.count + ' ' + (it.count === 1 ? 'expense' : 'expenses') + '</div></div>';
    }).join('');
    return '<section class="card">' + head + '<div class="where-list">' + rows + '</div>' +
      '<div class="card-link"><span class="card-sub" style="margin:0">Total ' + C.formatEUR(data.totalCents) + ' · your share</span></div></section>';
  }


  /* ================= EXPENSES ================= */
  function expenseMonthOptions(t) {
    const set = new Set(state.expenses.map(e => e.date.slice(0, 7)));
    set.add(C.monthKeyFromISO(t));
    if (ui.viewMonth && ui.viewMonth <= C.monthKeyFromISO(t)) set.add(ui.viewMonth);
    return Array.from(set).sort().reverse();
  }
  function filtersAreActive() {
    const f = ui.filters;
    return f.query.trim() !== '' || f.categoryId !== 'all' || f.payment !== 'all' || f.channel !== 'all' || f.month !== 'all' || f.sort !== 'newest';
  }
  function filterExpenses() {
    const f = ui.filters;
    const cm = C.categoryMap(state.categories);
    const tokens = C.normalizeText(f.query).split(' ').filter(Boolean);
    const list = state.expenses.filter(e => {
      if (f.month !== 'all' && e.date.slice(0, 7) !== f.month) return false;
      if (f.categoryId !== 'all' && e.categoryId !== f.categoryId) return false;
      if (f.payment !== 'all' && e.paymentMethod !== f.payment) return false;
      if (f.channel !== 'all' && C.expenseChannel(e) !== f.channel) return false;
      if (tokens.length) {
        const cat = cm.get(e.categoryId);
        const hay = C.normalizeText([e.name || '', e.merchant, cat ? cat.name : '', C.paymentLabel(e.paymentMethod), C.channelLabel(C.expenseChannel(e)), e.note || '', C.formatDateDE(e.date), C.formatAmountPlain(C.expenseFullCents(e)), C.formatAmountPlain(C.expenseShareCents(e))].join(' '));
        if (!tokens.every(tok => hay.includes(tok))) return false;
      }
      return true;
    });
    return C.sortExpenses(list, f.sort);
  }
  function renderExpensesView(t) {
    const f = ui.filters;
    const months = expenseMonthOptions(t);
    if (f.month !== 'all' && !months.includes(f.month)) f.month = 'all';
    if (!state.categories.some(c => c.id === f.categoryId)) f.categoryId = 'all';
    if (f.payment !== 'all' && !C.isValidPayment(f.payment)) f.payment = 'all';
    if (f.channel !== 'all' && !C.isValidChannel(f.channel)) f.channel = 'all';
    const catOpts = '<option value="all">All categories</option>' + state.categories.map(c => '<option value="' + esc(c.id) + '"' + (f.categoryId === c.id ? ' selected' : '') + '>' + esc(c.name) + '</option>').join('');
    const monthOpts = '<option value="all">All months</option>' + months.map(mk => '<option value="' + mk + '"' + (f.month === mk ? ' selected' : '') + '>' + esc(C.monthLabel(mk)) + '</option>').join('');
    const payOpts = '<option value="all">All methods</option>' + C.PAYMENT_METHODS.map(p => '<option value="' + p.id + '"' + (f.payment === p.id ? ' selected' : '') + '>' + esc(p.label) + '</option>').join('');
    const channelOpts = '<option value="all">All places</option>' + C.CHANNELS.map(ch => '<option value="' + ch.id + '"' + (f.channel === ch.id ? ' selected' : '') + '>' + esc(ch.label) + '</option>').join('');
    const sortOpts = [['newest', 'Newest first'], ['oldest', 'Oldest first'], ['amount-desc', 'Highest amount'], ['amount-asc', 'Lowest amount']].map(o => '<option value="' + o[0] + '"' + (f.sort === o[0] ? ' selected' : '') + '>' + o[1] + '</option>').join('');
    const recCount = state.recurring.length;
    const actions = '<button class="btn btn-secondary" type="button" data-action="open-recurring">' + icon('repeat') + ' Recurring' + (recCount ? ' <span class="pill pill-neutral" style="margin-left:1px">' + recCount + '</span>' : '') + '</button>';
    const filterBar = '<div class="card filter-card" role="search">' +
      '<div class="search-box"><span aria-hidden="true">' + icon('search') + '</span><label class="sr-only" for="expense-search">Search expenses</label><input class="search-input" id="expense-search" type="search" placeholder="Search expense, place, category…" value="' + esc(f.query) + '" autocomplete="off" spellcheck="false"><button class="search-clear" id="search-clear" type="button" data-action="clear-search" aria-label="Clear search"' + (f.query ? '' : ' hidden') + '>' + icon('x') + '</button></div>' +
      '<label class="sr-only" for="filter-month">Filter by month</label><select class="select" id="filter-month" aria-label="Filter by month">' + monthOpts + '</select>' +
      '<label class="sr-only" for="filter-category">Filter by category</label><select class="select" id="filter-category" aria-label="Filter by category">' + catOpts + '</select>' +
      '<label class="sr-only" for="filter-channel">Filter by place type</label><select class="select" id="filter-channel" aria-label="Filter by place type">' + channelOpts + '</select>' +
      '<label class="sr-only" for="filter-payment">Filter by payment method</label><select class="select" id="filter-payment" aria-label="Filter by payment method">' + payOpts + '</select>' +
      '<label class="sr-only" for="filter-sort">Sort expenses</label><select class="select" id="filter-sort" aria-label="Sort expenses">' + sortOpts + '</select>' +
      '</div>';
    return pageHead('Expenses', 'Search, filter and edit every entry.', actions) + filterBar + '<div id="expenses-results">' + renderExpenseResultsHTML(t) + '</div>';
  }
  function dateGroupLabel(iso, t) {
    const yest = C.addDaysISO(t, -1);
    if (iso === t) return '<span class="gh-today">Today</span><span>·</span><span>' + C.formatDateDE(iso) + '</span>';
    if (iso === yest) return '<span class="gh-today">Yesterday</span><span>·</span><span>' + C.formatDateDE(iso) + '</span>';
    return '<span>' + C.WEEKDAYS_SHORT[C.weekdayIndexMonday(iso)] + '</span><span>·</span><span>' + C.formatDateDE(iso) + '</span>';
  }
  function expenseRowHTML(e, cm) {
    const cat = cm.get(e.categoryId) || { name: 'Uncategorised', color: '#9A8F84' };
    const n = C.expenseSplitCount(e);
    const ch = C.expenseChannel(e);
    const meta = '<span>' + esc(cat.name) + '</span>' + (C.expenseName(e) ? '<span class="dot-sep">·</span><span>' + esc(e.merchant) + '</span>' : '') + '<span class="dot-sep">·</span><span>' + esc(C.channelLabel(ch)) + '</span><span class="dot-sep">·</span><span>' + esc(C.paymentLabel(e.paymentMethod)) + '</span>' + (e.note ? '<span class="dot-sep">·</span><span>' + esc(e.note) + '</span>' : '');
    const tags = (n > 1 ? '<span class="split-tag" title="Split between ' + n + ' people">' + icon('users') + 'Split ' + n + ' · your share</span>' : '') + (e.recurringId ? '<span class="rec-tag" title="From a recurring plan">' + icon('repeat') + 'Recurring</span>' : '');
    const amt = C.formatEUR(C.expenseShareCents(e)) + (n > 1 ? '<small>of ' + C.formatEUR(C.expenseFullCents(e)) + '</small>' : '');
    return '<div class="expense-row" data-expense-id="' + esc(e.id) + '">' + catTile(cat) +
      '<div class="expense-info"><div class="expense-merchant"><span class="m-text" title="' + esc(C.expenseTitle(e)) + '">' + esc(C.expenseTitle(e)) + '</span>' + tags + '</div><div class="expense-meta">' + meta + '</div></div>' +
      '<div class="expense-right"><div class="expense-amt' + (n > 1 ? ' has-sub' : '') + '">' + amt + '</div><div class="expense-actions"><button class="icon-btn icon-btn-sm" type="button" data-action="edit-expense" data-id="' + esc(e.id) + '" aria-label="Edit expense: ' + esc(C.expenseTitle(e)) + '" title="Edit">' + icon('edit') + '</button><button class="icon-btn icon-btn-sm is-danger" type="button" data-action="delete-expense" data-id="' + esc(e.id) + '" aria-label="Delete expense: ' + esc(C.expenseTitle(e)) + '" title="Delete">' + icon('trash') + '</button></div></div></div>';
  }
  function renderExpenseResultsHTML(t) {
    const list = filterExpenses();
    const total = C.sumCents(list);
    const active = filtersAreActive();
    const clearBtn = active ? '<button class="btn btn-ghost btn-sm" type="button" data-action="clear-filters">' + icon('x') + ' Clear filters</button>' : '';
    const head = '<div class="results-head" id="results-head"><div class="results-summary" id="results-summary"><strong>' + list.length + '</strong> ' + (list.length === 1 ? 'expense' : 'expenses') + ' · total <strong>' + C.formatEUR(total) + '</strong></div><div class="results-actions" id="results-actions">' + clearBtn + '</div></div>';
    if (state.expenses.length === 0) {
      const sampleActive = !!(state.meta && state.meta.sample && state.meta.sample.active);
      return head + '<div class="card"><div class="empty" style="padding:46px 16px"><div class="empty-ico">' + icon('expenses') + '</div><h3>No expenses yet</h3><p>Add your first expense — it takes a few seconds. Or load sample data to explore the app first.</p><div class="empty-actions"><button class="btn btn-primary" type="button" data-action="open-add">' + icon('plus') + ' Add expense</button>' + (!sampleActive ? '<button class="btn btn-secondary" type="button" data-action="load-sample">' + icon('sparkles') + ' Load sample data</button>' : '') + '</div></div></div>';
    }
    if (list.length === 0) {
      return head + '<div class="card"><div class="empty" style="padding:44px 16px"><div class="empty-ico">' + icon('search') + '</div><h3>No matching expenses</h3><p>Try a different search, or clear the filters to see all entries again.</p><div class="empty-actions"><button class="btn btn-secondary" type="button" data-action="clear-filters">' + icon('x') + ' Clear filters</button></div></div></div>';
    }
    const visible = list.slice(0, ui.expenseLimit);
    const cm = C.categoryMap(state.categories);
    const groups = new Map();
    visible.forEach(e => { if (!groups.has(e.date)) groups.set(e.date, []); groups.get(e.date).push(e); });
    let html = '<div class="expense-groups">';
    groups.forEach((items, date) => {
      html += '<section class="expense-group"><div class="group-head"><div class="gh-date">' + dateGroupLabel(date, t) + '</div><div class="group-total">' + C.formatEUR(C.sumCents(items)) + '</div></div>' + items.map(e => expenseRowHTML(e, cm)).join('') + '</section>';
    });
    html += '</div>';
    if (list.length > visible.length) {
      const remaining = list.length - visible.length;
      html += '<div class="load-more-wrap"><button class="btn btn-secondary" type="button" data-action="show-more-expenses">Show ' + Math.min(80, remaining) + ' more <span class="muted">(' + remaining + ' remaining)</span></button></div>';
    }
    return head + html;
  }
  function renderExpenseResults() {
    const box = $('#expenses-results');
    if (!box) return;
    box.innerHTML = renderExpenseResultsHTML(today());
    const clear = $('#search-clear');
    if (clear) clear.hidden = !ui.filters.query;
  }

  /* ================= CATEGORIES ================= */
  function renderCategories(t) {
    const cur = C.monthKeyFromISO(t);
    const stats = C.budgetStatuses(state.categories, state.expenses, cur, t);
    const statById = new Map(stats.items.map(x => [x.categoryId, x]));
    const monthList = C.expensesInMonth(state.expenses, cur, Number(t.slice(8, 10)));
    const spentBy = new Map(), countBy = new Map();
    monthList.forEach(e => { spentBy.set(e.categoryId, (spentBy.get(e.categoryId) || 0) + C.expenseShareCents(e)); countBy.set(e.categoryId, (countBy.get(e.categoryId) || 0) + 1); });
    const fixedCount = state.categories.filter(c => c.fixed).length;
    const budgetCount = state.categories.filter(c => c.budget > 0).length;
    const actions = '<button class="btn btn-primary" type="button" data-action="new-category">' + icon('plus') + ' New category</button>';
    const chips = '<div class="cat-summary"><span class="summary-chip">' + icon('tag') + '<strong>' + state.categories.length + '</strong> categories</span><span class="summary-chip"><strong>' + fixedCount + '</strong> fixed</span><span class="summary-chip"><strong>' + budgetCount + '</strong> with a budget</span><span class="summary-chip">' + icon('wallet') + 'Spending shown for ' + esc(C.monthLabel(cur)) + ' so far</span></div>';
    const rows = state.categories.map(cat => {
      const spent = spentBy.get(cat.id) || 0;
      const count = countBy.get(cat.id) || 0;
      const hasBudget = cat.budget > 0;
      const st = statById.get(cat.id);
      let spendHtml;
      if (hasBudget && st) {
        const width = Math.min(100, Math.max(0, st.pct));
        let sub;
        if (st.status === 'over') sub = st.overByCents > 0 ? 'Over by ' + C.formatEUR(st.overByCents) : 'Budget reached';
        else if (st.status === 'near') sub = C.formatEUR(Math.max(0, st.remainingCents)) + ' left · near limit';
        else sub = C.formatEUR(Math.max(0, st.remainingCents)) + ' left';
        spendHtml = '<div class="cs-top"><span><strong>' + C.formatEUR(spent) + '</strong> of ' + C.formatEUR(cat.budget) + '</span><span class="' + st.status + '">' + C.formatPercent(st.pct) + '</span></div><div class="progress thin ' + (st.status === 'ok' ? '' : st.status) + '" role="img" aria-label="' + esc(cat.name + ': ' + C.formatPercent(st.pct) + ' of budget used') + '"><i style="width:' + width.toFixed(1) + '%"></i></div><div class="cs-sub ' + (st.status === 'ok' ? '' : st.status) + '">' + esc(sub) + '</div>';
      } else {
        spendHtml = '<div class="cs-top"><span><strong>' + C.formatEUR(spent) + '</strong> spent this month</span></div><div class="cs-sub">No budget set — enter one to track it.</div>';
      }
      return '<div class="cat-row" data-cat-id="' + esc(cat.id) + '">' +
        '<div class="cat-ident">' + catTile(cat) + '<div class="cat-ident-text"><div class="cat-row-name">' + esc(cat.name) + '</div><div class="cat-row-meta"><span class="cat-kind ' + (cat.fixed ? 'fixed' : 'variable') + '">' + (cat.fixed ? 'Fixed' : 'Variable') + '</span><span>' + count + ' ' + (count === 1 ? 'expense' : 'expenses') + ' this month</span></div></div></div>' +
        '<div class="cat-budget"><span class="field-inline-label">Budget / month</span><div class="budget-input"><input class="budget-input-field" type="text" inputmode="decimal" autocomplete="off" spellcheck="false" value="' + (hasBudget ? C.formatAmountPlain(cat.budget) : '') + '" placeholder="No budget" data-cat-id="' + esc(cat.id) + '" aria-label="Monthly budget for ' + esc(cat.name) + '"><span class="cur">€</span></div></div>' +
        '<div class="cat-spend">' + spendHtml + '</div>' +
        '<div class="cat-actions"><button class="icon-btn icon-btn-sm" type="button" data-action="edit-category" data-id="' + esc(cat.id) + '" aria-label="Edit category ' + esc(cat.name) + '" title="Edit category">' + icon('edit') + '</button><button class="icon-btn icon-btn-sm is-danger" type="button" data-action="delete-category" data-id="' + esc(cat.id) + '"' + (state.categories.length <= 1 ? ' disabled' : '') + ' aria-label="Delete category ' + esc(cat.name) + '" title="' + (state.categories.length <= 1 ? 'Keep at least one category' : 'Delete category') + '">' + icon('trash') + '</button></div></div>';
    }).join('');
    const billsNote = '<p class="cat-bills-note">' + icon('info') + '<span>Expenses in Rent (Miete), Utilities (Nebenkosten, electricity), Internet &amp; Phone and Insurance count as fixed bills. They appear in their own section on Overview and do not add to your Spent total. The Total bills block below them adds all bills and all other spending together.</span></p>';
    return pageHead('Categories', 'Add, rename or remove categories, mark fixed costs, and set a monthly budget for each.', actions) + chips + '<div class="card cat-card"><div class="cat-table-head"><span>Category</span><span>Monthly budget</span><span>' + esc(C.monthNameShort(cur)) + ' so far</span><span></span></div>' + rows + '</div>' + billsNote;
  }

  /* ================= DATA ================= */
  function renderDataView(t) {
    const sampleActive = !!(state.meta && state.meta.sample && state.meta.sample.active);
    const sampleCount = state.expenses.filter(e => e.sample).length;
    const sampleRec = state.recurring.filter(r => r.sample).length;
    const hosted = isHostedSite();
    const bank = '<section class="card data-card"><div class="data-icon">' + icon('upload') + '</div><h2>Import bank CSV</h2><p>Bring in a German bank export: semicolons, comma decimals and DD.MM.YYYY dates. Match the columns (an optional expense-name column is supported), check the preview, then skip income and duplicates automatically. Categories are suggested from places you have used before.</p><div class="data-actions"><button class="btn btn-primary" type="button" data-action="open-import">' + icon('upload') + ' Import bank CSV</button></div></section>';
    const exp = '<section class="card data-card"><div class="data-icon">' + icon('download') + '</div><h2>Export</h2><p>Download a CSV for spreadsheets (expense name, full amount, your share, split count and place type) or a complete JSON backup with categories, budgets, recurring plans and settings.</p><div class="data-meta">' + state.expenses.length + ' ' + (state.expenses.length === 1 ? 'expense' : 'expenses') + ' · ' + state.recurring.length + ' recurring ' + (state.recurring.length === 1 ? 'plan' : 'plans') + ' · ' + state.categories.length + ' categories</div><div class="data-actions"><button class="btn btn-secondary" type="button" data-action="export-csv">' + icon('file') + ' Export CSV</button><button class="btn btn-secondary" type="button" data-action="export-json">' + icon('download') + ' JSON backup</button></div></section>';
    const restore = '<section class="card data-card"><div class="data-icon">' + icon('rotate-ccw') + '</div><h2>Restore backup</h2><p>Load a Saldo JSON backup from this or another browser. This replaces all current data, so export a backup of your current data first if you need it.</p><div class="data-actions"><button class="btn btn-secondary" type="button" data-action="restore-json">' + icon('upload') + ' Choose backup file</button></div></section>';
    const sample = sampleActive
      ? '<section class="card data-card"><div class="data-icon">' + icon('sparkles') + '</div><h2>Sample data</h2><span class="sample-status">' + icon('check') + 'Sample data is loaded</span><p>Explore the app with realistic example months. Remove it at any time — your own entries, budgets and categories are kept.</p><div class="data-meta">' + sampleCount + ' sample ' + (sampleCount === 1 ? 'expense' : 'expenses') + ' · ' + sampleRec + ' sample recurring ' + (sampleRec === 1 ? 'plan' : 'plans') + '</div><div class="data-actions"><button class="btn btn-danger" type="button" data-action="remove-sample">' + icon('trash') + ' Remove sample data</button></div></section>'
      : '<section class="card data-card"><div class="data-icon">' + icon('sparkles') + '</div><h2>Sample data</h2><p>Not sure where to start? Load twelve months of realistic example expenses, budgets and recurring plans. Every sample entry is marked and can be removed in one click.</p><div class="data-actions"><button class="btn btn-secondary" type="button" data-action="load-sample">' + icon('sparkles') + ' Load sample data</button></div></section>';
    const reset = '<section class="card data-card data-card-wide"><div style="display:flex;gap:16px;align-items:flex-start;flex-wrap:wrap"><div class="data-icon" style="margin-bottom:0;background:var(--danger-bg);color:var(--danger)">' + icon('trash') + '</div><div style="flex:1;min-width:220px"><h2>Clear all data</h2><p>Delete every expense, recurring plan, budget and custom category, and restore the default categories. This cannot be undone — export a JSON backup first.</p></div><div class="data-actions" style="margin:0;padding:0;align-self:center"><button class="btn btn-danger-ghost" type="button" data-action="clear-all-data">' + icon('trash') + ' Clear all data</button></div></div></section>';
    const user = ui.serverInfo && ui.serverInfo.user;
    const signedIn = user && (user.name || user.email) ? 'Signed in as <strong>' + esc(user.name || user.email) + '</strong>' + (user.name && user.email ? ' (' + esc(user.email) + ')' : '') + '. ' : 'Signed in with Freebuff. ';
    const accountCard = hosted
      ? '<section class="card data-card data-card-wide account-card"><div class="data-icon">' + icon('shield') + '</div><div class="account-copy"><h2>Account &amp; sync</h2><p>' + signedIn + 'Your expenses and budgets are stored in your private account and sync between your phone and laptop.</p></div><form method="post" action="/auth/freebuff/signout" class="signout-form"><input type="hidden" name="returnTo" value="/"><button class="btn btn-secondary" type="submit">Sign out</button></form></section>'
      : '';
    const bannerTitle = ui.sync.mode !== 'http' ? 'Your data stays in this browser.' : (hosted ? 'Saved in your private account.' : 'Saved on this computer and shared with your phone.');
    const banner = '<div class="storage-banner"><span class="sb-ico">' + icon('shield') + '</span><div><strong>' + bannerTitle + '</strong> <span id="sync-banner-extra">' + esc(syncBannerExtra()) + '</span> Download a JSON backup from time to time.</div></div>';
    return pageHead('Data', 'Import, export and back up your expenses.', '') + banner + '<div class="data-grid">' + accountCard + bank + exp + restore + sample + reset + '</div><p class="data-meta" style="margin-top:18px;text-align:center">Keyboard shortcuts: <kbd class="kbd">N</kbd> new expense · <kbd class="kbd">/</kbd> search expenses · <kbd class="kbd">Esc</kbd> close dialog</p>';
  }

  /* ================= MODALS & CONFIRM ================= */
  function openModal(html, meta) {
    if (!ui.modal) lastFocus = document.activeElement;
    const root = $('#modal-root');
    root.innerHTML = html;
    ui.modal = meta;
    document.body.classList.add('modal-open');
    const target = $('[data-autofocus]', root) || $('.modal', root);
    requestAnimationFrame(() => { if (target && document.contains(target)) { try { target.focus({ preventScroll: true }); } catch (e) { /* noop */ } } });
  }
  function closeModal() {
    const root = $('#modal-root');
    root.innerHTML = '';
    document.body.classList.remove('modal-open');
    ui.modal = null;
    ui.importWizard = null;
    const restore = lastFocus;
    lastFocus = null;
    if (restore && document.contains(restore) && !restore.closest('#modal-root')) { try { restore.focus({ preventScroll: true }); } catch (e) { /* noop */ } }
    // Syncs are paused while a dialog is open, so catch up with the other device now.
    if (ui.sync.mode === 'http' && !ui.modal) setTimeout(() => { if (!ui.modal) pullServerState(false); }, 40);
  }
  function trapTab(e) {
    const modal = $('#modal-root .modal');
    if (!modal) return;
    const items = $$('a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])', modal).filter(el => el.offsetParent !== null);
    if (!items.length) { e.preventDefault(); modal.focus(); return; }
    const first = items[0], last = items[items.length - 1];
    if (e.shiftKey && (document.activeElement === first || !modal.contains(document.activeElement))) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }
  function closeButton() { return '<button class="icon-btn modal-close" type="button" data-action="close-modal" aria-label="Close dialog" title="Close">' + icon('x') + '</button>'; }

  function openConfirm(opts) {
    const tone = opts.tone || 'danger';
    const html = '<div class="modal-overlay"><div class="modal modal-sm" role="alertdialog" aria-modal="true" aria-labelledby="modal-title" tabindex="-1">' +
      '<div class="modal-header simple"><h2 class="modal-title" id="modal-title" style="font-size:23px">' + esc(opts.title) + '</h2>' + closeButton() + '</div>' +
      '<div class="confirm-body"><span class="confirm-ico"' + (tone === 'info' ? ' style="background:var(--accent-soft);color:var(--accent)"' : '') + '>' + icon(tone === 'info' ? 'info' : 'alert') + '</span><div class="confirm-text">' + opts.messageHTML + '</div></div>' +
      '<div class="modal-footer"><button class="btn btn-ghost" type="button" data-action="close-modal">' + esc(opts.cancelLabel || 'Cancel') + '</button><button class="btn ' + (tone === 'danger' ? 'btn-danger-solid' : 'btn-primary') + '" type="button" data-action="confirm-accept" data-autofocus>' + esc(opts.confirmLabel || 'Confirm') + '</button></div></div></div>';
    openModal(html, { type: 'confirm', onConfirm: opts.onConfirm });
  }

  /* ================= EXPENSE DRAWER ================= */
  function paymentRadiosHTML(selected) {
    return C.PAYMENT_METHODS.map(p => '<label class="payment-opt"><input type="radio" name="payment" value="' + p.id + '"' + (selected === p.id ? ' checked' : '') + '><span>' + esc(p.label) + '</span></label>').join('');
  }
  function channelRadiosHTML(selected, fieldName) {
    const nm = fieldName || 'channel';
    return C.CHANNELS.map(ch => '<label class="payment-opt"><input type="radio" name="' + nm + '" value="' + ch.id + '"' + (selected === ch.id ? ' checked' : '') + '><span>' + esc(ch.label) + '</span></label>').join('');
  }
  /** Place names from saved expenses, newest first, for the datalist suggestions. */
  function recentPlaces(limit) {
    const seen = new Set(), out = [];
    C.sortExpenses(state.expenses, 'newest').forEach(e => {
      const key = C.normalizeText(e.merchant);
      if (!key || seen.has(key)) return;
      seen.add(key);
      out.push(C.cleanText(e.merchant, 100));
    });
    return out.slice(0, limit || 40);
  }
  function openExpenseModal(opts) {
    opts = opts || {};
    const mode = opts.mode === 'edit' ? 'edit' : 'add';
    let form, expenseId = null, repeat = opts.repeat || 'none';
    if (mode === 'edit') {
      const e = state.expenses.find(x => x.id === opts.id);
      if (!e) { showToast('This expense no longer exists.', { duration: 3000 }); return; }
      expenseId = e.id;
      const n = C.expenseSplitCount(e);
      form = {
        amount: C.formatAmountPlain(C.expenseFullCents(e)), name: C.expenseName(e), merchant: e.merchant, date: C.formatDateDE(e.date), categoryId: e.categoryId,
        channel: C.expenseChannel(e), splitCount: n > 1 ? String(n) : '', paymentMethod: e.paymentMethod, note: e.note || ''
      };
    } else {
      const lastCat = state.categories.some(c => c.id === state.settings.lastCategoryId) ? state.settings.lastCategoryId : null;
      const defaultCat = (opts.prefill && state.categories.some(c => c.id === opts.prefill.categoryId)) ? opts.prefill.categoryId : (opts.categoryId || lastCat || (state.categories.find(c => c.id === 'groceries') || state.categories[0]).id);
      const defaultPay = (opts.prefill && C.isValidPayment(opts.prefill.paymentMethod)) ? opts.prefill.paymentMethod : (opts.paymentMethod || (C.isValidPayment(state.settings.lastPaymentMethod) ? state.settings.lastPaymentMethod : 'debit'));
      const defaultChannel = opts.prefill ? C.expenseChannel(opts.prefill) : (C.isValidChannel(state.settings.lastChannel) ? state.settings.lastChannel : 'store');
      const prefillSplit = opts.prefill ? C.expenseSplitCount(opts.prefill) : 1;
      form = {
        amount: opts.prefill ? C.formatAmountPlain(C.expenseFullCents(opts.prefill)) : (opts.amount || ''),
        name: opts.prefill ? (C.expenseName(opts.prefill) || '') : '',
        merchant: opts.prefill ? opts.prefill.merchant : (opts.merchant || ''),
        date: C.formatDateDE(today()),
        categoryId: defaultCat, channel: defaultChannel,
        splitCount: prefillSplit > 1 ? String(prefillSplit) : '',
        paymentMethod: defaultPay,
        note: opts.prefill ? (opts.prefill.note || '') : ''
      };
    }
    if (!ui.modal) lastFocus = document.activeElement;
    ui.modal = { type: 'expense', mode, expenseId, form, repeat };
    renderExpenseModal(opts.title || '');
  }
  function renderExpenseModal(titleOverride) {
    const m = ui.modal;
    if (!m || m.type !== 'expense') return;
    const f = m.form, isEdit = m.mode === 'edit';
    const splitOn = Number(f.splitCount) > 1;
    let recBanner = '';
    if (isEdit) {
      const e = state.expenses.find(x => x.id === m.expenseId);
      if (e && e.recurringId) {
        const tpl = state.recurring.find(r => r.id === e.recurringId);
        recBanner += '<div class="form-banner accent">' + icon('repeat') + '<div><strong>This is a recurring expense.</strong> Changes here affect only this entry.' + (tpl ? ' <button type="button" data-action="edit-recurring" data-id="' + esc(tpl.id) + '">Edit the series</button>' : '') + '</div></div>';
      }
    }
    const title = titleOverride || (isEdit ? 'Edit expense' : 'Add expense');
    const sub = isEdit ? 'Update this expense. You can also delete it and undo afterwards.' : 'Amount first, then what it was, where and how it was split.';
    const pickerCats = state.categories.slice().sort((a, b) => (a.fixed ? 1 : 0) - (b.fixed ? 1 : 0));
    const catPicker = pickerCats.map(c => '<label class="cat-opt"><input type="radio" name="category" value="' + esc(c.id) + '"' + (f.categoryId === c.id ? ' checked' : '') + '><span class="cat-chip"><i style="--cat-color:' + esc(c.color) + '"></i>' + esc(c.name) + '</span></label>').join('');
    const places = recentPlaces(40).map(name => '<option value="' + esc(name) + '"></option>').join('');
    const repeatOpts = '<option value="none"' + (m.repeat === 'none' ? ' selected' : '') + '>Does not repeat</option>' + Object.keys(C.FREQUENCIES).map(k => '<option value="' + k + '"' + (m.repeat === k ? ' selected' : '') + '>' + C.FREQUENCIES[k].label + '</option>').join('');
    const body = '<form id="expense-form" novalidate autocomplete="off"><div class="form-grid">' + recBanner +
      '<div class="field" data-field="amount"><label for="ef-amount">Amount you paid</label><div class="amount-field"><input class="amount-input" id="ef-amount" name="amount" type="text" inputmode="decimal" placeholder="0,00" value="' + esc(f.amount) + '" data-autofocus aria-describedby="ef-amount-err"><span class="amount-cur">€</span></div><div class="field-error" id="ef-amount-err"></div><div class="field-hint">Both 12,50 and 12.50 work.</div></div>' +
      '<div class="field" data-field="name"><label for="ef-name">Expense name</label><input class="input" id="ef-name" name="name" type="text" maxlength="100" placeholder="e.g. banana milk, coffee, rent" value="' + esc(f.name) + '" autocomplete="off"><div class="field-hint">Optional. What you bought or paid for, e.g. banana milk. It becomes the title; if empty, the store name is shown.</div><div class="field-error"></div></div>' +
      '<div class="field" data-field="merchant"><label for="ef-merchant">Where did you spend?</label><input class="input" id="ef-merchant" name="merchant" type="text" maxlength="100" placeholder="e.g. REWE, Amazon, Café Mint" value="' + esc(f.merchant) + '" list="ef-places" autocomplete="off"><datalist id="ef-places">' + places + '</datalist><div class="field-hint">Store name, restaurant or online platform.</div><div class="field-error"></div></div>' +
      '<div class="field" data-field="channel"><span class="field-label" id="ef-channel-label">Place type</span><div class="payment-options" role="radiogroup" aria-labelledby="ef-channel-label">' + channelRadiosHTML(f.channel) + '</div><div class="field-error"></div></div>' +
      '<div class="field-row"><div class="field" data-field="date"><label for="ef-date">Date</label><input class="input" id="ef-date" name="date" type="text" inputmode="numeric" maxlength="10" placeholder="DD.MM.YYYY" value="' + esc(f.date) + '" autocomplete="off"><div class="date-quick"><button class="quick-chip" type="button" data-action="set-date" data-offset="0">Today</button><button class="quick-chip" type="button" data-action="set-date" data-offset="-1">Yesterday</button></div><div class="field-error"></div></div>' +
      '<div class="field" data-field="payment"><span class="field-label" id="ef-pay-label">Payment method</span><div class="payment-options" role="radiogroup" aria-labelledby="ef-pay-label">' + paymentRadiosHTML(f.paymentMethod) + '</div><div class="field-error"></div></div></div>' +
      '<div class="field" data-field="category"><span class="field-label" id="ef-cat-label">Category</span><div class="cat-picker" role="radiogroup" aria-labelledby="ef-cat-label">' + catPicker + '</div><div class="field-error"></div></div>' +
      '<div class="field split-field" data-field="split"><span class="field-label" id="ef-split-label">Split this expense?</span><div class="payment-options" role="radiogroup" aria-labelledby="ef-split-label"><label class="payment-opt"><input type="radio" name="split" value="one"' + (!splitOn ? ' checked' : '') + '><span>Only me</span></label><label class="payment-opt"><input type="radio" name="split" value="multi"' + (splitOn ? ' checked' : '') + '><span>Split with others</span></label></div>' +
      '<div class="split-box" id="ef-split-box"' + (splitOn ? '' : ' hidden') + '><label for="ef-split-count">Number of people, including you</label><div class="split-input-row"><input class="input split-count" id="ef-split-count" name="splitCount" type="number" min="2" max="100" step="1" inputmode="numeric" placeholder="e.g. 4" value="' + (splitOn ? esc(f.splitCount) : '') + '"><div class="split-preview" id="ef-split-preview" aria-live="polite"></div></div></div>' +
      '<div class="field-hint">Fill in 4 to count only 1/4 of the amount in your spending. The full amount stays saved in the entry.</div><div class="field-error"></div></div>' +
      (isEdit ? '' : '<div class="field" data-field="repeat"><label for="ef-repeat">Repeat</label><select class="select" id="ef-repeat" name="repeat">' + repeatOpts + '</select><div class="repeat-hint" id="ef-repeat-hint"></div></div>') +
      '<div class="field" data-field="note"><label for="ef-note">Note <span class="opt">optional</span></label><textarea class="textarea" id="ef-note" name="note" maxlength="400" placeholder="e.g. weekly shop, dinner with friends">' + esc(f.note) + '</textarea></div>' +
      '</div></form>';
    const primaryLabel = isEdit ? 'Save changes' : (m.repeat !== 'none' ? 'Save recurring expense' : 'Add expense');
    const footer = '<div class="modal-footer">' + (isEdit
      ? '<div class="foot-left"><button class="btn btn-danger-ghost" type="button" data-action="delete-expense" data-id="' + esc(m.expenseId) + '">' + icon('trash') + ' Delete</button><button class="btn btn-ghost" type="button" data-action="duplicate-expense" data-id="' + esc(m.expenseId) + '">Duplicate</button></div>'
      : '') + '<button class="btn btn-ghost" type="button" data-action="close-modal">Cancel</button>' + (isEdit ? '' : '<button class="btn btn-secondary" id="ef-another" type="submit" form="expense-form" name="intent" value="another">Save &amp; add another</button>') + '<button class="btn btn-primary btn-lg" id="ef-primary" type="submit" form="expense-form" name="intent" value="save">' + primaryLabel + '</button></div>';
    const shell = '<div class="modal-overlay is-drawer"><div class="modal is-drawer" role="dialog" aria-modal="true" aria-labelledby="modal-title" tabindex="-1"><div class="modal-header"><div><h2 class="modal-title" id="modal-title">' + esc(title) + '</h2><p class="modal-sub">' + sub + '</p></div>' + closeButton() + '</div><div class="modal-body">' + body + '</div>' + footer + '</div></div>';
    openModal(shell, ui.modal);
    updateRepeatHint();
    updateSplitPreview();
  }
  function updateSplitPreview(kind) {
    const p = kind === 'rf' ? 'rf' : 'ef';
    const box = $('#' + p + '-split-box'), prev = $('#' + p + '-split-preview');
    const multi = document.querySelector('input[name="' + (p === 'rf' ? 'rf-split' : 'split') + '"][value="multi"]');
    const sharing = !!(multi && multi.checked);
    if (box) box.hidden = !sharing;
    if (!prev) return;
    if (!sharing) { prev.textContent = ''; return; }
    const amtEl = $('#' + p + '-amount'), countEl = $('#' + p + '-split-count');
    const cents = amtEl ? C.parseAmountToCents(amtEl.value) : null;
    const n = countEl ? Number(countEl.value) : NaN;
    if (!Number.isFinite(n) || n < 2 || Math.round(n) !== n || n > 100) { prev.textContent = 'Enter how many people share this expense (2–100).'; prev.className = 'split-preview is-muted'; return; }
    if (cents === null || cents <= 0) { prev.textContent = 'Enter the amount to see your share.'; prev.className = 'split-preview is-muted'; return; }
    const people = Math.round(n);
    const share = C.expenseShareCents({ amount: cents / 100, splitCount: people });
    const others = cents - share;
    prev.innerHTML = 'Your share <strong>' + C.formatEUR(share) + '</strong> · ' + (people - 1) + ' ' + (people - 1 === 1 ? 'other pays' : 'others pay') + ' ' + C.formatEUR(others);
    prev.className = 'split-preview';
  }
  function updateExpenseFooterActions() {
    const sel = $('#ef-repeat'), another = $('#ef-another'), primary = $('#ef-primary');
    if (!sel || !primary) return;
    const isRecurring = sel.value !== 'none' && !!C.FREQUENCIES[sel.value];
    if (another) another.hidden = isRecurring;
    primary.textContent = isRecurring ? 'Save recurring expense' : 'Add expense';
  }
  function updateRepeatHint() {
    const sel = $('#ef-repeat'), hint = $('#ef-repeat-hint');
    if (!sel || !hint) return;
    updateExpenseFooterActions();
    const rep = sel.value;
    if (rep === 'none' || !C.FREQUENCIES[rep]) { hint.innerHTML = ''; return; }
    const dateISO = C.parseDateFlexible(($('#ef-date') || {}).value || '');
    if (!dateISO) { hint.textContent = 'Enter a valid date to see the schedule.'; return; }
    const t = today(), freq = C.FREQUENCIES[rep];
    if (dateISO > t) { hint.innerHTML = '<strong>First charge:</strong> ' + C.formatDateDE(dateISO) + ' — scheduled, not added yet.'; return; }
    const tpl = { frequency: rep, startDate: dateISO, nextIndex: 0 };
    const k = C.nextIndexAfter(tpl, t);
    const next = C.recurringDueDate(tpl, k);
    const added = k === 1 ? 'The occurrence on ' + C.formatDateDE(dateISO) + ' is added now.' : k + ' occurrences from ' + C.formatDateDE(dateISO) + ' through today are added now.';
    hint.innerHTML = added + ' <strong>Next:</strong> ' + C.formatDateDE(next) + ' (' + freq.label.toLowerCase() + ').';
  }
  function setFieldError(form, name, message) {
    const field = $('[data-field="' + name + '"]', form);
    if (!field) return;
    field.classList.toggle('has-error', !!message);
    const err = $('.field-error', field);
    if (err) err.textContent = message || '';
    const input = field.querySelector('input:not([type="radio"]), select, textarea');
    if (input) { if (message) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid'); }
  }
  function validateExpenseForm() {
    const form = $('#expense-form');
    const errors = {};
    const val = { amount: $('#ef-amount').value, name: $('#ef-name') ? $('#ef-name').value : '', merchant: $('#ef-merchant').value, date: $('#ef-date').value, note: $('#ef-note').value };
    const catEl = form.querySelector('input[name="category"]:checked');
    val.categoryId = catEl ? catEl.value : '';
    const chEl = form.querySelector('input[name="channel"]:checked');
    val.channel = chEl ? chEl.value : '';
    const payEl = form.querySelector('input[name="payment"]:checked');
    val.paymentMethod = payEl ? payEl.value : '';
    const splitEl = form.querySelector('input[name="split"]:checked');
    const splitMode = splitEl ? splitEl.value : 'one';
    let splitCount = 1;
    const cents = C.parseAmountToCents(val.amount);
    if (val.amount.trim() === '') errors.amount = 'Enter an amount.';
    else if (cents === null || cents <= 0) errors.amount = 'Enter a valid amount, e.g. 12,50 or 12.50.';
    const merchant = C.cleanText(val.merchant, 100);
    if (!merchant) errors.merchant = 'Add where you spent it: store name, restaurant or online platform.';
    const dateISO = C.parseDateFlexible(val.date);
    const t = today();
    const repeatEl = $('#ef-repeat');
    const addRepeat = repeatEl ? repeatEl.value : 'none';
    const futureRecurringAllowed = !!(ui.modal && ui.modal.mode === 'add') && addRepeat !== 'none' && !!C.FREQUENCIES[addRepeat];
    if (!dateISO) errors.date = 'Enter a date as DD.MM.YYYY.';
    else if (dateISO > t && !futureRecurringAllowed) errors.date = 'Date cannot be in the future.';
    if (!state.categories.some(c => c.id === val.categoryId)) errors.category = 'Choose a category.';
    if (!C.isValidChannel(val.channel)) errors.channel = 'Choose a place type.';
    if (splitMode === 'multi') {
      const countEl = $('#ef-split-count');
      const raw = countEl ? countEl.value.trim() : '';
      const n = Number(raw);
      if (raw === '' || !Number.isFinite(n) || Math.round(n) !== n || n < 2 || n > 100) errors.split = 'Enter how many people share this expense (2–100).';
      else splitCount = Math.round(n);
    }
    if (!C.isValidPayment(val.paymentMethod)) errors.payment = 'Choose a payment method.';
    ['amount', 'merchant', 'date', 'category', 'channel', 'split', 'payment'].forEach(k => setFieldError(form, k, errors[k] || ''));
    if (Object.keys(errors).length) {
      const first = Object.keys(errors)[0];
      const map = { amount: '#ef-amount', merchant: '#ef-merchant', date: '#ef-date', category: 'input[name="category"]', channel: 'input[name="channel"]', split: '#ef-split-count', payment: 'input[name="payment"]' };
      const el = $(map[first], form); if (el) el.focus();
      return null;
    }
    return { amountCents: cents, name: C.cleanText(val.name, 100), merchant, dateISO, categoryId: val.categoryId, channel: val.channel, splitCount, paymentMethod: val.paymentMethod, note: C.cleanText(val.note, 400) };
  }
  function applyExpenseFields(exp, v) {
    exp.amount = v.amountCents / 100; exp.date = v.dateISO; exp.categoryId = v.categoryId; exp.merchant = v.merchant; exp.paymentMethod = v.paymentMethod; exp.note = v.note;
    if (v.name) exp.name = v.name; else delete exp.name;
    if (v.channel !== 'store') exp.channel = v.channel; else delete exp.channel;
    if (v.splitCount > 1) exp.splitCount = v.splitCount; else delete exp.splitCount;
  }
  function afterExpenseChange(dateISO, toastMsg, resetFilters) {
    const mk = dateISO.slice(0, 7), cur = monthNow();
    if ((ui.tab === 'overview' || ui.tab === 'insights') && mk <= cur) ui.viewMonth = mk;
    if (ui.tab === 'expenses') {
      if (resetFilters) { ui.filters.query = ''; ui.filters.categoryId = 'all'; ui.filters.payment = 'all'; ui.filters.channel = 'all'; ui.filters.month = 'all'; ui.filters.sort = 'newest'; }
      else if (ui.filters.month !== 'all' && ui.filters.month !== mk) ui.filters.month = 'all';
      ui.expenseLimit = 80;
    }
    renderView();
    showToast(toastMsg, { duration: 3000 });
  }
  function handleExpenseSubmit(e) {
    e.preventDefault();
    const m = ui.modal;
    if (!m || m.type !== 'expense') return;
    const v = validateExpenseForm();
    if (!v) return;
    const t = today();
    const intent = e.submitter && e.submitter.value ? e.submitter.value : 'save';
    if (m.mode === 'add') {
      const repEl = $('#ef-repeat');
      const repeat = repEl ? repEl.value : 'none';
      if (repeat && repeat !== 'none' && C.FREQUENCIES[repeat]) {
        const tpl = C.createRecurringTemplate({ amount: v.amountCents / 100, name: v.name, categoryId: v.categoryId, merchant: v.merchant, paymentMethod: v.paymentMethod, note: v.note, frequency: repeat, startDate: v.dateISO, nextIndex: 0, channel: v.channel, splitCount: v.splitCount });
        state.recurring.push(tpl);
        state.settings.lastCategoryId = v.categoryId; state.settings.lastPaymentMethod = v.paymentMethod; state.settings.lastChannel = v.channel;
        const added = C.runRecurring(state, t);
        const latestDate = state.expenses.filter(e => e.recurringId === tpl.id).reduce((m, e) => e.date > m ? e.date : m, v.dateISO);
        saveState();
        closeModal();
        const msg = added === 0 ? 'Recurring plan saved. First charge is scheduled for ' + C.formatDateDE(v.dateISO) + '.' : added === 1 ? 'Recurring expense added. Next: ' + C.formatDateDE(C.nextRecurringDue(tpl)) + '.' : added + ' recurring expenses added. Next: ' + C.formatDateDE(C.nextRecurringDue(tpl)) + '.';
        afterExpenseChange(added > 0 ? latestDate : v.dateISO, msg, true);
        return;
      }
      const exp = { id: C.makeId('exp'), createdAt: C.nowISOString() };
      applyExpenseFields(exp, v);
      state.expenses.push(exp);
      state.settings.lastCategoryId = v.categoryId; state.settings.lastPaymentMethod = v.paymentMethod; state.settings.lastChannel = v.channel;
      saveState();
      if (intent === 'another') {
        // Keep the drawer open for the next entry. Date, place, category, split and payment stay filled in.
        m.form = { amount: '', name: '', merchant: v.merchant, date: C.formatDateDE(v.dateISO), categoryId: v.categoryId, channel: v.channel, splitCount: v.splitCount > 1 ? String(v.splitCount) : '', paymentMethod: v.paymentMethod, note: '' };
        afterExpenseChange(v.dateISO, 'Expense added. Add another one.', false);
        renderExpenseModal('');
        const amt = $('#ef-amount'); if (amt) amt.focus();
        return;
      }
      closeModal();
      const shareNote = v.splitCount > 1 ? ' Your share: ' + C.formatEUR(C.expenseShareCents({ amount: v.amountCents / 100, splitCount: v.splitCount })) + '.' : '';
      afterExpenseChange(v.dateISO, 'Expense added.' + shareNote, true);
    } else {
      const exp = state.expenses.find(x => x.id === m.expenseId);
      if (!exp) { closeModal(); showToast('This expense no longer exists.', { duration: 3000 }); return; }
      applyExpenseFields(exp, v);
      state.settings.lastCategoryId = v.categoryId; state.settings.lastPaymentMethod = v.paymentMethod; state.settings.lastChannel = v.channel;
      saveState();
      closeModal();
      afterExpenseChange(v.dateISO, 'Expense updated.', false);
    }
  }
  function deleteExpense(id) {
    const idx = state.expenses.findIndex(x => x.id === id);
    if (idx < 0) return;
    const removed = state.expenses[idx];
    state.expenses.splice(idx, 1);
    saveState();
    if (ui.modal && ui.modal.type === 'expense') closeModal();
    renderView();
    showToast('Expense “' + C.expenseTitle(removed) + '” deleted.', {
      actionLabel: 'Undo', duration: 8000,
      onAction: () => {
        if (state.expenses.some(x => x.id === removed.id)) return;
        state.expenses.splice(Math.min(idx, state.expenses.length), 0, removed);
        saveState();
        renderView();
        showToast('Expense restored.', { duration: 3000 });
      }
    });
  }

  /* ================= RECURRING UI ================= */
  function openRecurringList() {
    const templates = state.recurring.slice().sort((a, b) => {
      if (a.active !== b.active) return a.active ? -1 : 1;
      const da = C.nextRecurringDue(a), db = C.nextRecurringDue(b);
      if (a.active && da !== db) return da < db ? -1 : 1;
      return String(C.expenseTitle(a)).localeCompare(String(C.expenseTitle(b)));
    });
    const cm = C.categoryMap(state.categories);
    let body;
    if (!templates.length) {
      body = '<div class="empty" style="padding:32px 12px"><div class="empty-ico">' + icon('repeat') + '</div><h3>No recurring expenses yet</h3><p>Add rent, subscriptions or your Deutschlandticket once, and Saldo adds them automatically on every due date — monthly, quarterly or yearly.</p><div class="empty-actions"><button class="btn btn-primary" type="button" data-action="new-recurring">' + icon('plus') + ' New recurring expense</button></div></div>';
    } else {
      body = '<div class="rec-list">' + templates.map(tpl => {
        const cat = cm.get(tpl.categoryId) || { name: 'Uncategorised', color: '#9A8F84' };
        const next = C.nextRecurringDue(tpl);
        const freq = C.frequencyLabel(tpl.frequency);
        const tplSplit = C.expenseSplitCount(tpl);
        const meta = esc(freq) + ' · ' + (tpl.active ? 'next <strong>' + C.formatDateDE(next) + '</strong>' : '<strong>Paused</strong>') + '<br>' + esc(cat.name) + (C.expenseName(tpl) ? ' · ' + esc(tpl.merchant) : '') + ' · ' + esc(C.channelLabel(C.expenseChannel(tpl))) + ' · ' + esc(C.paymentLabel(tpl.paymentMethod)) + (tplSplit > 1 ? ' · Split ' + tplSplit : '');
        return '<div class="rec-item' + (tpl.active ? '' : ' is-paused') + '">' + catTile(cat) +
          '<div class="rec-main"><div class="rec-name" title="' + esc(C.expenseTitle(tpl)) + '">' + esc(C.expenseTitle(tpl)) + '</div><div class="rec-meta">' + meta + '</div>' + (tpl.sample ? '<span class="pill pill-accent" style="margin-top:5px">Sample</span>' : '') + '</div>' +
          '<div class="rec-side"><div class="rec-amt">' + C.formatEUR(C.expenseShareCents(tpl)) + '<small>' + esc(freq) + (C.expenseSplitCount(tpl) > 1 ? ' · your share' : '') + '</small></div><div class="rec-actions">' +
          '<button class="icon-btn icon-btn-sm" type="button" data-action="toggle-recurring" data-id="' + esc(tpl.id) + '" aria-label="' + (tpl.active ? 'Pause' : 'Resume') + ' ' + esc(C.expenseTitle(tpl)) + '" title="' + (tpl.active ? 'Pause plan' : 'Resume plan') + '">' + icon(tpl.active ? 'pause' : 'play') + '</button>' +
          '<button class="icon-btn icon-btn-sm" type="button" data-action="edit-recurring" data-id="' + esc(tpl.id) + '" aria-label="Edit ' + esc(C.expenseTitle(tpl)) + '" title="Edit plan">' + icon('edit') + '</button>' +
          '<button class="icon-btn icon-btn-sm is-danger" type="button" data-action="delete-recurring" data-id="' + esc(tpl.id) + '" aria-label="Delete ' + esc(C.expenseTitle(tpl)) + '" title="Delete plan">' + icon('trash') + '</button>' +
          '</div></div></div>';
      }).join('') + '</div>';
    }
    const html = '<div class="modal-overlay"><div class="modal modal-lg" role="dialog" aria-modal="true" aria-labelledby="modal-title" tabindex="-1"><div class="modal-header"><div><h2 class="modal-title" id="modal-title">Recurring expenses</h2><p class="modal-sub">Due occurrences are added automatically, once each — no duplicates. Pause, edit or delete a plan at any time.</p></div>' + closeButton() + '</div><div class="modal-body">' + body + '</div><div class="modal-footer"><button class="btn btn-ghost" type="button" data-action="close-modal">Close</button>' + (templates.length ? '<button class="btn btn-primary" type="button" data-action="new-recurring">' + icon('plus') + ' New recurring</button>' : '') + '</div></div></div>';
    openModal(html, { type: 'recurring-list' });
  }
  function openRecurringEdit(id) {
    const tpl = state.recurring.find(r => r.id === id);
    if (!tpl) { showToast('This recurring plan no longer exists.', { duration: 3000 }); return; }
    const cat = state.categories.find(c => c.id === tpl.categoryId) || state.categories[0];
    const next = C.nextRecurringDue(tpl);
    const tplSplit = C.expenseSplitCount(tpl), tplSplitOn = tplSplit > 1;
    const catOpts = state.categories.map(c => '<option value="' + esc(c.id) + '"' + (c.id === tpl.categoryId ? ' selected' : '') + '>' + esc(c.name) + '</option>').join('');
    const freqOpts = Object.keys(C.FREQUENCIES).map(k => '<option value="' + k + '"' + (tpl.frequency === k ? ' selected' : '') + '>' + C.FREQUENCIES[k].label + '</option>').join('');
    const form = '<form id="recurring-form" novalidate autocomplete="off"><div class="form-grid">' +
      '<div class="rec-edit-head">' + catTile(cat, 'cat-tile-sm') + '<div><strong>' + esc(C.expenseTitle(tpl)) + '</strong><span>' + (tpl.active ? 'Next charge ' + C.formatDateDE(next) : 'Paused') + ' · ' + C.frequencyLabel(tpl.frequency) + '</span></div></div>' +
      '<div class="field" data-field="amount"><label for="rf-amount">Amount</label><div class="amount-field"><input class="amount-input" id="rf-amount" type="text" inputmode="decimal" placeholder="0,00" value="' + esc(C.formatAmountPlain(C.toCents(tpl.amount))) + '" data-autofocus><span class="amount-cur">€</span></div><div class="field-error"></div></div>' +
      '<div class="field" data-field="name"><label for="rf-name">Expense name</label><input class="input" id="rf-name" type="text" maxlength="100" placeholder="e.g. banana milk, rent" value="' + esc(C.expenseName(tpl)) + '" autocomplete="off"><div class="field-hint">Optional. What you bought or paid for, e.g. banana milk. Shown as the title; if empty, the store name is used.</div><div class="field-error"></div></div>' +
      '<div class="field" data-field="merchant"><label for="rf-merchant">Where did you spend?</label><input class="input" id="rf-merchant" type="text" maxlength="100" value="' + esc(tpl.merchant) + '"><div class="field-error"></div></div>' +
      '<div class="field" data-field="channel"><span class="field-label" id="rf-ch-label">Place type</span><div class="payment-options" role="radiogroup" aria-labelledby="rf-ch-label">' + channelRadiosHTML(C.expenseChannel(tpl), 'rf-channel') + '</div><div class="field-error"></div></div>' +
      '<div class="field split-field" data-field="split"><span class="field-label" id="rf-split-label">Split this expense?</span><div class="payment-options" role="radiogroup" aria-labelledby="rf-split-label"><label class="payment-opt"><input type="radio" name="rf-split" value="one"' + (!tplSplitOn ? ' checked' : '') + '><span>Only me</span></label><label class="payment-opt"><input type="radio" name="rf-split" value="multi"' + (tplSplitOn ? ' checked' : '') + '><span>Split with others</span></label></div>' +
      '<div class="split-box" id="rf-split-box"' + (tplSplitOn ? '' : ' hidden') + '><label for="rf-split-count">Number of people, including you</label><div class="split-input-row"><input class="input split-count" id="rf-split-count" type="number" min="2" max="100" step="1" inputmode="numeric" placeholder="e.g. 4" value="' + (tplSplitOn ? esc(String(tplSplit)) : '') + '"><div class="split-preview" id="rf-split-preview" aria-live="polite"></div></div></div>' +
      '<div class="field-hint">Fill in 4 to count only 1/4 of the amount in your spending. The full amount stays saved in the plan.</div><div class="field-error"></div></div>' +
      '<div class="field-row"><div class="field" data-field="date"><label for="rf-date">Start date</label><input class="input" id="rf-date" type="text" inputmode="numeric" maxlength="10" placeholder="DD.MM.YYYY" value="' + C.formatDateDE(tpl.startDate) + '"><div class="field-error"></div></div><div class="field" data-field="category"><label for="rf-category">Category</label><select class="select" id="rf-category">' + catOpts + '</select><div class="field-error"></div></div></div>' +
      '<div class="field-row"><div class="field" data-field="frequency"><label for="rf-frequency">Repeats</label><select class="select" id="rf-frequency">' + freqOpts + '</select><div class="field-error"></div></div><div class="field" data-field="payment"><span class="field-label" id="rf-pay-label">Payment method</span><div class="payment-options" role="radiogroup" aria-labelledby="rf-pay-label">' + paymentRadiosHTML(tpl.paymentMethod) + '</div><div class="field-error"></div></div></div>' +
      '<div class="field" data-field="note"><label for="rf-note">Note <span class="opt">optional</span></label><textarea class="textarea" id="rf-note" maxlength="400">' + esc(tpl.note || '') + '</textarea></div>' +
      '<div class="form-banner">' + icon('info') + '<div>Future charges use these details. If you change the start date or rhythm, the new schedule starts after today; expenses already added stay.</div></div>' +
      '</div></form>';
    const html = '<div class="modal-overlay"><div class="modal modal-md" role="dialog" aria-modal="true" aria-labelledby="modal-title" tabindex="-1"><div class="modal-header"><div><h2 class="modal-title" id="modal-title">Edit recurring expense</h2><p class="modal-sub">Update the plan for future occurrences.</p></div>' + closeButton() + '</div><div class="modal-body">' + form + '</div><div class="modal-footer"><div class="foot-left"><button class="btn btn-danger-ghost" type="button" data-action="delete-recurring" data-id="' + esc(tpl.id) + '">' + icon('trash') + ' Delete plan</button></div><button class="btn btn-ghost" type="button" data-action="close-modal">Cancel</button><button class="btn btn-primary" type="submit" form="recurring-form">Save changes</button></div></div></div>';
    openModal(html, { type: 'recurring-edit', id: tpl.id });
    updateSplitPreview('rf');
  }
  function handleRecurringSubmit(e) {
    e.preventDefault();
    const m = ui.modal;
    if (!m || m.type !== 'recurring-edit') return;
    const tpl = state.recurring.find(r => r.id === m.id);
    if (!tpl) { closeModal(); return; }
    const form = $('#recurring-form'), errors = {};
    const amountRaw = $('#rf-amount').value, expenseName = C.cleanText($('#rf-name') ? $('#rf-name').value : '', 100), merchant = C.cleanText($('#rf-merchant').value, 100), dateRaw = $('#rf-date').value;
    const categoryId = $('#rf-category').value, frequency = $('#rf-frequency').value, note = C.cleanText($('#rf-note').value, 400);
    const payEl = form.querySelector('input[name="payment"]:checked');
    const paymentMethod = payEl ? payEl.value : '';
    const chEl = form.querySelector('input[name="rf-channel"]:checked');
    const channel = chEl ? chEl.value : '';
    const splitEl = form.querySelector('input[name="rf-split"]:checked');
    const splitMode = splitEl ? splitEl.value : 'one';
    let splitCount = 1;
    const cents = C.parseAmountToCents(amountRaw);
    if (amountRaw.trim() === '') errors.amount = 'Enter an amount.'; else if (cents === null || cents <= 0) errors.amount = 'Enter a valid amount, e.g. 12,50 or 12.50.';
    if (!merchant) errors.merchant = 'Add the merchant or shop name.';
    const dateISO = C.parseDateFlexible(dateRaw);
    if (!dateISO) errors.date = 'Enter a date as DD.MM.YYYY.';
    if (!state.categories.some(c => c.id === categoryId)) errors.category = 'Choose a category.';
    if (!C.FREQUENCIES[frequency]) errors.frequency = 'Choose a rhythm.';
    if (!C.isValidPayment(paymentMethod)) errors.payment = 'Choose a payment method.';
    if (!C.isValidChannel(channel)) errors.channel = 'Choose a place type.';
    if (splitMode === 'multi') {
      const countEl = $('#rf-split-count');
      const raw = countEl ? countEl.value.trim() : '';
      const n = Number(raw);
      if (raw === '' || !Number.isFinite(n) || Math.round(n) !== n || n < 2 || n > 100) errors.split = 'Enter how many people share this expense (2–100).';
      else splitCount = Math.round(n);
    }
    ['amount', 'merchant', 'date', 'category', 'frequency', 'payment', 'channel', 'split'].forEach(k => setFieldError(form, k, errors[k] || ''));
    if (Object.keys(errors).length) {
      const map = { amount: '#rf-amount', merchant: '#rf-merchant', date: '#rf-date', category: '#rf-category', frequency: '#rf-frequency', payment: 'input[name="payment"]', channel: 'input[name="rf-channel"]', split: '#rf-split-count' };
      const first = Object.keys(errors)[0], el = $(map[first], form); if (el) el.focus();
      return;
    }
    const scheduleChanged = tpl.startDate !== dateISO || tpl.frequency !== frequency;
    tpl.amount = cents / 100; tpl.merchant = merchant; tpl.startDate = dateISO; tpl.categoryId = categoryId; tpl.frequency = frequency; tpl.paymentMethod = paymentMethod; tpl.note = note;
    if (expenseName) tpl.name = expenseName; else delete tpl.name;
    if (channel !== 'store') tpl.channel = channel; else delete tpl.channel;
    if (splitCount > 1) tpl.splitCount = splitCount; else delete tpl.splitCount;
    if (scheduleChanged) tpl.nextIndex = C.nextIndexAfter(tpl, today(), 0);
    const added = C.runRecurring(state, today());
    saveState();
    closeModal();
    renderView();
    openRecurringList();
    showToast('Recurring plan updated.' + (added > 0 ? ' ' + added + ' due ' + (added === 1 ? 'expense was' : 'expenses were') + ' added.' : ''), { duration: 3500 });
  }
  function toggleRecurring(id) {
    const tpl = state.recurring.find(r => r.id === id);
    if (!tpl) return;
    const t = today();
    let msg;
    if (tpl.active) { tpl.active = false; msg = '“' + C.expenseTitle(tpl) + '” paused.'; }
    else { C.resumeRecurring(tpl, t); C.runRecurring(state, t); msg = '“' + C.expenseTitle(tpl) + '” resumed. Next: ' + C.formatDateDE(C.nextRecurringDue(tpl)) + '.'; }
    saveState();
    renderView();
    if (ui.modal && ui.modal.type === 'recurring-list') openRecurringList();
    else if (ui.modal && ui.modal.type === 'recurring-edit') openRecurringEdit(tpl.id);
    showToast(msg, { duration: 3500 });
  }
  function askDeleteRecurring(id) {
    const tpl = state.recurring.find(r => r.id === id);
    if (!tpl) return;
    openConfirm({
      title: 'Delete recurring plan?',
      messageHTML: '<strong>' + esc(C.expenseTitle(tpl)) + '</strong>' + (C.expenseName(tpl) ? ' <span style="color:var(--muted)">· ' + esc(tpl.merchant) + '</span>' : '') + ' · ' + C.formatEUR(C.toCents(tpl.amount)) + ' ' + C.frequencyLabel(tpl.frequency).toLowerCase() + ' will stop repeating. Expenses already added stay in your list.',
      confirmLabel: 'Delete plan',
      onConfirm: () => {
        state.recurring = state.recurring.filter(r => r.id !== id);
        saveState();
        closeModal();
        renderView();
        openRecurringList();
        showToast('Recurring plan deleted. Existing expenses stay.', { duration: 3500 });
      }
    });
  }

  /* ================= CATEGORIES UI ================= */
  function openCategoryModal(id) {
    const editing = id ? state.categories.find(c => c.id === id) : null;
    if (id && !editing) return;
    const used = new Set(state.categories.map(c => c.color));
    const suggested = C.PALETTE.find(col => !used.has(col)) || C.PALETTE[state.categories.length % C.PALETTE.length];
    const color = editing ? editing.color : suggested;
    const palette = C.PALETTE.includes(color) ? C.PALETTE : C.PALETTE.concat([color]);
    const name = editing ? editing.name : '', budget = editing && editing.budget > 0 ? C.formatAmountPlain(editing.budget) : '', fixed = editing ? !!editing.fixed : false;
    const swatches = palette.map(col => '<label class="color-opt" title="' + esc(col) + '"><input type="radio" name="color" value="' + esc(col) + '"' + (col === color ? ' checked' : '') + '><span style="--sw:' + esc(col) + '"></span></label>').join('');
    const form = '<form id="category-form" novalidate autocomplete="off"><div class="form-grid">' +
      '<div class="field" data-field="name"><label for="cf-name">Category name</label><input class="input" id="cf-name" type="text" maxlength="80" placeholder="e.g. Pets, Education, Childcare" value="' + esc(name) + '" data-autofocus><div class="field-error"></div></div>' +
      '<div class="field" data-field="budget"><label for="cf-budget">Monthly budget <span class="opt">optional</span></label><div class="budget-input"><input id="cf-budget" type="text" inputmode="decimal" autocomplete="off" placeholder="No budget" value="' + esc(budget) + '" aria-label="Monthly budget"><span class="cur">€</span></div><div class="field-hint">Leave empty for no budget. Warnings appear at 80 % and 100 %.</div><div class="field-error"></div></div>' +
      '<div class="field"><span class="field-label">Colour</span><div class="color-swatches" role="radiogroup" aria-label="Category colour">' + swatches + '</div></div>' +
      '<div class="field"><label class="check-row"><input type="checkbox" id="cf-fixed"' + (fixed ? ' checked' : '') + '><span><strong>Treat as a fixed cost</strong><small>Counts this whole category as fixed in Fixed vs. variable insights. Recurring expenses always count as fixed.</small></span></label></div>' +
      '</div></form>';
    const html = '<div class="modal-overlay"><div class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title" tabindex="-1"><div class="modal-header"><div><h2 class="modal-title" id="modal-title">' + (editing ? 'Edit category' : 'New category') + '</h2><p class="modal-sub">' + (editing ? 'Rename it, change its colour or budget, or switch whether it counts as a fixed cost.' : 'Create a category for the way you spend. You can set its budget now or later.') + '</p></div>' + closeButton() + '</div><div class="modal-body">' + form + '</div><div class="modal-footer"><button class="btn btn-ghost" type="button" data-action="close-modal">Cancel</button><button class="btn btn-primary" type="submit" form="category-form">' + (editing ? 'Save changes' : 'Add category') + '</button></div></div></div>';
    openModal(html, { type: 'category', mode: editing ? 'edit' : 'add', id: editing ? editing.id : null });
  }
  function handleCategorySubmit(e) {
    e.preventDefault();
    const m = ui.modal;
    if (!m || m.type !== 'category') return;
    const form = $('#category-form'), errors = {};
    const name = C.cleanText($('#cf-name').value, 80);
    const budgetRaw = $('#cf-budget').value.trim();
    let budgetCents = 0;
    if (!name) errors.name = 'Enter a category name.';
    else if (state.categories.some(c => c.id !== m.id && C.normalizeText(c.name) === C.normalizeText(name))) errors.name = 'A category with this name already exists.';
    if (budgetRaw !== '') {
      const parsed = C.parseAmountToCents(budgetRaw);
      if (parsed === null || parsed < 0) errors.budget = 'Enter a valid budget, e.g. 250,00.';
      else budgetCents = parsed;
    }
    ['name', 'budget'].forEach(k => setFieldError(form, k, errors[k] || ''));
    if (Object.keys(errors).length) { const el = $(errors.name ? '#cf-name' : '#cf-budget', form); if (el) el.focus(); return; }
    const colEl = form.querySelector('input[name="color"]:checked');
    const color = colEl && /^#[0-9a-fA-F]{6}$/.test(colEl.value) ? colEl.value : C.PALETTE[0];
    const fixed = !!$('#cf-fixed').checked;
    if (m.mode === 'edit') {
      const cat = state.categories.find(c => c.id === m.id);
      if (!cat) { closeModal(); return; }
      cat.name = name; cat.color = color; cat.budget = budgetCents; cat.fixed = fixed;
      if (state.meta && state.meta.sample && state.meta.sample.sampleBudgets && Object.prototype.hasOwnProperty.call(state.meta.sample.sampleBudgets, cat.id)) {
        if (state.meta.sample.sampleBudgets[cat.id] !== budgetCents) delete state.meta.sample.sampleBudgets[cat.id];
      }
      saveState(); closeModal(); renderView(); showToast('Category updated.', { duration: 3000 });
    } else {
      state.categories.push({ id: C.makeId('cat'), name, color, budget: budgetCents, fixed });
      saveState(); closeModal(); renderView(); showToast('Category added.', { duration: 3000 });
    }
  }
  function askDeleteCategory(id) {
    const cat = state.categories.find(c => c.id === id);
    if (!cat) return;
    if (state.categories.length <= 1) { showToast('Keep at least one category.', { duration: 3000 }); return; }
    const remaining = state.categories.filter(c => c.id !== id);
    const fallback = remaining.find(c => c.id === 'other') || remaining.find(c => C.normalizeText(c.name) === 'other') || remaining[remaining.length - 1];
    const count = state.expenses.filter(e => e.categoryId === id).length;
    const recCount = state.recurring.filter(r => r.categoryId === id).length;
    let msg = '<strong>' + esc(cat.name) + '</strong> will be deleted.';
    if (count || recCount) {
      msg += ' ' + (count ? count + ' ' + (count === 1 ? 'expense uses' : 'expenses use') + ' this category' : '') + (count && recCount ? ' and ' : '') + (recCount ? recCount + ' recurring ' + (recCount === 1 ? 'plan uses' : 'plans use') + ' it' : '') + '; ' + (count + recCount === 1 ? 'it' : 'they') + ' will be moved to <strong>' + esc(fallback.name) + '</strong>.';
    } else msg += ' No expenses use it.';
    if (C.isBillCategory(id)) msg += ' This category counts as a fixed bill on Overview; its entries will no longer be shown in the Fixed bills section.';
    openConfirm({
      title: 'Delete category?', messageHTML: msg, confirmLabel: 'Delete category',
      onConfirm: () => {
        if (state.categories.length <= 1) return;
        state.expenses.forEach(ex => { if (ex.categoryId === id) ex.categoryId = fallback.id; });
        state.recurring.forEach(r => { if (r.categoryId === id) r.categoryId = fallback.id; });
        state.categories = state.categories.filter(c => c.id !== id);
        if (state.settings.lastCategoryId === id) state.settings.lastCategoryId = fallback.id;
        if (state.meta && state.meta.sample) {
          state.meta.sample.addedCategoryIds = (state.meta.sample.addedCategoryIds || []).filter(cid => cid !== id);
          if (state.meta.sample.sampleBudgets) delete state.meta.sample.sampleBudgets[id];
        }
        saveState();
        closeModal();
        renderView();
        showToast('Category deleted.' + (count + recCount ? ' Entries moved to ' + fallback.name + '.' : ''), { duration: 4000 });
      }
    });
  }

  /* ================= CSV IMPORT WIZARD ================= */
  function importColLetter(index) {
    let n = index, s = '';
    do { s = String.fromCharCode(65 + (n % 26)) + s; n = Math.floor(n / 26) - 1; } while (n >= 0);
    return s;
  }
  function importColCount(w) { return w.rows.reduce((m, r) => Math.max(m, r.length), 0); }
  function importStepperHTML(step) {
    const labels = ['Upload file', 'Match columns', 'Preview & import'];
    return '<div class="stepper" aria-label="Import steps">' + labels.map((lab, i) => {
      const n = i + 1, cls = n === step ? 'is-active' : n < step ? 'is-done' : '';
      return (i ? '<span class="step-line"></span>' : '') + '<span class="step-item ' + cls + '"' + (n === step ? ' aria-current="step"' : '') + '><span class="step-num">' + (n < step ? '✓' : n) + '</span>' + lab + '</span>';
    }).join('') + '</div>';
  }
  function importColOptionsHTML(w, field, allowNone) {
    const cols = importColCount(w), firstData = w.hasHeader ? 1 : 0;
    let html = allowNone ? '<option value="-1"' + (w.mapping[field] < 0 ? ' selected' : '') + '>— None —</option>' : '<option value="-1"' + (w.mapping[field] < 0 ? ' selected' : '') + ' disabled>Choose column…</option>';
    for (let c = 0; c < cols; c++) {
      const head = w.hasHeader && w.rows[0] && w.rows[0][c] ? w.rows[0][c] : '';
      const sampleCell = (w.rows[firstData] || [])[c] || '';
      const desc = head || sampleCell || 'empty';
      html += '<option value="' + c + '"' + (w.mapping[field] === c ? ' selected' : '') + '>' + importColLetter(c) + ' · ' + esc(desc.length > 24 ? desc.slice(0, 23) + '…' : desc) + '</option>';
    }
    return html;
  }
  function openImportWizard() {
    ui.importWizard = { step: 1, error: '', fileName: '', fileSize: 0, encoding: '', rawText: '', delimiter: ';', rows: [], hasHeader: true, mapping: { date: -1, amount: -1, merchant: -1, name: -1, note: -1 }, expenseSign: 'negative', parsed: null, selected: {}, overrides: {}, includedDup: {} };
    renderImportModal();
  }
  function buildExampleCSV() {
    const t = today();
    const d = n => C.formatDateDE(C.addDaysISO(t, n));
    return ['Datum;Auftraggeber;Verwendungszweck;Betrag',
      d(-1) + ';REWE Markt;Wocheneinkauf;-42,17',
      d(-1) + ';Café Mint;Flat White & Croissant;-8,90',
      d(-2) + ';Restaurant Aqua;Dinner;-86,50',
      d(-2) + ';Restaurant Aqua;Dinner;-86,50',
      d(-3) + ';Arbeitgeber GmbH;Gehalt;2.450,00',
      d(-4) + ';BVG;Einzelticket;-3,50',
      d(-5) + ';Buchhandlung Kapitel;Roman;-19,99',
      d(-6) + ';Unbekannter Laden;Sonderposten;-24,50', ''].join('\r\n');
  }
  function renderImportModal() {
    const w = ui.importWizard;
    if (!w) return;
    let content = '', footer = '';
    if (w.step === 1) {
      content = importStepperHTML(1) +
        '<label class="dropzone" id="csv-dropzone" for="csv-file" tabindex="0" role="button"><span class="dropzone-ico">' + icon('upload') + '</span><strong>Choose a CSV file</strong><span>or drop your bank export here</span><span class="dz-or">German bank format · semicolons · comma decimals · DD.MM.YYYY</span></label>' +
        '<input type="file" id="csv-file" accept=".csv,text/csv,text/plain" hidden>' +
        '<div class="import-example"><span>No file handy?</span><button class="text-btn" type="button" data-action="import-example">Try an example CSV</button></div>' +
        '<div class="import-error" id="import-error"' + (w.error ? '' : ' hidden') + '>' + icon('alert') + '<span>' + esc(w.error || '') + '</span></div>' +
        '<div class="import-hints"><div class="import-hint"><strong>1 · Your columns, your match</strong>We guess the usual columns; you can change every choice.</div><div class="import-hint"><strong>2 · Income skipped</strong>Rows with the opposite sign are left out automatically.</div><div class="import-hint"><strong>3 · No duplicates</strong>Rows already in Saldo, or repeated in the file, are skipped.</div></div>';
      footer = '<div class="modal-footer"><button class="btn btn-ghost" type="button" data-action="close-modal">Cancel</button></div>';
    } else if (w.step === 2) {
      const cols = importColCount(w), firstData = w.hasHeader ? 1 : 0;
      const dataRows = Math.max(0, w.rows.length - firstData);
      const dl = w.delimiter === ';' ? 'semicolon (;)' : w.delimiter === '\t' ? 'tab' : 'comma (,)';
      const rawCols = Array.from({ length: cols }, (_, c) => '<th>' + importColLetter(c) + '</th>').join('');
      const rawRows = w.rows.slice(0, 5).map(r => '<tr>' + Array.from({ length: cols }, (_, c) => '<td>' + esc(r[c] || '') + '</td>').join('') + '</tr>').join('');
      const required = [['date', 'Date'], ['amount', 'Amount'], ['merchant', 'Store / payee'], ['name', 'Expense name (optional)'], ['note', 'Note (optional)']];
      const mapFields = required.map(f => { const opt = f[0] === 'note' || f[0] === 'name'; return '<div class="map-field"><label for="map-' + f[0] + '">' + f[1] + (opt ? '' : '<span class="req">Required</span>') + '</label><select class="select" id="map-' + f[0] + '" data-map-field="' + f[0] + '">' + importColOptionsHTML(w, f[0], opt) + '</select></div>'; }).join('');
      content = importStepperHTML(2) +
        '<div class="import-file"><span class="if-ico">' + icon('file') + '</span><div class="if-text"><div class="if-name">' + esc(w.fileName) + '</div><div class="if-meta">' + dataRows + ' data ' + (dataRows === 1 ? 'row' : 'rows') + ' · delimiter: ' + dl + ' · ' + esc(w.encoding || 'UTF-8') + '</div></div><button class="text-btn" type="button" data-action="import-reset-file">Choose another file</button></div>' +
        '<div class="import-controls"><div class="field"><span class="field-label">Delimiter</span><select class="select" id="import-delimiter" aria-label="CSV delimiter"><option value=";"' + (w.delimiter === ';' ? ' selected' : '') + '>Semicolon ( ; )</option><option value=","' + (w.delimiter === ',' ? ' selected' : '') + '>Comma ( , )</option><option value="\t"' + (w.delimiter === '\t' ? ' selected' : '') + '>Tab</option></select></div>' +
        '<div class="field"><span class="field-label">Header row</span><label class="check-row" style="align-items:center;min-height:40px;padding:0 10px;border:1px solid var(--line-strong);border-radius:12px;background:var(--surface)"><input type="checkbox" id="import-has-header"' + (w.hasHeader ? ' checked' : '') + '><span>First row has headers</span></label></div>' +
        '<div class="field"><span class="field-label">Expense amounts are</span><div class="sign-options" role="radiogroup" aria-label="Which amounts are expenses?"><label class="sign-opt"><input type="radio" name="import-sign" value="negative"' + (w.expenseSign === 'negative' ? ' checked' : '') + '><span>Negative · -12,50</span></label><label class="sign-opt"><input type="radio" name="import-sign" value="positive"' + (w.expenseSign === 'positive' ? ' checked' : '') + '><span>Positive · 12,50</span></label></div></div></div>' +
        '<p class="field-hint" style="margin:-7px 0 14px">Rows with the other sign are skipped as income. Most bank exports show expenses as negative amounts.</p>' +
        '<div class="map-section-title">Match the columns</div><div class="import-map-grid">' + mapFields + '</div>' +
        '<div class="import-error" id="import-map-error"' + (w.error ? '' : ' hidden') + '>' + icon('alert') + '<span class="import-error-text">' + esc(w.error || '') + '</span></div>' +
        '<div class="map-section-title">Your file at a glance <span style="font-weight:500;letter-spacing:0;text-transform:none">(first ' + Math.min(5, w.rows.length) + ' rows)</span></div>' +
        '<div class="raw-preview"><table><thead><tr>' + rawCols + '</tr></thead><tbody>' + rawRows + '</tbody></table></div>';
      footer = '<div class="modal-footer"><button class="btn btn-ghost" type="button" data-action="close-modal">Cancel</button><button class="btn btn-secondary" type="button" data-action="import-back-step1">Back</button><button class="btn btn-primary" type="button" data-action="import-preview">Preview rows ' + icon('arrow-right') + '</button></div>';
    } else {
      const built = renderImportPreviewBody(w);
      content = importStepperHTML(3) + built.body;
      footer = built.footer;
    }
    const html = '<div class="modal-overlay"><div class="modal modal-xl" role="dialog" aria-modal="true" aria-labelledby="modal-title" tabindex="-1"><div class="modal-header"><div><h2 class="modal-title" id="modal-title">Import bank CSV</h2><p class="modal-sub">German bank export: semicolons, comma decimals and DD.MM.YYYY dates. Nothing is imported until you confirm.</p></div>' + closeButton() + '</div><div class="modal-body">' + content + '</div>' + footer + '</div></div>';
    openModal(html, { type: 'import' });
  }
  function acceptCsvText(text, fileName, fileSize, encoding) {
    const w = ui.importWizard;
    if (!w) return;
    w.step = 1; w.error = '';
    const clean = String(text == null ? '' : text).replace(/^\uFEFF/, '');
    if (!clean.trim()) { w.error = 'This file is empty. Choose a CSV file with at least one header and one expense row.'; renderImportModal(); return; }
    const delim = C.detectDelimiter(clean);
    const rows = C.parseCSV(clean, delim);
    if (!rows.length) { w.error = 'No rows were found. Check that this is a CSV text file.'; renderImportModal(); return; }
    w.fileName = fileName || 'pasted.csv'; w.fileSize = fileSize || clean.length; w.encoding = encoding || 'UTF-8'; w.rawText = clean; w.delimiter = delim; w.rows = rows;
    w.hasHeader = C.looksLikeHeader(rows[0] || []);
    w.mapping = C.autoDetectMapping(rows, w.hasHeader);
    w.expenseSign = 'negative'; w.parsed = null; w.selected = {}; w.overrides = {}; w.includedDup = {};
    w.step = 2; w.error = '';
    renderImportModal();
  }
  async function handleCsvFile(file) {
    const w = ui.importWizard;
    if (!w || !file) return;
    if (file.size > 15 * 1024 * 1024) { w.step = 1; w.error = 'This file is larger than 15 MB. Choose a smaller bank export.'; renderImportModal(); return; }
    try {
      const buf = await file.arrayBuffer();
      let decoded;
      try { decoded = { text: new TextDecoder('utf-8', { fatal: true }).decode(buf), encoding: 'UTF-8' }; }
      catch (e) { decoded = { text: new TextDecoder('windows-1252').decode(buf), encoding: 'Windows-1252' }; }
      acceptCsvText(decoded.text, file.name, file.size, decoded.encoding);
    } catch (err) {
      w.step = 1; w.error = 'Could not read this file. Please choose a CSV text file.'; renderImportModal();
    }
  }

  function previewCategoryNote(row, chosen) {
    if (!chosen) return { text: 'No match — check category', cls: '' };
    if (chosen !== row.categoryId) return { text: 'Chosen by you', cls: 'is-chosen' };
    if (row.categorySuggested) return { text: (row.categoryMatch === 'exact' ? 'Suggested from ' : 'Similar to ') + row.categoryMatchedMerchant, cls: 'is-suggested' };
    return { text: 'No match — check category', cls: '' };
  }
  function previewRowCategoryHTML(w, row) {
    const chosen = w.overrides[row.rowIndex] || row.categoryId;
    const note = previewCategoryNote(row, chosen);
    const opts = state.categories.map(c => '<option value="' + esc(c.id) + '"' + (c.id === chosen ? ' selected' : '') + '>' + esc(c.name) + '</option>').join('');
    return '<div class="pv-cat"><select class="select import-cat-select" data-row="' + row.rowIndex + '" aria-label="Category for ' + esc(row.merchant) + '">' + opts + '</select><span class="pv-cat-note ' + note.cls + '">' + esc(note.text) + '</span></div>';
  }
  function previewStatusHTML(row, included) {
    if (row.status === 'ready') return '<span class="pv-status ready">Ready</span>';
    if (row.status === 'income') return '<span class="pv-status skipped">Income · skipped</span>';
    if (row.status === 'duplicate') return included ? '<span class="pv-status ready">Duplicate · included</span>' : '<span class="pv-status skipped">Duplicate · skipped</span>';
    return '<span class="pv-status invalid">' + esc((row.reason || 'Invalid') + ' · skipped') + '</span>';
  }
  function previewAmountText(row, included) {
    if (row.status === 'ready' || (row.status === 'duplicate' && included)) return C.formatEUR(row.amountCents);
    if (row.rawAmountCents != null) return C.formatEUR(row.rawAmountCents, { sign: true });
    return row.rawAmount || '—';
  }
  function renderImportPreviewBody(w) {
    const parsed = w.parsed;
    if (!parsed) return { body: '', footer: '' };
    const counts = parsed.counts;
    const readyRows = parsed.rows.filter(r => r.status === 'ready');
    const dupRows = parsed.rows.filter(r => r.status === 'duplicate');
    const selectedReady = readyRows.filter(r => w.selected[r.rowIndex]).length;
    const includedDup = dupRows.filter(r => w.includedDup && w.includedDup[r.rowIndex]).length;
    const selectedCount = selectedReady + includedDup;
    const dupSkipped = counts.duplicate - includedDup;
    const pills = '<div class="summary-pills"><span class="spill good"><strong id="import-selected-count">' + selectedReady + '</strong> of ' + counts.ready + ' ready selected</span>' +
      (counts.income ? '<span class="spill muted"><strong>' + counts.income + '</strong> income skipped</span>' : '') +
      (counts.duplicate ? '<span class="spill ' + (dupSkipped ? 'muted' : 'good') + '"><strong>' + dupSkipped + '</strong> ' + (dupSkipped === 1 ? 'duplicate' : 'duplicates') + ' skipped</span>' + (includedDup ? '<span class="spill good"><strong>' + includedDup + '</strong> ' + (includedDup === 1 ? 'duplicate' : 'duplicates') + ' included</span>' : '') : '') +
      (counts.invalid ? '<span class="spill warn"><strong>' + counts.invalid + '</strong> invalid skipped</span>' : '') + '</div>';
    if (counts.ready === 0 && counts.duplicate === 0) {
      const body = pills + '<div class="import-empty"><strong>No expenses to import</strong><span>Every row was income or invalid. Go back to change the column match or the expense sign. Nothing has been imported.</span></div>';
      const footer = '<div class="modal-footer"><button class="btn btn-ghost" type="button" data-action="close-modal">Cancel</button><button class="btn btn-secondary" type="button" data-action="import-back-map">' + icon('chevron-left') + ' Back to matching</button></div>';
      return { body, footer };
    }
    const limit = 300;
    const shown = parsed.rows.slice(0, limit);
    const rowsHtml = shown.map(row => {
      const isReady = row.status === 'ready';
      const isDup = row.status === 'duplicate';
      const included = isDup && !!(w.includedDup && w.includedDup[row.rowIndex]);
      const rowSelected = isReady ? !!w.selected[row.rowIndex] : included;
      const dateText = row.date ? C.formatDateDE(row.date) : (row.rawDate || '—');
      const merchantText = row.merchant || row.rawMerchant || '—';
      const titleText = row.name || merchantText;
      const noteText = row.note || row.rawNote || '';
      const subText = row.name ? (merchantText + (noteText ? ' · ' + noteText : '')) : noteText;
      const check = (isReady || isDup) ? '<input type="checkbox" class="import-row-check" data-row="' + row.rowIndex + '"' + (isDup ? ' data-duplicate="1"' : '') + (rowSelected ? ' checked' : '') + ' aria-label="' + (isDup ? 'Include duplicate ' : 'Import ') + esc(titleText) + '">' : '';
      return '<tr class="' + ((isReady || included) ? '' : 'is-skipped') + '"><td class="col-check">' + check + '</td><td class="col-date">' + esc(dateText) + '</td><td class="pv-detail"><div class="pv-merchant">' + esc(titleText) + '</div>' + (subText ? '<div class="pv-note">' + esc(subText) + '</div>' : '') + '</td><td class="col-amt">' + esc(previewAmountText(row, included)) + '</td><td class="pv-cat-cell">' + ((isReady || included) ? previewRowCategoryHTML(w, row) : '—') + '</td><td class="pv-status-cell">' + previewStatusHTML(row, included) + '</td></tr>';
    }).join('');
    const allChecked = readyRows.length > 0 && selectedReady === readyRows.length;
    const body = pills +
      '<div class="preview-wrap"><table class="preview-table"><thead><tr><th class="col-check"><input type="checkbox" id="import-select-all"' + (allChecked ? ' checked' : '') + (readyRows.length === 0 ? ' disabled' : '') + ' aria-label="Select all ready rows"></th><th>Date</th><th>Expense / store / note</th><th style="text-align:right">Amount</th><th>Category</th><th>Status</th></tr></thead><tbody>' + rowsHtml + '</tbody></table></div>' +
      '<p class="preview-foot-note">' + (parsed.rows.length > limit ? 'Showing the first ' + limit + ' of ' + parsed.rows.length + ' rows. All selected rows are imported; rows beyond ' + limit + ' keep their suggested category. ' : 'Uncheck any ready row you do not want. Duplicates are skipped unless you tick them. ') + 'Duplicates are matched by date, amount, store and expense name; include one only if it was a real separate purchase. Income and invalid rows are never imported.</p>';
    const footer = '<div class="modal-footer"><button class="btn btn-ghost" type="button" data-action="close-modal">Cancel</button><button class="btn btn-secondary" type="button" data-action="import-back-map">' + icon('chevron-left') + ' Back to matching</button><button class="btn btn-primary" type="button" data-action="import-confirm" id="import-confirm-btn"' + (selectedCount === 0 ? ' disabled' : '') + '>Import ' + selectedCount + ' ' + (selectedCount === 1 ? 'expense' : 'expenses') + '</button></div>';
    requestAnimationFrame(syncImportPreviewChecks);
    return { body, footer };
  }
  function setImportMapError(msg) {
    const w = ui.importWizard;
    if (!w) return;
    w.error = msg || '';
    const el = $('#import-map-error');
    if (!el) return;
    el.hidden = !msg;
    const span = $('.import-error-text', el);
    if (span) span.textContent = msg || '';
  }
  function syncImportPreviewChecks() {
    const w = ui.importWizard;
    if (!w || w.step !== 3 || !w.parsed) return;
    const ready = w.parsed.rows.filter(r => r.status === 'ready');
    const sel = ready.filter(r => w.selected[r.rowIndex]).length;
    const dupSel = w.parsed.rows.filter(r => r.status === 'duplicate' && w.includedDup && w.includedDup[r.rowIndex]).length;
    const total = sel + dupSel;
    const btn = $('#import-confirm-btn');
    if (btn) { btn.disabled = total === 0; btn.textContent = 'Import ' + total + ' ' + (total === 1 ? 'expense' : 'expenses'); }
    const all = $('#import-select-all');
    if (all) { all.checked = sel === ready.length && ready.length > 0; all.indeterminate = sel > 0 && sel < ready.length; }
    const cnt = $('#import-selected-count');
    if (cnt) cnt.textContent = String(sel);
  }
  function validateAndPreviewImport() {
    const w = ui.importWizard;
    if (!w || w.step !== 2) return;
    const map = w.mapping, cols = importColCount(w);
    const required = [['date', 'Date'], ['amount', 'Amount'], ['merchant', 'Merchant']];
    for (const r of required) {
      if (!(map[r[0]] >= 0 && map[r[0]] < cols)) { setImportMapError('Match the ' + r[1] + ' column to continue.'); return; }
    }
    const used = required.map(r => ({ field: r[1], col: map[r[0]] }));
    if (map.name >= 0 && map.name < cols) used.push({ field: 'Expense name', col: map.name });
    if (map.note >= 0 && map.note < cols) used.push({ field: 'Note', col: map.note });
    for (let i = 0; i < used.length; i++) for (let j = i + 1; j < used.length; j++) {
      if (used[i].col === used[j].col) { setImportMapError(used[i].field + ' and ' + used[j].field + ' use the same column. Pick a different column for one of them.'); return; }
    }
    w.parsed = C.parseCSVForImport(w.rows, map, { hasHeader: w.hasHeader, expenseSign: w.expenseSign, categories: state.categories, historyExpenses: state.expenses, existingExpenses: state.expenses });
    w.selected = {}; w.overrides = {}; w.includedDup = {};
    w.parsed.rows.forEach(r => { if (r.status === 'ready') w.selected[r.rowIndex] = true; });
    w.step = 3; w.error = '';
    renderImportModal();
  }
  function confirmImport() {
    const w = ui.importWizard;
    if (!w || !w.parsed) return;
    const chosenRows = w.parsed.rows.filter(r => (r.status === 'ready' && w.selected[r.rowIndex]) || (r.status === 'duplicate' && w.includedDup && w.includedDup[r.rowIndex]));
    if (!chosenRows.length) return;
    const fallback = C.fallbackCategoryId(state.categories) || state.categories[0].id;
    const baseTime = Date.now();
    chosenRows.forEach((r, i) => {
      let catId = w.overrides[r.rowIndex] || r.categoryId;
      if (!state.categories.some(c => c.id === catId)) catId = fallback;
      const exp = { id: C.makeId('exp'), amount: r.amountCents / 100, date: r.date, categoryId: catId, merchant: r.merchant, paymentMethod: 'transfer', note: r.note || '', createdAt: new Date(baseTime + i).toISOString(), imported: true };
      if (r.name) exp.name = r.name;
      state.expenses.push(exp);
    });
    const n = chosenRows.length;
    saveState();
    closeModal();
    ui.filters = { query: '', categoryId: 'all', payment: 'all', channel: 'all', month: 'all', sort: 'newest' };
    ui.expenseLimit = 80;
    ui.tab = 'expenses';
    updateNavActive();
    renderView();
    if (window.scrollY > 0) window.scrollTo(0, 0);
    showToast(n + ' ' + (n === 1 ? 'expense' : 'expenses') + ' imported from ' + w.fileName + '.', { duration: 4000 });
  }

  /* ================= DATA ACTIONS ================= */
  function downloadFile(name, content, mime, withBom) {
    const parts = withBom ? [new Uint8Array([0xEF, 0xBB, 0xBF]), content] : [content];
    const blob = new Blob(parts, { type: mime || 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name; a.style.display = 'none';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }
  function exportCSVAction() {
    if (!state.expenses.length) { showToast('There are no expenses to export yet.', { duration: 3000 }); return; }
    downloadFile('saldo-expenses-' + today() + '.csv', C.exportCSV(state), 'text/csv;charset=utf-8', true);
    showToast('CSV exported: ' + state.expenses.length + ' ' + (state.expenses.length === 1 ? 'expense' : 'expenses') + '.', { duration: 3500 });
  }
  function exportJSONAction() {
    const backup = C.createBackup(state);
    downloadFile('saldo-backup-' + today() + '.json', JSON.stringify(backup, null, 2), 'application/json;charset=utf-8', false);
    showToast('JSON backup downloaded.', { duration: 3500 });
  }
  function handleRestoreFile(file) {
    const input = $('#restore-file');
    if (!file) return;
    if (file.size > 15 * 1024 * 1024) { showToast('This backup is larger than 15 MB.', { duration: 4500 }); input.value = ''; return; }
    file.text().then(text => {
      let raw;
      try { raw = JSON.parse(text); } catch (err) { showToast('This is not a valid JSON backup file.', { duration: 5000 }); input.value = ''; return; }
      let next;
      try { next = C.validateBackup(raw); } catch (err) { showToast(err && err.message ? err.message : 'This backup is not valid.', { duration: 5000 }); input.value = ''; return; }
      const exported = raw && raw.exportedAt ? String(raw.exportedAt).slice(0, 10) : '';
      const from = C.isValidISODate(exported) ? ' from ' + C.formatDateDE(exported) : '';
      openConfirm({
        title: 'Restore this backup?', tone: 'danger', confirmLabel: 'Restore backup',
        messageHTML: 'This backup' + esc(from) + ' has <strong>' + next.expenses.length + ' ' + (next.expenses.length === 1 ? 'expense' : 'expenses') + '</strong>, <strong>' + next.categories.length + ' categories</strong> and <strong>' + next.recurring.length + ' recurring ' + (next.recurring.length === 1 ? 'plan' : 'plans') + '</strong>. Restoring replaces all data currently in this browser.',
        onConfirm: () => {
          state = next;
          const added = C.runRecurring(state, today());
          saveState();
          applyTheme();
          ui.viewMonth = monthNow();
          ui.filters = { query: '', categoryId: 'all', payment: 'all', channel: 'all', month: 'all', sort: 'newest' };
          ui.expenseLimit = 80;
          ui.showAllIncreases = false;
          ui.tab = 'overview';
          updateNavActive();
          renderView();
          showToast('Backup restored.' + (added ? ' ' + added + ' due recurring ' + (added === 1 ? 'expense was' : 'expenses were') + ' added.' : ''), { duration: 4500 });
        }
      });
      input.value = '';
    }).catch(() => { showToast('Could not read this file.', { duration: 4500 }); input.value = ''; });
  }
  function loadSampleData() {
    if (state.meta.sample && state.meta.sample.active) { showToast('Sample data is already loaded.', { duration: 3000 }); return; }
    const payload = C.buildSampleData(today());
    const addedCategoryIds = [];
    function ensureCategory(catId) {
      if (state.categories.some(c => c.id === catId)) return;
      const def = C.DEFAULT_CATEGORIES.find(c => c.id === catId);
      if (!def) return;
      state.categories.push({ id: def.id, name: def.name, color: def.color, budget: 0, fixed: !!def.fixed, sample: true });
      if (!addedCategoryIds.includes(catId)) addedCategoryIds.push(catId);
    }
    Object.keys(payload.budgets).forEach(ensureCategory);
    payload.recurring.forEach(tpl => ensureCategory(tpl.categoryId));
    const sampleBudgets = {};
    Object.keys(payload.budgets).forEach(catId => {
      const cat = state.categories.find(c => c.id === catId);
      if (cat && !(cat.budget > 0)) { cat.budget = payload.budgets[catId]; sampleBudgets[catId] = payload.budgets[catId]; }
    });
    const sampleExpenses = payload.expenses.filter(e => state.categories.some(c => c.id === e.categoryId));
    const sampleRecurring = payload.recurring.filter(r => state.categories.some(c => c.id === r.categoryId));
    state.expenses.push(...sampleExpenses);
    state.recurring.push(...sampleRecurring);
    state.meta.sample = { active: true, loadedAt: C.nowISOString(), addedCategoryIds, sampleBudgets };
    saveState();
    renderView();
    showToast('Sample data loaded: ' + sampleExpenses.length + ' expenses and ' + sampleRecurring.length + ' recurring plans.', { duration: 4000 });
  }
  function removeSampleData() {
    if (!state.meta.sample || !state.meta.sample.active) { showToast('No sample data is loaded.', { duration: 3000 }); return; }
    const meta = state.meta.sample;
    const before = state.expenses.length;
    state.expenses = state.expenses.filter(e => !e.sample);
    state.recurring = state.recurring.filter(r => !r.sample);
    const removed = before - state.expenses.length;
    Object.keys(meta.sampleBudgets || {}).forEach(catId => {
      const cat = state.categories.find(c => c.id === catId);
      if (cat && cat.budget === meta.sampleBudgets[catId]) cat.budget = 0;
    });
    (meta.addedCategoryIds || []).forEach(catId => {
      const used = state.expenses.some(e => e.categoryId === catId) || state.recurring.some(r => r.categoryId === catId);
      if (used) { const cat = state.categories.find(c => c.id === catId); if (cat) delete cat.sample; }
      else { state.categories = state.categories.filter(c => c.id !== catId); if (state.settings.lastCategoryId === catId) state.settings.lastCategoryId = null; }
    });
    if (!state.categories.length) state.categories = C.defaultCategories();
    state.meta.sample = null;
    if (ui.filters.categoryId !== 'all' && !state.categories.some(c => c.id === ui.filters.categoryId)) ui.filters.categoryId = 'all';
    saveState();
    renderView();
    showToast('Sample data removed (' + removed + ' ' + (removed === 1 ? 'expense' : 'expenses') + '). Your own entries are unchanged.', { duration: 4000 });
  }
  function askClearAllData() {
    openConfirm({
      title: 'Clear all data?', tone: 'danger', confirmLabel: 'Clear everything',
      messageHTML: 'This deletes <strong>all expenses, recurring plans, budgets and custom categories</strong>, and restores the default categories. This cannot be undone. Export a backup first if you might want your data back.',
      onConfirm: () => {
        const theme = state.settings.theme;
        state = C.defaultState();
        state.settings.theme = theme;
        saveState();
        ui.viewMonth = monthNow();
        ui.filters = { query: '', categoryId: 'all', payment: 'all', channel: 'all', month: 'all', sort: 'newest' };
        ui.expenseLimit = 80;
        closeModal();
        renderView();
        showToast('All data cleared. Default categories restored.', { duration: 4000 });
      }
    });
  }
  function handleBudgetCommit(input) {
    const cat = state.categories.find(c => c.id === input.dataset.catId);
    if (!cat) return;
    const raw = input.value.trim();
    let cents = 0;
    if (raw !== '') {
      const parsed = C.parseAmountToCents(raw);
      if (parsed === null || parsed < 0) { showToast('Enter a valid budget, e.g. 420,00.', { duration: 3500 }); input.value = cat.budget > 0 ? C.formatAmountPlain(cat.budget) : ''; return; }
      cents = parsed;
    }
    if (cents === cat.budget) { input.value = cents > 0 ? C.formatAmountPlain(cents) : ''; return; }
    cat.budget = cents;
    if (state.meta && state.meta.sample && state.meta.sample.sampleBudgets && Object.prototype.hasOwnProperty.call(state.meta.sample.sampleBudgets, cat.id)) {
      if (state.meta.sample.sampleBudgets[cat.id] !== cents) delete state.meta.sample.sampleBudgets[cat.id];
    }
    saveState();
    renderView();
  }

  /* ================= EVENTS ================= */
  function isEditableTarget(t) {
    if (!t) return false;
    const tag = t.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable;
  }
  function handleAction(action, el) {
    const id = el.dataset.id;
    switch (action) {
      case 'close-modal': closeModal(); break;
      case 'confirm-accept': { const m = ui.modal; if (m && m.type === 'confirm') { const fn = m.onConfirm; closeModal(); if (typeof fn === 'function') fn(); } break; }
      case 'toggle-theme': toggleTheme(); break;
      case 'open-add': openExpenseModal({ mode: 'add' }); break;
      case 'edit-expense': openExpenseModal({ mode: 'edit', id }); break;
      case 'delete-expense': deleteExpense(id); break;
      case 'month-prev': ui.viewMonth = C.addMonthsToKey(ui.viewMonth, -1); renderView(); break;
      case 'month-next': { const next = C.addMonthsToKey(ui.viewMonth, 1); if (next <= monthNow()) { ui.viewMonth = next; renderView(); } break; }
      case 'month-today': ui.viewMonth = monthNow(); renderView(); break;
      case 'go-insights': ui.showAllIncreases = false; go('insights'); break;
      case 'go-expenses-month': ui.filters = { query: '', categoryId: 'all', payment: 'all', channel: 'all', month: ui.viewMonth, sort: 'newest' }; go('expenses'); break;
      case 'go-categories': go('categories'); break;
      case 'toggle-increases': ui.showAllIncreases = !ui.showAllIncreases; renderView(); break;
      case 'show-more-expenses': ui.expenseLimit += 80; renderExpenseResults(); break;
      case 'clear-filters': ui.filters = { query: '', categoryId: 'all', payment: 'all', channel: 'all', month: 'all', sort: 'newest' }; ui.expenseLimit = 80; renderView(); break;
      case 'clear-search': { ui.filters.query = ''; const inp = $('#expense-search'); if (inp) { inp.value = ''; inp.focus(); } renderExpenseResults(); break; }
      case 'set-date': { const inp = $('#ef-date'); if (inp) { inp.value = C.formatDateDE(C.addDaysISO(today(), Number(el.dataset.offset || 0))); const form = $('#expense-form'); if (form) setFieldError(form, 'date', ''); updateRepeatHint(); } break; }
      case 'duplicate-expense': { const e = state.expenses.find(x => x.id === id); if (e) openExpenseModal({ mode: 'add', prefill: e, title: 'Duplicate expense' }); break; }
      case 'open-recurring': openRecurringList(); break;
      case 'new-recurring': openExpenseModal({ mode: 'add', repeat: 'monthly', title: 'New recurring expense' }); break;
      case 'edit-recurring': openRecurringEdit(id); break;
      case 'toggle-recurring': toggleRecurring(id); break;
      case 'delete-recurring': askDeleteRecurring(id); break;
      case 'new-category': openCategoryModal(null); break;
      case 'edit-category': openCategoryModal(id); break;
      case 'delete-category': askDeleteCategory(id); break;
      case 'load-sample': loadSampleData(); break;
      case 'remove-sample': removeSampleData(); break;
      case 'clear-all-data': askClearAllData(); break;
      case 'open-import': openImportWizard(); break;
      case 'export-csv': exportCSVAction(); break;
      case 'export-json': exportJSONAction(); break;
      case 'restore-json': { const inp = $('#restore-file'); if (inp) { inp.value = ''; inp.click(); } break; }
      case 'import-example': acceptCsvText(buildExampleCSV(), 'example-bank-export.csv', 0, 'UTF-8'); break;
      case 'import-reset-file':
      case 'import-back-step1': { const w = ui.importWizard; if (w) { w.step = 1; w.error = ''; w.fileName = ''; w.rawText = ''; w.rows = []; w.parsed = null; w.selected = {}; w.overrides = {}; w.includedDup = {}; renderImportModal(); } break; }
      case 'import-preview': validateAndPreviewImport(); break;
      case 'import-back-map': { const w = ui.importWizard; if (w) { w.step = 2; w.error = ''; w.parsed = null; renderImportModal(); } break; }
      case 'import-confirm': confirmImport(); break;
      default: break;
    }
  }
  function bindEvents() {
    document.addEventListener('click', e => {
      const navEl = e.target.closest('[data-nav]');
      if (navEl) { e.preventDefault(); go(navEl.dataset.nav); return; }
      const actEl = e.target.closest('[data-action]');
      if (actEl) handleAction(actEl.dataset.action, actEl);
    });
    const modalRoot = $('#modal-root');
    modalRoot.addEventListener('click', e => { if (e.target === modalRoot || (e.target.classList && e.target.classList.contains('modal-overlay'))) closeModal(); });
    document.addEventListener('input', e => {
      const t = e.target;
      if (t.id === 'expense-search') { ui.filters.query = t.value; ui.expenseLimit = 80; renderExpenseResults(); }
      else if (t.id === 'ef-date') updateRepeatHint();
      else if (t.id === 'ef-amount' || t.id === 'ef-split-count') updateSplitPreview('ef');
      else if (t.id === 'rf-amount' || t.id === 'rf-split-count') updateSplitPreview('rf');
    });
    document.addEventListener('focusout', e => {
      const t = e.target;
      if (t && (t.id === 'ef-amount' || t.id === 'rf-amount')) { const c = C.parseAmountToCents(t.value); if (c !== null && c > 0) t.value = C.formatAmountPlain(c); }
      if (t && t.id === 'ef-amount') updateSplitPreview('ef');
      if (t && t.id === 'rf-amount') updateSplitPreview('rf');
    });
    document.addEventListener('change', e => {
      const t = e.target;
      if (t.name === 'split') {
        updateSplitPreview('ef');
        if (t.value === 'multi') { const c = $('#ef-split-count'); if (c && !c.value) c.focus(); }
      }
      else if (t.name === 'rf-split') {
        updateSplitPreview('rf');
        if (t.value === 'multi') { const c = $('#rf-split-count'); if (c && !c.value) c.focus(); }
      }
      else if (t.name === 'category' || t.name === 'channel') { const form = $('#expense-form'); if (form) setFieldError(form, t.name, ''); }
      else if (t.name === 'rf-channel') { const form = $('#recurring-form'); if (form) setFieldError(form, 'channel', ''); }
      else if (t.id === 'filter-month') { ui.filters.month = t.value; ui.expenseLimit = 80; renderExpenseResults(); }
      else if (t.id === 'filter-category') { ui.filters.categoryId = t.value; ui.expenseLimit = 80; renderExpenseResults(); }
      else if (t.id === 'filter-channel') { ui.filters.channel = t.value; ui.expenseLimit = 80; renderExpenseResults(); }
      else if (t.id === 'filter-payment') { ui.filters.payment = t.value; ui.expenseLimit = 80; renderExpenseResults(); }
      else if (t.id === 'filter-sort') { ui.filters.sort = t.value; ui.expenseLimit = 80; renderExpenseResults(); }
      else if (t.id === 'ef-repeat') { updateRepeatHint(); }
      else if (t.id === 'csv-file') { const f = t.files && t.files[0]; if (f) handleCsvFile(f); }
      else if (t.id === 'restore-file') { const f = t.files && t.files[0]; handleRestoreFile(f); }
      else if (t.id === 'import-delimiter') {
        const w = ui.importWizard; if (!w) return;
        w.delimiter = t.value; w.rows = C.parseCSV(w.rawText, w.delimiter); w.hasHeader = C.looksLikeHeader(w.rows[0] || []); w.mapping = C.autoDetectMapping(w.rows, w.hasHeader); w.parsed = null; w.error = w.rows.length ? '' : 'No rows were found with this delimiter. Try another one.'; renderImportModal();
      }
      else if (t.id === 'import-has-header') {
        const w = ui.importWizard; if (!w) return;
        w.hasHeader = t.checked; w.mapping = C.autoDetectMapping(w.rows, w.hasHeader); w.parsed = null; w.error = ''; renderImportModal();
      }
      else if (t.name === 'import-sign' && t.checked) { const w = ui.importWizard; if (w) { w.expenseSign = t.value; w.parsed = null; setImportMapError(''); } }
      else if (t.dataset && t.dataset.mapField) { const w = ui.importWizard; if (w) { w.mapping[t.dataset.mapField] = Number(t.value); w.parsed = null; setImportMapError(''); } }
      else if (t.classList.contains('import-row-check')) {
        const w = ui.importWizard; if (!w || !w.parsed) return;
        const ri = Number(t.dataset.row);
        if (t.dataset.duplicate === '1') {
          if (t.checked) w.includedDup[ri] = true; else delete w.includedDup[ri];
          const bodyEl = $('#modal-root .modal-body'); const top = bodyEl ? bodyEl.scrollTop : 0;
          renderImportModal();
          const newBody = $('#modal-root .modal-body'); if (newBody) newBody.scrollTop = top;
          requestAnimationFrame(() => { const cb = $('#modal-root .import-row-check[data-row="' + ri + '"]'); if (cb) cb.focus({ preventScroll: true }); });
        } else {
          if (t.checked) w.selected[ri] = true; else delete w.selected[ri];
          syncImportPreviewChecks();
        }
      }
      else if (t.id === 'import-select-all') {
        const w = ui.importWizard; if (!w || !w.parsed) return;
        w.parsed.rows.forEach(r => { if (r.status === 'ready') { if (t.checked) w.selected[r.rowIndex] = true; else delete w.selected[r.rowIndex]; } });
        $$('.import-row-check:not([data-duplicate])', $('#modal-root')).forEach(cb => { cb.checked = t.checked; });
        syncImportPreviewChecks();
      }
      else if (t.classList.contains('import-cat-select')) {
        const w = ui.importWizard; if (!w || !w.parsed) return;
        const ri = Number(t.dataset.row), row = w.parsed.rows.find(r => r.rowIndex === ri);
        if (!row || !state.categories.some(c => c.id === t.value)) return;
        if (t.value === row.categoryId) delete w.overrides[ri]; else w.overrides[ri] = t.value;
        const note = previewCategoryNote(row, t.value), wrap = t.closest('.pv-cat'), span = wrap ? wrap.querySelector('.pv-cat-note') : null;
        if (span) { span.textContent = note.text; span.className = 'pv-cat-note ' + note.cls; }
      }
      else if (t.classList.contains('budget-input-field')) { handleBudgetCommit(t); }
    });
    document.addEventListener('submit', e => {
      if (e.target.id === 'expense-form') handleExpenseSubmit(e);
      else if (e.target.id === 'recurring-form') handleRecurringSubmit(e);
      else if (e.target.id === 'category-form') handleCategorySubmit(e);
    });
    document.addEventListener('keydown', e => {
      if (ui.modal) {
        if (e.key === 'Escape') {
          e.preventDefault();
          closeModal(); return;
        }
        if (e.key === 'Tab') { trapTab(e); return; }
      }
      const t = e.target;
      if (ui.modal) return;
      if (t && t.id === 'csv-dropzone' && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); const inp = $('#csv-file'); if (inp) inp.click(); return; }
      if (t && t.classList && t.classList.contains('budget-input-field') && e.key === 'Enter') { e.preventDefault(); t.blur(); return; }
      if ((e.key === 'n' || e.key === 'N') && !e.ctrlKey && !e.metaKey && !e.altKey && !isEditableTarget(t)) { e.preventDefault(); openExpenseModal({ mode: 'add' }); return; }
      if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && !isEditableTarget(t)) { e.preventDefault(); if (ui.tab !== 'expenses') go('expenses'); requestAnimationFrame(() => { const inp = $('#expense-search'); if (inp) inp.focus(); }); }
    });
    document.addEventListener('dragover', e => { const dz = e.target.closest && e.target.closest('#csv-dropzone'); if (dz) { e.preventDefault(); dz.classList.add('is-drag'); } });
    document.addEventListener('dragleave', e => { const dz = e.target.closest && e.target.closest('#csv-dropzone'); if (dz) dz.classList.remove('is-drag'); });
    document.addEventListener('drop', e => {
      if (e.target.closest && e.target.closest('#csv-dropzone')) { const dz = e.target.closest('#csv-dropzone'); e.preventDefault(); dz.classList.remove('is-drag'); const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]; if (f) handleCsvFile(f); }
    });
  }
  function refreshDateIfNeeded() {
    const t = today();
    if (t === ui.lastToday) return;
    const oldCur = C.monthKeyFromISO(ui.lastToday), newCur = C.monthKeyFromISO(t);
    if (ui.viewMonth === oldCur) ui.viewMonth = newCur;
    ui.lastToday = t;
    if (!state) return;
    const added = C.runRecurring(state, t);
    if (added > 0) {
      saveState();
      renderView();
      if (ui.modal && ui.modal.type === 'recurring-list') openRecurringList();
      showToast(added + ' recurring ' + (added === 1 ? 'expense was' : 'expenses were') + ' added automatically.', { duration: 4500 });
    }
  }
  function init() {
    const loadFailed = loadInitialState();
    $$('[data-ico]').forEach(el => { if (!el.firstElementChild) el.innerHTML = icon(el.dataset.ico); });
    applyTheme();
    renderNav();
    const added = C.runRecurring(state, today());
    if (added > 0) saveState();
    renderView();
    bindEvents();
    initServerSync();
    if (loadFailed) setTimeout(() => showToast('Saved data could not be read. Saldo started with a fresh tracker.', { duration: 6000 }), 350);
    else if (added > 0) setTimeout(() => showToast(added + ' recurring ' + (added === 1 ? 'expense was' : 'expenses were') + ' added automatically.', { duration: 4500 }), 350);
    setInterval(refreshDateIfNeeded, 60000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) { refreshDateIfNeeded(); pullServerState(true); } });
    window.addEventListener('focus', () => { refreshDateIfNeeded(); pullServerState(true); });
    window.addEventListener('online', reconnectSync);
    if (window.matchMedia) {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      const onChange = () => { if (state && state.settings.theme === 'system') applyTheme(); };
      if (mq.addEventListener) mq.addEventListener('change', onChange); else if (mq.addListener) mq.addListener(onChange);
    }
  }
  init();
})();
