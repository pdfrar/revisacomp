// Servidor local para ver o site gerado em dist/ (como na Vercel, com URLs sem .html).
// Também roda as funções da pasta api/ (o painel /admin) e lê as variáveis do arquivo .env.local.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIST = path.join(ROOT, "dist");
const PORT = Number(process.env.PORT || 3000);
// Só este computador acessa (o painel grava arquivos). Para abrir na rede: HOST=0.0.0.0 npm run dev
const HOST = process.env.HOST || "127.0.0.1";
const TYPES = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".svg": "image/svg+xml", ".webp": "image/webp", ".ico": "image/x-icon" };

const envLocal = path.join(ROOT, ".env.local");
if (fs.existsSync(envLocal)) process.loadEnvFile(envLocal); // Node 20.12+

// Depois de salvar pelo painel (no modo local), gera o site de novo
let gerando = null;
function regerar() {
  if (gerando) return;
  gerando = spawn(process.execPath, [path.join(ROOT, "scripts", "build.js")], { stdio: "inherit" });
  gerando.on("exit", () => { gerando = null; });
}

async function api(req, res, nome) {
  const arq = path.join(ROOT, "api", `${nome}.js`);
  if (!/^[a-z-]+$/.test(nome) || !fs.existsSync(arq)) { res.writeHead(404); return res.end(); }
  const { default: handler } = await import(pathToFileURL(arq).href);
  await handler(req, res);
  if (nome === "conteudo" && req.method === "POST" && res.statusCode === 200 && !process.env.GITHUB_TOKEN) regerar();
}

http.createServer((req, res) => {
  const url = decodeURIComponent(req.url.split("?")[0]).replace(/\/+$/, "") || "/";
  const m = /^\/api\/([^/]+)$/.exec(url);
  if (m) return api(req, res, m[1]).catch((e) => { console.error(e); if (!res.headersSent) res.writeHead(500); res.end(); });
  const base = path.join(DIST, path.normalize(url).replace(/^(\.\.[/\\])+/, ""));
  const tries = url === "/" ? [path.join(DIST, "index.html")] : [base, base + ".html", path.join(base, "index.html")];
  const file = tries.find((f) => (f === DIST || f.startsWith(DIST + path.sep)) && fs.existsSync(f) && fs.statSync(f).isFile());
  if (!file) { res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }); return res.end("Página não encontrada"); }
  res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream" });
  fs.createReadStream(file).pipe(res);
}).listen(PORT, HOST, () => {
  console.log(`Site em http://localhost:${PORT}  ·  painel em http://localhost:${PORT}/admin  (Ctrl+C para parar)`);
  if (!process.env.ADMIN_PASSWORD) console.log("! Para usar o painel, crie o arquivo .env.local com ADMIN_PASSWORD=... (veja COMO_EDITAR.md)");
  if (HOST !== "127.0.0.1" && HOST !== "localhost") console.log(`! Aberto na rede (HOST=${HOST}): qualquer pessoa na mesma rede vê o painel, sem HTTPS.`);
  console.log(process.env.GITHUB_TOKEN ? "! GITHUB_TOKEN definido: o painel grava direto no GitHub." : "  O painel grava nos arquivos de conteudo/ deste computador.");
});
