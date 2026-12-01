'use strict';
// Wires everything together: request handling, security, routes, background jobs.

const http = require('http');
const path = require('path');
const config = require('./config');
const db = require('./db');
const auth = require('./auth');
const cart = require('./cart');
const orders = require('./orders');
const payments = require('./payments');
const fulfilment = require('./fulfilment');
const email = require('./email');
const seed = require('./seed');
const web = require('./web');
const { randomId } = require('./util');
const shopViews = require('./views/shop');
const adminViews = require('./views/admin');

const router = new web.Router();
require('./routes-admin')(router);
require('./routes-shop')(router);

function secret() {
  if (config.sessionSecret) return config.sessionSecret;
  let s = db.getSetting('_secret', null);
  if (!s) { s = randomId(32); db.setSetting('_secret', s); }
  return s;
}

// What happens when an order is paid.
orders.on('order.paid', async (order) => {
  await email.send(email.orderConfirmation(order));
  const notify = db.getSetting('shop_notify_email', '');
  if (notify) await email.send(email.newOrderAlert(order, notify));
  if (db.getSetting('clickdrop_auto_send', true)) {
    try { await fulfilment.sendToClickDrop([order.id]); } catch (err) { console.error('Auto-send to Click & Drop failed:', err.message); }
  }
});

const PUBLIC_DIR = path.join(config.root, 'public');
const NO_CSRF = new Set(['/webhooks/stripe']);

async function handle(req, res) {
  web.securityHeaders(res);
  const url = new URL(req.url, 'http://localhost');
  const pathname = url.pathname;
  req.query = Object.fromEntries(url.searchParams);
  req.cookies = web.parseCookies(req.headers.cookie);

  // static files
  if (pathname.startsWith('/assets/')) {
    if (web.serveStatic(req, res, PUBLIC_DIR, pathname, { immutable: Boolean(url.search) })) return;
    return web.send(req, res, 404, 'Not found', 'text/plain');
  }
  if (pathname.startsWith('/uploads/')) {
    if (web.serveStatic(req, res, config.uploadsDir, pathname.slice('/uploads'.length), { immutable: true })) return;
    return web.send(req, res, 404, 'Not found', 'text/plain');
  }
  if (pathname === '/favicon.ico') return web.redirect(res, '/assets/brand/favicon-32.png', 301);
  if (pathname === '/robots.txt') return web.send(req, res, 200, 'User-agent: *\nDisallow: /admin\nDisallow: /basket\nDisallow: /checkout\nDisallow: /order/\n', 'text/plain');
  if (pathname === '/healthz') return web.send(req, res, 200, 'ok', 'text/plain');

  // ratfactory.co.uk → www.ratfactory.co.uk (or the reverse), so baskets and logins live on one address.
  // Other hosts (e.g. the Railway address) are left alone as a fallback.
  if (config.canonicalHost) {
    const host = String(req.headers.host || '').toLowerCase();
    const bare = (h) => h.replace(/^www\./, '');
    const ours = host && bare(host) === bare(config.canonicalHost);
    // Railway's proxy says which protocol the visitor used.
    const viaHttp = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'http';
    const httpsSite = config.baseUrl.startsWith('https://');
    // Tell browsers to always use https for this address (1 year) — stops
    // "This site doesn't support a secure connection" warnings on later visits.
    if (ours && httpsSite && !viaHttp) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    if (ours && (host !== config.canonicalHost || (httpsSite && viaHttp))) {
      return web.redirect(res, config.baseUrl + req.url, req.method === 'GET' || req.method === 'HEAD' ? 301 : 308);
    }
  }

  // visitor / basket id
  let cartId = req.cookies.rf_cart;
  if (!cartId || !/^[\w-]{20,40}$/.test(cartId)) {
    cartId = randomId(18);
    web.cookie(res, 'rf_cart', cartId, { maxAge: 60 * 86400 });
  }
  req.cartId = cartId;

  const isAdminPath = pathname === '/admin' || pathname.startsWith('/admin/');
  const session = auth.session(req.cookies.rf_admin);
  const ctx = {
    isAdmin: Boolean(session),
    admin: session,
    csrf: isAdminPath && session ? session.csrf : web.sign(secret(), cartId),
    basketCount: isAdminPath ? 0 : cart.count(cartId),
  };
  if (req.cookies.rf_flash) {
    try { ctx.flash = JSON.parse(req.cookies.rf_flash); } catch { /* ignore */ }
    web.cookie(res, 'rf_flash', '', { maxAge: 0 });
  }

  const match = router.match(req.method, pathname);
  if (!match) {
    if (isAdminPath && !session) return web.redirect(res, `/admin/login?next=${encodeURIComponent(pathname)}`);
    if (req.method !== 'GET' && req.method !== 'HEAD') return web.send(req, res, 405, 'Method not allowed', 'text/plain');
    return web.send(req, res, 404, String(isAdminPath ? adminViews.message(ctx, 'Not found', 'Nothing here.') : shopViews.notFound(ctx)));
  }
  req.params = match.params;

  // admin gate (login page, manifest and service worker are public)
  const publicAdmin = ['/admin/login', '/admin/manifest.webmanifest', '/admin/sw.js'].includes(pathname);
  if (isAdminPath && !publicAdmin && !session) {
    if (req.method === 'GET') return web.redirect(res, `/admin/login?next=${encodeURIComponent(pathname + url.search)}`);
    return web.send(req, res, 401, 'Please log in again.', 'text/plain');
  }
  if (isAdminPath && session) {
    ctx.navCounts = require('./routes-admin').navCounts();
    res.setHeader('X-Robots-Tag', 'noindex');
  }

  if (req.method === 'POST') {
    const big = /^\/admin\/(products\/\d+\/images|homepage\/hero-image)$/.test(pathname);
    req.body = await web.parseBody(req, big ? 20e6 : pathname === '/webhooks/stripe' ? 2e6 : 1e6);
    if (!NO_CSRF.has(pathname)) {
      const token = req.body._csrf || req.headers['x-csrf-token'];
      if (!web.safeEqual(token, ctx.csrf)) {
        return web.send(req, res, 403, isAdminPath
          ? String(adminViews.message(ctx, 'Expired', 'This form had expired. Go back, refresh the page and try again.'))
          : String(shopViews.errorPage(ctx, 'This page had expired. Please go back, refresh and try again.')));
      }
    }
  } else req.body = {};

  for (const h of match.handlers) await h(req, res, ctx);
}

function createServer() {
  return http.createServer((req, res) => {
    handle(req, res).catch((err) => {
      console.error(err);
      if (res.headersSent) { res.end(); return; }
      const status = err.status || 500;
      web.send(req, res, status, status === 413 ? 'That upload is too big.' : 'Sorry, something went wrong.', 'text/plain');
    });
  });
}

// ---- background jobs ----------------------------------------------------------
async function releaseStaleReservations() {
  for (const o of orders.staleReservations()) {
    try {
      const s = await payments.checkSession(o.payment_session_id);
      if (s.paid) { await orders.markPaid(o.id, { mode: payments.mode(), paymentIntentId: s.paymentIntentId }); continue; }
      await payments.expireSession(o.payment_session_id);
      const again = await payments.checkSession(o.payment_session_id).catch(() => ({}));
      if (again.paid) { await orders.markPaid(o.id, { mode: payments.mode(), paymentIntentId: again.paymentIntentId }); continue; }
      orders.release(o.id, 'expired');
    } catch (err) {
      console.error(`Could not check payment for ${o.number}:`, err.message);
    }
  }
}

function cleanup() {
  const cutoff = new Date(Date.now() - 60 * 864e5).toISOString();
  db.run('DELETE FROM carts WHERE updated_at < ?', cutoff);
  db.run('DELETE FROM sessions WHERE expires_at < ?', db.now());
}

function startJobs() {
  const every = (ms, fn) => setInterval(() => fn().catch((e) => console.error('job failed:', e.message)), ms).unref();
  every(60 * 1000, releaseStaleReservations);
  every(10 * 60 * 1000, async () => {
    const pending = db.get("SELECT COUNT(*) AS n FROM orders WHERE fulfilment_status IN ('sent_to_clickdrop','label_generated') AND clickdrop_order_id IS NOT NULL").n;
    if (pending) await fulfilment.syncFromClickDrop();
  });
  every(6 * 60 * 60 * 1000, async () => cleanup());
}

function boot() {
  seed.ensureDefaults();
  if (config.seedDemo) seed.seedDemoProducts();
  const a = auth.ensureAdmin();
  return a;
}

module.exports = { createServer, boot, startJobs, releaseStaleReservations, handle, router };
