'use strict';
// Cache-busting version for CSS/JS/lettering, derived from file contents at startup.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const dir = path.join(__dirname, '..', '..', 'public', 'assets');
const files = ['css/shop.css', 'css/admin.css', 'js/shop.js', 'js/admin.js'];
const h = crypto.createHash('md5');
for (const f of files) {
  try { h.update(fs.readFileSync(path.join(dir, f))); } catch { /* not built yet */ }
}
module.exports = { version: h.digest('hex').slice(0, 10) };
