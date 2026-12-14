'use strict';
// First-run defaults: homepage wording, page templates, postage methods and
// clearly labelled DEMO products (delete them from Admin → Products).

const fs = require('fs');
const path = require('path');
const config = require('./config');
const { get, all, run, getSetting, setSetting } = require('./db');
const catalog = require('./catalog');
const shipping = require('./shipping');

const TEMPLATE = '[TEMPLATE — check and edit before launch]';

const DEFAULT_SETTINGS = {
  hero_headline: 'Manufacturers\nof unnecessary\nobjects',
  hero_subheading: 'Bootlegs, Oddities and\nQuestionable Art',
  hero_button_text: 'Shop the latest',
  hero_button_link: '/shop',
  hero_image: null,
  featured_product_id: null,
  new_heading: 'New from Rat Factory',
  new_count: 6,
  promo_heading: 'One-offs & limited runs',
  promo_button_text: 'Shop all',
  promo_button_link: '/shop',
  contact_email: 'hello@example.com',
  shop_notify_email: '',
  about_heading: 'About',
  about_body: `${TEMPLATE}

Rat Factory makes unusual handmade objects, bootlegs, pop-culture collectibles, oddities and art in small batches.

Most things are one-offs or limited runs. When they're gone they move to the Archive.

Questions? Email hello@example.com`,
  delivery_body: `${TEMPLATE}

## Postage
Everything is posted with Royal Mail. Postage is worked out at checkout from the size of your order.

- Royal Mail Tracked 48: aims to deliver 2–3 working days after posting.
- Royal Mail Tracked 24: aims to deliver the next working day after posting.

## When we post
Orders are usually posted within 3 working days. Handmade and one-off items may take longer — it will say so on the product page.

## Tracking
You'll get an email with your Royal Mail tracking number when your order is posted.`,
  returns_body: `${TEMPLATE}

You can cancel most orders within 14 days of receiving them. Email us to say so, then send the item back within 14 days of telling us. We refund the item price and the standard postage you paid within 14 days of getting it back.

Items made or personalised to your order can't be returned unless faulty.

If something arrives broken or isn't what you ordered, email us with a photo and we'll sort it out.`,
  privacy_body: `${TEMPLATE}

We collect your name, email, phone number (optional) and delivery address to process your order. We share your address with Royal Mail so it can be delivered, and payments are processed by Stripe — we never see or store your card details.

We only use essential cookies: one to remember your basket and, for staff, one to keep the admin logged in.

We keep order records for as long as the law requires for tax purposes. Email us to ask for a copy of your data or to have it removed.`,
  terms_body: `${TEMPLATE}

Prices are in pounds sterling. Product photos are as accurate as we can make them; handmade items vary.

A contract is formed when we email your order confirmation. If we can't fulfil an order we'll refund you in full.`,
  low_stock_threshold: 2,
  packaging_weight_g: 50,
  clickdrop_auto_send: true,
  clickdrop_auto_confirm: false,
  clickdrop_trading_name: '',
  auto_archive_sold_out: false,
};

function ensureDefaults() {
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
    if (get('SELECT key FROM settings WHERE key = ?', k) === undefined) setSetting(k, v);
  }
  if (!get('SELECT id FROM shipping_methods LIMIT 1')) {
    shipping.save(null, { name: 'Royal Mail Tracked 48', description: 'Aims to deliver 2–3 working days after posting', zone: 'UK', service_code: '',
      price_letter: null, price_large_letter: 350, price_small_parcel: 495, price_medium_parcel: 895, free_over_pence: null, active: true, sort: 1 });
    shipping.save(null, { name: 'Royal Mail Tracked 24', description: 'Aims to deliver the next working day after posting', zone: 'UK', service_code: '',
      price_letter: null, price_large_letter: 450, price_small_parcel: 595, price_medium_parcel: 1095, free_over_pence: null, active: true, sort: 2 });
    shipping.save(null, { name: 'Royal Mail International Tracked', description: 'Delivery times vary by country', zone: 'INTL', service_code: '',
      price_letter: null, price_large_letter: 1200, price_small_parcel: 1200, price_medium_parcel: 2830, free_over_pence: null, active: false, sort: 3 });
  }
  // Once only (Dec 2026): international medium parcels (Royal Mail International Tracked
  // Heavier). After this the price is the owner's to change on the Postage page.
  if (!getSetting('intl_medium_price_added')) {
    const intl = get("SELECT id FROM shipping_methods WHERE zone = 'INTL' AND price_medium_parcel IS NULL ORDER BY sort, id LIMIT 1");
    if (intl) run('UPDATE shipping_methods SET price_medium_parcel = 3995 WHERE id = ?', intl.id);
    setSetting('intl_medium_price_added', '1');
  }
  // Once only (14 Dec 2026): owner's Click & Drop quote for International Tracked Heavier is £28.30.
  if (!getSetting('intl_medium_price_2830')) {
    run("UPDATE shipping_methods SET price_medium_parcel = 2830 WHERE zone = 'INTL' AND price_medium_parcel = 3995");
    setSetting('intl_medium_price_2830', '1');
  }
  // Once only (14 Dec 2026): owner's price for international small parcels is £12.00.
  if (!getSetting('intl_small_price_1200')) {
    run("UPDATE shipping_methods SET price_small_parcel = 1200 WHERE zone = 'INTL' AND price_small_parcel = 1695");
    setSetting('intl_small_price_1200', '1');
  }
  // Once only (14 Dec 2026): owner's price for international large letters is £12.00.
  if (!getSetting('intl_large_letter_price_1200')) {
    run("UPDATE shipping_methods SET price_large_letter = 1200 WHERE zone = 'INTL' AND price_large_letter = 1295");
    setSetting('intl_large_letter_price_1200', '1');
  }
}

const DEMO = [
  { name: 'DEMO – Bootleg Cassette', price: 900, stock: 3, fmt: 'largeLetter', g: 80, cat: 'Bootlegs', img: ['cassette-1', 'cassette-2'],
    desc: 'DEMO PRODUCT — replace or delete.\n\nA dubbed cassette in a hand-stamped case. Shows how a normal product with a few in stock looks.' },
  { name: 'DEMO – Enamel Pin', price: 800, stock: 12, fmt: 'largeLetter', g: 30, cat: 'Pins & badges', img: ['pin-1', 'pin-2'],
    desc: 'DEMO PRODUCT — replace or delete.\n\nHard enamel pin with a rubber clutch back. 35 mm.' },
  { name: 'DEMO – Screen-Printed T-Shirt', price: 2200, option: 'Size', fmt: 'smallParcel', g: 200, cat: 'Clothing', img: ['tee-1', 'tee-2'],
    variants: [['S', 2], ['M', 4], ['L', 0], ['XL', 1]],
    desc: 'DEMO PRODUCT — replace or delete.\n\nShows a product with size options: each size has its own stock, and sold-out sizes can\'t be picked.' },
  { name: 'DEMO – Questionable Art Print', price: 1800, option: 'Size', fmt: 'smallParcel', g: 250, cat: 'Art', img: ['print-1', 'print-2'],
    variants: [['A4', 5, null], ['A3', 1, 3000]], note: 'Limited run',
    desc: 'DEMO PRODUCT — replace or delete.\n\nShows options with different prices: A4 £18, A3 £30.' },
  { name: 'DEMO – Resin Oddity (One-Off)', price: 4500, stock: 1, fmt: 'smallParcel', g: 400, cat: 'Oddities', img: ['oddity-1', 'oddity-2'], note: 'One-off',
    desc: 'DEMO PRODUCT — replace or delete.\n\nA single item: once it\'s bought it shows as sold out and can go to the Archive.' },
  { name: 'DEMO – Zine, Issue 1', price: 500, stock: 20, fmt: 'largeLetter', g: 90, cat: 'Print', img: ['zine-1', 'zine-2'],
    desc: 'DEMO PRODUCT — replace or delete.\n\nA5, 24 pages, photocopied and stapled.' },
  { name: 'DEMO – Sticker Pack', price: 400, stock: 0, fmt: 'largeLetter', g: 20, cat: 'Print', img: ['stickers-1'],
    desc: 'DEMO PRODUCT — replace or delete.\n\nShows the sold-out state on a live product.' },
  { name: 'DEMO – Rubber Mask', price: 3500, stock: 0, fmt: 'smallParcel', g: 350, cat: 'Oddities', img: ['mask-1'], status: 'archived',
    desc: 'DEMO PRODUCT — replace or delete.\n\nShows how a sold-out product looks in the Archive.' },
  { name: 'DEMO – Woven Patch', price: 600, stock: 0, fmt: 'largeLetter', g: 15, cat: 'Patches', img: ['patch-1'], status: 'archived',
    desc: 'DEMO PRODUCT — replace or delete.\n\nAnother archived example.' },
];

function seedDemoProducts() {
  if (get('SELECT id FROM products LIMIT 1')) return false;
  const srcDir = path.join(config.root, 'seed', 'demo-images');
  const base = Date.now() - DEMO.length * 86400000;
  let featured = null;
  DEMO.slice().reverse().forEach((d, i) => {
    const id = catalog.saveProduct(null, {
      name: d.name, description: d.desc, category: d.cat, status: d.status || 'active', option_name: d.option || '',
      price_pence: d.price, package_format: d.fmt, weight_g: d.g, limited_note: d.note || '', is_demo: true,
      created_at: new Date(base + i * 86400000).toISOString(),
      variants: d.variants ? d.variants.map(([label, stock, price]) => ({ label, stock, price_pence: price ?? null })) : [{ stock: d.stock }],
    });
    for (const name of d.img) {
      const file = path.join(srcDir, `${name}.jpg`);
      if (!fs.existsSync(file)) continue;
      const buf = fs.readFileSync(file);
      catalog.addImage(id, { main: buf, thumb: buf, alt: `${d.name} (placeholder photo)`, width: 1200, height: 1200 });
    }
    if (d.note === 'One-off') featured = id;
  });
  if (featured && !getSetting('featured_product_id', null)) setSetting('featured_product_id', featured);
  return true;
}

function deleteDemoProducts() {
  const ids = all('SELECT id FROM products WHERE is_demo = 1').map((r) => r.id);
  ids.forEach((id) => catalog.deleteProduct(id));
  const featured = getSetting('featured_product_id', null);
  if (featured && ids.includes(featured)) setSetting('featured_product_id', null);
  return ids.length;
}

module.exports = { ensureDefaults, seedDemoProducts, deleteDemoProducts, DEFAULT_SETTINGS, TEMPLATE };
