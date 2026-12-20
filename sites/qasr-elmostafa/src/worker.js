// Qasr El-Mostafa: one Worker serves the site (public/) and the whole API. D1 holds orders, staff and settings.
// Guests order online from menu.html (delivery or pickup, cash for now), or from a table QR (menu.html?t=&k=).
// Staff work every order on one board in staff.html. A POS can be plugged in later: see posPush() and /api/pos/.
import { randomId, signPayload, verifyPayload, getCookie, setCookie, clearCookie, hashPassword, verifyPassword } from "./auth.js";

const COOKIE = "qasr_s";
const TZ = "Africa/Cairo";
const json = (obj, status = 200, headers = {}) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers } });
const clean = (v, max) => String(v ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, max);
const body = async (req) => (await req.json().catch(() => null)) || {};
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const nowSql = () => new Date().toISOString().slice(0, 19).replace("T", " ");
// Egyptian mobile: accepts Arabic digits, spaces, +20 / 0020; returns 01xxxxxxxxx or "".
const phoneEG = (v) => {
  let d = String(v ?? "").replace(/[٠-٩]/g, (c) => "٠١٢٣٤٥٦٧٨٩".indexOf(c)).replace(/[۰-۹]/g, (c) => "۰۱۲۳۴۵۶۷۸۹".indexOf(c)).replace(/\D/g, "");
  if (d.startsWith("0020")) d = d.slice(4); else if (d.startsWith("20") && d.length === 12) d = d.slice(2);
  if (d.length === 10 && d.startsWith("1")) d = "0" + d;
  return /^01[0125]\d{8}$/.test(d) ? d : "";
};

// ---------- settings ----------
const DEFAULT_SITE = {
  name: "Qasr El-Mostafa",
  phone: "",            // hotline / phone for calls: to be confirmed with the restaurant
  whatsapp: "",         // WhatsApp number: to be confirmed
  address_en: "", address_ar: "",
  maps: "", instagram: "", facebook: "",
  hours_en: "", hours_ar: "",
  online: true,         // online orders (delivery / pickup) on or off: the owner's switch
  delivery: true,       // offer delivery
  pickup: true,         // offer pickup from the restaurant
  ordering: true,       // ordering from the table QR on or off
  delivery_fee: 0,      // EGP, used when no delivery areas are set
  min_order: 0,         // EGP, minimum food total for delivery
  eta_min: 0,           // usual minutes to delivery, shown to guests if set
  service_pct: 0,       // table bill only
  vat_pct: 0,           // table bill only, if prices exclude VAT
  areas: [],            // [{ ar, en, fee }]: delivery areas with their own fee (EGP); empty = any address, flat fee
  tables: [],           // [{ no: "1", key: "…" }]
};
const NUM_MAX = { delivery_fee: 1000, min_order: 10000, eta_min: 240, service_pct: 30, vat_pct: 30 };
async function getDoc(env, key) {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = ?").bind(key).first();
  return row ? JSON.parse(row.value) : null;
}
async function putDoc(env, key, obj) {
  await env.DB.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(key, JSON.stringify(obj)).run();
}
async function site(env) { return { ...DEFAULT_SITE, ...((await getDoc(env, "site")) || {}) }; }
// The live menu: copied from public/menu.json the first time anyone asks, edited from staff.html afterwards.
async function menu(env, req) {
  let m = await getDoc(env, "menu");
  if (!m) {
    const r = await env.ASSETS.fetch(new Request(new URL("/menu.json", req.url)));
    m = await r.json();
    m.ver = Date.now();
    await putDoc(env, "menu", m);
  }
  return m;
}
const publicMenu = (m) => ({ ver: m.ver, categories: m.categories.filter((c) => !c.hidden).map((c) => ({ ...c, items: c.items.filter((i) => !i.hidden) })) });
const publicSite = (s) => { const { tables, ...rest } = s; return { ...rest, table_count: tables.length }; };
const findTable = (s, no, key) => s.tables.find((t) => t.no === String(no) && t.key === String(key));

// ---------- staff session ----------
async function me(req, env) {
  const tok = getCookie(req, COOKIE);
  const p = tok && env.SESSION_SECRET ? await verifyPayload(env.SESSION_SECRET, tok) : null;
  if (!p?.aid) return null;
  return env.DB.prepare("SELECT id, username, name, role FROM admins WHERE id = ?").bind(p.aid).first();
}
const pub = (a) => ({ id: a.id, username: a.username, name: a.name, role: a.role });
const tries = new Map();   // per-isolate sign-in throttle: 8 tries / 10 min per username
const sends = new Map();   // per-isolate online-order throttle: 6 orders / 10 min per IP

function throttle(map, key, max) {
  const t = map.get(key) || { n: 0, at: Date.now() };
  if (Date.now() - t.at > 600000) { t.n = 0; t.at = Date.now(); }
  t.n++; map.set(key, t);
  return t.n > max;
}

async function login(req, env) {
  const b = await body(req);
  const user = clean(b.username, 40).toLowerCase(), pass = String(b.password || "");
  if (!user || !pass) return json({ error: "missing" }, 400);
  if (throttle(tries, user, 8)) return json({ error: "slow_down" }, 429);
  if (!env.SESSION_SECRET) return json({ error: "not_configured" }, 503);
  let a = await env.DB.prepare("SELECT * FROM admins WHERE username = ?").bind(user).first();
  if (!a) {
    // First owner: created from the bootstrap secrets, only while there are no staff accounts at all.
    const count = (await env.DB.prepare("SELECT COUNT(*) n FROM admins").first()).n;
    if (count === 0 && env.ADMIN_BOOTSTRAP_USER && user === env.ADMIN_BOOTSTRAP_USER.toLowerCase() && pass === env.ADMIN_BOOTSTRAP_PASSWORD) {
      const h = await hashPassword(pass);
      a = { id: randomId(), username: user, name: "Owner", role: "owner", pass_hash: h.hash, salt: h.salt };
      await env.DB.prepare("INSERT INTO admins (id, username, name, role, pass_hash, salt) VALUES (?, ?, ?, ?, ?, ?)").bind(a.id, a.username, a.name, a.role, a.pass_hash, a.salt).run();
    } else return json({ error: "wrong" }, 401);
  } else if (!(await verifyPassword(pass, a.pass_hash, a.salt))) return json({ error: "wrong" }, 401);
  tries.delete(user);
  await env.DB.prepare("UPDATE admins SET last_login = ? WHERE id = ?").bind(nowSql(), a.id).run();
  const tok = await signPayload(env.SESSION_SECRET, { aid: a.id, exp: Math.floor(Date.now() / 1000) + 14 * 3600 });
  return json({ admin: pub(a) }, 200, { "set-cookie": setCookie(COOKIE, tok, 14 * 3600) });
}

// ---------- orders ----------
const rowOut = (o) => ({ ...o, items: JSON.parse(o.items || "[]"), paid: !!o.paid });

// Price the basket from the live menu, never from the browser. Lines: [{ id, size, qty }].
function priceLines(m, lines) {
  const cats = m.categories.filter((c) => !c.hidden);
  const byId = new Map(cats.flatMap((c) => c.items.map((i) => [i.id, { i, c }])));
  const out = [];
  for (const l of (Array.isArray(lines) ? lines : []).slice(0, 60)) {
    const hit = byId.get(String(l.id));
    if (!hit || hit.i.hidden) return { error: "item", id: l.id };
    const { i, c } = hit;
    if (i.soldout) return { error: "soldout", id: i.id, en: i.en, ar: i.ar };
    let unit = i.price, size = null;
    if (i.prices) {
      size = (c.sizes || []).find((s) => s.id === String(l.size) && Number.isFinite(i.prices[s.id]));
      if (!size) return { error: "size", id: i.id };
      unit = i.prices[size.id];
    }
    if (!Number.isFinite(unit)) return { error: "item", id: i.id };
    const qty = Math.max(1, Math.min(20, parseInt(l.qty, 10) || 1));
    out.push({ id: i.id, size: size?.id || null, en: i.en, ar: i.ar, size_en: size?.en || null, size_ar: size?.ar || null, qty, unit, line: unit * qty });
  }
  if (!out.length) return { error: "empty" };
  return { items: out, subtotal: out.reduce((a, l) => a + l.line, 0) };
}

// When the restaurant's POS is connected: every new order is POSTed there, signed with POS_WEBHOOK_SECRET
// (header x-qasr-signature = hex HMAC-SHA256 of the body). The POS answers back on /api/pos/orders/:id.
async function posPush(env, order) {
  if (!env.POS_WEBHOOK_URL || !env.POS_WEBHOOK_SECRET) return;
  const payload = JSON.stringify({ event: "order.created", order });
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.POS_WEBHOOK_SECRET),{ name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = [...new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload)))].map((b) => b.toString(16).padStart(2, "0")).join("");
  try { await fetch(env.POS_WEBHOOK_URL, { method: "POST", headers: { "content-type": "application/json", "x-qasr-signature": sig }, body: payload }); }
  catch (e) { console.error("pos push", e); }
}

async function insertOrder(env, o) {
  await env.DB.prepare("INSERT INTO orders (id, token, channel, table_no, kind, items, subtotal, delivery_fee, total, customer_name, phone, area, address, note, lang, pay_method, day) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(o.id, o.token, o.channel, o.table_no, o.kind, JSON.stringify(o.items), o.subtotal, o.delivery_fee, o.total, o.customer_name, o.phone, o.area, o.address, o.note, o.lang, "cash", o.day).run();
}

// Online: delivery or pickup, from anywhere.
async function placeOnline(req, env, ctx, b) {
  const s = await site(env);
  const channel = b.channel === "pickup" ? "pickup" : "delivery";
  if (!s.online || !s[channel]) return json({ error: "closed" }, 409);
  if (throttle(sends, req.headers.get("cf-connecting-ip") || "local", 6)) return json({ error: "slow_down" }, 429);
  const name = clean(b.name, 60), phone = phoneEG(b.phone);
  if (name.length < 2) return json({ error: "name" }, 400);
  if (!phone) return json({ error: "phone" }, 400);
  let area = null, address = null, fee = 0;
  if (channel === "delivery") {
    address = clean(b.address, 300);
    if (address.length < 6) return json({ error: "address" }, 400);
    if (s.areas.length) {
      const a = s.areas[parseInt(b.area, 10)];
      if (!a) return json({ error: "area" }, 400);
      area = a.ar + (a.en ? " · " + a.en : ""); fee = Math.round((Number(a.fee) || 0) * 100);
    } else { area = clean(b.area, 80) || null; fee = Math.round((Number(s.delivery_fee) || 0) * 100); }
  }
  const m = await menu(env, req);
  const p = priceLines(m, b.items);
  if (p.error) return json(p, p.error === "soldout" ? 409 : 400);
  if (channel === "delivery" && p.subtotal < Math.round((Number(s.min_order) || 0) * 100)) return json({ error: "min_order", min: Math.round(s.min_order * 100) }, 400);
  const o = { id: randomId(8), token: randomId(10), channel, table_no: null, kind: "order", items: p.items, subtotal: p.subtotal, delivery_fee: fee, total: p.subtotal + fee,
    customer_name: name, phone, area, address, note: clean(b.note, 300), lang: b.lang === "en" ? "en" : "ar", day: today() };
  await insertOrder(env, o);
  const { token, ...forPos } = o;
  ctx?.waitUntil?.(posPush(env, forPos));
  return json({ id: o.id, token: o.token, total: o.total });
}

// Table: from the QR on the table (orders, and calls for the waiter or the bill).
async function placeTable(req, env, ctx, b) {
  const s = await site(env);
  const table = findTable(s, b.table, b.key);
  if (!table) return json({ error: "table" }, 403);
  const kind = ["order", "waiter", "bill"].includes(b.kind) ? b.kind : "order";
  if (kind === "order" && !s.ordering) return json({ error: "closed" }, 409);
  let p = { items: [], subtotal: 0 };
  if (kind === "order") {
    p = priceLines(await menu(env, req), b.items);
    if (p.error) return json(p, p.error === "soldout" ? 409 : 400);
  } else {
    // one open call per table and kind is enough
    const open = await env.DB.prepare("SELECT id, token FROM orders WHERE channel = 'table' AND table_no = ? AND kind = ? AND status = 'new'").bind(table.no, kind).first();
    if (open) return json({ id: open.id, token: open.token, again: true });
  }
  const o = { id: randomId(8), token: randomId(10), channel: "table", table_no: table.no, kind, items: p.items, subtotal: p.subtotal, delivery_fee: 0, total: p.subtotal,
    customer_name: null, phone: null, area: null, address: null, note: clean(b.note, 300), lang: b.lang === "en" ? "en" : "ar", day: today() };
  await insertOrder(env, o);
  if (kind === "order") { const { token, ...forPos } = o; ctx?.waitUntil?.(posPush(env, forPos)); }
  return json({ id: o.id, token: o.token });
}

// The table's running bill: every order sent from this table that isn't paid yet (today), plus service/VAT if set.
async function tableBill(env, s, no) {
  const rows = (await env.DB.prepare("SELECT * FROM orders WHERE channel = 'table' AND table_no = ? AND paid = 0 AND kind = 'order' AND status != 'cancelled' AND day = ? ORDER BY created_at").bind(no, today()).all()).results.map(rowOut);
  const subtotal = rows.reduce((a, o) => a + o.subtotal, 0);
  const service = Math.round(subtotal * (Number(s.service_pct) || 0) / 100);
  const vat = Math.round((subtotal + service) * (Number(s.vat_pct) || 0) / 100);
  return { table: no, orders: rows, subtotal, service, vat, total: subtotal + service + vat, service_pct: s.service_pct, vat_pct: s.vat_pct };
}

const STATUSES = ["new", "preparing", "ready", "out", "served", "cancelled"];

// ---------- router ----------
export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const p = url.pathname, M = req.method;
    if (!p.startsWith("/api/")) {
      // Short table links printed in the QR codes: /t/<table>/<key> → the menu in table mode.
      const t = p.match(/^\/t\/([\w-]{1,8})\/([\w]{6,40})$/);
      if (t) return Response.redirect(`${url.origin}/menu.html?t=${t[1]}&k=${t[2]}`, 302);
      return env.ASSETS.fetch(req);
    }
    try {
      // ----- public -----
      if (p === "/api/health") return json({ ok: true, db: !!(await env.DB.prepare("SELECT 1 x").first()) });
      if (p === "/api/menu" && M === "GET") {
        const [m, s] = await Promise.all([menu(env, req), site(env)]);
        const tbl = url.searchParams.get("t") ? !!findTable(s, url.searchParams.get("t"), url.searchParams.get("k")) : null;
        return json({ menu: publicMenu(m), site: publicSite(s), table_ok: tbl });
      }
      if (p === "/api/orders" && M === "POST") {
        const b = await body(req);
        return b.table ? placeTable(req, env, ctx, b) : placeOnline(req, env, ctx, b);
      }
      let mm = p.match(/^\/api\/orders\/(\w+)$/);
      if (mm && M === "GET") {
        const o = await env.DB.prepare("SELECT * FROM orders WHERE id = ?").bind(mm[1]).first();
        if (!o || o.token !== url.searchParams.get("t")) return json({ error: "not_found" }, 404);
        const { token, ...rest } = rowOut(o);
        return json({ order: rest });
      }
      if (p === "/api/bill" && M === "GET") {
        const s = await site(env);
        const tb = findTable(s, url.searchParams.get("t"), url.searchParams.get("k"));
        if (!tb) return json({ error: "table" }, 403);
        const bill = await tableBill(env, s, tb.no);
        bill.orders = bill.orders.map(({ token, phone, customer_name, address, ...o }) => o);
        return json({ bill });
      }

      // ----- POS (later): the POS reports back paid / status / its own reference, with the shared secret -----
      mm = p.match(/^\/api\/pos\/orders\/(\w+)$/);
      if (mm && M === "POST") {
        if (!env.POS_WEBHOOK_SECRET || req.headers.get("authorization") !== "Bearer " + env.POS_WEBHOOK_SECRET) return json({ error: "auth" }, 401);
        const b = await body(req);
        const o = await env.DB.prepare("SELECT * FROM orders WHERE id = ?").bind(mm[1]).first();
        if (!o) return json({ error: "not_found" }, 404);
        await env.DB.prepare("UPDATE orders SET status = ?, paid = ?, pay_method = ?, pos_ref = ?, updated_at = ? WHERE id = ?")
          .bind(STATUSES.includes(b.status) ? b.status : o.status, b.paid === undefined ? o.paid : (b.paid ? 1 : 0), clean(b.pay_method, 20) || o.pay_method, clean(b.pos_ref, 80) || o.pos_ref, nowSql(), o.id).run();
        return json({ ok: true });
      }

      // ----- staff -----
      if (p === "/api/staff/login" && M === "POST") return login(req, env);
      if (p === "/api/staff/logout" && M === "POST") return json({ ok: true }, 200, { "set-cookie": clearCookie(COOKIE) });
      const a = await me(req, env);
      if (!a) return json({ error: "auth" }, 401);
      const owner = a.role === "owner", platform = a.role === "platform";
      if (p === "/api/staff/me") return json({ admin: pub(a) });

      if (p === "/api/staff/orders" && M === "GET") {
        if (platform) return json({ error: "role" }, 403);
        const scope = url.searchParams.get("scope");
        const q = scope === "today"
          ? env.DB.prepare("SELECT * FROM orders WHERE day = ? ORDER BY created_at DESC").bind(today())
          : env.DB.prepare("SELECT * FROM orders WHERE (status IN ('new','preparing','ready','out')) OR (paid = 0 AND kind = 'order' AND status = 'served' AND day = ?) ORDER BY created_at").bind(today());
        return json({ orders: (await q.all()).results.map(rowOut), now: nowSql() });
      }
      mm = p.match(/^\/api\/staff\/orders\/(\w+)$/);
      if (mm && M === "POST") {
        if (platform) return json({ error: "role" }, 403);
        const b = await body(req);
        const o = await env.DB.prepare("SELECT * FROM orders WHERE id = ?").bind(mm[1]).first();
        if (!o) return json({ error: "not_found" }, 404);
        const status = STATUSES.includes(b.status) ? b.status : o.status;
        const paid = b.paid === undefined ? o.paid : (b.paid ? 1 : 0);
        await env.DB.prepare("UPDATE orders SET status = ?, paid = ?, updated_at = ? WHERE id = ?").bind(status, paid, nowSql(), o.id).run();
        return json({ ok: true });
      }
      mm = p.match(/^\/api\/staff\/bill\/([\w-]+)$/);
      if (mm) {
        if (platform) return json({ error: "role" }, 403);
        const s = await site(env);
        if (M === "POST") {   // table paid: close everything it ordered today, and its open calls
          await env.DB.prepare("UPDATE orders SET paid = 1, status = CASE WHEN status IN ('new','preparing','ready') AND kind = 'order' THEN status ELSE 'served' END, updated_at = ? WHERE channel = 'table' AND table_no = ? AND paid = 0 AND day = ? AND status != 'cancelled'").bind(nowSql(), mm[1], today()).run();
          return json({ ok: true });
        }
        return json({ bill: await tableBill(env, s, mm[1]) });
      }

      if (p === "/api/staff/menu") {
        if (M === "GET") return json({ menu: await menu(env, req) });
        if (M === "PUT") {
          if (platform) return json({ error: "role" }, 403);
          const b = await body(req);
          const cur = await menu(env, req);
          if (b.ver !== cur.ver) return json({ error: "stale" }, 409);
          let next;
          if (owner) next = b.menu;
          else {
            // staff may only switch "sold out"
            const so = new Map(b.menu.categories.flatMap((c) => c.items).map((i) => [i.id, !!i.soldout]));
            next = { ...cur, categories: cur.categories.map((c) => ({ ...c, items: c.items.map((i) => ({ ...i, soldout: so.has(i.id) ? so.get(i.id) : i.soldout })) })) };
          }
          if (!next?.categories?.length) return json({ error: "bad" }, 400);
          for (const c of next.categories) for (const i of c.items) {
            if (!i.id) i.id = c.id + "-" + randomId(3);
            if (i.prices && c.sizes?.length) { for (const s of c.sizes) { const v = Math.round(Number(i.prices[s.id])); if (Number.isFinite(v) && v > 0) i.prices[s.id] = v; else delete i.prices[s.id]; } delete i.price; }
            else { i.price = Math.max(0, Math.round(Number(i.price) || 0)); delete i.prices; }
          }
          next.ver = Date.now();
          await putDoc(env, "menu", next);
          return json({ menu: next });
        }
      }
      if (p === "/api/staff/menu/reset" && M === "POST" && owner) {
        await env.DB.prepare("DELETE FROM settings WHERE key = 'menu'").run();
        return json({ menu: await menu(env, req) });
      }

      if (p === "/api/staff/site") {
        if (M === "GET") return json({ site: await site(env), base: env.SITE_URL || url.origin, pos: !!env.POS_WEBHOOK_URL });
        if (M === "PUT") {
          if (!owner) return json({ error: "role" }, 403);
          const b = await body(req), cur = await site(env);
          const next = { ...cur };
          for (const k of Object.keys(DEFAULT_SITE)) {
            if (k === "tables" || k === "areas" || b[k] === undefined) continue;
            const d = DEFAULT_SITE[k];
            next[k] = typeof d === "boolean" ? !!b[k] : typeof d === "number" ? Math.max(0, Math.min(NUM_MAX[k] ?? 100, Number(b[k]) || 0)) : clean(b[k], 300);
          }
          if (Array.isArray(b.areas)) next.areas = b.areas.slice(0, 60).map((x) => ({ ar: clean(x.ar, 60), en: clean(x.en, 60), fee: Math.max(0, Math.min(1000, Number(x.fee) || 0)) })).filter((x) => x.ar || x.en);
          // tables: a count; existing tables keep their keys (printed QR codes stay valid), new ones get a fresh key
          if (b.table_count !== undefined) {
            const n = Math.max(0, Math.min(80, parseInt(b.table_count, 10) || 0));
            const old = new Map(cur.tables.map((t) => [t.no, t]));
            next.tables = Array.from({ length: n }, (_, i) => old.get(String(i + 1)) || { no: String(i + 1), key: randomId(5) });
          }
          if (b.rekey) next.tables = next.tables.map((t) => (t.no === String(b.rekey) ? { ...t, key: randomId(5) } : t));
          await putDoc(env, "site", next);
          return json({ site: next });
        }
      }

      if (p === "/api/staff/stats" && (owner || platform)) {
        const d = url.searchParams.get("day") || today();
        const r = await env.DB.prepare("SELECT COUNT(*) n, COALESCE(SUM(total),0) total, COALESCE(SUM(CASE WHEN paid=1 THEN total END),0) paid, COALESCE(SUM(CASE WHEN channel='delivery' THEN 1 END),0) delivery, COALESCE(SUM(CASE WHEN channel='pickup' THEN 1 END),0) pickup, COALESCE(SUM(CASE WHEN channel='table' THEN 1 END),0) tbl FROM orders WHERE kind='order' AND status != 'cancelled' AND day = ?").bind(d).first();
        const m = await env.DB.prepare("SELECT COUNT(*) n, COALESCE(SUM(total),0) total FROM orders WHERE kind='order' AND status != 'cancelled' AND substr(day,1,7) = ?").bind(d.slice(0, 7)).first();
        return json({ day: d, today: r, month: m });
      }

      if (p === "/api/staff/users") {
        if (!owner) return json({ error: "role" }, 403);
        if (M === "GET") return json({ users: (await env.DB.prepare("SELECT id, username, name, role, last_login FROM admins ORDER BY role, username").all()).results });
        if (M === "POST") {
          const b = await body(req);
          const username = clean(b.username, 40).toLowerCase(), role = ["owner", "staff", "platform"].includes(b.role) ? b.role : "staff";
          if (!/^[a-z0-9._-]{3,40}$/.test(username) || String(b.password || "").length < 8) return json({ error: "bad" }, 400);
          const h = await hashPassword(String(b.password));
          const ex = await env.DB.prepare("SELECT id FROM admins WHERE username = ?").bind(username).first();
          if (ex) await env.DB.prepare("UPDATE admins SET pass_hash = ?, salt = ?, role = ?, name = ? WHERE id = ?").bind(h.hash, h.salt, role, clean(b.name, 60), ex.id).run();
          else await env.DB.prepare("INSERT INTO admins (id, username, name, role, pass_hash, salt) VALUES (?, ?, ?, ?, ?, ?)").bind(randomId(), username, clean(b.name, 60), role, h.hash, h.salt).run();
          return json({ ok: true });
        }
      }
      mm = p.match(/^\/api\/staff\/users\/(\w+)$/);
      if (mm && M === "DELETE") {
        if (!owner) return json({ error: "role" }, 403);
        if (mm[1] === a.id) return json({ error: "self" }, 400);
        await env.DB.prepare("DELETE FROM admins WHERE id = ?").bind(mm[1]).run();
        return json({ ok: true });
      }
      return json({ error: "not_found" }, 404);
    } catch (e) {
      console.error(e);
      return json({ error: "server" }, 500);
    }
  },
};
