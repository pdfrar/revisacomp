# Como editar o Revisa Comp

Todo o conteúdo fica na pasta `conteudo/`. Você **não precisa mexer** em `scripts/` nem em `public/`.

Quando um arquivo é salvo na branch `main` do GitHub, a Vercel reconstrói o site sozinha em 1 ou 2 minutos.

## Onde fica cada coisa

```
conteudo/
├── series.json                       ← lista de séries (nome e cor)
├── assuntos/
│   └── 6ano/
│       └── eps/                      ← um assunto = uma pasta
│           ├── assunto.md            ← a explicação (texto)
│           ├── atividades.json       ← as atividades interativas
│           └── banco.json            ← as questões do quiz e do simulado
└── provas/
    └── 6ano/
        └── prova-4bim-2026.json      ← uma prova = um arquivo
```

O endereço no site segue o nome das pastas. Por exemplo, `conteudo/assuntos/6ano/eps/` vira `/6ano/eps`.

## Trocar ou corrigir uma questão

Abra o `banco.json` do assunto. Cada questão tem este formato:

```json
{
  "pergunta": "Qual destes é um dispositivo de **saída**?",
  "opcoes": ["Caixa de som", "Teclado", "Microfone", "Mouse"],
  "explicacao": "A caixa de som devolve o resultado em forma de som."
}
```

- **A primeira opção é sempre a certa.** O site embaralha as opções na hora de mostrar.
- **A pergunta tem que se entender sozinha.** O simulado sorteia questões de vários assuntos misturadas, então não escreva “No grafo das oficinas…” ou “E um quadrado?”: conte o caso na própria pergunta.
- Para mostrar código na questão, acrescente `"codigo": "print(7 * 3)"`. Use `\n` para quebrar linha.
- Para pôr negrito, use `**assim**`. Para código no meio do texto, use `` `assim` ``.
- Para mostrar blocos do code.org, acrescente `"blocos": "quando executar\ndesenhar quadrado()"` (mesma escrita do `:::blocos`, ver abaixo).
- Aspas dentro do texto precisam de barra antes: `\"`. Ou use as aspas curvas “assim”, que não precisam.
- Entre uma questão e outra vai uma **vírgula**. Depois da última, não vai.

### Questão aberta

No mesmo `banco.json`, uma questão aberta tem `"tipo": "aberta"`, a resposta esperada em `gabarito` e, se quiser, os pontos que a resposta precisa ter em `criterios`:

```json
{
  "tipo": "aberta",
  "pergunta": "Explique o que é o **DNS**.",
  "gabarito": "É a lista telefônica da internet: traduz o nome do site para o endereço IP.",
  "criterios": ["traduz nome em IP", "exemplo ou comparação"]
}
```

O aluno escreve, vê o gabarito e se corrige (✔ Acertei · ◐ Em parte · ✘ Errei). Os `criterios` vão servir também para a IA corrigir no futuro.

## Criar uma prova nova

1. Copie um arquivo de `conteudo/provas/<série>/` e dê um nome novo, por exemplo `prova-1bim-2027.json`.
2. Mude o título, a data e os assuntos:

```json
{
  "titulo": "Prova do 1º bimestre",
  "data": "2027-04-15",
  "observacao": "Recado opcional que aparece no topo da página da prova.",
  "assuntos": ["6ano/eps", "6ano/pacotes-ip-dns"]
}
```

- `data` vai no formato `"AAAA-MM-DD"`. Se ainda não tiver data, use `null` (sem aspas).
- O simulado segue o formato da prova: **7 fechadas + 3 abertas**, sorteadas revezando entre os assuntos. Para mudar numa prova, acrescente `"fechadas": 8, "abertas": 2`.
- Pode incluir assunto de outra série (ex.: `"7ano/grafos-pontos-e-ligacoes"` na prova do 9º). Ele aparece também na página da série.
- Depois da data, a prova sai do destaque e vai sozinha para "Provas anteriores".

## Editar a explicação (`assunto.md`)

O arquivo começa com um cabeçalho entre `---`:

```
---
titulo: Pacotes, IP e DNS
resumo: Frase curta que aparece no cartão do assunto.
icone: 📦
ordem: 3
bncc: EF06CO07
origem: 6 ano/pacotes_na_internet.html
revisado: 2026-11-24
---
```

- `ordem` define a posição na lista da série.
- `origem` e `revisado` são só para controle e não aparecem para o aluno.
- Para esconder um assunto ainda em construção, acrescente `rascunho: sim`.

Depois do cabeçalho vem o texto em Markdown:

- `## Título` começa uma nova seção, que entra sozinha no índice "Nesta página".
- `### Título` cria um subtítulo.
- `**negrito**`, `*itálico*`, listas com `-` e tabelas com `|` funcionam normalmente.

### Caixas especiais

Abra com `:::nome` e feche com `:::` sozinho na linha:

| Caixa | Para quê |
|---|---|
| `:::lembrar` | Caixa colorida "Para lembrar". Pode ter título: `:::lembrar Regras do IP` |
| `:::atencao Título` | Caixa vermelha tracejada para erros comuns |
| `:::pensar` | Pergunta aberta, sem correção (aulas de debate) |
| `:::extra` | "Treino extra" com links externos |
| `:::cards` | Cartões lado a lado. Cada cartão começa com `### Título` |
| `:::fluxo` | Passos com seta. Uma linha por passo: `Título \| texto` |
| `:::console` | Tela preta mostrando a saída de um programa |
| `:::destaque Rótulo` | **Conceito em letra grande.** 1ª linha = o que tem que ficar na cabeça; as outras = legenda. Use para o mais importante de cada seção |
| `:::guia` | Passos com ícone e seta. Uma linha por passo: `📖 \| Título \| texto curto` |
| `:::blocos Legenda` | Blocos do code.org. Uma linha por bloco; 2 espaços de recuo = dentro do bloco de cima. A cor vem da primeira palavra: “quando” (evento), “repetir” (laço), “se” (lógica), “definir função” (função), terminando em `()` (chamada); o resto é ação |
| `:::grafo Legenda` | Grafo desenhado. `Nome x,y` cria um vértice (`Nome x,y #2` pinta com a cor 2); `A - B` cria uma aresta, `A - B [5 min]` põe rótulo e `A = B` destaca |

Para código Python colorido, use três crases com `python`:

````
```python
nome = input("Qual é o seu nome? ")
print("Olá,", nome)
```
````

## Tipos de atividade (`atividades.json`)

| `tipo` | O que faz |
|---|---|
| `classificar` | Cada item ganha botões de categoria (E/P/S, certo/errado, str/int…) |
| `ordenar` | Toque nas frases na ordem certa. Aceita vários cenários |
| `terminal` | Terminal Python que roda o código de verdade. O aluno pode editar |
| `pacotes` | Correio de pacotes com perda e reenvio |
| `dns` | Simulador de DNS |
| `quiz` | Quiz extra com o mesmo formato do banco |
| `tarefa` | Enunciado + resposta escondida, sem correção automática |
| `colorir` | Grafo para pintar tocando nos vértices; avisa conflitos e o mínimo de cores |
| `cesar` | Máquina da cifra de César, com desafios para decifrar |

No `ordenar`, os cartões são **arrastados** (no celular, pela alça ⠿, ou pelas setas ▲▼). Com `"blocos": true`, os cartões aparecem como blocos do code.org.

No `classificar`, o campo opcional `"apoio"` (markdown, pode ter tabela) mostra um material de consulta **ao lado** dos itens (no celular, fica acima). Use quando a atividade pede para o aluno consultar uma tabela ou um texto.

O jeito mais fácil de criar uma atividade é copiar uma parecida de outro assunto e trocar os textos.

## Editar pelo celular (GitHub)

1. Abra o repositório no navegador do celular e entre em `conteudo/`.
2. Abra o arquivo e toque no lápis ✏️ (Edit).
3. Faça a mudança e toque em **Commit changes**.
4. Espere 1 ou 2 minutos e recarregue o site.

Se o site não atualizar, provavelmente o arquivo ficou com algum erro (uma vírgula faltando, uma aspa sem fechar). A Vercel mostra a mensagem de erro no painel do projeto, em português e com o nome do arquivo.

## Ver no computador antes de publicar

```
npm install        (só na primeira vez)
npm run dev        → abre em http://localhost:3000
npm run check      → só confere se o conteúdo está sem erros
```

## Painel /admin (editar pelo navegador, com IA)

Em `revisacomp.vercel.app/admin`, com a senha do painel, dá para:

- **Editar as questões** de cada assunto: pergunta, opções (a marcada ✔ CERTA é a primeira), explicação, código, blocos, gabarito e critérios das abertas. Também reordenar, duplicar e apagar.
- **✨ em cada questão:** descreva o que quer mudar (“deixe mais fácil”, “troque o contexto para futebol”, “transforme em aberta”) e o ChatGPT devolve uma nova versão. Você vê o **antes e o depois** e escolhe se usa.
- **✨ Gerar com IA:** cria questões novas a partir da explicação do assunto, sem repetir as do banco.
- **🔍 Revisar com IA:** procura gabarito errado, questão ambígua, conta errada e linguagem difícil, e sugere a correção.
- **🔍 Analisar vários assuntos** (no topo da lista): roda uma análise em todos os assuntos, numa série ou nos assuntos de uma prova.
  - **📏 Certa maior que as erradas**: sem IA e de graça. Lista as questões em que a alternativa certa é bem mais longa que as outras (o aluno acertaria pelo tamanho). Em cada uma dá para abrir a questão ou pedir **✨ Equilibrar com IA** só para ela.
  - **✨ IA: equilibrar o tamanho** e **🔍 IA: revisão completa**: uma chamada ao ChatGPT por assunto; as sugestões aparecem com antes e depois, e você aplica uma por uma ou todas.
- Editar a **explicação** (`assunto.md`), as **atividades** (JSON) e as **séries**.
- **Criar e editar provas** (data, recado, assuntos, número de fechadas e abertas) e **criar assuntos novos**.

Nada vai para o site até clicar em **Salvar e publicar**. Cada salvamento vira um commit na `main` do GitHub, e a Vercel reconstrói o site em 1 ou 2 minutos (o painel mostra “Publicando…” e depois “✔ Publicado”). Antes de salvar, o painel confere o arquivo com as mesmas regras do `npm run check`, para um erro não derrubar o site. Se você e outra pessoa (ou o GitHub pelo celular) mexerem no mesmo arquivo ao mesmo tempo, o painel avisa em vez de apagar a mudança do outro.

### Configurar (uma vez)

Na Vercel, em **Settings → Environment Variables** do projeto `revisacomp` (ambiente Production), cadastre:

| Variável | O que é |
|---|---|
| `ADMIN_PASSWORD` | A senha do painel (mínimo 8 caracteres; use uma forte) |
| `SESSION_SECRET` | Opcional. Segredo extra das sessões. Trocar o valor desconecta todo mundo |
| `OPENAI_API_KEY` | A chave da OpenAI. Fica só no servidor: o navegador nunca vê |
| `GITHUB_TOKEN` | Token *fine-grained* do GitHub, só no repositório `pdfrar/revisacomp`, com **Contents: Read and write** e **Commit statuses: Read** |
| `OPENAI_MODEL` | Opcional. O modelo do ChatGPT (padrão `gpt-5-mini`) |

Depois de cadastrar, faça um novo deploy para as variáveis valerem.

### Segurança do painel

- O login dura **12 horas**. Para desconectar todo mundo (por exemplo, se esqueceu o painel aberto num computador da escola), troque `SESSION_SECRET` na Vercel e faça redeploy.
- Depois de **5 senhas erradas** o mesmo endereço espera 15 minutos. Para valer em todos os servidores da Vercel, crie também a regra da Firewall (uma vez):

```
npx vercel firewall rules add "Limite do login do painel" \
  --condition '{"type":"path","op":"eq","value":"/api/login"}' \
  --condition '{"type":"method","op":"eq","value":"POST"}' \
  --action rate_limit --rate-limit-window 60 --rate-limit-requests 10 \
  --rate-limit-keys ip --rate-limit-action rate_limit --yes --scope pedro-f5e9
npx vercel firewall publish --scope pedro-f5e9
```

- O site tem Content-Security-Policy: HTML escrito dentro do conteúdo (por você ou sugerido pela IA) aparece como texto e nunca roda como script. Links só podem ser `https://`, `mailto:` ou do próprio site.

### Testar no computador

Copie `.env.example` para `.env.local` e preencha `ADMIN_PASSWORD` e `OPENAI_API_KEY` (sem `GITHUB_TOKEN`). Rode `npm run dev` e abra `http://localhost:3000/admin`. O servidor local só aceita conexões deste computador; para abrir em outro aparelho da rede use `HOST=0.0.0.0 npm run dev` (sem HTTPS: não faça isso em rede pública). Nesse modo, o painel grava nos arquivos da pasta `conteudo/` e gera o site local de novo. Para publicar, faça commit e push.

> Os bancos do 6º ano estão escritos sem espaços. No primeiro salvamento pelo painel, o arquivo inteiro é reescrito no formato com espaços (uma questão por linha). O conteúdo não muda.

## Login dos alunos (turmas, códigos e PINs)

Cada aluno entra no site com um **código** (ex.: `6A-12`) e um **PIN** de 4 números. Logado, o progresso fica guardado no banco e volta em qualquer computador. Sem login, o progresso fica só enquanto o site está aberto e some ao fechar (por causa dos Chromebooks compartilhados).

**No painel, em 👥 Turmas e alunos:**

- **Nova turma:** digite o código (`6A`), escolha a série e cole os nomes, um por linha (só o primeiro nome; a inicial se repetir). O painel mostra os códigos e PINs e tem **🖨️ Imprimir cartões** para recortar e entregar. **O PIN só aparece nessa hora**: depois, só dá para gerar outro.
- **Abrir uma turma:** tabela com a média de acertos de cada aluno em cada assunto, a melhor nota do simulado e o último acesso.
- **Novo** (PIN): o aluno esqueceu o PIN ou ficou bloqueado. O PIN antigo para de valer e quem estava logado com ele sai na hora.
- **✕** remove um aluno, e **Apagar turma** apaga a turma inteira, sempre com o progresso. Não dá para desfazer.

**Segurança:** o PIN é guardado só como hash. Depois de 5 PINs errados, o código fica bloqueado por 10 minutos. O login do aluno acaba ao fechar o navegador ou em 3 horas. No computador da escola, peça para clicarem em **Sair** ao terminar. Ficam guardados só o primeiro nome, a turma e as notas.

**Banco:** Postgres (Neon), ligado ao projeto na Vercel em **Storage**. A Vercel cria a variável `REVISACOMP_DATABASE_URL`, e as tabelas são criadas sozinhas no primeiro uso. Para testar no computador, coloque `REVISACOMP_DATABASE_URL` no `.env.local` (pode ser um Postgres local, por exemplo `docker run -e POSTGRES_PASSWORD=teste -p 5432:5432 postgres:16-alpine`). Sem essa variável, o site funciona normalmente, só sem o botão **Entrar**.

## Correção das abertas por IA (futuro)

O site já tem o ponto de encaixe: basta definir `window.RevisaComp.corretor` como uma função que recebe a questão e o texto do aluno e devolve `{ nota: 1 | 0.5 | 0, comentario }`. A chave da OpenAI **não pode** ficar no navegador: a chamada ao ChatGPT tem que passar por uma função da Vercel (pasta `api/`). Enquanto isso não existir, vale a autocorreção.

## Regras do site

- **Nunca** colocar as questões da prova real, só questões parecidas.
- Links externos só se forem gratuitos, sem login e sem anúncio.
- Casos reais citando empresas ou pessoas: sempre com link para a fonte.
