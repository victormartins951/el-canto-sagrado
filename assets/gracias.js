/* Página final: mostra os acessos liberados (somente com pagamento confirmado) e dispara Purchase pendente. */
(function () {
  "use strict";
  var $ = function (id) {
    return document.getElementById(id);
  };
  var sessionId = ECS.qs("session_id");
  var upsellPi = ECS.qs("upsell");

  function problem(msg) {
    $("loading").hidden = true;
    $("problem").hidden = false;
    $("problem-msg").textContent = msg;
  }

  function load(attempt) {
    return ECS.api("/api/session-status?session_id=" + encodeURIComponent(sessionId)).then(function (s) {
      // Após upsell, o webhook pode levar alguns segundos: aguarda a confirmação do upsell.
      var waitingUpsell = upsellPi && s.paid && !(s.upsell && s.upsell.purchased);
      if ((waitingUpsell || (!s.paid && s.status === "complete")) && attempt < 6) {
        return new Promise(function (r) {
          setTimeout(r, 1500);
        }).then(function () {
          return load(attempt + 1);
        });
      }
      return s;
    });
  }

  if (!/^cs_(test|live)_/.test(sessionId)) return problem("Enlace inválido. Revisa tu correo o contacta a soporte.");

  load(0)
    .then(function (s) {
      if (!s.paid) return problem("Tu pago aún no fue confirmado. Si se realizó un cargo, recibirás tu acceso por correo en breve.");
      ECS.firePurchaseOnce(s.purchase, s.livemode);
      if (s.upsellPurchase) ECS.firePurchaseOnce(s.upsellPurchase, s.livemode);
      if (upsellPi && !(s.upsell && s.upsell.purchased)) {
        $("upsell-msg").hidden = false;
        $("upsell-msg").textContent = "Tu pago adicional está en verificación. Recibirás El Ritual de 21 Días por correo apenas se confirme.";
      }
      $("email").textContent = s.email || "tu correo";
      var list = $("access");
      (s.access || []).forEach(function (a) {
        var li = document.createElement("li");
        var name = document.createElement("strong");
        name.textContent = a.name;
        li.appendChild(name);
        if (a.url) {
          var link = document.createElement("a");
          link.href = a.url;
          link.target = "_blank";
          link.rel = "noopener noreferrer";
          link.textContent = "Acceder";
          li.appendChild(link);
        } else {
          var p = document.createElement("span");
          p.className = "muted";
          p.style.fontSize = "13px";
          p.textContent = "Llegará a tu correo";
          li.appendChild(p);
        }
        list.appendChild(li);
      });
      $("loading").hidden = true;
      $("content").hidden = false;
    })
    .catch(function (err) {
      problem(err.message);
    });
})();
