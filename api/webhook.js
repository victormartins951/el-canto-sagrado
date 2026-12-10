"use strict";
// POST /api/webhook — eventos da Stripe.
// - Assinatura validada sobre o CORPO BRUTO (req.body nunca é acessado aqui).
// - Idempotência: por evento (evt:<id>) e por pagamento (fulfilled:<pi>, + metadata na Stripe).
// - Só entrega com pagamento aprovado (payment_status=paid / PaymentIntent succeeded).
const { readRaw, send } = require("./_lib/http");
const { env, PRODUCTS } = require("./_lib/config");
const { stripe } = require("./_lib/stripe");
const store = require("./_lib/store");
const { sessionSkus, expectedTotal, isPaidSession } = require("./_lib/order");
const { trackingFromMetadata } = require("./_lib/tracking");
const { fulfill, DeliveryBlockedError, RetryLaterError } = require("./_lib/fulfillment");

const MAX_BODY = 512 * 1024;

async function handleCheckoutSession(sessionObj, eventType) {
  const s = stripe();
  // Busca a versão atual na API (não confia só no payload do evento).
  const session = await s.checkout.sessions.retrieve(sessionObj.id);
  if (!session.metadata || session.metadata.kind !== "checkout") return "ignored_not_ours";
  if (!isPaidSession(session)) {
    console.log("[webhook] sessão ainda sem pagamento aprovado", session.id, session.payment_status, eventType);
    return "not_paid_yet";
  }
  const piId = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent && session.payment_intent.id;
  const { skus } = await sessionSkus(session.id);
  const expected = expectedTotal(skus);
  if (!skus.length || expected !== session.amount_total || session.currency !== "usd") {
    console.error("[webhook] ALERTA valor divergente do catálogo", session.id, session.amount_total, expected, session.currency);
    await s.paymentIntents.update(piId, { metadata: { fulfillment_status: "blocked", fulfillment_blocked_reason: "valor_divergente" } });
    throw new DeliveryBlockedError(["valor_divergente"]);
  }
  const cd = session.customer_details || {};
  const r = await fulfill({
    kind: "checkout",
    eventId: session.id, // mesmo eventID do Purchase do navegador
    paymentIntentId: piId,
    skus,
    email: cd.email,
    name: cd.name,
    country: cd.address && cd.address.country,
    amount: session.amount_total,
    created: session.created,
    livemode: session.livemode,
    tracking: trackingFromMetadata(session.metadata),
    orderRef: session.id.slice(-12),
  });
  return r.status;
}

async function handleUpsellIntent(piObj) {
  const s = stripe();
  const pi = await s.paymentIntents.retrieve(piObj.id);
  if (!pi.metadata || pi.metadata.kind !== "upsell") return "ignored_not_upsell";
  if (pi.status !== "succeeded") return "not_paid_yet";
  if (pi.amount !== PRODUCTS.upsell.amount || pi.currency !== "usd") {
    console.error("[webhook] ALERTA upsell com valor divergente", pi.id, pi.amount, pi.currency);
    throw new DeliveryBlockedError(["valor_divergente"]);
  }
  const original = await s.checkout.sessions.retrieve(pi.metadata.original_session);
  if (!isPaidSession(original)) throw new DeliveryBlockedError(["compra_original_nao_paga"]);
  const cd = original.customer_details || {};
  const r = await fulfill({
    kind: "upsell",
    eventId: pi.id, // mesmo eventID do Purchase do navegador
    paymentIntentId: pi.id,
    skus: [PRODUCTS.upsell.id],
    email: cd.email,
    name: cd.name,
    country: cd.address && cd.address.country,
    amount: pi.amount,
    created: pi.created,
    livemode: pi.livemode,
    tracking: trackingFromMetadata(pi.metadata),
    orderRef: pi.id.slice(-12),
  });
  return r.status;
}

async function route(event) {
  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded":
      return handleCheckoutSession(event.data.object, event.type);
    case "payment_intent.succeeded":
      return handleUpsellIntent(event.data.object);
    case "checkout.session.async_payment_failed":
    case "payment_intent.payment_failed": {
      const o = event.data.object;
      const err = o.last_payment_error;
      console.log("[webhook] pagamento falhou", o.id, err ? err.code || err.decline_code : "");
      return "logged_failure";
    }
    default:
      return "ignored_event";
  }
}

module.exports = async (req, res) => {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return send(res, 405, { error: "method_not_allowed" });
  }
  const secret = env("STRIPE_WEBHOOK_SECRET");
  if (!secret) {
    console.error("[webhook] STRIPE_WEBHOOK_SECRET não configurado");
    return send(res, 500, { error: "not_configured" });
  }

  let event;
  try {
    const raw = await readRaw(req, MAX_BODY);
    const sig = req.headers["stripe-signature"];
    if (!sig) throw new Error("sem cabeçalho stripe-signature");
    event = stripe().webhooks.constructEvent(raw, sig, secret);
  } catch (err) {
    console.warn("[webhook] assinatura inválida:", err.message);
    return send(res, 400, { error: "invalid_signature" });
  }

  const evtKey = `evt:${event.id}`;
  if (await store.get(evtKey)) {
    console.log("[webhook] evento duplicado ignorado", event.id, event.type);
    return send(res, 200, { received: true, duplicate: true });
  }

  try {
    const result = await route(event);
    await store.set(evtKey, result, 60 * 60 * 24 * 30);
    console.log("[webhook]", event.type, event.id, "->", result);
    return send(res, 200, { received: true, result });
  } catch (err) {
    if (err instanceof DeliveryBlockedError) {
      console.error("[webhook] BLOQUEIO DE ENTREGA", event.id, err.reasons.join(", "));
      return send(res, 500, { error: "delivery_blocked", reasons: err.reasons });
    }
    if (err instanceof RetryLaterError) {
      console.warn("[webhook] tentar novamente depois:", event.id, err.message);
      return send(res, 503, { error: "retry_later" });
    }
    console.error("[webhook] erro", event.id, event.type, err && err.message);
    return send(res, 500, { error: "internal" });
  }
};
