// UI layer. Data lives only on this device (localStorage); nothing is sent anywhere.
(function () {
  'use strict';
  const C = self.Core;
  const STORE_KEY = 'spese.v1';
  const META_KEY = 'spese.meta.v1';
  const BACKUP_REMINDER_DAYS = 30;

  const $ = (sel, el = document) => el.querySelector(sel);
  const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ---------- storage ----------
  function load() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (raw) {
        const v = C.validateBackup(Object.assign({ app: 'spese', version: 1 }, JSON.parse(raw)));
        if (v.ok) return v.state;
        console.error('Stored data invalid:', v.error);
        alert('Dati salvati non leggibili: ' + v.error + '. Ripristina un backup da Altro.');
      }
    } catch (e) { console.error(e); }
    return { categories: C.DEFAULT_CATEGORIES.map((c) => ({ ...c })), transactions: [] };
  }
  function persist() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({ categories: state.categories, transactions: state.transactions }));
      return true;
    } catch (e) {
      alert('Salvataggio non riuscito (memoria piena?). Esporta un backup subito.');
      return false;
    }
  }
  const meta = (() => { try { return JSON.parse(localStorage.getItem(META_KEY)) || {}; } catch { return {}; } })();
  const saveMeta = () => localStorage.setItem(META_KEY, JSON.stringify(meta));

  let state = load();
  // Ask the browser not to evict our storage (best effort; iOS home-screen apps are already exempt from the 7-day purge).
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

  // ---------- ui state ----------
  let curType = 'Uscita';
  let curCat = null;
  let editingId = null;
  let viewMonth = C.monthKey(C.toLocalTs(new Date()));

  function toast(msg) {
    const t = $('#toast'); t.textContent = msg; t.hidden = false;
    clearTimeout(toast._h); toast._h = setTimeout(() => { t.hidden = true; }, 2200);
  }
  const newId = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));

  // ---------- navigation ----------
  const TITLES = { add: 'Nuovo movimento', list: 'Movimenti', sum: 'Riepilogo', more: 'Altro' };
  function show(view) {
    $$('.view').forEach((v) => v.classList.toggle('active', v.id === 'view-' + view));
    $$('.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.view === view));
    $('#title').textContent = view === 'add' && editingId ? 'Modifica movimento' : TITLES[view];
    render(view);
    window.scrollTo(0, 0);
  }
  $$('.tabs button').forEach((b) => b.addEventListener('click', () => show(b.dataset.view)));
  $$('.monthnav button').forEach((b) => b.addEventListener('click', () => {
    viewMonth = C.shiftMonth(viewMonth, +b.dataset.m);
    render(document.querySelector('.view.active').id.replace('view-', ''));
  }));

  function render(view) {
    $$('.mlabel').forEach((s) => { s.textContent = C.monthLabel(viewMonth); });
    if (view === 'add') renderAdd();
    if (view === 'list') renderList();
    if (view === 'sum') renderSummary();
    if (view === 'more') renderMore();
  }

  // ---------- add / edit ----------
  const amountEl = $('#amount'), tsEl = $('#ts'), noteEl = $('#note');

  function setType(type) {
    curType = type;
    $$('.seg button').forEach((b) => b.classList.toggle('on', b.dataset.type === type));
    document.body.classList.toggle('income', type === 'Entrata');
    if (curCat && C.typeOf(state.categories, curCat) !== type) curCat = null;
    renderChips(); validateForm();
  }
  $$('.seg button').forEach((b) => b.addEventListener('click', () => setType(b.dataset.type)));

  function renderChips() {
    const cats = state.categories.filter((c) => c.type === curType);
    // keep a category that no longer exists visible while editing an old movement
    if (curCat && !state.categories.some((c) => c.name === curCat)) cats.push({ name: curCat, type: curType });
    $('#chips').innerHTML = cats.map((c) =>
      `<button type="button" class="chip${c.name === curCat ? ' on' : ''}" data-cat="${esc(c.name)}">${esc(c.name)}</button>`).join('');
  }
  $('#chips').addEventListener('click', (e) => {
    const b = e.target.closest('.chip'); if (!b) return;
    curCat = b.dataset.cat; renderChips(); validateForm();
  });

  function validateForm() {
    const v = amountEl.value.trim() ? C.parseAmount(amountEl.value) : { ok: false, error: '' };
    const err = $('#amount-err');
    err.hidden = v.ok || !v.error; err.textContent = v.error || '';
    const tsOk = C.isValidTs(tsEl.value);
    $('#save').disabled = !(v.ok && curCat && tsOk);
    return v;
  }
  amountEl.addEventListener('input', validateForm);
  tsEl.addEventListener('input', validateForm);
  $('#now').addEventListener('click', () => { tsEl.value = C.toLocalTs(new Date()); validateForm(); });

  function resetForm() {
    editingId = null; curCat = null;
    amountEl.value = ''; noteEl.value = ''; tsEl.value = C.toLocalTs(new Date());
    $('#edit-actions').hidden = true; $('#save').textContent = 'Salva';
    $('#title').textContent = TITLES.add;
    setType(curType);
  }

  function startEdit(id) {
    const t = state.transactions.find((x) => x.id === id); if (!t) return;
    editingId = id; curCat = t.cat;
    amountEl.value = (t.cents / 100).toFixed(2).replace('.', ',');
    noteEl.value = t.note || ''; tsEl.value = t.ts;
    curType = C.typeOf(state.categories, t.cat);
    $('#edit-actions').hidden = false; $('#save').textContent = 'Salva modifiche';
    show('add'); setType(curType);
  }

  $('#save').addEventListener('click', () => {
    const v = validateForm(); if ($('#save').disabled) return;
    const rec = { ts: tsEl.value, cat: curCat, note: noteEl.value.trim().slice(0, 120), cents: v.cents };
    if (editingId) {
      Object.assign(state.transactions.find((x) => x.id === editingId), rec);
      if (!persist()) return;
      toast('Modificato'); resetForm(); show('list');
      return;
    }
    // Duplicate guard: same amount and category within 2 minutes (double tap, repeated entry).
    const dup = state.transactions.find((x) => x.cat === rec.cat && x.cents === rec.cents &&
      Math.abs(C.excelSerial(x.ts) - C.excelSerial(rec.ts)) * 1440 <= 2);
    if (dup && !confirm(`Hai già registrato ${C.formatEuro(rec.cents)} in ${rec.cat} alle ${dup.ts.slice(11)}. Salvare di nuovo?`)) return;
    state.transactions.push({ id: newId(), ...rec });
    if (!persist()) { state.transactions.pop(); return; }
    toast(`${rec.cat}: ${C.formatEuro(rec.cents)} salvato`);
    const keepType = curType; resetForm(); setType(keepType); renderRecent();
  });
  $('#cancel-edit').addEventListener('click', () => { resetForm(); show('list'); });
  $('#delete').addEventListener('click', () => {
    if (!editingId || !confirm('Eliminare questo movimento?')) return;
    state.transactions = state.transactions.filter((x) => x.id !== editingId);
    persist(); toast('Eliminato'); resetForm(); show('list');
  });

  function txRow(t) {
    const inc = C.typeOf(state.categories, t.cat) === 'Entrata';
    const [d, time] = t.ts.split('T');
    return `<li data-id="${esc(t.id)}"><div><b>${esc(t.cat)}</b><small>${esc(t.note || '')}</small></div>
      <div class="amt ${inc ? 'pos' : 'neg'}">${C.formatEuro(inc ? t.cents : -t.cents)}<small>${d.slice(8)}/${d.slice(5, 7)} ${time}</small></div></li>`;
  }
  function renderRecent() {
    const last = C.sortedDesc(state.transactions).slice(0, 5);
    $('#recent').innerHTML = last.length ? '<li class="head">Ultimi inseriti</li>' + last.map(txRow).join('') : '';
  }
  function renderAdd() { if (!tsEl.value) tsEl.value = C.toLocalTs(new Date()); renderChips(); renderRecent(); validateForm(); }
  ['#recent', '#list'].forEach((s) => $(s).addEventListener('click', (e) => {
    const li = e.target.closest('li[data-id]'); if (li) startEdit(li.dataset.id);
  }));

  // ---------- list ----------
  function renderList() {
    const s = C.monthSummary(state, viewMonth);
    $('#list-totals').innerHTML = `<span class="pos">${C.formatEuro(s.income, { sign: true })}</span>
      <span class="neg">${C.formatEuro(-s.expense)}</span><span>Saldo <b>${C.formatEuro(s.balance)}</b></span>`;
    const txs = C.sortedDesc(state.transactions.filter((t) => C.monthKey(t.ts) === viewMonth));
    if (!txs.length) { $('#list').innerHTML = '<p class="empty">Nessun movimento in questo mese.</p>'; return; }
    let html = '', day = '';
    for (const t of txs) {
      const d = t.ts.slice(0, 10);
      if (d !== day) {
        if (day) html += '</ul>';
        day = d;
        const label = new Date(d + 'T12:00').toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' });
        html += `<h3>${esc(label)}</h3><ul class="list">`;
      }
      html += txRow(t);
    }
    $('#list').innerHTML = html + '</ul>';
  }

  // ---------- summary ----------
  function renderSummary() {
    const s = C.monthSummary(state, viewMonth);
    const rate = s.income > 0 ? Math.round((s.balance / s.income) * 100) + '%' : '–';
    $('#sum-kpi').innerHTML = `
      <div class="kpi"><small>Entrate</small><b class="pos">${C.formatEuro(s.income)}</b></div>
      <div class="kpi"><small>Uscite</small><b class="neg">${C.formatEuro(s.expense)}</b></div>
      <div class="kpi"><small>Saldo</small><b class="${s.balance < 0 ? 'neg' : ''}">${C.formatEuro(s.balance)}</b></div>
      <div class="kpi"><small>Risparmio</small><b>${rate}</b></div>`;
    const out = s.byCategory.filter((c) => c.type === 'Uscita');
    const max = Math.max(1, ...out.map((c) => c.cents));
    $('#sum-cats').innerHTML = out.length ? out.map((c) => `
      <div class="bar"><div class="bl"><span>${esc(c.name)}</span><span>${C.formatEuro(c.cents)} · ${s.expense ? Math.round(c.cents / s.expense * 100) : 0}%</span></div>
      <div class="track"><div data-w="${(c.cents / max * 100).toFixed(1)}"></div></div></div>`).join('')
      : '<p class="empty">Nessuna uscita in questo mese.</p>';
    // CSP forbids inline style attributes; setting widths through CSSOM is allowed.
    $$('#sum-cats .track div').forEach((d) => { d.style.width = d.dataset.w + '%'; });
    let rows = '<tr><th>Mese</th><th>Entrate</th><th>Uscite</th><th>Saldo</th></tr>';
    for (let i = 5; i >= 0; i--) {
      const k = C.shiftMonth(viewMonth, -i), m = C.monthSummary(state, k);
      rows += `<tr><td>${C.monthLabel(k).slice(0, 3)} ${k.slice(2, 4)}</td><td class="pos">${C.formatEuro(m.income)}</td>
        <td class="neg">${C.formatEuro(m.expense)}</td><td class="${m.balance < 0 ? 'neg' : ''}">${C.formatEuro(m.balance)}</td></tr>`;
    }
    $('#sum-trend').innerHTML = rows;
  }

  // ---------- more: export / backup / categories ----------
  const stamp = () => C.toLocalTs(new Date()).slice(0, 10);

  async function deliver(blob, filename) {
    const file = new File([blob], filename, { type: blob.type });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file] }); return true; } catch (e) {
        if (e.name === 'AbortError') return false; // user closed the share sheet
        console.warn('share failed, falling back to download', e);
      }
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    return true;
  }
  function markExported() { meta.lastExport = new Date().toISOString(); saveMeta(); renderMore(); }

  $('#exp-xlsx').addEventListener('click', async () => {
    try {
      const bytes = self.XlsxExport.buildWorkbook(self.XLSX_TEMPLATE, state);
      const blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      if (await deliver(blob, `Expense Tracker ${stamp()}.xlsx`)) markExported();
    } catch (e) { alert('Esportazione non riuscita: ' + e.message); }
  });
  $('#exp-csv').addEventListener('click', async () => {
    const blob = new Blob([C.toCsv(state)], { type: 'text/csv;charset=utf-8' });
    await deliver(blob, `Movimenti ${stamp()}.csv`);
  });
  $('#exp-json').addEventListener('click', async () => {
    const data = { app: 'spese', version: 1, exportedAt: new Date().toISOString(), categories: state.categories, transactions: state.transactions };
    const blob = new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' });
    if (await deliver(blob, `Backup spese ${stamp()}.json`)) markExported();
  });
  $('#imp-json').addEventListener('change', async (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    let obj; try { obj = JSON.parse(await f.text()); } catch { alert('Il file non è un JSON valido.'); return; }
    const v = C.validateBackup(obj);
    if (!v.ok) { alert(v.error); return; }
    if (!confirm(`Il backup contiene ${v.state.transactions.length} movimenti e sostituirà i ${state.transactions.length} attuali. Procedere?`)) return;
    state = v.state; persist(); toast('Backup ripristinato'); renderMore();
  });

  function renderMore() {
    const days = meta.lastExport ? Math.floor((Date.now() - Date.parse(meta.lastExport)) / 864e5) : null;
    const w = $('#backup-warn');
    w.hidden = !(state.transactions.length && (days === null || days >= BACKUP_REMINDER_DAYS));
    w.textContent = days === null ? 'Non hai ancora fatto un backup o un export: i dati sono solo su questo telefono.'
      : `Ultimo backup ${days} giorni fa: esportane uno nuovo.`;
    $('#stats').textContent = `${state.transactions.length} movimenti salvati su questo dispositivo` +
      (meta.lastExport ? ` · ultimo export ${new Date(meta.lastExport).toLocaleDateString('it-IT')}` : '');
    const used = new Map();
    state.transactions.forEach((t) => used.set(t.cat, (used.get(t.cat) || 0) + 1));
    $('#cat-list').innerHTML = state.categories.map((c, i) => `
      <li><div><b>${esc(c.name)}</b><small>${c.type} · ${used.get(c.name) || 0} movimenti</small></div>
      <div class="catbtns"><button type="button" data-ren="${i}" class="ghost sm">Rinomina</button>
      <button type="button" data-del="${i}" class="ghost sm">✕</button></div></li>`).join('');
    $('#cat-add').disabled = state.categories.length >= C.MAX_CATEGORIES;
  }

  $('#cat-list').addEventListener('click', (e) => {
    const ren = e.target.closest('[data-ren]'), del = e.target.closest('[data-del]');
    if (ren) {
      const i = +ren.dataset.ren, old = state.categories[i].name;
      const name = prompt('Nuovo nome per ' + old, old); if (name === null) return;
      const err = C.validateCategoryName(name, state.categories, i); if (err) { alert(err); return; }
      const n = name.trim();
      state.categories[i].name = n;
      state.transactions.forEach((t) => { if (t.cat === old) t.cat = n; }); // rename everywhere
      persist(); renderMore();
    }
    if (del) {
      const i = +del.dataset.del, c = state.categories[i];
      const n = state.transactions.filter((t) => t.cat === c.name).length;
      if (n) { alert(`${c.name} è usata da ${n} movimenti: rinominala o sposta prima i movimenti.`); return; }
      if (state.categories.filter((x) => x.type === c.type).length === 1) { alert('Serve almeno una categoria per tipo.'); return; }
      if (!confirm(`Eliminare la categoria ${c.name}?`)) return;
      state.categories.splice(i, 1); persist(); renderMore();
    }
  });
  $('#cat-add').addEventListener('click', () => {
    const name = $('#cat-new').value;
    const err = C.validateCategoryName(name, state.categories, -1); if (err) { alert(err); return; }
    if (state.categories.length >= C.MAX_CATEGORIES) { alert(`Massimo ${C.MAX_CATEGORIES} categorie (limite del foglio Excel).`); return; }
    state.categories.push({ name: name.trim(), type: $('#cat-new-type').value });
    $('#cat-new').value = ''; persist(); renderMore();
  });
  $('#wipe').addEventListener('click', () => {
    if (!state.transactions.length) return;
    if (!confirm(`Cancellare definitivamente ${state.transactions.length} movimenti? Fai prima un backup.`)) return;
    if (prompt('Per confermare scrivi CANCELLA') !== 'CANCELLA') return;
    state.transactions = []; persist(); toast('Movimenti cancellati'); renderMore();
  });

  // ---------- boot ----------
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('sw.js').catch((e) => console.warn('SW registration failed', e));
  }
  tsEl.value = C.toLocalTs(new Date());
  setType('Uscita');
  show('add');
})();
