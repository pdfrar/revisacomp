// Dados da auditoria de segurança do Revisa Comp (fonte única do relatório).
// Para atualizar o relatório: edite este arquivo e rode  node docs/security-audit/gerar-relatorio.mjs

export const meta = {
  projeto: "Revisa Comp",
  data: "30/11/2026",
  commit: "4971d8e (main)",
  situacao: "Todos os 9 achados foram corrigidos no branch seguranca-auditoria. O limite de login entre servidores (A1) depende também da regra de rate limit da Vercel Firewall, publicada pelo dono do projeto.",
  stack: [
    ["Linguagem", "JavaScript (Node.js ≥ 20, ESM) no build e nas funções; JavaScript puro (ES5) no navegador"],
    ["Framework", "Nenhum. Gerador de site estático próprio (scripts/build.js) com a lib marked para Markdown"],
    ["Backend", "Funções serverless da Vercel em api/ (Node puro, sem framework)"],
    ["Banco de dados / ORM", "Nenhum. O conteúdo são arquivos .md/.json no repositório GitHub, lidos e gravados pela API do GitHub (ou pelo disco no modo local)"],
    ["Autenticação", "Senha única de administrador (ADMIN_PASSWORD) + cookie de sessão assinado com HMAC-SHA256 (api/_lib/auth.js)"],
    ["Frontend", "Site público estático (public/assets/app.js) e painel /admin (public/admin.html + admin.js)"],
    ["Integrações", "OpenAI Chat Completions (OPENAI_API_KEY) e API do GitHub (GITHUB_TOKEN), só no servidor"],
    ["Deploy", "Vercel (vercel.json). Não há Dockerfile, docker-compose, CI, Helm nem Terraform"],
  ],
  escopo: [
    "api/login.js, api/conteudo.js, api/ia.js",
    "api/_lib/auth.js, http.js, store.js, validar.js",
    "scripts/build.js, scripts/dev.js",
    "public/admin.html, public/assets/admin.js, public/assets/app.js",
    "vercel.json, .gitignore, .env.example, package.json",
    "Histórico git completo (git log --all -p) e bundle gerado em dist/",
  ],
};

export const metodologia = [
  ["1. Banco sem tranca", "Não há banco nem multi-inquilino: o site tem um único dono (o professor) e todo o conteúdo é público por definição. O \"isolamento\" equivalente é a sessão de administrador exigida para ler/gravar pela API. Verificado que nenhuma rota de listagem ou leitura responde sem sessão."],
  ["2. Permissão no navegador", "Cruzados todos os gates do painel (botões de IA desabilitados, bloqueio de apagar assunto usado em prova, validação de formulários) com os handlers de api/. Verificado se cada operação privilegiada exige sessão no servidor e se a autenticação resiste a abuso."],
  ["3. IDOR", "Os \"objetos\" são arquivos referenciados por caminho (?path= e mudancas[].path). Como só existe um papel (admin), IDOR clássico não se aplica; foi verificado se o caminho pode escapar de conteudo/ (path traversal) em todos os handlers."],
  ["4. Chaves expostas", "Busca por padrões de chave (sk-, github_pat_, ghp_, senhas, chaves privadas) na árvore, no histórico git inteiro, no bundle dist/ e nos arquivos .env; checagem de defaults inseguros e de validação na inicialização."],
  ["5. XSS", "Todos os innerHTML/insertAdjacentHTML de app.js e admin.js, o renderer do marked no build.js, interpolações em templates do build e o caminho das sugestões da IA até o site. Testado na prática se o marked deixa passar HTML cru e links javascript:."],
];

export const CATS = {
  1: "Banco sem tranca",
  2: "Permissão no navegador / auth",
  3: "IDOR",
  4: "Chaves expostas",
  5: "XSS",
  6: "Outros",
};

// sev: critica | alta | media | baixa | info
export const achados = [
  {
    id: "A1", cat: 2, sev: "media",
    titulo: "Login do /admin sem limitação real de tentativas",
    local: "api/login.js:16-18 · api/_lib/auth.js:11",
    trecho: `if (!senha || !senhaConfere(senha)) {
  await espera(1000); // atrasa tentativas de adivinhar a senha
  throw new ErroHttp(401, "Senha errada.");
}`,
    porque: "O atraso de 1 s vale só para a própria requisição. Não há contador por IP, bloqueio nem limite global, e as funções da Vercel atendem muitas requisições em paralelo: um atacante dispara centenas de tentativas simultâneas. O servidor só exige 8 caracteres de senha (auth.js:11).",
    condicao: "Explorável pela internet contra https://revisacomp.vercel.app/api/login. O risco real depende da força da senha escolhida.",
    impacto: "Quem acertar a senha grava direto na branch main (via GITHUB_TOKEN): pode alterar ou apagar conteúdo, publicar HTML/JS para todos os alunos (ver A2) e gastar créditos da OpenAI.",
    correcao: "Regra de rate limit da Vercel Firewall para POST /api/login (ex.: 10/min por IP) e/ou contador em Redis (Upstash) com bloqueio progressivo; exigir senha longa (≥ 16 caracteres ou frase).",
  },
  {
    id: "A2", cat: 5, sev: "baixa",
    titulo: "Conteúdo publicado como HTML sem sanitização (inclui links javascript:)",
    local: "scripts/build.js:25-46, 32-35, 211-224 · public/assets/app.js:98, 176, 322, 733, 810, 823, 839, 861, 1057",
    trecho: `const md = new Marked({ gfm: true, renderer: { ... } });   // build.js:25
const inline = (s) => md.parseInline(String(s ?? ""));      // build.js:46
return \`<a href="\${esc(href)}" ...>\`;                      // build.js:35 (sem checar o esquema)
desc.innerHTML = p.descricao || "";                          // app.js:733`,
    porque: "O marked não sanitiza: HTML cru em assunto.md, banco.json ou atividades.json vai para a página como está. Testado: \"<img src=x onerror=alert(1)>\" sai intacto e \"[x](javascript:alert(1))\" vira <a href=\"javascript:alert(1)\">. O app.js insere esses campos com innerHTML/insertAdjacentHTML.",
    condicao: "Exige poder de escrita no conteúdo: senha do painel (ver A1), acesso de escrita ao repositório, ou uma sugestão da IA com HTML aceita pelo professor. A pré-visualização do painel escapa o HTML (admin.js:10), então a tag aparece como texto e pode ser percebida, mas nada impede salvar.",
    impacto: "XSS armazenado no site público, visto por todos os alunos (ex.: redirecionar para phishing, apagar o progresso salvo no localStorage).",
    correcao: "Sanitizar a saída do marked no build com lista de permissões (sanitize-html ou DOMPurify + jsdom) e aceitar só href http(s), mailto e relativos.",
  },
  {
    id: "A3", cat: 5, sev: "baixa",
    titulo: "Campos numéricos da prova interpolados sem escape",
    local: "scripts/build.js:271, 382, 582-587 · public/assets/admin.js:717-718",
    trecho: `p.fechadas = p.fechadas ?? PADRAO_FECHADAS;                      // build.js:271
<div><span class="fp-n">\${p.fechadas}</span>...                    // build.js:583
'... data-p="fechadas" value="' + (p.fechadas != null ? p.fechadas : 7) + '">'  // admin.js:717`,
    porque: "O build não confere o tipo de \"fechadas\"/\"abertas\". Uma string com HTML num arquivo de prova vira marcação na página da prova e no formulário do painel.",
    condicao: "Só por edição direta no GitHub: o painel valida inteiro antes de salvar (api/_lib/validar.js:43).",
    impacto: "XSS armazenado na página da prova e no painel do professor.",
    correcao: "No build, exigir Number.isInteger em fechadas/abertas (erro de conteúdo) e usar esc() nas interpolações; no admin.js, passar por esc().",
  },
  {
    id: "A4", cat: 2, sev: "baixa",
    titulo: "Sessão do painel não pode ser revogada",
    local: "api/_lib/auth.js:7, 31-33, 36-38 · api/login.js:22",
    trecho: `const DURACAO = 7 * 24 * 3600; // 7 dias
const token = \`\${exp}.\${assinar(String(exp))}\`;
DELETE: async (req, res) => json(res, 200, { ok: true }, { "Set-Cookie": cookieSair(req) }),`,
    porque: "O token é sem estado (só validade + HMAC). \"Sair\" apaga o cookie só no navegador; um cookie copiado continua válido por até 7 dias. A única revogação é trocar ADMIN_PASSWORD.",
    condicao: "Exige roubo prévio do cookie (HttpOnly e SameSite=Strict dificultam: precisa de acesso ao computador ou de malware).",
    impacto: "Acesso de administrador persistente após logout.",
    correcao: "Segredo de sessão separado e rotacionável (SESSION_SECRET) com um número de versão da sessão; reduzir a validade para 12-24 h; documentar \"trocar a senha derruba todas as sessões\".",
  },
  {
    id: "A5", cat: 5, sev: "baixa",
    titulo: "Sem Content-Security-Policy nem cabeçalhos de segurança",
    local: "vercel.json:7-12 · public/admin.html:1-12",
    trecho: `"headers": [
  { "source": "/assets/(.*)",
    "headers": [{ "key": "Cache-Control", "value": "public, max-age=3600" }] }
]`,
    porque: "Nenhuma CSP, X-Content-Type-Options, Referrer-Policy ou frame-ancestors. Não é explorável sozinho, mas é a camada que conteria A2/A3 (bloqueando scripts inline e esquemas javascript:).",
    condicao: "Defesa em profundidade.",
    impacto: "Qualquer injeção de HTML vira execução de script sem barreira.",
    correcao: "Adicionar cabeçalhos no vercel.json; no /admin, CSP estrita (script-src 'self'; frame-ancestors 'none'). O site público usa scripts inline (window.PAGINA e o script das provas): mover para arquivos ou usar hashes.",
  },
  {
    id: "A6", cat: 2, sev: "baixa",
    titulo: "Servidor de desenvolvimento expõe o painel na rede local",
    local: "scripts/dev.js:43 · api/_lib/auth.js:28-33",
    trecho: `}).listen(PORT, () => {      // dev.js:43 — escuta em todas as interfaces
const local = (req) => /^(localhost|127\\.0\\.0\\.1)(:\\d+)?$/.test(req.headers.host || "");`,
    porque: "O npm run dev escuta em 0.0.0.0/::. Com .env.local configurado, qualquer pessoa na mesma rede (ex.: Wi-Fi da escola) acessa /admin, que no modo local grava direto nos arquivos do computador, por HTTP sem criptografia (a senha trafega em texto claro).",
    condicao: "Só quando o professor roda npm run dev numa rede compartilhada.",
    impacto: "Senha capturável na rede; tentativas de login e alteração de arquivos locais.",
    correcao: "listen(PORT, \"127.0.0.1\") por padrão, com variável HOST explícita para quem quiser expor.",
  },
  {
    id: "A7", cat: 2, sev: "info",
    titulo: "GET /api/login revela a configuração sem sessão",
    local: "api/login.js:9-13",
    trecho: `GET: async (req, res) => json(res, 200, {
  logado: logado(req),
  modo: usaGithub() ? "github" : "local",
  ia: Boolean(process.env.OPENAI_API_KEY),
}),`,
    porque: "Qualquer visitante descobre se o painel grava no GitHub e se a IA está ligada. Ajuda no reconhecimento, sem dar acesso.",
    condicao: "Sempre.",
    impacto: "Mínimo (vazamento de informação).",
    correcao: "Responder modo e ia só quando logado for true.",
  },
  {
    id: "A8", cat: 6, sev: "info",
    titulo: "Checagem de pasta do servidor local sem separador",
    local: "scripts/dev.js:39",
    trecho: `const file = tries.find((f) => f.startsWith(DIST) && fs.existsSync(f) && ...);`,
    porque: "startsWith(DIST) também aceita pastas irmãs com o mesmo prefixo (ex.: dist-backup/). O path.normalize anterior remove \"..\" iniciais, então hoje não há caminho explorável conhecido; é só fragilidade.",
    condicao: "Só no servidor de desenvolvimento, e só se existir pasta irmã com prefixo \"dist\".",
    impacto: "Mínimo.",
    correcao: "Comparar com DIST + path.sep (ou usar path.relative e rejeitar \"..\").",
  },
  {
    id: "A9", cat: 5, sev: "info",
    titulo: "Link do status de build aceita qualquer esquema de URL",
    local: "public/assets/admin.js:337",
    trecho: `el.innerHTML = '✘ O build falhou. <a href="' + esc(r.link || url) + '" ...>Ver erro</a>';`,
    porque: "O target_url vem do status do commit no GitHub. É escapado (sem quebra de atributo), mas um javascript: passaria.",
    condicao: "Exige permissão para criar commit statuses no repositório (acesso de escrita).",
    impacto: "Mínimo.",
    correcao: "Aceitar só URLs https:// antes de montar o link.",
  },
];

export const fortes = [
  ["Toda rota privilegiada exige sessão no servidor", "api/conteudo.js:14, 21 · api/ia.js:59 · api/_lib/auth.js:48-50", "GET/POST de conteúdo e a IA chamam exigirLogin(req) antes de qualquer trabalho. Nenhum gate do painel (ex.: botão de IA desabilitado) é a única barreira: a IA também confere a chave no servidor (ia.js:44-45). Testado: sem cookie, /api/conteudo responde 401 em produção."],
  ["Regras do painel repetidas no servidor", "api/conteudo.js:32-41 · api/_lib/validar.js · api/_lib/store.js:95", "Apagar assunto usado em prova, conteúdo inválido e edição concorrente (sha) são barrados no backend, não só na interface. Testado localmente: 422 e 409."],
  ["Caminhos presos a conteudo/ (sem path traversal)", "api/_lib/store.js:18-23", "Regex de lista de permissões + proibição de \"..\" e \"//\" em toda leitura e gravação. Testado: ?path=conteudo/../package.json → 400."],
  ["Senha comparada em tempo constante e cookie bem configurado", "api/_lib/auth.js:17-21, 30-33, 40-46", "sha256 + timingSafeEqual; cookie HttpOnly, SameSite=Strict, Secure, assinado com HMAC-SHA256; validade conferida."],
  ["Proteção contra CSRF", "api/_lib/http.js:32 · api/_lib/auth.js:33", "POST/DELETE só com Content-Type JSON (força preflight CORS) e cookie SameSite=Strict."],
  ["Falha fechada sem senha configurada", "api/_lib/auth.js:9-13", "Sem ADMIN_PASSWORD (ou com menos de 8 caracteres) o login responde 500 em vez de aceitar um padrão. Não existe senha default."],
  ["Nenhum segredo no código, no histórico ou no bundle", ".gitignore:5 · .env.example · git log --all -p · dist/", "Busca por sk-, github_pat_, ghp_, senhas e chaves privadas: nada encontrado. .env* ignorado; .env.example só com valores vazios; defaults de ambiente (GITHUB_REPO, GITHUB_BRANCH, OPENAI_MODEL) não são segredos."],
  ["Chaves de terceiros só no servidor", "api/ia.js:44-48 · api/_lib/store.js:35", "OPENAI_API_KEY e GITHUB_TOKEN só aparecem em funções; o navegador nunca as recebe. Token do GitHub documentado como fine-grained, restrito a um repositório."],
  ["Entradas dos alunos sempre escapadas", "public/assets/app.js:464, 781, 866, 1028, 1181", "Nome/turma do simulado, terminal Python, simulador de DNS, comentário do corretor e cifra de César passam por esc() ou textContent."],
  ["Painel escapa tudo o que vem do conteúdo e da IA", "public/assets/admin.js:9-10 · api/ia.js:10, 33", "esc() cobre & < > \" '; o mini-Markdown escapa antes de formatar. As respostas da IA são filtradas por lista de campos e validadas antes de chegar à tela."],
  ["Limites de tamanho na API", "api/_lib/http.js:3-9 · api/ia.js:72-75", "Corpo limitado a 2 MB; contexto enviado à IA truncado (24k/40k/4k caracteres), o que limita custo e abuso."],
];

export const recomendacoes = [
  ["P1", "Limitar tentativas de login (A1)", "Regra de rate limit na Vercel Firewall para POST /api/login e senha forte (≥ 16 caracteres). É a porta de entrada de todos os outros riscos."],
  ["P2", "Sanitizar o HTML do conteúdo (A2, A3)", "Sanitizador com lista de permissões no build, bloqueio de esquemas não-http(s) nos links e validação de tipo de fechadas/abertas."],
  ["P3", "Adicionar CSP e cabeçalhos de segurança (A5)", "Começar pelo /admin (CSP estrita) e depois o site público, tirando scripts inline."],
  ["P4", "Tornar a sessão revogável (A4)", "SESSION_SECRET rotacionável e validade menor."],
  ["P5", "Endurecer o servidor local (A6, A8)", "Escutar só em 127.0.0.1 e corrigir a checagem de pasta."],
  ["P6", "Ajustes informativos (A7, A9)", "Esconder a configuração sem sessão e aceitar só links https no status."],
];

export const issues = [
  {
    titulo: "[Segurança] Login do /admin sem limitação de tentativas",
    labels: "security, severidade:media",
    achados: ["A1"],
    problema: "O POST /api/login só espera 1 segundo antes de responder a uma senha errada. Não há contador por IP nem bloqueio, e as funções da Vercel atendem requisições em paralelo, então dá para testar muitas senhas ao mesmo tempo. O servidor só exige 8 caracteres de senha.",
    evidencia: "`api/login.js:16-18`\n```js\nif (!senha || !senhaConfere(senha)) {\n  await espera(1000); // atrasa tentativas de adivinhar a senha\n  throw new ErroHttp(401, \"Senha errada.\");\n}\n```\n`api/_lib/auth.js:11`\n```js\nif (!senha || senha.length < 8) throw new ErroHttp(500, ...);\n```",
    impacto: "Quem descobrir a senha grava direto na branch `main`: altera ou apaga conteúdo, publica HTML/JS para todos os alunos e gasta créditos da OpenAI.",
    correcao: "- Criar regra de rate limit na Vercel Firewall para `POST /api/login` (ex.: 10 por minuto por IP, bloqueio de 15 min).\n- Opcional: contador em Redis (Upstash) com atraso progressivo.\n- Exigir senha longa (≥ 16 caracteres) e atualizar a mensagem em `auth.js` e o COMO_EDITAR.md.",
    aceite: "- [ ] 20 tentativas erradas seguidas do mesmo IP recebem 429 a partir de certo ponto\n- [ ] Tentativas em paralelo também são limitadas\n- [ ] Login correto continua funcionando depois do período de bloqueio\n- [ ] `ADMIN_PASSWORD` com menos de 16 caracteres é rejeitada na inicialização do login",
  },
  {
    titulo: "[Segurança] Conteúdo publicado como HTML sem sanitização",
    labels: "security, severidade:baixa",
    achados: ["A2", "A3"],
    problema: "O build usa o `marked`, que não sanitiza: HTML cru em `assunto.md`, `banco.json` ou `atividades.json` vai para o site como está, e links `javascript:` são aceitos. O `app.js` insere esses campos com `innerHTML`. Além disso, `fechadas`/`abertas` das provas são interpolados sem escape e sem checar o tipo. Exige poder de escrita no conteúdo (painel, repositório ou sugestão da IA aceita).",
    evidencia: "`scripts/build.js:25-46` (renderer sem sanitização), `scripts/build.js:32-35` (href sem checar esquema)\n```js\nreturn `<a href=\"${esc(href)}\"...>${text}</a>`;\n```\n`public/assets/app.js:733`\n```js\ndesc.innerHTML = p.descricao || \"\";\n```\n`scripts/build.js:583` e `public/assets/admin.js:717`\n```js\n<span class=\"fp-n\">${p.fechadas}</span>\n'value=\"' + (p.fechadas != null ? p.fechadas : 7) + '\"'\n```\nTestado: `md.parseInline(\"<img src=x onerror=alert(1)>\")` devolve a tag intacta; `[x](javascript:alert(1))` vira `<a href=\"javascript:alert(1)\">`.",
    impacto: "XSS armazenado visto por todos os alunos (redirecionamento para phishing, apagar o progresso no localStorage, conteúdo falso).",
    correcao: "- Passar o HTML gerado pelo marked por um sanitizador com lista de permissões no build (ex.: `sanitize-html`), mantendo as tags usadas pelas caixas especiais.\n- No renderer de links, aceitar só `http:`, `https:`, `mailto:` e caminhos relativos.\n- No build, dar erro se `fechadas`/`abertas` não forem inteiros e usar `esc()` nas interpolações; no `admin.js:717-718`, usar `esc()`.",
    aceite: "- [ ] Uma questão com `<img src=x onerror=alert(1)>` gera página sem o atributo `onerror`\n- [ ] `[x](javascript:alert(1))` não gera link executável\n- [ ] Prova com `\"fechadas\": \"<b>x</b>\"` faz o `npm run check` falhar\n- [ ] Todas as páginas atuais continuam iguais (comparar o `dist/` antes e depois)",
  },
  {
    titulo: "[Segurança] Adicionar Content-Security-Policy e cabeçalhos de segurança",
    labels: "security, severidade:baixa",
    achados: ["A5"],
    problema: "O `vercel.json` só define Cache-Control. Não há CSP, `X-Content-Type-Options`, `Referrer-Policy` nem `frame-ancestors`. É a camada que limitaria o dano de qualquer injeção de HTML.",
    evidencia: "`vercel.json:7-12`\n```json\n\"headers\": [{ \"source\": \"/assets/(.*)\", \"headers\": [{ \"key\": \"Cache-Control\", \"value\": \"public, max-age=3600\" }] }]\n```",
    impacto: "Sem barreira, uma injeção de HTML (issue de sanitização) executa script livremente.",
    correcao: "- `/admin`: `Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; frame-ancestors 'none'`.\n- Todas as rotas: `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`.\n- Site público: mover os scripts inline (`window.PAGINA`, script das provas) para arquivos ou usar hashes, depois aplicar CSP sem `unsafe-inline`.",
    aceite: "- [ ] `curl -I /admin` mostra a CSP e `frame-ancestors 'none'`\n- [ ] O painel funciona sem erros de CSP no console\n- [ ] O site público funciona (atividades, simulado, Vercel Analytics) com a CSP ativa",
  },
  {
    titulo: "[Segurança] Sessões do painel não podem ser revogadas",
    labels: "security, severidade:baixa",
    achados: ["A4"],
    problema: "O token de sessão é só `validade.HMAC` e dura 7 dias. \"Sair\" apaga o cookie apenas no navegador; um cookie copiado continua válido. A única forma de revogar é trocar `ADMIN_PASSWORD`.",
    evidencia: "`api/_lib/auth.js:7, 31-33`\n```js\nconst DURACAO = 7 * 24 * 3600;\nconst token = `${exp}.${assinar(String(exp))}`;\n```\n`api/login.js:22` (logout só limpa o cookie)",
    impacto: "Acesso de administrador persistente depois do logout, se o cookie vazar.",
    correcao: "- Criar `SESSION_SECRET` (separado da senha) e incluir uma versão de sessão no HMAC; trocar a versão revoga tudo.\n- Reduzir a validade para 12-24 h.\n- Documentar o procedimento de revogação no COMO_EDITAR.md.",
    aceite: "- [ ] Trocar `SESSION_SECRET` (ou a versão) invalida cookies antigos\n- [ ] Cookie expira em no máximo 24 h\n- [ ] Procedimento documentado",
  },
  {
    titulo: "[Segurança] Servidor de desenvolvimento acessível pela rede local",
    labels: "security, severidade:baixa",
    achados: ["A6", "A8"],
    problema: "O `npm run dev` escuta em todas as interfaces. Com `.env.local` configurado, qualquer pessoa na mesma rede abre o `/admin` por HTTP (senha em texto claro) e, no modo local, o painel grava nos arquivos do computador. Também a checagem `startsWith(DIST)` não usa separador de pasta.",
    evidencia: "`scripts/dev.js:43`\n```js\n}).listen(PORT, () => {\n```\n`scripts/dev.js:39`\n```js\nconst file = tries.find((f) => f.startsWith(DIST) && ...);\n```",
    impacto: "Captura da senha na rede (ex.: Wi-Fi da escola) e alteração de arquivos locais.",
    correcao: "- `listen(PORT, process.env.HOST || \"127.0.0.1\")`.\n- Trocar a checagem por `f === DIST || f.startsWith(DIST + path.sep)`.",
    aceite: "- [ ] Sem `HOST`, o servidor não responde pelo IP da rede local\n- [ ] Uma pasta irmã `dist-x/` não é servida\n- [ ] `npm run dev` continua funcionando em http://localhost:3000",
  },
  {
    titulo: "[Segurança] Ajustes menores no painel (configuração exposta e link de status)",
    labels: "security, severidade:informativa",
    achados: ["A7", "A9"],
    problema: "`GET /api/login` informa a qualquer visitante se o painel grava no GitHub e se a IA está ligada. O link \"Ver erro\" do status de build aceita qualquer esquema de URL vindo do GitHub.",
    evidencia: "`api/login.js:9-13`\n```js\nmodo: usaGithub() ? \"github\" : \"local\",\nia: Boolean(process.env.OPENAI_API_KEY),\n```\n`public/assets/admin.js:337`\n```js\n'<a href=\"' + esc(r.link || url) + '\" ...>Ver erro</a>'\n```",
    impacto: "Mínimo: reconhecimento e um link que exigiria acesso de escrita ao repositório para ser abusado.",
    correcao: "- Devolver `modo` e `ia` só quando `logado` for verdadeiro.\n- Montar o link só se a URL começar com `https://`.",
    aceite: "- [ ] Sem sessão, `GET /api/login` devolve só `{ logado: false }`\n- [ ] Status com `target_url` não-https não gera link",
  },
];
