"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { call } = require("./helpers");
const { createFakeStripe, signedEvent } = require("./fake-stripe");

const WH_SECRET = "whsec_test_secret_123";
const ORIGIN = "https://elcantodesanmiguel.online";

process.env.STRIPE_SECRET_KEY = "sk_test_unit";
process.env.STRIPE_PUBLISHABLE_KEY = "pk_test_unit";
process.env.STRIPE_WEBHOOK_SECRET = WH_SECRET;
process.env.SITE_URL = ORIGIN;
delete process.env.UPSTASH_REDIS_REST_URL;
delete process.env.KV_REST_API_URL;

const { _setStripeForTests } = require("../api/_lib/stripe");
const store = require("../api/_lib/store");
const createSession = require("../api/checkout-session");
const updateBump = require("../api/update-bump");
const sessionStatus = require("../api/session-status");
const upsell = require("../api/upsell");
const webhook = require("../api/webhook");
const config = require("../api/config");

let fake;
let emails;
const realFetch = global.fetch;

function setDelivery(on) {
  for (const [k, v] of Object.entries({
    PRODUCT_URL_MAIN: "https://materiales.example.com/canto",
    PRODUCT_URL_BUMP: "https://materiales.example.com/oracion",
    PRODUCT_URL_UPSELL: "https://materiales.example.com/ritual",
    RESEND_API_KEY: "re_test",
    EMAIL_FROM: "El Canto <acceso@example.com>",
  })) {
    if (on) process.env[k] = v;
    else delete process.env[k];
  }
}

test.beforeEach(() => {
  fake = createFakeStripe();
  _setStripeForTests(fake);
  store._resetMemory();
  emails = [];
  setDelivery(false);
  global.fetch = async (url, init) => {
    if (String(url).includes("api.resend.com")) {
      emails.push({ headers: init.headers, body: JSON.parse(init.body) });
      return { ok: true, status: 200, json: async () => ({ id: "email_1" }), text: async () => "" };
    }
    throw new Error(`unexpected fetch ${url}`);
  };
});
test.after(() => {
  global.fetch = realFetch;
});

async function newSession(body = {}) {
  const r = await call(createSession, { method: "POST", url: "/api/checkout-session", headers: { origin: ORIGIN }, body });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.sessionId;
}

async function sendWebhook(type, object, eventId) {
  const { payload, header } = signedEvent(type, object, WH_SECRET, eventId);
  return call(webhook, { method: "POST", url: "/api/webhook", headers: { "stripe-signature": header, "content-type": "application/json" }, body: payload });
}

// ---------------- checkout-session ----------------
test("cria sessão só com o produto principal e preço do servidor (ignora valores do cliente)", async () => {
  const sid = await newSession({ bump: false, amount: 1, price: 1, line_items: [{ unit_amount: 1 }] });
  const s = fake.sessions.get(sid);
  assert.equal(s.amount_total, 2700);
  assert.equal(s._params.ui_mode, "elements");
  assert.equal(s._params.mode, "payment");
  assert.equal(s._params.currency, "usd");
  assert.equal(s._params.line_items.length, 1);
  assert.equal(s._params.payment_intent_data.setup_future_usage, "on_session");
  assert.equal(s._params.customer_creation, "always");
  // API endive (2026-09-30+): payment_method_types foi removido das Checkout Sessions
  assert.equal(s._params.payment_method_types, undefined);
  assert.deepEqual(s._params.allowed_payment_method_types, ["card", "link"]);
  assert.deepEqual(s._params.adaptive_pricing, { enabled: false });
  assert.equal(s._params.return_url, `${ORIGIN}/oferta.html?session_id={CHECKOUT_SESSION_ID}`);
});

test("ADAPTIVE_PRICING=1 liga a moeda local na sessão e avisa o navegador", async () => {
  process.env.ADAPTIVE_PRICING = "1";
  try {
    const sid = await newSession({});
    assert.deepEqual(fake.sessions.get(sid)._params.adaptive_pricing, { enabled: true });
    const r = await call(require("../api/config"), { method: "GET", url: "/api/config", headers: { origin: ORIGIN } });
    assert.equal(r.status, 200);
    assert.equal(r.body.adaptivePricing, true);
  } finally {
    delete process.env.ADAPTIVE_PRICING;
  }
});

test("testLocation só simula o país com chave de teste", async () => {
  const sid = await newSession({ testLocation: "MX" });
  assert.equal(fake.sessions.get(sid)._params.customer_email, "teste+location_MX@example.com");
  const sid2 = await newSession({ testLocation: "mx; drop" });
  assert.equal(fake.sessions.get(sid2)._params.customer_email, undefined);
  const old = process.env.STRIPE_SECRET_KEY;
  process.env.STRIPE_SECRET_KEY = "sk_live_fake";
  try {
    const sid3 = await newSession({ testLocation: "MX" });
    assert.equal(fake.sessions.get(sid3)._params.customer_email, undefined);
  } finally {
    process.env.STRIPE_SECRET_KEY = old;
  }
});

test("bump=true soma US$4,90 (total 31,90)", async () => {
  const sid = await newSession({ bump: true });
  assert.equal(fake.sessions.get(sid).amount_total, 3190);
});

test("UTMs são sanitizadas e gravadas nos metadados", async () => {
  const sid = await newSession({ tracking: { utm_source: "fb", utm_campaign: "c1\u0000", evil: "x", sck: "a".repeat(400) } });
  const md = fake.sessions.get(sid)._params.metadata;
  assert.equal(md.utm_source, "fb");
  assert.equal(md.utm_campaign, "c1");
  assert.equal(md.evil, undefined);
  assert.equal(md.sck.length, 200);
});

test("rejeita bump inválido, origem não autorizada e Content-Type errado", async () => {
  let r = await call(createSession, { method: "POST", headers: { origin: ORIGIN }, body: { bump: "yes" } });
  assert.equal(r.status, 400);
  r = await call(createSession, { method: "POST", headers: { origin: "https://evil.example" }, body: {} });
  assert.equal(r.status, 403);
  r = await call(createSession, { method: "POST", headers: { origin: ORIGIN, "content-type": "text/plain" }, body: "{}" });
  assert.equal(r.status, 415);
  r = await call(createSession, { method: "GET", headers: { origin: ORIGIN } });
  assert.equal(r.status, 405);
});

test("CORS: preflight de origem autorizada recebe Allow-Origin exato", async () => {
  const r = await call(createSession, { method: "OPTIONS", headers: { origin: ORIGIN } });
  assert.equal(r.status, 204);
  assert.equal(r.headers["access-control-allow-origin"], ORIGIN);
  const r2 = await call(createSession, { method: "OPTIONS", headers: { origin: "https://evil.example" } });
  assert.equal(r2.status, 403);
  assert.equal(r2.headers["access-control-allow-origin"], undefined);
});

test("rate limit devolve 429 após o limite", async () => {
  let last;
  for (let i = 0; i < 17; i++) {
    last = await call(createSession, { method: "POST", headers: { origin: ORIGIN, "x-forwarded-for": "1.2.3.4" }, body: {} });
  }
  assert.equal(last.status, 429);
});

// ---------------- update-bump ----------------
test("adiciona e remove o order bump na sessão aberta", async () => {
  const sid = await newSession();
  let r = await call(updateBump, { method: "POST", headers: { origin: ORIGIN }, body: { sessionId: sid, bump: true } });
  assert.equal(r.status, 200);
  assert.equal(fake.sessions.get(sid).amount_total, 3190);
  r = await call(updateBump, { method: "POST", headers: { origin: ORIGIN }, body: { sessionId: sid, bump: false } });
  assert.equal(r.status, 200);
  assert.equal(fake.sessions.get(sid).amount_total, 2700);
  const upd = fake.calls.filter((c) => c[0] === "sessions.update").pop();
  assert.deepEqual(Object.keys(upd[2].line_items[0]).sort(), ["id", "quantity"]);
});

test("update-bump recusa sessão concluída e id malformado", async () => {
  const sid = await newSession();
  fake.completeSession(sid);
  let r = await call(updateBump, { method: "POST", headers: { origin: ORIGIN }, body: { sessionId: sid, bump: true } });
  assert.equal(r.status, 409);
  r = await call(updateBump, { method: "POST", headers: { origin: ORIGIN }, body: { sessionId: "cs_x';drop", bump: true } });
  assert.equal(r.status, 400);
});

// ---------------- webhook ----------------
test("webhook rejeita assinatura inválida", async () => {
  const sid = await newSession();
  const { payload } = signedEvent("checkout.session.completed", { id: sid }, WH_SECRET);
  const r = await call(webhook, { method: "POST", headers: { "stripe-signature": "t=1,v1=abc" }, body: payload });
  assert.equal(r.status, 400);
});

test("webhook rejeita corpo alterado após assinatura (valida corpo bruto)", async () => {
  const sid = await newSession();
  fake.completeSession(sid);
  const { payload, header } = signedEvent("checkout.session.completed", { id: sid }, WH_SECRET);
  const r = await call(webhook, { method: "POST", headers: { "stripe-signature": header }, body: payload.replace("checkout.session.completed", "checkout.session.completed ") });
  assert.equal(r.status, 400);
});

test("sem materiais/serviço de e-mail: entrega BLOQUEADA (500), nada enviado, motivo registrado", async () => {
  const sid = await newSession();
  const { pi } = fake.completeSession(sid);
  const r = await sendWebhook("checkout.session.completed", { id: sid });
  assert.equal(r.status, 500);
  assert.equal(r.body.error, "delivery_blocked");
  assert.equal(emails.length, 0);
  assert.equal(fake.intents.get(pi.id).metadata.fulfillment_status, "blocked");
  assert.match(fake.intents.get(pi.id).metadata.fulfillment_blocked_reason, /PRODUCT_URL_MAIN/);
});

test("DELIVERY_MODE=members: sem materiais nem e-mail, conclui sem enviar e-mail (a área de membros entrega)", async () => {
  process.env.DELIVERY_MODE = "members";
  try {
    const sid = await newSession({ bump: true });
    const { pi } = fake.completeSession(sid);
    const r = await sendWebhook("checkout.session.completed", { id: sid });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.result, "delivered");
    assert.equal(emails.length, 0);
    assert.equal(fake.intents.get(pi.id).metadata.fulfillment_status, "delivered_by_members");
  } finally {
    delete process.env.DELIVERY_MODE;
  }
});

test("API de Conversões: Purchase pelo servidor com o mesmo eventID do navegador e sem dados pessoais", async () => {
  const env = { DELIVERY_MODE: "members", META_PIXEL_IDS: "111111111, 222222222, abc", META_CAPI_TOKEN: "tok_unit", META_TEST_EVENT_CODE: "TEST123" };
  Object.assign(process.env, env);
  const sent = [];
  const prev = global.fetch;
  global.fetch = async (url, init) => {
    if (String(url).startsWith("https://graph.facebook.com/")) {
      const b = JSON.parse(init.body);
      if (b.data[0].event_name === "Purchase") sent.push({ url: String(url), body: b });
      return { ok: true, status: 200, json: async () => ({ events_received: 1 }), text: async () => "" };
    }
    return prev(url, init);
  };
  try {
    const sid = await newSession({ bump: true, tracking: { fbp: "fb.1.1700000000000.123", fbclid: "ABC" } });
    const { pi } = fake.completeSession(sid);
    const r = await sendWebhook("checkout.session.completed", { id: sid });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(sent.length, 2); // um envio por pixel válido
    assert.match(sent[0].url, /\/111111111\/events$/);
    assert.match(sent[1].url, /\/222222222\/events$/);
    const b = sent[0].body;
    assert.equal(b.test_event_code, "TEST123");
    assert.equal(b.access_token, "tok_unit");
    const ev = b.data[0];
    assert.equal(ev.event_name, "Purchase");
    assert.equal(ev.event_id, sid); // igual ao eventID do Purchase no navegador
    assert.equal(ev.action_source, "website");
    assert.equal(ev.custom_data.value, 31.9);
    assert.deepEqual(ev.custom_data.content_ids.sort(), ["canto-sagrado", "devocional-7-dias"]);
    assert.equal(ev.user_data.fbp, "fb.1.1700000000000.123");
    assert.match(ev.user_data.fbc, /^fb\.1\.\d+\.ABC$/);
    // nada de e-mail, telefone, nome ou IP
    assert.deepEqual(Object.keys(ev.user_data).sort(), ["fbc", "fbp"]);
    assert.doesNotMatch(JSON.stringify(b), /@/);
    assert.equal(fake.intents.get(pi.id).metadata.meta_capi_status, "sent");

    // webhook repetido não reenvia ao Meta
    await sendWebhook("checkout.session.completed", { id: sid });
    assert.equal(sent.length, 2);
  } finally {
    global.fetch = prev;
    for (const k of Object.keys(env)) delete process.env[k];
  }
});

test("API de Conversões: InitiateCheckout pelo servidor com o mesmo eventId devolvido ao navegador", async () => {
  const env = { META_PIXEL_IDS: "111111111", META_CAPI_TOKEN: "tok_unit", META_TEST_EVENT_CODE: "TEST123" };
  Object.assign(process.env, env);
  const sent = [];
  const prev = global.fetch;
  global.fetch = async (url, init) => {
    if (String(url).startsWith("https://graph.facebook.com/")) {
      sent.push(JSON.parse(init.body));
      return { ok: true, status: 200, json: async () => ({}), text: async () => "" };
    }
    return prev(url, init);
  };
  try {
    const r = await call(createSession, { method: "POST", body: { tracking: { fbp: "fb.1.1700000000000.123", fbclid: "ABC" } } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.match(r.body.icEventId, /^ic_[0-9a-f-]{36}$/);
    assert.equal(sent.length, 1);
    const ev = sent[0].data[0];
    assert.equal(ev.event_name, "InitiateCheckout");
    assert.equal(ev.event_id, r.body.icEventId);
    assert.match(ev.event_source_url, /\/checkout\.html$/);
    assert.equal(ev.custom_data.value, 27);
    assert.deepEqual(ev.custom_data.content_ids, ["canto-sagrado"]);
    assert.deepEqual(Object.keys(ev.user_data).sort(), ["fbc", "fbp"]);
    assert.doesNotMatch(JSON.stringify(sent[0]), /@/);

    // sem cookies do pixel: não envia, e o checkout continua funcionando
    const r2 = await call(createSession, { method: "POST", body: {} });
    assert.equal(r2.status, 200);
    assert.equal(sent.length, 1);

    // Meta fora do ar: o checkout continua funcionando
    global.fetch = async (url, init) => {
      if (String(url).startsWith("https://graph.facebook.com/")) throw new Error("down");
      return prev(url, init);
    };
    const r3 = await call(createSession, { method: "POST", body: { tracking: { fbp: "fb.1.1700000000000.123" } } });
    assert.equal(r3.status, 200);
    assert.ok(r3.body.clientSecret);
  } finally {
    global.fetch = prev;
    for (const k of Object.keys(env)) delete process.env[k];
  }
});

test("API de Conversões: não envia em modo de teste sem código de teste, nem sem cookies do pixel", async () => {
  const env = { DELIVERY_MODE: "members", META_PIXEL_IDS: "111111111", META_CAPI_TOKEN: "tok_unit" };
  Object.assign(process.env, env);
  try {
    const sid = await newSession({ tracking: { fbp: "fb.1.1.2" } });
    const { pi } = fake.completeSession(sid);
    await sendWebhook("checkout.session.completed", { id: sid });
    assert.equal(fake.intents.get(pi.id).metadata.meta_capi_status, "skipped_test");

    process.env.META_TEST_EVENT_CODE = "TEST123";
    const sid2 = await newSession({});
    const r2 = fake.completeSession(sid2);
    await sendWebhook("checkout.session.completed", { id: sid2 });
    assert.equal(fake.intents.get(r2.pi.id).metadata.meta_capi_status, "skipped_no_ids");
  } finally {
    for (const k of [...Object.keys(env), "META_TEST_EVENT_CODE"]) delete process.env[k];
  }
});

test("pagamento aprovado: entrega uma vez; webhook duplicado e evento irmão não reenviam", async () => {
  setDelivery(true);
  const sid = await newSession({ bump: true });
  const { pi } = fake.completeSession(sid);
  let r = await sendWebhook("checkout.session.completed", { id: sid }, "evt_dup_1");
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.result, "delivered");
  assert.equal(emails.length, 1);
  assert.equal(emails[0].headers["Idempotency-Key"], `fulfill-${pi.id}`);
  assert.match(emails[0].body.html, /materiales\.example\.com\/canto/);
  assert.match(emails[0].body.html, /materiales\.example\.com\/oracion/);
  assert.ok(fake.intents.get(pi.id).metadata.fulfilled_at);

  r = await sendWebhook("checkout.session.completed", { id: sid }, "evt_dup_1"); // mesmo evento
  assert.equal(r.status, 200);
  assert.equal(r.body.duplicate, true);
  r = await sendWebhook("checkout.session.async_payment_succeeded", { id: sid }, "evt_dup_2"); // outro evento, mesmo pagamento
  assert.equal(r.body.result, "already_delivered");
  assert.equal(emails.length, 1);
});

test("idempotência persiste mesmo sem memória (usa metadados na Stripe)", async () => {
  setDelivery(true);
  const sid = await newSession();
  fake.completeSession(sid);
  await sendWebhook("checkout.session.completed", { id: sid }, "evt_a");
  store._resetMemory(); // simula outra instância/cold start sem Redis
  const r = await sendWebhook("checkout.session.completed", { id: sid }, "evt_a");
  assert.equal(r.body.result, "already_delivered");
  assert.equal(emails.length, 1);
});

test("sessão concluída mas não paga: não entrega", async () => {
  setDelivery(true);
  const sid = await newSession();
  fake.completeSession(sid, { status: "processing" });
  const r = await sendWebhook("checkout.session.completed", { id: sid });
  assert.equal(r.status, 200);
  assert.equal(r.body.result, "not_paid_yet");
  assert.equal(emails.length, 0);
});

test("valor divergente do catálogo: bloqueia", async () => {
  setDelivery(true);
  const sid = await newSession();
  fake.completeSession(sid);
  fake.sessions.get(sid).amount_total = 100;
  const r = await sendWebhook("checkout.session.completed", { id: sid });
  assert.equal(r.status, 500);
  assert.deepEqual(r.body.reasons, ["valor_divergente"]);
  assert.equal(emails.length, 0);
});

// ---------------- session-status ----------------
test("session-status só libera acessos com pagamento aprovado", async () => {
  setDelivery(true);
  const sid = await newSession();
  let r = await call(sessionStatus, { method: "GET", query: { session_id: sid } });
  assert.equal(r.body.paid, false);
  assert.equal(r.body.access, undefined);
  fake.completeSession(sid);
  r = await call(sessionStatus, { method: "GET", query: { session_id: sid } });
  assert.equal(r.body.paid, true);
  assert.equal(r.body.access[0].url, "https://materiales.example.com/canto");
  assert.equal(r.body.purchase.eventId, sid);
  assert.equal(r.body.purchase.value, 27);
  assert.equal(r.body.upsell.eligible, true);
  assert.equal(r.body.email, "cl*****@example.com");
});

// ---------------- upsell ----------------
test("upsell exige consentimento explícito", async () => {
  const sid = await newSession();
  fake.completeSession(sid);
  const r = await call(upsell, { method: "POST", headers: { origin: ORIGIN }, body: { sessionId: sid } });
  assert.equal(r.status, 400);
  assert.equal(r.body.code, "consent_required");
});

test("upsell exige compra original paga", async () => {
  const sid = await newSession();
  const r = await call(upsell, { method: "POST", headers: { origin: ORIGIN }, body: { sessionId: sid, consent: true } });
  assert.equal(r.status, 403);
});

test("upsell cobra US$17 no cartão salvo, cliente presente, com chave de idempotência", async () => {
  const sid = await newSession();
  const { pi } = fake.completeSession(sid);
  const r = await call(upsell, { method: "POST", headers: { origin: ORIGIN }, body: { sessionId: sid, consent: true, amount: 1 } });
  assert.equal(r.status, 200);
  assert.equal(r.body.status, "succeeded");
  const c = fake.calls.find((x) => x[0] === "pi.create");
  assert.equal(c[1].amount, 1700);
  assert.equal(c[1].off_session, false);
  assert.equal(c[1].confirm, true);
  assert.equal(c[1].payment_method, "pm_card_visa_saved");
  assert.equal(c[2].idempotencyKey, `upsell-v1-${sid}`);
  assert.equal(JSON.stringify(c[1]).includes("_at"), false, "parâmetros do upsell devem ser determinísticos");
  assert.equal(c[1].payment_method_types, undefined);
  assert.deepEqual(c[1].automatic_payment_methods, { enabled: true, allow_redirects: "never" });
  assert.equal(fake.intents.get(pi.id).metadata.upsell_payment_intent, r.body.paymentIntentId);
  // segunda tentativa não cobra de novo
  const r2 = await call(upsell, { method: "POST", headers: { origin: ORIGIN }, body: { sessionId: sid, consent: true } });
  assert.equal(r2.body.paymentIntentId, r.body.paymentIntentId);
  assert.equal(fake.calls.filter((x) => x[0] === "pi.create").length, 1);
  // status deixa de oferecer o upsell
  const st = await call(sessionStatus, { method: "GET", query: { session_id: sid } });
  assert.equal(st.body.upsell.eligible, false);
  assert.equal(st.body.upsell.purchased, true);
  assert.equal(st.body.upsellPurchase.eventId, r.body.paymentIntentId);
});

test("upsell com 3DS devolve clientSecret para autenticação", async () => {
  const sid = await newSession();
  fake.completeSession(sid);
  fake.nextUpsellStatus = "requires_action";
  const r = await call(upsell, { method: "POST", headers: { origin: ORIGIN }, body: { sessionId: sid, consent: true } });
  assert.equal(r.body.status, "requires_action");
  assert.ok(r.body.clientSecret);
  const g = await call(upsell, { method: "GET", query: { session_id: sid, payment_intent: r.body.paymentIntentId } });
  assert.equal(g.body.status, "requires_action");
  // GET com sessão diferente não revela o pagamento
  const other = await newSession();
  const g2 = await call(upsell, { method: "GET", query: { session_id: other, payment_intent: r.body.paymentIntentId } });
  assert.equal(g2.status, 404);
});

test("upsell recusado devolve mensagem amigável", async () => {
  const sid = await newSession();
  fake.completeSession(sid);
  fake.nextUpsellStatus = "card_declined";
  const r = await call(upsell, { method: "POST", headers: { origin: ORIGIN }, body: { sessionId: sid, consent: true } });
  assert.equal(r.status, 200);
  assert.equal(r.body.status, "failed");
  assert.match(r.body.error, /compra original no se ve afectada/);
});

test("upsell expirado após a janela", async () => {
  const sid = await newSession();
  fake.completeSession(sid);
  fake.sessions.get(sid).created -= 2 * 60 * 60;
  const r = await call(upsell, { method: "POST", headers: { origin: ORIGIN }, body: { sessionId: sid, consent: true } });
  assert.equal(r.status, 410);
});

test("webhook do upsell entrega só o ritual, uma vez", async () => {
  setDelivery(true);
  const sid = await newSession();
  fake.completeSession(sid);
  const r = await call(upsell, { method: "POST", headers: { origin: ORIGIN }, body: { sessionId: sid, consent: true } });
  const w1 = await sendWebhook("payment_intent.succeeded", { id: r.body.paymentIntentId }, "evt_up_1");
  assert.equal(w1.body.result, "delivered");
  assert.match(emails[0].body.html, /ritual/);
  assert.doesNotMatch(emails[0].body.html, /materiales\.example\.com\/canto/);
  const w2 = await sendWebhook("payment_intent.succeeded", { id: r.body.paymentIntentId }, "evt_up_2");
  assert.equal(w2.body.result, "already_delivered");
  assert.equal(emails.length, 1);
});

// ---------------- config / segurança ----------------
test("config expõe só a chave publicável", async () => {
  const r = await call(config, { method: "GET" });
  assert.equal(r.status, 200);
  assert.equal(r.body.publishableKey, "pk_test_unit");
  assert.equal(JSON.stringify(r.body).includes("sk_"), false);
  assert.equal(r.body.products.main.amount, 2700);
  assert.equal(r.body.products.bump.amount, 490);
  assert.equal(r.body.products.upsell.amount, 1700);
});

test("chave live sem ALLOW_LIVE_PAYMENTS=1 bloqueia pagamentos", async () => {
  _setStripeForTests(null);
  for (const k of Object.keys(require.cache)) if (k.includes("_lib") && k.endsWith("stripe.js")) delete require.cache[k];
  const prev = process.env.STRIPE_SECRET_KEY;
  process.env.STRIPE_SECRET_KEY = "sk_live_xxx";
  const { stripe } = require("../api/_lib/stripe");
  assert.throws(() => stripe(), /no está disponible/);
  process.env.STRIPE_SECRET_KEY = prev;
});
