// IA do painel (ChatGPT). A chave fica só no servidor (OPENAI_API_KEY); o navegador nunca a vê.
// POST { modo: "editar" | "gerar" | "revisar", assunto: "7ano/funcoes", banco: [...], instrucao, indice?, quantidade?, tipo? }
// A IA só sugere: nada é gravado aqui. O professor confere e aceita no painel.
import { rota, json, lerCorpo, ErroHttp } from "./_lib/http.js";
import { exigirLogin } from "./_lib/auth.js";
import { ler } from "./_lib/store.js";
import { validarBanco } from "./_lib/validar.js";

const MODELO = process.env.OPENAI_MODEL || "gpt-5-mini";
const CAMPOS = ["tipo", "pergunta", "codigo", "blocos", "opcoes", "explicacao", "gabarito", "criterios"];

const REGRAS = `Você ajuda um professor de Computação do Ensino Fundamental e Médio no Brasil a manter o banco de questões do site Revisa Comp, usado por alunos para revisar para a prova.

FORMATO DE UMA QUESTÃO FECHADA (múltipla escolha):
{ "pergunta": "...", "opcoes": ["CERTA", "errada", "errada", "errada"], "explicacao": "..." }
- A PRIMEIRA opção é SEMPRE a correta (o site embaralha na hora de mostrar).
- 4 opções de tamanho parecido, sem dar pista pela forma. A certa NUNCA pode ser a mais longa nem a mais detalhada (é o erro mais comum: o aluno acerta pelo tamanho). Varie: às vezes a certa é a mais curta. Nada de "todas/nenhuma das anteriores".
- Distratores plausíveis: confusões que um aluno real faria, nunca opções absurdas.
- "explicacao": 1 ou 2 frases curtas dizendo por que a certa é certa.
- Opcional "codigo": programa Python (use \\n para quebrar linha). Opcional "blocos": blocos do code.org, uma linha por bloco, 2 espaços de recuo = dentro do bloco de cima (ex.: "quando executar\\nrepetir 4 vezes\\n  avançar 100 pixels"), chamada de função termina em "()".

FORMATO DE UMA QUESTÃO ABERTA:
{ "tipo": "aberta", "pergunta": "...", "gabarito": "resposta esperada", "criterios": ["ponto 1", "ponto 2"] }

TEXTO:
- Português do Brasil, linguagem da série indicada, contexto próximo do aluno (jogos, celular, escola, casa).
- Use **negrito** para a palavra-chave da pergunta e \`crases\` para código no meio do texto.
- Só cobre o que a explicação do assunto ensina. Confira cálculos e saídas de código com cuidado.
- Nunca copie questões de provas reais. Não invente fatos sobre empresas ou pessoas reais.

Responda SEMPRE com um único objeto JSON válido, sem texto fora dele.`;

const limpar = (q) => Object.fromEntries(CAMPOS.filter((k) => q[k] !== undefined && q[k] !== null && q[k] !== "").map((k) => [k, q[k]]));

function conferirQuestoes(lista, onde) {
  const qs = (Array.isArray(lista) ? lista : []).filter((q) => q && typeof q === "object").map(limpar);
  qs.forEach((q) => { if (q.tipo !== "aberta") delete q.tipo; });
  const erros = [];
  validarBanco(qs, erros, onde);
  return { qs, erros };
}

async function chatgpt(mensagens) {
  const chave = process.env.OPENAI_API_KEY;
  if (!chave) throw new ErroHttp(500, "OPENAI_API_KEY não configurada.");
  const r = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${chave}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model: MODELO, messages: mensagens, response_format: { type: "json_object" } }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new ErroHttp(502, `OpenAI respondeu ${r.status}: ${d.error?.message || "erro"}`);
  const txt = d.choices?.[0]?.message?.content || "";
  try { return JSON.parse(txt); } catch { throw new ErroHttp(502, "A IA não devolveu um JSON válido. Tente de novo."); }
}

export default rota({
  POST: async (req, res) => {
    exigirLogin(req);
    const { modo, assunto, banco = [], instrucao = "", indice, quantidade = 3, tipo = "fechada" } = await lerCorpo(req);
    if (!/^[a-z0-9]+\/[a-z0-9-]+$/.test(assunto || "")) throw new ErroHttp(400, "Assunto inválido.");
    if (!Array.isArray(banco)) throw new ErroHttp(400, "Banco inválido.");

    const [md, series] = await Promise.all([
      ler(`conteudo/assuntos/${assunto}/assunto.md`),
      ler("conteudo/series.json").then((s) => JSON.parse(s.conteudo)).catch(() => []),
    ]);
    const serie = series.find((s) => s.id === assunto.split("/")[0]);
    const contexto = `SÉRIE: ${serie ? serie.nome : assunto.split("/")[0]}
EXPLICAÇÃO DO ASSUNTO (assunto.md):
"""
${md.conteudo.slice(0, 24000)}
"""`;
    const bancoTxt = JSON.stringify(banco.map((q, i) => ({ n: i + 1, ...limpar(q) })), null, 1).slice(0, 40000);
    const pedido = String(instrucao).slice(0, 4000);

    if (modo === "editar") {
      const q = banco[indice];
      if (!q) throw new ErroHttp(400, "Questão não encontrada.");
      const r = await chatgpt([
        { role: "system", content: REGRAS },
        { role: "user", content: `${contexto}

QUESTÃO A ALTERAR (nº ${indice + 1}):
${JSON.stringify(limpar(q), null, 1)}

PEDIDO DO PROFESSOR: ${pedido || "Melhore a questão: clareza, distratores e explicação, sem mudar o que ela cobra."}

Devolva { "questao": {...a questão alterada, no formato acima...}, "resumo": "o que você mudou, em 1 frase" }.` },
      ]);
      const { qs, erros } = conferirQuestoes([r.questao], "sugestão");
      if (!qs.length) throw new ErroHttp(502, "A IA não devolveu uma questão.");
      return json(res, 200, { questao: qs[0], resumo: String(r.resumo || ""), avisos: erros });
    }

    if (modo === "gerar") {
      const n = Math.min(Math.max(Number(quantidade) || 1, 1), 10);
      const tipoTxt = tipo === "aberta" ? "todas ABERTAS" : tipo === "misto" ? "misture fechadas e abertas" : "todas FECHADAS (múltipla escolha)";
      const r = await chatgpt([
        { role: "system", content: REGRAS },
        { role: "user", content: `${contexto}

BANCO ATUAL (não repita pergunta nem ideia):
${bancoTxt}

Crie ${n} questões novas, ${tipoTxt}.
PEDIDO DO PROFESSOR: ${pedido || "Cubra partes do assunto que o banco ainda cobre pouco."}

Devolva { "questoes": [ ... ], "resumo": "o que as novas questões cobrem, em 1 frase" }.` },
      ]);
      const { qs, erros } = conferirQuestoes(r.questoes, "sugestão");
      if (!qs.length) throw new ErroHttp(502, "A IA não devolveu questões.");
      return json(res, 200, { questoes: qs, resumo: String(r.resumo || ""), avisos: erros });
    }

    if (modo === "revisar") {
      const r = await chatgpt([
        { role: "system", content: REGRAS },
        { role: "user", content: `${contexto}

BANCO PARA REVISAR:
${bancoTxt}

Revise como um revisor pedagógico rigoroso: gabarito errado (lembre: a primeira opção deve ser a certa), questão ambígua, mais de uma opção certa, erro de conteúdo, cálculo ou saída de código errados, linguagem inadequada à série, distrator absurdo, alternativa certa visivelmente mais longa ou mais detalhada que as erradas.
${pedido ? `FOCO PEDIDO PELO PROFESSOR: ${pedido}` : ""}
Só aponte problemas reais. Se estiver tudo certo, devolva a lista vazia.

Devolva { "achados": [ { "n": número da questão, "problema": "o que está errado, em 1 frase", "questao": {...versão corrigida completa...} } ] }.` },
      ]);
      const achados = (Array.isArray(r.achados) ? r.achados : []).map((a) => {
        const i = Number(a.n) - 1;
        if (!banco[i]) return null;
        const { qs, erros } = conferirQuestoes([a.questao], "sugestão");
        return { indice: i, problema: String(a.problema || ""), questao: qs[0] || null, avisos: erros };
      }).filter(Boolean);
      return json(res, 200, { achados });
    }

    throw new ErroHttp(400, "Modo inválido.");
  },
});
