-- Diablo Cafe — D1 schema. Applied on every deploy (idempotent):
--   npx wrangler d1 execute diablo-cafe --remote --file=schema.sql

-- One row per thing a table sends: an order (items), or a call for the waiter / the bill (no items).
CREATE TABLE IF NOT EXISTS orders (
  id         TEXT PRIMARY KEY,
  token      TEXT NOT NULL,              -- lets the guest's phone follow its own order
  table_no   TEXT NOT NULL,
  kind       TEXT DEFAULT 'order',       -- order | waiter | bill
  items      TEXT NOT NULL DEFAULT '[]', -- JSON: [{ id, en, ar, qty, unit, line, note }], prices in piastres, taken server-side
  subtotal   INTEGER NOT NULL DEFAULT 0, -- piastres (EGP × 100)
  note       TEXT,
  lang       TEXT DEFAULT 'ar',
  status     TEXT DEFAULT 'new',         -- new | preparing | ready | served | cancelled   (waiter/bill: new | served)
  paid       INTEGER DEFAULT 0,
  day        TEXT NOT NULL,              -- YYYY-MM-DD, Africa/Cairo
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS orders_day ON orders(day, status);
CREATE INDEX IF NOT EXISTS orders_table ON orders(table_no, paid);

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
-- and "site" (contacts, hours, ordering switch, the tables and their QR keys).
CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
