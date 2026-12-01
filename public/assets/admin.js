/* Painel /admin do Revisa Comp.
   Lê e grava os arquivos de conteudo/ pela API (api/conteudo.js) e pede sugestões ao ChatGPT (api/ia.js).
   Nada vai para o site até clicar em "Salvar e publicar". */
(function () {
  "use strict";

  /* ---------------- Utilidades ---------------- */
  var $ = function (s, el) { return (el || document).querySelector(s); };
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); };
  var md = function (s) { return esc(s).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/`([^`]+)`/g, "<code>$1</code>"); };
  var txt = function (s) { return String(s || "").replace(/\*\*|`/g, ""); };
  var slugify = function (s) { return String(s).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""); };

  function api(metodo, rota, corpo) {
    return fetch(rota, {
      method: metodo,
      headers: corpo ? { "Content-Type": "application/json" } : {},
      body: corpo ? JSON.stringify(corpo) : undefined,
      credentials: "same-origin",
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) {
        if (r.status === 401 && rota !== "/api/login") { mostrarLogin(); }
        if (!r.ok) { var e = new Error(d.erro || "Erro " + r.status); e.dados = d; e.status = r.status; throw e; }
        return d;
      });
    });
  }

  var toastTimer;
  function toast(msg, erro, lista) {
    var t = $("#toast");
    t.className = "toast" + (erro ? " erro-t" : "");
    t.innerHTML = esc(msg) + (lista && lista.length ? "<ul>" + lista.slice(0, 6).map(function (x) { return "<li>" + esc(x) + "</li>"; }).join("") + "</ul>" : "");
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.hidden = true; }, erro ? 9000 : 4000);
  }
  function falha(e) { toast(e.message, true, e.dados && e.dados.erros); }

  /* ---------------- Formato dos arquivos ---------------- */
  // Uma questão por linha, igual aos bancos escritos à mão (diferenças pequenas no Git).
  function fmt(v) {
    if (Array.isArray(v)) return "[" + v.map(fmt).join(", ") + "]";
    if (v && typeof v === "object") return "{ " + Object.keys(v).map(function (k) { return JSON.stringify(k) + ": " + fmt(v[k]); }).join(", ") + " }";
    return JSON.stringify(v);
  }
  function serializar(path, dados) {
    if (/\/banco\.json$/.test(path)) return dados.length ? "[\n" + dados.map(function (q) { return "  " + fmt(semMarcas(q)); }).join(",\n") + "\n]\n" : "[]\n";
    return JSON.stringify(dados, null, 2) + "\n";
  }
  // Tira as marcas internas do painel (ex.: _nova) antes de gravar
  function semMarcas(q) { var o = {}; Object.keys(q).forEach(function (k) { if (k[0] !== "_") o[k] = q[k]; }); return o; }
  function frontmatter(src) {
    var m = /^---\n([\s\S]*?)\n---/.exec(src || ""), meta = {};
    if (m) m[1].split("\n").forEach(function (l) { var k = /^([a-zA-Z_]+):\s*(.*)$/.exec(l); if (k) meta[k[1]] = k[2].trim(); });
    return meta;
  }

  /* ---------------- Estado ---------------- */
  var S = {
    modo: "", ia: false,
    arquivos: {},        // path → sha
    series: [],
    assuntos: [],        // { id, serie, slug, titulo, icone, rascunho, ordem, nf, na }
    provas: [],          // { id, serie, slug, path, titulo, data }
    docs: {},            // path → { sha, base, valor (texto) | dados (objeto) }
    aberto: null,        // { tipo, id }
    aba: "questoes",
    filtro: "todas",
    expandidas: new Set(),
    origQ: new Set(),    // questões como estavam ao abrir (para marcar "alterada")
    iaQ: new Map(),      // questão → { instrucao, carregando, sugestao }
    iaPainel: null,      // { modo: "gerar"|"revisar", carregando, resultado }
  };

  function textoAtual(path) {
    var d = S.docs[path];
    return d.dados !== undefined ? serializar(path, d.dados) : d.valor;
  }
  function sujos() { return Object.keys(S.docs).filter(function (p) { return textoAtual(p) !== S.docs[p].base; }); }
  function carregar(path, comoDados) {
    if (S.docs[path]) return Promise.resolve(S.docs[path]);
    return api("GET", "/api/conteudo?path=" + encodeURIComponent(path)).then(function (r) {
      var d = { sha: r.sha };
      if (comoDados) {
        try { d.dados = JSON.parse(r.conteudo); } catch (e) { throw new Error(path + " tem um erro de JSON. Corrija na aba de texto ou no GitHub."); }
        d.base = serializar(path, d.dados);
      } else { d.valor = r.conteudo; d.base = r.conteudo; }
      S.docs[path] = d;
      return d;
    });
  }

  /* ---------------- Login ---------------- */
  function mostrarLogin() {
    $("#app").hidden = true;
    $("#login").hidden = false;
    $("#login-senha").focus();
  }
  $("#login-form").addEventListener("submit", function (ev) {
    ev.preventDefault();
    var b = $("#login-form button");
    b.disabled = true; $("#login-erro").textContent = "";
    api("POST", "/api/login", { senha: $("#login-senha").value })
      .then(function () { $("#login-senha").value = ""; iniciar(); })
      .catch(function (e) { $("#login-erro").textContent = e.message; })
      .then(function () { b.disabled = false; });
  });
  $("#sair").addEventListener("click", function () {
    if (sujos().length && !confirm("Há alterações não salvas. Sair mesmo assim?")) return;
    api("DELETE", "/api/login", {}).then(function () { S.docs = {}; location.reload(); });
  });

  /* ---------------- Início ---------------- */
  function iniciar() {
    $("#login").hidden = true;
    $("#app").hidden = false;
    $("#principal").innerHTML = '<p class="vazio carregando">Carregando conteúdo </p>';
    return api("GET", "/api/login").then(function (l) { S.ia = Boolean(l.ia); return api("GET", "/api/conteudo"); }).then(function (r) {
      S.modo = r.modo;
      var m = $("#modo");
      m.className = "modo " + r.modo;
      m.textContent = r.modo === "github" ? "Publica no site" : "Modo local";
      m.title = r.modo === "github" ? "Cada \"Salvar\" vira um commit na main e a Vercel publica em 1 a 2 minutos." : "Grava nos arquivos deste computador. Para publicar, faça commit e push.";
      S.arquivos = {};
      r.arquivos.forEach(function (a) { S.arquivos[a.path] = a.sha; });
      return montarIndice();
    }).then(function () {
      renderLateral();
      var h = decodeURIComponent(location.hash.slice(1));
      var alvo = /^(assunto|prova|series|novo-assunto|nova-prova|lote|turmas|turma):?(.*)$/.exec(h);
      if (alvo) abrir({ tipo: alvo[1], id: alvo[2] }, true);
      else renderBoasVindas();
    }).catch(function (e) { if (e.status !== 401) $("#principal").innerHTML = '<p class="erro">' + esc(e.message) + "</p>"; });
  }

  function montarIndice() {
    var paths = Object.keys(S.arquivos);
    var ids = paths.map(function (p) { var m = /^conteudo\/assuntos\/([^/]+)\/([^/]+)\/assunto\.md$/.exec(p); return m && [m[1], m[2]]; }).filter(Boolean);
    var provas = paths.map(function (p) { var m = /^conteudo\/provas\/([^/]+)\/([^/]+)\.json$/.exec(p); return m && { serie: m[1], slug: m[2], path: p, id: m[1] + "/" + m[2] }; }).filter(Boolean);
    var trabalhos = [carregar("conteudo/series.json", true).then(function (d) { S.series = Array.isArray(d.dados) ? d.dados : []; })];
    S.assuntos = ids.map(function (x) { return { id: x[0] + "/" + x[1], serie: x[0], slug: x[1], titulo: x[1], nf: 0, na: 0 }; });
    S.assuntos.forEach(function (a) {
      var base = "conteudo/assuntos/" + a.id + "/";
      trabalhos.push(carregar(base + "assunto.md").then(function () { atualizarMeta(a); }));
      if (S.arquivos[base + "banco.json"]) trabalhos.push(carregar(base + "banco.json", true).then(function () { atualizarMeta(a); }).catch(function () {}));
    });
    S.provas = provas;
    provas.forEach(function (p) {
      trabalhos.push(carregar(p.path, true).then(function (d) { p.titulo = d.dados.titulo || p.slug; p.data = d.dados.data; }).catch(function () { p.titulo = p.slug + " (com erro)"; }));
    });
    return Promise.all(trabalhos);
  }
  function atualizarMeta(a) {
    var base = "conteudo/assuntos/" + a.id + "/";
    var mdDoc = S.docs[base + "assunto.md"];
    if (mdDoc) {
      var meta = frontmatter(mdDoc.valor);
      a.titulo = meta.titulo || a.slug; a.icone = meta.icone || "📘"; a.rascunho = meta.rascunho === "sim"; a.ordem = Number(meta.ordem || 99);
    }
    var b = S.docs[base + "banco.json"];
    if (b && Array.isArray(b.dados)) {
      a.na = b.dados.filter(function (q) { return q.tipo === "aberta"; }).length;
      a.nf = b.dados.length - a.na;
    }
  }
  var serieDe = function (id) { return S.series.find(function (s) { return s.id === id; }) || { id: id, nome: id, cor: "#59627f" }; };
  var assuntoDe = function (id) { return S.assuntos.find(function (a) { return a.id === id; }); };

  /* ---------------- Lateral ---------------- */
  function renderLateral() {
    var cur = S.aberto ? S.aberto.tipo + ":" + S.aberto.id : "";
    var porSerie = S.series.filter(function (s) {
      return S.assuntos.some(function (a) { return a.serie === s.id; }) || S.provas.some(function (p) { return p.serie === s.id; });
    });
    var h = '<div class="lat-acoes"><button class="btn btn-ghost btn-sm" data-abrir="novo-assunto:">+ Assunto</button><button class="btn btn-ghost btn-sm" data-abrir="nova-prova:">+ Prova</button></div>' +
      '<button class="lat-item lat-lote" data-abrir="lote:"' + (cur === "lote:" ? ' aria-current="page"' : "") + ">🔍 Analisar vários assuntos</button>";
    porSerie.forEach(function (s) {
      h += '<div class="lat-serie"><i style="background:' + esc(s.cor) + '"></i>' + esc(s.nome) + "</div>";
      S.assuntos.filter(function (a) { return a.serie === s.id; }).sort(function (a, b) { return a.ordem - b.ordem || a.slug.localeCompare(b.slug); }).forEach(function (a) {
        var k = "assunto:" + a.id;
        h += '<button class="lat-item" data-abrir="' + esc(k) + '"' + (cur === k ? ' aria-current="page"' : "") + ">" + esc(a.icone || "📘") + " " + esc(a.titulo) +
          (a.rascunho ? ' <span class="rasc">rascunho</span>' : "") + '<span class="n" title="questões fechadas + abertas">' + a.nf + "+" + a.na + "</span></button>";
      });
      S.provas.filter(function (p) { return p.serie === s.id; }).forEach(function (p) {
        var k = "prova:" + p.id;
        h += '<button class="lat-item prova" data-abrir="' + esc(k) + '"' + (cur === k ? ' aria-current="page"' : "") + ">📝 " + esc(p.titulo) + "</button>";
      });
    });
    h += '<div class="lat-outros"><button class="lat-item prova" data-abrir="turmas:"' + (cur === "turmas:" || cur.indexOf("turma:") === 0 ? ' aria-current="page"' : "") + ">👥 Turmas e alunos</button>" +
      '<button class="lat-item prova" data-abrir="series:"' + (cur === "series:" ? ' aria-current="page"' : "") + ">⚙️ Séries (nomes e cores)</button></div>";
    $("#lateral").innerHTML = h;
  }
  $("#lateral").addEventListener("click", function (ev) {
    var b = ev.target.closest("[data-abrir]");
    if (!b) return;
    var k = b.getAttribute("data-abrir"), i = k.indexOf(":");
    abrir({ tipo: k.slice(0, i), id: k.slice(i + 1) });
    $("#lateral").classList.remove("aberta");
  });
  $("#menu-btn").addEventListener("click", function () { $("#lateral").classList.toggle("aberta"); });

  function renderBoasVindas() {
    var total = S.assuntos.reduce(function (n, a) { return n + a.nf + a.na; }, 0);
    $("#principal").innerHTML = '<div class="doc-head"><div><p class="kicker">Painel</p><h1>Olá, professor 👋</h1></div></div>' +
      '<div class="painel pilha"><p style="margin:0">' + S.assuntos.length + " assuntos, " + total + " questões e " + S.provas.length + " provas.</p>" +
      "<p style=\"margin:0\">Escolha um assunto na lista para editar as questões. Em cada questão, o botão <b>✨</b> pede ao ChatGPT para alterá-la do jeito que você descrever. Em cima da lista, <b>✨ Gerar</b> cria questões novas e <b>🔍 Revisar</b> procura gabarito errado e questão ambígua.</p>" +
      '<p class="dica">A IA só sugere: você vê o antes e o depois e decide. Nada vai para o site até clicar em <b>Salvar e publicar</b>.' +
      (S.ia ? "" : ' <b style="color:var(--bad)">A IA está desligada: falta configurar OPENAI_API_KEY.</b>') + "</p></div>";
  }

  /* ---------------- Navegação ---------------- */
  function abrir(alvo, semPerguntar) {
    if (!semPerguntar && sujos().length && !confirm("Há alterações não salvas. Descartar e sair?")) return;
    descartarTudo(true);
    S.aberto = alvo;
    S.aba = "questoes"; S.filtro = "todas";
    S.expandidas = new Set(); S.iaQ = new Map(); S.iaPainel = null;
    history.replaceState(null, "", "#" + alvo.tipo + ":" + alvo.id);
    renderLateral();
    $("#principal").innerHTML = '<p class="vazio carregando">Abrindo </p>';
    var p;
    if (alvo.tipo === "assunto") {
      var base = "conteudo/assuntos/" + alvo.id + "/";
      if (!assuntoDe(alvo.id)) { renderBoasVindas(); return; }
      p = Promise.all([
        S.arquivos[base + "banco.json"] ? carregar(base + "banco.json", true) : novoDoc(base + "banco.json", []),
        carregar(base + "assunto.md"),
        S.arquivos[base + "atividades.json"] ? carregar(base + "atividades.json") : novoDoc(base + "atividades.json", "[]\n"),
      ]).then(function (r) { S.origQ = new Set(r[0].dados.map(fmt)); });
    } else if (alvo.tipo === "prova") {
      var pr = S.provas.find(function (x) { return x.id === alvo.id; });
      if (!pr) { renderBoasVindas(); return; }
      p = carregar(pr.path, true);
    } else if (alvo.tipo === "series") {
      p = carregar("conteudo/series.json", true);
    } else p = Promise.resolve();
    p.then(render).catch(function (e) { $("#principal").innerHTML = '<div class="painel"><p class="erro">' + esc(e.message) + "</p></div>"; });
  }
  function novoDoc(path, vazio) {
    var d = typeof vazio === "string" ? { sha: null, valor: vazio, base: vazio } : { sha: null, dados: vazio, base: serializar(path, vazio) };
    S.docs[path] = d;
    return Promise.resolve(d);
  }
  function descartarTudo(silencioso) {
    Object.keys(S.docs).forEach(function (p) {
      var d = S.docs[p];
      if (d.sha === null && !d.base) { delete S.docs[p]; return; } // arquivo novo que não chegou a ser salvo
      if (textoAtual(p) === d.base) return;
      descartarDoc(p);
    });
    S.assuntos.forEach(atualizarMeta);
    if (!silencioso) { S.iaQ = new Map(); S.iaPainel = null; render(); renderLateral(); }
    atualizarBarra();
  }
  window.addEventListener("hashchange", function () {
    var m = /^(assunto|prova|series|novo-assunto|nova-prova|lote|turmas|turma):(.*)$/.exec(decodeURIComponent(location.hash.slice(1)));
    if (m && (!S.aberto || S.aberto.tipo + ":" + S.aberto.id !== m[1] + ":" + m[2])) abrir({ tipo: m[1], id: m[2] });
  });
  window.addEventListener("beforeunload", function (ev) { if (sujos().length) { ev.preventDefault(); ev.returnValue = ""; } });

  function render() {
    var a = S.aberto;
    if (!a) return renderBoasVindas();
    if (a.tipo === "assunto") renderAssunto();
    else if (a.tipo === "prova") renderProva();
    else if (a.tipo === "nova-prova") renderNovaProva();
    else if (a.tipo === "novo-assunto") renderNovoAssunto();
    else if (a.tipo === "series") renderSeries();
    else if (a.tipo === "lote") renderLote();
    else if (a.tipo === "turmas") renderTurmas();
    else if (a.tipo === "turma") renderTurma(a.id);
    atualizarBarra();
  }

  /* ---------------- Barra de salvar ---------------- */
  function atualizarBarra() {
    var n = sujos();
    $("#barra-salvar").hidden = !n.length;
    $("#barra-texto").textContent = n.length === 1 ? "1 arquivo alterado" : n.length + " arquivos alterados";
    document.querySelectorAll("[data-aba]").forEach(function (b) {
      var f = b.getAttribute("data-arquivo");
      var s = b.querySelector(".sujo");
      if (s) s.hidden = !(f && S.docs[f] && textoAtual(f) !== S.docs[f].base);
    });
  }
  $("#descartar").addEventListener("click", function () { if (confirm("Descartar todas as alterações não salvas?")) descartarTudo(); });
  $("#salvar").addEventListener("click", function () { salvar(sujos(), $("#barra-msg").value.trim()); });

  function salvar(paths, mensagem, depois) {
    if (!paths.length) return Promise.resolve();
    // Confere o JSON das abas de texto antes de enviar
    for (var i = 0; i < paths.length; i++) {
      if (/\.json$/.test(paths[i]) && S.docs[paths[i]] && S.docs[paths[i]].dados === undefined && S.docs[paths[i]].valor !== null) {
        try { JSON.parse(S.docs[paths[i]].valor); } catch (e) { toast(paths[i].replace("conteudo/", "") + ": JSON inválido (" + e.message + ")", true); return Promise.resolve(); }
      }
    }
    var b = $("#salvar");
    b.disabled = true; b.textContent = "Salvando…";
    var mudancas = paths.map(function (p) { var d = S.docs[p]; return { path: p, sha: d.sha, conteudo: d.apagar ? null : textoAtual(p) }; });
    return api("POST", "/api/conteudo", { mudancas: mudancas, mensagem: mensagem || mensagemPadrao() })
      .then(function (r) {
        paths.forEach(function (p) {
          var d = S.docs[p];
          if (d.apagar) { delete S.docs[p]; delete S.arquivos[p]; return; }
          d.sha = r.shas ? r.shas[p] : d.sha; d.base = textoAtual(p);
          S.arquivos[p] = d.sha;
        });
        $("#barra-msg").value = "";
        S.assuntos.forEach(atualizarMeta);
        var bancoAberto = S.aberto && S.aberto.tipo === "assunto" && S.docs["conteudo/assuntos/" + S.aberto.id + "/banco.json"];
        if (bancoAberto) { bancoAberto.dados.forEach(function (q) { delete q._nova; }); S.origQ = new Set(bancoAberto.dados.map(fmt)); }
        if (r.commit) { toast("Salvo! O site atualiza em 1 a 2 minutos."); acompanhar(r.commit, r.url); }
        else toast("Salvo nos arquivos locais. O site local foi gerado de novo.");
        if (depois) return depois(r);
        render(); renderLateral();
      })
      .catch(function (e) {
        paths.forEach(function (p) { if (S.docs[p]) delete S.docs[p].apagar; });
        if (e.status === 409) toast(e.message, true, e.dados && e.dados.conflitos);
        else falha(e);
      })
      .then(function () { b.disabled = false; b.textContent = "Salvar e publicar"; atualizarBarra(); });
  }
  function mensagemPadrao() {
    var a = S.aberto;
    if (a && a.tipo === "assunto") return "Edita " + a.id + " pelo painel";
    if (a && a.tipo === "prova") return "Edita a prova " + a.id + " pelo painel";
    if (a && a.tipo === "lote") return "Ajusta questões de vários assuntos pelo painel";
    return "Edição pelo painel";
  }

  var acompanhando = null;
  function acompanhar(sha, url) {
    var el = $("#publicacao"), inicio = Date.now();
    clearTimeout(acompanhando);
    el.className = "publicacao"; el.innerHTML = '<span class="carregando"></span> Publicando…';
    (function checar() {
      api("GET", "/api/conteudo?status=" + sha).then(function (r) {
        if (r.estado === "success") { el.className = "publicacao ok"; el.innerHTML = "✔ Publicado no site"; return; }
        if (r.estado === "failure" || r.estado === "error") {
          el.className = "publicacao falha";
          var link = /^https:\/\//.test(r.link || "") ? r.link : url;
          el.innerHTML = '✘ O build falhou. <a href="' + esc(link) + '" target="_blank" rel="noopener">Ver erro</a>';
          return;
        }
        if (Date.now() - inicio > 6 * 60 * 1000) { el.innerHTML = '<a href="' + esc(url) + '" target="_blank" rel="noopener">Ver commit</a>'; return; }
        acompanhando = setTimeout(checar, 8000);
      }).catch(function () {});
    })();
  }

  /* ---------------- Assunto ---------------- */
  function renderAssunto() {
    var a = assuntoDe(S.aberto.id), s = serieDe(a.serie), base = "conteudo/assuntos/" + a.id + "/";
    var banco = S.docs[base + "banco.json"].dados;
    var abas = [["questoes", "Questões (" + banco.length + ")", base + "banco.json"], ["explicacao", "Explicação", base + "assunto.md"], ["atividades", "Atividades", base + "atividades.json"]];
    var h = '<div class="doc-head"><div><p class="kicker" style="color:' + esc(s.cor) + '">' + esc(s.nome) + " · assunto</p><h1>" + esc(a.icone) + " " + esc(a.titulo) + "</h1></div>" +
      '<div class="acoes"><a class="btn btn-ghost btn-sm" href="/' + esc(a.id) + '" target="_blank" rel="noopener">Ver no site ↗</a>' +
      '<button class="btn btn-perigo btn-sm" id="apagar-assunto">Apagar assunto</button></div></div>' +
      '<div class="abas" role="tablist">' + abas.map(function (x) {
        return '<button class="aba" role="tab" data-aba="' + x[0] + '" data-arquivo="' + esc(x[2]) + '" aria-selected="' + (S.aba === x[0]) + '">' + esc(x[1]) + ' <span class="sujo" hidden>●</span></button>';
      }).join("") + "</div><div id=\"conteudo-aba\"></div>";
    $("#principal").innerHTML = h;
    renderAba();
  }

  function renderAba() {
    var base = "conteudo/assuntos/" + S.aberto.id + "/", el = $("#conteudo-aba");
    if (S.aba === "questoes") return renderQuestoes();
    if (S.aba === "explicacao") {
      el.innerHTML = '<div class="painel pilha"><p class="dica" style="margin:0">Markdown com o cabeçalho entre <code>---</code>. As caixas especiais (<code>:::destaque</code>, <code>:::lembrar</code>…) estão no COMO_EDITAR.md. Para esconder do site, ponha <code>rascunho: sim</code> no cabeçalho.</p>' +
        '<textarea class="mono grande" data-texto="' + esc(base + "assunto.md") + '" spellcheck="true"></textarea></div>';
    } else {
      el.innerHTML = '<div class="painel pilha"><p class="dica" style="margin:0">Lista de atividades em JSON. O jeito mais fácil é copiar uma parecida de outro assunto. Tipos: classificar, ordenar, terminal, pacotes, dns, quiz, tarefa, colorir, cesar.</p>' +
        '<textarea class="mono grande" data-texto="' + esc(base + "atividades.json") + '" spellcheck="false"></textarea><p class="erro" id="json-erro"></p></div>';
    }
    var ta = el.querySelector("textarea");
    ta.value = S.docs[ta.getAttribute("data-texto")].valor;
  }

  $("#principal").addEventListener("input", function (ev) {
    var t = ev.target;
    if (t.matches("[data-texto]")) {
      var p = t.getAttribute("data-texto");
      S.docs[p].valor = t.value;
      if (/\.json$/.test(p) && $("#json-erro")) { try { JSON.parse(t.value); $("#json-erro").textContent = ""; } catch (e) { $("#json-erro").textContent = "JSON inválido: " + e.message; } }
      if (/assunto\.md$/.test(p)) { var a = assuntoDe(S.aberto.id); atualizarMeta(a); }
      atualizarBarra();
    }
  });

  $("#principal").addEventListener("click", function (ev) {
    var b = ev.target.closest("[data-aba]");
    if (b && b.getAttribute("role") === "tab") {
      S.aba = b.getAttribute("data-aba");
      document.querySelectorAll(".aba").forEach(function (x) { x.setAttribute("aria-selected", x === b); });
      renderAba(); atualizarBarra(); return;
    }
    if (ev.target.closest("#apagar-assunto")) apagarAssunto();
  });

  function apagarAssunto() {
    var id = S.aberto.id;
    var usado = S.provas.filter(function (p) { var d = S.docs[p.path]; return d && d.dados && (d.dados.assuntos || []).some(function (x) { return (x.id || x) === id; }); });
    if (usado.length) return toast("Este assunto está nas provas: " + usado.map(function (p) { return p.titulo + " (" + p.serie + ")"; }).join(", ") + ". Tire ele das provas primeiro.", true);
    if (!confirm("Apagar o assunto \"" + assuntoDe(id).titulo + "\" com todas as questões e atividades? Dá para recuperar pelo histórico do GitHub, mas não pelo painel.")) return;
    var paths = Object.keys(S.arquivos).filter(function (p) { return p.indexOf("conteudo/assuntos/" + id + "/") === 0; });
    Promise.all(paths.map(function (p) { return S.docs[p] ? Promise.resolve() : carregar(p); })).then(function () {
      paths.forEach(function (p) { descartarDoc(p); S.docs[p].apagar = true; });
      return salvar(paths, "Apaga o assunto " + id, function () {
        S.assuntos = S.assuntos.filter(function (a) { return a.id !== id; });
        S.aberto = null; history.replaceState(null, "", "#"); renderLateral(); renderBoasVindas();
      });
    }).catch(falha);
  }
  function descartarDoc(p) { var d = S.docs[p]; if (d.dados !== undefined) d.dados = JSON.parse(d.base); else d.valor = d.base; }

  /* ---------------- Questões ---------------- */
  function bancoAtual() { return S.docs["conteudo/assuntos/" + S.aberto.id + "/banco.json"].dados; }

  function renderQuestoes() {
    var banco = bancoAtual();
    var na = banco.filter(function (q) { return q.tipo === "aberta"; }).length;
    var h = '<div class="ferramentas">' +
      '<button class="btn btn-ia btn-sm" data-acao="painel-gerar"' + (S.ia ? "" : " disabled title=\"Configure OPENAI_API_KEY\"") + ">✨ Gerar com IA</button>" +
      '<button class="btn btn-ia btn-sm" data-acao="painel-revisar"' + (S.ia && banco.length ? "" : " disabled") + ">🔍 Revisar com IA</button>" +
      '<button class="btn btn-ghost btn-sm" data-acao="nova-fechada">+ Fechada</button>' +
      '<button class="btn btn-ghost btn-sm" data-acao="nova-aberta">+ Aberta</button>' +
      '<span class="filtro" role="group" aria-label="Mostrar">' + [["todas", "Todas"], ["fechadas", "Fechadas"], ["abertas", "Abertas"]].map(function (f) {
        return '<button data-filtro="' + f[0] + '" aria-pressed="' + (S.filtro === f[0]) + '">' + f[1] + "</button>";
      }).join("") + "</span>" +
      '<span class="contagem">' + (banco.length - na) + " fechadas · " + na + " abertas</span></div>";
    h += renderPainelIA();
    var visiveis = banco.map(function (q, i) { return [q, i]; }).filter(function (x) {
      return S.filtro === "todas" || (S.filtro === "abertas") === (x[0].tipo === "aberta");
    });
    h += visiveis.length ? visiveis.map(function (x) { return renderQuestao(x[0], x[1], banco.length); }).join("") : '<div class="painel vazio">Nenhuma questão aqui ainda.</div>';
    $("#conteudo-aba").innerHTML = h;
  }

  function renderQuestao(q, i, total) {
    var aberta = q.tipo === "aberta", aberto = S.expandidas.has(q), ia = S.iaQ.get(q);
    var estado = S.origQ.has(fmt(q)) ? "" : (q._nova ? '<span class="q-tag mod">nova</span>' : '<span class="q-tag mod">alterada</span>');
    var h = '<div class="q ' + (aberta ? "aberta-q" : "fechada-q") + (q._nova ? " nova" : "") + '" data-i="' + i + '">' +
      '<div class="q-head" data-acao="expandir"><span class="q-num">' + (i + 1) + "</span>" +
      '<div class="q-resumo"><div class="perg">' + md(q.pergunta || "(sem pergunta)") + "</div>" +
      (aberta ? "" : '<div class="certa">✔ ' + esc(txt((q.opcoes || [])[0])) + "</div>") + "</div>" +
      '<span class="q-tag' + (aberta ? " ab" : "") + '">' + (aberta ? "aberta" : "fechada") + "</span>" + estado +
      '<span class="q-acoes">' +
      '<button class="btn-icon" data-acao="ia-q" title="Alterar com IA"' + (S.ia ? "" : " disabled") + ">✨</button>" +
      '<button class="btn-icon" data-acao="subir" title="Subir"' + (i === 0 ? " disabled" : "") + ">↑</button>" +
      '<button class="btn-icon" data-acao="descer" title="Descer"' + (i === total - 1 ? " disabled" : "") + ">↓</button>" +
      '<button class="btn-icon" data-acao="duplicar" title="Duplicar">⧉</button>' +
      '<button class="btn-icon" data-acao="apagar" title="Apagar">🗑</button></span></div>';
    if (ia) h += '<div class="q-corpo">' + renderIAQuestao(q, ia) + "</div>";
    if (aberto) h += '<div class="q-corpo">' + formQuestao(q) + "</div>";
    return h + "</div>";
  }

  function formQuestao(q) {
    var aberta = q.tipo === "aberta";
    var h = '<label>Pergunta<textarea data-campo="pergunta" rows="2">' + esc(q.pergunta) + "</textarea></label>";
    if (q.codigo !== undefined) h += '<label>Código Python<textarea class="mono" data-campo="codigo" rows="4">' + esc(q.codigo) + "</textarea></label>";
    if (q.blocos !== undefined) h += '<label>Blocos do code.org <small>(uma linha por bloco; 2 espaços = dentro do bloco de cima)</small><textarea class="mono" data-campo="blocos" rows="4">' + esc(q.blocos) + "</textarea></label>";
    if (aberta) {
      h += '<label>Gabarito (resposta esperada)<textarea data-campo="gabarito" rows="3">' + esc(q.gabarito) + "</textarea></label>";
      h += '<label>Critérios de correção <small>(um por linha)</small><textarea data-campo="criterios" rows="3">' + esc((q.criterios || []).join("\n")) + "</textarea></label>";
    } else {
      h += "<div><label>Opções <small>(a primeira é a certa; o site embaralha)</small></label>" + (q.opcoes || []).map(function (o, k) {
        return '<div class="opcao' + (k === 0 ? " certa" : "") + '"><span class="marca-op">' + (k === 0 ? "✔ CERTA" : "errada") + "</span>" +
          '<input type="text" data-opcao="' + k + '" value="' + esc(o) + '">' +
          (k > 0 ? '<button class="btn-icon" data-acao="tornar-certa" data-k="' + k + '" title="Tornar esta a certa">✔</button>' : "") +
          ((q.opcoes.length > 2) ? '<button class="btn-icon" data-acao="tirar-opcao" data-k="' + k + '" title="Tirar opção">✕</button>' : "") + "</div>";
      }).join("") +
        '<button class="btn btn-ghost btn-sm" style="margin-top:6px" data-acao="mais-opcao">+ Opção</button></div>';
      h += '<label>Explicação (aparece depois que o aluno responde)<textarea data-campo="explicacao" rows="2">' + esc(q.explicacao) + "</textarea></label>";
    }
    var extras = [];
    if (q.codigo === undefined) extras.push('<button class="btn btn-ghost btn-sm" data-acao="add-codigo">+ Código Python</button>');
    else extras.push('<button class="btn btn-ghost btn-sm" data-acao="rm-codigo">− Tirar código</button>');
    if (q.blocos === undefined) extras.push('<button class="btn btn-ghost btn-sm" data-acao="add-blocos">+ Blocos</button>');
    else extras.push('<button class="btn btn-ghost btn-sm" data-acao="rm-blocos">− Tirar blocos</button>');
    return h + '<div class="extras">' + extras.join("") + "</div>";
  }

  function previaQuestao(q, comTamanho) {
    if (!q) return "";
    var h = "<p><b>" + md(q.pergunta) + "</b></p>";
    if (q.codigo) h += "<pre>" + esc(q.codigo) + "</pre>";
    if (q.blocos) h += "<pre>" + esc(q.blocos) + "</pre>";
    if (q.tipo === "aberta") {
      h += '<p class="exp"><b>Gabarito:</b> ' + md(q.gabarito) + "</p>";
      if (q.criterios && q.criterios.length) h += '<p class="exp"><b>Critérios:</b> ' + q.criterios.map(md).join(" · ") + "</p>";
    } else {
      h += "<ol>" + (q.opcoes || []).map(function (o) { return "<li>" + md(o) + (comTamanho ? ' <small class="tam">' + txt(o).length + "</small>" : "") + "</li>"; }).join("") + "</ol>";
      if (q.explicacao) h += '<p class="exp">' + md(q.explicacao) + "</p>";
    }
    return '<div class="prev">' + h + "</div>";
  }

  function renderIAQuestao(q, ia) {
    if (ia.sugestao) {
      return '<div class="sugestao">' + (ia.sugestao.resumo ? '<div class="resumo">✨ ' + esc(ia.sugestao.resumo) + "</div>" : "") +
        avisosHtml(ia.sugestao.avisos) +
        '<div class="comparar"><div class="antes"><h4>Antes</h4>' + previaQuestao(q) + '</div><div class="depois"><h4>Depois</h4>' + previaQuestao(ia.sugestao.questao) + "</div></div>" +
        '<div class="sug-acoes"><button class="btn btn-ghost btn-sm" data-acao="ia-q-refazer">Pedir outra</button><button class="btn btn-ghost btn-sm" data-acao="ia-q-fechar">Descartar</button><button class="btn btn-primary btn-sm" data-acao="ia-q-aceitar">Usar esta versão</button></div></div>';
    }
    return '<div class="ia-caixa"><h3>✨ Alterar com IA</h3><div class="ia-linha">' +
      '<label>O que mudar? <input type="text" data-ia-instrucao value="' + esc(ia.instrucao || "") + '" placeholder="Ex.: deixe mais fácil · troque o contexto para futebol · use código Python · transforme em aberta"></label>' +
      '<button class="btn btn-ia btn-sm' + (ia.carregando ? " carregando" : "") + '" data-acao="ia-q-enviar"' + (ia.carregando ? " disabled" : "") + ">" + (ia.carregando ? "Pensando " : "Pedir") + "</button>" +
      '<button class="btn btn-ghost btn-sm" data-acao="ia-q-fechar">Fechar</button></div><p class="dica" style="margin:0">Em branco: a IA melhora clareza, distratores e explicação.</p></div>';
  }
  function avisosHtml(av) { return av && av.length ? '<div class="erro" style="font-size:13.5px">⚠️ Confira: ' + av.map(esc).join("; ") + "</div>" : ""; }

  function renderPainelIA() {
    var P = S.iaPainel;
    if (!P) return "";
    if (P.modo === "gerar") {
      var h = '<div class="ia-caixa"><h3>✨ Gerar questões novas</h3>';
      if (!P.resultado) {
        h += '<div class="ia-linha"><label>Sobre o quê? <input type="text" id="ia-g-instrucao" value="' + esc(P.instrucao || "") + '" placeholder="Ex.: questões de prever a saída de código · foco na diferença entre definir e chamar"></label>' +
          '<label>Quantas<input type="number" id="ia-g-qtd" min="1" max="10" value="' + (P.quantidade || 3) + '" style="width:80px"></label>' +
          '<label>Tipo<select id="ia-g-tipo"><option value="fechada"' + (P.tipo === "fechada" ? " selected" : "") + '>Fechadas</option><option value="aberta"' + (P.tipo === "aberta" ? " selected" : "") + '>Abertas</option><option value="misto"' + (P.tipo === "misto" ? " selected" : "") + ">Misturado</option></select></label>" +
          '<button class="btn btn-ia btn-sm' + (P.carregando ? " carregando" : "") + '" data-acao="ia-g-enviar"' + (P.carregando ? " disabled" : "") + ">" + (P.carregando ? "Criando " : "Gerar") + "</button>" +
          '<button class="btn btn-ghost btn-sm" data-acao="ia-painel-fechar">Fechar</button></div>' +
          '<p class="dica" style="margin:0">A IA lê a explicação do assunto e o banco atual, para não repetir.</p>';
      } else {
        h += (P.resultado.resumo ? '<div class="resumo" style="font-weight:700;color:#5a3fd6">' + esc(P.resultado.resumo) + "</div>" : "") + avisosHtml(P.resultado.avisos) +
          P.resultado.questoes.map(function (q, k) {
            return '<div class="sugestao">' + previaQuestao(q) + '<div class="sug-acoes"><button class="btn btn-ghost btn-sm" data-acao="ia-g-tirar" data-k="' + k + '">Não quero</button><button class="btn btn-primary btn-sm" data-acao="ia-g-uma" data-k="' + k + '">Adicionar</button></div></div>';
          }).join("") +
          '<div class="sug-acoes"><button class="btn btn-ghost btn-sm" data-acao="ia-g-novo">Gerar outras</button><button class="btn btn-ghost btn-sm" data-acao="ia-painel-fechar">Fechar</button>' +
          (P.resultado.questoes.length ? '<button class="btn btn-primary btn-sm" data-acao="ia-g-todas">Adicionar todas (' + P.resultado.questoes.length + ")</button>" : "") + "</div>";
      }
      return h + "</div>";
    }
    var r = '<div class="ia-caixa"><h3>🔍 Revisar o banco com IA</h3>';
    if (!P.resultado) {
      r += '<div class="ia-linha"><label>Foco (opcional) <input type="text" id="ia-r-instrucao" value="' + esc(P.instrucao || "") + '" placeholder="Ex.: confira as contas · veja se a linguagem serve para o 6º ano"></label>' +
        '<button class="btn btn-ia btn-sm' + (P.carregando ? " carregando" : "") + '" data-acao="ia-r-enviar"' + (P.carregando ? " disabled" : "") + ">" + (P.carregando ? "Revisando " : "Revisar") + "</button>" +
        '<button class="btn btn-ghost btn-sm" data-acao="ia-painel-fechar">Fechar</button></div><p class="dica" style="margin:0">Procura gabarito errado, questão ambígua, conta errada e linguagem difícil. Pode levar até um minuto.</p>';
    } else if (!P.resultado.length) {
      r += '<p style="margin:0">✔ A IA não achou problemas.</p><div class="sug-acoes"><button class="btn btn-ghost btn-sm" data-acao="ia-painel-fechar">Fechar</button></div>';
    } else {
      r += P.resultado.map(function (a, k) {
        var banco = bancoAtual(), i = banco.indexOf(a.ref);
        if (i < 0) return "";
        return '<div class="sugestao"><div class="problema">Questão ' + (i + 1) + ": " + esc(a.problema) + "</div>" + avisosHtml(a.avisos) +
          (a.questao ? '<div class="comparar"><div class="antes"><h4>Antes</h4>' + previaQuestao(a.ref) + '</div><div class="depois"><h4>Sugestão</h4>' + previaQuestao(a.questao) + "</div></div>" : "") +
          '<div class="sug-acoes"><button class="btn btn-ghost btn-sm" data-acao="ia-r-ignorar" data-k="' + k + '">Ignorar</button>' +
          (a.questao ? '<button class="btn btn-primary btn-sm" data-acao="ia-r-aplicar" data-k="' + k + '">Aplicar correção</button>' : "") + "</div></div>";
      }).join("") + '<div class="sug-acoes"><button class="btn btn-ghost btn-sm" data-acao="ia-painel-fechar">Fechar</button></div>';
    }
    return r + "</div>";
  }

  function ordenarCampos(q) {
    var o = {};
    ["tipo", "pergunta", "codigo", "blocos", "opcoes", "explicacao", "gabarito", "criterios"].forEach(function (k) { if (q[k] !== undefined) o[k] = q[k]; });
    Object.keys(q).forEach(function (k) { if (o[k] === undefined && k[0] !== "_") o[k] = q[k]; });
    return o;
  }
  function trocarQuestao(velha, nova) { return trocarQuestaoEm(bancoAtual(), velha, nova); }
  function trocarQuestaoEm(banco, velha, nova) {
    var i = banco.indexOf(velha);
    if (i < 0) return null;
    nova = ordenarCampos(nova);
    banco[i] = nova;
    if (S.expandidas.delete(velha)) S.expandidas.add(nova);
    S.iaQ.delete(velha);
    return nova;
  }

  function pedirIA(corpo) { return api("POST", "/api/ia", Object.assign({ assunto: S.aberto.id, banco: bancoAtual() }, corpo)); }

  // Edição dos campos de uma questão (sem redesenhar, para não perder o cursor)
  $("#principal").addEventListener("input", function (ev) {
    var t = ev.target, card = t.closest(".q[data-i]");
    if (t.matches("[data-ia-instrucao]") && card) { var ia = S.iaQ.get(bancoAtual()[+card.getAttribute("data-i")]); if (ia) ia.instrucao = t.value; return; }
    if (!card || !(t.matches("[data-campo]") || t.matches("[data-opcao]"))) return;
    var q = bancoAtual()[+card.getAttribute("data-i")];
    if (t.matches("[data-opcao]")) q.opcoes[+t.getAttribute("data-opcao")] = t.value;
    else if (t.getAttribute("data-campo") === "criterios") q.criterios = t.value.split("\n").map(function (x) { return x.trim(); }).filter(Boolean);
    else q[t.getAttribute("data-campo")] = t.value;
    var perg = card.querySelector(".perg"); if (perg) perg.innerHTML = md(q.pergunta || "(sem pergunta)");
    var certa = card.querySelector(".certa"); if (certa && q.opcoes) certa.textContent = "✔ " + txt(q.opcoes[0]);
    atualizarBarra();
  });
  $("#principal").addEventListener("keydown", function (ev) {
    if (ev.key !== "Enter") return;
    if (ev.target.matches("[data-ia-instrucao]")) { ev.preventDefault(); ev.target.closest(".q").querySelector('[data-acao="ia-q-enviar"]').click(); }
    if (ev.target.matches("#ia-g-instrucao")) { ev.preventDefault(); $('[data-acao="ia-g-enviar"]').click(); }
    if (ev.target.matches("#ia-r-instrucao")) { ev.preventDefault(); $('[data-acao="ia-r-enviar"]').click(); }
  });

  $("#principal").addEventListener("click", function (ev) {
    var b = ev.target.closest("[data-acao], [data-filtro]");
    if (!b || !S.aberto || S.aberto.tipo !== "assunto") return;
    if (b.hasAttribute("data-filtro")) { S.filtro = b.getAttribute("data-filtro"); return renderQuestoes(); }
    var acao = b.getAttribute("data-acao"), banco = bancoAtual();
    var card = b.closest(".q[data-i]"), i = card ? +card.getAttribute("data-i") : -1, q = banco[i];
    var k = +b.getAttribute("data-k");
    var P = S.iaPainel;
    var redesenhar = true;

    switch (acao) {
      case "expandir":
        if (ev.target.closest(".q-acoes")) return;
        if (S.expandidas.has(q)) S.expandidas.delete(q); else S.expandidas.add(q);
        break;
      case "subir": case "descer": {
        var j = acao === "subir" ? i - 1 : i + 1;
        banco.splice(j, 0, banco.splice(i, 1)[0]);
        break;
      }
      case "duplicar": {
        var c = JSON.parse(JSON.stringify(q)); c._nova = true;
        banco.splice(i + 1, 0, c); S.expandidas.add(c);
        break;
      }
      case "apagar":
        if (!confirm("Apagar a questão " + (i + 1) + "?\n\n" + txt(q.pergunta))) return;
        banco.splice(i, 1);
        break;
      case "nova-fechada": case "nova-aberta": {
        var n = acao === "nova-aberta" ? { tipo: "aberta", pergunta: "", gabarito: "", criterios: [] } : { pergunta: "", opcoes: ["", "", "", ""], explicacao: "" };
        n._nova = true; banco.push(n); S.expandidas.add(n); S.filtro = "todas";
        renderQuestoes();
        var ult = document.querySelectorAll(".q[data-i]"); ult = ult[ult.length - 1];
        if (ult) { ult.scrollIntoView({ behavior: "smooth", block: "center" }); ult.querySelector("textarea").focus(); }
        atualizarBarra(); renderLateralDepois();
        return;
      }
      case "tornar-certa": q.opcoes.unshift(q.opcoes.splice(k, 1)[0]); break;
      case "tirar-opcao": q.opcoes.splice(k, 1); break;
      case "mais-opcao": q.opcoes.push(""); break;
      case "add-codigo": q.codigo = ""; break;
      case "rm-codigo": delete q.codigo; break;
      case "add-blocos": q.blocos = ""; break;
      case "rm-blocos": delete q.blocos; break;

      // IA numa questão
      case "ia-q": S.iaQ.has(q) ? S.iaQ.delete(q) : S.iaQ.set(q, { instrucao: "" }); break;
      case "ia-q-fechar": S.iaQ.delete(q); break;
      case "ia-q-refazer": S.iaQ.get(q).sugestao = null; /* falls through */
      case "ia-q-enviar": {
        var ia = S.iaQ.get(q);
        ia.carregando = true;
        pedirIA({ modo: "editar", indice: i, instrucao: ia.instrucao })
          .then(function (r) { ia.sugestao = r; })
          .catch(falha)
          .then(function () { ia.carregando = false; if (S.aba === "questoes") renderQuestoes(); });
        break;
      }
      case "ia-q-aceitar": {
        var nova = trocarQuestao(q, S.iaQ.get(q).sugestao.questao);
        if (nova) S.expandidas.add(nova);
        break;
      }

      // Gerar
      case "painel-gerar": S.iaPainel = P && P.modo === "gerar" ? null : { modo: "gerar", quantidade: 3, tipo: "fechada" }; break;
      case "painel-revisar": S.iaPainel = P && P.modo === "revisar" ? null : { modo: "revisar" }; break;
      case "ia-painel-fechar": S.iaPainel = null; break;
      case "ia-g-novo": P.resultado = null; break;
      case "ia-g-enviar":
        P.instrucao = $("#ia-g-instrucao").value; P.quantidade = +$("#ia-g-qtd").value || 3; P.tipo = $("#ia-g-tipo").value;
        P.carregando = true;
        pedirIA({ modo: "gerar", instrucao: P.instrucao, quantidade: P.quantidade, tipo: P.tipo })
          .then(function (r) { P.resultado = r; })
          .catch(falha)
          .then(function () { P.carregando = false; if (S.iaPainel === P && S.aba === "questoes") renderQuestoes(); });
        break;
      case "ia-g-tirar": P.resultado.questoes.splice(k, 1); break;
      case "ia-g-uma": case "ia-g-todas": {
        var novas = acao === "ia-g-uma" ? P.resultado.questoes.splice(k, 1) : P.resultado.questoes.splice(0);
        novas.forEach(function (x) { var o = ordenarCampos(x); o._nova = true; banco.push(o); });
        toast(novas.length === 1 ? "Questão adicionada no fim da lista." : novas.length + " questões adicionadas no fim da lista.");
        if (!P.resultado.questoes.length) S.iaPainel = null;
        renderLateralDepois();
        break;
      }

      // Revisar
      case "ia-r-enviar":
        P.instrucao = $("#ia-r-instrucao").value; P.carregando = true;
        pedirIA({ modo: "revisar", instrucao: P.instrucao })
          .then(function (r) { P.resultado = r.achados.map(function (a) { return Object.assign(a, { ref: banco[a.indice] }); }); })
          .catch(falha)
          .then(function () { P.carregando = false; if (S.iaPainel === P && S.aba === "questoes") renderQuestoes(); });
        break;
      case "ia-r-ignorar": P.resultado.splice(k, 1); break;
      case "ia-r-aplicar": {
        var achado = P.resultado[k];
        trocarQuestao(achado.ref, achado.questao);
        P.resultado.splice(k, 1);
        break;
      }
      default: redesenhar = false;
    }
    if (redesenhar) { renderQuestoes(); atualizarBarra(); renderLateralDepois(); }
  });
  function renderLateralDepois() { S.assuntos.forEach(atualizarMeta); renderLateral(); var a = $('.aba[data-aba="questoes"]'); if (a) a.firstChild.textContent = "Questões (" + bancoAtual().length + ") "; }

  /* ---------------- Provas ---------------- */
  function seletorAssuntos(marcados) {
    var h = '<div class="escolha-assuntos">';
    S.series.forEach(function (s) {
      var as = S.assuntos.filter(function (a) { return a.serie === s.id; }).sort(function (a, b) { return a.ordem - b.ordem; });
      if (!as.length) return;
      h += '<div class="grupo">' + esc(s.nome) + "</div>";
      as.forEach(function (a) {
        h += '<label><input type="checkbox" data-assunto="' + esc(a.id) + '"' + (marcados.indexOf(a.id) >= 0 ? " checked" : "") + "> " + esc(a.icone) + " " + esc(a.titulo) +
          "<small>" + a.nf + " fechadas · " + a.na + " abertas</small></label>";
      });
    });
    return h + "</div>";
  }
  function formProva(p) {
    var ids = (p.assuntos || []).map(function (x) { return x.id || x; });
    return '<div class="painel pilha" id="form-prova">' +
      '<label>Título<input type="text" data-p="titulo" value="' + esc(p.titulo || "") + '"></label>' +
      '<div class="grade-2"><label>Data<input type="date" data-p="data" value="' + esc(p.data || "") + '"><span class="dica">Em branco = "Data a definir".</span></label>' +
      '<div class="grade-2"><label>Fechadas<input type="number" min="0" max="30" data-p="fechadas" value="' + esc(p.fechadas != null ? p.fechadas : 7) + '"></label>' +
      '<label>Abertas<input type="number" min="0" max="30" data-p="abertas" value="' + esc(p.abertas != null ? p.abertas : 3) + '"></label></div></div>' +
      '<label>Recado do professor <small>(opcional, aparece no topo da página da prova)</small><textarea data-p="observacao" rows="3">' + esc(p.observacao || "") + "</textarea></label>" +
      "<div><label>Assuntos que caem na prova</label>" + seletorAssuntos(ids) + '<p class="dica" id="prova-contagem"></p></div></div>';
  }
  function lerFormProva(p) {
    var f = $("#form-prova");
    p.titulo = f.querySelector('[data-p="titulo"]').value;
    p.data = f.querySelector('[data-p="data"]').value || null;
    var obs = f.querySelector('[data-p="observacao"]').value;
    if (obs) p.observacao = obs; else delete p.observacao;
    ["fechadas", "abertas"].forEach(function (k) {
      var v = parseInt(f.querySelector('[data-p="' + k + '"]').value, 10);
      if (v === (k === "fechadas" ? 7 : 3) || isNaN(v)) delete p[k]; else p[k] = v;
    });
    p.assuntos = Array.prototype.map.call(f.querySelectorAll("[data-assunto]:checked"), function (c) { return c.getAttribute("data-assunto"); });
    var nf = 0, na = 0;
    p.assuntos.forEach(function (id) { var a = assuntoDe(id); if (a) { nf += a.nf; na += a.na; } });
    var pf = p.fechadas != null ? p.fechadas : 7, pa = p.abertas != null ? p.abertas : 3;
    var c = $("#prova-contagem");
    c.innerHTML = "Os bancos escolhidos têm " + nf + " fechadas e " + na + " abertas." + (nf < pf || na < pa ? ' <b style="color:var(--bad)">Faltam questões para o simulado.</b>' : "");
  }
  function renderProva() {
    var pr = S.provas.find(function (x) { return x.id === S.aberto.id; }), d = S.docs[pr.path], s = serieDe(pr.serie);
    $("#principal").innerHTML = '<div class="doc-head"><div><p class="kicker" style="color:' + esc(s.cor) + '">' + esc(s.nome) + " · prova</p><h1>📝 " + esc(d.dados.titulo || pr.slug) + "</h1></div>" +
      '<div class="acoes"><a class="btn btn-ghost btn-sm" href="/' + esc(pr.id) + '" target="_blank" rel="noopener">Ver no site ↗</a><button class="btn btn-perigo btn-sm" id="apagar-prova">Apagar prova</button></div></div>' +
      formProva(d.dados);
    lerFormProva(JSON.parse(JSON.stringify(d.dados)));
  }
  $("#principal").addEventListener("input", function (ev) {
    if (!ev.target.closest("#form-prova") || !S.aberto) return;
    if (S.aberto.tipo === "prova") {
      var pr = S.provas.find(function (x) { return x.id === S.aberto.id; });
      lerFormProva(S.docs[pr.path].dados);
      S.docs[pr.path].dados = ordenarProva(S.docs[pr.path].dados);
      pr.titulo = S.docs[pr.path].dados.titulo;
      atualizarBarra();
    } else if (S.aberto.tipo === "nova-prova") lerFormProva(S.novaProva);
  });
  $("#principal").addEventListener("change", function (ev) {
    if (ev.target.matches("#form-prova [data-assunto]")) ev.target.dispatchEvent(new Event("input", { bubbles: true }));
    if (ev.target.matches("#np-serie")) { $("#np-slug").value = slugProva(); }
  });
  $("#principal").addEventListener("click", function (ev) {
    if (!ev.target.closest("#apagar-prova")) return;
    var pr = S.provas.find(function (x) { return x.id === S.aberto.id; });
    if (!confirm("Apagar a prova \"" + pr.titulo + "\"? Os assuntos e questões continuam no site.")) return;
    descartarDoc(pr.path); S.docs[pr.path].apagar = true;
    salvar([pr.path], "Apaga a prova " + pr.id, function () {
      S.provas = S.provas.filter(function (x) { return x !== pr; });
      S.aberto = null; history.replaceState(null, "", "#"); renderLateral(); renderBoasVindas();
    });
  });

  function slugProva() {
    var hoje = new Date(), bim = Math.min(4, Math.floor(hoje.getMonth() / 3) + 1);
    var base = "prova-" + bim + "bim-" + hoje.getFullYear(), serie = $("#np-serie") ? $("#np-serie").value : "";
    var s = base, n = 2;
    while (S.arquivos["conteudo/provas/" + serie + "/" + s + ".json"]) s = base + "-" + n++;
    return s;
  }
  function renderNovaProva() {
    S.novaProva = { titulo: "", data: null, assuntos: [] };
    $("#principal").innerHTML = '<div class="doc-head"><div><p class="kicker">Nova</p><h1>📝 Nova prova</h1></div></div>' +
      '<div class="painel pilha" style="margin-bottom:12px"><div class="grade-2"><label>Série<select id="np-serie">' + S.series.map(function (s) { return '<option value="' + esc(s.id) + '">' + esc(s.nome) + "</option>"; }).join("") + "</select></label>" +
      '<label>Nome do arquivo <small>(vira o endereço no site)</small><input type="text" id="np-slug" class="mono"></label></div></div>' +
      formProva(S.novaProva) +
      '<p style="margin-top:14px"><button class="btn btn-primary" id="criar-prova">Criar e publicar</button></p>';
    $("#np-slug").value = slugProva();
    lerFormProva(S.novaProva);
    $("#criar-prova").addEventListener("click", function () {
      lerFormProva(S.novaProva);
      var serie = $("#np-serie").value, slug = slugify($("#np-slug").value);
      var path = "conteudo/provas/" + serie + "/" + slug + ".json";
      if (!S.novaProva.titulo) return toast("Dê um título à prova.", true);
      if (!S.novaProva.assuntos.length) return toast("Escolha pelo menos um assunto.", true);
      if (!slug || S.arquivos[path]) return toast("Já existe uma prova com esse nome de arquivo.", true);
      if (S.arquivos["conteudo/assuntos/" + serie + "/" + slug + "/assunto.md"]) return toast("Já existe um assunto com esse nome. Escolha outro nome de arquivo.", true);
      var dados = ordenarProva(S.novaProva);
      S.docs[path] = { sha: null, dados: dados, base: "" };
      salvar([path], "Cria a prova " + serie + "/" + slug, function () {
        var pr = { serie: serie, slug: slug, path: path, id: serie + "/" + slug, titulo: dados.titulo, data: dados.data };
        S.provas.push(pr);
        S.aberto = { tipo: "prova", id: pr.id }; history.replaceState(null, "", "#prova:" + pr.id);
        renderLateral(); render();
      });
    });
  }
  function ordenarProva(p) {
    var o = { titulo: p.titulo, data: p.data || null };
    if (p.observacao) o.observacao = p.observacao;
    if (p.fechadas != null) o.fechadas = p.fechadas;
    if (p.abertas != null) o.abertas = p.abertas;
    o.assuntos = p.assuntos;
    Object.keys(p).forEach(function (k) { if (!(k in o) && ["observacao", "fechadas", "abertas"].indexOf(k) < 0) o[k] = p[k]; });
    return o;
  }

  /* ---------------- Novo assunto ---------------- */
  function renderNovoAssunto() {
    $("#principal").innerHTML = '<div class="doc-head"><div><p class="kicker">Novo</p><h1>📘 Novo assunto</h1></div></div>' +
      '<div class="painel pilha">' +
      '<div class="grade-2"><label>Série<select id="na-serie">' + S.series.map(function (s) { return '<option value="' + esc(s.id) + '">' + esc(s.nome) + "</option>"; }).join("") + "</select></label>" +
      '<label>Ícone (emoji)<input type="text" id="na-icone" value="📘" maxlength="4"></label></div>' +
      '<label>Título<input type="text" id="na-titulo" placeholder="Ex.: Algoritmos e sequências"></label>' +
      '<label>Nome da pasta <small>(vira o endereço no site)</small><input type="text" id="na-slug" class="mono"></label>' +
      '<label>Resumo <small>(frase curta do cartão)</small><input type="text" id="na-resumo"></label>' +
      '<label class="check"><input type="checkbox" id="na-rascunho" checked> Esconder do site enquanto escrevo (rascunho)</label>' +
      '<p class="dica" style="margin:0">Cria a pasta com a explicação, um banco de questões vazio e nenhuma atividade. Depois você escreve a explicação e pode gerar as questões com a IA.</p>' +
      '<p style="margin:0"><button class="btn btn-primary" id="criar-assunto">Criar assunto</button></p></div>';
    var titulo = $("#na-titulo"), slug = $("#na-slug"), mexeu = false;
    titulo.addEventListener("input", function () { if (!mexeu) slug.value = slugify(titulo.value); });
    slug.addEventListener("input", function () { mexeu = true; });
    $("#criar-assunto").addEventListener("click", function () {
      var serie = $("#na-serie").value, sl = slugify(slug.value), t = titulo.value.trim();
      if (!t) return toast("Dê um título ao assunto.", true);
      if (!sl) return toast("Dê um nome à pasta.", true);
      var base = "conteudo/assuntos/" + serie + "/" + sl + "/";
      if (S.arquivos[base + "assunto.md"]) return toast("Já existe um assunto com essa pasta nessa série.", true);
      if (S.arquivos["conteudo/provas/" + serie + "/" + sl + ".json"]) return toast("Já existe uma prova com esse nome nessa série.", true);
      var ordem = S.assuntos.filter(function (a) { return a.serie === serie; }).reduce(function (m, a) { return Math.max(m, a.ordem < 99 ? a.ordem : 0); }, 0) + 1;
      var hoje = new Date().toISOString().slice(0, 10);
      var mdTxt = "---\ntitulo: " + t + "\nresumo: " + $("#na-resumo").value.trim() + "\nicone: " + ($("#na-icone").value.trim() || "📘") + "\nordem: " + ordem +
        "\norigem: criado pelo painel\nrevisado: " + hoje + ($("#na-rascunho").checked ? "\nrascunho: sim" : "") +
        "\n---\n\n## " + t + "\n\nEscreva aqui a explicação.\n";
      S.docs[base + "assunto.md"] = { sha: null, valor: mdTxt, base: "" };
      S.docs[base + "banco.json"] = { sha: null, dados: [], base: "" };
      S.docs[base + "atividades.json"] = { sha: null, valor: "[]\n", base: "" };
      salvar([base + "assunto.md", base + "banco.json", base + "atividades.json"], "Cria o assunto " + serie + "/" + sl, function () {
        var a = { id: serie + "/" + sl, serie: serie, slug: sl, titulo: t, nf: 0, na: 0 };
        S.assuntos.push(a); atualizarMeta(a);
        S.aberto = null;
        abrir({ tipo: "assunto", id: a.id }, true);
        S.aba = "explicacao";
      });
    });
  }

  /* ---------------- Analisar vários assuntos ---------------- */
  // Roda uma análise em todos os assuntos do filtro. "tamanho" é feita aqui mesmo, sem IA (grátis);
  // as outras chamam o ChatGPT, um assunto por vez. Nada é salvo até clicar em "Salvar e publicar".
  var EQUILIBRAR = "Equilibre o tamanho das alternativas: a certa não pode ser a mais longa nem a mais detalhada, " +
    "senão o aluno acerta pelo tamanho. Encurte a certa e/ou complete as erradas para as 4 ficarem parecidas, " +
    "sem mudar o que a questão cobra. A certa continua sendo a primeira.";
  var ANALISES = {
    tamanho: { nome: "📏 Certa maior que as erradas", desc: "Sem IA, grátis e na hora. Lista as fechadas em que a alternativa certa é a mais longa e bem maior que as outras.", ia: false },
    equilibrar: { nome: "✨ IA: equilibrar o tamanho", desc: "O ChatGPT procura alternativas certas compridas demais e sugere versões equilibradas.", ia: true, instrucao: EQUILIBRAR },
    revisar: { nome: "🔍 IA: revisão completa", desc: "Gabarito errado, questão ambígua, conta errada, linguagem difícil e alternativas desequilibradas.", ia: true, instrucao: "" },
  };

  function escopoAssuntos(escopo) {
    var m = /^(serie|prova):(.+)$/.exec(escopo || "");
    var lista = S.assuntos.slice();
    if (m && m[1] === "serie") lista = lista.filter(function (a) { return a.serie === m[2]; });
    if (m && m[1] === "prova") {
      var pr = S.provas.find(function (p) { return p.id === m[2]; }), d = pr && S.docs[pr.path];
      var ids = d && d.dados ? (d.dados.assuntos || []).map(function (x) { return x.id || x; }) : [];
      lista = lista.filter(function (a) { return ids.indexOf(a.id) >= 0; });
    }
    return lista.sort(function (a, b) { return a.serie.localeCompare(b.serie) || a.ordem - b.ordem; });
  }
  function bancoDe(id) { var d = S.docs["conteudo/assuntos/" + id + "/banco.json"]; return d && Array.isArray(d.dados) ? d.dados : []; }

  // Certa é a mais longa e pelo menos 1,4× a média das erradas (respostas curtas, como "10" ou "float", não contam)
  function medirTamanho(q) {
    if (q.tipo === "aberta" || !Array.isArray(q.opcoes) || q.opcoes.length < 2) return null;
    var t = q.opcoes.map(function (o) { return txt(o).length; }), c = t[0], erradas = t.slice(1);
    var media = erradas.reduce(function (x, y) { return x + y; }, 0) / erradas.length;
    if (c < 15 || c <= Math.max.apply(null, erradas) || c < media * 1.4) return null;
    return { certa: c, media: Math.round(media), razao: c / media };
  }

  function renderLote() {
    var L = S.lote || (S.lote = { escopo: "todas", analise: "tamanho", instrucao: "", itens: null });
    var assuntos = escopoAssuntos(L.escopo), A = ANALISES[L.analise];
    var opcoesEscopo = '<option value="todas">Todos os assuntos (' + S.assuntos.length + ")</option>" +
      '<optgroup label="Série">' + S.series.filter(function (s) { return S.assuntos.some(function (a) { return a.serie === s.id; }); }).map(function (s) {
        return '<option value="serie:' + esc(s.id) + '">' + esc(s.nome) + "</option>";
      }).join("") + "</optgroup>" +
      '<optgroup label="Assuntos de uma prova">' + S.provas.map(function (p) {
        return '<option value="prova:' + esc(p.id) + '">' + esc(serieDe(p.serie).nome) + " · " + esc(p.titulo) + "</option>";
      }).join("") + "</optgroup>";
    var h = '<div class="doc-head"><div><p class="kicker">Ferramenta</p><h1>🔍 Analisar vários assuntos</h1></div></div>' +
      '<div class="painel pilha">' +
      '<div class="grade-2"><label>Quais assuntos<select id="lote-escopo">' + opcoesEscopo + "</select></label>" +
      '<div><label>Análise</label><div class="analises">' + Object.keys(ANALISES).map(function (k) {
        var x = ANALISES[k], off = x.ia && !S.ia;
        return '<label class="analise' + (L.analise === k ? " on" : "") + (off ? " off" : "") + '"><input type="radio" name="lote-analise" value="' + k + '"' + (L.analise === k ? " checked" : "") + (off ? " disabled" : "") + "> <span><b>" + x.nome + "</b><small>" + esc(x.desc) + (off ? " (configure OPENAI_API_KEY)" : "") + "</small></span></label>";
      }).join("") + "</div></div></div>" +
      (A.ia ? '<label>Pedido extra para a IA (opcional)<input type="text" id="lote-instrucao" value="' + esc(L.instrucao) + '" placeholder="Ex.: confira também se a linguagem serve para a série"></label>' : "") +
      '<div class="ia-linha"><button class="btn ' + (A.ia ? "btn-ia" : "btn-primary") + '" id="lote-rodar"' + (L.rodando ? " disabled" : "") + ">" +
      (L.rodando ? "Analisando… " + esc(L.progresso || "") : "Analisar " + assuntos.length + " assunto(s)") + "</button>" +
      (L.rodando ? '<button class="btn btn-ghost" id="lote-parar">Parar</button>' : "") +
      '<span class="dica">' + (A.ia ? "Uma chamada ao ChatGPT por assunto (" + assuntos.length + " no total)." : "Não usa IA.") + "</span></div></div>";
    h += renderLoteResultado();
    $("#principal").innerHTML = h;
    $("#lote-escopo").value = L.escopo;
  }

  function renderLoteResultado() {
    var L = S.lote;
    if (!L.itens) return "";
    var abertos = L.itens.filter(function (it) { return it.estado === "aberto"; });
    var aplicadas = L.itens.filter(function (it) { return it.estado === "aplicada"; }).length;
    var porAssunto = {};
    L.itens.forEach(function (it) { (porAssunto[it.assunto] = porAssunto[it.assunto] || []).push(it); });
    var h = '<div class="lote-resumo"><b>' + L.itens.length + " questão(ões)</b> em " + Object.keys(porAssunto).length + " assunto(s)" +
      (L.total != null ? " · " + L.total + " fechadas analisadas" : "") + (aplicadas ? " · ✔ " + aplicadas + " corrigida(s), falta salvar" : "") +
      '<span class="espaco"></span>' +
      (L.tipo === "tamanho" && S.ia && abertos.some(function (it) { return !it.questao; }) ? '<button class="btn btn-ia btn-sm" data-lote="ia-todas">✨ Equilibrar todas com IA</button>' : "") +
      (abertos.some(function (it) { return it.questao; }) ? '<button class="btn btn-primary btn-sm" data-lote="aplicar-todas">Aplicar todas as sugestões</button>' : "") + "</div>";
    if (L.erros && L.erros.length) h += '<p class="erro">' + L.erros.map(esc).join("<br>") + "</p>";
    if (!L.itens.length) return h + '<div class="painel vazio">✔ Nada encontrado' + (L.rodando ? " até agora" : "") + ".</div>";
    Object.keys(porAssunto).forEach(function (id) {
      var a = assuntoDe(id); if (!a) return;
      h += '<h3 class="lote-assunto">' + esc(a.icone) + " " + esc(a.titulo) + ' <small>' + esc(serieDe(a.serie).nome) + "</small></h3>";
      porAssunto[id].forEach(function (it) {
        var banco = bancoDe(id), n = banco.indexOf(it.ref) + 1, k = L.itens.indexOf(it);
        if (!n && it.estado !== "aplicada") return;
        if (it.estado === "ignorada") return;
        h += '<div class="sugestao' + (it.estado === "aplicada" ? " feita" : "") + '">' +
          '<div class="problema">Questão ' + (n || "?") + ": " + esc(it.problema) + (it.estado === "aplicada" ? ' <span class="q-tag mod">corrigida</span>' : "") + "</div>" + avisosHtml(it.avisos);
        if (it.estado !== "aplicada") {
          h += it.questao
            ? '<div class="comparar"><div class="antes"><h4>Antes</h4>' + previaQuestao(it.ref, true) + '</div><div class="depois"><h4>Sugestão</h4>' + previaQuestao(it.questao, true) + "</div></div>"
            : previaQuestao(it.ref, true);
          h += '<div class="sug-acoes"><button class="btn btn-ghost btn-sm" data-lote="abrir" data-k="' + k + '">Abrir no assunto</button>' +
            '<button class="btn btn-ghost btn-sm" data-lote="ignorar" data-k="' + k + '">Ignorar</button>' +
            (!it.questao && S.ia ? '<button class="btn btn-ia btn-sm' + (it.carregando ? " carregando" : "") + '" data-lote="ia-uma" data-k="' + k + '"' + (it.carregando ? " disabled" : "") + ">" + (it.carregando ? "Pensando " : "✨ Equilibrar com IA") + "</button>" : "") +
            (it.questao ? '<button class="btn btn-primary btn-sm" data-lote="aplicar" data-k="' + k + '">Aplicar</button>' : "") + "</div>";
        }
        h += "</div>";
      });
    });
    return h;
  }

  function rodarLote() {
    var L = S.lote, A = ANALISES[L.analise], assuntos = escopoAssuntos(L.escopo);
    L.itens = []; L.erros = []; L.tipo = L.analise; L.total = null; L.parar = false;
    if (!A.ia) {
      var total = 0;
      assuntos.forEach(function (a) {
        bancoDe(a.id).forEach(function (q) {
          if (q.tipo !== "aberta" && q.opcoes) total++;
          var m = medirTamanho(q);
          if (m) L.itens.push({ assunto: a.id, ref: q, estado: "aberto", problema: "certa com " + m.certa + " letras; erradas com " + m.media + " em média (" + m.razao.toFixed(1).replace(".", ",") + "×)" });
        });
      });
      L.total = total;
      return renderLote();
    }
    L.rodando = true;
    var instrucao = [A.instrucao, L.instrucao].filter(Boolean).join(" ");
    var i = 0;
    (function proximo() {
      if (L.parar || i >= assuntos.length) { L.rodando = false; L.progresso = ""; if (S.aberto && S.aberto.tipo === "lote") renderLote(); return; }
      var a = assuntos[i++], banco = bancoDe(a.id);
      L.progresso = i + "/" + assuntos.length;
      if (S.aberto && S.aberto.tipo === "lote") renderLote();
      if (!banco.length) return proximo();
      api("POST", "/api/ia", { modo: "revisar", assunto: a.id, banco: banco, instrucao: instrucao })
        .then(function (r) {
          r.achados.forEach(function (x) {
            if (banco[x.indice]) L.itens.push({ assunto: a.id, ref: banco[x.indice], estado: "aberto", problema: x.problema, questao: x.questao, avisos: x.avisos });
          });
        })
        .catch(function (e) { L.erros.push(a.titulo + ": " + e.message); if (e.status === 401) L.parar = true; })
        .then(proximo);
    })();
    renderLote();
  }

  function equilibrarItem(it) {
    var banco = bancoDe(it.assunto), i = banco.indexOf(it.ref);
    if (i < 0) return Promise.resolve();
    it.carregando = true;
    return api("POST", "/api/ia", { modo: "editar", assunto: it.assunto, banco: banco, indice: i, instrucao: EQUILIBRAR })
      .then(function (r) { it.questao = r.questao; it.avisos = r.avisos; if (r.resumo) it.problema += " · ✨ " + r.resumo; })
      .catch(function (e) { toast(e.message, true); })
      .then(function () { it.carregando = false; });
  }
  function aplicarItem(it) {
    if (!it.questao || it.estado !== "aberto") return;
    var nova = trocarQuestaoEm(bancoDe(it.assunto), it.ref, it.questao);
    if (nova) { it.ref = nova; it.estado = "aplicada"; }
  }

  $("#principal").addEventListener("change", function (ev) {
    if (!S.aberto || S.aberto.tipo !== "lote") return;
    if (ev.target.id === "lote-escopo") { S.lote.escopo = ev.target.value; renderLote(); }
    if (ev.target.name === "lote-analise") { S.lote.analise = ev.target.value; renderLote(); }
  });
  $("#principal").addEventListener("input", function (ev) {
    if (ev.target.id === "lote-instrucao") S.lote.instrucao = ev.target.value;
  });
  $("#principal").addEventListener("click", function (ev) {
    if (!S.aberto || S.aberto.tipo !== "lote") return;
    var L = S.lote;
    if (ev.target.closest("#lote-rodar")) return rodarLote();
    if (ev.target.closest("#lote-parar")) { L.parar = true; return; }
    var b = ev.target.closest("[data-lote]");
    if (!b) return;
    var acao = b.getAttribute("data-lote"), it = L.itens[+b.getAttribute("data-k")];
    if (acao === "abrir") {
      var alvo = it.ref;
      abrir({ tipo: "assunto", id: it.assunto });
      if (S.aberto && S.aberto.tipo === "assunto") S.expandidas.add(alvo);
      return;
    }
    if (acao === "ignorar") it.estado = "ignorada";
    if (acao === "aplicar") aplicarItem(it);
    if (acao === "aplicar-todas") L.itens.forEach(aplicarItem);
    if (acao === "ia-uma") { equilibrarItem(it).then(renderLote); }
    if (acao === "ia-todas") {
      var fila = L.itens.filter(function (x) { return x.estado === "aberto" && !x.questao; });
      L.rodando = true; L.parar = false;
      (function proximo(j) {
        if (L.parar || j >= fila.length) { L.rodando = false; L.progresso = ""; return renderLote(); }
        L.progresso = (j + 1) + "/" + fila.length; renderLote();
        equilibrarItem(fila[j]).then(function () { proximo(j + 1); });
      })(0);
    }
    renderLote(); atualizarBarra(); renderLateralLote();
  });
  function renderLateralLote() { S.assuntos.forEach(atualizarMeta); renderLateral(); }

  /* ---------------- Séries ---------------- */
  function renderSeries() {
    var p = "conteudo/series.json", d = S.docs[p];
    if (d.valor === undefined) { d.valor = serializar(p, d.dados); d.base = d.valor; delete d.dados; }
    $("#principal").innerHTML = '<div class="doc-head"><div><p class="kicker">Configuração</p><h1>⚙️ Séries</h1></div></div>' +
      '<div class="painel pilha"><p class="dica" style="margin:0">Nome, sigla curta do menu, etapa e cor de cada série. O <code>id</code> é o nome da pasta: não mude o de uma série que já tem conteúdo.</p>' +
      '<textarea class="mono grande" data-texto="' + p + '" spellcheck="false"></textarea><p class="erro" id="json-erro"></p></div>';
    $("textarea[data-texto]").value = d.valor;
  }

  /* ---------------- Turmas e alunos ----------------
     Os dados ficam no banco (api/turmas.js), não nos arquivos: nada aqui passa pelo "Salvar e publicar".
     O PIN só aparece na hora em que é criado: depois, só dá para gerar outro. */
  var linhasNomes = function (t) { return String(t || "").split(/\r?\n/).map(function (x) { return x.trim(); }).filter(Boolean); };
  var dataCurta = function (d) { return d ? new Date(d).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—"; };

  function avisoSemBanco() {
    return '<div class="painel pilha"><p style="margin:0"><b>O login de alunos não está ligado.</b> Falta o banco de dados.</p>' +
      '<p class="dica" style="margin:0">' + (S.modo === "github" ? "Confira na Vercel se o banco Neon está conectado ao projeto (variável REVISACOMP_DATABASE_URL)." :
      "No modo local, coloque REVISACOMP_DATABASE_URL no arquivo .env.local para testar. No site publicado, ele já vem da Vercel.") + "</p></div>";
  }

  function renderTurmas() {
    var el = $("#principal");
    el.innerHTML = '<p class="vazio carregando">Carregando turmas </p>';
    api("GET", "/api/turmas").then(function (r) {
      var h = '<div class="doc-head"><div><p class="kicker">Alunos</p><h1>👥 Turmas e alunos</h1></div></div>';
      if (!r.ativo) { el.innerHTML = h + avisoSemBanco(); return; }
      h += '<div class="painel pilha">';
      if (!r.turmas.length) h += '<p style="margin:0">Nenhuma turma ainda. Crie a primeira abaixo.</p>';
      else {
        h += '<table class="tab-turmas"><thead><tr><th>Turma</th><th>Série</th><th>Alunos</th><th></th></tr></thead><tbody>' +
          r.turmas.map(function (t) {
            return "<tr><td><b>" + esc(t.id) + "</b></td><td>" + esc(serieDe(t.serie).nome) + "</td><td>" + t.alunos + '</td><td><button class="btn btn-ghost btn-sm" data-abrir-turma="' + esc(t.id) + '">Abrir</button></td></tr>';
          }).join("") + "</tbody></table>";
      }
      h += "</div>";
      var series = S.series.map(function (x) { return '<option value="' + esc(x.id) + '">' + esc(x.nome) + "</option>"; }).join("");
      h += '<h2 class="sub">Nova turma</h2><div class="painel pilha">' +
        '<div class="grade-2"><label>Código da turma<input type="text" id="nt-id" maxlength="6" placeholder="Ex.: 6A" autocomplete="off"></label>' +
        '<label>Série<select id="nt-serie">' + series + "</select></label></div>" +
        '<label>Nomes dos alunos, um por linha<textarea id="nt-nomes" rows="8" placeholder="Ana\nBruno\nCarla S.\nCarla M."></textarea></label>' +
        '<p class="dica" style="margin:0">Use só o <b>primeiro nome</b> (e a inicial, se dois tiverem o mesmo). Cada aluno ganha um código, como <b>6A-01</b>, e um PIN de 4 números.</p>' +
        '<div><button class="btn btn-primary" id="nt-criar">Criar turma e gerar PINs</button></div><p class="erro" id="nt-erro"></p></div>';
      el.innerHTML = h;
      var serieTurma = function () { var m = /^(\d)/.exec($("#nt-id").value.trim()); if (m && S.series.some(function (x) { return x.id === m[1] + "ano"; })) $("#nt-serie").value = m[1] + "ano"; };
      $("#nt-id").addEventListener("input", serieTurma);
      $("#nt-criar").addEventListener("click", function () {
        var b = this, id = $("#nt-id").value.trim().toUpperCase();
        $("#nt-erro").textContent = "";
        b.disabled = true;
        api("POST", "/api/turmas", { acao: "criar", id: id, serie: $("#nt-serie").value, nomes: linhasNomes($("#nt-nomes").value) })
          .then(function (res) { mostrarCartoes(res.alunos, "Turma " + id + " criada"); })
          .catch(function (e) { $("#nt-erro").textContent = e.message; b.disabled = false; });
      });
    }).catch(function (e) { if (e.status !== 401) el.innerHTML = '<div class="painel"><p class="erro">' + esc(e.message) + "</p></div>"; });
  }

  // Mostra códigos e PINs recém-criados, com cartões para imprimir e recortar
  function mostrarCartoes(alunos, titulo, voltar) {
    var turma = alunos.length ? alunos[0].codigo.split("-")[0] : "";
    $("#principal").innerHTML = '<div class="doc-head"><div><p class="kicker">Alunos</p><h1>🔑 ' + esc(titulo) + "</h1></div>" +
      '<div class="acoes"><button class="btn btn-ghost" id="cart-imprimir">🖨️ Imprimir cartões</button><button class="btn btn-primary" id="cart-ok">Já anotei</button></div></div>' +
      '<div class="painel pilha"><p class="aviso-pin">⚠️ <b>Anote ou imprima agora.</b> O PIN não aparece de novo: depois, só dá para gerar outro.</p>' +
      '<div class="cartoes">' + alunos.map(function (a) {
        return '<div class="cartao"><span class="c-site">revisacomp.vercel.app</span><b class="c-nome">' + esc(a.nome) + '</b>' +
          '<span>Código: <b class="c-cod">' + esc(a.codigo) + '</b></span><span>PIN: <b class="c-cod">' + esc(a.pin) + "</b></span></div>";
      }).join("") + "</div></div>";
    $("#cart-imprimir").addEventListener("click", function () { window.print(); });
    $("#cart-ok").addEventListener("click", function () {
      if (!confirm("Depois de sair desta tela, os PINs não aparecem mais. Já anotou ou imprimiu?")) return;
      if (voltar) voltar(); else abrir({ tipo: "turma", id: turma }, true);
    });
  }

  function renderTurma(id) {
    var el = $("#principal");
    el.innerHTML = '<p class="vazio carregando">Carregando turma </p>';
    api("GET", "/api/turmas?id=" + encodeURIComponent(id)).then(function (t) {
      var assuntos = S.assuntos.filter(function (a) { return a.serie === t.serie && !a.rascunho; }).sort(function (a, b) { return a.ordem - b.ordem; });
      var provas = S.provas.filter(function (p) { return p.serie === t.serie; });
      var pct = function (prog, assunto) {
        var n = 0, soma = 0;
        Object.keys(prog).forEach(function (k) { if (prog[k].assunto === assunto && k.indexOf("#simulado") < 0) { n++; soma += prog[k].score / prog[k].total; } });
        return n ? '<span class="pct" title="' + n + ' atividade(s)">' + Math.round((soma / n) * 100) + "%<small> · " + n + "</small></span>" : '<span class="pct nada">—</span>';
      };
      var simulado = function (prog) {
        var melhor = null;
        provas.forEach(function (p) { var x = prog[p.id + "#simulado"]; if (x && (!melhor || x.score / x.total > melhor.score / melhor.total)) melhor = x; });
        return melhor ? "<b>" + (Math.round(melhor.score * 10) / 10) + "</b>/" + melhor.total : '<span class="pct nada">—</span>';
      };
      var h = '<div class="doc-head"><div><p class="kicker"><a href="#turmas:" data-abrir-turmas>Turmas</a> · ' + esc(serieDe(t.serie).nome) + "</p><h1>👥 Turma " + esc(t.id) + "</h1></div>" +
        '<div class="acoes"><button class="btn btn-ghost btn-sm" id="tu-atualizar">↻ Atualizar</button></div></div>';
      if (!t.alunos.length) h += '<div class="painel"><p style="margin:0">Nenhum aluno nesta turma.</p></div>';
      else {
        h += '<div class="painel rolagem"><table class="tab-turmas tab-alunos"><thead><tr><th>Código</th><th>Aluno</th>' +
          assuntos.map(function (a) { return '<th title="' + esc(a.titulo) + '">' + esc(a.icone || "📘") + " " + esc(a.titulo) + "</th>"; }).join("") +
          "<th>Simulado</th><th>Último acesso</th><th>PIN / remover</th></tr></thead><tbody>" +
          t.alunos.map(function (a) {
            return "<tr><td><code>" + esc(a.codigo) + "</code></td><td><b>" + esc(a.nome) + "</b></td>" +
              assuntos.map(function (x) { return "<td>" + pct(a.progresso, x.id) + "</td>"; }).join("") +
              "<td>" + simulado(a.progresso) + "</td><td>" + dataCurta(a.ultimo_acesso) + "</td>" +
              '<td class="nowrap"><button class="btn btn-ghost btn-sm" data-novo-pin="' + esc(a.codigo) + '" data-nome="' + esc(a.nome) + '">Novo</button> ' +
              '<button class="btn btn-perigo btn-sm" data-remover="' + esc(a.codigo) + '" data-nome="' + esc(a.nome) + '" title="Remover aluno">✕</button></td></tr>';
          }).join("") + "</tbody></table>" +
          '<p class="dica">Cada assunto mostra a média de acertos nas atividades e, em cinza, quantas foram feitas. O simulado mostra a melhor nota.</p></div>';
      }
      h += '<h2 class="sub">Acrescentar alunos</h2><div class="painel pilha"><label>Nomes, um por linha<textarea id="tu-nomes" rows="4"></textarea></label>' +
        '<div><button class="btn btn-primary" id="tu-add">Acrescentar e gerar PINs</button></div><p class="erro" id="tu-erro"></p></div>' +
        '<h2 class="sub">Apagar a turma</h2><div class="painel pilha"><p class="dica" style="margin:0">Apaga a turma, todos os alunos e o progresso deles. Não dá para desfazer.</p>' +
        '<div><button class="btn btn-perigo" id="tu-apagar">Apagar turma ' + esc(t.id) + "</button></div></div>";
      el.innerHTML = h;
      $("#tu-atualizar").addEventListener("click", function () { renderTurma(id); });
      $("#tu-add").addEventListener("click", function () {
        var b = this; b.disabled = true; $("#tu-erro").textContent = "";
        api("POST", "/api/turmas", { acao: "adicionar", id: t.id, nomes: linhasNomes($("#tu-nomes").value) })
          .then(function (res) { mostrarCartoes(res.alunos, "Alunos novos na " + t.id); })
          .catch(function (e) { $("#tu-erro").textContent = e.message; b.disabled = false; });
      });
      $("#tu-apagar").addEventListener("click", function () {
        var conf = prompt("Isso apaga a turma " + t.id + ", os alunos e todo o progresso. Para confirmar, digite " + t.id + ":");
        if (conf === null) return;
        if (conf.trim().toUpperCase() !== t.id) { toast("Código diferente. Nada foi apagado.", true); return; }
        api("DELETE", "/api/turmas", { id: t.id }).then(function () { toast("Turma " + t.id + " apagada."); abrir({ tipo: "turmas", id: "" }, true); }).catch(falha);
      });
    }).catch(function (e) { if (e.status !== 401) el.innerHTML = '<div class="painel"><p class="erro">' + esc(e.message) + "</p></div>"; });
  }

  $("#principal").addEventListener("click", function (ev) {
    var b = ev.target.closest("[data-abrir-turma],[data-abrir-turmas],[data-novo-pin],[data-remover]");
    if (!b) return;
    if (b.hasAttribute("data-abrir-turmas")) { ev.preventDefault(); abrir({ tipo: "turmas", id: "" }); return; }
    if (b.hasAttribute("data-abrir-turma")) { abrir({ tipo: "turma", id: b.getAttribute("data-abrir-turma") }); return; }
    var id = S.aberto && S.aberto.id;
    if (b.hasAttribute("data-novo-pin")) {
      var cod = b.getAttribute("data-novo-pin");
      if (!confirm("Gerar um PIN novo para " + b.getAttribute("data-nome") + " (" + cod + ")? O PIN antigo para de funcionar.")) return;
      api("POST", "/api/turmas", { acao: "novo-pin", codigo: cod })
        .then(function (r) { mostrarCartoes([r.aluno], "PIN novo de " + r.aluno.nome, function () { abrir({ tipo: "turma", id: id }, true); }); }).catch(falha);
    }
    if (b.hasAttribute("data-remover")) {
      if (!confirm("Remover " + b.getAttribute("data-nome") + " (" + b.getAttribute("data-remover") + ") e todo o progresso? Não dá para desfazer.")) return;
      api("DELETE", "/api/turmas", { codigo: b.getAttribute("data-remover") }).then(function () { toast("Aluno removido."); renderTurma(id); }).catch(falha);
    }
  });

  /* ---------------- Começo ---------------- */
  api("GET", "/api/login").then(function (r) {
    if (r.logado) iniciar(); else mostrarLogin();
  }).catch(function (e) {
    document.body.innerHTML = '<p class="erro" style="padding:30px">Não consegui falar com o servidor: ' + esc(e.message) + "</p>";
  });
})();
