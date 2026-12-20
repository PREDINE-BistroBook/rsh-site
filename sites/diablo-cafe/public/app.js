// Shared by every page: language (Arabic RTL / English), header, money, API, the menu with its offline fallback.
(function () {
  const qs = new URLSearchParams(location.search);
  let lang = qs.get("lang") || localStorage.getItem("diablo_lang") || ((navigator.language || "").toLowerCase().startsWith("en") ? "en" : "ar");
  if (lang !== "en") lang = "ar";
  const apply = () => { document.documentElement.lang = lang; document.documentElement.dir = lang === "ar" ? "rtl" : "ltr"; };
  apply();

  const D = (window.Diablo = {
    get lang() { return lang; },
    T: (en, ar) => (lang === "ar" ? ar || en : en),
    setLang(l) { lang = l; localStorage.setItem("diablo_lang", l); apply(); document.dispatchEvent(new Event("diablo:lang")); },
    esc: (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])),
    money: (p) => { const v = (p / 100).toFixed(2).replace(/\.00$/, ""); return lang === "ar" ? v + " ج.م" : "EGP " + v; },
    wa: (num, text) => "https://wa.me/" + String(num || "").replace(/[^\d]/g, "").replace(/^0+/, "") + (text ? "?text=" + encodeURIComponent(text) : ""),
    async api(path, opts = {}) {
      const r = await fetch(path, { credentials: "same-origin", ...opts, headers: { "content-type": "application/json", ...(opts.headers || {}) }, body: opts.body && typeof opts.body !== "string" ? JSON.stringify(opts.body) : opts.body });
      const j = await r.json().catch(() => ({ error: "network" }));
      if (!r.ok) { const e = new Error(j.error || "error"); e.data = j; e.status = r.status; throw e; }
      return j;
    },
    // The live menu from the Worker; with no Worker (a static preview) the seed file and these contacts are used.
    async menu(params = "") {
      try { return await D.api("/api/menu" + params); }
      catch (e) {
        const m = await (await fetch("menu.json")).json();
        return { menu: m, site: D.SITE, table_ok: null, offline: true };
      }
    },
    SITE: {
      name: "Diablo Cafe & Restaurant", address_en: "24 El-Rashidy St, Sheraton Al Matar, El Nozha, Cairo", address_ar: "٢٤ شارع الرشيدي، شيراتون المطار، النزهة، القاهرة",
      maps: "https://maps.app.goo.gl/v6SpvURwByfu4PUH6", reservations: "+201066437755", complaints: "+201018111133",
      instagram: "https://www.instagram.com/diablo.cafe.eg/", facebook: "https://www.facebook.com/profile.php?id=61581682100798",
      spotify: "https://open.spotify.com/playlist/6yFEHgYz8LWTcDNHjCqdnO", hours_en: "", hours_ar: "", ordering: true,
    },
    toast(msg) { const t = document.createElement("div"); t.className = "toast"; t.setAttribute("role", "status"); t.textContent = msg; document.body.appendChild(t); setTimeout(() => t.remove(), 2600); },
    header(current, extra = "") {
      const h = document.querySelector("header.top");
      const link = (href, en, ar, key, cls = "") => `<a href="${href}" class="${cls}" ${current === key ? 'aria-current="page"' : ""}>${D.T(en, ar)}</a>`;
      h.innerHTML = `<div class="in"><a class="brand" href="index.html"><img src="img/logo.png" alt=""><span><b>DIABLO</b><small>${D.T("Cafe &amp; Restaurant · Est. 2002", "كافيه ومطعم · منذ ٢٠٠٢")}</small></span></a>
        <nav>${extra}${link("index.html", "Home", "الرئيسية", "home", "hide-sm")}${link("menu.html", "Menu", "المنيو", "menu")}${link("index.html#visit", "Visit", "زورونا", "visit", "hide-sm")}
        <button class="lang" type="button" lang="${lang === "ar" ? "en" : "ar"}">${lang === "ar" ? "English" : "عربي"}</button></nav></div>`;
      h.querySelector(".lang").onclick = () => D.setLang(lang === "ar" ? "en" : "ar");
    },
    // which printed-menu photo goes with each category (the photo pages of the café's own menu)
    IMG: { breakfast: "breakfast", soup: "soup", appetizers: "appetizers", salad: "salad", sandwiches: "sandwiches", burger: "burger", pasta: "pasta", pizza: "pizza", chicken: "mains", sweets: "sweets", "ice-cream": "ice-cream", "soft-drinks": "soft-drinks", "hot-drinks": "hot-drinks", "fresh-juices": "fresh-juices", milkshake: "milkshake", frappe: "iced-coffee", smoothie: "smoothie", cocktail: "cocktail" },
    ICON: {
      wa: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8s-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.2-.4.2-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.7 11.8 11.8 0 0 0 4.5 4c1.7.7 2.3.8 3.2.6.5-.1 1.5-.6 1.7-1.2s.2-1.1.1-1.2l-.5-.3Z"/></svg>',
      pin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 22s7-6.2 7-12a7 7 0 0 0-14 0c0 5.8 7 12 7 12Z"/><circle cx="12" cy="10" r="2.5"/></svg>',
      ig: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r="1" fill="currentColor"/></svg>',
    },
  });
})();
