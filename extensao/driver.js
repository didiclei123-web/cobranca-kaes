/*
 * Quem clica e lê as telas do ClickUp e do Asaas, dentro do Edge, numa aba de trabalho.
 * - Leitura e cliques: scripts injetados na aba (chrome.scripting).
 * - Digitação da data no ClickUp: teclado "de verdade" via chrome.debugger
 *   (o Edge mostra uma faixa "começou a depurar este navegador" enquanto digita).
 */
(function (raiz) {
  "use strict";
  const R = raiz.Regras;
  const esperarMs = (ms) => new Promise((r) => setTimeout(r, ms));

  // ------------------------------------------------------------ funções que rodam DENTRO da página
  // (cada uma precisa ser independente: nada de variáveis de fora)

  function pgTarefasVisiveis() {
    // linha = primeiro "pai" do link que também contém outra célula de campo
    const linhaDe = (a) => {
      let el = a.parentElement;
      while (el && el !== document.body) {
        if (el.querySelector('[data-field]:not([data-field="name"])')) return el;
        el = el.parentElement;
      }
      return null;
    };
    return [...document.querySelectorAll('a[data-test="task-row-main__link"]')].map((a) => {
      const cel = a.closest("cu-task-name-cell");
      const m = cel ? cel.innerText.match(/Status atual:\s*([^\n]+)/) : null;
      const linha = linhaDe(a);
      const dc = linha && linha.querySelector('cu-date-cell[data-field="dueDate"], [data-field="dueDate"]');
      let venc = null;
      if (dc) {
        const b = dc.querySelector("button[aria-label]");
        venc = b ? b.getAttribute("aria-label") : dc.innerText.trim();
      }
      return { nome: a.innerText.split("\n")[0].trim(), url: a.href, status: m ? m[1].trim().toLowerCase() : "",
               venc_texto: venc };
    });
  }

  function pgRolarTopo() {
    const links = document.querySelectorAll('a[data-test="task-row-main__link"]');
    let el = links[0];
    while (el && el !== document.body) {
      if (el.scrollHeight > el.clientHeight + 20 && /(auto|scroll)/.test(getComputedStyle(el).overflowY)) { el.scrollTop = 0; return true; }
      el = el.parentElement;
    }
    window.scrollTo(0, 0);
    return true;
  }

  /** Rola a tabela para o lado até a coluna 'nome' aparecer e devolve o data-field dela. */
  function pgPrepararColuna(nome, passo) {
    const cab = [...document.querySelectorAll("cu-data-table-header-cell")]
      .find((h) => (h.innerText || "").trim().split("\n")[0].trim().toLowerCase() === nome.toLowerCase());
    const horiz = [...document.querySelectorAll("div")].find((e) => e.scrollWidth > e.clientWidth + 100 &&
      /(auto|scroll)/.test(getComputedStyle(e).overflowX));
    if (!cab) {
      // a coluna não está desenhada: anda a tabela para o lado aos poucos (as colunas só aparecem quando visíveis)
      if (!horiz) return { achou: false, rolou: false, fim: true };
      const max = horiz.scrollWidth - horiz.clientWidth;
      horiz.scrollLeft = Math.min(max, (passo || 0) * Math.max(200, Math.floor(horiz.clientWidth * 0.7)));
      return { achou: false, rolou: true, fim: horiz.scrollLeft >= max - 2 };
    }
    cab.scrollIntoView({ block: "nearest", inline: "center" });
    const r = cab.getBoundingClientRect();
    // célula (de qualquer linha) que fica embaixo do título; a mais sobreposta vence
    let cel = null, melhor = 0;
    for (const c of document.querySelectorAll("[data-field]")) {
      if (c.closest("cu-data-table-header-cell") || c.getAttribute("data-field") === "name") continue;
      const x = c.getBoundingClientRect();
      const sobra = Math.min(x.right, r.right) - Math.max(x.left, r.left);
      if (x.width > 0 && x.top >= r.bottom - 2 && sobra > melhor) { melhor = sobra; cel = c; }
    }
    return { achou: true, campo: cel ? cel.getAttribute("data-field") : null };
  }

  function pgValoresColuna(campo) {
    const saida = [];
    for (const c of document.querySelectorAll(`[data-field="${campo}"]`)) {
      if (c.closest("cu-data-table-header-cell")) continue;
      let el = c.parentElement, a = null;
      while (el && el !== document.body && !a) {
        const links = el.querySelectorAll('a[data-test="task-row-main__link"]');
        if (links.length === 1) a = links[0];
        else if (links.length > 1) break;
        el = el.parentElement;
      }
      if (a) {
        const b = c.querySelector("button[aria-label]");
        const rot = b ? b.getAttribute("aria-label") : "";
        const valor = /^data de [^:]+:/i.test(rot) ? rot.replace(/^[^:]*:\s*/, "") : (c.innerText || "").trim();
        saida.push({ url: a.href, valor });
      }
    }
    return saida;
  }

  function pgRolarParaEsquerda() {
    for (const e of document.querySelectorAll("div")) {
      if (e.scrollWidth > e.clientWidth + 100 && /(auto|scroll)/.test(getComputedStyle(e).overflowX)) e.scrollLeft = 0;
    }
    return true;
  }

  function pgRolarLista() {
    const links = document.querySelectorAll('a[data-test="task-row-main__link"]');
    let el = links[links.length - 1];
    while (el && el !== document.body) {
      const st = getComputedStyle(el);
      if (el.scrollHeight > el.clientHeight + 20 && /(auto|scroll)/.test(st.overflowY)) {
        const antes = el.scrollTop;
        el.scrollBy(0, 600);
        return el.scrollTop !== antes;
      }
      el = el.parentElement;
    }
    window.scrollBy(0, 600);
    return false;
  }

  function pgTarefaCarregada() {
    return !!document.querySelector('[data-test="view-task__body"] [data-test="task-hero-section__dates"]');
  }

  function pgCampo(nome) {
    const painel = document.querySelector('[data-test="view-task__body"]');
    if (!painel) return "";
    const el = [...painel.querySelectorAll("[aria-label]")].find((e) =>
      e.getAttribute("aria-label").toLowerCase().includes(("campo personalizado " + nome).toLowerCase()));
    if (!el) return "";
    const rotulo = el.getAttribute("aria-label");
    if (rotulo.toLowerCase().startsWith("definir valor")) return "";
    return rotulo.includes(nome + ".") ? rotulo.split(nome + ".").pop().trim() : "";
  }

  function pgClicarVencimento() {
    const painel = document.querySelector('[data-test="view-task__body"]');
    const b = painel && painel.querySelector('[data-test="task-dates-display-button"]:has(use[href="#cu3-icon-dateDue"])');
    if (!b) return false;
    b.click();
    return true;
  }

  function pgLerCampoData(focar) {
    const i = document.querySelector('input[placeholder="Data de vencimento"]');
    if (!i) return null;
    if (focar) { i.focus(); i.select(); }
    return i.value;
  }

  function pgCamposProntos() {
    const painel = document.querySelector('[data-test="view-task__body"]');
    return !!painel && [...painel.querySelectorAll("[aria-label]")].some((e) =>
      e.getAttribute("aria-label").toLowerCase().includes("campo personalizado"));
  }

  /** Centro (na tela) de um campo da tarefa (ex.: "Status do Pagamento"), já rolado para aparecer. */
  function pgPontoCampo(nome) {
    const painel = document.querySelector('[data-test="view-task__body"]');
    const el = painel && [...painel.querySelectorAll("[aria-label]")].find((e) =>
      e.getAttribute("aria-label").toLowerCase().includes(("campo personalizado " + nome).toLowerCase()));
    if (!el) return null;
    el.scrollIntoView({ block: "center" });
    const r = el.getBoundingClientRect();
    return r.width ? { x: r.left + Math.min(r.width / 2, 40), y: r.top + r.height / 2 } : null;
  }

  function pgPontoOpcao(valor) {
    const o = document.querySelector(`[data-test="custom-fields__select-menu_dropdown-item-${valor}"]`);
    if (!o) return null;
    o.scrollIntoView({ block: "nearest" });
    const r = o.getBoundingClientRect();
    return r.width ? { x: r.left + Math.min(r.width / 2, 40), y: r.top + r.height / 2 } : null;
  }

  function pgClicarCampo(nome) {
    const painel = document.querySelector('[data-test="view-task__body"]');
    const el = painel && [...painel.querySelectorAll("[aria-label]")].find((e) =>
      e.getAttribute("aria-label").toLowerCase().includes(("campo personalizado " + nome).toLowerCase()));
    if (!el) return false;
    el.click();
    return true;
  }

  function pgClicarOpcao(valor) {
    const o = document.querySelector(`[data-test="custom-fields__select-menu_dropdown-item-${valor}"]`);
    if (!o) return false;
    o.click();
    return true;
  }

  function pgLinhasAsaas() {
    function* walk(root) { for (const e of root.querySelectorAll("*")) { yield e; if (e.shadowRoot) yield* walk(e.shadowRoot); } }
    const rows = [...walk(document)].filter((e) => e.tagName === "ATLAS-TABLE-ROW");
    const linhas = rows.map((r, i) => ({
      indice: i,
      cols: [...r.querySelectorAll("atlas-table-col")].map((c) => c.innerText.trim().replace(/\s+/g, " ")),
      icones: [...r.querySelectorAll("atlas-icon")].map((x) => x.getAttribute("name") || ""),
      dicas: [...r.querySelectorAll("atlas-icon[tooltip]")].map((x) => x.getAttribute("tooltip") || "")
        .filter((t) => t && !/visualizar|cliente/i.test(t)),
    })).filter((x) => x.cols.length >= 5 && /\d{2}\/\d{2}\/\d{4}/.test(x.cols.join(" ")));
    const todos = [...walk(document)];
    const vazio = todos.some((e) => e.tagName === "ATLAS-EMPTY-STATE") ||
      /Nenhuma cobrança/i.test(document.body.innerText) ||
      todos.some((e) => e.shadowRoot && /Nenhuma cobrança/i.test(e.shadowRoot.textContent));
    return { linhas, vazio };
  }

  function pgClicarLinhaAsaas(indice) {
    function* walk(root) { for (const e of root.querySelectorAll("*")) { yield e; if (e.shadowRoot) yield* walk(e.shadowRoot); } }
    const rows = [...walk(document)].filter((e) => e.tagName === "ATLAS-TABLE-ROW");
    if (!rows[indice]) return false;
    const cols = [...rows[indice].querySelectorAll("atlas-table-col")];
    (cols.find((c) => /\d{2}\/\d{2}\/\d{4}/.test(c.innerText)) || cols[0]).click();
    return true;
  }

  function pgDetalheAsaas() {
    const t = document.body.innerText;
    const sit = (t.match(/Situação\s*\n+\s*([^\n]+)/) || [])[1] || "";
    const cli = (t.match(/Cliente\s*\n+\s*([^\n]+)/) || [])[1] || "";
    const a = [...document.querySelectorAll("a")].find((x) => /Visualizar fatura/i.test(x.innerText));
    return { situacao: sit.trim(), cliente: cli.trim(), link: a ? a.href : "" };
  }

  function pgPareceLogin() {
    return /login|signin|entrar/i.test(location.pathname) ||
      !!document.querySelector('input[type="password"]');
  }

  function normalizarPagamento(txt) {
    const t = R.semAcento(txt).toUpperCase();
    if (t.startsWith("PAGO")) return "PAGO";
    if (t.startsWith("INADIMPLENTE")) return "INADIMPLENTE";
    if (t.startsWith("CRITICO")) return "CRÍTICO";
    return "";
  }

  function normalizarContrato(txt) {
    const t = R.semAcento(txt).toUpperCase();
    for (const v of ["ATIVO", "RENOVAR", "FINALIZADO"]) if (t.startsWith(v)) return v;
    return "";
  }

  // ------------------------------------------------------------ o driver
  class DriverEdge {
    constructor(cfg, { avisar = () => {}, pedirLogin = async () => {}, cancelado = () => false, abaExistente = null } = {}) {
      this.cfg = cfg;
      this.avisar = avisar;
      this.pedirLogin = pedirLogin;
      this.cancelado = cancelado;
      this.tabId = abaExistente;          // reaproveita a aba de trabalho de antes, se ainda existir
      this.base = (cfg.asaas_base || "https://www.asaas.com").replace(/\/$/, "");
    }

    checar() { if (this.cancelado()) throw new raiz.Motor.Cancelado(); }

    async aba(urlInicial) {
      if (this.tabId !== null) {
        try { await chrome.tabs.get(this.tabId); return this.tabId; } catch (e) { this.tabId = null; }
      }
      const t = await chrome.tabs.create({ url: urlInicial || "about:blank", active: true });
      this.tabId = t.id;
      return this.tabId;
    }

    async urlAtual() {
      try { return (await chrome.tabs.get(this.tabId)).url || ""; } catch (e) { return ""; }
    }

    async ir(url) {
      this.checar();
      const nova = this.tabId === null;
      const id = await this.aba(url);
      for (let tentativa = 0; tentativa < 3; tentativa++) {
        if (!nova || tentativa > 0) await chrome.tabs.update(id, { url, active: true });
        await esperarMs(500);
        let t;
        for (let i = 0; i < 100; i++) {
          t = await chrome.tabs.get(id);
          const chegou = (t.url || t.pendingUrl || "") !== "" && !(t.url || "").startsWith("about:");
          if (t.status === "complete" && chegou) break;
          await esperarMs(300);
        }
        if (t && t.url && !t.url.startsWith("about:")) break;  // carregou; senão tenta de novo
        this.avisar("A aba não carregou, tentando de novo...");
      }
      await esperarMs(800);
    }

    async exec(func, args = []) {
      for (let tentativa = 0; tentativa < 3; tentativa++) {
        try {
          const [r] = await chrome.scripting.executeScript({ target: { tabId: await this.aba() }, func, args });
          return r ? r.result : undefined;
        } catch (e) {
          if (tentativa === 2) throw e;
          await esperarMs(700);
        }
      }
    }

    async esperar(func, args = [], segundos = 30) {
      const fim = Date.now() + segundos * 1000;
      while (Date.now() < fim) {
        this.checar();
        let v;
        try { v = await this.exec(func, args); } catch (e) { v = null; }
        if (v) return v;
        await esperarMs(500);
      }
      return null;
    }

    // ---------------------------------------------------- teclado de verdade (depurador)
    async teclado(acoes) {
      const alvo = { tabId: await this.aba() };
      await chrome.debugger.attach(alvo, "1.3");
      try {
        for (const a of acoes) {
          if (a.texto) {
            await chrome.debugger.sendCommand(alvo, "Input.insertText", { text: a.texto });
          } else if (a.tecla) {
            const cod = { Enter: 13, Escape: 27 }[a.tecla];
            const base = { key: a.tecla, code: a.tecla, windowsVirtualKeyCode: cod, nativeVirtualKeyCode: cod };
            await chrome.debugger.sendCommand(alvo, "Input.dispatchKeyEvent", { type: "rawKeyDown", ...base,
              ...(a.tecla === "Enter" ? { text: "\r", unmodifiedText: "\r" } : {}) });
            if (a.tecla === "Enter") await chrome.debugger.sendCommand(alvo, "Input.dispatchKeyEvent", { type: "char", ...base, text: "\r" });
            await chrome.debugger.sendCommand(alvo, "Input.dispatchKeyEvent", { type: "keyUp", ...base });
          }
          await esperarMs(a.esperar || 250);
        }
      } finally {
        try { await chrome.debugger.detach(alvo); } catch (e) { /* já saiu */ }
      }
    }

    /** Clique "de verdade" (mouse real) num ponto da tela da aba. */
    async cliqueReal(ponto) {
      const alvo = { tabId: await this.aba() };
      await chrome.debugger.attach(alvo, "1.3");
      try {
        const base = { x: Math.round(ponto.x), y: Math.round(ponto.y), button: "left", clickCount: 1 };
        await chrome.debugger.sendCommand(alvo, "Input.dispatchMouseEvent", { type: "mouseMoved", x: base.x, y: base.y });
        await esperarMs(80);
        await chrome.debugger.sendCommand(alvo, "Input.dispatchMouseEvent", { type: "mousePressed", ...base });
        await esperarMs(60);
        await chrome.debugger.sendCommand(alvo, "Input.dispatchMouseEvent", { type: "mouseReleased", ...base });
      } finally {
        try { await chrome.debugger.detach(alvo); } catch (e) { /* já saiu */ }
      }
    }

    // ---------------------------------------------------- login
    async loginClickup() {
      await this.ir(this.cfg.clickup_url_lista);
      if (await this.esperar(() => document.querySelectorAll('a[data-test="task-row-main__link"]').length > 0, [], 25)) return;
      await this.pedirLogin("ClickUp");
      await this.ir(this.cfg.clickup_url_lista);
      if (!(await this.esperar(() => document.querySelectorAll('a[data-test="task-row-main__link"]').length > 0, [], 40))) {
        throw new Error("Não consegui abrir a lista do ClickUp. Confira o link nas Configurações e se você está logado.");
      }
    }

    async loginAsaas() {
      await this.ir(this.base + "/payment/list");
      await esperarMs(2500);
      const url = await this.urlAtual();
      if (url.includes("/payment") && !(await this.exec(pgPareceLogin))) return;
      await this.pedirLogin("Asaas");
      await this.ir(this.base + "/payment/list");
    }

    // ---------------------------------------------------- ClickUp
    /** Percorre a lista de cima a baixo, chamando 'coletar' a cada tela. */
    async varrerLista(coletar) {
      await this.exec(pgRolarTopo);
      await esperarMs(700);
      let parado = 0, total = 0;
      for (let i = 0; i < 150 && parado < 4; i++) {
        this.checar();
        const novos = await coletar();
        total += novos;
        parado = novos === 0 ? parado + 1 : 0;
        await this.exec(pgRolarLista);
        await esperarMs(450);
      }
      return total;
    }

    /** Lê uma coluna inteira da lista (url -> texto). Retorna null se a coluna não existir. */
    async lerColuna(nome) {
      await this.exec(pgRolarTopo);
      await esperarMs(400);
      await this.exec(pgRolarParaEsquerda);
      await esperarMs(400);
      // procura o título da coluna andando a tabela para o lado; achando, espera as células aparecerem
      let prep = (await this.exec(pgPrepararColuna, [nome, 0])) || {};
      let esperasCelula = 0;
      for (let passo = 1; passo < 25 && !prep.campo; passo++) {
        if (prep.achou && ++esperasCelula > 3) break;   // título achado, mas as células não vieram
        if (!prep.achou && (!prep.rolou || prep.fim)) break;  // já varreu até o fim
        await esperarMs(prep.achou ? 900 : 600);
        prep = (await this.exec(pgPrepararColuna, [nome, prep.achou ? passo - 1 : passo])) || {};
      }
      if (!prep.campo) return null;
      const valores = new Map();
      await this.varrerLista(async () => {
        let novos = 0;
        for (const v of (await this.exec(pgValoresColuna, [prep.campo])) || []) {
          if (!valores.has(v.url)) { valores.set(v.url, v.valor); novos++; }
        }
        return novos;
      });
      await this.exec(pgRolarParaEsquerda);
      return valores;
    }

    /**
     * Lê direto da lista (sem abrir cada tarefa): nome, status, vencimento e Porcentagem.
     * Se uma data vier num formato desconhecido, marca para abrir só aquela tarefa.
     */
    /**
     * colunas: quais leituras extras fazer. { cobranca: Porcentagem + Status do Pagamento,
     * contrato: Data de Renovação + Status do Contrato }. Sem informar = todas.
     */
    async listarTarefasClickup(statusAlvo, colunas = { cobranca: true, contrato: true }) {
      if (!(await this.urlAtual()).startsWith(this.cfg.clickup_url_lista)) await this.loginClickup();
      await esperarMs(1200);
      await this.exec(pgRolarParaEsquerda);
      const achadas = new Map();
      await this.varrerLista(async () => {
        let novos = 0;
        for (const t of (await this.exec(pgTarefasVisiveis)) || []) {
          const ja = achadas.get(t.url);
          if (!ja) { achadas.set(t.url, t); novos++; }
          else if (ja.venc_texto == null && t.venc_texto != null) ja.venc_texto = t.venc_texto;
        }
        return novos;
      });

      // colunas que interessam (a Porcentagem fica mais à direita)
      let porc, pag, renov, contrato;                     // undefined = não foi pedido; null = pedido, mas não achado
      if (colunas.cobranca) {
        porc = await this.lerColuna("Porcentagem");
        if (!porc) this.avisar("Não achei a coluna Porcentagem na lista; vou abrir só os vencidos para conferir.");
        pag = await this.lerColuna("Status do Pagamento");
      }
      if (colunas.contrato) {
        renov = await this.lerColuna("Data de Renovação");
        contrato = renov ? await this.lerColuna("Status do Contrato") : null;
        if (!renov || !contrato) this.avisar("Não achei as colunas Data de Renovação / Status do Contrato na lista; não vou conferir renovações.");
      }
      await this.exec(pgRolarParaEsquerda);

      const todos = !statusAlvo;                       // null = todos os status (usado na busca de cliente)
      const alvo = new Set((statusAlvo || []).map(R.semAcento));
      const hojeIso = R.hoje();
      const tarefas = [...achadas.values()].filter((t) => todos || alvo.has(R.semAcento(t.status))).map((t) => {
        const d = t.venc_texto == null ? { desconhecida: true } : R.lerDataLista(t.venc_texto, hojeIso);
        return {
          nome: t.nome, url: t.url, status: t.status,
          vencimento: d.data || null,
          vencimento_conhecido: !d.desconhecida,
          ...(colunas.cobranca ? {
            porcentagem: porc && porc.has(t.url) ? (R.semAcento(porc.get(t.url)) === "sim" ? "SIM" : "") : null,
            status_pagamento: pag && pag.has(t.url) ? normalizarPagamento(pag.get(t.url)) : null,
          } : {}),
          ...(() => {
            if (!renov || !contrato) return {};                         // colunas não existem: não confere renovação
            const dr = renov.has(t.url) ? R.lerDataLista(renov.get(t.url), hojeIso) : { desconhecida: true };
            return { renovacao: dr.data || null, renovacao_conhecida: !dr.desconhecida,
                     status_contrato: contrato.has(t.url) ? normalizarContrato(contrato.get(t.url)) : null };
          })(),
        };
      });
      for (const s of statusAlvo || []) {
        if (!tarefas.some((t) => R.semAcento(t.status) === R.semAcento(s))) {
          this.avisar(`! Nenhuma tarefa no status "${s}" (o grupo está recolhido ou vazio?)`);
        }
      }
      return tarefas;
    }

    async abrirTarefa(url) {
      await this.ir(url);
      if (!(await this.esperar(pgTarefaCarregada, [], 40))) throw new Error("a tarefa não carregou");
      // os campos personalizados aparecem alguns segundos depois do resto (no ClickUp real, ~5 s)
      if (!(await this.esperar(pgCamposProntos, [], 20))) this.avisar("! Os campos da tarefa demoraram demais para aparecer.");
      await esperarMs(800);
    }

    async lerVencimentoAberto() {
      if (!(await this.exec(pgClicarVencimento))) return { botao: false, valor: null };
      const v = await this.esperar(pgLerCampoData, [false], 8);
      return { botao: true, valor: v };
    }

    async lerTarefa(url) {
      await this.abrirTarefa(url);
      const porcentagem = await this.exec(pgCampo, ["Porcentagem"]);
      const status_pagamento = await this.exec(pgCampo, ["Status do Pagamento"]);
      const renovacao = R.lerData(await this.exec(pgCampo, ["Data de Renovação"]));
      const status_contrato = normalizarContrato(await this.exec(pgCampo, ["Status do Contrato"]));
      const { valor } = await this.lerVencimentoAberto();
      return { vencimento: R.lerData(valor), porcentagem: porcentagem || "", status_pagamento: status_pagamento || "",
               renovacao, renovacao_conhecida: true, status_contrato };
    }

    async alterarTarefa(url, novaIso, marcarPago, campo = "Status do Pagamento") {
      await this.abrirTarefa(url);
      const problemas = [];
      if (novaIso) {
        if (!(await this.exec(pgClicarVencimento))) {
          problemas.push("não achei o botão da data de vencimento");
        } else if ((await this.esperar(pgLerCampoData, [true], 8)) === null) {
          problemas.push("o campo da data não abriu");
        } else {
          await this.exec(pgLerCampoData, [true]);
          await this.teclado([{ texto: R.dataBr(novaIso, true), esperar: 400 }, { tecla: "Enter", esperar: 1500 },
                              { tecla: "Escape", esperar: 800 }]);
          const { valor } = await this.lerVencimentoAberto();
          await this.teclado([{ tecla: "Escape", esperar: 500 }]);
          if (R.lerData(valor) !== novaIso) problemas.push(`a data ficou ${valor || "?"} em vez de ${R.dataBr(novaIso)}`);
        }
      }
      // marcarPago: true = "PAGO" (compatível), ou o texto da opção ("PAGO", "INADIMPLENTE", "RENOVAR"...)
      const opcao = marcarPago === true ? "PAGO" : marcarPago || null;
      const norm = campo === "Status do Contrato" ? normalizarContrato : normalizarPagamento;
      const atual = norm(await this.exec(pgCampo, [campo]));
      if (opcao && opcao === "INADIMPLENTE" && atual === "CRÍTICO") {
        this.avisar("Já estava CRÍTICO; não rebaixei para INADIMPLENTE.");
      } else if (opcao && campo === "Status do Contrato" && atual === "FINALIZADO") {
        this.avisar("Contrato FINALIZADO; não mudei para RENOVAR.");
      } else if (opcao && atual !== opcao) {
        const pc = await this.esperar(pgPontoCampo, [campo], 10);
        if (!pc) {
          problemas.push(`não achei o campo ${campo}`);
        } else {
          await esperarMs(400);
          await this.cliqueReal((await this.exec(pgPontoCampo, [campo])) || pc);
          let po = await this.esperar(pgPontoOpcao, [opcao], 6);
          if (!po) {                                        // menu não abriu: tenta o clique comum
            await this.exec(pgClicarCampo, [campo]);
            po = await this.esperar(pgPontoOpcao, [opcao], 6);
          }
          if (!po) {
            problemas.push(`não achei a opção ${opcao}`);
          } else {
            await esperarMs(300);
            await this.cliqueReal((await this.exec(pgPontoOpcao, [opcao])) || po);
            const ok = await this.esperar((nome, alvoTxt) => {
              const painel = document.querySelector('[data-test="view-task__body"]');
              const el = painel && [...painel.querySelectorAll("[aria-label]")].find((e) =>
                e.getAttribute("aria-label").toLowerCase().includes(("campo personalizado " + nome).toLowerCase()));
              return !!el && el.getAttribute("aria-label").toUpperCase().endsWith(alvoTxt);
            }, [campo, opcao], 8);
            if (!ok) problemas.push(`${campo} não ficou ${opcao}`);
          }
        }
      }
      return problemas;
    }

    // ---------------------------------------------------- Asaas
    async carregarBusca(url) {
      await this.ir(url);
      for (let i = 0; i < 24; i++) {
        this.checar();
        const r = await this.exec(pgLinhasAsaas);
        if (r && (r.linhas.length || r.vazio)) return r.linhas;
        await esperarMs(500);
      }
      return [];
    }

    async buscarCobrancas(termo) {
      const url = `${this.base}/payment/list?customerAccountText=${encodeURIComponent(termo)}&itemsPerPage=50`;
      const linhas = await this.carregarBusca(url);
      return linhas.map((l) => {
        const datas = l.cols.map(R.lerData).filter(Boolean);
        return { indice: l.indice, cliente: l.cols[0], valor: l.cols[1], descricao: l.cols[2],
                 vencimento: datas[datas.length - 1] || null, icones: l.icones,
                 situacao_lista: (l.dicas || [])[0] || "", termo, url_busca: url };
      });
    }

    async detalharCobranca(linha) {
      if ((await this.urlAtual()) !== linha.url_busca) await this.carregarBusca(linha.url_busca);
      await this.exec(pgClicarLinhaAsaas, [linha.indice]);
      for (let i = 0; i < 40; i++) {
        if ((await this.urlAtual()).includes("/payment/show/")) break;
        await esperarMs(500);
      }
      if (!(await this.urlAtual()).includes("/payment/show/")) return { situacao: "?", cliente: linha.cliente, link: "" };
      await esperarMs(1500);
      const d = (await this.esperar(() => /Situação/.test(document.body.innerText), [], 10)) && (await this.exec(pgDetalheAsaas));
      return { ...(d || { situacao: "?", cliente: linha.cliente, link: "" }), url_cobranca: await this.urlAtual() };
    }

    async fechar() {
      if (this.tabId !== null) { try { await chrome.tabs.remove(this.tabId); } catch (e) { /* já fechada */ } }
      this.tabId = null;
    }
  }

  raiz.DriverEdge = DriverEdge;
})(typeof self !== "undefined" ? self : globalThis);
