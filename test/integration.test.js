'use strict';
// End-to-end over HTTP with the shop in "connected" mode, talking to local
// mock Stripe / Click & Drop / Resend servers (tools/mock-services.js).
const fs = require('fs');
const os = require('os');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { startStripe, startClickDrop, startResend } = require('../tools/mock-services');

let stripe, cd, resend, server, base, app, db;

test.before(async () => {
  stripe = await startStripe();
  cd = await startClickDrop();
  resend = await startResend();
  Object.assign(process.env, {
    DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'rf-int-')),
    STRIPE_SECRET_KEY: 'sk_test_mock', STRIPE_WEBHOOK_SECRET: 'whsec_mock', STRIPE_API_BASE: stripe.base,
    CLICKDROP_API_KEY: 'cd-mock-key', CLICKDROP_API_BASE: cd.base,
    RESEND_API_KEY: 're_mock', EMAIL_FROM: 'Rat Factory <orders@example.test>', RESEND_API_BASE: resend.base,
    ADMIN_EMAIL: 'owner@example.test', ADMIN_PASSWORD: 'correct horse battery', DISABLE_JOBS: 'true', SEED_DEMO: 'true',
  });
  app = require('../src/app');
  db = require('../src/db');
  app.boot();
  server = app.createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  stripe.setWebhookUrl(`${base}/webhooks/stripe`);
});
test.after(() => { server.close(); stripe.close(); cd.close(); resend.close(); });

class Browser {
  constructor() { this.cookies = {}; }
  async go(method, p, { form, json, headers = {} } = {}) {
    const h = { ...headers, Cookie: Object.entries(this.cookies).map(([k, v]) => `${k}=${v}`).join('; ') };
    let body;
    if (form) { h['Content-Type'] = 'application/x-www-form-urlencoded'; body = new URLSearchParams(form).toString(); }
    if (json) { h['Content-Type'] = 'application/json'; body = JSON.stringify(json); }
    const r = await fetch(base + p, { method, headers: h, body, redirect: 'manual' });
    for (const c of r.headers.getSetCookie()) {
      const [kv] = c.split(';');
      const i = kv.indexOf('=');
      const k = kv.slice(0, i); const v = kv.slice(i + 1);
      if (/Max-Age=0/.test(c)) delete this.cookies[k]; else this.cookies[k] = v;
    }
    const text = await r.text();
    return { status: r.status, location: r.headers.get('location'), text };
  }
  get(p) { return this.go('GET', p); }
  async csrf(p) { const r = await this.get(p); this.token = (r.text.match(/name="_csrf" value="([^"]+)"/) || [])[1]; return r; }
  post(p, form = {}, opts = {}) { return this.go('POST', p, { form: { _csrf: this.token, ...form }, ...opts }); }
}

const variantOn = (html) => Number((html.match(/name="variant" value="(\d+)"/) || [])[1]);
const stockOf = (slug) => db.get('SELECT SUM(v.stock) AS s FROM variants v JOIN products p ON p.id = v.product_id WHERE p.slug = ?', slug).s;
const address = { email: 'buyer@example.test', phone: '', name: 'Bea Buyer', address1: '12 High Street', address2: '', city: 'Bristol', county: '', postcode: 'bs1 4dj', country: 'GB', note: 'Leave with neighbour' };

test('home page uses the traced lettering with real text for screen readers', async () => {
  const r = await new Browser().get('/');
  assert.equal(r.status, 200);
  assert.match(r.text, /<h1 id="hero-title" class="lettering[^"]*"[^>]*><span class="sr-only">Manufacturers of unnecessary objects<\/span>/);
  assert.match(r.text, /<span class="sr-only">Bootlegs, Oddities and Questionable Art<\/span>/);
  assert.match(r.text, /Shop the latest/);
  assert.match(r.text, /<span class="sr-only">New from Rat Factory<\/span>/);
  assert.match(r.text, /<span class="sr-only">One-offs &amp; limited runs<\/span>/);
  assert.match(r.text, />Shop</); assert.match(r.text, />Archive</); assert.match(r.text, />About</);
  assert.doesNotMatch(r.text, /auction/i);
  assert.match(r.text, /3 in stock/);
});

let paidOrder;
test('guest checkout with Stripe (mock): stock limit, reservation, webhook, emails, Click & Drop', async () => {
  const b = new Browser();
  const page = await b.csrf('/product/demo-bootleg-cassette');
  const v = variantOn(page.text);
  let r = await b.post('/basket/add', { variant: v, qty: 5 }, { headers: { Accept: 'application/json' } });
  let j = JSON.parse(r.text);
  assert.equal(j.ok, true); assert.equal(j.added, 3); assert.match(j.message, /only 3 in stock/i);
  r = await b.post('/basket/add', { variant: v, qty: 1 }, { headers: { Accept: 'application/json' } });
  assert.equal(r.status, 409);
  r = await b.post('/basket/update', { variant: v, qty: 2 });
  assert.equal(r.status, 303);

  await b.csrf('/checkout');
  const ship = Number((await b.get('/checkout')).text.match(/name="shipping" value="(\d+)"/)[1]);
  r = await b.post('/checkout', { ...address, postcode: 'not a postcode', shipping: ship });
  assert.equal(r.status, 422);
  assert.match(r.text, /Enter a UK postcode/);
  assert.equal(stockOf('demo-bootleg-cassette'), 3, 'no stock taken by a failed form');

  r = await b.post('/checkout', { ...address, shipping: ship });
  assert.equal(r.status, 303);
  assert.match(r.location, /^https:\/\/checkout\.stripe\.com\/c\/pay\/cs_test_/);
  assert.equal(stockOf('demo-bootleg-cassette'), 1, 'stock reserved while paying');
  const sessionId = r.location.split('/').pop();
  const call = stripe.calls.find((c) => c.url === '/v1/checkout/sessions');
  assert.match(decodeURIComponent(call.body), /line_items\[0\]\[price_data\]\[unit_amount\]=900/);
  assert.match(decodeURIComponent(call.body), /Postage: Royal Mail Tracked 48/);
  assert.equal(stripe.sessions.get(sessionId).amount_total, 1800 + 350);

  // customer pays; Stripe sends the webhook
  const wh = await stripe.pay(sessionId, { eventId: 'evt_paid_1' });
  assert.equal(wh.status, 200);
  const dup = await stripe.sendEvent('checkout.session.completed', stripe.sessions.get(sessionId), 'evt_paid_1');
  assert.equal(dup.text, 'duplicate');
  const forged = await stripe.sendEvent('checkout.session.completed', stripe.sessions.get(sessionId), 'evt_forged', 'whsec_wrong');
  assert.equal(forged.status, 400);

  const success = stripe.sessions.get(sessionId).success_url.replace('{CHECKOUT_SESSION_ID}', sessionId).replace(/^https?:\/\/[^/]+/, '');
  r = await b.get(success);
  assert.equal(r.status, 200);
  assert.match(r.text, /Thank you/);
  assert.match(r.text, /RF-\d+/);
  paidOrder = db.get("SELECT * FROM orders WHERE payment_status = 'paid' ORDER BY id DESC LIMIT 1");
  assert.equal(paidOrder.total_pence, 2150);
  assert.equal(paidOrder.postcode, 'BS1 4DJ');
  assert.equal((await b.get('/basket')).text.includes('Your basket is empty'), true);

  // emails really "sent" through the Resend mock
  const conf = resend.sent.find((e) => e.subject.includes(paidOrder.number) && e.to[0] === 'buyer@example.test');
  assert.ok(conf, 'confirmation email sent');
  assert.match(conf.text, /Total paid: £21\.50/);

  // automatically put into Click & Drop
  const cdo = [...cd.orders.values()].find((o) => o.orderReference === paidOrder.number);
  assert.ok(cdo, 'order created in Click & Drop');
  assert.equal(cdo.payload.recipient.address.postcode, 'BS1 4DJ');
  assert.equal(cdo.payload.recipient.address.fullName, 'Bea Buyer');
  assert.equal(cdo.payload.billing.address.postcode, 'BS1 4DJ', 'Click & Drop requires a billing address');
  assert.equal(cdo.payload.packages[0].packageFormatIdentifier, 'largeLetter');
  assert.equal(cdo.payload.specialInstructions, 'Leave with neighbour');
  assert.equal(cd.calls[0].auth, 'cd-mock-key');
});

test('admin: label generated is not dispatch; confirming dispatch emails tracking and updates Click & Drop', async () => {
  const a = new Browser();
  assert.equal((await a.get('/admin')).status, 303);
  await a.csrf('/admin/login');
  let r = await a.post('/admin/login', { email: 'owner@example.test', password: 'wrong' });
  assert.equal(r.status, 401);
  r = await a.post('/admin/login', { email: 'owner@example.test', password: 'correct horse battery' });
  assert.equal(r.status, 303);
  const o = db.get('SELECT * FROM orders WHERE id = ?', paidOrder.id);
  assert.equal(o.fulfilment_status, 'sent_to_clickdrop');

  // you print the label in Click & Drop
  const tracking = cd.generateLabel(o.clickdrop_order_id);
  await a.csrf('/admin/post');
  r = await a.post('/admin/post/sync');
  assert.equal(r.status, 303);
  let x = db.get('SELECT * FROM orders WHERE id = ?', o.id);
  assert.equal(x.fulfilment_status, 'label_generated');
  assert.equal(x.tracking_number, tracking);
  assert.equal(resend.sent.filter((e) => /on its way/.test(e.subject)).length, 0, 'no dispatch email for a label');
  r = await a.get(`/admin/orders/${o.id}`);
  assert.match(r.text, /A label is not a dispatch/);

  await a.csrf('/admin/post');
  r = await a.post('/admin/post/dispatch', { 'ids[]': o.id });
  x = db.get('SELECT * FROM orders WHERE id = ?', o.id);
  assert.equal(x.fulfilment_status, 'dispatched');
  const mail = resend.sent.find((e) => /on its way/.test(e.subject));
  assert.ok(mail); assert.match(mail.text, new RegExp(tracking));
  assert.equal(cd.orders.get(o.clickdrop_order_id).status, 'despatched');

  // OBA-only label download is refused on a normal account, clearly
  r = await a.get(`/admin/orders/${o.id}/label.pdf`);
  assert.equal(r.status, 502); assert.match(r.text, /OBA/);

  // partial refund through Stripe (mock)
  await a.csrf(`/admin/orders/${o.id}`);
  r = await a.post(`/admin/orders/${o.id}/refund`, { amount: '5.00', reason: 'Scuffed', notify: '1' });
  assert.equal(stripe.refunds[0].amount, 500);
  x = db.get('SELECT * FROM orders WHERE id = ?', o.id);
  assert.equal(x.payment_status, 'partially_refunded');
  assert.ok(resend.sent.some((e) => /Refund/.test(e.subject)));
  r = await a.post(`/admin/orders/${o.id}/refund`, { amount: '99.00' });
  assert.equal(stripe.refunds.length, 1, 'over-refund blocked before calling Stripe');
});

test('cancelled payment releases stock and expires the Stripe session', async () => {
  const b = new Browser();
  const page = await b.csrf('/product/demo-resin-oddity-one-off');
  await b.post('/basket/add', { variant: variantOn(page.text), qty: 1 });
  await b.csrf('/checkout');
  const ship = Number((await b.get('/checkout')).text.match(/name="shipping" value="(\d+)"/)[1]);
  const r = await b.post('/checkout', { ...address, shipping: ship });
  assert.equal(stockOf('demo-resin-oddity-one-off'), 0);
  // someone else cannot buy the reserved one-off
  const c = new Browser();
  const p2 = await c.csrf('/product/demo-resin-oddity-one-off');
  assert.match(p2.text, /Sold out/);
  const sid = r.location.split('/').pop();
  const o = db.get('SELECT * FROM orders WHERE payment_session_id = ?', sid);
  const back = await b.get(`/checkout/cancelled?order=${o.token}`);
  assert.equal(back.location, '/basket');
  assert.equal(stripe.sessions.get(sid).status, 'expired');
  assert.equal(stockOf('demo-resin-oddity-one-off'), 1);
  assert.equal(db.get('SELECT payment_status FROM orders WHERE id = ?', o.id).payment_status, 'cancelled');
});

test('abandoned checkout is released by the timer job; a late payment is still honoured', async () => {
  const b = new Browser();
  const page = await b.csrf('/product/demo-enamel-pin');
  await b.post('/basket/add', { variant: variantOn(page.text), qty: 2 });
  await b.csrf('/checkout');
  const ship = Number((await b.get('/checkout')).text.match(/name="shipping" value="(\d+)"/)[1]);
  let r = await b.post('/checkout', { ...address, shipping: ship });
  const sid1 = r.location.split('/').pop();
  db.run("UPDATE orders SET reserved_until = '2000-01-01T00:00:00.000Z' WHERE payment_session_id = ?", sid1);
  await app.releaseStaleReservations();
  assert.equal(db.get('SELECT payment_status FROM orders WHERE payment_session_id = ?', sid1).payment_status, 'expired');
  assert.equal(stockOf('demo-enamel-pin'), 12);

  // second attempt: paid at the last moment, job must not cancel it
  r = await b.post('/checkout', { ...address, shipping: ship });
  const sid2 = r.location.split('/').pop();
  await stripe.pay(sid2, { sendWebhook: false });
  db.run("UPDATE orders SET reserved_until = '2000-01-01T00:00:00.000Z' WHERE payment_session_id = ?", sid2);
  await app.releaseStaleReservations();
  assert.equal(db.get('SELECT payment_status FROM orders WHERE payment_session_id = ?', sid2).payment_status, 'paid');
  assert.equal(stockOf('demo-enamel-pin'), 10);
});

test('admin: create a product with sizes and a photo; shop shows "Select options"', async () => {
  const a = new Browser();
  await a.csrf('/admin/login');
  await a.post('/admin/login', { email: 'owner@example.test', password: 'correct horse battery' });
  await a.csrf('/admin/products/new');
  let r = await a.post('/admin/products/new', {
    name: 'Bootleg Hoodie', status: 'active', price: '40', description: 'Heavy.', has_options: '1', option_name: 'Size',
    v_count: '3', v_label_0: 'M', v_stock_0: '2', v_label_1: 'L', v_stock_1: '0', v_price_1: '42.00', v_label_2: '', package_format: 'smallParcel', weight_g: '600',
  });
  assert.equal(r.status, 303);
  const id = Number(r.location.match(/products\/(\d+)/)[1]);
  const jpeg = fs.readFileSync(path.join(__dirname, '..', 'seed', 'demo-images', 'tee-1.jpg')).toString('base64');
  await a.csrf(`/admin/products/${id}`);
  r = await a.go('POST', `/admin/products/${id}/images`, { json: { main: 'data:image/jpeg;base64,' + jpeg, thumb: jpeg, width: 1200, height: 1200 }, headers: { 'X-CSRF-Token': a.token } });
  assert.equal(JSON.parse(r.text).ok, true);
  r = await a.go('POST', `/admin/products/${id}/images`, { json: { main: Buffer.from('<svg onload=alert(1)>').toString('base64') }, headers: { 'X-CSRF-Token': a.token } });
  assert.equal(JSON.parse(r.text).ok, false, 'non-images rejected');
  const shop = await new Browser().get('/shop');
  assert.match(shop.text, /Bootleg Hoodie/);
  assert.match(shop.text, /From £40\.00/);
  assert.match(shop.text, /Select options/);
  const pp = await new Browser().get('/product/bootleg-hoodie');
  assert.match(pp.text, /opt--out/);
  assert.match(pp.text, /\/uploads\/p\d+\/[\w-]+\.jpg/);
});

test('forms without the security token are refused', async () => {
  const b = new Browser();
  await b.get('/');
  const r = await b.go('POST', '/basket/add', { form: { variant: '1', qty: '1' } });
  assert.equal(r.status, 403);
});

test('admin backup downloads a complete, restorable archive', async () => {
  const a = new Browser();
  await a.csrf('/admin/login');
  await a.post('/admin/login', { email: 'owner@example.test', password: 'correct horse battery' });
  const h = { Cookie: Object.entries(a.cookies).map(([k, v]) => `${k}=${v}`).join('; ') };
  const r = await fetch(base + '/admin/settings/backup', { headers: h });
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-disposition'), /rat-factory-backup-\d{4}-\d{2}-\d{2}\.tar\.gz/);
  const buf = Buffer.from(await r.arrayBuffer());
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rf-restore-'));
  fs.writeFileSync(path.join(dir, 'b.tar.gz'), buf);
  require('child_process').execFileSync('tar', ['-xzf', 'b.tar.gz'], { cwd: dir });
  assert.ok(fs.existsSync(path.join(dir, 'README.txt')));
  const { DatabaseSync } = require('node:sqlite');
  const copy = new DatabaseSync(path.join(dir, 'shop.db'));
  assert.equal(copy.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  assert.equal(copy.prepare('SELECT COUNT(*) AS n FROM products').get().n, db.get('SELECT COUNT(*) AS n FROM products').n);
  assert.equal(copy.prepare('SELECT COUNT(*) AS n FROM orders').get().n, db.get('SELECT COUNT(*) AS n FROM orders').n);
  const img = db.get('SELECT file FROM images LIMIT 1').file;
  assert.ok(fs.existsSync(path.join(dir, 'uploads', img)), 'photos included');
  assert.ok(db.getSetting('last_backup_at', null), 'backup time recorded');
  // not available without logging in
  const anon = await fetch(base + '/admin/settings/backup', { redirect: 'manual' });
  assert.equal(anon.status, 303);
});
