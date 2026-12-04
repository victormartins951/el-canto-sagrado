/* Checkout transparente Mercado Pago (Payment Brick), multi-país.
 * Uso na página:
 *   <section id="pagar" class="mp-checkout" data-api="https://SUA-API.vercel.app" data-product="canto-sagrado" data-thankyou="" hidden>
 *     <div id="paymentBrick_container"></div>
 *     <div id="statusScreenBrick_container"></div>
 *     <div id="mp-fallback"></div>
 *   </section>
 * A seção aparece quando alguém abre um link/botão para "#pagar" (ex: botão do vturb).
 */
(function () {
  var section = document.getElementById("pagar");
  if (!section) return;

  var productId = section.getAttribute("data-product") || "canto-sagrado";
  var thankYouUrl = section.getAttribute("data-thankyou") || "";
  // Endereço da API (servidor separado, pois o GitHub Pages não roda código de servidor)
  var API = (section.getAttribute("data-api") || "").replace(/\/$/, "");
  var started = false;
  var cfg = null;

  function reveal() {
    section.hidden = false;
    section.scrollIntoView({ behavior: "smooth", block: "start" });
    if (!started) {
      started = true;
      start();
    }
  }

  // Abre ao clicar em qualquer link para #pagar, ou se a URL já vier com #pagar
  document.addEventListener("click", function (e) {
    var a = e.target.closest && e.target.closest('a[href$="#pagar"]');
    if (a) {
      e.preventDefault();
      history.replaceState(null, "", "#pagar");
      reveal();
    }
  });
  window.addEventListener("hashchange", function () {
    if (location.hash === "#pagar") reveal();
  });
  if (location.hash === "#pagar") reveal();
  // data-autoopen: checkout já aberto ao carregar (usado na página de teste)
  if (section.hasAttribute("data-autoopen") && !started) {
    section.hidden = false;
    started = true;
    start();
  }

  function loadSdk() {
    return new Promise(function (resolve, reject) {
      if (window.MercadoPago) return resolve();
      var s = document.createElement("script");
      s.src = "https://sdk.mercadopago.com/js/v2";
      s.onload = resolve;
      s.onerror = reject;
      document.head.appendChild(s);
    });
  }

  function track(event, data, eventId) {
    try {
      if (window.fbq) {
        eventId ? fbq("track", event, data, { eventID: eventId }) : fbq("track", event, data);
      }
    } catch (_) {}
  }

  function showFallback(url) {
    var box = document.getElementById("mp-fallback");
    if (url) {
      box.innerHTML =
        '<div class="action"><a class="cta" href="' + url + '" rel="noopener">CONTINUAR AL PAGO SEGURO</a></div>';
    } else {
      box.innerHTML = "<p>El pago no está disponible en tu país en este momento.</p>";
    }
  }

  function start() {
    var qs = "?product=" + encodeURIComponent(productId);
    // Para testar outro país: abra a página com ?country=CO#pagar
    var forced = new URLSearchParams(location.search).get("country");
    if (forced) qs += "&country=" + encodeURIComponent(forced);

    fetch(API + "/api/mp-config" + qs)
      .then(function (r) { return r.json(); })
      .then(function (data) {
        cfg = data;
        if (!data.enabled) return showFallback(data.fallbackUrl);
        track("InitiateCheckout", { value: data.amount, currency: data.currency });
        return loadSdk().then(renderPayment);
      })
      .catch(function (err) {
        console.error("mp-config:", err);
        showFallback(null);
      });
  }

  function renderPayment() {
    var mp = new MercadoPago(cfg.publicKey, { locale: cfg.locale });
    var bricks = mp.bricks();

    window.__mpPaymentController = null;
    bricks.create("payment", "paymentBrick_container", {
      initialization: { amount: cfg.amount },
      customization: {
        paymentMethods: {
          creditCard: "all",
          debitCard: "all",
          prepaidCard: "all",
          ticket: "all", // OXXO, Efecty, PagoEfectivo...
          bankTransfer: "all", // SPEI, PSE...
          atm: "all",
          maxInstallments: 1,
        },
      },
      callbacks: {
        onReady: function () {},
        onError: function (e) { console.error("Payment Brick:", e); },
        onSubmit: function (param) {
          return fetch(API + "/api/process-payment", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              country: cfg.country,
              productId: cfg.productId,
              formData: param.formData,
            }),
          })
            .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, d: d }; }); })
            .then(function (res) {
              if (!res.ok || !res.d.id) throw new Error(res.d.error || "pago no procesado");
              var p = res.d;

              if (p.status === "approved") {
                // event_id = id do pagamento, para deduplicar com o Purchase do servidor (CAPI)
                track("Purchase", { value: p.amount, currency: p.currency }, String(p.id));
                if (thankYouUrl) {
                  location.href = thankYouUrl + (thankYouUrl.indexOf("?") > -1 ? "&" : "?") + "payment_id=" + p.id;
                  return;
                }
              }
              // pending (OXXO/SPEI: mostra o comprovante) ou rejected (motivo + tentar de novo)
              showStatus(bricks, String(p.id));
            });
          // erro rejeita a Promise => o Brick mostra a mensagem e deixa tentar de novo
        },
      },
    }).then(function (controller) {
      window.__mpPaymentController = controller;
    });
  }

  function showStatus(bricks, paymentId) {
    if (window.__mpPaymentController) window.__mpPaymentController.unmount();
    bricks.create("statusScreen", "statusScreenBrick_container", {
      initialization: { paymentId: paymentId },
      callbacks: {
        onReady: function () {},
        onError: function (e) { console.error("StatusScreen:", e); },
      },
    });
  }
})();
