// Deploy entry: the real Worker, with env.ASSETS served from the embedded files instead of Workers Assets.
import worker from "./src/worker.js";
import FILES from "./assets.js";
const decoded = new Map();
const bytes = (p) => { if (!decoded.has(p)) decoded.set(p, Uint8Array.from(atob(FILES[p][1]), (c) => c.charCodeAt(0))); return decoded.get(p); };
const ASSETS = {
  async fetch(req) {
    let p = decodeURIComponent(new URL(req.url).pathname);
    if (p.endsWith("/")) p += "index.html";
    if (!FILES[p] && FILES[p + ".html"]) p += ".html";
    if (!FILES[p]) return new Response("Not found", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
    const long = p.startsWith("/img/") || p === "/favicon.ico" || p === "/qrcode.min.js";
    return new Response(bytes(p), { headers: { "content-type": FILES[p][0], "cache-control": long ? "public, max-age=604800" : "public, max-age=60" } });
  },
};
export default { fetch: (req, env, ctx) => worker.fetch(req, { ...env, ASSETS }, ctx) };
