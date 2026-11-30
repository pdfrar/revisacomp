// Login do painel: uma senha só (ADMIN_PASSWORD) e um cookie assinado com HMAC.
// Trocar a senha na Vercel derruba todas as sessões abertas.
import crypto from "node:crypto";
import { ErroHttp } from "./http.js";

const COOKIE = "rc_admin";
const DURACAO = 7 * 24 * 3600; // 7 dias, em segundos

function chave() {
  const senha = process.env.ADMIN_PASSWORD;
  if (!senha || senha.length < 8) throw new ErroHttp(500, "ADMIN_PASSWORD não configurada (mínimo 8 caracteres).");
  return crypto.createHash("sha256").update("revisacomp-sessao:" + senha).digest();
}

const assinar = (txt) => crypto.createHmac("sha256", chave()).update(txt).digest("base64url");

function iguais(a, b) {
  const x = crypto.createHash("sha256").update(String(a)).digest();
  const y = crypto.createHash("sha256").update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
}

export function senhaConfere(senha) {
  chave(); // garante que está configurada
  return iguais(senha, process.env.ADMIN_PASSWORD);
}

const local = (req) => /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host || "");

export function cookieSessao(req) {
  const exp = Math.floor(Date.now() / 1000) + DURACAO;
  const token = `${exp}.${assinar(String(exp))}`;
  return `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${DURACAO}${local(req) ? "" : "; Secure"}`;
}

export function cookieSair(req) {
  return `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${local(req) ? "" : "; Secure"}`;
}

export function logado(req) {
  const m = new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`).exec(req.headers.cookie || "");
  if (!m) return false;
  const [exp, sig] = m[1].split(".");
  if (!exp || !sig || Number(exp) < Date.now() / 1000) return false;
  return iguais(sig, assinar(exp));
}

export function exigirLogin(req) {
  if (!logado(req)) throw new ErroHttp(401, "Entre com a senha do painel.");
}
