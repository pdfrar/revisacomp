# Issues de segurança — Revisa Comp (30/11/2026)

--- ISSUE 1 ---
# [Segurança] Login do /admin sem limitação de tentativas

**Labels sugeridas:** security, severidade:media

**Achados do relatório:** A1 (média): Login do /admin sem limitação real de tentativas

## Problema
O POST /api/login só espera 1 segundo antes de responder a uma senha errada. Não há contador por IP nem bloqueio, e as funções da Vercel atendem requisições em paralelo, então dá para testar muitas senhas ao mesmo tempo. O servidor só exige 8 caracteres de senha.

## Evidência
`api/login.js:16-18`
```js
if (!senha || !senhaConfere(senha)) {
  await espera(1000); // atrasa tentativas de adivinhar a senha
  throw new ErroHttp(401, "Senha errada.");
}
```
`api/_lib/auth.js:11`
```js
if (!senha || senha.length < 8) throw new ErroHttp(500, ...);
```

## Impacto
Quem descobrir a senha grava direto na branch `main`: altera ou apaga conteúdo, publica HTML/JS para todos os alunos e gasta créditos da OpenAI.

## Sugestão de correção
- Criar regra de rate limit na Vercel Firewall para `POST /api/login` (ex.: 10 por minuto por IP, bloqueio de 15 min).
- Opcional: contador em Redis (Upstash) com atraso progressivo.
- Exigir senha longa (≥ 16 caracteres) e atualizar a mensagem em `auth.js` e o COMO_EDITAR.md.

## Critérios de aceite
- [ ] 20 tentativas erradas seguidas do mesmo IP recebem 429 a partir de certo ponto
- [ ] Tentativas em paralelo também são limitadas
- [ ] Login correto continua funcionando depois do período de bloqueio
- [ ] `ADMIN_PASSWORD` com menos de 16 caracteres é rejeitada na inicialização do login
--- FIM ISSUE 1 ---

--- ISSUE 2 ---
# [Segurança] Conteúdo publicado como HTML sem sanitização

**Labels sugeridas:** security, severidade:baixa

**Achados do relatório:** A2 (baixa): Conteúdo publicado como HTML sem sanitização (inclui links javascript:); A3 (baixa): Campos numéricos da prova interpolados sem escape

## Problema
O build usa o `marked`, que não sanitiza: HTML cru em `assunto.md`, `banco.json` ou `atividades.json` vai para o site como está, e links `javascript:` são aceitos. O `app.js` insere esses campos com `innerHTML`. Além disso, `fechadas`/`abertas` das provas são interpolados sem escape e sem checar o tipo. Exige poder de escrita no conteúdo (painel, repositório ou sugestão da IA aceita).

## Evidência
`scripts/build.js:25-46` (renderer sem sanitização), `scripts/build.js:32-35` (href sem checar esquema)
```js
return `<a href="${esc(href)}"...>${text}</a>`;
```
`public/assets/app.js:733`
```js
desc.innerHTML = p.descricao || "";
```
`scripts/build.js:583` e `public/assets/admin.js:717`
```js
<span class="fp-n">${p.fechadas}</span>
'value="' + (p.fechadas != null ? p.fechadas : 7) + '"'
```
Testado: `md.parseInline("<img src=x onerror=alert(1)>")` devolve a tag intacta; `[x](javascript:alert(1))` vira `<a href="javascript:alert(1)">`.

## Impacto
XSS armazenado visto por todos os alunos (redirecionamento para phishing, apagar o progresso no localStorage, conteúdo falso).

## Sugestão de correção
- Passar o HTML gerado pelo marked por um sanitizador com lista de permissões no build (ex.: `sanitize-html`), mantendo as tags usadas pelas caixas especiais.
- No renderer de links, aceitar só `http:`, `https:`, `mailto:` e caminhos relativos.
- No build, dar erro se `fechadas`/`abertas` não forem inteiros e usar `esc()` nas interpolações; no `admin.js:717-718`, usar `esc()`.

## Critérios de aceite
- [ ] Uma questão com `<img src=x onerror=alert(1)>` gera página sem o atributo `onerror`
- [ ] `[x](javascript:alert(1))` não gera link executável
- [ ] Prova com `"fechadas": "<b>x</b>"` faz o `npm run check` falhar
- [ ] Todas as páginas atuais continuam iguais (comparar o `dist/` antes e depois)
--- FIM ISSUE 2 ---

--- ISSUE 3 ---
# [Segurança] Adicionar Content-Security-Policy e cabeçalhos de segurança

**Labels sugeridas:** security, severidade:baixa

**Achados do relatório:** A5 (baixa): Sem Content-Security-Policy nem cabeçalhos de segurança

## Problema
O `vercel.json` só define Cache-Control. Não há CSP, `X-Content-Type-Options`, `Referrer-Policy` nem `frame-ancestors`. É a camada que limitaria o dano de qualquer injeção de HTML.

## Evidência
`vercel.json:7-12`
```json
"headers": [{ "source": "/assets/(.*)", "headers": [{ "key": "Cache-Control", "value": "public, max-age=3600" }] }]
```

## Impacto
Sem barreira, uma injeção de HTML (issue de sanitização) executa script livremente.

## Sugestão de correção
- `/admin`: `Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; frame-ancestors 'none'`.
- Todas as rotas: `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`.
- Site público: mover os scripts inline (`window.PAGINA`, script das provas) para arquivos ou usar hashes, depois aplicar CSP sem `unsafe-inline`.

## Critérios de aceite
- [ ] `curl -I /admin` mostra a CSP e `frame-ancestors 'none'`
- [ ] O painel funciona sem erros de CSP no console
- [ ] O site público funciona (atividades, simulado, Vercel Analytics) com a CSP ativa
--- FIM ISSUE 3 ---

--- ISSUE 4 ---
# [Segurança] Sessões do painel não podem ser revogadas

**Labels sugeridas:** security, severidade:baixa

**Achados do relatório:** A4 (baixa): Sessão do painel não pode ser revogada

## Problema
O token de sessão é só `validade.HMAC` e dura 7 dias. "Sair" apaga o cookie apenas no navegador; um cookie copiado continua válido. A única forma de revogar é trocar `ADMIN_PASSWORD`.

## Evidência
`api/_lib/auth.js:7, 31-33`
```js
const DURACAO = 7 * 24 * 3600;
const token = `${exp}.${assinar(String(exp))}`;
```
`api/login.js:22` (logout só limpa o cookie)

## Impacto
Acesso de administrador persistente depois do logout, se o cookie vazar.

## Sugestão de correção
- Criar `SESSION_SECRET` (separado da senha) e incluir uma versão de sessão no HMAC; trocar a versão revoga tudo.
- Reduzir a validade para 12-24 h.
- Documentar o procedimento de revogação no COMO_EDITAR.md.

## Critérios de aceite
- [ ] Trocar `SESSION_SECRET` (ou a versão) invalida cookies antigos
- [ ] Cookie expira em no máximo 24 h
- [ ] Procedimento documentado
--- FIM ISSUE 4 ---

--- ISSUE 5 ---
# [Segurança] Servidor de desenvolvimento acessível pela rede local

**Labels sugeridas:** security, severidade:baixa

**Achados do relatório:** A6 (baixa): Servidor de desenvolvimento expõe o painel na rede local; A8 (informativa): Checagem de pasta do servidor local sem separador

## Problema
O `npm run dev` escuta em todas as interfaces. Com `.env.local` configurado, qualquer pessoa na mesma rede abre o `/admin` por HTTP (senha em texto claro) e, no modo local, o painel grava nos arquivos do computador. Também a checagem `startsWith(DIST)` não usa separador de pasta.

## Evidência
`scripts/dev.js:43`
```js
}).listen(PORT, () => {
```
`scripts/dev.js:39`
```js
const file = tries.find((f) => f.startsWith(DIST) && ...);
```

## Impacto
Captura da senha na rede (ex.: Wi-Fi da escola) e alteração de arquivos locais.

## Sugestão de correção
- `listen(PORT, process.env.HOST || "127.0.0.1")`.
- Trocar a checagem por `f === DIST || f.startsWith(DIST + path.sep)`.

## Critérios de aceite
- [ ] Sem `HOST`, o servidor não responde pelo IP da rede local
- [ ] Uma pasta irmã `dist-x/` não é servida
- [ ] `npm run dev` continua funcionando em http://localhost:3000
--- FIM ISSUE 5 ---

--- ISSUE 6 ---
# [Segurança] Ajustes menores no painel (configuração exposta e link de status)

**Labels sugeridas:** security, severidade:informativa

**Achados do relatório:** A7 (informativa): GET /api/login revela a configuração sem sessão; A9 (informativa): Link do status de build aceita qualquer esquema de URL

## Problema
`GET /api/login` informa a qualquer visitante se o painel grava no GitHub e se a IA está ligada. O link "Ver erro" do status de build aceita qualquer esquema de URL vindo do GitHub.

## Evidência
`api/login.js:9-13`
```js
modo: usaGithub() ? "github" : "local",
ia: Boolean(process.env.OPENAI_API_KEY),
```
`public/assets/admin.js:337`
```js
'<a href="' + esc(r.link || url) + '" ...>Ver erro</a>'
```

## Impacto
Mínimo: reconhecimento e um link que exigiria acesso de escrita ao repositório para ser abusado.

## Sugestão de correção
- Devolver `modo` e `ia` só quando `logado` for verdadeiro.
- Montar o link só se a URL começar com `https://`.

## Critérios de aceite
- [ ] Sem sessão, `GET /api/login` devolve só `{ logado: false }`
- [ ] Status com `target_url` não-https não gera link
--- FIM ISSUE 6 ---
