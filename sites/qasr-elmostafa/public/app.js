// Shared by every page: language (Arabic RTL / English), header, money, API, the menu with its offline fallback.
(function () {
  const qs = new URLSearchParams(location.search);
  let lang = qs.get("lang") || localStorage.getItem("qasr_lang") || ((navigator.language || "").toLowerCase().startsWith("en") ? "en" : "ar");
  if (lang !== "en") lang = "ar";
  const apply = () => { document.documentElement.lang = lang; document.documentElement.dir = lang === "ar" ? "rtl" : "ltr"; };
  apply();
  const AR = "٠١٢٣٤٥٦٧٨٩";

  const D = (window.Qasr = {
    get lang() { return lang; },
    T: (en, ar) => (lang === "ar" ? ar || en : en || ar),
    setLang(l) { lang = l; localStorage.setItem("qasr_lang", l); apply(); document.dispatchEvent(new Event("qasr:lang")); },
    esc: (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])),
    money: (p) => { const v = (p / 100).toFixed(2).replace(/\.00$/, ""); return lang === "ar" ? v + " ج.م" : "EGP " + v; },
    // an Egyptian mobile typed any way (Arabic digits, spaces, +20) → 01xxxxxxxxx, or "" if it isn't one
    phone(v) {
      let d = String(v || "").replace(/[٠-٩]/g, (c) => AR.indexOf(c)).replace(/\D/g, "");
      if (d.startsWith("0020")) d = d.slice(4); else if (d.startsWith("20") && d.length === 12) d = d.slice(2);
      if (d.length === 10 && d.startsWith("1")) d = "0" + d;
      return /^01[0125]\d{8}$/.test(d) ? d : "";
    },
    wa: (num, text) => "https://wa.me/" + String(num || "").replace(/[^\d]/g, "").replace(/^0/, "20") + (text ? "?text=" + encodeURIComponent(text) : ""),
    tel: (num) => "tel:" + String(num || "").replace(/[^\d+]/g, ""),
    async api(path, opts = {}) {
      const r = await fetch(path, { credentials: "same-origin", ...opts, headers: { "content-type": "application/json", ...(opts.headers || {}) }, body: opts.body && typeof opts.body !== "string" ? JSON.stringify(opts.body) : opts.body });
      const j = await r.json().catch(() => ({ error: "network" }));
      if (!r.ok) { const e = new Error(j.error || "error"); e.data = j; e.status = r.status; throw e; }
      return j;
    },
    // The live menu from the Worker; with no Worker (a static preview) the seed file is used, read-only.
    async menu(params = "") {
      try { return await D.api("/api/menu" + params); }
      catch (e) {
        const m = await (await fetch("menu.json")).json();
        return { menu: m, site: { ...D.SITE, online: false, ordering: false }, table_ok: null, offline: true };
      }
    },
    SITE: { name: "Qasr El-Mostafa", phone: "", whatsapp: "", address_en: "", address_ar: "", maps: "", instagram: "", facebook: "", hours_en: "", hours_ar: "", online: true, delivery: true, pickup: true, ordering: true, delivery_fee: 0, min_order: 0, eta_min: 0, areas: [] },
    toast(msg) { const t = document.createElement("div"); t.className = "toast"; t.setAttribute("role", "status"); t.textContent = msg; document.body.appendChild(t); setTimeout(() => t.remove(), 2800); },
    header(current, extra = "") {
      const h = document.querySelector("header.top");
      const link = (href, en, ar, key, cls = "") => `<a href="${href}" class="${cls}" ${current === key ? 'aria-current="page"' : ""}>${D.T(en, ar)}</a>`;
      h.innerHTML = `<div class="in"><a class="brand" href="index.html"><img src="img/logo.svg" alt="" width="44" height="44"><span><b>${D.T("Qasr El-Mostafa", "قصر المصطفى")}</b><small>${D.T("Grills · Tagines · Pizza · Crepe · Feteer", "مشويات · طواجن · بيتزا · كريب · فطير")}</small></span></a>
        <nav>${extra}${link("index.html", "Home", "الرئيسية", "home", "hide-sm")}<a href="menu.html" ${current === "menu" ? 'aria-current="page"' : ""}><span class="hide-sm">${D.T("Menu & order", "المنيو والطلب")}</span><span class="show-sm">${D.T("Menu", "المنيو")}</span></a>
        <button class="lang" type="button" lang="${lang === "ar" ? "en" : "ar"}">${lang === "ar" ? "English" : "عربي"}</button></nav></div>`;
      h.querySelector(".lang").onclick = () => D.setLang(lang === "ar" ? "en" : "ar");
    },
    ICON: {
      wa: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8s-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.2-.4.2-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.7 11.8 11.8 0 0 0 4.5 4c1.7.7 2.3.8 3.2.6.5-.1 1.5-.6 1.7-1.2s.2-1.1.1-1.2l-.5-.3Z"/></svg>',
      pin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 22s7-6.2 7-12a7 7 0 0 0-14 0c0 5.8 7 12 7 12Z"/><circle cx="12" cy="10" r="2.5"/></svg>',
      phone: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M5 3h4l2 5-2.5 1.5a11 11 0 0 0 6 6L16 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 5a2 2 0 0 1 2-2Z"/></svg>',
      bike: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="5.5" cy="17" r="3"/><circle cx="18.5" cy="17" r="3"/><path d="M5.5 17h6l3-6h-5M14.5 11l4 6M15 6h3l1.5 5"/></svg>',
      bag: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M5 8h14l-1 13H6Z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/></svg>',
      cash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M6 9v.01M18 15v.01"/></svg>',
      clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
      ig: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r="1" fill="currentColor"/></svg>',
    },
  });
})();
