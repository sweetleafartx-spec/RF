'use strict';
// "Download a backup": one .tar.gz holding a consistent copy of the database
// and every uploaded photo. Railway's Hobby plan has no automatic volume
// backups, so this is how the owner keeps a copy of orders and products.
//
// Restore: stop the shop, unpack the archive into the data folder (DATA_DIR)
// so that shop.db and uploads/ replace the existing ones, then start it again.

const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const config = require('./config');
const { db, setSetting, now } = require('./db');

function octal(n, len) {
  return n.toString(8).padStart(len - 1, '0') + '\0';
}

// POSIX ustar header for a regular file.
function tarHeader(name, size, mtime) {
  const h = Buffer.alloc(512, 0);
  let prefix = '';
  let base = name;
  if (Buffer.byteLength(name) > 100) {
    const i = name.lastIndexOf('/', 154);
    prefix = name.slice(0, i);
    base = name.slice(i + 1);
  }
  h.write(base, 0, 100, 'utf8');
  h.write(octal(0o644, 8), 100, 8, 'ascii');
  h.write(octal(0, 8), 108, 8, 'ascii');
  h.write(octal(0, 8), 116, 8, 'ascii');
  h.write(octal(size, 12), 124, 12, 'ascii');
  h.write(octal(Math.floor(mtime / 1000), 12), 136, 12, 'ascii');
  h.write('        ', 148, 8, 'ascii'); // checksum placeholder
  h.write('0', 156, 1, 'ascii');
  h.write('ustar\0', 257, 6, 'ascii');
  h.write('00', 263, 2, 'ascii');
  h.write('ratfactory', 265, 32, 'ascii');
  h.write('ratfactory', 297, 32, 'ascii');
  if (prefix) h.write(prefix, 345, 155, 'utf8');
  let sum = 0;
  for (const b of h) sum += b;
  h.write(octal(sum, 7) + ' ', 148, 8, 'ascii');
  return h;
}

function listFiles(dir, rel = '') {
  const out = [];
  let entries = [];
  try { entries = fs.readdirSync(path.join(dir, rel), { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...listFiles(dir, r));
    else if (e.isFile()) out.push(r);
  }
  return out.sort();
}

function write(stream, chunk) {
  return stream.write(chunk) ? Promise.resolve() : new Promise((resolve) => stream.once('drain', resolve));
}

/** Stream a .tar.gz backup into `out` (an HTTP response or file stream). */
async function streamBackup(out) {
  // A consistent snapshot of the live database (safe while the shop runs).
  const tmp = path.join(os.tmpdir(), `rf-backup-${process.pid}-${Date.now()}.db`);
  db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
  const gz = zlib.createGzip({ level: 6 });
  gz.on('error', (err) => { console.error('Backup failed:', err.message); out.destroy(err); });
  gz.pipe(out);
  try {
    const files = [{ name: 'shop.db', full: tmp }]
      .concat(listFiles(config.uploadsDir).map((r) => ({ name: `uploads/${r}`, full: path.join(config.uploadsDir, r) })));
    const readme = Buffer.from(
      'Rat Factory shop backup\n' +
      `Made: ${new Date().toISOString()}\n\n` +
      'Contains shop.db (products, orders, customers, settings) and uploads/ (photos).\n' +
      'Keep it private: it includes customer names and addresses.\n\n' +
      'To restore: stop the shop, put shop.db and uploads/ into the data folder (DATA_DIR, /data on Railway), start it again.\n');
    await write(gz, tarHeader('README.txt', readme.length, Date.now()));
    await write(gz, Buffer.concat([readme, Buffer.alloc((512 - (readme.length % 512)) % 512)]));
    for (const f of files) {
      let st;
      try { st = fs.statSync(f.full); } catch { continue; }
      const data = fs.readFileSync(f.full);
      await write(gz, tarHeader(f.name, data.length, st.mtimeMs));
      await write(gz, data);
      const pad = (512 - (data.length % 512)) % 512;
      if (pad) await write(gz, Buffer.alloc(pad));
    }
    await write(gz, Buffer.alloc(1024));
    gz.end();
    await new Promise((resolve) => out.on('finish', resolve).on('close', resolve));
    setSetting('last_backup_at', now());
  } finally {
    fs.rm(tmp, { force: true }, () => {});
  }
}

module.exports = { streamBackup, tarHeader };
