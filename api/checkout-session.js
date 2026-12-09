"use strict";
// POST /api/checkout-session  { bump?: boolean, tracking?: {utm_*...} }
// Cria a Checkout Session (ui_mode "elements") com preços definidos no servidor.
const { handler, readJson, rateLimit, HttpError } = require("./_lib/http");
const { lineItemsFor, priceData, allowedOrigins, selfUrl, CURRENCY } = require("./_lib/config");
const { sanitizeTracking } = require("./_lib/tracking");
const { stripe } = require("./_lib/stripe");

function returnBase(req) {
  const origin = req.headers.origin;
  if (origin && allowedOrigins().has(origin)) return origin;
  return selfUrl();
}

module.exports = handler(["POST"], async (req) => {
  await rateLimit(req, "create-session", 15, 60);
  const body = await readJson(req);
  if (body.bump !== undefined && typeof body.bump !== "boolean") {
    throw new HttpError(400, "Datos inválidos.", "bad_bump");
  }
  // Qualquer campo de preço/valor enviado pelo navegador é ignorado de propósito.
  const bump = body.bump === true;
  const tracking = sanitizeTracking(body.tracking);

  const session = await stripe().checkout.sessions.create({
    ui_mode: "elements",
    mode: "payment",
    currency: CURRENCY,
    line_items: lineItemsFor({ bump }).map((p) => ({ price_data: priceData(p), quantity: 1 })),
    // API 2026-09-30+: payment_method_types foi substituído por allowed_payment_method_types.
    // Só cartão (inclui Apple Pay/Google Pay), para permitir o upsell de 1 clique.
    allowed_payment_method_types: ["card"],
    customer_creation: "always",
    // Guarda o cartão apenas para compras adicionais com o cliente PRESENTE e
    // consentimento explícito (oferta de 1 clique). A Stripe mostra o aviso de salvamento.
    payment_intent_data: {
      setup_future_usage: "on_session",
      metadata: { kind: "checkout", ...tracking },
    },
    metadata: { kind: "checkout", ...tracking },
    return_url: `${returnBase(req)}/oferta.html?session_id={CHECKOUT_SESSION_ID}`,
    locale: "es",
    expires_at: Math.floor(Date.now() / 1000) + 60 * 60 * 2,
  });

  return { clientSecret: session.client_secret, sessionId: session.id };
});
