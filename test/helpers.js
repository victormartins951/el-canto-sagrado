"use strict";
const { Readable } = require("stream");

function makeReq({ method = "GET", url = "/", headers = {}, body, query } = {}) {
  const raw = body === undefined ? "" : typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  const req = Readable.from(raw ? [Buffer.from(raw)] : []);
  req.method = method;
  req.url = url;
  req.headers = Object.assign({ "x-forwarded-for": `10.0.0.${Math.floor(Math.random() * 250)}` }, headers);
  if (body !== undefined && typeof body === "object" && !Buffer.isBuffer(body) && !req.headers["content-type"]) {
    req.headers["content-type"] = "application/json";
  }
  if (query) req.query = query;
  return req;
}

function makeRes() {
  return new Promise((resolve) => {
    const res = {
      statusCode: 200,
      headers: {},
      writableEnded: false,
      setHeader(k, v) {
        this.headers[k.toLowerCase()] = v;
      },
      end(data) {
        this.writableEnded = true;
        let json = null;
        try {
          json = data ? JSON.parse(data) : null;
        } catch (_) {}
        resolve({ status: this.statusCode, headers: this.headers, body: json });
      },
    };
    resolve.res = res;
    makeRes.last = res;
  });
}

async function call(handler, reqOpts) {
  let res;
  const done = new Promise((resolve) => {
    res = {
      statusCode: 200,
      headers: {},
      writableEnded: false,
      setHeader(k, v) {
        this.headers[k.toLowerCase()] = v;
      },
      end(data) {
        this.writableEnded = true;
        let json = null;
        try {
          json = data ? JSON.parse(data) : null;
        } catch (_) {}
        resolve({ status: this.statusCode, headers: this.headers, body: json });
      },
    };
  });
  await handler(makeReq(reqOpts), res);
  return done;
}

function freshModules() {
  for (const k of Object.keys(require.cache)) {
    if (k.includes(`${require("path").sep}api${require("path").sep}`)) delete require.cache[k];
  }
}

module.exports = { makeReq, makeRes, call, freshModules };
