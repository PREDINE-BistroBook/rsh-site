# Qasr El-Mostafa (قصر المصطفى): site + online ordering

A Locali & Ordinazioni build for **Qasr El-Mostafa**, a grill / tagine / pizza / crepe / feteer restaurant in Cairo, built 2026-12-20 from the build playbook (`docs/playbooks/locali-ordinazioni-playbook.md` in the `claude` repo), forked from `sites/diablo-cafe`. What's new here is **online ordering** (delivery or pickup, from anywhere) next to the table QR ordering.

Sources: 10 photos of the restaurant's printed menu, transcribed into `public/menu.json` (262 dishes in 25 sections, Arabic as printed + English translations, EGP; pizza, savoury feteer, grills and butcher items with sizes). The palace emblem (`public/img/logo.svg`) is ours, drawn in the colours of their menu until we get their logo file. **No photos yet**: the restaurant will send them later (see "Adding photos").

Status: **demo live since 2026-12-20 at https://qasr-elmostafa.hashesha.workers.dev** (Worker `qasr-elmostafa` and D1 `qasr-elmostafa` on our Cloudflare account; 10 demo tables; online orders on, no delivery fee or areas yet; owner login `owner`, password handed over in the Claude session that deployed it, to be changed in *Team*). No domain yet. If they don't sign, take it down: `npx wrangler delete qasr-elmostafa`.

## What it does

| Page | For | What |
|---|---|---|
| `index.html` | everyone | Home: hero with the name and emblem, "Order online", how ordering works (3 steps), house favourites (the 3 dishes on page 1 of their menu), all menu sections, contact (shown only once filled in Settings) |
| `menu.html` | guests | The whole menu, Arabic (RTL) or English. **Online**: + on a dish, or a size button (وسط / لارج, ربع / تلت / نص / كيلو); cart; checkout with **delivery or pickup**, name, Egyptian mobile (Arabic digits and +20 accepted), area (from the owner's list with its fee, or free text with a flat fee), address, notes; minimum order for delivery; **cash on delivery / at pickup**; then live tracking: received → preparing → on the way / ready → delivered / collected. Details are saved on the guest's phone for next time. **From a table QR** (`/t/<table>/<key>`): the same menu becomes table ordering, with waiter / bill calls and the running bill |
| `staff.html` | staff | Sign-in. **Orders** board for all channels: new / preparing / ready-or-on-the-way / tables served-not-paid; delivery and pickup tickets show name, tap-to-call phone, area, address, total in cash incl. delivery; next step per channel ("Out for delivery", "Ready for pickup", "Delivered & paid"); 🖨 prints an 80 mm ticket; sound alert; updates every 5 s. **Today**: every order of the day with counts per channel. **Table bills**. **Menu**: owner edits names, prices (one per size), hides dishes or whole sections, adds or deletes dishes; staff only tick *sold out*. **QR codes**: an "order online" card for the door, flyers and delivery bags, plus one card per table. **Settings** (owner): online orders on/off, delivery on/off, pickup on/off, delivery fee, minimum order, delivery time, **delivery areas with their fees**, table QR on/off, number of tables, service % and VAT % (table bill), phone, WhatsApp, address, hours, links; today's and this month's numbers. **Team** (owner) |

## Payment and the POS (later)

Today every order is **cash**: on delivery, at pickup, or at the table. Stripe doesn't serve Egyptian businesses (playbook Step 3). The card payment comes with the restaurant's POS. The seam for it is already in the Worker:

- **New orders → POS.** Set the secrets `POS_WEBHOOK_URL` and `POS_WEBHOOK_SECRET`; every new order (online and table) is then POSTed to the URL as `{ "event": "order.created", "order": {…} }`, with the header `x-qasr-signature` = hex HMAC-SHA256 of the body with the secret. Prices in piastres (EGP × 100). Tested with a mock receiver: signature valid, no guest token in the payload.
- **POS → us.** `POST /api/pos/orders/<id>` with `Authorization: Bearer <POS_WEBHOOK_SECRET>` and any of `{ "paid": true, "pay_method": "card", "pos_ref": "…", "status": "preparing|ready|out|served|cancelled" }`.
- Columns `pay_method` and `pos_ref` are already in `orders`. Which POS they use (Foodics, Odoo, a local one…) decides the adapter: most can take a webhook or have an order API; a card payment link (Paymob / Fawry / Kashier, which do serve Egypt) can be added to the checkout once chosen.

## How it's built

Same pattern as Diablo / Osteria: one Worker (`src/worker.js`) serves `public/` and the API; D1 (`schema.sql`) holds orders, logins and two JSON settings rows (`menu`, `site`). Prices are always computed server-side from the live menu (a size must exist for that dish). Online orders: name 2+ characters, Egyptian mobile, address 6+ characters for delivery, area from the list when there is one, minimum order, 6 orders per 10 minutes per IP. Table orders need the table's QR key. Auth from Zen/Osteria (`src/auth.js`). Fonts: El Messiri (Arabic titles), Marcellus (English titles), Cairo (text).

## Run it locally

```
npx wrangler d1 execute qasr-elmostafa --local --file=schema.sql
npx wrangler dev --local --var SESSION_SECRET:dev-secret --var ADMIN_BOOTSTRAP_USER:owner --var ADMIN_BOOTSTRAP_PASSWORD:choose-one
```

Tested 2026-12-20 this way (41 API checks): owner sign-in and wrong password; settings with 2 delivery areas, fee 25, minimum 100, 5 tables; delivery order with a forged price (ignored: 2 large margherita + molokhia + Heliopolis fee = 375 EGP), Arabic-digit phone normalised; tracking with a wrong token (refused); wrong phone, unknown area, short address, unknown size, missing size, below the minimum, empty basket (all refused); pickup below the minimum (accepted); status flow to "out" seen by the guest, delivered & paid off the board; sold-out dish refused; stale menu save refused; online orders off and pickup off (refused); QR redirect, table key good/bad, table order, waiter call de-duplicated, table bill and close; stats per channel; POS webhook signed, POS callback with and without the secret; rate limit. Then in a browser: the guest flow on a phone in Arabic (sizes, cart, checkout errors, delivery order, live status changing to "في الطريق"), a pickup order in English with the saved details, the staff board, Today, menu editor, QR cards, settings, and the English home on desktop, with no page errors.

## Deploy

The demo was deployed from a Claude session with `deploy/build.sh` (embeds `public/` in the Worker, because the session's proxy breaks the Workers Assets upload), then `wrangler deploy` in `deploy/out`. Secrets: `SESSION_SECRET`, `ADMIN_BOOTSTRAP_USER`, `ADMIN_BOOTSTRAP_PASSWORD` (and later `POS_WEBHOOK_URL`, `POS_WEBHOOK_SECRET`). When the domain is bought: add it as a zone in our Cloudflare account, uncomment `routes` in `wrangler.toml`, set `SITE_URL` (the QR codes use it: print the cards after this), then Guardiano on `/api/health` and a row in Notion "Siti".

## Adding photos

Any dish can get a photo: add `"img": "img/dish/<name>.webp"` to it in `public/menu.json` (or in the live menu), and put the file in `public/img/dish/`. The menu then shows a thumbnail, and the house-favourite cards on the home page show it in place of the pattern. Square or 4:3, about 800 px, WebP.

## To confirm with the restaurant before going live

- **Address, phone / hotline, WhatsApp, opening hours, Instagram / Facebook, Maps link**: not on the menu photos. Left empty: the site hides what's empty (Settings → Contact).
- **Delivery**: which areas, the fee for each, minimum order, usual time. Until set: delivery is free, no minimum.
- **Their logo file** (the emblem on the site is a stand-in) and **photos**.
- **Which POS** they use, for the card payments.
- **Prices we couldn't read for sure** (glare / blur in the photos):
  - طاجن مكرونة بالسجق: **price unreadable, 100 is a placeholder** (between 90 and 125 on the menu).
  - بيتزا سالمي لارج: read 205 (lower than its neighbours, could be 235 / 265).
  - وجبة التوفير 7 (ربع فرخة مع حواوشي وملوخية): read 230, could be 280.
  - برجر اتشيكن رانش: read 135, could be 185.
  - The last four tagines (ورق عنب باللحمة البلدي، بالكوارع، طاجن عكاوي، ورق عنب بالعكاوي): read 300 / 320 / 340 / 340.
  - منيو المصنعات: the photo is tilted; prices mapped row by row (only ½ and kilo are priced).
- **Names**: ريش ضاني (last grill row, mostly under glare), بيتزا فراخ (looks like غراخ), "فطيرة فراخ" whose description says meat, "فاهيتا يك مكس" (Big?), "صنيه السلطنه. عرض الاسبوع" (offer of the week, kept in the name). Fixed for the site: فااهيتا → فاهيتا, قصع كوارع → قطع كوارع, داووود → داوود, وسالطات → وسلطات, خض → خس.
- **Ramadan sections** (وجبات رمضان الصالة، صواني رمضان): shown now; the owner can hide a whole section from the Menu tab.
- **Grilled pigeon** is priced in the "kilo" column, which the menu's footnote says means the whole bird for chicken and pigeon: the button reads "كيلو".
