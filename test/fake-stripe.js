"use strict";
// Stripe falso em memória para testes unitários (sem rede). A verificação de assinatura
// do webhook usa a implementação REAL da biblioteca stripe.
const Stripe = require("stripe");
const real = new Stripe("sk_test_dummy_for_signature_only");

function createFakeStripe() {
  const calls = [];
  const sessions = new Map();
  const intents = new Map();
  const idem = new Map();
  let n = 0;
  const id = (p) => `${p}_${String(++n).padStart(12, "0")}TESTabc`;

  function lineItemsFromCreate(items) {
    return items.map((li) => ({
      id: id("li"),
      quantity: li.quantity,
      amount_total: li.price_data.unit_amount * li.quantity,
      price: { unit_amount: li.price_data.unit_amount, product: { metadata: { ...(li.price_data.product_data.metadata || {}) }, name: li.price_data.product_data.name } },
    }));
  }
  const total = (lis) => lis.reduce((s, l) => s + l.amount_total, 0);

  const fake = {
    calls,
    sessions,
    intents,
    webhooks: real.webhooks,
    checkout: {
      sessions: {
        async create(params) {
          calls.push(["sessions.create", params]);
          const s = {
            id: `cs_test_${String(++n).padStart(20, "0")}abcdef`,
            object: "checkout.session",
            client_secret: `cs_secret_${n}`,
            status: "open",
            payment_status: "unpaid",
            ui_mode: params.ui_mode,
            currency: params.currency,
            metadata: params.metadata || {},
            created: Math.floor(Date.now() / 1000),
            livemode: false,
            customer: null,
            customer_details: null,
            payment_intent: null,
            _params: params,
            _lines: lineItemsFromCreate(params.line_items),
          };
          s.amount_total = total(s._lines);
          sessions.set(s.id, s);
          return s;
        },
        async retrieve(sid, opts) {
          calls.push(["sessions.retrieve", sid, opts]);
          const s = sessions.get(sid);
          if (!s) {
            const e = new Error("No such checkout session");
            e.type = "StripeInvalidRequestError";
            throw e;
          }
          const out = { ...s };
          if (opts && opts.expand && opts.expand.includes("payment_intent") && s.payment_intent) {
            out.payment_intent = intents.get(s.payment_intent);
          }
          return out;
        },
        async listLineItems(sid) {
          return { data: sessions.get(sid)._lines };
        },
        async update(sid, params) {
          calls.push(["sessions.update", sid, params]);
          const s = sessions.get(sid);
          const next = [];
          for (const li of params.line_items) {
            if (li.id) next.push(s._lines.find((x) => x.id === li.id));
            else next.push(...lineItemsFromCreate([li]));
          }
          s._lines = next;
          s.amount_total = total(next);
          return s;
        },
      },
    },
    paymentIntents: {
      async retrieve(pid) {
        const p = intents.get(pid);
        if (!p) throw new Error("No such payment_intent");
        return { ...p, metadata: { ...p.metadata } };
      },
      async update(pid, params) {
        calls.push(["pi.update", pid, params]);
        const p = intents.get(pid);
        p.metadata = { ...p.metadata, ...(params.metadata || {}) };
        return p;
      },
      async create(params, opts) {
        calls.push(["pi.create", params, opts]);
        if (opts && opts.idempotencyKey && idem.has(opts.idempotencyKey)) return idem.get(opts.idempotencyKey);
        const p = {
          id: id("pi"),
          object: "payment_intent",
          amount: params.amount,
          currency: params.currency,
          customer: params.customer,
          payment_method: params.payment_method,
          metadata: params.metadata || {},
          created: Math.floor(Date.now() / 1000),
          livemode: false,
          status: fake.nextUpsellStatus || "succeeded",
          client_secret: "pi_secret_x",
        };
        if (p.status === "card_declined") {
          const e = new Error("Your card was declined.");
          e.type = "StripeCardError";
          e.code = "card_declined";
          p.status = "requires_payment_method";
          intents.set(p.id, p);
          e.payment_intent = p;
          throw e;
        }
        intents.set(p.id, p);
        if (opts && opts.idempotencyKey) idem.set(opts.idempotencyKey, p);
        return p;
      },
    },
    // Simula o cliente pagando a sessão.
    completeSession(sid, { email = "cliente@example.com", status = "succeeded" } = {}) {
      const s = sessions.get(sid);
      const pi = {
        id: id("pi"),
        object: "payment_intent",
        amount: s.amount_total,
        currency: "usd",
        status,
        customer: "cus_test123",
        payment_method: "pm_card_visa_saved",
        metadata: { kind: "checkout" },
        created: s.created,
        livemode: false,
      };
      intents.set(pi.id, pi);
      Object.assign(s, {
        status: "complete",
        payment_status: status === "succeeded" ? "paid" : "unpaid",
        payment_intent: pi.id,
        customer: "cus_test123",
        customer_details: { email, name: "María Pérez", address: { country: "MX" } },
      });
      return { session: s, pi };
    },
  };
  return fake;
}

function signedEvent(type, object, secret, eventId) {
  const payload = JSON.stringify({ id: eventId || `evt_${Math.random().toString(36).slice(2)}`, object: "event", type, data: { object } });
  const header = real.webhooks.generateTestHeaderString({ payload, secret });
  return { payload, header };
}

module.exports = { createFakeStripe, signedEvent };
