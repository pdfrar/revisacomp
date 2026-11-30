// Confere um arquivo antes de salvar, com as mesmas regras do scripts/build.js,
// para um erro no painel não quebrar o site publicado.
import { ErroHttp } from "./http.js";

const TIPOS_ATV = ["classificar", "ordenar", "pacotes", "dns", "terminal", "tarefa", "quiz", "abertas", "colorir", "cesar"];

export function validarBanco(banco, erros, onde = "banco") {
  if (!Array.isArray(banco)) return erros.push(`${onde}: deve ser uma lista [ ... ]`);
  banco.forEach((q, i) => {
    const n = `${onde}, questão ${i + 1}`;
    if (!q || typeof q !== "object") return erros.push(`${n}: formato inválido`);
    if (!q.pergunta) erros.push(`${n}: falta a pergunta`);
    if (q.tipo === "aberta") {
      if (!q.gabarito) erros.push(`${n}: questão aberta sem gabarito`);
      return;
    }
    if (!Array.isArray(q.opcoes) || q.opcoes.length < 2) erros.push(`${n}: precisa de pelo menos 2 opções`);
    else if (q.opcoes.some((o) => !String(o).trim())) erros.push(`${n}: tem opção vazia`);
    else if (new Set(q.opcoes).size !== q.opcoes.length) erros.push(`${n}: tem opções repetidas`);
  });
}

function validarAtividades(atvs, erros) {
  if (!Array.isArray(atvs)) return erros.push("as atividades devem ser uma lista [ ... ]");
  atvs.forEach((a, i) => {
    const n = `atividade ${i + 1}`;
    if (!TIPOS_ATV.includes(a?.tipo)) return erros.push(`${n}: tipo "${a?.tipo}" não existe (${TIPOS_ATV.join(", ")})`);
    if (!a.titulo) erros.push(`${n}: falta "titulo"`);
    if (a.tipo === "quiz") validarBanco(a.questoes || [], erros, n);
    if (a.tipo === "classificar") {
      const ids = new Set((a.categorias || []).map((c) => c.id));
      (a.itens || []).forEach((it, j) => { if (!ids.has(it.resposta)) erros.push(`${n}, item ${j + 1}: resposta "${it.resposta}" não é uma categoria`); });
    }
  });
}

function validarProva(p, erros, existentes) {
  if (!p || typeof p !== "object" || Array.isArray(p)) return erros.push("a prova deve ser um objeto { ... }");
  if (!p.titulo) erros.push("falta o título");
  if (p.data !== null && p.data !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(p.data)) erros.push("data deve ser AAAA-MM-DD ou vazia");
  if (!Array.isArray(p.assuntos) || !p.assuntos.length) erros.push("escolha pelo menos um assunto");
  else if (existentes) p.assuntos.forEach((id) => { if (!existentes.has(typeof id === "string" ? id : id?.id)) erros.push(`assunto "${id}" não existe`); });
  for (const k of ["fechadas", "abertas"]) if (p[k] !== undefined && !(Number.isInteger(p[k]) && p[k] >= 0)) erros.push(`"${k}" deve ser um número inteiro`);
}

function validarAssuntoMd(txt, erros) {
  const m = /^---\n([\s\S]*?)\n---\n?/.exec(txt);
  if (!m) return erros.push("falta o cabeçalho entre --- no início");
  if (!/^titulo:\s*\S/m.test(m[1])) erros.push("falta 'titulo:' no cabeçalho");
}

// existentes: Set de ids de assunto ("6ano/eps"), para conferir provas
export function validarArquivo(caminho, conteudo, existentes) {
  if (conteudo === null) return;
  const erros = [];
  if (caminho.endsWith(".json")) {
    let dados;
    try { dados = JSON.parse(conteudo); } catch (e) { throw new ErroHttp(422, `${caminho}: JSON inválido (${e.message})`, { erros: [e.message] }); }
    if (/\/banco\.json$/.test(caminho)) validarBanco(dados, erros);
    else if (/\/atividades\.json$/.test(caminho)) validarAtividades(dados, erros);
    else if (/^conteudo\/provas\//.test(caminho)) validarProva(dados, erros, existentes);
    else if (caminho === "conteudo/series.json" && !Array.isArray(dados)) erros.push("series.json deve ser uma lista");
  } else if (/\/assunto\.md$/.test(caminho)) {
    validarAssuntoMd(conteudo.replace(/\r\n?/g, "\n"), erros);
  }
  if (erros.length) throw new ErroHttp(422, `${caminho}: ${erros[0]}${erros.length > 1 ? ` (e mais ${erros.length - 1})` : ""}`, { erros });
}
