/* Página pós-compra: confirma o pagamento no servidor, dispara Purchase e oferece o upsell de 1 clique. */
(function () {
  "use strict";
  var $ = function (id) {
    return document.getElementById(id);
  };
  var sessionId = ECS.qs("session_id");
  var stripePromise = null;
  var state = {};

  function thanks(extra) {
    var u = "/gracias.html?session_id=" + encodeURIComponent(sessionId) + (extra || "");
    if (ECS.qs("pixel_test")) u += "&pixel_test=1";
    location.replace(u);
  }

  function problem(msg) {
    $("loading").hidden = true;
    $("content").hidden = true;
    $("problem").hidden = false;
    $("problem-msg").textContent = msg;
  }

  function showError(msg) {
    $("error").textContent = msg || "";
    $("error").classList.toggle("show", Boolean(msg));
  }

  function getStripe() {
    if (!stripePromise) {
      stripePromise = ECS.api("/api/config").then(function (cfg) {
        return Stripe(cfg.publishableKey, { locale: "es" });
      });
    }
    return stripePromise;
  }

  function loadStatus(attempt) {
    return ECS.api("/api/session-status?session_id=" + encodeURIComponent(sessionId)).then(function (s) {
      if (s.paid) return s;
      if (s.status === "complete" && attempt < 8) {
        return new Promise(function (r) {
          setTimeout(r, 1500);
        }).then(function () {
          return loadStatus(attempt + 1);
        });
      }
      if (s.status === "open") {
        // pagamento não concluído (ex.: 3DS cancelado): volta ao checkout
        location.replace("/checkout.html");
        return null;
      }
      throw new Error("Tu pago aún no fue confirmado. Si se realizó un cargo, recibirás tu acceso por correo en breve.");
    });
  }

  function done(r) {
    if (r.status === "succeeded") return thanks("&upsell=" + encodeURIComponent(r.paymentIntentId));
    if (r.status === "processing") return thanks("&upsell=" + encodeURIComponent(r.paymentIntentId));
    throw new Error(r.error || "Tu banco no aprobó el pago adicional. Tu compra original no se ve afectada.");
  }

  function upsellData() {
    var p = state.upsellProduct || {};
    return { value: (p.amount || 0) / 100, currency: "USD", content_ids: p.sku ? [p.sku] : [], content_type: "product" };
  }

  function accept() {
    if (!state.upsellTracked) {
      state.upsellTracked = true;
      ECS.track("AddToCart", upsellData(), state.livemode);
    }
    if (!$("consent").checked) return showError("Marca la casilla para autorizar el cargo adicional.");
    showError("");
    $("accept").disabled = true;
    $("decline").disabled = true;
    $("accept").innerHTML = '<span class="loader"></span>Procesando…';
    ECS.api("/api/upsell", { method: "POST", body: { sessionId: sessionId, consent: true } })
      .then(function (r) {
        if (r.status !== "requires_action") return done(r);
        // Autenticação adicional (3D Secure) exigida pelo banco.
        return getStripe()
          .then(function (stripe) {
            return stripe.handleNextAction({ clientSecret: r.clientSecret });
          })
          .then(function (res) {
            if (res.error) throw new Error("No se completó la verificación de tu banco, así que no se realizó el cargo adicional. Tu compra original no se ve afectada.");
            return ECS.api("/api/upsell?session_id=" + encodeURIComponent(sessionId) + "&payment_intent=" + encodeURIComponent(r.paymentIntentId));
          })
          .then(done);
      })
      .catch(function (err) {
        showError(err.message);
        $("accept").textContent = "SÍ, QUIERO AÑADIR MI RITUAL DE 21 DÍAS";
        $("accept").disabled = !$("consent").checked;
        $("decline").disabled = false;
      });
  }

  if (!/^cs_(test|live)_/.test(sessionId)) return problem("Enlace inválido. Revisa tu correo o contacta a soporte.");

  loadStatus(0)
    .then(function (s) {
      if (!s) return;
      ECS.firePurchaseOnce(s.purchase, s.livemode);
      if (!s.upsell || !s.upsell.eligible) return thanks();
      $("email-masked").textContent = s.email || "tu correo";
      $("upsell-price").textContent = ECS.money(s.upsell.product.amount);
      $("upsell-price2").textContent = ECS.money(s.upsell.product.amount);
      $("loading").hidden = true;
      $("content").hidden = false;
      state.upsellProduct = s.upsell.product;
      state.livemode = s.livemode;
      ECS.track("ViewContent", upsellData(), s.livemode);
      getStripe(); // pré-carrega para o caso de 3DS
    })
    .catch(function (err) {
      problem(err.message);
    });

  $("consent").addEventListener("change", function (e) {
    $("accept").disabled = !e.target.checked;
    if (e.target.checked) showError("");
  });
  $("accept").addEventListener("click", accept);
  $("decline").addEventListener("click", function () {
    thanks();
  });
})();
