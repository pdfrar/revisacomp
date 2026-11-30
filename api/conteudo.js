// GET               → lista os arquivos de conteudo/
// GET ?path=...     → lê um arquivo
// GET ?status=<sha> → estado do build da Vercel para um commit
// POST { mudancas: [{ path, conteudo|null, sha }], mensagem } → valida e grava tudo num commit só
import { rota, json, lerCorpo, query, ErroHttp } from "./_lib/http.js";
import { exigirLogin } from "./_lib/auth.js";
import { listar, ler, gravar, statusCommit, usaGithub } from "./_lib/store.js";
import { validarArquivo } from "./_lib/validar.js";

const idsAssuntos = (paths) => new Set(paths.map((p) => /^conteudo\/assuntos\/([^/]+\/[^/]+)\/assunto\.md$/.exec(p)?.[1]).filter(Boolean));

export default rota({
  GET: async (req, res) => {
    exigirLogin(req);
    const q = query(req);
    if (q.get("status")) return json(res, 200, await statusCommit(q.get("status")));
    if (q.get("path")) return json(res, 200, await ler(q.get("path")));
    json(res, 200, { modo: usaGithub() ? "github" : "local", arquivos: await listar() });
  },
  POST: async (req, res) => {
    exigirLogin(req);
    const { mudancas, mensagem } = await lerCorpo(req);
    if (!Array.isArray(mudancas) || !mudancas.length) throw new ErroHttp(400, "Nada para salvar.");
    if (mudancas.length > 50) throw new ErroHttp(400, "Muitos arquivos de uma vez.");

    // Assuntos que vão existir depois do commit (para conferir as provas)
    const arquivos = (await listar()).map((a) => a.path);
    const apagados = new Set(mudancas.filter((m) => m.conteudo === null).map((m) => m.path));
    const existentes = idsAssuntos([...arquivos.filter((p) => !apagados.has(p)), ...mudancas.filter((m) => m.conteudo !== null).map((m) => m.path)]);

    // Apagar um assunto que uma prova ainda usa quebraria o build
    const assuntosApagados = idsAssuntos([...apagados]);
    if (assuntosApagados.size) {
      const mudadas = new Set(mudancas.map((m) => m.path));
      const provas = arquivos.filter((p) => p.startsWith("conteudo/provas/") && p.endsWith(".json") && !mudadas.has(p));
      for (const p of provas) {
        let dados;
        try { dados = JSON.parse((await ler(p)).conteudo); } catch { continue; }
        const usa = (dados.assuntos || []).map((x) => x?.id || x).find((id) => assuntosApagados.has(id));
        if (usa) throw new ErroHttp(422, `O assunto ${usa} está na prova ${p.replace("conteudo/provas/", "")}. Tire ele da prova antes de apagar.`);
      }
    }

    for (const m of mudancas) {
      if (m.conteudo !== null && typeof m.conteudo !== "string") throw new ErroHttp(400, `Conteúdo inválido em ${m.path}`);
      if (typeof m.conteudo === "string") m.conteudo = m.conteudo.replace(/\r\n?/g, "\n");
      validarArquivo(m.path, m.conteudo, existentes);
    }
    const msg = String(mensagem || "Edição pelo painel").slice(0, 200);
    json(res, 200, await gravar(mudancas, `${msg}\n\nFeito pelo painel /admin`));
  },
});
