// Run: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../core.js');

test('parseAmount: accepted formats', () => {
  const ok = { '12': 1200, '12,5': 1250, '12,50': 1250, '0,99': 99, ',5': 50, '1.234,56': 123456,
    '1,234.56': 123456, '1234.5': 123450, '€ 7,00': 700, '1.000.000': 100000000, '12.3': 1230 };
  for (const [s, c] of Object.entries(ok)) assert.deepEqual(C.parseAmount(s), { ok: true, cents: c }, s);
});

test('parseAmount: rejected formats', () => {
  for (const s of ['', '0', '0,00', '-5', '−5', 'abc', '1,234', '12,345', '1.234', '12,3,4', '1.23.4', '12,555', '1e3', '2000000'])
    assert.equal(C.parseAmount(s).ok, false, s);
});
// Note: '1,234' is accepted? It has 3 decimals with comma -> "Massimo 2 decimali" -> rejected. Good.

test('formatEuro', () => {
  assert.equal(C.formatEuro(123456), '1.234,56 €');
  assert.equal(C.formatEuro(-5), '−0,05 €');
  assert.equal(C.formatEuro(1000, { sign: true }), '+10,00 €');
});

test('timestamps and Excel serials', () => {
  assert.equal(C.isValidTs('2026-02-29T10:00'), false);
  assert.equal(C.isValidTs('2028-02-29T10:00'), true);
  assert.equal(C.isValidTs('2026-12-17 10:00'), false);
  assert.equal(C.excelSerial('1900-03-01T00:00'), 61);
  assert.equal(C.excelSerial('2026-12-17T12:00'), 46373.5);
  // DST change day in Italy must not shift the serial
  assert.ok(Math.abs(C.excelSerial('2026-03-29T02:30') % 1 - 2.5 / 24) < 1e-9);
});

test('months', () => {
  assert.equal(C.shiftMonth('2026-01', -1), '2025-12');
  assert.equal(C.shiftMonth('2026-12', 1), '2027-01');
  assert.equal(C.shiftMonth('2026-05', -17), '2024-12');
  assert.equal(C.monthLabel('2026-12'), 'dicembre 2026');
});

const state = {
  categories: [{ name: 'Spesa', type: 'Uscita' }, { name: 'Stipendio', type: 'Entrata' }, { name: 'Rimborsi', type: 'Entrata' }],
  transactions: [
    { id: 'a', ts: '2026-12-01T09:00', cat: 'Stipendio', note: '', cents: 300000 },
    { id: 'b', ts: '2026-12-02T18:30', cat: 'Spesa', note: 'Esselunga', cents: 4550 },
    { id: 'c', ts: '2026-12-31T23:59', cat: 'Spesa', note: '', cents: 1000 },
    { id: 'd', ts: '2027-01-01T00:00', cat: 'Spesa', note: '', cents: 999 },
    { id: 'e', ts: '2026-12-05T10:00', cat: 'Vecchia', note: '', cents: 500 },
  ],
};

test('monthSummary: month boundaries and unknown category as Uscita', () => {
  const s = C.monthSummary(state, '2026-12');
  assert.equal(s.income, 300000);
  assert.equal(s.expense, 4550 + 1000 + 500);
  assert.equal(s.balance, 300000 - 6050);
  assert.equal(s.count, 4);
  assert.deepEqual(s.byCategory.map((c) => c.name), ['Stipendio', 'Spesa', 'Vecchia']);
});

test('toCsv', () => {
  const csv = C.toCsv({ categories: state.categories, transactions: [{ id: 'x', ts: '2026-12-02T18:30', cat: 'Spesa', note: 'pane "bio"; latte', cents: 4550 }] });
  assert.equal(csv, '\ufeffData;Categoria;Note;Valore\r\n02/12/2026 18:30;"Spesa";"pane ""bio""; latte";45,50\r\n');
});

test('validateBackup', () => {
  const good = { app: 'spese', version: 1, ...state };
  assert.equal(C.validateBackup(good).ok, true);
  assert.equal(C.validateBackup({ ...good, version: 2 }).ok, false);
  assert.equal(C.validateBackup({ ...good, transactions: [...state.transactions, state.transactions[0]] }).ok, false, 'dup id');
  assert.equal(C.validateBackup({ ...good, transactions: [{ id: 'z', ts: 'x', cat: 'a', cents: 1 }] }).ok, false);
  assert.equal(C.validateBackup({ ...good, transactions: [{ id: 'z', ts: '2026-01-01T00:00', cat: 'a', cents: 1.5 }] }).ok, false);
});

test('validateCategoryName', () => {
  assert.equal(C.validateCategoryName(' spesa ', state.categories, -1), 'Categoria già esistente');
  assert.equal(C.validateCategoryName('Spesa', state.categories, 0), null);
  assert.equal(C.validateCategoryName('  ', state.categories, -1), 'Nome vuoto');
});

test('parseAmount: formats coming from Wallet/Comandi', () => {
  for (const [s, c] of Object.entries({ '€12,50': 1250, '12,50 €': 1250, 'EUR 12,50': 1250, '12.5': 1250, '1\u202f234,00 €': 123400 }))
    assert.deepEqual(C.parseAmount(s), { ok: true, cents: c }, s);
});

test('recurring: firstDueMonth', () => {
  assert.equal(C.firstDueMonth(5, '2026-12-17T10:00'), '2027-01');
  assert.equal(C.firstDueMonth(17, '2026-12-17T10:00'), '2026-12');
  assert.equal(C.firstDueMonth(31, '2026-02-28T10:00'), '2026-02'); // clamped to the 28th = today
});

test('recurring: apply order and catch-up', () => {
  const st = { categories: C.DEFAULT_CATEGORIES, transactions: [],
    recurring: [{ id: 'r1', cat: 'Cointestato', cents: 65000, day: 31, from: '2026-01', note: 'Affitto' },
                { id: 'r2', cat: 'Stipendio', cents: 340000, day: 27, from: '2026-03', note: '' }] };
  const added = C.applyRecurring(st, '2026-03-30T08:00');
  assert.deepEqual(added.map((t) => t.id), ['rec-r1-2026-01', 'rec-r1-2026-02', 'rec-r2-2026-03']);
  assert.equal(added[1].ts, '2026-02-28T09:00');
  assert.deepEqual(st.recurring.map((r) => r.from), ['2026-03', '2026-04']);
  assert.equal(C.applyRecurring(st, '2026-03-30T08:00').length, 0, 'idempotent');
  const more = C.applyRecurring(st, '2026-04-01T08:00');
  assert.deepEqual(more.map((t) => t.ts), ['2026-03-31T09:00']);
  // a deleted occurrence is not re-added
  st.transactions = st.transactions.filter((t) => t.id !== 'rec-r1-2026-03');
  assert.equal(C.applyRecurring(st, '2026-04-02T08:00').length, 0);
});

test('validateBackup: recurring optional and validated', () => {
  const base = { app: 'spese', version: 1, categories: C.DEFAULT_CATEGORIES, transactions: [] };
  assert.deepEqual(C.validateBackup(base).state.recurring, []);
  assert.equal(C.validateBackup({ ...base, recurring: [{ id: 'a', cat: 'Spesa', cents: 100, day: 32, from: '2026-01' }] }).ok, false);
  assert.equal(C.validateBackup({ ...base, recurring: [{ id: 'a', cat: 'Spesa', cents: 100, day: 3, from: '2026-01' }] }).ok, true);
});
