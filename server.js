'use strict';
// Rat Factory shop — start with:  npm start
const config = require('./src/config');
const app = require('./src/app');

if (config.production && (!config.admin.email || !config.admin.password)) {
  const { get } = require('./src/db');
  if (!get('SELECT id FROM users LIMIT 1')) {
    console.error('Set ADMIN_EMAIL and ADMIN_PASSWORD before the first start in production.');
    process.exit(1);
  }
}

const admin = app.boot();
if (config.jobs) app.startJobs();

app.createServer().listen(config.port, () => {
  const m = config.modes;
  console.log(`Rat Factory shop running at ${config.baseUrl} (port ${config.port})`);
  console.log(`  Payments:   ${m.payments.toUpperCase()}${m.payments === 'simulated' ? ' (no Stripe key — simulator)' : ''}`);
  console.log(`  Email:      ${m.email === 'live' ? 'Resend' : 'OUTBOX ONLY (not sent)'}`);
  console.log(`  Royal Mail: ${m.clickDrop === 'live' ? 'Click & Drop API' : 'SIMULATED'}`);
  if (admin.demo) console.log('  Admin:      /admin  (demo login admin@example.com / ratfactory-demo — set ADMIN_EMAIL/ADMIN_PASSWORD for real use)');
});
