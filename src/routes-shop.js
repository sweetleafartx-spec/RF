'use strict';
// Storefront routes: browsing, basket, guest checkout, payment return, webhooks.

const config = require('./config');
const { get, all, getSetting } = require('./db');
const catalog = require('./catalog');
const cart = require('./cart');
const shipping = require('./shipping');
const orders = require('./orders');
const payments = require('./payments');
const views = require('./views/shop');
const { send, redirect, cookie } = require('./web');
const { validEmail, validUKPostcode, formatUKPostcode } = require('./util');
const { run, now } = require('./db');

function setFlash(res, type, message) {
  cookie(res, 'rf_flash', JSON.stringify({ type, message }), { maxAge: 60 });
}

const wantsJson = (req) => String(req.headers.accept || '').includes('application/json');
const sendPage = (req, res, html, status = 200) => send(req, res, status, String(html));

module.exports = function shopRoutes(router) {
  router.get('/', (req, res, ctx) => {
    const n = Math.max(3, Math.min(24, Number(getSetting('new_count', 6)) || 6));
    const products = catalog.listProducts({ status: 'active', limit: n });
    const fid = getSetting('featured_product_id', null);
    const featured = fid ? catalog.getProduct(fid) : null;
    sendPage(req, res, views.home(ctx, {
      products,
      featured: featured && featured.status !== 'draft' ? featured : products.find((p) => p.cover) || null,
      heroImage: getSetting('hero_image', null),
    }));
  });

  router.get('/shop', (req, res, ctx) => {
    const sort = ['newest', 'price_low', 'price_high', 'name'].includes(req.query.sort) ? req.query.sort : 'newest';
    let products = catalog.listProducts({ status: 'active', order: sort });
    const categories = [...new Set(products.map((p) => p.category).filter(Boolean))].sort();
    const category = categories.includes(req.query.category) ? req.query.category : '';
    if (category) products = products.filter((p) => p.category === category);
    // in-stock first, sold-out at the end
    products.sort((a, b) => Number(a.soldOut) - Number(b.soldOut));
    sendPage(req, res, views.shop(ctx, { products, categories, category, sort }));
  });

  router.get('/search', (req, res, ctx) => {
    const q = String(req.query.q || '').trim().slice(0, 80);
    ctx.q = q;
    const products = q ? catalog.listProducts({ status: 'active', q }) : [];
    const archived = q ? catalog.listProducts({ status: 'archived', q, order: 'archived' }) : [];
    sendPage(req, res, views.search(ctx, { q, products, archived }));
  });

  router.get('/archive', (req, res, ctx) => {
    sendPage(req, res, views.archive(ctx, { products: catalog.listProducts({ status: 'archived', order: 'archived' }) }));
  });

  router.get('/product/:slug', (req, res, ctx) => {
    const p = catalog.getProductBySlug(req.params.slug);
    if (!p || (p.status === 'draft' && !ctx.isAdmin)) return sendPage(req, res, views.notFound(ctx), 404);
    const related = p.status === 'active'
      ? catalog.listProducts({ status: 'active', limit: 12 }).filter((x) => x.id !== p.id && !x.soldOut).slice(0, 3)
      : [];
    sendPage(req, res, views.product(ctx, { p, postageFrom: shipping.fromPriceFor(p), related, intl: shipping.intlEnabled(), abroad: shipping.intlAvailable([{ product: p, qty: 1 }]), quote: shipping.abroadNeedsQuote(p) }));
  });

  const pages = {
    about: ['about_heading', 'about_body', 'About'],
    delivery: [null, 'delivery_body', 'Delivery'],
    returns: [null, 'returns_body', 'Returns'],
    privacy: [null, 'privacy_body', 'Privacy'],
    terms: [null, 'terms_body', 'Terms'],
  };
  for (const [slug, [headKey, bodyKey, fallback]] of Object.entries(pages)) {
    router.get(`/${slug}`, (req, res, ctx) => sendPage(req, res, views.textPage(ctx, {
      title: (headKey && getSetting(headKey, fallback)) || fallback, text: getSetting(bodyKey, ''), page: slug,
    })));
  }
  router.get('/contact', (req, res, ctx) => {
    const email = getSetting('contact_email', '');
    const business = getSetting('business_details', '');
    sendPage(req, res, views.textPage(ctx, { title: 'Contact', page: 'contact',
      text: `Email: ${email}\n\nWe usually reply within two working days.${business ? `\n\n## Postal address\n\n${business}` : ''}` }));
  });

  // ---- basket -------------------------------------------------------------
  router.get('/basket', (req, res, ctx) => {
    const d = cart.details(req.cartId);
    const opts = d.lines.length ? shipping.optionsFor(d.lines, 'GB', d.subtotal) : [];
    sendPage(req, res, views.basket(ctx, { d, postageFrom: opts.length ? Math.min(...opts.map((o) => o.price)) : null }));
  });

  router.post('/basket/add', (req, res) => {
    const r = req.body.variant ? cart.add(req.cartId, Number(req.body.variant), req.body.qty) : { ok: false, message: 'Please choose an option first.' };
    if (wantsJson(req)) return send(req, res, r.ok ? 200 : 409, JSON.stringify({ ...r, count: cart.count(req.cartId) }), 'application/json');
    setFlash(res, r.ok ? 'ok' : 'error', r.message);
    const back = req.headers.referer && new URL(req.headers.referer, config.baseUrl).pathname;
    redirect(res, r.ok ? '/basket' : back && back.startsWith('/') ? back : '/basket');
  });

  router.post('/basket/update', (req, res) => {
    const qty = req.body.set != null && req.body.set !== '' ? req.body.set : req.body.qty;
    const r = cart.setQty(req.cartId, Number(req.body.variant), qty);
    if (wantsJson(req)) return send(req, res, 200, JSON.stringify({ ...r, count: cart.count(req.cartId) }), 'application/json');
    setFlash(res, r.ok ? 'ok' : 'error', r.message);
    redirect(res, '/basket');
  });

  router.post('/basket/fix', (req, res) => {
    cart.fixProblems(req.cartId);
    setFlash(res, 'ok', 'Basket updated to match what is in stock now.');
    redirect(res, '/basket');
  });

  // ---- checkout -----------------------------------------------------------
  function checkoutData(req) {
    const d = cart.details(req.cartId);
    const intl = shipping.intlAvailable(d.lines);
    const options = [
      ...shipping.optionsFor(d.lines, 'GB', d.subtotal),
      ...(intl ? shipping.optionsFor(d.lines, 'XX', d.subtotal) : []),
    ];
    // International postage is on, but something in this basket is UK only.
    const ukOnly = shipping.intlEnabled() && !intl
      ? d.lines.filter((l) => !shipping.intlAvailable([{ product: l.product, qty: 1 }])).map((l) => l.product.name)
      : [];
    return { d, options, intl, ukOnly };
  }

  router.get('/checkout', (req, res, ctx) => {
    const { d, options, intl, ukOnly } = checkoutData(req);
    if (!d.lines.length) return redirect(res, '/basket');
    if (d.hasProblems) { setFlash(res, 'error', 'Some items in your basket have changed — please check before paying.'); return redirect(res, '/basket'); }
    sendPage(req, res, views.checkout(ctx, { d, options, intl, ukOnly, values: { country: 'GB' }, errors: {} }));
  });

  router.post('/checkout', async (req, res, ctx) => {
    const { d, options, intl, ukOnly } = checkoutData(req);
    if (!d.lines.length) return redirect(res, '/basket');
    const b = req.body;
    const values = {};
    for (const k of ['email', 'phone', 'name', 'address1', 'address2', 'city', 'county', 'postcode', 'country', 'shipping', 'note']) {
      values[k] = String(b[k] || '').trim().slice(0, k === 'note' ? 400 : 120);
    }
    if (!intl || !values.country) values.country = 'GB';
    if (!views.COUNTRIES.some(([c]) => c === values.country)) values.country = 'GB';
    const errors = {};
    if (!validEmail(values.email)) errors.email = 'Enter an email address like name@example.com';
    if (!values.name) errors.name = 'Enter the name to post it to';
    if (!values.address1) errors.address1 = 'Enter the first line of the address';
    if (!values.city) errors.city = 'Enter the town or city';
    if (values.country === 'GB') {
      if (!validUKPostcode(values.postcode)) errors.postcode = 'Enter a UK postcode, like SW1A 1AA';
      else values.postcode = formatUKPostcode(values.postcode);
    } else if (!values.postcode) errors.postcode = 'Enter the postcode or ZIP';
    const zone = values.country === 'GB' ? 'UK' : 'INTL';
    const chosen = options.find((o) => o.id === Number(values.shipping) && o.zone === zone);
    if (!chosen) errors.shipping = 'Choose a postage option for this country';
    if (d.hasProblems) errors._form = 'Some items in your basket have changed. Please go back to your basket.';
    if (Object.keys(errors).length) {
      if (!errors._form) errors._form = 'Please check the highlighted details.';
      return sendPage(req, res, views.checkout(ctx, { d, options, intl, ukOnly, values, errors }), 422);
    }

    // A new attempt replaces any unfinished one from this basket, releasing its stock.
    for (const old of all("SELECT id, payment_session_id FROM orders WHERE cart_id = ? AND payment_status = 'awaiting_payment'", req.cartId)) {
      try { await payments.expireSession(old.payment_session_id); } catch (e) { console.error('expire failed', e.message); }
      orders.release(old.id, 'cancelled', 'Replaced by a newer checkout attempt — stock released.');
    }

    let order;
    try {
      order = orders.createFromCart(req.cartId, values, values.shipping);
    } catch (err) {
      if (err instanceof orders.UserError) { setFlash(res, 'error', err.message); return redirect(res, '/basket'); }
      throw err;
    }
    try {
      const session = await payments.createCheckout(order);
      orders.setPaymentSession(order.id, session.sessionId, payments.mode());
      redirect(res, session.url);
    } catch (err) {
      console.error('Payment start failed:', err);
      orders.release(order.id, 'cancelled', `Could not start payment: ${err.message}`);
      setFlash(res, 'error', 'Sorry — the payment page could not be opened. Nothing has been charged. Please try again in a moment.');
      redirect(res, '/checkout');
    }
  });

  // Simulator payment page (only exists while Stripe isn't connected).
  router.get('/checkout/simulated/:sid', (req, res, ctx) => {
    const s = get('SELECT * FROM sim_payments WHERE session_id = ?', req.params.sid);
    const o = s && orders.getOrder(s.order_id);
    if (!s || !o) return sendPage(req, res, views.notFound(ctx), 404);
    if (s.status !== 'open') return redirect(res, s.status === 'complete' ? `/checkout/complete?order=${o.token}&session_id=${s.session_id}` : `/basket`);
    sendPage(req, res, views.simulatedPayment(ctx, { o, sessionId: s.session_id }));
  });

  router.post('/checkout/simulated/:sid', async (req, res) => {
    const s = get('SELECT * FROM sim_payments WHERE session_id = ?', req.params.sid);
    const o = s && orders.getOrder(s.order_id);
    if (!s || !o) return redirect(res, '/basket');
    if (req.body.outcome === 'paid') {
      const r = payments.simulateComplete(s.session_id);
      if (r) await orders.markPaid(o.id, { mode: 'simulated', sessionId: s.session_id, paymentIntentId: r.paymentIntentId });
      return redirect(res, `/checkout/complete?order=${o.token}&session_id=${s.session_id}`);
    }
    return redirect(res, `/checkout/cancelled?order=${o.token}`);
  });

  router.get('/checkout/complete', async (req, res, ctx) => {
    let o = orders.getOrderByToken(req.query.order);
    if (!o) return sendPage(req, res, views.notFound(ctx), 404);
    let pending = false;
    if (o.payment_status === 'awaiting_payment' && o.payment_session_id) {
      try {
        const s = await payments.checkSession(o.payment_session_id);
        if (s.paid) o = await orders.markPaid(o.id, { mode: payments.mode(), paymentIntentId: s.paymentIntentId });
        else pending = s.status === 'open' || s.status === 'complete';
      } catch (err) {
        console.error('Session check failed:', err.message);
        pending = true;
      }
    }
    if (o.payment_status === 'cancelled' || o.payment_status === 'expired') return redirect(res, '/basket');
    ctx.basketCount = require('./cart').count(req.cartId);
    sendPage(req, res, views.orderPage(ctx, { o, justPaid: o.isPaid, pending }));
  });

  router.get('/checkout/cancelled', async (req, res) => {
    const o = orders.getOrderByToken(req.query.order);
    if (o && o.payment_status === 'awaiting_payment') {
      try { await payments.expireSession(o.payment_session_id); } catch (e) { console.error(e.message); }
      // Re-check: it may have been paid at the last second.
      const s = await payments.checkSession(o.payment_session_id).catch(() => ({}));
      if (s.paid) {
        await orders.markPaid(o.id, { mode: payments.mode(), paymentIntentId: s.paymentIntentId });
        return redirect(res, `/checkout/complete?order=${o.token}`);
      }
      orders.release(o.id, 'cancelled');
    }
    setFlash(res, 'info', 'Payment cancelled — nothing was charged. Your basket is still here.');
    redirect(res, '/basket');
  });

  router.get('/order/:token', (req, res, ctx) => {
    const o = orders.getOrderByToken(req.params.token);
    if (!o || o.payment_status === 'awaiting_payment' && !o.payment_session_id) return sendPage(req, res, views.notFound(ctx), 404);
    sendPage(req, res, views.orderPage(ctx, { o, justPaid: false, pending: false }));
  });

  // ---- Stripe webhook -------------------------------------------------------
  router.post('/webhooks/stripe', async (req, res) => {
    const raw = req.rawBody ? req.rawBody.toString('utf8') : '';
    if (!payments.verifyStripeSignature(raw, req.headers['stripe-signature'], config.stripe.webhookSecret)) {
      return send(req, res, 400, 'Bad signature', 'text/plain');
    }
    let event;
    try { event = JSON.parse(raw); } catch { return send(req, res, 400, 'Bad JSON', 'text/plain'); }
    if (get('SELECT id FROM webhook_events WHERE id = ?', event.id)) return send(req, res, 200, 'duplicate', 'text/plain');
    const obj = event.data && event.data.object;
    try {
      if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
        const o = orders.getOrderBySession(obj.id) || orders.getOrder(Number(obj.metadata?.order_id));
        if (o && obj.payment_status === 'paid') {
          await orders.markPaid(o.id, { mode: payments.mode(), sessionId: obj.id, paymentIntentId: typeof obj.payment_intent === 'string' ? obj.payment_intent : obj.payment_intent?.id });
        }
      } else if (event.type === 'checkout.session.expired') {
        const o = orders.getOrderBySession(obj.id);
        if (o) orders.release(o.id, 'expired');
      } else if (event.type === 'charge.refunded') {
        // Refunds made directly in the Stripe dashboard.
        const pi = typeof obj.payment_intent === 'string' ? obj.payment_intent : obj.payment_intent?.id;
        const o = pi && get('SELECT * FROM orders WHERE payment_intent_id = ?', pi);
        if (o && obj.amount_refunded > o.refunded_pence) {
          orders.recordRefund(o.id, { amount: obj.amount_refunded - o.refunded_pence, reason: 'Refunded in Stripe dashboard', providerRef: obj.id, mode: payments.mode(), restock: false });
          orders.addEvent(o.id, 'refund', 'Refund made in the Stripe dashboard was recorded here (stock not changed).');
        }
      }
      run('INSERT INTO webhook_events(id, created_at) VALUES(?,?)', event.id, now());
      send(req, res, 200, 'ok', 'text/plain');
    } catch (err) {
      console.error('Webhook handling failed:', err);
      send(req, res, 500, 'error', 'text/plain');
    }
  });
};

module.exports.setFlash = setFlash;
