'use strict';
// All configuration comes from environment variables (see .env.example).
// Anything not configured falls back to a clearly labelled simulator.

const path = require('path');

const env = process.env;
const root = path.resolve(__dirname, '..');
const dataDir = path.resolve(env.DATA_DIR || path.join(root, 'data'));
const port = Number(env.PORT) || 3000;

function publicUrl() {
  if (env.BASE_URL) return env.BASE_URL.replace(/\/+$/, '');
  if (env.RAILWAY_PUBLIC_DOMAIN) return 'https://' + env.RAILWAY_PUBLIC_DOMAIN;
  return `http://localhost:${port}`;
}

const stripeKey = (env.STRIPE_SECRET_KEY || '').trim();

const config = {
  root,
  dataDir,
  uploadsDir: path.join(dataDir, 'uploads'),
  dbFile: env.DB_FILE || path.join(dataDir, 'shop.db'),
  port,
  baseUrl: publicUrl(),
  // Only set when BASE_URL is given: the address every www/non-www twin redirects to.
  canonicalHost: env.BASE_URL ? new URL(publicUrl()).host.toLowerCase() : '',
  production: env.NODE_ENV === 'production',
  trustProxy: env.TRUST_PROXY === 'true' || Boolean(env.RAILWAY_ENVIRONMENT),
  sessionSecret: env.SESSION_SECRET || '',
  admin: {
    email: (env.ADMIN_EMAIL || '').trim().toLowerCase(),
    password: env.ADMIN_PASSWORD || '',
  },
  seedDemo: env.SEED_DEMO !== 'false',
  stripe: {
    secretKey: stripeKey,
    webhookSecret: (env.STRIPE_WEBHOOK_SECRET || '').trim(),
    apiBase: (env.STRIPE_API_BASE || 'https://api.stripe.com').replace(/\/+$/, ''),
  },
  email: {
    resendKey: (env.RESEND_API_KEY || '').trim(),
    from: (env.EMAIL_FROM || '').trim(),
    replyTo: (env.EMAIL_REPLY_TO || '').trim(),
    shopNotify: (env.SHOP_NOTIFY_EMAIL || '').trim(),
    apiBase: (env.RESEND_API_BASE || 'https://api.resend.com').replace(/\/+$/, ''),
  },
  clickDrop: {
    apiKey: (env.CLICKDROP_API_KEY || '').trim(),
    apiBase: (env.CLICKDROP_API_BASE || 'https://api.parcel.royalmail.com/api/v1').replace(/\/+$/, ''),
    // Royal Mail's help article shows the key sent on its own; set to "Bearer"
    // only if Royal Mail support tells you to.
    authPrefix: (env.CLICKDROP_AUTH_PREFIX || '').trim(),
    oba: env.CLICKDROP_OBA === 'true',
  },
  jobs: env.DISABLE_JOBS !== 'true',
};

config.modes = {
  payments: !stripeKey ? 'simulated' : stripeKey.startsWith('sk_live_') || stripeKey.startsWith('rk_live_') ? 'live' : 'test',
  email: config.email.resendKey && config.email.from ? 'live' : 'outbox',
  clickDrop: config.clickDrop.apiKey ? 'live' : 'simulated',
};

module.exports = config;
