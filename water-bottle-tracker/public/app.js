(() => {
  'use strict';

  const CACHE_KEY = 'waterLog.v2';
  const QUEUE_KEY = 'waterLog.queue.v2';
  const MIGRATED_KEY = 'waterLog.migrated.v2';
  const GLASS_ML = 350;
  const DEFAULT_GOAL = 6;
  const MAX_GOAL = 30;
  const HISTORY_DAYS = 7;
  // Evening check-in: after this local time, glasses still owed are called out.
  const REMINDER_HOUR = 23;
  const REMINDER_MINUTE = 30;

  const el = {
    dateLabel: document.getElementById('date-label'),
    syncPill: document.getElementById('sync-pill'),
    count: document.getElementById('count'),
    countUnit: document.getElementById('count-unit'),
    status: document.getElementById('status'),
    lastLog: document.getElementById('last-log'),
    timeList: document.getElementById('time-list'),
    timesHint: document.getElementById('times-hint'),
    fill: document.getElementById('glass-fill'),
    glass: document.getElementById('glass'),
    addBtn: document.getElementById('add-btn'),
    undoBtn: document.getElementById('undo-btn'),
    settingsBtn: document.getElementById('settings-btn'),
    bars: document.getElementById('bars'),
    weekTotal: document.getElementById('week-total'),
    dialog: document.getElementById('settings'),
    goalValue: document.getElementById('goal-value'),
    goalTotal: document.getElementById('goal-total'),
    goalDown: document.getElementById('goal-down'),
    goalUp: document.getElementById('goal-up'),
    clearToday: document.getElementById('clear-today'),
    doneBtn: document.getElementById('done-btn'),
    accountLine: document.getElementById('account-line'),
    signinLink: document.getElementById('signin-link'),
    signoutForm: document.getElementById('signout-form'),
    tokenBtn: document.getElementById('token-btn'),
    tokenBox: document.getElementById('token-box'),
    tokenLogUrl: document.getElementById('token-log-url'),
    tokenTodayUrl: document.getElementById('token-today-url'),
    copyToken: document.getElementById('copy-token'),
    tokenHint: document.getElementById('token-hint'),
    revokeLinks: document.getElementById('revoke-links'),
    syncNote: document.getElementById('sync-note'),
    reminderUrl: document.getElementById('token-reminder-url'),
    nightBanner: document.getElementById('night-banner'),
    nightTitle: document.getElementById('night-title'),
    nightSub: document.getElementById('night-sub'),
    nightClose: document.getElementById('night-close'),
  };

  const state = {
    goal: DEFAULT_GOAL,
    days: {},
    logged: {},
    times: {},
    user: null,
    signedIn: false,
    pending: loadPending(),
    goalPending: false,
  };

  let currentDay = dayKey();
  let syncing = false;
  let reminderDismissed = false;

  loadCache();
  render();
  refresh();

  /* ---------- storage ---------- */

  function dayKey(date = new Date()) {
    return [
      date.getFullYear(),
      String(date.getMonth() + 1).padStart(2, '0'),
      String(date.getDate()).padStart(2, '0'),
    ].join('-');
  }

  function loadCache() {
    try {
      // Import counts saved by the pre-account version of the app.
      let raw = localStorage.getItem(CACHE_KEY);
      if (!raw) raw = localStorage.getItem('waterLog.v1');
      if (!raw) return;
      const data = JSON.parse(raw);
      const goal = Number(data && data.goal);
      if (Number.isFinite(goal) && goal >= 1) {
        state.goal = Math.min(MAX_GOAL, Math.round(goal));
      }
      if (data && data.days && typeof data.days === 'object') {
        state.days = data.days;
      }
      if (data && data.logged && typeof data.logged === 'object') {
        state.logged = data.logged;
      }
      if (data && data.times && typeof data.times === 'object') {
        state.times = data.times;
      }
    } catch (error) {
      /* corrupt cache — start empty */
    }
  }

  function saveCache() {
    try {
      localStorage.setItem(
        CACHE_KEY,
        JSON.stringify({
          goal: state.goal,
          days: state.days,
          logged: state.logged,
          times: state.times,
        })
      );
    } catch (error) {
      /* storage full or blocked */
    }
  }

  function loadPending() {
    try {
      const raw = localStorage.getItem(QUEUE_KEY);
      const data = raw ? JSON.parse(raw) : null;
      if (!data || typeof data !== 'object') return {};

      // Older queues stored a bare count per day; new ones carry the log time too.
      const queue = {};
      for (const [day, value] of Object.entries(data)) {
        if (value && typeof value === 'object') {
          queue[day] = {
            count: Number(value.count) || 0,
            at: Number(value.at) || 0,
            times: Array.isArray(value.times) ? value.times : [],
          };
        } else {
          queue[day] = { count: Number(value) || 0, at: 0, times: [] };
        }
      }
      return queue;
    } catch (error) {
      return {};
    }
  }

  function savePending() {
    try {
      localStorage.setItem(QUEUE_KEY, JSON.stringify(state.pending));
    } catch (error) {
      /* ignore */
    }
  }

  function getCount(day) {
    const value = Number(state.days[day]);
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
  }

  function getLogged(day) {
    const value = Number(state.logged[day]);
    return Number.isFinite(value) && value > 0 ? value : 0;
  }

  function getTimes(day) {
    const list = state.times[day];
    return Array.isArray(list) ? list : [];
  }

  function lastKnown(list) {
    for (let i = list.length - 1; i >= 0; i--) {
      const at = Number(list[i]);
      if (Number.isFinite(at) && at > 0) return at;
    }
    return 0;
  }

  /* ---------- rendering ---------- */

  function glasses(n) {
    return n + (n === 1 ? ' glass' : ' glasses');
  }

  function formatVolume(ml) {
    if (ml >= 1000) {
      const liters = Math.round((ml / 1000) * 100) / 100;
      return liters.toLocaleString(undefined, { maximumFractionDigits: 2 }) + ' L';
    }
    return Math.round(ml).toLocaleString() + ' ml';
  }

  function formatTime(at) {
    return new Date(at).toLocaleTimeString(undefined, {
      hour: 'numeric',
      minute: '2-digit',
    });
  }

  function lastLogText(count) {
    if (count === 0) return 'No glass logged today yet.';

    const at = getLogged(currentDay);
    if (!at) return 'Last glass logged today.';

    return 'Last glass logged at ' + formatTime(at) + '.';
  }

  function renderTimes(count) {
    const times = getTimes(currentDay);
    const rows = [];

    for (let index = 0; index < count; index++) {
      const at = Number(times[index]);
      const known = Number.isFinite(at) && at > 0;
      rows.push(
        '<li class="time-row">' +
          '<span class="time-index">' + (index + 1) + '</span>' +
          '<span class="time-when' + (known ? '' : ' is-missing') + '">' +
            (known ? formatTime(at) : 'not recorded') +
          '</span>' +
        '</li>'
      );
    }

    el.timeList.innerHTML = rows.join('');

    el.timesHint.textContent =
      count === 0 ? 'No glasses yet today. Each glass you log is timed here.' : '';
  }

  function statusText(count, goal) {
    if (count === 0) return 'Tap below to log your first glass.';
    if (count < goal) {
      const left = goal - count;
      return glasses(left) + ' · ' + formatVolume(left * GLASS_ML) + ' to go.';
    }
    if (count === goal) {
      return 'Goal reached — ' + formatVolume(count * GLASS_ML) + ' today.';
    }
    return 'Goal reached — ' + glasses(count - goal) + ' past it.';
  }

  function syncLabel() {
    const pending = Object.keys(state.pending).length > 0 || state.goalPending;
    if (!state.signedIn) return 'This iPad only';
    if (!navigator.onLine) return 'Offline · saved here';
    return pending ? 'Syncing…' : 'Synced to your account';
  }

  function render() {
    const count = getCount(currentDay);
    const goal = state.goal;
    const percent = Math.min(100, (count / goal) * 100);
    const volume = formatVolume(count * GLASS_ML);

    el.dateLabel.textContent = new Date().toLocaleDateString(undefined, {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
    });

    el.syncPill.textContent = syncLabel();
    el.syncPill.classList.toggle('is-synced', state.signedIn && navigator.onLine);

    el.count.textContent = String(count);
    el.countUnit.textContent = 'of ' + goal + (goal === 1 ? ' glass' : ' glasses');
    el.fill.style.height = percent + '%';
    el.glass.setAttribute(
      'aria-label',
      'Glass of water, ' + count + ' of ' + goal + ' glasses, ' + volume + ' today'
    );

    el.status.textContent = statusText(count, goal);
    el.status.classList.toggle('is-done', count >= goal);
    el.lastLog.textContent = lastLogText(count);
    renderTimes(count);
    el.undoBtn.disabled = count === 0;

    renderReminder(count, goal);

    el.goalValue.textContent = String(goal);
    el.goalTotal.textContent = 'That is ' + formatVolume(goal * GLASS_ML) + ' of water a day.';

    renderAccount();
    renderHistory(goal);
  }

  function reminderDue(now) {
    return (
      now.getHours() > REMINDER_HOUR ||
      (now.getHours() === REMINDER_HOUR && now.getMinutes() >= REMINDER_MINUTE)
    );
  }

  function renderReminder(count, goal) {
    const remaining = goal - count;
    const show = remaining > 0 && !reminderDismissed && reminderDue(new Date());

    el.nightBanner.hidden = !show;
    if (!show) return;

    el.nightTitle.textContent =
      remaining === 1
        ? '1 glass remaining — please drink it.'
        : remaining + ' glasses remaining — please drink them.';
    el.nightSub.textContent = formatVolume(remaining * GLASS_ML) + ' still to drink today.';
  }

  function renderAccount() {
    const signedIn = state.signedIn;
    const user = state.user;

    if (signedIn) {
      const name = user && (user.name || user.email);
      el.accountLine.textContent = name
        ? 'Signed in as ' + name
        : 'Signed in — your glasses are saved to your account.';
    } else {
      el.accountLine.textContent =
        'Not signed in — your glasses are saved on this iPad only. Sign in to keep them in your account.';
    }

    el.signinLink.hidden = signedIn;
    el.signoutForm.hidden = !signedIn;
    el.tokenBtn.hidden = !signedIn;
    if (!signedIn) el.tokenBox.hidden = true;

    const pending = Object.keys(state.pending).length;
    el.syncNote.textContent = signedIn
      ? pending
        ? pending + (pending === 1 ? ' change' : ' changes') + ' waiting to sync.'
        : 'Everything is saved to your account.'
      : 'Signing in on both your iPad and iPhone keeps the same history.';
  }

  function renderHistory(goal) {
    const today = new Date();
    const days = [];

    for (let offset = HISTORY_DAYS - 1; offset >= 0; offset--) {
      const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() - offset);
      const key = dayKey(date);
      days.push({ key: key, date: date, count: getCount(key) });
    }

    const peak = Math.max(goal, 1, ...days.map((d) => d.count));

    el.bars.innerHTML = days
      .map((day) => {
        const height = Math.round((day.count / peak) * 100);
        const isToday = day.key === currentDay;
        const label = day.date.toLocaleDateString(undefined, { weekday: 'short' });
        return (
          '<li class="bar-item' + (isToday ? ' is-today' : '') + '">' +
            '<span class="bar-value">' + day.count + '</span>' +
            '<div class="bar-track">' +
              '<div class="bar-fill' + (day.count === 0 ? ' is-empty' : '') + '" style="height:' + height + '%"></div>' +
            '</div>' +
            '<span class="bar-day">' + label + '</span>' +
          '</li>'
        );
      })
      .join('');

    const total = days.reduce((sum, day) => sum + day.count, 0);
    el.weekTotal.textContent =
      glasses(total) + ' · ' + formatVolume(total * GLASS_ML) + ' in the last 7 days.';
  }

  /* ---------- actions ---------- */

  function setCount(day, count, times) {
    if (count > 0) {
      state.days[day] = count;

      const list = (Array.isArray(times) ? times : []).slice(0, count);
      while (list.length < count) list.push(null);
      state.times[day] = list;

      const last = lastKnown(list);
      if (last) state.logged[day] = last;
      else delete state.logged[day];
    } else {
      delete state.days[day];
      delete state.logged[day];
      delete state.times[day];
    }

    saveCache();
    state.pending[day] = {
      count: count,
      at: count > 0 ? getLogged(day) : 0,
      times: count > 0 ? getTimes(day) : [],
    };
    savePending();
    render();
    flush();
  }

  function change(delta) {
    const count = getCount(currentDay);
    const next = Math.max(0, count + delta);
    const times = getTimes(currentDay).slice();

    if (delta > 0) {
      // A glass added: give it its own slot, keeping any earlier times as they are.
      while (times.length < count) times.push(null);
      times.push(Date.now());
    } else {
      // Undo drops the last glass with its time, so the previous glass's time returns.
      times.length = next;
    }

    setCount(currentDay, next, times);

    if (delta > 0) {
      el.count.classList.remove('pop');
      void el.count.offsetWidth;
      el.count.classList.add('pop');
    }
  }

  function setGoal(value) {
    state.goal = Math.min(MAX_GOAL, Math.max(1, value));
    saveCache();
    state.goalPending = true;
    render();
    flush();
  }

  /* ---------- server sync ---------- */

  async function refresh() {
    if (syncing) return;
    syncing = true;

    try {
      const response = await fetch('/api/state', {
        headers: { accept: 'application/json' },
        cache: 'no-store',
        credentials: 'same-origin',
      });

      if (response.status === 401) {
        state.signedIn = false;
        state.user = null;
        render();
        return;
      }
      if (!response.ok) throw new Error('state ' + response.status);

      const data = await response.json();
      const hadLocal = Object.keys(state.days).length > 0 && !localStorage.getItem(MIGRATED_KEY);
      const remoteDays = data.days && typeof data.days === 'object' ? data.days : {};

      state.signedIn = true;
      state.user = data.user || null;
      if (Number.isFinite(data.goal)) state.goal = data.goal;

      state.days = Object.assign({}, state.days, remoteDays);
      state.logged = Object.assign({}, state.logged, data.logged || {});
      state.times = Object.assign({}, state.times, data.times || {});
      for (const day of Object.keys(state.pending)) {
        state.days[day] = state.pending[day].count;
        if (state.pending[day].at) state.logged[day] = state.pending[day].at;
        if (Array.isArray(state.pending[day].times) && state.pending[day].times.length) {
          state.times[day] = state.pending[day].times;
        }
      }
      saveCache();
      render();

      if (Object.keys(remoteDays).length === 0 && hadLocal) {
        await migrateLocalDays();
      }

      await postPrefs({ tz: -new Date().getTimezoneOffset() });
      await flush();
      render();
    } catch (error) {
      // Offline or the server is unreachable: keep working from the cache.
      render();
    } finally {
      syncing = false;
    }
  }

  async function migrateLocalDays() {
    if (localStorage.getItem(MIGRATED_KEY)) return;

    for (const [day, count] of Object.entries(state.days)) {
      if (!count) continue;
      try {
        const response = await fetch('/api/day', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ day: day, count: count }),
          credentials: 'same-origin',
        });
        if (!response.ok) return;
      } catch (error) {
        return;
      }
    }

    try {
      localStorage.setItem(MIGRATED_KEY, '1');
    } catch (error) {
      /* ignore */
    }
  }

  async function postPrefs(body) {
    try {
      const response = await fetch('/api/prefs', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        credentials: 'same-origin',
      });
      return response.ok;
    } catch (error) {
      return false;
    }
  }

  async function flush() {
    if (!state.signedIn) return;

    for (const day of Object.keys(state.pending)) {
      const entry = state.pending[day];
      const count = entry.count;
      try {
        const body = { day: day, count: count };
        if (entry.at) body.at = entry.at;
        if (Array.isArray(entry.times) && entry.times.length) body.times = entry.times;

        const response = await fetch('/api/day', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
          credentials: 'same-origin',
        });

        if (response.status === 401) {
          state.signedIn = false;
          render();
          return;
        }
        if (!response.ok) return;

        if (state.pending[day] && state.pending[day].count === count) {
          delete state.pending[day];
          savePending();
        }
      } catch (error) {
        return;
      }
    }

    if (state.goalPending) {
      const sent = state.goal;
      const ok = await postPrefs({ goal: sent });
      if (ok && state.goal === sent) state.goalPending = false;
    }

    render();
  }

  /* ---------- events ---------- */

  el.addBtn.addEventListener('click', () => change(1));
  el.undoBtn.addEventListener('click', () => change(-1));

  el.settingsBtn.addEventListener('click', () => {
    if (typeof el.dialog.showModal === 'function') {
      el.dialog.showModal();
    } else {
      el.dialog.setAttribute('open', '');
    }
  });

  el.doneBtn.addEventListener('click', () => {
    if (typeof el.dialog.close === 'function') {
      el.dialog.close();
    } else {
      el.dialog.removeAttribute('open');
    }
  });

  el.nightClose.addEventListener('click', () => {
    reminderDismissed = true;
    render();
  });

  el.goalDown.addEventListener('click', () => setGoal(state.goal - 1));
  el.goalUp.addEventListener('click', () => setGoal(state.goal + 1));
  el.clearToday.addEventListener('click', () => setCount(currentDay, 0));

  el.tokenBtn.addEventListener('click', async () => {
    el.tokenBtn.disabled = true;
    el.tokenHint.textContent = 'Creating…';
    try {
      const response = await fetch('/api/shortcut', {
        method: 'POST',
        credentials: 'same-origin',
      });
      if (!response.ok) throw new Error('token ' + response.status);
      const data = await response.json();
      const base = location.origin;
      el.tokenLogUrl.value = base + '/api/shortcut/log?token=' + data.token;
      el.tokenTodayUrl.value = base + '/api/shortcut/today?token=' + data.token;
      el.reminderUrl.value =
        base + '/api/shortcut/reminder?token=' + data.token + '&format=text';
      el.tokenBox.hidden = false;
      el.tokenHint.textContent =
        'This adds a link; links you made earlier keep working. Copy it now — it is not shown again.';
    } catch (error) {
      el.tokenHint.textContent = 'Could not create a link. Check your connection and try again.';
    } finally {
      el.tokenBtn.disabled = false;
    }
  });

  el.revokeLinks.addEventListener('click', async () => {
    if (!confirm('Revoke every Shortcuts link? Existing shortcuts and the nightly reminder will stop working.')) {
      return;
    }
    try {
      const response = await fetch('/api/shortcut', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'revoke' }),
        credentials: 'same-origin',
      });
      if (!response.ok) throw new Error('revoke ' + response.status);
      el.tokenBox.hidden = true;
      el.tokenHint.textContent = 'All links revoked. Create a new one when you need it.';
    } catch (error) {
      el.tokenHint.textContent = 'Could not revoke the links. Check your connection.';
    }
  });

  el.copyToken.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(el.tokenLogUrl.value);
      el.copyToken.textContent = 'Copied';
      setTimeout(() => {
        el.copyToken.textContent = 'Copy log link';
      }, 1500);
    } catch (error) {
      el.tokenLogUrl.select();
    }
  });

  function checkDay() {
    const key = dayKey();
    if (key !== currentDay) {
      currentDay = key;
      render();
    }
  }

  setInterval(() => {
    checkDay();
    renderReminder(getCount(currentDay), state.goal);
  }, 30000);

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      checkDay();
      render();
      refresh();
    }
  });

  window.addEventListener('online', () => {
    render();
    refresh();
  });

  window.addEventListener('offline', render);

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    });
  }
})();
