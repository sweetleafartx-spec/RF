'use strict';
const crypto = require('crypto');

function formatGBP(pence) {
  const n = Number(pence) || 0;
  const sign = n < 0 ? '-' : '';
  return `${sign}£${(Math.abs(n) / 100).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;
}

// "12", "12.5", "£12.50" -> 1250. Returns null for blank/invalid.
function parsePounds(v) {
  const s = String(v == null ? '' : v).replace(/[£,\s]/g, '');
  if (!s) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  return Math.round(parseFloat(s) * 100);
}

const poundsInput = (pence) => (pence == null ? '' : (pence / 100).toFixed(2));

function randomId(bytes = 18) {
  return crypto.randomBytes(bytes).toString('base64url');
}

function slugify(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'item';
}

function int(v, fallback = 0) {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : fallback;
}

function clamp(n, lo, hi) { return Math.max(lo, Math.min(hi, n)); }

function stockText(n) {
  if (n <= 0) return 'Sold out';
  return `${n} in stock`;
}

function dateUK(iso, withTime = true) {
  if (!iso) return '';
  const d = new Date(iso);
  const opts = { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/London' };
  if (withTime) Object.assign(opts, { hour: '2-digit', minute: '2-digit' });
  return d.toLocaleString('en-GB', opts);
}

// UK postcode check (lenient: format only).
function validUKPostcode(pc) {
  return /^([A-Z]{1,2}\d[A-Z\d]?|GIR) ?\d[A-Z]{2}$/i.test(String(pc || '').trim());
}
function formatUKPostcode(pc) {
  const s = String(pc || '').toUpperCase().replace(/\s+/g, '');
  return s.length > 3 ? `${s.slice(0, -3)} ${s.slice(-3)}` : s;
}
function validEmail(e) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(e || '').trim());
}

const PACKAGE_FORMATS = [
  { id: 'letter', label: 'Letter', field: 'price_letter', hint: 'Up to 24 × 16.5 × 0.5 cm, 100 g' },
  { id: 'largeLetter', label: 'Large letter', field: 'price_large_letter', hint: 'Up to 35.3 × 25 × 2.5 cm, 750 g' },
  { id: 'smallParcel', label: 'Small parcel', field: 'price_small_parcel', hint: 'Up to 45 × 35 × 16 cm, 2 kg' },
  { id: 'mediumParcel', label: 'Medium parcel', field: 'price_medium_parcel', hint: 'Up to 61 × 46 × 46 cm, 20 kg' },
];
const formatRank = (id) => Math.max(0, PACKAGE_FORMATS.findIndex((f) => f.id === id));
const formatLabel = (id) => (PACKAGE_FORMATS.find((f) => f.id === id) || PACKAGE_FORMATS[2]).label;

module.exports = {
  formatGBP, parsePounds, poundsInput, randomId, slugify, int, clamp, stockText, dateUK,
  validUKPostcode, formatUKPostcode, validEmail, PACKAGE_FORMATS, formatRank, formatLabel,
};
