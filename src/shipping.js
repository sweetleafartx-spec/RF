'use strict';
// Postage charges. Each method has a price per Royal Mail size band; an order
// is charged at the band of its largest item.

const { all, get, run, getSetting } = require('./db');
const { PACKAGE_FORMATS, formatRank } = require('./util');

function methods({ activeOnly = true } = {}) {
  return all(`SELECT * FROM shipping_methods ${activeOnly ? 'WHERE active = 1' : ''} ORDER BY sort, id`);
}
function method(id) { return get('SELECT * FROM shipping_methods WHERE id = ?', id); }

// Parcel size band and weight for a set of basket/order lines.
function parcelFor(lines) {
  let rank = 0;
  let weight = 0;
  for (const l of lines) {
    rank = Math.max(rank, formatRank(l.product.package_format));
    weight += (l.product.weight_g || 0) * l.qty;
  }
  const packaging = getSetting('packaging_weight_g', 50);
  return { format: PACKAGE_FORMATS[rank].id, weight_g: Math.max(1, weight + packaging) };
}

function priceFor(m, format, subtotal) {
  const f = PACKAGE_FORMATS.find((x) => x.id === format);
  let price = m[f.field];
  // A bigger band can be priced; a smaller missing band falls back upwards.
  if (price == null) {
    for (let r = formatRank(format) + 1; r < PACKAGE_FORMATS.length && price == null; r++) price = m[PACKAGE_FORMATS[r].field];
  }
  if (price == null) return null;
  if (m.free_over_pence != null && subtotal >= m.free_over_pence) return 0;
  return price;
}

// Everything in the basket is allowed to leave the UK (set per product).
function worldwideOk(lines) { return lines.length > 0 && lines.every((l) => l.product.ships_worldwide); }

// Methods that can carry this basket to this country, with prices.
function optionsFor(lines, country = 'GB', subtotal = 0) {
  const parcel = parcelFor(lines);
  const zone = country === 'GB' ? 'UK' : 'INTL';
  if (zone === 'INTL' && !worldwideOk(lines)) return [];
  return methods()
    .filter((m) => m.zone === zone)
    .map((m) => ({ ...m, price: priceFor(m, parcel.format, subtotal), parcel }))
    .filter((m) => m.price != null);
}

function intlEnabled() { return methods().some((m) => m.zone === 'INTL'); }
// Can this basket be sent abroad at all? It must be allowed (every item ticked)
// AND international postage must have a price for its size.
function intlAvailable(lines) { return intlEnabled() && worldwideOk(lines) && optionsFor(lines, 'XX').length > 0; }
// Ticked for worldwide, but no international price for its size (e.g. a medium parcel).
function abroadNeedsQuote(product) {
  return intlEnabled() && !!product.ships_worldwide && !intlAvailable([{ product, qty: 1 }]);
}

function save(id, m) {
  const vals = [m.name, m.description || '', m.zone === 'INTL' ? 'INTL' : 'UK', m.service_code || '',
    m.price_letter, m.price_large_letter, m.price_small_parcel, m.price_medium_parcel, m.free_over_pence,
    m.active ? 1 : 0, m.sort || 0];
  if (id) {
    run(`UPDATE shipping_methods SET name=?, description=?, zone=?, service_code=?, price_letter=?, price_large_letter=?,
         price_small_parcel=?, price_medium_parcel=?, free_over_pence=?, active=?, sort=? WHERE id=?`, ...vals, id);
    return id;
  }
  return Number(run(`INSERT INTO shipping_methods(name, description, zone, service_code, price_letter, price_large_letter,
       price_small_parcel, price_medium_parcel, free_over_pence, active, sort) VALUES(?,?,?,?,?,?,?,?,?,?,?)`, ...vals).lastInsertRowid);
}

function remove(id) { run('DELETE FROM shipping_methods WHERE id = ?', id); }

// Cheapest UK price for a product on its own (shown on product pages).
function fromPriceFor(product) {
  const lines = [{ product, qty: 1 }];
  const prices = optionsFor(lines, 'GB', 0).map((m) => m.price);
  return prices.length ? Math.min(...prices) : null;
}

module.exports = { methods, method, parcelFor, priceFor, optionsFor, intlEnabled, intlAvailable, abroadNeedsQuote, worldwideOk, save, remove, fromPriceFor };
