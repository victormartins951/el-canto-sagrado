"use strict";
// GET /api/config — dados públicos para montar o checkout (chave publicável e catálogo).
const { handler, rateLimit, HttpError } = require("./_lib/http");
const { PRODUCTS, env, adaptivePricingEnabled } = require("./_lib/config");

module.exports = handler(["GET"], async (req) => {
  await rateLimit(req, "config", 60, 60);
  const publishableKey = env("STRIPE_PUBLISHABLE_KEY");
  if (!/^pk_(test|live)_/.test(publishableKey)) {
    throw new HttpError(503, "El pago no está disponible en este momento.", "stripe_not_configured");
  }
  const view = (p) => ({ sku: p.id, name: p.name, description: p.description, amount: p.amount });
  return {
    publishableKey,
    testMode: publishableKey.startsWith("pk_test_"),
    currency: "usd",
    adaptivePricing: adaptivePricingEnabled(),
    products: { main: view(PRODUCTS.main), bump: view(PRODUCTS.bump), upsell: view(PRODUCTS.upsell) },
  };
});
