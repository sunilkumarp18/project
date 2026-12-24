/*
 * Saldo hosted Worker (Cloudflare Workers + Sites).
 *
 * - Serves the static app from env.ASSETS (index.html, styles.css, core.js, app.js, icons).
 * - Sign in with Freebuff through @freebuff/auth (cookie session, no secrets).
 * - Keeps each user's tracker state in D1 (table "states", keyed by user.sub).
 * - All expenses are added by hand in the browser. No photos and no AI service are used.
 */

import { createFreebuffAuth, isSameOriginRequest } from '@freebuff/auth';
import core from './generated/core.mjs';

const MAX_STATE_BYTES = 8 * 1024 * 1024;

let cached = null;
let schemaPromise = null;

class ApiError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function fail(status, message, code) {
  throw new ApiError(status, message, code);
}

function setup(env) {
  const clientId = String(env.FREEBUFF_CLIENT_ID || '');
  const origin = String(env.APP_ORIGIN || '');
  if (cached && cached.clientId === clientId && cached.origin === origin) return cached;

  const auth = createFreebuffAuth({
    clientId,
    issuer: env.FREEBUFF_ISSUER || 'https://freebuff.com/oidc',
    baseUrl: origin,
    allowInsecureLocalhost: origin.startsWith('http://')
  });
  const handler = auth.wrap((request, innerEnv) => route(request, innerEnv, auth));
  cached = { clientId, origin, handler };
  return cached;
}

/**
 * Local development only: on a loopback origin (wrangler dev), DEV_USER_SUB pretends that
 * the visitor is signed in so the app can be tested end to end. Deployed environments have
 * an https APP_ORIGIN and never set DEV_USER_SUB, so this is always off in production.
 */
function devUser(env) {
  const origin = String(env.APP_ORIGIN || '');
  const isLoopback = /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(origin);
  if (!isLoopback || !env.DEV_USER_SUB) return null;
  return {
    sub: String(env.DEV_USER_SUB),
    name: env.DEV_USER_NAME ? String(env.DEV_USER_NAME) : 'Local Dev',
    email: env.DEV_USER_EMAIL ? String(env.DEV_USER_EMAIL) : undefined
  };
}

export default {
  fetch(request, env) {
    return setup(env).handler(request, env);
  }
};

async function route(request, env, auth) {
  const url = new URL(request.url);
  let path = url.pathname;
  if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1);

  if (!path.startsWith('/api/')) return env.ASSETS.fetch(request);

  const user = devUser(env) || (await auth.getUser(request));
  if (!user) {
    return json({ error: 'Sign in required. Open Saldo and tap "Sign in with Freebuff", then try again.', code: 'SIGN_IN_REQUIRED' }, 401);
  }

  const method = request.method;
  if (method !== 'GET' && method !== 'HEAD' && !isSameOriginRequest(request, env.APP_ORIGIN)) {
    return json({ error: 'Cross-site requests are not allowed.', code: 'CROSS_SITE' }, 403);
  }

  try {
    if (!env.DB) fail(503, 'Cloud storage is not ready yet. Try again in a moment.', 'STORAGE_UNAVAILABLE');
    try {
      await ensureSchema(env);
    } catch (err) {
      fail(503, 'Cloud storage is not ready yet. Try again in a moment.', 'STORAGE_UNAVAILABLE');
    }

    if (path === '/api/status') {
      if (method !== 'GET') return methodNotAllowed('GET');
      return json({
        ok: true, app: 'saldo', storage: 'cloud', hosted: true,
        user: { id: user.sub, name: user.name || null, email: user.email || null }
      });
    }
    // "return await" keeps errors inside this try/catch.
    if (path === '/api/state') return await stateRoute(request, env, user);

    return json({ error: 'Unknown API route.', code: 'NOT_FOUND' }, 404);
  } catch (err) {
    if (err instanceof ApiError) return json({ error: err.message, code: err.code }, err.status);
    console.error('Saldo API error: ' + (err && err.message ? err.message : String(err)));
    return json({ error: 'Something went wrong on the server. Try again.', code: 'SERVER_ERROR' }, 500);
  }
}

/* ---------- state (D1) ---------- */

function ensureSchema(env) {
  if (!schemaPromise) {
    schemaPromise = env.DB.prepare(
      'CREATE TABLE IF NOT EXISTS states (user_id TEXT PRIMARY KEY, revision INTEGER NOT NULL, updated_at TEXT, state_json TEXT NOT NULL)'
    ).run().catch((err) => {
      schemaPromise = null;
      throw err;
    });
  }
  return schemaPromise;
}

function freshState(todayIso) {
  return core.sanitizeState(core.defaultState(), todayIso);
}

async function readState(env, userId, todayIso) {
  const row = await env.DB.prepare('SELECT revision, updated_at, state_json FROM states WHERE user_id = ?')
    .bind(userId)
    .first();
  if (!row) return { revision: 0, updatedAt: null, state: freshState(todayIso) };
  let state;
  try {
    state = core.sanitizeState(JSON.parse(row.state_json), todayIso);
  } catch (err) {
    state = freshState(todayIso);
  }
  return {
    revision: Number.isFinite(Number(row.revision)) ? Math.max(0, Math.round(Number(row.revision))) : 0,
    updatedAt: typeof row.updated_at === 'string' ? row.updated_at : null,
    state
  };
}

async function stateRoute(request, env, user) {
  const todayIso = core.todayISO();
  if (request.method === 'GET') {
    const record = await readState(env, user.sub, todayIso);
    return json({ ok: true, revision: record.revision, updatedAt: record.updatedAt, state: record.state });
  }
  if (request.method !== 'PUT') return methodNotAllowed('GET, PUT');
  if (!/^application\/json\b/i.test(String(request.headers.get('content-type') || ''))) {
    fail(415, 'Send JSON with Content-Type: application/json.', 'BAD_CONTENT_TYPE');
  }
  const body = await readJson(request, MAX_STATE_BYTES);

  let clean;
  try {
    clean = core.sanitizeState(body.state, todayIso);
  } catch (err) {
    fail(400, 'The state is not valid: ' + (err && err.message ? err.message : 'unknown error'), 'INVALID_STATE');
  }

  const current = await readState(env, user.sub, todayIso);
  const baseRevision = body.baseRevision;
  if (baseRevision != null && Number.isFinite(Number(baseRevision)) && Math.round(Number(baseRevision)) !== current.revision) {
    return json({ ok: false, code: 'CONFLICT', error: 'The data changed on another device.', revision: current.revision, state: current.state }, 409);
  }

  const now = new Date().toISOString();
  const stateJson = JSON.stringify(clean);
  // D1 stores all of one user's data in a single row, and a row can hold at most 2 MB.
  if (new TextEncoder().encode(stateJson).length > 1900000) {
    fail(413, 'Your tracker data is larger than the 2 MB cloud save limit. Export a JSON backup, then remove some old entries.', 'STATE_TOO_LARGE');
  }
  let newRevision;

  if (current.revision > 0) {
    const res = await env.DB.prepare(
      'UPDATE states SET revision = revision + 1, updated_at = ?, state_json = ? WHERE user_id = ? AND revision = ?'
    ).bind(now, stateJson, user.sub, current.revision).run();
    const changes = res && res.meta && typeof res.meta.changes === 'number' ? res.meta.changes : 0;
    if (!changes) {
      const fresh = await readState(env, user.sub, todayIso);
      return json({ ok: false, code: 'CONFLICT', error: 'The data changed on another device.', revision: fresh.revision, state: fresh.state }, 409);
    }
    newRevision = current.revision + 1;
  } else {
    try {
      await env.DB.prepare(
        'INSERT INTO states (user_id, revision, updated_at, state_json) VALUES (?, 1, ?, ?)'
      ).bind(user.sub, now, stateJson).run();
    } catch (err) {
      const fresh = await readState(env, user.sub, todayIso);
      return json({ ok: false, code: 'CONFLICT', error: 'The data changed on another device.', revision: fresh.revision, state: fresh.state }, 409);
    }
    newRevision = 1;
  }

  return json({ ok: true, revision: newRevision, updatedAt: now });
}

/* ---------- helpers ---------- */

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff'
    }
  });
}

function methodNotAllowed(allow) {
  return new Response(JSON.stringify({ error: 'Method not allowed.', code: 'METHOD_NOT_ALLOWED' }), {
    status: 405,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      allow,
      'cache-control': 'private, no-store'
    }
  });
}

async function readJson(request, limit) {
  const declared = Number(request.headers.get('content-length') || 0);
  if (declared && declared > limit) fail(413, 'The request is too large.', 'TOO_LARGE');
  const text = await request.text();
  if (text.length > limit) fail(413, 'The request is too large.', 'TOO_LARGE');
  if (!text) return {};
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    fail(400, 'The request body must be valid JSON.', 'BAD_JSON');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    fail(400, 'The request body must be valid JSON.', 'BAD_JSON');
  }
  return parsed;
}
