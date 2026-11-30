'use strict';
// Card payments.
//  - Stripe Checkout when STRIPE_SECRET_KEY is set (test or live keys).
//  - Otherwise a SIMULATOR: a clearly labelled page with "simulate success /
//    cancel" buttons. It never asks for card details and never takes money.

const crypto = require('crypto');
const config = require('./config');
const { get, run, now } = require('./db');
const { randomId } = require('./util');

const mode = () => config.modes.payments; // 'simulated' | 'test' | 'live'

// ---- Stripe REST helpers ---------------------------------------------------
function flatten(obj, prefix = '', out = []) {
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (Array.isArray(v)) v.forEach((item, i) => (typeof item === 'object' ? flatten(item, `${key}[${i}]`, out) : out.push([`${key}[${i}]`, item])));
    else if (typeof v === 'object') flatten(v, key, out);
    else out.push([key, v]);
  }
  return out;
}
const encodeForm = (obj) => flatten(obj).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');

async function stripe(method, path, params, idempotencyKey) {
  const headers = { Authorization: `Bearer ${config.stripe.secretKey}` };
  let body;
  if (params && method !== 'GET') {
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
    body = encodeForm(params);
  }
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  const res = await fetch(config.stripe.apiBase + path, { method, headers, body, signal: AbortSignal.timeout(20000) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(json.error?.message || `Stripe error (HTTP ${res.status})`);
    err.status = res.status; err.stripe = json.error;
    throw err;
  }
  return json;
}

// Verify the Stripe-Signature header on a webhook (HMAC-SHA256, 5 min tolerance).
function verifyStripeSignature(rawBody, header, secret, toleranceSec = 300, nowSec = Math.floor(Date.now() / 1000)) {
  if (!header || !secret) return false;
  let t = null;
  const sigs = [];
  for (const part of String(header).split(',')) {
    const [k, v] = part.split('=');
    if (k === 't') t = Number(v);
    if (k === 'v1' && v) sigs.push(v);
  }
  if (!t || !sigs.length) return false;
  if (Math.abs(nowSec - t) > toleranceSec) return false;
  const expected = crypto.createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex');
  const exp = Buffer.from(expected, 'hex');
  return sigs.some((s) => {
    const b = Buffer.from(s, 'hex');
    return b.length === exp.length && crypto.timingSafeEqual(b, exp);
  });
}

// ---- Provider interface ----------------------------------------------------
/** Start a payment. Returns { sessionId, url }. */
async function createCheckout(order) {
  if (mode() === 'simulated') {
    const sessionId = 'sim_cs_' + randomId(12);
    run('INSERT INTO sim_payments(session_id, order_id, amount_pence, status, created_at) VALUES(?,?,?,?,?)',
      sessionId, order.id, order.total_pence, 'open', now());
    return { sessionId, url: `/checkout/simulated/${sessionId}` };
  }
  const base = config.baseUrl;
  const items = order.items.map((it) => ({
    quantity: it.qty,
    price_data: {
      currency: 'gbp',
      unit_amount: it.unit_pence,
      product_data: { name: it.name + (it.option_label ? ` — ${it.option_label}` : '') },
    },
  }));
  if (order.shipping_pence > 0) {
    items.push({ quantity: 1, price_data: { currency: 'gbp', unit_amount: order.shipping_pence, product_data: { name: `Postage: ${order.shipping_name}` } } });
  }
  const session = await stripe('POST', '/v1/checkout/sessions', {
    mode: 'payment',
    line_items: items,
    customer_email: order.email,
    client_reference_id: String(order.id),
    locale: 'en-GB',
    success_url: `${base}/checkout/complete?order=${order.token}&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${base}/checkout/cancelled?order=${order.token}`,
    expires_at: Math.floor(Date.now() / 1000) + 31 * 60,
    metadata: { order_id: String(order.id), order_number: order.number },
    payment_intent_data: {
      description: `Rat Factory order ${order.number}`,
      metadata: { order_id: String(order.id), order_number: order.number },
    },
  }, `checkout-${order.token}`);
  return { sessionId: session.id, url: session.url };
}

/** Ask the provider how a payment session ended up. */
async function checkSession(sessionId) {
  if (!sessionId) return { status: 'unknown' };
  if (sessionId.startsWith('sim_')) {
    const s = get('SELECT * FROM sim_payments WHERE session_id = ?', sessionId);
    if (!s) return { status: 'unknown' };
    return { status: s.status, paid: s.status === 'complete', paymentIntentId: s.payment_intent };
  }
  const s = await stripe('GET', `/v1/checkout/sessions/${encodeURIComponent(sessionId)}`);
  const pi = typeof s.payment_intent === 'string' ? s.payment_intent : s.payment_intent?.id;
  return { status: s.status, paid: s.payment_status === 'paid', paymentIntentId: pi || null };
}

/** Stop a session being paid (used when stock is released). */
async function expireSession(sessionId) {
  if (!sessionId) return;
  if (sessionId.startsWith('sim_')) {
    run("UPDATE sim_payments SET status = 'expired' WHERE session_id = ? AND status = 'open'", sessionId);
    return;
  }
  try { await stripe('POST', `/v1/checkout/sessions/${encodeURIComponent(sessionId)}/expire`); } catch (err) {
    if (err.status !== 400) throw err; // 400 = already complete/expired
  }
}

/** Refund part or all of a payment. Returns { id, mode }. */
async function refund(order, amountPence) {
  if (!order.payment_intent_id) throw new Error('No payment reference stored for this order.');
  if (order.payment_intent_id.startsWith('sim_')) {
    return { id: 'sim_re_' + randomId(10), mode: 'simulated' };
  }
  const r = await stripe('POST', '/v1/refunds', {
    payment_intent: order.payment_intent_id,
    amount: amountPence,
    metadata: { order_number: order.number },
  }, `refund-${order.id}-${order.refunded_pence}-${amountPence}`);
  return { id: r.id, mode: mode() };
}

/** Simulator: pretend the customer paid. */
function simulateComplete(sessionId) {
  const s = get('SELECT * FROM sim_payments WHERE session_id = ?', sessionId);
  if (!s || s.status !== 'open') return null;
  const pi = 'sim_pi_' + randomId(10);
  run("UPDATE sim_payments SET status = 'complete', payment_intent = ? WHERE session_id = ?", pi, sessionId);
  return { orderId: s.order_id, paymentIntentId: pi };
}

module.exports = { mode, createCheckout, checkSession, expireSession, refund, simulateComplete, verifyStripeSignature, encodeForm, stripe };
