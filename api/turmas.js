// Painel do professor (exige a senha do painel).
// GET                → lista as turmas
// GET ?id=6A         → alunos da turma e o progresso de cada um
// POST { acao: "criar", id, serie, nomes }     → cria a turma; devolve códigos e PINs (só desta vez)
// POST { acao: "adicionar", id, nomes }        → acrescenta alunos; devolve códigos e PINs
// POST { acao: "novo-pin", codigo }            → gera um PIN novo (derruba o login do aluno)
// DELETE { codigo } ou { id }                  → remove um aluno ou a turma inteira (com o progresso)
import { rota, json, lerCorpo, query, ErroHttp } from "./_lib/http.js";
import { exigirLogin } from "./_lib/auth.js";
import { temBanco, listarTurmas, criarTurma, adicionarAlunos, trocarPin, removerAluno, apagarTurma, relatorioTurma } from "./_lib/db.js";

export default rota({
  GET: async (req, res) => {
    exigirLogin(req);
    if (!temBanco()) return json(res, 200, { ativo: false, turmas: [] });
    const id = query(req).get("id");
    if (id) return json(res, 200, await relatorioTurma(id));
    json(res, 200, { ativo: true, turmas: await listarTurmas() });
  },
  POST: async (req, res) => {
    exigirLogin(req);
    const c = await lerCorpo(req, 20_000);
    if (c.acao === "criar") return json(res, 200, { alunos: await criarTurma(c.id, c.serie, c.nomes) });
    if (c.acao === "adicionar") return json(res, 200, { alunos: await adicionarAlunos(c.id, c.nomes) });
    if (c.acao === "novo-pin") return json(res, 200, { aluno: await trocarPin(c.codigo) });
    throw new ErroHttp(400, "Ação desconhecida.");
  },
  DELETE: async (req, res) => {
    exigirLogin(req);
    const c = await lerCorpo(req, 2_000);
    if (c.codigo) await removerAluno(c.codigo);
    else if (c.id) await apagarTurma(c.id);
    else throw new ErroHttp(400, "Diga o aluno ou a turma.");
    json(res, 200, { ok: true });
  },
});
