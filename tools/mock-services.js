'use strict';
// Local stand-ins for Stripe, Royal Mail Click & Drop and Resend, written from
// their published API documentation. Used by the automated tests to exercise
// the shop's real integration code without accounts or network access.
// They are NOT the real services: passing these tests proves the shop sends
// and reads the documented formats, not that a live account is set up.

const http = require('http');
const crypto = require('crypto');

function readBody(req) {
  return new Promise((resolve) => { const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => resolve(Buffer.concat(c).toString('utf8'))); });
}
function json(res, status, obj) { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); }
const listen = (srv) => new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv.address().port)));
const rid = (p) => p + crypto.randomBytes(8).toString('hex');

// ---------------------------------------------------------------- Stripe -----
function parseStripeForm(body) {
  const out = {};
  for (const [k, v] of new URLSearchParams(body)) out[k] = v;
  return out;
}
async function startStripe({ secretKey = 'sk_test_mock', webhookSecret = 'whsec_mock' } = {}) {
  const sessions = new Map();
  const refunds = [];
  const calls = [];
  let webhookUrl = null;
  const srv = http.createServer(async (req, res) => {
    const body = await readBody(req);
    calls.push({ method: req.method, url: req.url, body });
    if (req.headers.authorization !== `Bearer ${secretKey}`) return json(res, 401, { error: { message: 'Invalid API Key provided' } });
    const f = parseStripeForm(body);
    let m;
    if (req.method === 'POST' && req.url === '/v1/checkout/sessions') {
      const missing = ['mode', 'success_url', 'cancel_url', 'line_items[0][quantity]', 'line_items[0][price_data][currency]', 'line_items[0][price_data][unit_amount]']
        .filter((k) => !(k in f));
      if (missing.length) return json(res, 400, { error: { message: `Missing ${missing.join(', ')}` } });
      if (!f.success_url.includes('{CHECKOUT_SESSION_ID}')) return json(res, 400, { error: { message: 'success_url should contain {CHECKOUT_SESSION_ID}' } });
      if (f.expires_at && Number(f.expires_at) < Date.now() / 1000 + 30 * 60 - 5) return json(res, 400, { error: { message: 'expires_at must be at least 30 minutes away' } });
      let total = 0;
      for (let i = 0; `line_items[${i}][quantity]` in f; i++) total += Number(f[`line_items[${i}][quantity]`]) * Number(f[`line_items[${i}][price_data][unit_amount]`]);
      const id = rid('cs_test_');
      const s = { id, object: 'checkout.session', url: `https://checkout.stripe.com/c/pay/${id}`, status: 'open', payment_status: 'unpaid', amount_total: total,
        currency: 'gbp', customer_email: f.customer_email, client_reference_id: f.client_reference_id, payment_intent: null,
        metadata: { order_id: f['metadata[order_id]'], order_number: f['metadata[order_number]'] }, success_url: f.success_url };
      sessions.set(id, s);
      return json(res, 200, s);
    }
    if (req.method === 'GET' && (m = req.url.match(/^\/v1\/checkout\/sessions\/([\w]+)$/))) {
      const s = sessions.get(m[1]);
      return s ? json(res, 200, s) : json(res, 404, { error: { message: 'No such checkout.session' } });
    }
    if (req.method === 'POST' && (m = req.url.match(/^\/v1\/checkout\/sessions\/([\w]+)\/expire$/))) {
      const s = sessions.get(m[1]);
      if (!s) return json(res, 404, { error: { message: 'No such checkout.session' } });
      if (s.status !== 'open') return json(res, 400, { error: { message: `Only open sessions can be expired (status: ${s.status})` } });
      s.status = 'expired';
      return json(res, 200, s);
    }
    if (req.method === 'POST' && req.url === '/v1/refunds') {
      const s = [...sessions.values()].find((x) => x.payment_intent === f.payment_intent);
      if (!s) return json(res, 400, { error: { message: 'No such payment_intent' } });
      const already = refunds.filter((r) => r.payment_intent === f.payment_intent).reduce((a, r) => a + r.amount, 0);
      const amount = Number(f.amount || s.amount_total - already);
      if (amount + already > s.amount_total) return json(res, 400, { error: { message: 'Refund amount is greater than unrefunded amount' } });
      const r = { id: rid('re_'), object: 'refund', amount, payment_intent: f.payment_intent, status: 'succeeded' };
      refunds.push(r);
      return json(res, 200, r);
    }
    json(res, 404, { error: { message: `Unrecognized request URL (${req.method}: ${req.url})` } });
  });
  const port = await listen(srv);

  // Test helper: the customer pays on Stripe; Stripe then calls the webhook.
  async function pay(sessionId, { sendWebhook = true, eventId } = {}) {
    const s = sessions.get(sessionId);
    s.status = 'complete'; s.payment_status = 'paid'; s.payment_intent = rid('pi_');
    if (sendWebhook && webhookUrl) return sendEvent('checkout.session.completed', s, eventId);
    return null;
  }
  async function sendEvent(type, object, eventId = rid('evt_'), secret = webhookSecret) {
    const payload = JSON.stringify({ id: eventId, object: 'event', type, data: { object } });
    const t = Math.floor(Date.now() / 1000);
    const sig = crypto.createHmac('sha256', secret).update(`${t}.${payload}`).digest('hex');
    const r = await fetch(webhookUrl, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Stripe-Signature': `t=${t},v1=${sig}` }, body: payload });
    return { status: r.status, text: await r.text() };
  }
  return { port, base: `http://127.0.0.1:${port}`, sessions, refunds, calls, pay, sendEvent, setWebhookUrl: (u) => { webhookUrl = u; }, close: () => srv.close() };
}

// ---------------------------------------------------------- Click & Drop -----
async function startClickDrop({ apiKey = 'cd-mock-key', oba = false } = {}) {
  const orders = new Map();
  const calls = [];
  let next = 5001;
  let recent = [];
  const srv = http.createServer(async (req, res) => {
    const body = await readBody(req);
    calls.push({ method: req.method, url: req.url, body, auth: req.headers.authorization });
    // Royal Mail: "Accounts are limited to 2 API calls per second"
    const now = Date.now();
    recent = recent.filter((t) => now - t < 1000);
    recent.push(now);
    if (recent.length > 2) return json(res, 429, { message: 'Too many requests' });
    if (req.headers.authorization !== apiKey) return json(res, 401, { code: 'Unauthorized', message: 'Invalid API key' });
    const url = new URL(req.url, 'http://x');
    const p = decodeURIComponent(url.pathname);
    let m;
    if (req.method === 'POST' && p === '/api/v1/orders') {
      let data;
      try { data = JSON.parse(body); } catch { return json(res, 400, { message: 'Invalid JSON' }); }
      const createdOrders = []; const failedOrders = [];
      for (const o of data.items || []) {
        const errors = [];
        const a = o.recipient?.address || {};
        if (!a.addressLine1) errors.push({ errorCode: 1, errorMessage: 'addressLine1 required', fields: [{ fieldName: 'addressLine1' }] });
        if (!a.city) errors.push({ errorCode: 1, errorMessage: 'city required', fields: [{ fieldName: 'city' }] });
        if (!a.countryCode || a.countryCode.length > 3) errors.push({ errorCode: 1, errorMessage: 'countryCode required', fields: [{ fieldName: 'countryCode' }] });
        // The real API rejects orders without a billing address (seen live, 30 Nov 2026).
        const b = o.billing?.address || {};
        if (!b.addressLine1 || !b.city || !(b.fullName || b.companyName)) errors.push({ errorCode: 1, errorMessage: "'City' is required when 'AddressBookReference' is not provided [Billing.Address.City]" });
        if (b.countryCode === 'GB' && !b.postcode) errors.push({ errorCode: 1, errorMessage: 'Billing address postcode is required for UK orders [Billing.Address.Postcode]' });
        if (!o.orderDate || o.subtotal == null || o.shippingCostCharged == null || o.total == null) errors.push({ errorCode: 2, errorMessage: 'orderDate, subtotal, shippingCostCharged, total required' });
        if ((o.orderReference || '').length > 40) errors.push({ errorCode: 3, errorMessage: 'orderReference too long' });
        for (const pk of o.packages || []) {
          if (!(pk.weightInGrams >= 1 && pk.weightInGrams <= 30000)) errors.push({ errorCode: 4, errorMessage: 'weightInGrams 1-30000' });
          if (!['letter', 'largeLetter', 'smallParcel', 'mediumParcel', 'largeParcel', 'parcel', 'documents', 'undefined'].includes(pk.packageFormatIdentifier)) errors.push({ errorCode: 5, errorMessage: 'packageFormatIdentifier invalid' });
        }
        if (errors.length) { failedOrders.push({ order: o, errors }); continue; }
        const id = next++;
        const rec = { orderIdentifier: id, orderReference: o.orderReference, createdOn: new Date().toISOString(), orderDate: o.orderDate, payload: o, status: 'new' };
        orders.set(id, rec);
        createdOrders.push({ orderIdentifier: id, orderReference: o.orderReference, createdOn: rec.createdOn, orderDate: o.orderDate });
      }
      return json(res, 200, { successCount: createdOrders.length, errorsCount: failedOrders.length, createdOrders, failedOrders });
    }
    if (req.method === 'GET' && p === '/api/v1/orders') return json(res, 200, { orders: [], continuationToken: null });
    if (req.method === 'GET' && p === '/api/v1/services') {
      return json(res, 200, [{ carrierGuid: '11111111-1111-1111-1111-111111111111', shippingAccountName: 'Mock account', services: [
        { carrierServiceGuid: '22222222-2222-2222-2222-222222222222', serviceName: 'Royal Mail Tracked 48', serviceCode: 'MOCK48' }] }]);
    }
    if (req.method === 'PUT' && p === '/api/v1/orders/status') {
      const data = JSON.parse(body || '{}');
      const updatedOrders = []; const errors = [];
      for (const it of data.items || []) {
        const o = orders.get(Number(it.orderIdentifier));
        if (!o) { errors.push({ orderIdentifier: it.orderIdentifier, code: 'NotFound', message: 'Order not found' }); continue; }
        if (!['new', 'despatched', 'despatchedByOtherCourier'].includes(it.status)) { errors.push({ orderIdentifier: o.orderIdentifier, code: 'InvalidStatus', message: 'Invalid status' }); continue; }
        o.status = it.status;
        if (it.status === 'despatched') o.shippedOn = it.despatchDate || new Date().toISOString();
        updatedOrders.push({ orderIdentifier: o.orderIdentifier, orderReference: o.orderReference, status: o.status });
      }
      return json(res, 200, { updatedOrders, errors });
    }
    if (req.method === 'GET' && (m = p.match(/^\/api\/v1\/orders\/([^/]+)\/label$/))) {
      if (!oba) return json(res, 403, { message: 'Reserved for OBA customers only' });
      res.writeHead(200, { 'Content-Type': 'application/pdf' });
      return res.end('%PDF-1.4 mock label');
    }
    if (req.method === 'GET' && (m = p.match(/^\/api\/v1\/orders\/([^/]+)$/))) {
      const ids = m[1].split(';').filter(Boolean);
      if (ids.length > 100) return json(res, 400, { message: 'Maximum 100 identifiers' });
      const out = ids.map((x) => orders.get(Number(x))).filter(Boolean).map((o) => ({
        orderIdentifier: o.orderIdentifier, orderReference: o.orderReference, createdOn: o.createdOn, orderDate: o.orderDate,
        printedOn: o.printedOn, shippedOn: o.shippedOn, trackingNumber: o.trackingNumber,
      }));
      return json(res, 200, out);
    }
    json(res, 404, { message: 'Not found' });
  });
  const port = await listen(srv);
  // Test helper: you buy postage + print in Click & Drop
  function generateLabel(id) {
    const o = orders.get(Number(id));
    o.trackingNumber = 'TT' + String(100000000 + id) + 'GB';
    o.printedOn = new Date().toISOString();
    o.status = 'labelGenerated';
    return o.trackingNumber;
  }
  return { port, base: `http://127.0.0.1:${port}/api/v1`, orders, calls, generateLabel, close: () => srv.close() };
}

// ---------------------------------------------------------------- Resend -----
async function startResend({ apiKey = 're_mock' } = {}) {
  const sent = [];
  const srv = http.createServer(async (req, res) => {
    const body = await readBody(req);
    if (req.headers.authorization !== `Bearer ${apiKey}`) return json(res, 401, { message: 'API key is invalid' });
    if (req.method === 'POST' && req.url === '/emails') {
      const e = JSON.parse(body);
      if (!e.from || !e.to || !e.subject || !(e.html || e.text)) return json(res, 422, { message: 'Missing required field' });
      const id = rid('em_');
      sent.push({ id, ...e });
      return json(res, 200, { id });
    }
    json(res, 404, { message: 'Not found' });
  });
  const port = await listen(srv);
  return { port, base: `http://127.0.0.1:${port}`, sent, close: () => srv.close() };
}

module.exports = { startStripe, startClickDrop, startResend };
