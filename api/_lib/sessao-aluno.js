// Sessão do aluno: cookie assinado "codigo.sessao.expira.assinatura".
// - Sem Max-Age: o navegador apaga ao fechar (Chromebook compartilhado).
// - Mesmo assim, vale no máximo 3 horas (caso o Chrome reabra as abas e guarde o cookie).
// - "sessao" é a versão do PIN: trocar o PIN pelo painel derruba o login na hora.
import { assinarPara, iguais, local } from "./auth.js";
import { alunoDaSessao } from "./db.js";
import { ErroHttp } from "./http.js";

const COOKIE = "rc_aluno";
const DURACAO = 3 * 3600; // segundos
const PROPOSITO = "revisacomp-aluno";

export function cookieAluno(req, aluno) {
  const exp = Math.floor(Date.now() / 1000) + DURACAO;
  const corpo = `${aluno.codigo}.${aluno.sessao}.${exp}`;
  return `${COOKIE}=${corpo}.${assinarPara(PROPOSITO, corpo)}; Path=/; HttpOnly; SameSite=Lax${local(req) ? "" : "; Secure"}`;
}

export function cookieSairAluno(req) {
  return `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${local(req) ? "" : "; Secure"}`;
}

// Devolve o aluno logado (conferido no banco) ou null
export async function alunoLogado(req) {
  const m = new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`).exec(req.headers.cookie || "");
  if (!m) return null;
  const partes = m[1].split(".");
  if (partes.length !== 4) return null;
  const [codigo, sessao, exp, sig] = partes;
  if (!/^\d[A-Z0-9]{0,5}-\d{2,3}$/.test(codigo) || !/^\d+$/.test(sessao) || !/^\d+$/.test(exp)) return null;
  if (Number(exp) < Date.now() / 1000) return null;
  if (!iguais(sig, assinarPara(PROPOSITO, `${codigo}.${sessao}.${exp}`))) return null;
  return alunoDaSessao(codigo, sessao);
}

export async function exigirAluno(req) {
  const a = await alunoLogado(req);
  if (!a) throw new ErroHttp(401, "Entre com seu código e PIN.");
  return a;
}
