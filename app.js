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
    return { categories: C.DEFAULT_CATEGORIES.map((c) => ({ ...c })), transactions: [], recurring: [] };
  }
  function persist() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({ categories: state.categories, transactions: state.transactions, recurring: state.recurring }));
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
  function show(view) {
    $$('.view').forEach((v) => v.classList.toggle('active', v.id === 'view-' + view));
    $$('.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.view === view));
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
    if (view === 'month') renderMonth();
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

  function toggleCats(open) {
    $('#chips').hidden = !open;
    $('#cat-toggle').setAttribute('aria-expanded', String(open));
  }
  $('#cat-toggle').addEventListener('click', () => toggleCats($('#chips').hidden));
  function renderChips() {
    const cats = state.categories.filter((c) => c.type === curType);
    // keep a category that no longer exists visible while editing an old movement
    if (curCat && !state.categories.some((c) => c.name === curCat)) cats.push({ name: curCat, type: curType });
    $('#chips').innerHTML = cats.map((c) =>
      `<button type="button" role="option" aria-selected="${c.name === curCat}" class="chip${c.name === curCat ? ' on' : ''}" data-cat="${esc(c.name)}">${esc(c.name)}</button>`).join('');
    $('#cat-label').textContent = curCat || 'Categoria';
    $('#cat-toggle').classList.toggle('set', !!curCat);
  }
  $('#chips').addEventListener('click', (e) => {
    const b = e.target.closest('.chip'); if (!b) return;
    curCat = b.dataset.cat; renderChips(); toggleCats(false); validateForm();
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
  // Date row: Oggi / Ieri / Altra data (native calendar). The time is kept: now for new entries, original when editing.
  const dayKey = (offset) => { const d = new Date(); d.setDate(d.getDate() + offset); return C.toLocalTs(d).slice(0, 10); };
  function setDay(day) {
    const time = C.isValidTs(tsEl.value) ? tsEl.value.slice(11) : C.toLocalTs(new Date()).slice(11);
    tsEl.value = `${day}T${time}`; renderWhen(); validateForm();
  }
  function renderWhen() {
    const d = tsEl.value.slice(0, 10), today = dayKey(0), yest = dayKey(-1);
    const other = d !== today && d !== yest;
    $$('.when [data-d]').forEach((b) => b.classList.toggle('on', dayKey(+b.dataset.d) === d));
    $('.when .pick').classList.toggle('on', other);
    $('#date-label').textContent = other
      ? new Date(d + 'T12:00').toLocaleDateString('it-IT', { weekday: 'short', day: 'numeric', month: 'short', year: d.slice(0, 4) === today.slice(0, 4) ? undefined : 'numeric' })
      : 'Altra data';
    $('#date').value = d;
  }
  $$('.when [data-d]').forEach((b) => b.addEventListener('click', () => setDay(dayKey(+b.dataset.d))));
  $('#date').addEventListener('change', (e) => { if (/^\d{4}-\d{2}-\d{2}$/.test(e.target.value)) setDay(e.target.value); });

  function resetForm() {
    editingId = null; curCat = null; toggleCats(false);
    amountEl.value = ''; noteEl.value = ''; tsEl.value = C.toLocalTs(new Date()); renderWhen();
    $('#edit-actions').hidden = true; $('#save').textContent = 'Salva';
    setType(curType);
  }

  function startEdit(id) {
    const t = state.transactions.find((x) => x.id === id); if (!t) return;
    editingId = id; curCat = t.cat;
    amountEl.value = (t.cents / 100).toFixed(2).replace('.', ',');
    noteEl.value = t.note || ''; tsEl.value = t.ts; renderWhen();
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
      toast('Modificato'); resetForm(); show('month');
      return;
    }
    // Duplicate guard: same amount and category within 2 minutes (double tap, repeated entry).
    const dup = state.transactions.find((x) => x.cat === rec.cat && x.cents === rec.cents &&
      Math.abs(C.excelSerial(x.ts) - C.excelSerial(rec.ts)) * 1440 <= 2);
    if (dup && !confirm(`Hai già registrato ${C.formatEuro(rec.cents)} in ${rec.cat} alle ${dup.ts.slice(11)}. Salvare di nuovo?`)) return;
    state.transactions.push({ id: newId(), ...rec });
    if (!persist()) { state.transactions.pop(); return; }
    toast(`${rec.cat} · ${C.formatEuro(rec.cents)}`);
    const keepType = curType; resetForm(); setType(keepType);
  });
  $('#cancel-edit').addEventListener('click', () => { resetForm(); show('month'); });
  $('#delete').addEventListener('click', () => {
    if (!editingId || !confirm('Eliminare questo movimento?')) return;
    state.transactions = state.transactions.filter((x) => x.id !== editingId);
    persist(); toast('Eliminato'); resetForm(); show('month');
  });

  function txRow(t) {
    const inc = C.typeOf(state.categories, t.cat) === 'Entrata';
    return `<li data-id="${esc(t.id)}"><div><div>${esc(t.note || t.cat)}</div><small>${t.note ? esc(t.cat) + ' · ' : ''}${t.ts.slice(11)}</small></div>
      <div class="amt ${inc ? 'pos' : 'neg'}">${C.formatEuro(inc ? t.cents : -t.cents, { sign: inc })}</div></li>`;
  }
  function renderAdd() { if (!tsEl.value) tsEl.value = C.toLocalTs(new Date()); renderWhen(); renderChips(); validateForm(); }
  $('#list').addEventListener('click', (e) => {
    const li = e.target.closest('li[data-id]'); if (li) startEdit(li.dataset.id);
  });

  // ---------- month ----------
  const PALETTE = ['#d64545', '#e8833a', '#d9b310', '#3f8fd2', '#8a63c9', '#9aa0a8'];
  let chartMode = ['trend', 'cats', 'days'].includes(meta.chartMode) ? meta.chartMode : 'trend';
  $('#chart-mode').addEventListener('click', (e) => {
    const b = e.target.closest('[data-mode]'); if (!b) return;
    chartMode = meta.chartMode = b.dataset.mode; saveMeta(); renderChart();
  });
  function renderChart() {
    $$('#chart-mode button').forEach((b) => b.classList.toggle('on', b.dataset.mode === chartMode));
    if (chartMode === 'cats') return renderCatsChart();
    if (chartMode === 'days') return renderDaysChart();
    return renderTrendChart();
  }
  // Totals for the 6 and 12 months ending with the shown month.
  function renderPeriods() {
    const rows = [6, 12].map((n) => {
      let inc = 0, exp = 0;
      for (let i = 0; i < n; i++) { const m = C.monthSummary(state, C.shiftMonth(viewMonth, -i)); inc += m.income; exp += m.expense; }
      return { n, inc, exp };
    });
    const e0 = (c) => C.formatEuro(Math.round(c / 100) * 100).replace(',00', '');
    $('#m-periods').innerHTML = rows.map((r) => `<div class="period"><div class="ph">Ultimi ${r.n} mesi<small>uscite medie ${e0(r.exp / r.n)}/mese</small></div>
      <div class="pv"><span><small>Entrate</small><b class="pos">${e0(r.inc)}</b></span><span><small>Uscite</small><b class="neg">${e0(r.exp)}</b></span>
      <span><small>Saldo</small><b class="${r.inc - r.exp < 0 ? 'neg' : ''}">${e0(r.inc - r.exp)}</b></span></div></div>`).join('');
  }
  // Expenses of the month by category: donut with the top 5 and "Altre".
  function renderCatsChart() {
    const s = C.monthSummary(state, viewMonth);
    const out = s.byCategory.filter((c) => c.type === 'Uscita');
    if (!out.length) { $('#m-chart').innerHTML = '<p class="empty">Nessuna uscita</p>'; return; }
    const top = out.slice(0, 5);
    const rest = out.slice(5).reduce((a, c) => a + c.cents, 0);
    if (rest) top.push({ name: 'Altre', cents: rest });
    let acc = 0;
    const stops = top.map((c, i) => { const a = acc; acc += c.cents / s.expense * 360; return `${PALETTE[i]} ${a}deg ${acc}deg`; });
    $('#m-chart').innerHTML = `<div class="donutwrap"><div class="donut"><span>${C.formatEuro(s.expense)}</span></div>
      <ul class="legend">${top.map((c, i) => `<li><i data-c="${PALETTE[i]}"></i>${esc(c.name)}<b>${Math.round(c.cents / s.expense * 100)}%</b></li>`).join('')}</ul></div>`;
    $('#m-chart .donut').style.background = `conic-gradient(${stops.join(',')})`;
    $$('#m-chart .legend i').forEach((el) => { el.style.background = el.dataset.c; });
  }
  // Expenses day by day in the shown month.
  function renderDaysChart() {
    const n = C.daysInMonth(viewMonth), per = new Array(n).fill(0);
    for (const t of state.transactions) {
      if (C.monthKey(t.ts) === viewMonth && C.typeOf(state.categories, t.cat) === 'Uscita') per[+t.ts.slice(8, 10) - 1] += t.cents;
    }
    const max = Math.max(1, ...per);
    $('#m-chart').innerHTML = `<div class="days">${per.map((v, i) =>
      `<span class="d" title="${i + 1}: ${C.formatEuro(v)}"><i data-h="${(v / max * 100).toFixed(1)}"></i></span>`).join('')}</div>
      <div class="daylbl"><span>1</span><span>${Math.ceil(n / 2)}</span><span>${n}</span></div>`;
    $$('#m-chart .d i').forEach((el) => { el.style.height = el.dataset.h + '%'; });
  }
  // Six months ending with the shown month: green = income, red = expenses. Tap a column to open that month.
  function renderTrendChart() {
    const ks = [5, 4, 3, 2, 1, 0].map((i) => C.shiftMonth(viewMonth, -i));
    const ms = ks.map((k) => C.monthSummary(state, k));
    const max = Math.max(1, ...ms.map((m) => Math.max(m.income, m.expense)));
    const h = (v) => (v / max * 100).toFixed(1);
    $('#m-chart').innerHTML = '<div class="chart">' + ks.map((k, i) => `<button type="button" class="col${k === viewMonth ? ' cur' : ''}" data-k="${k}"
      aria-label="${C.monthLabel(k)}: entrate ${C.formatEuro(ms[i].income)}, uscite ${C.formatEuro(ms[i].expense)}">
      <span class="bars"><i class="in" data-h="${h(ms[i].income)}"></i><i class="out" data-h="${h(ms[i].expense)}"></i></span>
      <span class="lbl">${C.monthLabel(k).slice(0, 3)}</span></button>`).join('') + '</div>';
    $$('#m-chart i').forEach((el) => { el.style.height = el.dataset.h + '%'; });
  }
  $('#m-chart').addEventListener('click', (e) => {
    const b = e.target.closest('[data-k]'); if (!b) return;
    viewMonth = b.dataset.k; renderMonth();
  });

  function renderMonth() {
    const s = C.monthSummary(state, viewMonth);
    $('#m-balance').textContent = C.formatEuro(s.balance);
    $('#m-balance').classList.toggle('neg', s.balance < 0);
    $('#m-io').innerHTML = `<span>Entrate <b class="pos">${C.formatEuro(s.income)}</b></span><span>Uscite <b class="neg">${C.formatEuro(s.expense)}</b></span>`;
    renderChart();
    renderPeriods();
    const out = s.byCategory.filter((c) => c.type === 'Uscita');
    const max = Math.max(1, ...out.map((c) => c.cents));
    $('#m-cats').innerHTML = out.map((c) =>
      `<div class="cat"><span>${esc(c.name)}</span><span class="v">${C.formatEuro(c.cents)}</span><div class="bar"><i data-w="${(c.cents / max * 100).toFixed(1)}"></i></div></div>`).join('');
    // CSP forbids inline style attributes; setting widths through CSSOM is allowed.
    $$('#m-cats .bar i').forEach((d) => { d.style.width = d.dataset.w + '%'; });
    const txs = C.sortedDesc(state.transactions.filter((t) => C.monthKey(t.ts) === viewMonth));
    if (!txs.length) { $('#list').innerHTML = '<p class="empty">Nessun movimento</p>'; return; }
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
    const data = { app: 'spese', version: 1, exportedAt: new Date().toISOString(), categories: state.categories, transactions: state.transactions, recurring: state.recurring };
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
    $('#stats').textContent = `${state.transactions.length} movimenti su questo iPhone` +
      (meta.lastExport ? ` · ultimo export ${new Date(meta.lastExport).toLocaleDateString('it-IT')}` : '');
    $('#cat-list').innerHTML = state.categories.map((c, i) => `
      <li><span>${esc(c.name)}<small>${c.type === 'Entrata' ? 'entrata' : ''}</small></span>
      <span class="acts"><button type="button" data-ren="${i}">Rinomina</button><button type="button" data-del="${i}" aria-label="Elimina ${esc(c.name)}">✕</button></span></li>`).join('');
    $('#cat-add').disabled = state.categories.length >= C.MAX_CATEGORIES;
    renderRecurring();
  }

  // ---------- recurring ----------
  function renderRecurring() {
    $('#rec-list').innerHTML = state.recurring.map((r, i) => {
      const inc = C.typeOf(state.categories, r.cat) === 'Entrata';
      return `<li><span>${esc(r.note || r.cat)}<small>${r.note ? esc(r.cat) + ' · ' : ''}giorno ${r.day}</small></span>
        <span class="acts"><span class="${inc ? 'pos' : 'neg'} num">${C.formatEuro(inc ? r.cents : -r.cents, { sign: inc })}</span>
        <button type="button" data-rdel="${i}" aria-label="Elimina ricorrente">✕</button></span></li>`;
    }).join('');
    const sel = $('#rec-cat').value;
    $('#rec-cat').innerHTML = '<option value="">Categoria</option>' +
      state.categories.map((c) => `<option${c.name === sel ? ' selected' : ''}>${esc(c.name)}</option>`).join('');
    if (!$('#rec-day').options.length) {
      $('#rec-day').innerHTML = Array.from({ length: 31 }, (_, i) => `<option value="${i + 1}">giorno ${i + 1}</option>`).join('');
    }
  }
  $('#rec-add').addEventListener('click', () => {
    const v = C.parseAmount($('#rec-amount').value);
    if (!v.ok) { alert(v.error); return; }
    const cat = $('#rec-cat').value; if (!cat) { alert('Scegli una categoria'); return; }
    const day = +$('#rec-day').value;
    const now = C.toLocalTs(new Date());
    const r = { id: newId(), cat, cents: v.cents, day, from: C.firstDueMonth(day, now), note: $('#rec-note').value.trim().slice(0, 60) };
    state.recurring.push(r);
    const added = C.applyRecurring(state, now); // due today -> registered right away
    if (!persist()) { state.recurring.pop(); return; }
    $('#rec-note').value = ''; $('#rec-amount').value = '';
    toast(added.length ? 'Ricorrente aggiunta e registrata oggi' : `Ricorrente aggiunta: dal ${C.monthLabel(r.from)}`);
    renderMore();
  });
  $('#rec-list').addEventListener('click', (e) => {
    const b = e.target.closest('[data-rdel]'); if (!b) return;
    const r = state.recurring[+b.dataset.rdel];
    if (!confirm(`Eliminare la ricorrente ${r.note || r.cat}? I movimenti già registrati restano.`)) return;
    state.recurring.splice(+b.dataset.rdel, 1); persist(); renderMore();
  });
  // Register what is due; runs at start and every time the app comes back to the foreground.
  function runRecurring() {
    const added = C.applyRecurring(state, C.toLocalTs(new Date()));
    if (!added.length) return;
    persist();
    toast(added.length === 1 ? `Registrata: ${added[0].note || added[0].cat}` : `Registrate ${added.length} ricorrenti`);
    render(document.querySelector('.view.active').id.replace('view-', ''));
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') runRecurring(); });

  $('#cat-list').addEventListener('click', (e) => {
    const ren = e.target.closest('[data-ren]'), del = e.target.closest('[data-del]');
    if (ren) {
      const i = +ren.dataset.ren, old = state.categories[i].name;
      const name = prompt('Nuovo nome per ' + old, old); if (name === null) return;
      const err = C.validateCategoryName(name, state.categories, i); if (err) { alert(err); return; }
      const n = name.trim();
      state.categories[i].name = n;
      state.transactions.forEach((t) => { if (t.cat === old) t.cat = n; }); // rename everywhere
      state.recurring.forEach((r) => { if (r.cat === old) r.cat = n; });
      persist(); renderMore();
    }
    if (del) {
      const i = +del.dataset.del, c = state.categories[i];
      const n = state.transactions.filter((t) => t.cat === c.name).length;
      if (n) { alert(`${c.name} è usata da ${n} movimenti: rinominala o sposta prima i movimenti.`); return; }
      if (state.recurring.some((r) => r.cat === c.name)) { alert(`${c.name} è usata da una spesa ricorrente: eliminala prima.`); return; }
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
  runRecurring();
})();
