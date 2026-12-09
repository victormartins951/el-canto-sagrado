"use strict";
// Servidor local para testes (equivalente simplificado ao `vercel dev`):
// serve os arquivos estáticos e encaminha /api/<nome> para api/<nome>.js.
// Uso: node scripts/dev-server.js  (lê .env.local se existir; porta 3000)
const http = require("http");
const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..");
const envFile = path.join(root, ".env.local");
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m || process.env[m[1]] !== undefined) continue;
    process.env[m[1]] = m[2].replace(/^"(.*)"$/, "$1");
  }
}
process.env.ALLOW_LOCALHOST = process.env.ALLOW_LOCALHOST || "1";
const PORT = Number(process.env.PORT || 3000);
if (!process.env.VERCEL_URL) process.env.VERCEL_URL = `localhost:${PORT}`;

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".ico": "image/x-icon" };

http
  .createServer(async (req, res) => {
    const u = new URL(req.url, `http://localhost:${PORT}`);
    const started = Date.now();
    res.on("finish", () => console.log(`${req.method} ${u.pathname} ${res.statusCode} ${Date.now() - started}ms`));
    if (u.pathname.startsWith("/api/")) {
      const name = u.pathname.slice(5).replace(/[^a-z0-9-]/gi, "");
      const file = path.join(root, "api", `${name}.js`);
      if (!name || !fs.existsSync(file)) {
        res.statusCode = 404;
        return res.end("not found");
      }
      req.query = Object.fromEntries(u.searchParams.entries());
      // recarrega o código da API a cada requisição (estado em memória é perdido, como num cold start)
      if (process.env.DEV_HOT_RELOAD !== "0") {
        for (const k of Object.keys(require.cache)) if (k.startsWith(path.join(root, "api"))) delete require.cache[k];
      }
      try {
        await require(file)(req, res);
      } catch (e) {
        console.error(e);
        if (!res.writableEnded) {
          res.statusCode = 500;
          res.end("error");
        }
      }
      return;
    }
    let p = decodeURIComponent(u.pathname);
    if (p.endsWith("/")) p += "index.html";
    const file = path.normalize(path.join(root, p));
    if (!file.startsWith(root) || /[\\/]\.(env|git)/.test(file) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.statusCode = 404;
      return res.end("not found");
    }
    res.setHeader("Content-Type", TYPES[path.extname(file)] || "application/octet-stream");
    fs.createReadStream(file).pipe(res);
  })
  .listen(PORT, () => console.log(`dev server: http://localhost:${PORT}`));
