// GET: está logado?  POST { senha }: entrar.  DELETE: sair.
import { rota, json, lerCorpo, ErroHttp } from "./_lib/http.js";
import { senhaConfere, cookieSessao, cookieSair, logado } from "./_lib/auth.js";
import { usaGithub } from "./_lib/store.js";

const espera = (ms) => new Promise((r) => setTimeout(r, ms));

// Limite de tentativas erradas por IP, na memória da instância da função.
// A Vercel reaproveita instâncias, então isso freia ataques comuns; o limite entre instâncias
// fica na regra de rate limit da Vercel Firewall (ver COMO_EDITAR.md).
const JANELA = 15 * 60 * 1000;
const MAX_ERROS = 5;
const erros = new Map(); // ip → { n, desde }

function ipDe(req) {
  // Na Vercel, x-forwarded-for é definido pela própria plataforma (o valor do cliente é descartado)
  return String(req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "desconhecido").split(",")[0].trim();
}
function bloqueado(ip) {
  const e = erros.get(ip);
  if (!e) return 0;
  const resta = e.desde + JANELA - Date.now();
  if (resta <= 0) { erros.delete(ip); return 0; }
  return e.n >= MAX_ERROS ? resta : 0;
}
function registrarErro(ip) {
  const agora = Date.now();
  if (erros.size > 5000) for (const [k, v] of erros) if (v.desde + JANELA < agora) erros.delete(k);
  const e = erros.get(ip);
  if (!e || e.desde + JANELA < agora) erros.set(ip, { n: 1, desde: agora });
  else e.n++;
}

export default rota({
  GET: async (req, res) => {
    // A configuração só é mostrada a quem já entrou
    if (!logado(req)) return json(res, 200, { logado: false });
    json(res, 200, { logado: true, modo: usaGithub() ? "github" : "local", ia: Boolean(process.env.OPENAI_API_KEY) });
  },
  POST: async (req, res) => {
    const ip = ipDe(req);
    const resta = bloqueado(ip);
    if (resta) throw new ErroHttp(429, `Muitas tentativas erradas. Tente de novo em ${Math.ceil(resta / 60000)} min.`);
    const { senha } = await lerCorpo(req, 10_000);
    if (typeof senha !== "string" || !senhaConfere(senha)) {
      registrarErro(ip);
      await espera(1000);
      throw new ErroHttp(401, "Senha errada.");
    }
    erros.delete(ip);
    json(res, 200, { ok: true }, { "Set-Cookie": cookieSessao(req) });
  },
  DELETE: async (req, res) => json(res, 200, { ok: true }, { "Set-Cookie": cookieSair(req) }),
});
