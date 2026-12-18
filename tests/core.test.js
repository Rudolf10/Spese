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
  // March 31st is still ahead on the 30th, but the whole current month is registered
  assert.deepEqual(added.map((t) => t.id), ['rec-r1-2026-01', 'rec-r1-2026-02', 'rec-r1-2026-03', 'rec-r2-2026-03']);
  assert.equal(added[1].ts, '2026-02-28T09:00');
  assert.equal(added[2].ts, '2026-03-31T09:00');
  assert.deepEqual(st.recurring.map((r) => r.from), ['2026-04', '2026-04']);
  assert.equal(C.applyRecurring(st, '2026-03-30T08:00').length, 0, 'idempotent');
  const more = C.applyRecurring(st, '2026-04-01T08:00');
  assert.deepEqual(more.map((t) => t.ts), ['2026-04-30T09:00', '2026-04-27T09:00']);
  // a deleted occurrence is not re-added
  st.transactions = st.transactions.filter((t) => t.id !== 'rec-r1-2026-04');
  assert.equal(C.applyRecurring(st, '2026-04-02T08:00').length, 0);
});

test('validateBackup: recurring optional and validated', () => {
  const base = { app: 'spese', version: 1, categories: C.DEFAULT_CATEGORIES, transactions: [] };
  assert.deepEqual(C.validateBackup(base).state.recurring, []);
  assert.equal(C.validateBackup({ ...base, recurring: [{ id: 'a', cat: 'Spesa', cents: 100, day: 32, from: '2026-01' }] }).ok, false);
  assert.equal(C.validateBackup({ ...base, recurring: [{ id: 'a', cat: 'Spesa', cents: 100, day: 3, from: '2026-01' }] }).ok, true);
});

test('recurring: pause and until', () => {
  const st = { categories: C.DEFAULT_CATEGORIES, transactions: [],
    recurring: [{ id: 'a', cat: 'Spesa', cents: 100, day: 1, from: '2026-01', note: '', paused: true, until: '' },
                { id: 'b', cat: 'Spesa', cents: 100, day: 1, from: '2026-01', note: '', paused: false, until: '2026-02' }] };
  const added = C.applyRecurring(st, '2026-05-10T10:00');
  assert.deepEqual(added.map((t) => t.id), ['rec-b-2026-01', 'rec-b-2026-02']);
  assert.equal(C.nextDue(st.recurring[0]), null);
  assert.equal(C.nextDue(st.recurring[1]), null, 'ended');
});

test('categoriesByUsage and catColor', () => {
  const st = { categories: C.DEFAULT_CATEGORIES, transactions: [
    { id: '1', ts: '2026-12-01T10:00', cat: 'Benzina', note: '', cents: 1 }, { id: '2', ts: '2026-12-02T10:00', cat: 'Benzina', note: '', cents: 1 },
    { id: '3', ts: '2026-12-02T10:00', cat: 'Moto', note: '', cents: 1 }, { id: '4', ts: '2026-01-02T10:00', cat: 'Viaggi', note: '', cents: 1 }] };
  const order = C.categoriesByUsage(st, 'Uscita', '2026-12-17T10:00').map((c) => c.name);
  assert.deepEqual(order.slice(0, 4), ['Benzina', 'Moto', 'Spesa', 'Svago']); // Viaggi is older than 90 days
  assert.equal(C.catColor(st.categories, 'Spesa'), '#d64545');
  assert.equal(C.shiftDay('2026-03-01T10:00', -1), '2026-02-28T10:00');
});

test('searchTransactions', () => {
  const st = { categories: C.DEFAULT_CATEGORIES, transactions: [
    { id: '1', ts: '2026-12-01T10:00', cat: 'Spesa', note: 'Esselunga Città', cents: 1250 },
    { id: '2', ts: '2026-12-02T10:00', cat: 'Svago', note: 'Cinema', cents: 900 }] };
  assert.deepEqual(C.searchTransactions(st, { q: 'citta' }).map((t) => t.id), ['1']);
  assert.deepEqual(C.searchTransactions(st, { q: '12,50' }).map((t) => t.id), ['1']);
  assert.deepEqual(C.searchTransactions(st, { cat: 'Svago' }).map((t) => t.id), ['2']);
  assert.equal(C.searchTransactions(st, {}).length, 2);
});

test('suggestCategory', () => {
  const st = { categories: C.DEFAULT_CATEGORIES, transactions: [
    { id: '1', ts: '2026-12-01T10:00', cat: 'Spesa', note: 'Esselunga', cents: 1 },
    { id: '2', ts: '2026-12-02T10:00', cat: 'Spesa', note: 'Esselunga Viale', cents: 1 },
    { id: '3', ts: '2026-12-03T10:00', cat: 'Svago', note: 'Esselunga', cents: 1 },
    { id: '4', ts: '2026-12-04T10:00', cat: 'Spesa', note: 'esselunga', cents: 1 }] };
  assert.equal(C.suggestCategory(st, 'ESSELUNGA', 'Uscita'), 'Spesa');
  assert.equal(C.suggestCategory(st, 'Esselunga Corso Como', 'Uscita'), 'Spesa');
  assert.equal(C.suggestCategory(st, 'Conad', 'Uscita'), null);
});

test('parseRevolut: English export', () => {
  const st = { categories: C.DEFAULT_CATEGORIES, transactions: [{ id: 'x', ts: '2026-12-02T08:00', cat: 'Spesa', note: 'Esselunga', cents: 1250 }] };
  const csv = 'Type,Product,Started Date,Completed Date,Description,Amount,Fee,Currency,State,Balance\n' +
    'CARD_PAYMENT,Current,2026-12-01 12:00:00,2026-12-02 08:15:30,Esselunga,-12.50,0.00,EUR,COMPLETED,100.00\n' +
    'CARD_PAYMENT,Current,2026-12-03 19:00:00,2026-12-03 19:00:05,"Bar, Centrale",-3.20,0.10,EUR,COMPLETED,96.70\n' +
    'TOPUP,Current,2026-12-04 10:00:00,2026-12-04 10:00:01,Top-up by *1234,200.00,0.00,EUR,COMPLETED,296.70\n' +
    'TRANSFER,Current,2026-12-05 10:00:00,2026-12-05 10:00:01,Payment from Mario,50.00,0.00,EUR,COMPLETED,346.70\n' +
    'CARD_PAYMENT,Current,2026-12-06 10:00:00,,Amazon,-9.99,0.00,EUR,PENDING,336.71\n' +
    'CARD_PAYMENT,Current,2026-12-07 10:00:00,2026-12-07 10:00:00,Shop UK,-5.00,0.00,GBP,COMPLETED,331.71\n';
  const r = C.parseRevolut(csv, st);
  assert.equal(r.ok, true);
  const by = Object.fromEntries(r.rows.map((x) => [x.note, x]));
  assert.equal(by['Esselunga'].dup, true); assert.equal(by['Esselunga'].include, false);
  assert.equal(by['Esselunga'].cat, 'Spesa');
  assert.equal(by['Bar, Centrale'].cents, 330); assert.equal(by['Bar, Centrale'].include, true);
  assert.equal(by['Bar, Centrale'].ts, '2026-12-03T19:00');
  assert.equal(by['Top-up by *1234'].include, false);
  assert.equal(by['Payment from Mario'].type, 'Entrata'); assert.equal(by['Payment from Mario'].cat, 'Altre entrate');
  assert.equal(by['Amazon'].include, false); assert.equal(by['Amazon'].reason, 'non completata');
  assert.equal(by['Shop UK'].reason, 'valuta GBP');
  const again = C.parseRevolut(csv, st);
  assert.deepEqual(again.rows.map((x) => x.id), r.rows.map((x) => x.id), 'stable ids');
});

test('parseRevolut: Italian headers, semicolons, decimal comma; bad header', () => {
  const st = { categories: C.DEFAULT_CATEGORIES, transactions: [] };
  const csv = 'Tipo;Prodotto;Data di inizio;Data di completamento;Descrizione;Importo;Commissione;Valuta;Stato;Saldo\n' +
    'Pagamento con carta;Attuale;2026-12-01 12:00:00;2026-12-01 12:00:05;Conad;-1.234,50;0,00;EUR;COMPLETATO;10,00\n';
  const r = C.parseRevolut(csv, st);
  assert.equal(r.rows[0].cents, 123450); assert.equal(r.rows[0].include, true);
  assert.equal(C.parseRevolut('a,b\n1,2\n', st).ok, false);
});

test('category colours are stable when reordering; moveItem', () => {
  const cats = C.DEFAULT_CATEGORIES.map((c) => ({ ...c }));
  C.assignColors(cats);
  const spesa = C.catColor(cats, 'Spesa');
  assert.equal(spesa, '#d64545');
  const moved = C.moveItem(cats, 0, 3);
  assert.equal(moved[3].name, 'Spesa'); assert.equal(cats[0].name, 'Spesa', 'input not mutated');
  assert.equal(C.catColor(moved, 'Spesa'), spesa, 'colour follows the category');
  assert.deepEqual(C.moveItem([1, 2, 3], 2, 0), [3, 1, 2]);
  assert.deepEqual(C.moveItem([1, 2, 3], 5, 0), [1, 2, 3]);
  cats.push({ name: 'Nuova', type: 'Uscita' }); C.assignColors(cats);
  assert.equal(cats.filter((c) => c.color === cats[cats.length - 1].color).length, 1, 'new category gets an unused colour');
  const v = C.validateBackup({ app: 'spese', version: 1, transactions: [], recurring: [],
    categories: [{ name: 'A', type: 'Uscita', color: '#123abc' }, { name: 'B', type: 'Entrata', color: 'red;x' }] });
  assert.equal(v.ok, true); assert.equal(v.state.categories[0].color, '#123abc'); assert.equal(v.state.categories[1].color, undefined);
});

test('splitFuelCategories', () => {
  const st = { categories: C.DEFAULT_CATEGORIES.map((c) => ({ ...c })),
    transactions: [{ id: '1', ts: '2026-12-01T10:00', cat: 'Benzina', note: '', cents: 5000 }],
    recurring: [{ id: 'r', cat: 'Benzina', cents: 100, day: 1, from: '2026-01', note: '', paused: false, until: '' }] };
  const i = st.categories.findIndex((c) => c.name === 'Benzina');
  const r = C.splitFuelCategories(st, 20);
  assert.deepEqual(r, { changed: true, full: false });
  assert.equal(st.categories[i].name, 'Benzina out'); assert.equal(st.categories[i].type, 'Uscita');
  assert.deepEqual(st.categories[i + 1], { name: 'Benzina in', type: 'Entrata' });
  assert.equal(st.transactions[0].cat, 'Benzina out'); assert.equal(st.recurring[0].cat, 'Benzina out');
  assert.equal(C.splitFuelCategories(st, 20).changed, false, 'idempotent');
  const full = { categories: Array.from({ length: 20 }, (_, k) => ({ name: 'C' + k, type: 'Uscita' })), transactions: [], recurring: [] };
  assert.equal(C.splitFuelCategories(full, 20).full, true);
  assert.equal(full.categories.length, 20);
});
