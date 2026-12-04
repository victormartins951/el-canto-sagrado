// Permite que o site no GitHub Pages chame esta API hospedada em outro domínio.
// ALLOWED_ORIGINS: domínios separados por vírgula. Padrão: o domínio do site.
const DEFAULT_ORIGINS = "https://elcantodesanmiguel.online,https://www.elcantodesanmiguel.online";

function applyCors(req, res) {
  const allowed = (process.env.ALLOWED_ORIGINS || DEFAULT_ORIGINS)
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const origin = req.headers.origin;
  if (origin && (allowed.includes("*") || allowed.includes(origin))) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
  }
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") {
    res.status(204).end();
    return true; // pré-requisição do navegador já respondida
  }
  return false;
}

module.exports = { applyCors };
