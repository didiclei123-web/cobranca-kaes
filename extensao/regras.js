/*
 * Regras de negócio: datas, nomes, correspondência ClickUp x Asaas, mensagens
 * e entendimento de comandos por palavras-chave. Não mexe em navegador.
 * Datas são guardadas como texto "AAAA-MM-DD" (fácil de comparar e salvar).
 */
(function (raiz) {
  "use strict";

  const PALAVRAS_GENERICAS = new Set([
    "premios", "premio", "premiacoes", "premiacao", "rifa", "rifas", "acoes", "acao",
    "sorte", "sorteio", "sorteios", "mensalista", "asaas", "ltda", "the", "dos", "das",
    "de", "da", "do", "e", "loco", "brasil", "oficial",
  ]);

  // ------------------------------------------------------------------ texto
  function semAcento(txt) {
    return String(txt || "").normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
  }

  function capitalizar(p) {
    return p ? p.charAt(0).toUpperCase() + p.slice(1).toLowerCase() : p;
  }

  // ------------------------------------------------------------------ datas
  const pad = (n) => String(n).padStart(2, "0");

  function isoDe(ano, mes, dia) {
    const d = new Date(Date.UTC(ano, mes - 1, dia));
    if (d.getUTCFullYear() !== ano || d.getUTCMonth() !== mes - 1 || d.getUTCDate() !== dia) return null;
    return `${ano}-${pad(mes)}-${pad(dia)}`;
  }

  /** "20/11/26", "5/12/2026" -> "2026-11-20". Texto sem data -> null. */
  function lerData(txt) {
    if (!txt) return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(txt)) return txt;
    const m = String(txt).match(/(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
    if (!m) return null;
    let [d, mes, a] = m.slice(1).map(Number);
    if (a < 100) a += 2000;
    return isoDe(a, mes, d);
  }

  function dataBr(iso, anoCurto = false) {
    if (!iso) return "";
    const [a, m, d] = iso.split("-");
    return `${d}/${m}/${anoCurto ? a.slice(2) : a}`;
  }

  function maisUmMes(iso) {
    let [a, m, d] = iso.split("-").map(Number);
    m += 1;
    if (m > 12) { m = 1; a += 1; }
    const ultimo = new Date(Date.UTC(a, m, 0)).getUTCDate();
    return isoDe(a, m, Math.min(d, ultimo));
  }

  function hoje(agora = new Date()) {
    return `${agora.getFullYear()}-${pad(agora.getMonth() + 1)}-${pad(agora.getDate())}`;
  }

  function somarDias(iso, n) {
    const [a, m, d] = iso.split("-").map(Number);
    const x = new Date(Date.UTC(a, m - 1, d + n));
    return `${x.getUTCFullYear()}-${pad(x.getUTCMonth() + 1)}-${pad(x.getUTCDate())}`;
  }

  const DIAS_SEMANA = ["domingo", "segunda", "terca", "quarta", "quinta", "sexta", "sabado"];

  /**
   * Data como aparece na lista do ClickUp -> "AAAA-MM-DD".
   * Aceita "30/10/26", "Hoje", "Ontem", "Amanhã", "há 3 dias", "em 2 dias" e dia da semana
   * ("sexta-feira" = a próxima sexta). Retorna:
   *   { data: "AAAA-MM-DD" } | { vazia: true } | { desconhecida: true }
   */
  function lerDataLista(texto, hojeIso = hoje()) {
    const t = semAcento(String(texto || "").replace(/^\s*data de vencimento\s*:?/i, "")).replace(/\s+/g, " ").trim();
    if (!t || t === "-" || t === "–") return { vazia: true };
    const abs = lerData(t);
    if (abs) return { data: abs };
    if (t === "hoje") return { data: hojeIso };
    if (t === "ontem") return { data: somarDias(hojeIso, -1) };
    if (t === "amanha") return { data: somarDias(hojeIso, 1) };
    let m = t.match(/^ha (\d+) dias?$/);
    if (m) return { data: somarDias(hojeIso, -Number(m[1])) };
    m = t.match(/^em (\d+) dias?$/);
    if (m) return { data: somarDias(hojeIso, Number(m[1])) };
    const ds = DIAS_SEMANA.findIndex((d) => t === d || t === d + "-feira" || t === d + " feira");
    if (ds >= 0) {
      const [a, mm, dd] = hojeIso.split("-").map(Number);
      const hojeDs = new Date(Date.UTC(a, mm - 1, dd)).getUTCDay();
      return { data: somarDias(hojeIso, ((ds - hojeDs + 7) % 7) || 7) };
    }
    return { desconhecida: true };
  }

  // ------------------------------------------------------------------ nomes
  function unicos(lista) {
    const vistos = new Set(), saida = [];
    for (const t of lista) {
      const k = semAcento(t);
      if (k && !vistos.has(k)) { vistos.add(k); saida.push(t); }
    }
    return saida;
  }

  /** Termos para pesquisar o cliente no Asaas, do mais confiável ao menos. */
  function termosDeBusca(nomeClickup, mapa = {}) {
    const termos = [];
    const valor = mapa[nomeClickup];
    if (valor) termos.push(...(Array.isArray(valor) ? valor : [valor]));
    const m = nomeClickup.match(/\(\s*asaas\s*:\s*([^)]+)\)/i);
    if (m) termos.push(m[1].trim());
    for (const c of nomeClickup.matchAll(/\[([^\]]+)\]/g)) {
      if (!["mensalista", "a vista + parcelado"].includes(semAcento(c[1]))) termos.push(c[1].trim());
    }
    const limpo = nomeClickup.replace(/\([^)]*\)|\[[^\]]*\]/g, " ");
    for (let parte of limpo.split(/\s+-\s+|\//)) {
      parte = parte.replace(/\s+/g, " ").replace(/^[\s\-@]+|[\s\-@]+$/g, "");
      if (parte.length >= 3 && !PALAVRAS_GENERICAS.has(semAcento(parte))) termos.push(parte);
    }
    return unicos(termos);
  }

  /** Última tentativa: palavras soltas (resultado marcado para conferir). */
  function palavrasReserva(nomeClickup) {
    const limpo = nomeClickup.replace(/\([^)]*\)|\[[^\]]*\]|@\S+/g, " ");
    const saida = [];
    for (const p of limpo.match(/[A-Za-zÀ-ÿ]{4,}/g) || []) {
      if (!PALAVRAS_GENERICAS.has(semAcento(p)) && !saida.includes(p)) saida.push(p);
    }
    return saida;
  }

  /** "Sortudo da Rifa - Marcos Dantas" -> "Marcos". */
  function primeiroNome(nomeClickup) {
    const m = nomeClickup.match(/\(\s*asaas\s*:\s*([^)]+)\)/i);
    let base = m ? m[1] : nomeClickup.replace(/\[[^\]]*\]/g, "").split(/\s+-\s+/).pop();
    base = base.replace(/\([^)]*\)/g, "");
    const palavras = base.match(/[A-Za-zÀ-ÿ]+/g);
    return palavras ? capitalizar(palavras[0]) : nomeClickup.trim();
  }

  function classificarSituacao(situacao) {
    const s = semAcento(situacao);
    if (s.startsWith("recebida") || s.startsWith("confirmada") || s.startsWith("cobranca recebida")) return "pago";
    if (s === "vencida" || s.startsWith("vencida") || s.startsWith("cobranca vencida")) return "inadimplente";
    if (s.startsWith("aguardando")) return "aguardando";
    return "outro";
  }

  /** linhas: [{cliente, vencimento(iso), ...}] -> {status, linhas} */
  function escolherCobranca(linhas, dataAlvo) {
    if (!linhas.length) return { status: "nao_encontrado", linhas: [] };
    const naData = linhas.filter((l) => l.vencimento === dataAlvo);
    if (!naData.length) return { status: "sem_data", linhas };
    const clientes = new Set(naData.map((l) => semAcento(l.cliente)));
    return { status: clientes.size === 1 ? "ok" : "ambiguo", linhas: naData };
  }

  // ------------------------------------------------------------------ mensagens
  function montarMensagem(modelo, nome, data, link, novaData = "") {
    return modelo
      .split("[NOME DO CLIENTE]").join(nome)
      .split("[DATA DE VENCIMENTO]").join(data)
      .split("[NOVA DATA]").join(novaData)
      .split("[LINK DE COBRANÇA]").join(link);
  }

  // ------------------------------------------------------------------ comandos
  const ACOES = ["procurar_cliente", "status_vencidos", "conferir", "mensagens", "atualizar", "mensagem_cliente", "ajuda", "parar"];

  function interpretarPalavrasChave(texto) {
    const t = semAcento(texto);
    const r = { acao: null, cliente: null, data_original: null, sem_juros: false, tipo: null };
    const busca = t.match(/^(?:me\s+)?(?:procur[ae]r?|busc[ae]r?|ach[ae]r?|encontr[ae]r?|ve|ver|olh[ae]r?|mostr[ae]r?|abr[ae]r?|puxa|confere|checa)\s+(?:ai\s+)?(?:(?:a|o)\s+)?(?:ficha\s+(?:d[oa]s?\s+|de\s+)?|cliente\s+|situacao\s+(?:d[oa]\s+|de\s+)?)?(.{2,60}?)(?:\s+(?:ai|pra mim|por favor|no clickup|no asaas))*[?!.]*$/) ||
                  t.match(/^como\s+(?:ta|esta|anda|fica|que ta)\s+(?:(?:a|o)\s+)?(?:situacao\s+(?:d[oa]\s+|de\s+)?)?(.{2,60}?)[?!.]*$/) ||
                  t.match(/^(?:qual\s+)?(?:a\s+)?(?:ficha|situacao)\s+(?:d[oa]s?|de)\s+(.{2,60}?)[?!.]*$/);
    const generico = /^(?:os|as|quem|todos|todas|vencidos|inadimplentes|renovac|mensage|cobranc|lista|tudo|status|clientes|pagos|contratos?|no|na|nos|nas|em|se)\b/;
    const verbo = /\b(checa|checar|confere|conferir|verifica|verificar|ve|ver|olha|olhar|marca|marcar|atualiza|atualizar|roda|rodar|faz|fazer)\b/;
    if (/\b(para|pare|parar|cancela|cancelar|interromp)\b/.test(t) && t.split(" ").length <= 3) {
      r.acao = "parar";
    } else if (/atualizacao geral|\batualiza(r)? (tudo|geral)|\bgeral\b/.test(t) && !/asaas/.test(t)) {
      r.acao = "status_vencidos"; r.tipo = "geral";
    } else if (/\bcontratos?\b.*\b(vencid|venc[ei]|renova)|\brenovac|\brenovar\b/.test(t) && !/asaas/.test(t)) {
      r.acao = "status_vencidos"; r.tipo = "contratos";
    } else if ((verbo.test(t) || /^cobrancas? vencidas?/.test(t)) && /\bcobrancas?\s+(vencid|atrasad)/.test(t) && !/asaas/.test(t)) {
      r.acao = "status_vencidos"; r.tipo = "cobrancas";
    } else if (busca && !generico.test(busca[1].trim())) {
      r.acao = "procurar_cliente";
      r.cliente = busca[1].trim();
    } else if (/\b(ajuda|help|comandos|o que (voce|vc) faz)\b/.test(t)) {
      r.acao = "ajuda";
    } else if (/\b(atualiz|altera|marca|coloca|muda|passa|poe|bota)/.test(t) &&
               /\b(inadimpl|status|vencid|atrasad)/.test(t) && !/\bpago/.test(t) && !/asaas/.test(t)) {
      r.acao = "status_vencidos"; r.tipo = "cobrancas";
    } else if (/\b(atualiz|altera|marca|coloca|muda|empurra)/.test(t) &&
               /\b(pago|pagos|data|vencimento|porcentagem|clickup)/.test(t)) {
      r.acao = "atualizar";
    } else if (/\b(mensage(m|ns)|cobra|lembrete|texto)/.test(t)) {
      const m = (t + " ").match(/\b(?:para|pra|pro|ao)\s+(?:o |a )?([a-z0-9 ]{3,40}?)(?:,|\.|$| que | com | venc| sem )/);
      if (m && !/\b(todos|inadimplentes|vencidos|cobranca|cobrancas|clientes|eles|cada)\b/.test(m[1])) {
        r.acao = "mensagem_cliente";
        r.cliente = m[1].trim();
      } else {
        r.acao = "mensagens";
      }
    } else if (/\b(confer|verific|checa|analis|quem (pagou|nao pagou|deve|ta devendo|esta devendo)|vencid|inadimpl|relatorio|lista|devendo)/.test(t)) {
      r.acao = "conferir";
    }
    const d = lerData(texto);
    if (d) r.data_original = dataBr(d);
    r.sem_juros = /sem juros/.test(t);
    return r;
  }

  /**
   * Quão bem o nome da tarefa combina com o que a pessoa digitou (0 = nada).
   * Tolera acento, maiúscula, ordem das palavras e pedaço de palavra ("pedrinho" acha "Pedrinho Brito").
   */
  function pontuarNome(nomeTarefa, busca) {
    const n = semAcento(nomeTarefa).replace(/[^a-z0-9 ]+/g, " ");
    const b = semAcento(busca).replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
    if (!b) return 0;
    if (n.includes(b)) return 100 + b.length;
    const pal = b.split(" ").filter((w) => w.length >= 3 && !PALAVRAS_GENERICAS.has(w));
    if (!pal.length) return 0;
    const palN = n.split(/\s+/);
    let soma = 0;
    for (const w of pal) {
      if (palN.includes(w)) soma += 20;
      else if (palN.some((x) => x.startsWith(w) || (w.length >= 5 && x.includes(w)))) soma += 12;
      else return 0;                       // toda palavra digitada precisa aparecer
    }
    return soma;
  }

  const Regras = {
    semAcento, lerData, lerDataLista, somarDias, dataBr, maisUmMes, hoje, termosDeBusca, palavrasReserva, primeiroNome,
    classificarSituacao, escolherCobranca, montarMensagem, interpretarPalavrasChave, ACOES, pontuarNome,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = Regras;
  raiz.Regras = Regras;
})(typeof self !== "undefined" ? self : globalThis);
