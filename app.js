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
  const hadAllColors = state.categories.every((c) => c.color);
  C.assignColors(state.categories); // before any insertion, so existing categories keep their colours
  if (!meta.fuelSplit) {
    const r = C.splitFuelCategories(state, C.MAX_CATEGORIES);
    if (r.full) setTimeout(() => alert('Benzina in / Benzina out: non c\'è posto (max ' + C.MAX_CATEGORIES + ' categorie). Eliminane una e aggiungile da Altro.'), 500);
    if (r.changed) { C.assignColors(state.categories); persist(); }
    meta.fuelSplit = true; saveMeta();
  }
  if (!hadAllColors) persist(); // store the colours once, so they survive any reordering
  // Ask the browser not to evict our storage (best effort; iOS home-screen apps are already exempt from the 7-day purge).
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

  // ---------- ui state ----------
  let curType = 'Uscita';
  let curCat = null;
  let editingId = null;
  let viewMonth = C.monthKey(C.toLocalTs(new Date()));

  function toast(msg, onUndo, ok) {
    const t = $('#toast'); t.hidden = false;
    t.classList.remove('pop'); void t.offsetWidth; t.classList.add('pop');
    t.innerHTML = (ok ? '<svg class="ok" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>' : '') + esc(msg) + (onUndo ? ' <button type="button" class="undo">Annulla</button>' : '');
    if (onUndo) t.querySelector('.undo').addEventListener('click', () => { t.hidden = true; onUndo(); }, { once: true });
    clearTimeout(toast._h); toast._h = setTimeout(() => { t.hidden = true; }, onUndo ? 5000 : 2200);
  }
  const newId = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));

  // ---------- navigation ----------
  function show(view) {
    $$('.view').forEach((v) => v.classList.toggle('active', v.id === 'view-' + view));
    $$('.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.view === view));
    document.documentElement.classList.toggle('lock', view === 'add'); // add screen: fixed, no page scroll
    render(view);
    if (view === 'add') fitAmount();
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
    $$('#view-add .seg button').forEach((b) => b.classList.toggle('on', b.dataset.type === type));
    document.body.classList.toggle('income', type === 'Entrata');
    $('#add-title').textContent = editingId ? 'Modifica movimento' : (type === 'Entrata' ? 'Nuova entrata' : 'Nuova uscita');
    if (curCat && C.typeOf(state.categories, curCat) !== type) curCat = null;
    renderChips(); validateForm();
  }
  $$('#view-add .seg button').forEach((b) => b.addEventListener('click', () => setType(b.dataset.type)));

  function toggleCats(open) {
    $('#chips').hidden = !open;
    $('#cat-toggle').setAttribute('aria-expanded', String(open));
  }
  $('#cat-toggle').addEventListener('click', () => toggleCats($('#chips').hidden));
  function renderChips() {
    // the user's own order (set by dragging in Altro > Categorie)
    const cats = C.categoriesOfType(state.categories, curType);
    // keep a category that no longer exists visible while editing an old movement
    if (curCat && !state.categories.some((c) => c.name === curCat)) cats.push({ name: curCat, type: curType });
    $('#chips').innerHTML = cats.map((c) =>
      `<button type="button" role="option" aria-selected="${c.name === curCat}" class="chip${c.name === curCat ? ' on' : ''}" data-cat="${esc(c.name)}"><i class="dot" data-c="${C.catColor(state.categories, c.name)}"></i>${esc(c.name)}</button>`).join('');
    $$('#chips .dot').forEach((d) => { d.style.background = d.dataset.c; });
    $('#chips').insertAdjacentHTML('beforeend', `<div class="newcat"><input id="newcat" maxlength="30" placeholder="+ Nuova categoria ${curType === 'Entrata' ? 'di entrata' : 'di uscita'}" autocomplete="off" aria-label="Nuova categoria">
      <button type="button" id="newcat-add">Aggiungi</button></div>`);
    $('#cat-label').textContent = curCat || 'Categoria';
    // Settings-style icon tile: takes the category colour once one is chosen
    $('#cat-toggle .ico').style.background = curCat ? C.catColor(state.categories, curCat) : '';
    $('#cat-toggle').classList.toggle('set', !!curCat);
  }
  // New category straight from the dropdown: created with the current type and selected.
  function addCategoryInline() {
    const name = $('#newcat').value;
    const err = C.validateCategoryName(name, state.categories, -1); if (err) { alert(err); return; }
    if (state.categories.length >= C.MAX_CATEGORIES) { alert(`Massimo ${C.MAX_CATEGORIES} categorie (limite del foglio Excel).`); return; }
    state.categories.push({ name: name.trim(), type: curType }); C.assignColors(state.categories);
    if (!persist()) { state.categories.pop(); return; }
    curCat = name.trim(); renderChips(); toggleCats(false); validateForm(); toast(`Categoria ${curCat} creata`);
  }
  $('#chips').addEventListener('keydown', (e) => { if (e.target.id === 'newcat' && e.key === 'Enter') { e.preventDefault(); addCategoryInline(); } });
  $('#chips').addEventListener('click', (e) => {
    if (e.target.closest('#newcat-add')) { addCategoryInline(); return; }
    const b = e.target.closest('.chip'); if (!b) return;
    curCat = b.dataset.cat; renderChips(); toggleCats(false); validateForm();
  });

  function validateForm() {
    fitAmount();
    const v = amountEl.value.trim() ? C.parseAmount(amountEl.value) : { ok: false, error: '' };
    const err = $('#amount-err');
    err.hidden = v.ok || !v.error; err.textContent = v.error || '';
    const tsOk = C.isValidTs(tsEl.value);
    $('#save').disabled = !(v.ok && curCat && tsOk);
    return v;
  }
  // The visible amount is a plain text layer; the real input sits on top of it,
  // full width and transparent. No width measuring, so nothing can be clipped
  // whatever font iOS uses.
  const amountView = $('#amount-view');
  function fitAmount() {
    const v = amountEl.value;
    amountView.textContent = v || amountEl.placeholder;
    amountView.classList.toggle('empty', !v);
    amountEl.parentElement.classList.toggle('long', (v || '').length > 7);
  }
  amountEl.addEventListener('input', () => { fitAmount(); validateForm(); });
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
    toast(`${rec.cat} · ${C.formatEuro(rec.cents)}`, null, true);
    const keepType = curType; resetForm(); setType(keepType);
  });
  $('#cancel-edit').addEventListener('click', () => { resetForm(); show('month'); });
  $('#delete').addEventListener('click', () => {
    if (!editingId || !confirm('Eliminare questo movimento?')) return;
    state.transactions = state.transactions.filter((x) => x.id !== editingId);
    persist(); toast('Eliminato'); resetForm(); show('month');
  });

  function txRow(t, withDate) {
    const inc = C.typeOf(state.categories, t.cat) === 'Entrata';
    const when = withDate ? `${t.ts.slice(8, 10)}/${t.ts.slice(5, 7)}/${t.ts.slice(2, 4)}` : t.ts.slice(11);
    const planned = t.ts > C.toLocalTs(new Date()) ? ' · programmata' : '';
    return `<li data-id="${esc(t.id)}"><div class="sw"><div><div>${esc(t.note || t.cat)}</div><small>${t.note ? esc(t.cat) + ' · ' : ''}${when}${planned}</small></div>
      <div class="amt ${inc ? 'pos' : 'neg'}">${C.formatEuro(inc ? t.cents : -t.cents, { sign: inc })}</div></div></li>`;
  }
  function renderAdd() { if (!tsEl.value) tsEl.value = C.toLocalTs(new Date()); renderWhen(); renderChips(); validateForm(); }
  $('#list').addEventListener('click', (e) => {
    if (swipe.justSwiped) return;
    const li = e.target.closest('li[data-id]'); if (li) startEdit(li.dataset.id);
  });

  // ---------- swipe on rows: left = delete, with undo ----------
  const swipe = { x: 0, y: 0, t: 0, li: null, dir: null, justSwiped: false };
  function deleteWithUndo(id) {
    const i = state.transactions.findIndex((x) => x.id === id); if (i < 0) return;
    const [t] = state.transactions.splice(i, 1); persist(); renderMonth();
    toast('Eliminato', () => { state.transactions.push(t); persist(); renderMonth(); });
  }
  document.querySelector('main').addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1 || !$('#sheet').hidden) return;
    const p = e.touches[0];
    Object.assign(swipe, { x: p.clientX, y: p.clientY, t: Date.now(), dir: null, li: e.target.closest('#list li[data-id]') });
  }, { passive: true });
  document.querySelector('main').addEventListener('touchmove', (e) => {
    if (!swipe.t) return;
    const p = e.touches[0], dx = p.clientX - swipe.x, dy = p.clientY - swipe.y;
    if (!swipe.dir && (Math.abs(dx) > 10 || Math.abs(dy) > 10)) swipe.dir = Math.abs(dx) > Math.abs(dy) * 1.5 ? 'h' : 'v';
    if (swipe.dir === 'h' && swipe.li && dx < 0) {
      const sw = swipe.li.querySelector('.sw'); sw.style.transition = 'none'; sw.style.transform = `translateX(${dx}px)`;
      swipe.li.classList.add('swiping'); swipe.li.classList.toggle('arm', dx < -90);
    }
  }, { passive: true });
  document.querySelector('main').addEventListener('touchend', (e) => {
    if (!swipe.t) return;
    const dx = e.changedTouches[0].clientX - swipe.x;
    const li = swipe.li; swipe.t = 0;
    if (swipe.dir !== 'h') return;
    swipe.justSwiped = true; setTimeout(() => { swipe.justSwiped = false; }, 350);
    if (li) {
      const sw = li.querySelector('.sw'); sw.style.transition = ''; li.classList.remove('arm');
      if (dx < -90) { sw.style.transform = 'translateX(-100%)'; setTimeout(() => deleteWithUndo(li.dataset.id), 180); }
      else { sw.style.transform = ''; setTimeout(() => li.classList.remove('swiping'), 200); }
    }
  });

  // ---------- month ----------
  function renderSearchCats() {
    const sel = $('#q-cat'), v = sel.value;
    sel.innerHTML = '<option value="">Tutte</option>' + state.categories.map((c) => `<option${c.name === v ? ' selected' : ''}>${esc(c.name)}</option>`).join('');
  }
  let qTimer;
  $('#q').addEventListener('input', () => { clearTimeout(qTimer); qTimer = setTimeout(renderMonth, 150); });
  $('#q-cat').addEventListener('change', renderMonth);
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
    const col = top.map((c) => (c.name === 'Altre' && rest ? '#9aa0a8' : C.catColor(state.categories, c.name)));
    let acc = 0;
    const stops = top.map((c, i) => { const a = acc; acc += c.cents / s.expense * 360; return `${col[i]} ${a}deg ${acc}deg`; });
    $('#m-chart').innerHTML = `<div class="donutwrap"><div class="donut"><span>${C.formatEuro(s.expense)}</span></div>
      <ul class="legend">${top.map((c, i) => `<li><i data-c="${col[i]}"></i>${esc(c.name)}<b>${Math.round(c.cents / s.expense * 100)}%</b></li>`).join('')}</ul></div>`;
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
  // Trend: every month from the first movement (at least 12 months back) to today, in a strip
  // you swipe sideways. Tapping a bar selects that month; the year menu jumps to a year.
  function trendRange() {
    const now = C.monthKey(C.toLocalTs(new Date()));
    let first = C.shiftMonth(now, -11);
    for (const t of state.transactions) { const k = C.monthKey(t.ts); if (k < first) first = k; }
    if (viewMonth < first) first = viewMonth;
    const last = viewMonth > now ? viewMonth : now;
    const ks = [];
    for (let k = first; k <= last; k = C.shiftMonth(k, 1)) ks.push(k);
    return ks;
  }
  function renderTrendChart() {
    const old = $('#m-chart .chart.scroll');
    const keepLeft = old ? old.scrollLeft : null;
    const ks = trendRange();
    const ms = ks.map((k) => C.monthSummary(state, k));
    const max = Math.max(1, ...ms.map((m) => Math.max(m.income, m.expense)));
    const h = (v) => (v / max * 100).toFixed(1);
    const years = [...new Set(ks.map((k) => k.slice(0, 4)))].reverse();
    const yr = viewMonth.slice(0, 4);
    $('#m-chart').innerHTML =
      `<div class="trendtop"><label class="yearsel"><span class="sr">Anno</span><select id="trend-year">${years.map((y) => `<option${y === yr ? ' selected' : ''}>${y}</option>`).join('')}</select></label></div>` +
      '<div class="chart scroll">' + ks.map((k, i) => `<button type="button" class="col${k === viewMonth ? ' cur' : ''}${k.endsWith('-01') ? ' jan' : ''}" data-k="${k}"
      aria-label="${C.monthLabel(k)}: entrate ${C.formatEuro(ms[i].income)}, uscite ${C.formatEuro(ms[i].expense)}">
      <span class="bars"><i class="in" data-h="${h(ms[i].income)}"></i><i class="out" data-h="${h(ms[i].expense)}"></i></span>
      <span class="lbl">${C.monthLabel(k).slice(0, 3)}</span><span class="yr">${k.endsWith('-01') || i === 0 ? k.slice(0, 4) : ''}</span></button>`).join('') + '</div>' +
      '<p class="chint">Scorri per vedere gli altri mesi, tocca un mese per selezionarlo</p>';
    $$('#m-chart i').forEach((el) => { el.style.height = el.dataset.h + '%'; });
    const strip = $('#m-chart .chart.scroll'), cur = strip.querySelector('.cur');
    if (keepLeft !== null) strip.scrollLeft = keepLeft;
    else strip.scrollLeft = strip.scrollWidth; // first view: latest months
    if (cur) {
      const l = cur.offsetLeft, r = l + cur.offsetWidth;
      if (l < strip.scrollLeft || r > strip.scrollLeft + strip.clientWidth) strip.scrollLeft = l - (strip.clientWidth - cur.offsetWidth) / 2;
    }
  }
  $('#m-chart').addEventListener('click', (e) => {
    const b = e.target.closest('[data-k]'); if (!b) return;
    if (b.dataset.k === viewMonth) return;
    viewMonth = b.dataset.k; renderMonth();
  });
  $('#m-chart').addEventListener('change', (e) => {
    if (e.target.id !== 'trend-year') return;
    const y = e.target.value, now = C.monthKey(C.toLocalTs(new Date()));
    // same month in the chosen year, but never past the current month
    let k = y + viewMonth.slice(4);
    if (k > now) k = now.slice(0, 4) === y ? now : y + '-12';
    viewMonth = k; renderMonth();
  });

  function renderMonth() {
    $$('.mlabel').forEach((el) => { el.textContent = C.monthLabel(viewMonth); });
    const s = C.monthSummary(state, viewMonth);
    $('#m-balance').textContent = C.formatEuro(s.balance);
    $('#m-balance').classList.toggle('neg', s.balance < 0);
    $('#m-io').innerHTML = `<span>Entrate <b class="pos">${C.formatEuro(s.income)}</b></span><span>Uscite <b class="neg">${C.formatEuro(s.expense)}</b></span>`;
    renderChart();
    renderPeriods();
    const out = s.byCategory.filter((c) => c.type === 'Uscita');
    const max = Math.max(1, ...out.map((c) => c.cents));
    $('#m-cats').innerHTML = out.map((c) =>
      `<div class="cat"><span>${esc(c.name)}</span><span class="v">${C.formatEuro(c.cents)}</span><div class="bar"><i data-w="${(c.cents / max * 100).toFixed(1)}"></i></div></div>`).join('') || '<p class="empty">Nessuna uscita</p>';
    // CSP forbids inline style attributes; setting widths through CSSOM is allowed.
    $$('#m-cats .bar i').forEach((d) => { d.style.width = d.dataset.w + '%'; });
    renderSearchCats();
    const q = $('#q').value.trim(), qc = $('#q-cat').value;
    if (q || qc) {
      const res = C.searchTransactions(state, { q, cat: qc });
      const tot = res.reduce((a, t) => a + (C.typeOf(state.categories, t.cat) === 'Entrata' ? t.cents : -t.cents), 0);
      $('#q-info').hidden = false;
      $('#q-info').textContent = `${res.length} movimenti in tutti i mesi · totale ${C.formatEuro(tot)}`;
      $('#list').innerHTML = res.length ? '<ul class="list">' + res.slice(0, 300).map((t) => txRow(t, true)).join('') + '</ul>' : '<p class="empty">Nessun risultato</p>';
      return;
    }
    $('#q-info').hidden = true;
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
      <li data-i="${i}"><button type="button" class="grip" aria-label="Trascina ${esc(c.name)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 8h14M5 12h14M5 16h14"/></svg></button>
      <span class="cname"><i class="dot" data-c="${C.catColor(state.categories, c.name)}"></i>${esc(c.name)}<small>${c.type === 'Entrata' ? 'entrata' : ''}</small></span>
      <span class="acts edit"><button type="button" data-ren="${i}">Rinomina</button><button type="button" data-del="${i}" aria-label="Elimina ${esc(c.name)}">✕</button></span>
      <span class="acts sort"><button type="button" data-up="${i}" aria-label="Sposta su ${esc(c.name)}"${i === 0 ? ' disabled' : ''}>▲</button><button type="button" data-down="${i}" aria-label="Sposta giù ${esc(c.name)}"${i === state.categories.length - 1 ? ' disabled' : ''}>▼</button></span></li>`).join('');
    $$('#cat-list .dot').forEach((d) => { d.style.background = d.dataset.c; });
    $('#cat-add').disabled = state.categories.length >= C.MAX_CATEGORIES;
    renderRecurring();
  }

  // ---------- Revolut import ----------
  let impRows = [];
  $('#imp-rev').addEventListener('change', async (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    if (f.size > 5e6) { alert('File troppo grande (max 5 MB)'); return; }
    const r = C.parseRevolut(await f.text(), state);
    if (!r.ok) { alert(r.error); return; }
    impRows = r.rows.filter((x) => !x.invalid);
    const bad = r.rows.length - impRows.length;
    if (!impRows.length) { alert('Nessun movimento leggibile nel file.'); return; }
    renderImport(bad); $('#sheet').hidden = false; document.body.classList.add('noscroll');
  });
  function catOptions(type, sel) {
    return state.categories.filter((c) => c.type === type).map((c) => `<option${c.name === sel ? ' selected' : ''}>${esc(c.name)}</option>`).join('');
  }
  function renderImport(bad) {
    const n = impRows.filter((x) => x.include).length;
    if (bad !== undefined) {
      const dup = impRows.filter((x) => x.dup).length;
      $('#imp-info').textContent = `${impRows.length} righe lette` + (dup ? ` · ${dup} già presenti` : '') + (bad ? ` · ${bad} illeggibili` : '') +
        '. Controlla le categorie: quelle proposte vengono da come hai classificato movimenti simili.';
    }
    $('#imp-list').innerHTML = C.sortedDesc(impRows).map((x) => `<li class="${x.include ? '' : 'off'}">
      <label class="chk"><input type="checkbox" data-iinc="${x.id}"${x.include ? ' checked' : ''}></label>
      <div class="imain"><div>${esc(x.note || '—')}</div><small>${x.ts.slice(8, 10)}/${x.ts.slice(5, 7)}/${x.ts.slice(0, 4)}${x.reason ? ' · ' + esc(x.reason) : ''}</small>
      <select data-icat="${x.id}" aria-label="Categoria">${catOptions(x.type, x.cat)}</select></div>
      <div class="amt ${x.type === 'Entrata' ? 'pos' : 'neg'}">${C.formatEuro(x.type === 'Entrata' ? x.cents : -x.cents, { sign: x.type === 'Entrata' })}</div></li>`).join('');
    $('#imp-ok').textContent = `Importa ${n}`; $('#imp-ok').disabled = !n;
  }
  $('#imp-list').addEventListener('change', (e) => {
    const inc = e.target.closest('[data-iinc]'), cat = e.target.closest('[data-icat]');
    if (inc) { impRows.find((x) => x.id === inc.dataset.iinc).include = inc.checked; renderImport(); }
    if (cat) impRows.find((x) => x.id === cat.dataset.icat).cat = cat.value;
  });
  function closeSheet() { $('#sheet').hidden = true; document.body.classList.remove('noscroll'); impRows = []; }
  $('#imp-cancel').addEventListener('click', closeSheet);
  $('#imp-ok').addEventListener('click', () => {
    const ids = new Set(state.transactions.map((t) => t.id));
    const add = impRows.filter((x) => x.include && !ids.has(x.id)).map((x) => ({ id: x.id, ts: x.ts, cat: x.cat, note: x.note, cents: x.cents }));
    state.transactions.push(...add);
    if (!persist()) { state.transactions.splice(-add.length); return; }
    closeSheet(); toast(`Importati ${add.length} movimenti`); renderMore();
  });

  // ---------- recurring ----------
  function renderRecurring() {
    $('#rec-list').innerHTML = state.recurring.map((r, i) => {
      const inc = C.typeOf(state.categories, r.cat) === 'Entrata';
      const nd = C.nextDue(r);
      const status = r.paused ? 'in pausa' : !nd ? 'terminata'
        : 'prossima ' + new Date(nd.slice(0, 10) + 'T12:00').toLocaleDateString('it-IT', { day: 'numeric', month: 'short' }) + (r.until ? ` · fino a ${C.monthLabel(r.until)}` : '');
      return `<li class="rec${r.paused || !nd ? ' off' : ''}${i === recEditing ? ' editing' : ''}"><button type="button" class="rtap" data-redit="${i}">${esc(r.note || r.cat)}<small>${r.note ? esc(r.cat) + ' · ' : ''}giorno ${r.day} · ${status}</small></button>
        <span class="acts"><span class="${inc ? 'pos' : 'neg'} num">${C.formatEuro(inc ? r.cents : -r.cents, { sign: inc })}</span>
        <button type="button" data-rpause="${i}">${r.paused ? 'Riprendi' : 'Pausa'}</button>
        <button type="button" data-rdel="${i}" aria-label="Elimina ricorrente">✕</button></span></li>`;
    }).join('');
    const sel = $('#rec-cat').value;
    $('#rec-cat').innerHTML = '<option value="">Categoria</option>' +
      state.categories.map((c) => `<option${c.name === sel ? ' selected' : ''}>${esc(c.name)}</option>`).join('');
    if (!$('#rec-day').options.length) {
      $('#rec-day').innerHTML = Array.from({ length: 31 }, (_, i) => `<option value="${i + 1}">giorno ${i + 1}</option>`).join('');
    }
  }
  let recEditing = -1;
  function recFormReset() {
    recEditing = -1; $('#rec-note').value = ''; $('#rec-amount').value = ''; $('#rec-until').value = '';
    $('#rec-add').textContent = 'Aggiungi ricorrente'; $('#rec-cancel').hidden = true; renderUntil();
  }
  function renderUntil() { const u = $('#rec-until').value; $('#rec-until-label').textContent = u ? C.monthLabel(u) : 'sempre'; }
  $('#rec-until').addEventListener('change', renderUntil);
  $('#rec-cancel').addEventListener('click', () => { recFormReset(); renderMore(); });
  $('#rec-add').addEventListener('click', () => {
    const v = C.parseAmount($('#rec-amount').value);
    if (!v.ok) { alert(v.error); return; }
    const cat = $('#rec-cat').value; if (!cat) { alert('Scegli una categoria'); return; }
    const day = +$('#rec-day').value, until = $('#rec-until').value || '';
    const now = C.toLocalTs(new Date()), note = $('#rec-note').value.trim().slice(0, 60);
    if (until && until < C.monthKey(now)) { alert('La data di fine è già passata'); return; }
    const editing = recEditing >= 0;
    if (editing) Object.assign(state.recurring[recEditing], { cat, cents: v.cents, day, note, until });
    else state.recurring.push({ id: newId(), cat, cents: v.cents, day, from: C.firstDueMonth(day, now), note, paused: false, until });
    const added = C.applyRecurring(state, now); // due today -> registered right away
    if (!persist()) return;
    const r = editing ? state.recurring[recEditing] : state.recurring[state.recurring.length - 1];
    toast(editing ? 'Ricorrente aggiornata' : added.length ? 'Ricorrente aggiunta e inserita in questo mese' : `Ricorrente aggiunta: dal ${C.monthLabel(r.from)}`);
    recFormReset(); renderMore();
  });
  $('#rec-list').addEventListener('click', (e) => {
    const ed = e.target.closest('[data-redit]'), pa = e.target.closest('[data-rpause]');
    if (ed) {
      const r = state.recurring[recEditing = +ed.dataset.redit];
      $('#rec-note').value = r.note; $('#rec-amount').value = (r.cents / 100).toFixed(2).replace('.', ',');
      $('#rec-cat').value = r.cat; $('#rec-day').value = String(r.day); $('#rec-until').value = r.until || ''; renderUntil();
      $('#rec-add').textContent = 'Salva modifiche'; $('#rec-cancel').hidden = false;
      renderRecurring(); $('#rec-note').scrollIntoView({ block: 'center' });
      return;
    }
    if (pa) {
      const r = state.recurring[+pa.dataset.rpause];
      // resuming never back-fills the paused months
      if (r.paused) { r.paused = false; r.from = C.firstDueMonth(r.day, C.toLocalTs(new Date())); } else r.paused = true;
      C.applyRecurring(state, C.toLocalTs(new Date()));
      persist(); renderMore(); toast(r.paused ? 'In pausa' : 'Ripresa');
      return;
    }
    const b = e.target.closest('[data-rdel]'); if (!b) return;
    const r = state.recurring[+b.dataset.rdel];
    if (!confirm(`Eliminare la ricorrente ${r.note || r.cat}? I movimenti già registrati restano.`)) return;
    state.recurring.splice(+b.dataset.rdel, 1); recFormReset(); persist(); renderMore();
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

  // Reorder categories: "Ordina" switches the list into sorting mode, where each row can be
  // dragged by its grip or moved with the arrows. Rows swap live as the finger passes a
  // neighbour's midpoint; the order is saved on release.
  let sorting = false;
  function setSorting(on) {
    sorting = on;
    $('#cat-list').classList.toggle('sorting', on);
    $('#cat-sort').textContent = on ? 'Fine' : 'Ordina';
    $('#cat-sort').setAttribute('aria-pressed', String(on));
    $('#cat-sort-hint').hidden = !on;
  }
  $('#cat-sort').addEventListener('click', () => setSorting(!sorting));
  function saveOrder(order) {
    if (order.every((v, i) => v === i)) return;
    const before = state.categories;
    state.categories = order.map((i) => before[i]);
    if (!persist()) state.categories = before;
    renderMore(); renderChips();
  }
  const drag = { li: null };
  function dragStart(grip) {
    drag.li = grip.closest('li'); drag.li.classList.add('dragging');
  }
  function dragMove(y) {
    const li = drag.li; if (!li) return;
    const list = $('#cat-list');
    const prev = li.previousElementSibling, next = li.nextElementSibling;
    if (prev && y < prev.getBoundingClientRect().top + prev.offsetHeight / 2) list.insertBefore(li, prev);
    else if (next && y > next.getBoundingClientRect().top + next.offsetHeight / 2) list.insertBefore(next, li);
  }
  function dragEnd() {
    const li = drag.li; if (!li) return;
    drag.li = null; li.classList.remove('dragging');
    saveOrder($$('#cat-list li').map((x) => +x.dataset.i));
  }
  const list = $('#cat-list');
  list.addEventListener('touchstart', (e) => {
    const grip = e.target.closest('.grip'); if (!grip || e.touches.length !== 1) return;
    e.preventDefault(); dragStart(grip);
  }, { passive: false });
  list.addEventListener('touchmove', (e) => {
    if (!drag.li) return;
    e.preventDefault(); dragMove(e.touches[0].clientY);
  }, { passive: false });
  list.addEventListener('touchend', dragEnd);
  list.addEventListener('touchcancel', dragEnd);
  list.addEventListener('mousedown', (e) => {
    const grip = e.target.closest('.grip'); if (!grip) return;
    e.preventDefault(); dragStart(grip);
  });
  document.addEventListener('mousemove', (e) => { if (drag.li) dragMove(e.clientY); });
  document.addEventListener('mouseup', dragEnd);
  list.addEventListener('click', (e) => {
    const up = e.target.closest('[data-up]'), down = e.target.closest('[data-down]');
    if (!up && !down) return;
    const i = +(up || down).dataset[up ? 'up' : 'down'];
    const order = C.moveItem(state.categories.map((_, k) => k), i, up ? i - 1 : i + 1);
    saveOrder(order);
    // keep the moved row's arrow under the finger for repeated taps
    const j = up ? i - 1 : i + 1;
    const btn = $(`#cat-list [data-${up ? 'up' : 'down'}="${j}"]`);
    if (btn && !btn.disabled) btn.focus({ preventScroll: true });
  });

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
    state.categories.push({ name: name.trim(), type: $('#cat-new-type').value }); C.assignColors(state.categories);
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
