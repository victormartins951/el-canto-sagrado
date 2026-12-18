/* Utilidades compartilhadas do checkout: API, UTMs e evento Purchase sem duplicidade. */
(function (w, d) {
  "use strict";
  var KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "utm_id", "src", "sck", "fbclid", "gclid", "ttclid", "kwai_click_id"];
  var STORE_KEY = "ecs_tracking";
  var KWAI_PIXEL = "325858794473310";

  function apiBase() {
    // Previews da Vercel e o servidor local usam a API da própria origem; o site no GitHub Pages usa a da meta.
    var h = w.location.hostname;
    if (/\.vercel\.app$/.test(h) || h === "localhost" || h === "127.0.0.1") return "";
    var m = d.querySelector('meta[name="ecs-api-base"]');
    return ((m && m.content) || "").replace(/\/+$/, "");
  }

  function api(path, opts) {
    opts = opts || {};
    // same-origin: na mesma origem (preview Vercel) envia o cookie de acesso da Vercel;
    // em chamadas cross-origin (GitHub Pages -> API) nunca envia cookies.
    var init = { method: opts.method || "GET", headers: {}, credentials: "same-origin" };
    if (opts.body !== undefined) {
      init.headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(opts.body);
    }
    return fetch(apiBase() + path, init).then(function (r) {
      return r
        .json()
        .catch(function () {
          return {};
        })
        .then(function (j) {
          if (!r.ok) {
            var e = new Error(j.error || "No pudimos conectar. Inténtalo de nuevo.");
            e.code = j.code;
            e.status = r.status;
            throw e;
          }
          return j;
        });
    });
  }

  function readStored() {
    try {
      return JSON.parse(localStorage.getItem(STORE_KEY) || "{}") || {};
    } catch (_) {
      return {};
    }
  }

  function cookie(name) {
    var m = d.cookie.match(new RegExp("(?:^|; )" + name + "=([^;]*)"));
    return m ? decodeURIComponent(m[1]) : "";
  }

  // Junta UTMs da URL atual com as já salvas (a URL atual tem prioridade).
  function captureTracking() {
    var saved = readStored();
    var qs = new URLSearchParams(w.location.search);
    var changed = false;
    KEYS.forEach(function (k) {
      var v = qs.get(k);
      if (v) {
        saved[k] = v.slice(0, 200);
        changed = true;
      }
    });
    if (changed) {
      try {
        localStorage.setItem(STORE_KEY, JSON.stringify(saved));
      } catch (_) {}
    }
    var out = {};
    KEYS.forEach(function (k) {
      if (saved[k]) out[k] = saved[k];
    });
    var fbp = cookie("_fbp"),
      fbc = cookie("_fbc");
    if (fbp) out.fbp = fbp;
    if (fbc) out.fbc = fbc;
    return out;
  }

  // Acrescenta as UTMs salvas a um link interno (preserva parâmetros existentes).
  function withTracking(href) {
    var u = new URL(href, w.location.href);
    var t = captureTracking();
    KEYS.forEach(function (k) {
      if (t[k] && !u.searchParams.has(k)) u.searchParams.set(k, t[k]);
    });
    return u.toString();
  }

  function pixelTestEnabled() {
    return new URLSearchParams(w.location.search).get("pixel_test") === "1";
  }

  // Evento padrão do Meta Pixel. Em modo de teste (Stripe test) só envia com ?pixel_test=1.
  // Nunca envia e-mail ou outros dados pessoais: só valor, moeda e o código do produto.
  function track(name, data, livemode, eventId) {
    if (livemode === false && !pixelTestEnabled()) {
      console.info("[ecs] " + name + " (modo teste, não enviado):", data);
      return false;
    }
    if (typeof w.fbq !== "function") return false;
    if (eventId) w.fbq("track", name, data, { eventID: eventId });
    else w.fbq("track", name, data);
    return true;
  }

  // Dispara Purchase UMA vez por pedido, apenas com dados confirmados pelo servidor.
  // Em modo de teste (Stripe test), só dispara com ?pixel_test=1 para não sujar as campanhas.
  function firePurchaseOnce(p, livemode) {
    if (!p || !p.eventId) return false;
    var key = "ecs_purchase_" + p.eventId;
    try {
      if (localStorage.getItem(key)) return false;
    } catch (_) {}
    if (!livemode && !pixelTestEnabled()) {
      console.info("[ecs] Purchase (modo teste, não enviado):", p);
      return false;
    }
    var data = { value: p.value, currency: p.currency, content_ids: p.contents, content_type: "product", num_items: p.contents.length };
    if (typeof w.fbq === "function") w.fbq("track", "Purchase", data, { eventID: p.eventId });
    try {
      if (w.kwaiq && w.kwaiq.instance) w.kwaiq.instance(KWAI_PIXEL).track("EVENT_PURCHASE", { value: p.value, currency: p.currency });
    } catch (_) {}
    w.dataLayer = w.dataLayer || [];
    w.dataLayer.push({
      event: "purchase",
      ecommerce: {
        transaction_id: p.eventId,
        value: p.value,
        currency: p.currency,
        items: p.contents.map(function (id) {
          return { item_id: id };
        }),
      },
    });
    try {
      localStorage.setItem(key, String(Date.now()));
    } catch (_) {}
    return true;
  }

  function money(cents) {
    return "US$ " + (cents / 100).toFixed(2).replace(".", ",");
  }

  function qs(name) {
    return new URLSearchParams(w.location.search).get(name) || "";
  }

  w.ECS = { api: api, captureTracking: captureTracking, withTracking: withTracking, firePurchaseOnce: firePurchaseOnce, track: track, money: money, qs: qs };
})(window, document);
