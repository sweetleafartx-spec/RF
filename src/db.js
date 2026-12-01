'use strict';
// SQLite database (built into Node 22.13+). One file: data/shop.db.

const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const config = require('./config');

fs.mkdirSync(path.dirname(config.dbFile), { recursive: true });
fs.mkdirSync(config.uploadsDir, { recursive: true });

const db = new DatabaseSync(config.dbFile);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);

CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY,
  slug TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft',          -- draft | active | archived
  option_name TEXT NOT NULL DEFAULT '',          -- e.g. "Size"; empty = no options
  price_pence INTEGER NOT NULL DEFAULT 0,
  package_format TEXT NOT NULL DEFAULT 'smallParcel',
  weight_g INTEGER NOT NULL DEFAULT 250,
  limited_note TEXT NOT NULL DEFAULT '',         -- e.g. "One-off", "Edition of 20"
  ships_worldwide INTEGER NOT NULL DEFAULT 0,    -- 1 = can be posted outside the UK
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT
);

CREATE TABLE IF NOT EXISTS variants (
  id INTEGER PRIMARY KEY,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  label TEXT NOT NULL DEFAULT '',
  sku TEXT NOT NULL DEFAULT '',
  price_pence INTEGER,                           -- null = product price
  stock INTEGER NOT NULL DEFAULT 0,
  sort INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS variants_product ON variants(product_id);

CREATE TABLE IF NOT EXISTS images (
  id INTEGER PRIMARY KEY,
  product_id INTEGER REFERENCES products(id) ON DELETE CASCADE,
  file TEXT NOT NULL,
  thumb TEXT NOT NULL,
  alt TEXT NOT NULL DEFAULT '',
  width INTEGER, height INTEGER,
  sort INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS images_product ON images(product_id);

CREATE TABLE IF NOT EXISTS carts (
  id TEXT PRIMARY KEY,
  items TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS shipping_methods (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  zone TEXT NOT NULL DEFAULT 'UK',               -- UK | INTL
  service_code TEXT NOT NULL DEFAULT '',         -- Click & Drop service code (optional)
  price_letter INTEGER,
  price_large_letter INTEGER,
  price_small_parcel INTEGER,
  price_medium_parcel INTEGER,
  free_over_pence INTEGER,
  active INTEGER NOT NULL DEFAULT 1,
  sort INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY,
  number TEXT UNIQUE,
  token TEXT UNIQUE NOT NULL,
  payment_status TEXT NOT NULL DEFAULT 'awaiting_payment',
  fulfilment_status TEXT NOT NULL DEFAULT 'unfulfilled',
  email TEXT NOT NULL, name TEXT NOT NULL, phone TEXT NOT NULL DEFAULT '',
  address1 TEXT NOT NULL, address2 TEXT NOT NULL DEFAULT '', city TEXT NOT NULL,
  county TEXT NOT NULL DEFAULT '', postcode TEXT NOT NULL, country TEXT NOT NULL DEFAULT 'GB',
  customer_note TEXT NOT NULL DEFAULT '',
  shipping_method_id INTEGER, shipping_name TEXT, shipping_service_code TEXT NOT NULL DEFAULT '',
  package_format TEXT, weight_g INTEGER,
  subtotal_pence INTEGER NOT NULL, shipping_pence INTEGER NOT NULL, total_pence INTEGER NOT NULL,
  refunded_pence INTEGER NOT NULL DEFAULT 0,
  payment_mode TEXT, payment_session_id TEXT, payment_intent_id TEXT,
  reserved_until TEXT, stock_held INTEGER NOT NULL DEFAULT 1, stock_conflict INTEGER NOT NULL DEFAULT 0,
  cart_id TEXT,
  created_at TEXT NOT NULL, paid_at TEXT, cancelled_at TEXT,
  clickdrop_mode TEXT, clickdrop_order_id INTEGER, clickdrop_sent_at TEXT, clickdrop_error TEXT,
  clickdrop_shipped_on TEXT,
  tracking_number TEXT, label_created_at TEXT,
  dispatched_at TEXT, dispatch_source TEXT, dispatch_email_at TEXT,
  admin_note TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS orders_status ON orders(payment_status, fulfilment_status);

CREATE TABLE IF NOT EXISTS order_items (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id INTEGER, variant_id INTEGER,
  name TEXT NOT NULL, option_label TEXT NOT NULL DEFAULT '', sku TEXT NOT NULL DEFAULT '',
  unit_pence INTEGER NOT NULL, qty INTEGER NOT NULL, weight_g INTEGER NOT NULL DEFAULT 0,
  restocked INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS refunds (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  amount_pence INTEGER NOT NULL, reason TEXT NOT NULL DEFAULT '',
  provider_ref TEXT, mode TEXT, restocked INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS order_events (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL, kind TEXT NOT NULL, message TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS emails (
  id INTEGER PRIMARY KEY,
  created_at TEXT NOT NULL, kind TEXT NOT NULL DEFAULT '', order_id INTEGER,
  to_addr TEXT NOT NULL, subject TEXT NOT NULL, html TEXT NOT NULL, text TEXT NOT NULL,
  status TEXT NOT NULL, provider_id TEXT, error TEXT
);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, csrf TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS webhook_events (id TEXT PRIMARY KEY, created_at TEXT NOT NULL);

-- Simulators (used only while the real services are not connected)
CREATE TABLE IF NOT EXISTS sim_payments (
  session_id TEXT PRIMARY KEY, order_id INTEGER, amount_pence INTEGER, status TEXT NOT NULL,
  payment_intent TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sim_clickdrop (
  order_identifier INTEGER PRIMARY KEY AUTOINCREMENT,
  order_reference TEXT, payload TEXT NOT NULL, status TEXT NOT NULL,
  tracking_number TEXT, created_on TEXT NOT NULL, printed_on TEXT, shipped_on TEXT
);
`;
db.exec(SCHEMA);

const now = () => new Date().toISOString();

function get(sql, ...params) { return db.prepare(sql).get(...params); }
function all(sql, ...params) { return db.prepare(sql).all(...params); }

// Columns added after the shop went live: add them to existing databases once.
function addColumn(table, column, definition) {
  if (!all(`PRAGMA table_info(${table})`).some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}
addColumn('products', 'ships_worldwide', 'INTEGER NOT NULL DEFAULT 0');
function run(sql, ...params) { return db.prepare(sql).run(...params); }

let depth = 0;
// Synchronous transaction helper (nesting-safe).
function tx(fn) {
  if (depth > 0) return fn();
  depth++;
  db.exec('BEGIN IMMEDIATE');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  } finally {
    depth--;
  }
}

// Settings: small key/value store with JSON values.
function getSetting(key, fallback) {
  const row = get('SELECT value FROM settings WHERE key = ?', key);
  if (!row) return fallback;
  try { return JSON.parse(row.value); } catch { return fallback; }
}
function setSetting(key, value) {
  run('INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, JSON.stringify(value));
}

module.exports = { db, get, all, run, tx, now, getSetting, setSetting };
