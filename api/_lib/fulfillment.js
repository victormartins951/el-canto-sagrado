"use strict";
// Entrega dos produtos após pagamento CONFIRMADO pela Stripe (chamado só pelo webhook).
// Idempotente: cada PaymentIntent é entregue uma única vez, mesmo com webhooks repetidos.
// Se faltar material ou serviço de e-mail, a entrega é BLOQUEADA (não simula sucesso):
// o webhook responde 500 e a Stripe tenta de novo automaticamente por até 3 dias.

const { env, PRODUCTS, productBySku } = require("./config");
const { sendMetaPurchase } = require("./meta");
const store = require("./store");
const { stripe } = require("./stripe");

class DeliveryBlockedError extends Error {
  constructor(reasons) {
    super(`entrega bloqueada: ${reasons.join(", ")}`);
    this.reasons = reasons;
  }
}
class RetryLaterError extends Error {}

function deliveryUrlFor(sku) {
  const p = productBySku(sku);
  if (!p) return "";
  const url = env(p.deliveryEnv);
  return /^https:\/\//i.test(url) ? url : "";
}

// Links de acesso para os itens pagos (usado na página de obrigado e no e-mail).
function deliveryLinks(skus) {
  return skus.map((sku) => {
    const p = productBySku(sku);
    return { sku, name: p ? p.name : sku, url: deliveryUrlFor(sku) || null };
  });
}

// DELIVERY_MODE=members: a área de membros (membros.elcantodesanmiguel.online) libera o acesso e envia
// o e-mail a partir do mesmo pagamento. Aqui não se envia e-mail de entrega, para o cliente não receber dois.
function deliveryByMembers() {
  return env("DELIVERY_MODE") === "members";
}

function readiness(skus) {
  const reasons = [];
  for (const sku of skus) {
    const p = productBySku(sku);
    if (!p) reasons.push(`produto_desconhecido:${sku}`);
    else if (!deliveryByMembers() && !deliveryUrlFor(sku)) reasons.push(`material_ausente:${p.deliveryEnv}`);
  }
  if (!deliveryByMembers() && (!env("RESEND_API_KEY") || !env("EMAIL_FROM"))) reasons.push("email_nao_configurado:RESEND_API_KEY/EMAIL_FROM");
  return reasons;
}

function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

function emailHtml({ name, links, orderRef }) {
  const items = links
    .map(
      (l) =>
        `<tr><td style="padding:12px 0;border-bottom:1px solid #e9c87944"><strong style="color:#07162b">${esc(l.name)}</strong><br><a href="${esc(l.url)}" style="display:inline-block;margin-top:8px;background:#d5a84e;color:#182033;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:700">Acceder ahora</a></td></tr>`,
    )
    .join("");
  return `<!doctype html><html lang="es"><body style="margin:0;background:#f7f2e9;font-family:Arial,sans-serif;color:#1d2a3d">
<table role="presentation" width="100%" style="max-width:560px;margin:0 auto;background:#fff">
<tr><td style="background:#07162b;color:#e9c879;text-align:center;padding:22px;font-size:16px;letter-spacing:2px">✦ EL CANTO SAGRADO ✦</td></tr>
<tr><td style="padding:26px">
<h1 style="font-size:22px;margin:0 0 12px;color:#07162b">¡Gracias por tu compra${name ? `, ${esc(name)}` : ""}!</h1>
<p>Tu pago fue confirmado. Aquí tienes el acceso a tus contenidos:</p>
<table role="presentation" width="100%">${items}</table>
<p style="font-size:13px;color:#5b6575;margin-top:22px">Referencia del pedido: ${esc(orderRef)}<br>¿Necesitas ayuda? Responde a este correo o visita <a href="${esc(env("SITE_URL", "https://elcantodesanmiguel.online"))}/soporte.html">nuestra página de soporte</a>.</p>
</td></tr></table></body></html>`;
}

async function sendEmail({ to, name, links, orderRef, idempotencyKey }) {
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env("RESEND_API_KEY")}`,
      "Content-Type": "application/json",
      "Idempotency-Key": idempotencyKey,
    },
    body: JSON.stringify({
      from: env("EMAIL_FROM"),
      to: [to],
      reply_to: env("EMAIL_REPLY_TO") || undefined,
      subject: "Tu acceso a El Canto Sagrado ✦",
      html: emailHtml({ name, links, orderRef }),
    }),
  });
  if (!r.ok) {
    const txt = (await r.text()).slice(0, 300);
    throw new RetryLaterError(`resend http ${r.status}: ${txt}`);
  }
}

function utcStamp(unixSeconds) {
  return new Date(unixSeconds * 1000).toISOString().replace("T", " ").slice(0, 19);
}

// Envio opcional do pedido para a UTMify (API de pedidos). Falha aqui não bloqueia a entrega.
async function sendUtmify(order) {
  const token = env("UTMIFY_API_TOKEN");
  if (!token) return "skipped";
  const t = order.tracking || {};
  const body = {
    orderId: order.paymentIntentId,
    platform: "Stripe",
    paymentMethod: "credit_card",
    status: "paid",
    createdAt: utcStamp(order.created),
    approvedDate: utcStamp(order.created),
    refundedAt: null,
    customer: { name: order.name || "", email: order.email || "", phone: null, document: null, country: order.country || undefined },
    products: order.skus.map((sku) => {
      const p = productBySku(sku);
      return { id: sku, name: p ? p.name : sku, planId: null, planName: null, quantity: 1, priceInCents: p ? p.amount : 0 };
    }),
    trackingParameters: {
      src: t.src || null,
      sck: t.sck || null,
      utm_source: t.utm_source || null,
      utm_campaign: t.utm_campaign || null,
      utm_medium: t.utm_medium || null,
      utm_content: t.utm_content || null,
      utm_term: t.utm_term || null,
    },
    commission: {
      totalPriceInCents: order.amount,
      gatewayFeeInCents: order.feeInCents || 0,
      userCommissionInCents: order.amount - (order.feeInCents || 0),
      currency: "USD",
    },
    isTest: !order.livemode,
  };
  try {
    const r = await fetch("https://api.utmify.com.br/api-credentials/orders", {
      method: "POST",
      headers: { "x-api-token": token, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!r.ok) {
      console.error("[utmify] falha", r.status, (await r.text()).slice(0, 200));
      return "failed";
    }
    return "sent";
  } catch (e) {
    console.error("[utmify] erro", e.message);
    return "failed";
  }
}

/**
 * order: { paymentIntentId, skus[], email, name, country, amount, created, livemode, tracking, kind, orderRef }
 * Retorna { status: 'delivered' | 'already_delivered' }.
 * Lança DeliveryBlockedError (falta material/serviço) ou RetryLaterError (concorrência/falha temporária).
 */
async function fulfill(order) {
  const pi = order.paymentIntentId;
  const doneKey = `fulfilled:${pi}`;

  if (await store.get(doneKey)) return { status: "already_delivered" };
  // Fallback persistente quando não há Redis: metadados do PaymentIntent na Stripe.
  const current = await stripe().paymentIntents.retrieve(pi);
  if (current.metadata && current.metadata.fulfilled_at) {
    await store.set(doneKey, current.metadata.fulfilled_at);
    return { status: "already_delivered" };
  }
  if (current.status !== "succeeded") {
    throw new RetryLaterError(`pagamento ${pi} ainda não aprovado (status=${current.status})`);
  }

  const lockKey = `lock:fulfill:${pi}`;
  const got = await store.claim(lockKey, String(Date.now()), 120);
  if (!got) throw new RetryLaterError(`entrega de ${pi} já em andamento`);

  try {
    const reasons = readiness(order.skus);
    if (!order.email) reasons.push("email_do_cliente_ausente");
    if (reasons.length) {
      await stripe().paymentIntents.update(pi, {
        metadata: { fulfillment_status: "blocked", fulfillment_blocked_reason: reasons.join(";").slice(0, 490) },
      });
      throw new DeliveryBlockedError(reasons);
    }

    if (!deliveryByMembers()) {
      const links = deliveryLinks(order.skus);
      await sendEmail({ to: order.email, name: order.name, links, orderRef: order.orderRef || pi, idempotencyKey: `fulfill-${pi}` });
    }

    const utmify = await sendUtmify(order);
    const meta = await sendMetaPurchase(order);
    const at = new Date().toISOString();
    await stripe().paymentIntents.update(pi, {
      metadata: { fulfilled_at: at, fulfillment_status: deliveryByMembers() ? "delivered_by_members" : "delivered", fulfillment_blocked_reason: "", utmify_status: utmify, meta_capi_status: meta },
    });
    await store.set(doneKey, at);
    console.log("[fulfill] entregue", pi, order.kind, order.skus.join(","), "utmify:", utmify, "meta:", meta);
    return { status: "delivered" };
  } finally {
    await store.del(lockKey);
  }
}

module.exports = {
  fulfill,
  deliveryLinks,
  readiness,
  DeliveryBlockedError,
  RetryLaterError,
  emailHtml,
  PRODUCTS,
};
