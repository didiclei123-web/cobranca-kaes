/* Testes da lógica da extensão (rodar: node testes-extensao/teste_logica.js). Sem internet. */
const R = require("../extensao/regras.js");
const Motor = require("../extensao/motor.js");
const PADRAO = require("../extensao/padroes.js");

let falhas = 0;
function checar(cond, msg) {
  console.log((cond ? "OK   " : "FALHOU ") + msg);
  if (!cond) falhas++;
}

// ---------------------------------------------------------------- regras
checar(R.lerData("20/11/26") === "2026-11-20", "lê dd/mm/aa");
checar(R.lerData("5/12/2026") === "2026-12-05", "lê d/mm/aaaa");
checar(R.lerData("há 2 dias") === null, "ignora texto relativo");
checar(R.lerData("31/02/2026") === null, "rejeita data inválida");
checar(R.maisUmMes("2026-11-20") === "2026-12-20", "+1 mês");
checar(R.maisUmMes("2026-12-15") === "2027-01-15", "+1 mês virando o ano");
checar(R.maisUmMes("2027-01-31") === "2027-02-28", "+1 mês em dia 31");
checar(R.dataBr("2026-12-20", true) === "20/12/26", "data curta");

let t = R.termosDeBusca("[Luiz Augusto] Moto Show Elias (ASAAS: Luiz Augusto)", {});
checar(t[0] === "Luiz Augusto" && t.includes("Moto Show Elias"), "termos com ASAAS/colchete: " + JSON.stringify(t));
t = R.termosDeBusca("Sortudo da Rifa - Marcos Dantas", {});
checar(JSON.stringify(t) === JSON.stringify(["Sortudo da Rifa", "Marcos Dantas"]), "termos por partes");
t = R.termosDeBusca("Lucas show premiações", { "Lucas show premiações": "Lucas Andrade de Sousa" });
checar(t[0] === "Lucas Andrade de Sousa", "mapa tem prioridade");
t = R.termosDeBusca("[Luiz Augusto] Mateus Moura Viana [Mensalista]", {});
checar(!t.includes("Mensalista") && t.includes("Mateus Moura Viana"), "ignora [Mensalista]");

checar(R.primeiroNome("Sortudo da Rifa - Marcos Dantas") === "Marcos", "primeiro nome");
checar(R.primeiroNome("[Luiz Augusto] Moto Show Elias (ASAAS: Luiz Augusto)") === "Luiz", "primeiro nome via ASAAS");
checar(R.primeiroNome("anderson") === "Anderson", "primeiro nome com maiúscula");
checar(R.classificarSituacao("Confirmada") === "pago", "cartão confirmado = pago");
checar(R.classificarSituacao("Vencida") === "inadimplente", "vencida = inadimplente");

const P = R.interpretarPalavrasChave;
checar(P("confere quem não pagou").acao === "conferir", "comando conferir");
checar(P("quem ta devendo?").acao === "conferir", "comando informal 'quem ta devendo'");
checar(P("gera as mensagens de cobrança").acao === "mensagens", "comando mensagens");
const c = P("faz uma mensagem para Anderson, venceu 20/11/2026 mas foi alterada sem juros");
checar(c.acao === "mensagem_cliente" && c.cliente === "anderson" && c.data_original === "20/11/2026" && c.sem_juros,
  "mensagem para cliente: " + JSON.stringify(c));
checar(P("marca os pagos e muda a data no clickup").acao === "atualizar", "comando atualizar");
checar(P("para").acao === "parar", "comando parar");
for (const [frase, nome] of [["procura o Marcos", "marcos"], ["procura o Pedrinho aí", "pedrinho"], ["como tá o Mateus?", "mateus"],
                             ["ficha do Zeca", "zeca"], ["me mostra o Moto Show", "moto show"], ["acha a Gigante Premios", "gigante premios"]]) {
  const r = P(frase);
  checar(r.acao === "procurar_cliente" && r.cliente === nome, `procurar: "${frase}" -> ${r.acao} ${r.cliente}`);
}
checar(P("procura os vencidos").acao === "conferir", "procurar: 'os vencidos' não é nome de cliente");
checar(R.pontuarNome("Pedrinho Bento - Pedro Bento", "pedrinho") > 0, "nome: pedaço do nome acha");
checar(R.pontuarNome("Sortudo da Rifa - Marcos Dantas", "dantas marcos") > 0, "nome: ordem das palavras não importa");
checar(R.pontuarNome("Zeca Premios", "marcos") === 0, "nome: nome diferente não acha");
checar(R.pontuarNome("Sortudo da Rifa - Marcos Dantas", "marcos") > R.pontuarNome("Sortudo da Rifa - Marcos Dantas", "marc"), "nome: palavra inteira vale mais");

// ---------------------------------------------------------------- motor com navegador simulado
const HOJE = R.hoje();
const D = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return R.hoje(d); };

const TAREFAS = [  // nome, status, vencimento, porcentagem, status pagamento, data de renovação, status do contrato
  ["Sortudo da Rifa - Marcos Dantas", "renovação encaminhada", D(12), "", "PAGO", D(5), "ATIVO"],
  ["Paulo Vítor Souza Lima - Paulo Som", "para renovar", D(7), "", "PAGO", D(-40), "ATIVO"],
  ["Zeca Premios - Davi Alves Barros", "para renovar", D(38), "", "INADIMPLENTE", D(60), "RENOVAR"],
  ["[Luiz Augusto] Mateus Moura Viana [Mensalista]", "para renovar", D(7), "", "INADIMPLENTE", null, ""],
  ["Lucas show premiações", "mensalistas - ativos", D(2), "", "PAGO", D(-100), "ATIVO"],
  ["XyzPremios - Anderson Silva Gomes", "mensalistas - ativos", D(7), "", "PAGO", D(1), "ATIVO"],
  ["Campeões da Pista - Daniel Alves de Souza Filho", "mensalistas - ativos", D(12), "SIM", "PAGO", D(140), "FINALIZADO"],
  ["ABPremiações - Leandro Lopes", "mensalistas - ativos", D(-13), "SIM", "PAGO", D(30), "ATIVO"],
  ["Fulano Premios", "mensalistas - ativos", null, "", "", null, ""],
];
const ASAAS = [
  ["ALFA PROMOCOES LTDA - Sortudo/Sortudo - Marcos", "R$ 4.000,00", D(12), "Vencida"],
  ["ALFA PROMOCOES LTDA - Sortudo/Sortudo - Marcos", "R$ 4.000,00", D(-18), "Aguardando pagamento"],
  ["PAULOSOM PRODUCOES LTDA", "R$ 3.000,00", D(7), "Recebida"],
  ["DAVI ALVES BARROS", "R$ 2.263,79", D(38), "Confirmada"],
  ["MATEUS MOURA VIANA", "R$ 2.500,00", D(17), "Vencida"],
  ["LUCAS ANDRADE DE SOUSA", "R$ 4.000,00", D(2), "Recebida"],
  ["ANDERSON SILVA GOMES", "R$ 5.500,00", D(3), "Aguardando pagamento"],   // remarcada (caso "sem juros")
];

class DriverFalso {
  constructor() { this.alteracoes = []; }
  async loginClickup() {}
  async loginAsaas() {}
  async listarTarefasClickup(alvo) {
    const a = alvo && new Set(alvo.map(R.semAcento));
    return TAREFAS.map((x, i) => ({ nome: x[0], url: "t/" + i, status: x[1] })).filter((x) => !a || a.has(R.semAcento(x.status)));
  }
  async lerTarefa(url) {
    const x = TAREFAS[Number(url.split("/")[1])];
    return { vencimento: x[2], porcentagem: x[3], status_pagamento: x[4], renovacao: x[5], renovacao_conhecida: true, status_contrato: x[6] };
  }
  async buscarCobrancas(termo) {
    const tt = R.semAcento(termo);
    return ASAAS.map((x, i) => ({ indice: i, cliente: x[0], valor: x[1], descricao: "", vencimento: x[2], icones: [], url_busca: "b" }))
      .filter((l) => R.semAcento(l.cliente).includes(tt));
  }
  async detalharCobranca(l) {
    const x = ASAAS[l.indice];
    return { situacao: x[3], cliente: x[0], link: "https://www.asaas.com/i/" + l.indice, url_cobranca: "s" };
  }
  async alterarTarefa(url, nova, pago, campo) { this.alteracoes.push([url, nova, pago, campo]); return []; }
}

class ArmFalso {
  constructor() { this.estado = null; }
  async config() { return { ...PADRAO, clickup_url_lista: "x" }; }
  async mapa() { return { "Lucas show premiações": "Lucas Andrade de Sousa" }; }
  async salvarEstado(e) { this.estado = JSON.parse(JSON.stringify(e)); }
}

(async () => {
  const drv = new DriverFalso(), arm = new ArmFalso();
  const estado = await Motor.conferir(drv, arm);
  const por = Object.fromEntries(estado.resultados.map((r) => [r.nome, r]));
  checar(por["Sortudo da Rifa - Marcos Dantas"].classificacao === "inadimplente", "vencido = inadimplente");
  checar(por["Sortudo da Rifa - Marcos Dantas"].cobrancas.length === 1, "sem cobrança duplicada");
  checar(por["Paulo Vítor Souza Lima - Paulo Som"].classificacao === "pago", "nome diferente no Asaas = pago");
  checar(por["Zeca Premios - Davi Alves Barros"].classificacao === "pago", "cartão confirmado = pago");
  checar(por["[Luiz Augusto] Mateus Moura Viana [Mensalista]"].busca === "sem_data", "sem cobrança na data");
  checar(por["Lucas show premiações"].classificacao === "pago", "achado via mapa");
  checar(por["XyzPremios - Anderson Silva Gomes"].classificacao === "nao_encontrado", "não encontrado");
  checar(estado.porcentagem.length === 1, "porcentagem: só o vencido");
  checar(JSON.stringify(estado.sem_data) === JSON.stringify(["Fulano Premios"]), "sem data listado");
  checar(arm.estado && arm.estado.resultados.length === 6, "estado salvo");
  checar(Motor.relatorioTexto(estado).includes("INADIMPLENTES (1)"), "relatório em texto");

  const msgs = await Motor.mensagensInadimplentes(estado, arm);
  checar(msgs.length === 1 && msgs[0].texto.startsWith("Olá, Marcos!") && msgs[0].texto.includes("asaas.com/i/0")
    && msgs[0].texto.includes(R.dataBr(D(12))), "mensagem com nome, data e link");

  const plano = Motor.planoAtualizacao(estado);
  checar(plano.length === 5, "plano: 3 pagos + 1 porcentagem + 1 marcar INADIMPLENTE");
  checar(plano.filter((p) => p.motivo !== "inadimplente").every((p) => p.nova_data === R.maisUmMes(p.vencimento)), "nova data = +1 mês");
  const inad = plano.find((p) => p.motivo === "inadimplente");
  checar(inad && inad.nome.startsWith("Sortudo") && inad.nova_data === null && inad.valor_pagamento === "INADIMPLENTE",
    "vencido no Asaas e PAGO no ClickUp: marcar INADIMPLENTE sem mexer na data");
  const anderson = estado.resultados.find((r) => r.nome.startsWith("XyzPremios"));
  checar(anderson.classificacao === "nao_encontrado" && anderson.busca === "sem_data", "remarcado continua 'não encontrado' (não assume)");
  checar(anderson.proxima && anderson.proxima.vencimento === D(3), "mostra a cobrança mais próxima (a remarcada)");
  checar(/PAGO no ClickUp/.test(anderson.alerta || "") && /conferir pessoalmente/.test(anderson.alerta), "aviso: PAGO no ClickUp sem pagamento no Asaas");
  checar(!plano.some((p) => p.nome.startsWith("XyzPremios")), "não encontrado nunca entra no Atualizar");
  const mateus = estado.resultados.find((r) => r.nome.includes("Mateus"));
  checar(/Não achei cobrança/.test(mateus.alerta || "") && !/PAGO no ClickUp/.test(mateus.alerta), "não encontrado já INADIMPLENTE: aviso sem dizer PAGO");
  const feitos = [];
  await Motor.aplicar(drv, arm, estado, plano, { aoTerminarItem: (i, p) => feitos.push(p.length) });
  checar(drv.alteracoes.length === 5, "5 alterações");
  checar(drv.alteracoes.filter((a) => a[2] === "PAGO").length === 4 && drv.alteracoes.some((a) => a[2] === "INADIMPLENTE" && a[1] === null),
    "4 PAGO com data nova + 1 INADIMPLENTE sem data");
  const p2 = Motor.planoAtualizacao({ resultados: [{ nome: "X", url: "u", classificacao: "inadimplente", vencimento: D(5), status_pagamento_clickup: "CRÍTICO" },
                                                   { nome: "Y", url: "v", classificacao: "inadimplente", vencimento: D(5), status_pagamento_clickup: "INADIMPLENTE" }], porcentagem: [] });
  checar(p2.length === 0, "não rebaixa CRÍTICO nem repete INADIMPLENTE");
  checar(Motor.planoAtualizacao(arm.estado).length === 0, "não altera duas vezes");

  const linhas = await Motor.buscarCobrancasCliente(drv, arm, "Marcos");
  checar(linhas.length === 2 && linhas[0].vencimento > linhas[1].vencimento, "cobranças do cliente, mais nova primeiro");
  const venc = linhas.find((l) => l.vencimento === D(12));
  let m = await Motor.mensagemDaCobranca(drv, arm, "Marcos", venc);
  checar(m.situacao === "Vencida" && m.texto.startsWith("Olá, Marcos!"), "mensagem avulsa");
  m = await Motor.mensagemDaCobranca(drv, arm, "Marcos", venc, "20/11/2026", true);
  checar(m.texto.includes("sem cobrança de juros") && m.texto.includes("20/11/2026"), "mensagem sem juros");

  // ---- versão rápida: dados vindos da lista, situação pelo ícone do Asaas
  class DriverRapido extends DriverFalso {
    constructor() { super(); this.abertas = []; this.detalhes = []; }
    async listarTarefasClickup(alvo) {
      const base = await super.listarTarefasClickup(alvo);
      return base.map((t) => {
        const x = TAREFAS[Number(t.url.split("/")[1])];
        if (x[0].startsWith("Zeca")) return { ...t, vencimento: null, vencimento_conhecido: false, porcentagem: "" }; // data estranha
        if (x[0].startsWith("Lucas")) return { ...t, vencimento: x[2], vencimento_conhecido: true, porcentagem: null }; // sem coluna
        return { ...t, vencimento: x[2], vencimento_conhecido: true, porcentagem: x[3], status_pagamento: x[4],
                 renovacao: x[5], renovacao_conhecida: true, status_contrato: x[6] };
      });
    }
    async lerTarefa(url) { this.abertas.push(url); return super.lerTarefa(url); }
    async buscarCobrancas(termo) {
      return (await super.buscarCobrancas(termo)).map((l) => ({ ...l, situacao_lista: ASAAS[l.indice][3] + " em 01/01/2026" }));
    }
    async detalharCobranca(l) { this.detalhes.push(l.indice); return super.detalharCobranca(l); }
  }
  const rap = new DriverRapido(), arm2 = new ArmFalso();
  const e2 = await Motor.conferir(rap, arm2);
  const por2 = Object.fromEntries(e2.resultados.map((r) => [r.nome, r]));
  const and2 = e2.resultados.find((r) => r.nome.startsWith("XyzPremios"));
  checar(and2.proxima && /Aguardando/.test(and2.proxima.situacao) && /Aguardando/.test(and2.alerta), "rápida: aviso traz a situação da mais próxima");
  checar(rap.abertas.length === 2, `rápida: abriu só 2 tarefas (data estranha + sem porcentagem): ${rap.abertas.length}`);
  checar(por2["Zeca Premios - Davi Alves Barros"].classificacao === "pago", "rápida: data estranha resolvida abrindo a tarefa");
  checar(por2["Paulo Vítor Souza Lima - Paulo Som"].classificacao === "pago", "rápida: pago pelo ícone");
  checar(por2["Sortudo da Rifa - Marcos Dantas"].classificacao === "inadimplente", "rápida: inadimplente");
  checar(JSON.stringify(rap.detalhes) === JSON.stringify([0]), `rápida: só abriu a cobrança vencida (${rap.detalhes})`);
  checar(por2["Sortudo da Rifa - Marcos Dantas"].cobrancas[0].link.includes("asaas.com/i/0"), "rápida: link do inadimplente");
  checar(JSON.stringify(e2.porcentagem.map((p) => p.nome)) === JSON.stringify(estado.porcentagem.map((p) => p.nome)), "rápida: mesma porcentagem");
  checar(JSON.stringify(Object.keys(por2).sort()) === JSON.stringify(Object.keys(por).sort()), "rápida: mesmo resultado da lenta");

  // ---- Etapa 1: vencidos -> INADIMPLENTE só pela data
  const drv1 = new DriverFalso(), arm1 = new ArmFalso();
  const et1 = await Motor.prepararStatusVencidos(drv1, arm1);
  const nomes1 = et1.plano.map((p) => p.nome.split(" ")[0]).sort();
  const nomes1b = et1.plano.filter((p) => p.motivo !== "renovacao").map((p) => p.nome.split(" ")[0]).sort();
  checar(JSON.stringify(nomes1b) === JSON.stringify(["Campeões", "Lucas", "Paulo", "Sortudo", "XyzPremios"]),
    "etapa 1: todos que venceram e não estão INADIMPLENTE: " + nomes1b);
  checar(et1.plano.filter((p) => p.motivo !== "renovacao").every((p) => p.valor_pagamento === "INADIMPLENTE" && p.nova_data === null), "etapa 1: só INADIMPLENTE, sem mexer em data");
  checar(et1.plano.find((p) => p.nome.startsWith("Campeões")).marcado_padrao === false, "etapa 1: porcentagem vem desmarcado");
  checar(et1.plano.filter((p) => p.marcado_padrao && p.motivo !== "renovacao").length === 4, "etapa 1: 4 vencidos marcados por padrão");
  checar(et1.jaInadimplentes.length === 2, "etapa 1: Zeca e Mateus já estavam INADIMPLENTE");
  checar(!et1.plano.some((p) => p.nome.startsWith("ABPremiações") && p.motivo !== "renovacao") && !et1.plano.some((p) => p.nome.startsWith("Fulano")),
    "etapa 1: não mexe em quem ainda não venceu nem em quem não tem data");
  const ren = et1.plano.filter((p) => p.motivo === "renovacao");
  const nomesRen = ren.map((p) => p.nome.split(" ")[0]).sort();
  checar(JSON.stringify(nomesRen) === JSON.stringify(["ABPremiações", "Sortudo", "XyzPremios"]),
    "renovação: só quem passou da Data de Renovação e está ATIVO: " + nomesRen);
  checar(ren.every((p) => p.campo === "Status do Contrato" && p.valor_pagamento === "RENOVAR" && p.nova_data === null && p.marcado_padrao),
    "renovação: Status do Contrato = RENOVAR, sem mexer em data, marcado");
  checar(et1.jaRenovar.length === 2, "renovação: RENOVAR e FINALIZADO ficam de fora (Zeca e Campeões)");
  checar(et1.conferiuRenovacao === true, "renovação conferida");
  checar(drv1.alteracoes.length === 0, "etapa 1: só prepara, não altera nada sozinha");
  const soCob = await Motor.prepararStatusVencidos(new DriverFalso(), new ArmFalso(), { tipo: "cobrancas" });
  checar(soCob.plano.length === 5 && soCob.plano.every((p) => p.motivo !== "renovacao"), "checar cobranças: só vencimento → INADIMPLENTE");
  const soCon = await Motor.prepararStatusVencidos(new DriverFalso(), new ArmFalso(), { tipo: "contratos" });
  checar(soCon.plano.length === 3 && soCon.plano.every((p) => p.motivo === "renovacao"), "checar contratos: só renovação → RENOVAR");
  checar(et1.plano.length === soCob.plano.length + soCon.plano.length, "atualização geral = cobranças + contratos");
  for (const [frase, tipo] of [["atualização geral", "geral"], ["checar cobranças vencidas", "cobrancas"], ["checar contratos vencidos", "contratos"],
                               ["confere os contratos que venceram", "contratos"], ["marca os vencidos como inadimplente", "cobrancas"]]) {
    const r = R.interpretarPalavrasChave(frase);
    checar(r.acao === "status_vencidos" && r.tipo === tipo, `comando: "${frase}" -> ${r.tipo}`);
  }
  checar(R.interpretarPalavrasChave("confere no asaas quem pagou").acao === "conferir", "comando: 'no asaas' não vira nome de cliente");
  const armR = new ArmFalso(); const drvR = new DriverFalso();
  await Motor.aplicar(drvR, armR, { resultados: [], porcentagem: [], atualizados: [] }, ren);
  checar(drvR.alteracoes.length === 3 && drvR.alteracoes.every((a) => a[2] === "RENOVAR" && a[3] === "Status do Contrato" && a[1] === null),
    "aplicar renovação: muda o campo Status do Contrato para RENOVAR");
  checar(arm1.estado === null, "etapa 1: não apaga a última conferência");

  // ---- procurar cliente
  const drvP = new DriverFalso(), armP = new ArmFalso();
  const achP = await Motor.procurarNoClickup(drvP, armP, "marcos");
  checar(achP.length === 1 && achP[0].nome.startsWith("Sortudo"), "procurar: acha 1 cliente pelo primeiro nome");
  const achV = await Motor.procurarNoClickup(drvP, armP, "premios");
  checar(achV.length >= 3, `procurar: palavra comum traz vários para escolher (${achV.length})`);
  const cobP = await Motor.cobrancasDoCliente(drvP, armP, achP[0].nome);
  checar(cobP.linhas.length === 2 && cobP.linhas[0].vencimento > cobP.linhas[1].vencimento, "procurar: cobranças do Asaas, mais nova primeiro");

  let parou = false;
  try { await Motor.conferir(drv, arm, { cancelado: () => true }); } catch (e) { parou = e instanceof Motor.Cancelado; }
  checar(parou, "botão parar interrompe");

  console.log(falhas ? `\n${falhas} FALHA(S)` : "\nTodos os testes da lógica passaram.");
  process.exit(falhas ? 1 : 0);
})();
