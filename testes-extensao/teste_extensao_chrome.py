"""
Carrega a extensão num Chrome de verdade e deixa ela trabalhar nos sites falsos:
conferir -> mensagens -> atualizar (com digitação real da data) -> mensagem para cliente.
Uso: xvfb-run python testes-extensao/teste_extensao_chrome.py [caminho_do_chrome]
"""
import json
import shutil
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).parent))
import sites_falsos as SF  # noqa: E402

RAIZ = Path(__file__).resolve().parent.parent
BASE = "http://localhost:8765"
falhas = []


def checar(cond, msg):
    print(("OK   " if cond else "FALHOU ") + msg, flush=True)
    if not cond:
        falhas.append(msg)


def estado_servidor():
    with urllib.request.urlopen(BASE + "/api/estado") as r:
        return json.load(r)


# cópia da extensão com permissão para os sites falsos
ext = Path(tempfile.mkdtemp()) / "extensao"
shutil.copytree(RAIZ / "extensao", ext)
man = json.loads((ext / "manifest.json").read_text(encoding="utf-8"))
man["host_permissions"].append("http://localhost:8765/*")
(ext / "manifest.json").write_text(json.dumps(man), encoding="utf-8")

SF.iniciar(8765)
chrome = sys.argv[1] if len(sys.argv) > 1 else None

with sync_playwright() as pw:
    opcoes = dict(headless=False, args=[f"--disable-extensions-except={ext}", f"--load-extension={ext}",
                                         "--disable-background-timer-throttling", "--disable-renderer-backgrounding",
                                         "--disable-backgrounding-occluded-windows"])
    if chrome:
        opcoes["executable_path"] = chrome
    ctx = pw.chromium.launch_persistent_context(tempfile.mkdtemp(), **opcoes)
    sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event("serviceworker", timeout=20000)
    ext_id = sw.url.split("/")[2]
    print("extensão carregada:", ext_id)

    painel = ctx.new_page()
    erros = []
    painel.on("pageerror", lambda e: erros.append(str(e)))
    painel.on("console", lambda m: erros.append(m.text) if m.type == "error" else None)
    painel.on("dialog", lambda d: d.accept())  # confirma o "Alterar N tarefas?"
    painel.goto(f"chrome-extension://{ext_id}/painel.html")
    painel.wait_for_function("() => window.__painel !== undefined")
    painel.wait_for_function("() => document.querySelector('#chat').innerText.includes('Configurações')", timeout=15000)
    checar("assistente de cobranças" in painel.inner_text("#chat"), "painel abre e cumprimenta")
    checar("Configurações" in painel.inner_text("#chat"), "pede o link na primeira vez")

    # configura pelo próprio formulário
    painel.click("#abas button[data-aba=config]")
    painel.fill("#cfgUrl", BASE + "/clickup/lista")
    painel.fill("#cfgAsaas", BASE)
    painel.fill("#cfgMapa", '"Lucas show premiações": "Lucas Andrade de Sousa",')
    painel.click("#salvarConfig")
    painel.wait_for_function("() => document.querySelector('#cfgAviso').textContent.includes('Salvo')")
    checar(True, "configurações salvas pelo formulário")

    from datetime import date
    import calendar

    def mais1(d):
        a_, m_ = (d.year + (d.month == 12), d.month % 12 + 1)
        return date(a_, m_, min(d.day, calendar.monthrange(a_, m_)[1]))

    def esperar_fim(limite=400000):
        painel.wait_for_function("() => window.__painel.S.ocupado === true", timeout=10000)
        try:
            painel.wait_for_function("() => window.__painel.S.ocupado === false", timeout=limite)
        except Exception:
            print("TIMEOUT. Abas:", [p.url for p in ctx.pages])

    def aplicar_tudo_marcado():
        painel.click("#aplicar")
        esperar_fim(180000)

    # ================= ETAPA 1a: checar cobranças vencidas (só pela data)
    painel.click("#abas button[data-aba=conversa]")
    ab0 = estado_servidor()["aberturas"]["tarefas"]
    painel.fill("#cmd", "checar cobranças vencidas")
    painel.press("#cmd", "Enter")
    esperar_fim()
    ab1 = estado_servidor()["aberturas"]["tarefas"] - ab0
    plano1 = painel.evaluate("window.__painel.S.plano.map(p => [p.nome, p.valor_pagamento, p.nova_data, p._marcado, p.motivo])")
    checar(not any(p[4] == "renovacao" for p in plano1), "checar cobranças: não mistura contratos")
    nomes1 = sorted(p[0].split(" ")[0] for p in plano1)
    checar(nomes1 == ["Campeões", "Lucas", "Paulo", "Sortudo", "XyzPremios"], f"checar cobranças: separou os vencidos não marcados: {nomes1}")
    checar(all(p[1] == "INADIMPLENTE" and p[2] is None for p in plano1), "checar cobranças: só INADIMPLENTE, sem mexer em data")
    checar([p[3] for p in plano1 if p[0].startswith("Campeões")] == [False], "checar cobranças: porcentagem veio desmarcado")
    checar(ab1 == 1, f"checar cobranças: abriu só 1 tarefa (data estranha): {ab1}")
    checar(estado_servidor()["alteracoes"] == [], "checar cobranças: nada alterado antes de aplicar")
    aplicar_tudo_marcado()
    t = estado_servidor()["tarefas"]
    checar(all(t[k][4] == "INADIMPLENTE" for k in ("a1", "a2", "a5", "a6")), "checar cobranças: os 4 marcados viraram INADIMPLENTE")
    checar(t["a1"][2] == SF.br(SF.D(12)) and t["a2"][2] == SF.br(SF.D(7)), "checar cobranças: datas não mudaram")
    checar(t["a7"][4] == "PAGO", "checar cobranças: porcentagem (desmarcado) não foi alterado")
    checar(t["a8"][4] == "PAGO", "checar cobranças: quem ainda não venceu não foi alterado")
    checar(all(t[k][6] == "ATIVO" for k in ("a1", "a6", "a8")), "checar cobranças: não mexeu em contratos")

    # ================= ETAPA 1b: checar contratos vencidos (botão)
    painel.click("#abas button[data-aba=conversa]")
    painel.click("#atalhos button[data-tipo=contratos]")
    esperar_fim()
    plano1b = painel.evaluate("window.__painel.S.plano.map(p => [p.nome, p.valor_pagamento, p.nova_data, p._marcado, p.motivo])")
    ren1 = sorted(p[0].split(" ")[0] for p in plano1b if p[4] == "renovacao")
    checar(len(plano1b) == len(ren1), "checar contratos: não mistura cobranças")
    checar(ren1 == ["ABPremiações", "Sortudo", "XyzPremios"], f"renovação: separou quem passou da Data de Renovação e está ATIVO: {ren1}")
    checar(all(p[1] == "RENOVAR" and p[2] is None and p[3] for p in plano1b), "renovação: RENOVAR, sem data, marcado")
    aplicar_tudo_marcado()
    t = estado_servidor()["tarefas"]
    checar(all(t[k][6] == "RENOVAR" for k in ("a1", "a6", "a8")), "renovação: Sortudo, XyzPremios e ABPremiações viraram RENOVAR")
    checar(t["a2"][6] == "ATIVO" and t["a5"][6] == "ATIVO", "renovação: quem ainda não passou da Data de Renovação continua ATIVO")
    checar(t["a7"][6] == "FINALIZADO" and t["a3"][6] == "RENOVAR", "renovação: FINALIZADO e RENOVAR ficaram como estavam")
    checar(t["a1"][5] == SF.br(SF.D(5)), "renovação: a Data de Renovação não mudou")

    # ================= Atualização Geral: já está tudo em dia
    painel.click("#abas button[data-aba=conversa]")
    n = painel.locator("#chat .bolha").count()
    painel.click("#atalhos button[data-tipo=geral]")
    esperar_fim()
    novo = "\n".join(painel.locator("#chat .bolha").all_inner_texts()[n:])
    plano_g = painel.evaluate("window.__painel.S.plano.map(p => [p.nome, p._marcado])")
    checar("cobrança(s) vencida(s)" in novo and "contrato(s)" in novo, "atualização geral: confere cobranças e contratos")
    checar("já estavam como INADIMPLENTE/CRÍTICO: " in novo and "Sortudo da Rifa" in novo, "atualização geral: diz os NOMES de quem já estava marcado")
    checar([p[0].split(" ")[0] for p in plano_g] == ["Campeões"] and plano_g[0][1] is False,
           f"atualização geral: só sobrou a porcentagem, desmarcada ({plano_g})")

    # ================= ETAPA 2: conferir no Asaas (pedido informal)
    painel.click("#abas button[data-aba=conversa]")
    ab0 = estado_servidor()["aberturas"]
    ab0 = (ab0["tarefas"], ab0["cobrancas"])
    painel.fill("#cmd", "e aí, quem tá devendo?")
    inicio = time.time()
    painel.press("#cmd", "Enter")
    esperar_fim()
    print("---- CHAT ----\n" + painel.inner_text("#chat")[-1800:] + "\n--------------", flush=True)
    estado = painel.evaluate("window.__painel.S.estado")
    checar(estado is not None, "conferência terminou")
    por = {r["nome"]: r for r in (estado or {}).get("resultados", [])}
    checar(por.get("Sortudo da Rifa - Marcos Dantas", {}).get("classificacao") == "inadimplente", "vencido = inadimplente")
    checar(por.get("Paulo Vítor Souza Lima - Paulo Som", {}).get("classificacao") == "pago", "nome diferente no Asaas = pago")
    checar(por.get("Zeca Premios - Davi Alves Barros", {}).get("classificacao") == "pago", "cartão confirmado = pago")
    checar(por.get("[Luiz Augusto] Mateus Moura Viana [Mensalista]", {}).get("busca") == "sem_data", "sem cobrança na data")
    checar(por.get("Lucas show premiações", {}).get("classificacao") == "pago", "achado pelo quadro de nomes")
    checar(por.get("XyzPremios - Anderson Silva Gomes", {}).get("classificacao") == "nao_encontrado", "remarcado = não encontrado (não assume)")
    checar(len(por) == 6, f"6 vencidos conferidos (achou {len(por)})")
    checar([p["nome"] for p in estado["porcentagem"]] == ["Campeões da Pista - Daniel Alves de Souza Filho"], "porcentagem")
    checar(estado["sem_data"] == ["Fulano Premios"], "tarefa sem data")
    link = por["Sortudo da Rifa - Marcos Dantas"]["cobrancas"][0]["link"]
    checar(link.endswith("/i/c1fatura"), "pegou o link da fatura: " + link)
    chat = painel.inner_text("#chat")
    checar("XyzPremios" in chat and "conferir pessoalmente" in chat and SF.br(SF.D(3)) in chat,
           "avisa na conversa o não encontrado, com a cobrança mais próxima")
    ab = estado_servidor()["aberturas"]
    print(f"     conferência levou {time.time() - inicio:.0f}s; abriu {ab['tarefas'] - ab0[0]} tarefa(s) e {ab['cobrancas'] - ab0[1]} cobrança(s)")
    checar(ab["tarefas"] - ab0[0] == 1, "etapa 2: só abriu 1 tarefa (data estranha)")
    checar(ab["cobrancas"] - ab0[1] == 1, "etapa 2: só abriu 1 cobrança (a vencida, para o link)")

    # Atualizar já vem pronto
    plano2 = painel.evaluate("window.__painel.S.plano.map(p => [p.nome, p.valor_pagamento, p.nova_data])")
    nomes2 = sorted(p[0].split(" ")[0] for p in plano2)
    checar(nomes2 == ["Campeões", "Lucas", "Paulo", "Zeca"], f"etapa 2: Atualizar já pronto com quem pagou + porcentagem: {nomes2}")
    checar(all(p[1] == "PAGO" and p[2] for p in plano2), "etapa 2: todos PAGO com data nova")
    checar(not any(p[0].startswith(("Sortudo", "XyzPremios", "[Luiz")) for p in plano2),
           "etapa 2: inadimplente já marcado e não encontrados ficam de fora")
    painel.click("#abas button[data-aba=atualizar]")
    painel.locator("#listaAtualizar .cartao", has_text="Lucas show").locator("input").uncheck()
    aplicar_tudo_marcado()
    t = estado_servidor()["tarefas"]
    checar(t["a2"][4] == "PAGO" and t["a2"][2] == SF.br(mais1(SF.D(7))), f"Paulo: PAGO e +1 mês digitado de verdade ({t['a2'][2]})")
    checar(t["a3"][4] == "PAGO" and t["a3"][2] == SF.br(mais1(SF.D(38))), "Zeca: PAGO e +1 mês")
    checar(t["a7"][4] == "PAGO" and t["a7"][2] == SF.br(mais1(SF.D(12))), "Campeões (porcentagem): PAGO e +1 mês")
    checar(t["a5"][4] == "INADIMPLENTE" and t["a5"][2] == SF.br(SF.D(2)), "Lucas (desmarcado): continua como estava")
    checar(t["a1"][4] == "INADIMPLENTE" and t["a1"][2] == SF.br(SF.D(12)), "Sortudo (não pagou): continua INADIMPLENTE, data igual")
    checar(t["a6"][2] == SF.br(SF.D(7)), "XyzPremios (não encontrado): data não mudou")
    checar(painel.inner_text("#listaAtualizar").count("✓ feito") == 3, "3 marcados como feitos na tela")

    # ================= mensagens
    painel.click("#abas button[data-aba=conversa]")
    painel.click("#atalhos button[data-cmd=mensagens]")
    painel.wait_for_function("() => window.__painel.S.mensagens.length > 0")
    txt = painel.inner_text("#listaMensagens")
    checar("Olá, Marcos!" in txt and "/i/c1fatura" in txt and SF.br(SF.D(12)) in txt, "mensagem com nome, data e link")

    # ---------------- mensagem para cliente com 'sem juros'
    painel.click("#abas button[data-aba=conversa]")
    painel.fill("#cmd", "mensagem pro Marcos, venceu 20/11/2026, sem juros")
    painel.press("#cmd", "Enter")
    painel.wait_for_function("() => document.querySelectorAll('#chat .bolha .acoes button.primario').length > 0 && !window.__painel.S.ocupado",
                             timeout=60000)
    painel.locator("#chat .bolha .acoes button.primario").last.click()
    painel.wait_for_function("() => window.__painel.S.mensagens[0] && window.__painel.S.mensagens[0].texto.includes('sem cobrança de juros')",
                             timeout=60000)
    m = painel.evaluate("window.__painel.S.mensagens[0].texto")
    checar("20/11/2026" in m and SF.br(SF.D(12)) in m and "/i/c1fatura" in m, "mensagem sem juros com data original e nova")

    # ================= procurar cliente
    def pedir(frase, espera_js, limite=150000):
        painel.click("#abas button[data-aba=conversa]")
        n = painel.locator("#chat .bolha").count()
        painel.fill("#cmd", frase)
        painel.press("#cmd", "Enter")
        painel.wait_for_function("() => window.__painel.S.ocupado === true", timeout=10000)
        painel.wait_for_function("() => window.__painel.S.ocupado === false", timeout=limite)
        return "\n".join(painel.locator("#chat .bolha").all_inner_texts()[n:])

    novo = pedir("procura o Sortudo aí", None)
    checar("Sortudo da Rifa - Marcos Dantas" in novo and "Status do Pagamento: INADIMPLENTE" in novo and "Status do Contrato: RENOVAR" in novo,
           "procurar: mostra a ficha do ClickUp (pagamento e contrato atualizados)")
    checar("Cobranças no Asaas" in novo and "Vencida" in novo and SF.br(SF.D(12)) in novo, "procurar: mostra as cobranças do Asaas")
    checar("Mensagem da cobrança de " + SF.br(SF.D(12)) in novo, "procurar: oferece a mensagem da cobrança vencida")
    novo = pedir("procura premios", None)
    checar("clientes parecidos" in novo and "Qual deles" in novo, "procurar: com vários parecidos, pergunta qual")
    novo = pedir("procura o Beltrano Inexistente", None)
    checar("Não achei" in novo and "Procurar direto no Asaas" in novo, "procurar: quando não acha, avisa e oferece o Asaas")

    # ================= conferência de ontem -> Gerar mensagens confere de novo antes (caso do Francisco)
    painel.evaluate("""async () => { const S = window.__painel.S; S.estado.data = '2000-01-01'; S.mensagens = [];
                                     await window.__painel.Arm.salvarEstado(S.estado); }""")
    painel.click("#abas button[data-aba=conversa]")
    n = painel.locator("#chat .bolha").count()
    painel.click("#atalhos button[data-cmd=mensagens]")
    painel.wait_for_function("() => window.__painel.S.ocupado === true", timeout=10000)
    painel.wait_for_function("() => window.__painel.S.ocupado === false && window.__painel.S.mensagens.length > 0", timeout=400000)
    novo = "\n".join(painel.locator("#chat .bolha").all_inner_texts()[n:])
    checar("Vou conferir de novo antes de gerar as mensagens" in novo, "conferência antiga: avisa e confere de novo antes")
    checar(painel.evaluate("window.__painel.S.estado.data") == painel.evaluate("Regras.hoje()"), "conferência antiga: virou conferência de hoje")
    checar("Inadimplentes: Sortudo da Rifa" in novo, "conferência: lista os nomes dos inadimplentes")
    checar(any(m.startswith("Olá, Marcos!") for m in painel.evaluate("window.__painel.S.mensagens.map(m => m.texto)")),
           "conferência antiga: mensagens geradas com os dados de hoje")
    # botão de mensagem em cada inadimplente nos Resultados
    painel.evaluate("window.__painel.S.mensagens = []")
    painel.click("#abas button[data-aba=resultados]")
    painel.locator("#listaResultados .cartao", has_text="Sortudo").get_by_text("✉️ Mensagem").click()
    painel.wait_for_function("() => window.__painel.S.mensagens.length === 1")
    checar(painel.evaluate("window.__painel.S.mensagens[0].texto").startswith("Olá, Marcos!"), "resultados: botão ✉️ Mensagem do cliente")

    abas_trabalho = [p.url for p in ctx.pages if p.url.startswith(BASE)]
    checar(len(abas_trabalho) == 1, f"usou uma única aba de trabalho em todas as ações (abas: {len(abas_trabalho)})")
    painel.screenshot(path=str(RAIZ / "testes-extensao" / "painel_teste.png"))
    reais = [e for e in erros if "Failed to load resource" not in e]
    checar(not reais, "sem erros no console do painel" + (": " + " | ".join(reais[:3]) if reais else ""))
    ctx.close()

print(f"\n{len(falhas)} FALHA(S)" if falhas else "\nExtensão testada de ponta a ponta: tudo certo.")
sys.exit(1 if falhas else 0)
