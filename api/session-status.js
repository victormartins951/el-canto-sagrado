"use strict";
// GET /api/session-status?session_id=cs_...
// Estado do pedido para as páginas de oferta/obrigado. Links de acesso só saem se a
// Stripe confirmar pagamento aprovado.
const { handler, rateLimit, getQuery, requireSessionId } = require("./_lib/http");
const { PRODUCTS, UPSELL_WINDOW_SECONDS, productBySku } = require("./_lib/config");
const { stripe } = require("./_lib/stripe");
const { sessionSkus, isPaidSession } = require("./_lib/order");
const { deliveryLinks } = require("./_lib/fulfillment");

function maskEmail(e) {
  if (!e || !e.includes("@")) return null;
  const [u, d] = e.split("@");
  return `${u.slice(0, 2)}${"*".repeat(Math.max(1, u.length - 2))}@${d}`;
}

async function upsellState(session, pi) {
  const nowS = Math.floor(Date.now() / 1000);
  const purchasedPi = pi && pi.metadata ? pi.metadata.upsell_payment_intent : "";
  let purchased = false;
  if (purchasedPi) {
    const up = await stripe().paymentIntents.retrieve(purchasedPi);
    purchased = up.status === "succeeded";
  }
  const pm = pi && pi.payment_method;
  const eligible =
    isPaidSession(session) &&
    !purchased &&
    Boolean(session.customer) &&
    Boolean(pm) &&
    nowS - session.created <= UPSELL_WINDOW_SECONDS;
  return { eligible, purchased, upsellPaymentIntent: purchased ? purchasedPi : null };
}

module.exports = handler(["GET"], async (req) => {
  await rateLimit(req, "session-status", 40, 60);
  const sessionId = requireSessionId(getQuery(req).session_id);
  const session = await stripe().checkout.sessions.retrieve(sessionId, { expand: ["payment_intent"] });
  if (!session.metadata || session.metadata.kind !== "checkout") {
    return { status: "invalid" };
  }
  const pi = typeof session.payment_intent === "object" ? session.payment_intent : null;
  const paid = isPaidSession(session);
  const { skus } = await sessionSkus(sessionId);
  const items = skus.map((sku) => ({ sku, name: productBySku(sku).name, amount: productBySku(sku).amount }));

  const out = {
    status: session.status,
    paymentStatus: session.payment_status,
    paid,
    livemode: session.livemode,
    currency: session.currency,
    amountTotal: session.amount_total,
    items,
    email: maskEmail(session.customer_details && session.customer_details.email),
  };
  if (!paid) return out;

  const up = await upsellState(session, pi);
  const accessSkus = up.purchased ? [...skus, PRODUCTS.upsell.id] : skus;
  out.access = deliveryLinks(accessSkus);
  out.fulfillment = (pi && pi.metadata && pi.metadata.fulfillment_status) || "pending";
  out.upsell = {
    eligible: up.eligible,
    purchased: up.purchased,
    product: { sku: PRODUCTS.upsell.id, name: PRODUCTS.upsell.name, amount: PRODUCTS.upsell.amount },
  };
  // Dados para o evento Purchase no navegador (event_id = id da sessão para deduplicar).
  out.purchase = { eventId: session.id, value: session.amount_total / 100, currency: "USD", contents: skus };
  if (up.purchased) {
    out.upsellPurchase = { eventId: up.upsellPaymentIntent, value: PRODUCTS.upsell.amount / 100, currency: "USD", contents: [PRODUCTS.upsell.id] };
  }
  return out;
});
