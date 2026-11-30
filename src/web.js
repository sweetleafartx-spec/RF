'use strict';
// Small HTTP toolkit: routing, body parsing, cookies, static files, security headers.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const config = require('./config');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
  '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.pdf': 'application/pdf',
};

class Router {
  constructor() { this.routes = []; }
  add(method, pattern, ...handlers) {
    const keys = [];
    const re = new RegExp('^' + pattern.replace(/\/:([a-zA-Z_]+)/g, (_, k) => { keys.push(k); return '/([^/]+)'; }).replace(/\*$/, '(.*)') + '/?$');
    this.routes.push({ method, re, keys, handlers });
  }
  get(p, ...h) { this.add('GET', p, ...h); }
  post(p, ...h) { this.add('POST', p, ...h); }
  match(method, pathname) {
    for (const r of this.routes) {
      if (r.method !== method && !(method === 'HEAD' && r.method === 'GET')) continue;
      const m = r.re.exec(pathname);
      if (!m) continue;
      const params = {};
      r.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); });
      return { handlers: r.handlers, params };
    }
    return null;
  }
}

function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    if (!k) continue;
    try { out[k] = decodeURIComponent(part.slice(i + 1).trim()); } catch { out[k] = part.slice(i + 1).trim(); }
  }
  return out;
}

function cookie(res, name, value, opts = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`, `Path=${opts.path || '/'}`, 'SameSite=Lax'];
  if (opts.httpOnly !== false) parts.push('HttpOnly');
  if (opts.maxAge != null) parts.push(`Max-Age=${opts.maxAge}`);
  if (config.baseUrl.startsWith('https://')) parts.push('Secure');
  const prev = res.getHeader('Set-Cookie') || [];
  res.setHeader('Set-Cookie', [...(Array.isArray(prev) ? prev : [prev]), parts.join('; ')]);
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(Object.assign(new Error('Upload too large'), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

// Form fields: repeated keys and "name[]" become arrays.
function parseForm(str) {
  const out = {};
  for (const [k0, v] of new URLSearchParams(str)) {
    const k = k0.endsWith('[]') ? k0.slice(0, -2) : k0;
    if (k0.endsWith('[]') || k in out) {
      if (!Array.isArray(out[k])) out[k] = k in out ? [out[k]] : [];
      out[k].push(v);
    } else out[k] = v;
  }
  return out;
}

async function parseBody(req, limit = 1e6) {
  const type = String(req.headers['content-type'] || '');
  const raw = await readBody(req, limit);
  req.rawBody = raw;
  if (type.includes('application/json')) {
    try { return JSON.parse(raw.toString('utf8') || '{}'); } catch { return {}; }
  }
  if (type.includes('application/x-www-form-urlencoded')) return parseForm(raw.toString('utf8'));
  return {};
}

function securityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Permissions-Policy', 'camera=(self), geolocation=(), microphone=()');
  res.setHeader('Content-Security-Policy', [
    "default-src 'self'",
    "img-src 'self' data: blob:",
    "style-src 'self' 'unsafe-inline'",
    "script-src 'self'",
    "font-src 'self'",
    "connect-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    // the checkout form redirects to Stripe's hosted payment page
    "form-action 'self' https://checkout.stripe.com",
  ].join('; '));
}

function send(req, res, status, body, type = 'text/html; charset=utf-8', headers = {}) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body));
  res.statusCode = status;
  res.setHeader('Content-Type', type);
  for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
  if (!res.getHeader('Cache-Control')) res.setHeader('Cache-Control', 'no-store');
  const gzip = buf.length > 1024 && /gzip/.test(req.headers['accept-encoding'] || '') && /text|json|svg|javascript/.test(type);
  if (gzip) {
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Vary', 'Accept-Encoding');
    const z = zlib.gzipSync(buf);
    res.setHeader('Content-Length', z.length);
    res.end(req.method === 'HEAD' ? undefined : z);
  } else {
    res.setHeader('Content-Length', buf.length);
    res.end(req.method === 'HEAD' ? undefined : buf);
  }
}

function redirect(res, location, status = 303) {
  res.statusCode = status;
  res.setHeader('Location', location);
  res.setHeader('Cache-Control', 'no-store');
  res.end();
}

const staticCache = new Map();
function serveStatic(req, res, baseDir, relPath, { maxAge = 3600, immutable = false } = {}) {
  let rel;
  try { rel = decodeURIComponent(relPath); } catch { return false; }
  const full = path.normalize(path.join(baseDir, rel));
  if (!full.startsWith(baseDir + path.sep)) return false;
  let stat;
  try { stat = fs.statSync(full); } catch { return false; }
  if (!stat.isFile()) return false;
  const type = MIME[path.extname(full).toLowerCase()] || 'application/octet-stream';
  const etag = `"${stat.size.toString(16)}-${stat.mtimeMs.toString(16)}"`;
  res.setHeader('ETag', etag);
  res.setHeader('Cache-Control', immutable ? 'public, max-age=31536000, immutable' : `public, max-age=${maxAge}`);
  if (req.headers['if-none-match'] === etag) { res.statusCode = 304; res.end(); return true; }
  let body = staticCache.get(full + etag);
  if (!body) {
    body = fs.readFileSync(full);
    if (stat.size < 512 * 1024 && /text|svg|javascript|json/.test(type)) staticCache.set(full + etag, body);
  }
  res.statusCode = 200;
  res.setHeader('Content-Type', type);
  if (/text|svg|javascript|json/.test(type) && /gzip/.test(req.headers['accept-encoding'] || '') && body.length > 1024) {
    const z = zlib.gzipSync(body);
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Vary', 'Accept-Encoding');
    res.setHeader('Content-Length', z.length);
    res.end(req.method === 'HEAD' ? undefined : z);
  } else {
    res.setHeader('Content-Length', body.length);
    res.end(req.method === 'HEAD' ? undefined : body);
  }
  return true;
}

// HMAC helper for CSRF tokens.
function sign(secret, value) {
  return crypto.createHmac('sha256', secret).update(String(value)).digest('base64url').slice(0, 32);
}
function safeEqual(a, b) {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
}

function clientIp(req) {
  if (config.trustProxy && req.headers['x-forwarded-for']) return String(req.headers['x-forwarded-for']).split(',')[0].trim();
  return req.socket.remoteAddress || '';
}

module.exports = { Router, parseCookies, cookie, parseBody, readBody, parseForm, securityHeaders, send, redirect, serveStatic, sign, safeEqual, clientIp, MIME };
