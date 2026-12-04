// POST /api/process-payment
// Recebe o formData do Payment Brick e cria o pagamento na conta MP do país.
const { randomUUID } = require("crypto");
const { MercadoPagoConfig, Payment } = require("mercadopago");
const { getCountryConfig, getProduct } = require("./_lib/config");
const { applyCors } = require("./_lib/cors");

module.exports = async (req, res) => {
  if (applyCors(req, res)) return;
  if (req.method !== "POST") return res.status(405).json({ error: "Método não permitido" });

  try {
    const { country, productId, formData } = req.body || {};
    const cfg = getCountryConfig(country);
    const product = cfg ? getProduct(productId, cfg.code) : null;

    if (!cfg || !product) return res.status(400).json({ error: "País ou produto inválido" });
    if (!formData || !formData.payment_method_id || !formData.payer || !formData.payer.email) {
      return res.status(400).json({ error: "Dados de pagamento incompletos" });
    }

    // URL pública DESTA API (onde o webhook roda), não a do site no GitHub Pages
    const apiUrl = process.env.API_URL || `https://${req.headers.host}`;
    const payment = new Payment(new MercadoPagoConfig({ accessToken: cfg.accessToken }));

    const result = await payment.create({
      body: {
        transaction_amount: product.price, // sempre do servidor
        description: product.title,
        payment_method_id: formData.payment_method_id,
        token: formData.token,
        installments: formData.installments ? Number(formData.installments) : undefined,
        issuer_id: formData.issuer_id ? Number(formData.issuer_id) : undefined,
        payer: {
          email: formData.payer.email,
          first_name: formData.payer.first_name,
          last_name: formData.payer.last_name,
          identification: formData.payer.identification,
        },
        transaction_details: formData.transaction_details,
        external_reference: randomUUID(),
        metadata: { product_id: product.id, country: cfg.code },
        // ?country= diz ao webhook qual conta/credencial usar
        notification_url: `${apiUrl}/api/webhook-mercadopago?country=${cfg.code}`,
        statement_descriptor: process.env.MP_STATEMENT_DESCRIPTOR || undefined,
      },
      // obrigatório: evita cobrança duplicada
      requestOptions: { idempotencyKey: randomUUID() },
    });

    return res.status(200).json({
      id: result.id,
      status: result.status, // approved | pending | in_process | rejected
      status_detail: result.status_detail,
      amount: result.transaction_amount,
      currency: result.currency_id,
    });
  } catch (err) {
    console.error("Erro ao criar pagamento MP:", (err && err.cause) || err);
    return res.status(500).json({ error: "No fue posible procesar el pago" });
  }
};
