// Browser test with real touch input (CDP), as on iPhone: "Ordina", then drag a category by its grip.
// Usage: node tests/e2e_touch.js http://localhost:PORT/ OUT_DIR
const { chromium, devices } = require('playwright');
const assert = require('assert/strict');

(async () => {
  const [base, out] = process.argv.slice(2);
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...devices['iPhone 13'] });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(base); await p.waitForTimeout(500);
  const cdp = await ctx.newCDPSession(p);
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', {
    type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });

  await p.tap('.tabs [data-view=more]'); await p.waitForTimeout(300);
  await p.tap('#cat-sort');
  const names0 = await p.$$eval('#cat-list .cname', (els) => els.map((e) => e.textContent.trim()));
  const grip = await p.$('#cat-list li:nth-child(1) .grip');
  await grip.scrollIntoViewIfNeeded();
  const g = await grip.boundingBox();
  const third = await (await p.$('#cat-list li:nth-child(3)')).boundingBox();
  const x = g.x + g.width / 2;
  const scroll0 = await p.evaluate(() => window.scrollY);
  await touch('touchStart', x, g.y + g.height / 2);
  for (let y = g.y + g.height / 2; y <= third.y + third.height * 0.9; y += 6) await touch('touchMove', x, y);
  await p.screenshot({ path: out + '/touch-drag.png' });
  await touch('touchEnd', x, third.y + third.height * 0.9);
  await p.waitForTimeout(200);

  const saved = await p.evaluate(() => JSON.parse(localStorage.getItem('spese.v1')).categories.map((c) => c.name));
  assert.deepEqual(saved.slice(0, 3), [names0[1], names0[2], names0[0]], 'touch drag reordered');
  assert.equal(await p.evaluate(() => window.scrollY), scroll0, 'page did not scroll while dragging');

  console.log('errors', errors); assert.deepEqual(errors, []);
  console.log('E2E touch OK');
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
