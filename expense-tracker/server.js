'use strict';

/*
 * Saldo local server: serves the app and syncs state between phone and laptop.
 * All expenses are added by hand in the browser. No photo or AI service is used.
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const vm = require('vm');
const { Store } = require('./lib/store');

const APP_DIR = __dirname;
const MAX_STATE_BYTES = 8 * 1024 * 1024;
const COOKIE_NAME = 'saldo_auth';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json'
};

class HttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code || 'HTTP_ERROR';
  }
}

function loadCore() {
  const code = fs.readFileSync(path.join(APP_DIR, 'core.js'), 'utf8');
  const ctx = { console };
  vm.createContext(ctx);
  vm.runInContext(code + '\nthis.SaldoCore = SaldoCore;', ctx, { filename: 'core.js' });
  return ctx.SaldoCore;
}

function loadDotEnv(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (err) { return; }
  text.split(/\r?\n/).forEach(line => {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (!m) return;
    let value = m[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    if (process.env[m[1]] == null) process.env[m[1]] = value;
  });
}

function isLoopback(req) {
  const a = String((req.socket && req.socket.remoteAddress) || '');
  return a === '::1' || a === '127.0.0.1' || a.startsWith('127.') || a === '::ffff:127.0.0.1';
}

function parseCookies(header) {
  const out = {};
  String(header || '').split(';').forEach(part => {
    const i = part.indexOf('=');
    if (i < 0) return;
    const k = part.slice(0, i).trim(), v = part.slice(i + 1).trim();
    if (k) out[k] = v;
  });
  return out;
}

function securityHeaders(extra) {
  return Object.assign({
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'X-Frame-Options': 'DENY'
  }, extra || {});
}

function sendJson(res, status, payload, extraHeaders) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  res.writeHead(status, securityHeaders(Object.assign({
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store'
  }, extraHeaders || {})));
  res.end(body);
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length'] || 0);
    if (declared && declared > limit) {
      reject(new HttpError(413, 'The request is too large.', 'TOO_LARGE'));
      req.resume();
      return;
    }
    const chunks = [];
    let total = 0, done = false;
    req.on('data', chunk => {
      if (done) return;
      total += chunk.length;
      if (total > limit) {
        done = true;
        reject(new HttpError(413, 'The request is too large.', 'TOO_LARGE'));
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => { if (!done) { done = true; resolve(Buffer.concat(chunks)); } });
    req.on('error', err => { if (!done) { done = true; reject(err); } });
  });
}

async function readJson(req, limit) {
  const buf = await readBody(req, limit);
  if (!buf.length) return {};
  try {
    const parsed = JSON.parse(buf.toString('utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
    return parsed;
  } catch (err) {
    throw new HttpError(400, 'The request body must be valid JSON.', 'BAD_JSON');
  }
}

function wantsHtml(req) {
  return /text\/html/i.test(String(req.headers.accept || ''));
}

function createSaldoServer(options) {
  options = options || {};
  const core = options.core || loadCore();
  const dataDir = options.dataDir || path.join(APP_DIR, 'data');
  const store = new Store(dataDir, core);
  const logger = options.logger || (() => {});
  const accessToken = store.accessToken();
  const startedAt = new Date().toISOString();

  function serveStatic(req, res, pathname) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { error: 'Method not allowed.' });
    if (pathname === '/favicon.ico') { res.writeHead(204, securityHeaders()); res.end(); return; }
    const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    // Only top-level web assets are public. Source, data, tests and dotfiles are never served.
    if (!/^[A-Za-z0-9._-]+$/.test(rel) || rel.startsWith('.') || rel.includes('..')) return sendJson(res, 404, { error: 'Not found.' });
    const ext = path.extname(rel).toLowerCase();
    if (!MIME[ext] || rel === 'server.js') return sendJson(res, 404, { error: 'Not found.' });
    const file = path.join(APP_DIR, rel);
    let stat;
    try { stat = fs.statSync(file); } catch (err) { return sendJson(res, 404, { error: 'Not found.' }); }
    if (!stat.isFile()) return sendJson(res, 404, { error: 'Not found.' });
    const headers = securityHeaders({
      'Content-Type': MIME[ext],
      'Content-Length': stat.size,
      'Cache-Control': ext === '.html' || ext === '.css' || ext === '.js' ? 'no-cache' : 'public, max-age=3600'
    });
    res.writeHead(200, headers);
    if (req.method === 'HEAD') { res.end(); return; }
    fs.createReadStream(file).on('error', () => { try { res.destroy(); } catch (e) { /* ignore */ } }).pipe(res);
  }

  async function handleApi(req, res, pathname, url) {
    // State changes must be same-origin JSON. This stops other web pages from writing to a local server.
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const site = String(req.headers['sec-fetch-site'] || '').toLowerCase();
      if (site === 'cross-site') throw new HttpError(403, 'Cross-site requests are not allowed.', 'CROSS_SITE');
      const origin = req.headers.origin;
      if (origin && req.headers.host) {
        let originHost = '';
        try { originHost = new URL(String(origin)).host; } catch (err) { originHost = ''; }
        if (originHost !== req.headers.host) throw new HttpError(403, 'Cross-site requests are not allowed.', 'CROSS_SITE');
      }
      if ((req.method === 'PUT' || req.method === 'POST' || req.method === 'PATCH') && !/^application\/json\b/i.test(String(req.headers['content-type'] || ''))) {
        throw new HttpError(415, 'Send JSON with Content-Type: application/json.', 'BAD_CONTENT_TYPE');
      }
    }
    if (pathname === '/api/status' && req.method === 'GET') {
      return sendJson(res, 200, { ok: true, app: 'saldo', storage: 'server', hosted: false, startedAt });
    }
    if (pathname === '/api/state' && req.method === 'GET') {
      const record = store.readRecord(core.todayISO());
      return sendJson(res, 200, { ok: true, revision: record.revision, updatedAt: record.updatedAt, state: record.state });
    }
    if (pathname === '/api/state' && req.method === 'PUT') {
      const body = await readJson(req, MAX_STATE_BYTES);
      const todayIso = core.todayISO();
      let clean;
      try { clean = core.sanitizeState(body.state, todayIso); }
      catch (err) { throw new HttpError(400, 'The state is not valid: ' + (err && err.message ? err.message : 'unknown error'), 'INVALID_STATE'); }
      const current = store.readRecord(todayIso);
      // Optimistic locking: when a browser sends the revision its change is based on, a newer server
      // revision means another device saved in between. Return both versions so the browser can merge.
      if (body.baseRevision != null && Number.isFinite(Number(body.baseRevision)) && Math.round(Number(body.baseRevision)) !== current.revision) {
        return sendJson(res, 409, { ok: false, code: 'CONFLICT', error: 'The data changed on another device.', revision: current.revision, state: current.state });
      }
      const record = store.writeState(clean, todayIso);
      return sendJson(res, 200, { ok: true, revision: record.revision, updatedAt: record.updatedAt });
    }
    return sendJson(res, 404, { error: 'Unknown API route.' });
  }

  async function handler(req, res) {
    let url, pathname;
    try {
      url = new URL(req.url, 'http://localhost');
      pathname = decodeURIComponent(url.pathname);
    } catch (err) {
      return sendJson(res, 400, { error: 'Bad request.' });
    }
    if (pathname.length > 1 && pathname.endsWith('/')) pathname = pathname.slice(0, -1);

    // LAN access uses the secret link printed in the terminal. Loopback needs no key.
    const cookies = parseCookies(req.headers.cookie);
    let authorized = isLoopback(req) || cookies[COOKIE_NAME] === accessToken;
    if (!authorized && url.searchParams.get('key') === accessToken) {
      if (req.method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
        res.writeHead(302, securityHeaders({
          Location: pathname,
          'Set-Cookie': COOKIE_NAME + '=' + accessToken + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000'
        }));
        res.end();
        return;
      }
      authorized = true;
    }
    if (!authorized) {
      if (pathname.startsWith('/api/') || !wantsHtml(req) && req.method !== 'GET') {
        return sendJson(res, 401, { error: 'Open the private Saldo link shown in the terminal on your computer.' });
      }
      const body = '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Saldo – private link needed</title><body style="font-family:system-ui,sans-serif;background:#f4f1ea;color:#1b241f;padding:32px;line-height:1.5"><h1 style="font-size:24px">Open Saldo with your private link</h1><p>This page is protected. On the computer that runs Saldo, copy the phone link shown in the terminal and open it on this phone. You only need to do this once.</p></body>';
      res.writeHead(401, securityHeaders({ 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store' }));
      res.end(body);
      return;
    }

    try {
      if (pathname.startsWith('/api/')) { await handleApi(req, res, pathname, url); return; }
      if (req.method === 'GET' || req.method === 'HEAD') { serveStatic(req, res, pathname); return; }
      return sendJson(res, 405, { error: 'Method not allowed.' });
    } catch (err) {
      if (err instanceof HttpError) return sendJson(res, err.status, { error: err.message, code: err.code });
      logger('Request failed: ' + (err && err.stack ? err.stack : String(err)));
      return sendJson(res, 500, { error: 'Something went wrong on the local server.', code: 'SERVER_ERROR' });
    }
  }

  const server = http.createServer((req, res) => { handler(req, res); });
  server.requestTimeout = 30000;
  server.headersTimeout = 30000;

  let closed = false;
  async function close() {
    if (closed) return;
    closed = true;
    await new Promise(resolve => server.close(() => resolve()));
  }

  return { server, store, core, accessToken, close };
}

function lanAddresses() {
  const out = [];
  const nets = os.networkInterfaces();
  Object.keys(nets).forEach(name => {
    (nets[name] || []).forEach(net => {
      if (net && net.family === 'IPv4' && !net.internal) out.push(net.address);
    });
  });
  return out;
}

function main() {
  loadDotEnv(path.join(APP_DIR, '.env'));
  const host = process.env.HOST || '127.0.0.1';
  const port = Number(process.env.PORT || 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error('PORT must be a number between 1 and 65535.');
    process.exit(1);
  }
  const app = createSaldoServer({ logger: msg => console.log('[saldo] ' + msg) });
  app.server.on('error', err => {
    if (err && err.code === 'EADDRINUSE') console.error('Port ' + port + ' is already in use. Start with another port: PORT=3100 npm start');
    else console.error('Saldo could not start: ' + (err && err.message ? err.message : err));
    process.exit(1);
  });
  app.server.listen(port, host, () => {
    const isLan = host === '0.0.0.0' || host === '::';
    console.log('');
    console.log('  Saldo is running.');
    console.log('  Laptop:  http://localhost:' + port);
    if (isLan) {
      const ips = lanAddresses();
      if (ips.length) {
        ips.forEach(ip => console.log('  Phone:   http://' + ip + ':' + port + '/?key=' + app.accessToken + '   (open this private link once on the phone)'));
      } else {
        console.log('  Phone:   no Wi-Fi/LAN address found. Connect this computer to Wi-Fi and restart.');
      }
      console.log('  Phone and laptop must be on the same Wi-Fi. Use this only on a network you trust.');
    } else {
      console.log('  Phone:   run "npm run start:lan" to open Saldo on your phone on the same Wi-Fi.');
    }
    console.log('  Data:    ' + path.join(APP_DIR, 'data'));
    console.log('  Stop:    press Ctrl+C');
    console.log('');
  });
  const stop = () => { app.close().then(() => process.exit(0)).catch(() => process.exit(0)); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

if (require.main === module) main();

module.exports = { createSaldoServer, loadDotEnv, HttpError, MIME };
