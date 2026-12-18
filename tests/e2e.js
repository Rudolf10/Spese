// Browser smoke test (iPhone-sized viewport). Usage: node tests/e2e.js <baseUrl> <outDir>
const { chromium } = require(require.resolve('playwright', { paths: [process.execPath + '/../../lib/node_modules', '/usr/local/lib/node_modules', require('child_process').execSync('npm root -g').toString().trim()] }));
const assert = require('assert');
(async () => {
  const [base, out] = process.argv.slice(2);
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome' });
  const page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, acceptDownloads: true, locale: 'it-IT' })).newPage();
  const errors = []; page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  const dialogs = []; page.on('dialog', (d) => { dialogs.push(d.message()); d.accept(d.type() === 'prompt' ? 'CANCELLA' : undefined); });
  await page.goto(base);

  async function add(amount, cat, note, ts, type = 'Uscita') {
    console.log('add', amount, cat);
    await page.click(`.seg button[data-type="${type}"]`);
    await page.fill('#amount', amount);
    await page.click('#cat-toggle');
    await page.click(`.chip[data-cat="${cat}"]`);
    if (note) await page.fill('#note', note);
    if (ts) { await page.fill('#date', ts.slice(0, 10)); await page.evaluate((v) => { const e = document.querySelector('#ts'); e.value = e.value.slice(0, 11) + v; }, ts.slice(11)); }
    await page.click('#save');
  }
  // invalid amount -> save disabled + message
  await page.fill('#amount', '1.234');
  assert.ok(await page.isDisabled('#save'));
  assert.match(await page.textContent('#amount-err'), /Ambiguo/);
  await page.fill('#amount', '');

  await add('12,50', 'Spesa', 'Pane e latte');
  await add('45', 'Benzina out', '', '2026-12-10T08:15');
  await add('3400', 'Stipendio', 'Dicembre', '2026-12-01T09:00', 'Entrata');
  await add('80,00', 'Svago', 'Cena', '2026-11-20T21:00');
  await page.screenshot({ path: out + '/1-aggiungi.png' });
  // duplicate guard
  await add('12,5', 'Spesa', '', null);
  assert.ok(dialogs.some((d) => /già registrato/.test(d)), 'duplicate warning shown');
  const n = await page.evaluate(() => JSON.parse(localStorage.getItem('spese.v1')).transactions.length);
  assert.equal(n, 5, 'duplicate accepted after confirm');

  await page.click('.tabs [data-view="month"]');
  await page.fill('#amount', '').catch(() => {});
  const totals = await page.textContent('#m-io');
  await page.screenshot({ path: out + '/2-mese.png', fullPage: true });
  // edit: change the 45 Benzina to 50
  await page.click('#list li:has-text("Benzina out")');
  assert.equal(await page.inputValue('#amount'), '45,00');
  await page.fill('#amount', '50');
  await page.click('#save');
  const benz = await page.evaluate(() => JSON.parse(localStorage.getItem('spese.v1')).transactions.find((t) => t.cat === 'Benzina out').cents);
  assert.equal(benz, 5000);

  await page.click('.tabs [data-view="month"]');
  const kpi = await page.textContent('#m-balance');
  await page.screenshot({ path: out + '/3-mese-dopo-modifica.png', fullPage: true });

  await page.click('.tabs [data-view="more"]');
  await page.screenshot({ path: out + '/4-altro.png' });
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#exp-xlsx')]);
  await dl.saveAs(out + '/export.xlsx');
  const [dl2] = await Promise.all([page.waitForEvent('download'), page.click('#exp-json')]);
  await dl2.saveAs(out + '/backup.json');
  // rename category cascades to transactions
  await page.evaluate(() => { window.prompt = () => 'Supermercato'; });
  await page.click('#cat-list li:has-text("Spesa") [data-ren]');
  const cats = await page.evaluate(() => JSON.parse(localStorage.getItem('spese.v1')).transactions.map((t) => t.cat));
  assert.ok(cats.includes('Supermercato') && !cats.includes('Spesa'));
  // restore backup brings Spesa back
  await page.setInputFiles('#imp-json', out + '/backup.json');
  await page.waitForTimeout(300);
  const cats2 = await page.evaluate(() => JSON.parse(localStorage.getItem('spese.v1')).transactions.map((t) => t.cat));
  assert.ok(cats2.includes('Spesa'));
  // persistence across reload
  await page.reload();
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('spese.v1')).transactions.length), 5);
  // recurring: due today -> registered immediately; reload must not duplicate it
  await page.click('.tabs [data-view="more"]');
  await page.fill('#rec-note', 'Affitto');
  await page.fill('#rec-amount', '650');
  await page.selectOption('#rec-cat', 'Cointestato');
  await page.selectOption('#rec-day', String(new Date().getDate()));
  await page.click('#rec-add');
  const recCount = () => page.evaluate(() => JSON.parse(localStorage.getItem('spese.v1')).transactions.filter((t) => t.id.startsWith('rec-')).length);
  assert.equal(await recCount(), 1);
  await page.reload();
  assert.equal(await recCount(), 1, 'no duplicate after reload');
  await page.click('.tabs [data-view="more"]');
  assert.match(await page.textContent('#rec-list'), /Affitto/);
  await page.screenshot({ path: out + '/5-ricorrenti.png', fullPage: true });
  await page.click('.tabs [data-view="month"]');
  await page.screenshot({ path: out + '/6-mese-grafico.png', fullPage: true });
  console.log('totals:', totals.replace(/\s+/g, ' ').trim());
  console.log('kpi:', kpi.replace(/\s+/g, ' ').trim());
  console.log('dialogs:', dialogs);
  console.log('errors:', errors);
  assert.equal(errors.length, 0);
  await browser.close();
  console.log('E2E OK');
})().catch(async (e) => { console.error(String(e).slice(0, 300)); process.exit(1); });
