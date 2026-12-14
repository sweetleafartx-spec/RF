'use strict';
// Admin pages: plain and practical, built for a phone first.

const config = require('../config');
const { html, raw, esc } = require('../html');
const { formatGBP, poundsInput, dateUK, PACKAGE_FORMATS, formatLabel } = require('../util');
const { imageUrl } = require('../catalog');
const { getSetting } = require('../db');
const shipping = require('../shipping');
const { countryName } = require('./shop');
const ASSET_V = require('./assets').version;

const CLICKDROP_URL = 'https://auth.parcel.royalmail.com/account/login';

const PAY = {
  awaiting_payment: ['Awaiting payment', 'grey'], paid: ['Paid', 'green'], partially_refunded: ['Part refunded', 'amber'],
  refunded: ['Refunded', 'amber'], cancelled: ['Cancelled', 'grey'], expired: ['Expired', 'grey'],
};
const FUL = {
  unfulfilled: ['To post', 'red'], sent_to_clickdrop: ['In Click & Drop', 'blue'],
  label_generated: ['Label made — not dispatched', 'amber'], dispatched: ['Dispatched', 'green'],
};
const chip = ([label, col]) => html`<span class="chip chip--${col}">${label}</span>`;
const payChip = (o) => chip(PAY[o.payment_status] || [o.payment_status, 'grey']);
const fulChip = (o) => (o.isPaid || ['paid', 'partially_refunded'].includes(o.payment_status) || o.fulfilment_status === 'dispatched' ? chip(FUL[o.fulfilment_status] || [o.fulfilment_status, 'grey']) : '');

function modeLine() {
  const m = config.modes;
  const item = (name, state, ok, note) => html`<a href="/admin/settings#connections" class="mode mode--${ok ? 'ok' : 'sim'}"><strong>${name}:</strong> ${state}${note ? html` <span>${note}</span>` : ''}</a>`;
  return html`<div class="modes">
    ${item('Payments', m.payments === 'live' ? 'LIVE (Stripe)' : m.payments === 'test' ? 'Stripe TEST mode' : 'SIMULATED', m.payments === 'live', m.payments === 'simulated' ? '— not connected' : '')}
    ${item('Email', m.email === 'live' ? 'Sending (Resend)' : 'OUTBOX ONLY', m.email === 'live', m.email === 'live' ? '' : '— not sent')}
    ${item('Royal Mail', m.clickDrop === 'live' ? 'Click & Drop connected' : 'SIMULATED', m.clickDrop === 'live', m.clickDrop === 'live' ? '' : '— not connected')}
  </div>`;
}

const NAV = [
  ['dashboard', '/admin', 'Home', 'M3 11 12 3l9 8v10h-6v-6H9v6H3V11Z'],
  ['orders', '/admin/orders', 'Orders', 'M5 3h14v18l-3-2-2 2-2-2-2 2-2-2-3 2V3Zm3 5h8M8 12h8M8 16h5'],
  ['post', '/admin/post', 'Post', 'M3 7l9-4 9 4v10l-9 4-9-4V7Zm0 0 9 4 9-4M12 11v10'],
  ['products', '/admin/products', 'Products', 'M4 4h7v7H4V4Zm9 0h7v7h-7V4ZM4 13h7v7H4v-7Zm9 0h7v7h-7v-7Z'],
  ['more', '/admin/more', 'More', 'M5 12h.01M12 12h.01M19 12h.01'],
];

function layout(ctx, { title, body, section = '', back = '' }) {
  const counts = ctx.navCounts || {};
  return html`<!doctype html>
<html lang="en-GB">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${title} · Rat Factory admin</title>
<meta name="robots" content="noindex, nofollow">
<meta name="theme-color" content="#1b1b1b">
<link rel="manifest" href="/admin/manifest.webmanifest">
<link rel="icon" type="image/png" sizes="32x32" href="/assets/brand/favicon-32.png">
<link rel="apple-touch-icon" href="/assets/brand/apple-touch-icon.png">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="RF Admin">
<link rel="stylesheet" href="/assets/css/admin.css?v=${ASSET_V}">
<script src="/assets/js/admin.js?v=${ASSET_V}" defer></script>
</head>
<body data-csrf="${ctx.csrf}">
<header class="topbar">
  ${back ? html`<a class="topbar__back" href="${back}" aria-label="Back">‹</a>` : html`<a class="topbar__brand" href="/admin"><img src="/assets/brand/favicon-64.png" alt="" width="32" height="32"><span>Rat Factory</span></a>`}
  <span class="topbar__title">${title}</span>
  <a class="topbar__shop" href="/" target="_blank" rel="noopener">View shop ↗</a>
</header>
<nav class="tabs" aria-label="Admin">
  ${NAV.map(([key, href, label, d]) => html`<a href="${href}"${section === key ? raw(' aria-current="page"') : ''}>
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
    <span>${label}</span>${counts[key] ? html`<b class="tabs__count">${counts[key]}</b>` : ''}</a>`)}
</nav>
<main class="main">
${modeLine()}
${ctx.flash ? html`<div class="flash flash--${ctx.flash.type || 'info'}" role="status">${ctx.flash.message}</div>` : ''}
${body}
</main>
</body>
</html>`;
}

const csrfField = (ctx) => html`<input type="hidden" name="_csrf" value="${ctx.csrf}">`;

function login(ctx, { error, demo, next }) {
  return html`<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Log in · Rat Factory admin</title><meta name="robots" content="noindex"><link rel="manifest" href="/admin/manifest.webmanifest">
<link rel="apple-touch-icon" href="/assets/brand/apple-touch-icon.png"><link rel="stylesheet" href="/assets/css/admin.css?v=${ASSET_V}"></head>
<body class="login-page"><main class="login">
<img src="/assets/brand/icon-192.png" alt="Rat Factory" width="96" height="96">
<h1>Shop admin</h1>
${error ? html`<div class="flash flash--error" role="alert">${error}</div>` : ''}
${demo ? html`<div class="flash flash--info"><strong>Demo login</strong> (only on a test copy): ${'admin@example.com'} / ${'ratfactory-demo'}. Set ADMIN_EMAIL and ADMIN_PASSWORD before going live.</div>` : ''}
<form method="post" action="/admin/login">
  ${csrfField(ctx)}<input type="hidden" name="next" value="${next || '/admin'}">
  <label class="field"><span>Email</span><input name="email" type="email" autocomplete="username" required autofocus></label>
  <label class="field"><span>Password</span><input name="password" type="password" autocomplete="current-password" required></label>
  <button class="btn btn--primary btn--block" type="submit">Log in</button>
</form></main></body></html>`;
}

// ---- dashboard ---------------------------------------------------------------
function dashboard(ctx, { counts, recent, lowStock, revenue, lastSync, backupDue }) {
  const tile = (n, label, href, tone = '') => html`<a class="tile${tone ? ' tile--' + tone : ''}" href="${href}"><b>${n}</b><span>${label}</span></a>`;
  const body = html`
${backupDue ? html`<p class="flash flash--info">It's been a while since your last backup. <a href="/admin/settings/backup">Download one now</a> and keep it somewhere private.</p>` : ''}
<div class="tiles">
  ${tile(counts.to_post, 'Paid, to post', '/admin/post', counts.to_post ? 'red' : '')}
  ${tile(counts.labelled, 'Labels made — confirm dispatch', '/admin/post#labelled', counts.labelled ? 'amber' : '')}
  ${tile(formatGBP(revenue.week), 'Taken in the last 7 days', '/admin/orders?tab=paid')}
  ${tile(counts.awaiting, 'Checkouts in progress', '/admin/orders?tab=awaiting')}
</div>
<div class="quick">
  <a class="btn btn--primary" href="/admin/products/new">+ Add product</a>
  <a class="btn" href="/admin/post">Post orders</a>
  <a class="btn" href="/admin/homepage">Edit home page</a>
</div>
<section class="card">
  <h2>Latest orders</h2>
  ${recent.length ? orderList(recent) : html`<p class="muted">No orders yet. Try one: add something to your basket on the shop and check out${config.modes.payments === 'simulated' ? ' with the payment simulator' : ''}.</p>`}
  <p><a href="/admin/orders">All orders →</a></p>
</section>
<section class="card">
  <h2>Low stock</h2>
  ${lowStock.length ? html`<ul class="rows">${lowStock.map((r) => html`<li><a href="/admin/products/${r.product_id}">${r.name}${r.label ? html` <span class="muted">(${r.label})</span>` : ''}</a><span class="${r.stock <= 0 ? 'neg' : ''}">${r.stock <= 0 ? 'Sold out' : `${r.stock} left`}</span></li>`)}</ul>` : html`<p class="muted">Nothing is running low.</p>`}
</section>
${config.modes.clickDrop === 'live' ? html`<p class="muted small">Click & Drop last checked: ${lastSync ? dateUK(lastSync) : 'not yet'}</p>` : ''}`;
  return layout(ctx, { title: 'Home', body, section: 'dashboard' });
}

function orderList(list) {
  return html`<ul class="orders">${list.map((o) => html`<li><a href="/admin/orders/${o.id}">
    <span class="orders__top"><b>${o.number}</b><span>${formatGBP(o.total_pence)}</span></span>
    <span class="orders__mid">${o.name} · ${o.itemCount || ''} item${o.itemCount === 1 ? '' : 's'} · ${dateUK(o.paid_at || o.created_at)}</span>
    <span class="orders__chips">${payChip(o)} ${['paid', 'partially_refunded', 'refunded'].includes(o.payment_status) ? chip(FUL[o.fulfilment_status] || [o.fulfilment_status, 'grey']) : ''}${o.stock_conflict ? chip(['Stock problem', 'red']) : ''}</span>
  </a></li>`)}</ul>`;
}

// ---- orders -------------------------------------------------------------------
function orders(ctx, { list, tab, q, counts }) {
  const tabs = [['paid', 'All paid'], ['to_post', 'To post'], ['labelled', 'Label made'], ['dispatched', 'Dispatched'], ['refunded', 'Refunded'], ['awaiting', 'Awaiting payment'], ['cancelled', 'Cancelled'], ['all', 'Everything']];
  const body = html`
<form class="searchbar" method="get"><input type="hidden" name="tab" value="${tab}"><input type="search" name="q" value="${q}" placeholder="Order no., name, email, postcode, tracking…"><button class="btn">Search</button></form>
<div class="seg">${tabs.map(([k, l]) => html`<a href="/admin/orders?tab=${k}"${k === tab ? raw(' aria-current="page"') : ''}>${l}${counts[k] != null ? html` <b>${counts[k]}</b>` : ''}</a>`)}</div>
${list.length ? orderList(list) : html`<p class="muted card">No orders here.</p>`}`;
  return layout(ctx, { title: 'Orders', body, section: 'orders' });
}

function addressLines(o) {
  return [o.name, o.address1, o.address2, o.city, o.county, o.postcode, o.country !== 'GB' ? countryName(o.country) : 'United Kingdom'].filter(Boolean);
}

function orderDetail(ctx, { o, emails, simRow }) {
  const cd = config.modes.clickDrop;
  const paid = ['paid', 'partially_refunded'].includes(o.payment_status);
  const live = o.clickdrop_mode === 'live';
  const trackUrl = o.tracking_number ? `https://www.royalmail.com/track-your-item#/tracking-results/${encodeURIComponent(o.tracking_number)}` : '';
  const stripeLink = o.payment_intent_id && !o.payment_intent_id.startsWith('sim_')
    ? `https://dashboard.stripe.com/${o.payment_mode === 'test' ? 'test/' : ''}payments/${o.payment_intent_id}` : '';

  const step = (n, title, state, content) => html`<li class="step step--${state}"><span class="step__n">${state === 'done' ? '✓' : n}</span><div><h3>${title}</h3>${content}</div></li>`;
  let posting = '';
  if (paid || o.fulfilment_status === 'dispatched') {
    const s1done = Boolean(o.clickdrop_order_id);
    const s2done = Boolean(o.tracking_number) && o.fulfilment_status !== 'unfulfilled' || o.fulfilment_status === 'dispatched';
    const s3done = o.fulfilment_status === 'dispatched';
    posting = html`<section class="card">
  <h2>Post it</h2>
  <ol class="steps">
    ${step(1, 'Send to Click & Drop', s1done ? 'done' : 'todo', s1done
    ? html`<p>In Click & Drop as order <b>#${o.clickdrop_order_id}</b>${o.clickdrop_mode === 'simulated' ? html` <span class="chip chip--grey">SIMULATED</span>` : ''} · ${dateUK(o.clickdrop_sent_at)}</p>`
    : s3done ? html`<p class="muted">Not used for this order.</p>` : html`
      ${o.clickdrop_error ? html`<p class="error">Last attempt failed: ${o.clickdrop_error}</p>` : html`<p class="muted">Copies the address, items and weight into Click & Drop so you don't retype anything.</p>`}
      <form method="post" action="/admin/orders/${o.id}/clickdrop/send">${csrfField(ctx)}<button class="btn btn--primary">Send to Click & Drop${cd === 'simulated' ? ' (simulated)' : ''}</button></form>`)}
    ${step(2, 'Buy postage & print the label (in Click & Drop)', s2done ? 'done' : s1done ? 'now' : 'todo', s2done
    ? html`<p>Label made${o.label_created_at ? ` ${dateUK(o.label_created_at)}` : ''}${o.tracking_number ? html` · tracking <b class="mono">${o.tracking_number}</b>` : ''}</p>${!s3done ? html`<p class="warn">A label is not a dispatch. The customer hasn't been told anything yet.</p>` : ''}`
    : s1done ? html`
      <p>Open Click & Drop, find <b>${o.number}</b>, choose the service, pay for postage and print. The shop picks up the tracking number by itself (every 10 minutes) or when you tap “Check now”.</p>
      <div class="btnrow">
        ${o.clickdrop_mode === 'simulated'
    ? html`<form method="post" action="/admin/clickdrop-sim/${o.clickdrop_order_id}/label">${csrfField(ctx)}<input type="hidden" name="back" value="/admin/orders/${o.id}"><button class="btn btn--sim">Simulate printing the label in Click & Drop</button></form>`
    : html`<a class="btn" href="${CLICKDROP_URL}" target="_blank" rel="noopener">Open Click & Drop ↗</a>`}
        <form method="post" action="/admin/post/sync">${csrfField(ctx)}<input type="hidden" name="back" value="/admin/orders/${o.id}"><button class="btn">Check now</button></form>
        ${config.clickDrop.oba && live ? html`<a class="btn" href="/admin/orders/${o.id}/label.pdf">Download label (OBA)</a>` : ''}
      </div>` : html`<p class="muted">After step 1.</p>`)}
    ${step(3, 'Confirm it has been posted', s3done ? 'done' : s2done ? 'now' : 'todo', s3done
    ? html`<p>Dispatched ${dateUK(o.dispatched_at)}${o.dispatch_source === 'clickdrop' ? ' (confirmed from Click & Drop)' : ''}${o.tracking_number ? html` · <a href="${trackUrl}" target="_blank" rel="noopener">${o.tracking_number}</a>` : ''}. ${o.dispatch_email_at ? 'Customer emailed.' : ''}</p>`
    : html`
      <p class="muted">Do this once the parcel has actually gone. It marks the order dispatched${o.clickdrop_order_id ? ', updates Click & Drop' : ''} and emails the customer their tracking number.</p>
      <form method="post" action="/admin/orders/${o.id}/dispatch" class="stack" data-confirm="Mark ${o.number} as dispatched and email the customer?">
        ${csrfField(ctx)}
        <label class="field"><span>Tracking number ${o.tracking_number ? '(from Click & Drop)' : '(optional)'}</span><input name="tracking" value="${o.tracking_number || ''}" class="mono" autocomplete="off"></label>
        <button class="btn btn--go">Confirm dispatched &amp; email customer</button>
      </form>`)}
  </ol>
  ${s1done && !s3done ? html`<details class="small"><summary>Deleted it in Click & Drop?</summary><form method="post" action="/admin/orders/${o.id}/clickdrop/unlink">${csrfField(ctx)}<p class="muted">Removes the link so the order can be sent again. Any label made for it must not be used.</p><button class="btn btn--small">Unlink from Click & Drop</button></form></details>` : ''}
</section>`;
  }

  const body = html`
<section class="card order-head">
  <div class="order-head__top"><h1>${o.number}</h1><b class="big">${formatGBP(o.total_pence)}</b></div>
  <p>${payChip(o)} ${paid || o.payment_status === 'refunded' ? chip(FUL[o.fulfilment_status] || [o.fulfilment_status, 'grey']) : ''} ${o.payment_mode === 'simulated' ? chip(['Simulated payment', 'grey']) : o.payment_mode === 'test' ? chip(['Stripe test', 'grey']) : ''}</p>
  <p class="muted">Ordered ${dateUK(o.created_at)}${o.paid_at ? ` · paid ${dateUK(o.paid_at)}` : ''}</p>
  ${o.stock_conflict ? html`<p class="error">This was paid after its stock hold ran out and some items had already sold. Check you can fulfil it — otherwise refund it.</p>` : ''}
  ${o.payment_status === 'awaiting_payment' ? html`<p class="muted">The customer is at the payment page. Stock is held until ${dateUK(o.reserved_until)}.</p>
    <form method="post" action="/admin/orders/${o.id}/cancel" data-confirm="Cancel this unpaid order and release its stock?">${csrfField(ctx)}<button class="btn btn--small">Cancel & release stock</button></form>` : ''}
</section>
${posting}
<section class="card">
  <h2>Items</h2>
  <ul class="rows">${o.items.map((it) => html`<li><span>${it.qty} × ${it.product_id ? html`<a href="/admin/products/${it.product_id}">${it.name}</a>` : it.name}${it.option_label ? html` <span class="muted">${it.option_label}</span>` : ''}${it.sku ? html` <span class="muted mono">${it.sku}</span>` : ''}${it.restocked ? html` <span class="chip chip--grey">restocked</span>` : ''}</span><span>${formatGBP(it.unit_pence * it.qty)}</span></li>`)}
    <li><span>Postage — ${o.shipping_name}</span><span>${formatGBP(o.shipping_pence)}</span></li>
    <li class="total"><span>Total</span><span>${formatGBP(o.total_pence)}</span></li>
    ${o.refunded_pence ? html`<li><span>Refunded</span><span class="neg">−${formatGBP(o.refunded_pence)}</span></li>` : ''}
  </ul>
  <p class="muted small">${formatLabel(o.package_format)} · about ${o.weight_g} g incl. packaging</p>
</section>
<section class="card">
  <h2>Customer & delivery</h2>
  <p><b>${o.name}</b><br><a href="mailto:${o.email}">${o.email}</a>${o.phone ? html`<br><a href="tel:${o.phone}">${o.phone}</a>` : ''}</p>
  <pre class="address" id="addr">${addressLines(o).join('\n')}</pre>
  <button class="btn btn--small" type="button" data-copy="#addr">Copy address</button>
  ${o.customer_note ? html`<p class="note"><b>Customer note:</b> ${o.customer_note}</p>` : ''}
  <p><a href="/admin/customers/${encodeURIComponent(o.email)}">All orders from this customer →</a></p>
</section>
${o.isPaid ? html`<section class="card">
  <h2>Payment & refunds</h2>
  <p>${o.payment_mode === 'simulated' ? 'Simulated payment — no real money was taken.' : html`Paid by card through Stripe${o.payment_mode === 'test' ? ' (test mode)' : ''}.`}
  ${stripeLink ? html`<a href="${stripeLink}" target="_blank" rel="noopener">Open in Stripe ↗</a>` : ''}</p>
  ${o.refunds.length ? html`<ul class="rows">${o.refunds.map((r) => html`<li><span>${dateUK(r.created_at)} — ${r.reason || 'Refund'}${r.mode === 'simulated' ? html` <span class="chip chip--grey">simulated</span>` : ''}</span><span>−${formatGBP(r.amount_pence)}</span></li>`)}</ul>` : ''}
  ${o.refundable > 0 ? html`<details${o.payment_status === 'partially_refunded' ? raw(' open') : ''}><summary class="btn btn--small">Refund…</summary>
  <form method="post" action="/admin/orders/${o.id}/refund" class="stack" data-confirm="Refund this amount to the customer's card? This can't be undone.">
    ${csrfField(ctx)}
    <label class="field"><span>Amount (£) — up to ${formatGBP(o.refundable)}</span><input name="amount" inputmode="decimal" value="${poundsInput(o.refundable)}" required></label>
    <label class="field"><span>Reason (for your records)</span><input name="reason" placeholder="e.g. Arrived damaged"></label>
    <label class="check"><input type="checkbox" name="restock" value="1"${o.fulfilment_status !== 'dispatched' ? raw(' checked') : ''}> Put the items back into stock</label>
    <label class="check"><input type="checkbox" name="notify" value="1" checked> Email the customer</label>
    <button class="btn btn--danger">Refund now${o.payment_mode === 'simulated' ? ' (simulated)' : ''}</button>
  </form></details>` : html`<p class="muted">Fully refunded.</p>`}
</section>` : ''}
<section class="card">
  <h2>Notes (only you see these)</h2>
  <form method="post" action="/admin/orders/${o.id}/note" class="stack">${csrfField(ctx)}<textarea name="note" rows="3">${o.admin_note}</textarea><button class="btn btn--small">Save note</button></form>
</section>
<section class="card">
  <h2>History</h2>
  <ul class="timeline">${o.events.map((e) => html`<li><time>${dateUK(e.created_at)}</time> ${e.message}</li>`)}</ul>
  ${emails.length ? html`<h3>Emails</h3><ul class="rows">${emails.map((e) => html`<li><a href="/admin/emails/${e.id}">${e.subject}</a>${emailChip(e)}</li>`)}</ul>` : ''}
  ${o.isPaid ? html`<form method="post" action="/admin/orders/${o.id}/resend-confirmation">${csrfField(ctx)}<button class="btn btn--small">Re-send order confirmation</button></form>` : ''}
</section>`;
  return layout(ctx, { title: o.number, body, section: 'orders', back: '/admin/orders' });
}

const emailChip = (e) => (e.status === 'sent' ? chip(['Sent', 'green']) : e.status === 'failed' ? chip(['Failed', 'red']) : e.status === 'outbox' ? chip(['Not sent — outbox', 'grey']) : chip([e.status, 'grey']));

// ---- posting queue --------------------------------------------------------------
function post(ctx, { q, lastSync }) {
  const cd = config.modes.clickDrop;
  const row = (o, extra = '') => html`<span class="q__main"><a href="/admin/orders/${o.id}"><b>${o.number}</b></a> ${o.name} · ${o.postcode}<br><span class="muted small">${o.shipping_name} · ${formatLabel(o.package_format)} · ${o.weight_g} g</span>${o.clickdrop_error ? html`<br><span class="error small">${o.clickdrop_error}</span>` : ''}</span>${extra}`;
  const body = html`
<section class="card how">
  <ol>
    <li><b>Send</b> paid orders to Click & Drop${getSetting('clickdrop_auto_send', true) ? ' (happens automatically when an order is paid)' : ''}.</li>
    <li><b>Print labels in Click & Drop</b> — the shop collects the tracking numbers.</li>
    <li><b>Confirm dispatch</b> here once parcels have gone. Customers get their tracking email then, not before.</li>
  </ol>
  <div class="btnrow">
    <form method="post" action="/admin/post/sync">${csrfField(ctx)}<button class="btn">Check Click & Drop now</button></form>
    ${cd === 'live' ? html`<a class="btn" href="${CLICKDROP_URL}" target="_blank" rel="noopener">Open Click & Drop ↗</a>` : html`<a class="btn btn--sim" href="/admin/clickdrop-sim">Click & Drop simulator</a>`}
  </div>
  <p class="muted small">Last checked: ${lastSync ? dateUK(lastSync) : 'not yet'}${cd === 'simulated' ? ' · Royal Mail is SIMULATED until you add your Click & Drop API key.' : ''}</p>
</section>

<section class="card" id="to-send">
  <h2>1 · Paid, not in Click & Drop yet <span class="count">${q.toSend.length}</span></h2>
  ${q.toSend.length ? html`<form method="post" action="/admin/post/send">${csrfField(ctx)}
    <ul class="q">${q.toSend.map((o) => html`<li><label class="check"><input type="checkbox" name="ids[]" value="${o.id}" checked></label>${row(o)}</li>`)}</ul>
    <button class="btn btn--primary">Send selected to Click & Drop</button></form>` : html`<p class="muted">Nothing waiting.</p>`}
</section>

<section class="card" id="awaiting">
  <h2>2 · In Click & Drop — print the label <span class="count">${q.awaitingLabel.length}</span></h2>
  ${q.awaitingLabel.length ? html`<ul class="q">${q.awaitingLabel.map((o) => html`<li>${row(o, o.clickdrop_mode === 'simulated'
    ? html`<form method="post" action="/admin/clickdrop-sim/${o.clickdrop_order_id}/label">${csrfField(ctx)}<input type="hidden" name="back" value="/admin/post"><button class="btn btn--sim btn--small">Simulate label</button></form>`
    : html`<span class="muted small">C&D #${o.clickdrop_order_id}</span>`)}</li>`)}</ul>` : html`<p class="muted">Nothing waiting for a label.</p>`}
</section>

<section class="card" id="labelled">
  <h2>3 · Label made — confirm when posted <span class="count">${q.labelled.length}</span></h2>
  ${q.labelled.length ? html`<form method="post" action="/admin/post/dispatch" data-confirm="Mark the ticked orders as dispatched and email each customer their tracking number?">${csrfField(ctx)}
    <ul class="q">${q.labelled.map((o) => html`<li><label class="check"><input type="checkbox" name="ids[]" value="${o.id}" checked></label>${row(o, html`<span class="mono small">${o.tracking_number || ''}</span>`)}</li>`)}</ul>
    <button class="btn btn--go">Confirm ticked as dispatched &amp; email customers</button></form>` : html`<p class="muted">No labels waiting for dispatch.</p>`}
</section>

${q.recentlyDispatched.length ? html`<section class="card"><h2>Recently dispatched</h2><ul class="rows">${q.recentlyDispatched.map((o) => html`<li><a href="/admin/orders/${o.id}">${o.number} · ${o.name}</a><span class="muted small">${dateUK(o.dispatched_at)}</span></li>`)}</ul></section>` : ''}`;
  return layout(ctx, { title: 'Post orders', body, section: 'post' });
}

function clickdropSim(ctx, { rows }) {
  const body = html`
<section class="card sim-note">
  <h2>Click & Drop simulator</h2>
  <p>Royal Mail isn't connected yet, so orders “sent to Click & Drop” land here instead. Use these buttons to stand in for what you'd do inside Click & Drop. <b>Nothing here buys postage or makes a real label.</b></p>
</section>
<section class="card">
  ${rows.length ? html`<ul class="q">${rows.map((r) => { const p = JSON.parse(r.payload); return html`<li><span class="q__main"><b>#${r.order_identifier}</b> ${r.order_reference} · ${p.recipient?.address?.fullName} · ${p.recipient?.address?.postcode}<br>
    <span class="muted small">${p.packages?.[0]?.packageFormatIdentifier} · ${p.packages?.[0]?.weightInGrams} g · status: ${r.status}${r.tracking_number ? ` · ${r.tracking_number}` : ''}${r.shipped_on ? ` · despatched ${dateUK(r.shipped_on)}` : ''}</span></span>
    <span class="btnrow">${!r.tracking_number ? html`<form method="post" action="/admin/clickdrop-sim/${r.order_identifier}/label">${csrfField(ctx)}<button class="btn btn--sim btn--small">Simulate label</button></form>` : ''}
    ${r.tracking_number && !r.shipped_on ? html`<form method="post" action="/admin/clickdrop-sim/${r.order_identifier}/despatch">${csrfField(ctx)}<button class="btn btn--sim btn--small">Simulate “despatched” in C&D</button></form>` : ''}</span>
    <details class="small"><summary>What the shop sent</summary><pre class="json">${JSON.stringify(p, null, 2)}</pre></details></li>`; })}</ul>` : html`<p class="muted">No simulated Click & Drop orders yet.</p>`}
</section>`;
  return layout(ctx, { title: 'Click & Drop simulator', body, section: 'post', back: '/admin/post' });
}

// ---- products -----------------------------------------------------------------
function products(ctx, { list, tab, q, counts, lowThreshold }) {
  const tabs = [['active', 'Live'], ['soldout', 'Sold out'], ['draft', 'Drafts'], ['archived', 'Archive']];
  const body = html`
<div class="btnrow">
  <a class="btn btn--primary" href="/admin/products/new">+ Add product</a>
  ${counts.soldout ? html`<form method="post" action="/admin/products/archive-sold-out" data-confirm="Move all ${counts.soldout} sold-out live products into the Archive?">${csrfField(ctx)}<button class="btn">Move ${counts.soldout} sold-out to Archive</button></form>` : ''}
</div>
<form class="searchbar" method="get"><input type="hidden" name="tab" value="${tab}"><input type="search" name="q" value="${q}" placeholder="Search products"><button class="btn">Search</button></form>
<div class="seg">${tabs.map(([k, l]) => html`<a href="/admin/products?tab=${k}"${k === tab ? raw(' aria-current="page"') : ''}>${l} <b>${counts[k]}</b></a>`)}</div>
${list.length ? html`<ul class="plist">${list.map((p) => html`<li class="plist__item">
  <a class="plist__img" href="/admin/products/${p.id}">${p.cover ? html`<img src="${imageUrl(p.cover.thumb)}" alt="" width="64" height="64" loading="lazy">` : html`<span>No photo</span>`}</a>
  <span class="plist__main"><a href="/admin/products/${p.id}"><b>${p.name}</b></a>${p.is_demo ? html` <span class="chip chip--grey">demo</span>` : ''}<br>
    <span class="muted small">${p.minPrice !== p.maxPrice ? `${formatGBP(p.minPrice)}–${formatGBP(p.maxPrice)}` : formatGBP(p.minPrice)} · ${p.hasOptions ? `${p.variants.length} ${p.option_name.toLowerCase()}s` : ''} ${p.status === 'draft' ? '· hidden' : ''}</span></span>
  ${!p.hasOptions && p.status !== 'archived' ? html`<form class="qstock" method="post" action="/admin/products/${p.id}/stock">${csrfField(ctx)}
      <button name="delta" value="-1" aria-label="One less">−</button><input name="stock" type="number" min="0" value="${p.variants[0]?.stock ?? 0}" inputmode="numeric" aria-label="Stock for ${p.name}" class="${(p.variants[0]?.stock ?? 0) <= lowThreshold ? 'low' : ''}"><button name="delta" value="1" aria-label="One more">+</button><button class="qstock__save" name="delta" value="0">Save</button>
    </form>` : html`<span class="plist__stock ${p.totalStock <= lowThreshold ? 'low' : ''}">${p.totalStock} in stock</span>`}
</li>`)}</ul>` : html`<p class="muted card">No products here.</p>`}`;
  return layout(ctx, { title: 'Products', body, section: 'products' });
}

function productForm(ctx, { p, errors = {}, isNew }) {
  const v = p.variants && p.variants.length ? p.variants : [{ label: '', stock: 0, sku: '', price_pence: null }];
  const hasOptions = Boolean(p.option_name);
  const rows = hasOptions ? [...v, { label: '', stock: '', sku: '', price_pence: null, blank: true }] : [{ label: '', stock: '', sku: '', price_pence: null, blank: true }];
  const err = (k) => (errors[k] ? html`<span class="field__err">${errors[k]}</span>` : '');
  const body = html`
${errors._form ? html`<div class="flash flash--error">${errors._form}</div>` : ''}
${p.is_demo ? html`<p class="flash flash--info">This is a demo product. Edit it into a real one, or delete it at the bottom of the page.</p>` : ''}
<form method="post" action="${isNew ? '/admin/products/new' : `/admin/products/${p.id}`}" class="pform" data-product-form>
  ${csrfField(ctx)}
  <section class="card">
    <label class="field"><span>Name</span><input name="name" value="${p.name || ''}" required maxlength="140">${err('name')}</label>
    <fieldset class="status-pick"><legend>Where it shows</legend>
      ${[['active', 'Live in shop'], ['draft', 'Hidden (draft)'], ['archived', 'Archive']].map(([val, l]) => html`<label><input type="radio" name="status" value="${val}"${(p.status || 'active') === val ? raw(' checked') : ''}> ${l}</label>`)}
    </fieldset>
    <div class="grid2">
      <label class="field"><span>Price (£)</span><input name="price" inputmode="decimal" value="${poundsInput(p.price_pence)}" required placeholder="0.00">${err('price')}</label>
      <label class="field"><span>Label on photo (optional)</span><input name="limited_note" value="${p.limited_note || ''}" placeholder="One-off / Edition of 20" maxlength="30"></label>
    </div>
    <label class="field"><span>Description</span><textarea name="description" rows="7">${p.description || ''}</textarea><span class="hint">Blank line = new paragraph. Lines starting “- ” become a list.</span></label>
    <label class="field"><span>Category (optional)</span><input name="category" value="${p.category || ''}" list="cats" placeholder="e.g. Bootlegs"><datalist id="cats">${(ctx.categories || []).map((c) => html`<option value="${c}">`)}</datalist></label>
  </section>

  <section class="card">
    <h2>Stock & options</h2>
    <label class="check"><input type="checkbox" name="has_options" value="1"${hasOptions ? raw(' checked') : ''} data-toggle-options> This product comes in options (sizes, colours…)</label>
    <div class="single-stock" data-single${hasOptions ? raw(' hidden') : ''}>
      <div class="grid2">
        <label class="field"><span>Quantity in stock</span><input name="stock" type="number" min="0" inputmode="numeric" value="${hasOptions ? '' : v[0].stock}"></label>
        <label class="field"><span>SKU / code (optional)</span><input name="sku" value="${hasOptions ? '' : v[0].sku || ''}"></label>
      </div>
      ${!hasOptions && v[0].id ? html`<input type="hidden" name="single_variant_id" value="${v[0].id}">` : ''}
    </div>
    <div class="options" data-options${hasOptions ? '' : raw(' hidden')}>
      <label class="field"><span>Option name</span><input name="option_name" value="${p.option_name || 'Size'}" placeholder="Size"></label>
      ${err('options')}
      <table class="vtable"><thead><tr><th>Option</th><th>Stock</th><th>Price (£) <small>blank = same</small></th><th>SKU</th><th><span class="sr-only">Remove</span></th></tr></thead>
      <tbody data-vrows>
      ${rows.map((r, i) => html`<tr>
        <td><input name="v_label_${i}" value="${r.label}" placeholder="${r.blank ? 'Add another…' : ''}" aria-label="Option ${i + 1}">${r.id ? html`<input type="hidden" name="v_id_${i}" value="${r.id}">` : ''}</td>
        <td><input name="v_stock_${i}" type="number" min="0" inputmode="numeric" value="${r.stock}" aria-label="Stock"></td>
        <td><input name="v_price_${i}" inputmode="decimal" value="${poundsInput(r.price_pence)}" aria-label="Price"></td>
        <td><input name="v_sku_${i}" value="${r.sku || ''}" aria-label="SKU"></td>
        <td>${r.id ? html`<label class="rm"><input type="checkbox" name="v_remove_${i}" value="1"> Remove</label>` : ''}</td>
      </tr>`)}
      </tbody></table>
      <input type="hidden" name="v_count" value="${rows.length}" data-vcount>
      <button type="button" class="btn btn--small" data-add-vrow>+ Add option row</button>
    </div>
  </section>

  <section class="card">
    <h2>Postage</h2>
    <div class="grid2">
      <label class="field"><span>Royal Mail size</span><select name="package_format">${PACKAGE_FORMATS.map((f) => html`<option value="${f.id}"${(p.package_format || 'smallParcel') === f.id ? raw(' selected') : ''}>${f.label} — ${f.hint}</option>`)}</select></label>
      <label class="field"><span>Weight of one (grams)</span><input name="weight_g" type="number" min="1" inputmode="numeric" value="${p.weight_g || 250}"></label>
    </div>
    <p class="hint">Used to work out postage at checkout and sent to Click & Drop. Check Royal Mail's current size guide.</p>
    <label class="check"><input type="checkbox" name="ships_worldwide" value="1"${p.ships_worldwide ? raw(' checked') : ''}> Can be posted worldwide</label>
    <p class="hint">Unticked = UK only. Customers can only choose a country outside the UK when everything in their basket is ticked. International prices are on the Postage page${shipping.intlEnabled() ? '' : ' — international postage is switched off there at the moment'}.</p>
    ${p.id && shipping.abroadNeedsQuote(p) ? html`<p class="flash flash--error" role="alert">International postage has no price for a ${formatLabel(p.package_format).toLowerCase()}, so customers abroad can't buy this online — the shop asks them to email you for a quote. To sell it abroad, add a ${formatLabel(p.package_format).toLowerCase()} price to International on the <a href="/admin/shipping">Postage page</a>, or change the size above if it actually fits a smaller one.</p>` : ''}
  </section>

  ${!isNew ? html`<section class="card">
    <h2>Web address</h2>
    <label class="field"><span>/product/</span><input name="slug" value="${p.slug}" pattern="[a-z0-9-]+"></label>
  </section>` : ''}

  <div class="savebar"><button class="btn btn--primary btn--block" type="submit">${isNew ? 'Save & add photos' : 'Save changes'}</button></div>
</form>

${!isNew ? html`<section class="card" id="photos">
  <h2>Photos</h2>
  <p class="hint">The first photo is used on product cards. Phone photos are shrunk before upload.</p>
  <ul class="photos" data-photos>
    ${p.images.map((img, i) => html`<li class="photo" data-id="${img.id}">
      <img src="${imageUrl(img.thumb)}" alt="" width="140" height="140" loading="lazy">
      <form method="post" action="/admin/products/${p.id}/images/${img.id}/alt" class="photo__alt">${csrfField(ctx)}<input name="alt" value="${img.alt}" placeholder="Describe the photo" aria-label="Photo description"><button class="btn btn--small">Save</button></form>
      <div class="photo__btns">
        <form method="post" action="/admin/products/${p.id}/images/${img.id}/move">${csrfField(ctx)}<button name="dir" value="up" class="btn btn--small"${i === 0 ? raw(' disabled') : ''} aria-label="Move earlier">↑</button><button name="dir" value="down" class="btn btn--small"${i === p.images.length - 1 ? raw(' disabled') : ''} aria-label="Move later">↓</button></form>
        <form method="post" action="/admin/products/${p.id}/images/${img.id}/delete" data-confirm="Delete this photo?">${csrfField(ctx)}<button class="btn btn--small btn--danger">Delete</button></form>
      </div>
    </li>`)}
  </ul>
  <label class="upload">
    <input type="file" accept="image/*" multiple data-upload="/admin/products/${p.id}/images">
    <span class="btn btn--primary">+ Add photos</span>
  </label>
  <p class="upload__status" data-upload-status aria-live="polite"></p>
</section>

<section class="card">
  <h2>More</h2>
  <div class="btnrow">
    <a class="btn" href="/product/${p.slug}" target="_blank" rel="noopener">View in shop ↗</a>
    <form method="post" action="/admin/products/${p.id}/delete" data-confirm="Delete ${p.name} for good? (Past orders keep their details.)">${csrfField(ctx)}<button class="btn btn--danger">Delete product</button></form>
  </div>
</section>` : ''}`;
  return layout(ctx, { title: isNew ? 'New product' : p.name, body, section: 'products', back: '/admin/products' });
}

// ---- customers ------------------------------------------------------------------
function customers(ctx, { list, q }) {
  const body = html`
<form class="searchbar" method="get"><input type="search" name="q" value="${q}" placeholder="Name or email"><button class="btn">Search</button></form>
<section class="card">${list.length ? html`<ul class="rows">${list.map((c) => html`<li><a href="/admin/customers/${encodeURIComponent(c.email)}"><b>${c.name}</b><br><span class="muted small">${c.email}</span></a><span class="right">${c.orders} order${c.orders === 1 ? '' : 's'}<br><span class="muted small">${formatGBP(c.spent)}</span></span></li>`)}</ul>` : html`<p class="muted">No customers yet.</p>`}</section>`;
  return layout(ctx, { title: 'Customers', body, section: 'more', back: '/admin/more' });
}

function customer(ctx, { email, list }) {
  const latest = list[0];
  const body = html`<section class="card"><h2>${latest ? latest.name : email}</h2><p><a href="mailto:${email}">${email}</a>${latest && latest.phone ? html`<br><a href="tel:${latest.phone}">${latest.phone}</a>` : ''}</p>
  ${latest ? html`<pre class="address">${addressLines(latest).join('\n')}</pre>` : ''}</section>
  <section class="card"><h2>Orders</h2>${orderList(list)}</section>`;
  return layout(ctx, { title: 'Customer', body, section: 'more', back: '/admin/customers' });
}

// ---- site content -----------------------------------------------------------------
function homepage(ctx, { s, products, unsupported }) {
  const warn = (k) => (unsupported[k] && unsupported[k].length ? html`<span class="field__err">These characters aren't in your lettering reference and will be left out: ${unsupported[k].join(' ')}</span>` : '');
  const body = html`
<form method="post" action="/admin/homepage" class="stack">
  ${csrfField(ctx)}
  <section class="card">
    <h2>Top section</h2>
    <label class="field"><span>Headline (each line is a line on the page)</span><textarea name="hero_headline" rows="3" data-lettering-preview="#pv-head">${s.hero_headline}</textarea>${warn('hero_headline')}</label>
    <div class="lpreview lpreview--cream" id="pv-head" aria-live="polite"></div>
    <label class="field"><span>Sub-heading</span><textarea name="hero_subheading" rows="2" data-lettering-preview="#pv-sub">${s.hero_subheading}</textarea>${warn('hero_subheading')}</label>
    <div class="lpreview lpreview--cream" id="pv-sub" aria-live="polite"></div>
    <div class="grid2">
      <label class="field"><span>Button text</span><input name="hero_button_text" value="${s.hero_button_text}"></label>
      <label class="field"><span>Button goes to</span><input name="hero_button_link" value="${s.hero_button_link}"></label>
    </div>
    <label class="field"><span>Featured product (its first photo shows on the right)</span>
      <select name="featured_product_id"><option value="">— newest product with a photo —</option>
      ${products.map((p) => html`<option value="${p.id}"${Number(s.featured_product_id) === p.id ? raw(' selected') : ''}>${p.name}${p.status === 'archived' ? ' (archived)' : ''}</option>`)}</select></label>
  </section>
  <section class="card">
    <h2>Product strip & red banner</h2>
    <label class="field"><span>Heading above the products</span><input name="new_heading" value="${s.new_heading}" data-lettering-preview="#pv-new">${warn('new_heading')}</label>
    <div class="lpreview lpreview--black" id="pv-new"></div>
    <label class="field"><span>How many products to show</span><input name="new_count" type="number" min="3" max="24" value="${s.new_count}"></label>
    <label class="field"><span>Red banner heading</span><input name="promo_heading" value="${s.promo_heading}" data-lettering-preview="#pv-promo">${warn('promo_heading')}</label>
    <div class="lpreview lpreview--red" id="pv-promo"></div>
    <div class="grid2">
      <label class="field"><span>Banner button text</span><input name="promo_button_text" value="${s.promo_button_text}"></label>
      <label class="field"><span>Banner button goes to</span><input name="promo_button_link" value="${s.promo_button_link}"></label>
    </div>
  </section>
  <div class="savebar"><button class="btn btn--primary btn--block">Save home page</button></div>
</form>
<section class="card">
  <h2>Optional: your own photo instead of the featured product</h2>
  ${s.hero_image ? html`<img src="${imageUrl(s.hero_image)}" alt="" class="hero-thumb"><form method="post" action="/admin/homepage/hero-image/remove">${csrfField(ctx)}<button class="btn btn--small btn--danger">Remove photo (go back to featured product)</button></form>` : html`<p class="hint">Leave empty to use the featured product's photo.</p>`}
  <label class="upload"><input type="file" accept="image/*" data-upload="/admin/homepage/hero-image" data-single><span class="btn">Upload a photo</span></label>
  <p class="upload__status" data-upload-status aria-live="polite"></p>
</section>
<p class="hint">Big headings are drawn from your alphabet reference sheet (A–Z, 0–9 and . , : ; & ! ? % / # - * ').</p>`;
  return layout(ctx, { title: 'Home page', body, section: 'more', back: '/admin/more' });
}

function pages(ctx, { s }) {
  const area = (k, label, rows = 8) => html`<label class="field"><span>${label}</span><textarea name="${k}" rows="${rows}">${s[k]}</textarea></label>`;
  const body = html`
<form method="post" action="/admin/pages" class="stack">
  ${csrfField(ctx)}
  <section class="card">
    <label class="field"><span>Contact email (shown in the footer and on emails)</span><input name="contact_email" type="email" value="${s.contact_email}"></label>
    <label class="field"><span>Business name and address (shown on the Contact page and in the footer)</span><textarea name="business_details" rows="4" placeholder="Rat Factory is run by Your Name&#10;Street address&#10;Town&#10;Postcode">${s.business_details}</textarea><span class="hint">UK law requires online shops to show who runs the business and a real postal address (not a PO box). A virtual business address is fine.</span></label>
  </section>
  <section class="card"><h2>About</h2>${area('about_body', 'About page text', 8)}</section>
  <section class="card"><h2>Delivery</h2>${area('delivery_body', 'Delivery page text', 10)}</section>
  <section class="card"><h2>Returns</h2>${area('returns_body', 'Returns page text', 8)}</section>
  <section class="card"><h2>Privacy</h2>${area('privacy_body', 'Privacy page text', 8)}</section>
  <section class="card"><h2>Terms</h2>${area('terms_body', 'Terms page text', 6)}</section>
  <p class="hint">Blank line = new paragraph. “## ” at the start of a line makes a heading. “- ” makes a list. The policy texts are starting templates — have them checked.</p>
  <div class="savebar"><button class="btn btn--primary btn--block">Save pages</button></div>
</form>`;
  return layout(ctx, { title: 'Pages & policies', body, section: 'more', back: '/admin/more' });
}

function shippingPage(ctx, { methods, services }) {
  const money = (m, k) => poundsInput(m[k]);
  const methodForm = (m) => html`<form method="post" action="/admin/shipping/${m.id || 'new'}" class="card stack">
    ${csrfField(ctx)}
    <div class="grid2">
      <label class="field"><span>Name customers see</span><input name="name" value="${m.name || ''}" required></label>
      <label class="field"><span>Where</span><select name="zone"><option value="UK"${m.zone !== 'INTL' ? raw(' selected') : ''}>UK</option><option value="INTL"${m.zone === 'INTL' ? raw(' selected') : ''}>Outside the UK</option></select></label>
    </div>
    <label class="field"><span>Short description</span><input name="description" value="${m.description || ''}"></label>
    <div class="grid4">
      ${PACKAGE_FORMATS.map((f) => html`<label class="field"><span>${f.label} £</span><input name="${f.field}" inputmode="decimal" value="${money(m, f.field)}" placeholder="—"></label>`)}
    </div>
    <div class="grid2">
      <label class="field"><span>Free when order is over £ (optional)</span><input name="free_over" inputmode="decimal" value="${money(m, 'free_over_pence')}"></label>
      <label class="field"><span>Click & Drop service code (optional)</span><input name="service_code" value="${m.service_code || ''}" maxlength="10" class="mono" placeholder="leave blank to choose in C&D"></label>
    </div>
    <label class="check"><input type="checkbox" name="active" value="1"${m.active || !m.id ? raw(' checked') : ''}> Offer this at checkout</label>
    <div class="btnrow"><button class="btn btn--primary">${m.id ? 'Save' : 'Add method'}</button>
    ${m.id ? html`<button class="btn btn--danger" formaction="/admin/shipping/${m.id}/delete" data-confirm-click="Delete this postage method?">Delete</button>` : ''}</div>
  </form>`;
  const body = html`
<p class="hint card">These are what customers pay. The starting prices are examples — set your own. An order is charged at the size of its biggest item; leave a size blank if the method can't take it.</p>
${methods.map(methodForm)}
<details class="card"><summary><b>+ Add a postage method</b></summary>${methodForm({ zone: 'UK', active: 1 })}</details>
<section class="card">
  <h2>Service codes on your Click & Drop account</h2>
  <form method="post" action="/admin/shipping/services">${csrfField(ctx)}<button class="btn">Fetch from Click & Drop${config.modes.clickDrop === 'simulated' ? ' (simulated)' : ''}</button></form>
  ${services ? html`<ul class="rows">${services.flatMap((c) => (c.services || []).map((sv) => html`<li><span>${sv.serviceName} <span class="muted small">${c.shippingAccountName}</span></span><b class="mono">${sv.serviceCode}</b></li>`))}</ul>` : ''}
</section>`;
  return layout(ctx, { title: 'Postage', body, section: 'more', back: '/admin/more' });
}

function settings(ctx, { s, demoCount, lastSync, lastBackup }) {
  const m = config.modes;
  const row = (name, ok, state, need) => html`<li class="conn conn--${ok ? 'ok' : 'off'}"><b>${name}</b><span>${state}</span>${need ? html`<p class="small muted">${need}</p>` : ''}</li>`;
  const body = html`
<section class="card" id="connections">
  <h2>Connections</h2>
  <ul class="conns">
    ${row('Card payments (Stripe)', m.payments === 'live', m.payments === 'live' ? 'Live — real payments' : m.payments === 'test' ? 'Test mode — no real money' : 'Simulated — not connected',
    m.payments === 'live' ? '' : m.payments === 'test'
      ? 'Connected with Stripe test keys. To take real payments, swap STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET for the live ones. See the launch guide.'
      : 'Needs STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET in the server settings. See the launch guide.')}
    ${row('Order emails (Resend)', m.email === 'live', m.email === 'live' ? `Sending from ${config.email.from}` : 'Outbox only — emails are written but not sent',
    m.email === 'live' ? '' : 'Needs a domain, then RESEND_API_KEY and EMAIL_FROM.')}
    ${row('Royal Mail Click & Drop', m.clickDrop === 'live', m.clickDrop === 'live' ? `Connected${config.clickDrop.oba ? ' (OBA: label download on)' : ''}` : 'Simulated — not connected',
    m.clickDrop === 'live' ? '' : 'Needs CLICKDROP_API_KEY from Click & Drop → Settings → Integrations → Click & Drop API.')}
  </ul>
  <div class="btnrow">
    <form method="post" action="/admin/settings/test-email" class="inline">${csrfField(ctx)}<input name="to" type="email" placeholder="your email" value="${s.contact_email}" aria-label="Send test email to"><button class="btn btn--small">Send test email</button></form>
    <form method="post" action="/admin/settings/test-clickdrop">${csrfField(ctx)}<button class="btn btn--small">Test Click & Drop connection</button></form>
  </div>
  ${lastSync ? html`<p class="muted small">Click & Drop last checked ${dateUK(lastSync)}.</p>` : ''}
</section>

<form method="post" action="/admin/settings" class="stack">
  ${csrfField(ctx)}
  <section class="card">
    <h2>Orders & Royal Mail</h2>
    <label class="field"><span>Email new-order alerts to (optional)</span><input name="shop_notify_email" type="email" value="${s.shop_notify_email}"></label>
    <label class="check"><input type="checkbox" name="clickdrop_auto_send" value="1"${s.clickdrop_auto_send ? raw(' checked') : ''}> Send paid orders to Click & Drop automatically</label>
    <label class="check"><input type="checkbox" name="clickdrop_auto_confirm" value="1"${s.clickdrop_auto_confirm ? raw(' checked') : ''}> When Click & Drop says an order is despatched, confirm dispatch here and email the customer automatically</label>
    <p class="hint">Leave this off unless you mark orders “Despatched” in Click & Drop yourself. In Click & Drop, also untick “Mark order as despatched when label is generated” so a label never counts as a dispatch.</p>
    <label class="field"><span>Trading name on Click & Drop orders (optional)</span><input name="clickdrop_trading_name" value="${s.clickdrop_trading_name}"></label>
    <div class="grid2">
      <label class="field"><span>Packaging weight added to each parcel (g)</span><input name="packaging_weight_g" type="number" min="0" value="${s.packaging_weight_g}"></label>
      <label class="field"><span>Warn me when stock is at or below</span><input name="low_stock_threshold" type="number" min="0" value="${s.low_stock_threshold}"></label>
    </div>
    <label class="check"><input type="checkbox" name="auto_archive_sold_out" value="1"${s.auto_archive_sold_out ? raw(' checked') : ''}> Move products to the Archive automatically when they sell out</label>
  </section>
  <div class="savebar"><button class="btn btn--primary btn--block">Save settings</button></div>
</form>

<section class="card" id="backup">
  <h2>Backups</h2>
  <p>Saves a copy of everything — products, orders, customer details and photos — as one file on your device. Railway's Hobby plan doesn't back up for you, so download one every week or two and keep it somewhere private.</p>
  <p><a class="btn btn--primary" href="/admin/settings/backup">Download a backup</a></p>
  <p class="muted small">Last backup: ${lastBackup ? dateUK(lastBackup) : 'never'}</p>
</section>

<section class="card">
  <h2>Your login</h2>
  <form method="post" action="/admin/settings/password" class="stack">
    ${csrfField(ctx)}
    <label class="field"><span>Current password</span><input name="current" type="password" autocomplete="current-password" required></label>
    <label class="field"><span>New password (12+ characters)</span><input name="password" type="password" autocomplete="new-password" minlength="12" required></label>
    <button class="btn">Change password</button>
  </form>
  <form method="post" action="/admin/logout"><button class="btn btn--small" type="submit">Log out</button>${csrfField(ctx)}</form>
</section>

${demoCount ? html`<section class="card">
  <h2>Demo products</h2>
  <p>${demoCount} demo product${demoCount === 1 ? '' : 's'} are still in the shop.</p>
  <form method="post" action="/admin/settings/delete-demo" data-confirm="Delete all ${demoCount} demo products and their photos?">${csrfField(ctx)}<button class="btn btn--danger">Delete all demo products</button></form>
</section>` : ''}`;
  return layout(ctx, { title: 'Settings', body, section: 'more', back: '/admin/more' });
}

function emails(ctx, { list }) {
  const body = html`
${config.modes.email !== 'live' ? html`<p class="flash flash--info">Email isn't connected yet, so these were written but <b>not sent</b>. They show exactly what customers will get.</p>` : ''}
<section class="card">${list.length ? html`<ul class="rows">${list.map((e) => html`<li><a href="/admin/emails/${e.id}"><b>${e.subject}</b><br><span class="muted small">to ${e.to_addr} · ${dateUK(e.created_at)}</span></a>${emailChip(e)}</li>`)}</ul>` : html`<p class="muted">No emails yet.</p>`}</section>`;
  return layout(ctx, { title: 'Emails', body, section: 'more', back: '/admin/more' });
}

function emailView(ctx, { e }) {
  const body = html`<section class="card"><p>${emailChip(e)} to <b>${e.to_addr}</b> · ${dateUK(e.created_at)}</p>${e.error ? html`<p class="error">${e.error}</p>` : ''}
  <h2>${e.subject}</h2><p><a class="btn btn--small" href="/admin/emails/${e.id}/html" target="_blank" rel="noopener">Open the designed version ↗</a></p><pre class="emailtext">${e.text}</pre></section>`;
  return layout(ctx, { title: 'Email', body, section: 'more', back: '/admin/emails' });
}

function more(ctx) {
  const items = [
    ['/admin/homepage', 'Home page', 'Headline, featured product, banners'],
    ['/admin/pages', 'Pages & policies', 'About, delivery, returns, privacy, terms, contact email'],
    ['/admin/shipping', 'Postage', 'What customers pay; Click & Drop service codes'],
    ['/admin/customers', 'Customers', 'Everyone who has ordered'],
    ['/admin/emails', 'Emails', 'Everything the shop has sent'],
    ['/admin/settings', 'Settings & connections', 'Stripe, email, Royal Mail, password'],
    ...(config.modes.clickDrop === 'simulated' ? [['/admin/clickdrop-sim', 'Click & Drop simulator', 'Stand-in for Royal Mail while it isn’t connected']] : []),
  ];
  const body = html`<ul class="menu">${items.map(([href, t, d]) => html`<li><a href="${href}"><b>${t}</b><span>${d}</span></a></li>`)}</ul>
  <section class="card install">
    <h2>Put this on your phone's home screen</h2>
    <p><b>iPhone:</b> open this page in Safari → Share → “Add to Home Screen”.<br><b>Android:</b> Chrome menu ⋮ → “Add to Home screen” / “Install app”.</p>
    <p class="muted small">It then opens full-screen like an app, with the RF icon.</p>
  </section>`;
  return layout(ctx, { title: 'More', body, section: 'more' });
}

function message(ctx, title, text) {
  return layout(ctx, { title, body: html`<section class="card"><p>${text}</p></section>` });
}

module.exports = { layout, login, dashboard, orders, orderDetail, post, clickdropSim, products, productForm, customers, customer, homepage, pages, shippingPage, settings, emails, emailView, more, message };
