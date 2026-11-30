// Onde o painel lê e grava o conteúdo.
// - Com GITHUB_TOKEN: lê e grava direto na branch do GitHub (cada "Salvar" vira um commit e a Vercel reconstrói o site).
// - Sem GITHUB_TOKEN (npm run dev): lê e grava os arquivos da pasta conteudo/ no disco.
// O "sha" de cada arquivo é o sha de blob do Git, nos dois casos: serve para detectar que alguém mudou o arquivo no meio.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ErroHttp } from "./http.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const REPO = process.env.GITHUB_REPO || "pdfrar/revisacomp";
const BRANCH = process.env.GITHUB_BRANCH || "main";

export const usaGithub = () => Boolean(process.env.GITHUB_TOKEN);

// Só arquivos .md/.json dentro de conteudo/, sem "..".
export function caminhoValido(p) {
  return typeof p === "string" && /^conteudo\/[a-z0-9][a-z0-9_\-/]*\.(json|md)$/.test(p) && !p.includes("..") && !p.includes("//");
}
function conferir(p) {
  if (!caminhoValido(p)) throw new ErroHttp(400, `Caminho não permitido: ${p}`);
}

const shaBlob = (txt) => {
  const buf = Buffer.from(txt, "utf8");
  return crypto.createHash("sha1").update(`blob ${buf.length}\0`).update(buf).digest("hex");
};

/* ---------------- GitHub ---------------- */
async function gh(metodo, rota, corpo) {
  const r = await fetch(`https://api.github.com/repos/${REPO}${rota}`, {
    method: metodo,
    headers: {
      Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "revisacomp-admin",
      ...(corpo ? { "Content-Type": "application/json" } : {}),
    },
    body: corpo ? JSON.stringify(corpo) : undefined,
  });
  const dados = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = new ErroHttp(r.status === 404 ? 404 : 502, `GitHub respondeu ${r.status}: ${dados.message || "erro"}`);
    e.ghStatus = r.status;
    throw e;
  }
  return dados;
}
const seg = (p) => p.split("/").map(encodeURIComponent).join("/");

async function arvore(ref = BRANCH) {
  const t = await gh("GET", `/git/trees/${encodeURIComponent(ref)}?recursive=1`);
  return new Map(t.tree.filter((x) => x.type === "blob" && x.path.startsWith("conteudo/")).map((x) => [x.path, x.sha]));
}

/* ---------------- Disco ---------------- */
function listarDisco(dir = path.join(ROOT, "conteudo"), out = new Map()) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) listarDisco(f, out);
    else {
      const rel = path.relative(ROOT, f).split(path.sep).join("/");
      out.set(rel, shaBlob(fs.readFileSync(f, "utf8").replace(/\r\n?/g, "\n")));
    }
  }
  return out;
}

/* ---------------- API comum ---------------- */
export async function listar() {
  const m = usaGithub() ? await arvore() : listarDisco();
  return [...m].map(([p, sha]) => ({ path: p, sha })).sort((a, b) => a.path.localeCompare(b.path));
}

export async function ler(p) {
  conferir(p);
  if (usaGithub()) {
    const d = await gh("GET", `/contents/${seg(p)}?ref=${encodeURIComponent(BRANCH)}`);
    return { path: p, sha: d.sha, conteudo: Buffer.from(d.content, "base64").toString("utf8").replace(/\r\n?/g, "\n") };
  }
  const f = path.join(ROOT, p);
  if (!fs.existsSync(f)) throw new ErroHttp(404, `Arquivo não existe: ${p}`);
  const conteudo = fs.readFileSync(f, "utf8").replace(/\r\n?/g, "\n");
  return { path: p, sha: shaBlob(conteudo), conteudo };
}

// mudancas: [{ path, conteudo (string, ou null para apagar), sha (o que você leu; null = arquivo novo) }]
export async function gravar(mudancas, mensagem) {
  if (!Array.isArray(mudancas) || !mudancas.length) throw new ErroHttp(400, "Nada para salvar.");
  mudancas.forEach((m) => conferir(m.path));
  const atual = usaGithub() ? await arvore() : listarDisco();

  const conflitos = mudancas.filter((m) => (atual.get(m.path) || null) !== (m.sha || null)).map((m) => m.path);
  if (conflitos.length) {
    throw new ErroHttp(409, "Alguém mudou estes arquivos depois que você abriu. Recarregue e refaça a mudança.", { conflitos });
  }

  if (!usaGithub()) {
    for (const m of mudancas) {
      const f = path.join(ROOT, m.path);
      if (m.conteudo === null) {
        fs.rmSync(f, { force: true });
        const dir = path.dirname(f);
        if (fs.existsSync(dir) && !fs.readdirSync(dir).length) fs.rmdirSync(dir);
      } else {
        fs.mkdirSync(path.dirname(f), { recursive: true });
        fs.writeFileSync(f, m.conteudo);
      }
    }
    return { local: true, shas: Object.fromEntries(mudancas.map((m) => [m.path, m.conteudo === null ? null : shaBlob(m.conteudo)])) };
  }

  const ref = await gh("GET", `/git/ref/heads/${encodeURIComponent(BRANCH)}`);
  const pai = ref.object.sha;
  const commitPai = await gh("GET", `/git/commits/${pai}`);
  const tree = await gh("POST", "/git/trees", {
    base_tree: commitPai.tree.sha,
    tree: mudancas.map((m) => (m.conteudo === null
      ? { path: m.path, mode: "100644", type: "blob", sha: null }
      : { path: m.path, mode: "100644", type: "blob", content: m.conteudo })),
  });
  const commit = await gh("POST", "/git/commits", { message: mensagem, tree: tree.sha, parents: [pai] });
  try {
    await gh("PATCH", `/git/refs/heads/${encodeURIComponent(BRANCH)}`, { sha: commit.sha, force: false });
  } catch (e) {
    if (e.ghStatus === 422) throw new ErroHttp(409, "A branch mudou enquanto salvava. Tente salvar de novo.");
    throw e;
  }
  const depois = await arvore(commit.sha);
  return {
    commit: commit.sha,
    url: `https://github.com/${REPO}/commit/${commit.sha}`,
    shas: Object.fromEntries(mudancas.map((m) => [m.path, depois.get(m.path) || null])),
  };
}

// Estado do build da Vercel para um commit (pelo status que a Vercel publica no GitHub). Melhor esforço.
export async function statusCommit(sha) {
  if (!usaGithub() || !/^[0-9a-f]{40}$/.test(sha)) return { estado: "desconhecido" };
  try {
    const s = await gh("GET", `/commits/${sha}/status`);
    const v = s.statuses.find((x) => /vercel/i.test(x.context)) || s.statuses[0];
    return { estado: v ? v.state : "pendente", link: v?.target_url || null };
  } catch {
    return { estado: "desconhecido" };
  }
}
