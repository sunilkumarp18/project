'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createSaldoServer } = require('../server');

function tempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

async function listen(app, host) {
  await new Promise((resolve, reject) => {
    app.server.once('error', reject);
    app.server.listen(0, host, resolve);
  });
  return app.server.address().port;
}

test('local server: static files and state sync', async t => {
  const dataDir = tempDir('saldo-test-');
  const app = createSaldoServer({ dataDir });
  const port = await listen(app, '127.0.0.1');
  const base = 'http://127.0.0.1:' + port;
  t.after(async () => { await app.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

  await t.test('serves the app and blocks source, data and dotfiles', async () => {
    for (const [url, type] of [['/', 'text/html'], ['/index.html', 'text/html'], ['/styles.css', 'text/css'], ['/core.js', 'text/javascript'], ['/app.js', 'text/javascript']]) {
      const res = await fetch(base + url);
      assert.equal(res.status, 200, url);
      assert.ok(String(res.headers.get('content-type')).includes(type), url + ' content-type');
      if (url !== '/') await res.arrayBuffer();
    }
    for (const url of ['/server.js', '/package.json', '/lib/store.js', '/.env.example', '/data/state.json', '/test/server.test.js', '/node_modules/@freebuff/auth/package.json', '/%2e%2e%2fpackage.json', '/nope.txt']) {
      const res = await fetch(base + url);
      assert.notEqual(res.status, 200, url + ' must not be public');
      await res.arrayBuffer();
    }
    const fav = await fetch(base + '/favicon.ico');
    assert.equal(fav.status, 204);
    const post = await fetch(base + '/', { method: 'POST' });
    assert.equal(post.status, 405);
  });

  await t.test('index.html has no AI or receipt scan entry points', async () => {
    const html = await (await fetch(base + '/')).text();
    assert.ok(!/scan/i.test(html), 'no scan button');
    assert.ok(!/ai\b/i.test(html), 'no AI mention');
    assert.ok(html.includes('data-action="open-add"'));
  });

  await t.test('status reports the local server without AI or scan features', async () => {
    const st = await (await fetch(base + '/api/status')).json();
    assert.equal(st.ok, true);
    assert.equal(st.app, 'saldo');
    assert.equal(st.storage, 'server');
    assert.equal(st.hosted, false);
    assert.equal(st.ai, undefined);
    const scan = await fetch(base + '/api/receipts/scan', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(scan.status, 404);
    await scan.arrayBuffer();
  });

  await t.test('rejects cross-site writes and bad input with clear errors', async () => {
    const plain = await fetch(base + '/api/state', { method: 'PUT', headers: { 'Content-Type': 'text/plain' }, body: '{}' });
    assert.equal(plain.status, 415);
    assert.equal((await plain.json()).code, 'BAD_CONTENT_TYPE');
    const crossSite = await fetch(base + '/api/state', { method: 'PUT', headers: { 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'cross-site' }, body: '{}' });
    assert.equal(crossSite.status, 403);
    assert.equal((await crossSite.json()).code, 'CROSS_SITE');
    const badOrigin = await fetch(base + '/api/state', { method: 'PUT', headers: { 'Content-Type': 'application/json', Origin: 'http://evil.example' }, body: '{}' });
    assert.equal(badOrigin.status, 403);
    assert.equal((await badOrigin.json()).code, 'CROSS_SITE');
    const badJson = await fetch(base + '/api/state', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: '{oops' });
    assert.equal(badJson.status, 400);
    assert.equal((await badJson.json()).code, 'BAD_JSON');
  });

  await t.test('state sync: saves, sanitizes and increments the revision', async () => {
    const first = await (await fetch(base + '/api/state')).json();
    assert.equal(first.ok, true);
    assert.equal(first.revision, 0);
    assert.equal(first.state.expenses.length, 0);
    assert.equal(first.state.receipts, undefined);
    assert.equal(first.state.categories.length, 23);
    const ids = first.state.categories.map(c => c.id);
    for (const id of ['groceries', 'toiletries', 'cosmetics', 'leisure', 'travel', 'other']) assert.ok(ids.includes(id), 'category ' + id);
    assert.equal(first.state.settings.categoriesVersion, 2);

    const bad = await fetch(base + '/api/state', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ state: { expenses: 'nope' } }) });
    assert.equal(bad.status, 400);
    assert.equal((await bad.json()).code, 'INVALID_STATE');

    const state = first.state;
    state.expenses.push(
      { id: 'exp_11111111', name: 'Banana milk', amount: 23.57, date: '2026-12-21', categoryId: 'groceries', merchant: 'REWE', channel: 'online', splitCount: 4, paymentMethod: 'debit', note: 'Shared shop', createdAt: '2026-12-21T14:40:00.000Z' },
      { id: 'exp_22222222', amount: 5.8, date: '2026-12-21', categoryId: 'leisure', merchant: 'Kino', paymentMethod: 'cash', note: '', createdAt: '2026-12-21T14:40:01.000Z' }
    );
    const put = await fetch(base + '/api/state', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ state }) });
    assert.equal(put.status, 200);
    const putData = await put.json();
    assert.equal(putData.revision, 1);

    const second = await (await fetch(base + '/api/state')).json();
    assert.equal(second.revision, 1);
    assert.equal(second.state.expenses.length, 2);
    assert.equal(second.state.expenses[0].name, 'Banana milk');
    assert.equal(second.state.expenses[1].name, undefined, 'no name is stored when empty');
    assert.equal(second.state.expenses[0].channel, 'online');
    assert.equal(second.state.expenses[0].splitCount, 4);
    assert.equal(second.state.expenses[0].receiptId, undefined);
    assert.equal(second.state.expenses[1].channel, undefined, 'store is the default and is not stored');
    assert.equal(second.state.expenses[1].splitCount, undefined, 'split 1 is the default and is not stored');
    assert.equal(second.state.receipts, undefined);
    assert.ok(fs.existsSync(path.join(dataDir, 'state.json')));
    assert.ok(!fs.existsSync(path.join(dataDir, 'receipts')));

    // Optimistic locking: a save based on an old revision is refused with the current server state.
    const stale = await fetch(base + '/api/state', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ state: first.state, baseRevision: 0 }) });
    assert.equal(stale.status, 409);
    const staleData = await stale.json();
    assert.equal(staleData.code, 'CONFLICT');
    assert.equal(staleData.revision, 1);
    assert.equal(staleData.state.expenses.length, 2);
    assert.equal((await (await fetch(base + '/api/state')).json()).state.expenses.length, 2, 'conflict did not change data');

    const fresh = await fetch(base + '/api/state', { method: 'PUT', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ state: second.state, baseRevision: 1 }) });
    assert.equal(fresh.status, 200);
    assert.equal((await fresh.json()).revision, 2);
    assert.equal((await (await fetch(base + '/api/state')).json()).state.expenses.length, 2);
  });

  await t.test('saved state survives a server restart', async () => {
    const again = createSaldoServer({ dataDir });
    const port2 = await listen(again, '127.0.0.1');
    try {
      const res = await (await fetch('http://127.0.0.1:' + port2 + '/api/state')).json();
      assert.equal(res.revision, 2);
      assert.equal(res.state.expenses.length, 2);
      assert.equal(res.state.expenses[0].splitCount, 4);
    } finally {
      await again.close();
    }
  });
});

test('local server: an old saved state gets the new standard categories', async t => {
  const dataDir = tempDir('saldo-migrate-');
  fs.writeFileSync(path.join(dataDir, 'state.json'), JSON.stringify({
    revision: 4,
    updatedAt: '2026-12-01T10:00:00.000Z',
    state: {
      version: 1,
      categories: [
        { id: 'rent', name: 'My rent', color: '#2F6B52', budget: 90000, fixed: true },
        { id: 'groceries', name: 'Groceries', color: '#3B8C8A', budget: 42000, fixed: false },
        { id: 'other', name: 'Other', color: '#9A8F84', budget: 0, fixed: false }
      ],
      expenses: [{ id: 'exp_old00001', amount: 12.5, date: '2026-12-01', categoryId: 'groceries', merchant: 'REWE', paymentMethod: 'debit', note: '' }],
      recurring: [],
      receipts: [{ id: 'rcp_old12345', merchant: 'REWE', date: '2026-12-01', totalCents: 1250, categoryId: 'groceries', items: [] }],
      settings: { theme: 'dark' }
    }
  }));
  const app = createSaldoServer({ dataDir });
  const port = await listen(app, '127.0.0.1');
  t.after(async () => { await app.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const res = await (await fetch('http://127.0.0.1:' + port + '/api/state')).json();
  assert.equal(res.revision, 4);
  assert.equal(res.state.expenses.length, 1);
  assert.equal(res.state.receipts, undefined, 'old receipt records are dropped');
  assert.equal(res.state.settings.theme, 'dark');
  const byId = Object.fromEntries(res.state.categories.map(c => [c.id, c]));
  assert.equal(byId.rent.name, 'My rent', 'custom name is kept');
  assert.equal(byId.rent.budget, 90000, 'budget is kept');
  assert.equal(byId.groceries.budget, 42000);
  assert.ok(byId.toiletries && byId.cosmetics && byId.leisure && byId.travel && byId.sports, 'new standard categories are added');
  assert.equal(res.state.categories.length, 23);
  assert.equal(res.state.settings.categoriesVersion, 2);
});

test('LAN access needs the private link and cookie; loopback stays open', async t => {
  const lan = Object.values(os.networkInterfaces()).flat().find(n => n && n.family === 'IPv4' && !n.internal);
  if (!lan) { t.skip('No non-loopback network interface on this machine.'); return; }
  const dataDir = tempDir('saldo-lan-');
  const app = createSaldoServer({ dataDir });
  const port = await listen(app, '0.0.0.0');
  const ipBase = 'http://' + lan.address + ':' + port;
  const token = app.accessToken;
  t.after(async () => { await app.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

  const apiNoKey = await fetch(ipBase + '/api/status');
  assert.equal(apiNoKey.status, 401);
  assert.match((await apiNoKey.json()).error, /private Saldo link/i);
  const stateNoKey = await fetch(ipBase + '/api/state');
  assert.equal(stateNoKey.status, 401);
  const putNoKey = await fetch(ipBase + '/api/state', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: '{"state":{}}' });
  assert.equal(putNoKey.status, 401);

  const pageNoKey = await fetch(ipBase + '/', { headers: { Accept: 'text/html' } });
  assert.equal(pageNoKey.status, 401);
  assert.match(await pageNoKey.text(), /Open Saldo with your private link/);

  const wrong = await fetch(ipBase + '/?key=wrong-token', { headers: { Accept: 'text/html' }, redirect: 'manual' });
  assert.equal(wrong.status, 401);

  const login = await fetch(ipBase + '/?key=' + encodeURIComponent(token), { headers: { Accept: 'text/html' }, redirect: 'manual' });
  assert.equal(login.status, 302);
  assert.equal(login.headers.get('location'), '/');
  const cookie = login.headers.get('set-cookie');
  assert.ok(cookie && cookie.startsWith('saldo_auth=' + token), 'sets auth cookie');
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Strict/);
  assert.match(cookie, /Max-Age=31536000/);
  const cookieHeader = cookie.split(';')[0];

  const apiWithCookie = await fetch(ipBase + '/api/status', { headers: { Cookie: cookieHeader } });
  assert.equal(apiWithCookie.status, 200);
  assert.equal((await apiWithCookie.json()).ok, true);
  const pageWithCookie = await fetch(ipBase + '/', { headers: { Accept: 'text/html', Cookie: cookieHeader } });
  assert.equal(pageWithCookie.status, 200);
  assert.match(await pageWithCookie.text(), /<title>Saldo/);
  const badCookie = await fetch(ipBase + '/api/status', { headers: { Cookie: 'saldo_auth=not-the-token' } });
  assert.equal(badCookie.status, 401);

  // On the computer itself (loopback) no link is needed.
  const local = await fetch('http://127.0.0.1:' + port + '/api/status');
  assert.equal(local.status, 200);
  assert.equal((await local.json()).ok, true);
  const localPage = await fetch('http://127.0.0.1:' + port + '/');
  assert.equal(localPage.status, 200);
  await localPage.arrayBuffer();
});
