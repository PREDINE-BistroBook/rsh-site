# Diablo Cafe & Restaurant: site + table ordering

A Locali & Ordinazioni build for **Diablo Cafe & Restaurant** (24 El-Rashidy St, Sheraton Al Matar, El Nozha, Cairo; est. 2002), built 2026-12-20 from the build playbook (`docs/playbooks/locali-ordinazioni-playbook.md` in the `claude` repo) and the Osteria La Galleria code.

Sources: the café's own menu PDF ("Diablo cafe menu 2025 updated", 42 pages, transcribed into `public/menu.json`: 240 dishes in 24 categories, EN + AR, EGP), their logo and links from linktr.ee/diablocafe, and the category photos from the photo pages of that menu PDF (`public/img/cat/`).

Status: **demo live since 2026-12-20 at https://diablo-cafe.hashesha.workers.dev** (Worker `diablo-cafe` and D1 `diablo-cafe` on our Cloudflare account; 10 demo tables; owner login `owner`, password handed over in the Claude session that deployed it, to be changed in *Team*). No domain yet: buy it, then add it to our Cloudflare account (playbook Step 3: the domain stays in our account). If the café doesn't sign, take the demo down: `npx wrangler delete diablo-cafe` (playbook: demos left live cost attention).

## What it does

| Page | For | What |
|---|---|---|
| `index.html` | everyone | Home: Delicious Menu hero, logo seal, book a table (WhatsApp), find us (Maps), category photo cards, visit/contact cards (reservations, complaints, Instagram, Facebook, Spotify) |
| `menu.html` | guests | The whole menu, Arabic (RTL) or English, category chips. **Opened from a table QR** (`/t/<table>/<key>`) it becomes the order screen: + / − on each dish, cart, note for the kitchen, "Send to the kitchen", live status of my orders (received → being prepared → ready → served), call the waiter, ask for the bill, see the running bill |
| `staff.html` | staff | Sign-in. **Orders** board: new / preparing / ready / served-not-paid, one tap to move an order, waiter and bill calls on top, sound alert, updates every 5 s. **Bills**: per table, service and VAT applied, "Paid: close the table". **Menu**: owner edits names, prices, hides, adds or deletes dishes; staff can only tick *sold out* (a sold-out dish can't be ordered at once). **QR codes**: one card per table in Diablo's colours plus a MENU card for the door, PNG or print. **Settings** (owner): ordering on/off, number of tables, service %, VAT %, hours, phones, address, links, today's and this month's numbers. **Team** (owner): logins with roles owner / staff / platform (us: numbers only) |

Payment is at the table or the counter: Stripe doesn't open accounts for Egyptian businesses (playbook Step 3). Our fee therefore has to be a flat monthly software fee or an invoiced % of the numbers in *Settings*: agree it in writing before launch.

## How it's built (the Zen / Osteria pattern)

- One Cloudflare Worker (`src/worker.js`) serves `public/` and the API; D1 (`schema.sql`) holds orders, staff logins and two JSON settings rows (`menu`, `site`).
- The menu is seeded from `public/menu.json` the first time it's read and edited from `staff.html` afterwards. Prices are always taken server-side (in piastres), never from the browser.
- Each table has a random key in its QR link, so nobody can send orders to a table without scanning its code. Raising the table count keeps the codes already printed; "rekey" one table if a code leaks.
- Auth from Zen/Osteria (`src/auth.js`): PBKDF2 passwords, signed HttpOnly cookie (14 h), sign-in throttle. The first owner is created from `ADMIN_BOOTSTRAP_USER` + `ADMIN_BOOTSTRAP_PASSWORD` only while there are no logins.
- Arabic first (RTL), English toggle, picked from the phone's language and remembered. Fonts: Cinzel (the logo), Great Vibes (the menu's script titles), Cairo (Arabic + Latin text).

## Run it locally

```
npx wrangler d1 execute diablo-cafe --local --file=schema.sql
npx wrangler dev --local --var SESSION_SECRET:dev-secret --var ADMIN_BOOTSTRAP_USER:owner --var ADMIN_BOOTSTRAP_PASSWORD:choose-one
```
Open http://localhost:8787/staff.html, sign in as owner, set the number of tables in Settings, then open a table's link from the QR tab on a phone.

Tested 2026-12-20 this way: owner sign-in and wrong password, tables and keys, QR redirect, menu with a valid and an invalid table key, order with a forged price (ignored) and with a wrong key (refused), guest status with a wrong token (refused), waiter call de-duplicated, staff API without sign-in (refused), status flow to served, bill with 12% service + 14% VAT (444.97 → 568.14), table closed as paid, stats; then the guest flow on an iPhone-sized browser in Arabic and the staff board, menu editor and QR tab on desktop, with no page errors.

## Deploy

The demo was deployed from a Claude session with `deploy/build.sh` (embeds `public/` in the Worker, because the session's proxy breaks the Workers Assets upload), then `wrangler deploy` in `deploy/out`. Secrets set with `wrangler secret put`: `SESSION_SECRET`, `ADMIN_BOOTSTRAP_USER`, `ADMIN_BOOTSTRAP_PASSWORD`.

### When the domain is bought

1. Copy `.github/workflows/deploy-osteria.yml` from the `claude` repo as `deploy-diablo.yml` and point it at `sites/diablo-cafe` (database `diablo-cafe`; secrets `CLOUDFLARE_API_TOKEN`, `ADMIN_BOOTSTRAP_PASSWORD`; it generates `SESSION_SECRET`).
2. Add the domain as a zone in our Cloudflare account, uncomment `routes` in `wrangler.toml`, set `SITE_URL` to it (the QR codes use it: **print the QR cards only after this**).
3. Sign in, change the owner password, create staff logins, set tables, service %, VAT %, hours.
4. Guardiano on `/api/health`; a row in Notion "Siti".

## To confirm with Diablo before going live

- **Opening hours** (not on the Linktree or the menu): left empty, the site hides them.
- **Service charge and VAT**: are menu prices final, or are 12% service / 14% VAT added? Both are 0 until set in Settings.
- **Number of tables** and how they're numbered.
- **Who gets which login** (cashier, bar, kitchen screen).
- **Menu wording.** English typos fixed for the site: Engilsh → English, Cesar → Caesar, Big Tastey → Big Tasty, Apolo → Apollo, Quattro Formag → Quattro Formaggi, Ice Paint Butter → Ice Peanut Butter, Waffel → Waffle. Kept as printed, worth asking: "Brown's Pina Butter", "Dulce Delicie Latte", "Hot Cedre Red", "Dubai habaa", "Dotex Water", the "Riot"/"Richard" sauces in the Chicken Diablo and Grilled fillet descriptions (the Arabic says Roquefort), "blue currant" in Blue Hawaii (Arabic: blue curaçao). Arabic kept as printed (e.g. فسدق for pistachio). Odd-looking prices checked on zoom and printed that way: Chef Salad 198.99, Tuna salad 210.99, Chicken Fire 190.99, Marshmallow Mocha 98.99, Watermelon 98.99, Guava Mint 97.99.
- **Real photos** of their dishes and the place, when they have them (the category cards use the photos from their menu PDF for now).
