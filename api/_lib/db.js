// Banco de dados das turmas, alunos e progresso (Postgres: Neon na Vercel).
// A URL vem de REVISACOMP_DATABASE_URL (criada pela integração Neon da Vercel) ou DATABASE_URL.
// Sem URL (npm run dev sem banco), as rotas de aluno e turma respondem 503 e o site funciona sem login.
//
// Dados guardados (o mínimo, pois são alunos menores de idade): primeiro nome, turma, PIN (só o hash) e notas.
import crypto from "node:crypto";
import pg from "pg";
import { attachDatabasePool } from "@vercel/functions";
import { ErroHttp } from "./http.js";

const URL_BANCO = () => process.env.REVISACOMP_DATABASE_URL || process.env.DATABASE_URL || "";
export const temBanco = () => Boolean(URL_BANCO());

let pool = null;
let pronto = null;

function conexao() {
  if (!temBanco()) throw new ErroHttp(503, "O login de alunos não está configurado (falta o banco de dados).");
  if (!pool) {
    const url = URL_BANCO();
    const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url);
    pool = new pg.Pool({ connectionString: url, max: 5, ssl: local ? false : { rejectUnauthorized: true } });
    attachDatabasePool(pool); // fecha conexões ociosas antes de a função da Vercel ser suspensa
  }
  return pool;
}

// Cria as tabelas na primeira vez (uma vez por instância da função)
const ESQUEMA = `
CREATE TABLE IF NOT EXISTS turmas (
  id     text PRIMARY KEY,
  serie  text NOT NULL,
  criada timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS alunos (
  codigo        text PRIMARY KEY,
  turma         text NOT NULL REFERENCES turmas(id) ON DELETE CASCADE,
  numero        int  NOT NULL,
  nome          text NOT NULL,
  pin_hash      text NOT NULL,
  sessao        int  NOT NULL DEFAULT 1,
  erros         int  NOT NULL DEFAULT 0,
  bloqueado_ate timestamptz,
  ultimo_acesso timestamptz,
  UNIQUE (turma, numero)
);
CREATE TABLE IF NOT EXISTS progresso (
  codigo     text NOT NULL REFERENCES alunos(codigo) ON DELETE CASCADE,
  chave      text NOT NULL,
  assunto    text NOT NULL,
  score      real NOT NULL,
  total      real NOT NULL,
  atualizado timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (codigo, chave)
);`;

async function q(sql, params) {
  const p = conexao();
  if (!pronto) pronto = p.query(ESQUEMA).catch((e) => { pronto = null; throw e; });
  await pronto;
  return p.query(sql, params);
}

/* ---------------- PIN ---------------- */
export const novoPin = () => String(crypto.randomInt(0, 10000)).padStart(4, "0");

function hashPin(pin) {
  const sal = crypto.randomBytes(16);
  return `scrypt$${sal.toString("base64url")}$${crypto.scryptSync(pin, sal, 32).toString("base64url")}`;
}
function pinConfere(pin, guardado) {
  const [, sal, h] = String(guardado).split("$");
  if (!sal || !h) return false;
  const a = crypto.scryptSync(String(pin), Buffer.from(sal, "base64url"), 32);
  const b = Buffer.from(h, "base64url");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/* ---------------- Validação ---------------- */
export const ID_TURMA = /^[0-9][A-Z0-9]{0,5}$/; // 6A, 7B, 9C2…
export function normalizarTurma(id) {
  const t = String(id || "").trim().toUpperCase();
  if (!ID_TURMA.test(t)) throw new ErroHttp(400, "Código da turma inválido. Use o número da série e a letra, como 6A.");
  return t;
}
export function normalizarCodigo(c) {
  return String(c || "").trim().toUpperCase().replace(/\s+/g, "").replace(/^(\d[A-Z0-9]{0,5})[-–]?0*(\d{1,3})$/, (_, t, n) => `${t}-${n.padStart(2, "0")}`);
}
function limparNomes(nomes) {
  if (!Array.isArray(nomes)) throw new ErroHttp(400, "Envie a lista de nomes.");
  const lista = nomes.map((n) => String(n || "").replace(/\s+/g, " ").trim()).filter(Boolean);
  if (!lista.length) throw new ErroHttp(400, "A lista de nomes está vazia.");
  if (lista.length > 60) throw new ErroHttp(400, "No máximo 60 alunos por vez.");
  for (const n of lista) if (n.length > 40) throw new ErroHttp(400, `Nome comprido demais: "${n.slice(0, 40)}…". Use só o primeiro nome (e a inicial, se repetir).`);
  return lista;
}

/* ---------------- Turmas (painel) ---------------- */
export async function listarTurmas() {
  const r = await q(`SELECT t.id, t.serie, count(a.codigo)::int AS alunos
                     FROM turmas t LEFT JOIN alunos a ON a.turma = t.id
                     GROUP BY t.id ORDER BY t.id`);
  return r.rows;
}

// Devolve os alunos criados COM o PIN em texto: é a única vez que ele aparece.
export async function criarTurma(id, serie, nomes) {
  const turma = normalizarTurma(id);
  if (!/^[a-z0-9-]+$/.test(String(serie || ""))) throw new ErroHttp(400, "Escolha a série da turma.");
  const lista = limparNomes(nomes);
  const ins = await q("INSERT INTO turmas (id, serie) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING id", [turma, serie]);
  if (!ins.rowCount) throw new ErroHttp(409, `A turma ${turma} já existe. Abra a turma para acrescentar alunos.`);
  return adicionarAlunos(turma, lista);
}

export async function adicionarAlunos(id, nomes) {
  const turma = normalizarTurma(id);
  const lista = limparNomes(nomes);
  const t = await q("SELECT id FROM turmas WHERE id = $1", [turma]);
  if (!t.rowCount) throw new ErroHttp(404, `A turma ${turma} não existe.`);
  const max = await q("SELECT coalesce(max(numero), 0)::int AS n FROM alunos WHERE turma = $1", [turma]);
  let numero = max.rows[0].n;
  if (numero + lista.length > 999) throw new ErroHttp(400, "Turma cheia.");
  const criados = [];
  for (const nome of lista) {
    numero++;
    const codigo = `${turma}-${String(numero).padStart(2, "0")}`;
    const pin = novoPin();
    await q("INSERT INTO alunos (codigo, turma, numero, nome, pin_hash) VALUES ($1, $2, $3, $4, $5)", [codigo, turma, numero, nome, hashPin(pin)]);
    criados.push({ codigo, nome, pin });
  }
  return criados;
}

export async function trocarPin(codigo) {
  const c = normalizarCodigo(codigo);
  const pin = novoPin();
  // sessao + 1: quem estava logado com esse código sai na hora
  const r = await q("UPDATE alunos SET pin_hash = $2, sessao = sessao + 1, erros = 0, bloqueado_ate = NULL WHERE codigo = $1 RETURNING codigo, nome", [c, hashPin(pin)]);
  if (!r.rowCount) throw new ErroHttp(404, "Aluno não encontrado.");
  return { ...r.rows[0], pin };
}

export async function removerAluno(codigo) {
  const r = await q("DELETE FROM alunos WHERE codigo = $1", [normalizarCodigo(codigo)]);
  if (!r.rowCount) throw new ErroHttp(404, "Aluno não encontrado.");
}

export async function apagarTurma(id) {
  const r = await q("DELETE FROM turmas WHERE id = $1", [normalizarTurma(id)]);
  if (!r.rowCount) throw new ErroHttp(404, "Turma não encontrada.");
}

// Alunos da turma e o progresso de cada um (para a tabela do painel)
export async function relatorioTurma(id) {
  const turma = normalizarTurma(id);
  const t = await q("SELECT id, serie FROM turmas WHERE id = $1", [turma]);
  if (!t.rowCount) throw new ErroHttp(404, `A turma ${turma} não existe.`);
  const alunos = await q("SELECT codigo, numero, nome, ultimo_acesso FROM alunos WHERE turma = $1 ORDER BY numero", [turma]);
  const prog = await q(`SELECT p.codigo, p.chave, p.assunto, p.score, p.total
                        FROM progresso p JOIN alunos a ON a.codigo = p.codigo WHERE a.turma = $1`, [turma]);
  const porAluno = {};
  for (const p of prog.rows) (porAluno[p.codigo] ||= {})[p.chave] = { assunto: p.assunto, score: p.score, total: p.total };
  return { ...t.rows[0], alunos: alunos.rows.map((a) => ({ ...a, progresso: porAluno[a.codigo] || {} })) };
}

/* ---------------- Login do aluno ---------------- */
const MAX_ERROS = 5;
const BLOQUEIO_MIN = 10;

// Confere código + PIN. Depois de 5 PINs errados, o código fica bloqueado por 10 minutos.
export async function entrar(codigo, pin) {
  const c = normalizarCodigo(codigo);
  if (!/^\d{4}$/.test(String(pin || ""))) throw new ErroHttp(400, "O PIN tem 4 números.");
  const r = await q("SELECT codigo, nome, turma, pin_hash, sessao, erros, bloqueado_ate FROM alunos WHERE codigo = $1", [c]);
  const a = r.rows[0];
  if (a && a.bloqueado_ate && new Date(a.bloqueado_ate) > new Date()) {
    const min = Math.ceil((new Date(a.bloqueado_ate) - Date.now()) / 60000);
    throw new ErroHttp(429, `Muitas tentativas erradas. Tente de novo em ${min} min ou peça um PIN novo ao professor.`);
  }
  if (!a || !pinConfere(pin, a.pin_hash)) {
    if (a) {
      await q(`UPDATE alunos SET erros = CASE WHEN erros + 1 >= $2 THEN 0 ELSE erros + 1 END,
                                 bloqueado_ate = CASE WHEN erros + 1 >= $2 THEN now() + make_interval(mins => $3) ELSE bloqueado_ate END
               WHERE codigo = $1`, [c, MAX_ERROS, BLOQUEIO_MIN]);
    }
    return null;
  }
  await q("UPDATE alunos SET erros = 0, bloqueado_ate = NULL, ultimo_acesso = now() WHERE codigo = $1", [c]);
  return { codigo: a.codigo, nome: a.nome, turma: a.turma, sessao: a.sessao };
}

// Confere se o cookie ainda vale (o aluno existe e o PIN não foi trocado depois)
export async function alunoDaSessao(codigo, sessao) {
  const r = await q(`SELECT a.codigo, a.nome, a.turma, a.sessao, t.serie FROM alunos a JOIN turmas t ON t.id = a.turma WHERE a.codigo = $1`, [codigo]);
  const a = r.rows[0];
  return a && a.sessao === Number(sessao) ? a : null;
}

/* ---------------- Progresso ---------------- */
export async function lerProgresso(codigo) {
  const r = await q("SELECT chave, assunto, score, total FROM progresso WHERE codigo = $1", [codigo]);
  return Object.fromEntries(r.rows.map((p) => [p.chave, { assunto: p.assunto, score: p.score, total: p.total }]));
}

// Guarda só se for a melhor nota (mesma regra do app.js)
export async function salvarProgresso(codigo, chave, assunto, score, total) {
  await q(`INSERT INTO progresso (codigo, chave, assunto, score, total) VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (codigo, chave) DO UPDATE SET score = EXCLUDED.score, total = EXCLUDED.total, assunto = EXCLUDED.assunto, atualizado = now()
           WHERE EXCLUDED.score / EXCLUDED.total >= progresso.score / progresso.total`, [codigo, chave, assunto, score, total]);
  await q("UPDATE alunos SET ultimo_acesso = now() WHERE codigo = $1", [codigo]);
}
