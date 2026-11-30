// Utilidades HTTP comuns às funções da pasta api/ (Node puro: funciona na Vercel e no scripts/dev.js).

export async function lerCorpo(req, limite = 2_000_000) {
  if (req.body && typeof req.body === "object" && !Buffer.isBuffer(req.body)) return req.body;
  const partes = [];
  let total = 0;
  for await (const p of req) {
    total += p.length;
    if (total > limite) throw new ErroHttp(413, "Conteúdo grande demais.");
    partes.push(p);
  }
  const txt = Buffer.concat(partes).toString("utf8");
  if (!txt) return {};
  try { return JSON.parse(txt); } catch { throw new ErroHttp(400, "JSON inválido no pedido."); }
}

export class ErroHttp extends Error {
  constructor(status, mensagem, extra) { super(mensagem); this.status = status; this.extra = extra; }
}

export function json(res, status, obj, headers = {}) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers });
  res.end(JSON.stringify(obj));
}

// Envolve um handler: trata erros e exige JSON nos POST/PUT/DELETE (barra pedidos de outros sites).
export function rota(metodos) {
  return async (req, res) => {
    try {
      const fn = metodos[req.method];
      if (!fn) throw new ErroHttp(405, "Método não permitido.");
      if (req.method !== "GET" && !String(req.headers["content-type"] || "").includes("application/json")) {
        throw new ErroHttp(415, "Envie JSON.");
      }
      await fn(req, res);
    } catch (e) {
      const status = e.status || 500;
      if (status >= 500) console.error(e);
      json(res, status, { erro: e.message || "Erro interno.", ...(e.extra || {}) });
    }
  };
}

export const query = (req) => new URL(req.url, "http://x").searchParams;
