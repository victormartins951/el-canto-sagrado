"use strict";
// Armazenamento chave-valor para idempotência e rate limiting.
// - Persistente e atômico: Upstash Redis (REST), via UPSTASH_REDIS_REST_URL/TOKEN
//   ou KV_REST_API_URL/TOKEN (nomes criados pela integração da Vercel Marketplace).
// - Sem Redis: memória do processo (não persistente). Nesse caso a idempotência da
//   entrega usa também os metadados do PaymentIntent na Stripe (ver fulfillment.js).

function cfg() {
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || "";
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || "";
  return url && token ? { url: url.replace(/\/+$/, ""), token } : null;
}

function isPersistent() {
  return Boolean(cfg());
}

async function redis(cmd) {
  const c = cfg();
  const r = await fetch(c.url, {
    method: "POST",
    headers: { Authorization: `Bearer ${c.token}`, "Content-Type": "application/json" },
    body: JSON.stringify(cmd),
  });
  if (!r.ok) throw new Error(`redis http ${r.status}`);
  const j = await r.json();
  if (j.error) throw new Error(`redis: ${j.error}`);
  return j.result;
}

// ---- memória (fallback e testes) ----
const mem = new Map();
function memGet(key) {
  const e = mem.get(key);
  if (!e) return null;
  if (e.exp && e.exp < Date.now()) {
    mem.delete(key);
    return null;
  }
  return e.v;
}
function memSet(key, v, ttl) {
  mem.set(key, { v, exp: ttl ? Date.now() + ttl * 1000 : 0 });
}

async function incrWindow(key, ttlSeconds) {
  if (isPersistent()) {
    try {
      const n = await redis(["INCR", key]);
      if (n === 1) await redis(["EXPIRE", key, String(ttlSeconds)]);
      return n;
    } catch (e) {
      console.error("[store] rate limit redis falhou, usando memória:", e.message);
    }
  }
  const n = (memGet(key) || 0) + 1;
  const e = mem.get(key);
  memSet(key, n, e && e.exp ? Math.max(1, Math.ceil((e.exp - Date.now()) / 1000)) : ttlSeconds);
  return n;
}

// Tenta reservar a chave. Retorna true se esta chamada ficou com a reserva.
async function claim(key, value, ttlSeconds) {
  if (isPersistent()) {
    const r = await redis(["SET", key, value, "NX", "EX", String(ttlSeconds)]);
    return r === "OK";
  }
  if (memGet(key) !== null) return false;
  memSet(key, value, ttlSeconds);
  return true;
}

async function get(key) {
  if (isPersistent()) return redis(["GET", key]);
  return memGet(key);
}

async function set(key, value, ttlSeconds) {
  if (isPersistent()) {
    return redis(ttlSeconds ? ["SET", key, value, "EX", String(ttlSeconds)] : ["SET", key, value]);
  }
  memSet(key, value, ttlSeconds);
  return "OK";
}

async function del(key) {
  if (isPersistent()) return redis(["DEL", key]);
  mem.delete(key);
  return 1;
}

function _resetMemory() {
  mem.clear();
}

module.exports = { isPersistent, incrWindow, claim, get, set, del, _resetMemory };
