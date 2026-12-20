-- Qasr El-Mostafa: D1 schema. Applied on every deploy (idempotent):
--   npx wrangler d1 execute qasr-elmostafa --remote --file=schema.sql

-- One row per thing a guest sends: an online order (delivery / pickup), a table order from the QR,
-- or a call for the waiter / the bill from a table (no items).
CREATE TABLE IF NOT EXISTS orders (
  id            TEXT PRIMARY KEY,
  token         TEXT NOT NULL,              -- lets the guest's phone follow its own order
  channel       TEXT NOT NULL DEFAULT 'table', -- delivery | pickup | table
  table_no      TEXT,                       -- table orders only
  kind          TEXT DEFAULT 'order',       -- order | waiter | bill
  items         TEXT NOT NULL DEFAULT '[]', -- JSON: [{ id, size, en, ar, size_en, size_ar, qty, unit, line }], piastres, priced server-side
  subtotal      INTEGER NOT NULL DEFAULT 0, -- piastres (EGP × 100)
  delivery_fee  INTEGER NOT NULL DEFAULT 0,
  total         INTEGER NOT NULL DEFAULT 0,
  customer_name TEXT,
  phone         TEXT,
  area          TEXT,
  address       TEXT,
  note          TEXT,
  lang          TEXT DEFAULT 'ar',
  status        TEXT DEFAULT 'new',         -- new | preparing | ready | out | served | cancelled
  paid          INTEGER DEFAULT 0,
  pay_method    TEXT DEFAULT 'cash',        -- cash (on delivery / at pickup / at the table); card methods come with the POS
  pos_ref       TEXT,                       -- the order's id in the POS, once it is connected
  day           TEXT NOT NULL,              -- YYYY-MM-DD, Africa/Cairo
  created_at    TEXT DEFAULT (datetime('now')),
  updated_at    TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS orders_day ON orders(day, status);
CREATE INDEX IF NOT EXISTS orders_table ON orders(table_no, paid);
CREATE INDEX IF NOT EXISTS orders_phone ON orders(phone);

CREATE TABLE IF NOT EXISTS admins (
  id         TEXT PRIMARY KEY,
  username   TEXT UNIQUE NOT NULL,
  name       TEXT,
  role       TEXT DEFAULT 'staff',       -- owner | staff | platform (us: numbers only)
  pass_hash  TEXT NOT NULL,
  salt       TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  last_login TEXT
);

-- One JSON row each: "menu" (seeded from public/menu.json the first time it is read, then edited in staff.html)
-- and "site" (contacts, hours, online-ordering switch, delivery areas and fees, the tables and their QR keys).
CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
