"use strict";
// API de Conversões do Meta: envia a Purchase também pelo servidor, com o MESMO event_id
// do evento do navegador (id da sessão ou do PaymentIntent do upsell). O Meta junta os dois
// e conta uma compra só. Sem e-mail, telefone, nome ou IP: só os cookies do pixel (_fbp/_fbc).
const { env, siteUrl } = require("./config");

function graphVersion() {
  return env("META_GRAPH_VERSION", "v23.0");
}

// META_PIXEL_IDS="111,222" + META_CAPI_TOKEN (ou META_CAPI_TOKEN_<pixel> para um token por pixel).
function metaTargets() {
  const ids = env("META_PIXEL_IDS")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => /^\d{5,20}$/.test(s));
  return ids
    .map((id) => ({ id, token: env(`META_CAPI_TOKEN_${id}`) || env("META_CAPI_TOKEN") }))
    .filter((t) => t.token);
}

function purchaseEvent(order) {
  const t = order.tracking || {};
  const fbc = t.fbc || (t.fbclid ? `fb.1.${order.created * 1000}.${t.fbclid}` : "");
  const userData = {};
  if (t.fbp) userData.fbp = t.fbp;
  if (fbc) userData.fbc = fbc;
  return {
    event_name: "Purchase",
    event_time: order.created,
    event_id: order.eventId,
    action_source: "website",
    event_source_url: `${siteUrl()}/checkout.html`,
    user_data: userData,
    custom_data: {
      value: order.amount / 100,
      currency: "USD",
      content_ids: order.skus,
      content_type: "product",
      num_items: order.skus.length,
    },
  };
}

// Falha aqui nunca bloqueia a entrega: só registra o motivo.
async function sendMetaPurchase(order) {
  const targets = metaTargets();
  if (!targets.length) return "skipped";
  const testCode = env("META_TEST_EVENT_CODE");
  if (!order.livemode && !testCode) return "skipped_test";
  if (!order.eventId) return "skipped_no_event_id";
  const event = purchaseEvent(order);
  if (!event.user_data.fbp && !event.user_data.fbc) return "skipped_no_ids";

  let ok = 0;
  for (const { id, token } of targets) {
    const body = { data: [event], access_token: token };
    if (testCode) body.test_event_code = testCode;
    try {
      const r = await fetch(`https://graph.facebook.com/${graphVersion()}/${id}/events`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (r.ok) ok++;
      else console.error("[meta] falha no pixel", id, r.status, (await r.text()).slice(0, 200));
    } catch (e) {
      console.error("[meta] erro no pixel", id, e.message);
    }
  }
  if (ok === targets.length) return "sent";
  return ok ? "partial" : "failed";
}

module.exports = { sendMetaPurchase, purchaseEvent, metaTargets };
