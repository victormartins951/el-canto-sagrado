"use strict";
// POST /api/update-bump  { sessionId, bump: boolean }
// Adiciona/remove o order bump da sessão aberta. Chamado via checkout.runServerUpdate().
const { handler, readJson, rateLimit, HttpError, requireSessionId } = require("./_lib/http");
const { PRODUCTS, priceData } = require("./_lib/config");
const { stripe } = require("./_lib/stripe");

module.exports = handler(["POST"], async (req) => {
  await rateLimit(req, "update-bump", 30, 60);
  const body = await readJson(req);
  const sessionId = requireSessionId(body.sessionId);
  if (typeof body.bump !== "boolean") throw new HttpError(400, "Datos inválidos.", "bad_bump");

  const s = stripe();
  const session = await s.checkout.sessions.retrieve(sessionId);
  if (session.status !== "open") throw new HttpError(409, "Este pedido ya no se puede modificar.", "session_not_open");
  if (session.ui_mode !== "elements" || session.metadata.kind !== "checkout") {
    throw new HttpError(400, "Pedido inválido.", "bad_session");
  }

  const li = await s.checkout.sessions.listLineItems(sessionId, { limit: 10, expand: ["data.price.product"] });
  const skuOf = (item) => item.price && item.price.product && item.price.product.metadata && item.price.product.metadata.sku;
  const mainItem = li.data.find((i) => skuOf(i) === PRODUCTS.main.id);
  const bumpItem = li.data.find((i) => skuOf(i) === PRODUCTS.bump.id);
  if (!mainItem) throw new HttpError(400, "Pedido inválido.", "bad_session");

  const hasBump = Boolean(bumpItem);
  if (hasBump === body.bump) return { type: "success", bump: hasBump };

  // A Stripe exige reenviar a lista completa: manter pelo id, adicionar sem id, remover omitindo.
  const lineItems = [{ id: mainItem.id, quantity: 1 }];
  if (body.bump) lineItems.push({ price_data: priceData(PRODUCTS.bump), quantity: 1 });

  await s.checkout.sessions.update(sessionId, { line_items: lineItems });
  return { type: "success", bump: body.bump };
});
