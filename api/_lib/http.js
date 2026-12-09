"use strict";
const { allowedOrigins } = require("./config");
const store = require("./store");

const MAX_JSON_BYTES = 8 * 1024;

class HttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code || "error";
  }
}

// CORS restrito: só responde com Access-Control-Allow-Origin para origens autorizadas.
// Requisições da mesma origem não enviam Origin em GET e não dependem disto.
function applyCors(req, res, methods) {
  const origin = req.headers.origin;
  res.setHeader("Vary", "Origin");
  if (origin) {
    if (!allowedOrigins().has(origin)) {
      throw new HttpError(403, "Origen no autorizado.", "origin_not_allowed");
    }
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Methods", `${methods.join(", ")}, OPTIONS`);
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    res.setHeader("Access-Control-Max-Age", "600");
  }
}

function readRaw(req, limit) {
  return new Promise((resolve, reject) => {
    // Em alguns ambientes o corpo já vem lido como Buffer.
    if (Buffer.isBuffer(req.rawBody)) return resolve(req.rawBody);
    const chunks = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (limit && size > limit) {
        reject(new HttpError(413, "Solicitud demasiado grande.", "too_large"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

async function readJson(req) {
  const ct = String(req.headers["content-type"] || "");
  if (!ct.includes("application/json")) {
    throw new HttpError(415, "Content-Type inválido.", "bad_content_type");
  }
  const raw = await readRaw(req, MAX_JSON_BYTES);
  if (!raw.length) return {};
  try {
    const parsed = JSON.parse(raw.toString("utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
    return parsed;
  } catch (_) {
    throw new HttpError(400, "JSON inválido.", "bad_json");
  }
}

function clientIp(req) {
  const fwd = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  return fwd || String(req.headers["x-real-ip"] || "") || (req.socket && req.socket.remoteAddress) || "unknown";
}

async function rateLimit(req, bucket, max, windowSeconds) {
  const key = `rl:${bucket}:${clientIp(req)}`;
  const count = await store.incrWindow(key, windowSeconds);
  if (count > max) {
    throw new HttpError(429, "Demasiados intentos. Espera un momento e inténtalo de nuevo.", "rate_limited");
  }
}

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}

// Envolve um handler: CORS, métodos, erros. Nunca devolve detalhes internos ao cliente.
function handler(methods, fn) {
  return async (req, res) => {
    try {
      applyCors(req, res, methods);
      if (req.method === "OPTIONS") {
        res.statusCode = 204;
        return res.end();
      }
      if (!methods.includes(req.method)) {
        res.setHeader("Allow", methods.join(", "));
        throw new HttpError(405, "Método no permitido.", "method_not_allowed");
      }
      const out = await fn(req, res);
      if (!res.writableEnded) send(res, 200, out || { ok: true });
    } catch (err) {
      if (err instanceof HttpError) {
        return send(res, err.status, { error: err.message, code: err.code });
      }
      // Erros da Stripe com mensagem amigável para o cliente (ex.: cartão recusado).
      if (err && err.type === "StripeCardError") {
        return send(res, 402, { error: err.message, code: err.code || "card_error" });
      }
      console.error("[api] erro inesperado:", err && err.type, err && err.code, err && err.message);
      return send(res, 500, { error: "No pudimos procesar la solicitud. Inténtalo de nuevo.", code: "internal" });
    }
  };
}

function getQuery(req) {
  if (req.query && typeof req.query === "object") return req.query;
  const u = new URL(req.url, "http://localhost");
  return Object.fromEntries(u.searchParams.entries());
}

const SESSION_ID_RE = /^cs_(test|live)_[A-Za-z0-9]{10,200}$/;
const PI_ID_RE = /^pi_[A-Za-z0-9]{10,100}$/;

function requireSessionId(value) {
  const v = String(value || "");
  if (!SESSION_ID_RE.test(v)) throw new HttpError(400, "Pedido inválido.", "bad_session_id");
  return v;
}

function requirePaymentIntentId(value) {
  const v = String(value || "");
  if (!PI_ID_RE.test(v)) throw new HttpError(400, "Pago inválido.", "bad_payment_intent");
  return v;
}

module.exports = {
  HttpError,
  handler,
  readRaw,
  readJson,
  rateLimit,
  send,
  getQuery,
  clientIp,
  requireSessionId,
  requirePaymentIntentId,
  applyCors,
};
