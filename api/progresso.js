// GET: o progresso do aluno logado.  POST { chave, assunto, score, total }: guarda (só se for a melhor nota).
import { rota, json, lerCorpo, ErroHttp } from "./_lib/http.js";
import { lerProgresso, salvarProgresso } from "./_lib/db.js";
import { exigirAluno } from "./_lib/sessao-aluno.js";

const CHAVE = /^[a-z0-9][a-z0-9/_#.-]{0,119}$/i;
const ASSUNTO = /^[a-z0-9][a-z0-9/_-]{0,79}$/i;

export default rota({
  GET: async (req, res) => {
    const a = await exigirAluno(req);
    json(res, 200, { progresso: await lerProgresso(a.codigo) });
  },
  POST: async (req, res) => {
    const a = await exigirAluno(req);
    const { chave, assunto, score, total } = await lerCorpo(req, 2_000);
    if (!CHAVE.test(String(chave)) || !ASSUNTO.test(String(assunto))) throw new ErroHttp(400, "Atividade inválida.");
    const s = Number(score), t = Number(total);
    if (!Number.isFinite(s) || !Number.isFinite(t) || t <= 0 || t > 1000 || s < 0 || s > t) throw new ErroHttp(400, "Nota inválida.");
    await salvarProgresso(a.codigo, chave, assunto, s, t);
    json(res, 200, { ok: true });
  },
});
