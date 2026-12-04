// Configuração por país.
// Cada país precisa de UMA CONTA Mercado Pago daquele país. As credenciais ficam nas
// variáveis de ambiente da Vercel (nunca no código):
//   MP_PUBLIC_KEY_MX / MP_ACCESS_TOKEN_MX / MP_WEBHOOK_SECRET_MX
//   MP_PUBLIC_KEY_CO / MP_ACCESS_TOKEN_CO / MP_WEBHOOK_SECRET_CO  ... etc.
// País sem credenciais cadastradas => o visitante vê o botão do checkout reserva
// (FALLBACK_CHECKOUT_URL, ex: link da Hotmart).

// PREÇOS NA MOEDA LOCAL. AJUSTE ANTES DE PUBLICAR.
// O valor cobrado vem SEMPRE daqui (servidor), nunca do navegador.
const PRODUCTS = {
  "canto-sagrado": {
    title: "El Canto Sagrado de San Miguel Arcángel",
    prices: {
      MX: 197, // MXN
      CO: 39900, // COP
      PE: 37, // PEN
      CL: 9900, // CLP
      AR: 9900, // ARS
      UY: 390, // UYU
    },
  },
};

const COUNTRIES = {
  MX: { currency: "MXN", locale: "es-MX" },
  CO: { currency: "COP", locale: "es-CO" },
  PE: { currency: "PEN", locale: "es-PE" },
  CL: { currency: "CLP", locale: "es-CL" },
  AR: { currency: "ARS", locale: "es-AR" },
  UY: { currency: "UYU", locale: "es-UY" },
};

function getCountryConfig(country) {
  const code = String(country || "").toUpperCase();
  const base = COUNTRIES[code];
  if (!base) return null;
  const publicKey = process.env[`MP_PUBLIC_KEY_${code}`];
  const accessToken = process.env[`MP_ACCESS_TOKEN_${code}`];
  if (!publicKey || !accessToken) return null; // país ainda sem conta configurada
  return {
    code,
    ...base,
    publicKey,
    accessToken,
    webhookSecret: process.env[`MP_WEBHOOK_SECRET_${code}`] || "",
  };
}

function getProduct(productId, country) {
  const product = PRODUCTS[productId];
  if (!product) return null;
  const price = product.prices[String(country).toUpperCase()];
  if (!price) return null;
  return { id: productId, title: product.title, price };
}

// País do visitante: a Vercel envia no header x-vercel-ip-country.
// Para testar outro país, use ?country=CO na URL da API.
function detectCountry(req) {
  const override = req.query && req.query.country;
  return String(override || req.headers["x-vercel-ip-country"] || "").toUpperCase();
}

module.exports = { getCountryConfig, getProduct, detectCountry };
