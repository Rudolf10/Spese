// Pure logic (no DOM): parsing, validation, aggregation.
// Works in the browser (window.Core) and in Node (require) for tests.
(function (root) {
  'use strict';

  const MAX_CATEGORIES = 20; // the Excel template reads Categorie!A2:A21
  const MAX_CENTS = 100000000; // 1,000,000.00 EUR: anything above is almost surely a typo

  const DEFAULT_CATEGORIES = [
    ['Spesa', 'Uscita'], ['Svago', 'Uscita'], ['Benzina', 'Uscita'], ['Moto', 'Uscita'],
    ['Sport', 'Uscita'], ['Sanità', 'Uscita'], ['Viaggi', 'Uscita'], ['Regali', 'Uscita'],
    ['Cointestato', 'Uscita'], ['Ticket', 'Uscita'], ['Altro', 'Uscita'],
    ['Stipendio', 'Entrata'], ['Rimborsi', 'Entrata'], ['Altre entrate', 'Entrata'],
  ].map(([name, type]) => ({ name, type }));

  /**
   * Parse a user-typed amount into integer cents.
   * Accepts "12", "12,5", "12,50", "1.234,56", "1234.5", "€ 12,50".
   * Rejects ambiguous "1.234" (Italian thousands vs English decimals), negatives,
   * zero, more than 2 decimals. Returns {ok, cents} or {ok:false, error}.
   */
  function parseAmount(input) {
    if (input === null || input === undefined) return { ok: false, error: 'Importo mancante' };
    let s = String(input).replace(/EUR|[€\s\u00a0\u202f]/gi, '');
    if (s === '') return { ok: false, error: 'Importo mancante' };
    if (/^[-−]/.test(s)) return { ok: false, error: 'Inserisci l\'importo senza segno: entrata o uscita la decide la categoria' };
    if (!/^[0-9.,]+$/.test(s)) return { ok: false, error: 'Importo non valido' };
    const lastComma = s.lastIndexOf(','), lastDot = s.lastIndexOf('.');
    let intPart, decPart = '';
    if (lastComma >= 0 && lastDot >= 0) {
      const decSep = lastComma > lastDot ? ',' : '.';
      const thouSep = decSep === ',' ? '.' : ',';
      const [i, d, ...rest] = s.split(decSep);
      if (rest.length) return { ok: false, error: 'Importo non valido' };
      if (!new RegExp('^\\d{1,3}(\\' + thouSep + '\\d{3})*$').test(i)) {
        return { ok: false, error: 'Separatore delle migliaia non valido' };
      }
      intPart = i.split(thouSep).join(''); decPart = d;
    } else if (lastComma >= 0 || lastDot >= 0) {
      const sep = lastComma >= 0 ? ',' : '.';
      const parts = s.split(sep);
      if (parts.length > 2) {
        // "1.234.567" style: only thousands separators
        if (!new RegExp('^\\d{1,3}(\\' + sep + '\\d{3})+$').test(s)) return { ok: false, error: 'Importo non valido' };
        intPart = parts.join('');
      } else {
        if (sep === '.' && parts[1].length === 3) {
          return { ok: false, error: 'Ambiguo: per i decimali usa la virgola (es. 1234 o 12,34)' };
        }
        intPart = parts[0]; decPart = parts[1];
      }
    } else {
      intPart = s;
    }
    if (intPart === '') intPart = '0';
    if (!/^\d+$/.test(intPart) || !/^\d*$/.test(decPart)) return { ok: false, error: 'Importo non valido' };
    if (decPart.length > 2) return { ok: false, error: 'Massimo 2 decimali' };
    const cents = parseInt(intPart, 10) * 100 + parseInt((decPart + '00').slice(0, 2), 10);
    if (!Number.isSafeInteger(cents)) return { ok: false, error: 'Importo non valido' };
    if (cents <= 0) return { ok: false, error: 'L\'importo deve essere maggiore di zero' };
    if (cents > MAX_CENTS) return { ok: false, error: 'Importo troppo grande' };
    return { ok: true, cents };
  }

  function formatEuro(cents, opts) {
    const signed = opts && opts.sign;
    const abs = Math.abs(cents);
    const int = Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    const dec = String(abs % 100).padStart(2, '0');
    const sign = cents < 0 ? '−' : (signed && cents > 0 ? '+' : '');
    return `${sign}${int},${dec} €`;
  }

  const pad = (n) => String(n).padStart(2, '0');

  /** Local date -> "YYYY-MM-DDTHH:MM" (same format as <input type="datetime-local">). */
  function toLocalTs(d) {
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  const TS_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;
  function isValidTs(ts) {
    const m = TS_RE.exec(ts || '');
    if (!m) return false;
    const [y, mo, d, h, mi] = m.slice(1).map(Number);
    if (y < 1990 || y > 2200 || mo < 1 || mo > 12 || h > 23 || mi > 59) return false;
    const dt = new Date(Date.UTC(y, mo - 1, d));
    return dt.getUTCDate() === d && dt.getUTCMonth() === mo - 1;
  }

  /**
   * Excel serial date from a local-time stamp, computed from the components only,
   * so the phone's timezone/DST cannot shift the day.
   */
  function excelSerial(ts) {
    const m = TS_RE.exec(ts);
    if (!m) throw new Error('Data non valida: ' + ts);
    const [y, mo, d, h, mi] = m.slice(1).map(Number);
    return Date.UTC(y, mo - 1, d, h, mi) / 86400000 + 25569;
  }

  const monthKey = (ts) => ts.slice(0, 7); // "YYYY-MM"
  function shiftMonth(key, delta) {
    let [y, m] = key.split('-').map(Number);
    m += delta;
    y += Math.floor((m - 1) / 12);
    m = ((m - 1) % 12 + 12) % 12 + 1;
    return `${y}-${pad(m)}`;
  }
  const MONTHS = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
  function monthLabel(key) {
    const [y, m] = key.split('-').map(Number);
    return `${MONTHS[m - 1]} ${y}`;
  }

  const daysInMonth = (key) => { const [y, m] = key.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate(); };
  /** Timestamp of a recurring item in a month: its day (clamped to the month length) at 09:00. */
  const recurringTs = (r, key) => `${key}-${pad(Math.min(r.day, daysInMonth(key)))}T09:00`;
  /** First month a new recurring item is due: this month if its day is today or later, otherwise next month. */
  function firstDueMonth(day, nowTs) {
    const key = monthKey(nowTs);
    return Math.min(day, daysInMonth(key)) >= +nowTs.slice(8, 10) ? key : shiftMonth(key, 1);
  }
  /**
   * Adds every occurrence of every month up to the current one (future days of this month included,
   * so the month shows what is coming) and advances each item's
   * `from` month. Mutates state, returns the added transactions. Ids are deterministic
   * (rec-<id>-<YYYY-MM>), so running it twice never duplicates.
   */
  function applyRecurring(state, nowTs) {
    const added = [];
    const ids = new Set(state.transactions.map((t) => t.id));
    const cur = monthKey(nowTs);
    for (const r of state.recurring || []) {
      if (r.paused) continue;
      let k = r.from, guard = 0;
      while (k <= cur && (!r.until || k <= r.until) && guard++ < 240) {
        const ts = recurringTs(r, k); // whole current month included, even if the day is still ahead
        const id = `rec-${r.id}-${k}`;
        if (!ids.has(id)) {
          const t = { id, ts, cat: r.cat, note: r.note || '', cents: r.cents };
          state.transactions.push(t); added.push(t); ids.add(id);
        }
        k = shiftMonth(k, 1);
      }
      r.from = k;
    }
    return added;
  }

  /** Next occurrence of a recurring item as a timestamp, or null when paused or ended. */
  function nextDue(r) {
    if (r.paused || (r.until && r.from > r.until)) return null;
    return recurringTs(r, r.from);
  }

  // ---------- categories: colour and usage ----------
  const CAT_COLORS = ['#d64545', '#e8833a', '#d9b310', '#3f8fd2', '#8a63c9', '#2aa198', '#c2417f', '#6b8e23',
    '#b5651d', '#5f7fbf', '#9c6ade', '#e0a800', '#1f9d55', '#17a2b8', '#7a8b99', '#ff7f50', '#8b4513', '#4682b4', '#c71585', '#556b2f'];
  // A category keeps its colour when the list is reordered: the colour is stored on
  // the category (assigned once from the palette), the index is only a fallback.
  function catColor(categories, name) {
    const i = categories.findIndex((c) => c.name === name);
    if (i < 0) return '#9aa0a8';
    return categories[i].color || CAT_COLORS[i % CAT_COLORS.length];
  }
  /** Give every category without a colour one: its index colour, or the first unused one. Mutates. */
  function assignColors(categories) {
    categories.forEach((c, i) => {
      if (c.color) return;
      const used = new Set(categories.map((x) => x.color).filter(Boolean));
      const byIndex = CAT_COLORS[i % CAT_COLORS.length];
      c.color = !used.has(byIndex) ? byIndex : (CAT_COLORS.find((x) => !used.has(x)) || byIndex);
    });
    return categories;
  }
  /** Return a new array with the item at `from` moved to index `to` (clamped). */
  function moveItem(list, from, to) {
    const out = list.slice();
    if (from < 0 || from >= out.length) return out;
    const [x] = out.splice(from, 1);
    out.splice(Math.max(0, Math.min(to, out.length)), 0, x);
    return out;
  }
  /** Categories of a type in the user's own order. */
  function categoriesOfType(categories, type) {
    return categories.filter((c) => c.type === type);
  }
  /** Categories of a type, most used in the last 90 days first (ties keep the user's order). */
  function categoriesByUsage(state, type, nowTs) {
    const since = shiftDay(nowTs, -90), n = new Map();
    for (const t of state.transactions) if (t.ts >= since) n.set(t.cat, (n.get(t.cat) || 0) + 1);
    return state.categories.map((c, i) => ({ ...c, i, uses: n.get(c.name) || 0 }))
      .filter((c) => c.type === type).sort((a, b) => b.uses - a.uses || a.i - b.i);
  }
  function shiftDay(ts, days) {
    const [y, m, d] = ts.slice(0, 10).split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + days));
    return dt.toISOString().slice(0, 10) + ts.slice(10);
  }

  // ---------- search ----------
  const norm = (x) => String(x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  /** Filter by free text (note, category or amount like "12,50") and/or exact category. Newest first. */
  function searchTransactions(state, { q = '', cat = '' } = {}) {
    const words = norm(q).split(/\s+/).filter(Boolean);
    return sortedDesc(state.transactions.filter((t) => {
      if (cat && t.cat !== cat) return false;
      const hay = norm(`${t.note} ${t.cat} ${(t.cents / 100).toFixed(2).replace('.', ',')}`);
      return words.every((w) => hay.includes(w));
    }));
  }

  // ---------- category suggestion from the note ----------
  /** Most frequent category used before for the same note (exact, then same first word). null if none. */
  function suggestCategory(state, note, type) {
    const n = norm(note).trim(); if (!n) return null;
    const first = n.split(/\s+/)[0];
    const pick = (match) => {
      const cnt = new Map();
      for (const t of state.transactions) {
        if (typeOf(state.categories, t.cat) !== type || !state.categories.some((c) => c.name === t.cat)) continue;
        if (match(norm(t.note).trim())) cnt.set(t.cat, (cnt.get(t.cat) || 0) + 1);
      }
      let best = null, max = 0;
      for (const [c, k] of cnt) if (k > max) { best = c; max = k; }
      return best;
    };
    return pick((x) => x === n) || (first.length >= 3 ? pick((x) => x.split(/\s+/)[0] === first) : null);
  }

  // ---------- Revolut CSV import ----------
  /** RFC 4180 CSV parser; delimiter auto-detected between , and ; from the header line. */
  function parseCsv(text) {
    text = String(text).replace(/^\ufeff/, '');
    const head = text.slice(0, text.indexOf('\n') >>> 0);
    const delim = (head.match(/;/g) || []).length > (head.match(/,/g) || []).length ? ';' : ',';
    const rows = []; let row = [], f = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (q) {
        if (ch === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += ch;
      } else if (ch === '"') q = true;
      else if (ch === delim) { row.push(f); f = ''; }
      else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && text[i + 1] === '\n') i++;
        row.push(f); f = ''; if (row.some((x) => x !== '')) rows.push(row); row = [];
      } else f += ch;
    }
    row.push(f); if (row.some((x) => x !== '')) rows.push(row);
    return rows;
  }
  const REV_COLS = {
    type: ['type', 'tipo'], started: ['started date', 'data di inizio'], completed: ['completed date', 'data di completamento'],
    desc: ['description', 'descrizione'], amount: ['amount', 'importo'], fee: ['fee', 'commissione', 'commissioni', 'costo'],
    currency: ['currency', 'valuta'], state: ['state', 'stato'],
  };
  const SKIP_TYPES = ['topup', 'top-up', 'ricarica', 'exchange', 'cambio', 'cambio valuta'];
  function revNumber(x) {
    let v = String(x || '').trim().replace(/\s/g, '');
    if (/,\d{1,2}$/.test(v)) v = v.replace(/\./g, '').replace(',', '.'); else v = v.replace(/,/g, '');
    const n = Number(v); return Number.isFinite(n) ? n : NaN;
  }
  /**
   * Parse a Revolut account statement CSV into import candidates.
   * Negative amount = Uscita, positive = Entrata; fee added to expenses. Rows not completed,
   * not in EUR, top-ups/exchanges and duplicates of existing movements start unselected.
   */
  function parseRevolut(text, state) {
    const rows = parseCsv(text);
    if (rows.length < 2) return { ok: false, error: 'File vuoto o non leggibile' };
    const h = rows[0].map((x) => norm(x).trim());
    const col = {};
    for (const [k, names] of Object.entries(REV_COLS)) col[k] = h.findIndex((x) => names.includes(x));
    const missing = ['desc', 'amount'].filter((k) => col[k] < 0);
    if (missing.length || (col.started < 0 && col.completed < 0)) {
      return { ok: false, error: 'Colonne non riconosciute: ' + rows[0].join(', ') };
    }
    const have = new Set(state.transactions.map((t) => `${t.ts.slice(0, 10)}|${t.cents}|${norm(t.note).trim()}`));
    const ids = new Set(state.transactions.map((t) => t.id));
    const out = [];
    rows.slice(1).forEach((r, line) => {
      const get = (k) => (col[k] >= 0 ? (r[col[k]] || '').trim() : '');
      const dateRaw = get('completed') || get('started');
      const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(dateRaw) || /^(\d{2})\/(\d{2})\/(\d{4})[ ,]+(\d{2}):(\d{2})/.exec(dateRaw);
      const amount = revNumber(get('amount')), fee = Math.abs(revNumber(get('fee')) || 0);
      const item = { line: line + 2, raw: dateRaw, note: get('desc').slice(0, 120), include: true, reason: '' };
      if (!m || !Number.isFinite(amount) || amount === 0) { out.push({ ...item, invalid: true, include: false, reason: 'riga non leggibile' }); return; }
      const ts = m[0].includes('/') ? `${m[3]}-${m[2]}-${m[1]}T${m[4]}:${m[5]}` : `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}`;
      const type = amount < 0 ? 'Uscita' : 'Entrata';
      const cents = Math.round(Math.abs(amount) * 100) + (amount < 0 ? Math.round(fee * 100) : 0);
      const key = `${ts}|${amount}|${item.note}`;
      let h2 = 0; for (let i = 0; i < key.length; i++) h2 = (h2 * 31 + key.charCodeAt(i)) | 0;
      const id = 'rev-' + (h2 >>> 0).toString(36) + '-' + ts.replace(/\D/g, '');
      Object.assign(item, { id, ts, cents, type, cat: suggestCategory(state, item.note, type) || defaultCat(state, type) });
      const st = norm(get('state')), cur = get('currency').toUpperCase(), tp = norm(get('type'));
      if (!isValidTs(ts)) Object.assign(item, { invalid: true, include: false, reason: 'data non valida' });
      else if (st && !['completed', 'completato', 'completata'].includes(st)) Object.assign(item, { include: false, reason: 'non completata' });
      else if (cur && cur !== 'EUR') Object.assign(item, { include: false, reason: 'valuta ' + cur });
      else if (SKIP_TYPES.includes(tp)) Object.assign(item, { include: false, reason: 'ricarica/cambio' });
      else if (ids.has(id) || have.has(`${ts.slice(0, 10)}|${cents}|${norm(item.note).trim()}`)) Object.assign(item, { include: false, dup: true, reason: 'già presente' });
      out.push(item);
    });
    return { ok: true, rows: out };
  }
  function defaultCat(state, type) {
    const pref = type === 'Entrata' ? 'Altre entrate' : 'Altro';
    const c = state.categories.find((x) => x.name === pref) || state.categories.find((x) => x.type === type);
    return c ? c.name : pref;
  }

  /** Type of a category name; unknown categories count as Uscita (same rule as the Excel). */
  function typeOf(categories, name) {
    const c = categories.find((x) => x.name === name);
    return c ? c.type : 'Uscita';
  }

  /** Totals for one month: {income, expense, balance, count, byCategory: [{name,type,cents}]} in cents. */
  function monthSummary(state, key) {
    const by = new Map();
    let income = 0, expense = 0, count = 0;
    for (const t of state.transactions) {
      if (monthKey(t.ts) !== key) continue;
      count++;
      const type = typeOf(state.categories, t.cat);
      if (type === 'Entrata') income += t.cents; else expense += t.cents;
      by.set(t.cat, (by.get(t.cat) || 0) + t.cents);
    }
    const byCategory = [...by.entries()]
      .map(([name, cents]) => ({ name, type: typeOf(state.categories, name), cents }))
      .sort((a, b) => b.cents - a.cents);
    return { income, expense, balance: income - expense, count, byCategory };
  }

  function validateCategoryName(name, categories, ignoreIndex) {
    const n = (name || '').trim();
    if (!n) return 'Nome vuoto';
    if (n.length > 30) return 'Nome troppo lungo (max 30 caratteri)';
    if (categories.some((c, i) => i !== ignoreIndex && c.name.toLowerCase() === n.toLowerCase())) return 'Categoria già esistente';
    return null;
  }

  /**
   * One-off change asked by the user: track fuel spent and fuel refunded separately.
   * "Benzina" (expense) becomes "Benzina out" everywhere, and "Benzina in" (income) is added
   * right after it. Mutates state; returns {changed, full} (full = no room for a new category).
   */
  function splitFuelCategories(state, max) {
    const find = (n) => state.categories.findIndex((c) => c.name.toLowerCase() === n.toLowerCase());
    let changed = false, full = false;
    let out = find('Benzina out');
    const old = find('Benzina');
    if (out < 0 && old >= 0 && state.categories[old].type === 'Uscita') {
      state.categories[old].name = 'Benzina out';
      state.transactions.forEach((t) => { if (t.cat === 'Benzina') t.cat = 'Benzina out'; });
      state.recurring.forEach((r) => { if (r.cat === 'Benzina') r.cat = 'Benzina out'; });
      out = old; changed = true;
    }
    if (out < 0) {
      if (state.categories.length < max) { state.categories.push({ name: 'Benzina out', type: 'Uscita' }); out = state.categories.length - 1; changed = true; }
      else full = true;
    }
    if (find('Benzina in') < 0) {
      if (state.categories.length < max) {
        state.categories.splice(out >= 0 ? out + 1 : state.categories.length, 0, { name: 'Benzina in', type: 'Entrata' });
        changed = true;
      } else full = true;
    }
    return { changed, full };
  }

  /** Validate a parsed backup object. Returns {ok, state} or {ok:false, error}. */
  function validateBackup(obj) {
    if (!obj || typeof obj !== 'object') return { ok: false, error: 'File non valido' };
    if (obj.app !== 'spese' || obj.version !== 1) return { ok: false, error: 'Non è un backup di questa app' };
    if (!Array.isArray(obj.categories) || !Array.isArray(obj.transactions)) return { ok: false, error: 'Backup incompleto' };
    if (obj.categories.length === 0 || obj.categories.length > MAX_CATEGORIES) return { ok: false, error: 'Numero di categorie non valido' };
    for (const c of obj.categories) {
      if (!c || typeof c.name !== 'string' || !c.name.trim() || !['Uscita', 'Entrata'].includes(c.type)) {
        return { ok: false, error: 'Categoria non valida nel backup' };
      }
    }
    const ids = new Set();
    for (const t of obj.transactions) {
      if (!t || typeof t.id !== 'string' || ids.has(t.id) || !isValidTs(t.ts) || typeof t.cat !== 'string' ||
          !Number.isSafeInteger(t.cents) || t.cents <= 0 || (t.note != null && typeof t.note !== 'string')) {
        return { ok: false, error: 'Movimento non valido nel backup' };
      }
      ids.add(t.id);
    }
    const rec = obj.recurring == null ? [] : obj.recurring;
    if (!Array.isArray(rec)) return { ok: false, error: 'Ricorrenti non valide nel backup' };
    for (const r of rec) {
      if (!r || typeof r.id !== 'string' || typeof r.cat !== 'string' || !Number.isSafeInteger(r.cents) || r.cents <= 0 ||
          !Number.isInteger(r.day) || r.day < 1 || r.day > 31 || !/^\d{4}-\d{2}$/.test(r.from || '') ||
          (r.until && !/^\d{4}-\d{2}$/.test(r.until)) ||
          (r.note != null && typeof r.note !== 'string')) {
        return { ok: false, error: 'Spesa ricorrente non valida nel backup' };
      }
    }
    return {
      ok: true,
      state: {
        recurring: rec.map((r) => ({ id: r.id, cat: r.cat, cents: r.cents, day: r.day, from: r.from, note: r.note || '', paused: !!r.paused, until: r.until || '' })),
        categories: obj.categories.map((c) => ({ name: c.name.trim(), type: c.type,
          ...(typeof c.color === 'string' && /^#[0-9a-f]{6}$/i.test(c.color) ? { color: c.color } : {}) })),
        transactions: obj.transactions.map((t) => ({ id: t.id, ts: t.ts, cat: t.cat, note: t.note || '', cents: t.cents })),
      },
    };
  }

  /** CSV for pasting into the existing Numbers/Excel log: ; separator, decimal comma, dd/mm/yyyy hh:mm. */
  function toCsv(state) {
    const q = (v) => '"' + String(v).replace(/"/g, '""') + '"';
    const lines = ['Data;Categoria;Note;Valore'];
    for (const t of sortedDesc(state.transactions)) {
      const [d, time] = t.ts.split('T');
      const [y, m, dd] = d.split('-');
      const val = (t.cents / 100).toFixed(2).replace('.', ',');
      lines.push([`${dd}/${m}/${y} ${time}`, q(t.cat), q(t.note || ''), val].join(';'));
    }
    return '\ufeff' + lines.join('\r\n') + '\r\n';
  }

  const sortedDesc = (txs) => [...txs].sort((a, b) => (a.ts < b.ts ? 1 : a.ts > b.ts ? -1 : 0));

  const api = {
    MAX_CATEGORIES, DEFAULT_CATEGORIES, parseAmount, formatEuro, toLocalTs, isValidTs, excelSerial,
    monthKey, shiftMonth, monthLabel, typeOf, daysInMonth, firstDueMonth, applyRecurring, nextDue, catColor, assignColors, splitFuelCategories, moveItem, categoriesOfType, categoriesByUsage, searchTransactions,
    suggestCategory, parseCsv, parseRevolut, shiftDay, monthSummary, validateCategoryName, validateBackup, toCsv, sortedDesc,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Core = api;
})(typeof self !== 'undefined' ? self : this);
