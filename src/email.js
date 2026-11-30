'use strict';
// Customer and shop emails.
//  - Sent through Resend when RESEND_API_KEY and EMAIL_FROM are set.
//  - Otherwise every email is kept in the admin "Emails" log, marked
//    "Not sent — outbox only", so the wording can be checked.

const config = require('./config');
const { run, get, now, getSetting } = require('./db');
const { html, raw, esc } = require('./html');
const { formatGBP, dateUK } = require('./util');

async function send({ to, subject, htmlBody, text, kind = '', orderId = null }) {
  const live = config.modes.email === 'live';
  const r = run('INSERT INTO emails(created_at, kind, order_id, to_addr, subject, html, text, status) VALUES(?,?,?,?,?,?,?,?)',
    now(), kind, orderId, to, subject, htmlBody, text, live ? 'sending' : 'outbox');
  const id = Number(r.lastInsertRowid);
  if (!live) return { id, status: 'outbox' };
  try {
    const res = await fetch(`${config.email.apiBase}/emails`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.email.resendKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: config.email.from, to: [to], subject, html: htmlBody, text,
        reply_to: config.email.replyTo || getSetting('contact_email', '') || undefined,
      }),
      signal: AbortSignal.timeout(20000),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.message || `Email provider error (HTTP ${res.status})`);
    run("UPDATE emails SET status = 'sent', provider_id = ? WHERE id = ?", json.id || '', id);
    return { id, status: 'sent' };
  } catch (err) {
    run("UPDATE emails SET status = 'failed', error = ? WHERE id = ?", String(err.message || err), id);
    console.error('Email failed:', err.message);
    return { id, status: 'failed', error: err.message };
  }
}

// ---- templates -------------------------------------------------------------
function shell(title, body) {
  const logo = config.baseUrl.startsWith('https://') ? `${config.baseUrl}/assets/brand/logo-stacked-440.png` : '';
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>${esc(title)}</title></head>
<body style="margin:0;background:#efe4cc;font-family:Arial,Helvetica,sans-serif;color:#111">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#efe4cc"><tr><td align="center" style="padding:16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#fbf6ea;border:3px solid #111">
<tr><td style="background:#d8161d;padding:14px 18px;border-bottom:3px solid #111">
${logo ? `<img src="${logo}" width="150" alt="Rat Factory" style="display:block;border:0">` : '<div style="font:bold 26px Impact,Arial Black,sans-serif;color:#fff;letter-spacing:1px">RAT FACTORY</div>'}
</td></tr>
<tr><td style="padding:22px 20px;font-size:15px;line-height:1.5">${body}</td></tr>
<tr><td style="padding:14px 20px;border-top:2px solid #111;font-size:12px;color:#444">
Rat Factory · ${esc(getSetting('contact_email', ''))}<br>
<a href="${config.baseUrl}" style="color:#d8161d">${esc(config.baseUrl.replace(/^https?:\/\//, ''))}</a>
</td></tr></table></td></tr></table></body></html>`;
}

function itemsTable(order) {
  const rows = order.items.map((it) => `<tr><td style="padding:6px 0;border-bottom:1px solid #ddd">${esc(it.name)}${it.option_label ? `<br><span style="color:#555;font-size:13px">${esc(it.option_label)}</span>` : ''}</td>
<td style="padding:6px 0;border-bottom:1px solid #ddd;text-align:center">${it.qty}</td>
<td style="padding:6px 0;border-bottom:1px solid #ddd;text-align:right">${formatGBP(it.unit_pence * it.qty)}</td></tr>`).join('');
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:14px;margin:12px 0">
<tr><th align="left" style="border-bottom:2px solid #111">Item</th><th style="border-bottom:2px solid #111">Qty</th><th align="right" style="border-bottom:2px solid #111">Price</th></tr>
${rows}
<tr><td colspan="2" style="padding-top:8px">Subtotal</td><td align="right" style="padding-top:8px">${formatGBP(order.subtotal_pence)}</td></tr>
<tr><td colspan="2">Postage (${esc(order.shipping_name)})</td><td align="right">${order.shipping_pence ? formatGBP(order.shipping_pence) : 'Free'}</td></tr>
<tr><td colspan="2" style="font-weight:bold;font-size:16px">Total paid</td><td align="right" style="font-weight:bold;font-size:16px">${formatGBP(order.total_pence)}</td></tr>
</table>`;
}

function addressBlock(o) {
  return [o.name, o.address1, o.address2, o.city, o.county, o.postcode, o.country !== 'GB' ? o.country : '']
    .filter(Boolean).map(esc).join('<br>');
}
function addressText(o) {
  return [o.name, o.address1, o.address2, o.city, o.county, o.postcode, o.country !== 'GB' ? o.country : ''].filter(Boolean).join('\n');
}
const itemsText = (o) => o.items.map((it) => `- ${it.qty} × ${it.name}${it.option_label ? ` (${it.option_label})` : ''} — ${formatGBP(it.unit_pence * it.qty)}`).join('\n');
const orderLink = (o) => `${config.baseUrl}/order/${o.token}`;
const trackingUrl = (n) => `https://www.royalmail.com/track-your-item#/tracking-results/${encodeURIComponent(n)}`;
const btn = (href, label) => `<p style="margin:18px 0"><a href="${href}" style="display:inline-block;background:#d8161d;color:#fff;text-decoration:none;font-weight:bold;padding:10px 16px;border:2px solid #111">${esc(label)}</a></p>`;

function orderConfirmation(order) {
  const subject = `Order ${order.number} confirmed — Rat Factory`;
  const body = `<h1 style="font-size:22px;margin:0 0 8px">Thanks, ${esc(order.name.split(' ')[0])}. Your order is in.</h1>
<p>Order <strong>${order.number}</strong> · ${dateUK(order.paid_at || order.created_at)}</p>
${itemsTable(order)}
<p><strong>Posting to</strong><br>${addressBlock(order)}</p>
<p>We'll email you again with a Royal Mail tracking number when it's on its way.</p>
${btn(orderLink(order), 'View your order')}`;
  const text = `Thanks, your Rat Factory order ${order.number} is confirmed.\n\n${itemsText(order)}\nPostage (${order.shipping_name}): ${formatGBP(order.shipping_pence)}\nTotal paid: ${formatGBP(order.total_pence)}\n\nPosting to:\n${addressText(order)}\n\nWe'll email you a tracking number when it's dispatched.\nView your order: ${orderLink(order)}`;
  return { to: order.email, subject, htmlBody: shell(subject, body), text, kind: 'order_confirmation', orderId: order.id };
}

function newOrderAlert(order, to) {
  const subject = `New order ${order.number} — ${formatGBP(order.total_pence)}`;
  const body = `<h1 style="font-size:20px;margin:0 0 8px">New order ${order.number}</h1>
${itemsTable(order)}
<p><strong>Customer</strong><br>${esc(order.email)}${order.phone ? '<br>' + esc(order.phone) : ''}</p>
<p><strong>Post to</strong><br>${addressBlock(order)}</p>
${order.customer_note ? `<p><strong>Note from customer</strong><br>${esc(order.customer_note)}</p>` : ''}
${btn(`${config.baseUrl}/admin/orders/${order.id}`, 'Open in admin')}`;
  const text = `New order ${order.number}\n\n${itemsText(order)}\nTotal: ${formatGBP(order.total_pence)}\n\n${order.email}\n${addressText(order)}\n\n${config.baseUrl}/admin/orders/${order.id}`;
  return { to, subject, htmlBody: shell(subject, body), text, kind: 'new_order_alert', orderId: order.id };
}

function dispatched(order) {
  const subject = `Your Rat Factory order ${order.number} is on its way`;
  const tracking = order.tracking_number
    ? `<p>Royal Mail tracking number: <strong>${esc(order.tracking_number)}</strong></p>${btn(trackingUrl(order.tracking_number), 'Track with Royal Mail')}`
    : '<p>This service does not include tracking.</p>';
  const body = `<h1 style="font-size:22px;margin:0 0 8px">It's on its way.</h1>
<p>Order <strong>${order.number}</strong> was posted ${dateUK(order.dispatched_at, false)} with ${esc(order.shipping_name)}.</p>
${tracking}
<p><strong>Posting to</strong><br>${addressBlock(order)}</p>
<p style="font-size:13px;color:#555">Tracking can take a few hours to show the first scan.</p>`;
  const text = `Your Rat Factory order ${order.number} is on its way (${order.shipping_name}).\n${order.tracking_number ? `Tracking number: ${order.tracking_number}\nTrack: ${trackingUrl(order.tracking_number)}` : ''}\n\nPosting to:\n${addressText(order)}`;
  return { to: order.email, subject, htmlBody: shell(subject, body), text, kind: 'dispatched', orderId: order.id };
}

function refunded(order, amount) {
  const subject = `Refund for Rat Factory order ${order.number}`;
  const body = `<h1 style="font-size:22px;margin:0 0 8px">Refund issued</h1>
<p>We've refunded <strong>${formatGBP(amount)}</strong> for order <strong>${order.number}</strong> to your original payment method.</p>
<p>Banks usually take 5–10 working days to show it.</p>`;
  const text = `We've refunded ${formatGBP(amount)} for Rat Factory order ${order.number} to your original payment method. Banks usually take 5-10 working days to show it.`;
  return { to: order.email, subject, htmlBody: shell(subject, body), text, kind: 'refund', orderId: order.id };
}

function testEmail(to) {
  const subject = 'Test email from your Rat Factory shop';
  return { to, subject, htmlBody: shell(subject, '<p>If you can read this, order emails will reach customers.</p>'), text: 'Test email from your Rat Factory shop.', kind: 'test' };
}

const lastEmails = (limit = 100) => require('./db').all('SELECT id, created_at, kind, order_id, to_addr, subject, status, error FROM emails ORDER BY id DESC LIMIT ?', limit);
const getEmail = (id) => get('SELECT * FROM emails WHERE id = ?', id);

module.exports = { send, orderConfirmation, newOrderAlert, dispatched, refunded, testEmail, lastEmails, getEmail, trackingUrl };
// html/raw kept available for callers composing custom emails
module.exports.html = html; module.exports.raw = raw;
