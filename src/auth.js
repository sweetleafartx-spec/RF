'use strict';
// Admin login: one or more owner accounts, scrypt-hashed passwords,
// server-side sessions (30 days) and a CSRF token per session.

const crypto = require('crypto');
const config = require('./config');
const { get, run, now } = require('./db');
const { randomId } = require('./util');

const SESSION_DAYS = 30;
const DEMO_EMAIL = 'admin@example.com';
const DEMO_PASSWORD = 'ratfactory-demo';

function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$16384$8$1$${salt.toString('base64')}$${hash.toString('base64')}`;
}
function checkPassword(pw, stored) {
  try {
    const [, N, r, p, salt, hash] = String(stored).split('$');
    const expected = Buffer.from(hash, 'base64');
    const got = crypto.scryptSync(String(pw), Buffer.from(salt, 'base64'), expected.length, { N: +N, r: +r, p: +p });
    return crypto.timingSafeEqual(got, expected);
  } catch { return false; }
}

function setPassword(email, pw) {
  const e = String(email).trim().toLowerCase();
  const existing = get('SELECT id FROM users WHERE email = ?', e);
  if (existing) run('UPDATE users SET password_hash = ? WHERE id = ?', hashPassword(pw), existing.id);
  else run('INSERT INTO users(email, password_hash, created_at) VALUES(?,?,?)', e, hashPassword(pw), now());
}

/**
 * Make sure someone can log in.
 *  - ADMIN_EMAIL + ADMIN_PASSWORD set: that account is created (first run only).
 *  - Nothing set, not production: a demo login is created and shown on the login page.
 */
function ensureAdmin() {
  const count = get('SELECT COUNT(*) AS n FROM users').n;
  if (config.admin.email && config.admin.password) {
    if (!get('SELECT id FROM users WHERE email = ?', config.admin.email)) setPassword(config.admin.email, config.admin.password);
    return { demo: false };
  }
  if (count === 0 && !config.production) {
    setPassword(DEMO_EMAIL, DEMO_PASSWORD);
    return { demo: true };
  }
  return { demo: Boolean(get('SELECT id FROM users WHERE email = ?', DEMO_EMAIL)) && !config.production };
}
const demoLoginActive = () => !config.production && Boolean(get('SELECT id FROM users WHERE email = ?', DEMO_EMAIL));

function login(email, pw) {
  const u = get('SELECT * FROM users WHERE email = ?', String(email || '').trim().toLowerCase());
  // run the hash even for unknown users so timing doesn't reveal accounts
  const ok = checkPassword(pw, u ? u.password_hash : 'scrypt$16384$8$1$AAAA$AAAA');
  if (!u || !ok) return null;
  const id = randomId(24);
  const expires = new Date(Date.now() + SESSION_DAYS * 864e5).toISOString();
  run('INSERT INTO sessions(id, user_id, csrf, created_at, expires_at) VALUES(?,?,?,?,?)', id, u.id, randomId(18), now(), expires);
  return { id, maxAge: SESSION_DAYS * 86400 };
}

function session(id) {
  if (!id) return null;
  const s = get('SELECT s.*, u.email FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?', id);
  if (!s) return null;
  if (s.expires_at < now()) { run('DELETE FROM sessions WHERE id = ?', id); return null; }
  return s;
}
function logout(id) { if (id) run('DELETE FROM sessions WHERE id = ?', id); }

// Brute-force protection: 10 failed attempts per 15 minutes per IP.
const attempts = new Map();
function tooManyAttempts(ip) {
  const a = attempts.get(ip);
  if (!a) return false;
  if (Date.now() - a.first > 15 * 60000) { attempts.delete(ip); return false; }
  return a.count >= 10;
}
function recordFailure(ip) {
  const a = attempts.get(ip) || { count: 0, first: Date.now() };
  a.count++;
  attempts.set(ip, a);
}

module.exports = { hashPassword, checkPassword, setPassword, ensureAdmin, demoLoginActive, login, session, logout, tooManyAttempts, recordFailure, DEMO_EMAIL, DEMO_PASSWORD };
