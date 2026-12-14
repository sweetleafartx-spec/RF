'use strict';
// Storefront pages.

const config = require('../config');
const { html, raw, esc, paragraphs } = require('../html');
const { lettering, balanceLines } = require('../lettering');
const { formatGBP, stockText, dateUK, formatLabel } = require('../util');
const { imageUrl } = require('../catalog');
const { getSetting } = require('../db');
const ASSET_V = require('./assets').version;

const icon = {
  search: raw('<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" fill="none" stroke="currentColor" stroke-width="2.6"/><path d="M15.5 15.5 21 21" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg>'),
  basket: raw('<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9h18l-2 11H5L3 9Z" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/><path d="M8 9V7a4 4 0 0 1 8 0v2" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M9 13v3M15 13v3" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>'),
  menu: raw('<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18M3 12h18M3 18h18" stroke="currentColor" stroke-width="2.8" stroke-linecap="round"/></svg>'),
  arrow: raw('<svg class="i i--arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12h16M13 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="square"/></svg>'),
};

function modeBanner() {
  const m = config.modes;
  if (m.payments === 'simulated') {
    return html`<div class="mode-banner" role="note"><strong>Demo shop:</strong> payments are simulated — no card details are taken and no money changes hands.</div>`;
  }
  if (m.payments === 'test') {
    return html`<div class="mode-banner" role="note"><strong>Test mode:</strong> payments go through Stripe's test system. Use card 4242 4242 4242 4242 — no real money is taken.</div>`;
  }
  return '';
}

function layout(ctx, { title, body, page = '', description = '', ogImage = '' }) {
  const fullTitle = title ? `${title} — Rat Factory` : 'Rat Factory — Manufacturers of unnecessary objects';
  const desc = description || 'Rat Factory: bootlegs, oddities and questionable art. Handmade objects, collectibles, one-offs and limited runs.';
  const count = ctx.basketCount || 0;
  return html`<!doctype html>
<html lang="en-GB">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${fullTitle}</title>
<meta name="description" content="${desc}">
<meta name="theme-color" content="#d8161d">
<meta property="og:title" content="${fullTitle}">
<meta property="og:description" content="${desc}">
${ogImage ? html`<meta property="og:image" content="${config.baseUrl + ogImage}">` : ''}
<link rel="icon" type="image/png" sizes="32x32" href="/assets/brand/favicon-32.png">
<link rel="apple-touch-icon" href="/assets/brand/apple-touch-icon.png">
<link rel="preload" href="/assets/fonts/anton-latin.woff" as="font" type="font/woff" crossorigin>
<link rel="stylesheet" href="/assets/css/shop.css?v=${ASSET_V}">
<script src="/assets/js/shop.js?v=${ASSET_V}" defer></script>
</head>
<body class="page-${page}">
<a class="skip-link" href="#main">Skip to content</a>
${modeBanner()}
<header class="site-header">
  <div class="site-header__inner">
    <button class="menu-btn" type="button" aria-expanded="false" aria-controls="site-menu" data-menu-toggle>${icon.menu}<span class="sr-only">Menu</span></button>
    <a class="logo" href="/" aria-label="Rat Factory home">
      <picture><source srcset="/assets/brand/logo-stacked-440.webp" type="image/webp"><img src="/assets/brand/logo-stacked-440.png" alt="Rat Factory" width="440" height="266"></picture>
    </a>
    <nav id="site-menu" class="main-nav" aria-label="Main">
      <a href="/shop"${page === 'shop' ? raw(' aria-current="page"') : ''}>Shop</a>
      <a href="/archive"${page === 'archive' ? raw(' aria-current="page"') : ''}>Archive</a>
      <a href="/about"${page === 'about' ? raw(' aria-current="page"') : ''}>About</a>
      <span class="main-nav__extra"><a href="/delivery">Delivery</a><a href="/returns">Returns</a><a href="/contact">Contact</a></span>
    </nav>
    <form class="search" action="/search" method="get" role="search">
      <label class="sr-only" for="site-search">Search Rat Factory</label>
      ${icon.search}<input id="site-search" type="search" name="q" placeholder="Search Rat Factory…" value="${ctx.q || ''}" autocomplete="off">
    </form>
    <a class="basket-btn" href="/basket" aria-label="Basket, ${count} ${count === 1 ? 'item' : 'items'}">
      ${icon.basket}<span class="basket-btn__label">Basket</span><span class="basket-btn__count">(<span data-basket-count>${count}</span>)</span><span class="basket-btn__badge" data-basket-badge${count ? '' : raw(' hidden')}>${count}</span>
    </a>
  </div>
</header>
<div class="toast" role="status" aria-live="polite" data-toast></div>
<main id="main" class="wrap">
${ctx.flash ? html`<div class="flash flash--${ctx.flash.type || 'info'}" role="status">${ctx.flash.message}</div>` : ''}
${body}
</main>
<footer class="site-footer">
  <div class="site-footer__inner">
    <div>
      <h2 class="site-footer__h">Contact</h2>
      <p><a href="mailto:${getSetting('contact_email', '')}">${getSetting('contact_email', '')}</a></p>
      ${getSetting('business_details', '') ? html`<p class="site-footer__addr">${getSetting('business_details', '').split('\n').map((l, i) => html`${i ? raw('<br>') : ''}${l}`)}</p>` : ''}
    </div>
    <div>
      <h2 class="site-footer__h">Help</h2>
      <ul><li><a href="/delivery">Delivery</a></li><li><a href="/returns">Returns</a></li><li><a href="/contact">Contact</a></li></ul>
    </div>
    <div>
      <h2 class="site-footer__h">Policies</h2>
      <ul><li><a href="/privacy">Privacy</a></li><li><a href="/terms">Terms</a></li></ul>
    </div>
    <div class="site-footer__small">
      <p>© ${new Date().getFullYear()} Rat Factory. Prices in pounds sterling. Posted with Royal Mail.</p>
    </div>
  </div>
</footer>
</body>
</html>`;
}

// ---- product bits -----------------------------------------------------------
function priceLabel(p) {
  if (p.minPrice !== p.maxPrice) return `From ${formatGBP(p.minPrice)}`;
  return formatGBP(p.minPrice);
}

function cardAction(ctx, p) {
  if (p.status !== 'active' || p.soldOut) return html`<button class="btn btn--sold" type="button" disabled>Sold out</button>`;
  if (p.hasOptions) return html`<a class="btn btn--red" href="/product/${p.slug}">Select options</a>`;
  const v = p.variants[0];
  return html`<form class="add-form" action="/basket/add" method="post" data-ajax-add>
    <input type="hidden" name="_csrf" value="${ctx.csrf}">
    <input type="hidden" name="variant" value="${v.id}">
    <input type="hidden" name="qty" value="1">
    <button class="btn btn--red" type="submit">Add to basket ${icon.basket}</button>
  </form>`;
}

function productCard(ctx, p, { archive = false } = {}) {
  const img = p.cover;
  return html`<article class="card${p.soldOut ? ' card--soldout' : ''}${archive ? ' card--archive' : ''}">
  <a class="card__img" href="/product/${p.slug}" tabindex="-1" aria-hidden="true">
    ${img ? html`<img src="${imageUrl(img.thumb)}" alt="" loading="lazy" width="600" height="600">` : html`<span class="card__noimg">No photo yet</span>`}
    ${archive ? html`<span class="stamp">Archived</span>` : p.soldOut ? html`<span class="stamp">Sold out</span>` : ''}
    ${p.limited_note && !archive ? html`<span class="badge">${p.limited_note}</span>` : ''}
  </a>
  <div class="card__body">
    <h3 class="card__name"><a href="/product/${p.slug}">${p.name}</a></h3>
    <p class="card__meta"><span class="price">${priceLabel(p)}</span><span class="sep" aria-hidden="true">|</span><span class="stock">${p.totalStock} in stock</span></p>
    ${cardAction(ctx, p)}
  </div>
</article>`;
}

const grid = (ctx, products, opts) => html`<div class="grid">${products.map((p) => productCard(ctx, p, opts))}</div>`;

// ---- pages ----------------------------------------------------------------
function home(ctx, { products, featured, heroImage }) {
  const s = (k, d) => getSetting(k, d);
  const media = heroImage
    ? html`<div class="hero__media"><img src="${imageUrl(heroImage)}" alt="" width="1200" height="1200" fetchpriority="high"></div>`
    : featured && featured.cover
      ? html`<a class="hero__media" href="/product/${featured.slug}">
          <img src="${imageUrl(featured.cover.file)}" alt="${featured.cover.alt || featured.name}" width="1200" height="1200" fetchpriority="high">
          <span class="hero__tag"><span>Featured</span> ${featured.name} — ${priceLabel(featured)}</span></a>`
      : html`<div class="hero__media hero__media--empty"><span>Featured product photo</span></div>`;
  const body = html`
<section class="hero panel" aria-labelledby="hero-title">
  <div class="hero__text">
    ${raw(lettering(s('hero_headline', ''), { tag: 'h1', fit: true, id: 'hero-title', cls: 'hero__title' }))}
    <svg class="brush" viewBox="0 0 600 24" preserveAspectRatio="none" aria-hidden="true"><path d="M4 15C80 8 170 6 300 8s220 3 292 0c4 0 4 6 0 7-95 6-190 5-300 4-110-1-200 2-286 5-5 0-6-8-2-9Z" fill="currentColor"/></svg>
    ${raw(lettering(s('hero_subheading', ''), { tag: 'p', fit: true, cls: 'hero__sub' }))}
    <a class="btn btn--red btn--big" href="${s('hero_button_link', '/shop')}">${s('hero_button_text', 'Shop the latest')} ${icon.arrow}</a>
  </div>
  ${media}
</section>

<section class="section" aria-labelledby="new-title">
  <div class="strip strip--black"><div class="strip__text">${raw(lettering(s('new_heading', 'New from Rat Factory'), { tag: 'h2', id: 'new-title', fit: true }))}</div><span class="hazard" aria-hidden="true"></span></div>
  ${products.length ? grid(ctx, products) : html`<p class="empty">New things are on the way.</p>`}
</section>

<section class="promo">
  <div class="promo__text">
    ${raw(lettering(s('promo_heading', 'One-offs & limited runs'), { tag: 'h2', fit: true, cls: 'promo__title wide-only' }))}
    ${raw(lettering(balanceLines(s('promo_heading', 'One-offs & limited runs')), { tag: 'h2', fit: true, cls: 'promo__title narrow-only' }))}
  </div>
  <a class="btn btn--outline btn--big" href="${s('promo_button_link', '/shop')}">${s('promo_button_text', 'Shop all')} ${icon.arrow}</a>
</section>`;
  return layout(ctx, { body, page: 'home' });
}

function pageHead(title, intro) {
  return html`<div class="page-head">${raw(lettering(title, { tag: 'h1', cls: 'page-head__title' }))}${intro ? html`<p class="page-head__intro">${intro}</p>` : ''}</div>`;
}

function shop(ctx, { products, categories, category, sort }) {
  const sorts = [['newest', 'Newest'], ['price_low', 'Price: low to high'], ['price_high', 'Price: high to low'], ['name', 'Name']];
  const body = html`
${pageHead('Shop')}
<form class="filters" method="get" action="/shop">
  ${categories.length ? html`<div class="chips" role="group" aria-label="Category">
    <a class="chip" href="/shop${sort !== 'newest' ? `?sort=${sort}` : ''}"${!category ? raw(' aria-current="true"') : ''}>Everything</a>
    ${categories.map((c) => html`<a class="chip" href="/shop?category=${encodeURIComponent(c)}${sort !== 'newest' ? `&sort=${sort}` : ''}"${c === category ? raw(' aria-current="true"') : ''}>${c}</a>`)}
  </div>` : ''}
  ${category ? html`<input type="hidden" name="category" value="${category}">` : ''}
  <label class="sort"><span>Sort</span>
    <select name="sort" data-autosubmit>${sorts.map(([v, l]) => html`<option value="${v}"${v === sort ? raw(' selected') : ''}>${l}</option>`)}</select>
  </label>
  <noscript><button class="btn btn--small" type="submit">Apply</button></noscript>
</form>
${products.length ? grid(ctx, products) : html`<p class="empty">Nothing here right now. Have a look in the <a href="/archive">Archive</a>.</p>`}`;
  return layout(ctx, { title: category || 'Shop', body, page: 'shop' });
}

function search(ctx, { q, products, archived }) {
  const body = html`
${pageHead('Search')}
<p class="results-for">${q ? html`${products.length + archived.length} result${products.length + archived.length === 1 ? '' : 's'} for “<strong>${q}</strong>”` : 'Type something into the search box.'}</p>
${products.length ? grid(ctx, products) : q ? html`<p class="empty">Nothing for sale matches that.</p>` : ''}
${archived.length ? html`<h2 class="subhead">In the archive</h2>${grid(ctx, archived, { archive: true })}` : ''}`;
  return layout(ctx, { title: `Search${q ? `: ${q}` : ''}`, body, page: 'search' });
}

function archive(ctx, { products }) {
  const body = html`
${pageHead('Archive', 'Past pieces and sold-out runs. No longer for sale — kept here for the record.')}
${products.length ? grid(ctx, products, { archive: true }) : html`<p class="empty">The archive is empty for now.</p>`}`;
  return layout(ctx, { title: 'Archive', body, page: 'archive' });
}

function product(ctx, { p, postageFrom, related, intl = false, abroad = false, quote = false }) {
  const archived = p.status === 'archived';
  const buyable = p.status === 'active' && !p.soldOut;
  const variantsJson = JSON.stringify(p.variants.map((v) => ({ id: v.id, label: v.label, stock: Math.max(0, v.stock), price: v.price_pence == null ? p.price_pence : v.price_pence })));
  const firstAvailable = p.variants.find((v) => v.stock > 0);
  const gallery = p.images.length
    ? html`<div class="gallery" data-gallery>
        <div class="gallery__main" data-gallery-track>
          ${p.images.map((img, i) => html`<figure class="gallery__slide" id="photo-${i + 1}"><img src="${imageUrl(img.file)}" alt="${img.alt || p.name}" width="${img.width || 1200}" height="${img.height || 1200}"${i ? raw(' loading="lazy"') : raw(' fetchpriority="high"')}></figure>`)}
        </div>
        ${archived ? html`<span class="stamp stamp--big">Archived</span>` : p.soldOut ? html`<span class="stamp stamp--big">Sold out</span>` : ''}
        ${p.images.length > 1 ? html`<div class="gallery__thumbs" role="list">
          ${p.images.map((img, i) => html`<a role="listitem" class="gallery__thumb" href="#photo-${i + 1}" data-gallery-thumb="${i}"${i === 0 ? raw(' aria-current="true"') : ''}><img src="${imageUrl(img.thumb)}" alt="Photo ${i + 1}" loading="lazy" width="120" height="120"></a>`)}
        </div>` : ''}
      </div>`
    : html`<div class="gallery"><div class="gallery__main gallery__main--empty"><span>No photo yet</span></div></div>`;

  let buy;
  if (archived) {
    buy = html`<div class="notice">This piece is in the Archive and is no longer for sale.</div>`;
  } else if (!buyable) {
    buy = html`<button class="btn btn--sold btn--big btn--block" type="button" disabled>Sold out</button>`;
  } else {
    buy = html`<form class="buy" action="/basket/add" method="post" data-ajax-add data-variants='${variantsJson}' data-option-name="${p.option_name}">
      <input type="hidden" name="_csrf" value="${ctx.csrf}">
      ${p.hasOptions ? html`<fieldset class="options">
        <legend>${p.option_name}</legend>
        <div class="options__list">
        ${p.variants.map((v) => html`<label class="opt${v.stock <= 0 ? ' opt--out' : ''}">
          <input type="radio" name="variant" value="${v.id}"${v.stock <= 0 ? raw(' disabled') : ''}${firstAvailable && v.id === firstAvailable.id && p.variants.filter((x) => x.stock > 0).length === 1 ? raw(' checked') : ''} required>
          <span class="opt__label">${v.label}</span>
          <span class="opt__stock">${v.stock > 0 ? `${v.stock} left` : 'Sold out'}</span>
        </label>`)}
        </div>
      </fieldset>` : html`<input type="hidden" name="variant" value="${p.variants[0].id}">`}
      <div class="buy__row">
        <label class="qty"><span>Quantity</span>
          <span class="stepper"><button type="button" data-step="-1" aria-label="One fewer">−</button><input type="number" name="qty" value="1" min="1" max="${p.hasOptions ? p.totalStock : p.variants[0].stock}" inputmode="numeric" data-qty><button type="button" data-step="1" aria-label="One more">+</button></span>
        </label>
        <button class="btn btn--red btn--big buy__btn" type="submit">${p.hasOptions ? 'Add to basket' : 'Add to basket'} ${icon.basket}</button>
      </div>
      <p class="buy__hint" data-buy-hint>${p.hasOptions ? `Choose a ${p.option_name.toLowerCase()}.` : ''}</p>
    </form>`;
  }

  const body = html`
<nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a> / <a href="${archived ? '/archive' : '/shop'}">${archived ? 'Archive' : 'Shop'}</a>${p.category ? html` / <span>${p.category}</span>` : ''}</nav>
<article class="product">
  ${gallery}
  <div class="product__info panel">
    ${p.limited_note ? html`<p class="badge badge--inline">${p.limited_note}</p>` : ''}
    <h1 class="product__name">${p.name}</h1>
    <p class="product__price" data-price>${priceLabel(p)}</p>
    <p class="product__stock" data-stock>${archived ? 'No longer available' : p.hasOptions && !p.soldOut ? `${p.totalStock} in stock across ${p.option_name.toLowerCase()}s` : stockText(p.totalStock)}</p>
    ${buy}
    <div class="product__desc">${paragraphs(p.description)}</div>
    ${!archived ? html`<div class="product__delivery">
      <h2>Delivery</h2>
      <p>Posted with Royal Mail${postageFrom != null ? html` from <strong>${formatGBP(postageFrom)}</strong> (UK)` : ''}. Sent as a ${formatLabel(p.package_format).toLowerCase()}.${intl ? (abroad ? ' Can be posted worldwide.' : quote ? html` Posting outside the UK: email <a href="mailto:${getSetting('contact_email', '')}">${getSetting('contact_email', '')}</a> for a quote.` : ' UK delivery only.') : ''} <a href="/delivery">Delivery info</a> · <a href="/returns">Returns</a></p>
    </div>` : ''}
  </div>
</article>
${related.length ? html`<section class="section"><div class="strip strip--black"><div class="strip__text">${raw(lettering('More unnecessary objects', { tag: 'h2', fit: true }))}</div><span class="hazard" aria-hidden="true"></span></div>${grid(ctx, related)}</section>` : ''}`;
  return layout(ctx, { title: p.name, body, page: 'product', description: String(p.description || '').replace(/DEMO PRODUCT — replace or delete\.\s*/, '').slice(0, 160), ogImage: p.cover ? imageUrl(p.cover.file) : '' });
}

function textPage(ctx, { title, text, page, extra = '' }) {
  const body = html`${pageHead(title)}<div class="prose panel">${paragraphs(text)}${extra}</div>`;
  return layout(ctx, { title, body, page });
}

function basket(ctx, { d, postageFrom }) {
  const body = html`
${pageHead('Basket')}
${d.lines.length ? html`
<div class="basket">
  <div class="basket__lines panel">
    ${d.lines.map((l) => html`<div class="line${l.problem ? ' line--problem' : ''}">
      <a class="line__img" href="/product/${l.product.slug}">${l.product.cover ? html`<img src="${imageUrl(l.product.cover.thumb)}" alt="" width="120" height="120" loading="lazy">` : ''}</a>
      <div class="line__info">
        <a class="line__name" href="/product/${l.product.slug}">${l.product.name}</a>
        ${l.optionLabel ? html`<span class="line__opt">${l.optionLabel}</span>` : ''}
        <span class="line__unit">${formatGBP(l.unit)} each · ${l.available} in stock</span>
        ${l.problem ? html`<span class="line__problem">${l.problem}</span>` : ''}
      </div>
      <form class="line__qty" action="/basket/update" method="post" novalidate>
        <input type="hidden" name="_csrf" value="${ctx.csrf}">
        <input type="hidden" name="variant" value="${l.variantId}">
        <button type="submit" class="sr-only" tabindex="-1">Update quantity</button>
        <span class="stepper">
          <button type="submit" name="set" value="${l.qty - 1}" aria-label="One fewer">−</button>
          <input type="number" name="qty" value="${l.qty}" min="0" inputmode="numeric" aria-label="Quantity" data-qty-autosubmit>
          <button type="submit" name="set" value="${l.qty + 1}" aria-label="One more"${l.qty >= l.available ? raw(' disabled title="That\'s all the stock"') : ''}>+</button>
        </span>
        <button class="linkish" type="submit" name="set" value="0">Remove</button>
      </form>
      <span class="line__total">${formatGBP(l.total)}</span>
    </div>`)}
  </div>
  <aside class="basket__summary panel">
    <dl class="sums">
      <div><dt>Subtotal</dt><dd>${formatGBP(d.subtotal)}</dd></div>
      <div><dt>Postage</dt><dd>${postageFrom != null ? `from ${formatGBP(postageFrom)}` : 'Worked out at checkout'}</dd></div>
    </dl>
    ${d.hasProblems
      ? html`<form action="/basket/fix" method="post"><input type="hidden" name="_csrf" value="${ctx.csrf}"><p class="line__problem">Some items have changed since you added them.</p><button class="btn btn--red btn--block" type="submit">Update my basket</button></form>`
      : html`<a class="btn btn--red btn--big btn--block" href="/checkout">Checkout ${icon.arrow}</a>`}
    <p class="small">Guest checkout — no account needed.</p>
    <a class="linkish" href="/shop">← Keep shopping</a>
  </aside>
</div>` : html`<div class="panel empty-basket"><p>Your basket is empty.</p><a class="btn btn--red" href="/shop">Shop the latest ${icon.arrow}</a></div>`}`;
  return layout(ctx, { title: 'Basket', body, page: 'basket' });
}

const COUNTRIES = [
  ['GB', 'United Kingdom'], ['IE', 'Ireland'], ['FR', 'France'], ['DE', 'Germany'], ['NL', 'Netherlands'], ['BE', 'Belgium'],
  ['ES', 'Spain'], ['PT', 'Portugal'], ['IT', 'Italy'], ['DK', 'Denmark'], ['SE', 'Sweden'], ['NO', 'Norway'], ['FI', 'Finland'],
  ['AT', 'Austria'], ['CH', 'Switzerland'], ['PL', 'Poland'], ['CZ', 'Czechia'], ['US', 'United States'], ['CA', 'Canada'],
  ['AU', 'Australia'], ['NZ', 'New Zealand'], ['JP', 'Japan'],
];
const countryName = (c) => (COUNTRIES.find((x) => x[0] === c) || [c, c])[1];

function checkout(ctx, { d, options, intl, ukOnly = [], values, errors }) {
  const v = (k) => values[k] || '';
  const err = (k) => (errors[k] ? html`<span class="field__err" id="err-${k}">${errors[k]}</span>` : '');
  const field = (k, label, attrs = '', hint = '') => html`<label class="field${errors[k] ? ' field--err' : ''}"><span class="field__label">${label}</span>
    <input name="${k}" value="${v(k)}" ${raw(attrs)}${errors[k] ? raw(` aria-invalid="true" aria-describedby="err-${k}"`) : ''}>${hint ? html`<span class="field__hint">${hint}</span>` : ''}${err(k)}</label>`;
  const selected = Number(values.shipping) || (options.find((o) => o.zone === (v('country') && v('country') !== 'GB' ? 'INTL' : 'UK')) || {}).id;
  const payNote = config.modes.payments === 'simulated'
    ? html`<p class="pay-note pay-note--sim"><strong>Demo shop:</strong> the next page is a payment simulator. It doesn't ask for card details and no money is taken.</p>`
    : html`<p class="pay-note">You'll pay on Stripe's secure page by card, Apple Pay or Google Pay. Your card details never touch this site.</p>`;
  const body = html`
${pageHead('Checkout')}
${errors._form ? html`<div class="flash flash--error" role="alert">${errors._form}</div>` : ''}
<form class="checkout" action="/checkout" method="post" novalidate data-checkout>
  <input type="hidden" name="_csrf" value="${ctx.csrf}">
  <div class="checkout__form panel">
    <h2 class="formhead">1. Your details</h2>
    ${field('email', 'Email', 'type="email" autocomplete="email" required', 'For your order confirmation and tracking.')}
    ${field('phone', 'Phone (optional)', 'type="tel" autocomplete="tel"', 'Only used by Royal Mail if there\'s a delivery problem.')}
    <h2 class="formhead">2. Delivery address</h2>
    ${field('name', 'Full name', 'autocomplete="name" required')}
    ${field('address1', 'Address line 1', 'autocomplete="address-line1" required')}
    ${field('address2', 'Address line 2 (optional)', 'autocomplete="address-line2"')}
    <div class="field-row">
      ${field('city', 'Town or city', 'autocomplete="address-level2" required')}
      ${field('county', 'County (optional)', 'autocomplete="address-level1"')}
    </div>
    <div class="field-row">
      ${field('postcode', 'Postcode', 'autocomplete="postal-code" required')}
      ${intl ? html`<label class="field"><span class="field__label">Country</span>
        <select name="country" autocomplete="country" data-country>${COUNTRIES.map(([c, n]) => html`<option value="${c}"${(v('country') || 'GB') === c ? raw(' selected') : ''}>${n}</option>`)}</select></label>`
    : html`<label class="field"><span class="field__label">Country</span><input value="United Kingdom" disabled><input type="hidden" name="country" value="GB"><span class="field__hint">${ukOnly.length ? `We can't post ${ukOnly.join(', ')} outside the UK through the website. Remove ${ukOnly.length > 1 ? 'them' : 'it'} to post abroad, or email ${getSetting('contact_email', '')} for a postage quote.` : 'We post within the UK.'}</span></label>`}
    </div>
    <h2 class="formhead">3. Postage</h2>
    <fieldset class="ship${errors.shipping ? ' field--err' : ''}">
      <legend class="sr-only">Postage</legend>
      ${options.map((o) => html`<label class="ship__opt" data-zone="${o.zone}">
        <input type="radio" name="shipping" value="${o.id}"${o.id === selected ? raw(' checked') : ''} required>
        <span class="ship__name">${o.name}<small>${o.description}</small></span>
        <span class="ship__price">${o.price ? formatGBP(o.price) : 'Free'}</span>
      </label>`)}
      <p class="ship__none" data-ship-none hidden>We can't post this order to that country through the website. Email ${getSetting('contact_email', '')} and we'll quote you postage.</p>
      ${err('shipping')}
    </fieldset>
    <label class="field"><span class="field__label">Note for us (optional)</span><textarea name="note" rows="2" maxlength="400">${v('note')}</textarea></label>
    ${payNote}
    <button class="btn btn--red btn--big btn--block" type="submit">Continue to payment ${icon.arrow}</button>
    <p class="small">By placing an order you agree to our <a href="/terms">terms</a>. See <a href="/delivery">delivery</a> and <a href="/returns">returns</a>.</p>
  </div>
  <aside class="checkout__summary panel">
    <h2 class="formhead">Your order</h2>
    <ul class="mini-lines">${d.lines.map((l) => html`<li><span>${l.qty} × ${l.product.name}${l.optionLabel ? html`<small>${l.optionLabel}</small>` : ''}</span><span>${formatGBP(l.total)}</span></li>`)}</ul>
    <dl class="sums">
      <div><dt>Subtotal</dt><dd>${formatGBP(d.subtotal)}</dd></div>
      <div><dt>Postage</dt><dd data-ship-total>${(() => { const o = options.find((x) => x.id === selected); return o ? (o.price ? formatGBP(o.price) : 'Free') : '—'; })()}</dd></div>
      <div class="sums__total"><dt>Total</dt><dd data-grand-total data-subtotal="${d.subtotal}">${(() => { const o = options.find((x) => x.id === selected); return formatGBP(d.subtotal + (o ? o.price : 0)); })()}</dd></div>
    </dl>
    <a class="linkish" href="/basket">← Edit basket</a>
  </aside>
</form>`;
  return layout(ctx, { title: 'Checkout', body, page: 'checkout' });
}

function orderSummary(o) {
  return html`<ul class="mini-lines">${o.items.map((it) => html`<li><span>${it.qty} × ${it.name}${it.option_label ? html`<small>${it.option_label}</small>` : ''}</span><span>${formatGBP(it.unit_pence * it.qty)}</span></li>`)}</ul>
  <dl class="sums">
    <div><dt>Subtotal</dt><dd>${formatGBP(o.subtotal_pence)}</dd></div>
    <div><dt>Postage (${o.shipping_name})</dt><dd>${o.shipping_pence ? formatGBP(o.shipping_pence) : 'Free'}</dd></div>
    <div class="sums__total"><dt>Total</dt><dd>${formatGBP(o.total_pence)}</dd></div>
    ${o.refunded_pence ? html`<div><dt>Refunded</dt><dd>−${formatGBP(o.refunded_pence)}</dd></div>` : ''}
  </dl>`;
}

function simulatedPayment(ctx, { o, sessionId }) {
  const body = html`
<div class="sim panel">
  <p class="sim__flag">Payment simulator — not a real checkout</p>
  <h1 class="sim__title">Pretend to pay ${formatGBP(o.total_pence)}</h1>
  <p>Stripe isn't connected yet, so this page stands in for the card payment page. It doesn't ask for card details and <strong>no money is taken</strong>. Use it to test what happens after a customer pays or gives up.</p>
  <p>Order <strong>${o.number}</strong> · stock is held for this order until ${dateUK(o.reserved_until)}.</p>
  ${orderSummary(o)}
  <div class="sim__actions">
    <form action="/checkout/simulated/${sessionId}" method="post"><input type="hidden" name="_csrf" value="${ctx.csrf}"><input type="hidden" name="outcome" value="paid"><button class="btn btn--red btn--big" type="submit">Simulate a successful payment</button></form>
    <form action="/checkout/simulated/${sessionId}" method="post"><input type="hidden" name="_csrf" value="${ctx.csrf}"><input type="hidden" name="outcome" value="cancel"><button class="btn btn--outline btn--big" type="submit">Simulate giving up</button></form>
  </div>
</div>`;
  return layout(ctx, { title: 'Payment simulator', body, page: 'sim' });
}

function orderStatusLabel(o) {
  if (o.payment_status === 'awaiting_payment') return 'Waiting for payment';
  if (o.payment_status === 'cancelled' || o.payment_status === 'expired') return 'Not completed';
  if (o.payment_status === 'refunded') return 'Refunded';
  if (o.fulfilment_status === 'dispatched') return 'Posted';
  return 'Paid — being packed';
}

function orderPage(ctx, { o, justPaid, pending }) {
  const { trackingUrl } = require('../email');
  const body = html`
${justPaid ? pageHead('Thank you') : pageHead('Your order')}
<div class="order-done">
  <div class="panel">
    ${pending ? html`<div class="flash flash--info">We're waiting for the payment to be confirmed. This page will update — or check your email in a minute.</div>` : ''}
    <p class="order-no">Order <strong>${o.number}</strong></p>
    <p class="order-status">Status: <strong>${orderStatusLabel(o)}</strong></p>
    ${justPaid ? html`<p>We've sent a confirmation to <strong>${o.email}</strong>. You'll get another email with Royal Mail tracking when it's posted.</p>` : ''}
    ${o.fulfilment_status === 'dispatched' ? html`<p>Posted ${dateUK(o.dispatched_at, false)}${o.tracking_number ? html` · tracking <a href="${trackingUrl(o.tracking_number)}" rel="noopener">${o.tracking_number}</a>` : ''}</p>` : ''}
    ${orderSummary(o)}
    <h2 class="formhead">Posting to</h2>
    <p>${[o.name, o.address1, o.address2, o.city, o.county, o.postcode, o.country !== 'GB' ? countryName(o.country) : ''].filter(Boolean).map((x, i) => html`${i ? raw('<br>') : ''}${x}`)}</p>
  </div>
  <a class="btn btn--red" href="/shop">Back to the shop ${icon.arrow}</a>
</div>
${pending ? raw('<meta http-equiv="refresh" content="4">') : ''}`;
  return layout(ctx, { title: `Order ${o.number}`, body, page: 'order' });
}

function notFound(ctx) {
  return layout(ctx, { title: 'Not found', page: 'notfound', body: html`${pageHead('Not found')}<div class="panel prose"><p>That page doesn't exist — or it's been moved to the archive.</p><p><a class="btn btn--red" href="/shop">Go to the shop</a></p></div>` });
}

function errorPage(ctx, message) {
  return layout(ctx, { title: 'Something went wrong', page: 'error', body: html`<div class="panel prose"><h1>Something went wrong</h1><p>${message || 'Please try again.'}</p></div>` });
}

module.exports = { layout, home, shop, search, archive, product, textPage, basket, checkout, simulatedPayment, orderPage, notFound, errorPage, productCard, COUNTRIES, countryName, priceLabel };
