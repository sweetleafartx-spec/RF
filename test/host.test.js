'use strict';
// With BASE_URL set, the www / non-www twin redirects to it; other hosts are left alone.
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const test = require('node:test');
const assert = require('node:assert/strict');

let server, port;

test.before(async () => {
  Object.assign(process.env, {
    DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'rf-host-')),
    BASE_URL: 'https://www.shop.test/',
    DISABLE_JOBS: 'true',
  });
  const app = require('../src/app');
  app.boot();
  server = app.createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
});
test.after(() => server.close());

function request(method, p, host) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: p, headers: { Host: host } }, (res) => {
      res.resume();
      res.on('end', () => resolve({ status: res.statusCode, location: res.headers.location }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('bare domain redirects to the www address, keeping the path', async () => {
  const r = await request('GET', '/shop?q=pin', 'shop.test');
  assert.equal(r.status, 301);
  assert.equal(r.location, 'https://www.shop.test/shop?q=pin');
  const p = await request('POST', '/webhooks/stripe', 'shop.test');
  assert.equal(p.status, 308, 'POSTs keep their method and body');
});

test('the main address, the Railway address and the health check are served directly', async () => {
  assert.equal((await request('GET', '/', 'www.shop.test')).status, 200);
  assert.equal((await request('GET', '/', 'rf-production.up.railway.app')).status, 200);
  assert.equal((await request('GET', '/healthz', 'shop.test')).status, 200);
});
