// GET: quem está logado?  POST { codigo, pin }: entrar.  DELETE: sair.
import { rota, json, lerCorpo, ErroHttp } from "./_lib/http.js";
import { temBanco, entrar } from "./_lib/db.js";
import { cookieAluno, cookieSairAluno, alunoLogado } from "./_lib/sessao-aluno.js";

const espera = (ms) => new Promise((r) => setTimeout(r, ms));

// Além do bloqueio por código (no banco), freia quem tenta muitos códigos do mesmo IP.
// Na escola, os Chromebooks saem pelo mesmo IP: o limite é folgado para uma turma inteira.
const JANELA = 10 * 60 * 1000;
const MAX_ERROS_IP = 40;
const errosIp = new Map();
const ipDe = (req) => String(req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "?").split(",")[0].trim();

export default rota({
  GET: async (req, res) => {
    if (!temBanco()) return json(res, 200, { ativo: false, logado: false });
    const a = await alunoLogado(req);
    if (!a) return json(res, 200, { ativo: true, logado: false });
    json(res, 200, { ativo: true, logado: true, codigo: a.codigo, nome: a.nome, turma: a.turma, serie: a.serie });
  },
  POST: async (req, res) => {
    const ip = ipDe(req);
    const e = errosIp.get(ip);
    if (e && e.desde + JANELA > Date.now() && e.n >= MAX_ERROS_IP) throw new ErroHttp(429, "Muitas tentativas erradas. Espere alguns minutos.");
    const { codigo, pin } = await lerCorpo(req, 2_000);
    const a = await entrar(codigo, pin);
    if (!a) {
      const agora = Date.now();
      if (!e || e.desde + JANELA < agora) errosIp.set(ip, { n: 1, desde: agora }); else e.n++;
      if (errosIp.size > 5000) errosIp.clear();
      await espera(800);
      throw new ErroHttp(401, "Código ou PIN errado.");
    }
    json(res, 200, { ok: true, codigo: a.codigo, nome: a.nome, turma: a.turma }, { "Set-Cookie": cookieAluno(req, a) });
  },
  DELETE: async (req, res) => json(res, 200, { ok: true }, { "Set-Cookie": cookieSairAluno(req) }),
});
