'use strict';
// Baskets are stored server-side, keyed by a random cookie id.
// Quantities can never exceed what is actually in stock.

const { get, run, now } = require('./db');
const catalog = require('./catalog');

const MAX_LINES = 50;

function load(cartId) {
  if (!cartId) return [];
  const row = get('SELECT items FROM carts WHERE id = ?', cartId);
  if (!row) return [];
  try { return JSON.parse(row.items).filter((i) => i && i.variantId && i.qty > 0); } catch { return []; }
}

function save(cartId, items) {
  run('INSERT INTO carts(id, items, updated_at) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET items = excluded.items, updated_at = excluded.updated_at',
    cartId, JSON.stringify(items), now());
}

function clear(cartId) { if (cartId) run('DELETE FROM carts WHERE id = ?', cartId); }

function count(cartId) { return load(cartId).reduce((s, i) => s + i.qty, 0); }

// Expand basket lines with live product data and flag anything no longer buyable.
function details(cartId) {
  const lines = [];
  for (const item of load(cartId)) {
    const variant = catalog.getVariant(item.variantId);
    const product = variant && catalog.getProduct(variant.product_id);
    if (!variant || !product) continue;
    const unit = catalog.variantPrice(product, variant);
    const buyable = product.status === 'active';
    const available = buyable ? Math.max(0, variant.stock) : 0;
    let problem = '';
    if (!buyable) problem = 'This item is no longer available.';
    else if (available === 0) problem = 'Sold out since you added it.';
    else if (item.qty > available) problem = `Only ${available} left in stock.`;
    lines.push({
      variantId: variant.id, product, variant, qty: item.qty, unit,
      total: unit * item.qty, available, problem,
      optionLabel: product.hasOptions ? `${product.option_name}: ${variant.label}` : '',
    });
  }
  const subtotal = lines.reduce((s, l) => s + l.total, 0);
  return { lines, subtotal, count: lines.reduce((s, l) => s + l.qty, 0), hasProblems: lines.some((l) => l.problem) };
}

/** Add qty of a variant, capped at stock. Returns { ok, added, qty, message }. */
function add(cartId, variantId, qty = 1) {
  qty = Math.max(1, parseInt(qty, 10) || 1);
  const variant = catalog.getVariant(variantId);
  const product = variant && catalog.getProduct(variant.product_id);
  if (!variant || !product || product.status !== 'active') return { ok: false, message: 'Sorry, that item is not available.' };
  const items = load(cartId);
  const existing = items.find((i) => i.variantId === variant.id);
  const inBasket = existing ? existing.qty : 0;
  const stock = Math.max(0, variant.stock);
  const name = product.name + (product.hasOptions ? ` (${variant.label})` : '');
  if (stock === 0) return { ok: false, message: `${name} is sold out.` };
  if (inBasket >= stock) {
    return { ok: false, message: `Only ${stock} in stock, and ${inBasket === 1 ? 'it is' : `all ${inBasket} are`} already in your basket.` };
  }
  const added = Math.min(qty, stock - inBasket);
  if (existing) existing.qty += added;
  else {
    if (items.length >= MAX_LINES) return { ok: false, message: 'Your basket is full.' };
    items.push({ variantId: variant.id, qty: added });
  }
  save(cartId, items);
  const capped = added < qty;
  return {
    ok: true, added, qty: inBasket + added,
    message: capped ? `Added ${added} — only ${stock} in stock, so that's the most you can have.` : `Added ${name} to your basket.`,
  };
}

/** Set a line to an exact quantity (0 removes), capped at stock. */
function setQty(cartId, variantId, qty) {
  qty = Math.max(0, parseInt(qty, 10) || 0);
  const items = load(cartId);
  const item = items.find((i) => i.variantId === Number(variantId));
  if (!item) return { ok: false, message: 'That item is not in your basket.' };
  const variant = catalog.getVariant(item.variantId);
  const stock = variant ? Math.max(0, variant.stock) : 0;
  let message = '';
  if (qty === 0) {
    items.splice(items.indexOf(item), 1);
    message = 'Removed from your basket.';
  } else if (qty > stock) {
    item.qty = stock;
    message = stock ? `Only ${stock} in stock — quantity set to ${stock}.` : 'That item has sold out.';
    if (!stock) items.splice(items.indexOf(item), 1);
  } else {
    item.qty = qty;
    message = 'Basket updated.';
  }
  save(cartId, items);
  return { ok: true, message };
}

// Drop or trim lines that can't be bought any more (used before checkout).
function fixProblems(cartId) {
  const d = details(cartId);
  const items = d.lines.filter((l) => l.available > 0).map((l) => ({ variantId: l.variantId, qty: Math.min(l.qty, l.available) }));
  save(cartId, items);
}

module.exports = { load, save, clear, count, details, add, setQty, fixProblems };
