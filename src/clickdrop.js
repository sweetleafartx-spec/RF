'use strict';
// Royal Mail Click & Drop API client (https://api.parcel.royalmail.com/).
//
// What the API lets any Click & Drop account do (no OBA needed):
//   POST /orders              put our paid orders into Click & Drop
//   GET  /orders/{ids}        read back status, tracking number, dates
//   PUT  /orders/status       mark orders "despatched"
//   GET  /services            list postage services/codes on the account
// Label PDFs via the API (GET /orders/{ids}/label) are reserved for Royal Mail
// Online Business Account (OBA) customers, so by default labels are bought and
// printed inside Click & Drop itself (website or phone browser).
//
// With no CLICKDROP_API_KEY the same interface is served by a SIMULATOR that
// stores pretend Click & Drop orders locally. Everything it produces is marked.

const config = require('./config');
const { get, all, run, now } = require('./db');

// ---- live client -------------------------------------------------------------
let lastCall = 0;
async function throttle() {
  // Royal Mail allows 2 calls per second per account.
  const wait = lastCall + 600 - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastCall = Date.now();
}

async function request(method, path, body, { binary = false, retry = true } = {}) {
  await throttle();
  const key = config.clickDrop.apiKey;
  const headers = {
    Authorization: config.clickDrop.authPrefix ? `${config.clickDrop.authPrefix} ${key}` : key,
    Accept: binary ? 'application/pdf' : 'application/json',
  };
  if (body) headers['Content-Type'] = 'application/json';
  const res = await fetch(config.clickDrop.apiBase + path, {
    method, headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(30000),
  });
  if (res.status === 429 && retry) {
    await new Promise((r) => setTimeout(r, 1500));
    return request(method, path, body, { binary, retry: false });
  }
  if (binary && res.ok) return Buffer.from(await res.arrayBuffer());
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
  if (!res.ok) {
    const msg = (json && (json.message || json.details || (Array.isArray(json) && json[0]?.message))) || text.slice(0, 200) || res.statusText;
    const err = new Error(res.status === 401 ? 'Click & Drop rejected the API key (401). Check CLICKDROP_API_KEY.'
      : res.status === 403 ? `Click & Drop says this isn't available on your account type (403): ${msg}`
        : `Click & Drop error (HTTP ${res.status}): ${msg}`);
    err.status = res.status; err.body = json;
    throw err;
  }
  return json;
}

const live = {
  mode: 'live',
  createOrders: (items) => request('POST', '/orders', { items }),
  getOrders: (ids) => request('GET', `/orders/${ids.join(';')}`),
  setStatus: (items) => request('PUT', '/orders/status', { items }),
  services: () => request('GET', '/services'),
  label: (ids) => request('GET', `/orders/${ids.join(';')}/label?documentType=postageLabel&includeReturnsLabel=false`, null, { binary: true }),
  ping: () => request('GET', '/orders?pageSize=1'),
};

// ---- simulator --------------------------------------------------------------
function simOrderInfo(row) {
  return {
    orderIdentifier: row.order_identifier,
    orderReference: row.order_reference,
    createdOn: row.created_on,
    orderDate: JSON.parse(row.payload).orderDate,
    printedOn: row.printed_on || undefined,
    shippedOn: row.shipped_on || undefined,
    trackingNumber: row.tracking_number || undefined,
  };
}

const simulator = {
  mode: 'simulated',
  async createOrders(items) {
    const createdOrders = [];
    const failedOrders = [];
    for (const item of items) {
      const errors = validateOrder(item);
      if (errors.length) { failedOrders.push({ order: item, errors }); continue; }
      const r = run('INSERT INTO sim_clickdrop(order_reference, payload, status, created_on) VALUES(?,?,?,?)',
        item.orderReference || null, JSON.stringify(item), 'new', now());
      createdOrders.push(simOrderInfo(get('SELECT * FROM sim_clickdrop WHERE order_identifier = ?', r.lastInsertRowid)));
    }
    return { successCount: createdOrders.length, errorsCount: failedOrders.length, createdOrders, failedOrders };
  },
  async getOrders(ids) {
    return ids.map((id) => get('SELECT * FROM sim_clickdrop WHERE order_identifier = ?', id)).filter(Boolean).map(simOrderInfo);
  },
  async setStatus(items) {
    const updatedOrders = [];
    const errors = [];
    for (const it of items) {
      const row = get('SELECT * FROM sim_clickdrop WHERE order_identifier = ?', it.orderIdentifier);
      if (!row) { errors.push({ orderIdentifier: it.orderIdentifier, code: 'NotFound', message: 'Order not found' }); continue; }
      run('UPDATE sim_clickdrop SET status = ?, shipped_on = CASE WHEN ? = \'despatched\' THEN COALESCE(shipped_on, ?) ELSE shipped_on END WHERE order_identifier = ?',
        it.status, it.status, it.despatchDate || now(), it.orderIdentifier);
      updatedOrders.push({ orderIdentifier: it.orderIdentifier, orderReference: row.order_reference, status: it.status });
    }
    return { updatedOrders, errors };
  },
  async services() {
    return [{ carrierGuid: '00000000-0000-0000-0000-000000000000', shippingAccountName: 'SIMULATED account', services: [
      { carrierServiceGuid: '00000000-0000-0000-0000-000000000001', serviceName: '(simulated) Royal Mail Tracked 48', serviceCode: 'SIM48' },
      { carrierServiceGuid: '00000000-0000-0000-0000-000000000002', serviceName: '(simulated) Royal Mail Tracked 24', serviceCode: 'SIM24' },
    ] }];
  },
  async label() { throw new Error('The simulator does not make label PDFs.'); },
  async ping() { return { simulated: true }; },
  // Stand-ins for what you'd do by hand inside Click & Drop:
  simulateLabel(orderIdentifier) {
    const tracking = 'SIM' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0') + 'GB';
    run("UPDATE sim_clickdrop SET status = 'labelGenerated', tracking_number = ?, printed_on = ? WHERE order_identifier = ? AND tracking_number IS NULL",
      tracking, now(), orderIdentifier);
  },
  simulateDespatch(orderIdentifier) {
    run("UPDATE sim_clickdrop SET status = 'despatched', shipped_on = ? WHERE order_identifier = ?", now(), orderIdentifier);
  },
  rows: () => all('SELECT * FROM sim_clickdrop ORDER BY order_identifier DESC'),
};

// Basic checks mirroring the published field rules, so mistakes show up in testing.
function validateOrder(o) {
  const errs = [];
  const a = o.recipient?.address || {};
  const need = (cond, field, msg) => { if (!cond) errs.push({ errorCode: 1, errorMessage: msg, fields: [{ fieldName: field, value: '' }] }); };
  need(a.addressLine1, 'recipient.address.addressLine1', 'addressLine1 is required');
  need(a.city, 'recipient.address.city', 'city is required');
  need(a.countryCode && a.countryCode.length <= 3, 'recipient.address.countryCode', 'countryCode is required (max 3)');
  const b = o.billing?.address || {};
  need(b.addressLine1 && b.city && (b.fullName || b.companyName), 'billing.address', 'billing address (name, addressLine1, city) is required');
  need(b.countryCode !== 'GB' || b.postcode, 'billing.address.postcode', 'billing postcode is required for UK orders');
  need(o.orderDate, 'orderDate', 'orderDate is required');
  need(o.subtotal != null && o.shippingCostCharged != null && o.total != null, 'total', 'subtotal, shippingCostCharged and total are required');
  need(!o.orderReference || o.orderReference.length <= 40, 'orderReference', 'orderReference max 40');
  for (const p of o.packages || []) {
    need(p.weightInGrams >= 1 && p.weightInGrams <= 30000, 'packages.weightInGrams', 'weightInGrams must be 1-30000');
    need(['letter', 'largeLetter', 'smallParcel', 'mediumParcel', 'largeParcel', 'parcel', 'documents', 'undefined'].includes(p.packageFormatIdentifier), 'packages.packageFormatIdentifier', 'invalid packageFormatIdentifier');
  }
  return errs;
}

function client() { return config.modes.clickDrop === 'live' ? live : simulator; }

// ---- mapping our order -> Click & Drop CreateOrderRequest --------------------
const pounds = (p) => Math.round(p) / 100;
const cut = (s, n) => (s == null ? undefined : String(s).slice(0, n) || undefined);

function buildOrder(order, { tradingName } = {}) {
  const intl = order.country !== 'GB';
  const contact = () => ({
    address: {
      fullName: cut(order.name, 210),
      addressLine1: cut(order.address1, 100),
      addressLine2: cut(order.address2, 100),
      city: cut(order.city, 100),
      county: cut(order.county, 100),
      postcode: cut(order.postcode, 20),
      countryCode: cut(order.country || 'GB', 3),
    },
    phoneNumber: cut(order.phone, 25),
    emailAddress: cut(order.email, 254),
  });
  return {
    orderReference: cut(order.number, 40),
    recipient: contact(),
    // Click & Drop requires a billing address unless the integration copies it from
    // the shipping address. The shop only collects one address, so send it as both.
    billing: contact(),
    sender: tradingName ? { tradingName: cut(tradingName, 250) } : undefined,
    packages: [{
      weightInGrams: Math.min(30000, Math.max(1, order.weight_g || 1)),
      packageFormatIdentifier: order.package_format || 'smallParcel',
      contents: order.items.map((it) => ({
        name: cut(it.name + (it.option_label ? ` (${it.option_label})` : ''), 800),
        SKU: cut(it.sku, 100),
        quantity: it.qty,
        unitValue: pounds(it.unit_pence),
        unitWeightInGrams: it.weight_g || undefined,
        customsDescription: intl ? cut(it.name, 255) : undefined,
        originCountryCode: intl ? 'GBR' : undefined,
      })),
    }],
    orderDate: order.paid_at || order.created_at,
    specialInstructions: cut(order.customer_note, 500),
    subtotal: pounds(order.subtotal_pence),
    shippingCostCharged: pounds(order.shipping_pence),
    total: pounds(order.total_pence),
    currencyCode: 'GBP',
    postageDetails: order.shipping_service_code ? { serviceCode: cut(order.shipping_service_code, 10) } : undefined,
  };
}

module.exports = { client, live, simulator, buildOrder, validateOrder, request };
