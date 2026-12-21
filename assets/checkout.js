/* Checkout transparente: Stripe Checkout Sessions (ui_mode "elements") + Payment Element. */
(function () {
  "use strict";
  var $ = function (id) {
    return document.getElementById(id);
  };
  var state = { cfg: null, sessionId: null, checkout: null, actions: null, bump: false, canConfirm: false, busy: false, totalText: "" };

  // Traduz recusas comuns na América Latina para uma orientação clara.
  function friendlyError(err, fallback) {
    var code = (err && (err.declineCode || err.decline_code || err.code)) || "";
    var msg = (err && err.message) || "";
    if (code === "currency_not_supported" || /divisa|moneda|currency/i.test(msg)) {
      return "Tu tarjeta no permite pagos en dólares (USD). Prueba con otra tarjeta, usa Link, Google Pay o Apple Pay, o habilita las compras internacionales en la app de tu banco.";
    }
    // O banco pediu confirmação (3D Secure) e ela não foi concluída ou falhou.
    if (
      code === "payment_intent_authentication_failure" ||
      code === "authentication_required" ||
      /autentica|authenticat|3d secure/i.test(msg)
    ) {
      return "Tu banco pidió confirmar el pago y no se completó. Abre la app de tu banco o revisa el SMS e inténtalo de nuevo, o usa otra tarjeta.";
    }
    // Recusas do banco do cliente (ou bloqueio preventivo): orientação clara em espanhol.
    var BANK = {
      insufficient_funds: "Tu tarjeta no tiene saldo o límite suficiente para este pago. Prueba con otra tarjeta o inténtalo más tarde.",
      transaction_not_allowed: "Tu tarjeta no está habilitada para este tipo de compra. Habilita las compras internacionales y por internet en la app de tu banco, o usa otra tarjeta.",
      card_not_supported: "Tu tarjeta no está habilitada para este tipo de compra. Habilita las compras internacionales y por internet en la app de tu banco, o usa otra tarjeta.",
      do_not_honor: "Tu banco rechazó el pago. Habilita las compras internacionales en la app de tu banco o llama a tu banco para autorizarlo, o usa otra tarjeta.",
      generic_decline: "Tu banco rechazó el pago. Habilita las compras internacionales en la app de tu banco o llama a tu banco para autorizarlo, o usa otra tarjeta.",
      card_declined: "Tu banco rechazó el pago. Habilita las compras internacionales en la app de tu banco o llama a tu banco para autorizarlo, o usa otra tarjeta.",
      card_velocity_exceeded: "Tu tarjeta superó el límite de compras permitido por tu banco. Prueba con otra tarjeta o inténtalo más tarde.",
      expired_card: "Tu tarjeta está vencida. Usa otra tarjeta.",
      incorrect_cvc: "El código de seguridad (CVC) no es correcto. Revísalo e inténtalo de nuevo.",
      invalid_cvc: "El código de seguridad (CVC) no es correcto. Revísalo e inténtalo de nuevo.",
      incorrect_number: "El número de la tarjeta no es correcto. Revísalo e inténtalo de nuevo.",
      invalid_expiry_month: "La fecha de vencimiento no es correcta. Revísala e inténtalo de nuevo.",
      invalid_expiry_year: "La fecha de vencimiento no es correcta. Revísala e inténtalo de nuevo.",
    };
    var decline = (err && (err.declineCode || err.decline_code)) || "";
    if (BANK[decline]) return BANK[decline];
    if (BANK[code]) return BANK[code];
    return msg || fallback;
  }

  function showError(msg) {
    var el = $("error");
    el.textContent = msg || "";
    el.classList.toggle("show", Boolean(msg));
  }

  function setPay(text, enabled, loading) {
    $("pay-label").innerHTML = (loading ? '<span class="loader"></span>' : "") + text;
    $("pay").disabled = !enabled;
  }

  function refreshPay() {
    if (state.busy) return;
    var label = state.totalText ? "PAGAR " + state.totalText + " Y RECIBIR MI ACCESO" : "PAGAR Y RECIBIR MI ACCESO";
    // canConfirm só fica true depois que o e-mail é enviado à sessão; a validação final
    // dos campos do cartão acontece em actions.confirm(), que devolve o erro amigável.
    setPay(label, Boolean(state.actions));
  }

  function syncEmail() {
    var v = $("email").value.trim();
    if (!state.actions || !validEmail(v) || v === state.sentEmail) return;
    state.sentEmail = v;
    Promise.resolve(state.actions.updateEmail(v)).then(function (r) {
      if (r && r.type === "error") {
        state.sentEmail = "";
        showError(r.error.message);
      }
    });
  }

  function renderSummary() {
    var p = state.cfg.products;
    var lines = [{ n: p.main.name, a: p.main.amount }];
    if (state.bump) lines.push({ n: p.bump.name, a: p.bump.amount });
    $("summary-lines").innerHTML = "";
    lines.forEach(function (l) {
      var row = document.createElement("div");
      row.className = "summary-item";
      var a = document.createElement("span");
      a.textContent = l.n;
      var b = document.createElement("span");
      b.textContent = ECS.money(l.a);
      row.appendChild(a);
      row.appendChild(b);
      $("summary-lines").appendChild(row);
    });
    // Valor de referência; o total oficial vem da sessão Stripe (evento "change").
    var est = lines.reduce(function (s, l) {
      return s + l.a;
    }, 0);
    if (!state.totalText) $("total").textContent = ECS.money(est);
  }

  // Com moeda local, as linhas do resumo mostram os valores convertidos pela Stripe.
  function renderLocalLines(session) {
    var items = session.lineItems || [];
    if (!items.length) return;
    $("summary-lines").innerHTML = "";
    items.forEach(function (it) {
      var row = document.createElement("div");
      row.className = "summary-item";
      var a = document.createElement("span");
      a.textContent = it.name || "";
      var b = document.createElement("span");
      b.textContent = (it.total && it.total.amount) || "";
      row.appendChild(a);
      row.appendChild(b);
      $("summary-lines").appendChild(row);
    });
  }

  // Preço do Devocional na moeda escolhida pela Stripe (moeda local).
  // Se já está no pedido, usa o valor da Stripe; senão estima pela taxa do produto principal.
  function renderBumpPrice(session, cur) {
    var p = state.cfg.products;
    var usd = "+ " + ECS.money(p.bump.amount);
    if (!state.local) { $("bump-price").textContent = usd; return; }
    try {
      var items = session.lineItems || [];
      var bumpItem = null, mainItem = null;
      items.forEach(function (it) {
        if (it.name === p.bump.name) bumpItem = it;
        else if (it.name === p.main.name) mainItem = it;
      });
      if (bumpItem && bumpItem.total && bumpItem.total.amount) {
        $("bump-price").textContent = "+ " + bumpItem.total.amount;
        return;
      }
      var mainMinor = mainItem && mainItem.total && mainItem.total.minorUnitsAmount;
      if (typeof mainMinor !== "number") { $("bump-price").textContent = usd; return; }
      var fmt = new Intl.NumberFormat("es", { style: "currency", currency: cur.toUpperCase() });
      var digits = fmt.resolvedOptions().maximumFractionDigits;
      var minor = Math.round((mainMinor * p.bump.amount) / p.main.amount);
      $("bump-price").textContent = "+ ≈ " + fmt.format(minor / Math.pow(10, digits));
    } catch (_) {
      $("bump-price").textContent = usd;
    }
  }

  function validEmail(v) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v) && v.length <= 254;
  }

  function onSessionChange(session) {
    state.canConfirm = Boolean(session.canConfirm);
    try {
      var t = session.total.total;
      var cur = String(session.currency || "usd").toLowerCase();
      state.local = cur !== "usd";
      // Em USD usa o formato da página; em moeda local usa o valor já formatado pela Stripe.
      state.totalText = !state.local && typeof t.minorUnitsAmount === "number" ? ECS.money(t.minorUnitsAmount) : t.amount;
      $("total").textContent = state.totalText;
      if (state.local) renderLocalLines(session);
      renderBumpPrice(session, cur);
    } catch (_) {}
    refreshPay();
  }

  function toggleBump(e) {
    var want = e.target.checked;
    if (!state.actions || !state.sessionId) {
      e.target.checked = state.bump;
      return;
    }
    showError("");
    $("bump-box").classList.add("busy");
    state.busy = true;
    setPay("Actualizando pedido…", false, true);
    state.actions
      .runServerUpdate(function () {
        return ECS.api("/api/update-bump", { method: "POST", body: { sessionId: state.sessionId, bump: want } });
      })
      .then(function (r) {
        if (r && r.type === "error") throw new Error((r.error && r.error.message) || "No pudimos actualizar tu pedido.");
        state.bump = want;
        state.totalText = "";
        if (want) {
          ECS.track(
            "AddToCart",
            { value: state.cfg.products.bump.amount / 100, currency: "USD", content_ids: [state.cfg.products.bump.sku], content_type: "product" },
            !state.cfg.testMode
          );
        }
        renderSummary();
        try {
          onSessionChange(state.actions.getSession());
        } catch (_) {}
      })
      .catch(function (err) {
        e.target.checked = state.bump;
        showError(err.message || "No pudimos actualizar tu pedido. Inténtalo de nuevo.");
      })
      .then(function () {
        state.busy = false;
        $("bump-box").classList.remove("busy");
        refreshPay();
      });
  }

  function trackPaymentInfo() {
    if (state.paymentInfoSent) return;
    // Uma vez por visita: o comprador tentou pagar (o Purchase só vem com o pagamento confirmado).
    state.paymentInfoSent = true;
    var p = state.cfg.products;
    var ids = [p.main.sku].concat(state.bump ? [p.bump.sku] : []);
    ECS.track(
      "AddPaymentInfo",
      { value: (p.main.amount + (state.bump ? p.bump.amount : 0)) / 100, currency: "USD", content_ids: ids, content_type: "product", num_items: ids.length },
      !state.cfg.testMode
    );
  }

  // Apple Pay / Google Pay: a carteira confirma o pagamento e já envia o e-mail do comprador.
  // Se ele digitou um e-mail válido na página, esse é o que vale para o acesso.
  function onExpressConfirm(event) {
    showError("");
    if (!state.actions) return;
    trackPaymentInfo();
    var email = $("email").value.trim();
    var pre = validEmail(email) && email !== state.sentEmail ? state.actions.updateEmail(email) : null;
    if (validEmail(email)) state.sentEmail = email;
    Promise.resolve(pre)
      .then(function (r) {
        if (r && r.type === "error") throw new Error(r.error.message);
        return state.actions.confirm({ expressCheckoutConfirmEvent: event });
      })
      .then(function (r) {
        if (r && r.type === "error") throw r.error;
      })
      .catch(function (err) {
        showError(friendlyError(err, "No pudimos completar el pago con tu billetera. Inténtalo de nuevo o paga con tarjeta."));
      });
  }

  function submit(e) {
    e.preventDefault();
    showError("");
    var emailEl = $("email");
    var email = emailEl.value.trim();
    if (!validEmail(email)) {
      emailEl.setAttribute("aria-invalid", "true");
      emailEl.focus();
      return showError("Ingresa un correo electrónico válido para recibir tu acceso.");
    }
    emailEl.removeAttribute("aria-invalid");
    if (!state.actions) return;
    trackPaymentInfo();
    state.busy = true;
    setPay("Procesando pago…", false, true);
    Promise.resolve(state.actions.updateEmail(email))
      .then(function (r) {
        if (r && r.type === "error") throw new Error(r.error.message);
        return state.actions.confirm();
      })
      .then(function (r) {
        // Sucesso: a Stripe redireciona para /oferta.html. Só voltamos aqui em caso de erro.
        if (r && r.type === "error") throw r.error;
      })
      .catch(function (err) {
        showError(friendlyError(err, "No pudimos procesar el pago. Revisa los datos de tu tarjeta."));
        state.busy = false;
        refreshPay();
      });
  }

  function init() {
    if (typeof Stripe !== "function") {
      setPay("Pago no disponible", false);
      return showError("No pudimos cargar el sistema de pago. Revisa tu conexión y recarga la página.");
    }
    var tracking = ECS.captureTracking();
    ECS.api("/api/config")
      .then(function (cfg) {
        state.cfg = cfg;
        $("test-banner").hidden = !cfg.testMode;
        $("main-name").textContent = cfg.products.main.name;
        $("bump-name").textContent = cfg.products.bump.name;
        $("bump-price").textContent = "+ " + ECS.money(cfg.products.bump.amount);
        $("bump").checked = false; // order bump sempre desmarcado por padrão
        renderSummary();

        var stripe = Stripe(cfg.publishableKey, { locale: "es" });
        var secret = ECS.api("/api/checkout-session", { method: "POST", body: { bump: false, tracking: tracking, testLocation: cfg.testMode ? (new URLSearchParams(location.search).get("test_location") || "").toUpperCase() || undefined : undefined } }).then(function (j) {
          state.sessionId = j.sessionId;
          // Mesmo eventId do envio pelo servidor: o Meta junta os dois e conta um só.
          ECS.track(
            "InitiateCheckout",
            { value: cfg.products.main.amount / 100, currency: "USD", content_ids: [cfg.products.main.sku], content_type: "product", num_items: 1 },
            !cfg.testMode,
            j.icEventId
          );
          return j.clientSecret;
        });
        var checkout = stripe.initCheckoutElementsSdk({
          clientSecret: secret,
          adaptivePricing: { allowed: Boolean(cfg.adaptivePricing) },
          elementsOptions: {
            appearance: {
              theme: "night",
              variables: { colorPrimary: "#e9c879", colorBackground: "#0a1a30", colorText: "#f7f2e9", colorDanger: "#ffb4a8", borderRadius: "10px", fontFamily: "DM Sans, system-ui, sans-serif" },
            },
          },
        });
        state.checkout = checkout;
        checkout.on("change", onSessionChange);
        if (cfg.adaptivePricing) {
          // A Stripe exige o seletor de moeda quando o preço local está ligado.
          $("currency-selector").hidden = false;
          checkout.createCurrencySelectorElement().mount("#currency-selector");
        }
        // Nome do titular sempre visível: ajuda o banco e o antifraude da Stripe a aprovar.
        // País (e CEP quando o banco usa, ex.: EUA) continuam no modo automático da Stripe.
        // Botões de carteira no topo. Só aparecem se o aparelho tiver Apple Pay ou Google Pay.
        var express = checkout.createExpressCheckoutElement({
          paymentMethods: { applePay: "auto", googlePay: "auto", link: "never", paypal: "never", amazonPay: "never", klarna: "never" },
          buttonType: { applePay: "buy", googlePay: "buy" },
          buttonHeight: 48,
        });
        express.on("ready", function (ev) {
          var pm = (ev && ev.availablePaymentMethods) || {};
          $("express-wrap").hidden = !(pm.applePay || pm.googlePay);
        });
        express.on("confirm", onExpressConfirm);
        express.mount("#express-checkout");
        checkout.createPaymentElement({ fields: { billingDetails: { name: "always" } } }).mount("#payment-element");
        return checkout.loadActions();
      })
      .then(function (res) {
        if (!res || res.type === "error") throw new Error((res && res.error && res.error.message) || "No pudimos iniciar el pago.");
        state.actions = res.actions;
        onSessionChange(state.actions.getSession());
      })
      .catch(function (err) {
        setPay("Pago no disponible", false);
        showError(err.message || "No pudimos iniciar el pago. Recarga la página.");
      });

    $("bump").addEventListener("change", toggleBump);
    $("email").addEventListener("change", syncEmail);
    $("email").addEventListener("blur", syncEmail);
    $("checkout-form").addEventListener("submit", submit);
  }

  init();
})();
