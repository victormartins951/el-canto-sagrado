"use strict";
const { env } = require("./config");
const { HttpError } = require("./http");

let client = null;
let override = null;

function stripe() {
  if (override) return override;
  if (client) return client;
  const key = env("STRIPE_SECRET_KEY");
  if (!key) throw new HttpError(503, "El pago no está disponible en este momento.", "stripe_not_configured");
  if (key.startsWith("sk_live_") && env("ALLOW_LIVE_PAYMENTS") !== "1") {
    // Proteção extra: chave live só funciona com aprovação explícita (ALLOW_LIVE_PAYMENTS=1).
    console.error("[stripe] chave live configurada sem ALLOW_LIVE_PAYMENTS=1; pagamentos bloqueados.");
    throw new HttpError(503, "El pago no está disponible en este momento.", "live_not_approved");
  }
  const Stripe = require("stripe");
  client = new Stripe(key, { maxNetworkRetries: 2, timeout: 20000, appInfo: { name: "el-canto-sagrado-checkout" } });
  return client;
}

// Somente para testes automatizados.
function _setStripeForTests(s) {
  override = s;
}

module.exports = { stripe, _setStripeForTests };
