'use strict';
// Optional real-browser walkthrough (needs Playwright: npm i -D playwright).
// Runs a customer purchase and the admin posting flow on a phone-sized screen
// against a running shop in simulated mode, saving screenshots as it goes.
//   node tools/browser-check.js http://localhost:3000 ./screenshots
const path = require('path');
const fs = require('fs');

let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/opt/npm-tools/node_modules/playwright')); }

const base = process.argv[2] || 'http://localhost:3000';
const out = process.argv[3] || 'screenshots';
fs.mkdirSync(out, { recursive: true });

(async () => {
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  const errors = [];
  const step = async (page, name) => {
    await page.waitForLoadState('networkidle');
    await page.screenshot({ path: path.join(out, `${name}.png`), fullPage: true });
    console.log('✓', name);
  };
  const watch = (page) => {
    page.on('pageerror', (e) => errors.push(`${page.url()}: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error' && !/status of 422/.test(m.text())) errors.push(`${page.url()}: ${m.text()}`); });
  };

  // ---------------- customer on a phone ----------------
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const p = await phone.newPage();
  watch(p);
  await p.goto(base + '/');
  await step(p, '01-phone-home');
  await p.click('[data-menu-toggle]');
  await step(p, '02-phone-menu-open');
  await p.click('[data-menu-toggle]');

  await p.goto(base + '/product/demo-screen-printed-t-shirt');
  // try to add without picking a size
  await p.click('.buy__btn');
  const hint = await p.textContent('[data-buy-hint]');
  if (!/choose/i.test(hint)) throw new Error('No prompt to choose a size');
  await p.click('.opt:has(.opt__label:text-is("M"))');
  for (let i = 0; i < 6; i++) await p.click('[data-step="1"]');
  const q = await p.inputValue('[data-qty]');
  if (q !== '4') throw new Error(`Quantity should cap at 4 in stock for M, got ${q}`);
  if (await p.isDisabled('.opt:has(.opt__label:text-is("L")) input') !== true) throw new Error('Sold-out size L should be disabled');
  await p.click('.buy__btn');
  await p.waitForSelector('.toast.is-on');
  await step(p, '03-phone-product-added');
  const badge = await p.textContent('[data-basket-badge]');
  if (badge.trim() !== '4') throw new Error(`Basket badge should be 4, got ${badge}`);

  await p.goto(base + '/product/demo-bootleg-cassette');
  await p.click('.buy__btn');
  await p.waitForSelector('.toast.is-on');
  await p.goto(base + '/basket');
  // push the cassette above stock (3)
  const line = p.locator('.line', { hasText: 'Cassette' });
  await line.locator('input[name="qty"]').fill('9');
  await line.locator('input[name="qty"]').press('Enter');
  await p.waitForLoadState('networkidle');
  const flash = await p.textContent('.flash');
  if (!/Only 3 in stock/.test(flash)) throw new Error('Basket should cap at stock: ' + flash);
  await step(p, '04-phone-basket-capped');
  await p.locator('.line', { hasText: 'T-Shirt' }).locator('button[value="3"]').click();
  await p.waitForLoadState('networkidle');

  await p.click('text=Checkout');
  await p.click('button:has-text("Continue to payment")');
  await step(p, '05-phone-checkout-errors');
  await p.fill('[name=email]', 'buyer@example.com');
  await p.fill('[name=name]', 'Bea Buyer');
  await p.fill('[name=address1]', '12 High Street');
  await p.fill('[name=city]', 'Bristol');
  await p.fill('[name=postcode]', 'bs1 4dj');
  await p.check('.ship__opt:has-text("Tracked 24") input');
  await step(p, '06-phone-checkout-filled');
  await p.click('button:has-text("Continue to payment")');
  await p.waitForURL(/simulated/);
  await step(p, '07-phone-payment-simulator');
  await p.click('button:has-text("Simulate a successful payment")');
  await p.waitForURL(/complete/);
  await step(p, '08-phone-thank-you');

  // ---------------- owner on a phone ----------------
  const a = await phone.newPage();
  watch(a);
  await a.goto(base + '/admin');
  await step(a, '09-phone-admin-login');
  await a.fill('[name=email]', process.env.ADMIN_EMAIL || 'admin@example.com');
  await a.fill('[name=password]', process.env.ADMIN_PASSWORD || 'ratfactory-demo');
  await a.click('button:has-text("Log in")');
  await a.waitForURL(/\/admin$/);
  await step(a, '10-phone-admin-home');
  await a.click('.tabs a:has-text("Post")');
  await step(a, '11-phone-admin-post-before-label');
  await a.click('#awaiting button:has-text("Simulate label")');
  await a.waitForLoadState('networkidle');
  await step(a, '12-phone-admin-post-labelled');
  a.once('dialog', (d) => d.accept());
  await a.click('button:has-text("Confirm ticked as dispatched")');
  await a.waitForLoadState('networkidle');
  await step(a, '13-phone-admin-dispatched');
  await a.click('#to-send ~ section a >> nth=0').catch(() => {});
  await a.goto(base + '/admin/orders');
  await a.click('.orders a >> nth=0');
  await step(a, '14-phone-admin-order');
  await a.goto(base + '/admin/products');
  await step(a, '15-phone-admin-products');
  await a.click('.plist__main a >> nth=0');
  await step(a, '16-phone-admin-product-edit');
  await a.goto(base + '/admin/homepage');
  await a.waitForSelector('#pv-head .lettering');
  await step(a, '17-phone-admin-homepage');
  await a.goto(base + '/admin/emails');
  await step(a, '18-phone-admin-emails');
  await a.goto(base + '/admin/settings');
  await step(a, '19-phone-admin-settings');

  // ---------------- desktop views ----------------
  const desk = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const d = await desk.newPage();
  watch(d);
  for (const [pth, name] of [['/', '20-desktop-home'], ['/shop', '21-desktop-shop'], ['/archive', '22-desktop-archive'], ['/product/demo-questionable-art-print', '23-desktop-product'], ['/about', '24-desktop-about']]) {
    await d.goto(base + pth);
    await step(d, name);
  }
  await d.goto(base + '/search?q=mask');
  await step(d, '25-desktop-search');

  await browser.close();
  if (errors.length) { console.error('Browser errors:\n' + errors.join('\n')); process.exit(1); }
  console.log('All browser checks passed.');
})().catch((e) => { console.error(e); process.exit(1); });
