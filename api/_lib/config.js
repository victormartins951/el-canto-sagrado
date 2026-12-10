"use strict";
// Catálogo e configuração. TODOS os preços cobrados vêm daqui (servidor).
// O navegador só informa "quer o order bump: sim/não"; nunca envia valores.

const CURRENCY = "usd";

const PRODUCTS = {
  main: {
    id: "canto-sagrado",
    name: "El Canto Sagrado de San Miguel Arcángel",
    description: "Acceso digital inmediato",
    amount: 2700, // US$ 27,00
    deliveryEnv: "PRODUCT_URL_MAIN",
  },
  bump: {
    id: "devocional-7-dias",
    name: "Devocional 7 Días de Fe y Prosperidad",
    description: "Complemento opcional",
    amount: 490, // US$ 4,90
    deliveryEnv: "PRODUCT_URL_BUMP",
  },
  upsell: {
    id: "ritual-21-dias",
    name: "El Ritual de 21 Días de Fe y Abundancia",
    description: "Guía devocional digital",
    amount: 1700, // US$ 17,00
    deliveryEnv: "PRODUCT_URL_UPSELL",
  },
};

// Janela em que a oferta de 1 clique continua válida após a compra principal.
const UPSELL_WINDOW_SECONDS = 60 * 60;

function env(name, fallback = "") {
  const v = process.env[name];
  return typeof v === "string" && v.trim() !== "" ? v.trim() : fallback;
}

function siteUrl() {
  const raw = env("SITE_URL", "https://elcantodesanmiguel.online");
  return raw.replace(/\/+$/, "");
}

// Endereço público desta implantação (usado no return_url quando a página de
// checkout é servida pela própria Vercel, ex.: preview).
function selfUrl() {
  const branch = env("VERCEL_BRANCH_URL");
  if (branch) return `https://${branch}`;
  const url = env("VERCEL_URL");
  if (url) return `https://${url}`;
  return siteUrl();
}

function allowedOrigins() {
  const set = new Set();
  const add = (u) => {
    if (!u) return;
    try {
      const o = new URL(u.startsWith("http") ? u : `https://${u}`).origin;
      set.add(o);
    } catch (_) {
      /* ignora valores inválidos */
    }
  };
  add(siteUrl());
  try {
    const s = new URL(siteUrl());
    if (!s.hostname.startsWith("www.")) add(`${s.protocol}//www.${s.hostname}`);
  } catch (_) {}
  add(env("VERCEL_URL"));
  add(env("VERCEL_BRANCH_URL"));
  add(env("VERCEL_PROJECT_PRODUCTION_URL"));
  env("ALLOWED_ORIGINS")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .forEach(add);
  if (env("NODE_ENV") !== "production" && env("ALLOW_LOCALHOST") === "1") {
    add("http://localhost:3000");
    add("http://127.0.0.1:3000");
  }
  return set;
}

function lineItemsFor({ bump }) {
  const items = [PRODUCTS.main];
  if (bump) items.push(PRODUCTS.bump);
  return items;
}

function priceData(product) {
  return {
    currency: CURRENCY,
    unit_amount: product.amount,
    product_data: {
      name: product.name,
      description: product.description,
      metadata: { sku: product.id },
    },
  };
}

function productBySku(sku) {
  return Object.values(PRODUCTS).find((p) => p.id === sku) || null;
}

function isTestKey() {
  return env("STRIPE_SECRET_KEY").startsWith("sk_test_");
}

// Adaptive Pricing (moeda local). Só ligar depois de ativado no painel da Stripe.
function adaptivePricingEnabled() {
  return env("ADAPTIVE_PRICING") === "1";
}

module.exports = {
  CURRENCY,
  adaptivePricingEnabled,
  PRODUCTS,
  UPSELL_WINDOW_SECONDS,
  env,
  siteUrl,
  selfUrl,
  allowedOrigins,
  lineItemsFor,
  priceData,
  productBySku,
  isTestKey,
};
