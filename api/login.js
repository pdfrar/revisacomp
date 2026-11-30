// GET: está logado?  POST { senha }: entrar.  DELETE: sair.
import { rota, json, lerCorpo, ErroHttp } from "./_lib/http.js";
import { senhaConfere, cookieSessao, cookieSair, logado } from "./_lib/auth.js";
import { usaGithub } from "./_lib/store.js";

const espera = (ms) => new Promise((r) => setTimeout(r, ms));

export default rota({
  GET: async (req, res) => json(res, 200, {
    logado: logado(req),
    modo: usaGithub() ? "github" : "local",
    ia: Boolean(process.env.OPENAI_API_KEY),
  }),
  POST: async (req, res) => {
    const { senha } = await lerCorpo(req, 10_000);
    if (!senha || !senhaConfere(senha)) {
      await espera(1000); // atrasa tentativas de adivinhar a senha
      throw new ErroHttp(401, "Senha errada.");
    }
    json(res, 200, { ok: true }, { "Set-Cookie": cookieSessao(req) });
  },
  DELETE: async (req, res) => json(res, 200, { ok: true }, { "Set-Cookie": cookieSair(req) }),
});
