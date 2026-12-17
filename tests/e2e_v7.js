// Browser test for swipe, search, recurring edit/pause, inline category, Revolut import.
// Usage: node tests/e2e_v7.js <baseUrl> <outDir>
const { chromium } = require(require('child_process').execSync('npm root -g').toString().trim() + '/playwright');
const assert = require('assert');
const fs = require('fs');
(async () => {
  const [base, out] = process.argv.slice(2);
  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome' });
  const p = await (await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, locale: 'it-IT' })).newPage();
  const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  p.on('dialog', (d) => d.accept());
  await p.goto(base);
  const data = () => p.evaluate(() => JSON.parse(localStorage.getItem('spese.v1')));
  const swipeEl = (sel, dx) => p.evaluate(([sel, dx]) => {
    const el = document.querySelector(sel), r = el.getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    const mk = (type, cx) => {
      const t = new Touch({ identifier: 1, target: el, clientX: cx, clientY: y });
      el.dispatchEvent(new TouchEvent(type, { touches: type === 'touchend' ? [] : [t], changedTouches: [t], bubbles: true, cancelable: true }));
    };
    mk('touchstart', x); for (let i = 1; i <= 5; i++) mk('touchmove', x + dx * i / 5); mk('touchend', x + dx);
  }, [sel, dx]);
  const active = () => p.evaluate(() => document.querySelector('.view.active').id);

  // inline new category from the dropdown
  await p.fill('#amount', '7,5');
  await p.click('#cat-toggle');
  await p.fill('#newcat', 'Caffè');
  await p.click('#newcat-add');
  assert.equal(await p.textContent('#cat-label'), 'Caffè');
  await p.click('#save');
  assert.ok((await data()).categories.some((c) => c.name === 'Caffè' && c.type === 'Uscita'));
  // usage order: Caffè used once -> first in the list
  await p.fill('#amount', '3'); await p.click('#cat-toggle');
  assert.equal(await p.textContent('#chips .chip:first-child'), 'Caffè');
  await p.screenshot({ path: out + '/v7-tendina.png' });
  await p.click('#cat-toggle');

  // tab swipe
  await swipeEl('#view-add .amount', -150); assert.equal(await active(), 'view-month');
  await swipeEl('#m-balance', -150); assert.equal(await active(), 'view-more');
  await swipeEl('#exp-xlsx', 150); assert.equal(await active(), 'view-month');

  // row swipe delete + undo
  const n0 = (await data()).transactions.length;
  await swipeEl('#list li[data-id] .sw', -160); await p.waitForTimeout(400);
  assert.equal((await data()).transactions.length, n0 - 1, 'deleted by swipe');
  assert.equal(await active(), 'view-month', 'row swipe does not change tab');
  await p.click('#toast .undo');
  assert.equal((await data()).transactions.length, n0, 'undo restores');

  // Revolut import
  const csv = 'Type,Product,Started Date,Completed Date,Description,Amount,Fee,Currency,State,Balance\n' +
    'CARD_PAYMENT,Current,2026-12-10 12:00:00,2026-12-10 12:00:05,Caffè Centrale,-1.20,0.00,EUR,COMPLETED,10\n' +
    'CARD_PAYMENT,Current,2026-12-11 12:00:00,2026-12-11 12:00:05,Esselunga,-45.10,0.00,EUR,COMPLETED,10\n' +
    'TOPUP,Current,2026-12-12 12:00:00,2026-12-12 12:00:05,Top-up,100.00,0.00,EUR,COMPLETED,110\n' +
    'TRANSFER,Current,2026-12-13 12:00:00,2026-12-13 12:00:05,Rimborso Mario,20.00,0.00,EUR,COMPLETED,130\n';
  fs.writeFileSync(out + '/rev.csv', csv);
  await p.click('.tabs [data-view="more"]');
  await p.setInputFiles('#imp-rev', out + '/rev.csv');
  await p.waitForSelector('#sheet:not([hidden])');
  assert.equal(await p.textContent('#imp-ok'), 'Importa 3');
  await p.selectOption('#imp-list li:has-text("Esselunga") select', 'Spesa');
  await p.screenshot({ path: out + '/v7-import.png' });
  await p.click('#imp-ok');
  let d = await data();
  assert.equal(d.transactions.filter((t) => t.id.startsWith('rev-')).length, 3);
  assert.equal(d.transactions.find((t) => t.note === 'Esselunga').cat, 'Spesa');
  // second import: everything already present
  await p.setInputFiles('#imp-rev', out + '/rev.csv');
  await p.waitForSelector('#sheet:not([hidden])');
  assert.equal(await p.textContent('#imp-ok'), 'Importa 0');
  await p.click('#imp-cancel');

  // search
  await p.click('.tabs [data-view="month"]');
  await p.fill('#q', 'esselunga'); await p.waitForTimeout(250);
  assert.equal(await p.locator('#list li[data-id]').count(), 1);
  assert.match(await p.textContent('#q-info'), /1 movimenti/);
  await p.screenshot({ path: out + '/v7-ricerca.png' });
  await p.fill('#q', ''); await p.waitForTimeout(250);

  // recurring: add, edit, pause
  await p.click('.tabs [data-view="more"]');
  await p.fill('#rec-note', 'Palestra'); await p.fill('#rec-amount', '40');
  await p.selectOption('#rec-cat', 'Sport'); await p.selectOption('#rec-day', '28');
  await p.click('#rec-add');
  await p.click('#rec-list [data-redit="0"]');
  await p.fill('#rec-amount', '45'); await p.fill('#rec-until', '2027-06');
  await p.click('#rec-add');
  d = await data();
  assert.equal(d.recurring[0].cents, 4500); assert.equal(d.recurring[0].until, '2027-06');
  await p.click('#rec-list [data-rpause="0"]');
  assert.equal((await data()).recurring[0].paused, true);
  assert.match(await p.textContent('#rec-list'), /in pausa/);
  await p.screenshot({ path: out + '/v7-ricorrenti.png', fullPage: true });
  console.log('errors', errs); assert.equal(errs.length, 0);
  await b.close(); console.log('E2E v7 OK');
})().catch((e) => { console.error(String(e).slice(0, 600)); process.exit(1); });
