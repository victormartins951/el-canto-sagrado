"use strict";
// POST /api/checkout-session  { bump?: boolean, tracking?: {utm_*...} }
// Cria a Checkout Session (ui_mode "elements") com preços definidos no servidor.
const { handler, readJson, rateLimit, HttpError } = require("./_lib/http");
const { lineItemsFor, priceData, allowedOrigins, selfUrl, CURRENCY, adaptivePricingEnabled, isTestKey } = require("./_lib/config");
const { sanitizeTracking } = require("./_lib/tracking");
const { stripe } = require("./_lib/stripe");
const { sendMetaInitiateCheckout } = require("./_lib/meta");
const crypto = require("crypto");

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
  // Só com chave de teste: simula o país do comprador para testar a moeda local
  // (e-mail "+location_XX" documentado pela Stripe). Ignorado em produção.
  const testLocation =
    isTestKey() && typeof body.testLocation === "string" && /^[A-Z]{2}$/.test(body.testLocation) ? body.testLocation : null;

  const items = lineItemsFor({ bump });
  // InitiateCheckout também pelo servidor (API de Conversões), em paralelo com a Stripe.
  // O navegador dispara o pixel com o mesmo eventId e o Meta conta um só.
  const icEventId = "ic_" + crypto.randomUUID();
  const metaIc = sendMetaInitiateCheckout({
    eventId: icEventId,
    livemode: !isTestKey(),
    amount: items.reduce((n, p) => n + p.amount, 0),
    skus: items.map((p) => p.id),
    tracking,
  });

  const session = await stripe().checkout.sessions.create({
    ui_mode: "elements",
    mode: "payment",
    currency: CURRENCY,
    line_items: items.map((p) => ({ price_data: priceData(p), quantity: 1 })),
    // API 2026-09-30+: payment_method_types foi substituído por allowed_payment_method_types.
    // Cartão (inclui Apple Pay/Google Pay) e Link: todos reutilizáveis, o que mantém o upsell de 1 clique.
    allowed_payment_method_types: ["card", "link"],
    // Preço na moeda local do comprador (MX, CO, CL, CR…). Desligado por padrão: liga com ADAPTIVE_PRICING=1.
    adaptive_pricing: { enabled: adaptivePricingEnabled() },
    customer_creation: "always",
    ...(testLocation ? { customer_email: `teste+location_${testLocation}@example.com` } : {}),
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

  const icStatus = await metaIc;
  if (icStatus !== "sent" && icStatus !== "skipped_no_ids") console.info("[meta] InitiateCheckout", icStatus);
  return { clientSecret: session.client_secret, sessionId: session.id, icEventId };
});
