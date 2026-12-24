/* Saldo core: pure data, calculation, import and scheduler logic. No DOM access. */
const SaldoCore = (() => {
  'use strict';

  const APP_ID = 'saldo';
  const STORAGE_KEY = 'saldo.v1';
  const VERSION = 1;
  const CATALOG_VERSION = 2;
  /** Fixed monthly bills: shown in their own Overview section and left out of spending totals. */
  const BILL_CATEGORY_IDS = ['rent', 'utilities', 'internet', 'insurance'];
  const PAYMENT_METHODS = [
    { id: 'cash', label: 'Cash' },
    { id: 'debit', label: 'Debit card' },
    { id: 'credit', label: 'Credit card' },
    { id: 'paypal', label: 'PayPal' },
    { id: 'transfer', label: 'Bank transfer' }
  ];
  const CHANNELS = [
    { id: 'store', label: 'In store' },
    { id: 'online', label: 'Online' },
    { id: 'other', label: 'Other' }
  ];
  const FREQUENCIES = {
    monthly: { label: 'Monthly', adverb: 'month', months: 1 },
    quarterly: { label: 'Quarterly', adverb: 'quarter', months: 3 },
    yearly: { label: 'Yearly', adverb: 'year', months: 12 }
  };
  const PALETTE = ['#2F6B52', '#D0714F', '#C99A3D', '#5B7FA3', '#8A638C', '#3B8C8A', '#7E9145', '#C8798A', '#56679B', '#B97F3D', '#5D97B0', '#B4544B', '#7C9A78', '#9A8F84', '#2E7D8A', '#A6653F', '#6E8B3D', '#C06C6C', '#4F7A9B', '#9B7E4F', '#6B5B95', '#3E8E7E', '#B5658A'];
  const DEFAULT_CATEGORIES = [
    { id: 'rent', name: 'Rent (Miete)', color: PALETTE[0], budget: 0, fixed: true },
    { id: 'utilities', name: 'Utilities (Nebenkosten, electricity)', color: PALETTE[1], budget: 0, fixed: true },
    { id: 'internet', name: 'Internet & Phone', color: PALETTE[2], budget: 0, fixed: true },
    { id: 'rundfunk', name: 'Rundfunkbeitrag', color: PALETTE[3], budget: 0, fixed: true },
    { id: 'insurance', name: 'Insurance', color: PALETTE[4], budget: 0, fixed: true },
    { id: 'subscriptions', name: 'Subscriptions', color: PALETTE[5], budget: 0, fixed: true },
    { id: 'groceries', name: 'Groceries', color: PALETTE[6], budget: 0, fixed: false },
    { id: 'toiletries', name: 'Toiletries (Drogerie)', color: PALETTE[7], budget: 0, fixed: false },
    { id: 'cosmetics', name: 'Cosmetics (Kosmetik)', color: PALETTE[8], budget: 0, fixed: false },
    { id: 'eating', name: 'Eating Out', color: PALETTE[9], budget: 0, fixed: false },
    { id: 'transport', name: 'Transport (incl. Deutschlandticket)', color: PALETTE[10], budget: 0, fixed: false },
    { id: 'health', name: 'Health', color: PALETTE[11], budget: 0, fixed: false },
    { id: 'household', name: 'Household', color: PALETTE[12], budget: 0, fixed: false },
    { id: 'clothing', name: 'Clothing', color: PALETTE[13], budget: 0, fixed: false },
    { id: 'electronics', name: 'Electronics', color: PALETTE[14], budget: 0, fixed: false },
    { id: 'shopping', name: 'Shopping', color: PALETTE[15], budget: 0, fixed: false },
    { id: 'leisure', name: 'Leisure & Fun', color: PALETTE[16], budget: 0, fixed: false },
    { id: 'sports', name: 'Sports & Fitness', color: PALETTE[17], budget: 0, fixed: false },
    { id: 'travel', name: 'Travel', color: PALETTE[18], budget: 0, fixed: false },
    { id: 'education', name: 'Education', color: PALETTE[19], budget: 0, fixed: false },
    { id: 'gifts', name: 'Gifts & Donations', color: PALETTE[20], budget: 0, fixed: false },
    { id: 'pets', name: 'Pets', color: PALETTE[21], budget: 0, fixed: false },
    { id: 'other', name: 'Other', color: PALETTE[22], budget: 0, fixed: false }
  ];
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  const WEEKDAYS_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

  /* ---------- small helpers ---------- */
  function pad2(n) { return String(n).padStart(2, '0'); }
  function clamp(n, min, max) { return Math.min(max, Math.max(min, n)); }
  function unique(arr) { return Array.from(new Set(arr)); }
  function paymentLabel(id) { const m = PAYMENT_METHODS.find(x => x.id === id); return m ? m.label : 'Unknown'; }
  function isValidPayment(id) { return PAYMENT_METHODS.some(x => x.id === id); }
  function channelLabel(id) { const m = CHANNELS.find(x => x.id === id); return m ? m.label : 'In store'; }
  function isValidChannel(id) { return CHANNELS.some(x => x.id === id); }
  function frequencyLabel(id) { return FREQUENCIES[id] ? FREQUENCIES[id].label : 'Monthly'; }
  /** 'store' (default), 'online' or 'other'. Old records without a channel count as 'store'. */
  function expenseName(e) { return cleanText(e && e.name, 100); }
  /** The title shown in lists: the expense name, or the store name when no name was filled in. */
  function expenseTitle(e) { return expenseName(e) || cleanText(e && e.merchant, 100); }
  function expenseChannel(e) { return e && isValidChannel(e.channel) ? e.channel : 'store'; }
  /** True for the fixed-bill categories: rent, electricity (utilities), internet and insurance. */
  function isBillCategory(categoryId) { return BILL_CATEGORY_IDS.includes(categoryId); }
  /** Everyday spending: every expense except fixed bills. */
  function spendingExpenses(list) { return (list || []).filter(e => e && !isBillCategory(e.categoryId)); }
  function cleanSplitCount(raw) {
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 2) return 1;
    return Math.min(100, Math.round(n));
  }
  /** Number of people an expense is shared between (1 = only me). */
  function expenseSplitCount(e) { return e ? cleanSplitCount(e.splitCount) : 1; }
  /** Full amount in cents, as paid. */
  function expenseFullCents(e) { return Math.round(Number(e && e.amount) * 100); }
  /** My personal share in cents: full amount divided by the split count, rounded to cents. */
  function expenseShareCents(e) {
    const full = expenseFullCents(e);
    const n = expenseSplitCount(e);
    return n > 1 ? Math.round(full / n) : full;
  }
  let _idCounter = 0;
  function makeId(prefix) {
    _idCounter = (_idCounter + 1) % 46656;
    return (prefix || 'id') + '_' + Date.now().toString(36) + _idCounter.toString(36) + Math.random().toString(36).slice(2, 6);
  }
  function cleanText(value, maxLen) {
    let s = String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
    if (maxLen && s.length > maxLen) s = s.slice(0, maxLen);
    return s;
  }
  function normalizeText(s) {
    return String(s == null ? '' : s)
      .replace(/ß/g, 'ss').replace(/ẞ/g, 'ss')
      .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
      .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  }

  /* ---------- money ---------- */
  function roundCents(n) { return Math.round((Number(n) + (n >= 0 ? 1 : -1) * Number.EPSILON) * 100); }
  function toCents(euro) { const n = Number(euro); return Number.isFinite(n) ? Math.round(n * 100) : 0; }
  const MAX_CENTS = 99999999999; // 999.999.999,99 €

  /** Parse a signed amount string/number to integer cents. Accepts 12,50 · 12.50 · 1.234,56 · 1,234.56. Returns null if invalid. */
  function parseAmountToCents(raw) {
    if (typeof raw === 'number') {
      if (!Number.isFinite(raw)) return null;
      const c = Math.round(raw * 100);
      return Math.abs(c) <= MAX_CENTS ? c : null;
    }
    if (raw == null) return null;
    let s = String(raw).trim().replace(/[\s\u00A0\u202F']/g, '');
    if (!s) return null;
    s = s.replace(/(eur|€)/gi, '');
    if (!s) return null;
    let neg = false;
    if (s[0] === '-') { neg = true; s = s.slice(1); }
    else if (s[0] === '+') { s = s.slice(1); }
    if (s.endsWith('-')) { neg = !neg; s = s.slice(0, -1); }
    if (!s || !/[0-9]/.test(s) || /[^0-9.,]/.test(s)) return null;
    const lastComma = s.lastIndexOf(','), lastDot = s.lastIndexOf('.');
    const hasComma = lastComma >= 0, hasDot = lastDot >= 0;
    if (hasComma && hasDot) {
      // Both separators: the last one is the decimal separator, the other one must form 3-digit groups.
      const decSep = lastComma > lastDot ? ',' : '.';
      const thouSep = decSep === ',' ? '.' : ',';
      const decIdx = s.lastIndexOf(decSep);
      const whole = s.slice(0, decIdx), frac = s.slice(decIdx + 1);
      if (!/^[0-9]{1,2}$/.test(frac)) return null;
      const groups = whole.split(thouSep);
      if (groups.length < 2 || !/^[0-9]{1,3}$/.test(groups[0]) || !groups.slice(1).every(g => /^[0-9]{3}$/.test(g))) return null;
      s = groups.join('') + '.' + frac;
    } else if (hasComma || hasDot) {
      const sep = hasComma ? ',' : '.';
      const parts = s.split(sep);
      if (parts.length === 2) {
        const whole = parts[0], frac = parts[1];
        if (!/^[0-9]+$/.test(whole) || !/^[0-9]+$/.test(frac)) return null;
        if (frac.length >= 1 && frac.length <= 2) s = whole + '.' + frac;
        else if (sep === '.' && frac.length === 3 && whole.length >= 1 && whole.length <= 3 && whole !== '0') s = whole + frac; // German thousands: 1.234
        else return null;
      } else if (parts.length > 2) {
        if (sep !== '.' || !/^[0-9]{1,3}$/.test(parts[0]) || !parts.slice(1).every(p => /^[0-9]{3}$/.test(p))) return null;
        s = parts.join(''); // German thousands groups: 1.234.567
      } else return null;
    }
    if (!/^[0-9]+(\.[0-9]+)?$/.test(s)) return null;
    const val = Number(s);
    if (!Number.isFinite(val)) return null;
    const cents = Math.round((val + Number.EPSILON) * 100);
    if (cents > MAX_CENTS) return null;
    return neg ? -cents : cents;
  }

  function formatNumberDE(cents, decimals) {
    const rounded = Math.round(Number(cents) || 0);
    const neg = rounded < 0;
    const abs = Math.abs(rounded);
    const whole = Math.floor(abs / 100);
    const frac = abs % 100;
    const grouped = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    return (neg ? '-' : '') + grouped + (decimals === 0 ? '' : ',' + pad2(frac));
  }

  /** Format integer cents as German euro amount: 1.234,56 €. */
  function formatEUR(cents, opts) {
    const rounded = Math.round(Number(cents) || 0);
    let sign = '';
    const abs = Math.abs(rounded);
    const whole = Math.floor(abs / 100);
    const frac = abs % 100;
    const grouped = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    if (opts && opts.sign) sign = rounded > 0 ? '+' : rounded < 0 ? '-' : '';
    else sign = rounded < 0 ? '-' : '';
    return sign + grouped + ',' + pad2(frac) + ' €';
  }
  /** Amount for CSV/inputs: 1.234,56 (no currency symbol). */
  function formatAmountPlain(cents) { return formatNumberDE(Math.round(cents), 2); }
  function formatPercent(value, opts) {
    if (value == null || !Number.isFinite(value)) return '—';
    const rounded = Math.round(value * 10) / 10;
    const neg = rounded < 0;
    const abs = Math.abs(rounded).toFixed(1).replace('.', ',');
    const sign = opts && opts.sign && rounded > 0 ? '+' : neg ? '-' : '';
    return sign + abs + ' %';
  }
  function percentChange(current, base) {
    if (base > 0) return ((current - base) / base) * 100;
    if (current === 0) return 0;
    return null;
  }

  /* ---------- dates (all ISO YYYY-MM-DD are local calendar dates) ---------- */
  function isLeapYear(y) { return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0; }
  function daysInMonth(year, month1) {
    const d = [31, isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    return d[month1 - 1];
  }
  function makeISO(year, month1, day) {
    const max = daysInMonth(year, month1);
    const dd = clamp(day, 1, max);
    return String(year).padStart(4, '0') + '-' + pad2(month1) + '-' + pad2(dd);
  }
  function isValidISODate(str) {
    if (typeof str !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(str)) return false;
    const y = +str.slice(0, 4), m = +str.slice(5, 7), d = +str.slice(8, 10);
    return m >= 1 && m <= 12 && d >= 1 && d <= daysInMonth(y, m);
  }
  function fromISO(iso) {
    if (!isValidISODate(iso)) return null;
    return new Date(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
  }
  function toISO(date) { return makeISO(date.getFullYear(), date.getMonth() + 1, date.getDate()); }
  function todayISO(now) { return toISO(now instanceof Date ? now : new Date()); }
  function nowISOString() { return new Date().toISOString(); }
  function addDaysISO(iso, days) {
    const d = fromISO(iso); if (!d) return null;
    d.setDate(d.getDate() + days);
    return toISO(d);
  }
  /** Add calendar months, clamping the day to the end of the target month (31 Jan + 1 = 28/29 Feb). */
  function addMonthsClamped(iso, months) {
    const d = fromISO(iso); if (!d) return null;
    const anchorDay = d.getDate();
    const total = d.getFullYear() * 12 + d.getMonth() + months;
    const y = Math.floor(total / 12), m0 = ((total % 12) + 12) % 12;
    return makeISO(y, m0 + 1, anchorDay);
  }
  /** Strict-ish parser for bank/UI dates. Prefers DD.MM.YYYY, also accepts DD.MM.YY, DD/MM/YYYY and YYYY-MM-DD. */
  function parseDateFlexible(raw) {
    if (typeof raw !== 'string') return null;
    let s = raw.trim().replace(/^"|"$/g, '').replace(/\s+/g, ' ');
    if (!s) return null;
    let m = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4}|\d{2})(?:[ T]\d{1,2}:\d{2}(?::\d{2})?)?$/);
    if (m) {
      let y = +m[3]; if (m[3].length === 2) y += 2000;
      const mo = +m[2], da = +m[1];
      if (mo < 1 || mo > 12 || da < 1 || da > daysInMonth(y, mo)) return null;
      return makeISO(y, mo, da);
    }
    m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T].*)?$/);
    if (m) {
      const y = +m[1], mo = +m[2], da = +m[3];
      if (mo < 1 || mo > 12 || da < 1 || da > daysInMonth(y, mo)) return null;
      return makeISO(y, mo, da);
    }
    m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})$/);
    if (m) {
      let y = +m[3]; if (m[3].length === 2) y += 2000;
      const mo = +m[2], da = +m[1];
      if (mo < 1 || mo > 12 || da < 1 || da > daysInMonth(y, mo)) return null;
      return makeISO(y, mo, da);
    }
    return null;
  }
  function formatDateDE(iso) {
    return isValidISODate(iso) ? iso.slice(8, 10) + '.' + iso.slice(5, 7) + '.' + iso.slice(0, 4) : '';
  }
  function monthKeyOf(value) {
    if (value instanceof Date) return value.getFullYear() + '-' + pad2(value.getMonth() + 1);
    return String(value || '').slice(0, 7);
  }
  function monthKeyFromISO(iso) { return iso.slice(0, 7); }
  function parseMonthKey(key) {
    if (!/^\d{4}-\d{2}$/.test(String(key || ''))) return null;
    const y = +key.slice(0, 4), m = +key.slice(5, 7);
    return m >= 1 && m <= 12 ? { year: y, month: m } : null;
  }
  function addMonthsToKey(key, delta) {
    const p = parseMonthKey(key); if (!p) return key;
    const total = p.year * 12 + (p.month - 1) + delta;
    const y = Math.floor(total / 12), m = ((total % 12) + 12) % 12 + 1;
    return String(y).padStart(4, '0') + '-' + pad2(m);
  }
  function daysInMonthKey(key) { const p = parseMonthKey(key); return p ? daysInMonth(p.year, p.month) : 0; }
  function monthLabel(key) { const p = parseMonthKey(key); return p ? MONTHS[p.month - 1] + ' ' + p.year : ''; }
  function monthName(key) { const p = parseMonthKey(key); return p ? MONTHS[p.month - 1] : ''; }
  function monthNameShort(key) { const p = parseMonthKey(key); return p ? MONTHS_SHORT[p.month - 1] : ''; }
  function weekdayIndexMonday(iso) { const d = fromISO(iso); return d ? (d.getDay() + 6) % 7 : 0; }
  function startOfWeekISO(iso) { return addDaysISO(iso, -weekdayIndexMonday(iso)); }
  function endOfWeekISO(iso) { return addDaysISO(iso, 6 - weekdayIndexMonday(iso)); }

  /* ---------- state ---------- */
  function defaultCategories() { return DEFAULT_CATEGORIES.map(c => ({ id: c.id, name: c.name, color: c.color, budget: 0, fixed: !!c.fixed })); }
  function defaultState() {
    return {
      version: VERSION,
      categories: defaultCategories(),
      expenses: [],
      recurring: [],
      meta: { sample: null },
      settings: { theme: 'system', lastCategoryId: null, lastPaymentMethod: null, lastChannel: null, categoriesVersion: CATALOG_VERSION }
    };
  }
  function categoryMap(categories) { const m = new Map(); (categories || []).forEach(c => m.set(c.id, c)); return m; }
  function fallbackCategoryId(categories) {
    const list = categories || [];
    const other = list.find(c => c.id === 'other') || list.find(c => normalizeText(c.name) === 'other') || list[list.length - 1];
    return other ? other.id : null;
  }
  function cleanCategory(raw, index, usedIds) {
    if (!raw || typeof raw !== 'object') return null;
    const name = cleanText(raw.name, 80);
    if (!name) return null;
    let id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim().slice(0, 80) : makeId('cat');
    if (usedIds.has(id)) { id = makeId('cat'); while (usedIds.has(id)) id = makeId('cat'); }
    usedIds.add(id);
    const budget = Math.abs(Number.isFinite(+raw.budget) ? Math.round(+raw.budget) : (parseAmountToCents(raw.budget) || 0));
    const color = typeof raw.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw.color) ? raw.color : PALETTE[index % PALETTE.length];
    const out = { id, name, color, budget: clamp(budget, 0, MAX_CENTS), fixed: !!raw.fixed };
    if (raw.sample === true) out.sample = true;
    return out;
  }
  function cleanExpense(raw, cats, usedIds, today) {
    if (!raw || typeof raw !== 'object') return null;
    const cents = Math.round(Math.abs(Number(raw.amount)) * 100);
    if (!Number.isFinite(cents) || cents <= 0 || cents > MAX_CENTS) return null;
    const date = isValidISODate(raw.date) ? raw.date : parseDateFlexible(raw.date);
    if (!date) return null;
    const merchant = cleanText(raw.merchant, 100);
    if (!merchant) return null;
    let id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim().slice(0, 100) : makeId('exp');
    if (usedIds.has(id)) { id = makeId('exp'); while (usedIds.has(id)) id = makeId('exp'); }
    usedIds.add(id);
    const cm = categoryMap(cats);
    let categoryId = typeof raw.categoryId === 'string' && cm.has(raw.categoryId) ? raw.categoryId : fallbackCategoryId(cats);
    if (!categoryId) categoryId = cats[0].id;
    const out = {
      id, amount: cents / 100, date, categoryId,
      merchant,
      paymentMethod: isValidPayment(raw.paymentMethod) ? raw.paymentMethod : 'debit',
      note: cleanText(raw.note, 400),
      createdAt: typeof raw.createdAt === 'string' && raw.createdAt ? raw.createdAt : new Date().toISOString()
    };
    const name = cleanText(raw.name, 100);
    if (name) out.name = name;
    if (isValidChannel(raw.channel) && raw.channel !== 'store') out.channel = raw.channel;
    const splitCount = cleanSplitCount(raw.splitCount);
    if (splitCount > 1) out.splitCount = splitCount;
    if (raw.recurringId != null) out.recurringId = String(raw.recurringId).slice(0, 100);
    if (isValidISODate(raw.occurrenceDate)) out.occurrenceDate = raw.occurrenceDate;
    if (raw.sample === true) out.sample = true;
    if (raw.imported === true) out.imported = true;
    return out;
  }
  function cleanRecurring(raw, cats, usedIds) {
    if (!raw || typeof raw !== 'object') return null;
    const cents = Math.round(Math.abs(Number(raw.amount)) * 100);
    if (!Number.isFinite(cents) || cents <= 0 || cents > MAX_CENTS) return null;
    const frequency = FREQUENCIES[raw.frequency] ? raw.frequency : null;
    if (!frequency) return null;
    const startDate = isValidISODate(raw.startDate) ? raw.startDate : parseDateFlexible(raw.startDate);
    if (!startDate) return null;
    const merchant = cleanText(raw.merchant, 100);
    if (!merchant) return null;
    let id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim().slice(0, 100) : makeId('rec');
    if (usedIds.has(id)) { id = makeId('rec'); while (usedIds.has(id)) id = makeId('rec'); }
    usedIds.add(id);
    const cm = categoryMap(cats);
    let categoryId = typeof raw.categoryId === 'string' && cm.has(raw.categoryId) ? raw.categoryId : fallbackCategoryId(cats);
    if (!categoryId) categoryId = cats[0].id;
    const out = {
      id, amount: cents / 100, categoryId, merchant, frequency, startDate,
      paymentMethod: isValidPayment(raw.paymentMethod) ? raw.paymentMethod : 'debit',
      note: cleanText(raw.note, 400),
      nextIndex: Number.isInteger(raw.nextIndex) && raw.nextIndex >= 0 ? raw.nextIndex : 0,
      active: raw.active !== false,
      createdAt: typeof raw.createdAt === 'string' && raw.createdAt ? raw.createdAt : new Date().toISOString()
    };
    const name = cleanText(raw.name, 100);
    if (name) out.name = name;
    if (isValidChannel(raw.channel) && raw.channel !== 'store') out.channel = raw.channel;
    const splitCount = cleanSplitCount(raw.splitCount);
    if (splitCount > 1) out.splitCount = splitCount;
    if (raw.sample === true) out.sample = true;
    return out;
  }
  /** Validate and normalize a state object (from localStorage or backup). Throws on structurally invalid input. */
  function sanitizeState(raw, today) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Not a Saldo backup.');
    const src = raw.data && typeof raw.data === 'object' ? raw.data : raw;
    if (!Array.isArray(src.categories) || !Array.isArray(src.expenses)) throw new Error('Backup is missing categories or expenses.');
    const catIds = new Set();
    const categories = src.categories.map((c, i) => cleanCategory(c, i, catIds)).filter(Boolean);
    if (categories.length === 0) throw new Error('Backup has no valid categories.');
    const ss = src.settings && typeof src.settings === 'object' ? src.settings : {};
    // One-time catalog upgrade: add standard categories that are new in this version.
    // Existing categories (names, colours, budgets, custom ones) stay exactly as they are.
    const catVersion = Number.isFinite(+ss.categoriesVersion) ? Math.round(+ss.categoriesVersion) : 1;
    if (catVersion < CATALOG_VERSION) {
      DEFAULT_CATEGORIES.forEach((def, i) => {
        if (catIds.has(def.id)) return;
        const fresh = cleanCategory(def, i, catIds);
        if (fresh) categories.push(fresh);
      });
    }
    const expIds = new Set();
    const expenses = src.expenses.map(e => cleanExpense(e, categories, expIds, today)).filter(Boolean);
    const recIds = new Set();
    const recurring = (Array.isArray(src.recurring) ? src.recurring : []).map(r => cleanRecurring(r, categories, recIds)).filter(Boolean);
    const state = {
      version: VERSION, categories, expenses, recurring,
      meta: { sample: null },
      settings: { theme: 'system', lastCategoryId: null, lastPaymentMethod: null, lastChannel: null, categoriesVersion: CATALOG_VERSION }
    };
    state.settings.theme = ['light', 'dark', 'system'].includes(ss.theme) ? ss.theme : 'system';
    state.settings.lastCategoryId = catIds.has(ss.lastCategoryId) ? ss.lastCategoryId : null;
    state.settings.lastPaymentMethod = isValidPayment(ss.lastPaymentMethod) ? ss.lastPaymentMethod : null;
    state.settings.lastChannel = isValidChannel(ss.lastChannel) ? ss.lastChannel : null;
    const sm = src.meta && src.meta.sample && typeof src.meta.sample === 'object' ? src.meta.sample : null;
    if (sm && sm.active === true) {
      const added = Array.isArray(sm.addedCategoryIds) ? sm.addedCategoryIds.filter(id => typeof id === 'string' && catIds.has(id)) : [];
      const budgets = {};
      if (sm.sampleBudgets && typeof sm.sampleBudgets === 'object') {
        Object.keys(sm.sampleBudgets).forEach(id => {
          const v = Math.round(Number(sm.sampleBudgets[id]));
          if (catIds.has(id) && Number.isFinite(v) && v >= 0) budgets[id] = v;
        });
      }
      state.meta.sample = { active: true, loadedAt: typeof sm.loadedAt === 'string' ? sm.loadedAt : new Date().toISOString(), addedCategoryIds: added, sampleBudgets: budgets };
    }
    return state;
  }
  function createBackup(state) {
    let data = state;
    try { data = sanitizeState(state, todayISO()); } catch (err) { /* keep the state as it is */ }
    return { app: APP_ID, version: VERSION, exportedAt: new Date().toISOString(), data };
  }
  /**
   * Three-way merge for two devices that both changed since `base` (the state last seen on the server).
   * Lists merge by id: an unchanged side yields to the changed side; when both changed an entry, the local value wins.
   * A null base (no snapshot, e.g. after an offline reload) keeps every entry from both sides.
   */
  function mergeStates(base, local, remote, today) {
    let b = null;
    if (base && typeof base === 'object') { try { b = sanitizeState(base, today); } catch (err) { b = null; } }
    const l = sanitizeState(local, today);
    const r = sanitizeState(remote, today);
    const same = (x, y) => JSON.stringify(x == null ? null : x) === JSON.stringify(y == null ? null : y);
    const byId = arr => {
      const m = new Map();
      (arr || []).forEach(x => { if (x && x.id) m.set(x.id, x); });
      return m;
    };
    function mergeList(key) {
      const bm = byId(b && b[key]), lm = byId(l[key]), rm = byId(r[key]);
      const ids = [];
      (l[key] || []).forEach(x => { if (!ids.includes(x.id)) ids.push(x.id); });
      (r[key] || []).forEach(x => { if (!ids.includes(x.id)) ids.push(x.id); });
      const out = [];
      ids.forEach(id => {
        const bv = bm.get(id), lv = lm.get(id), rv = rm.get(id);
        if (lv && rv) {
          if (same(lv, rv)) out.push(rv);
          else if (bv && same(lv, bv)) out.push(rv);
          else if (bv && same(rv, bv)) out.push(lv);
          else out.push(lv);
        } else if (lv) {
          if (!bv || !same(lv, bv)) out.push(lv);
        } else if (rv) {
          if (!bv || !same(rv, bv)) out.push(rv);
        }
      });
      return out;
    }
    const merged = {
      version: l.version,
      categories: mergeList('categories'),
      expenses: mergeList('expenses'),
      recurring: mergeList('recurring'),
      meta: null,
      settings: {}
    };
    const bs = (b && b.settings) || {};
    Object.keys(l.settings || {}).forEach(k => { merged.settings[k] = (!b || same(l.settings[k], bs[k])) ? r.settings[k] : l.settings[k]; });
    merged.meta = (!b || same(l.meta, b.meta)) ? r.meta : l.meta;
    return sanitizeState(merged, today);
  }
  function validateBackup(raw) {
    if (!raw || typeof raw !== 'object') throw new Error('This file is not a valid JSON backup.');
    if (raw.app != null && raw.app !== APP_ID) throw new Error('This is not a Saldo backup.');
    if (raw.app !== APP_ID && raw.version == null) throw new Error('This is not a Saldo backup.');
    return sanitizeState(raw);
  }

  /* ---------- spending calculations ---------- */
  /** Total of my personal shares (split expenses count only my 1/N part). */
  function sumCents(list) {
    let total = 0;
    for (const e of list || []) total += expenseShareCents(e);
    return total;
  }
  /** Total of full amounts as paid, before splitting. */
  function sumFullCents(list) {
    let total = 0;
    for (const e of list || []) total += expenseFullCents(e);
    return total;
  }
  function sortExpenses(list, sort) {
    const arr = (list || []).slice();
    const byDate = (a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0);
    const byCreated = (a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
    const byId = (a, b) => String(b.id || '').localeCompare(String(a.id || ''));
    if (sort === 'oldest') arr.sort((a, b) => -byDate(a, b) || -byCreated(a, b) || -byId(a, b));
    else if (sort === 'amount-desc') arr.sort((a, b) => (expenseShareCents(b) - expenseShareCents(a)) || byDate(a, b) || byCreated(a, b));
    else if (sort === 'amount-asc') arr.sort((a, b) => (expenseShareCents(a) - expenseShareCents(b)) || byDate(a, b) || byCreated(a, b));
    else arr.sort((a, b) => byDate(a, b) || byCreated(a, b) || byId(a, b));
    return arr;
  }
  /** Expenses in a calendar month. throughDay limits to day numbers 1..N (used for fair, unfinished-month views). */
  function expensesInMonth(expenses, monthKey, throughDay) {
    const cut = throughDay != null ? throughDay : null;
    return (expenses || []).filter(e => {
      if (typeof e.date !== 'string' || e.date.slice(0, 7) !== monthKey) return false;
      if (cut != null && Number(e.date.slice(8, 10)) > cut) return false;
      return true;
    });
  }
  /** Spending in a month: everyday expenses only. Fixed bills are listed separately and are not part of it. */
  function spendingInMonth(expenses, monthKey, throughDay) { return spendingExpenses(expensesInMonth(expenses, monthKey, throughDay)); }
  function monthSpendCents(expenses, monthKey, throughDay) { return sumCents(spendingInMonth(expenses, monthKey, throughDay)); }

  /**
   * Compare a month with the previous month and the average of the 6 months before it.
   * If selectedMonth is the current month, every baseline is limited to days 1..today's day,
   * so an unfinished month is compared fairly with the same days of earlier months.
   */
  function compareSpending(expenses, selectedMonth, today) {
    const curMonth = monthKeyFromISO(today);
    const todayDay = Number(today.slice(8, 10));
    const partial = selectedMonth === curMonth;
    const selectedThrough = selectedMonth <= curMonth ? (partial ? todayDay : null) : null;
    const totalCents = monthSpendCents(expenses, selectedMonth, selectedThrough);
    const prevMonthKey = addMonthsToKey(selectedMonth, -1);
    function baselineThrough(key) {
      if (partial) return Math.min(todayDay, daysInMonthKey(key));
      if (key === curMonth) return todayDay;
      return null;
    }
    const prevThrough = baselineThrough(prevMonthKey);
    const prevTotalCents = monthSpendCents(expenses, prevMonthKey, prevThrough);
    const priorMonthKeys = [];
    let priorSum = 0;
    for (let k = 1; k <= 6; k++) {
      const key = addMonthsToKey(selectedMonth, -k);
      priorMonthKeys.push(key);
      priorSum += monthSpendCents(expenses, key, baselineThrough(key));
    }
    const avg6Cents = priorSum / 6;
    return {
      selectedMonth, currentMonth: curMonth, partial, cutoffDay: partial ? todayDay : null,
      totalCents, prevMonthKey, prevThroughDay: prevThrough, prevTotalCents,
      prevDeltaCents: totalCents - prevTotalCents, prevPct: percentChange(totalCents, prevTotalCents),
      priorMonthKeys, avg6Cents, avg6DeltaCents: totalCents - avg6Cents, avg6Pct: percentChange(totalCents, avg6Cents)
    };
  }

  function categoryBreakdown(categories, expenses) {
    const cm = categoryMap(categories);
    const groups = new Map();
    let total = 0;
    spendingExpenses(expenses).forEach(e => {
      const cents = expenseShareCents(e);
      total += cents;
      const cat = cm.get(e.categoryId);
      const id = cat ? cat.id : '__unknown';
      if (!groups.has(id)) groups.set(id, { categoryId: id, name: cat ? cat.name : 'Uncategorised', color: cat ? cat.color : '#9A8F84', fixed: cat ? !!cat.fixed : false, cents: 0, count: 0 });
      const g = groups.get(id); g.cents += cents; g.count++;
    });
    return Array.from(groups.values()).map(g => Object.assign(g, { share: total > 0 ? (g.cents / total) * 100 : 0 })).sort((a, b) => b.cents - a.cents || a.name.localeCompare(b.name));
  }

  /** Categories ranked by spending increase vs the previous month (same-day window for the current month). */
  function categoryComparisons(categories, expenses, selectedMonth, today) {
    const curMonth = monthKeyFromISO(today);
    const todayDay = Number(today.slice(8, 10));
    const partial = selectedMonth === curMonth;
    const currList = spendingExpenses(expensesInMonth(expenses, selectedMonth, partial ? todayDay : null));
    const prevMonthKey = addMonthsToKey(selectedMonth, -1);
    const prevThrough = partial ? Math.min(todayDay, daysInMonthKey(prevMonthKey)) : (prevMonthKey === curMonth ? todayDay : null);
    const prevList = spendingExpenses(expensesInMonth(expenses, prevMonthKey, prevThrough));
    const currBy = new Map(), baseBy = new Map(), expByCurr = new Map();
    currList.forEach(e => {
      const c = expenseShareCents(e);
      currBy.set(e.categoryId, (currBy.get(e.categoryId) || 0) + c);
      if (!expByCurr.has(e.categoryId)) expByCurr.set(e.categoryId, []);
      expByCurr.get(e.categoryId).push(e);
    });
    prevList.forEach(e => baseBy.set(e.categoryId, (baseBy.get(e.categoryId) || 0) + expenseShareCents(e)));
    const all = (categories || []).map(cat => {
      const currCents = currBy.get(cat.id) || 0;
      const baseCents = baseBy.get(cat.id) || 0;
      const deltaCents = currCents - baseCents;
      return {
        categoryId: cat.id, name: cat.name, color: cat.color, currCents, baseCents, deltaCents,
        pct: percentChange(currCents, baseCents),
        expenses: (expByCurr.get(cat.id) || []).slice().sort((a, b) => (expenseShareCents(b) - expenseShareCents(a)) || (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
      };
    });
    const increases = all.filter(x => x.deltaCents > 0).sort((a, b) => b.deltaCents - a.deltaCents || b.currCents - a.currCents || a.name.localeCompare(b.name));
    const decreases = all.filter(x => x.deltaCents < 0).sort((a, b) => a.deltaCents - b.deltaCents || a.name.localeCompare(b.name));
    return { selectedMonth, prevMonthKey, partial, prevThroughDay: prevThrough, increases, decreases, all };
  }

  /** Budget usage for monthly category budgets. 80% = near limit, 100% = reached/over. */
  function budgetStatuses(categories, expenses, monthKey, today) {
    const curMonth = monthKeyFromISO(today);
    const through = monthKey === curMonth ? Number(today.slice(8, 10)) : null;
    const list = expensesInMonth(expenses, monthKey, through);
    const spentBy = new Map();
    list.forEach(e => spentBy.set(e.categoryId, (spentBy.get(e.categoryId) || 0) + expenseShareCents(e)));
    const items = [];
    let totalBudget = 0, totalSpent = 0;
    (categories || []).forEach(cat => {
      const budgetCents = Math.round(Number(cat.budget) || 0);
      if (budgetCents <= 0) return;
      const spentCents = spentBy.get(cat.id) || 0;
      const status = spentCents >= budgetCents ? 'over' : spentCents * 5 >= budgetCents * 4 ? 'near' : 'ok';
      totalBudget += budgetCents; totalSpent += spentCents;
      items.push({
        categoryId: cat.id, name: cat.name, color: cat.color, budgetCents, spentCents,
        remainingCents: budgetCents - spentCents, overByCents: Math.max(0, spentCents - budgetCents),
        pct: (spentCents / budgetCents) * 100, status
      });
    });
    const totalStatus = totalBudget > 0 ? (totalSpent >= totalBudget ? 'over' : totalSpent * 5 >= totalBudget * 4 ? 'near' : 'ok') : 'none';
    items.sort((a, b) => (b.status === 'over') - (a.status === 'over') || b.pct - a.pct || a.name.localeCompare(b.name));
    return {
      items, warnings: items.filter(x => x.status === 'near' || x.status === 'over'),
      totals: { budgetCents: totalBudget, spentCents: totalSpent, remainingCents: totalBudget - totalSpent, pct: totalBudget > 0 ? (totalSpent / totalBudget) * 100 : 0, status: totalStatus }
    };
  }

  function topMerchants(expenses, limit, groupCount) {
    const groups = new Map();
    spendingExpenses(expenses).forEach(e => {
      const name = cleanText(e.merchant, 100) || 'Unknown';
      const key = normalizeText(name) || name.toLowerCase();
      if (!groups.has(key)) groups.set(key, { name, cents: 0, count: 0 });
      const g = groups.get(key); g.cents += expenseShareCents(e); g.count++;
    });
    const all = Array.from(groups.values()).sort((a, b) => b.cents - a.cents || b.count - a.count || a.name.localeCompare(b.name));
    const totalCents = all.reduce((s, g) => s + g.cents, 0);
    const top = limit ? all.slice(0, limit) : all;
    return { merchants: top.map((g, i) => Object.assign({ rank: i + 1, share: totalCents > 0 ? (g.cents / totalCents) * 100 : 0 }, g)), totalMerchants: all.length, totalCents };
  }

  /** Fixed = categories marked as fixed, plus any recurring expense in a variable category. Fixed bills are left out. */
  function fixedVsVariable(categories, expenses) {
    const cm = categoryMap(categories);
    let fixedCents = 0, variableCents = 0, fixedCount = 0, variableCount = 0;
    spendingExpenses(expenses).forEach(e => {
      const cents = expenseShareCents(e);
      const cat = cm.get(e.categoryId);
      const isFixed = (cat && cat.fixed) || !!e.recurringId;
      if (isFixed) { fixedCents += cents; fixedCount++; } else { variableCents += cents; variableCount++; }
    });
    const totalCents = fixedCents + variableCents;
    return { fixedCents, variableCents, fixedCount, variableCount, totalCents, fixedShare: totalCents > 0 ? (fixedCents / totalCents) * 100 : 0, variableShare: totalCents > 0 ? (variableCents / totalCents) * 100 : 0 };
  }

  /** 12 monthly totals ending with selectedMonth. The current month is counted through today only. */
  function twelveMonthTrend(expenses, selectedMonth, today) {
    const curMonth = monthKeyFromISO(today);
    const todayDay = Number(today.slice(8, 10));
    const out = [];
    let sum = 0;
    for (let i = 11; i >= 0; i--) {
      const key = addMonthsToKey(selectedMonth, -i);
      const cents = monthSpendCents(expenses, key, key === curMonth ? todayDay : null);
      sum += cents;
      out.push({ monthKey: key, cents, isCurrent: key === curMonth, isSelected: key === selectedMonth });
    }
    return { months: out, averageCents: sum / 12, maxCents: out.reduce((m, x) => Math.max(m, x.cents), 0) };
  }

  /** Monday-to-Sunday week containing today. */
  function weekSpending(expenses, today) {
    const start = startOfWeekISO(today), end = endOfWeekISO(today);
    const byDate = new Map();
    (expenses || []).forEach(e => { if (isBillCategory(e.categoryId)) return; if (e.date >= start && e.date <= end) byDate.set(e.date, (byDate.get(e.date) || 0) + expenseShareCents(e)); });
    const days = [];
    let total = 0;
    for (let i = 0; i < 7; i++) {
      const iso = addDaysISO(start, i);
      const cents = byDate.get(iso) || 0;
      total += cents;
      days.push({ iso, weekday: WEEKDAYS_SHORT[i], weekdayLong: WEEKDAYS[i], cents, isToday: iso === today, isFuture: iso > today });
    }
    return { startISO: start, endISO: end, days, totalCents: total, todayCents: byDate.get(today) || 0 };
  }

  /** Daily pace and projected month-end total for the selected month (personal share). */
  function monthPace(expenses, monthKey, today) {
    const curMonth = monthKeyFromISO(today);
    const totalDays = daysInMonthKey(monthKey);
    const isCurrent = monthKey === curMonth;
    const elapsed = isCurrent ? Math.min(totalDays, Math.max(1, Number(today.slice(8, 10)))) : totalDays;
    const totalCents = monthSpendCents(expenses, monthKey, isCurrent ? elapsed : null);
    const avgPerDayCents = elapsed > 0 ? totalCents / elapsed : 0;
    const projectedCents = isCurrent ? Math.round(avgPerDayCents * totalDays) : totalCents;
    return { monthKey, isCurrent, elapsedDays: elapsed, totalDays, totalCents, avgPerDayCents, projectedCents };
  }

  /** Spending by place type: in store, online, other (personal share). Fixed bills are left out. */
  function channelBreakdown(expenses) {
    const groups = new Map();
    let total = 0;
    spendingExpenses(expenses).forEach(e => {
      const cents = expenseShareCents(e);
      const ch = expenseChannel(e);
      if (!groups.has(ch)) groups.set(ch, { channel: ch, cents: 0, count: 0 });
      const g = groups.get(ch); g.cents += cents; g.count++;
      total += cents;
    });
    const items = CHANNELS.map(c => {
      const g = groups.get(c.id) || { cents: 0, count: 0 };
      return { channel: c.id, label: c.label, cents: g.cents, count: g.count, share: total > 0 ? (g.cents / total) * 100 : 0 };
    }).filter(x => x.count > 0);
    return { items, totalCents: total };
  }

  /** Fixed bills (rent, electricity, internet, insurance) in the given expenses: one row per bill category. */
  function billsSummary(categories, expenses) {
    const cm = categoryMap(categories);
    const rows = [];
    let totalCents = 0, totalCount = 0;
    BILL_CATEGORY_IDS.forEach(id => {
      const cat = cm.get(id);
      if (!cat) return;
      let cents = 0, count = 0;
      (expenses || []).forEach(e => { if (e && e.categoryId === id) { cents += expenseShareCents(e); count++; } });
      totalCents += cents; totalCount += count;
      rows.push({ categoryId: id, name: cat.name, color: cat.color, cents, count });
    });
    return { rows, totalCents, totalCount };
  }

  /** Short plain-language summary for the selected month. */
  function plainSummary(state, selectedMonth, today) {
    const expenses = state.expenses || [];
    const comp = compareSpending(expenses, selectedMonth, today);
    const mName = monthName(selectedMonth);
    const prevName = monthName(comp.prevMonthKey);
    const monthAll = expensesInMonth(expenses, selectedMonth, comp.partial ? comp.cutoffDay : null);
    const monthList = spendingExpenses(monthAll);
    if (monthList.length === 0 || comp.totalCents === 0) {
      if (monthAll.length > monthList.length) return 'Only fixed bills recorded for ' + mName + (comp.partial ? ' so far.' : '.');
      return 'No expenses recorded for ' + mName + (comp.partial ? ' so far.' : '.');
    }
    const sentences = [];
    const total = formatEUR(comp.totalCents);
    const prevTotal = comp.prevTotalCents;
    if (prevTotal > 0) {
      const d = comp.prevDeltaCents;
      const abs = formatEUR(Math.abs(d));
      const pctPart = comp.prevPct != null ? ' (' + formatPercent(comp.prevPct) + ')' : '';
      if (d === 0) {
        sentences.push(comp.partial ? 'So far this month you spent ' + total + ', the same as by this date last month.' : 'In ' + mName + ' you spent ' + total + ', the same as in ' + prevName + '.');
      } else if (comp.partial) {
        sentences.push('So far this month you spent ' + total + ', ' + abs + (d > 0 ? ' more' : ' less') + ' than by this date last month' + pctPart + '.');
      } else {
        sentences.push('In ' + mName + ' you spent ' + total + ', ' + abs + (d > 0 ? ' more' : ' less') + ' than in ' + prevName + pctPart + '.');
      }
    } else {
      sentences.push((comp.partial ? 'So far this month' : 'In ' + mName) + ' you spent ' + total + ', with no earlier spending to compare.');
    }
    const catComp = categoryComparisons(state.categories || [], expenses, selectedMonth, today);
    const topInc = catComp.increases[0];
    const topDec = catComp.decreases[0];
    if (topInc) {
      const when = comp.partial ? 'by this date last month' : 'in ' + prevName;
      sentences.push('You spent ' + formatEUR(topInc.deltaCents) + ' more on ' + topInc.name + ' than ' + when + '.');
    } else if (topDec) {
      const when = comp.partial ? 'by this date last month' : 'in ' + prevName;
      sentences.push('You spent ' + formatEUR(Math.abs(topDec.deltaCents)) + ' less on ' + topDec.name + ' than ' + when + '.');
    }
    const budgets = budgetStatuses(state.categories || [], expenses, selectedMonth, today);
    const w = budgets.warnings[0];
    if (w) {
      if (w.status === 'over') sentences.push(w.overByCents > 0 ? w.name + ' is ' + formatEUR(w.overByCents) + ' over its ' + formatEUR(w.budgetCents) + ' budget.' : w.name + ' has reached its ' + formatEUR(w.budgetCents) + ' budget.');
      else sentences.push(w.name + ' has used ' + formatPercent(w.pct) + ' of its ' + formatEUR(w.budgetCents) + ' budget.');
    }
    return sentences.slice(0, 3).join(' ');
  }

  /* ---------- recurring expenses ---------- */
  function recurringDueDate(template, index) {
    const f = FREQUENCIES[template.frequency] || FREQUENCIES.monthly;
    return addMonthsClamped(template.startDate, (index || 0) * f.months);
  }
  function nextRecurringDue(template) { return recurringDueDate(template, Math.max(0, template.nextIndex || 0)); }
  /** Smallest occurrence index whose due date is strictly after `today`. Starts at template.nextIndex, or at startIndex when given (used after a schedule edit). */
  function nextIndexAfter(template, today, startIndex) {
    let k = Math.max(0, startIndex == null ? (template.nextIndex || 0) : startIndex);
    let guard = 0;
    while (guard < 12000) {
      const due = recurringDueDate(template, k);
      if (!due || due > today) break;
      k++; guard++;
    }
    return k;
  }
  /**
   * Add all due occurrences up to and including today. Idempotent: nextIndex advances and
   * an existing (recurringId, occurrenceDate) pair is never added twice, even after deletes.
   * Mutates state.expenses and templates' nextIndex. Returns the number of added expenses.
   */
  function runRecurring(state, today, idFactory) {
    const make = typeof idFactory === 'function' ? idFactory : makeId;
    const existing = new Set();
    (state.expenses || []).forEach(e => { if (e.recurringId && e.occurrenceDate) existing.add(e.recurringId + '|' + e.occurrenceDate); });
    let added = 0;
    (state.recurring || []).forEach(tpl => {
      if (!tpl || tpl.active === false) return;
      let k = Math.max(0, Number.isInteger(tpl.nextIndex) ? tpl.nextIndex : 0);
      let guard = 0;
      while (guard < 12000) {
        const due = recurringDueDate(tpl, k);
        if (!due || due > today) break;
        const key = tpl.id + '|' + due;
        if (!existing.has(key)) {
          const exp = {
            id: make('exp'), amount: tpl.amount, date: due, categoryId: tpl.categoryId, merchant: tpl.merchant,
            paymentMethod: tpl.paymentMethod, note: tpl.note || '', createdAt: new Date().toISOString(),
            recurringId: tpl.id, occurrenceDate: due
          };
          const expName = cleanText(tpl.name, 100);
          if (expName) exp.name = expName;
          if (isValidChannel(tpl.channel)) exp.channel = tpl.channel;
          if (cleanSplitCount(tpl.splitCount) > 1) exp.splitCount = cleanSplitCount(tpl.splitCount);
          if (tpl.sample === true) exp.sample = true;
          state.expenses.push(exp);
          existing.add(key);
          added++;
        }
        k++; guard++;
      }
      tpl.nextIndex = k;
    });
    return added;
  }
  function createRecurringTemplate(data, idFactory) {
    const make = typeof idFactory === 'function' ? idFactory : makeId;
    const tpl = {
      id: make('rec'), amount: data.amount, categoryId: data.categoryId, merchant: cleanText(data.merchant, 100),
      paymentMethod: data.paymentMethod, note: cleanText(data.note, 400), frequency: data.frequency,
      startDate: data.startDate, nextIndex: Number.isInteger(data.nextIndex) ? data.nextIndex : 0,
      active: data.active !== false, createdAt: new Date().toISOString()
    };
    const tplName = cleanText(data.name, 100);
    if (tplName) tpl.name = tplName;
    if (isValidChannel(data.channel)) tpl.channel = data.channel;
    if (cleanSplitCount(data.splitCount) > 1) tpl.splitCount = cleanSplitCount(data.splitCount);
    return tpl;
  }
  /** Resume a plan without backfilling occurrences missed while it was paused. */
  function resumeRecurring(template, today) {
    template.active = true;
    if (recurringDueDate(template, template.nextIndex || 0) <= today) template.nextIndex = nextIndexAfter(template, today);
    return template;
  }

  /* ---------- CSV parsing & bank import ---------- */
  function detectDelimiter(text) {
    const s = String(text || '').replace(/^\uFEFF/, '');
    let line = '', inQuotes = false;
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (ch === '"') { inQuotes = !inQuotes; line += ch; continue; }
      if (!inQuotes && (ch === '\n' || ch === '\r')) { if (line.trim()) break; continue; }
      line += ch;
    }
    const counts = { ';': 0, ',': 0, '\t': 0 };
    inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') { inQuotes = !inQuotes; continue; }
      if (!inQuotes && counts[ch] != null) counts[ch]++;
    }
    let best = ';', bestN = -1;
    [';', '\t', ','].forEach(d => { if (counts[d] > bestN) { best = d; bestN = counts[d]; } });
    return bestN <= 0 ? ';' : best;
  }
  /** RFC-style CSV parser with quotes, escaped quotes and embedded newlines. Returns trimmed rows. */
  function parseCSV(text, delimiter) {
    let s = String(text || '').replace(/^\uFEFF/, '');
    const d = delimiter || detectDelimiter(s);
    const rows = [];
    let row = [], field = '', inQuotes = false, fieldStarted = false;
    function endField() { row.push(field.trim()); field = ''; fieldStarted = false; }
    function endRow() {
      endField();
      if (row.some(c => c !== '')) rows.push(row);
      row = [];
    }
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (inQuotes) {
        if (ch === '"') {
          if (s[i + 1] === '"') { field += '"'; i++; }
          else inQuotes = false;
        } else field += ch;
      } else if (ch === '"' && !fieldStarted) {
        inQuotes = true; fieldStarted = true;
      } else if (ch === d) {
        endField();
      } else if (ch === '\r' || ch === '\n') {
        if (ch === '\r' && s[i + 1] === '\n') i++;
        endRow();
      } else {
        field += ch; fieldStarted = true;
      }
    }
    if (field !== '' || row.length > 0) endRow();
    return rows;
  }
  function looksLikeHeader(row) {
    if (!row || !row.length) return false;
    const hasDate = row.some(c => !!parseDateFlexible(c));
    const hasAmount = row.some(c => parseAmountToCents(c) !== null);
    if (hasDate && hasAmount) return false;
    const text = row.map(c => normalizeText(c)).join(' ');
    return /datum|date|betrag|amount|empfanger|empfaenger|auftraggeber|verwendungszweck|description|buchung|merchant|payee|valuta|umsatz|expense|item|artikel|bezeichnung/.test(text) || (!hasDate && !hasAmount);
  }
  function autoDetectMapping(rows, hasHeader) {
    const map = { date: -1, amount: -1, merchant: -1, name: -1, note: -1 };
    if (!rows || !rows.length) return map;
    const sample = rows.slice(hasHeader ? 1 : 0, (hasHeader ? 1 : 0) + 30);
    const colCount = rows.reduce((m, r) => Math.max(m, r.length), 0);
    if (hasHeader && rows[0]) {
      const heads = [];
      for (let c = 0; c < colCount; c++) heads.push(normalizeText(rows[0][c] || ''));
      const used = new Set();
      function pick(patterns, exclude, allowIncludes) {
        for (const p of patterns) {
          for (let c = 0; c < heads.length; c++) {
            if (exclude.has(c) || !heads[c]) continue;
            const ok = allowIncludes ? heads[c].includes(p) : heads[c] === p;
            if (ok) return c;
          }
        }
        return -1;
      }
      let c = pick(['buchungstag', 'buchungsdatum', 'datum', 'valuta', 'valutadatum', 'belegdatum', 'date', 'booking date', 'transaction date'], used, true);
      if (c < 0) c = pick(['datum', 'date', 'valuta'], used, true);
      if (c >= 0) { map.date = c; used.add(c); }
      c = pick(['betrag', 'amount', 'umsatz', 'wert'], used, true);
      if (c >= 0) { map.amount = c; used.add(c); }
      c = pick(['expense name', 'expense description', 'expense title', 'item name', 'item description', 'product name', 'article name', 'artikelbezeichnung'], used, true);
      if (c >= 0) { map.name = c; used.add(c); }
      c = pick(['empfanger', 'empfaenger', 'auftraggeber', 'begunstigter', 'beguenstigter', 'zahlungsempfanger', 'handler', 'haendler', 'merchant', 'payee', 'name', 'beschreibung', 'description', 'buchungstext', 'verwendungszweck', 'purpose'], used, true);
      if (c >= 0) { map.merchant = c; used.add(c); }
      c = pick(['verwendungszweck', 'purpose', 'note', 'notiz', 'memo', 'buchungstext', 'beschreibung', 'description', 'verweis'], used, true);
      if (c >= 0) { map.note = c; used.add(c); }
    }
    // Fallbacks: infer unmapped columns from the data itself.
    const colDateHits = [], colAmtHits = [];
    for (let c = 0; c < colCount; c++) {
      let dh = 0, ah = 0, nonEmpty = 0;
      sample.forEach(r => { const v = r[c]; if (v == null || v === '') return; nonEmpty++; if (parseDateFlexible(v)) dh++; if (parseAmountToCents(v) !== null) ah++; });
      if (nonEmpty && dh / nonEmpty >= 0.6) colDateHits.push(c);
      if (nonEmpty && ah / nonEmpty >= 0.6) colAmtHits.push(c);
    }
    if (map.date < 0) { const c = colDateHits.find(x => x !== map.amount); if (c != null) map.date = c; }
    if (map.amount < 0) { const c = colAmtHits.find(x => x !== map.date); if (c != null) map.amount = c; }
    if (map.merchant < 0) {
      let best = -1, bestScore = -1;
      for (let c = 0; c < colCount; c++) {
        if (c === map.date || c === map.amount || c === map.name) continue;
        let textHits = 0, nonEmpty = 0;
        sample.forEach(r => { const v = r[c]; if (v == null || v === '') return; nonEmpty++; if (!parseDateFlexible(v) && parseAmountToCents(v) === null) textHits++; });
        if (textHits > bestScore && textHits > 0) { bestScore = textHits; best = c; }
      }
      if (best >= 0) map.merchant = best;
    }
    if (map.note < 0) {
      for (let c = 0; c < colCount; c++) {
        if (c === map.date || c === map.amount || c === map.merchant || c === map.name) continue;
        if (sample.some(r => (r[c] || '').trim() !== '' && !parseDateFlexible(r[c]) && parseAmountToCents(r[c]) === null)) { map.note = c; break; }
      }
    }
    return map;
  }

  const MERCHANT_STOP = new Set(['gmbh', 'mbh', 'ag', 'kg', 'ohg', 'ug', 'co', 'se', 'und', 'and', 'der', 'die', 'das', 'the', 'von', 'vom', 'bei', 'fur', 'fuer', 'mit', 'sagt', 'danke', 'filiale', 'markt', 'shop', 'online', 'service', 'deutschland', 'eur', 'euro', 'www', 'de', 'com', 'card', 'paypal', 'lastschrift', 'sepa', 'ref', 'referenz', 'transaction', 'pos', 'visa', 'mastercard']);
  function merchantTokens(s) {
    const base = normalizeText(s);
    const tokens = base.split(' ').filter(t => t.length > 1 && !MERCHANT_STOP.has(t));
    return tokens.length ? unique(tokens) : (base ? [base] : []);
  }
  /**
   * Suggest a category from the user's own history: exact merchant first, then a cautious
   * token/containment match (e.g. "REWE SAGT DANKE" → "REWE Markt"). No magic keyword rules.
   */
  function suggestCategoryForMerchant(merchant, historyExpenses, categories) {
    const cm = categoryMap(categories);
    const fallback = fallbackCategoryId(categories) || (categories && categories[0] ? categories[0].id : null);
    const target = normalizeText(merchant);
    if (!target || !cm.size) return { categoryId: fallback, suggested: false, match: null, matchedMerchant: null };
    const sorted = sortExpenses((historyExpenses || []).filter(e => cm.has(e.categoryId) && cleanText(e.merchant)), 'newest');
    const byMerchant = new Map();
    sorted.forEach((e, order) => {
      const key = normalizeText(e.merchant);
      if (!key) return;
      if (!byMerchant.has(key)) byMerchant.set(key, { key, display: cleanText(e.merchant), cats: new Map(), orders: new Map(), total: 0 });
      const g = byMerchant.get(key);
      g.total++;
      g.cats.set(e.categoryId, (g.cats.get(e.categoryId) || 0) + 1);
      if (!g.orders.has(e.categoryId)) g.orders.set(e.categoryId, order);
    });
    function topCategory(g) {
      let best = null;
      g.cats.forEach((count, catId) => {
        if (!best || count > best.count || (count === best.count && (g.orders.get(catId) || 0) < (g.orders.get(best.catId) || 0))) best = { catId, count };
      });
      return best;
    }
    if (byMerchant.has(target)) {
      const g = byMerchant.get(target), top = topCategory(g);
      return { categoryId: top.catId, suggested: true, match: 'exact', matchedMerchant: g.display, categoryName: cm.get(top.catId).name };
    }
    const targetTokens = merchantTokens(merchant);
    if (!targetTokens.length) return { categoryId: fallback, suggested: false, match: null, matchedMerchant: null };
    const candidates = [];
    byMerchant.forEach(g => {
      const tokens = merchantTokens(g.display);
      let score = 0;
      if (target.length >= 4 && g.key.length >= 4 && (target.includes(g.key) || g.key.includes(target))) score = 0.95;
      else if (tokens.length && targetTokens.length) {
        const inter = targetTokens.filter(t => tokens.includes(t)).length;
        if (inter > 0) { score = inter / Math.min(tokens.length, targetTokens.length); if (score < 0.5) score = 0; }
      }
      if (score > 0) { const top = topCategory(g); candidates.push({ g, score, catId: top.catId, count: top.count }); }
    });
    candidates.sort((a, b) => b.score - a.score || b.g.total - a.g.total || b.count - a.count);
    const best = candidates[0];
    if (best && best.catId && cm.has(best.catId)) {
      return { categoryId: best.catId, suggested: true, match: 'similar', matchedMerchant: best.g.display, categoryName: cm.get(best.catId).name };
    }
    return { categoryId: fallback, suggested: false, match: null, matchedMerchant: null };
  }
  function expenseSignature(e) {
    const cents = e.amountCents != null ? Math.round(Math.abs(Number(e.amountCents))) : Math.round(Math.abs(Number(e.amount)) * 100);
    return String(e.date || '') + '|' + cents + '|' + normalizeText(e.merchant || '') + '|' + normalizeText(e.name || '');
  }

  /**
   * Parse mapped rows into ready/skipped import rows. rows are raw CSV rows (including optional header).
   * mapping: { date, amount, merchant, name, note } column indexes (-1 = none).
   * opts: { hasHeader, expenseSign: 'negative'|'positive', categories, historyExpenses, existingExpenses }
   */
  function parseCSVForImport(rows, mapping, opts) {
    opts = opts || {};
    const cats = opts.categories || [];
    const history = opts.historyExpenses || [];
    const sign = opts.expenseSign === 'positive' ? 'positive' : 'negative';
    // Duplicates match on date, amount and store. The expense name only tells entries apart when both sides have one.
    const importBaseKey = (e) => {
      const cents = e.amountCents != null ? Math.round(Math.abs(Number(e.amountCents))) : Math.round(Math.abs(Number(e.amount)) * 100);
      return String(e.date || '') + '|' + cents + '|' + normalizeText(e.merchant || '');
    };
    const seen = new Map();
    const remember = (e) => {
      const k = importBaseKey(e), nm = normalizeText(e.name || '');
      const list = seen.get(k) || [];
      if (!list.includes(nm)) list.push(nm);
      seen.set(k, list);
    };
    const isDuplicateImport = (e) => {
      const list = seen.get(importBaseKey(e));
      if (!list) return false;
      const nm = normalizeText(e.name || '');
      return list.some(n => n === '' || nm === '' || n === nm);
    };
    (opts.existingExpenses || []).forEach(remember);
    const start = opts.hasHeader ? 1 : 0;
    const out = [];
    const counts = { ready: 0, income: 0, duplicate: 0, invalid: 0, total: 0 };
    for (let i = start; i < rows.length; i++) {
      const cells = rows[i] || [];
      if (!cells.some(c => String(c).trim() !== '')) continue;
      const rawDate = mapping.date >= 0 ? (cells[mapping.date] || '') : '';
      const rawAmount = mapping.amount >= 0 ? (cells[mapping.amount] || '') : '';
      const rawMerchant = mapping.merchant >= 0 ? (cells[mapping.merchant] || '') : '';
      const rawName = mapping.name >= 0 ? (cells[mapping.name] || '') : '';
      const rawNote = mapping.note >= 0 ? (cells[mapping.note] || '') : '';
      const date = parseDateFlexible(rawDate);
      const signedCents = parseAmountToCents(rawAmount);
      const merchant = cleanText(rawMerchant, 100);
      const expenseName = cleanText(rawName, 100);
      const note = cleanText(rawNote, 400);
      const row = {
        rowIndex: i, rawDate, rawAmount, rawMerchant, rawName, rawNote, date: date || null, merchant, name: expenseName, note,
        amountCents: 0, rawAmountCents: signedCents, status: 'invalid', reason: '',
        categoryId: '', categorySuggested: false, categoryMatch: null, categoryMatchedMerchant: null, categorySource: 'default'
      };
      if (!date) { row.status = 'invalid'; row.reason = 'Invalid date'; }
      else if (signedCents === null) { row.status = 'invalid'; row.reason = 'Invalid amount'; }
      else if (signedCents === 0) { row.status = 'invalid'; row.reason = 'Zero amount'; }
      else if (!merchant) { row.status = 'invalid'; row.reason = 'Missing merchant'; }
      else if ((sign === 'positive' && signedCents < 0) || (sign === 'negative' && signedCents > 0)) { row.status = 'income'; row.reason = 'Income'; }
      else {
        row.amountCents = Math.abs(signedCents);
        if (isDuplicateImport(row)) { row.status = 'duplicate'; row.reason = 'Already recorded'; }
        else { remember(row); row.status = 'ready'; }
        const s = suggestCategoryForMerchant(merchant, history, cats);
        row.categoryId = s.categoryId || ''; row.categorySuggested = !!s.suggested; row.categoryMatch = s.match;
        row.categoryMatchedMerchant = s.matchedMerchant || null; row.categorySource = s.suggested ? 'suggested' : 'default';
      }
      counts[row.status]++; counts.total++;
      out.push(row);
    }
    return { rows: out, counts };
  }

  function csvField(value) {
    const s = String(value == null ? '' : value);
    return /[";\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function exportCSV(state) {
    const cm = categoryMap(state.categories || []);
    const list = (state.expenses || []).slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : String(a.createdAt || '').localeCompare(String(b.createdAt || ''))));
    const lines = ['Date;Expense name;Amount;My share;Split between;Category;Merchant;Where type;Payment method;Note;Recurring'];
    list.forEach(e => {
      const cat = cm.get(e.categoryId);
      const n = expenseSplitCount(e);
      lines.push([
        formatDateDE(e.date), e.name || '', formatAmountPlain(expenseFullCents(e)), formatAmountPlain(expenseShareCents(e)), String(n),
        cat ? cat.name : '', e.merchant || '', channelLabel(expenseChannel(e)),
        paymentLabel(e.paymentMethod), e.note || '', e.recurringId ? 'Yes' : 'No'
      ].map(csvField).join(';'));
    });
    return lines.join('\r\n') + '\r\n';
  }

  /* ---------- sample data ---------- */
  const SAMPLE_BUDGETS = {
    rent: 100000, utilities: 14000, internet: 5500, rundfunk: 6000, insurance: 14000, groceries: 42000,
    toiletries: 3000, cosmetics: 2500, eating: 14000, transport: 10000, health: 6000, household: 8000,
    clothing: 8000, electronics: 6000, shopping: 12000, leisure: 12000, sports: 5000, travel: 30000,
    education: 3000, gifts: 3000, subscriptions: 4000, other: 8000
  };
  /** Deterministic, realistic sample set relative to `today`. All rows are tagged sample:true. */
  function buildSampleData(today) {
    const currentMonth = monthKeyFromISO(today);
    const todayDay = Number(today.slice(8, 10));
    let seed = (parseInt(today.slice(0, 4), 10) * 372 + parseInt(today.slice(5, 7), 10) * 31 + 17) >>> 0;
    function rng() { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
    function vary(baseCents, spreadCents) { return Math.max(300, Math.round((baseCents + (rng() * 2 - 1) * spreadCents) / 10) * 10); }
    const expenses = [], recurring = [];
    let seq = 0;

    const specs = [
      { key: 'rent', name: 'Monthly rent', frequency: 'monthly', offset: -11, day: 1, amount: 95000, categoryId: 'rent', merchant: 'Hausverwaltung Sonnenschein', paymentMethod: 'transfer', note: 'Warm rent' },
      { key: 'utilities', name: 'Electricity & water', frequency: 'monthly', offset: -11, day: 1, amount: 11800, categoryId: 'utilities', merchant: 'Stadtwerke Nord', paymentMethod: 'transfer', note: 'Electricity & water' },
      { key: 'internet', name: 'DSL & mobile plan', frequency: 'monthly', offset: -11, day: 2, amount: 3999, categoryId: 'internet', merchant: 'Telekom', paymentMethod: 'debit', note: 'DSL & mobile' },
      { key: 'rundfunk', name: 'Household fee', frequency: 'quarterly', offset: -9, day: 1, amount: 5508, categoryId: 'rundfunk', merchant: 'ARD ZDF Deutschlandradio', paymentMethod: 'transfer', note: 'Quarterly household fee' },
      { key: 'insurance', name: 'Health insurance', frequency: 'monthly', offset: -11, day: 1, amount: 12490, categoryId: 'insurance', merchant: 'TK (Techniker Krankenkasse)', paymentMethod: 'debit', note: 'Health insurance' },
      { key: 'netflix', name: 'Streaming subscription', frequency: 'monthly', offset: -11, day: 12, amount: 1399, categoryId: 'subscriptions', merchant: 'Netflix', paymentMethod: 'paypal', note: 'Standard plan', channel: 'online' },
      { key: 'spotify', name: 'Music subscription', frequency: 'monthly', offset: -11, day: 8, amount: 1099, categoryId: 'subscriptions', merchant: 'Spotify', paymentMethod: 'paypal', note: 'Premium', channel: 'online' },
      { key: 'ticket', name: 'Deutschlandticket', frequency: 'monthly', offset: -11, day: 1, amount: 5800, categoryId: 'transport', merchant: 'Deutschlandticket', paymentMethod: 'debit', note: 'Monthly public transport pass' }
    ];
    specs.forEach(sp => {
      const ym = addMonthsToKey(currentMonth, sp.offset);
      const startDate = addDaysISO(ym + '-01', sp.day - 1);
      const tpl = {
        id: 'smp_rec_' + sp.key, amount: sp.amount / 100, categoryId: sp.categoryId, merchant: sp.merchant,
        paymentMethod: sp.paymentMethod, note: sp.note, frequency: sp.frequency, startDate, nextIndex: 0,
        active: true, createdAt: startDate + 'T06:00:00.000Z', sample: true
      };
      if (sp.channel) tpl.channel = sp.channel;
      if (sp.name) tpl.name = sp.name;
      let k = 0;
      while (k < 400) {
        const due = recurringDueDate(tpl, k);
        if (due > today) break;
        const recExp = {
          id: 'smp_r_' + sp.key + '_' + k, amount: tpl.amount, date: due, categoryId: tpl.categoryId, merchant: tpl.merchant,
          paymentMethod: tpl.paymentMethod, note: tpl.note, createdAt: due + 'T07:00:00.000Z', recurringId: tpl.id, occurrenceDate: due, sample: true
        };
        if (tpl.channel) recExp.channel = tpl.channel;
        if (tpl.name) recExp.name = tpl.name;
        expenses.push(recExp);
        k++;
      }
      tpl.nextIndex = k;
      recurring.push(tpl);
    });

    for (let m = -11; m <= 0; m++) {
      const mk = addMonthsToKey(currentMonth, m);
      const dim = daysInMonthKey(mk);
      const isCurrent = m === 0;
      const maxDay = isCurrent ? todayDay : dim;
      let t = 0;
      function add(day, categoryId, merchant, cents, paymentMethod, note, extra) {
        if (day > maxDay || day < 1) { rng(); rng(); return; }
        const d = Math.min(day, dim);
        const iso = mk + '-' + pad2(d);
        t++;
        const exp = {
          id: 'smp_e_' + mk + '_' + seq++, amount: cents / 100, date: iso, categoryId, merchant, paymentMethod,
          note: note || '', createdAt: iso + 'T' + pad2(9 + (t % 9)) + ':' + pad2((t * 11) % 60) + ':00.000Z', sample: true
        };
        if (extra && extra.name) exp.name = extra.name;
        if (extra && extra.channel) exp.channel = extra.channel;
        if (extra && extra.splitCount) exp.splitCount = extra.splitCount;
        expenses.push(exp);
      }
      // Groceries: regular weekly shops
      const groc = [
        [2, 'REWE', 4320, 550], [5, 'ALDI SÜD', 2810, 420], [9, 'Lidl', 3540, 480], [12, 'EDEKA', 2670, 400],
        [16, 'REWE', 4890, 620], [19, 'dm-drogerie markt', 2150, 330], [23, 'ALDI SÜD', 3180, 480], [26, 'Wochenmarkt', 3940, 560], [29, 'REWE', 2960, 430]
      ];
      const grocNames = ['Weekly groceries', 'Banana milk, bread & eggs', 'Fruit & vegetables', 'Pasta & sauces', 'Weekend groceries', 'Shampoo & toothpaste', 'Milk, cheese & butter', 'Fresh vegetables & fruit', 'Snacks & drinks'];
      groc.forEach((g, i) => {
        const v = vary(g[2], g[3]);
        add(g[0], 'groceries', g[1], v, ['debit', 'cash', 'debit', 'credit', 'debit', 'paypal', 'debit', 'cash', 'debit'][i], i === 0 ? 'Weekly shop' : i === 5 ? 'Household items' : '', { name: grocNames[i] });
      });
      // Eating Out: regular meals. Current month has an extra anniversary dinner on day 1.
      const eat = [
        [3, 'Café Mint', 850, 150], [6, 'Döner Kebab Haus', 1280, 170], [10, 'Trattoria Bella', 1950, 210], [14, 'Bäckerei Krause', 950, 130],
        [17, 'Burger Lab', 1490, 180], [21, 'Sushi Kaiseki', 2250, 190], [24, 'Lieferando', 1090, 140], [28, 'Biergarten am Fluss', 1650, 190]
      ];
      if (isCurrent) add(1, 'eating', 'Restaurant Aqua', 14800, 'credit', 'Anniversary dinner', { splitCount: 2, name: 'Dinner for two' });
      const eatNames = ['Flat white & croissant', 'Döner kebab', 'Pizza & tiramisu', 'Bread rolls & coffee', 'Burger & fries', 'Sushi platter', 'Pad Thai', 'Beer & pretzel'];
      eat.forEach((g, i) => {
        const v = vary(g[2], g[3]);
        add(g[0], 'eating', g[1], v, ['debit', 'cash', 'credit', 'cash', 'debit', 'credit', 'paypal', 'debit'][i], '', Object.assign({ name: eatNames[i] }, g[1] === 'Lieferando' ? { channel: 'online' } : null));
      });
      // Drugstore, cosmetics, household and free-time extras
      add(4, 'toiletries', 'dm-drogerie markt', vary(1840, 380), 'debit', '', { name: 'Shower gel & deodorant' });
      add(17, 'cosmetics', 'Douglas', vary(2650, 900), 'credit', '', { channel: m % 2 ? 'online' : null, name: 'Mascara & lipstick' });
      add(25, 'household', 'IKEA', vary(3290, 900), 'debit', '', { name: 'Storage boxes & candles' });
      add(21, 'sports', 'Decathlon', vary(3850, 1200), 'debit', '', { channel: m % 2 ? 'online' : null, name: 'Running socks & bottle' });
      add(9, 'leisure', 'Kino Cinestar', vary(2450, 280), 'debit', '', { name: 'Cinema tickets' });
      add(23, 'education', 'Thalia', vary(1980, 500), 'paypal', '', { channel: m % 2 ? 'online' : null, name: 'Notebook & pens' });
      add(19, 'gifts', 'Geschenkewelt', vary(2350, 400), 'cash', '', { name: 'Birthday gift' });
      // Transport extras (the Deutschlandticket is a recurring plan)
      add(7, 'transport', 'BVG Einzelticket', vary(350, 40), 'debit', '', { name: 'Single ticket' });
      add(18, 'transport', 'DB Regio', vary(1290, 180), 'debit', 'Regional train', { name: 'Regional train ticket' });
      add(27, 'transport', 'Nextbike', vary(490, 90), 'paypal', '', { name: 'Bike rental' });
      // Health
      add(11, 'health', 'Apotheke am Markt', vary(1850, 550), 'debit', '', { name: 'Vitamins & pain relief' });
      if (m === -3) add(15, 'health', 'Zahnarztpraxis Dr. Weber', 8500, 'debit', 'Check-up & cleaning', { name: 'Dental check-up' });
      // Shopping: one regular item, plus a rotating second purchase
      add(15, 'shopping', 'Amazon', vary(4560, 1400), 'credit', '', { channel: 'online', name: 'Online order' });
      const shopExtra = { '-11': ['MediaMarkt', 8990, 'electronics', 'store', 'USB-C cable & charger'], '-10': ['Zalando', 7800, 'clothing', 'online', 'Winter jacket'], '-9': ['Zalando', 6490, 'clothing', 'online', 'Sneakers'], '-8': ['IKEA', 4590, 'household', 'store', 'Bedside lamp'], '-7': ['IKEA', 8750, 'household', 'store', 'Bookshelf'], '-6': ['MediaMarkt', 12990, 'electronics', 'store', 'Bluetooth speaker'], '-5': ['Thalia', 2480, 'education', 'store', 'Paperback novel'], '-4': ['Amazon', 3980, 'electronics', 'online', 'Phone case'], '-3': ['Uniqlo', 5990, 'clothing', 'store', 'Merino sweater'], '-2': ['Thalia', 1850, 'education', 'store', 'Desk calendar'], '-1': ['Baumarkt Hagebau', 3240, 'household', 'store', 'Picture hooks & tape'] }[String(m)];
      if (shopExtra) add(22, shopExtra[2], shopExtra[0], vary(shopExtra[1], 500), 'paypal', '', { channel: shopExtra[3] === 'online' ? 'online' : null, name: shopExtra[4] });
      // Leisure
      const leisA = [['Kino Cinestar', 2450, 'Cinema tickets'], ['Schwimmbad', 1250, 'Swimming pool entry'], ['Museum Ludwig', 1150, 'Museum ticket'], ['Kino Cinestar', 2450, 'Cinema tickets'], ['Konzertkasse', 3890, 'Concert ticket'], ['Kletterhalle', 3200, 'Climbing hall entry'], ['Kino Cinestar', 2450, 'Cinema tickets'], ['Sauna', 2900, 'Sauna visit'], ['Museum Ludwig', 1150, 'Museum ticket'], ['Konzertkasse', 3890, 'Concert ticket'], ['Kino Cinestar', 2450, 'Cinema tickets'], ['Brettspielcafé', 1800, 'Board game evening']][m + 11];
      const leisB = [['Bowling Lounge', 2200, 'Bowling night'], ['Theater am Dom', 3450, 'Theatre tickets'], ['Eisbahn', 1800, 'Ice skating'], ['Stadtfest', 1500, 'City festival'], ['Konzertkasse', 4200, 'Concert ticket'], ['Biergarten am Fluss', 2300, 'Beer garden'], ['Bowling Lounge', 2200, 'Bowling night'], ['Theater am Dom', 3450, 'Theatre tickets'], ['Eisbahn', 1800, 'Ice skating'], ['Stadtfest', 1500, 'City festival'], ['Konzertkasse', 4200, 'Concert ticket'], ['Biergarten am Fluss', 2300, 'Beer garden']][m + 11];
      add(8, 'leisure', leisA[0], vary(leisA[1], 280), 'debit', '', { name: leisA[2] });
      add(20, 'leisure', leisB[0], vary(leisB[1], 300), 'paypal', '', { name: leisB[2] });
      // Other
      const oth = [['Friseur Salon Kopf', 2800, 'Haircut'], ['Reinigung Blitz', 1500, 'Dry cleaning'], ['Geschenkewelt', 2350, 'Birthday gift'], ['Pflanzenladen Grün', 1890, 'Houseplant'], ['Post & Papier', 950, 'Stamps & paper']][((m + 11) % 5 + 5) % 5];
      add(13, 'other', oth[0], vary(oth[1], 180), 'cash', '', { name: oth[2] });
      // Travel (a few larger trips)
      if (m === -9) add(6, 'travel', 'Booking.com', vary(18900, 1200), 'credit', 'Weekend in Hamburg', { channel: 'online', name: 'Hotel booking' });
      if (m === -5) { add(9, 'travel', 'FlixBus', 3490, 'paypal', 'Trip to the Alps', { channel: 'online', name: 'Bus tickets' }); add(10, 'travel', 'Hotel Alpenblick', 23800, 'credit', 'Trip to the Alps', { name: 'Hotel stay' }); }
      if (m === -2) { add(14, 'travel', 'Airbnb', 28500, 'credit', 'City trip', { channel: 'online', name: 'Apartment booking' }); add(15, 'travel', 'FlixBus', 3900, 'paypal', 'City trip', { channel: 'online', name: 'Bus tickets' }); }
    }
    return { expenses, recurring, budgets: Object.assign({}, SAMPLE_BUDGETS) };
  }

  return {
    APP_ID, STORAGE_KEY, VERSION, CATALOG_VERSION, BILL_CATEGORY_IDS, PAYMENT_METHODS, CHANNELS, FREQUENCIES, PALETTE, DEFAULT_CATEGORIES, MONTHS, MONTHS_SHORT, WEEKDAYS, WEEKDAYS_SHORT, MAX_CENTS,
    pad2, clamp, unique, paymentLabel, isValidPayment, channelLabel, isValidChannel, expenseChannel, isBillCategory, spendingExpenses, expenseName, expenseTitle, cleanSplitCount, expenseSplitCount, expenseFullCents, expenseShareCents, frequencyLabel, makeId, cleanText, normalizeText,
    roundCents, toCents, parseAmountToCents, formatNumberDE, formatEUR, formatAmountPlain, formatPercent, percentChange,
    isLeapYear, daysInMonth, makeISO, isValidISODate, fromISO, toISO, todayISO, nowISOString, addDaysISO, addMonthsClamped, parseDateFlexible, formatDateDE,
    monthKeyOf, monthKeyFromISO, parseMonthKey, addMonthsToKey, daysInMonthKey, monthLabel, monthName, monthNameShort, weekdayIndexMonday, startOfWeekISO, endOfWeekISO,
    defaultCategories, defaultState, categoryMap, fallbackCategoryId, sanitizeState, createBackup, validateBackup, mergeStates,
    sumCents, sumFullCents, sortExpenses, expensesInMonth, spendingInMonth, monthSpendCents, compareSpending, categoryBreakdown, categoryComparisons, budgetStatuses, topMerchants, fixedVsVariable, twelveMonthTrend, weekSpending, monthPace, channelBreakdown, billsSummary, plainSummary,
    recurringDueDate, nextRecurringDue, nextIndexAfter, runRecurring, createRecurringTemplate, resumeRecurring,
    detectDelimiter, parseCSV, looksLikeHeader, autoDetectMapping, merchantTokens, suggestCategoryForMerchant, expenseSignature, parseCSVForImport, exportCSV,
    buildSampleData
  };
})();




