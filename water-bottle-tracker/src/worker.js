import { createFreebuffAuth, isSameOriginRequest } from '@freebuff/auth';

const GLASS_ML = 350;
const DEFAULT_GOAL = 6;
const MAX_GOAL = 64;
const MAX_COUNT = 64;
// Writes are only accepted for days near today; the client's clock can drift a little.
const DAY_TOLERANCE_DAYS = 3;

let cached = null;
let schemaPromise = null;

export default {
  fetch(request, env) {
    return setup(env).handler(request, env);
  },
};

function setup(env) {
  if (
    cached &&
    cached.clientId === env.FREEBUFF_CLIENT_ID &&
    cached.origin === env.APP_ORIGIN
  ) {
    return cached;
  }

  const auth = createFreebuffAuth({
    clientId: env.FREEBUFF_CLIENT_ID,
    issuer: env.FREEBUFF_ISSUER,
    baseUrl: env.APP_ORIGIN,
    allowInsecureLocalhost: env.APP_ORIGIN.startsWith('http://'),
  });

  const handler = auth.wrap((request, innerEnv) => route(request, innerEnv, auth));
  cached = { clientId: env.FREEBUFF_CLIENT_ID, origin: env.APP_ORIGIN, handler };
  return cached;
}

async function route(request, env, auth) {
  const url = new URL(request.url);
  const path = url.pathname;

  // Token-authenticated endpoints for the iPad Shortcut and the native widget.
  if (
    path === '/api/shortcut/today' ||
    path === '/api/shortcut/log' ||
    path === '/api/shortcut/reminder'
  ) {
    return shortcutRoute(request, env, url);
  }

  if (
    path === '/api/state' ||
    path === '/api/day' ||
    path === '/api/prefs' ||
    path === '/api/shortcut'
  ) {
    const user = await auth.getUser(request);
    if (!user) return json({ error: 'sign_in_required' }, 401);
    if (!env.DB) return json({ error: 'storage_unavailable' }, 503);

    try {
      await ensureSchema(env);
    } catch (error) {
      return json({ error: 'storage_unavailable' }, 503);
    }

    if (path === '/api/state') return stateRoute(request, env, user);
    if (path === '/api/day') return dayRoute(request, env, user);
    if (path === '/api/prefs') return prefsRoute(request, env, user);
    return shortcutTokenRoute(request, env, user);
  }

  return env.ASSETS.fetch(request);
}

/* ---------- authenticated API ---------- */

async function stateRoute(request, env, user) {
  if (request.method !== 'GET') return methodNotAllowed('GET');

  const prefs = await env.DB.prepare(
    'SELECT goal, tz_offset FROM prefs WHERE user_id = ?'
  )
    .bind(user.sub)
    .first();

  const rows = await env.DB.prepare(
    'SELECT day, count, last_at FROM days WHERE user_id = ? ORDER BY day DESC LIMIT 60'
  )
    .bind(user.sub)
    .all();

  const days = {};
  const logged = {};
  for (const row of rows.results || []) {
    days[row.day] = row.count;
    if (row.last_at) logged[row.day] = row.last_at;
  }

  const timeRows = await env.DB.prepare(
    'SELECT day, position, at FROM glass_times WHERE user_id = ? ORDER BY day DESC, position ASC LIMIT 800'
  )
    .bind(user.sub)
    .all();

  // One slot per glass, in order; null means that glass predates the feature.
  const times = {};
  for (const row of timeRows.results || []) {
    const count = days[row.day] || 0;
    if (!count) continue;
    if (!times[row.day]) times[row.day] = new Array(count).fill(null);
    if (row.position >= 0 && row.position < count) times[row.day][row.position] = row.at;
  }

  return json({
    user: { name: user.name || null, email: user.email || null },
    goal: prefs ? prefs.goal : DEFAULT_GOAL,
    glass_ml: GLASS_ML,
    days,
    logged,
    times,
  });
}

async function dayRoute(request, env, user) {
  if (request.method !== 'POST') return methodNotAllowed('POST');
  if (!isSameOriginRequest(request, env.APP_ORIGIN)) return json({ error: 'forbidden' }, 403);

  const body = await readJson(request);
  const day = body && body.day;
  const count = body ? Number(body.count) : NaN;

  if (!isDay(day) || !Number.isInteger(count) || count < 0 || count > MAX_COUNT) {
    return json({ error: 'invalid_body' }, 400);
  }
  if (!withinTolerance(day)) return json({ error: 'invalid_day' }, 400);

  const now = Date.now();
  // Older clients send only a count; leave the recorded times untouched then.
  const hasTimes = Array.isArray(body && body.times);
  const times = hasTimes ? normaliseTimes(body.times, count, now) : [];
  const at = lastKnownTime(times) || logTime(body && body.at, now);

  // The client sends the whole day's list of glass times, so the row set is
  // replaced atomically: an undo simply drops the last glass (and its time),
  // which restores the previous glass's timestamp.
  const statements = [
    env.DB.prepare(
      `INSERT INTO days (user_id, day, count, updated_at, last_at)
       VALUES (?1, ?2, ?3, ?4, CASE WHEN ?3 > 0 THEN ?5 ELSE NULL END)
       ON CONFLICT(user_id, day) DO UPDATE SET
         last_at = CASE
           WHEN excluded.count = 0 THEN NULL
           WHEN excluded.count > days.count THEN excluded.last_at
           ELSE days.last_at END,
         count = excluded.count,
         updated_at = excluded.updated_at`
    ).bind(user.sub, day, count, now, at),
  ];

  if (hasTimes) {
    statements.push(
      env.DB.prepare('DELETE FROM glass_times WHERE user_id = ? AND day = ?').bind(user.sub, day)
    );

    times.forEach((value, index) => {
      if (!value) return;
      statements.push(
        env.DB.prepare(
          'INSERT INTO glass_times (user_id, day, position, at) VALUES (?, ?, ?, ?)'
        ).bind(user.sub, day, index, value)
      );
    });
  }

  await env.DB.batch(statements);

  return json({ ok: true, day, count });
}

async function prefsRoute(request, env, user) {
  if (request.method !== 'POST') return methodNotAllowed('POST');
  if (!isSameOriginRequest(request, env.APP_ORIGIN)) return json({ error: 'forbidden' }, 403);

  const body = await readJson(request);
  if (!body || typeof body !== 'object') return json({ error: 'invalid_body' }, 400);

  const current = await env.DB.prepare(
    'SELECT goal, tz_offset FROM prefs WHERE user_id = ?'
  )
    .bind(user.sub)
    .first();

  let goal = current ? current.goal : DEFAULT_GOAL;
  let tz = current ? current.tz_offset : 0;

  if (body.goal !== undefined) {
    const value = Number(body.goal);
    if (!Number.isInteger(value) || value < 1 || value > MAX_GOAL) {
      return json({ error: 'invalid_goal' }, 400);
    }
    goal = value;
  }

  if (body.tz !== undefined) {
    const value = Number(body.tz);
    if (!Number.isInteger(value) || value < -840 || value > 840) {
      return json({ error: 'invalid_tz' }, 400);
    }
    tz = value;
  }

  await env.DB.prepare(
    `INSERT INTO prefs (user_id, goal, tz_offset, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET goal = excluded.goal, tz_offset = excluded.tz_offset, updated_at = excluded.updated_at`
  )
    .bind(user.sub, goal, tz, Date.now())
    .run();

  return json({ ok: true, goal, tz });
}

/* ---------- Shortcuts / native app token API ---------- */

async function shortcutTokenRoute(request, env, user) {
  if (request.method === 'GET') {
    const row = await env.DB.prepare(
      'SELECT created_at FROM shortcut_tokens WHERE user_id = ? LIMIT 1'
    )
      .bind(user.sub)
      .first();
    return json({ has_token: Boolean(row) });
  }

  if (request.method !== 'POST') return methodNotAllowed('GET, POST');

  const body = await readJson(request);
  if (!isSameOriginRequest(request, env.APP_ORIGIN)) return json({ error: 'forbidden' }, 403);

  if (body && body.action === 'revoke') {
    await env.DB.prepare('DELETE FROM shortcut_tokens WHERE user_id = ?').bind(user.sub).run();
    return json({ ok: true, has_token: false });
  }

  const token = randomToken();
  const hash = await sha256Hex(token);
  const now = Date.now();

  // Additive on purpose: making a link in the app must never break a Shortcut
  // that already holds an older one. "revoke" is the way to kill them all.
  await env.DB.batch([
    env.DB.prepare(
      'INSERT INTO shortcut_tokens (token_hash, user_id, created_at) VALUES (?, ?, ?)'
    ).bind(hash, user.sub, now),
    env.DB.prepare(
      `DELETE FROM shortcut_tokens
        WHERE user_id = ?1 AND token_hash NOT IN (
          SELECT token_hash FROM shortcut_tokens WHERE user_id = ?1
          ORDER BY created_at DESC LIMIT 10
        )`
    ).bind(user.sub),
  ]);

  return json({ ok: true, token });
}

async function shortcutRoute(request, env, url) {
  const isLog = url.pathname === '/api/shortcut/log';
  const isReminder = url.pathname === '/api/shortcut/reminder';
  if (isLog ? request.method !== 'POST' : request.method !== 'GET') {
    return methodNotAllowed(isLog ? 'POST' : 'GET');
  }

  if (!env.DB) return json({ error: 'storage_unavailable' }, 503);

  const token = url.searchParams.get('token') || '';
  if (!/^[a-f0-9]{32}$/.test(token)) return json({ error: 'invalid_token' }, 401);

  try {
    await ensureSchema(env);
  } catch (error) {
    return json({ error: 'storage_unavailable' }, 503);
  }

  const hash = await sha256Hex(token);
  const owner = await env.DB.prepare(
    'SELECT user_id FROM shortcut_tokens WHERE token_hash = ?'
  )
    .bind(hash)
    .first();

  if (!owner) return json({ error: 'invalid_token' }, 401);

  const prefs = await env.DB.prepare(
    'SELECT goal, tz_offset FROM prefs WHERE user_id = ?'
  )
    .bind(owner.user_id)
    .first();

  const goal = prefs ? prefs.goal : DEFAULT_GOAL;
  const day = localDay(prefs ? prefs.tz_offset : 0);

  if (isLog) {
    const now = Date.now();
    await env.DB.prepare(
      `INSERT INTO days (user_id, day, count, updated_at, last_at) VALUES (?1, ?2, 1, ?3, ?3)
       ON CONFLICT(user_id, day) DO UPDATE SET
         count = min(count + 1, ${MAX_COUNT}),
         updated_at = excluded.updated_at,
         last_at = excluded.last_at`
    )
      .bind(owner.user_id, day, now)
      .run();
  }

  const today = await env.DB.prepare(
    'SELECT count FROM days WHERE user_id = ? AND day = ?'
  )
    .bind(owner.user_id, day)
    .first();

  const count = today ? today.count : 0;

  if (isLog) {
    await env.DB.prepare(
      'INSERT OR REPLACE INTO glass_times (user_id, day, position, at) VALUES (?, ?, ?, ?)'
    )
      .bind(owner.user_id, day, Math.max(0, count - 1), Date.now())
      .run();
  }

  if (isReminder) return reminderResponse(url, { day, count, goal });

  return json({
    day,
    count,
    goal,
    glass_ml: GLASS_ML,
    volume_ml: count * GLASS_ML,
  });
}

/**
 * What is still owed for today, for the nightly reminder automation.
 * `?format=text` returns the sentence itself (and 204 once the goal is met),
 * so a Shortcut can just show the response without any branching logic.
 */
function reminderResponse(url, { day, count, goal }) {
  const remaining = Math.max(0, goal - count);

  if (url.searchParams.get('format') === 'text') {
    if (remaining === 0) {
      return new Response(null, {
        status: 204,
        headers: { 'cache-control': 'private, no-store' },
      });
    }
    return new Response(reminderText(remaining) + '\n', {
      status: 200,
      headers: {
        'content-type': 'text/plain; charset=utf-8',
        'cache-control': 'private, no-store',
      },
    });
  }

  return json({
    day,
    count,
    goal,
    remaining,
    goal_met: remaining === 0,
    text: reminderText(remaining),
  });
}

function reminderText(remaining) {
  if (remaining <= 0) return 'All glasses done for today — nothing left to drink.';

  const ml = remaining * GLASS_ML;
  // Spelled out, because Siri reads "1.4 L" as "one point four ell".
  const liters = Math.round((ml / 1000) * 100) / 100;
  const volume = ml >= 1000 ? (liters === 1 ? '1 liter' : liters + ' liters') : ml + ' ml';

  if (remaining === 1) {
    return 'You have 1 glass (' + volume + ') remaining today — please drink it.';
  }
  return 'You have ' + remaining + ' glasses (' + volume + ') remaining today — please drink up.';
}

/* ---------- storage ---------- */

function ensureSchema(env) {
  if (!schemaPromise) {
    schemaPromise = migrate(env).catch((error) => {
      schemaPromise = null;
      throw error;
    });
  }
  return schemaPromise;
}

async function migrate(env) {
  await env.DB.batch([
    env.DB.prepare(
      `CREATE TABLE IF NOT EXISTS days (
         user_id TEXT NOT NULL,
         day TEXT NOT NULL,
         count INTEGER NOT NULL,
         updated_at INTEGER NOT NULL,
         last_at INTEGER,
         PRIMARY KEY (user_id, day)
       )`
    ),
      env.DB.prepare(
        `CREATE TABLE IF NOT EXISTS prefs (
           user_id TEXT PRIMARY KEY,
           goal INTEGER NOT NULL,
           tz_offset INTEGER NOT NULL DEFAULT 0,
           updated_at INTEGER NOT NULL
         )`
      ),
      env.DB.prepare(
        `CREATE TABLE IF NOT EXISTS shortcut_tokens (
           token_hash TEXT PRIMARY KEY,
           user_id TEXT NOT NULL,
           created_at INTEGER NOT NULL
         )`
      ),
      env.DB.prepare(
        `CREATE TABLE IF NOT EXISTS glass_times (
           user_id TEXT NOT NULL,
           day TEXT NOT NULL,
           position INTEGER NOT NULL,
           at INTEGER NOT NULL,
           PRIMARY KEY (user_id, day, position)
         )`
      ),
  ]);

  // Databases created before the timestamp existed need the column added, and
  // SQLite has no ADD COLUMN IF NOT EXISTS. Existing rows fall back to the last
  // write time so the line shows something sensible straight away.
  try {
    await env.DB.prepare('ALTER TABLE days ADD COLUMN last_at INTEGER').run();
    await env.DB.prepare('UPDATE days SET last_at = updated_at WHERE last_at IS NULL').run();
  } catch (error) {
    if (!/duplicate column/i.test(String((error && error.message) || error))) throw error;
  }

  // Glass times recorded before this table existed: the day's last_at is the
  // only one we know, so it fills the most recent glass and the rest stay blank.
  await env.DB.prepare(
    `INSERT OR IGNORE INTO glass_times (user_id, day, position, at)
     SELECT user_id, day, count - 1, last_at FROM days
      WHERE count > 0 AND last_at IS NOT NULL`
  ).run();
}

/* ---------- helpers ---------- */

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'private, no-store',
    },
  });
}

function methodNotAllowed(allow) {
  return new Response(JSON.stringify({ error: 'method_not_allowed' }), {
    status: 405,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      allow,
      'cache-control': 'private, no-store',
    },
  });
}

async function readJson(request) {
  try {
    return await request.json();
  } catch (error) {
    return null;
  }
}

function isDay(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value + 'T00:00:00Z'));
}

function withinTolerance(day) {
  const stamp = Date.parse(day + 'T00:00:00Z');
  return Math.abs(Date.now() - stamp) <= (DAY_TOLERANCE_DAYS + 1) * 86400000;
}

/**
 * The device's own time for the glass it just logged, so a write queued while
 * offline keeps the real moment instead of the sync time. Wildly wrong clocks
 * (far future, or older than two days) fall back to the server's clock.
 */
function logTime(value, now) {
  const at = Number(value);
  if (!Number.isFinite(at) || at <= 0) return now;
  if (at > now + 300000 || at < now - 2 * 86400000) return now;
  return Math.round(at);
}

/**
 * One entry per glass for the day, index = glass number. Nulls mark glasses
 * whose time was never recorded (or was logged before times existed).
 */
function normaliseTimes(value, count, now) {
  const list = new Array(count).fill(null);
  if (!Array.isArray(value)) return list;

  for (let i = 0; i < count && i < value.length; i++) {
    const at = value[i] === null || value[i] === undefined ? 0 : Number(value[i]);
    if (!Number.isFinite(at) || at <= 0) continue;
    if (at > now + 300000 || at < now - 4 * 86400000) continue;
    list[i] = Math.round(at);
  }
  return list;
}

function lastKnownTime(list) {
  for (let i = list.length - 1; i >= 0; i--) {
    if (list[i]) return list[i];
  }
  return 0;
}

function localDay(tzOffsetMinutes) {
  const shifted = new Date(Date.now() + (Number(tzOffsetMinutes) || 0) * 60000);
  const month = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const date = String(shifted.getUTCDate()).padStart(2, '0');
  return `${shifted.getUTCFullYear()}-${month}-${date}`;
}

function randomToken() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function sha256Hex(value) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
