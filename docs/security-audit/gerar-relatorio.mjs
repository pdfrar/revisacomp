// Gera o relatório de auditoria de segurança em PDF (A4) a partir de achados.mjs.
// Uso (Node 22+, Google Chrome instalado):  node docs/security-audit/gerar-relatorio.mjs
// Sem dependências: monta um HTML com gráficos em SVG e imprime pelo Chrome headless (protocolo DevTools).
// Saídas: relatorio-auditoria-seguranca.pdf, relatorio.html e issues.md nesta pasta.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { meta, metodologia, CATS, achados, fortes, recomendacoes, issues } from "./achados.mjs";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const PDF = path.join(AQUI, "relatorio-auditoria-seguranca.pdf");
const HTML = path.join(AQUI, "relatorio.html");
const MD = path.join(AQUI, "issues.md");
const CHROME = process.env.CHROME || ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser"].find((c) => fs.existsSync(c));

const SEV = {
  critica: { nome: "Crítica", cor: "#B91C1C" },
  alta: { nome: "Alta", cor: "#EA580C" },
  media: { nome: "Média", cor: "#D97706" },
  baixa: { nome: "Baixa", cor: "#2563EB" },
  info: { nome: "Informativa", cor: "#6B7280" },
};
const FORTE = "#059669";
const ORDEM = ["critica", "alta", "media", "baixa", "info"];
const TITULO = `Relatório de Auditoria de Segurança — ${meta.projeto}`;

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const chip = (sev) => `<span class="chip" style="background:${SEV[sev].cor}">${SEV[sev].nome}</span>`;
const conta = Object.fromEntries(ORDEM.map((s) => [s, achados.filter((a) => a.sev === s).length]));

/* ---------------- Gráficos (SVG) ---------------- */
function rosca() {
  const total = achados.length, R = 70, r = 44, cx = 90, cy = 90;
  let ang = -Math.PI / 2, arcos = "";
  for (const s of ORDEM) {
    if (!conta[s]) continue;
    const a2 = ang + (conta[s] / total) * Math.PI * 2;
    const big = a2 - ang > Math.PI ? 1 : 0;
    const p = (rad, raio) => `${(cx + raio * Math.cos(rad)).toFixed(2)} ${(cy + raio * Math.sin(rad)).toFixed(2)}`;
    arcos += `<path d="M ${p(ang, R)} A ${R} ${R} 0 ${big} 1 ${p(a2, R)} L ${p(a2, r)} A ${r} ${r} 0 ${big} 0 ${p(ang, r)} Z" fill="${SEV[s].cor}" stroke="#fff" stroke-width="2"/>`;
    ang = a2;
  }
  const legenda = ORDEM.map((s, i) => `<g transform="translate(200 ${28 + i * 26})"><rect width="14" height="14" rx="3" fill="${SEV[s].cor}"/><text x="22" y="12" class="lg">${SEV[s].nome}</text><text x="150" y="12" class="lg n" text-anchor="end">${conta[s]}</text></g>`).join("");
  return `<svg viewBox="0 0 360 180" class="graf" role="img" aria-label="Achados por severidade">${arcos}
<text x="${cx}" y="${cy - 2}" text-anchor="middle" class="tot">${total}</text><text x="${cx}" y="${cy + 18}" text-anchor="middle" class="tot-l">achados</text>${legenda}</svg>`;
}

function barras() {
  const cats = Object.keys(CATS).map(Number);
  const max = Math.max(1, ...cats.map((c) => achados.filter((a) => a.cat === c).length));
  const L = 190, W = 150, H = 22, G = 10;
  const linhas = cats.map((c, i) => {
    const y = 8 + i * (H + G);
    let x = L, seg = "";
    for (const s of ORDEM) {
      const n = achados.filter((a) => a.cat === c && a.sev === s).length;
      if (!n) continue;
      const w = (n / max) * W;
      seg += `<rect x="${x}" y="${y}" width="${w}" height="${H}" fill="${SEV[s].cor}"/>`;
      x += w;
    }
    const n = achados.filter((a) => a.cat === c).length;
    return `<text x="${L - 8}" y="${y + 15}" text-anchor="end" class="lg">${esc(CATS[c])}</text>
<rect x="${L}" y="${y}" width="${W}" height="${H}" fill="#F1F3F7" rx="3"/>${seg}<text x="${x + 6}" y="${y + 15}" class="lg n">${n || "0"}</text>`;
  }).join("");
  return `<svg viewBox="0 0 380 ${10 + cats.length * (H + G)}" class="graf" role="img" aria-label="Achados por categoria">${linhas}</svg>`;
}

/* ---------------- Issues em Markdown ---------------- */
function issueMd(it, n) {
  const relacionados = it.achados.map((id) => achados.find((a) => a.id === id)).map((a) => `${a.id} (${SEV[a.sev].nome.toLowerCase()}): ${a.titulo}`).join("; ");
  return `--- ISSUE ${n} ---
# ${it.titulo}

**Labels sugeridas:** ${it.labels}

**Achados do relatório:** ${relacionados}

## Problema
${it.problema}

## Evidência
${it.evidencia}

## Impacto
${it.impacto}

## Sugestão de correção
${it.correcao}

## Critérios de aceite
${it.aceite}
--- FIM ISSUE ${n} ---`;
}

/* ---------------- HTML ---------------- */
const porCat = (c) => achados.filter((a) => a.cat === c);
const naoSeAplica = {
  1: "Não se aplica à stack: não há banco de dados nem multi-inquilino. O site tem um único dono e o conteúdo é público por definição. O equivalente (sessão exigida para ler/gravar pela API) está correto: ver Pontos fortes.",
  3: "Não se aplica no sentido clássico: existe um único papel (administrador) e os objetos são arquivos acessados por caminho. A variante relevante, path traversal, foi verificada em todos os handlers e está bloqueada (store.js:18-23).",
  4: "Nenhum achado. Árvore de arquivos, histórico git completo, bundle dist/ e arquivos .env verificados sem segredos; não há defaults de segredo.",
};

const html = `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(TITULO)}</title>
<style>
* { box-sizing: border-box; }
body { margin: 0; font-family: "Nunito", "Segoe UI", "DejaVu Sans", "Liberation Sans", Arial, sans-serif; color: #141B34; font-size: 10.5pt; line-height: 1.45; }
h1, h2, h3 { line-height: 1.2; margin: 0; }
h2 { font-size: 17pt; margin: 0 0 10px; color: #141B34; border-bottom: 3px solid #4B4DED; padding-bottom: 6px; }
h3 { font-size: 12.5pt; margin: 16px 0 8px; }
p { margin: 0 0 8px; }
code, pre { font-family: "DejaVu Sans Mono", "Liberation Mono", Consolas, monospace; }
code { font-size: 8.8pt; background: #EEF0F7; padding: 0 4px; border-radius: 4px; }
.quebra { break-before: page; }
.chip { display: inline-block; color: #fff; font-weight: 800; font-size: 8pt; padding: 2px 8px; border-radius: 99px; white-space: nowrap; letter-spacing: .02em; }

/* Capa */
.capa { height: 247mm; display: flex; flex-direction: column; }
.capa .faixa { background: linear-gradient(135deg, #4B4DED, #2B2DA8); color: #fff; border-radius: 14px; padding: 34px 30px 30px; }
.capa .kicker { text-transform: uppercase; letter-spacing: .12em; font-size: 9pt; font-weight: 800; opacity: .85; margin-bottom: 10px; }
.capa h1 { font-size: 25pt; font-weight: 900; }
.capa .sub { margin-top: 12px; font-size: 11pt; opacity: .92; }
.capa .dados { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin: 18px 0; }
.capa .dados div { background: #F4F6FD; border-radius: 10px; padding: 10px 12px; }
.capa .dados b { display: block; font-size: 8pt; text-transform: uppercase; color: #59627F; letter-spacing: .05em; }
.tabela-simples { width: 100%; border-collapse: collapse; font-size: 9pt; }
.tabela-simples td { padding: 4px 8px; border-bottom: 1px solid #E3E6F0; vertical-align: top; }
.tabela-simples td:first-child { font-weight: 800; width: 30%; color: #3A4260; }
.capa ul { margin: 4px 0 0; padding-left: 18px; font-size: 9pt; }

/* Resumo */
.kpis { display: grid; grid-template-columns: repeat(6, 1fr); gap: 8px; margin: 6px 0 14px; }
.kpi { border-radius: 10px; padding: 10px 8px; color: #fff; text-align: center; }
.kpi b { display: block; font-size: 20pt; font-weight: 900; line-height: 1; }
.kpi span { font-size: 8pt; font-weight: 800; text-transform: uppercase; letter-spacing: .04em; }
.graficos { display: grid; grid-template-columns: 1fr; gap: 12px; }
.graficos .graf { max-width: 125mm; display: block; margin: 0 auto; }
.cartao { border: 1px solid #E3E6F0; border-radius: 12px; padding: 12px 14px; break-inside: avoid; }
.cartao h3 { margin-top: 0; }
.graf { width: 100%; height: auto; }
.graf .lg { font-size: 11px; fill: #141B34; font-family: inherit; }
.graf .n { font-weight: 800; }
.graf .tot { font-size: 30px; font-weight: 900; fill: #141B34; }
.graf .tot-l { font-size: 11px; fill: #59627F; }
.destaque { background: #FFF7E6; border-left: 4px solid #D97706; border-radius: 8px; padding: 10px 14px; margin: 12px 0; }

/* Fortes / fracos */
.forte { border-left: 4px solid ${FORTE}; background: #F0FBF6; border-radius: 8px; padding: 8px 12px; margin-bottom: 7px; break-inside: avoid; }
.forte b { color: #065F46; }
.forte .ev { font-family: "DejaVu Sans Mono", monospace; font-size: 8pt; color: #047857; display: block; margin: 2px 0 3px; }
.fraco { border-left: 4px solid #B91C1C; background: #FEF4F4; border-radius: 8px; padding: 8px 12px; margin-bottom: 7px; break-inside: avoid; }

/* Achados */
table.achados { width: 100%; border-collapse: collapse; font-size: 9pt; margin: 4px 0 10px; }
table.achados thead { display: table-header-group; }
table.achados th { background: #141B34; color: #fff; text-align: left; padding: 6px 8px; font-size: 8.5pt; }
table.achados td { padding: 7px 8px; border-bottom: 1px solid #E3E6F0; vertical-align: top; }
table.achados tr { break-inside: avoid; }
table.achados td.loc { font-family: "DejaVu Sans Mono", monospace; font-size: 7.8pt; width: 34%; word-break: break-word; }
table.achados td.sev { width: 13%; }
.na { color: #59627F; background: #F4F6FD; border-radius: 8px; padding: 8px 12px; font-size: 9.5pt; }
.det { border: 1px solid #E3E6F0; border-radius: 10px; padding: 10px 12px; margin-bottom: 10px; break-inside: avoid; }
.det h4 { margin: 0 0 6px; font-size: 11pt; display: flex; gap: 8px; align-items: center; }
.det .loc { font-family: "DejaVu Sans Mono", monospace; font-size: 8pt; color: #3A4260; margin-bottom: 6px; }
.det pre { background: #1D2340; color: #E8EBFF; padding: 8px 10px; border-radius: 6px; font-size: 7.6pt; white-space: pre-wrap; word-break: break-word; margin: 4px 0 8px; }
.det dl { margin: 0; display: grid; grid-template-columns: 92px 1fr; gap: 3px 10px; font-size: 9pt; }
.det dt { font-weight: 800; color: #59627F; }
.det dd { margin: 0; }

/* Recomendações */
.rec { display: grid; grid-template-columns: 44px 1fr; gap: 10px; align-items: start; padding: 9px 0; border-bottom: 1px solid #E3E6F0; break-inside: avoid; }
.rec .p { background: #4B4DED; color: #fff; font-weight: 900; text-align: center; border-radius: 8px; padding: 6px 0; }

/* Issues */
.issue { margin-bottom: 14px; }
.issue pre { background: #F7F8FC; border: 1px solid #D9DDEA; border-radius: 8px; padding: 10px 12px; font-size: 7.8pt; line-height: 1.4; white-space: pre-wrap; word-break: break-word; margin: 0; }
</style></head><body>

<section class="capa">
  <div class="faixa">
    <div class="kicker">Auditoria de segurança</div>
    <h1>${esc(TITULO)}</h1>
    <div class="sub">Isolamento de dados · Permissões · IDOR · Chaves expostas · XSS</div>
  </div>
  <div class="dados">
    <div><b>Data</b>${esc(meta.data)}</div>
    <div><b>Versão auditada</b>${esc(meta.commit)}</div>
    <div><b>Achados</b>${achados.length} (${conta.media} média, ${conta.baixa} baixa, ${conta.info} informativa)</div>
  </div>
  ${meta.situacao ? `<div class="forte" style="margin-bottom:12px"><b>✔ Situação:</b> ${esc(meta.situacao)}</div>` : ""}
  <h3>Stack detectada</h3>
  <table class="tabela-simples">${meta.stack.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join("")}</table>
  <h3>Escopo auditado</h3>
  <ul>${meta.escopo.map((e) => `<li>${esc(e)}</li>`).join("")}</ul>
</section>

<section class="quebra">
  <h2>Nota metodológica</h2>
  <p>Cada categoria foi traduzida para o equivalente da stack detectada. Os achados vêm da leitura completa dos arquivos do escopo e de testes práticos (servidor local, requisições à API em produção sem sessão e execução do marked). Nada aqui é especulação: cada item cita arquivo e linha.</p>
  <table class="tabela-simples">${metodologia.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join("")}</table>
  <h3>Escala de severidade</h3>
  <table class="tabela-simples">
    <tr><td>${chip("critica")}</td><td>Explorável sem pré-condição, com dano amplo e imediato.</td></tr>
    <tr><td>${chip("alta")}</td><td>Explorável remotamente com pouca pré-condição.</td></tr>
    <tr><td>${chip("media")}</td><td>Explorável pela internet, mas o sucesso depende de outro fator (ex.: força da senha).</td></tr>
    <tr><td>${chip("baixa")}</td><td>Exige acesso privilegiado prévio, rede local ou serve de defesa em profundidade.</td></tr>
    <tr><td>${chip("info")}</td><td>Boa prática ou fragilidade sem caminho de exploração conhecido.</td></tr>
  </table>
</section>

<section class="quebra">
  <h2>Resumo executivo</h2>
  <div class="kpis">
    ${ORDEM.map((s) => `<div class="kpi" style="background:${SEV[s].cor}"><b>${conta[s]}</b><span>${SEV[s].nome}</span></div>`).join("")}
    <div class="kpi" style="background:${FORTE}"><b>${fortes.length}</b><span>Pontos fortes</span></div>
  </div>
  <div class="graficos">
    <div class="cartao"><h3>Achados por severidade</h3>${rosca()}</div>
    <div class="cartao"><h3>Achados por categoria</h3>${barras()}</div>
  </div>
  ${meta.situacao ? `<div class="forte"><b>✔ Situação:</b> ${esc(meta.situacao)}</div>` : ""}
  <div class="destaque"><b>Conclusão.</b> Nenhum achado crítico ou alto. O painel protege no servidor todas as operações privilegiadas, não há segredos no código nem no histórico, e as entradas dos alunos são escapadas. O risco central é a <b>senha do /admin</b>: o login não tem limitação real de tentativas (A1), e quem entra pode publicar HTML não sanitizado para todos os alunos (A2). Corrigir P1 e P2 resolve a maior parte do risco.</div>
  <p style="font-size:9pt;color:#59627F">Informativa usa cinza (#6B7280), pois a paleta pedida não define cor para ela.</p>
</section>

<section class="quebra">
  <h2>Pontos fortes</h2>
  ${fortes.map(([t, ev, d]) => `<div class="forte"><b>✔ ${esc(t)}</b><span class="ev">${esc(ev)}</span>${esc(d)}</div>`).join("")}
  <h2 style="margin-top:18px">Pontos fracos</h2>
  <div class="fraco"><b>Autenticação de fator único sem freio.</b> Toda a segurança do conteúdo depende de uma senha que pode ser testada em paralelo pela internet (A1).</div>
  <div class="fraco"><b>Conteúdo confiável demais.</b> Tudo o que o professor (ou a IA, com o aceite dele) grava vira HTML executável no site dos alunos, sem sanitização nem CSP (A2, A3, A5).</div>
  <div class="fraco"><b>Sessão sem revogação.</b> Um cookie vazado vale por 7 dias mesmo após "Sair" (A4).</div>
  <div class="fraco"><b>Ambiente local exposto.</b> O servidor de desenvolvimento publica o painel para a rede inteira (A6).</div>
</section>

<section class="quebra">
  <h2>Achados detalhados por categoria</h2>
  ${Object.keys(CATS).map(Number).map((c) => {
    const lista = porCat(c);
    return `<h3>${c}. ${esc(CATS[c])}</h3>` + (lista.length
      ? `<table class="achados"><thead><tr><th>Severidade</th><th>Arquivo:linha</th><th>Descrição</th></tr></thead><tbody>${lista.map((a) => `<tr><td class="sev">${chip(a.sev)}</td><td class="loc">${esc(a.local)}</td><td><b>${a.id}. ${esc(a.titulo)}</b><br>${esc(a.porque)}</td></tr>`).join("")}</tbody></table>`
      : `<div class="na">${esc(naoSeAplica[c] || "Nenhum achado.")}</div>`);
  }).join("")}
</section>

<section class="quebra">
  <h2>Evidências de cada achado</h2>
  ${achados.map((a) => `<div class="det"><h4>${chip(a.sev)} ${a.id}. ${esc(a.titulo)}</h4><div class="loc">${esc(a.local)}</div><pre>${esc(a.trecho)}</pre>
  <dl><dt>Por que</dt><dd>${esc(a.porque)}</dd><dt>Condição</dt><dd>${esc(a.condicao)}</dd><dt>Impacto</dt><dd>${esc(a.impacto)}</dd><dt>Correção</dt><dd>${esc(a.correcao)}</dd></dl></div>`).join("")}
</section>

<section class="quebra">
  <h2>Recomendações priorizadas</h2>
  ${recomendacoes.map(([p, t, d]) => `<div class="rec"><div class="p">${p}</div><div><b>${esc(t)}</b><br>${esc(d)}</div></div>`).join("")}
</section>

<section class="quebra">
  <h2>Issues para o GitHub</h2>
  <p>Texto completo de cada issue, pronto para copiar e colar. Achados relacionados foram agrupados. O mesmo conteúdo está em <code>docs/security-audit/issues.md</code>.</p>
  ${issues.map((it, i) => `<div class="issue"><pre>${esc(issueMd(it, i + 1))}</pre></div>`).join("")}
</section>
</body></html>`;

/* ---------------- Impressão pelo Chrome (DevTools) ---------------- */
async function imprimir() {
  if (!CHROME) throw new Error("Chrome não encontrado. Defina a variável CHROME com o caminho do executável.");
  const perfil = fs.mkdtempSync(path.join(os.tmpdir(), "relatorio-chrome-"));
  const proc = spawn(CHROME, ["--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check", `--user-data-dir=${perfil}`, "--remote-debugging-port=0", "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
  try {
    const wsBrowser = await new Promise((ok, falha) => {
      let buf = "";
      proc.stderr.on("data", (d) => { buf += d; const m = /DevTools listening on (ws:\/\/\S+)/.exec(buf); if (m) ok(m[1]); });
      proc.on("exit", () => falha(new Error("Chrome fechou antes de abrir o DevTools")));
      setTimeout(() => falha(new Error("Chrome não respondeu")), 20000);
    });
    const porta = new URL(wsBrowser).port;
    const alvos = await (await fetch(`http://127.0.0.1:${porta}/json/list`)).json();
    const ws = new WebSocket(alvos.find((t) => t.type === "page").webSocketDebuggerUrl);
    await new Promise((ok) => ws.addEventListener("open", ok, { once: true }));
    let id = 0;
    const pendentes = new Map(), eventos = [];
    ws.addEventListener("message", (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && pendentes.has(m.id)) { const p = pendentes.get(m.id); pendentes.delete(m.id); m.error ? p.falha(new Error(m.error.message)) : p.ok(m.result); }
      else if (m.method) eventos.forEach((f) => f(m));
    });
    const cmd = (method, params = {}) => new Promise((ok, falha) => { const i = ++id; pendentes.set(i, { ok, falha }); ws.send(JSON.stringify({ id: i, method, params })); });
    await cmd("Page.enable");
    const carregou = new Promise((ok) => eventos.push((m) => { if (m.method === "Page.loadEventFired") ok(); }));
    await cmd("Page.navigate", { url: pathToFileURL(HTML).href });
    await carregou;
    await cmd("Runtime.evaluate", { expression: "document.fonts.ready", awaitPromise: true });
    const cm = 2 / 2.54;
    const estilo = "font-family:'DejaVu Sans',Arial,sans-serif;font-size:8px;color:#59627F;width:100%;padding:0 2cm;display:flex;justify-content:space-between;";
    const { data } = await cmd("Page.printToPDF", {
      paperWidth: 8.27, paperHeight: 11.69, marginTop: cm, marginBottom: cm, marginLeft: cm, marginRight: cm,
      printBackground: true, displayHeaderFooter: true,
      headerTemplate: `<div style="${estilo}"><span>${esc(TITULO)}</span><span>${esc(meta.data)}</span></div>`,
      footerTemplate: `<div style="${estilo}"><span>Confidencial · uso interno</span><span>Página <span class="pageNumber"></span> de <span class="totalPages"></span></span></div>`,
    });
    fs.writeFileSync(PDF, Buffer.from(data, "base64"));
    ws.close();
  } finally {
    const saiu = new Promise((ok) => (proc.exitCode !== null ? ok() : proc.once("exit", ok)));
    proc.kill();
    await saiu;
    try { fs.rmSync(perfil, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* perfil temporário: o sistema limpa depois */ }
  }
}

fs.writeFileSync(HTML, html);
fs.writeFileSync(MD, `# Issues de segurança — ${meta.projeto} (${meta.data})\n\n` + issues.map((it, i) => issueMd(it, i + 1)).join("\n\n") + "\n");
await imprimir();
console.log(`✔ ${path.relative(process.cwd(), PDF)}\n✔ ${path.relative(process.cwd(), HTML)}\n✔ ${path.relative(process.cwd(), MD)}`);
