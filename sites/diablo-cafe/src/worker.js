// Diablo Cafe: one Worker serves the site (public/) and the whole API. D1 holds orders, staff and settings.
// Guests order from the table QR (menu.html?t=<table>&k=<key>); staff work the board in staff.html.
import { randomId, signPayload, verifyPayload, getCookie, setCookie, clearCookie, hashPassword, verifyPassword } from "./auth.js";

const COOKIE = "diablo_s";
const TZ = "Africa/Cairo";
const json = (obj, status = 200, headers = {}) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers } });
const clean = (v, max) => String(v ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, max);
const body = async (req) => (await req.json().catch(() => null)) || {};
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const nowSql = () => new Date().toISOString().slice(0, 19).replace("T", " ");

// ---------- settings ----------
const DEFAULT_SITE = {
  name: "Diablo Cafe & Restaurant",
  address_en: "24 El-Rashidy St, Sheraton Al Matar, El Nozha, Cairo",
  address_ar: "٢٤ شارع الرشيدي، شيراتون المطار، النزهة، القاهرة",
  maps: "https://maps.app.goo.gl/v6SpvURwByfu4PUH6",
  reservations: "+201066437755",        // WhatsApp, from the café's Linktree
  complaints: "+201018111133",          // WhatsApp, "Complaints and suggestions"
  instagram: "https://www.instagram.com/diablo.cafe.eg/",
  facebook: "https://www.facebook.com/profile.php?id=61581682100798",
  spotify: "https://open.spotify.com/playlist/6yFEHgYz8LWTcDNHjCqdnO",
  hours_en: "",                          // to be confirmed with the café
  hours_ar: "",
  ordering: true,                        // table ordering on/off (owner switch)
  service_pct: 0,                        // service charge shown on the bill, if the café adds one
  vat_pct: 0,                            // VAT shown on the bill, if prices exclude it
  tables: [],                            // [{ no: "1", key: "…" }]
};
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

async function login(req, env) {
  const b = await body(req);
  const user = clean(b.username, 40).toLowerCase(), pass = String(b.password || "");
  if (!user || !pass) return json({ error: "missing" }, 400);
  const t = tries.get(user) || { n: 0, at: Date.now() };
  if (Date.now() - t.at > 600000) { t.n = 0; t.at = Date.now(); }
  if (t.n >= 8) return json({ error: "slow_down" }, 429);
  t.n++; tries.set(user, t);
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

async function placeOrder(req, env) {
  const b = await body(req);
  const s = await site(env);
  const table = findTable(s, b.table, b.key);
  if (!table) return json({ error: "table" }, 403);
  const kind = ["order", "waiter", "bill"].includes(b.kind) ? b.kind : "order";
  if (kind === "order" && !s.ordering) return json({ error: "closed" }, 409);
  const m = await menu(env, req);
  const byId = new Map(m.categories.filter((c) => !c.hidden).flatMap((c) => c.items).map((i) => [i.id, i]));
  const items = [];
  if (kind === "order") {
    for (const l of (Array.isArray(b.items) ? b.items : []).slice(0, 60)) {
      const it = byId.get(String(l.id));
      const qty = Math.max(1, Math.min(20, parseInt(l.qty, 10) || 1));
      if (!it || it.hidden) return json({ error: "item", id: l.id }, 400);
      if (it.soldout) return json({ error: "soldout", id: l.id, en: it.en, ar: it.ar }, 409);
      items.push({ id: it.id, en: it.en, ar: it.ar, qty, unit: it.price, line: it.price * qty, note: clean(l.note, 120) });   // price from the menu, never the browser
    }
    if (!items.length) return json({ error: "empty" }, 400);
  } else {
    // one open call per table and kind is enough
    const open = await env.DB.prepare("SELECT id, token FROM orders WHERE table_no = ? AND kind = ? AND status = 'new'").bind(table.no, kind).first();
    if (open) return json({ id: open.id, token: open.token, again: true });
  }
  const id = randomId(8), token = randomId(10);
  const subtotal = items.reduce((a, l) => a + l.line, 0);
  await env.DB.prepare("INSERT INTO orders (id, token, table_no, kind, items, subtotal, note, lang, day) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(id, token, table.no, kind, JSON.stringify(items), subtotal, clean(b.note, 300), b.lang === "en" ? "en" : "ar", today()).run();
  return json({ id, token });
}

// The table's running bill: every order sent from this table that isn't paid yet (today), plus service/VAT if set.
async function tableBill(env, s, no) {
  const rows = (await env.DB.prepare("SELECT * FROM orders WHERE table_no = ? AND paid = 0 AND kind = 'order' AND status != 'cancelled' AND day = ? ORDER BY created_at").bind(no, today()).all()).results.map(rowOut);
  const subtotal = rows.reduce((a, o) => a + o.subtotal, 0);
  const service = Math.round(subtotal * (Number(s.service_pct) || 0) / 100);
  const vat = Math.round((subtotal + service) * (Number(s.vat_pct) || 0) / 100);
  return { table: no, orders: rows, subtotal, service, vat, total: subtotal + service + vat, service_pct: s.service_pct, vat_pct: s.vat_pct };
}

// ---------- router ----------
export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const p = url.pathname, M = req.method;
    if (!p.startsWith("/api/")) {
      // Short table links printed in the QR codes: /t/<table>/<key> → the menu in ordering mode.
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
      if (p === "/api/orders" && M === "POST") return placeOrder(req, env);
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
        bill.orders = bill.orders.map(({ token, ...o }) => o);
        return json({ bill });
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
          : env.DB.prepare("SELECT * FROM orders WHERE (status IN ('new','preparing','ready')) OR (paid = 0 AND kind = 'order' AND status = 'served' AND day = ?) ORDER BY created_at").bind(today());
        return json({ orders: (await q.all()).results.map(rowOut), now: nowSql() });
      }
      mm = p.match(/^\/api\/staff\/orders\/(\w+)$/);
      if (mm && M === "POST") {
        if (platform) return json({ error: "role" }, 403);
        const b = await body(req);
        const o = await env.DB.prepare("SELECT * FROM orders WHERE id = ?").bind(mm[1]).first();
        if (!o) return json({ error: "not_found" }, 404);
        const status = ["new", "preparing", "ready", "served", "cancelled"].includes(b.status) ? b.status : o.status;
        const paid = b.paid === undefined ? o.paid : (b.paid ? 1 : 0);
        await env.DB.prepare("UPDATE orders SET status = ?, paid = ?, updated_at = ? WHERE id = ?").bind(status, paid, nowSql(), o.id).run();
        return json({ ok: true });
      }
      mm = p.match(/^\/api\/staff\/bill\/([\w-]+)$/);
      if (mm) {
        if (platform) return json({ error: "role" }, 403);
        const s = await site(env);
        if (M === "POST") {   // table paid: close everything it ordered today, and its open calls
          await env.DB.prepare("UPDATE orders SET paid = 1, status = CASE WHEN status IN ('new','preparing','ready') AND kind = 'order' THEN status ELSE 'served' END, updated_at = ? WHERE table_no = ? AND paid = 0 AND day = ? AND status != 'cancelled'").bind(nowSql(), mm[1], today()).run();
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
          for (const c of next.categories) for (const i of c.items) { i.price = Math.max(0, Math.round(Number(i.price) || 0)); if (!i.id) i.id = c.id + "-" + randomId(3); }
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
        if (M === "GET") return json({ site: await site(env), base: env.SITE_URL || url.origin });
        if (M === "PUT") {
          if (!owner) return json({ error: "role" }, 403);
          const b = await body(req), cur = await site(env);
          const next = { ...cur };
          for (const k of Object.keys(DEFAULT_SITE)) if (k !== "tables" && b[k] !== undefined) next[k] = typeof DEFAULT_SITE[k] === "boolean" ? !!b[k] : typeof DEFAULT_SITE[k] === "number" ? Math.max(0, Math.min(30, Number(b[k]) || 0)) : clean(b[k], 300);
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
        const r = await env.DB.prepare("SELECT COUNT(*) n, COALESCE(SUM(subtotal),0) total, COALESCE(SUM(CASE WHEN paid=1 THEN subtotal END),0) paid FROM orders WHERE kind='order' AND status != 'cancelled' AND day = ?").bind(d).first();
        const m = await env.DB.prepare("SELECT COUNT(*) n, COALESCE(SUM(subtotal),0) total FROM orders WHERE kind='order' AND status != 'cancelled' AND substr(day,1,7) = ?").bind(d.slice(0, 7)).first();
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
