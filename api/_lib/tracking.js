"use strict";
// Parâmetros de rastreamento aceitos do navegador (UTM, UTMify src/sck, cliques de anúncios).
// São guardados nos metadados da Checkout Session/PaymentIntent para atribuição.
const TRACKING_KEYS = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_content",
  "utm_term",
  "utm_id",
  "src",
  "sck",
  "fbclid",
  "gclid",
  "ttclid",
  "kwai_click_id",
  "fbp",
  "fbc",
];

const MAX_LEN = 200; // Stripe aceita até 500 caracteres por valor de metadata.

function sanitizeTracking(input) {
  const out = {};
  if (!input || typeof input !== "object") return out;
  for (const k of TRACKING_KEYS) {
    const v = input[k];
    if (typeof v !== "string") continue;
    // remove caracteres de controle e limita o tamanho
    const clean = v.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, MAX_LEN);
    if (clean) out[k] = clean;
  }
  return out;
}

function trackingFromMetadata(md) {
  const out = {};
  for (const k of TRACKING_KEYS) if (md && md[k]) out[k] = md[k];
  return out;
}

module.exports = { TRACKING_KEYS, sanitizeTracking, trackingFromMetadata };
