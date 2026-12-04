// POST /api/webhook-mercadopago?country=MX
// O Mercado Pago avisa aqui quando o status muda. Essencial para OXXO/SPEI/Efecty,
// que são pagos horas depois de gerados.
const { createHmac, timingSafeEqual } = require("crypto");
const { MercadoPagoConfig, Payment } = require("mercadopago");
const { getCountryConfig } = require("./_lib/config");

module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(200).json({ ok: true });

  const q = req.query || {};
  const body = req.body || {};
  const type = body.type || q.type;
  const dataId = String((body.data && body.data.id) || q["data.id"] || "");
  const cfg = getCountryConfig(q.country);

  if (type !== "payment" || !dataId || !cfg) return res.status(200).json({ ok: true });

  if (cfg.webhookSecret && !isValidSignature(req, dataId, cfg.webhookSecret)) {
    return res.status(401).json({ error: "assinatura inválida" });
  }

  try {
    // Nunca confie no corpo do aviso: consulta o pagamento direto na API.
    const payment = await new Payment(
      new MercadoPagoConfig({ accessToken: cfg.accessToken }),
    ).get({ id: dataId });

    if (payment.status === "approved") {
      const email = payment.payer && payment.payer.email;
      // TODO: liberar o acesso / enviar o produto por e-mail para `email`.
      // TODO: disparar Purchase server-side (Meta CAPI / Kwai) com
      //       value = payment.transaction_amount, currency = payment.currency_id,
      //       event_id = String(payment.id) (mesmo id usado no navegador, para deduplicar).
      // O MP pode repetir o aviso: guarde payment.id e não entregue duas vezes.
      console.log("APROVADO", cfg.code, payment.id, email, payment.transaction_amount, payment.currency_id);
    }

    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error("Erro no webhook MP:", err);
    return res.status(500).json({ error: "erro" }); // MP tenta de novo depois
  }
};

function isValidSignature(req, dataId, secret) {
  const xSignature = String(req.headers["x-signature"] || "");
  const xRequestId = String(req.headers["x-request-id"] || "");
  const parts = {};
  xSignature.split(",").forEach((p) => {
    const [k, v] = p.trim().split("=");
    if (k && v) parts[k] = v;
  });
  if (!parts.ts || !parts.v1) return false;

  const manifest = `id:${dataId.toLowerCase()};request-id:${xRequestId};ts:${parts.ts};`;
  const expected = createHmac("sha256", secret).update(manifest).digest("hex");
  const a = Buffer.from(expected);
  const b = Buffer.from(parts.v1);
  return a.length === b.length && timingSafeEqual(a, b);
}
