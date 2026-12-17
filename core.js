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
   * Adds every occurrence that is due up to nowTs (inclusive, by day) and advances each item's
   * `from` month. Mutates state, returns the added transactions. Ids are deterministic
   * (rec-<id>-<YYYY-MM>), so running it twice never duplicates.
   */
  function applyRecurring(state, nowTs) {
    const added = [];
    const ids = new Set(state.transactions.map((t) => t.id));
    const cur = monthKey(nowTs), today = nowTs.slice(0, 10);
    for (const r of state.recurring || []) {
      let k = r.from, guard = 0;
      while (k <= cur && guard++ < 240) {
        const ts = recurringTs(r, k);
        if (ts.slice(0, 10) > today) break;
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
          (r.note != null && typeof r.note !== 'string')) {
        return { ok: false, error: 'Spesa ricorrente non valida nel backup' };
      }
    }
    return {
      ok: true,
      state: {
        recurring: rec.map((r) => ({ id: r.id, cat: r.cat, cents: r.cents, day: r.day, from: r.from, note: r.note || '' })),
        categories: obj.categories.map((c) => ({ name: c.name.trim(), type: c.type })),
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
    monthKey, shiftMonth, monthLabel, typeOf, daysInMonth, firstDueMonth, applyRecurring, monthSummary, validateCategoryName, validateBackup, toCsv, sortedDesc,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Core = api;
})(typeof self !== 'undefined' ? self : this);
