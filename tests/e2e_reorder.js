// Browser test: drag a category with its grip, check the saved order, colours and the add-screen dropdown.
// Usage: node tests/e2e_reorder.js http://localhost:PORT/ OUT_DIR
const { chromium } = require('playwright');
const assert = require('assert/strict');

(async () => {
  const [base, out] = process.argv.slice(2);
  const browser = await chromium.launch();
  const p = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(base); await p.waitForTimeout(500);
  const data = () => p.evaluate(() => JSON.parse(localStorage.getItem('spese.v1')));

  await p.click('.tabs [data-view=more]'); await p.waitForTimeout(300);
  assert.equal(await p.isVisible('#cat-list li:nth-child(1) .grip'), false, 'grip hidden until Ordina');
  await p.click('#cat-sort');
  const names0 = await p.$$eval('#cat-list .cname', (els) => els.map((e) => e.textContent.trim()));
  const colorBefore = await p.$eval('#cat-list li:nth-child(1) .dot', (d) => d.dataset.c);

  // drag the first row down past the third one
  const grip = await p.$('#cat-list li:nth-child(1) .grip');
  await grip.scrollIntoViewIfNeeded();
  const g = await grip.boundingBox();
  const third = await (await p.$('#cat-list li:nth-child(3)')).boundingBox();
  await p.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
  await p.mouse.down();
  for (let y = g.y; y <= third.y + third.height * 0.9; y += 8) await p.mouse.move(g.x + g.width / 2, y);
  await p.screenshot({ path: out + '/reorder-drag.png' });
  await p.mouse.up(); await p.waitForTimeout(200);

  const names1 = await p.$$eval('#cat-list .cname', (els) => els.map((e) => e.textContent.trim()));
  assert.deepEqual(names1.slice(0, 3), [names0[1], names0[2], names0[0]], 'row moved to third place');
  const saved = (await data()).categories.map((c) => c.name);
  assert.deepEqual(saved.slice(0, 3), [names0[1], names0[2], names0[0]], 'order persisted');
  const colorAfter = await p.$eval('#cat-list li:nth-child(3) .dot', (d) => d.dataset.c);
  assert.equal(colorAfter, colorBefore, 'colour follows the category');

  // dropdown on the add screen follows the new order
  await p.click('.tabs [data-view=add]'); await p.click('#cat-toggle');
  const chips = await p.$$eval('#chips .chip', (els) => els.map((e) => e.textContent.trim()));
  assert.deepEqual(chips.slice(0, 3), [names0[1], names0[2], names0[0]]);

  // arrows: move the (new) first row down one place
  await p.click('.tabs [data-view=more]');
  await p.click('#cat-list li:nth-child(1) [data-down]');
  const names2 = (await data()).categories.map((c) => c.name);
  assert.deepEqual(names2.slice(0, 3), [names0[2], names0[1], names0[0]], 'arrow down');
  await p.click('#cat-list li:nth-child(2) [data-up]');
  assert.deepEqual((await data()).categories.map((c) => c.name).slice(0, 3), [names0[1], names0[2], names0[0]], 'arrow up');
  await p.click('#cat-sort');
  assert.equal(await p.isVisible('#cat-list li:nth-child(1) [data-ren]'), true, 'rename back after Fine');
  // a plain tap on a row (not the grip) does not reorder
  await p.click('.tabs [data-view=more]'); await p.click('#cat-list li:nth-child(1) .cname');
  assert.deepEqual((await data()).categories.map((c) => c.name).slice(0, 3), saved.slice(0, 3));

  console.log('errors', errors); assert.deepEqual(errors, []);
  console.log('E2E reorder OK');
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
