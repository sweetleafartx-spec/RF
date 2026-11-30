'use strict';
// Orders: created from a basket at checkout. Stock is taken (reserved) the
// moment checkout starts, so two people can never pay for the same last item.
// Unpaid reservations are released when payment is cancelled or times out.

const { get, all, run, tx, now, getSetting } = require('./db');
const cart = require('./cart');
const shipping = require('./shipping');
const catalog = require('./catalog');
const { randomId } = require('./util');

const RESERVE_MINUTES = 35; // Stripe Checkout sessions last 30 min; keep stock a little longer

class UserError extends Error {}

const listeners = {};
function on(evt, fn) { (listeners[evt] = listeners[evt] || []).push(fn); }
async function emit(evt, ...args) {
  for (const fn of listeners[evt] || []) {
    try { await fn(...args); } catch (err) { console.error(`[${evt}] listener failed:`, err); }
  }
}

function addEvent(orderId, kind, message) {
  run('INSERT INTO order_events(order_id, created_at, kind, message) VALUES(?,?,?,?)', orderId, now(), kind, message);
}

function hydrate(o) {
  if (!o) return null;
  o.items = all('SELECT * FROM order_items WHERE order_id = ? ORDER BY id', o.id);
  o.events = all('SELECT * FROM order_events WHERE order_id = ? ORDER BY id', o.id);
  o.refunds = all('SELECT * FROM refunds WHERE order_id = ? ORDER BY id', o.id);
  o.refundable = Math.max(0, o.total_pence - o.refunded_pence);
  o.isPaid = ['paid', 'partially_refunded', 'refunded'].includes(o.payment_status);
  return o;
}
const getOrder = (id) => hydrate(get('SELECT * FROM orders WHERE id = ?', id));
const getOrderByToken = (token) => hydrate(get('SELECT * FROM orders WHERE token = ?', String(token || '')));
const getOrderBySession = (sid) => hydrate(get('SELECT * FROM orders WHERE payment_session_id = ?', sid));

/**
 * Turn a basket into an order and reserve its stock.
 * customer: { email, name, phone, address1, address2, city, county, postcode, country, note }
 */
function createFromCart(cartId, customer, shippingMethodId) {
  const d = cart.details(cartId);
  if (!d.lines.length) throw new UserError('Your basket is empty.');
  if (d.hasProblems) throw new UserError('Some items in your basket have changed — please check your basket.');
  const option = shipping.optionsFor(d.lines, customer.country, d.subtotal).find((m) => m.id === Number(shippingMethodId));
  if (!option) throw new UserError('Please choose a delivery option.');

  return tx(() => {
    for (const l of d.lines) {
      const r = run('UPDATE variants SET stock = stock - ? WHERE id = ? AND stock >= ?', l.qty, l.variantId, l.qty);
      if (Number(r.changes) !== 1) {
        const left = catalog.getVariant(l.variantId)?.stock ?? 0;
        throw new UserError(left > 0
          ? `Sorry — only ${left} of “${l.product.name}” left now. Please check your basket.`
          : `Sorry — “${l.product.name}” has just sold out.`);
      }
    }
    const t = now();
    const reserved = new Date(Date.now() + RESERVE_MINUTES * 60000).toISOString();
    const total = d.subtotal + option.price;
    const r = run(`INSERT INTO orders(token, payment_status, email, name, phone, address1, address2, city, county, postcode, country,
        customer_note, shipping_method_id, shipping_name, shipping_service_code, package_format, weight_g,
        subtotal_pence, shipping_pence, total_pence, reserved_until, stock_held, cart_id, created_at)
        VALUES(?, 'awaiting_payment', ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?)`,
      randomId(16), customer.email, customer.name, customer.phone || '', customer.address1, customer.address2 || '',
      customer.city, customer.county || '', customer.postcode, customer.country || 'GB', customer.note || '',
      option.id, option.name, option.service_code || '', option.parcel.format, option.parcel.weight_g,
      d.subtotal, option.price, total, reserved, cartId, t);
    const id = Number(r.lastInsertRowid);
    run('UPDATE orders SET number = ? WHERE id = ?', `RF-${1000 + id}`, id);
    for (const l of d.lines) {
      run(`INSERT INTO order_items(order_id, product_id, variant_id, name, option_label, sku, unit_pence, qty, weight_g)
           VALUES(?,?,?,?,?,?,?,?,?)`, id, l.product.id, l.variantId, l.product.name, l.optionLabel, l.variant.sku || '',
      l.unit, l.qty, l.product.weight_g || 0);
    }
    addEvent(id, 'created', `Checkout started — stock reserved until payment (${RESERVE_MINUTES} min).`);
    return getOrder(id);
  });
}

/** Record a successful payment. Safe to call more than once. */
async function markPaid(orderId, { mode, sessionId, paymentIntentId } = {}) {
  const result = tx(() => {
    const o = get('SELECT * FROM orders WHERE id = ?', orderId);
    if (!o) throw new Error('Order not found');
    if (['paid', 'partially_refunded', 'refunded'].includes(o.payment_status)) return { already: true };
    let conflict = 0;
    if (!o.stock_held) {
      // The reservation had lapsed (e.g. a very slow payment). Take the stock again.
      for (const it of all('SELECT * FROM order_items WHERE order_id = ?', o.id)) {
        const r = run('UPDATE variants SET stock = stock - ? WHERE id = ? AND stock >= ?', it.qty, it.variant_id, it.qty);
        if (Number(r.changes) !== 1) {
          conflict = 1;
          run('UPDATE variants SET stock = 0 WHERE id = ?', it.variant_id);
        }
      }
    }
    run(`UPDATE orders SET payment_status = 'paid', paid_at = ?, payment_mode = COALESCE(?, payment_mode),
         payment_session_id = COALESCE(?, payment_session_id), payment_intent_id = COALESCE(?, payment_intent_id),
         reserved_until = NULL, stock_held = 1, stock_conflict = ?, cancelled_at = NULL WHERE id = ?`,
    now(), mode || null, sessionId || null, paymentIntentId || null, conflict, o.id);
    addEvent(o.id, 'paid', `Payment received${mode === 'simulated' ? ' (SIMULATED — no real money)' : mode === 'test' ? ' (Stripe TEST mode)' : ''}.`);
    if (conflict) addEvent(o.id, 'warning', 'Paid after the stock hold expired and some items had sold to someone else. Check stock — you may need to refund.');
    if (o.cart_id) cart.clear(o.cart_id);
    return { already: false };
  });
  if (!result.already) {
    if (getSetting('auto_archive_sold_out', false)) catalog.archiveSoldOut();
    await emit('order.paid', getOrder(orderId));
  }
  return getOrder(orderId);
}

/** Give back the stock of an unpaid order (cancelled at payment, or timed out). */
function release(orderId, status = 'cancelled', why = '') {
  return tx(() => {
    const o = get('SELECT * FROM orders WHERE id = ?', orderId);
    if (!o || o.payment_status !== 'awaiting_payment') return false;
    if (o.stock_held) {
      for (const it of all('SELECT * FROM order_items WHERE order_id = ?', o.id)) catalog.adjustStock(it.variant_id, it.qty);
    }
    run('UPDATE orders SET payment_status = ?, stock_held = 0, reserved_until = NULL, cancelled_at = ? WHERE id = ?', status, now(), o.id);
    addEvent(o.id, status, why || (status === 'expired' ? 'Payment not completed in time — reserved stock released.' : 'Payment cancelled — reserved stock released.'));
    return true;
  });
}

function setPaymentSession(orderId, sessionId, mode) {
  run('UPDATE orders SET payment_session_id = ?, payment_mode = ? WHERE id = ?', sessionId, mode, orderId);
}

/** Put refunded items back into stock (once per item). */
function restockItems(orderId) {
  tx(() => {
    for (const it of all('SELECT * FROM order_items WHERE order_id = ? AND restocked = 0', orderId)) {
      if (it.variant_id && catalog.getVariant(it.variant_id)) catalog.adjustStock(it.variant_id, it.qty);
      run('UPDATE order_items SET restocked = 1 WHERE id = ?', it.id);
    }
  });
}

function recordRefund(orderId, { amount, reason, providerRef, mode, restock }) {
  return tx(() => {
    const o = get('SELECT * FROM orders WHERE id = ?', orderId);
    run('INSERT INTO refunds(order_id, amount_pence, reason, provider_ref, mode, restocked, created_at) VALUES(?,?,?,?,?,?,?)',
      orderId, amount, reason || '', providerRef || '', mode || '', restock ? 1 : 0, now());
    const refunded = o.refunded_pence + amount;
    const status = refunded >= o.total_pence ? 'refunded' : 'partially_refunded';
    run('UPDATE orders SET refunded_pence = ?, payment_status = ? WHERE id = ?', refunded, status, orderId);
    if (restock) restockItems(orderId);
    return getOrder(orderId);
  });
}

const TABS = {
  to_post: "payment_status IN ('paid','partially_refunded') AND fulfilment_status IN ('unfulfilled','sent_to_clickdrop')",
  labelled: "payment_status IN ('paid','partially_refunded') AND fulfilment_status = 'label_generated'",
  dispatched: "fulfilment_status = 'dispatched'",
  awaiting: "payment_status = 'awaiting_payment'",
  refunded: "payment_status IN ('refunded','partially_refunded')",
  cancelled: "payment_status IN ('cancelled','expired')",
  paid: "payment_status IN ('paid','partially_refunded','refunded')",
  all: '1=1',
};

function listOrders({ tab = 'paid', q = '', limit = 100, offset = 0 } = {}) {
  const where = [TABS[tab] || TABS.paid];
  const params = [];
  if (q) {
    where.push('(number LIKE ? OR name LIKE ? OR email LIKE ? OR postcode LIKE ? OR tracking_number LIKE ?)');
    const like = `%${q}%`;
    params.push(like, like, like, like, like);
  }
  return all(`SELECT * FROM orders WHERE ${where.join(' AND ')} ORDER BY id DESC LIMIT ? OFFSET ?`, ...params, limit, offset)
    .map((o) => { o.itemCount = get('SELECT SUM(qty) AS n FROM order_items WHERE order_id = ?', o.id).n || 0; return o; });
}
function countOrders(tab) { return get(`SELECT COUNT(*) AS n FROM orders WHERE ${TABS[tab] || TABS.paid}`).n; }

function staleReservations() {
  return all("SELECT * FROM orders WHERE payment_status = 'awaiting_payment' AND reserved_until IS NOT NULL AND reserved_until < ?", now());
}

module.exports = {
  UserError, on, emit, addEvent, getOrder, getOrderByToken, getOrderBySession, createFromCart, markPaid, release,
  setPaymentSession, restockItems, recordRefund, listOrders, countOrders, staleReservations, RESERVE_MINUTES,
};
