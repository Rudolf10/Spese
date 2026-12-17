// Usage: node tests/export_sample.js <out.xlsx> <out.json>
// Builds a workbook from deterministic sample data, for verify_export.py.
const fs = require('fs');
global.self = global;
require('../template.js');
const C = require('../core.js');
const X = require('../xlsx-export.js');

const cats = C.DEFAULT_CATEGORIES.map((c) => ({ ...c }));
cats.push({ name: 'Casa & "Bollette" <test>', type: 'Uscita' });
const tx = [];
let seed = 7; const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const outs = cats.filter((c) => c.type === 'Uscita');
for (let i = 0; i < 400; i++) {
  const day = new Date(Date.UTC(2025, 11, 1) + Math.floor(rnd() * 381) * 864e5); // 2025-12-01 .. 2026-12-16
  const ts = `${day.toISOString().slice(0, 10)}T${String(Math.floor(rnd() * 24)).padStart(2, '0')}:${String(Math.floor(rnd() * 60)).padStart(2, '0')}`;
  tx.push({ id: 'o' + i, ts, cat: outs[Math.floor(rnd() * outs.length)].name, note: i % 50 === 0 ? 'àèì € & <x> "q"\u0007' : '', cents: 100 + Math.floor(rnd() * 15000) });
}
for (let m = 0; m < 13; m++) {
  const d = new Date(Date.UTC(2025, 11 + m, 27));
  tx.push({ id: 's' + m, ts: d.toISOString().slice(0, 10) + 'T09:00', cat: 'Stipendio', note: '', cents: 340000 });
}
tx.push({ id: 'edge1', ts: '2026-12-01T00:00', cat: 'Rimborsi', note: 'mezzanotte primo giorno', cents: 1234 });
tx.push({ id: 'edge2', ts: '2026-11-30T23:59', cat: 'Spesa', note: 'ultimo minuto mese prima', cents: 999 });
tx.push({ id: 'edge3', ts: '2026-12-10T12:00', cat: 'Categoria cancellata', note: 'non in elenco', cents: 2500 });
const state = { categories: cats, transactions: tx };
fs.writeFileSync(process.argv[2], X.buildWorkbook(self.XLSX_TEMPLATE, state));
const months = {};
for (let i = 0; i < 12; i++) { const k = C.shiftMonth('2026-12', -i); months[k] = C.monthSummary(state, k); }
fs.writeFileSync(process.argv[3], JSON.stringify({ state, months }));
console.log('written', tx.length, 'transactions');
