'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

/** Small file-backed store: one JSON state record for the local server. */
class Store {
  constructor(dataDir, core) {
    this.dataDir = dataDir;
    this.core = core;
    this.stateFile = path.join(dataDir, 'state.json');
    this.tokenFile = path.join(dataDir, '.access-token');
    fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  }

  _emptyRecord(today) {
    return { revision: 0, updatedAt: null, state: this.core.defaultState() };
  }

  _readRaw() {
    let text;
    try { text = fs.readFileSync(this.stateFile, 'utf8'); }
    catch (err) {
      if (err.code === 'ENOENT') return null;
      throw err;
    }
    try { return JSON.parse(text); }
    catch (err) {
      // Keep a copy of unreadable data so nothing is silently destroyed.
      const bad = this.stateFile + '.corrupt-' + Date.now();
      try { fs.renameSync(this.stateFile, bad); } catch (e) { /* ignore */ }
      return null;
    }
  }

  readRecord(today) {
    const todayIso = today || this.core.todayISO();
    const raw = this._readRaw();
    if (!raw) return this._emptyRecord(todayIso);
    try {
      const state = this.core.sanitizeState(raw.state || raw, todayIso);
      return {
        revision: Number.isFinite(+raw.revision) ? Math.max(0, Math.round(+raw.revision)) : 0,
        updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : null,
        state
      };
    } catch (err) {
      const bad = this.stateFile + '.corrupt-' + Date.now();
      try { fs.renameSync(this.stateFile, bad); } catch (e) { /* ignore */ }
      return this._emptyRecord(todayIso);
    }
  }

  writeState(state, today) {
    const todayIso = today || this.core.todayISO();
    const clean = this.core.sanitizeState(state, todayIso);
    const prev = this._readRaw();
    const revision = (prev && Number.isFinite(+prev.revision) ? Math.max(0, Math.round(+prev.revision)) : 0) + 1;
    const record = { revision, updatedAt: new Date().toISOString(), state: clean };
    this._atomicWrite(this.stateFile, JSON.stringify(record));
    return record;
  }

  _atomicWrite(file, text) {
    const tmp = file + '.tmp-' + process.pid + '-' + crypto.randomBytes(3).toString('hex');
    fs.writeFileSync(tmp, text, { mode: 0o600 });
    fs.renameSync(tmp, file);
  }

  accessToken() {
    try {
      const existing = fs.readFileSync(this.tokenFile, 'utf8').trim();
      if (/^[A-Za-z0-9_-]{20,100}$/.test(existing)) return existing;
    } catch (err) { /* create below */ }
    const token = crypto.randomBytes(24).toString('base64url');
    try { fs.writeFileSync(this.tokenFile, token + '\n', { mode: 0o600 }); } catch (err) { /* still usable for this run */ }
    return token;
  }
}

module.exports = { Store };
