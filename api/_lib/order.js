"use strict";
const { PRODUCTS, productBySku } = require("./config");
const { stripe } = require("./stripe");

// Lê os itens realmente cobrados na Checkout Session (fonte confiável: a Stripe).
async function sessionSkus(sessionId) {
  const li = await stripe().checkout.sessions.listLineItems(sessionId, { limit: 10, expand: ["data.price.product"] });
  const skus = [];
  for (const item of li.data) {
    const product = item.price && item.price.product;
    const sku = product && typeof product === "object" && product.metadata ? product.metadata.sku : null;
    if (sku && productBySku(sku)) skus.push(sku);
    else console.error("[order] item sem sku conhecido na sessão", sessionId, item.id);
  }
  return { skus, lineItems: li.data };
}

// Confere se o total cobrado bate com o catálogo do servidor (defesa extra).
function expectedTotal(skus) {
  return skus.reduce((sum, sku) => sum + (productBySku(sku) ? productBySku(sku).amount : 0), 0);
}

function isPaidSession(session) {
  return session && session.status === "complete" && session.payment_status === "paid";
}

module.exports = { sessionSkus, expectedTotal, isPaidSession, PRODUCTS };
