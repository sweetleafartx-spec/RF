'use strict';
// Admin routes (everything under /admin requires login).

const config = require('./config');
const { get, all, run, getSetting, setSetting } = require('./db');
const auth = require('./auth');
const catalog = require('./catalog');
const orders = require('./orders');
const payments = require('./payments');
const fulfilment = require('./fulfilment');
const clickdrop = require('./clickdrop');
const shipping = require('./shipping');
const email = require('./email');
const seed = require('./seed');
const backup = require('./backup');
const views = require('./views/admin');
const { lettering, unsupportedChars } = require('./lettering');
const { send, redirect, cookie, clientIp } = require('./web');
const { parsePounds, int, formatGBP, PACKAGE_FORMATS } = require('./util');

function flash(res, type, message) { cookie(res, 'rf_flash', JSON.stringify({ type, message }), { maxAge: 60 }); }
const page = (req, res, h, status = 200) => send(req, res, status, String(h));
const ids = (v) => (Array.isArray(v) ? v : v != null ? [v] : []).map(Number).filter(Boolean);
const back = (req, fallback) => {
  const b = req.body && req.body.back;
  return typeof b === 'string' && b.startsWith('/admin') ? b : fallback;
};

function navCounts() {
  return { orders: orders.countOrders('to_post') + orders.countOrders('labelled'), post: orders.countOrders('to_post') + orders.countOrders('labelled') };
}

module.exports = function adminRoutes(router) {
  // ---- PWA bits ------------------------------------------------------------
  router.get('/admin/manifest.webmanifest', (req, res) => send(req, res, 200, JSON.stringify({
    name: 'Rat Factory admin', short_name: 'RF Admin', start_url: '/admin', scope: '/admin', display: 'standalone',
    background_color: '#1b1b1b', theme_color: '#1b1b1b',
    icons: [
      { src: '/assets/brand/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/assets/brand/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/assets/brand/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  }), 'application/manifest+json'));
  router.get('/admin/sw.js', (req, res) => send(req, res, 200,
    "self.addEventListener('install',e=>self.skipWaiting());self.addEventListener('activate',e=>self.clients.claim());" +
    "self.addEventListener('fetch',e=>{if(e.request.mode==='navigate'){e.respondWith(fetch(e.request).catch(()=>new Response('<meta name=viewport content=\"width=device-width\"><p style=\"font:16px sans-serif;padding:20px\">You are offline. Reconnect and try again.</p>',{headers:{'Content-Type':'text/html'}})))}});",
    'text/javascript', { 'Service-Worker-Allowed': '/admin' }));

  // ---- login -----------------------------------------------------------------
  router.get('/admin/login', (req, res, ctx) => {
    if (ctx.admin) return redirect(res, '/admin');
    page(req, res, views.login(ctx, { demo: auth.demoLoginActive(), next: req.query.next }));
  });
  router.post('/admin/login', (req, res, ctx) => {
    const ip = clientIp(req);
    if (auth.tooManyAttempts(ip)) return page(req, res, views.login(ctx, { error: 'Too many attempts. Wait 15 minutes and try again.' }), 429);
    const s = auth.login(req.body.email, req.body.password);
    if (!s) {
      auth.recordFailure(ip);
      return page(req, res, views.login(ctx, { error: 'That email and password don’t match.', demo: auth.demoLoginActive(), next: req.body.next }), 401);
    }
    cookie(res, 'rf_admin', s.id, { maxAge: s.maxAge });
    const next = String(req.body.next || '/admin');
    redirect(res, next.startsWith('/admin') && !next.startsWith('/admin/login') ? next : '/admin');
  });
  router.post('/admin/logout', (req, res, ctx) => {
    auth.logout(ctx.admin && ctx.admin.id);
    cookie(res, 'rf_admin', '', { maxAge: 0 });
    redirect(res, '/admin/login');
  });

  // ---- dashboard ---------------------------------------------------------------
  router.get('/admin', (req, res, ctx) => {
    const threshold = getSetting('low_stock_threshold', 2);
    const lowStock = all(`SELECT v.product_id, v.label, v.stock, p.name FROM variants v JOIN products p ON p.id = v.product_id
                         WHERE p.status = 'active' AND v.stock <= ? ORDER BY v.stock, p.name LIMIT 20`, threshold);
    const week = get(`SELECT COALESCE(SUM(total_pence - refunded_pence), 0) AS t FROM orders WHERE payment_status IN ('paid','partially_refunded') AND paid_at >= ?`,
      new Date(Date.now() - 7 * 864e5).toISOString()).t;
    page(req, res, views.dashboard(ctx, {
      counts: { to_post: orders.countOrders('to_post'), labelled: orders.countOrders('labelled'), awaiting: orders.countOrders('awaiting') },
      recent: orders.listOrders({ tab: 'paid', limit: 6 }), lowStock, revenue: { week }, lastSync: getSetting('clickdrop_last_sync', null),
      backupDue: get('SELECT COUNT(*) AS n FROM products WHERE is_demo = 0').n + get("SELECT COUNT(*) AS n FROM orders WHERE payment_status != 'awaiting_payment'").n > 0
        && (!getSetting('last_backup_at', null) || Date.now() - new Date(getSetting('last_backup_at', null)).getTime() > 14 * 864e5),
    }));
  });

  router.get('/admin/more', (req, res, ctx) => page(req, res, views.more(ctx)));

  // ---- orders -------------------------------------------------------------------
  router.get('/admin/orders', (req, res, ctx) => {
    const tab = ['paid', 'to_post', 'labelled', 'dispatched', 'refunded', 'awaiting', 'cancelled', 'all'].includes(req.query.tab) ? req.query.tab : 'paid';
    const q = String(req.query.q || '').trim().slice(0, 60);
    const counts = {};
    for (const t of ['to_post', 'labelled', 'awaiting']) counts[t] = orders.countOrders(t);
    page(req, res, views.orders(ctx, { list: orders.listOrders({ tab, q, limit: 200 }), tab, q, counts }));
  });

  router.get('/admin/orders/:id', (req, res, ctx) => {
    const o = orders.getOrder(Number(req.params.id));
    if (!o) return page(req, res, views.message(ctx, 'Not found', 'No such order.'), 404);
    const mails = all('SELECT id, subject, status FROM emails WHERE order_id = ? ORDER BY id', o.id);
    page(req, res, views.orderDetail(ctx, { o, emails: mails }));
  });

  router.post('/admin/orders/:id/clickdrop/send', async (req, res) => {
    const id = Number(req.params.id);
    const r = await fulfilment.sendToClickDrop([id]);
    flash(res, r.sent ? 'ok' : 'error', r.sent ? `Sent to Click & Drop${r.mode === 'simulated' ? ' (simulated)' : ''}.` : `Not sent: ${r.failed[0]?.error || 'this order is not ready to send'}`);
    redirect(res, `/admin/orders/${id}`);
  });
  router.post('/admin/orders/:id/clickdrop/unlink', (req, res) => {
    fulfilment.unlinkClickDrop(Number(req.params.id));
    flash(res, 'ok', 'Unlinked from Click & Drop.');
    redirect(res, `/admin/orders/${req.params.id}`);
  });
  router.get('/admin/orders/:id/label.pdf', async (req, res, ctx) => {
    try {
      const pdf = await fulfilment.labelPdf([Number(req.params.id)]);
      send(req, res, 200, pdf, 'application/pdf', { 'Content-Disposition': `inline; filename="label-${req.params.id}.pdf"` });
    } catch (err) {
      page(req, res, views.message(ctx, 'Label', `Couldn't get the label: ${err.message}`), 502);
    }
  });
  router.post('/admin/orders/:id/dispatch', async (req, res) => {
    const id = Number(req.params.id);
    const done = await fulfilment.confirmDispatch([id], { trackingNumber: req.body.tracking, source: 'admin' });
    flash(res, done.length ? 'ok' : 'error', done.length ? `${done[0]} marked dispatched. Customer emailed${config.modes.email === 'live' ? '' : ' (outbox only — email not connected)'}.` : 'That order can’t be dispatched (not paid, refunded, or already dispatched).');
    redirect(res, `/admin/orders/${id}`);
  });
  router.post('/admin/orders/:id/refund', async (req, res) => {
    const id = Number(req.params.id);
    const o = orders.getOrder(id);
    const amount = parsePounds(req.body.amount);
    if (!o || !o.isPaid) { flash(res, 'error', 'This order has no payment to refund.'); return redirect(res, `/admin/orders/${id}`); }
    if (!amount || amount <= 0 || amount > o.refundable) {
      flash(res, 'error', `Enter an amount between £0.01 and ${formatGBP(o.refundable)}.`);
      return redirect(res, `/admin/orders/${id}`);
    }
    try {
      const r = await payments.refund(o, amount);
      const updated = orders.recordRefund(id, { amount, reason: String(req.body.reason || '').slice(0, 200), providerRef: r.id, mode: r.mode, restock: req.body.restock === '1' });
      orders.addEvent(id, 'refund', `Refunded ${formatGBP(amount)}${r.mode === 'simulated' ? ' (SIMULATED — no money moved)' : ` via Stripe (${r.id})`}${req.body.restock === '1' ? '; items put back in stock' : ''}.`);
      if (req.body.notify === '1') await email.send(email.refunded(updated, amount));
      flash(res, 'ok', `Refunded ${formatGBP(amount)}${r.mode === 'simulated' ? ' (simulated)' : ''}.`);
    } catch (err) {
      orders.addEvent(id, 'refund_failed', `Refund failed: ${err.message}`);
      flash(res, 'error', `Refund failed: ${err.message}`);
    }
    redirect(res, `/admin/orders/${id}`);
  });
  router.post('/admin/orders/:id/cancel', async (req, res) => {
    const o = orders.getOrder(Number(req.params.id));
    if (o && o.payment_status === 'awaiting_payment') {
      try { await payments.expireSession(o.payment_session_id); } catch (e) { console.error(e.message); }
      orders.release(o.id, 'cancelled', 'Cancelled by you in admin — stock released.');
      flash(res, 'ok', 'Order cancelled and stock released.');
    }
    redirect(res, `/admin/orders/${req.params.id}`);
  });
  router.post('/admin/orders/:id/note', (req, res) => {
    run('UPDATE orders SET admin_note = ? WHERE id = ?', String(req.body.note || '').slice(0, 2000), Number(req.params.id));
    flash(res, 'ok', 'Note saved.');
    redirect(res, `/admin/orders/${req.params.id}`);
  });
  router.post('/admin/orders/:id/resend-confirmation', async (req, res) => {
    const o = orders.getOrder(Number(req.params.id));
    if (o && o.isPaid) {
      const r = await email.send(email.orderConfirmation(o));
      flash(res, r.status === 'failed' ? 'error' : 'ok', r.status === 'sent' ? 'Confirmation re-sent.' : r.status === 'outbox' ? 'Written to the outbox (email not connected).' : `Failed: ${r.error}`);
    }
    redirect(res, `/admin/orders/${req.params.id}`);
  });

  // ---- posting queue ----------------------------------------------------------------
  router.get('/admin/post', async (req, res, ctx) => {
    // Refresh from Click & Drop at most once a minute when the page is opened.
    const last = getSetting('clickdrop_last_sync', null);
    if (!last || Date.now() - new Date(last).getTime() > 60000) {
      try { await fulfilment.syncFromClickDrop(); } catch (err) { ctx.flash = { type: 'error', message: `Couldn't check Click & Drop: ${err.message}` }; }
    }
    page(req, res, views.post(ctx, { q: fulfilment.queue(), lastSync: getSetting('clickdrop_last_sync', null) }));
  });
  router.post('/admin/post/send', async (req, res) => {
    const r = await fulfilment.sendToClickDrop(ids(req.body.ids));
    flash(res, r.failed.length ? 'error' : 'ok', `${r.sent} sent to Click & Drop${r.mode === 'simulated' ? ' (simulated)' : ''}.${r.failed.length ? ` ${r.failed.length} failed: ${r.failed.map((f) => `${f.number}: ${f.error}`).join('; ')}` : ''}`);
    redirect(res, '/admin/post');
  });
  router.post('/admin/post/sync', async (req, res) => {
    try {
      const r = await fulfilment.syncFromClickDrop();
      flash(res, 'ok', `Checked ${r.checked} order${r.checked === 1 ? '' : 's'} in Click & Drop: ${r.labelled} new label${r.labelled === 1 ? '' : 's'}${r.despatchedInClickDrop ? `, ${r.despatchedInClickDrop} marked despatched there` : ''}.`);
    } catch (err) {
      flash(res, 'error', `Couldn't check Click & Drop: ${err.message}`);
    }
    redirect(res, back(req, '/admin/post'));
  });
  router.post('/admin/post/dispatch', async (req, res) => {
    const done = await fulfilment.confirmDispatch(ids(req.body.ids), { source: 'admin' });
    flash(res, done.length ? 'ok' : 'error', done.length ? `Dispatched: ${done.join(', ')}. Customers emailed${config.modes.email === 'live' ? '' : ' (outbox only)'}.` : 'Nothing was ticked.');
    redirect(res, '/admin/post');
  });

  // Click & Drop simulator (only while not connected)
  router.get('/admin/clickdrop-sim', (req, res, ctx) => page(req, res, views.clickdropSim(ctx, { rows: clickdrop.simulator.rows() })));
  router.post('/admin/clickdrop-sim/:id/label', async (req, res) => {
    clickdrop.simulator.simulateLabel(Number(req.params.id));
    if (config.modes.clickDrop === 'simulated') await fulfilment.syncFromClickDrop();
    flash(res, 'ok', 'Simulated: label printed in Click & Drop. The shop has picked up the (fake) tracking number.');
    redirect(res, back(req, '/admin/clickdrop-sim'));
  });
  router.post('/admin/clickdrop-sim/:id/despatch', async (req, res) => {
    clickdrop.simulator.simulateDespatch(Number(req.params.id));
    if (config.modes.clickDrop === 'simulated') await fulfilment.syncFromClickDrop();
    flash(res, 'ok', 'Simulated: marked “Despatched” inside Click & Drop.');
    redirect(res, back(req, '/admin/clickdrop-sim'));
  });

  // ---- products ------------------------------------------------------------------------
  router.get('/admin/products', (req, res, ctx) => {
    const tab = ['active', 'soldout', 'draft', 'archived'].includes(req.query.tab) ? req.query.tab : 'active';
    const q = String(req.query.q || '').trim().slice(0, 60);
    const live = catalog.listProducts({ status: 'active', q, order: 'newest' });
    const lists = {
      active: live.filter((p) => !p.soldOut),
      soldout: live.filter((p) => p.soldOut),
      draft: catalog.listProducts({ status: 'draft', q }),
      archived: catalog.listProducts({ status: 'archived', q, order: 'archived' }),
    };
    const counts = Object.fromEntries(Object.entries(lists).map(([k, v]) => [k, v.length]));
    page(req, res, views.products(ctx, { list: lists[tab], tab, q, counts, lowThreshold: getSetting('low_stock_threshold', 2) }));
  });

  router.post('/admin/products/archive-sold-out', (req, res) => {
    const moved = catalog.archiveSoldOut();
    flash(res, 'ok', moved.length ? `Moved to the Archive: ${moved.map((p) => p.name).join(', ')}` : 'No sold-out live products.');
    redirect(res, '/admin/products?tab=archived');
  });

  const categories = () => all("SELECT DISTINCT category FROM products WHERE category != '' ORDER BY category").map((r) => r.category);

  function readProductForm(body, existing) {
    const errors = {};
    const name = String(body.name || '').trim();
    if (!name) errors.name = 'Give it a name';
    const price = parsePounds(body.price);
    if (price == null) errors.price = 'Enter a price like 12.50';
    const hasOptions = body.has_options === '1';
    const data = {
      name, price_pence: price || 0, description: String(body.description || '').slice(0, 10000),
      category: String(body.category || '').trim().slice(0, 60), status: body.status,
      limited_note: String(body.limited_note || '').trim().slice(0, 30),
      package_format: PACKAGE_FORMATS.some((f) => f.id === body.package_format) ? body.package_format : 'smallParcel',
      weight_g: Math.max(1, int(body.weight_g, 250)),
      ships_worldwide: body.ships_worldwide === '1',
      option_name: hasOptions ? String(body.option_name || 'Option').trim().slice(0, 30) || 'Option' : '',
      slug: body.slug ? String(body.slug).toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 80) : undefined,
    };
    if (hasOptions) {
      const n = Math.min(100, int(body.v_count, 0));
      data.variants = [];
      for (let i = 0; i < n; i++) {
        const label = String(body[`v_label_${i}`] || '').trim().slice(0, 40);
        const id = int(body[`v_id_${i}`], 0) || undefined;
        if (body[`v_remove_${i}`] === '1') continue;
        if (!label) continue;
        const vp = String(body[`v_price_${i}`] || '').trim();
        const vprice = vp ? parsePounds(vp) : null;
        if (vp && vprice == null) errors.options = `Check the price for “${label}”`;
        data.variants.push({ id, label, stock: Math.max(0, int(body[`v_stock_${i}`], 0)), price_pence: vprice, sku: String(body[`v_sku_${i}`] || '').trim().slice(0, 60) });
      }
      if (!data.variants.length) errors.options = 'Add at least one option, e.g. S, M, L';
    } else {
      const keepId = int(body.single_variant_id, 0) || (existing && existing.variants[0] ? existing.variants[0].id : undefined);
      data.variants = [{ id: keepId, label: '', stock: Math.max(0, int(body.stock, 0)), sku: String(body.sku || '').trim().slice(0, 60), price_pence: null }];
    }
    return { data, errors };
  }

  router.get('/admin/products/new', (req, res, ctx) => {
    ctx.categories = categories();
    page(req, res, views.productForm(ctx, { p: { status: 'active', variants: [], images: [], package_format: 'smallParcel', weight_g: 250 }, isNew: true }));
  });
  router.post('/admin/products/new', (req, res, ctx) => {
    const { data, errors } = readProductForm(req.body);
    if (Object.keys(errors).length) {
      ctx.categories = categories();
      return page(req, res, views.productForm(ctx, { p: { ...data, images: [], variants: data.variants || [] }, errors: { ...errors, _form: 'Please fix the highlighted fields.' }, isNew: true }), 422);
    }
    const id = catalog.saveProduct(null, data);
    flash(res, 'ok', 'Saved. Now add some photos.');
    redirect(res, `/admin/products/${id}#photos`);
  });
  router.get('/admin/products/:id', (req, res, ctx) => {
    const p = catalog.getProduct(Number(req.params.id));
    if (!p) return page(req, res, views.message(ctx, 'Not found', 'No such product.'), 404);
    ctx.categories = categories();
    page(req, res, views.productForm(ctx, { p }));
  });
  router.post('/admin/products/:id', (req, res, ctx) => {
    const existing = catalog.getProduct(Number(req.params.id));
    if (!existing) return redirect(res, '/admin/products');
    const { data, errors } = readProductForm(req.body, existing);
    if (Object.keys(errors).length) {
      ctx.categories = categories();
      return page(req, res, views.productForm(ctx, { p: { ...existing, ...data, variants: data.variants, images: existing.images }, errors: { ...errors, _form: 'Please fix the highlighted fields.' } }), 422);
    }
    catalog.saveProduct(existing.id, data);
    flash(res, 'ok', 'Saved.');
    redirect(res, `/admin/products/${existing.id}`);
  });
  router.post('/admin/products/:id/stock', (req, res) => {
    const p = catalog.getProduct(Number(req.params.id));
    if (p && !p.hasOptions && p.variants[0]) {
      const delta = int(req.body.delta, 0);
      const typed = Math.max(0, int(req.body.stock, p.variants[0].stock));
      const value = Math.max(0, typed + delta);
      run('UPDATE variants SET stock = ? WHERE id = ?', value, p.variants[0].id);
      flash(res, 'ok', `${p.name}: ${value} in stock.`);
    }
    redirect(res, `/admin/products?tab=${req.query.tab || 'active'}`);
  });
  router.post('/admin/products/:id/delete', (req, res) => {
    catalog.deleteProduct(Number(req.params.id));
    if (Number(getSetting('featured_product_id', 0)) === Number(req.params.id)) setSetting('featured_product_id', null);
    flash(res, 'ok', 'Product deleted.');
    redirect(res, '/admin/products');
  });

  // photos (uploaded by admin.js as JSON with base64 data, already resized on the phone)
  function decodeUpload(body) {
    const strip = (s) => Buffer.from(String(s || '').replace(/^data:image\/\w+;base64,/, ''), 'base64');
    return { main: strip(body.main), thumb: body.thumb ? strip(body.thumb) : null, width: int(body.width, 0), height: int(body.height, 0) };
  }
  router.post('/admin/products/:id/images', (req, res) => {
    const p = catalog.getProduct(Number(req.params.id));
    if (!p) return send(req, res, 404, JSON.stringify({ ok: false, error: 'No such product' }), 'application/json');
    try {
      const up = decodeUpload(req.body);
      const img = catalog.addImage(p.id, { ...up, alt: String(req.body.alt || p.name).slice(0, 300) });
      send(req, res, 200, JSON.stringify({ ok: true, id: img.id }), 'application/json');
    } catch (err) {
      send(req, res, 400, JSON.stringify({ ok: false, error: err.message }), 'application/json');
    }
  });
  router.post('/admin/products/:id/images/:img/delete', (req, res) => {
    catalog.deleteImage(Number(req.params.id), Number(req.params.img));
    flash(res, 'ok', 'Photo deleted.');
    redirect(res, `/admin/products/${req.params.id}#photos`);
  });
  router.post('/admin/products/:id/images/:img/move', (req, res) => {
    const pid = Number(req.params.id);
    const list = all('SELECT id FROM images WHERE product_id = ? ORDER BY sort, id', pid).map((r) => r.id);
    const i = list.indexOf(Number(req.params.img));
    const j = req.body.dir === 'up' ? i - 1 : i + 1;
    if (i >= 0 && j >= 0 && j < list.length) { [list[i], list[j]] = [list[j], list[i]]; catalog.reorderImages(pid, list); }
    redirect(res, `/admin/products/${pid}#photos`);
  });
  router.post('/admin/products/:id/images/:img/alt', (req, res) => {
    catalog.setImageAlt(Number(req.params.id), Number(req.params.img), req.body.alt);
    flash(res, 'ok', 'Photo description saved.');
    redirect(res, `/admin/products/${req.params.id}#photos`);
  });

  // ---- customers ------------------------------------------------------------------
  router.get('/admin/customers', (req, res, ctx) => {
    const q = String(req.query.q || '').trim().slice(0, 60);
    const like = `%${q}%`;
    const list = all(`SELECT LOWER(email) AS email, MAX(name) AS name, COUNT(*) AS orders, SUM(total_pence - refunded_pence) AS spent, MAX(created_at) AS last
      FROM orders WHERE payment_status IN ('paid','partially_refunded','refunded') ${q ? 'AND (name LIKE ? OR email LIKE ?)' : ''}
      GROUP BY LOWER(email) ORDER BY last DESC LIMIT 500`, ...(q ? [like, like] : []));
    page(req, res, views.customers(ctx, { list, q }));
  });
  router.get('/admin/customers/:email', (req, res, ctx) => {
    const e = String(req.params.email).toLowerCase();
    const list = all("SELECT * FROM orders WHERE LOWER(email) = ? AND payment_status IN ('paid','partially_refunded','refunded') ORDER BY id DESC", e)
      .map((o) => { o.itemCount = get('SELECT SUM(qty) AS n FROM order_items WHERE order_id = ?', o.id).n; return o; });
    page(req, res, views.customer(ctx, { email: e, list }));
  });

  // ---- home page & pages ----------------------------------------------------------------
  const HOME_KEYS = ['hero_headline', 'hero_subheading', 'hero_button_text', 'hero_button_link', 'featured_product_id', 'new_heading', 'new_count', 'promo_heading', 'promo_button_text', 'promo_button_link', 'hero_image'];
  const settingsObj = (keys) => Object.fromEntries(keys.map((k) => [k, getSetting(k, seed.DEFAULT_SETTINGS[k])]));
  router.get('/admin/homepage', (req, res, ctx) => {
    const s = settingsObj(HOME_KEYS);
    const unsupported = Object.fromEntries(['hero_headline', 'hero_subheading', 'new_heading', 'promo_heading'].map((k) => [k, unsupportedChars(s[k])]));
    const products = [...catalog.listProducts({ status: 'active' }), ...catalog.listProducts({ status: 'archived' })].filter((p) => p.cover);
    page(req, res, views.homepage(ctx, { s, products, unsupported }));
  });
  router.post('/admin/homepage', (req, res) => {
    const b = req.body;
    const link = (v, d) => { const s = String(v || '').trim(); return s.startsWith('/') || /^https:\/\//.test(s) ? s.slice(0, 200) : d; };
    setSetting('hero_headline', String(b.hero_headline || '').slice(0, 120));
    setSetting('hero_subheading', String(b.hero_subheading || '').slice(0, 120));
    setSetting('hero_button_text', String(b.hero_button_text || 'Shop the latest').slice(0, 40));
    setSetting('hero_button_link', link(b.hero_button_link, '/shop'));
    setSetting('featured_product_id', int(b.featured_product_id, 0) || null);
    setSetting('new_heading', String(b.new_heading || '').slice(0, 60));
    setSetting('new_count', Math.min(24, Math.max(3, int(b.new_count, 6))));
    setSetting('promo_heading', String(b.promo_heading || '').slice(0, 60));
    setSetting('promo_button_text', String(b.promo_button_text || 'Shop all').slice(0, 40));
    setSetting('promo_button_link', link(b.promo_button_link, '/shop'));
    flash(res, 'ok', 'Home page saved.');
    redirect(res, '/admin/homepage');
  });
  router.post('/admin/homepage/hero-image', (req, res) => {
    try {
      const up = decodeUpload(req.body);
      const saved = catalog.addImage(null, up);
      setSetting('hero_image', saved.file);
      send(req, res, 200, JSON.stringify({ ok: true }), 'application/json');
    } catch (err) {
      send(req, res, 400, JSON.stringify({ ok: false, error: err.message }), 'application/json');
    }
  });
  router.post('/admin/homepage/hero-image/remove', (req, res) => {
    setSetting('hero_image', null);
    flash(res, 'ok', 'Hero photo removed — the featured product photo is used again.');
    redirect(res, '/admin/homepage');
  });
  router.get('/admin/lettering-preview', (req, res) => {
    const text = String(req.query.text || '').slice(0, 160);
    send(req, res, 200, JSON.stringify({ html: lettering(text, { tag: 'div' }), unsupported: unsupportedChars(text) }), 'application/json');
  });

  const PAGE_KEYS = ['contact_email', 'business_details', 'about_body', 'delivery_body', 'returns_body', 'privacy_body', 'terms_body'];
  router.get('/admin/pages', (req, res, ctx) => page(req, res, views.pages(ctx, { s: settingsObj(PAGE_KEYS) })));
  router.post('/admin/pages', (req, res) => {
    for (const k of PAGE_KEYS) setSetting(k, String(req.body[k] || '').slice(0, 20000).trim());
    flash(res, 'ok', 'Pages saved.');
    redirect(res, '/admin/pages');
  });

  // ---- postage ------------------------------------------------------------------------
  router.get('/admin/shipping', (req, res, ctx) => page(req, res, views.shippingPage(ctx, { methods: shipping.methods({ activeOnly: false }), services: ctx.services })));
  router.post('/admin/shipping/services', async (req, res, ctx) => {
    try {
      ctx.services = await clickdrop.client().services();
    } catch (err) {
      ctx.flash = { type: 'error', message: `Couldn't load services: ${err.message}` };
    }
    page(req, res, views.shippingPage(ctx, { methods: shipping.methods({ activeOnly: false }), services: ctx.services }));
  });
  router.post('/admin/shipping/:id/delete', (req, res) => {
    shipping.remove(Number(req.params.id));
    flash(res, 'ok', 'Postage method deleted.');
    redirect(res, '/admin/shipping');
  });
  router.post('/admin/shipping/:id', (req, res) => {
    const b = req.body;
    const m = {
      name: String(b.name || '').trim().slice(0, 80) || 'Postage', description: String(b.description || '').slice(0, 140),
      zone: b.zone, service_code: String(b.service_code || '').trim().slice(0, 10), active: b.active === '1',
      free_over_pence: parsePounds(b.free_over),
    };
    for (const f of PACKAGE_FORMATS) m[f.field] = parsePounds(b[f.field]);
    const id = req.params.id === 'new' ? null : Number(req.params.id);
    m.sort = id ? (shipping.method(id) || {}).sort || 0 : shipping.methods({ activeOnly: false }).length + 1;
    shipping.save(id, m);
    flash(res, 'ok', 'Postage saved.');
    redirect(res, '/admin/shipping');
  });

  // ---- settings ----------------------------------------------------------------------------
  const SETTING_KEYS = ['shop_notify_email', 'clickdrop_auto_send', 'clickdrop_auto_confirm', 'clickdrop_trading_name', 'packaging_weight_g', 'low_stock_threshold', 'auto_archive_sold_out', 'contact_email'];
  router.get('/admin/settings', (req, res, ctx) => page(req, res, views.settings(ctx, {
    s: settingsObj(SETTING_KEYS), demoCount: get('SELECT COUNT(*) AS n FROM products WHERE is_demo = 1').n, lastSync: getSetting('clickdrop_last_sync', null),
    lastBackup: getSetting('last_backup_at', null),
  })));
  router.post('/admin/settings', (req, res) => {
    const b = req.body;
    setSetting('shop_notify_email', String(b.shop_notify_email || '').trim().slice(0, 200));
    setSetting('clickdrop_auto_send', b.clickdrop_auto_send === '1');
    setSetting('clickdrop_auto_confirm', b.clickdrop_auto_confirm === '1');
    setSetting('clickdrop_trading_name', String(b.clickdrop_trading_name || '').trim().slice(0, 250));
    setSetting('packaging_weight_g', Math.max(0, int(b.packaging_weight_g, 50)));
    setSetting('low_stock_threshold', Math.max(0, int(b.low_stock_threshold, 2)));
    setSetting('auto_archive_sold_out', b.auto_archive_sold_out === '1');
    flash(res, 'ok', 'Settings saved.');
    redirect(res, '/admin/settings');
  });
  router.post('/admin/settings/test-email', async (req, res) => {
    const to = String(req.body.to || '').trim();
    const r = await email.send(email.testEmail(to));
    flash(res, r.status === 'failed' ? 'error' : 'ok', r.status === 'sent' ? `Test email sent to ${to}.` : r.status === 'outbox' ? 'Email isn’t connected yet, so the test was written to the outbox only (Admin → Emails).' : `Failed: ${r.error}`);
    redirect(res, '/admin/settings');
  });
  router.post('/admin/settings/test-clickdrop', async (req, res) => {
    try {
      await clickdrop.client().ping();
      flash(res, 'ok', config.modes.clickDrop === 'live' ? 'Click & Drop accepted the API key.' : 'Royal Mail is simulated — add CLICKDROP_API_KEY to test the real connection.');
    } catch (err) {
      flash(res, 'error', err.message);
    }
    redirect(res, '/admin/settings');
  });
  router.post('/admin/settings/password', (req, res, ctx) => {
    const u = get('SELECT * FROM users WHERE id = ?', ctx.admin.user_id);
    const pw = String(req.body.password || '');
    if (!auth.checkPassword(req.body.current, u.password_hash)) flash(res, 'error', 'Current password is wrong.');
    else if (pw.length < 12) flash(res, 'error', 'Use at least 12 characters.');
    else {
      auth.setPassword(u.email, pw);
      run('DELETE FROM sessions WHERE user_id = ? AND id != ?', u.id, ctx.admin.id);
      flash(res, 'ok', 'Password changed. Other devices have been logged out.');
    }
    redirect(res, '/admin/settings');
  });
  router.get('/admin/settings/backup', async (req, res) => {
    const name = `rat-factory-backup-${new Date().toISOString().slice(0, 10)}.tar.gz`;
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/gzip');
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    res.setHeader('Cache-Control', 'no-store');
    await backup.streamBackup(res);
  });
  router.post('/admin/settings/delete-demo', (req, res) => {
    const n = seed.deleteDemoProducts();
    flash(res, 'ok', `Deleted ${n} demo product${n === 1 ? '' : 's'}.`);
    redirect(res, '/admin/products');
  });

  // ---- emails --------------------------------------------------------------------------
  router.get('/admin/emails', (req, res, ctx) => page(req, res, views.emails(ctx, { list: email.lastEmails(200) })));
  router.get('/admin/emails/:id', (req, res, ctx) => {
    const e = email.getEmail(Number(req.params.id));
    if (!e) return page(req, res, views.message(ctx, 'Not found', 'No such email.'), 404);
    page(req, res, views.emailView(ctx, { e }));
  });
  router.get('/admin/emails/:id/html', (req, res) => {
    const e = email.getEmail(Number(req.params.id));
    if (!e) return send(req, res, 404, 'Not found', 'text/plain');
    // Emails are self-contained HTML; show them under a strict policy.
    res.setHeader('Content-Security-Policy', "default-src 'none'; img-src * data:; style-src 'unsafe-inline'");
    send(req, res, 200, e.html);
  });
};

module.exports.navCounts = navCounts;
