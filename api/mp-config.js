// GET /api/mp-config?product=canto-sagrado
// Diz ao navegador se há Mercado Pago para o país do visitante, e com qual preço/chave.
const { getCountryConfig, getProduct, detectCountry } = require("./_lib/config");
const { applyCors } = require("./_lib/cors");

module.exports = (req, res) => {
  if (applyCors(req, res)) return;
  const country = detectCountry(req);
  const productId = (req.query && req.query.product) || "canto-sagrado";
  const cfg = getCountryConfig(country);
  const product = cfg ? getProduct(productId, country) : null;

  res.setHeader("Cache-Control", "no-store");

  if (!cfg || !product) {
    return res.status(200).json({
      enabled: false,
      country,
      fallbackUrl: process.env.FALLBACK_CHECKOUT_URL || null,
    });
  }

  return res.status(200).json({
    enabled: true,
    country: cfg.code,
    publicKey: cfg.publicKey, // chave pública: pode ir pro navegador
    locale: cfg.locale,
    currency: cfg.currency,
    amount: product.price,
    title: product.title,
    productId: product.id,
  });
};
