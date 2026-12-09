"use strict";
// POST /api/upsell  { sessionId, consent: true }
//   Cobra a oferta de US$17 no cartão salvo da compra original, com o cliente presente.
//   Exige consentimento explícito e compra original paga dentro da janela da oferta.
//   Se o banco exigir 3DS, devolve clientSecret para stripe.handleNextAction().
// GET /api/upsell?session_id=cs_...&payment_intent=pi_...
//   Confere o resultado após a autenticação 3DS.
const { handler, readJson, rateLimit, HttpError, getQuery, requireSessionId, requirePaymentIntentId } = require("./_lib/http");
const { PRODUCTS, UPSELL_WINDOW_SECONDS, CURRENCY } = require("./_lib/config");
const { stripe } = require("./_lib/stripe");
const { isPaidSession } = require("./_lib/order");
const { sanitizeTracking } = require("./_lib/tracking");

const DECLINED_MSG = "Tu banco no aprobó el pago adicional. Tu compra original no se ve afectada.";

function view(pi) {
  if (pi.status === "succeeded") return { status: "succeeded", paymentIntentId: pi.id };
  if (pi.status === "requires_action") return { status: "requires_action", clientSecret: pi.client_secret, paymentIntentId: pi.id };
  if (pi.status === "processing") return { status: "processing", paymentIntentId: pi.id };
  return { status: "failed", error: DECLINED_MSG, paymentIntentId: pi.id };
}

async function loadOriginal(sessionId) {
  const session = await stripe().checkout.sessions.retrieve(sessionId, { expand: ["payment_intent"] });
  if (!session.metadata || session.metadata.kind !== "checkout" || !isPaidSession(session)) {
    throw new HttpError(403, "No encontramos una compra confirmada para esta oferta.", "original_not_paid");
  }
  const pi = session.payment_intent;
  if (!pi || typeof pi !== "object" || pi.status !== "succeeded") {
    throw new HttpError(403, "No encontramos una compra confirmada para esta oferta.", "original_not_paid");
  }
  return { session, pi };
}

async function post(req) {
  await rateLimit(req, "upsell", 6, 60);
  const body = await readJson(req);
  const sessionId = requireSessionId(body.sessionId);
  if (body.consent !== true) {
    throw new HttpError(400, "Debes confirmar que autorizas el cargo adicional.", "consent_required");
  }
  const { session, pi } = await loadOriginal(sessionId);
  const s = stripe();

  // Já existe um upsell para esta compra? Reaproveita (evita cobrança dupla).
  if (pi.metadata && pi.metadata.upsell_payment_intent) {
    const existing = await s.paymentIntents.retrieve(pi.metadata.upsell_payment_intent);
    if (existing.status !== "requires_payment_method" && existing.status !== "canceled") return view(existing);
  }

  const nowS = Math.floor(Date.now() / 1000);
  if (nowS - session.created > UPSELL_WINDOW_SECONDS) {
    throw new HttpError(410, "Esta oferta ya expiró.", "upsell_expired");
  }
  const customer = typeof session.customer === "string" ? session.customer : session.customer && session.customer.id;
  const paymentMethod = typeof pi.payment_method === "string" ? pi.payment_method : pi.payment_method && pi.payment_method.id;
  if (!customer || !paymentMethod) {
    throw new HttpError(409, "No es posible completar la compra con un clic. Contacta a soporte.", "no_saved_method");
  }

  const tracking = sanitizeTracking(session.metadata);
  let upsell;
  try {
    upsell = await s.paymentIntents.create(
      {
        amount: PRODUCTS.upsell.amount,
        currency: CURRENCY,
        customer,
        payment_method: paymentMethod,
        // API endive: payment_method_types não é mais aceito. Sem redirecionamentos:
        // o cartão salvo é cobrado aqui e o 3DS (se exigido) roda via stripe.handleNextAction.
        automatic_payment_methods: { enabled: true, allow_redirects: "never" },
        confirm: true,
        off_session: false, // cliente presente: o banco pode pedir 3DS
        description: PRODUCTS.upsell.name,
        receipt_email: (session.customer_details && session.customer_details.email) || undefined,
        metadata: {
          kind: "upsell",
          sku: PRODUCTS.upsell.id,
          original_session: session.id,
          original_payment_intent: pi.id,
          consent: "checkbox_oferta",
          ...tracking,
        },
      },
      // Parâmetros 100% determinísticos: um clique repetido devolve o MESMO pagamento.
      { idempotencyKey: `upsell-v1-${session.id}` },
    );
  } catch (err) {
    if (err && err.type === "StripeCardError") {
      const failedPi = err.payment_intent || (err.raw && err.raw.payment_intent);
      if (failedPi && failedPi.id) {
        await s.paymentIntents.update(pi.id, { metadata: { upsell_payment_intent: failedPi.id } }).catch(() => {});
      }
      return { status: "failed", error: DECLINED_MSG };
    }
    throw err;
  }
  await s.paymentIntents.update(pi.id, { metadata: { upsell_payment_intent: upsell.id, upsell_consent_at: new Date().toISOString() } });
  return view(upsell);
}

async function get(req) {
  await rateLimit(req, "upsell-status", 30, 60);
  const q = getQuery(req);
  const sessionId = requireSessionId(q.session_id);
  const piId = requirePaymentIntentId(q.payment_intent);
  const up = await stripe().paymentIntents.retrieve(piId);
  if (!up.metadata || up.metadata.kind !== "upsell" || up.metadata.original_session !== sessionId) {
    throw new HttpError(404, "Pago no encontrado.", "not_found");
  }
  return view(up);
}

module.exports = handler(["GET", "POST"], (req) => (req.method === "POST" ? post(req) : get(req)));
