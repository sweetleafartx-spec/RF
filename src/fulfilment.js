'use strict';
// Order-to-label workflow with Royal Mail Click & Drop.
//
//   1. SEND      paid order -> Click & Drop (automatic on payment, or by button)
//   2. LABEL     you buy postage + print the label inside Click & Drop.
//                The shop picks up the tracking number ("Label generated").
//                A label is NOT a dispatch: nothing is sent to the customer yet.
//   3. DISPATCH  you confirm the parcel has gone (one tap, single or bulk).
//                Only then is the order marked dispatched, Click & Drop is
//                updated and the customer gets the tracking email.

const { get, all, run, now, getSetting } = require('./db');
const orders = require('./orders');
const clickdrop = require('./clickdrop');
const email = require('./email');
const { dateUK } = require('./util');

const SENDABLE = "payment_status IN ('paid','partially_refunded') AND fulfilment_status = 'unfulfilled' AND clickdrop_order_id IS NULL";

async function sendToClickDrop(orderIds) {
  const c = clickdrop.client();
  const list = orderIds.map((id) => get(`SELECT id FROM orders WHERE id = ? AND ${SENDABLE}`, id)).filter(Boolean).map((r) => orders.getOrder(r.id));
  const summary = { sent: 0, failed: [], mode: c.mode };
  const tradingName = getSetting('clickdrop_trading_name', '');
  for (let i = 0; i < list.length; i += 100) {
    const batch = list.slice(i, i + 100);
    let res;
    try {
      res = await c.createOrders(batch.map((o) => clickdrop.buildOrder(o, { tradingName })));
    } catch (err) {
      for (const o of batch) {
        run('UPDATE orders SET clickdrop_error = ? WHERE id = ?', err.message, o.id);
        orders.addEvent(o.id, 'clickdrop_error', `Could not send to Click & Drop: ${err.message}`);
        summary.failed.push({ number: o.number, error: err.message });
      }
      continue;
    }
    for (const created of res.createdOrders || []) {
      const o = batch.find((x) => x.number === created.orderReference);
      if (!o) continue;
      run(`UPDATE orders SET clickdrop_order_id = ?, clickdrop_sent_at = ?, clickdrop_mode = ?, clickdrop_error = NULL,
           fulfilment_status = 'sent_to_clickdrop' WHERE id = ?`, created.orderIdentifier, now(), c.mode, o.id);
      orders.addEvent(o.id, 'clickdrop_sent', `Sent to Click & Drop${c.mode === 'simulated' ? ' (SIMULATED)' : ''} as order #${created.orderIdentifier}. Next: buy postage and print the label in Click & Drop.`);
      summary.sent++;
    }
    for (const failed of res.failedOrders || []) {
      const o = batch.find((x) => x.number === failed.order?.orderReference);
      const msg = (failed.errors || []).map((e) => e.errorMessage + (e.fields?.length ? ` [${e.fields.map((f) => f.fieldName).join(', ')}]` : '')).join('; ') || 'Rejected by Click & Drop';
      if (o) {
        run('UPDATE orders SET clickdrop_error = ? WHERE id = ?', msg, o.id);
        orders.addEvent(o.id, 'clickdrop_error', `Click & Drop rejected the order: ${msg}`);
        summary.failed.push({ number: o.number, error: msg });
      }
    }
  }
  return summary;
}

/** Pull tracking numbers / despatch dates back from Click & Drop. */
async function syncFromClickDrop() {
  const c = clickdrop.client();
  const rows = all(`SELECT * FROM orders WHERE clickdrop_order_id IS NOT NULL AND clickdrop_mode = ?
                    AND fulfilment_status IN ('sent_to_clickdrop','label_generated')`, c.mode);
  const summary = { checked: rows.length, labelled: 0, despatchedInClickDrop: 0, autoConfirmed: 0, mode: c.mode };
  for (let i = 0; i < rows.length; i += 100) {
    const batch = rows.slice(i, i + 100);
    const infos = await c.getOrders(batch.map((o) => o.clickdrop_order_id));
    for (const info of Array.isArray(infos) ? infos : []) {
      const o = batch.find((x) => Number(x.clickdrop_order_id) === Number(info.orderIdentifier));
      if (!o) continue;
      if (info.trackingNumber && o.fulfilment_status === 'sent_to_clickdrop') {
        run("UPDATE orders SET tracking_number = ?, label_created_at = ?, fulfilment_status = 'label_generated' WHERE id = ?",
          info.trackingNumber, info.printedOn || now(), o.id);
        orders.addEvent(o.id, 'label', `Label generated in Click & Drop — tracking ${info.trackingNumber}. Not dispatched yet: confirm dispatch once it's posted.`);
        summary.labelled++;
      }
      if (info.shippedOn && !o.clickdrop_shipped_on) {
        run('UPDATE orders SET clickdrop_shipped_on = ? WHERE id = ?', info.shippedOn, o.id);
        orders.addEvent(o.id, 'clickdrop_despatched', `Click & Drop shows this order as despatched (${dateUK(info.shippedOn)}).`);
        summary.despatchedInClickDrop++;
        if (getSetting('clickdrop_auto_confirm', false)) {
          await confirmDispatch([o.id], { source: 'clickdrop' });
          summary.autoConfirmed++;
        }
      }
    }
  }
  run("INSERT INTO settings(key, value) VALUES('clickdrop_last_sync', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", JSON.stringify(now()));
  return summary;
}

/**
 * Confirm parcels have actually been posted. Sends the tracking email.
 * opts.trackingNumber overrides/sets the tracking number (single order).
 * opts.source: 'admin' | 'clickdrop' | 'manual'
 */
async function confirmDispatch(orderIds, { trackingNumber, source = 'admin' } = {}) {
  const c = clickdrop.client();
  const done = [];
  for (const id of orderIds) {
    const o = orders.getOrder(id);
    if (!o || !o.isPaid || o.payment_status === 'refunded' || o.fulfilment_status === 'dispatched') continue;
    const tracking = (trackingNumber != null ? String(trackingNumber).trim() : o.tracking_number) || null;
    const t = now();
    run("UPDATE orders SET fulfilment_status = 'dispatched', dispatched_at = ?, dispatch_source = ?, tracking_number = ? WHERE id = ?",
      t, source, tracking, o.id);
    orders.addEvent(o.id, 'dispatched', `Dispatch confirmed${source === 'clickdrop' ? ' automatically from Click & Drop' : ''}${tracking ? ` — tracking ${tracking}` : ' (no tracking number)'}.`);
    if (o.clickdrop_order_id && o.clickdrop_mode === c.mode && source !== 'clickdrop') {
      try {
        const r = await c.setStatus([{ orderIdentifier: Number(o.clickdrop_order_id), status: 'despatched', despatchDate: t }]);
        const err = (r?.errors || [])[0];
        if (err) orders.addEvent(o.id, 'clickdrop_error', `Click & Drop didn't accept the despatched status: ${err.message || err.code}`);
        else orders.addEvent(o.id, 'clickdrop_despatched', 'Marked as despatched in Click & Drop.');
      } catch (err) {
        // Click & Drop refuses "despatched" until postage has been bought for the order.
        const noLabel = /status that does not allow order despatching/i.test(err.message);
        orders.addEvent(o.id, 'clickdrop_error', noLabel
          ? "Click & Drop still shows this order as not despatched: it only allows that once postage has been bought and the label made there. The customer email went out as normal."
          : `Couldn't update Click & Drop: ${err.message}`);
      }
    }
    const fresh = orders.getOrder(o.id);
    if (!fresh.dispatch_email_at) {
      const r = await email.send(email.dispatched(fresh));
      run('UPDATE orders SET dispatch_email_at = ? WHERE id = ?', now(), o.id);
      orders.addEvent(o.id, 'email', r.status === 'outbox' ? 'Dispatch email written (outbox only — email not connected yet).' : r.status === 'sent' ? `Dispatch email sent to ${fresh.email}.` : `Dispatch email FAILED: ${r.error}`);
    }
    done.push(o.number);
  }
  return done;
}

/** Forget the Click & Drop link (e.g. you deleted the order there) so it can be re-sent. */
function unlinkClickDrop(orderId) {
  run(`UPDATE orders SET clickdrop_order_id = NULL, clickdrop_sent_at = NULL, clickdrop_error = NULL, clickdrop_mode = NULL,
       clickdrop_shipped_on = NULL, tracking_number = CASE WHEN fulfilment_status = 'dispatched' THEN tracking_number ELSE NULL END,
       label_created_at = NULL, fulfilment_status = CASE WHEN fulfilment_status = 'dispatched' THEN 'dispatched' ELSE 'unfulfilled' END
       WHERE id = ?`, orderId);
  orders.addEvent(orderId, 'clickdrop_unlinked', 'Click & Drop link removed — the order can be sent again.');
}

/** Label PDF straight from Click & Drop. Only works for Online Business Accounts. */
async function labelPdf(orderIds) {
  const ids = orderIds.map((id) => orders.getOrder(id)).filter((o) => o && o.clickdrop_order_id).map((o) => o.clickdrop_order_id);
  if (!ids.length) throw new Error('None of these orders are in Click & Drop yet.');
  return clickdrop.client().label(ids);
}

function queue() {
  return {
    toSend: all(`SELECT * FROM orders WHERE ${SENDABLE} ORDER BY id`),
    awaitingLabel: all("SELECT * FROM orders WHERE payment_status IN ('paid','partially_refunded') AND fulfilment_status = 'sent_to_clickdrop' ORDER BY id"),
    labelled: all("SELECT * FROM orders WHERE payment_status IN ('paid','partially_refunded') AND fulfilment_status = 'label_generated' ORDER BY id"),
    recentlyDispatched: all("SELECT * FROM orders WHERE fulfilment_status = 'dispatched' ORDER BY dispatched_at DESC LIMIT 10"),
  };
}

module.exports = { sendToClickDrop, syncFromClickDrop, confirmDispatch, unlinkClickDrop, labelPdf, queue };
