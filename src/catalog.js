'use strict';
// Products, variants (options such as size), photos and stock.

const fs = require('fs');
const path = require('path');
const { get, all, run, tx, now } = require('./db');
const config = require('./config');
const { slugify } = require('./util');

function hydrate(p, { images = true } = {}) {
  if (!p) return null;
  p.variants = all('SELECT * FROM variants WHERE product_id = ? ORDER BY sort, id', p.id);
  p.images = images ? all('SELECT * FROM images WHERE product_id = ? ORDER BY sort, id', p.id) : [];
  p.hasOptions = Boolean(p.option_name) && p.variants.length > 0;
  p.totalStock = p.variants.reduce((s, v) => s + Math.max(0, v.stock), 0);
  const prices = p.variants.map((v) => (v.price_pence == null ? p.price_pence : v.price_pence));
  p.minPrice = prices.length ? Math.min(...prices) : p.price_pence;
  p.maxPrice = prices.length ? Math.max(...prices) : p.price_pence;
  p.soldOut = p.totalStock <= 0;
  p.cover = p.images[0] || null;
  return p;
}

const variantPrice = (product, variant) => (variant.price_pence == null ? product.price_pence : variant.price_pence);

function listProducts({ status = 'active', q = '', limit = 200, offset = 0, order = 'newest', includeDemo = true } = {}) {
  const where = [];
  const params = [];
  if (status === 'live') { where.push("status = 'active'"); }
  else if (status && status !== 'all') { where.push('status = ?'); params.push(status); }
  if (!includeDemo) where.push('is_demo = 0');
  if (q) {
    where.push('(name LIKE ? OR description LIKE ? OR category LIKE ?)');
    const like = `%${q.replace(/[%_]/g, '')}%`;
    params.push(like, like, like);
  }
  const orderBy = {
    newest: 'created_at DESC, id DESC',
    oldest: 'created_at ASC, id ASC',
    price_low: 'price_pence ASC, id DESC',
    price_high: 'price_pence DESC, id DESC',
    name: 'name COLLATE NOCASE ASC',
    archived: 'COALESCE(archived_at, updated_at) DESC, id DESC',
  }[order] || 'created_at DESC, id DESC';
  const rows = all(`SELECT * FROM products ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY ${orderBy} LIMIT ? OFFSET ?`, ...params, limit, offset);
  return rows.map((p) => hydrate(p));
}

function getProduct(id) { return hydrate(get('SELECT * FROM products WHERE id = ?', id)); }
function getProductBySlug(slug) { return hydrate(get('SELECT * FROM products WHERE slug = ?', slug)); }
function getVariant(id) { return get('SELECT * FROM variants WHERE id = ?', id); }

function uniqueSlug(name, exceptId = 0) {
  const base = slugify(name);
  let slug = base;
  let i = 2;
  while (get('SELECT id FROM products WHERE slug = ? AND id != ?', slug, exceptId)) slug = `${base}-${i++}`;
  return slug;
}

/**
 * Create or update a product with its variants in one go.
 * data: { name, description, category, status, option_name, price_pence, package_format,
 *         weight_g, limited_note, slug?, variants: [{ id?, label, sku, price_pence, stock }] }
 */
function saveProduct(id, data) {
  return tx(() => {
    const t = now();
    const fields = {
      name: data.name.trim(),
      description: data.description || '',
      category: data.category || '',
      status: ['draft', 'active', 'archived'].includes(data.status) ? data.status : 'draft',
      option_name: (data.option_name || '').trim(),
      price_pence: data.price_pence || 0,
      package_format: data.package_format || 'smallParcel',
      weight_g: Math.max(1, data.weight_g || 1),
      limited_note: data.limited_note || '',
      ships_worldwide: data.ships_worldwide ? 1 : 0,
    };
    if (id) {
      const before = get('SELECT * FROM products WHERE id = ?', id);
      if (!before) throw new Error('Product not found');
      const slug = data.slug ? uniqueSlug(data.slug, id) : before.slug;
      const archivedAt = fields.status === 'archived' ? before.archived_at || t : null;
      run(`UPDATE products SET name=?, description=?, category=?, status=?, option_name=?, price_pence=?,
           package_format=?, weight_g=?, limited_note=?, ships_worldwide=?, slug=?, updated_at=?, archived_at=? WHERE id=?`,
        fields.name, fields.description, fields.category, fields.status, fields.option_name, fields.price_pence,
        fields.package_format, fields.weight_g, fields.limited_note, fields.ships_worldwide, slug, t, archivedAt, id);
    } else {
      const slug = uniqueSlug(data.slug || fields.name);
      const r = run(`INSERT INTO products(slug, name, description, category, status, option_name, price_pence,
           package_format, weight_g, limited_note, ships_worldwide, is_demo, created_at, updated_at, archived_at)
           VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        slug, fields.name, fields.description, fields.category, fields.status, fields.option_name, fields.price_pence,
        fields.package_format, fields.weight_g, fields.limited_note, fields.ships_worldwide, data.is_demo ? 1 : 0, data.created_at || t, t,
        fields.status === 'archived' ? t : null);
      id = Number(r.lastInsertRowid);
    }

    // Variants. Products without options keep exactly one hidden variant.
    let variants = (data.variants || []).filter((v) => v.id || String(v.label || '').trim() || !fields.option_name);
    if (!fields.option_name) variants = [Object.assign({ label: '' }, variants[0] || { stock: 0 })];
    const keep = new Set();
    variants.forEach((v, i) => {
      const stock = Math.max(0, parseInt(v.stock, 10) || 0);
      const price = v.price_pence == null || v.price_pence === '' ? null : v.price_pence;
      const label = fields.option_name ? String(v.label || '').trim() : '';
      if (v.id && get('SELECT id FROM variants WHERE id = ? AND product_id = ?', v.id, id)) {
        run('UPDATE variants SET label=?, sku=?, price_pence=?, stock=?, sort=? WHERE id=?', label, v.sku || '', price, stock, i, v.id);
        keep.add(Number(v.id));
      } else {
        const r = run('INSERT INTO variants(product_id, label, sku, price_pence, stock, sort) VALUES(?,?,?,?,?,?)', id, label, v.sku || '', price, stock, i);
        keep.add(Number(r.lastInsertRowid));
      }
    });
    for (const v of all('SELECT id FROM variants WHERE product_id = ?', id)) {
      if (!keep.has(v.id)) run('DELETE FROM variants WHERE id = ?', v.id);
    }
    return id;
  });
}

function setStatus(id, status) {
  const t = now();
  run('UPDATE products SET status = ?, updated_at = ?, archived_at = CASE WHEN ? = \'archived\' THEN COALESCE(archived_at, ?) ELSE NULL END WHERE id = ?',
    status, t, status, t, id);
}

// Move every live product with no stock left into the archive.
function archiveSoldOut() {
  const live = listProducts({ status: 'active' });
  const moved = live.filter((p) => p.soldOut);
  tx(() => moved.forEach((p) => setStatus(p.id, 'archived')));
  return moved;
}

function adjustStock(variantId, delta) {
  run('UPDATE variants SET stock = stock + ? WHERE id = ?', delta, variantId);
}

function deleteProduct(id) {
  const images = all('SELECT * FROM images WHERE product_id = ?', id);
  run('DELETE FROM products WHERE id = ?', id);
  images.forEach(removeImageFiles);
}

function removeImageFiles(img) {
  for (const f of [img.file, img.thumb]) {
    if (!f) continue;
    const p = path.join(config.uploadsDir, f);
    if (p.startsWith(config.uploadsDir)) fs.rm(p, { force: true }, () => {});
  }
}

// ---- photos ----------------------------------------------------------------
const IMAGE_TYPES = {
  jpg: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  png: (b) => b.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  webp: (b) => b.slice(0, 4).toString() === 'RIFF' && b.slice(8, 12).toString() === 'WEBP',
};
function sniffImage(buf) {
  for (const [ext, test] of Object.entries(IMAGE_TYPES)) if (buf.length > 12 && test(buf)) return ext;
  return null;
}

// Store a photo (already resized in the browser) and its thumbnail.
function addImage(productId, { main, thumb, alt = '', width, height }) {
  const ext = sniffImage(main);
  const text = thumb ? sniffImage(thumb) : ext;
  if (!ext || !text) throw new Error('That file is not a JPEG, PNG or WebP image.');
  const dir = productId ? `p${productId}` : 'site';
  fs.mkdirSync(path.join(config.uploadsDir, dir), { recursive: true });
  const id = require('./util').randomId(9);
  const file = `${dir}/${id}.${ext}`;
  const thumbFile = thumb ? `${dir}/${id}-t.${text}` : file;
  fs.writeFileSync(path.join(config.uploadsDir, file), main);
  if (thumb) fs.writeFileSync(path.join(config.uploadsDir, thumbFile), thumb);
  if (!productId) return { file, thumb: thumbFile };
  const sort = (get('SELECT MAX(sort) AS m FROM images WHERE product_id = ?', productId).m ?? -1) + 1;
  const r = run('INSERT INTO images(product_id, file, thumb, alt, width, height, sort) VALUES(?,?,?,?,?,?,?)',
    productId, file, thumbFile, alt, width || null, height || null, sort);
  run('UPDATE products SET updated_at = ? WHERE id = ?', now(), productId);
  return get('SELECT * FROM images WHERE id = ?', r.lastInsertRowid);
}

function deleteImage(productId, imageId) {
  const img = get('SELECT * FROM images WHERE id = ? AND product_id = ?', imageId, productId);
  if (!img) return false;
  run('DELETE FROM images WHERE id = ?', imageId);
  removeImageFiles(img);
  return true;
}

function reorderImages(productId, ids) {
  tx(() => ids.forEach((id, i) => run('UPDATE images SET sort = ? WHERE id = ? AND product_id = ?', i, id, productId)));
}

function setImageAlt(productId, imageId, alt) {
  run('UPDATE images SET alt = ? WHERE id = ? AND product_id = ?', String(alt || '').slice(0, 300), imageId, productId);
}

const imageUrl = (f) => (f ? `/uploads/${f}` : '');

module.exports = {
  listProducts, getProduct, getProductBySlug, getVariant, variantPrice, saveProduct, setStatus,
  archiveSoldOut, adjustStock, deleteProduct, addImage, deleteImage, reorderImages, setImageAlt,
  imageUrl, sniffImage, uniqueSlug,
};
