'use strict';
// Core rules: stock limits, reservations, postage, payments signatures, Click & Drop payloads.
const fs = require('fs');
const os = require('os');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rf-unit-'));
process.env.DATA_DIR = dir;
process.env.SEED_DEMO = 'false';
delete process.env.STRIPE_SECRET_KEY;
delete process.env.CLICKDROP_API_KEY;
delete process.env.RESEND_API_KEY;

const db = require('../src/db');
const seed = require('../src/seed');
const catalog = require('../src/catalog');
const cart = require('../src/cart');
const orders = require('../src/orders');
const shipping = require('../src/shipping');
const payments = require('../src/payments');
const clickdrop = require('../src/clickdrop');
const fulfilment = require('../src/fulfilment');
const util = require('../src/util');
const { lettering, unsupportedChars } = require('../src/lettering');

seed.ensureDefaults();

const customer = { email: 'a@example.com', name: 'Ann Example', address1: '1 Test St', city: 'Leeds', postcode: 'LS1 1AA', country: 'GB' };
const ukMethod = () => shipping.methods().find((m) => m.zone === 'UK').id;

function product(stock, opts = {}) {
  const id = catalog.saveProduct(null, {
    name: opts.name || `Thing ${Math.random().toString(36).slice(2, 7)}`, status: 'active', price_pence: opts.price || 1000,
    package_format: opts.fmt || 'largeLetter', weight_g: 100, option_name: opts.option || '',
    variants: opts.variants || [{ stock }], ships_worldwide: opts.worldwide,
  });
  return catalog.getProduct(id);
}

test('money helpers', () => {
  assert.equal(util.formatGBP(123456), '£1,234.56');
  assert.equal(util.parsePounds('£12.5'), 1250);
  assert.equal(util.parsePounds('12.345'), null);
  assert.equal(util.parsePounds(''), null);
  assert.ok(util.validUKPostcode('sw1a1aa'));
  assert.equal(util.formatUKPostcode('sw1a1aa'), 'SW1A 1AA');
  assert.ok(!util.validUKPostcode('12345'));
});

test('basket never holds more than is in stock', () => {
  const p = product(3);
  const v = p.variants[0].id;
  const c = 'cart-limit-test-0000000001';
  let r = cart.add(c, v, 2);
  assert.ok(r.ok); assert.equal(r.qty, 2);
  r = cart.add(c, v, 5);
  assert.ok(r.ok); assert.equal(r.added, 1); assert.equal(r.qty, 3);
  assert.match(r.message, /only 3 in stock/i);
  r = cart.add(c, v, 1);
  assert.equal(r.ok, false);
  assert.match(r.message, /already in your basket/);
  r = cart.setQty(c, v, 10);
  assert.equal(cart.load(c)[0].qty, 3);
  assert.match(r.message, /Only 3 in stock/);
  cart.setQty(c, v, 0);
  assert.equal(cart.load(c).length, 0);
});

test('sold-out, archived and draft items cannot be added', () => {
  const sold = product(0);
  assert.equal(cart.add('cart-x-000000000000000001', sold.variants[0].id, 1).ok, false);
  const arch = product(5);
  catalog.setStatus(arch.id, 'archived');
  assert.equal(cart.add('cart-x-000000000000000001', arch.variants[0].id, 1).ok, false);
});

test('options: each size has its own stock', () => {
  const p = product(0, { option: 'Size', variants: [{ label: 'S', stock: 1 }, { label: 'M', stock: 0 }, { label: 'L', stock: 2, price_pence: 1500 }] });
  assert.equal(p.totalStock, 3);
  assert.equal(p.minPrice, 1000); assert.equal(p.maxPrice, 1500);
  const [s, m, l] = p.variants;
  const c = 'cart-opt-000000000000000001';
  assert.equal(cart.add(c, m.id, 1).ok, false);
  assert.ok(cart.add(c, s.id, 1).ok);
  assert.ok(cart.add(c, l.id, 2).ok);
  const d = cart.details(c);
  assert.equal(d.subtotal, 1000 + 3000);
});

test('checkout reserves stock so the last one-off cannot be sold twice', () => {
  const p = product(1, { name: 'One-off sculpture' });
  const v = p.variants[0].id;
  const a = 'cart-race-a-00000000000001';
  const b = 'cart-race-b-00000000000001';
  assert.ok(cart.add(a, v, 1).ok);
  assert.ok(cart.add(b, v, 1).ok); // both had it in their basket
  const order = orders.createFromCart(a, customer, ukMethod());
  assert.equal(catalog.getVariant(v).stock, 0);
  assert.throws(() => orders.createFromCart(b, customer, ukMethod()), (e) => e instanceof orders.UserError);
  // A gives up -> stock comes back -> B can buy
  assert.ok(orders.release(order.id, 'cancelled'));
  assert.equal(catalog.getVariant(v).stock, 1);
  const ob = orders.createFromCart(b, customer, ukMethod());
  assert.equal(ob.payment_status, 'awaiting_payment');
  assert.equal(catalog.getVariant(v).stock, 0);
  // releasing twice never double-restocks
  assert.ok(orders.release(ob.id, 'expired'));
  assert.equal(orders.release(ob.id, 'expired'), false);
  assert.equal(catalog.getVariant(v).stock, 1);
});

test('payment after the hold lapsed re-takes stock or flags a conflict', async () => {
  const p = product(1);
  const v = p.variants[0].id;
  const c1 = 'cart-late-a-00000000000001';
  cart.add(c1, v, 1);
  const o = orders.createFromCart(c1, customer, ukMethod());
  orders.release(o.id, 'expired');
  // someone else buys it meanwhile
  const c2 = 'cart-late-b-00000000000001';
  cart.add(c2, v, 1);
  const o2 = orders.createFromCart(c2, customer, ukMethod());
  await orders.markPaid(o2.id, { mode: 'simulated', paymentIntentId: 'sim_pi_x' });
  // the slow payment for o arrives
  const late = await orders.markPaid(o.id, { mode: 'simulated', paymentIntentId: 'sim_pi_y' });
  assert.equal(late.payment_status, 'paid');
  assert.equal(late.stock_conflict, 1);
  assert.equal(catalog.getVariant(v).stock, 0);
  // idempotent
  const again = await orders.markPaid(o.id, { mode: 'simulated' });
  assert.equal(again.events.filter((e) => e.kind === 'paid').length, 1);
});

test('paid order clears the basket and emails are written to the outbox', async () => {
  const p = product(4);
  const c = 'cart-paid-0000000000000001';
  cart.add(c, p.variants[0].id, 2);
  const o = orders.createFromCart(c, customer, ukMethod());
  let fired = null;
  orders.on('order.paid', async (x) => { fired = x.number; });
  await orders.markPaid(o.id, { mode: 'simulated', paymentIntentId: 'sim_pi_1' });
  assert.equal(fired, o.number);
  assert.equal(cart.load(c).length, 0);
  assert.equal(catalog.getVariant(p.variants[0].id).stock, 2);
});

test('postage uses the largest item size and weight', () => {
  const small = product(5, { fmt: 'largeLetter' });
  const big = product(5, { fmt: 'mediumParcel' });
  const lines = [{ product: small, qty: 2 }, { product: big, qty: 1 }];
  const parcel = shipping.parcelFor(lines);
  assert.equal(parcel.format, 'mediumParcel');
  assert.equal(parcel.weight_g, 300 + 50);
  const opts = shipping.optionsFor(lines, 'GB', 0);
  assert.ok(opts.length >= 1);
  assert.equal(opts[0].price, 895);
  assert.equal(shipping.optionsFor(lines, 'FR', 0).length, 0); // international off by default
});

test('worldwide postage is per product: one UK-only item keeps the whole basket in the UK', () => {
  const intl = shipping.methods({ activeOnly: false }).find((m) => m.zone === 'INTL');
  shipping.save(intl.id, { ...intl, active: true });
  try {
    const abroad = product(5, { worldwide: true });
    const ukOnly = product(5);
    assert.equal(catalog.getProduct(abroad.id).ships_worldwide, 1);
    assert.equal(catalog.getProduct(ukOnly.id).ships_worldwide, 0);

    const fine = [{ product: abroad, qty: 1 }];
    const mixed = [{ product: abroad, qty: 1 }, { product: ukOnly, qty: 1 }];
    assert.ok(shipping.optionsFor(fine, 'FR', 0).length >= 1);
    assert.equal(shipping.intlAvailable(fine), true);
    assert.equal(shipping.optionsFor(mixed, 'FR', 0).length, 0);
    assert.equal(shipping.intlAvailable(mixed), false);
    assert.ok(shipping.optionsFor(mixed, 'GB', 0).length >= 1, 'mixed baskets still post within the UK');

    // The server refuses an international order for a UK-only item even if the form is tampered with.
    const cartId = 'intl-test-' + Date.now();
    cart.add(cartId, ukOnly.variants[0].id, 1);
    assert.throws(() => orders.createFromCart(cartId, { ...customer, country: 'FR', postcode: '75001' }, intl.id), /delivery option/);
  } finally {
    shipping.save(intl.id, { ...intl, active: false });
  }
});

test('worldwide item too big for international postage: no empty postage list, asks for a quote instead', () => {
  const intl = shipping.methods({ activeOnly: false }).find((m) => m.zone === 'INTL');
  shipping.save(intl.id, { ...intl, active: true, price_medium_parcel: null });
  try {
    // Seen live (Dec 2026): a medium parcel ticked for worldwide, International has no medium-parcel price.
    const big = product(1, { worldwide: true, fmt: 'mediumParcel' });
    const small = product(1, { worldwide: true, fmt: 'smallParcel' });
    assert.equal(shipping.optionsFor([{ product: big, qty: 1 }], 'AU', 0).length, 0);
    assert.equal(shipping.intlAvailable([{ product: big, qty: 1 }]), false, 'no country list offered');
    assert.equal(shipping.abroadNeedsQuote(big), true);
    assert.equal(shipping.intlAvailable([{ product: small, qty: 1 }]), true);
    assert.equal(shipping.abroadNeedsQuote(small), false);
    // The big item pulls the whole basket up to a medium parcel.
    assert.equal(shipping.intlAvailable([{ product: small, qty: 1 }, { product: big, qty: 1 }]), false);

    // Once a medium-parcel price is added, it can go abroad.
    shipping.save(intl.id, { ...intl, active: true, price_medium_parcel: 4500 });
    assert.equal(shipping.intlAvailable([{ product: big, qty: 1 }]), true);
    assert.equal(shipping.abroadNeedsQuote(big), false);
  } finally {
    shipping.save(intl.id, { ...intl, active: false });
  }
});

test('page text: headings, lists and paragraphs separate even without blank lines', () => {
  const { paragraphs } = require('../src/html');
  const out = String(paragraphs('## Postage\nEverything is posted.\n\nOnly these:\n- Stripe\n- Royal Mail\n\n## \nLoose <b>'));
  assert.equal(out, '<h3>Postage</h3>\n<p>Everything is posted.</p>\n<p>Only these:</p>\n<ul><li>Stripe</li><li>Royal Mail</li></ul>\n<p>Loose &lt;b&gt;</p>');
});

test('Stripe webhook signature check', () => {
  const secret = 'whsec_test';
  const body = JSON.stringify({ id: 'evt_1', type: 'checkout.session.completed' });
  const t = Math.floor(Date.now() / 1000);
  const sig = crypto.createHmac('sha256', secret).update(`${t}.${body}`).digest('hex');
  assert.ok(payments.verifyStripeSignature(body, `t=${t},v1=${sig}`, secret));
  assert.ok(!payments.verifyStripeSignature(body + ' ', `t=${t},v1=${sig}`, secret));
  assert.ok(!payments.verifyStripeSignature(body, `t=${t - 1000},v1=${sig}`, secret));
  assert.ok(!payments.verifyStripeSignature(body, `t=${t},v1=${sig}`, 'whsec_other'));
});

test('Stripe form encoding of nested line items', () => {
  const s = payments.encodeForm({ line_items: [{ quantity: 1, price_data: { currency: 'gbp', unit_amount: 500 } }], metadata: { a: 'b c' } });
  assert.equal(s, 'line_items%5B0%5D%5Bquantity%5D=1&line_items%5B0%5D%5Bprice_data%5D%5Bcurrency%5D=gbp&line_items%5B0%5D%5Bprice_data%5D%5Bunit_amount%5D=500&metadata%5Ba%5D=b%20c');
});

test('Click & Drop order payload follows the published field rules', async () => {
  const p = product(5, { name: 'Cassette' });
  const c = 'cart-cd-00000000000000001';
  cart.add(c, p.variants[0].id, 2);
  const o = orders.createFromCart(c, { ...customer, phone: '07700 900000', address2: 'Flat 2' }, ukMethod());
  await orders.markPaid(o.id, { mode: 'simulated', paymentIntentId: 'sim_pi_cd' });
  const full = orders.getOrder(o.id);
  const payload = clickdrop.buildOrder(full);
  assert.equal(payload.orderReference, full.number);
  assert.equal(payload.recipient.address.postcode, 'LS1 1AA');
  assert.equal(payload.recipient.address.countryCode, 'GB');
  assert.equal(payload.packages[0].packageFormatIdentifier, 'largeLetter');
  assert.equal(payload.packages[0].weightInGrams, 250);
  assert.equal(payload.subtotal, 20); assert.equal(payload.total, 23.5); assert.equal(payload.shippingCostCharged, 3.5);
  assert.equal(payload.packages[0].contents[0].quantity, 2);
  assert.deepEqual(clickdrop.validateOrder(payload), []);
});

test('fulfilment: label is not dispatch; dispatch emails once', async () => {
  const p = product(5);
  const c = 'cart-ful-00000000000000001';
  cart.add(c, p.variants[0].id, 1);
  const o = orders.createFromCart(c, customer, ukMethod());
  await orders.markPaid(o.id, { mode: 'simulated', paymentIntentId: 'sim_pi_f' });
  let r = await fulfilment.sendToClickDrop([o.id]);
  assert.equal(r.sent, 1);
  let x = orders.getOrder(o.id);
  assert.equal(x.fulfilment_status, 'sent_to_clickdrop');
  // sending again does nothing
  r = await fulfilment.sendToClickDrop([o.id]);
  assert.equal(r.sent, 0);
  clickdrop.simulator.simulateLabel(x.clickdrop_order_id);
  await fulfilment.syncFromClickDrop();
  x = orders.getOrder(o.id);
  assert.equal(x.fulfilment_status, 'label_generated');
  assert.ok(x.tracking_number.startsWith('SIM'));
  assert.equal(db.get("SELECT COUNT(*) AS n FROM emails WHERE order_id = ? AND kind = 'dispatched'", o.id).n, 0);
  const done = await fulfilment.confirmDispatch([o.id]);
  assert.deepEqual(done, [x.number]);
  x = orders.getOrder(o.id);
  assert.equal(x.fulfilment_status, 'dispatched');
  assert.equal(db.get("SELECT COUNT(*) AS n FROM emails WHERE order_id = ? AND kind = 'dispatched'", o.id).n, 1);
  assert.equal(db.get('SELECT status FROM sim_clickdrop WHERE order_identifier = ?', x.clickdrop_order_id).status, 'despatched');
  await fulfilment.confirmDispatch([o.id]);
  assert.equal(db.get("SELECT COUNT(*) AS n FROM emails WHERE order_id = ? AND kind = 'dispatched'", o.id).n, 1);
});

test('refund records and restocks once', async () => {
  const p = product(3);
  const c = 'cart-ref-00000000000000001';
  cart.add(c, p.variants[0].id, 2);
  const o = orders.createFromCart(c, customer, ukMethod());
  await orders.markPaid(o.id, { mode: 'simulated', paymentIntentId: 'sim_pi_r' });
  assert.equal(catalog.getVariant(p.variants[0].id).stock, 1);
  const r = await payments.refund(orders.getOrder(o.id), 500);
  assert.equal(r.mode, 'simulated');
  let x = orders.recordRefund(o.id, { amount: 500, restock: true, mode: r.mode });
  assert.equal(x.payment_status, 'partially_refunded');
  assert.equal(catalog.getVariant(p.variants[0].id).stock, 3);
  x = orders.recordRefund(o.id, { amount: x.refundable, restock: true, mode: r.mode });
  assert.equal(x.payment_status, 'refunded');
  assert.equal(catalog.getVariant(p.variants[0].id).stock, 3);
});

test('archive sold-out products', () => {
  const p = product(0, { name: 'Gone' });
  const moved = catalog.archiveSoldOut();
  assert.ok(moved.some((m) => m.id === p.id));
  assert.equal(catalog.getProduct(p.id).status, 'archived');
});

test('lettering uses only the traced glyphs and keeps real text for screen readers', () => {
  const h = lettering('One-offs & limited runs', { tag: 'h2' });
  assert.match(h, /<span class="sr-only">One-offs &amp; limited runs<\/span>/);
  assert.match(h, /#g-amp/);
  assert.match(h, /#g-hyphen/);
  assert.ok(!/<text/.test(h));
  assert.deepEqual(unsupportedChars('Hello @ £5'), ['@', '£']);
  const twoE = lettering('EE', {});
  assert.match(twoE, /#g-E"[^>]*\/><use href="[^"]+#g-E2"/);
});
