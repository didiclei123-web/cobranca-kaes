/*
 * O passo a passo: conferir, mensagens, atualizar e mensagem para um cliente.
 * Recebe um "driver" (quem clica e lê as telas) e um "armazenamento".
 */
(function (raiz) {
  "use strict";
  const R = raiz.Regras || (typeof require !== "undefined" ? require("./regras.js") : null);

  const DICAS_ICONE = { "check-filled": "paga", "x-filled": "vencida", "clock-filled": "aguardando / cartão" };
  const MOTIVOS = {
    sem_data: "cliente achado, mas sem cobrança nessa data",
    ambiguo: "mais de um cliente com cobrança nessa data",
    nao_encontrado: "nenhuma cobrança encontrada",
  };

  class Cancelado extends Error { constructor() { super("Interrompido por você."); } }

  const chaveLinha = (l) => [R.semAcento(l.cliente), l.vencimento, l.valor, l.descricao].join("|");

  async function localizarNoAsaas(driver, nomeClickup, vencimento, mapa, checar) {
    const vistos = new Set(), linhas = [];
    for (const termo of R.termosDeBusca(nomeClickup, mapa)) {
      checar();
      for (const l of await driver.buscarCobrancas(termo)) {
        if (!vistos.has(chaveLinha(l))) { vistos.add(chaveLinha(l)); l.reserva = false; linhas.push(l); }
      }
      const r = R.escolherCobranca(linhas, vencimento);
      if (r.status === "ok") return r;
    }
    const r = R.escolherCobranca(linhas, vencimento);
    if (r.status === "nao_encontrado" || r.status === "sem_data") {
      const reserva = [], vistosR = new Set();
      for (const palavra of R.palavrasReserva(nomeClickup)) {
        checar();
        for (const l of await driver.buscarCobrancas(palavra)) {
          if (l.vencimento === vencimento && !vistosR.has(chaveLinha(l))) {
            vistosR.add(chaveLinha(l)); l.reserva = true; reserva.push(l);
          }
        }
      }
      const r2 = R.escolherCobranca(reserva, vencimento);
      if (r2.status === "ok" || r2.status === "ambiguo") return r2;
    }
    return r;
  }

  /** Cobrança com data mais perto do vencimento (em empate, a posterior). Nunca é usada para alterar nada. */
  function cobrancaMaisProxima(linhas, vencimento) {
    const dias = (iso) => Date.UTC(...iso.split("-").map((n, i) => (i === 1 ? Number(n) - 1 : Number(n)))) / 86400000;
    let melhor = null, dist = Infinity;
    for (const l of linhas || []) {
      if (!l.vencimento || !vencimento) continue;
      const d = dias(l.vencimento) - dias(vencimento);
      const peso = Math.abs(d) - (d > 0 ? 0.1 : 0);
      if (peso < dist) { dist = peso; melhor = l; }
    }
    return melhor && { cliente: melhor.cliente, valor: melhor.valor, vencimento: melhor.vencimento,
                       situacao: melhor.situacao_lista || "" };
  }

  // ---------------------------------------------------------------- 1. Conferir
  /**
   * Lê o ClickUp (direto da lista; só abre uma tarefa quando falta algo) e separa:
   * vencidos, porcentagem (vencidos com Porcentagem = SIM), sem data e todos.
   */
  async function lerClickup(driver, arm, { avisar = () => {}, progresso = () => {}, cancelado = () => false, partes = 1,
                                          colunas = { cobranca: true, contrato: true } } = {}) {
    const checar = () => { if (cancelado()) throw new Cancelado(); };
    const cfg = await arm.config();
    const dia = R.hoje();
    avisar("Lendo a lista do ClickUp...");
    await driver.loginClickup();
    const tarefas = await driver.listarTarefasClickup(cfg.status_alvo, colunas);
    avisar(`${tarefas.length} tarefas nos status escolhidos.`);
    const vencidos = [], porcentagem = [], semData = [];
    const total = Math.max(tarefas.length * partes, 1);
    let abertas = 0;
    for (let i = 0; i < tarefas.length; i++) {
      checar();
      const t = tarefas[i];
      progresso(i + 1, total, `ClickUp: ${t.nome}`);
      // a lista já traz data, porcentagem e status do pagamento; só abre a tarefa se faltou algo importante
      const faltaData = t.vencimento_conhecido === false || t.vencimento === undefined;
      const venceu = t.vencimento && t.vencimento < dia;
      // null = a coluna foi pedida e não veio; undefined = não foi pedida (não precisa abrir)
      const faltaPorc = colunas.cobranca && venceu && t.porcentagem === null;
      const faltaPag = colunas.cobranca && venceu && t.status_pagamento === null;
      // renovação: só quando as colunas existem (renovacao_conhecida definido)
      const faltaRenov = t.renovacao_conhecida === false ||
        (t.renovacao && t.renovacao < dia && t.status_contrato === null);
      if (faltaData || faltaPorc || faltaPag || faltaRenov) {
        try {
          Object.assign(t, await driver.lerTarefa(t.url));
          abertas++;
        } catch (e) {
          avisar(`! Falha ao ler "${t.nome}": ${e.message}`);
          continue;
        }
      }
      if (t.status_pagamento) t.status_pagamento = normalizarPag(t.status_pagamento);
      if (!t.vencimento) semData.push(t);
      else if (t.vencimento < dia) (R.semAcento(t.porcentagem) === "sim" ? porcentagem : vencidos).push(t);
    }
    if (abertas) avisar(`${abertas} tarefa(s) precisaram ser abertas para confirmar data, porcentagem ou status.`);
    const renovar = tarefas.filter((t) => t.renovacao && t.renovacao < dia);
    return { dia, tarefas, vencidos, porcentagem, semData, renovar };
  }

  function normalizarPag(txt) {
    const t = R.semAcento(txt).toUpperCase();
    if (t.startsWith("PAGO")) return "PAGO";
    if (t.startsWith("INADIMPLENTE")) return "INADIMPLENTE";
    if (t.startsWith("CRITICO")) return "CRÍTICO";
    return "";
  }

  // ---------------------------------------------------------------- Etapa 1: vencidos -> INADIMPLENTE (só pela data)
  /**
   * Quem já passou do vencimento e não está INADIMPLENTE/CRÍTICO vira INADIMPLENTE (a data não muda).
   * Não consulta o Asaas. Porcentagem = SIM entra desmarcado (normalmente não é cobrança atrasada).
   */
  /** tipo: "geral" (os dois), "cobrancas" (só vencimento) ou "contratos" (só renovação). */
  async function prepararStatusVencidos(driver, arm, opcoes = {}) {
    const tipo = opcoes.tipo || "geral";
    const cobrancas = tipo !== "contratos", contratos = tipo !== "cobrancas";
    const leitura = await lerClickup(driver, arm, { ...opcoes, colunas: { cobranca: cobrancas, contrato: contratos } });
    const plano = [];
    const ja = [];
    for (const t of cobrancas ? [...leitura.vencidos, ...leitura.porcentagem] : []) {
      const porc = R.semAcento(t.porcentagem) === "sim";
      if (["INADIMPLENTE", "CRÍTICO"].includes(t.status_pagamento)) { ja.push(t); continue; }
      plano.push({ nome: t.nome, url: t.url, motivo: porc ? "venceu_porcentagem" : "venceu", vencimento: t.vencimento,
                   nova_data: null, valor_pagamento: "INADIMPLENTE", antes: t.status_pagamento || "",
                   marcado_padrao: !porc });
    }
    // renovação vencida -> Status do Contrato = RENOVAR (não mexe em RENOVAR nem FINALIZADO)
    const jaRenovar = [];
    for (const t of contratos ? leitura.renovar : []) {
      if (["RENOVAR", "FINALIZADO"].includes(t.status_contrato)) { jaRenovar.push(t); continue; }
      plano.push({ nome: t.nome, url: t.url, motivo: "renovacao", vencimento: t.renovacao, nova_data: null,
                   campo: "Status do Contrato", valor_pagamento: "RENOVAR", antes: t.status_contrato || "",
                   marcado_padrao: true });
    }
    return { tipo, plano, jaInadimplentes: ja, jaRenovar, semData: leitura.semData.map((t) => t.nome), dia: leitura.dia,
             conferiuRenovacao: contratos && leitura.tarefas.some((t) => t.renovacao_conhecida !== undefined) };
  }

  // ---------------------------------------------------------------- Etapa 2: Conferir no Asaas
  async function conferir(driver, arm, { avisar = () => {}, progresso = () => {}, cancelado = () => false } = {}) {
    const checar = () => { if (cancelado()) throw new Cancelado(); };
    const mapa = await arm.mapa();
    const { dia, tarefas, vencidos, porcentagem, semData } =
      await lerClickup(driver, arm, { avisar, progresso, cancelado, partes: 2, colunas: { cobranca: true, contrato: false } });
    const total = Math.max(tarefas.length * 2, 1);

    avisar(`${vencidos.length} vencidos para conferir no Asaas, ${porcentagem.length} de porcentagem.`);
    if (vencidos.length) await driver.loginAsaas();
    const resultados = [];
    for (let i = 0; i < vencidos.length; i++) {
      checar();
      const t = vencidos[i];
      progresso(tarefas.length + Math.round(((i + 1) * tarefas.length) / vencidos.length), total, `Asaas: ${t.nome}`);
      let achado;
      try {
        achado = await localizarNoAsaas(driver, t.nome, t.vencimento, mapa, checar);
      } catch (e) {
        if (e instanceof Cancelado) throw e;
        avisar(`! Falha no Asaas para "${t.nome}": ${e.message}`);
        achado = { status: "nao_encontrado", linhas: [] };
      }
      const r = {
        nome: t.nome, url: t.url, status_clickup: t.status, vencimento: t.vencimento,
        status_pagamento_clickup: t.status_pagamento == null ? null : t.status_pagamento, busca: achado.status,
        cobrancas: [], classificacao: null, confirmar_nome: false, detalhe: [],
      };
      if (achado.status === "ok") {
        for (const l of achado.linhas) {
          checar();
          const pelaLista = l.situacao_lista ? R.classificarSituacao(l.situacao_lista) : null;
          if (pelaLista && pelaLista !== "inadimplente" && pelaLista !== "outro") {
            r.cobrancas.push({ cliente: l.cliente, valor: l.valor, situacao: l.situacao_lista, link: "", url: "" });
          } else {
            const det = await driver.detalharCobranca(l);   // vencida: precisa do link da fatura
            r.cobrancas.push({ cliente: det.cliente || l.cliente, valor: l.valor, situacao: det.situacao || l.situacao_lista,
                               link: det.link || "", url: det.url_cobranca || "" });
          }
          r.confirmar_nome = r.confirmar_nome || !!l.reserva;
        }
        const classes = r.cobrancas.map((c) => R.classificarSituacao(c.situacao));
        r.classificacao = classes.includes("inadimplente") ? "inadimplente"
          : classes.length && classes.every((c) => c === "pago") ? "pago" : classes[0] || "outro";
      } else {
        r.classificacao = "nao_encontrado";
        r.detalhe = achado.linhas.slice(0, 8).map((l) => `${l.cliente} — ${R.dataBr(l.vencimento) || "?"} — ${l.valor}`);
        r.proxima = cobrancaMaisProxima(achado.linhas, t.vencimento);
        {
          r.alerta = (r.status_pagamento_clickup === "PAGO"
              ? `Está PAGO no ClickUp, mas não tem cobrança paga nem vencida no Asaas em ${R.dataBr(t.vencimento)}. `
              : `Não achei cobrança paga nem vencida no Asaas em ${R.dataBr(t.vencimento)}. `) +
            (r.proxima ? `A cobrança mais próxima é de ${R.dataBr(r.proxima.vencimento)} (${r.proxima.valor}, ` +
                         `${r.proxima.situacao || "situação não informada"}). ` : "Não achei nenhuma cobrança desse cliente. ") +
            "Melhor conferir pessoalmente.";
        }
      }
      avisar(`${t.nome} → ${r.classificacao}`);
      resultados.push(r);
    }

    const estado = {
      data: dia, gerado_em: new Date().toISOString(), resultados,
      porcentagem: porcentagem.map((t) => ({ nome: t.nome, url: t.url, vencimento: t.vencimento,
                                            status_clickup: t.status, status_pagamento_clickup: t.status_pagamento || "" })),
      sem_data: semData.map((t) => t.nome), atualizados: [],
    };
    await arm.salvarEstado(estado);
    progresso(total, total, "Conferência concluída");
    return estado;
  }

  function relatorioTexto(estado) {
    const res = estado.resultados, out = [`RELATÓRIO DE COBRANÇAS — ${R.dataBr(estado.data)}`, "=".repeat(48)];
    const bloco = (titulo, itens, fmt) => {
      out.push(`\n${titulo} (${itens.length})`);
      if (itens.length) itens.forEach((x) => out.push(fmt(x))); else out.push("  —");
    };
    const cob = (r) => `  • ${r.nome} — venc. ${R.dataBr(r.vencimento)} — ` +
      r.cobrancas.map((c) => `${c.situacao} ${c.valor} (${c.cliente})`).join("; ") +
      (r.confirmar_nome ? "  [CONFIRMAR NOME]" : "");
    bloco("INADIMPLENTES", res.filter((r) => r.classificacao === "inadimplente"), cob);
    bloco("PAGOS", res.filter((r) => r.classificacao === "pago"), cob);
    bloco("AGUARDANDO / OUTROS", res.filter((r) => ["aguardando", "outro"].includes(r.classificacao)), cob);
    bloco("NÃO ENCONTRADOS NO ASAAS", res.filter((r) => r.classificacao === "nao_encontrado"),
      (r) => `  • ${r.nome} — venc. ${R.dataBr(r.vencimento)} — ${MOTIVOS[r.busca] || r.busca}` +
             (r.alerta ? `\n      ⚠️ ${r.alerta}` : "") +
             (r.detalhe || []).map((d) => `\n      - ${d}`).join(""));
    bloco("PORCENTAGEM = SIM (não conferidos no Asaas)", estado.porcentagem,
      (p) => `  • ${p.nome} — venc. ${R.dataBr(p.vencimento)}`);
    if (estado.sem_data && estado.sem_data.length) bloco("SEM DATA DE VENCIMENTO", estado.sem_data, (n) => `  • ${n}`);
    return out.join("\n") + "\n";
  }

  // ---------------------------------------------------------------- 2. Mensagens
  /** Mensagens de cobrança de um resultado (uma por cobrança vencida). */
  async function mensagensDoResultado(r, arm) {
    const cfg = await arm.config();
    return (r.cobrancas || []).filter((c) => R.classificarSituacao(c.situacao) === "inadimplente").map((c) => ({
      nome: r.nome,
      texto: R.montarMensagem(cfg.modelo_mensagem, R.primeiroNome(r.nome), R.dataBr(r.vencimento), c.link || "(link não encontrado)"),
    }));
  }

  async function mensagensInadimplentes(estado, arm) {
    const saida = [];
    for (const r of estado.resultados) {
      if (r.classificacao === "inadimplente") saida.push(...(await mensagensDoResultado(r, arm)));
    }
    return saida;
  }

  // ---------------------------------------------------------------- 3. Atualizar
  function planoAtualizacao(estado) {
    const feitos = new Set(estado.atualizados || []);
    const plano = [];
    for (const r of estado.resultados) {
      if (feitos.has(r.url)) continue;
      if (r.classificacao === "pago") {
        plano.push({ nome: r.nome, url: r.url, motivo: "pago", vencimento: r.vencimento,
                     nova_data: R.maisUmMes(r.vencimento), valor_pagamento: "PAGO" });
      } else if (r.classificacao === "inadimplente" && !["INADIMPLENTE", "CRÍTICO"].includes(r.status_pagamento_clickup)) {
        // vencido no Asaas mas não marcado no ClickUp: marca INADIMPLENTE e NÃO mexe na data
        plano.push({ nome: r.nome, url: r.url, motivo: "inadimplente", vencimento: r.vencimento,
                     nova_data: null, valor_pagamento: "INADIMPLENTE", antes: r.status_pagamento_clickup });
      }
    }
    for (const p of estado.porcentagem) {
      if (!feitos.has(p.url)) plano.push({ nome: p.nome, url: p.url, motivo: "porcentagem", vencimento: p.vencimento,
                                           nova_data: R.maisUmMes(p.vencimento), valor_pagamento: "PAGO" });
    }
    return plano;
  }

  async function aplicar(driver, arm, estado, itens, { aoTerminarItem = () => {}, cancelado = () => false } = {}) {
    await driver.loginClickup();
    for (const item of itens) {
      if (cancelado()) throw new Cancelado();
      let problemas;
      try {
        problemas = await driver.alterarTarefa(item.url, item.nova_data, item.valor_pagamento || "PAGO",
                                               item.campo || "Status do Pagamento");
      } catch (e) {
        problemas = [e.message];
      }
      if (!problemas.length) {
        (estado.atualizados = estado.atualizados || []).push(item.url);
        await arm.salvarEstado(estado);
      }
      aoTerminarItem(item, problemas);
    }
  }

  // ---------------------------------------------------------------- Procurar cliente
  /** Acha clientes no ClickUp (todos os status) pelo nome aproximado. Mais parecidos primeiro. */
  async function procurarNoClickup(driver, arm, busca, { avisar = () => {} } = {}) {
    await driver.loginClickup();
    avisar(`Procurando "${busca}" na lista do ClickUp...`);
    const tarefas = await driver.listarTarefasClickup(null);
    return tarefas.map((t) => ({ ...t, pontos: R.pontuarNome(t.nome, busca) }))
      .filter((t) => t.pontos > 0)
      .sort((a, b) => b.pontos - a.pontos);
  }

  /** Cobranças do cliente no Asaas, usando o quadro de nomes e as partes do nome do ClickUp. */
  async function cobrancasDoCliente(driver, arm, nomeClickup) {
    const mapa = await arm.mapa();
    await driver.loginAsaas();
    const termos = [...R.termosDeBusca(nomeClickup, mapa), ...R.palavrasReserva(nomeClickup)];
    for (const termo of termos.filter((t, i) => termos.findIndex((x) => R.semAcento(x) === R.semAcento(t)) === i)) {
      const linhas = await driver.buscarCobrancas(termo);
      if (linhas.length) {
        linhas.forEach((l) => {
          l.dica = l.situacao_lista
            ? ({ pago: "paga", inadimplente: "vencida", aguardando: "aguardando" }[R.classificarSituacao(l.situacao_lista)] || l.situacao_lista)
            : (l.icones || []).map((x) => DICAS_ICONE[x]).find(Boolean) || "outra";
        });
        linhas.sort((a, b) => String(b.vencimento).localeCompare(String(a.vencimento)));
        return { termo, linhas };
      }
    }
    return { termo: null, linhas: [] };
  }

  // ---------------------------------------------------------------- 4. Mensagem para um cliente
  async function buscarCobrancasCliente(driver, arm, cliente) {
    const mapa = await arm.mapa();
    let termos = [cliente];
    for (const [nomeCk, valor] of Object.entries(mapa)) {
      if (R.semAcento(nomeCk).includes(R.semAcento(cliente))) termos = [...(Array.isArray(valor) ? valor : [valor]), ...termos];
    }
    await driver.loginAsaas();
    const linhas = [], vistos = new Set();
    for (const termo of termos) {
      for (const l of await driver.buscarCobrancas(termo)) {
        const k = [l.cliente, l.vencimento, l.valor].join("|");
        if (!vistos.has(k)) {
          vistos.add(k);
          l.dica = l.situacao_lista
            ? ({ pago: "paga", inadimplente: "vencida", aguardando: "aguardando" }[R.classificarSituacao(l.situacao_lista)] || l.situacao_lista)
            : (l.icones || []).map((x) => DICAS_ICONE[x]).find(Boolean) || "outra";
          linhas.push(l);
        }
      }
      if (linhas.length) break;
    }
    linhas.sort((a, b) => String(b.vencimento).localeCompare(String(a.vencimento)));
    return linhas;
  }

  async function mensagemDaCobranca(driver, arm, cliente, linha, dataOriginal = null, semJuros = false) {
    const cfg = await arm.config();
    const det = await driver.detalharCobranca(linha);
    const nome = R.primeiroNome(cliente);
    const dataCob = R.dataBr(linha.vencimento);
    const link = det.link || "(link não encontrado)";
    const texto = semJuros && dataOriginal
      ? R.montarMensagem(cfg.modelo_mensagem_sem_juros, nome, dataOriginal, link, dataCob)
      : R.montarMensagem(cfg.modelo_mensagem, nome, dataCob, link);
    return { situacao: det.situacao, texto };
  }

  const Motor = {
    conferir, lerClickup, prepararStatusVencidos, relatorioTexto, mensagensInadimplentes, mensagensDoResultado, planoAtualizacao, aplicar,
    buscarCobrancasCliente, mensagemDaCobranca, procurarNoClickup, cobrancasDoCliente, localizarNoAsaas, cobrancaMaisProxima, MOTIVOS, DICAS_ICONE, Cancelado,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = Motor;
  raiz.Motor = Motor;
})(typeof self !== "undefined" ? self : globalThis);
