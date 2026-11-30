# Rat Factory shop

A complete online shop for Rat Factory: storefront, admin (works as an app on
your phone), Stripe card payments, order emails and Royal Mail Click & Drop.
It's one small Node.js program with **no third-party packages** and a single
SQLite database file, so there's very little to keep updated.

## What's included

**Storefront**: home page laid out like the mockup; Shop with categories and sorting;
product pages with several photos, descriptions and options such as size (each with its
own stock); Archive for past and sold-out pieces; About; search; basket; guest checkout;
delivery, returns, privacy and terms pages. Every product card shows photo, name, price in £,
the actual quantity in stock, and *Add to basket* or *Select options*.

**Stock**: the basket can never hold more than is in stock. Stock is held the moment a
customer goes to pay, so two people can't buy the same one-off. Abandoned payments give the
stock back automatically after 35 minutes, or straight away when the customer clicks back.

**Admin** (`/admin`, add it to your phone's home screen): add and edit products, photos (shrunk
on the phone before upload), prices, options and stock; quick +/− stock buttons; move
sold-out products to the Archive in one tap; orders with customer and delivery details;
refunds (full or part, optional restock); customers list; home page editor with live
lettering preview and featured-product picker; page and policy text; postage prices;
email log; settings and connection status.

**Royal Mail**: paid orders go into Click & Drop automatically. You buy postage and print the
label in Click & Drop; the shop collects the tracking number. Then you confirm dispatch
(single or in bulk) and the customer gets their tracking email. A label on its own never
counts as dispatched.

**Lettering**: big headings are drawn from outlines traced directly from the supplied
alphabet reference sheet (`public/assets/lettering.svg`, made by
`tools/extract_lettering.py`). Screen readers and search engines get the real text.
The logo images are cut from the supplied logo sheet with the red background removed; the
lettering itself is untouched.

## Run it on a computer

Needs Node.js 22.13 or newer.

```
npm start            # http://localhost:3000, admin at /admin
npm test             # 22 automated tests
```

With no keys set it runs as a **demo**: payments, emails and Royal Mail are simulated
and clearly labelled as such everywhere. Demo login: `admin@example.com` /
`ratfactory-demo` (only created when `NODE_ENV` isn't `production`).

## Settings

All settings are environment variables — see `.env.example`. Leave any group blank
and that part stays simulated.

| Part | Variables | Where to get them |
|---|---|---|
| Admin login | `ADMIN_EMAIL`, `ADMIN_PASSWORD` | You choose |
| Data | `DATA_DIR` | A persistent volume, e.g. `/data` |
| Stripe | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | Stripe dashboard → Developers |
| Email | `RESEND_API_KEY`, `EMAIL_FROM` | resend.com, after verifying your domain |
| Royal Mail | `CLICKDROP_API_KEY` (`CLICKDROP_OBA=true` if you have an OBA) | Click & Drop → Settings → Integrations → Click & Drop API |

Stripe webhook: endpoint `https://YOUR-SHOP/webhooks/stripe`, events
`checkout.session.completed`, `checkout.session.async_payment_succeeded`,
`checkout.session.expired`, `charge.refunded`.

In Click & Drop, untick **“Mark order as despatched when label is generated”** so
a printed label is never treated as dispatched.

## Deploying (Railway)

1. Put this folder in a GitHub repository.
2. Railway → New project → Deploy from GitHub repo. It uses the `Dockerfile`.
3. Add a **Volume** to the service, mounted at `/data`.
4. Variables: `NODE_ENV=production`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `DATA_DIR=/data`.
5. Generate a domain (Networking). Later, add your own domain there and set `BASE_URL`.

**Backups:** everything (orders, products, photos) is in the `/data` volume. Use your host's
volume backups if your plan offers them, or download `shop.db` and `uploads/` from time to time.

## Files

```
server.js                 start-up
src/app.js                request handling, security, background jobs
src/routes-shop.js        storefront, basket, checkout, Stripe webhook
src/routes-admin.js       admin
src/views/                page templates (shop.js, admin.js)
src/catalog.js cart.js orders.js shipping.js     shop rules
src/payments.js           Stripe + payment simulator
src/email.js              email templates + Resend
src/clickdrop.js          Click & Drop API client + simulator
src/fulfilment.js         send → label → dispatch workflow
src/lettering.js          sets headings in the traced lettering
public/assets/            CSS, JS, fonts, logo, lettering, textures
seed/demo-images/         placeholder photos for the demo products
tools/                    lettering tracer, image generators, mock services, browser check
test/                     automated tests
```

Fonts: headings use the traced lettering; buttons, prices and navigation use Anton
(SIL Open Font License, `public/assets/fonts/Anton-OFL.txt`); body text uses the
device's own system font.
