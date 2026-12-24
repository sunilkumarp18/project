'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const code = fs.readFileSync(path.join(__dirname, '..', 'core.js'), 'utf8');
const ctx = { console };
vm.createContext(ctx);
vm.runInContext(code + '\nthis.SaldoCore = SaldoCore;', ctx, { filename: 'core.js' });
const C = ctx.SaldoCore;

const TODAY = '2026-12-22';

function makeState(expenses, extra) {
  const s = C.defaultState();
  s.expenses = (expenses || []).map((e, i) => Object.assign({
    id: 'exp_test' + String(i).padStart(4, '0'), amount: 1, date: '2026-12-10', categoryId: 'groceries', merchant: 'REWE', paymentMethod: 'debit', note: '', createdAt: '2026-12-10T10:00:00.000Z'
  }, e));
  if (extra) Object.assign(s, extra);
  return C.sanitizeState(s, TODAY);
}

test('default categories include standard everyday categories', () => {
  const cats = C.defaultCategories();
  const byId = Object.fromEntries(cats.map(c => [c.id, c]));
  for (const id of ['groceries', 'toiletries', 'cosmetics', 'eating', 'transport', 'health', 'household', 'clothing', 'electronics', 'shopping', 'leisure', 'sports', 'travel', 'education', 'gifts', 'pets', 'subscriptions', 'other']) {
    assert.ok(byId[id], 'category ' + id);
  }
  assert.match(byId.toiletries.name, /Toiletries/);
  assert.match(byId.cosmetics.name, /Cosmetics/);
  assert.match(byId.leisure.name, /Fun/);
  assert.equal(byId.travel.name, 'Travel');
  assert.ok(byId.groceries && byId.travel && !byId.groceries.fixed && !byId.travel.fixed);
  assert.equal(new Set(cats.map(c => c.id)).size, cats.length, 'unique ids');
  assert.equal(new Set(cats.map(c => c.color)).size, cats.length, 'unique colours');
  const state = C.defaultState();
  assert.equal(state.receipts, undefined);
  assert.equal(state.settings.categoriesVersion, C.CATALOG_VERSION);
});

test('channels: store is the default, online and other are kept', () => {
  assert.equal(C.expenseChannel({}), 'store');
  assert.equal(C.expenseChannel({ channel: 'nope' }), 'store');
  assert.equal(C.expenseChannel({ channel: 'online' }), 'online');
  assert.equal(C.channelLabel('online'), 'Online');
  assert.equal(C.isValidChannel('store'), true);
  assert.equal(C.isValidChannel('webshop'), false);
  const s = makeState([
    { merchant: 'Amazon', channel: 'online' },
    { merchant: 'REWE' },
    { merchant: 'Flohmarkt', channel: 'other' }
  ]);
  assert.equal(s.expenses[0].channel, 'online');
  assert.equal(s.expenses[1].channel, undefined);
  assert.equal(s.expenses[2].channel, 'other');
  assert.equal(C.expenseChannel(s.expenses[1]), 'store');
});

test('split expense: only my 1/N share counts in my spending', () => {
  const s = makeState([
    { amount: 23.57, splitCount: 4, merchant: 'REWE' },
    { amount: 10, merchant: 'Bäckerei' }
  ]);
  assert.equal(s.expenses[0].splitCount, 4);
  assert.equal(C.expenseFullCents(s.expenses[0]), 2357);
  assert.equal(C.expenseSplitCount(s.expenses[0]), 4);
  assert.equal(C.expenseShareCents(s.expenses[0]), 589, '23,57 / 4 = 5,89');
  assert.equal(C.expenseShareCents(s.expenses[1]), 1000);
  assert.equal(C.sumCents(s.expenses), 1589);
  assert.equal(C.sumFullCents(s.expenses), 3357);
  assert.equal(C.monthSpendCents(s.expenses, '2026-12', null), 1589);
});

test('split count is cleaned: 1 and invalid values mean no split, above 100 is capped', () => {
  const s = makeState([
    { amount: 10, splitCount: 1 },
    { amount: 10, splitCount: 0 },
    { amount: 10, splitCount: -3 },
    { amount: 10, splitCount: 2.4 },
    { amount: 10, splitCount: 101 },
    { amount: 10, splitCount: '4' },
    { amount: 10, splitCount: 'four' }
  ]);
  assert.equal(s.expenses[0].splitCount, undefined);
  assert.equal(s.expenses[1].splitCount, undefined);
  assert.equal(s.expenses[2].splitCount, undefined);
  assert.equal(s.expenses[3].splitCount, 2);
  assert.equal(s.expenses[4].splitCount, 100);
  assert.equal(s.expenses[5].splitCount, 4);
  assert.equal(s.expenses[6].splitCount, undefined);
  assert.equal(C.expenseShareCents({ amount: 10, splitCount: 3 }), 333, 'rounds to the cent');
});

test('calculations use my share: category, budget, merchant, week, fixed, trend, comparisons', () => {
  const s = makeState([
    { amount: 80, categoryId: 'groceries', merchant: 'REWE', splitCount: 2, date: '2026-12-22' },
    { amount: 100, categoryId: 'groceries', merchant: 'REWE', date: '2026-11-15' },
    { amount: 1000, categoryId: 'rent', merchant: 'Hausverwaltung', date: '2026-12-01' }
  ], {});
  s.categories.find(c => c.id === 'groceries').budget = 10000;
  s.categories.find(c => c.id === 'rent').fixed = true;

  const dec = C.expensesInMonth(s.expenses, '2026-12');
  assert.equal(C.sumCents(dec), 104000, '40 + 1000');
  const breakdown = C.categoryBreakdown(s.categories, dec);
  assert.equal(breakdown.find(b => b.categoryId === 'groceries').cents, 4000);
  assert.equal(breakdown.find(b => b.categoryId === 'rent'), undefined, 'rent is a fixed bill and not in the category breakdown');

  const budgets = C.budgetStatuses(s.categories, s.expenses, '2026-12', TODAY);
  assert.equal(budgets.items[0].spentCents, 4000);
  assert.equal(budgets.items[0].pct, 40);

  const merchants = C.topMerchants(s.expenses, 5);
  assert.equal(merchants.merchants[0].name, 'REWE');
  assert.equal(merchants.merchants[0].cents, 14000, '40 in Dec + 100 in Nov');
  assert.equal(merchants.merchants.find(m => m.name === 'Hausverwaltung'), undefined, 'bill payees are not ranked as places');

  const week = C.weekSpending(s.expenses, TODAY);
  assert.equal(week.todayCents, 4000, 'Tuesday 22 Dec counts my 40');

  const fv = C.fixedVsVariable(s.categories, dec);
  assert.equal(fv.fixedCents, 0, 'rent is a fixed bill and not part of this split');
  assert.equal(fv.variableCents, 4000);
  assert.equal(fv.totalCents, 4000);

  const trend = C.twelveMonthTrend(s.expenses, '2026-12', TODAY);
  assert.equal(trend.months[11].cents, 4000, 'rent is a fixed bill and stays out of monthly spending');

  const comp = C.categoryComparisons(s.categories, s.expenses, '2026-12', TODAY);
  const groc = comp.all.find(x => x.categoryId === 'groceries');
  assert.equal(groc.currCents, 4000);
  assert.equal(groc.baseCents, 10000);
  assert.equal(groc.deltaCents, -6000);
});

test('fixed bills: rent, electricity, internet and insurance are listed separately and left out of spending totals', () => {
  const s = makeState([
    { amount: 950, categoryId: 'rent', merchant: 'Hausverwaltung', date: '2026-12-01' },
    { amount: 118, categoryId: 'utilities', merchant: 'Stadtwerke', date: '2026-12-01' },
    { amount: 39.99, categoryId: 'internet', merchant: 'Telekom', date: '2026-12-02' },
    { amount: 124.9, categoryId: 'insurance', merchant: 'Krankenkasse', date: '2026-12-01' },
    { amount: 55.08, categoryId: 'rundfunk', merchant: 'ARD ZDF', date: '2026-12-01' },
    { amount: 80, categoryId: 'groceries', merchant: 'REWE', splitCount: 2, date: '2026-12-22' },
    { amount: 950, categoryId: 'rent', merchant: 'Hausverwaltung', date: '2026-11-01' }
  ]);

  assert.equal(C.isBillCategory('rent'), true);
  assert.equal(C.isBillCategory('utilities'), true);
  assert.equal(C.isBillCategory('internet'), true);
  assert.equal(C.isBillCategory('insurance'), true);
  assert.equal(C.isBillCategory('rundfunk'), false);
  assert.equal(C.isBillCategory('health'), false, 'health spending is not a bill category');
  assert.equal(C.isBillCategory('subscriptions'), false);

  const dec = C.expensesInMonth(s.expenses, '2026-12');
  const bills = C.billsSummary(s.categories, dec);
  assert.equal(bills.rows.map(r => r.categoryId).join(','), 'rent,utilities,internet,insurance');
  assert.equal(bills.rows.map(r => r.cents).join(','), [95000, 11800, 3999, 12490].join(','));
  assert.equal(bills.rows[0].name, 'Rent (Miete)');
  assert.equal(bills.totalCents, 95000 + 11800 + 3999 + 12490);
  assert.equal(bills.totalCount, 4);
  assert.equal(bills.rows.map(r => r.count).join(','), '1,1,1,1');

  // Spending totals, pace, week, trend and comparisons leave the bills out.
  assert.equal(C.spendingInMonth(s.expenses, '2026-12').length, 2, 'only the quarterly fee and groceries remain');
  assert.equal(C.monthSpendCents(s.expenses, '2026-12', null), 5508 + 4000);
  const comp = C.compareSpending(s.expenses, '2026-12', TODAY);
  assert.equal(comp.totalCents, 9508);
  assert.equal(bills.totalCents + comp.totalCents, C.sumCents(dec), 'fixed bills plus other spending add up to every expense in the month');
  assert.equal(comp.prevTotalCents, 0, 'November rent is a bill and not part of the baseline');
  assert.equal(C.monthPace(s.expenses, '2026-12', TODAY).totalCents, 9508);
  assert.equal(C.weekSpending(s.expenses, TODAY).todayCents, 4000, 'rent on 1 Dec stays out of the week total');
  assert.equal(C.weekSpending(s.expenses, '2026-12-01').totalCents, 5508, 'only the non-bill expense on 1 Dec counts');
  assert.equal(C.twelveMonthTrend(s.expenses, '2026-12', TODAY).months[11].cents, 9508);
  const cc = C.categoryComparisons(s.categories, s.expenses, '2026-12', TODAY);
  assert.ok(!cc.increases.some(x => x.categoryId === 'rent'), 'rent is not ranked as a spending increase');
  assert.ok(!cc.all.some(x => x.categoryId === 'rent' && x.currCents > 0), 'rent spending is not compared');

  // A month with only bills still lists the bills, while the summary says so.
  const onlyBills = makeState([{ amount: 950, categoryId: 'rent', merchant: 'Hausverwaltung', date: '2026-12-01' }]);
  assert.equal(C.compareSpending(onlyBills.expenses, '2026-12', TODAY).totalCents, 0);
  assert.equal(C.billsSummary(onlyBills.categories, C.expensesInMonth(onlyBills.expenses, '2026-12')).totalCents, 95000);
  assert.match(C.plainSummary(onlyBills, '2026-12', TODAY), /Only fixed bills recorded for December/);

  // Every bill category gets a row even with no payment yet; a deleted bill category is skipped.
  const emptyBills = C.billsSummary(s.categories, []);
  assert.equal(emptyBills.rows.length, 4);
  assert.equal(emptyBills.totalCents, 0);
  assert.equal(emptyBills.totalCount, 0);
  assert.equal(C.billsSummary(s.categories.filter(c => c.id !== 'internet'), dec).rows.map(r => r.categoryId).join(','), 'rent,utilities,insurance');

  // Partial month: future-dated entries stay out of both parts, so bills plus other spending still add up
  // to every expense up to today.
  const withFuture = s.expenses.concat([
    { id: 'exp_future_rent', amount: 950, categoryId: 'rent', date: '2026-12-28' },
    { id: 'exp_future_groc', amount: 30, categoryId: 'groceries', date: '2026-12-28' }
  ]);
  const compCut = C.compareSpending(withFuture, '2026-12', '2026-12-22');
  assert.equal(compCut.partial, true, '22 Dec is inside December 2026');
  const monthCut = C.expensesInMonth(withFuture, '2026-12', compCut.partial ? compCut.cutoffDay : null);
  const billsCut = C.billsSummary(s.categories, monthCut);
  assert.equal(billsCut.totalCents + compCut.totalCents, C.sumCents(dec), 'overall total leaves out future-dated entries');
  assert.equal(billsCut.totalCents + compCut.totalCents, C.sumCents(monthCut));

  // Deleting a bill category moves its expenses to Other: everyday spending rises, the overall total stays the same.
  const expensesAfterDelete = s.expenses.map(e => e.categoryId === 'internet' ? Object.assign({}, e, { categoryId: 'other' }) : e);
  const catsAfterDelete = s.categories.filter(c => c.id !== 'internet');
  const decDel = C.expensesInMonth(expensesAfterDelete, '2026-12');
  const billsDel = C.billsSummary(catsAfterDelete, decDel);
  const compDel = C.compareSpending(expensesAfterDelete, '2026-12', TODAY);
  assert.equal(billsDel.totalCents, 95000 + 11800 + 12490, 'internet is no longer a bill');
  assert.equal(compDel.totalCents, 9508 + 3999, 'the internet expense now counts as everyday spending');
  assert.equal(billsDel.totalCents + compDel.totalCents, bills.totalCents + comp.totalCents, 'the overall total does not change when a bill category is deleted');

  // Split bills count only my share in the bills section.
  assert.equal(C.billsSummary(s.categories, [{ amount: 60, categoryId: 'rent', splitCount: 3 }]).totalCents, 2000);

  // The other overview and insights breakdowns leave bills out too.
  assert.equal(C.channelBreakdown(dec).totalCents, 9508, 'bills are not part of where-you-spent');
  assert.ok(!C.categoryBreakdown(s.categories, dec).some(x => x.categoryId === 'rent'), 'rent is not part of the category breakdown');
  assert.equal(C.fixedVsVariable(s.categories, dec).totalCents, 9508, 'fixed bills are not part of fixed vs. variable');

  // Budgets still track every category, including bill categories (the Categories page uses this list).
  s.categories.find(c => c.id === 'rent').budget = 100000;
  assert.equal(C.budgetStatuses(s.categories, s.expenses, '2026-12', TODAY).items[0].spentCents, 95000);
});

test('monthPace gives daily average and projected month total', () => {
  const s = makeState([{ amount: 310, date: '2026-12-10' }]);
  const pace = C.monthPace(s.expenses, '2026-12', TODAY);
  assert.equal(pace.isCurrent, true);
  assert.equal(pace.elapsedDays, 22);
  assert.equal(pace.totalDays, 31);
  assert.equal(pace.totalCents, 31000);
  assert.equal(Math.round(pace.avgPerDayCents), 1409);
  assert.equal(pace.projectedCents, Math.round((31000 / 22) * 31));
  const past = C.monthPace(s.expenses, '2026-11', TODAY);
  assert.equal(past.isCurrent, false);
  assert.equal(past.totalCents, 0);
  assert.equal(past.projectedCents, 0);
});

test('channelBreakdown describes where expenses were shared', () => {
  const s = makeState([
    { amount: 20, channel: 'online', merchant: 'Amazon', splitCount: 2 },
    { amount: 5, merchant: 'Bäckerei' },
    { amount: 23.57, channel: 'online', merchant: 'Zalando', splitCount: 4 },
    { amount: 10, channel: 'other', merchant: 'Flohmarkt' }
  ]);
  const ch = C.channelBreakdown(s.expenses);
  assert.equal(ch.totalCents, 1000 + 500 + 589 + 1000);
  const by = Object.fromEntries(ch.items.map(x => [x.channel, x]));
  assert.equal(by.online.cents, 1589);
  assert.equal(by.online.count, 2);
  assert.equal(by.store.cents, 500);
  assert.equal(by.other.cents, 1000);
  assert.equal(ch.items.length, 3);
});

test('catalog migration adds new standard categories once and keeps user data', () => {
  const old = {
    version: 1,
    categories: [
      { id: 'rent', name: 'My rent', color: '#2F6B52', budget: 90000, fixed: true },
      { id: 'groceries', name: 'Food', color: '#123456', budget: 42000, fixed: false },
      { id: 'other', name: 'Other', color: '#9A8F84', budget: 0, fixed: false },
      { id: 'custom_pets2', name: 'My pets', color: '#ABCDEF', budget: 1500, fixed: false }
    ],
    expenses: [{ id: 'exp_old00001', amount: 12.5, date: '2026-12-01', categoryId: 'groceries', merchant: 'REWE', paymentMethod: 'debit', note: '' }],
    recurring: [],
    receipts: [{ id: 'rcp_old12345', merchant: 'REWE', date: '2026-12-01', totalCents: 1250, categoryId: 'groceries', items: [] }],
    settings: { theme: 'dark' }
  };
  const clean = C.sanitizeState(old, TODAY);
  const byId = Object.fromEntries(clean.categories.map(c => [c.id, c]));
  assert.equal(byId.rent.name, 'My rent');
  assert.equal(byId.groceries.name, 'Food');
  assert.equal(byId.groceries.color, '#123456');
  assert.equal(byId.groceries.budget, 42000);
  assert.equal(byId.custom_pets2.budget, 1500);
  assert.ok(byId.toiletries && byId.cosmetics && byId.leisure && byId.sports && byId.education && byId.gifts);
  assert.ok(!byId.pets || byId.pets.sample !== true);
  assert.equal(clean.categories.length, 24, '4 existing + 20 missing defaults');
  assert.equal(clean.settings.theme, 'dark');
  assert.equal(clean.settings.categoriesVersion, 2);
  assert.equal(clean.receipts, undefined);
  assert.equal(clean.expenses[0].splitCount, undefined);

  // Deleting a default category after the upgrade must not bring it back.
  clean.categories = clean.categories.filter(c => c.id !== 'toiletries');
  const again = C.sanitizeState(clean, TODAY);
  assert.ok(!again.categories.some(c => c.id === 'toiletries'));
  assert.equal(again.categories.length, 23);
  assert.equal(again.settings.categoriesVersion, 2);
});

test('mergeStates keeps split and channel fields and drops legacy receipt lists', () => {
  const base = makeState([]);
  const local = makeState([{ amount: 20, merchant: 'Amazon', channel: 'online', splitCount: 4 }]);
  const remote = makeState([{ id: 'exp_remote001', amount: 9, merchant: 'Kino', categoryId: 'leisure' }]);
  remote.receipts = [{ id: 'rcp_x', merchant: 'X', date: '2026-12-01', totalCents: 100, categoryId: 'other', items: [] }];
  const merged = C.mergeStates(base, local, remote, TODAY);
  assert.equal(merged.expenses.length, 2);
  const online = merged.expenses.find(e => e.merchant === 'Amazon');
  assert.equal(online.channel, 'online');
  assert.equal(online.splitCount, 4);
  assert.equal(merged.receipts, undefined);
});

test('CSV export includes expense name, full amount, my share, split count and place type', () => {
  const s = makeState([
    { name: 'Banana milk', amount: 23.57, date: '2026-12-21', merchant: 'REWE Markt', categoryId: 'groceries', channel: 'online', splitCount: 4, note: 'Weekly; shop' },
    { amount: 5, date: '2026-12-22', merchant: 'Bäckerei', categoryId: 'eating', paymentMethod: 'cash', note: '' }
  ]);
  const csv = C.exportCSV(s);
  const lines = csv.split('\r\n');
  assert.equal(lines[0], 'Date;Expense name;Amount;My share;Split between;Category;Merchant;Where type;Payment method;Note;Recurring');
  assert.equal(lines[1], '21.12.2026;Banana milk;23,57;5,89;4;Groceries;REWE Markt;Online;Debit card;"Weekly; shop";No');
  assert.equal(lines[2], '22.12.2026;;5,00;5,00;1;Eating Out;Bäckerei;In store;Cash;;No');
});

test('CSV import still parses rows and detects duplicates', () => {
  const s = makeState([{ amount: 12.5, date: '2026-12-01', merchant: 'REWE' }, { amount: 8.9, date: '2026-12-19', merchant: 'Café Mint', categoryId: 'eating' }], {});
  const rows = [['Datum', 'Betrag', 'Empfänger', 'Verwendungszweck'], ['01.12.2026', '-12,50', 'REWE', 'Einkauf'], ['02.12.2026', '-8,90', 'Café Mint', 'Kaffee']];
  const parsed = C.parseCSVForImport(rows, { date: 0, amount: 1, merchant: 2, note: 3 }, { hasHeader: true, expenseSign: 'negative', categories: s.categories, historyExpenses: s.expenses, existingExpenses: s.expenses });
  assert.equal(parsed.counts.total, 2);
  assert.equal(parsed.counts.duplicate, 1);
  assert.equal(parsed.counts.ready, 1);
  const ready = parsed.rows.find(r => r.status === 'ready');
  assert.equal(ready.merchant, 'Café Mint');
  assert.equal(ready.amountCents, 890);
  assert.equal(ready.categoryId, 'eating');
  assert.equal(ready.categorySuggested, true);
});

test('recurring plans keep channel and split count on generated expenses', () => {
  const s = defaultish();
  const tpl = C.createRecurringTemplate({ amount: 60, categoryId: 'subscriptions', merchant: 'Familienabo', paymentMethod: 'paypal', note: '', frequency: 'monthly', startDate: '2026-10-15', channel: 'online', splitCount: 3 });
  s.recurring.push(tpl);
  const added = C.runRecurring(s, TODAY);
  assert.equal(added, 3);
  assert.equal(s.expenses.length, 3);
  s.expenses.forEach(e => {
    assert.equal(e.channel, 'online');
    assert.equal(e.splitCount, 3);
    assert.equal(C.expenseShareCents(e), 2000);
  });
  assert.equal(C.monthSpendCents(s.expenses, '2026-12', null), 2000);
  const clean = C.sanitizeState(s, TODAY);
  assert.equal(clean.recurring[0].channel, 'online');
  assert.equal(clean.recurring[0].splitCount, 3);
  assert.equal(clean.expenses[0].splitCount, 3);
});

function defaultish() {
  const s = C.defaultState();
  s.categories[0].budget = 0;
  return s;
}

test('sample data uses existing categories, channels and a split expense', () => {
  const payload = C.buildSampleData(TODAY);
  const catIds = new Set(C.DEFAULT_CATEGORIES.map(c => c.id));
  assert.ok(payload.expenses.length > 100);
  payload.expenses.forEach(e => assert.ok(catIds.has(e.categoryId), 'expense category ' + e.categoryId));
  payload.recurring.forEach(r => assert.ok(catIds.has(r.categoryId), 'recurring category ' + r.categoryId));
  Object.keys(payload.budgets).forEach(id => assert.ok(catIds.has(id), 'budget category ' + id));
  assert.ok(payload.expenses.some(e => e.channel === 'online'), 'has online expenses');
  const split = payload.expenses.filter(e => e.splitCount > 1);
  assert.equal(split.length, 1);
  assert.equal(split[0].splitCount, 2);
  assert.equal(split[0].merchant, 'Restaurant Aqua');
  const s = C.defaultState();
  s.expenses = payload.expenses;
  s.recurring = payload.recurring;
  Object.keys(payload.budgets).forEach(id => { const c = s.categories.find(x => x.id === id); if (c) c.budget = payload.budgets[id]; });
  const clean = C.sanitizeState(s, TODAY);
  assert.equal(clean.expenses.length, payload.expenses.length);
  assert.equal(clean.receipts, undefined);
});

test('backup round trip keeps split and channel and drops old receipts', () => {
  const s = makeState([{ amount: 40, merchant: 'Amazon', channel: 'online', splitCount: 2 }]);
  s.receipts = [{ id: 'rcp_old12345', merchant: 'REWE', date: '2026-12-01', totalCents: 1250, categoryId: 'groceries', items: [] }];
  const backup = JSON.parse(JSON.stringify(C.createBackup(s)));
  assert.equal(backup.data.receipts, undefined);
  const restored = C.validateBackup(backup);
  assert.equal(restored.expenses.length, 1);
  assert.equal(restored.expenses[0].channel, 'online');
  assert.equal(restored.expenses[0].splitCount, 2);
  assert.equal(C.expenseShareCents(restored.expenses[0]), 2000);
  assert.throws(() => C.validateBackup({ hello: 'world' }));
});

test('amount sort uses my share, not the full amount', () => {
  const s = makeState([
    { merchant: 'GroupGift', amount: 40, splitCount: 4 },
    { merchant: 'SoloBuy', amount: 15 }
  ]);
  assert.equal(C.sortExpenses(s.expenses, 'amount-desc')[0].merchant, 'SoloBuy');
  assert.equal(C.sortExpenses(s.expenses, 'amount-asc')[0].merchant, 'GroupGift');
});

test('expense names: kept, used as title, exported, imported and copied to recurring expenses', () => {
  const s = makeState([{ amount: 12.5, date: '2026-12-21', merchant: 'REWE', name: '  Banana milk  ', categoryId: 'groceries' }]);
  assert.equal(s.expenses[0].name, 'Banana milk');
  assert.equal(C.expenseName(s.expenses[0]), 'Banana milk');
  assert.equal(C.expenseTitle(s.expenses[0]), 'Banana milk');
  assert.equal(C.expenseTitle({ merchant: 'REWE' }), 'REWE', 'falls back to the store name');
  assert.equal(C.expenseTitle({}), '');

  const longName = makeState([{ amount: 3, merchant: 'Kiosk', name: 'x'.repeat(150) }]);
  assert.equal(longName.expenses[0].name.length, 100);
  const noName = makeState([{ amount: 3, merchant: 'Kiosk', name: '   ' }]);
  assert.equal(noName.expenses[0].name, undefined, 'an empty name is not stored');

  // CSV round trip: the Expense name column is detected and kept apart from the store column.
  const rows = C.parseCSV(C.exportCSV(s), ';');
  const mapping = C.autoDetectMapping(rows, true);
  assert.equal(mapping.name, 1);
  assert.equal(mapping.merchant, 6);
  assert.equal(mapping.date, 0);
  assert.equal(mapping.amount, 2);
  const back = C.parseCSVForImport(rows, mapping, { hasHeader: true, expenseSign: 'positive', categories: s.categories, historyExpenses: [], existingExpenses: [] });
  assert.equal(back.counts.ready, 1);
  assert.equal(back.rows[0].name, 'Banana milk');
  assert.equal(back.rows[0].merchant, 'REWE');
  assert.equal(back.rows[0].amountCents, 1250);
  // Re-importing the same file treats the row as a duplicate.
  const again = C.parseCSVForImport(rows, mapping, { hasHeader: true, expenseSign: 'positive', categories: s.categories, historyExpenses: [], existingExpenses: s.expenses });
  assert.equal(again.rows[0].status, 'duplicate');
  // A plain payee column called "Name" is still detected as the store, not as the expense name.
  const bankRows = [['Datum', 'Name', 'Betrag'], ['01.12.2026', 'REWE', '-12,50']];
  const bankMap = C.autoDetectMapping(bankRows, true);
  assert.equal(bankMap.merchant, 1);
  assert.equal(bankMap.name, -1);

  // Duplicate detection: unnamed bank rows match named expenses, and different named rows stay separate.
  const named = makeState([{ amount: 12.5, date: '2026-12-21', merchant: 'REWE', name: 'Banana milk' }]);
  const bankRows2 = [['Datum', 'Betrag', 'Empfänger'], ['21.12.2026', '-12,50', 'REWE']];
  const bankParsed = C.parseCSVForImport(bankRows2, { date: 0, amount: 1, merchant: 2 }, { hasHeader: true, expenseSign: 'negative', categories: named.categories, historyExpenses: [], existingExpenses: named.expenses });
  assert.equal(bankParsed.rows[0].status, 'duplicate', 'an unnamed bank row matches a named expense');
  const unnamed = makeState([{ amount: 12.5, date: '2026-12-21', merchant: 'REWE' }]);
  const namedRow = C.parseCSVForImport([['21.12.2026', '12,50', 'REWE', 'Banana milk']], { date: 0, amount: 1, merchant: 2, name: 3 }, { hasHeader: false, expenseSign: 'positive', categories: unnamed.categories, historyExpenses: [], existingExpenses: unnamed.expenses });
  assert.equal(namedRow.rows[0].status, 'duplicate', 'a named row matches an unnamed expense');
  const pairRows = [['Datum', 'Betrag', 'Empfänger', 'Expense name'], ['21.12.2026', '-12,50', 'REWE', 'Banana milk'], ['21.12.2026', '-12,50', 'REWE', 'Bread rolls'], ['21.12.2026', '-12,50', 'REWE', 'Banana milk']];
  const pairParsed = C.parseCSVForImport(pairRows, { date: 0, amount: 1, merchant: 2, name: 3 }, { hasHeader: true, expenseSign: 'negative', categories: named.categories, historyExpenses: [], existingExpenses: [] });
  assert.equal(pairParsed.rows.map(r => r.status).join(','), 'ready,ready,duplicate', 'different names at the same store and price are separate purchases');
  const numericHead = C.autoDetectMapping([['Datum', 'Expense'], ['01.12.2026', '-12,50']], true);
  assert.equal(numericHead.name, -1, 'a loose header such as Expense is not taken as the name column');
  // Recurring plans keep the name on generated expenses.
  const st = defaultish();
  const tpl = C.createRecurringTemplate({ amount: 50, name: 'Streaming plan', categoryId: 'subscriptions', merchant: 'Netflix', paymentMethod: 'paypal', note: '', frequency: 'monthly', startDate: '2026-11-15' });
  assert.equal(tpl.name, 'Streaming plan');
  st.recurring.push(tpl);
  C.runRecurring(st, TODAY);
  assert.equal(st.expenses.length, 2);
  st.expenses.forEach(e => assert.equal(e.name, 'Streaming plan'));

  // Sample data fills names for every entry.
  const sample = C.buildSampleData(TODAY);
  assert.ok(sample.expenses.length > 50);
  assert.equal(sample.expenses.filter(e => !e.name).length, 0);
  assert.ok(sample.expenses.some(e => e.name === 'Banana milk, bread & eggs'));
  assert.ok(sample.recurring.every(r => !!r.name));
  const healthBill = sample.expenses.find(e => e.categoryId === 'insurance' && e.date === TODAY.slice(0, 8) + '01');
  assert.ok(healthBill && healthBill.name === 'Health insurance', 'the sample Insurance bill is a health insurance');
});
