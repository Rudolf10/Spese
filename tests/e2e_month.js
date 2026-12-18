// Browser test: tapping a month in the trend chart selects it (balance and list update)
// and the 6-month window does not move. Usage: node tests/e2e_month.js http://localhost:PORT/ OUT_DIR
const { chromium } = require('playwright');
const assert = require('assert/strict');

const pad = (n) => String(n).padStart(2, '0');
function monthKey(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; }

(async () => {
  const [base, out] = process.argv.slice(2);
  const browser = await chromium.launch();
  const p = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));

  const now = new Date();
  const cur = monthKey(now);
  const prev2 = monthKey(new Date(now.getFullYear(), now.getMonth() - 2, 1));
  await p.goto(base);
  await p.evaluate(([cur, prev2]) => {
    localStorage.setItem('spese.v1', JSON.stringify({
      categories: [{ name: 'Spesa', type: 'Uscita' }, { name: 'Stipendio', type: 'Entrata' }],
      transactions: [
        { id: 'a', ts: cur + '-01T10:00', cat: 'Spesa', note: 'Questo mese', cents: 1000 },
        { id: 'b', ts: prev2 + '-05T10:00', cat: 'Spesa', note: 'Due mesi fa', cents: 4250 },
        { id: 'c', ts: (+cur.slice(0, 4) - 1) + '-03-10T10:00', cat: 'Spesa', note: 'Anno scorso', cents: 700 },
      ],
      recurring: [],
    }));
  }, [cur, prev2]);
  await p.reload(); await p.waitForTimeout(400);
  await p.click('.tabs [data-view=month]'); await p.click('#chart-mode [data-mode=trend]');

  const keys = () => p.$$eval('#m-chart [data-k]', (els) => els.map((e) => e.dataset.k));
  const k0 = await keys();
  assert.equal(k0[k0.length - 1], (+cur.slice(0, 4) + 1) + '-12', 'strip runs to December of next year');
  assert.ok(k0.includes(cur));
  assert.ok(k0.length >= 12, 'at least 12 months');
  assert.match(await p.textContent('#m-balance'), /10,00/);

  await p.click(`#m-chart [data-k="${prev2}"]`); await p.waitForTimeout(200);
  assert.deepEqual(await keys(), k0, 'window did not move');
  assert.match(await p.textContent('#m-balance'), /42,50/, 'balance of the tapped month');
  assert.match(await p.textContent('#list'), /Due mesi fa/, 'list of the tapped month');
  assert.equal(await p.getAttribute(`#m-chart [data-k="${prev2}"]`, 'class'), 'col cur');
  const title = (await p.textContent('.mlabel')).toLowerCase();
  const want = new Date(prev2 + '-15').toLocaleDateString('it-IT', { month: 'long' });
  assert.ok(title.includes(want), `title ${title} shows ${want}`);
  await p.screenshot({ path: out + '/trend-select.png' });

  // the strip scrolls sideways and keeps its position when a month is tapped
  const strip = '#m-chart .chart.scroll';
  assert.ok(await p.$eval(strip, (s) => s.scrollWidth > s.clientWidth), 'strip is scrollable');
  await p.$eval(strip, (s) => { s.scrollLeft = 0; });
  const firstK = k0[0];
  await p.click(`#m-chart [data-k="${firstK}"]`); await p.waitForTimeout(150);
  assert.equal(await p.$eval(strip, (s) => s.scrollLeft), 0, 'scroll kept after tapping');
  assert.equal(await p.getAttribute(`#m-chart [data-k="${firstK}"]`, 'class').then((c) => c.includes('cur')), true);
  // year menu: pick the previous year -> same month of that year, title updated
  const prevYear = String(+cur.slice(0, 4) - 1);
  await p.selectOption('#trend-year', prevYear); await p.waitForTimeout(150);
  assert.ok((await p.textContent('.mlabel')).includes(prevYear), 'title shows the chosen year');
  assert.equal(await p.$eval('#trend-year', (s) => s.value), prevYear);
  // next year is reachable from the menu too
  const nextYear = String(+cur.slice(0, 4) + 1);
  await p.selectOption('#trend-year', nextYear); await p.waitForTimeout(150);
  assert.ok((await p.textContent('.mlabel')).includes(nextYear));
  await p.selectOption('#trend-year', prevYear); await p.waitForTimeout(150);
  // arrows still work
  await p.click('.arrows [data-m="1"]'); await p.waitForTimeout(150);
  assert.deepEqual(await keys(), k0);
  // switching back to Aggiungi: the pinned Salva button must not jump during the fade-in
  const ys = await p.evaluate(async () => {
    document.querySelector('.tabs [data-view=add]').click();
    const out = [];
    for (let i = 0; i < 10; i++) { out.push(Math.round(document.querySelector('#save').getBoundingClientRect().top)); await new Promise((r) => setTimeout(r, 25)); }
    return out;
  });
  assert.equal(new Set(ys).size, 1, 'Salva stays put: ' + ys.join(','));
  console.log('errors', errors); assert.deepEqual(errors, []);
  console.log('E2E month OK');
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
