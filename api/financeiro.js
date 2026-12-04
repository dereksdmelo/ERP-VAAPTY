/**
 * /api/financeiro — a área restrita (0021)
 *
 *   ?recurso=conta         GET · POST · PATCH ?id=
 *   ?recurso=categoria     GET · POST · PATCH ?id=
 *   ?recurso=lancamento    GET ?competencia=&conta_id= · POST · PATCH ?id= · DELETE ?id=
 *   ?recurso=importar      POST { conta_id, linhas }   a aba Lançamentos colada
 *   ?recurso=dre           GET ?competencia=           por categoria + rentabilidade = lucro
 *   ?recurso=carros        GET ?competencia=           o estoque cruzado com os lançamentos
 *   ?recurso=funcionario   GET · POST · PATCH ?id=
 *   ?recurso=vale          GET ?competencia= · POST · PATCH ?id=
 *   ?recurso=folha         GET ?competencia= · PUT     salário + comissão + bonificação − vales
 *   ?recurso=pendencias    GET                         tudo que pede ação, num lugar só (0066)
 *   ?recurso=saldos        GET                         o saldo de hoje de cada conta (0070)
 *   ?recurso=lancamento&acao=transferir  POST { de, para, valor, data }   duas linhas, Transferência
 *   ?recurso=ano           GET ?ano=                  os doze meses do fechamento lado a lado
 *   ?recurso=recebimentos  GET ?competencia= · POST ?acao=automatico|casar|explicar · DELETE ?id=   (0067)
 *
 * Quem decide o acesso é a RLS (e_financeiro): esta função só repassa
 * o token. Para quem não é do financeiro, o banco devolve lista vazia
 * e recusa escrita — e a tela nem mostra o destino, porque /api/perfil
 * entrega o sinalizador `financeiro`.
 *
 * Esta é a 12ª função. A vaga veio do api/config.js, que virou
 * ?recurso=config em api/perfil.js.
 */

const URL_BASE = (process.env.SUPABASE_URL || "").replace(/\/+$/, "");
const ANON = process.env.SUPABASE_ANON_KEY || "";

const tokenDe = (req) => {
  const h = String((req.headers && req.headers.authorization) || "");
  return /^Bearer\s+\S+/.test(h) ? h : null;
};
const cab = (tok, extra) => ({ apikey: ANON, Authorization: tok, "Content-Type": "application/json", ...extra });
const REP = { Prefer: "return=representation" };
const base = (t) => `${URL_BASE}/rest/v1/${t}`;
const RX_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const texto = (v) => { const s = String(v == null ? "" : v).trim(); return s === "" ? null : s; };
const decimal = (v) => {
  let s = String(v == null ? "" : v).trim().replace(/^R\$\s*/, "");
  if (s === "" || s === "-") return null;
  if (s.indexOf(",") >= 0) s = s.replace(/\./g, "").replace(",", ".");
  else if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, "");
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};
// dd/mm/aaaa, aaaa-mm-dd, ou o serial do Excel (45293 = 02/01/2024).
const dataISO = (v) => {
  const s = String(v == null ? "" : v).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/.exec(s);
  if (m) return `${m[3].length === 2 ? "20" + m[3] : m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  if (/^\d{5}$/.test(s)) {
    const d = new Date(Date.UTC(1899, 11, 30) + Number(s) * 86400000);
    return d.toISOString().slice(0, 10);
  }
  return null;
};
const hojeAqui = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
const competenciaDe = (v) => { const d = dataISO(v); return d ? `${d.slice(0, 8)}01` : null; };
// O primeiro dia do mês seguinte a uma competência ("2026-10-01" → "2026-11-01").
const proximoMes = (comp) => { const y = Number(comp.slice(0, 4)), m = Number(comp.slice(5, 7)); return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`; };
// Os tipos da linha de custo do carro (enum custo_tipo) que um pedaço de título pode ter.
const TIPOS_CUSTO_OK = ["quitacao", "debitos", "cautelar", "transporte", "reparo", "juros", "documentacao", "deducao", "comissao_externa", "outro"];
const fimDoMes = (comp) => {
  const [a, m] = comp.split("-").map(Number);
  const u = new Date(Date.UTC(a, m, 0)).getUTCDate();
  return `${comp.slice(0, 8)}${String(u).padStart(2, "0")}`;
};

async function supa(url, opcoes) {
  let r;
  try { r = await fetch(url, opcoes); }
  catch (e) { const erro = new Error("Não consegui falar com o banco."); erro.status = 502; throw erro; }
  const corpo = await r.text();
  let dado = null;
  try { dado = corpo ? JSON.parse(corpo) : null; } catch (e) {}
  if (!r.ok) {
    let msg = (dado && (dado.message || dado.hint || dado.details)) || "O banco recusou a operação.";
    /* **Erro de banco não é mensagem para gente** (decisão 46). Até
     * 30/09/2026 a tela do financeiro mostrava, em laranja e sem mais
     * nada, "duplicate key value violates unique constraint
     * fin_favorecido_nome" -- verdadeiro, inútil, e sem dizer o que
     * fazer. Quem lê isso não sabe se perdeu o arquivo, se pode tentar
     * de novo, nem o que quebrou. */
    const uni = /duplicate key value violates unique constraint "?([a-z_]+)"?/i.exec(String(msg));
    if (uni) {
      const ONDE = {
        fin_favorecido_nome: "já existe um fornecedor com esse nome",
        fin_favorecido_doc: "já existe um fornecedor com esse CNPJ/CPF",
        fin_lancamento_chave: "esse movimento do banco já foi importado",
        fin_lancamento_conta_fixa_mes: "essa conta fixa já tem um lançamento nesse mês",
        fin_orcamento_cat: "essa categoria já foi orçada neste mês",
        fin_recibo_numero: "esse número de recibo já existe",
      };
      msg = (ONDE[uni[1]] || `um registro repetido barrou a gravação (${uni[1]})`) +
        ". Nada foi gravado nesta chamada; o que já entrou antes continua lá.";
    }
    const erro = new Error(String(msg));
    erro.status = r.status === 401 ? 401 : 502;
    throw erro;
  }
  /* O PostgREST devolve no máximo 1.000 linhas por chamada, mesmo com
   * `limit=100000` na URL — e o financeiro tem passado de 4.000 lançamentos.
   * Quem soma saldo, fluxo e fechamento em cima de uma lista cortada erra
   * sem aviso (varredura de 08/11/2026). Lista que veio cheia (1.000) pede as
   * páginas seguintes até esvaziar, com teto de 30. Só leitura, e só quando
   * a URL não pediu um `limit` menor que a página. */
  const metodo = String((opcoes && opcoes.method) || "GET").toUpperCase();
  const lim = /[?&]limit=(\d+)/.exec(url);
  if (metodo === "GET" && Array.isArray(dado) && dado.length === 1000 && !/[?&]offset=/.test(url) && (!lim || Number(lim[1]) > 1000)) {
    for (let pg = 1; pg < 30; pg++) {
      let r2;
      try { r2 = await fetch(`${url}${url.indexOf("?") >= 0 ? "&" : "?"}offset=${pg * 1000}`, opcoes); }
      catch (e) { const erro = new Error("Não consegui falar com o banco."); erro.status = 502; throw erro; }
      if (!r2.ok) break;
      let mais = [];
      try { mais = JSON.parse(await r2.text()); } catch (e) {}
      if (!Array.isArray(mais) || !mais.length) break;
      dado = dado.concat(mais);
      if (mais.length < 1000) break;
    }
  }
  return dado;
}
async function corpoDe(req) {
  let c = req.body;
  if (c && typeof Buffer !== "undefined" && Buffer.isBuffer(c)) c = c.toString("utf8");
  if (typeof c === "string") { try { c = JSON.parse(c); } catch (e) { c = null; } }
  return c && typeof c === "object" ? c : null;
}
const um = (r) => (Array.isArray(r) ? r[0] : r) || null;
const semAcentoS = (t) => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const recusado = (res, msg) => res.status(403).json({ erro: msg || "Sem acesso ao financeiro." });

/* ------------------ cadastros simples ------------------ */

function cadastro(tabela, campos, ordem) {
  return async function (req, res, tok) {
    if (req.method === "GET") {
      const lista = await supa(`${base(tabela)}?select=*&order=${ordem}`, { headers: cab(tok) });
      return res.status(200).json({ lista: lista || [] });
    }
    if (req.method === "POST" || req.method === "PATCH") {
      const c = await corpoDe(req);
      if (!c) return res.status(400).json({ erro: "Corpo vazio ou fora do formato JSON." });
      const linha = {};
      campos.forEach(([k, conv]) => { if (c[k] !== undefined) linha[k] = conv(c[k]); });
      if (!Object.keys(linha).length) return res.status(400).json({ erro: "Nada para gravar." });
      if (req.method === "POST") {
        const r = await supa(base(tabela), { method: "POST", headers: cab(tok, REP), body: JSON.stringify(linha) });
        if (!um(r)) return recusado(res);
        return res.status(201).json({ ok: true, item: um(r) });
      }
      const id = String(req.query.id || "");
      if (!RX_ID.test(id)) return res.status(400).json({ erro: "id inválido." });
      const r = await supa(`${base(tabela)}?id=eq.${id}`, { method: "PATCH", headers: cab(tok, REP), body: JSON.stringify(linha) });
      if (!um(r)) return recusado(res);
      return res.status(200).json({ ok: true, item: um(r) });
    }
    res.setHeader("Allow", "GET, POST, PATCH");
    return res.status(405).json({ erro: "Use GET, POST ou PATCH." });
  };
}

const bool = (v) => !!v;
const inteiro = (v) => Math.trunc(Number(v) || 0);
const GRUPOS = ["despesa", "receita", "negociacao", "retirada", "transferencia", "saldo"];
const grupo = (v) => (GRUPOS.indexOf(String(v)) >= 0 ? String(v) : "despesa");
const idOuNulo = (v) => (RX_ID.test(String(v || "")) ? String(v) : null);

/**
 * O CNPJ ou CPF que o extrato do Itaú já traz na descrição.
 *
 * "PIX ENVIADO BARBOSA CONSULTORIA LTDA 62.762.461/0001-59" carrega o
 * documento de graça. É a chave certa para o cadastro de favorecidos:
 * o nome vem escrito de um jeito no extrato e de outro no contrato, o
 * documento não muda.
 */
const docNa = (desc) => {
  const t = String(desc || "");
  const cnpj = /(\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2})/.exec(t);
  if (cnpj) return cnpj[1].replace(/\D/g, "");
  const cpf = /(\d{3}\.\d{3}\.\d{3}-\d{2})/.exec(t);
  return cpf ? cpf[1].replace(/\D/g, "") : null;
};
// O nome, sem o verbo do banco e sem o documento.
const nomeNa = (desc) => {
  const t = String(desc || "")
    .replace(/\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}/g, "")
    .replace(/\d{3}\.\d{3}\.\d{3}-\d{2}/g, "")
    .replace(/^\s*(PIX\s+(ENVIADO|RECEBIDO)|TED\s*(RECEBIDA|ENVIADA)?|DOC|TRANSFERENCIA|TRANSFER[ÊE]NCIA|PAGAMENTO)\s*/i, "")
    .replace(/\d{2}\/\d{2}/g, "")
    .replace(/\s+/g, " ").trim();
  return t.length >= 3 ? t.slice(0, 120) : null;
};
const documento = (v) => { const d = String(v || "").replace(/\D/g, ""); return d ? d : null; };

const favorecido = cadastro("fin_favorecido",
  [["nome", texto], ["documento", documento], ["tipo", texto], ["observacao", texto], ["ativo", bool]],
  "nome.asc");

// `tipo` e `descricao` (0070): a caixinha da gaveta e o caixa da casa
// do Derek são contas como o Itaú, só que sem extrato.
const tipoConta = (v) => (String(v) === "dinheiro" ? "dinheiro" : String(v) === "cartao" ? "cartao" : "banco");
const conta = cadastro("fin_conta",
  [["nome", texto], ["banco", texto], ["empresa", texto], ["saldo_inicial", (v) => decimal(v) || 0],
   ["saldo_inicial_em", dataISO], ["ativa", bool], ["tipo", tipoConta], ["descricao", texto],
   // O cartão de crédito (0131): o ciclo da fatura e quem a paga.
   ["dia_fechamento", (v) => (v === "" || v == null ? null : Math.min(31, Math.max(1, inteiro(v))))],
   ["dia_vencimento", (v) => (v === "" || v == null ? null : Math.min(31, Math.max(1, inteiro(v))))],
   ["limite", (v) => (v === "" || v == null ? null : decimal(v))], ["conta_pagadora_id", idOuNulo]], "nome.asc");
const TIPOS_CUSTO = ["receita", "variavel", "fixa", "fora"];
const tipoCusto = (v) => (TIPOS_CUSTO.indexOf(String(v)) >= 0 ? String(v) : "fixa");
const categoria = cadastro("fin_categoria",
  [["nome", texto], ["grupo", grupo], ["no_dre", bool], ["ordem", inteiro], ["ativa", bool],
   ["pede_funcionario", bool], ["tipo_custo", tipoCusto], ["pai_id", idOuNulo], ["codigo", texto], ["pede_investidor", bool]], "ordem.asc,nome.asc");
// Centros de custo (0158): o financeiro inteiro pode separar por eles; o DRE filtra.
const centroCusto = cadastro("fin_centro_custo",
  [["nome", texto], ["codigo", texto], ["ordem", inteiro], ["ativo", bool], ["observacao", texto]], "ordem.asc,nome.asc");
const funcionarioCad = cadastro("fin_funcionario",
  [["nome", texto], ["salario_base", (v) => decimal(v) || 0], ["negociador_id", idOuNulo], ["ativo", bool]], "nome.asc");
/* JUNTAR E TIRAR PESSOA DA FOLHA (0117, 07/11/2026, o Derek: "duplicou
 * tudo as pessoas… e não dá pra excluir, não dá pra arrumar").
 * POST ?acao=juntar {fica, sai}: tudo que aponta para quem sai passa para
 * quem fica (lançamento, rateio, vale, folha, ficha) e quem sai é apagado
 * — pela `fin_juntar_funcionario`, que confere o financeiro no banco.
 * DELETE ?id=: só apaga quem não tem nada pendurado; com lançamento,
 * vale ou folha, a resposta manda juntar ou desativar. */
async function funcionario(req, res, tok) {
  const acao = String(req.query.acao || "");
  if (req.method === "POST" && acao === "juntar") {
    const c = await corpoDe(req);
    const fica = idOuNulo(c && c.fica), sai = idOuNulo(c && c.sai);
    if (!fica || !sai || fica === sai) return res.status(400).json({ erro: "Escolha as duas pessoas: a que fica e a que sai." });
    try {
      const r = await supa(`${URL_BASE}/rest/v1/rpc/fin_juntar_funcionario`, { method: "POST", headers: cab(tok),
        body: JSON.stringify({ p_fica: fica, p_sai: sai }) });
      return res.status(200).json({ ok: true, movidos: r });
    } catch (e) {
      const m = String(e.message || e);
      if (/fin_funcionario_nome|duplicate/i.test(m)) return res.status(409).json({ erro: "Já existe outra pessoa na folha com esse nome." });
      return res.status(/financeiro/i.test(m) ? 403 : 400).json({ erro: m.slice(0, 200) });
    }
  }
  if (req.method === "DELETE") {
    const id = idOuNulo(req.query.id);
    if (!id) return res.status(400).json({ erro: "id inválido." });
    const conta = async (t) => {
      const r = await fetch(`${base(t)}?select=id&funcionario_id=eq.${id}&limit=1`, { headers: cab(tok) });
      const l = await r.json().catch(() => []);
      return Array.isArray(l) ? l.length : 0;
    };
    const [l, v, f, ra] = await Promise.all([conta("fin_lancamento"), conta("fin_vale"), conta("fin_folha"), conta("fin_rateio")]);
    if (l || v || f || ra) {
      return res.status(409).json({ erro: "Essa pessoa tem lançamento, vale ou folha gravada. Use \"juntar com\" (se for a mesma pessoa de outra linha) ou desative." });
    }
    await supa(`${base("colaborador")}?fin_funcionario_id=eq.${id}`, { method: "PATCH", headers: cab(tok, { Prefer: "return=minimal" }),
      body: JSON.stringify({ fin_funcionario_id: null }) }).catch(() => null);
    const r = await supa(`${base("fin_funcionario")}?id=eq.${id}`, { method: "DELETE", headers: cab(tok, REP) });
    if (!um(r)) return recusado(res);
    return res.status(200).json({ ok: true });
  }
  if (req.method === "PATCH" && req.query.id) {
    // Renomear para um nome já usado bate no índice único (0021): diga isso.
    try { return await funcionarioCad(req, res, tok); }
    catch (e) {
      if (/fin_funcionario_nome|duplicate/i.test(String(e.message || ""))) return res.status(409).json({ erro: "Já existe outra pessoa na folha com esse nome — use \"juntar com\"." });
      throw e;
    }
  }
  return funcionarioCad(req, res, tok);
}

/* ------------------ lançamentos ------------------ */

const TIPOS_NEG = ["pagto_cliente", "quitacao", "debitos", "pagto_lojista", "reembolso", "outro"];
const SITUACOES = ["aberto", "efetivado", "cancelado"];
const CAMPOS_LANC = "*,fin_categoria(id,nome,grupo,no_dre,pede_funcionario,pede_investidor),fin_conta_fixa(id,nome)," +
  "fin_conta(id,nome,empresa),fin_favorecido(id,nome,documento),estoque(id,veiculo(placa,marca_modelo)),fin_funcionario(id,nome),fin_investidor(id,nome)," +
  "fin_rateio(id,valor,categoria_id,estoque_id,tipo_negociacao,funcionario_id,descricao)";

/**
 * Como um lançamento se reparte, para quem soma.
 *
 * Sem rateio, ele é uma parte só: a categoria do cabeçalho. Com
 * rateio, são as linhas do rateio MAIS o que sobrou, que continua na
 * categoria do cabeçalho — dinheiro rateado pela metade não pode
 * sumir da soma.
 *
 * O sinal vem do lançamento (débito ou crédito, nunca os dois) e vale
 * para todas as partes; por isso `fin_rateio.valor` é sempre positivo.
 */
function partesDe(l) {
  const cred = Number(l.credito) || 0, deb = Number(l.debito) || 0;
  const sinal = cred > 0 ? 1 : -1;
  const total = cred + deb;
  const rateios = Array.isArray(l.fin_rateio) ? l.fin_rateio : [];
  const partes = rateios.map((r) => ({
    valor: sinal * (Number(r.valor) || 0),
    categoria_id: r.categoria_id, estoque_id: r.estoque_id,
    tipo_negociacao: r.tipo_negociacao, funcionario_id: r.funcionario_id,
  }));
  const usado = rateios.reduce((t, r) => t + (Number(r.valor) || 0), 0);
  const sobra = Math.round((total - usado) * 100) / 100;
  if (!rateios.length || sobra > 0) {
    partes.push({
      valor: sinal * (rateios.length ? sobra : total),
      categoria_id: l.categoria_id, estoque_id: l.estoque_id,
      tipo_negociacao: l.tipo_negociacao, funcionario_id: l.funcionario_id,
    });
  }
  return partes;
}

// "Pagto cliente Uno_AYL0614" → a placa e a parte do negócio. É a
// convenção da planilha; quem escrever descrição de outro jeito só
// perde o vínculo automático, que dá para fazer à mão.
const placaNa = (desc) => {
  const m = /([A-Z]{3})[-_ ]?([0-9][A-Z0-9][0-9]{2})\b/i.exec(String(desc || "").toUpperCase());
  return m ? (m[1] + m[2]).toUpperCase() : null;
};
// "Pagto cliente Uno_AYL0614 (2ª parte)" → "pagto cliente uno": sem
// placa, sem número, sem parêntese. É a chave da memória de categoria.
const normDesc = (d) => String(d || "").toLowerCase()
  .replace(/[a-z]{3}[-_ ]?[0-9][a-z0-9][0-9]{2}\b/g, "").replace(/\(.*?\)/g, "")
  .replace(/[\d.,/]+/g, "").replace(/[^a-zà-ú ]/g, " ").replace(/\s+/g, " ").trim();
const tipoNegNa = (desc) => {
  const d = String(desc || "").toLowerCase();
  if (/reembolso/.test(d)) return "reembolso";
  if (/quita/.test(d)) return "quitacao";
  if (/d[eé]bito|ipva|multa|licenc/.test(d)) return "debitos";
  if (/lojista/.test(d)) return "pagto_lojista";
  if (/cliente/.test(d)) return "pagto_cliente";
  return null;
};

function linhaLancamento(c, tok) {
  const l = {};
  if (c.conta_id !== undefined) l.conta_id = idOuNulo(c.conta_id);
  if (c.data !== undefined) l.data = dataISO(c.data);
  if (c.competencia !== undefined) l.competencia = competenciaDe(c.competencia);
  if (c.categoria_id !== undefined) l.categoria_id = idOuNulo(c.categoria_id);
  if (c.descricao !== undefined) l.descricao = texto(c.descricao);
  if (c.debito !== undefined) l.debito = Math.abs(decimal(c.debito) || 0);
  if (c.credito !== undefined) l.credito = Math.abs(decimal(c.credito) || 0);
  if (c.estoque_id !== undefined) l.estoque_id = idOuNulo(c.estoque_id);
  if (c.tipo_negociacao !== undefined) l.tipo_negociacao = TIPOS_NEG.indexOf(String(c.tipo_negociacao)) >= 0 ? c.tipo_negociacao : null;
  if (c.funcionario_id !== undefined) l.funcionario_id = idOuNulo(c.funcionario_id);
  if (c.conciliado !== undefined) l.conciliado = !!c.conciliado;
  if (c.situacao !== undefined && SITUACOES.indexOf(String(c.situacao)) >= 0) l.situacao = c.situacao;
  if (c.vencimento !== undefined) l.vencimento = dataISO(c.vencimento);
  if (c.favorecido !== undefined) l.favorecido = texto(c.favorecido);
  if (c.observacao !== undefined) l.observacao = texto(c.observacao);
  if (c.revisar !== undefined) l.revisar = !!c.revisar;
  if (c.favorecido_id !== undefined) l.favorecido_id = idOuNulo(c.favorecido_id);
  // Investidores e centros de custo (0158).
  if (c.investidor_id !== undefined) l.investidor_id = idOuNulo(c.investidor_id);
  if (c.centro_custo_id !== undefined) l.centro_custo_id = idOuNulo(c.centro_custo_id);
  return l;
}

async function lancamento(req, res, tok) {
  if (req.method === "GET") {
    const comp = competenciaDe(req.query.competencia) || competenciaDe(hojeAqui());
    const conta = idOuNulo(req.query.conta_id);
    // Por data do movimento (o extrato), não por competência: é assim
    // que se confere contra o banco. A competência é filtro à parte.
    const porData = String(req.query.por || "") !== "competencia";
    const f = porData
      ? `&data=gte.${comp}&data=lte.${fimDoMes(comp)}`
      : `&competencia=eq.${comp}`;
    // Só o que passou no banco: título em aberto tem tela própria, e
    // misturado aqui viraria saldo que o banco não tem.
    const lista = await supa(
      // O `id` desempata (27/11/2026, o vídeo do financeiro: escolher o carro numa linha a fazia pular para baixo de
      // outra). As linhas de uma importação nascem com o MESMO `criado_em`; no empate o banco devolve na ordem física, e
      // toda linha atualizada vai para o fim do grupo — a linha saía debaixo do cursor de quem a estava preenchendo.
      `${base("fin_lancamento")}?select=${CAMPOS_LANC}&situacao=eq.efetivado${conta ? `&conta_id=eq.${conta}` : ""}${f}&order=data.asc,criado_em.asc,id.asc&limit=2000`,
      { headers: cab(tok) });
    // O título a que cada linha do banco se refere (07/11/2026): o que foi
    // ligado — à mão ou pela importação — fica cancelado apontando a linha.
    await anexarTitulos(tok, lista || []);
    /* O saldo que entra no mês: o saldo de ABERTURA da conta mais o que
     * se moveu entre a abertura e o começo do mês.
     *
     * A abertura é digitada pelo financeiro (15/10/2026: "quer começar
     * do valor que começou o mês"). `saldo_inicial` é o saldo no COMEÇO
     * do dia `saldo_inicial_em`, e o que veio antes dele não entra na
     * conta — é histórico importado que nunca foi conferido, e foi ele
     * que deixou o saldo de outubro em −27 mil com o banco positivo.
     * Mês anterior à abertura não tem saldo: `saldo_anterior` vai nulo e
     * a tela diz por quê. */
    let saldoAnterior = null, abertura = null;
    if (conta && porData) {
      const ct = um(await supa(`${base("fin_conta")}?select=saldo_inicial,saldo_inicial_em&id=eq.${conta}`, { headers: cab(tok) }));
      const inicio = ct && ct.saldo_inicial_em ? String(ct.saldo_inicial_em).slice(0, 10) : null;
      abertura = { data: inicio, valor: ct ? Number(ct.saldo_inicial) || 0 : 0 };
      if (!inicio || comp >= inicio) {
        const antes = await supa(`${base("fin_lancamento")}?select=debito,credito&situacao=eq.efetivado&conta_id=eq.${conta}` +
          `${inicio ? `&data=gte.${inicio}` : ""}&data=lt.${comp}&limit=100000`, { headers: cab(tok) });
        saldoAnterior = abertura.valor +
          (antes || []).reduce((t, x) => t + (Number(x.credito) || 0) - (Number(x.debito) || 0), 0);
      }
    }
    // Sugestão de categoria para o que está sem: a categoria mais usada
    // nas descrições iguais (sem números, sem placa). É o que o BPO
    // faria de cabeça — "Facebook" é sempre MKT — só que sem digitar.
    const semCat = (lista || []).filter((l) => !l.categoria_id);
    const sugestoes = {};
    if (semCat.length) {
      const hist = await supa(`${base("fin_lancamento")}?select=descricao,categoria_id&categoria_id=not.is.null&order=criado_em.desc&limit=5000`, { headers: cab(tok) });
      const conta = {};
      (hist || []).forEach((h) => {
        const k = normDesc(h.descricao); if (!k) return;
        conta[k] = conta[k] || {}; conta[k][h.categoria_id] = (conta[k][h.categoria_id] || 0) + 1;
      });
      semCat.forEach((l) => {
        const k = normDesc(l.descricao); const c = conta[k]; if (!c) return;
        sugestoes[l.id] = Object.keys(c).sort((a, b) => c[b] - c[a])[0];
      });
    }
    return res.status(200).json({ competencia: comp, lancamentos: lista || [], saldo_anterior: saldoAnterior, abertura, sugestoes, truncado: (lista || []).length >= 20000 });
  }
  // A transferência tem o próprio ramo, mais abaixo: sem esta exceção o POST genérico a atendia
  // antes e recusava com "Escolha a conta" (achado de 08/11/2026).
  if (req.method === "POST" && String(req.query.acao || "") !== "transferir") {
    const c = await corpoDe(req);
    if (!c) return res.status(400).json({ erro: "Corpo vazio ou fora do formato JSON." });
    const l = linhaLancamento(c, tok);
    const aberto = l.situacao === "aberto";
    // Título em aberto ainda não tem banco; a data provisória é o
    // vencimento, e a real chega quando o extrato o efetivar.
    if (aberto) {
      if (!l.vencimento) return res.status(400).json({ erro: "Informe o vencimento." });
      if (!l.data) l.data = l.vencimento;
    } else if (!l.conta_id) {
      return res.status(400).json({ erro: "Escolha a conta." });
    }
    if (!l.data) return res.status(400).json({ erro: "Informe a data." });
    if (!l.competencia) l.competencia = competenciaDe(l.data);
    if (!(l.debito > 0) && !(l.credito > 0)) return res.status(400).json({ erro: "Informe débito ou crédito." });
    if (l.debito > 0 && l.credito > 0) return res.status(400).json({ erro: "Um lançamento é débito ou crédito, não os dois." });
    l.origem = "manual";
    const r = await supa(base("fin_lancamento"), { method: "POST", headers: cab(tok, REP), body: JSON.stringify(l) });
    if (!um(r)) return recusado(res);
    return res.status(201).json({ ok: true, lancamento: um(r) });
  }
  /* TRANSFERÊNCIA ENTRE CONTAS (0070). O dinheiro da caixinha sai de um
   * saque no banco; sem isto seriam dois lançamentos digitados à mão, e
   * o segundo é o que ninguém lembra. São duas linhas — sai de uma conta,
   * entra na outra — na categoria Transferência (fora do DRE: mudar
   * dinheiro de lugar não é receita nem despesa), amarradas pelo
   * `grupo_id`.
   *
   * Quando o extrato do banco trouxer o saque, a segunda rede da
   * importação (decisão 29: mesma conta, data e valor) o reconhece como
   * já lançado e não duplica. */
  if (req.method === "POST" && String(req.query.acao || "") === "transferir") {
    const c = await corpoDe(req) || {};
    const de = idOuNulo(c.de), para = idOuNulo(c.para);
    const valor = Math.abs(decimal(c.valor) || 0);
    const data = dataISO(c.data) || hojeAqui();
    if (!de || !para) return res.status(400).json({ erro: "Escolha a conta de onde sai e para onde vai." });
    if (de === para) return res.status(400).json({ erro: "As duas contas são a mesma." });
    if (!(valor > 0)) return res.status(400).json({ erro: "Informe o valor." });
    const [cats, cts] = await Promise.all([
      supa(`${base("fin_categoria")}?select=id&grupo=eq.transferencia&order=ordem&limit=1`, { headers: cab(tok) }),
      supa(`${base("fin_conta")}?select=id,nome&id=in.(${de},${para})`, { headers: cab(tok) }),
    ]);
    const nomeDe = ((cts || []).find((x) => x.id === de) || {}).nome || "outra conta";
    const nomePara = ((cts || []).find((x) => x.id === para) || {}).nome || "outra conta";
    const catId = (um(cats) || {}).id || null;
    const obs = texto(c.descricao);
    const grupo = (typeof crypto !== "undefined" && crypto.randomUUID) ? crypto.randomUUID() : null;
    const linha = (contaId, deb, cred, desc) => ({
      conta_id: contaId, data, competencia: competenciaDe(data), categoria_id: catId,
      descricao: desc, debito: deb, credito: cred, situacao: "efetivado", conciliado: true,
      origem: "manual", observacao: obs, grupo_id: grupo,
    });
    const r = await supa(base("fin_lancamento"), { method: "POST", headers: cab(tok, REP), body: JSON.stringify([
      linha(de, valor, 0, `Transferência para ${nomePara}`),
      linha(para, 0, valor, `Transferência de ${nomeDe}`),
    ]) });
    if ((r || []).length !== 2) return recusado(res);
    return res.status(201).json({ ok: true });
  }

  if (req.method === "PATCH" && String(req.query.acao || "") === "lote") {
    // Vários de uma vez: aplicar sugestões de categoria, conciliar o mês.
    const c = await corpoDe(req);
    const itens = c && Array.isArray(c.itens) ? c.itens.slice(0, 500) : [];
    if (!itens.length) return res.status(400).json({ erro: "Nada para atualizar." });
    let ok = 0;
    for (const it of itens) {
      if (!RX_ID.test(String(it.id || ""))) continue;
      const l = linhaLancamento(it, tok); delete l.conta_id;
      if (!Object.keys(l).length) continue;
      const r = await supa(`${base("fin_lancamento")}?id=eq.${it.id}`, { method: "PATCH", headers: cab(tok, REP), body: JSON.stringify(l) });
      if (um(r)) ok += 1;
    }
    return res.status(200).json({ ok: true, atualizados: ok });
  }
  if (req.method === "PATCH") {
    const id = String(req.query.id || "");
    if (!RX_ID.test(id)) return res.status(400).json({ erro: "id inválido." });
    const c = await corpoDe(req);
    if (!c) return res.status(400).json({ erro: "Corpo vazio ou fora do formato JSON." });
    const l = linhaLancamento(c, tok);
    if (!Object.keys(l).length) return res.status(400).json({ erro: "Nada para atualizar." });
    /* MUDAR A COMPETÊNCIA DE UMA LINHA DE CONTA FIXA (03/12/2026, a Amanda pelo suporte: o aluguel pago em 09/11
     * é o de outubro, e trocar a competência dava "registro repetido"). Só cabe uma linha viva por conta fixa e
     * mês (0096), e outubro já tinha o título PREVISTO da mesma conta, em aberto. Esse previsto é exatamente o
     * que esta linha paga: ele sai de cena ligado a ela, como no "título → é este". Se o que está lá é outro
     * pagamento de verdade, a recusa diz qual é. */
    let absorvido = null;
    if (l.competencia) {
      const at = um(await supa(`${base("fin_lancamento")}?select=id,conta_fixa_id,competencia,situacao&id=eq.${id}`, { headers: cab(tok) }).catch(() => []));
      if (at && at.conta_fixa_id && at.situacao !== "cancelado" && String(at.competencia).slice(0, 10) !== String(l.competencia).slice(0, 10)) {
        const la = await supa(`${base("fin_lancamento")}?select=id,descricao,data,situacao&conta_fixa_id=eq.${at.conta_fixa_id}` +
          `&competencia=eq.${String(l.competencia).slice(0, 10)}&situacao=neq.cancelado&id=neq.${id}`, { headers: cab(tok) }).catch(() => []) || [];
        const real = la.filter((x) => x.situacao !== "aberto")[0];
        if (real) {
          const d = String(real.data || "").slice(0, 10).split("-").reverse().join("/");
          return res.status(409).json({ erro: `Essa conta fixa já tem um pagamento nesse mês: "${real.descricao}", de ${d}. ` +
            "Mude a competência daquele primeiro, ou use \"desfazer\" nesta linha para soltá-la da conta fixa." });
        }
        for (const x of la) {
          await supa(`${base("fin_lancamento")}?id=eq.${x.id}&situacao=eq.aberto`, { method: "PATCH", headers: cab(tok),
            body: JSON.stringify(at.situacao === "efetivado" ? { situacao: "cancelado", extrato_id: id, conta_fixa_id: null } : { situacao: "cancelado", conta_fixa_id: null }) });
          absorvido = x.descricao;
        }
      }
    }
    const r = await supa(`${base("fin_lancamento")}?id=eq.${id}`, { method: "PATCH", headers: cab(tok, REP), body: JSON.stringify(l) });
    if (!um(r)) return recusado(res);
    // A DESPESA DO CARRO NA CONCILIAÇÃO VIRA CUSTO DO CARRO (27/11/2026, o Derek: "quando fizesse a conciliação
    // bancária e selecionasse a despesa referente ao carro, já fosse as despesas pro carro e constasse na
    // rentabilidade"). Linha do banco que saiu (débito, efetivada), em Negociação, com o carro e a parte "Custo do
    // carro" (`outro`), sem item do contrato: vira uma linha de estoque_custo já paga — o mesmo "Atribuir ao carro"
    // dos títulos (0134). Quitação, débitos e cliente NÃO: esses já estão no contrato do carro e casariam duas vezes.
    // Trocar o carro de uma linha já atribuída leva o custo junto. Falha não desfaz o que foi gravado.
    let custo = null, aviso = null, ligado = null;
    if (l.estoque_id !== undefined || l.tipo_negociacao !== undefined || l.categoria_id !== undefined) {
      try {
        const t = um(await supa(`${base("fin_lancamento")}?select=*,fin_rateio(id),fin_categoria(grupo)&id=eq.${id}`, { headers: cab(tok) }));
        const k = String((t && t.item_contrato) || "");
        if (t && t.atribuido_ao_carro && k.startsWith("custo:") && t.estoque_id) {
          const cid = idOuNulo(k.slice(6));
          if (cid) await supa(`${base("estoque_custo")}?id=eq.${cid}&estoque_id=neq.${t.estoque_id}`, { method: "PATCH", headers: cab(tok),
            body: JSON.stringify({ estoque_id: t.estoque_id }) });
        } else if (t && !k && t.estoque_id && t.situacao === "efetivado" && Number(t.debito) > 0 && t.tipo_negociacao === "outro" &&
            !(t.fin_rateio || []).length && t.fin_categoria && t.fin_categoria.grupo === "negociacao") {
          custo = await atribuirAoCarro(tok, t, t.estoque_id, t.categoria_id);
        } else if (t && !k && t.estoque_id && t.situacao === "efetivado" && !t.dividido_em && !(t.fin_rateio || []).length &&
            ["pagto_cliente", "pagto_lojista", "quitacao", "debitos"].indexOf(t.tipo_negociacao) >= 0) {
          /* A LINHA DO BANCO ACHA O TÍTULO DO CONTRATO (27/11/2026, a Amanda pelo suporte: "já foi conciliado no
           * extrato mas ainda consta pendente" — o Siena MGX1133 com o "Pagar ao cliente" aberto ao lado do PIX).
           * Escolhido o carro e a parte, um título do contrato em aberto, do mesmo carro, parte e lado, vira esta
           * linha; se ela for menor, é a baixa parcial e o título fica com o resto. Mais de um título, ou linha
           * maior que o título: não liga, fica para o "título" da linha. */
          const saida = Number(t.debito) > 0;
          const ts = await supa(`${base("fin_lancamento")}?select=*&estoque_id=eq.${t.estoque_id}&situacao=eq.aberto` +
            `&tipo_negociacao=eq.${t.tipo_negociacao}&item_contrato=not.is.null&${saida ? "debito" : "credito"}=gt.0&limit=3`, { headers: cab(tok) }) || [];
          const valL = (Number(t.debito) || 0) + (Number(t.credito) || 0);
          const tt = ts.length === 1 ? ts[0] : null;
          const valT = tt ? (Number(tt.debito) || 0) + (Number(tt.credito) || 0) : 0;
          if (tt && Math.abs(valT - valL) < 0.01) { await ligarLinhaAoTitulo(tok, t, tt); ligado = { titulo: tt.descricao, parcial: false }; }
          else if (tt && valL < valT) {
            await parteDoTitulo(tok, tt, valL, null, t.id);
            ligado = { titulo: tt.descricao, parcial: true, falta: Math.round((valT - valL) * 100) / 100 };
          }
        }
      } catch (x) { aviso = x.message; }
    }
    const fim = custo || ligado ? um(await supa(`${base("fin_lancamento")}?select=*&id=eq.${id}`, { headers: cab(tok) })) || um(r) : um(r);
    return res.status(200).json({ ok: true, lancamento: fim, custo: custo || undefined, ligado: ligado || undefined, absorvido: absorvido || undefined, aviso: aviso || undefined });
  }
  if (req.method === "DELETE") {
    const id = String(req.query.id || "");
    if (!RX_ID.test(id)) return res.status(400).json({ erro: "id inválido." });
    // Linha do banco que era um título reconhecido: o título volta a aberto antes de a linha sair,
    // senão ele ficaria cancelado para sempre, sem rastro (varredura de 08/11/2026).
    try { await soltarTitulos(tok, id); } catch (e) {}
    const r = await supa(`${base("fin_lancamento")}?id=eq.${id}`, { method: "DELETE", headers: cab(tok, REP) });
    if (!um(r)) return recusado(res);
    return res.status(200).json({ ok: true });
  }
  res.setHeader("Allow", "GET, POST, PATCH, DELETE");
  return res.status(405).json({ erro: "Use GET, POST, PATCH ou DELETE." });
}

/**
 * A aba Lançamentos colada: Data | Competência | Tipo pgt | Descrição |
 * Débito | Crédito. Categoria que não existe é criada como despesa;
 * "Saldo" vira o saldo inicial da conta, não lançamento. A chave
 * data+descrição+valor impede o mesmo movimento entrar duas vezes —
 * colar o mês de novo só acrescenta o que faltava.
 */
async function importar(req, res, tok) {
  if (req.method !== "POST") { res.setHeader("Allow", "POST"); return res.status(405).json({ erro: "Use POST." }); }
  const c = await corpoDe(req);
  if (!c) return res.status(400).json({ erro: "Corpo vazio ou fora do formato JSON." });
  const contaId = idOuNulo(c.conta_id);
  if (!contaId) return res.status(400).json({ erro: "Escolha a conta." });
  const linhas = Array.isArray(c.linhas) ? c.linhas : [];
  if (!linhas.length) return res.status(400).json({ erro: "Nenhuma linha." });
  if (linhas.length > 1500) return res.status(400).json({ erro: "Cole no máximo 1.500 linhas por vez." });
  // `conferir` não grava nada: diz o que entraria e o que já existe.
  const soConferir = String(req.query.acao || "") === "conferir";

  const cats = await supa(`${base("fin_categoria")}?select=id,nome,grupo`, { headers: cab(tok) });
  const catPor = {};
  (cats || []).forEach((x) => { catPor[x.nome.toLowerCase()] = x; });
  const nomesNovos = Array.from(new Set(linhas.map((l) => texto(l.categoria)).filter((n) => n && !catPor[n.toLowerCase()])));
  if (nomesNovos.length) {
    const criadas = await supa(base("fin_categoria"), {
      method: "POST", headers: cab(tok, REP),
      body: JSON.stringify(nomesNovos.map((n) => ({ nome: n, grupo: "despesa", no_dre: true, ordem: 50 }))),
    });
    (criadas || []).forEach((x) => { catPor[x.nome.toLowerCase()] = x; });
  }

  // as placas, para ligar ao estoque
  const placas = Array.from(new Set(linhas.map((l) => placaNa(l.descricao)).filter(Boolean)));
  const estoquePorPlaca = {};
  if (placas.length) {
    const est = await supa(`${base("estoque")}?select=id,veiculo!inner(placa)&veiculo.placa=in.(${placas.join(",")})`, { headers: cab(tok) });
    (est || []).forEach((e) => { const p = e.veiculo && e.veiculo.placa; if (p && !estoquePorPlaca[p]) estoquePorPlaca[p] = e.id; });
  }

  // Os investidores com documento (0158): o PIX dele é aporte ou resgate, na conta do capital.
  const invPorDoc = {};
  const capitalCat = (um(await supa(`${base("fin_categoria")}?select=id&pede_investidor=eq.true&limit=1`, { headers: cab(tok) }).catch(() => [])) || {}).id || null;
  ((await supa(`${base("fin_investidor")}?select=id,documento,centro_custo_id&ativo=eq.true`, { headers: cab(tok) }).catch(() => [])) || [])
    .forEach((x) => { const d = String(x.documento || "").replace(/\D/g, ""); if (d.length >= 11) invPorDoc[d] = x; });
  // Memória de categoria para o que vier sem "Tipo pgt".
  const hist = await supa(`${base("fin_lancamento")}?select=descricao,categoria_id&categoria_id=not.is.null&order=criado_em.desc&limit=5000`, { headers: cab(tok) });
  const memoria = {};
  (hist || []).forEach((h) => { const k = normDesc(h.descricao); if (k && !memoria[k]) memoria[k] = h.categoria_id; });

  // Os títulos em aberto, para o casamento automático. Só valor e
  // vencimento — nome de favorecido no extrato do banco raramente bate
  // com o que se digitou, e casar por nome erraria mais que acertaria.
  const abertos = await supa(
    `${base("fin_lancamento")}?select=id,debito,credito,vencimento,descricao,favorecido,conta_id,conta_fixa_id,categoria_id,competencia,` +
    `favorecido_id,funcionario_id,estoque_id,tipo_negociacao,observacao,item_contrato,investidor_id,centro_custo_id,juros_ref,fin_conta_fixa(nome,favorecido,valor_livre)&situacao=eq.aberto&uniao_id=is.null&limit=2000`,
    { headers: cab(tok) });
  const casados = [];
  const usados = {};
  const diasEntre = (a, b) => Math.abs((Date.parse(a) - Date.parse(b)) / 86400000);
  // Uma janela de sete dias: boleto pago no dia seguinte ao vencimento
  // é a regra, não a exceção. Mais que isso começa a casar coisa
  // diferente que por acaso tem o mesmo valor.
  const casar = (data, deb, cred) => {
    const cand = (abertos || []).filter((t) =>
      !usados[t.id] &&
      // Título marcado para sair de OUTRA conta (a caixinha, por
      // exemplo) não é pago por este extrato, por mais que o valor bata.
      (!t.conta_id || t.conta_id === contaId) &&
      Math.abs((Number(t.debito) || 0) - deb) < 0.005 &&
      Math.abs((Number(t.credito) || 0) - cred) < 0.005 &&
      t.vencimento && diasEntre(t.vencimento, data) <= 7);
    // Dois títulos do mesmo valor na mesma semana: não dá para saber
    // qual é, e chutar é pior que deixar para a pessoa.
    return cand.length === 1 ? cand[0] : null;
  };
  /* A CONTA FIXA QUE VARIA (07/11/2026, o Derek: "o sistema pode
   * reconhecer automaticamente qual é — QUANDO RECONHECER DEVE FICAR
   * EVIDENCIADO PARA CONFERIR"). A luz prevista em 1.100 sai 1.087: o
   * valor exato não casa. Aqui, só para título de conta fixa: valor a
   * até 25% do previsto, data a até 10 dias do vencimento e um sinal de
   * que é ela — a categoria que a descrição do banco costuma ter, ou o
   * nome da conta fixa escrito na descrição. Um candidato só; e sempre
   * com `revisar`, que a tela mostra em amarelo até alguém conferir. */
  const palavras = (t) => semAcentoS(t).toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 4);
  const casarFixa = (data, deb, cred, desc, catId) => {
    const v = deb || cred;
    const pd = palavras(desc);
    const cand = (abertos || []).filter((t) => {
      if (usados[t.id] || !t.conta_fixa_id || !t.vencimento) return false;
      if (t.conta_id && t.conta_id !== contaId) return false;
      const tv = deb ? Number(t.debito) || 0 : Number(t.credito) || 0;
      /* CONTA FIXA DE VALOR LIVRE (0130): paga uma vez por mês a um favorecido, em valor que
         muda (o cartório). Liga pelo nome do favorecido da conta, que precisa estar inteiro na
         descrição do banco, sem olhar o valor; a janela de datas é a do mês seguinte. Só vale
         para a conta que o financeiro marcou. */
      const livre = t.fin_conta_fixa && t.fin_conta_fixa.valor_livre && t.fin_conta_fixa.favorecido;
      if (livre) {
        if (!(tv > 0) && !(v > 0)) return false;
        if (diasEntre(t.vencimento, data) > 45) return false;
        const pf = palavras(t.fin_conta_fixa.favorecido);
        return pf.length > 0 && pf.every((w) => pd.indexOf(w) >= 0);
      }
      if (!(tv > 0) || Math.abs(tv - v) / tv > 0.25) return false;
      if (diasEntre(t.vencimento, data) > 10) return false;
      const nomeFixa = t.fin_conta_fixa ? t.fin_conta_fixa.nome : t.descricao;
      const pf = palavras(`${nomeFixa || ""} ${t.favorecido || ""}`);
      return (catId && t.categoria_id === catId) || pf.some((w) => pd.indexOf(w) >= 0);
    });
    return cand.length === 1 ? cand[0] : null;
  };

  // Favorecidos: o documento na descrição é a chave. Quem ainda não
  // existe é criado com o nome que o banco escreveu — e o BPO corrige
  // o nome depois, uma vez, para todos os lançamentos daquele CNPJ.
  const docs = {};
  linhas.forEach((l) => {
    const d = docNa(l.descricao);
    if (d && !docs[d]) docs[d] = nomeNa(l.descricao) || d;
  });
  const listaDocs = Object.keys(docs);
  const favPor = {};
  if (listaDocs.length) {
    const jaTem = await supa(`${base("fin_favorecido")}?select=id,documento&documento=in.(${listaDocs.join(",")})`, { headers: cab(tok) });
    (jaTem || []).forEach((f) => { favPor[f.documento] = f.id; });
    const faltam = listaDocs.filter((d) => !favPor[d]);
    /* **São DOIS índices únicos, não um.** Além do documento, a 0026
     * tem `fin_favorecido_nome` em `lower(nome)` -- e esse não é
     * parcial: vale sempre. Conferir só o documento deixava o insert
     * estourar no nome e derrubar a importação INTEIRA, com o erro cru
     * do Postgres na cara de quem estava importando
     * ("duplicate key value violates unique constraint").
     *
     * Acontece porque o extrato do Itaú TRUNCA o nome
     * ("DEPARTAMENTO DE TRANSITO DE"), então CNPJs diferentes chegam
     * com o mesmo nome. Num extrato de nove meses isso é certeza, não
     * azar -- foi assim com os 3.757 movimentos de 30/09/2026.
     *
     * O documento continua sendo a chave (decisão 28): quando o nome
     * já está tomado por OUTRO documento, quem cede é o nome, que
     * ganha o documento junto para virar único. Perder o CNPJ novo
     * seria perder a única coisa que não muda de grafia. */
    /* Lê o cadastro INTEIRO e compara em memória, de propósito. O
     * índice é `lower(nome)` mas a COLUNA guarda o original: procurar
     * por `nome=in.("departamento de transito de")` nunca acha
     * "DEPARTAMENTO DE TRANSITO DE", e foi assim que a primeira versão
     * deste conserto continuou quebrando. PostgREST não tem `in`
     * que ignore maiúscula, e montar um `or=(nome.ilike...)` com
     * centenas de nomes vindos do extrato é pedir para escapar errado
     * um nome com vírgula ou parêntese.
     *
     * O cadastro de fornecedores de uma loja tem centenas de linhas,
     * não milhões -- uma leitura inteira numa importação sai barata. */
    const tomados = {};
    if (faltam.length) {
      const todos = await supa(`${base("fin_favorecido")}?select=id,nome,documento&limit=10000`, { headers: cab(tok) });
      (todos || []).forEach((f) => { tomados[String(f.nome || "").trim().toLowerCase()] = f; });
    }
    const novos = [];
    faltam.forEach((d) => {
      const base_ = String(docs[d] || d).trim();
      const chave = base_.toLowerCase();
      const dono = tomados[chave];
      // Mesmo nome E mesmo documento seria o caso já resolvido acima;
      // aqui o nome bate e o documento não, então desambigua.
      if (dono && !dono.documento) { favPor[d] = dono.id; return; }   // cadastro sem CNPJ: aproveita
      const nome = dono ? `${base_} (${d})` : base_;
      tomados[nome.trim().toLowerCase()] = { nome, documento: d };     // segura o nome contra o resto DO LOTE
      novos.push({ nome, documento: d });
    });
    if (novos.length) {
      // Sem `on_conflict`: o índice de documento é PARCIAL (só onde o
      // documento não é nulo), e o Postgres não infere índice parcial
      // num ON CONFLICT — devolve "no unique or exclusion constraint
      // matching". As duas consultas acima já tiraram os repetidos.
      const criados = await supa(base("fin_favorecido"), {
        method: "POST", headers: cab(tok, REP), body: JSON.stringify(novos),
      });
      (criados || []).forEach((f) => { favPor[f.documento] = f.id; });
    }
  }

  // ---- a rede contra duplicidade ----
  //
  // A chave única (conta + chave_extrato) já barra o MESMO arquivo
  // importado duas vezes. Ela não barra o mesmo movimento vindo por
  // caminhos diferentes: a planilha monta a chave com a descrição, o
  // OFX com o identificador do banco — formatos distintos para o mesmo
  // PIX. E não barra o Itaú reemitindo FITID diferente para o mesmo
  // período, que alguns bancos fazem.
  //
  // Por isso a segunda rede: conta quantos movimentos com aquela DATA e
  // aquele VALOR já existem na conta, e só deixa entrar o excedente.
  // É contagem, não presença — dois PIX de R$ 100 no mesmo dia são dois
  // movimentos de verdade, e barrar o segundo apagaria dinheiro.
  const datas = linhas.map((l) => dataISO(l.data)).filter(Boolean).sort();
  const jaLa = {};
  if (datas.length) {
    /* A linha do banco que foi DIVIDIDA em títulos (0111) está
     * `cancelado`, mas o movimento existe: conta pelo valor dela. E os
     * pedaços (os títulos baixados por ela e o resto) NÃO contam — o
     * valor deles não é um movimento do banco, e consumiria por engano
     * outra linha de mesmo dia e valor. */
    const antigos = await supa(
      `${base("fin_lancamento")}?select=data,debito,credito,extrato_id&or=(situacao.eq.efetivado,dividido_em.not.is.null)&conta_id=eq.${contaId}` +
      `&data=gte.${datas[0]}&data=lte.${datas[datas.length - 1]}&limit=20000`, { headers: cab(tok) });
    (antigos || []).filter((x) => !x.extrato_id).forEach((x) => {
      const k = `${x.data}|${Number(x.debito) || 0}|${Number(x.credito) || 0}`;
      jaLa[k] = (jaLa[k] || 0) + 1;
    });
  }
  let repetidosData = 0;

  let saldoInicial = null, saldoEm = null, invalidas = 0;
  const corpo = [];
  linhas.forEach((l) => {
    const data = dataISO(l.data);
    const deb = Math.abs(decimal(l.debito) || 0), cred = Math.abs(decimal(l.credito) || 0);
    const catNome = texto(l.categoria);
    if (/^saldo/i.test(catNome || "") || /saldo anterior/i.test(String(l.descricao || ""))) {
      /* O "Saldo anterior" do banco é o saldo no FIM do dia em que ele
       * vem datado; a abertura da conta é o saldo no COMEÇO do dia
       * (decisão 58). Gravar a mesma data contaria duas vezes o que se
       * moveu nela — foi o que tirou R$ 10 mil da abertura de outubro. */
      saldoInicial = cred - deb; saldoEm = data ? somaDias(data, 1) : null; return;
    }
    /* O SALDO DO DIA NÃO É MOVIMENTO. O Itaú imprime "SALDO TOTAL
     * DISPONÍVEL DIA" ao fim de cada dia, com o saldo no campo de
     * crédito — e só "saldo anterior" era reconhecido acima. Foram 194
     * linhas e R$ 29,5 milhões de crédito que nunca entrou, marcados
     * como `cancelado` pela 0067. Não é saldo inicial também: é o
     * fim de um dia no meio do arquivo. */
    if (/^saldo (total|do dia|dispon)/i.test(String(l.descricao || "").trim())) return;
    if (!data || (!deb && !cred) || (deb && cred)) { invalidas += 1; return; }
    const cat = catNome ? catPor[catNome.toLowerCase()] : null;
    const catId = cat ? cat.id : (memoria[normDesc(l.descricao)] || null);
    const placa = placaNa(l.descricao);
    // No OFX o banco dá um identificador por movimento (FITID). É a
    // chave mais confiável que existe: dois PIX iguais no mesmo dia
    // têm FITIDs diferentes e entram os dois; o mesmo arquivo colado
    // duas vezes não duplica nada. O Itaú às vezes repete FITID em
    // lançamentos distintos, então a data e o valor entram junto.
    const fitid = texto(l.fitid);
    const chave = fitid
      ? `ofx:${fitid}|${data}|${deb}|${cred}`
      : `${data}|${String(l.descricao || "").trim().toLowerCase()}|${deb}|${cred}`;

    // Este movimento já está no sistema, por qualquer caminho? Consome
    // uma das ocorrências e sai fora.
    const kData = `${data}|${deb}|${cred}`;
    if (jaLa[kData] > 0) { jaLa[kData] -= 1; repetidosData += 1; return; }

    // Já existe um título aberto com este valor e vencimento perto?
    // Então este movimento é o pagamento dele: efetiva a MESMA linha em
    // vez de criar uma segunda, e acende `revisar`.
    /* O TÍTULO RECONHECIDO FICA GUARDADO (07/11/2026). Antes, o título
     * virava a própria linha do banco e perdia a descrição — não havia
     * como dizer "não é este". Agora a linha do banco entra como sempre
     * e herda do título categoria, competência e conta fixa; o título
     * fica `cancelado` com `extrato_id` apontando a linha (o mesmo
     * vínculo do "ligar" à mão), e `revisar` acende: "trocar" desfaz. */
    const t = casar(data, deb, cred) || casarFixa(data, deb, cred, l.descricao, catId);
    if (t) {
      usados[t.id] = true;
      casados.push({
        titulo: t,
        linha: {
          conta_id: contaId, data, competencia: t.competencia || competenciaDe(l.competencia) || competenciaDe(data),
          categoria_id: t.categoria_id || catId, descricao: texto(l.descricao) || t.descricao, debito: deb, credito: cred,
          estoque_id: t.estoque_id || (placa ? estoquePorPlaca[placa] || null : null),
          tipo_negociacao: t.tipo_negociacao || null, funcionario_id: t.funcionario_id || null,
          conta_fixa_id: t.conta_fixa_id || null, observacao: t.observacao || null, item_contrato: t.item_contrato || null,
          investidor_id: t.investidor_id || null, centro_custo_id: t.centro_custo_id || null, juros_ref: t.juros_ref || null,
          favorecido_id: t.favorecido_id || favPor[docNa(l.descricao)] || null, favorecido: t.favorecido || null,
          conciliado: true, revisar: true, origem: fitid ? "ofx" : "planilha", chave_extrato: chave,
        },
      });
      return;
    }

    // O documento de um investidor na descrição (0158): é aporte ou resgate dele.
    const inv = invPorDoc[docNa(l.descricao) || ""] || null;
    corpo.push({
      conta_id: contaId, data, competencia: competenciaDe(l.competencia) || competenciaDe(data),
      categoria_id: inv && capitalCat ? capitalCat : catId, descricao: texto(l.descricao), debito: deb, credito: cred,
      investidor_id: inv && capitalCat ? inv.id : null, centro_custo_id: inv && capitalCat ? inv.centro_custo_id || null : null,
      estoque_id: placa ? estoquePorPlaca[placa] || null : null,
      tipo_negociacao: cat && cat.grupo === "negociacao" ? (tipoNegNa(l.descricao) || "outro") : null,
      conciliado: true, origem: fitid ? "ofx" : "planilha",
      favorecido_id: favPor[docNa(l.descricao)] || null,
      chave_extrato: chave,
    });
  });

  if (soConferir) {
    return res.status(200).json({
      conferencia: true, entrariam: corpo.length, ja_existiam: repetidosData,
      casariam: casados.length, invalidas, sem_categoria: corpo.filter((x) => !x.categoria_id).length,
      de: datas[0] || null, ate: datas[datas.length - 1] || null,
    });
  }

  // Os casados vão um a um: são poucos, e cada um é um UPDATE em linha
  // diferente — não há upsert em lote que sirva.
  let conciliados = 0;
  for (const k of casados) {
    const t = k.titulo;
    // O título sai de cena ANTES de a linha nascer com a conta fixa dele:
    // o índice único (conta fixa, competência) da 0096 não aceita os dois.
    const tirou = await supa(`${base("fin_lancamento")}?id=eq.${t.id}&situacao=eq.aberto`, {
      method: "PATCH", headers: cab(tok, REP), body: JSON.stringify({ situacao: "cancelado", conta_fixa_id: null }),
    }).catch(() => null);
    if (!um(tirou)) {
      // O título já não estava aberto: a linha entra como qualquer outra
      // (no mesmo formato do lote, que exige as mesmas chaves).
      const x = k.linha;
      corpo.push({ conta_id: x.conta_id, data: x.data, competencia: x.competencia, categoria_id: x.categoria_id, descricao: x.descricao,
        debito: x.debito, credito: x.credito, estoque_id: x.estoque_id, tipo_negociacao: x.tipo_negociacao,
        investidor_id: x.investidor_id || null, centro_custo_id: x.centro_custo_id || null,
        conciliado: true, origem: x.origem, favorecido_id: x.favorecido_id, chave_extrato: x.chave_extrato });
      continue;
    }
    let nova = null;
    try {
      nova = um(await supa(`${base("fin_lancamento")}?on_conflict=conta_id,chave_extrato`, {
        method: "POST", headers: cab(tok, { Prefer: "resolution=ignore-duplicates,return=representation" }),
        body: JSON.stringify([k.linha]),
      }));
    } catch (e) { nova = null; }
    if (nova) {
      await supa(`${base("fin_lancamento")}?id=eq.${t.id}`, { method: "PATCH", headers: cab(tok), body: JSON.stringify({ extrato_id: nova.id }) });
      conciliados += 1;
    } else {
      // A linha não entrou (já estava): o título volta como estava.
      await supa(`${base("fin_lancamento")}?id=eq.${t.id}`, { method: "PATCH", headers: cab(tok),
        body: JSON.stringify({ situacao: "aberto", conta_fixa_id: t.conta_fixa_id || null }) }).catch(() => null);
      // (o item_contrato do título nunca saiu dele; nada a devolver)
    }
  }

  let inseridos = 0;
  if (corpo.length) {
    // ignore-duplicates: o que já entrou (mesma chave na mesma conta) é pulado.
    const r = await supa(`${base("fin_lancamento")}?on_conflict=conta_id,chave_extrato`, {
      method: "POST", headers: cab(tok, { Prefer: "resolution=ignore-duplicates,return=representation" }),
      body: JSON.stringify(corpo),
    });
    inseridos = (r || []).length;
  }
  let fechamentoGravado = null;
  if (decimal(c.saldo_final) != null && dataISO(c.saldo_final_em)) {
    const em = dataISO(c.saldo_final_em);
    const comp = competenciaDe(em);
    if (em === fimDoMes(comp)) {
      await supa(`${base("fin_fechamento")}?on_conflict=conta_id,competencia`, {
        method: "POST", headers: cab(tok, { Prefer: "resolution=merge-duplicates" }),
        body: JSON.stringify({ conta_id: contaId, competencia: comp, saldo_banco: decimal(c.saldo_final) }),
      });
      fechamentoGravado = comp;
    }
  }
  /* O "Saldo anterior" do arquivo só vira abertura de conta que ainda
   * NÃO tem uma. A abertura é digitada pelo financeiro e é a régua do
   * saldo inteiro; cada extrato colado por cima a trocaria pelo saldo de
   * um dia qualquer, e o caixa mudaria sem ninguém ter mexido nele. */
  if (saldoInicial != null) {
    await supa(`${base("fin_conta")}?id=eq.${contaId}&saldo_inicial_em=is.null`, {
      method: "PATCH", headers: cab(tok), body: JSON.stringify({ saldo_inicial: saldoInicial, saldo_inicial_em: saldoEm }),
    });
  }
  return res.status(201).json({
    ok: true, inseridos,
    // Duas redes, dois números: o que a chave do banco barrou e o que a
    // varredura por data e valor barrou.
    repetidos: (corpo.length - inseridos) + repetidosData,
    repetidos_chave: corpo.length - inseridos, repetidos_data: repetidosData,
    invalidas, conciliados,
    favorecidos_criados: listaDocs.filter((d) => docs[d]).length ? Object.keys(favPor).length : 0,
    categorias_criadas: nomesNovos, saldo_inicial: saldoInicial, ligados_a_carro: corpo.filter((x) => x.estoque_id).length,
    sem_categoria: corpo.filter((x) => !x.categoria_id).length, fechamento_gravado: fechamentoGravado,
  });
}

/* ------------------ fechamento / conciliação ------------------ */

/**
 * O saldo que o banco diz no fim do mês contra o que os lançamentos
 * somam. Diferença zero é mês conciliado; diferente de zero é
 * lançamento faltando ou sobrando — e o BPO precisa ver o número, não
 * só um "ok".
 */
async function fechamento(req, res, tok) {
  const comp = competenciaDe(req.query.competencia) || competenciaDe(hojeAqui());
  const contaId = idOuNulo(req.query.conta_id);
  if (!contaId) return res.status(400).json({ erro: "Escolha a conta." });
  if (req.method === "GET") {
    const [ct, movs, f] = await Promise.all([
      supa(`${base("fin_conta")}?select=saldo_inicial,saldo_inicial_em&id=eq.${contaId}`, { headers: cab(tok) }),
      supa(`${base("fin_lancamento")}?select=data,debito,credito,conciliado&situacao=eq.efetivado&conta_id=eq.${contaId}&data=lte.${fimDoMes(comp)}&limit=100000`, { headers: cab(tok) }),
      supa(`${base("fin_fechamento")}?select=*&conta_id=eq.${contaId}&competencia=eq.${comp}`, { headers: cab(tok) }),
    ]);
    // Desde a abertura, como na lista (acima).
    const ini = um(ct) && um(ct).saldo_inicial_em ? String(um(ct).saldo_inicial_em).slice(0, 10) : "";
    const saldoCalc = (um(ct) ? Number(um(ct).saldo_inicial) || 0 : 0) +
      (movs || []).filter((x) => !ini || String(x.data) >= ini).reduce((t, x) => t + (Number(x.credito) || 0) - (Number(x.debito) || 0), 0);
    const naoConciliados = (movs || []).filter((x) => !x.conciliado).length;
    const fe = um(f);
    return res.status(200).json({
      competencia: comp, saldo_calculado: saldoCalc, saldo_banco: fe ? fe.saldo_banco : null,
      diferenca: fe && fe.saldo_banco != null ? Number(fe.saldo_banco) - saldoCalc : null,
      fechado_em: fe ? fe.fechado_em : null, observacao: fe ? fe.observacao : null, nao_conciliados: naoConciliados,
    });
  }
  if (req.method === "PUT") {
    const c = await corpoDe(req);
    if (!c) return res.status(400).json({ erro: "Corpo vazio ou fora do formato JSON." });
    const linha = { conta_id: contaId, competencia: comp };
    if (c.saldo_banco !== undefined) linha.saldo_banco = decimal(c.saldo_banco);
    if (c.observacao !== undefined) linha.observacao = texto(c.observacao);
    if (c.fechar !== undefined) linha.fechado_em = c.fechar ? new Date().toISOString() : null;
    const r = await supa(`${base("fin_fechamento")}?on_conflict=conta_id,competencia`, {
      method: "POST", headers: cab(tok, { Prefer: "resolution=merge-duplicates,return=representation" }), body: JSON.stringify(linha),
    });
    if (!um(r)) return recusado(res);
    return res.status(200).json({ ok: true, fechamento: um(r) });
  }
  res.setHeader("Allow", "GET, PUT");
  return res.status(405).json({ erro: "Use GET ou PUT." });
}

/* ------------------ DRE ------------------ */

// O mesmo cálculo da tela de rentabilidade: venda − compra − custos.
// Só cautelar e comissão externa são custo da venda; todo o resto é do carro, antes da bruta (27/11/2026, a mesma
// regra do index.html: o "Outro" do Fox QHN7976 não aparecia em Deduções).
const CUSTO_DA_VENDA = ["cautelar", "comissao_externa"];
const CUSTO_DO_CARRO = { indexOf: (t) => (CUSTO_DA_VENDA.indexOf(t) >= 0 ? -1 : 0) };
function rentabilidadeDe(e) {
  const compra = Number(e.valor_compra) || 0;
  const custos = e.estoque_custo || [];
  const val = (l) => (l.realizado == null ? Number(l.previsto) || 0 : Number(l.realizado) || 0);
  const doCarro = custos.filter((l) => CUSTO_DO_CARRO.indexOf(l.tipo) >= 0).reduce((t, l) => t + val(l), 0);
  const daVenda = custos.filter((l) => CUSTO_DO_CARRO.indexOf(l.tipo) < 0).reduce((t, l) => t + val(l), 0);
  const venda = Number(e.valor_venda) || 0;
  return { venda, bruta: venda - compra - doCarro, liquida: venda - compra - doCarro - daVenda };
}
async function vendidosNoMes(tok, comp) {
  const fim = fimDoMes(comp);
  const lista = await supa(
    `${base("estoque")}?select=id,valor_compra,valor_venda,vendido_em,entrou_em,estoque_custo(tipo,previsto,realizado)` +
    `&situacao=eq.vendido&or=(and(vendido_em.gte.${comp},vendido_em.lte.${fim}),and(vendido_em.is.null,entrou_em.gte.${comp},entrou_em.lte.${fim}))&limit=1000`,
    { headers: cab(tok) });
  return lista || [];
}

async function dreMeses(req, res, tok, comp, n) {
  // Os n meses até `comp`, inclusive.
  const [a, m] = comp.split("-").map(Number);
  const meses = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(a, m - 1 - i, 1));
    meses.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`);
  }
  const [lanc, listaCats] = await Promise.all([
    supa(`${base("fin_lancamento")}?select=debito,credito,competencia,categoria_id,` +
      `fin_rateio(valor,categoria_id)&situacao=eq.efetivado&competencia=gte.${meses[0]}&competencia=lte.${comp}&limit=100000`,
      { headers: cab(tok) }),
    supa(`${base("fin_categoria")}?select=id,nome,no_dre,ordem`, { headers: cab(tok) }),
  ]);
  const catPorId = {};
  (listaCats || []).forEach((c) => { catPorId[c.id] = c; });
  const cats = {}; const totais = {}; meses.forEach((x) => { totais[x] = 0; });
  (lanc || []).forEach((l) => {
    const k = String(l.competencia).slice(0, 7) + "-01"; if (totais[k] === undefined) return;
    partesDe(l).forEach((p) => {
      const c = p.categoria_id ? catPorId[p.categoria_id] : null;
      if (!c || !c.no_dre) return;
      cats[c.id] = cats[c.id] || { id: c.id, nome: c.nome, ordem: c.ordem, por_mes: {} };
      cats[c.id].por_mes[k] = (cats[c.id].por_mes[k] || 0) + p.valor; totais[k] += p.valor;
    });
  });
  // rentabilidade de cada mês, em paralelo
  const rent = {};
  await Promise.all(meses.map(async (x) => {
    const v = await vendidosNoMes(tok, x);
    rent[x] = v.reduce((t, e) => t + rentabilidadeDe(e).liquida, 0);
  }));
  const linhas = Object.keys(cats).map((k) => cats[k]).sort((p, q) => p.ordem - q.ordem || p.nome.localeCompare(q.nome));
  const lucro = {}; meses.forEach((x) => { lucro[x] = rent[x] + totais[x]; });
  return res.status(200).json({ meses, linhas, total_despesas: totais, rentabilidade: rent, lucro });
}

/* O QUE COMPÕE CADA LINHA DO DRE (07/11/2026, o Derek: "preciso ao
 * clicar na conta abrir e mostrar os títulos que totalizam aquele valor
 * pra conferência e correção"). Os lançamentos da competência cuja PARTE
 * cai na categoria — pela mesma `partesDe` do DRE, então a soma do que
 * vem aqui é o número da linha. Os em aberto vêm junto, marcados (eles
 * não estão na linha, estão na projeção), e as contas fixas da categoria
 * que ainda não viraram título. `categoria_id=sem` é "Sem categoria". */
async function dreDetalhe(req, res, tok, comp) {
  const cid = String(req.query.categoria_id || "");
  const sem = cid === "sem";
  if (!sem && !idOuNulo(cid)) return res.status(400).json({ erro: "categoria_id inválido." });
  const [lanc, fixas] = await Promise.all([
    // O título inteiro (CAMPOS_LANC): a janela de editar do DRE é a mesma dos Títulos financeiros.
    supa(`${base("fin_lancamento")}?select=${CAMPOS_LANC}` +
      `&situacao=in.(aberto,efetivado)&competencia=eq.${comp}${filtroCentro(req.query.centro)}&order=data.asc.nullslast&limit=10000`, { headers: cab(tok) }),
    sem || filtroCentro(req.query.centro) ? Promise.resolve(null) : fixasDoMes(tok, comp).catch(() => null),
  ]);
  const itens = [];
  (lanc || []).forEach((l) => {
    const partes = partesDe(l).filter((p) => (sem ? !p.categoria_id : p.categoria_id === cid));
    if (!partes.length) return;
    const valor = Math.round(partes.reduce((t, p) => t + p.valor, 0) * 100) / 100;
    itens.push({ id: l.id, data: l.data || l.vencimento, competencia: l.competencia, descricao: l.descricao, observacao: l.observacao,
      situacao: l.situacao, valor, total: (Number(l.credito) || 0) - (Number(l.debito) || 0),
      repartido: Array.isArray(l.fin_rateio) && l.fin_rateio.length > 0, categoria_id: l.categoria_id,
      conta: l.fin_conta ? l.fin_conta.nome : null, favorecido: l.fin_favorecido ? l.fin_favorecido.nome : null,
      funcionario: l.fin_funcionario ? l.fin_funcionario.nome : null, titulo: l });
  });
  const efetivado = itens.filter((x) => x.situacao === "efetivado").reduce((t, x) => t + x.valor, 0);
  const aberto = itens.filter((x) => x.situacao === "aberto").reduce((t, x) => t + x.valor, 0);
  const fixasSem = fixas ? fixas.contas.filter((x) => x.ativo && !x.titulo && x.categoria_id === cid)
    .map((x) => ({ id: x.id, nome: x.nome, previsto: x.previsto })) : [];
  return res.status(200).json({ competencia: comp, itens, efetivado: Math.round(efetivado * 100) / 100,
    aberto: Math.round(aberto * 100) / 100, fixas_sem_titulo: fixasSem });
}

/* A PROJEÇÃO DO MÊS: o lucro de até agora mais o que ainda vai sair —
 * títulos em aberto, contas fixas sem título e a folha a lançar (ver
 * dre()). `folha` pode vir pronta: o lucro do combinado a calcula sem os
 * bônus que dependem do lucro (`lucroParaFolha`). */
async function projecaoDoMes(tok, comp, d, folhaPronta) {
    const [folha, fixas, cfg, cats] = await Promise.all([
      folhaPronta ? Promise.resolve(folhaPronta) : folhaDoMes(tok, comp).catch(() => null),
      fixasDoMes(tok, comp).catch(() => null),
      supa(`${base("fin_config")}?select=*&id=eq.1`, { headers: cab(tok) }).then(um).catch(() => null),
      supa(`${base("fin_categoria")}?select=id,nome,pede_funcionario`, { headers: cab(tok) }).catch(() => []),
    ]);
    const nomeCat = {}; (cats || []).forEach((c) => { nomeCat[c.id] = c.nome; });
    /* AS CONTAS FIXAS E A FOLHA NÃO SE SOMAM (07/11/2026, o Derek: "as
     * prévias estão conflitando… temos as prévias dos salários e as
     * prévias das contas fixas… ele não tá ligando uma com a outra").
     * Salário cadastrado como conta fixa entrava duas vezes: como "conta
     * fixa sem título" e dentro da folha prevista da mesma categoria.
     * Agora, numa categoria da folha, a conta fixa ainda sem título conta
     * como parte da folha prevista: sai dela o que a folha ainda não
     * cobriu, e não os dois. */
    const fixasPorCat = {};
    ((fixas && fixas.contas) || []).filter((x) => x.ativo && !x.titulo).forEach((x) => {
      const k = x.categoria_id || "sem"; fixasPorCat[k] = (fixasPorCat[k] || 0) + (Number(x.previsto) || 0);
    });
    /* E O QUE JÁ SAIU NA CATEGORIA ABATE A CONTA FIXA. O aluguel pago
     * pelo PIX, categorizado em Aluguel mas sem gerar o título da conta
     * fixa, aparecia no DRE (real) E na projeção (conta fixa sem título).
     * Agora o que já entrou na categoria neste mês — fora os títulos das
     * próprias contas fixas — é descontado da previsão dela. */
    const tituloFixaPorCat = {};
    ((fixas && fixas.contas) || []).filter((x) => x.ativo && x.titulo && x.categoria_id).forEach((x) => {
      tituloFixaPorCat[x.categoria_id] = (tituloFixaPorCat[x.categoria_id] || 0) + (Number(x.titulo.valor) || 0);
    });
    const fixasBruto = {};
    Object.keys(fixasPorCat).forEach((k) => {
      fixasBruto[k] = fixasPorCat[k];
      if (k === "sem") return;
      const livre = Math.max(0, (d.lancado_por_cat[k] || 0) - (tituloFixaPorCat[k] || 0));
      fixasPorCat[k] = Math.max(0, fixasPorCat[k] - livre);
    });
    /* A FOLHA POR PARTE (0097, o Derek: "uma parte é categorizada como
     * prestação de serviços, outra como comissão e outra como
     * bonificação"). A prevista é a da aba Folha: a linha salva manda;
     * sem ela, o combinado NO RITMO do mês; sem combinado, o salário
     * base. Cada parte desconta o que já entrou na categoria dela. */
    /* O DESCONTO (falta, cobrança — o vale `desconto`, 0201) reduz a folha prevista: a pessoa recebe
     * menos. Sai do salário primeiro, depois da comissão. O adiantamento (o vale que sai do caixa) não
     * reduz nada: ele é parte do pagamento e abate o que falta lançar, abaixo. */
    const pessoasFolha = [];
    const comDesconto = (fid, sal, com, bon, desc) => {
      let d = Number(desc) || 0;
      const s0 = Math.max(0, sal - d); d -= sal - s0;
      const c0 = Math.max(0, com - d);
      pessoasFolha.push({ fid, salario: s0, comissao: c0, bonificacao: bon });
    };
    ((folha && folha.linhas) || []).forEach((l) => {
      const fonte = !l.gravada && l.combinado && folha.aberto ? l.combinado.ritmo_partes : l;
      comDesconto(l.funcionario_id, Number(fonte.salario) || 0, Number(fonte.comissao) || 0, Number(fonte.bonificacao) || 0, l.descontos);
    });
    ((folha && folha.so_combinado) || []).forEach((p) => {
      comDesconto(p.funcionario_id || p.id, Number(p.salario) || 0, Number(p.comissao) || 0, Number(p.bonificacao) || 0, 0);
    });
    const prev = { salario: 0, comissao: 0, bonificacao: 0 };
    pessoasFolha.forEach((p) => { ["salario", "comissao", "bonificacao"].forEach((k) => { prev[k] += p[k]; }); });
    const catDe = { salario: cfg && cfg.folha_cat_salario, comissao: cfg && cfg.folha_cat_comissao, bonificacao: cfg && cfg.folha_cat_bonificacao };
    /* A FOLHA PAGA NUMA VEZ SÓ (08/11/2026, o Derek: a financeira baixa o pagamento
     * da pessoa inteiro como "Prestação de Serviço", mas ele já inclui a comissão, e a
     * projeção seguia prevendo a comissão). Pagamento é da PESSOA: o que ela recebeu em
     * qualquer das categorias da folha cobre primeiro o salário, depois a comissão, depois
     * a bonificação dela. O que não tem pessoa continua valendo na categoria onde caiu. */
    const catsFolha = new Set(Object.keys(catDe).map((k) => catDe[k]).filter(Boolean));
    // O vale é pagamento da pessoa: entra no que cobre salário e comissão.
    (cats || []).filter((c) => c.nome === "Vale" && c.pede_funcionario).forEach((c) => catsFolha.add(c.id));
    const alocado = { salario: 0, comissao: 0, bonificacao: 0 };
    const atribuidoPorCat = {};
    pessoasFolha.forEach((p) => {
      const porCat = (d.lancado_por_func || {})[p.fid] || {};
      // A bonificação é paga pontualmente, na categoria dela, e só abate a bonificação. Salário
      // e comissão saem juntos (vales + o principal do quinto dia útil), em qualquer das outras
      // categorias da folha: o que a pessoa recebeu ali cobre o salário e, depois, a comissão.
      let resto = 0, restoBonif = 0;
      Object.keys(porCat).forEach((c) => {
        if (!catsFolha.has(c)) return;
        atribuidoPorCat[c] = (atribuidoPorCat[c] || 0) + porCat[c];
        if (c === catDe.bonificacao && c !== catDe.salario && c !== catDe.comissao) restoBonif += porCat[c]; else resto += porCat[c];
      });
      const aB = Math.min(restoBonif, p.bonificacao); alocado.bonificacao += aB;
      // Parte das bonificações vai junto do salário: o que sobrar do pagamento principal depois
      // do salário e da comissão cobre a bonificação que ainda não foi paga à parte.
      ["salario", "comissao"].forEach((k) => { const a = Math.min(resto, p[k]); alocado[k] += a; resto -= a; });
      const aB2 = Math.min(resto, Math.max(0, p.bonificacao - aB)); alocado.bonificacao += aB2;
    });
    // Duas partes na mesma categoria dividem a conta fixa dela uma vez só.
    const fixaUsada = {};
    const partesFolha = ["salario", "comissao", "bonificacao"].map((k) => {
      const cat = catDe[k];
      // O que já tem pessoa foi distribuído acima; o resto da categoria (sem pessoa) fica nela.
      const semPessoa = cat ? Math.max(0, (d.lancado_por_cat[cat] || 0) - (atribuidoPorCat[cat] || 0)) : 0;
      const lancado = cat ? alocado[k] + semPessoa : 0;
      const falta = Math.max(0, prev[k] - lancado);
      const fixaCat = cat ? Math.max(0, (fixasPorCat[cat] || 0) - (fixaUsada[cat] || 0)) : 0;
      const daFixa = Math.min(falta, fixaCat);
      if (cat) fixaUsada[cat] = (fixaUsada[cat] || 0) + daFixa;
      return { parte: k, categoria_id: cat || null, categoria: cat ? nomeCat[cat] || "" : null,
        prevista: Math.round(prev[k] * 100) / 100, lancado: Math.round(lancado * 100) / 100,
        nas_fixas: Math.round(daFixa * 100) / 100,
        a_lancar: Math.round((falta - daFixa) * 100) / 100 };
    });
    // Sem categoria configurada, a régua antiga: tudo que pede a pessoa.
    const semConfig = !partesFolha.some((x) => x.categoria_id);
    const folhaPrevista = partesFolha.reduce((t, x) => t + x.prevista, 0);
    let folhaALancar = partesFolha.reduce((t, x) => t + x.a_lancar, 0);
    if (semConfig) {
      const fixasFolha = (cats || []).filter((c) => c.pede_funcionario).reduce((t, c) => t + (fixasPorCat[c.id] || 0), 0);
      folhaALancar = Math.max(0, folhaPrevista - (d.folha_lancada || 0) - fixasFolha);
    }
    const fixasNaoGeradas = Object.keys(fixasPorCat).reduce((t, k) => t + fixasPorCat[k], 0);
    const fixasLista = Object.keys(fixasPorCat).map((k) => ({ categoria_id: k === "sem" ? null : k, categoria: k === "sem" ? "Sem categoria" : nomeCat[k] || "—",
      valor: Math.round(fixasPorCat[k] * 100) / 100, previsto: Math.round(fixasBruto[k] * 100) / 100,
      ja_lancado: Math.round((fixasBruto[k] - fixasPorCat[k]) * 100) / 100,
      folha: partesFolha.some((x) => x.categoria_id === k) }))
      .filter((x) => x.valor > 0 || x.ja_lancado > 0)
      .sort((a, b) => b.valor - a.valor);
    return {
      em_aberto: d.em_aberto, fixas_nao_geradas: fixasNaoGeradas, fixas_por_cat: fixasLista,
      folha_prevista: folhaPrevista, folha_lancada: semConfig ? (d.folha_lancada || 0) : partesFolha.reduce((t, x) => t + x.lancado, 0),
      folha_a_lancar: folhaALancar, folha_partes: semConfig ? null : partesFolha,
      lucro_projetado: d.lucro + d.em_aberto - fixasNaoGeradas - folhaALancar,
      // O lucro que a folha usou para os bônus por lucro (`lucroParaFolha`).
      lucro_da_folha: (folha && folha.lucro) || null,
    };
}

/* OS TÍTULOS DA COMPRA E DA VENDA (0119, 07/11/2026, o Derek: "todas
 * as transações de compra e venda devem gerar títulos financeiros de cada
 * um dos itens financeiros adicionados nos contratos. Os mesmos devem ser
 * identificados um a um no extrato depois, na conciliação").
 *
 * Cada carro do estoque gera:
 *   compra:cliente   a pagar — o valor líquido ao cliente (`valor_compra`)
 *   custo:<id>       a pagar — cada linha de custo (quitação, cada
 *                    débito, cautelar, outros); o realizado, se houver,
 *                    senão o previsto
 *   venda:lojista    a receber — o valor de venda (ou a comissão, na
 *                    indicação), quando vendido
 * Todos em Negociação (fora do DRE: o efeito deles no resultado já está
 * na rentabilidade do carro, e somar de novo contaria duas vezes), com o
 * carro e a parte do negócio — é por eles que a conciliação os acha.
 *
 * O título em aberto acompanha o contrato: valor e data mudam, e o que
 * deixou de existir é cancelado. O que já passou no banco não se toca.
 * Antes de criar, procura no extrato uma linha do mesmo carro, da mesma
 * parte e do mesmo valor, ainda sem item: achando UMA, ela vira o título
 * (com `revisar`, para conferir) — é o pagamento que já foi feito.
 *
 * Só para o que entrou ou foi vendido a partir de novembro/2026 (o
 * histórico já está pago e conciliado do jeito antigo), salvo `forcar`,
 * e para o carro que já tem algum título do contrato. */
const CORTE_TITULOS = "2026-11-01";
async function sincronizarTitulosDoCarro(tok, estoqueId, forcar) {
  const id = idOuNulo(estoqueId);
  if (!id) return { ok: false };
  const [e, existentes, catNeg] = await Promise.all([
    supa(`${base("estoque")}?select=id,situacao,natureza,descricao_carro,comprado_de,entrou_em,vendido_em,valor_compra,valor_venda,` +
      `veiculo(placa,marca_modelo),comprador(nome),atendimento(cliente_nome),estoque_custo(id,tipo,descricao,previsto,realizado)&id=eq.${id}`,
      { headers: cab(tok) }).then(um),
    supa(`${base("fin_lancamento")}?select=id,situacao,item_contrato,debito,credito,vencimento,competencia,descricao` +
      `&estoque_id=eq.${id}&item_contrato=not.is.null&situacao=neq.cancelado`, { headers: cab(tok) }).then((l) => l || []),
    supa(`${base("fin_categoria")}?select=id&grupo=eq.negociacao&ativa=eq.true&order=ordem&limit=1`, { headers: cab(tok) }).then(um),
  ]);
  if (!e) return { ok: false, motivo: "carro não encontrado" };
  // As partes já pagas de um item (baixa parcial): `item#…`.
  const ex = {}, pagoParte = {};
  existentes.forEach((x) => {
    const k = String(x.item_contrato); const i = k.indexOf("#");
    if (i < 0) ex[k] = x;
    else pagoParte[k.slice(0, i)] = (pagoParte[k.slice(0, i)] || 0) + (Number(x.debito) || 0) + (Number(x.credito) || 0);
  });
  const entrou = String(e.entrou_em || "").slice(0, 10), vendeu = String(e.vendido_em || "").slice(0, 10);
  /* O corte vale por LADO (08/11/2026). Carro de outubro vendido em
   * novembro gera só a venda; ter um título da venda não pode puxar a
   * compra e os custos de outubro (que "já passou", o Derek). O lado da
   * compra só é gerido se o carro entrou depois do corte, se já tem
   * título da compra/custos, ou se foi forçado; o da venda, idem. */
  // Só o título da COMPRA marca o lado como gerido: um custo atribuído ao carro à mão (0134) num carro
  // de antes do corte não pode puxar a compra e os custos de outubro.
  const temCompra = existentes.some((x) => String(x.item_contrato).startsWith("compra:"));
  const temVenda = existentes.some((x) => String(x.item_contrato).startsWith("venda:"));
  const doCorteCompra = forcar || temCompra || (entrou && entrou >= CORTE_TITULOS);
  const doCorteVenda = forcar || temVenda || (vendeu && vendeu >= CORTE_TITULOS);
  const v = e.veiculo || { marca_modelo: e.descricao_carro };
  const carro = [v.marca_modelo, v.placa].filter(Boolean).join(" ");
  // Carro cadastrado à mão no Estoque (0200) não tem atendimento: quem vendeu fica no próprio carro.
  const cliente = (e.atendimento && e.atendimento.cliente_nome) || e.comprado_de || null;
  const comp = (d) => competenciaDe(d) || competenciaDe(hojeAqui());
  const TIPO = { quitacao: "quitacao", debitos: "debitos" };
  const quer = [];
  // Baixado (0110) saiu do pátio sem venda — repetido, teste, coisa antiga:
  // não deve nada nem a recebe nada; os títulos em aberto dele saem.
  const baixado = e.situacao === "baixado";
  if (!baixado && doCorteCompra && e.natureza !== "indicacao" && e.natureza !== "multa") {
    if (Number(e.valor_compra) > 0) quer.push({ item: "compra:cliente", debito: Number(e.valor_compra), tipo: "pagto_cliente",
      descricao: `Pagar ao cliente${cliente ? ` ${cliente}` : ""} · ${carro}`, favorecido: cliente || null, data: entrou });
    (e.estoque_custo || []).forEach((c) => {
      const val = c.realizado != null ? Number(c.realizado) || 0 : Number(c.previsto) || 0;
      if (val > 0) quer.push({ item: `custo:${c.id}`, debito: val, tipo: TIPO[c.tipo] || "outro",
        descricao: `${c.descricao || c.tipo} · ${carro}`, data: entrou });
    });
  }
  /* A RECEITA EXTRA (0165, 23/11/2026, a Amanda e o Derek): o que se cobra do lojista além do carro (as etiquetas).
   * Ela mora entre os custos com valor NEGATIVO — é o que faz toda soma de custo já descontá-la — e vira um título a
   * RECEBER do comprador, fora do DRE como o resto do carro. Vale para carro de compra, indicação ou multa. */
  if (!baixado && (doCorteCompra || doCorteVenda)) {
    (e.estoque_custo || []).filter((c) => c.tipo === "receita_extra").forEach((c) => {
      const val = Math.abs(c.realizado != null ? Number(c.realizado) || 0 : Number(c.previsto) || 0);
      const quem = (e.comprador && e.comprador.nome) || null;
      if (val > 0) quer.push({ item: `receita:${c.id}`, credito: val, tipo: "outro",
        descricao: `Receber${quem ? ` de ${quem}` : ""}: ${c.descricao || "receita extra"} · ${carro}`, favorecido: quem, data: vendeu || entrou || hojeAqui() });
    });
  }
  if (doCorteVenda && e.situacao === "vendido" && Number(e.valor_venda) > 0) {
    quer.push({ item: "venda:lojista", credito: Number(e.valor_venda), tipo: "pagto_lojista",
      descricao: e.natureza === "multa" ? `Multa contratual de ${cliente || "cliente"} · ${carro}`
        : `${e.natureza === "indicacao" ? "Comissão de indicação" : "Receber"} de ${(e.comprador && e.comprador.nome) || "lojista"} · ${carro}`,
      favorecido: e.natureza === "multa" ? cliente || null : (e.comprador && e.comprador.nome) || null, data: vendeu || hojeAqui() });
  }
  const feito = { criados: 0, atualizados: 0, cancelados: 0, achados_no_extrato: 0 };
  const querPor = {};
  for (const q of quer) {
    querPor[q.item] = true;
    const atual = ex[q.item];
    const valor = Math.round(((q.debito || q.credito) - (pagoParte[q.item] || 0)) * 100) / 100;
    if (valor <= 0.004) {
      // Pago inteiro em partes: o resto em aberto, se houver, sai.
      if (atual && atual.situacao === "aberto") {
        await supa(`${base("fin_lancamento")}?id=eq.${atual.id}&situacao=eq.aberto`, { method: "PATCH", headers: cab(tok), body: JSON.stringify({ situacao: "cancelado" }) });
        feito.cancelados += 1;
      }
      continue;
    }
    if (atual) {
      if (atual.situacao !== "aberto") continue;
      const mud = {};
      if (Math.abs(((Number(atual.debito) || 0) + (Number(atual.credito) || 0)) - valor) >= 0.005) {
        if (q.debito) mud.debito = valor; else mud.credito = valor;
      }
      if (q.data && atual.vencimento !== q.data) { mud.vencimento = q.data; mud.data = q.data; mud.competencia = comp(q.data); }
      if (atual.descricao !== q.descricao) mud.descricao = q.descricao;
      if (Object.keys(mud).length) {
        await supa(`${base("fin_lancamento")}?id=eq.${atual.id}&situacao=eq.aberto`, { method: "PATCH", headers: cab(tok), body: JSON.stringify(mud) });
        feito.atualizados += 1;
      }
      continue;
    }
    // Já passou no banco? A linha do mesmo carro, da mesma parte e do
    // mesmo valor, ainda sem item — uma só — vira este título.
    const lado = q.debito ? `&debito=eq.${valor}` : `&credito=eq.${valor}`;
    if (q.debito) q.debito = valor; else q.credito = valor;
    const noBanco = await supa(`${base("fin_lancamento")}?select=id&estoque_id=eq.${id}&tipo_negociacao=eq.${q.tipo}` +
      `&situacao=eq.efetivado&item_contrato=is.null${lado}&limit=2`, { headers: cab(tok) }).catch(() => []) || [];
    if (noBanco.length === 1) {
      await supa(`${base("fin_lancamento")}?id=eq.${noBanco[0].id}`, { method: "PATCH", headers: cab(tok),
        body: JSON.stringify({ item_contrato: q.item, revisar: true }) }).catch(() => null);
      feito.achados_no_extrato += 1;
      continue;
    }
    const data = q.data || hojeAqui();
    await supa(base("fin_lancamento"), { method: "POST", headers: cab(tok), body: JSON.stringify({
      situacao: "aberto", origem: "contrato", item_contrato: q.item, estoque_id: id, tipo_negociacao: q.tipo,
      categoria_id: catNeg ? catNeg.id : null, descricao: q.descricao, favorecido: q.favorecido || null,
      debito: q.debito || 0, credito: q.credito || 0, vencimento: data, data, competencia: comp(data),
    }) }).catch(() => null);
    feito.criados += 1;
  }
  for (const x of existentes) {
    if (String(x.item_contrato).indexOf("#") >= 0) continue;
    if (querPor[x.item_contrato] || x.situacao !== "aberto") continue;
    if (!baixado && !doCorteCompra && x.item_contrato !== "venda:lojista" && !String(x.item_contrato).startsWith("receita:")) continue;
    await supa(`${base("fin_lancamento")}?id=eq.${x.id}&situacao=eq.aberto`, { method: "PATCH", headers: cab(tok), body: JSON.stringify({ situacao: "cancelado" }) });
    feito.cancelados += 1;
  }
  return { ok: true, ...feito };
}

/* O LUCRO QUE MEDE A FOLHA (07/11/2026, o Derek: "o lucro deve ser
 * calculado sobre a previsão pra poder definir os salários que dependem
 * de lucro"). Era o lucro do que passou no banco — no meio do mês, sem o
 * aluguel e a folha pagos, ele é alto demais, e o bônus por lucro saía
 * inflado. Agora é o lucro PREVISTO: a rentabilidade, menos as despesas
 * do mês inteiro (as que passaram, os títulos em aberto, as contas fixas
 * sem título e a folha a lançar).
 *
 * Sem circularidade: a folha que entra nesta conta é a folha com o lucro
 * em ZERO — os fixos, as comissões e os bônus de venda, mas nenhum bônus
 * que dependa do lucro. É o lucro ANTES da participação, que é como se
 * paga participação.
 *
 * Dois números: `agora` (com as vendas até hoje) e `ritmo` (a
 * rentabilidade esticada até o fim do mês, as despesas do mês inteiro —
 * o ritmo não estica despesa, que já está prevista inteira). */
async function lucroParaFolha(tok, comp) {
  const d = await dreDoMes(tok, comp);
  const folha0 = await folhaDoMes(tok, comp, { lucro: { agora: 0, ritmo: 0 } });
  const pj = await projecaoDoMes(tok, comp, d, folha0);
  const hoje = hojeAqui(), fim = fimDoMes(comp);
  const aberto = hoje >= comp && hoje <= fim;
  const fator = aberto ? Number(fim.slice(8, 10)) / Math.max(1, Number(hoje.slice(8, 10))) : 1;
  const agora = Math.round(pj.lucro_projetado * 100) / 100;
  const ritmo = Math.round((agora + (d.rentabilidade || 0) * (fator - 1)) * 100) / 100;
  return { agora, ritmo, realizado: Math.round(d.lucro * 100) / 100 };
}

/* O filtro de centro de custo (0158): "sem" é o que ainda não tem centro; um id é aquele centro. Com filtro,
 * o DRE mostra só as linhas daquele centro, sem a rentabilidade dos carros (que não tem centro) e sem a
 * projeção da folha e das contas fixas. */
const filtroCentro = (v) => { const c = String(v || ""); return c === "sem" ? "&centro_custo_id=is.null" : idOuNulo(c) ? `&centro_custo_id=eq.${c}` : ""; };
async function dre(req, res, tok) {
  const comp = competenciaDe(req.query.competencia) || competenciaDe(hojeAqui());
  if (String(req.query.acao || "") === "detalhe") return dreDetalhe(req, res, tok, comp);
  const n = Math.min(24, Math.max(0, Number(req.query.meses) || 0));
  if (n > 1) return dreMeses(req, res, tok, comp, n);
  const centro = filtroCentro(req.query.centro);
  if (centro) {
    const d = await dreDoMes(tok, comp, centro);
    const prev = {};
    Object.keys(d.aberto_por_cat || {}).forEach((k) => { prev[k] = d.aberto_por_cat[k]; });
    const porId = {}; d.linhas.forEach((l) => { porId[l.id] = l; });
    Object.keys(prev).forEach((k) => {
      const c = (d.categorias || {})[k]; if (!c || !c.no_dre || Math.abs(prev[k]) < 0.01) return;
      if (!porId[k]) { porId[k] = { id: c.id, nome: c.nome, grupo: c.grupo, ordem: c.ordem, valor: 0, codigo: c.codigo || null, pai_id: c.pai_id || null,
        pai_nome: c.pai_id && d.categorias[c.pai_id] ? d.categorias[c.pai_id].nome : null, pai_codigo: c.pai_id && d.categorias[c.pai_id] ? d.categorias[c.pai_id].codigo || null : null };
        d.linhas.push(porId[k]); }
      porId[k].previsto = Math.round(prev[k] * 100) / 100;
    });
    d.linhas.sort((x, y) => (x.ordem || 0) - (y.ordem || 0) || String(x.nome).localeCompare(String(y.nome)));
    d.total_previsto = Math.round(d.linhas.reduce((t, l) => t + (l.previsto || 0), 0) * 100) / 100;
    delete d.categorias; delete d.aberto_por_cat;
    return res.status(200).json({ ...d, centro_filtrado: true });
  }
  const d = await dreDoMes(tok, comp);
  /* O DRE PROJETADO (28/10/2026, o Derek: "porque os salários da galera
   * não tá aparecendo direito no DRE projetado?"). O DRE do mês continua
   * sendo o que passou no banco — é o número que se confere. A projeção
   * vem à parte e soma o que ainda vai sair: os títulos em aberto, as
   * contas fixas que ainda nem viraram título, e a folha do combinado
   * MENOS o que dela já entrou (pago ou em título), para o salário não
   * contar duas vezes. A rentabilidade é a de até agora: projetar venda
   * de carro seria número bonito e mentiroso (decisão 22). */
  try {
    d.projecao = await projecaoDoMes(tok, comp, d);
  } catch (e) { d.projecao = null; }
  /* O PREVISTO LINHA A LINHA (08/11/2026, o Derek: "marcar as previsões com outra cor… os aluguéis não
   * estão aí"). Cada categoria ganha `previsto`: títulos em aberto + contas fixas ainda sem título +
   * a folha que falta lançar — as mesmas três parcelas do lucro projetado, só que por categoria.
   * Categoria que só tem previsto (o aluguel que ainda não passou no banco) ganha linha com valor 0. */
  try {
    const prev = {};
    const soma = (id, v) => { if (id && v) prev[id] = (prev[id] || 0) + v; };
    Object.keys(d.aberto_por_cat || {}).forEach((k) => soma(k, d.aberto_por_cat[k]));
    const pj = d.projecao || {};
    (pj.fixas_por_cat || []).forEach((x) => soma(x.categoria_id, -(Number(x.valor) || 0)));
    (pj.folha_partes || []).forEach((x) => soma(x.categoria_id, -(Number(x.a_lancar) || 0)));
    const porId = {}; d.linhas.forEach((l) => { porId[l.id] = l; });
    Object.keys(prev).forEach((k) => {
      const v = Math.round(prev[k] * 100) / 100;
      if (Math.abs(v) < 0.01) return;
      const c = (d.categorias || {})[k];
      if (!c || !c.no_dre) return;
      if (!porId[k]) {
        const mae = c.pai_id && d.categorias[c.pai_id] ? d.categorias[c.pai_id] : null;
        porId[k] = { id: c.id, nome: c.nome, grupo: c.grupo, ordem: c.ordem, valor: 0, codigo: c.codigo || null,
          pai_id: c.pai_id || null, pai_nome: mae ? mae.nome : null, pai_codigo: mae ? mae.codigo || null : null };
        d.linhas.push(porId[k]);
      }
      porId[k].previsto = v;
    });
    d.linhas.sort((x, y) => (x.ordem || 0) - (y.ordem || 0) || String(x.nome).localeCompare(String(y.nome)));
    d.total_previsto = Math.round(d.linhas.reduce((t, l) => t + (l.previsto || 0), 0) * 100) / 100;
  } catch (e) {}
  delete d.categorias; delete d.aberto_por_cat;
  return res.status(200).json(d);
}

/* AS CONTAS FIXAS (0096). A conta fixa é o cadastro; o mês é um título
 * (`fin_lancamento` aberto, com `conta_fixa_id`). "Varia com o consumo"
 * prevê pela média dos três últimos meses PAGOS dela; sem histórico,
 * vale o valor do cadastro. */
async function fixasDoMes(tok, comp) {
  const [contas, doMes, hist] = await Promise.all([
    supa(`${base("fin_conta_fixa")}?select=*,fin_categoria(id,nome),fin_conta(id,nome)&order=nome.asc`, { headers: cab(tok) }),
    supa(`${base("fin_lancamento")}?select=id,conta_fixa_id,debito,credito,situacao,vencimento,data&conta_fixa_id=not.is.null&competencia=eq.${comp}&situacao=neq.cancelado`, { headers: cab(tok) }),
    supa(`${base("fin_lancamento")}?select=conta_fixa_id,debito,competencia&conta_fixa_id=not.is.null&situacao=eq.efetivado&competencia=lt.${comp}&order=competencia.desc&limit=2000`, { headers: cab(tok) }),
  ]);
  const doMesPor = {}; (doMes || []).forEach((l) => { doMesPor[l.conta_fixa_id] = l; });
  const histPor = {}; (hist || []).forEach((l) => { (histPor[l.conta_fixa_id] = histPor[l.conta_fixa_id] || []).push(Number(l.debito) || 0); });
  const lista = (contas || []).map((c) => {
    const ult = (histPor[c.id] || []).slice(0, 3);
    const media = ult.length ? Math.round((ult.reduce((t, v) => t + v, 0) / ult.length) * 100) / 100 : null;
    const estimativa = c.tipo === "variavel" && media != null ? media : Number(c.valor) || 0;
    const t = doMesPor[c.id] || null;
    return { ...c, estimativa, media_3: media, meses_historico: ult.length,
      titulo: t ? { id: t.id, situacao: t.situacao, valor: Number(t.debito) || Number(t.credito) || 0, vencimento: t.vencimento } : null,
      previsto: t ? (Number(t.debito) || 0) : estimativa };
  });
  return { competencia: comp, contas: lista };
}
// Em que categoria do DRE entra cada parte da folha (0097).
async function configFolha(req, res, tok) {
  if (req.method === "GET") {
    const c = um(await supa(`${base("fin_config")}?select=*&id=eq.1`, { headers: cab(tok) }));
    return res.status(200).json({ config: c || {} });
  }
  if (req.method === "PUT") {
    const c = await corpoDe(req) || {};
    const linha = { id: 1, atualizado_em: new Date().toISOString() };
    ["folha_cat_salario", "folha_cat_comissao", "folha_cat_bonificacao"].forEach((k) => { if (c[k] !== undefined) linha[k] = idOuNulo(c[k]); });
    const r = await supa(`${base("fin_config")}?on_conflict=id`, { method: "POST", headers: cab(tok, { Prefer: "resolution=merge-duplicates,return=representation" }), body: JSON.stringify(linha) });
    if (!um(r)) return recusado(res);
    return res.status(200).json({ config: um(r) });
  }
  res.setHeader("Allow", "GET, PUT");
  return res.status(405).json({ erro: "Use GET ou PUT." });
}

async function contasFixas(req, res, tok) {
  const comp = competenciaDe(req.query.competencia) || competenciaDe(hojeAqui());
  const acao = String(req.query.acao || "");
  if (req.method === "GET") {
    const d = await fixasDoMes(tok, comp);
    const ativas = d.contas.filter((x) => x.ativo);
    return res.status(200).json({ ...d,
      total_previsto: ativas.reduce((t, x) => t + x.previsto, 0),
      faltam_gerar: ativas.filter((x) => !x.titulo).length });
  }
  const c = await corpoDe(req) || {};
  if (req.method === "POST" && acao === "gerar") {
    // Um título por conta ativa que ainda não tem o do mês. O índice
    // único (conta, competência) barra a segunda geração do mesmo mês.
    const d = await fixasDoMes(tok, comp);
    const fim = fimDoMes(comp);
    const novos = d.contas.filter((x) => x.ativo && !x.titulo).map((x) => {
      /* VENCE NO MÊS SEGUINTE (0199, 04/12/2026, o Derek: o aluguel de outubro é pago em novembro). O título
       * de outubro nascia vencendo em 08/10, e o pagamento de 09/11 casava sozinho com o título de NOVEMBRO
       * (vencimento 08/11), levando o aluguel de outubro para o DRE de novembro. A competência continua a do
       * mês; só o vencimento vai para o mês seguinte. */
      const mesV = x.vence_mes_seguinte ? proximoMes(comp) : comp;
      const fimV = fimDoMes(mesV);
      const dia = String(Math.min(Number(x.dia_vencimento) || 10, Number(fimV.slice(8, 10)))).padStart(2, "0");
      const venc = `${mesV.slice(0, 8)}${dia}`;
      return { conta_id: x.conta_id || null, data: venc, competencia: comp, categoria_id: x.categoria_id || null,
        descricao: x.nome, favorecido: x.favorecido || null, debito: x.estimativa, credito: 0,
        situacao: "aberto", vencimento: venc, origem: "conta_fixa", conta_fixa_id: x.id, centro_custo_id: x.centro_custo_id || null,
        observacao: x.tipo === "variavel" ? "Valor estimado — ajuste quando a conta chegar." : null };
    }).filter((x) => x.debito > 0);
    if (!novos.length) return res.status(200).json({ ok: true, criados: 0 });
    const r = await supa(base("fin_lancamento"), { method: "POST", headers: cab(tok, REP), body: JSON.stringify(novos) });
    return res.status(201).json({ ok: true, criados: (r || []).length });
  }
  // Ajustar o valor do título do mês (a conta de consumo que chegou).
  if (req.method === "PATCH" && acao === "valor") {
    const id = idOuNulo(c.titulo_id);
    const v = decimal(c.valor);
    if (!id || !(v > 0)) return res.status(400).json({ erro: "Título e valor." });
    const r = await supa(`${base("fin_lancamento")}?id=eq.${id}&situacao=eq.aberto`, { method: "PATCH", headers: cab(tok, REP),
      body: JSON.stringify({ debito: v, observacao: null }) });
    if (!um(r)) return res.status(409).json({ erro: "O título não está mais em aberto." });
    return res.status(200).json({ ok: true });
  }
  if (req.method === "POST" || req.method === "PATCH") {
    const id = req.method === "PATCH" ? idOuNulo(req.query.id) : null;
    if (req.method === "PATCH" && !id) return res.status(400).json({ erro: "id inválido." });
    const linha = {};
    if (c.nome !== undefined) linha.nome = texto(c.nome);
    if (c.categoria_id !== undefined) linha.categoria_id = idOuNulo(c.categoria_id);
    if (c.conta_id !== undefined) linha.conta_id = idOuNulo(c.conta_id);
    if (c.favorecido !== undefined) linha.favorecido = texto(c.favorecido);
    if (c.tipo !== undefined) linha.tipo = c.tipo === "variavel" ? "variavel" : "fixa";
    if (c.valor !== undefined) linha.valor = decimal(c.valor) || 0;
    if (c.dia_vencimento !== undefined) linha.dia_vencimento = Math.min(31, Math.max(1, Math.trunc(Number(c.dia_vencimento) || 10)));
    if (c.ativo !== undefined) linha.ativo = !!c.ativo;
    if (c.valor_livre !== undefined) linha.valor_livre = !!c.valor_livre;
    if (c.vence_mes_seguinte !== undefined) linha.vence_mes_seguinte = !!c.vence_mes_seguinte;
    if (c.observacao !== undefined) linha.observacao = texto(c.observacao);
    if (c.centro_custo_id !== undefined) linha.centro_custo_id = idOuNulo(c.centro_custo_id);
    if (req.method === "POST" && !linha.nome) return res.status(400).json({ erro: "Dê um nome à conta." });
    const r = await supa(req.method === "POST" ? base("fin_conta_fixa") : `${base("fin_conta_fixa")}?id=eq.${id}`,
      { method: req.method, headers: cab(tok, REP), body: JSON.stringify(linha) });
    if (!um(r)) return recusado(res);
    /* Marcar ou desmarcar "vence no mês seguinte", ou mudar o dia, leva junto o vencimento dos títulos dela
     * ainda em aberto — senão o próximo pagamento casaria de novo com o título do mês errado. */
    if (id && (linha.vence_mes_seguinte !== undefined || linha.dia_vencimento !== undefined)) {
      const cf = um(r);
      const abertos = await supa(`${base("fin_lancamento")}?select=id,competencia&conta_fixa_id=eq.${id}&situacao=eq.aberto`, { headers: cab(tok) }).catch(() => []) || [];
      for (const t of abertos) {
        const comp = String(t.competencia).slice(0, 10);
        const mesV = cf.vence_mes_seguinte ? proximoMes(comp) : comp;
        const dia = String(Math.min(Number(cf.dia_vencimento) || 10, Number(fimDoMes(mesV).slice(8, 10)))).padStart(2, "0");
        const venc = `${mesV.slice(0, 8)}${dia}`;
        await supa(`${base("fin_lancamento")}?id=eq.${t.id}&situacao=eq.aberto`, { method: "PATCH", headers: cab(tok),
          body: JSON.stringify({ vencimento: venc, data: venc }) }).catch(() => null);
      }
    }
    return res.status(200).json({ ok: true, conta: um(r) });
  }
  res.setHeader("Allow", "GET, POST, PATCH");
  return res.status(405).json({ erro: "Use GET, POST ou PATCH." });
}

// O DRE de um mês, como objeto: a tela o lê pelo `dre`, e o combinado de
// remuneração usa o mesmo lucro — duas contas do lucro seriam dois DREs.
async function dreDoMes(tok, comp, centro) {
  const [lanc, cats] = await Promise.all([
    supa(`${base("fin_lancamento")}?select=debito,credito,situacao,categoria_id,estoque_id,tipo_negociacao,funcionario_id,` +
      `fin_rateio(valor,categoria_id,estoque_id,tipo_negociacao,funcionario_id)&situacao=in.(aberto,efetivado)&competencia=eq.${comp}${centro || ""}&limit=10000`,
      { headers: cab(tok) }),
    supa(`${base("fin_categoria")}?select=id,nome,grupo,no_dre,ordem,pede_funcionario,pai_id,codigo`, { headers: cab(tok) }),
  ]);
  const catPorId = {};
  (cats || []).forEach((c) => { catPorId[c.id] = c; });

  const por = {};
  let semCategoria = 0;
  let emAberto = 0;
  // O que da folha já entrou nesta competência (paga ou em título), para
  // a projeção não contar o salário duas vezes.
  let folhaLancada = 0;
  // Quanto saiu (ou vai sair, em título) por categoria nesta competência:
  // a projeção da folha desconta daqui o que de cada parte já entrou.
  const lancadoPorCat = {};
  const abertoPorCat = {};     // categoria -> títulos em aberto (o previsto que já tem título)
  const lancadoPorFunc = {};   // pessoa -> categoria -> valor (para a folha paga numa vez só)
  (lanc || []).forEach((l) => {
    // O DRE do mês continua sendo o que passou no banco — é o número
    // que o Derek confere hoje. O que está em aberto vai à parte, para
    // não mudar o significado da linha sem ele saber.
    const aberto = l.situacao === "aberto";
    // Soma pelas PARTES, não pelo cabeçalho: um PIX de despachante
    // pode ser dois carros (fora do DRE) e uma taxa da loja (dentro).
    partesDe(l).forEach((p) => {
      const c = p.categoria_id ? catPorId[p.categoria_id] : null;
      if (c && !c.no_dre) return;
      if ((c && c.pede_funcionario) || p.funcionario_id) folhaLancada += -p.valor;
      if (p.categoria_id && p.valor < 0) lancadoPorCat[p.categoria_id] = (lancadoPorCat[p.categoria_id] || 0) - p.valor;
      if (p.categoria_id && p.funcionario_id && p.valor < 0) {
        const m = lancadoPorFunc[p.funcionario_id] = lancadoPorFunc[p.funcionario_id] || {};
        m[p.categoria_id] = (m[p.categoria_id] || 0) - p.valor;
      }
      if (aberto) { emAberto += p.valor; if (c) abertoPorCat[c.id] = (abertoPorCat[c.id] || 0) + p.valor; return; }
      if (!c) { semCategoria += p.valor; return; }
      por[c.id] = por[c.id] || { id: c.id, nome: c.nome, grupo: c.grupo, ordem: c.ordem, valor: 0,
        codigo: c.codigo || null, pai_id: c.pai_id || null, pai_nome: c.pai_id && catPorId[c.pai_id] ? catPorId[c.pai_id].nome : null,
        pai_codigo: c.pai_id && catPorId[c.pai_id] ? catPorId[c.pai_id].codigo || null : null };
      // Como na planilha: DRE = crédito − débito, então despesa é negativa.
      por[c.id].valor += p.valor;
    });
  });
  const linhas = Object.keys(por).map((k) => por[k]).sort((a, b) => a.ordem - b.ordem || a.nome.localeCompare(b.nome));
  const totalDespesas = linhas.reduce((t, x) => t + x.valor, 0);

  const vendidos = centro ? [] : await vendidosNoMes(tok, comp);
  const rent = vendidos.reduce((t, e) => { const r = rentabilidadeDe(e); return { bruta: t.bruta + r.bruta, liquida: t.liquida + r.liquida, venda: t.venda + r.venda }; },
    { bruta: 0, liquida: 0, venda: 0 });

  return {
    competencia: comp, linhas, total_despesas: totalDespesas, sem_categoria: semCategoria, em_aberto: emAberto, folha_lancada: folhaLancada, lancado_por_cat: lancadoPorCat, lancado_por_func: lancadoPorFunc, aberto_por_cat: abertoPorCat, categorias: catPorId,
    carros_vendidos: vendidos.length, rentabilidade: rent.liquida, rentabilidade_bruta: rent.bruta, faturamento: rent.venda,
    lucro: rent.liquida + totalDespesas + semCategoria,
  };
}

/* ------------------ conferência dos carros ------------------ */

async function carros(req, res, tok) {
  const comp = competenciaDe(req.query.competencia) || competenciaDe(hojeAqui());
  const fim = fimDoMes(comp);
  const est = await supa(
    `${base("estoque")}?select=id,situacao,entrou_em,vendido_em,valor_compra,valor_venda,veiculo(placa,marca_modelo),comprador(nome),estoque_custo(tipo,previsto,realizado)` +
    // Baixado não é carro do mês (saiu sem venda, decisão 23): a Amanda via o Polo QJP1C41 "no pátio" aqui.
    `&or=(and(entrou_em.gte.${comp},entrou_em.lte.${fim}),and(vendido_em.gte.${comp},vendido_em.lte.${fim}))&situacao=neq.baixado&order=entrou_em.desc&limit=500`,
    { headers: cab(tok) });
  const ids = (est || []).map((e) => e.id);
  // Pega tudo que aponta para estes carros — pelo cabeçalho OU por uma
  // linha de rateio. O PIX do despachante repartido entre dois carros
  // só aparece aqui se as partes forem lidas.
  // São DUAS consultas: o PostgREST não aceita coluna de recurso
  // embutido dentro de `or=` ("failed to parse logic tree" — a aba
  // Carros ficou assim até 28/10/2026). Uma pelo cabeçalho, outra pelos
  // lançamentos que algum rateio liga a estes carros; o id junta as duas.
  const SEL = `select=id,estoque_id,tipo_negociacao,data,vencimento,situacao,debito,credito,descricao,fin_rateio(valor,estoque_id,tipo_negociacao,descricao)&situacao=in.(efetivado,aberto)`;
  let lanc = [];
  if (ids.length) {
    const lista = ids.join(",");
    const [peloCab, rateios] = await Promise.all([
      supa(`${base("fin_lancamento")}?${SEL}&estoque_id=in.(${lista})&order=data.asc&limit=5000`, { headers: cab(tok) }),
      supa(`${base("fin_rateio")}?select=lancamento_id&estoque_id=in.(${lista})&limit=5000`, { headers: cab(tok) }),
    ]);
    const ja = new Set((peloCab || []).map((l) => l.id));
    const faltam = [...new Set((rateios || []).map((r) => r.lancamento_id))].filter((id) => id && !ja.has(id));
    const peloRateio = faltam.length
      ? await supa(`${base("fin_lancamento")}?${SEL}&id=in.(${faltam.join(",")})&limit=5000`, { headers: cab(tok) })
      : [];
    lanc = (peloCab || []).concat(peloRateio || []).sort((a, b) => String(a.data).localeCompare(String(b.data)));
  }
  const porEstoque = {};
  (lanc || []).forEach((l) => {
    partesDe(l).forEach((p) => {
      if (!p.estoque_id) return;
      const cred = Number(l.credito) || 0;
      (porEstoque[p.estoque_id] = porEstoque[p.estoque_id] || []).push({
        id: l.id, data: l.situacao === "aberto" ? (l.vencimento || l.data) : l.data, situacao: l.situacao, descricao: l.descricao, tipo_negociacao: p.tipo_negociacao,
        debito: cred > 0 ? 0 : Math.abs(p.valor), credito: cred > 0 ? Math.abs(p.valor) : 0,
      });
    });
  });

  const val = (l) => (l.realizado == null ? Number(l.previsto) || 0 : Number(l.realizado) || 0);
  const linhas = (est || []).map((e) => {
    const ls = porEstoque[e.id] || [];
    // Só o que passou no banco é pago: o título em aberto do contrato (0119) dobrava o número
    // (o Siena MDX9I27, 08/11/2026: 26.500 "recebidos" de 13.250).
    // E é o SALDO da parte, não um lado só (27/11/2026, a Amanda pelo suporte): o cliente que devolve (a quitação
    // maior que o negócio, o Sandero PGO4E75 com a compra em −130,16) e o lojista que recebe o dinheiro de volta (a
    // venda desfeita) abatem do mesmo número. `lado` é o sentido da parte; o outro sentido desconta.
    const pago = (tipo, lado) => {
      const outro = lado === "debito" ? "credito" : "debito";
      return Math.round(ls.filter((l) => l.tipo_negociacao === tipo && l.situacao === "efetivado")
        .reduce((t, l) => t + (Number(l[lado]) || 0) - (Number(l[outro]) || 0), 0) * 100) / 100;
    };
    const quitPrev = (e.estoque_custo || []).filter((x) => x.tipo === "quitacao").reduce((t, x) => t + val(x), 0);
    const debPrev = (e.estoque_custo || []).filter((x) => x.tipo === "debitos").reduce((t, x) => t + val(x), 0);
    return {
      id: e.id, placa: e.veiculo && e.veiculo.placa, carro: e.veiculo && e.veiculo.marca_modelo, situacao: e.situacao,
      entrou_em: e.entrou_em, vendido_em: e.vendido_em, comprador: e.comprador && e.comprador.nome,
      cliente: { previsto: Number(e.valor_compra) || 0, pago: pago("pagto_cliente", "debito") },
      quitacao: { previsto: quitPrev, pago: pago("quitacao", "debito") },
      debitos: { previsto: debPrev, pago: pago("debitos", "debito") },
      lojista: { previsto: Number(e.valor_venda) || 0, recebido: pago("pagto_lojista", "credito") },
      reembolso: pago("reembolso", "credito"),
      lancamentos: ls,
    };
  });
  return res.status(200).json({ competencia: comp, carros: linhas });
}

/**
 * Contas a pagar e a receber: os títulos em aberto.
 *
 *   GET  ?ate=aaaa-mm-dd   os abertos até esse vencimento
 *   POST ?acao=baixar&id=  efetiva à mão, escolhendo o banco
 *
 * Criar título é o POST normal de lançamento com situacao=aberto — é a
 * mesma linha, e ter dois caminhos de criação daria dois formatos.
 */
async function anexarTitulos(tok, lista) {
  const ids = lista.map((l) => l.id);
  const por = {};
  for (let i = 0; i < ids.length; i += 150) {
    const fatia = ids.slice(i, i + 150);
    const ts = await supa(`${base("fin_lancamento")}?select=id,descricao,vencimento,debito,credito,extrato_id,fin_conta_fixa(nome)` +
      `&situacao=eq.cancelado&origem=neq.divisao&extrato_id=in.(${fatia.join(",")})`, { headers: cab(tok) }).catch(() => []) || [];
    ts.forEach((t) => { (por[t.extrato_id] = por[t.extrato_id] || []).push({ id: t.id, descricao: t.descricao, vencimento: t.vencimento,
      valor: (Number(t.debito) || 0) + (Number(t.credito) || 0) }); });
  }
  lista.forEach((l) => { l.titulos_ligados = por[l.id] || []; });
}

/* A linha do banco vira o título (decisão 26): herda o que o título sabia, e o título sai de cena como
 * `cancelado` com `extrato_id` apontando a linha. Usado pelo "vincular" à mão e pela Conciliação, quando a
 * linha ganha o carro e a parte de um título do contrato em aberto. */
async function ligarLinhaAoTitulo(tok, l, t) {
  const mud = { conciliado: true, revisar: false };
  if (t.competencia) mud.competencia = t.competencia;
  // O mês em que o juro rendeu (0201): sem ele, a linha que paga o juro de novembro (competência dezembro)
  // passaria pelo juro de dezembro, e o de dezembro não seria gerado.
  if (t.juros_ref) mud.juros_ref = t.juros_ref;
  if (t.conta_fixa_id) mud.conta_fixa_id = t.conta_fixa_id;
  if (!(l.fin_rateio || []).length) {
    ["categoria_id", "estoque_id", "tipo_negociacao", "funcionario_id", "investidor_id"].forEach((k) => { if (t[k]) mud[k] = t[k]; });
  }
  if (t.centro_custo_id && !l.centro_custo_id) mud.centro_custo_id = t.centro_custo_id;
  ["favorecido_id", "favorecido"].forEach((k) => { if (t[k] && !l[k]) mud[k] = t[k]; });
  if (t.observacao && !l.observacao) mud.observacao = t.observacao;
  // O item do contrato (0119) passa para a linha: o título da compra ou
  // da venda fica "identificado no extrato".
  if (t.item_contrato) { mud.item_contrato = t.item_contrato; if (t.estoque_id) mud.estoque_id = t.estoque_id; if (t.tipo_negociacao) mud.tipo_negociacao = t.tipo_negociacao; }
  await supa(`${base("fin_lancamento")}?id=eq.${t.id}&situacao=eq.aberto`, { method: "PATCH", headers: cab(tok),
    body: JSON.stringify({ situacao: "cancelado", extrato_id: l.id, conta_fixa_id: null }) });
  return supa(`${base("fin_lancamento")}?id=eq.${l.id}`, { method: "PATCH", headers: cab(tok, REP), body: JSON.stringify(mud) });
}

/* A parte paga de um título: um lançamento novo efetivado com `valor`, e
 * o título aberto diminui do mesmo tanto. `extra` traz conta e data (baixa
 * à mão) — ou é a própria linha do banco que vira a parte (`linhaId`). */
async function parteDoTitulo(tok, t, valor, extra, linhaId) {
  const total = (Number(t.debito) || 0) + (Number(t.credito) || 0);
  const saida = Number(t.debito) > 0;
  const item = t.item_contrato ? `${t.item_contrato}#${Date.now().toString(36)}` : null;
  let parte;
  if (linhaId) {
    const mud = { conciliado: true, revisar: false, competencia: t.competencia };
    if (t.juros_ref) mud.juros_ref = t.juros_ref;
    ["categoria_id", "estoque_id", "tipo_negociacao", "funcionario_id", "favorecido_id", "investidor_id", "centro_custo_id"].forEach((k) => { if (t[k]) mud[k] = t[k]; });
    if (item) mud.item_contrato = item;
    mud.observacao = `Parte do título "${t.descricao || ""}" (${total.toFixed(2).replace(".", ",")})`;
    parte = um(await supa(`${base("fin_lancamento")}?id=eq.${linhaId}`, { method: "PATCH", headers: cab(tok, REP), body: JSON.stringify(mud) }));
  } else {
    parte = um(await supa(base("fin_lancamento"), { method: "POST", headers: cab(tok, REP), body: JSON.stringify({
      situacao: "efetivado", origem: "parcial", conta_id: extra.conta_id, data: extra.data, conciliado: !!extra.conciliado,
      competencia: t.competencia, categoria_id: t.categoria_id, estoque_id: t.estoque_id, tipo_negociacao: t.tipo_negociacao,
      funcionario_id: t.funcionario_id, favorecido_id: t.favorecido_id, favorecido: t.favorecido,
      investidor_id: t.investidor_id || null, centro_custo_id: t.centro_custo_id || null,
      descricao: `${t.descricao || "Título"} (parcial)`, item_contrato: item,
      debito: saida ? valor : 0, credito: saida ? 0 : valor,
    }) }));
  }
  const resto = Math.round((total - valor) * 100) / 100;
  await supa(`${base("fin_lancamento")}?id=eq.${t.id}&situacao=eq.aberto`, { method: "PATCH", headers: cab(tok),
    body: JSON.stringify(saida ? { debito: resto } : { credito: resto }) });
  return parte;
}

/* Solta os títulos ligados a uma linha do banco: voltam a abertos, e a
 * conta fixa sai da linha ANTES de voltar ao primeiro título — o índice
 * único (conta fixa, competência) da 0096 não aceita os dois vivos. */
async function soltarTitulos(tok, linhaId) {
  const ts = await supa(`${base("fin_lancamento")}?select=id&extrato_id=eq.${linhaId}&situacao=eq.cancelado&dividido_em=is.null&origem=neq.divisao`, { headers: cab(tok) }).catch(() => []) || [];
  if (!ts.length) return 0;
  const l = um(await supa(`${base("fin_lancamento")}?select=conta_fixa_id&id=eq.${linhaId}`, { headers: cab(tok) }));
  await supa(`${base("fin_lancamento")}?id=eq.${linhaId}`, { method: "PATCH", headers: cab(tok), body: JSON.stringify({ conta_fixa_id: null, item_contrato: null, revisar: false }) });
  let devolvida = false;
  for (const t of ts) {
    await supa(`${base("fin_lancamento")}?id=eq.${t.id}`, { method: "PATCH", headers: cab(tok),
      body: JSON.stringify({ situacao: "aberto", extrato_id: null, conta_fixa_id: !devolvida && l && l.conta_fixa_id ? l.conta_fixa_id : null }) });
    devolvida = true;
  }
  return ts.length;
}

/* O CUSTO DO TÍTULO VAI PARA O CARRO (0134, 08/11/2026, o Derek: "deve ser possível atribuir o
 * custo de um título a um carro… o custo deve ir para o carro, lá no estoque, ou se já tiver saído
 * do estoque, vai pro custo, na planilha de rentabilidade"). Vira uma linha de estoque_custo — é
 * dela que sai o custo do pátio e a rentabilidade do vendido — e o título passa a ser o item dela
 * (`custo:<id>`), em Negociação, fora do DRE: o carro já desconta, e a categoria contaria de novo. */
const TIPO_CUSTO_DE = (t) => /cautelar|vistoria|laudo|per[ií]cia/i.test(t) ? "cautelar"
  : /despach|documenta|cart[oó]rio|transfer[eê]ncia|detran/i.test(t) ? "documentacao"
  : /guincho|transporte|frete|cegonha/i.test(t) ? "transporte"
  : /reparo|mec[aâ]nic|funilar|pneu|pe[cç]a|oficina|lavag|polim/i.test(t) ? "reparo" : "outro";
async function catNegociacao(tok) {
  return um(await supa(`${base("fin_categoria")}?select=id&grupo=eq.negociacao&ativa=eq.true&order=ordem&limit=1`, { headers: cab(tok) }));
}
async function atribuirAoCarro(tok, t, estoqueId, catAntes) {
  if (!(Number(t.debito) > 0)) throw new Error("Só um título a pagar vira custo do carro.");
  if (t.item_contrato) throw new Error("Este título já é um item do contrato do carro.");
  if ((t.fin_rateio || []).length) throw new Error("Este título está repartido em categorias: desfaça a repartição antes.");
  const e = um(await supa(`${base("estoque")}?select=id&id=eq.${estoqueId}`, { headers: cab(tok) }));
  if (!e) throw new Error("Carro não encontrado no estoque.");
  const valor = Number(t.debito) || 0;
  const pago = t.situacao === "efetivado";
  const desc = texto(t.descricao) || "Custo";
  const custo = um(await supa(base("estoque_custo"), { method: "POST", headers: cab(tok, REP), body: JSON.stringify({
    estoque_id: estoqueId, tipo: TIPO_CUSTO_DE(desc), descricao: desc, previsto: valor,
    realizado: pago ? valor : null, pago_em: pago ? t.data : null, do_fechamento: false,
  }) }));
  if (!custo) throw new Error("O banco recusou o custo do carro.");
  const neg = await catNegociacao(tok);
  await supa(`${base("fin_lancamento")}?id=eq.${t.id}`, { method: "PATCH", headers: cab(tok), body: JSON.stringify({
    estoque_id: estoqueId, item_contrato: `custo:${custo.id}`, tipo_negociacao: "outro",
    categoria_id: neg ? neg.id : t.categoria_id, atribuido_ao_carro: true,
    categoria_antes_id: catAntes !== undefined ? catAntes : t.categoria_id || null,
  }) });
  return custo;
}
async function tirarDoCarro(tok, t) {
  const k = String(t.item_contrato || "");
  if (!t.atribuido_ao_carro || !k.startsWith("custo:")) throw new Error("Este custo não foi atribuído ao carro por aqui: ele é do contrato.");
  const cid = idOuNulo(k.slice(6));
  if (cid) {
    const apagou = await supa(`${base("estoque_custo")}?id=eq.${cid}`, { method: "DELETE", headers: cab(tok, REP) }).catch(() => null);
    // Apagar custo é do gerente (0019): sem poder, a linha fica zerada — some da conta do carro.
    if (!um(apagou)) await supa(`${base("estoque_custo")}?id=eq.${cid}`, { method: "PATCH", headers: cab(tok),
      body: JSON.stringify({ previsto: 0, realizado: 0, descricao: `${t.descricao || "Custo"} (tirado do carro)` }) }).catch(() => null);
  }
  await supa(`${base("fin_lancamento")}?id=eq.${t.id}`, { method: "PATCH", headers: cab(tok), body: JSON.stringify({
    estoque_id: null, item_contrato: null, tipo_negociacao: null, categoria_id: t.categoria_antes_id || null,
    atribuido_ao_carro: false, categoria_antes_id: null,
  }) });
}

/* UNIR TÍTULOS (0134). A união é uma capa sobre títulos a pagar que continuam inteiros. Junta os
 * escolhidos, corrige o valor de cada um (o do contrato do carro corrige o custo do carro junto,
 * senão a sincronização devolveria o número antigo) e cria os itens que faltam — cada um com a
 * categoria dele, e com o carro quando o custo é do carro. */
async function unirTitulos(tok, c) {
  const ids = Array.from(new Set((Array.isArray(c.titulos) ? c.titulos : []).map(idOuNulo).filter(Boolean)));
  const valores = c.valores && typeof c.valores === "object" ? c.valores : {};
  const itens = (Array.isArray(c.itens) ? c.itens : []).map((x) => ({
    descricao: texto(x && x.descricao), categoria_id: idOuNulo(x && x.categoria_id),
    estoque_id: idOuNulo(x && x.estoque_id), valor: Math.abs(decimal(x && x.valor) || 0),
  })).filter((x) => x.valor > 0);
  const uid = idOuNulo(c.uniao_id);
  if (!uid && ids.length + itens.length < 2) return [400, { erro: "Uma união precisa de ao menos dois títulos (escolhidos ou novos)." }];
  if (itens.some((x) => !x.descricao)) return [400, { erro: "Descreva cada item novo." }];
  const ts = ids.length ? await supa(`${base("fin_lancamento")}?select=id,situacao,debito,credito,item_contrato,uniao_id,fin_rateio(id)&id=in.(${ids.join(",")})`, { headers: cab(tok) }) || [] : [];
  if (ts.length !== ids.length || ts.some((t) => t.situacao !== "aberto")) return [409, { erro: "Algum título não está mais em aberto. Recarregue a lista." }];
  if (ts.some((t) => !(Number(t.debito) > 0))) return [400, { erro: "Só títulos a pagar se unem." }];
  if (ts.some((t) => t.uniao_id && t.uniao_id !== uid)) return [409, { erro: "Algum título já está em outra união: tire-o de lá antes." }];
  const mudar = [];
  for (const t of ts) {
    const bruto = valores[t.id];
    if (bruto == null || bruto === "") continue;
    const nv = Math.abs(decimal(bruto) || 0);
    if (Math.abs(nv - (Number(t.debito) || 0)) < 0.005) continue;
    if (nv <= 0) return [400, { erro: "Valor zerado: para tirar um título, desmarque-o." }];
    const k = String(t.item_contrato || "");
    if (k.startsWith("compra:") || k.startsWith("venda:") || k.indexOf("#") >= 0) return [400, { erro: "O valor do pagamento ao cliente ou da venda muda no contrato do carro, não aqui." }];
    if ((t.fin_rateio || []).length) return [400, { erro: "Um título repartido em categorias não muda de valor aqui: abra-o." }];
    mudar.push({ t, nv, custo: k.startsWith("custo:") ? idOuNulo(k.slice(6)) : null });
  }
  const venc = dataISO(c.vencimento) || hojeAqui();
  const capa = { descricao: texto(c.descricao), favorecido: texto(c.favorecido), favorecido_id: idOuNulo(c.favorecido_id),
    vencimento: venc, conta_id: idOuNulo(c.conta_id) };
  let u;
  if (uid) u = um(await supa(`${base("fin_uniao")}?id=eq.${uid}`, { method: "PATCH", headers: cab(tok, REP), body: JSON.stringify(capa) }));
  else u = um(await supa(base("fin_uniao"), { method: "POST", headers: cab(tok, REP), body: JSON.stringify(capa) }));
  if (!u) return [403, { erro: "O banco recusou a união (é do financeiro)." }];
  for (const m of mudar) {
    if (m.custo) await supa(`${base("estoque_custo")}?id=eq.${m.custo}`, { method: "PATCH", headers: cab(tok), body: JSON.stringify({ realizado: m.nv }) });
    await supa(`${base("fin_lancamento")}?id=eq.${m.t.id}&situacao=eq.aberto`, { method: "PATCH", headers: cab(tok), body: JSON.stringify({ debito: m.nv }) });
  }
  if (ids.length) await supa(`${base("fin_lancamento")}?id=in.(${ids.join(",")})&situacao=eq.aberto`, { method: "PATCH", headers: cab(tok), body: JSON.stringify({ uniao_id: u.id }) });
  const comp = competenciaDe(c.competencia) || competenciaDe(venc);
  let criados = 0;
  for (const x of itens) {
    const novo = um(await supa(base("fin_lancamento"), { method: "POST", headers: cab(tok, REP), body: JSON.stringify({
      situacao: "aberto", origem: "uniao", descricao: x.descricao, categoria_id: x.categoria_id, debito: x.valor, credito: 0,
      favorecido: capa.favorecido, favorecido_id: capa.favorecido_id, vencimento: venc, data: venc, competencia: comp,
      conta_id: capa.conta_id, uniao_id: u.id,
    }) }));
    if (!novo) continue;
    criados += 1;
    if (x.estoque_id) await atribuirAoCarro(tok, novo, x.estoque_id, x.categoria_id);
  }
  return [200, { ok: true, uniao_id: u.id, criados, valores_mudados: mudar.length }];
}

async function titulo(req, res, tok) {
  /* OS TÍTULOS FINANCEIROS DO MÊS (07/11/2026, o Derek: "deveria ter
   * outra tela de títulos financeiros… essa tela tem como vincular a um
   * item da conciliação… o DRE é montado a partir dos títulos"). Tudo
   * que não foi cancelado na competência — os previstos (aberto) e os
   * realizados (efetivado), que é exatamente a base do DRE — com o
   * vínculo de cada um à linha do banco. */
  // Gerar/acompanhar os títulos do contrato (0119): um carro, ou todos
  // os que entraram ou foram vendidos desde o corte.
  if (req.method === "POST" && String(req.query.acao || "") === "sincronizar_carro") {
    const r = await sincronizarTitulosDoCarro(tok, req.query.id, String(req.query.forcar || "") === "1");
    return res.status(r.ok ? 200 : 404).json(r);
  }
  if (req.method === "POST" && String(req.query.acao || "") === "sincronizar_carros") {
    const lista = await supa(`${base("estoque")}?select=id&or=(entrou_em.gte.${CORTE_TITULOS},vendido_em.gte.${CORTE_TITULOS})&limit=1000`, { headers: cab(tok) }) || [];
    const tot = { carros: lista.length, criados: 0, atualizados: 0, cancelados: 0, achados_no_extrato: 0, falhas: 0 };
    for (const e of lista) {
      try { const r = await sincronizarTitulosDoCarro(tok, e.id); ["criados", "atualizados", "cancelados", "achados_no_extrato"].forEach((k) => { tot[k] += r[k] || 0; }); }
      catch (x) { tot.falhas += 1; }
    }
    return res.status(200).json({ ok: true, ...tot });
  }
  // Os títulos de UM carro (a ficha do estoque): os do contrato e tudo
  // que foi lançado com aquele carro.
  if (req.method === "GET" && req.query.estoque_id) {
    const eid = idOuNulo(req.query.estoque_id);
    if (!eid) return res.status(400).json({ erro: "estoque_id inválido." });
    const lista = await supa(`${base("fin_lancamento")}?select=${CAMPOS_LANC}&estoque_id=eq.${eid}&situacao=in.(aberto,efetivado)` +
      `&order=vencimento.asc.nullslast,data.asc&limit=500`, { headers: cab(tok) }) || [];
    return res.status(200).json({ titulos: lista, corte: CORTE_TITULOS });
  }
  if (req.method === "GET" && req.query.todos) {
    /* Filtros livres (08/11/2026): um mês (padrão), uma faixa de competências (`de`/`ate`) ou todas
       (`todas=1`). O resto dos filtros — fornecedor, situação, categoria, valor, datas — a tela
       aplica sobre o que veio. */
    const comp = competenciaDe(req.query.competencia) || competenciaDe(hojeAqui());
    const de = competenciaDe(req.query.de), ate = competenciaDe(req.query.ate);
    // `por`: qual data manda no período — a competência (o DRE), o vencimento (o que vence) ou o
    // pagamento de fato (o caixa), como no financeiro do Camisetas Já.
    const por = ["vencimento", "pagamento"].indexOf(String(req.query.por || "")) >= 0 ? String(req.query.por) : "competencia";
    const ini = de || comp, fim = fimDoMes((ate || comp).slice(0, 7) + "-01");
    let filtroComp = `&competencia=eq.${comp}`;
    if (por === "vencimento") filtroComp = `&vencimento=gte.${ini}&vencimento=lte.${fim}`;
    else if (por === "pagamento") filtroComp = `&situacao=eq.efetivado&data=gte.${ini}&data=lte.${fim}`;
    else if (de || ate) filtroComp = `${de ? `&competencia=gte.${de}` : ""}${ate ? `&competencia=lte.${ate}` : ""}`;
    if (String(req.query.todas || "") === "1") filtroComp = "";
    const lista = await supa(`${base("fin_lancamento")}?select=${CAMPOS_LANC}&situacao=in.(aberto,efetivado)${filtroComp}` +
      `&order=vencimento.asc.nullslast,data.asc&limit=8000`, { headers: cab(tok) }) || [];
    await anexarTitulos(tok, lista.filter((l) => l.situacao === "efetivado"));
    // As uniões (0134) dos títulos que vieram, com TODOS os títulos de cada uma (alguns podem cair
    // fora do período escolhido).
    const uids = Array.from(new Set(lista.map((l) => l.uniao_id).filter(Boolean)));
    let unioes = [];
    if (uids.length) {
      unioes = await supa(`${base("fin_uniao")}?select=*,fin_conta!fin_uniao_conta_id_fkey(id,nome)&id=in.(${uids.join(",")})`, { headers: cab(tok) }).catch(() => []) || [];
      const filhos = await supa(`${base("fin_lancamento")}?select=id,uniao_id,situacao,debito,credito,descricao,competencia&uniao_id=in.(${uids.join(",")})&situacao=in.(aberto,efetivado)`, { headers: cab(tok) }).catch(() => []) || [];
      unioes.forEach((u) => { u.titulos = filhos.filter((f) => f.uniao_id === u.id); });
    }
    return res.status(200).json({ competencia: comp, titulos: lista, unioes, truncado: lista.length >= 8000 });
  }
  // As linhas do banco que podem ser o pagamento deste título: mesmo
  // lado, mesma conta (se o título tem), até 60 dias do vencimento, e
  // que ainda não são de outro título nem de outra conta fixa.
  if (req.method === "GET" && String(req.query.acao || "") === "linhas") {
    const id = idOuNulo(req.query.id);
    const t = id ? um(await supa(`${base("fin_lancamento")}?select=*&id=eq.${id}`, { headers: cab(tok) })) : null;
    if (!t) return res.status(404).json({ erro: "Título não encontrado." });
    const saida = Number(t.debito) > 0;
    const ref = String(t.vencimento || t.data || hojeAqui()).slice(0, 10);
    const desloc = (n) => { const d = new Date(Date.parse(ref) + n * 86400000); return d.toISOString().slice(0, 10); };
    const lista = await supa(`${base("fin_lancamento")}?select=${CAMPOS_LANC}&situacao=eq.efetivado&origem=in.(ofx,planilha,extrato)` +
      `&${saida ? "debito" : "credito"}=gt.0&data=gte.${desloc(-60)}&data=lte.${desloc(60)}` +
      `${t.conta_id ? `&conta_id=eq.${t.conta_id}` : ""}&dividido_em=is.null&order=data.asc&limit=1500`, { headers: cab(tok) }) || [];
    await anexarTitulos(tok, lista);
    const livres = lista.filter((l) => !l.titulos_ligados.length && !l.item_contrato && (!l.conta_fixa_id || l.conta_fixa_id === t.conta_fixa_id));
    return res.status(200).json({ titulo: t, linhas: livres });
  }
  if (req.method === "GET") {
    const ate = dataISO(req.query.ate);
    const f = ate ? `&vencimento=lte.${ate}` : "";
    const lista = await supa(
      `${base("fin_lancamento")}?select=${CAMPOS_LANC}&situacao=eq.aberto${f}&order=vencimento.asc.nullslast&limit=1000`,
      { headers: cab(tok) });
    const hoje = hojeAqui();
    const abertos = lista || [];
    return res.status(200).json({
      titulos: abertos,
      a_pagar: abertos.filter((l) => Number(l.debito) > 0).reduce((t, l) => t + Number(l.debito), 0),
      a_receber: abertos.filter((l) => Number(l.credito) > 0).reduce((t, l) => t + Number(l.credito), 0),
      vencidos: abertos.filter((l) => l.vencimento && l.vencimento < hoje).length,
    });
  }

  // Parcelamento e conta fixa são o mesmo gesto: um título vira N,
  // amarrados por `grupo_id`. Não há tarefa agendada neste sistema, e
  // gerar tudo de uma vez é honesto — a fila mostra o que vem, e o
  // extrato baixa cada um quando passar.
  if (req.method === "POST" && String(req.query.acao || "") === "repetir") {
    const id = idOuNulo(req.query.id);
    if (!id) return res.status(400).json({ erro: "id inválido." });
    const c = await corpoDe(req) || {};
    const n = Math.min(60, Math.max(1, Math.trunc(Number(c.vezes) || 0)));
    if (n < 1) return res.status(400).json({ erro: "Quantas vezes?" });
    const base0 = um(await supa(`${base("fin_lancamento")}?select=*&id=eq.${id}`, { headers: cab(tok) }));
    if (!base0) return res.status(404).json({ erro: "Título não encontrado." });

    const grupo = base0.grupo_id || id;
    const venc0 = base0.vencimento || base0.data;
    const dividir = !!c.dividir;      // parcelar o valor, ou repetir o mesmo
    const total = (Number(base0.debito) || 0) + (Number(base0.credito) || 0);
    const cada = dividir ? Math.round((total / (n + 1)) * 100) / 100 : total;

    const novos = [];
    for (let i = 1; i <= n; i++) {
      // Dia 31 num mês de 30 dias cai no último dia do mês, não no mês seguinte.
      const d0 = new Date(`${venc0}T12:00:00Z`);
      const alvo = new Date(Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth() + i, 1, 12));
      const ultimo = new Date(Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth() + 1, 0, 12)).getUTCDate();
      alvo.setUTCDate(Math.min(d0.getUTCDate(), ultimo));
      const venc = alvo.toISOString().slice(0, 10);
      // A última parcela leva a diferença dos centavos: 1.000 em 3× são 333,34 + 333,33 + 333,33.
      const dessa = dividir && i === n ? Math.round((total - cada * n) * 100) / 100 : cada;
      novos.push({
        // A conta prevista vai junto: o aluguel que sai do Itaú sai do
        // Itaú nos doze meses.
        conta_id: base0.conta_id || null, data: venc, competencia: competenciaDe(venc),
        categoria_id: base0.categoria_id, descricao: base0.descricao,
        favorecido: base0.favorecido, favorecido_id: base0.favorecido_id,
        debito: Number(base0.debito) > 0 ? dessa : 0,
        credito: Number(base0.credito) > 0 ? dessa : 0,
        estoque_id: base0.estoque_id, tipo_negociacao: base0.tipo_negociacao,
        funcionario_id: base0.funcionario_id, investidor_id: base0.investidor_id || null, centro_custo_id: base0.centro_custo_id || null,
        situacao: "aberto", vencimento: venc, origem: "serie",
        grupo_id: grupo, parcela: i + 1, parcelas: n + 1,
      });
    }
    const r = await supa(base("fin_lancamento"), { method: "POST", headers: cab(tok, REP), body: JSON.stringify(novos) });
    if (!(r || []).length) return recusado(res);
    // O primeiro passa a fazer parte da série.
    const mud = { grupo_id: grupo, parcela: 1, parcelas: n + 1 };
    if (dividir) { if (Number(base0.debito) > 0) mud.debito = cada; else mud.credito = cada; }
    await supa(`${base("fin_lancamento")}?id=eq.${id}`, { method: "PATCH", headers: cab(tok), body: JSON.stringify(mud) });
    return res.status(201).json({ ok: true, criados: (r || []).length });
  }

  /* DIVIDIR UMA LINHA DO BANCO EM TÍTULOS (0111). O banco às vezes manda
   * um movimento só com a soma de vários ("BOLETOS RECEBIDOS 30/10").
   * Os títulos escolhidos viram efetivados na conta e na data dela, o que
   * sobrar vira uma linha "resto" com a categoria dela, e a linha do
   * banco fica cancelada com `dividido_em` (não apagada: a chave do
   * extrato continua barrando a reentrada). Desfazer devolve tudo. */
  if (req.method === "POST" && String(req.query.acao || "") === "dividir") {
    const id = idOuNulo(req.query.id);
    if (!id) return res.status(400).json({ erro: "id inválido." });
    const c = await corpoDe(req) || {};
    const ids = (Array.isArray(c.titulos) ? c.titulos : []).map(idOuNulo).filter(Boolean);
    // Os pedaços digitados: quando o que está somado não tem título
    // cadastrado (o caso comum), cada pedaço vira um lançamento próprio.
    const partes = (Array.isArray(c.partes) ? c.partes : [])
      .map((x) => ({ descricao: texto(x && x.descricao), valor: Math.abs(decimal(x && x.valor) || 0) }))
      .filter((x) => x.valor > 0);
    if (!ids.length && !partes.length) return res.status(400).json({ erro: "Escolha um título ou digite ao menos um pedaço." });
    const l = um(await supa(`${base("fin_lancamento")}?select=*,fin_rateio(id)&id=eq.${id}`, { headers: cab(tok) }));
    if (!l || l.situacao !== "efetivado" || l.extrato_id) return res.status(409).json({ erro: "Só se divide uma linha do banco já lançada." });
    if ((l.fin_rateio || []).length) return res.status(409).json({ erro: "Esta linha está repartida em categorias. Desfaça a repartição antes de dividir em títulos." });
    const deb = Number(l.debito) || 0, cred = Number(l.credito) || 0;
    const total = deb || cred;
    const ts = ids.length ? await supa(`${base("fin_lancamento")}?select=id,debito,credito&situacao=eq.aberto&id=in.(${ids.join(",")})`, { headers: cab(tok) }) || [] : [];
    if (ts.length !== ids.length) return res.status(409).json({ erro: "Algum título não está mais em aberto. Recarregue a lista." });
    if (ts.some((t) => (deb ? !(Number(t.debito) > 0) : !(Number(t.credito) > 0)))) {
      return res.status(400).json({ erro: deb ? "Esta linha é uma saída: só títulos a pagar." : "Esta linha é uma entrada: só títulos a receber." });
    }
    const soma = Math.round((ts.reduce((t, x) => t + (Number(x.debito) || 0) + (Number(x.credito) || 0), 0)
      + partes.reduce((t, x) => t + x.valor, 0)) * 100) / 100;
    if (soma > total + 0.005) return res.status(400).json({ erro: `Os pedaços somam ${soma.toFixed(2).replace(".", ",")}, mais que a linha do banco (${total.toFixed(2).replace(".", ",")}).` });

    if (ids.length) {
      await supa(`${base("fin_lancamento")}?id=in.(${ids.join(",")})&situacao=eq.aberto`, {
        method: "PATCH", headers: cab(tok),
        body: JSON.stringify({ situacao: "efetivado", conta_id: l.conta_id, data: l.data, conciliado: true, revisar: false, extrato_id: l.id }),
      });
    }
    // Pedaços e resto nascem com a categoria e o carro da linha do banco
    // e se corrigem na lista, como qualquer lançamento.
    const pedaco = (descricao, v) => ({
      conta_id: l.conta_id, data: l.data, competencia: l.competencia, categoria_id: l.categoria_id,
      descricao, debito: deb ? v : 0, credito: cred ? v : 0,
      favorecido_id: l.favorecido_id, estoque_id: l.estoque_id, tipo_negociacao: l.tipo_negociacao,
      funcionario_id: l.funcionario_id, investidor_id: l.investidor_id || null, centro_custo_id: l.centro_custo_id || null,
      situacao: "efetivado", conciliado: true, origem: "divisao", extrato_id: l.id,
    });
    const novos = partes.map((x, i) => pedaco(x.descricao || `${l.descricao || "Movimento do banco"} (parte ${i + 1})`, x.valor));
    const resto = Math.round((total - soma) * 100) / 100;
    if (resto > 0.005) novos.push({ ...pedaco(`${l.descricao || "Movimento do banco"} (resto da divisão)`, resto), observacao: l.observacao });
    if (novos.length) await supa(base("fin_lancamento"), { method: "POST", headers: cab(tok), body: JSON.stringify(novos) });
    await supa(`${base("fin_lancamento")}?id=eq.${l.id}`, {
      method: "PATCH", headers: cab(tok), body: JSON.stringify({ situacao: "cancelado", dividido_em: new Date().toISOString() }),
    });
    return res.status(200).json({ ok: true, titulos: ts.length, partes: partes.length, resto });
  }
  /* LIGAR UMA LINHA DO BANCO A UM TÍTULO (07/11/2026, o Derek: "como eu
   * faço pra ligar os títulos das previsões com os títulos do extrato?").
   * O casamento automático da importação só pega valor exato (decisão 26);
   * a conta fixa que varia (a luz de R$ 1.100 prevista paga R$ 1.087) e o
   * pagamento feito em outra data ficavam com o título aberto ao lado do
   * lançamento real — e a projeção do DRE contava os dois.
   *
   * O título e o movimento são a MESMA coisa (decisão 26): a linha do
   * banco fica (é ela que tem a chave do extrato e o valor que saiu) e
   * herda do título o que ele sabia — categoria, competência, conta fixa,
   * favorecido, pessoa, carro. O título sai de cena como `cancelado`, com
   * `extrato_id` apontando a linha, e "desligar" o devolve aberto. */
  if (req.method === "POST" && String(req.query.acao || "") === "ligar") {
    const id = idOuNulo(req.query.id);
    const c = await corpoDe(req) || {};
    const tid = idOuNulo(c.titulo_id);
    if (!id || !tid) return res.status(400).json({ erro: "Escolha a linha do banco e o título." });
    const [l, t] = await Promise.all([
      supa(`${base("fin_lancamento")}?select=*,fin_rateio(id)&id=eq.${id}`, { headers: cab(tok) }).then(um),
      supa(`${base("fin_lancamento")}?select=*&id=eq.${tid}`, { headers: cab(tok) }).then(um),
    ]);
    if (!l || l.situacao !== "efetivado" || l.dividido_em) return res.status(409).json({ erro: "Só se liga uma linha do banco já lançada." });
    if (!t || t.situacao !== "aberto") return res.status(409).json({ erro: "Esse título não está mais em aberto. Recarregue." });
    const saida = Number(l.debito) > 0;
    if (saida ? !(Number(t.debito) > 0) : !(Number(t.credito) > 0)) {
      return res.status(400).json({ erro: saida ? "Esta linha é uma saída: só título a pagar." : "Esta linha é uma entrada: só título a receber." });
    }
    // "Trocar": a linha que já tinha título solta o anterior antes.
    await soltarTitulos(tok, l.id);
    // Pagamento PARCIAL: a linha do banco é uma parte, o título segue
    // aberto com o que falta.
    const valLinha = (Number(l.debito) || 0) + (Number(l.credito) || 0);
    const valTit = (Number(t.debito) || 0) + (Number(t.credito) || 0);
    if (c.parcial && valLinha < valTit - 0.004) {
      await parteDoTitulo(tok, t, valLinha, null, l.id);
      return res.status(200).json({ ok: true, parcial: true, falta: Math.round((valTit - valLinha) * 100) / 100 });
    }
    const r = await ligarLinhaAoTitulo(tok, l, t);
    if (!um(r)) return recusado(res);
    const diferenca = Math.round(((Number(l.debito) || Number(l.credito) || 0) - (Number(t.debito) || Number(t.credito) || 0)) * 100) / 100;
    return res.status(200).json({ ok: true, diferenca });
  }
  if (req.method === "POST" && String(req.query.acao || "") === "desligar") {
    const id = idOuNulo(req.query.id);
    if (!id) return res.status(400).json({ erro: "id inválido." });
    const n = await soltarTitulos(tok, id);
    if (!n) return res.status(409).json({ erro: "Esta linha não está ligada a título." });
    return res.status(200).json({ ok: true, soltos: n });
  }
  if (req.method === "POST" && String(req.query.acao || "") === "desfazer_divisao") {
    const id = idOuNulo(req.query.id);
    if (!id) return res.status(400).json({ erro: "id inválido." });
    const l = um(await supa(`${base("fin_lancamento")}?select=id,dividido_em&id=eq.${id}`, { headers: cab(tok) }));
    if (!l || !l.dividido_em) return res.status(409).json({ erro: "Esta linha não está dividida." });
    const pedacos = await supa(`${base("fin_lancamento")}?select=id,origem,vencimento,data&extrato_id=eq.${id}`, { headers: cab(tok) }) || [];
    for (const p of pedacos) {
      if (p.origem === "divisao") {
        await supa(`${base("fin_lancamento")}?id=eq.${p.id}`, { method: "DELETE", headers: cab(tok) });
      } else {
        await supa(`${base("fin_lancamento")}?id=eq.${p.id}`, {
          method: "PATCH", headers: cab(tok),
          body: JSON.stringify({ situacao: "aberto", data: p.vencimento || p.data, conciliado: false, extrato_id: null }),
        });
      }
    }
    await supa(`${base("fin_lancamento")}?id=eq.${id}`, {
      method: "PATCH", headers: cab(tok), body: JSON.stringify({ situacao: "efetivado", dividido_em: null }),
    });
    return res.status(200).json({ ok: true });
  }

  /* DESFAZER UMA BAIXA (08/11/2026, o Derek: "excluir baixas também"). O título que foi baixado à
   * mão volta a aberto, com o vencimento que tinha. Linha que veio do banco não se "desbaixa": ela
   * existe no extrato — para essa vale excluir, ou "trocar" quando era um título ligado. */
  if (req.method === "POST" && String(req.query.acao || "") === "desfazer_baixa") {
    const id = idOuNulo(req.query.id);
    if (!id) return res.status(400).json({ erro: "id inválido." });
    const t = um(await supa(`${base("fin_lancamento")}?select=*&id=eq.${id}&situacao=eq.efetivado`, { headers: cab(tok) }));
    if (!t) return res.status(409).json({ erro: "Esse título não está baixado." });
    if (["ofx", "planilha", "extrato"].indexOf(String(t.origem || "")) >= 0 || t.extrato_id) {
      return res.status(409).json({ erro: "Essa linha veio do extrato do banco: exclua a linha, ou use \"trocar\" se ela estava ligada a um título." });
    }
    if (t.origem === "cartao") {
      return res.status(409).json({ erro: "Essa é uma compra do cartão: exclua a compra na aba Cartões." });
    }
    if (t.origem === "parcial") {
      return res.status(409).json({ erro: "Essa é uma parte paga de um título maior. Exclua a parte e ajuste o valor do título em aberto." });
    }
    const r = await supa(`${base("fin_lancamento")}?id=eq.${id}`, { method: "PATCH", headers: cab(tok, REP),
      body: JSON.stringify({ situacao: "aberto", data: t.vencimento || t.data, conciliado: false, revisar: false }) });
    if (!um(r)) return recusado(res);
    return res.status(200).json({ ok: true, lancamento: um(r) });
  }
  /* A UNIÃO (0134): unir, tirar um título dela, desfazer, e pagar à mão de uma vez. Ligar a uma
   * linha do banco é o "dividir" da Conciliação, com os títulos da união. */
  if (req.method === "POST" && String(req.query.acao || "") === "unir") {
    const [st, corpo] = await unirTitulos(tok, await corpoDe(req) || {});
    return res.status(st).json(corpo);
  }
  if (req.method === "POST" && String(req.query.acao || "") === "sair_uniao") {
    const id = idOuNulo(req.query.id);
    if (!id) return res.status(400).json({ erro: "id inválido." });
    await supa(`${base("fin_lancamento")}?id=eq.${id}&situacao=eq.aberto`, { method: "PATCH", headers: cab(tok), body: JSON.stringify({ uniao_id: null }) });
    return res.status(200).json({ ok: true });
  }
  if (req.method === "POST" && String(req.query.acao || "") === "desunir") {
    const id = idOuNulo(req.query.id);
    if (!id) return res.status(400).json({ erro: "id inválido." });
    await supa(`${base("fin_lancamento")}?uniao_id=eq.${id}&situacao=eq.aberto`, { method: "PATCH", headers: cab(tok), body: JSON.stringify({ uniao_id: null }) });
    const resta = await supa(`${base("fin_lancamento")}?select=id&uniao_id=eq.${id}&limit=1`, { headers: cab(tok) }) || [];
    if (!resta.length) await supa(`${base("fin_uniao")}?id=eq.${id}`, { method: "DELETE", headers: cab(tok) });
    return res.status(200).json({ ok: true });
  }
  if (req.method === "POST" && String(req.query.acao || "") === "baixar_uniao") {
    const id = idOuNulo(req.query.id);
    const c = await corpoDe(req) || {};
    const contaId = idOuNulo(c.conta_id);
    if (!id || !contaId) return res.status(400).json({ erro: "Escolha de qual banco saiu." });
    const r = await supa(`${base("fin_lancamento")}?uniao_id=eq.${id}&situacao=eq.aberto`, { method: "PATCH", headers: cab(tok, REP),
      body: JSON.stringify({ situacao: "efetivado", conta_id: contaId, data: dataISO(c.data) || hojeAqui(), conciliado: !!c.conciliado, revisar: false }) }) || [];
    return res.status(200).json({ ok: true, baixados: r.length });
  }
  /* DIVIDIR O TÍTULO EM TÍTULOS MENORES (0203, 04/12/2026, o Derek: "os negociadores colocam débitos todos juntos
   * num título só pra descontar do cliente, mas ali tem cautelar, vistoria, despachante… precisamos destrinchar pra
   * depois fazer a conciliação"). O título em aberto vira N títulos com a mesma soma: o primeiro pedaço fica no
   * próprio título, os outros nascem ao lado, com os mesmos dados (conta, carro, centro, competência, vencimento).
   * NO TÍTULO DO CONTRATO DO CARRO (`custo:<id>`) a divisão é na LINHA DE CUSTO do carro, que é de onde o título
   * nasce: sem isso a sincronização juntaria tudo de volta. Cada pedaço vira uma linha de `estoque_custo` com o tipo
   * escolhido (cautelar, documentação…) — que é o que a rentabilidade lê — e o título dela. A linha original fica
   * marcada (`desdobrado`) para o check list não refazer o total dela por cima. */
  if (req.method === "POST" && String(req.query.acao || "") === "desdobrar") {
    const id = idOuNulo(req.query.id);
    const c = await corpoDe(req) || {};
    if (!id) return res.status(400).json({ erro: "id inválido." });
    const t = um(await supa(`${base("fin_lancamento")}?select=*,fin_rateio(id)&id=eq.${id}`, { headers: cab(tok) }));
    if (!t || t.situacao !== "aberto") return res.status(409).json({ erro: "Só se divide título em aberto (o pago se divide na Conciliação)." });
    if (t.uniao_id) return res.status(409).json({ erro: "Este título está numa união: tire-o da união antes de dividir." });
    if ((t.fin_rateio || []).length) return res.status(409).json({ erro: "Este título está repartido em categorias: desfaça a repartição antes." });
    const saida = Number(t.debito) > 0;
    const total = Math.round(((Number(t.debito) || 0) + (Number(t.credito) || 0)) * 100) / 100;
    const partes = (Array.isArray(c.partes) ? c.partes : []).map((x) => ({
      descricao: texto(x.descricao) || null, valor: Math.round((decimal(x.valor) || 0) * 100) / 100,
      tipo: TIPOS_CUSTO_OK.indexOf(String(x.tipo || "")) >= 0 ? String(x.tipo) : null, categoria_id: idOuNulo(x.categoria_id),
    })).filter((x) => x.valor > 0);
    if (partes.length < 2) return res.status(400).json({ erro: "Divida em pelo menos duas partes, cada uma com valor." });
    const soma = Math.round(partes.reduce((s2, x) => s2 + x.valor, 0) * 100) / 100;
    if (Math.abs(soma - total) >= 0.01) return res.status(400).json({ erro: `As partes somam ${soma.toFixed(2).replace(".", ",")} e o título é de ${total.toFixed(2).replace(".", ",")}.` });
    const k = String(t.item_contrato || "");
    try {
      if (k.startsWith("custo:") && t.estoque_id) {
        if (k.indexOf("#") >= 0) return res.status(409).json({ erro: "Este título é uma parte já paga de outro." });
        const cid = idOuNulo(k.slice(6));
        const pagas = await supa(`${base("fin_lancamento")}?select=id&estoque_id=eq.${t.estoque_id}&item_contrato=like.${encodeURIComponent(k)}%23*&situacao=neq.cancelado&limit=1`, { headers: cab(tok) }).catch(() => []) || [];
        if (pagas.length) return res.status(409).json({ erro: "Este custo já teve um pagamento parcial: divida o que falta na Conciliação." });
        const cu = um(await supa(`${base("estoque_custo")}?select=*&id=eq.${cid}`, { headers: cab(tok) }));
        if (!cu) return res.status(404).json({ erro: "A linha de custo do carro deste título não existe mais." });
        if (Number(cu.previsto) < 0 || cu.tipo === "receita_extra") return res.status(409).json({ erro: "Receita extra não se divide aqui." });
        const ev = um(await supa(`${base("estoque")}?select=descricao_carro,veiculo(placa,marca_modelo)&id=eq.${t.estoque_id}`, { headers: cab(tok) }));
        const v = (ev && ev.veiculo) || { marca_modelo: ev && ev.descricao_carro };
        const carro = [v.marca_modelo, v.placa].filter(Boolean).join(" ");
        const pago = cu.realizado != null;
        const TIPO_NEG = { quitacao: "quitacao", debitos: "debitos" };
        const chaveCl = cu.chave_checklist || `${cu.tipo}|${String(cu.descricao || "").trim().toLowerCase()}`;
        const [p0, ...resto] = partes;
        const tipo0 = p0.tipo || cu.tipo;
        await supa(`${base("estoque_custo")}?id=eq.${cid}`, { method: "PATCH", headers: cab(tok), body: JSON.stringify({
          tipo: tipo0, descricao: p0.descricao || cu.descricao, previsto: p0.valor, ...(pago ? { realizado: p0.valor } : {}),
          desdobrado: true, ...(cu.do_fechamento ? { chave_checklist: chaveCl } : {}) }) });
        await supa(`${base("fin_lancamento")}?id=eq.${t.id}&situacao=eq.aberto`, { method: "PATCH", headers: cab(tok), body: JSON.stringify({
          debito: p0.valor, tipo_negociacao: TIPO_NEG[tipo0] || "outro", descricao: `${p0.descricao || cu.descricao || tipo0} · ${carro}` }) });
        const novos = [];
        for (const p of resto) {
          const tp = p.tipo || cu.tipo;
          const nc = um(await supa(base("estoque_custo"), { method: "POST", headers: cab(tok, REP), body: JSON.stringify({
            estoque_id: t.estoque_id, tipo: tp, descricao: p.descricao || null, previsto: p.valor, ...(pago ? { realizado: p.valor, pago_em: cu.pago_em || null } : {}),
            do_fechamento: false, desdobrado_de: cid }) }));
          if (!nc) throw new Error("Não consegui criar a linha de custo de um pedaço.");
          const nt = um(await supa(base("fin_lancamento"), { method: "POST", headers: cab(tok, REP), body: JSON.stringify({
            situacao: "aberto", origem: "contrato", item_contrato: `custo:${nc.id}`, estoque_id: t.estoque_id, tipo_negociacao: TIPO_NEG[tp] || "outro",
            categoria_id: t.categoria_id, descricao: `${p.descricao || tp} · ${carro}`, favorecido: t.favorecido || null, favorecido_id: t.favorecido_id || null,
            conta_id: t.conta_id || null, centro_custo_id: t.centro_custo_id || null, debito: p.valor, credito: 0,
            vencimento: t.vencimento, data: t.data || t.vencimento, competencia: t.competencia }) }));
          novos.push(nt && nt.id);
        }
        return res.status(200).json({ ok: true, partes: partes.length, novos });
      }
      // Título comum: o primeiro pedaço fica nele, os outros nascem ao lado.
      const [p0, ...resto] = partes;
      const lado = (v) => (saida ? { debito: v, credito: 0 } : { debito: 0, credito: v });
      await supa(`${base("fin_lancamento")}?id=eq.${t.id}&situacao=eq.aberto`, { method: "PATCH", headers: cab(tok), body: JSON.stringify({
        ...lado(p0.valor), ...(p0.descricao ? { descricao: p0.descricao } : {}), ...(p0.categoria_id ? { categoria_id: p0.categoria_id } : {}) }) });
      const copia = ["conta_id", "data", "vencimento", "competencia", "categoria_id", "favorecido", "favorecido_id", "funcionario_id",
        "investidor_id", "centro_custo_id", "estoque_id", "tipo_negociacao", "observacao"];
      const novos = resto.map((p) => {
        const n = { situacao: "aberto", origem: "desdobrado" };
        copia.forEach((x) => { if (t[x] != null) n[x] = t[x]; });
        n.descricao = p.descricao || t.descricao;
        if (p.categoria_id) n.categoria_id = p.categoria_id;
        return { ...n, ...lado(p.valor) };
      });
      const r = await supa(base("fin_lancamento"), { method: "POST", headers: cab(tok, REP), body: JSON.stringify(novos) });
      return res.status(200).json({ ok: true, partes: partes.length, novos: (r || []).map((x) => x.id) });
    } catch (x) { return res.status(400).json({ erro: x.message }); }
  }
  if (req.method === "POST" && ["atribuir_carro", "tirar_carro"].indexOf(String(req.query.acao || "")) >= 0) {
    const id = idOuNulo(req.query.id);
    const c = await corpoDe(req) || {};
    if (!id) return res.status(400).json({ erro: "id inválido." });
    const t = um(await supa(`${base("fin_lancamento")}?select=*,fin_rateio(id)&id=eq.${id}`, { headers: cab(tok) }));
    if (!t || t.situacao === "cancelado") return res.status(404).json({ erro: "Título não encontrado." });
    try {
      if (String(req.query.acao) === "tirar_carro") { await tirarDoCarro(tok, t); return res.status(200).json({ ok: true }); }
      const eid = idOuNulo(c.estoque_id);
      if (!eid) return res.status(400).json({ erro: "Escolha o carro." });
      const custo = await atribuirAoCarro(tok, t, eid);
      return res.status(200).json({ ok: true, custo });
    } catch (x) { return res.status(400).json({ erro: x.message }); }
  }
  if (req.method === "POST" && String(req.query.acao || "") === "baixar") {
    const id = idOuNulo(req.query.id);
    if (!id) return res.status(400).json({ erro: "id inválido." });
    const c = await corpoDe(req) || {};
    const contaId = idOuNulo(c.conta_id);
    if (!contaId) return res.status(400).json({ erro: "Escolha de qual banco saiu." });
    const quando = dataISO(c.data) || hojeAqui();
    /* BAIXA PARCIAL (07/11/2026, o Derek: "opção de baixa parcial"). Pagou
     * menos que o título: nasce um lançamento efetivado com o que foi pago
     * (a parte), e o título continua aberto com o que falta. A parte leva
     * o item do contrato com sufixo (`item#…`), e a geração dos títulos do
     * carro desconta as partes do que ainda falta. */
    const pago = decimal(c.valor);
    if (pago != null && pago > 0) {
      const t = um(await supa(`${base("fin_lancamento")}?select=*&id=eq.${id}&situacao=eq.aberto`, { headers: cab(tok) }));
      if (!t) return res.status(409).json({ erro: "Título não está mais aberto." });
      const total = (Number(t.debito) || 0) + (Number(t.credito) || 0);
      if (pago < total - 0.004) {
        const parte = await parteDoTitulo(tok, t, pago, { conta_id: contaId, data: quando, conciliado: !!c.conciliado });
        return res.status(200).json({ ok: true, parcial: true, falta: Math.round((total - pago) * 100) / 100, lancamento: parte });
      }
    }
    const r = await supa(`${base("fin_lancamento")}?id=eq.${id}&situacao=eq.aberto`, {
      method: "PATCH", headers: cab(tok, REP),
      body: JSON.stringify({ situacao: "efetivado", conta_id: contaId, data: quando, conciliado: !!c.conciliado, revisar: false }),
    });
    if (!um(r)) return res.status(409).json({ erro: "Título não está mais aberto." });
    return res.status(200).json({ ok: true, lancamento: um(r) });
  }

  res.setHeader("Allow", "GET, POST");
  return res.status(405).json({ erro: "Use GET ou POST." });
}

/**
 * O fluxo de caixa projetado: o saldo de hoje mais o que vence.
 *
 * É a pergunta que o BPO faz toda segunda — "dá para pagar a folha
 * dia 5?" — e a única que a lista de títulos sozinha não responde.
 * Semana a semana, para caber na cabeça; o dia exato está na fila.
 */
async function fluxo(req, res, tok) {
  const semanas = Math.min(26, Math.max(2, Math.trunc(Number(req.query.semanas) || 8)));
  const hoje = hojeAqui();
  const [contas, mov, abertos] = await Promise.all([
    supa(`${base("fin_conta")}?select=id,nome,saldo_inicial,saldo_inicial_em&ativa=is.true`, { headers: cab(tok) }),
    supa(`${base("fin_lancamento")}?select=conta_id,data,debito,credito&situacao=eq.efetivado&data=lte.${hoje}&limit=100000`, { headers: cab(tok) }),
    supa(`${base("fin_lancamento")}?select=id,debito,credito,vencimento,descricao,favorecido,fin_favorecido(nome)&situacao=eq.aberto&limit=2000`, { headers: cab(tok) }),
  ]);
  // Cada conta conta a partir da própria abertura, e só conta ativa.
  const inicioDe = {};
  (contas || []).forEach((c) => { inicioDe[c.id] = c.saldo_inicial_em ? String(c.saldo_inicial_em).slice(0, 10) : ""; });
  const saldoHoje = (contas || []).reduce((t, c) => t + (Number(c.saldo_inicial) || 0), 0) +
    (mov || []).filter((l) => l.conta_id in inicioDe && (!inicioDe[l.conta_id] || String(l.data) >= inicioDe[l.conta_id]))
      .reduce((t, l) => t + (Number(l.credito) || 0) - (Number(l.debito) || 0), 0);

  const dia = (iso, mais) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + mais); return d.toISOString().slice(0, 10); };
  const faixas = [];
  for (let i = 0; i < semanas; i++) faixas.push({ de: dia(hoje, i * 7), ate: dia(hoje, i * 7 + 6), entra: 0, sai: 0, vencido: 0 });

  let atrasado = 0;
  (abertos || []).forEach((l) => {
    const v = l.vencimento || hoje;
    const deb = Number(l.debito) || 0, cred = Number(l.credito) || 0;
    if (v < hoje) { atrasado += cred - deb; faixas[0].vencido += deb; return; }
    const f = faixas.filter((x) => v >= x.de && v <= x.ate)[0];
    // O que vence depois da última semana fica de fora e é dito à parte.
    if (!f) return;
    f.entra += cred; f.sai += deb;
  });

  let acumulado = saldoHoje + atrasado;
  const linhas = faixas.map((f) => {
    acumulado += f.entra - f.sai;
    return { ...f, saldo: Math.round(acumulado * 100) / 100 };
  });
  const negativa = linhas.filter((l) => l.saldo < 0)[0] || null;

  return res.status(200).json({
    hoje, saldo_hoje: Math.round(saldoHoje * 100) / 100,
    vencido: Math.round(atrasado * 100) / 100,
    semanas: linhas,
    fica_negativo_em: negativa ? negativa.de : null,
  });
}

/** O histórico de um lançamento: quem mudou o quê. */
async function log(req, res, tok) {
  const id = idOuNulo(req.query.lancamento_id);
  if (!id) return res.status(400).json({ erro: "lancamento_id inválido." });
  const [linhas, quem] = await Promise.all([
    supa(`${base("fin_log")}?select=*&lancamento_id=eq.${id}&order=quando.desc&limit=100`, { headers: cab(tok) }),
    supa(`${URL_BASE}/rest/v1/perfil?select=id,nome`, { headers: cab(tok) }),
  ]);
  const nomes = {};
  (quem || []).forEach((p) => { nomes[p.id] = p.nome; });
  return res.status(200).json({
    log: (linhas || []).map((l) => ({ ...l, quem_nome: nomes[l.quem] || null })),
  });
}

/**
 * O rateio de um lançamento.
 *
 * PUT troca o conjunto inteiro, não faz diferença de linhas: a tela
 * edita a repartição como um bloco, e apagar-e-gravar é o que evita
 * ficar com metade do rateio velho e metade do novo se algo falhar no
 * meio.
 */
async function rateio(req, res, tok) {
  const lid = idOuNulo(req.query.lancamento_id);
  if (!lid) return res.status(400).json({ erro: "lancamento_id inválido." });

  if (req.method === "GET") {
    const lista = await supa(`${base("fin_rateio")}?select=*&lancamento_id=eq.${lid}&order=criado_em.asc`, { headers: cab(tok) });
    return res.status(200).json({ rateios: lista || [] });
  }

  if (req.method === "PUT") {
    const c = await corpoDe(req);
    if (!c) return res.status(400).json({ erro: "Corpo vazio ou fora do formato JSON." });
    const l = um(await supa(`${base("fin_lancamento")}?select=debito,credito&id=eq.${lid}`, { headers: cab(tok) }));
    if (!l) return res.status(404).json({ erro: "Lançamento não encontrado." });
    const total = (Number(l.debito) || 0) + (Number(l.credito) || 0);

    const itens = (Array.isArray(c.itens) ? c.itens : []).slice(0, 60)
      .map((x) => ({
        lancamento_id: lid,
        valor: Math.abs(decimal(x.valor) || 0),
        categoria_id: idOuNulo(x.categoria_id),
        estoque_id: idOuNulo(x.estoque_id),
        tipo_negociacao: TIPOS_NEG.indexOf(String(x.tipo_negociacao)) >= 0 ? x.tipo_negociacao : null,
        funcionario_id: idOuNulo(x.funcionario_id),
        descricao: texto(x.descricao),
      }))
      .filter((x) => x.valor > 0);

    const soma = itens.reduce((t, x) => t + x.valor, 0);
    // Passar do valor do lançamento inventaria dinheiro; ficar abaixo
    // é permitido, e a sobra continua na categoria do cabeçalho.
    if (Math.round(soma * 100) > Math.round(total * 100)) {
      return res.status(400).json({ erro: `A soma das partes (${soma.toFixed(2)}) passa do valor do lançamento (${total.toFixed(2)}).` });
    }

    await supa(`${base("fin_rateio")}?lancamento_id=eq.${lid}`, { method: "DELETE", headers: cab(tok) });
    let salvos = [];
    if (itens.length) {
      salvos = await supa(base("fin_rateio"), { method: "POST", headers: cab(tok, REP), body: JSON.stringify(itens) }) || [];
      if (!salvos.length) return recusado(res);
    }
    return res.status(200).json({ ok: true, rateios: salvos, sobra: Math.round((total - soma) * 100) / 100 });
  }

  res.setHeader("Allow", "GET, PUT");
  return res.status(405).json({ erro: "Use GET ou PUT." });
}

/**
 * O que a negociação combinou, para conferir contra o lançamento.
 *
 * É daqui que sai o "está de acordo?": o valor previsto de cada parte
 * do negócio daquele carro, e o quanto já foi pago nela.
 */
async function negociacao(req, res, tok) {
  const eid = idOuNulo(req.query.estoque_id);
  if (!eid) return res.status(400).json({ erro: "estoque_id inválido." });
  const [e, lancs] = await Promise.all([
    supa(`${base("estoque")}?select=id,valor_compra,valor_venda,veiculo(placa,marca_modelo),comprador(nome),estoque_custo(tipo,previsto,realizado)&id=eq.${eid}`, { headers: cab(tok) }),
    supa(`${base("fin_lancamento")}?select=id,debito,credito,estoque_id,tipo_negociacao,fin_rateio(valor,estoque_id,tipo_negociacao)&or=(estoque_id.eq.${eid},fin_rateio.estoque_id.eq.${eid})&limit=500`, { headers: cab(tok) }),
  ]);
  const est = um(e);
  if (!est) return res.status(404).json({ erro: "Carro não encontrado." });
  const val = (x) => (x.realizado == null ? Number(x.previsto) || 0 : Number(x.realizado) || 0);
  const soma = (tipo) => (est.estoque_custo || []).filter((x) => x.tipo === tipo).reduce((t, x) => t + val(x), 0);

  const pago = {};
  (lancs || []).forEach((l) => {
    partesDe(l).forEach((p) => {
      if (p.estoque_id !== eid || !p.tipo_negociacao) return;
      pago[p.tipo_negociacao] = (pago[p.tipo_negociacao] || 0) + Math.abs(p.valor);
    });
  });

  return res.status(200).json({
    carro: { placa: est.veiculo && est.veiculo.placa, modelo: est.veiculo && est.veiculo.marca_modelo, comprador: est.comprador && est.comprador.nome },
    previsto: {
      pagto_cliente: Number(est.valor_compra) || 0,
      quitacao: soma("quitacao"),
      debitos: soma("debitos"),
      pagto_lojista: Number(est.valor_venda) || 0,
      reembolso: 0, outro: 0,
    },
    pago,
  });
}

/* ------------------ vales e folha ------------------ */

/* O título a pagar de um vale (0127): a pessoa, a categoria Vale (ou a do salário) e o valor. */
async function tituloDoVale(tok, l) {
  const cfg = await supa(`${base("fin_config")}?select=*&id=eq.1`, { headers: cab(tok) }).then(um).catch(() => null);
  const func = um(await supa(`${base("fin_funcionario")}?select=nome&id=eq.${l.funcionario_id}`, { headers: cab(tok) }).catch(() => []));
  const catVale = um(await supa(`${base("fin_categoria")}?select=id&nome=eq.Vale&ativa=eq.true`, { headers: cab(tok) }).catch(() => []));
  const catDoVale = (catVale && catVale.id) || (cfg && cfg.folha_cat_salario) || null;
  if (!catDoVale) return null;
  const desc = `Vale — ${(func && func.nome) || "funcionário"}${l.descricao ? ` (${l.descricao})` : ""}`;
  return um(await supa(base("fin_lancamento"), { method: "POST", headers: cab(tok, REP), body: JSON.stringify({
    data: l.data, vencimento: l.data, competencia: l.competencia, categoria_id: catDoVale,
    descricao: desc, favorecido: (func && func.nome) || null, funcionario_id: l.funcionario_id,
    debito: l.valor, credito: 0, situacao: "aberto", origem: "vale" }) }).catch(() => null));
}

async function vale(req, res, tok) {
  if (req.method === "GET") {
    const comp = competenciaDe(req.query.competencia) || competenciaDe(hojeAqui());
    const lista = await supa(`${base("fin_vale")}?select=*,fin_funcionario(id,nome)&competencia=eq.${comp}&order=data.asc`, { headers: cab(tok) });
    // Cada vale novo tem um título; o estado dele (a pagar / pago no banco) vem junto.
    const ids = (lista || []).map((v) => v.lancamento_id).filter(Boolean);
    let tits = {};
    if (ids.length) {
      const ts = await supa(`${base("fin_lancamento")}?select=id,situacao,extrato_id&id=in.(${ids.join(",")})`, { headers: cab(tok) }).catch(() => []);
      (ts || []).forEach((t) => { tits[t.id] = t; });
    }
    return res.status(200).json({ competencia: comp, vales: (lista || []).map((v) => ({ ...v, titulo: v.lancamento_id ? (tits[v.lancamento_id] || null) : null })) });
  }
  if (req.method === "POST" || req.method === "PATCH") {
    const c = await corpoDe(req);
    if (!c) return res.status(400).json({ erro: "Corpo vazio ou fora do formato JSON." });
    const l = {};
    if (c.funcionario_id !== undefined) l.funcionario_id = idOuNulo(c.funcionario_id);
    if (c.data !== undefined) l.data = dataISO(c.data);
    if (c.competencia !== undefined) l.competencia = competenciaDe(c.competencia);
    if (c.valor !== undefined) l.valor = Math.abs(decimal(c.valor) || 0);
    if (c.descricao !== undefined) l.descricao = texto(c.descricao);
    if (c.descontado !== undefined) l.descontado = !!c.descontado;
    if (c.desconto !== undefined) l.desconto = !!c.desconto;
    if (req.method === "POST") {
      if (!l.funcionario_id || !l.valor) return res.status(400).json({ erro: "Informe o funcionário e o valor." });
      l.data = l.data || hojeAqui(); l.competencia = l.competencia || competenciaDe(l.data);
      /* O VALE É UM TÍTULO (0127, 08/11/2026). Além do registro que desconta do líquido na
       * Folha, nasce um título a pagar com a pessoa e a categoria da folha: é ele que a
       * Conciliação liga ao PIX, e é por ele que o DRE e a projeção enxergam o vale como
       * pagamento da pessoa. Sem categoria da folha configurada, nasce só o registro. */
      /* DESCONTO (falta, cobrança): não sai dinheiro — só abate do líquido na Folha e da folha prevista. */
      const titulo = l.desconto ? null : await tituloDoVale(tok, l);
      if (titulo) l.lancamento_id = titulo.id;
      const r = await supa(base("fin_vale"), { method: "POST", headers: cab(tok, REP), body: JSON.stringify(l) });
      if (!um(r)) return recusado(res);
      return res.status(201).json({ ok: true, vale: um(r), titulo: !!titulo, aviso: titulo || l.desconto ? undefined : "O vale foi registrado na Folha, mas não virou título: escolha as categorias da folha na aba Folha." });
    }
    const id = String(req.query.id || "");
    if (!RX_ID.test(id)) return res.status(400).json({ erro: "id inválido." });
    /* Trocar entre desconto e adiantamento: o desconto perde o título em aberto (não sai dinheiro); o
     * adiantamento ganha o título a pagar. Já pago no banco, não vira desconto. */
    if (l.desconto !== undefined) {
      const at = um(await supa(`${base("fin_vale")}?select=*&id=eq.${id}`, { headers: cab(tok) }).catch(() => []));
      if (at && l.desconto && at.lancamento_id) {
        const t = um(await supa(`${base("fin_lancamento")}?select=situacao,extrato_id&id=eq.${at.lancamento_id}`, { headers: cab(tok) }).catch(() => []));
        if (t && (t.situacao === "efetivado" || t.extrato_id)) return res.status(409).json({ erro: "Esse vale já foi pago no banco: é adiantamento, não desconto." });
        await supa(`${base("fin_lancamento")}?id=eq.${at.lancamento_id}&situacao=eq.aberto`, { method: "PATCH", headers: cab(tok), body: JSON.stringify({ situacao: "cancelado" }) }).catch(() => {});
        l.lancamento_id = null;
      } else if (at && !l.desconto && !at.lancamento_id) {
        const t = await tituloDoVale(tok, { ...at, ...l });
        if (t) l.lancamento_id = t.id;
      }
    }
    const r = await supa(`${base("fin_vale")}?id=eq.${id}`, { method: "PATCH", headers: cab(tok, REP), body: JSON.stringify(l) });
    if (!um(r)) return recusado(res);
    // Enquanto o título está em aberto, acompanha o vale; depois de pago no banco, não se mexe.
    const v = um(r);
    if (v && v.lancamento_id && (l.valor !== undefined || l.data !== undefined || l.descricao !== undefined)) {
      const mud = {};
      if (l.valor !== undefined) mud.debito = l.valor;
      if (l.data !== undefined) { mud.data = l.data; mud.vencimento = l.data; }
      if (l.competencia !== undefined) mud.competencia = l.competencia;
      await supa(`${base("fin_lancamento")}?id=eq.${v.lancamento_id}&situacao=eq.aberto`, { method: "PATCH", headers: cab(tok), body: JSON.stringify(mud) }).catch(() => {});
    }
    return res.status(200).json({ ok: true, vale: v });
  }
  if (req.method === "DELETE") {
    const id = String(req.query.id || "");
    if (!RX_ID.test(id)) return res.status(400).json({ erro: "id inválido." });
    const atual = um(await supa(`${base("fin_vale")}?select=lancamento_id&id=eq.${id}`, { headers: cab(tok) }).catch(() => []));
    if (atual && atual.lancamento_id) {
      const t = um(await supa(`${base("fin_lancamento")}?select=situacao&id=eq.${atual.lancamento_id}`, { headers: cab(tok) }).catch(() => []));
      if (t && t.situacao === "efetivado") return res.status(409).json({ erro: "Esse vale já foi pago no banco. Desfaça o vínculo na Conciliação antes de apagar." });
    }
    const r = await supa(`${base("fin_vale")}?id=eq.${id}`, { method: "DELETE", headers: cab(tok, REP) });
    if (!um(r)) return recusado(res);
    // O título em aberto que nasceu com o vale vai junto; o que já ligou ao banco fica.
    if (atual && atual.lancamento_id) {
      await supa(`${base("fin_lancamento")}?id=eq.${atual.lancamento_id}&situacao=eq.aberto`, { method: "PATCH", headers: cab(tok), body: JSON.stringify({ situacao: "cancelado" }) }).catch(() => {});
    }
    return res.status(200).json({ ok: true });
  }
  res.setHeader("Allow", "GET, POST, PATCH, DELETE");
  return res.status(405).json({ erro: "Use GET, POST, PATCH ou DELETE." });
}

/* OS VALES DO MÊS, POR PESSOA (04/12/2026, o Derek: os vales pagos pela Conciliação em 19/11 não
 * apareceram na Folha, e o financeiro lançou de novo). A Folha só lia `fin_vale` — o vale lançado na aba.
 * O PIX categorizado na Conciliação como "Vale", com a pessoa, não virava vale. Agora conta também a linha
 * da categoria Vale com a pessoa (paga ou em aberto) que não é de um vale da aba: nem o título que o vale
 * criou, nem a linha do banco ligada a esse título, nem a que paga um vale da aba ainda em aberto (mesma
 * pessoa e mesmo valor) — essa é o mesmo vale, contado uma vez. */
async function valesPorPessoa(tok, comp, fid) {
  const fp = fid ? `&funcionario_id=eq.${fid}` : "";
  const [vales, cats] = await Promise.all([
    supa(`${base("fin_vale")}?select=funcionario_id,valor,lancamento_id&competencia=eq.${comp}${fp}`, { headers: cab(tok) }),
    supa(`${base("fin_categoria")}?select=id&nome=eq.Vale`, { headers: cab(tok) }).catch(() => []),
  ]);
  const por = {};
  (vales || []).forEach((v) => { por[v.funcionario_id] = (por[v.funcionario_id] || 0) + (Number(v.valor) || 0); });
  const catIds = (cats || []).map((c) => c.id);
  if (!catIds.length) return por;
  const tids = (vales || []).map((v) => v.lancamento_id).filter(Boolean);
  const [linhas, tits] = await Promise.all([
    supa(`${base("fin_lancamento")}?select=id,funcionario_id,debito,credito,situacao&categoria_id=in.(${catIds.join(",")})` +
      `&funcionario_id=not.is.null&situacao=in.(aberto,efetivado)&competencia=eq.${comp}${fp}&limit=2000`, { headers: cab(tok) }).catch(() => []),
    tids.length ? supa(`${base("fin_lancamento")}?select=id,situacao,extrato_id&id=in.(${tids.join(",")})`, { headers: cab(tok) }).catch(() => []) : Promise.resolve([]),
  ]);
  const cobertas = new Set(tids);
  const titPor = {}; (tits || []).forEach((t) => { titPor[t.id] = t; if (t.extrato_id) cobertas.add(t.extrato_id); });
  // Vales da aba cujo título ainda está em aberto: a linha do banco de mesma pessoa e valor é o pagamento dele.
  const abertos = (vales || []).filter((v) => v.lancamento_id && titPor[v.lancamento_id] && titPor[v.lancamento_id].situacao === "aberto")
    .map((v) => ({ fid: v.funcionario_id, valor: Number(v.valor) || 0, usado: false }));
  (linhas || []).forEach((l) => {
    if (cobertas.has(l.id)) return;
    const v = Math.round(((Number(l.debito) || 0) - (Number(l.credito) || 0)) * 100) / 100;
    if (!v) return;
    const par = l.situacao === "efetivado" && abertos.find((a) => !a.usado && a.fid === l.funcionario_id && Math.abs(a.valor - v) < 0.005);
    if (par) { par.usado = true; return; }
    por[l.funcionario_id] = (por[l.funcionario_id] || 0) + v;
  });
  return por;
}

/**
 * A folha do mês: uma linha por funcionário ativo, mesmo sem nada
 * gravado ainda. Vales vêm somados dos lançados para a competência;
 * o líquido é calculado aqui e gravado, para que a folha de janeiro
 * não mude se a regra mudar em março.
 */
/* A FOLHA DO MÊS, como a aba Folha a mostra — e o DRE projetado lê a
 * mesma, para a folha prevista ser uma só nas duas telas. */
async function folhaDoMes(tok, comp, opts) {
    const [funcs, gravadas, vales, colabs, proj] = await Promise.all([
    supa(`${base("fin_funcionario")}?select=*&order=nome.asc`, { headers: cab(tok) }),
    supa(`${base("fin_folha")}?select=*&competencia=eq.${comp}`, { headers: cab(tok) }),
    valesPorPessoa(tok, comp),
    supa(`${base("colaborador")}?select=id,nome_completo,fin_funcionario_id,desligado_em,inicio_em`, { headers: cab(tok) }).catch(() => []),
    projecaoRemuneracao(tok, comp, opts).catch(() => null),
  ]);
  const gPor = {}; (gravadas || []).forEach((g) => { gPor[g.funcionario_id] = g; });
  const vPor = vales || {};
  // Os vales de DESCONTO (falta, cobrança) do mês: não são pagamento, reduzem o que a pessoa vai receber.
  const descs = await supa(`${base("fin_vale")}?select=funcionario_id,valor&competencia=eq.${comp}&desconto=eq.true`, { headers: cab(tok) }).catch(() => []);
  const dPor = {}; (descs || []).forEach((v) => { dPor[v.funcionario_id] = (dPor[v.funcionario_id] || 0) + (Number(v.valor) || 0); });
  /* O COMBINADO DE CADA UM (0081) vira salário, comissão e bonificação:
   * o fixo é salário, os bônus são bonificação, o resto (variável,
   * vendas, faixas) é comissão. É sugestão até alguém salvar — a linha
   * gravada continua mandando, porque é ela que diz o que foi pago. */
  const colabPorFin = {}; (colabs || []).forEach((c) => { if (c.fin_funcionario_id) colabPorFin[c.fin_funcionario_id] = c; });
  const projPorColab = {}; ((proj && proj.pessoas) || []).forEach((p) => { projPorColab[p.colaborador_id] = p; });
  const partes = (calc) => {
    const ls = (calc && calc.linhas) || [];
    const soma = (f) => Math.round(ls.filter(f).reduce((t, l) => t + (Number(l.valor) || 0), 0) * 100) / 100;
    return { salario: soma((l) => l.fixo), comissao: soma((l) => !l.fixo && !l.bonus), bonificacao: soma((l) => l.bonus) };
  };
  const linhas = (funcs || []).filter((f) => f.ativo || gPor[f.id]).map((f) => {
    const g = gPor[f.id];
    const col = colabPorFin[f.id];
    const p = col && projPorColab[col.id];
    const combinado = p ? { ...partes(p.agora), total: p.agora.total, ritmo: p.ritmo.total, ritmo_partes: partes(p.ritmo), perfil: p.perfil, linhas: p.agora.linhas } : null;
    const salario = g ? Number(g.salario) : combinado ? combinado.salario : Number(f.salario_base) || 0;
    const comissao = g ? Number(g.comissao) : combinado ? combinado.comissao : 0;
    const bonificacao = g ? Number(g.bonificacao) : combinado ? combinado.bonificacao : 0;
    const valesSoma = vPor[f.id] || 0;
    return {
      funcionario_id: f.id, nome: f.nome, negociador_id: f.negociador_id, gravada: !!g,
      colaborador_id: col ? col.id : null, combinado,
      salario, comissao, bonificacao, vales: valesSoma, descontos: Math.round((dPor[f.id] || 0) * 100) / 100,
      liquido: salario + comissao + bonificacao - valesSoma, pago_em: g ? g.pago_em : null,
    };
  });
  // Quem está na equipe e não está na folha: a ficha sem
  // `fin_funcionario_id`, ainda não desligada antes deste mês.
  const fora = (colabs || []).filter((c) => !c.fin_funcionario_id && c.nome_completo && (!c.desligado_em || c.desligado_em >= comp))
    .map((c) => ({ colaborador_id: c.id, nome: c.nome_completo }));
  // Quem tem combinado e não está na folha: entra só na projeção.
  const ligados = new Set(Object.values(colabPorFin).map((c) => c.id));
  const soCombinado = ((proj && proj.pessoas) || []).filter((p) => !ligados.has(p.colaborador_id))
    .map((p) => ({ nome: p.nome, ...partes(proj.aberto ? p.ritmo : p.agora) }));
  return { linhas, fora, aberto: !!(proj && proj.aberto), so_combinado: soCombinado, lucro: (proj && proj.lucro_usado) || null };
}

async function folha(req, res, tok) {
  const comp = competenciaDe(req.query.competencia) || competenciaDe(hojeAqui());
  if (req.method === "GET") {
    const f = await folhaDoMes(tok, comp);
    return res.status(200).json({ competencia: comp, folha: f.linhas, fora: f.fora, aberto: f.aberto });
  }
  // Põe na folha quem está na equipe e ainda não está: cria a pessoa da
  // folha e liga a ficha a ela, como o "pôr na folha" da ficha (0079).
  if (req.method === "POST" && String(req.query.acao || "") === "incluir") {
    const colabs = await supa(`${base("colaborador")}?select=id,nome_completo,fin_funcionario_id,desligado_em`, { headers: cab(tok) });
    const alvo = (colabs || []).filter((c) => !c.fin_funcionario_id && c.nome_completo && (!c.desligado_em || c.desligado_em >= comp));
    /* NOME REPETIDO NÃO PARA A FILA (28/10/2026). A folha tem índice
     * único no nome (0021), e a equipe tinha duas fichas "MARCOS" e
     * "Marcos": o primeiro "pôr na folha" parou no meio, com parte da
     * equipe dentro. A ficha é por pessoa (decisão 10), então são duas
     * pessoas — a segunda entra como "Marcos (2)", e o nome se corrige
     * depois. E um erro numa pessoa não derruba as outras: cada uma
     * entra ou volta em `falhas` com o motivo. */
    let feitos = 0;
    const falhas = [];
    for (const c of alvo) {
      try {
        let f = null;
        for (let n = 1; n <= 5 && !f; n++) {
          const nome = n === 1 ? c.nome_completo : `${c.nome_completo} (${n})`;
          try {
            f = um(await supa(base("fin_funcionario"), { method: "POST", headers: cab(tok, { Prefer: "return=representation" }),
              body: JSON.stringify({ nome, salario_base: 0, ativo: true }) }));
          } catch (e) {
            if (!/fin_funcionario_nome|duplicate|repetido/i.test(String(e.message || ""))) throw e;
          }
        }
        if (!f) { falhas.push({ nome: c.nome_completo, erro: "nome já usado na folha" }); continue; }
        await supa(`${base("colaborador")}?id=eq.${c.id}`, { method: "PATCH", headers: cab(tok, { Prefer: "return=minimal" }),
          body: JSON.stringify({ fin_funcionario_id: f.id }) });
        feitos++;
      } catch (e) { falhas.push({ nome: c.nome_completo, erro: String(e.message || e).slice(0, 120) }); }
    }
    return res.status(200).json({ ok: true, incluidos: feitos, falhas });
  }
  if (req.method === "PUT") {
    const c = await corpoDe(req);
    if (!c) return res.status(400).json({ erro: "Corpo vazio ou fora do formato JSON." });
    const fid = idOuNulo(c.funcionario_id);
    if (!fid) return res.status(400).json({ erro: "funcionario_id inválido." });
    const valesSoma = (await valesPorPessoa(tok, comp, fid))[fid] || 0;
    const salario = decimal(c.salario) || 0, comissao = decimal(c.comissao) || 0, bonificacao = decimal(c.bonificacao) || 0;
    const linha = {
      funcionario_id: fid, competencia: comp, salario, comissao, bonificacao, vales: valesSoma,
      liquido: salario + comissao + bonificacao - valesSoma,
      pago_em: c.pago_em === undefined ? undefined : dataISO(c.pago_em),
      atualizado_em: new Date().toISOString(),
    };
    if (linha.pago_em === undefined) delete linha.pago_em;
    const r = await supa(`${base("fin_folha")}?on_conflict=funcionario_id,competencia`, {
      method: "POST", headers: cab(tok, { Prefer: "resolution=merge-duplicates,return=representation" }), body: JSON.stringify(linha),
    });
    if (!um(r)) return recusado(res);
    return res.status(200).json({ ok: true, folha: um(r) });
  }
  res.setHeader("Allow", "GET, PUT");
  return res.status(405).json({ erro: "Use GET ou PUT." });
}

/* ------------------ handler ------------------ */

// Os carros do estoque, só placa e modelo, para o vínculo manual de um
// lançamento — quando a descrição não trouxe a placa.
/* ------------------ fechamento do mês: previsto x realizado ------------------ */

// A planilha "Controle Financeiro Completo" é um DRE gerencial de
// franquia. A estrutura dela responde duas perguntas que o DRE por
// categoria não responde: quanto sobra por carro, e quanto a loja
// custa parada.
//
//   receita operacional bruta
//   − despesas VARIÁVEIS   (andam com a venda)
//   = MARGEM DE CONTRIBUIÇÃO
//   − despesas FIXAS       (existem mesmo sem vender)
//   = resultado
//
// **Faturamento aqui é a margem BRUTA dos carros, não o valor de
// venda.** Na planilha o ticket de janeiro deu R$ 4.676 com 69 carros:
// é o que a loja ganha por carro. Somar o preço do carro inflaria a
// receita em vinte vezes e faria toda despesa parecer irrelevante.
//
// E é a margem BRUTA, não a líquida, porque cautelar e comissão
// externa aparecem logo abaixo como despesa variável — a líquida já as
// desconta, e entrariam duas vezes.

// Só as duas premissas. "Outras receitas" não vira linha livre: ela
// já tem categoria própria, e ter os dois caminhos somaria duas vezes.
const LINHAS_LIVRES = ["veiculos", "ticket"];
const mesAnterior = (comp) => {
  const [a, m] = comp.split("-").map(Number);
  const d = new Date(Date.UTC(a, m - 2, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`;
};

async function orcamentoDoMes(tok, comp) {
  const lista = await supa(`${base("fin_orcamento")}?select=categoria_id,linha,valor&competencia=eq.${comp}&limit=2000`,
    { headers: cab(tok) });
  const porCat = {}; const livres = {};
  (lista || []).forEach((o) => {
    if (o.categoria_id) porCat[o.categoria_id] = Number(o.valor) || 0;
    else if (o.linha) livres[o.linha] = Number(o.valor) || 0;
  });
  return { porCat, livres };
}

const categoriasDoFechamento = (tok) =>
  supa(`${base("fin_categoria")}?select=id,nome,grupo,no_dre,ordem,tipo_custo&ativa=eq.true&order=ordem.asc,nome.asc`, { headers: cab(tok) })
    .then((c) => c || []);

/**
 * O realizado de UM mês, do jeito do fechamento: lançamentos
 * efetivados da competência, somados pelas partes do rateio, mais a
 * margem bruta dos carros vendidos. O Fechamento (um mês) e o Ano (doze)
 * passam os dois por aqui — duas contas da mesma linha discordariam na
 * primeira categoria nova.
 *
 * `retiradas` é o grupo `retirada`, que fica fora do resultado e a
 * planilha mostra embaixo dele, como distribuição de lucro.
 */
async function realizadoDoMes(tok, comp, cats) {
  const [lanc, vendidos] = await Promise.all([
    supa(`${base("fin_lancamento")}?select=debito,credito,situacao,categoria_id,estoque_id,tipo_negociacao,funcionario_id,` +
      `fin_rateio(valor,categoria_id,estoque_id,tipo_negociacao,funcionario_id)&situacao=eq.efetivado&competencia=eq.${comp}&limit=10000`,
      { headers: cab(tok) }),
    vendidosNoMes(tok, comp),
  ]);
  const catPorId = {};
  (cats || []).forEach((c) => { catPorId[c.id] = c; });
  const real = {}; const retiradas = {};
  let semCategoria = 0;
  (lanc || []).forEach((l) => {
    partesDe(l).forEach((p) => {
      const c = p.categoria_id ? catPorId[p.categoria_id] : null;
      if (!c) { semCategoria += p.valor; return; }
      if (c.grupo === "retirada") { retiradas[c.id] = (retiradas[c.id] || 0) + p.valor; return; }
      if (c.tipo_custo === "fora" || !c.no_dre) return;
      real[c.id] = (real[c.id] || 0) + p.valor;
    });
  });
  const rent = vendidos.reduce((t, e) => t + rentabilidadeDe(e).bruta, 0);
  return { real, retiradas, semCategoria, vendidos, rent };
}

async function orcamento(req, res, tok) {
  const comp = competenciaDe(req.query.competencia) || competenciaDe(hojeAqui());

  if (req.method === "PUT") {
    const c = await corpoDe(req);
    if (!c) return res.status(400).json({ erro: "Corpo vazio ou fora do formato JSON." });
    const catId = idOuNulo(c.categoria_id);
    const linha = LINHAS_LIVRES.indexOf(String(c.linha || "")) >= 0 ? String(c.linha) : null;
    if (!catId && !linha) return res.status(400).json({ erro: "Diga a categoria ou a linha." });
    const valor = decimal(c.valor) || 0;
    // Sem on_conflict: os dois índices de unicidade são PARCIAIS (um
    // para categoria, outro para linha) e o Postgres não infere índice
    // parcial no ON CONFLICT. Procura e decide, como o api/veiculo.js.
    const filtro = catId ? `categoria_id=eq.${catId}` : `linha=eq.${linha}`;
    const ja = await supa(`${base("fin_orcamento")}?select=id&competencia=eq.${comp}&${filtro}`, { headers: cab(tok) });
    const achou = um(ja);
    const corpo = { competencia: comp, categoria_id: catId, linha, valor, atualizado_em: new Date().toISOString() };
    const r = achou
      ? await supa(`${base("fin_orcamento")}?id=eq.${achou.id}`, { method: "PATCH", headers: cab(tok, REP), body: JSON.stringify({ valor, atualizado_em: corpo.atualizado_em }) })
      : await supa(base("fin_orcamento"), { method: "POST", headers: cab(tok, REP), body: JSON.stringify(corpo) });
    if (!um(r)) return recusado(res);
    return res.status(200).json({ ok: true, item: um(r) });
  }

  if (req.method === "POST" && String(req.query.acao || "") === "copiar") {
    // Orçar do zero todo mês é o que faz o orçamento parar de existir
    // no terceiro mês. Copia o anterior e a pessoa ajusta o que mudou.
    const de = competenciaDe(req.query.de) || mesAnterior(comp);
    const origem = await supa(`${base("fin_orcamento")}?select=categoria_id,linha,valor&competencia=eq.${de}&limit=2000`,
      { headers: cab(tok) });
    if (!(origem || []).length) return res.status(400).json({ erro: `Não há orçamento em ${de} para copiar.` });
    await supa(`${base("fin_orcamento")}?competencia=eq.${comp}`, { method: "DELETE", headers: cab(tok) });
    const novas = origem.map((o) => ({ competencia: comp, categoria_id: o.categoria_id, linha: o.linha, valor: o.valor }));
    const r = await supa(base("fin_orcamento"), { method: "POST", headers: cab(tok, REP), body: JSON.stringify(novas) });
    if (!Array.isArray(r)) return recusado(res);
    return res.status(200).json({ ok: true, copiadas: r.length, de });
  }

  if (req.method !== "GET") { res.setHeader("Allow", "GET, PUT, POST"); return res.status(405).json({ erro: "Use GET, PUT ou POST." }); }

  const [cats, orc] = await Promise.all([categoriasDoFechamento(tok), orcamentoDoMes(tok, comp)]);
  const { real, semCategoria, vendidos, rent } = await realizadoDoMes(tok, comp, cats);
  const prev = orc.livres;
  const vPrev = prev.veiculos || 0;
  const tPrev = prev.ticket || 0;

  // Despesa vem negativa de partesDe(); aqui ela é custo, e custo se
  // lê positivo. O sinal volta na hora de somar o resultado.
  const monta = (tipo) => (cats || []).filter((c) => c.tipo_custo === tipo && c.no_dre)
    .map((c) => ({ id: c.id, nome: c.nome, grupo: c.grupo, ordem: c.ordem,
                   previsto: orc.porCat[c.id] || 0, realizado: -(real[c.id] || 0) }))
    .filter((x) => x.previsto || x.realizado);

  const variaveis = monta("variavel");
  const fixas = monta("fixa");
  const receitas = (cats || []).filter((c) => c.tipo_custo === "receita")
    .map((c) => ({ id: c.id, nome: c.nome, previsto: orc.porCat[c.id] || 0, realizado: real[c.id] || 0 }))
    .filter((x) => x.previsto || x.realizado);

  const soma = (a) => a.reduce((t, x) => ({ previsto: t.previsto + x.previsto, realizado: t.realizado + x.realizado }), { previsto: 0, realizado: 0 });
  const totVar = soma(variaveis), totFix = soma(fixas), totOut = soma(receitas);

  const faturamento = { previsto: vPrev * tPrev, realizado: rent };
  const receita = { previsto: faturamento.previsto + totOut.previsto, realizado: faturamento.realizado + totOut.realizado };
  const margem = { previsto: receita.previsto - totVar.previsto, realizado: receita.realizado - totVar.realizado };
  const resultado = { previsto: margem.previsto - totFix.previsto, realizado: margem.realizado - totFix.realizado };

  return res.status(200).json({
    competencia: comp,
    veiculos: { previsto: vPrev, realizado: vendidos.length },
    ticket: { previsto: tPrev, realizado: vendidos.length ? rent / vendidos.length : 0 },
    faturamento, outras_receitas: totOut, outras_linhas: receitas, receita,
    variaveis, total_variaveis: totVar, margem,
    fixas, total_fixas: totFix, resultado,
    sem_categoria: semCategoria,
    categorias: (cats || []).filter((c) => c.no_dre && c.tipo_custo !== "fora")
      .map((c) => ({ id: c.id, nome: c.nome, tipo_custo: c.tipo_custo, ordem: c.ordem })),
  });
}

/**
 * ===== o ano =====
 *
 * A aba FLUXO DE CAIXA da planilha do Derek (24/10/2026): os doze
 * meses lado a lado, na ordem do fechamento — receita, variáveis,
 * margem de contribuição, fixas, resultado — e embaixo as retiradas
 * dos sócios e o acumulado. O Fechamento responde "como foi este mês";
 * o Ano responde "como este mês se compara aos outros", que é a
 * pergunta que a planilha existe para responder.
 *
 * **É o mesmo realizado do Fechamento, mês a mês** (`realizadoDoMes`),
 * e não uma conta nova: a coluna de setembro aqui e o realizado de
 * setembro lá têm que ser o mesmo número.
 *
 * **Mês que ainda não chegou não é consultado.** Doze idas ao banco
 * para devolver zero seriam metade das subrequisições do Worker gastas
 * em nada — e o zero de novembro, na planilha, é célula vazia.
 */

/* O ANO, SIMPLES (08/11/2026, o Derek: "o resultado de cada mês, uma noção macro de quanto gastou em
 * cada área, e depois do resultado quanto foi de retirada pelos sócios; se não foi retirado, quanto
 * acumulou de lucro e quanto já tem acumulado; se tirou mais que o resultado, quanto saiu do caixa
 * acumulado — um pré-balanço").
 *
 * Até setembro de 2026 os números são os da planilha "Controle Financeiro Completo" (fin_historico,
 * 0132), mapeados para os grupos do plano de contas. Depois, o sistema: o que passou no banco mais os
 * títulos em aberto da competência, somados por grupo do plano (0129); a margem dos carros vendidos é a
 * receita; as retiradas são os lançamentos em categoria de retirada, por sócio. O acumulado segue a
 * regra da planilha: o do mês anterior + o resultado − as retiradas. */
async function anoGestao(req, res, tok) {
  const hoje = hojeAqui();
  const atual = competenciaDe(hoje);
  const a = /^\d{4}$/.test(String(req.query.ano || "")) ? Number(req.query.ano) : Number(hoje.slice(0, 4));
  const [hist, cats] = await Promise.all([
    supa(`${base("fin_historico")}?select=competencia,grupo,linha,valor&order=competencia.asc&limit=20000`, { headers: cab(tok) }).catch(() => []),
    supa(`${base("fin_categoria")}?select=id,nome,codigo,pai_id,grupo`, { headers: cab(tok) }),
  ]);
  const catPor = {}; (cats || []).forEach((c) => { catPor[c.id] = c; });
  const grupos = (cats || []).filter((c) => !c.pai_id && /^[2-8]$/.test(String(c.codigo || ""))).sort((x, y) => Number(x.codigo) - Number(y.codigo))
    .map((c) => ({ codigo: String(c.codigo), nome: c.nome }));
  const histPor = {};
  (hist || []).forEach((h) => { const m = String(h.competencia).slice(0, 10); (histPor[m] = histPor[m] || []).push(h); });
  const ultimoHist = Object.keys(histPor).sort().pop() || null;

  const vazio = () => ({ receita: 0, receita_linhas: {}, grupos: {}, linhas: {}, retiradas: {}, veiculos: 0, sem_categoria: 0 });
  const doHistorico = (m) => {
    const x = vazio(); x.fonte = "planilha";
    histPor[m].forEach((h) => {
      const v = Number(h.valor) || 0;
      if (h.grupo === "receita") { x.receita += v; x.receita_linhas[h.linha] = v; }
      else if (h.grupo === "veiculos") x.veiculos = v;
      else if (h.grupo === "retirada") x.retiradas[h.linha] = (x.retiradas[h.linha] || 0) + v;
      else if (h.grupo === "acumulado") x.acumulado_planilha = v;
      else if (/^[2-8]$/.test(h.grupo)) { x.grupos[h.grupo] = (x.grupos[h.grupo] || 0) + v; (x.linhas[h.grupo] = x.linhas[h.grupo] || {})[h.linha] = v; }
    });
    return x;
  };
  const codGrupoDe = (catId) => {
    const c = catPor[catId]; if (!c) return null;
    const p = c.pai_id ? catPor[c.pai_id] : c;
    const cod = String((p && p.codigo) || "").split(".")[0];
    return /^[2-8]$/.test(cod) ? cod : null;
  };
  const doSistema = async (m) => {
    const x = vazio(); x.fonte = m === atual ? "andamento" : "sistema";
    const d = await dreDoMes(tok, m);
    x.receita = Number(d.rentabilidade) || 0; x.receita_linhas["Margem dos carros"] = x.receita;
    x.veiculos = d.carros_vendidos || 0;
    x.sem_categoria = Number(d.sem_categoria) || 0;
    const soma = (catId, v) => {
      const g = codGrupoDe(catId); const c = catPor[catId];
      if (!g) { x.sem_categoria += v; return; }
      x.grupos[g] = (x.grupos[g] || 0) - v;
      const n = c ? `${c.codigo ? c.codigo + " " : ""}${c.nome}` : "—";
      (x.linhas[g] = x.linhas[g] || {})[n] = ((x.linhas[g] || {})[n] || 0) - v;
    };
    (d.linhas || []).forEach((l) => soma(l.id, Number(l.valor) || 0));
    Object.keys(d.aberto_por_cat || {}).forEach((k) => soma(k, Number(d.aberto_por_cat[k]) || 0));
    return x;
  };

  // Os meses do sistema que o acumulado precisa: do mês depois da planilha até o fim do ano pedido.
  const meses = [];
  const ini = ultimoHist ? (() => { const [y, mm] = ultimoHist.split("-").map(Number); return new Date(Date.UTC(y, mm, 1)).toISOString().slice(0, 10); })() : `${a}-01-01`;
  // Começa no primeiro mês da planilha (sem custo: é leitura da memória), para o acumulado e o
  // "acumulado no início do ano" virem certos em qualquer ano pedido.
  const primeiro = Object.keys(histPor).sort()[0] || ini;
  const comeco = [primeiro, `${a}-01-01`].sort()[0];
  void ini;
  for (let d0 = new Date(Date.parse(comeco)); ; d0.setUTCMonth(d0.getUTCMonth() + 1)) {
    const m = d0.toISOString().slice(0, 10);
    if (Number(m.slice(0, 4)) > a) break;
    meses.push(m);
  }
  const porMes = {};
  for (const m of meses) {
    if (histPor[m]) porMes[m] = doHistorico(m);
    else if (m <= atual && (!ultimoHist || m > ultimoHist)) porMes[m] = await doSistema(m);
  }
  // Retiradas do sistema: lançamentos em categoria de retirada, por quem recebeu.
  const sist = meses.filter((m) => porMes[m] && porMes[m].fonte !== "planilha");
  if (sist.length) {
    const ret = await supa(`${base("fin_lancamento")}?select=competencia,debito,credito,favorecido,descricao,fin_favorecido(nome),fin_categoria!inner(grupo)` +
      `&fin_categoria.grupo=eq.retirada&situacao=in.(aberto,efetivado)&competencia=gte.${sist[0]}&competencia=lte.${sist[sist.length - 1]}&limit=5000`, { headers: cab(tok) }).catch(() => []);
    (ret || []).forEach((l) => {
      const m = String(l.competencia).slice(0, 10); if (!porMes[m]) return;
      const quem = (l.fin_favorecido && l.fin_favorecido.nome) || l.favorecido || "Sócios";
      porMes[m].retiradas[quem] = (porMes[m].retiradas[quem] || 0) + (Number(l.debito) || 0) - (Number(l.credito) || 0);
    });
  }
  // O resultado, o retido e o acumulado, em ordem.
  let acumulado = null;
  const r2 = (v) => Math.round(v * 100) / 100;
  for (const m of meses) {
    const x = porMes[m]; if (!x) continue;
    const despesas = Object.values(x.grupos).reduce((t, v) => t + v, 0);
    x.despesas = r2(despesas);
    x.resultado = r2(x.receita + x.sem_categoria - despesas);
    x.retirada_total = r2(Object.values(x.retiradas).reduce((t, v) => t + v, 0));
    x.retido = r2(x.resultado - x.retirada_total);
    if (x.fonte === "planilha" && x.acumulado_planilha != null) acumulado = x.acumulado_planilha;
    else acumulado = r2((acumulado || 0) + x.retido);
    x.acumulado = acumulado;
    Object.keys(x.grupos).forEach((g) => { x.grupos[g] = r2(x.grupos[g]); });
  }
  // Área que tinha valor em todo mês da planilha e no sistema não tem nada: o zero é falta de
  // lançamento, não ausência de gasto (o DAS de out/2026, 18/11/2026). Ver regras/ano.js.
  const falta = require("../regras/ano.js").faltando(meses.filter((m) => porMes[m]).map((m) => ({ competencia: m, ...porMes[m] })), grupos);
  Object.keys(falta).forEach((m) => { if (porMes[m]) porMes[m].faltando = falta[m]; });
  const doAno = Array.from({ length: 12 }, (_, i) => `${a}-${String(i + 1).padStart(2, "0")}-01`);
  const antes = meses.filter((m) => m < doAno[0] && porMes[m]).pop();
  return res.status(200).json({
    ano: a, grupos, ultimo_da_planilha: ultimoHist,
    acumulado_inicio: antes ? porMes[antes].acumulado : null,
    meses: doAno.map((m) => ({ competencia: m, ...(porMes[m] || { fonte: "futuro" }) })),
  });
}

async function ano(req, res, tok) {
  const hoje = hojeAqui();
  const a = /^\d{4}$/.test(String(req.query.ano || "")) ? Number(req.query.ano) : Number(hoje.slice(0, 4));
  const meses = Array.from({ length: 12 }, (_, i) => `${a}-${String(i + 1).padStart(2, "0")}-01`);
  const atual = competenciaDe(hoje);
  const cats = await categoriasDoFechamento(tok);
  const porMes = {};
  await Promise.all(meses.filter((m) => m <= atual).map(async (m) => { porMes[m] = await realizadoDoMes(tok, m, cats); }));

  // Despesa vem negativa de partesDe(); aqui ela é custo e se lê
  // positiva, como na planilha. O sinal volta no resultado.
  const linhasDe = (filtro, sinal, fonte) => cats.filter(filtro).map((c) => {
    const por_mes = {};
    meses.forEach((m) => { if (porMes[m]) por_mes[m] = sinal * ((porMes[m][fonte] || {})[c.id] || 0); });
    return { id: c.id, nome: c.nome, por_mes };
  }).filter((l) => Object.keys(l.por_mes).some((m) => Math.abs(l.por_mes[m]) > 0.004));
  const variaveis = linhasDe((c) => c.no_dre && c.tipo_custo === "variavel", -1, "real");
  const fixas = linhasDe((c) => c.no_dre && c.tipo_custo === "fixa", -1, "real");
  const outras = linhasDe((c) => c.no_dre && c.tipo_custo === "receita", 1, "real");
  const retiradas = linhasDe((c) => c.grupo === "retirada", -1, "retiradas");

  const somaLinhas = (ls) => { const t = {}; meses.forEach((m) => { if (porMes[m]) t[m] = ls.reduce((s, l) => s + (l.por_mes[m] || 0), 0); }); return t; };
  const mapa = (f) => { const t = {}; meses.forEach((m) => { if (porMes[m]) t[m] = f(m); }); return t; };
  const veiculos = mapa((m) => porMes[m].vendidos.length);
  const faturamento = mapa((m) => porMes[m].rent);
  const totOut = somaLinhas(outras), totVar = somaLinhas(variaveis), totFix = somaLinhas(fixas), totRet = somaLinhas(retiradas);
  const receita = mapa((m) => faturamento[m] + totOut[m]);
  const margem = mapa((m) => receita[m] - totVar[m]);
  const resultado = mapa((m) => margem[m] - totFix[m]);
  const aposRetiradas = mapa((m) => resultado[m] - totRet[m]);
  let corrido = 0;
  const acumulado = mapa((m) => (corrido += aposRetiradas[m]));
  const semCategoria = mapa((m) => porMes[m].semCategoria);

  return res.status(200).json({
    ano: a, meses, ate: meses.filter((m) => porMes[m]).pop() || null,
    veiculos, faturamento, outras, total_outras: totOut, receita,
    variaveis, total_variaveis: totVar, margem, fixas, total_fixas: totFix, resultado,
    retiradas, total_retiradas: totRet, apos_retiradas: aposRetiradas, acumulado, sem_categoria: semCategoria,
  });
}

/**
 * ===== o recibo =====
 *
 * O financeiro registrava o dinheiro e não emitia o papel — e é o
 * papel que a outra ponta pede: o cliente que recebeu o PIX da venda,
 * o despachante que foi pago, o lojista que pagou pelo carro.
 *
 * **A direção sai do lançamento, não de quem emite.** Crédito é a
 * Vaapty quem recebe; débito é a Vaapty quem paga. Deixar essa escolha
 * na tela é como se assina recibo invertido, e recibo invertido é
 * prova contra quem o emitiu.
 *
 * **Os dados são congelados na emissão.** O recibo prova o que foi
 * dito NAQUELE dia: corrigir depois o nome do favorecido não pode
 * mudar a via que está na mão da pessoa. Por isso a 0042 guarda valor,
 * nome, documento e referência em colunas próprias, em vez de ler o
 * lançamento na hora de olhar.
 *
 * **O número é sequencial por ano, e a rede é o índice único.** Duas
 * pessoas emitindo no mesmo segundo pegariam o mesmo `max + 1`; o
 * `unique_violation` faz a segunda tentar de novo.
 *
 * O HTML vem da TELA, como todo documento desta casa (decisão 7): o
 * servidor não desenha papel, só registra o que foi impresso.
 */
async function recibo(req, res, tok) {
  if (req.method === "GET") {
    const lid = String(req.query.lancamento_id || "");
    if (!RX_ID.test(lid)) return res.status(400).json({ erro: "lancamento_id inválido." });
    const lista = await supa(
      `${base("fin_recibo")}?select=id,numero,ano,valor,direcao,outra_parte,protocolo,emitido_em` +
      `&lancamento_id=eq.${lid}&order=emitido_em.desc`,
      { headers: cab(tok) },
    );
    return res.status(200).json({ recibos: lista || [] });
  }
  if (req.method !== "POST") { res.setHeader("Allow", "GET, POST"); return res.status(405).json({ erro: "Use GET ou POST." }); }

  const c = await corpoDe(req);
  const lid = String((c && c.lancamento_id) || "");
  if (!RX_ID.test(lid)) return res.status(400).json({ erro: "lancamento_id inválido." });

  // O lançamento vem do banco pelo token de quem pediu: é a RLS da
  // 0021 que decide se esta pessoa enxerga o financeiro. Aceitar valor
  // e nome pelo corpo deixaria emitir recibo de qualquer quantia.
  const achado = await supa(
    `${base("fin_lancamento")}?select=id,data,debito,credito,descricao,` +
    `favorecido:fin_favorecido(nome,documento),funcionario:fin_funcionario(nome)&id=eq.${lid}&limit=1`,
    { headers: cab(tok) },
  );
  const l = (achado || [])[0];
  if (!l) return res.status(404).json({ erro: "Lançamento não encontrado." });

  const valor = Number(l.credito) > 0 ? Number(l.credito) : Number(l.debito);
  if (!(valor > 0)) return res.status(400).json({ erro: "Lançamento sem valor." });

  const parte = texto(c && c.outra_parte)
    || (l.favorecido && l.favorecido.nome)
    || (l.funcionario && l.funcionario.nome);
  if (!parte) {
    return res.status(400).json({
      erro: "O recibo precisa do nome da outra parte. Preencha o favorecido do lançamento ou digite o nome.",
    });
  }

  const linha = {
    lancamento_id: lid,
    ano: new Date().getFullYear(),
    valor,
    direcao: Number(l.credito) > 0 ? "recebemos" : "pagamos",
    outra_parte: parte,
    outra_parte_doc: texto(c && c.outra_parte_doc) || (l.favorecido && l.favorecido.documento) || null,
    referente: texto(c && c.referente) || texto(l.descricao),
    emitido_em_data: l.data,
    // `conteudo` fica nulo, e é decisão: a tela só sabe montar o HTML
    // DEPOIS de conhecer o número, que nasce aqui. Um segundo PATCH
    // para guardar o papel pediria política de update numa tabela que
    // é registro, não rascunho. O que prova o recibo é a linha —
    // número, valor, partes e data congelados —, e o HTML se remonta
    // igual a partir dela.
  };

  // Três tentativas: o número é `max + 1` e o índice único da 0042 é
  // quem arbitra quando dois emitem junto.
  for (let i = 0; i < 3; i++) {
    const n = await supa(`${base("rpc/proximo_recibo")}`, {
      method: "POST", headers: cab(tok), body: JSON.stringify({ p_ano: linha.ano }),
    });
    try {
      const numero = Number(n) || 1;
      const gravado = await supa(base("fin_recibo"), {
        method: "POST", headers: cab(tok, REP),
        // O protocolo é o próprio número: ele já é único por ano pelo
        // índice da 0042, e "RECIBO-2026-0007" é legível ao telefone,
        // o que um hash de timestamp não é.
        body: JSON.stringify({ ...linha, numero, protocolo: `RECIBO-${linha.ano}-${String(numero).padStart(4, "0")}` }),
      });
      const r0 = Array.isArray(gravado) ? gravado[0] : gravado;
      // Vazio é a RLS recusando: quem não é do financeiro não emite.
      if (!r0) return res.status(403).json({ erro: "Você não tem acesso ao financeiro." });
      return res.status(200).json({ recibo: r0 });
    } catch (e) {
      if (i === 2) throw e;
    }
  }
}

/* ------------------ recebimentos (0067) ------------------ */

/**
 * Toda venda tem que aparecer no extrato.
 *
 *   GET    ?competencia=            as vendas do mês, o que entrou de cada uma, e sugestões
 *   GET    ?estoque_id=             os créditos livres perto daquela venda, para casar à mão
 *   POST   ?acao=automatico         casa sozinho o que é inequívoco
 *   POST   ?acao=casar              { estoque_id, lancamento_ids }  — e aprende o pagador
 *   POST   ?acao=explicar           { estoque_id, explicacao, valor? }
 *   DELETE ?id=                     desfaz um casamento ou uma explicação
 *
 * **O automático só casa o que não tem como estar errado**: valor
 * exato E pagador reconhecido (pelo nome do comprador ou por um
 * casamento anterior), e nenhum outro candidato disputando — nem outro
 * crédito para a venda, nem outra venda para o crédito. O resto vira
 * sugestão, que a pessoa confirma. Casamento errado esconde venda não
 * recebida atrás de um "ok" verde, e esse é o erro que esta tela
 * existe para pegar; deixar passar só custa um clique.
 *
 * A data da venda importada é a da COMPRA (decisão 25), e o lojista
 * paga quando revende — por isso a janela vai de uma semana antes a
 * 75 dias depois.
 */
const JANELA_ANTES = 7, JANELA_DEPOIS = 75;
const somaDias = (d, n) => {
  const [a, m, x] = String(d).slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(a, m - 1, x) + n * 86400000).toISOString().slice(0, 10);
};
const igual = (a, b) => Math.abs((Number(a) || 0) - (Number(b) || 0)) < 0.01;
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;

/* O que não identifica ninguém: forma jurídica, ramo, a palavra do
 * banco e os sobrenomes mais comuns do Brasil. "ANDERSON - UNIAUTO" e
 * "SAVYON ESLEY OLIVEIRA MAIA" não podem casar com um PIX só porque
 * alguém nele se chama Oliveira. */
const NAO_IDENTIFICA = new Set((
  // "AUTOMOVEIS" entrou no primeiro dia de uso: "Pereira Automóveis"
  // aparecia como sugestão para "Mariol - Auto Dan Automóveis".
  "LTDA EIRELI EPP VEICULOS VEICULO AUTO AUTOS CAR CARS MOTORS MOTOS MULTIMARCAS COMERCIO COM " +
  "AUTOMOVEIS AUTOMOVEL AUTOMOTORES AUTOMOTIVA CARROS CARRO COMPRA VENDA LOJA GARAGEM SEMINOVOS QRS " +
  "DAS DOS PIX RECEBIDO RECEBIMENTOS RECEBIMENTO TED DOC TRANSF TRANSFERENCIA BOLETOS BOLETO " +
  "DEPOSITO ASSUMIU JUNIOR FILHO NETO SOBRINHO SILVA SOUZA SOUSA SANTOS OLIVEIRA PEREIRA LIMA " +
  "COSTA FERREIRA RODRIGUES ALVES GOMES MARTINS ROCHA RIBEIRO CARVALHO ALMEIDA LOPES SOARES " +
  "VIEIRA BARBOSA").split(" "));
const tokensDe = (t) => new Set(String(t || "").normalize("NFD").replace(/[̀-ͯ]/g, "")
  .toUpperCase().replace(/[^A-Z]+/g, " ").split(" ")
  .filter((x) => x.length >= 3 && !NAO_IDENTIFICA.has(x)));
const cruza = (a, b) => { for (const x of a) if (b.has(x)) return true; return false; };
// Linha que o banco imprime e não é dinheiro de ninguém.
const NAO_E_PAGAMENTO = /^(saldo|rend(imentos)? pago|res aplic|aplic)/i;

async function dadosRecebimento(tok, de, ate) {
  const cDe = somaDias(de, -JANELA_ANTES), cAte = somaDias(ate, JANELA_DEPOIS);
  const [vendas, creditos] = await Promise.all([
    supa(`${base("estoque")}?select=id,natureza,descricao_carro,entrou_em,vendido_em,valor_venda,negociador_nome,` +
      `comprador(id,nome),veiculo(placa,marca_modelo),` +
      `fin_recebimento(id,valor,modo,explicacao,lancamento_id,criado_em,fin_lancamento(data,descricao,credito))` +
      `&situacao=eq.vendido&or=(and(vendido_em.gte.${de},vendido_em.lte.${ate}),and(vendido_em.is.null,entrou_em.gte.${de},entrou_em.lte.${ate}))` +
      `&order=entrou_em.asc&limit=2000`, { headers: cab(tok) }),
    supa(`${base("fin_lancamento")}?select=id,data,credito,descricao,favorecido_id,categoria_id,fin_recebimento(valor,estoque_id)` +
      `&situacao=eq.efetivado&credito=gt.0&data=gte.${cDe}&data=lte.${cAte}&order=data.asc&limit=20000`, { headers: cab(tok) }),
  ]);
  const compIds = Array.from(new Set((vendas || []).map((e) => e.comprador && e.comprador.id).filter(Boolean)));
  const pags = compIds.length
    ? await supa(`${base("fin_pagador")}?select=comprador_id,favorecido_id&comprador_id=in.(${compIds.join(",")})`, { headers: cab(tok) })
    : [];
  const pagadores = {};
  (pags || []).forEach((p) => { (pagadores[p.comprador_id] = pagadores[p.comprador_id] || new Set()).add(p.favorecido_id); });

  const cred = (creditos || [])
    .filter((c) => !NAO_E_PAGAMENTO.test(String(c.descricao || "").trim()))
    .map((c) => {
      const usado = (c.fin_recebimento || []).reduce((t, x) => t + (Number(x.valor) || 0), 0);
      return { id: c.id, data: c.data, valor: Number(c.credito) || 0, livre: r2((Number(c.credito) || 0) - usado),
        descricao: c.descricao, favorecido_id: c.favorecido_id, categoria_id: c.categoria_id, tokens: tokensDe(c.descricao) };
    });
  const vend = (vendas || []).map((e) => {
    const recs = e.fin_recebimento || [];
    const recebido = recs.filter((x) => x.lancamento_id).reduce((t, x) => t + (Number(x.valor) || 0), 0);
    const explicado = recs.filter((x) => !x.lancamento_id).reduce((t, x) => t + (Number(x.valor) || 0), 0);
    const valor = Number(e.valor_venda) || 0;
    const comp = e.comprador || {};
    return {
      id: e.id, natureza: e.natureza || "compra", base: e.vendido_em || e.entrou_em, valor,
      recebido: r2(recebido), explicado: r2(explicado), falta: r2(Math.max(0, valor - recebido - explicado)),
      comprador_id: comp.id || null, comprador: comp.nome || null, tokens: tokensDe(comp.nome),
      placa: e.veiculo && e.veiculo.placa, carro: (e.veiculo && e.veiculo.marca_modelo) || e.descricao_carro, negociador: e.negociador_nome,
      recebimentos: recs.map((x) => ({ id: x.id, valor: Number(x.valor) || 0, modo: x.modo, explicacao: x.explicacao,
        em: x.criado_em, lancamento: x.lancamento_id ? { id: x.lancamento_id, ...(x.fin_lancamento || {}) } : null })),
    };
  });
  return { vend, cred, pagadores };
}

function motorRecebimento({ vend, cred, pagadores }) {
  const naJanela = (v, c) => v.base && c.data >= somaDias(v.base, -JANELA_ANTES) && c.data <= somaDias(v.base, JANELA_DEPOIS);
  const reconhece = (v, c) => {
    if (c.favorecido_id && pagadores[v.comprador_id] && pagadores[v.comprador_id].has(c.favorecido_id)) return "pagador";
    return v.tokens.size && cruza(v.tokens, c.tokens) ? "nome" : null;
  };
  const candidatos = (v) => cred.filter((c) => c.livre > 0.009 && naJanela(v, c));
  // Subconjuntos de 2 a 4 créditos que somam exatamente o que falta —
  // o lojista que paga um carro em dois PIX. Até 10 candidatos: 2^10
  // combinações, e passar disso já não é caso de máquina.
  const combos = (lista, alvo) => {
    const achados = [];
    if (lista.length < 2 || lista.length > 10) return achados;
    for (let m = 1; m < (1 << lista.length); m++) {
      let n = 0, s = 0; const sel = [];
      for (let i = 0; i < lista.length; i++) if (m & (1 << i)) { n++; s += lista[i].livre; sel.push(lista[i]); }
      if (n >= 2 && n <= 4 && igual(s, alvo)) achados.push(sel);
    }
    return achados;
  };
  const perfeito = (v) => {
    if (v.falta <= 0) return null;
    const C = candidatos(v).filter((c) => reconhece(v, c));
    const um = C.filter((c) => igual(c.livre, v.falta));
    if (um.length === 1) return um;
    if (um.length > 1) return null;
    const cs = combos(C, v.falta);
    return cs.length === 1 ? cs[0] : null;
  };
  const sugestoes = (v) => {
    if (v.falta <= 0) return [];
    const C = candidatos(v);
    const lista = C.map((c) => {
      const r = reconhece(v, c), exato = igual(c.livre, v.falta);
      const dias = Math.abs((Date.parse(c.data) - Date.parse(v.base)) / 86400000);
      return { c, r, exato, nota: (r === "pagador" ? 4 : r ? 3 : 0) + (exato ? 3 : 0) - dias / 60 };
    }).filter((x) => x.r || x.exato).sort((a, b) => b.nota - a.nota).slice(0, 3)
      .map((x) => ({
        ids: [x.c.id], valor: x.c.livre,
        motivo: [x.exato ? "valor exato" : "valor diferente", x.r === "pagador" ? "pagador já conhecido" : x.r ? "nome parecido" : "pagador desconhecido"].join(" · "),
        itens: [{ id: x.c.id, data: x.c.data, descricao: x.c.descricao, livre: x.c.livre }],
      }));
    combos(C.filter((c) => reconhece(v, c)), v.falta).slice(0, 2).forEach((sel) => lista.push({
      ids: sel.map((c) => c.id), valor: r2(sel.reduce((t, c) => t + c.livre, 0)), motivo: `${sel.length} créditos somam o valor exato · nome parecido`,
      itens: sel.map((c) => ({ id: c.id, data: c.data, descricao: c.descricao, livre: c.livre })),
    }));
    return lista;
  };
  return { perfeito, sugestoes, reconhece, naJanela };
}

// Casa sozinho o inequívoco e devolve quantas vendas casou.
async function casarAutomatico(tok, de, ate) {
  const dados = await dadosRecebimento(tok, de, ate);
  const { perfeito } = motorRecebimento(dados);
  const propostas = dados.vend.map((v) => [v, perfeito(v)]).filter((p) => p[1]);
  // Crédito disputado por duas vendas não vai para nenhuma.
  const uso = {};
  propostas.forEach(([, cs]) => cs.forEach((c) => { uso[c.id] = (uso[c.id] || 0) + 1; }));
  const limpas = propostas.filter(([, cs]) => cs.every((c) => uso[c.id] === 1));
  const linhas = [];
  limpas.forEach(([v, cs]) => cs.forEach((c) => linhas.push({ estoque_id: v.id, lancamento_id: c.id, valor: c.livre, modo: "auto" })));
  if (!linhas.length) return 0;
  await supa(base("fin_recebimento"), { method: "POST", headers: cab(tok), body: JSON.stringify(linhas) });
  await supa(`${URL_BASE}/rest/v1/rpc/fin_recebimento_categorizar`, { method: "POST", headers: cab(tok), body: "{}" });
  return limpas.length;
}

async function recebimentos(req, res, tok) {
  const acao = String(req.query.acao || "");

  if (req.method === "GET" && RX_ID.test(String(req.query.estoque_id || ""))) {
    // Os créditos livres em volta desta venda, para casar à mão quando
    // nem o nome nem o valor bateram.
    const eid = String(req.query.estoque_id);
    const e = um(await supa(`${base("estoque")}?select=id,entrou_em,vendido_em&id=eq.${eid}`, { headers: cab(tok) }));
    if (!e) return res.status(404).json({ erro: "Venda não encontrada." });
    const dia = e.vendido_em || e.entrou_em;
    const dados = await dadosRecebimento(tok, dia, dia);
    const v = dados.vend.find((x) => x.id === eid);
    const { naJanela } = motorRecebimento(dados);
    const livres = dados.cred.filter((c) => c.livre > 0.009 && (!v || naJanela(v, c)))
      .map((c) => ({ id: c.id, data: c.data, descricao: c.descricao, valor: c.valor, livre: c.livre }));
    if (v) livres.sort((a, b) => Math.abs(a.livre - v.falta) - Math.abs(b.livre - v.falta));
    return res.status(200).json({ creditos: livres.slice(0, 200) });
  }

  if (req.method === "GET") {
    const comp = competenciaDe(req.query.competencia) || competenciaDe(hojeAqui());
    const fim = fimDoMes(comp);
    const dados = await dadosRecebimento(tok, comp, fim);
    const { sugestoes, reconhece, naJanela } = motorRecebimento(dados);

    /* O outro lado: dinheiro de lojista que entrou no mês e não pagou
     * venda nenhuma. Sem esta lista, o PIX que pagou um carro de outro
     * mês — ou um carro que ninguém lançou no estoque — fica invisível,
     * e a venda dele aparece como não recebida para sempre. */
    const [todos, cats] = await Promise.all([
      supa(`${base("comprador")}?select=id,nome&limit=5000`, { headers: cab(tok) }),
      supa(`${base("fin_categoria")}?select=id,grupo`, { headers: cab(tok) }),
    ]);
    const tokComp = (todos || []).map((c) => tokensDe(c.nome)).filter((t) => t.size);
    const grupoDe = {}; (cats || []).forEach((c) => { grupoDe[c.id] = c.grupo; });
    const soltos = dados.cred.filter((c) => c.livre >= 300 && c.data >= comp && c.data <= fim &&
        (!c.categoria_id || grupoDe[c.categoria_id] === "negociacao") && tokComp.some((t) => cruza(t, c.tokens)))
      .map((c) => ({
        id: c.id, data: c.data, descricao: c.descricao, valor: c.valor, livre: c.livre,
        vendas: dados.vend.filter((v) => v.falta > 0 && naJanela(v, c) && reconhece(v, c)).map((v) => v.id),
      }));

    const vendas = dados.vend.map((v) => {
      const situacao = v.falta <= 0 ? (v.explicado > 0 && v.recebido < v.valor - 0.01 ? "explicado" : "recebido")
        : v.recebido > 0 || v.explicado > 0 ? "parcial" : "pendente";
      const { tokens, ...resto } = v;
      return { ...resto, situacao, sugestoes: sugestoes(v) };
    });
    const soma = (k) => r2(vendas.reduce((t, v) => t + v[k], 0));
    return res.status(200).json({
      competencia: comp, vendas, creditos_soltos: soltos,
      resumo: { vendas: vendas.length, valor: soma("valor"), recebido: soma("recebido"), explicado: soma("explicado"), falta: soma("falta"),
        pendentes: vendas.filter((v) => v.situacao === "pendente" || v.situacao === "parcial").length },
    });
  }

  if (req.method === "POST" && acao === "automatico") {
    const comp = competenciaDe(req.query.competencia) || competenciaDe(hojeAqui());
    const n = await casarAutomatico(tok, comp, fimDoMes(comp));
    return res.status(200).json({ casadas: n });
  }

  if (req.method === "POST" && (acao === "casar" || acao === "explicar")) {
    const c = await corpoDe(req);
    const eid = String((c && c.estoque_id) || "");
    if (!RX_ID.test(eid)) return res.status(400).json({ erro: "estoque_id inválido." });
    const e = um(await supa(`${base("estoque")}?select=id,valor_venda,comprador_id,fin_recebimento(valor)&id=eq.${eid}`, { headers: cab(tok) }));
    if (!e) return res.status(404).json({ erro: "Venda não encontrada." });
    let falta = r2((Number(e.valor_venda) || 0) - (e.fin_recebimento || []).reduce((t, x) => t + (Number(x.valor) || 0), 0));
    if (falta <= 0) return res.status(409).json({ erro: "Esta venda já está toda recebida ou explicada." });

    if (acao === "explicar") {
      const explicacao = texto(c.explicacao);
      if (!explicacao) return res.status(400).json({ erro: "Diga por que esta venda não aparece no extrato." });
      const valor = c.valor == null || c.valor === "" ? falta : r2(decimal(c.valor));
      if (!(valor > 0) || valor > falta + 0.01) return res.status(400).json({ erro: `O valor explicado vai de R$ 0,01 até o que falta (R$ ${falta.toLocaleString("pt-BR")}).` });
      await supa(base("fin_recebimento"), { method: "POST", headers: cab(tok),
        body: JSON.stringify({ estoque_id: eid, valor, modo: "explicado", explicacao }) });
      return res.status(201).json({ ok: true });
    }

    const ids = (Array.isArray(c.lancamento_ids) ? c.lancamento_ids : []).filter((x) => RX_ID.test(String(x)));
    if (!ids.length) return res.status(400).json({ erro: "Escolha ao menos um crédito do extrato." });
    const lancs = await supa(`${base("fin_lancamento")}?select=id,credito,favorecido_id,fin_recebimento(valor,estoque_id)` +
      `&id=in.(${ids.join(",")})&situacao=eq.efetivado&credito=gt.0`, { headers: cab(tok) });
    const linhas = [];
    // Na ordem em que a pessoa escolheu; o crédito maior que o que falta
    // entra só com o que falta, e o resto dele fica livre para o outro
    // carro que ele também pagou.
    ids.forEach((id) => {
      const l = (lancs || []).find((x) => x.id === id);
      if (!l || falta <= 0) return;
      if ((l.fin_recebimento || []).some((x) => x.estoque_id === eid)) return;
      const livre = r2((Number(l.credito) || 0) - (l.fin_recebimento || []).reduce((t, x) => t + (Number(x.valor) || 0), 0));
      const valor = r2(Math.min(livre, falta));
      if (valor <= 0) return;
      linhas.push({ estoque_id: eid, lancamento_id: id, valor, modo: "manual" });
      falta = r2(falta - valor);
    });
    if (!linhas.length) return res.status(409).json({ erro: "Esses créditos já foram usados inteiros em outras vendas." });
    await supa(base("fin_recebimento"), { method: "POST", headers: cab(tok), body: JSON.stringify(linhas) });

    // O aprendizado: este CNPJ/CPF paga por este comprador. Na próxima
    // venda dele, o automático já reconhece.
    let aprendeu = 0;
    const favs = Array.from(new Set((lancs || []).filter((l) => linhas.some((x) => x.lancamento_id === l.id))
      .map((l) => l.favorecido_id).filter(Boolean)));
    if (e.comprador_id && favs.length) {
      const r = await supa(`${base("fin_pagador")}?on_conflict=comprador_id,favorecido_id`, {
        method: "POST", headers: cab(tok, { Prefer: "resolution=ignore-duplicates,return=representation" }),
        body: JSON.stringify(favs.map((f) => ({ comprador_id: e.comprador_id, favorecido_id: f }))),
      });
      aprendeu = (r || []).length;
    }
    await supa(`${URL_BASE}/rest/v1/rpc/fin_recebimento_categorizar`, { method: "POST", headers: cab(tok), body: "{}" });
    return res.status(201).json({ ok: true, casados: linhas.length, falta, aprendeu });
  }

  if (req.method === "DELETE") {
    const id = String(req.query.id || "");
    if (!RX_ID.test(id)) return res.status(400).json({ erro: "id inválido." });
    const r = await supa(`${base("fin_recebimento")}?id=eq.${id}`, { method: "DELETE", headers: cab(tok, REP) });
    if (!um(r)) return res.status(403).json({ erro: "Não achei esse casamento, ou a regra do banco recusou." });
    return res.status(200).json({ ok: true });
  }

  res.setHeader("Allow", "GET, POST, DELETE");
  return res.status(405).json({ erro: "Use GET, POST ou DELETE." });
}

/**
 * O saldo de hoje de cada conta (0070): abertura + o que se moveu desde
 * ela, pela mesma régua da lista de lançamentos (decisão 58). É o que a
 * tela "Contas e caixas" mostra ao lado de cada uma — quanto tem na
 * gaveta, quanto tem na casa do Derek, quanto tem no banco.
 */
/**
 * ===== o balanço patrimonial =====
 *
 * O Derek, em 09/11/2026: *"preciso de uma aba de balanço patrimonial no
 * financeiro"*. É o retrato de HOJE, montado do que o sistema já sabe —
 * nada é digitado aqui:
 *
 *   ativo   = o saldo de cada conta (banco e dinheiro, o mesmo cálculo
 *             do `saldos`), os títulos a receber em aberto e os carros no
 *             pátio pelo custo (compra + custos, realizado ou previsto,
 *             como o "custo hoje" da decisão 23);
 *   passivo = os títulos a pagar em aberto e o saldo devedor dos cartões;
 *   PL      = ativo − passivo.
 *
 * **É retrato de hoje, não de uma data passada**: título em aberto não
 * guarda quando estava em aberto, então "o balanço de 31/08" não sai sem
 * inventar. O carro no pátio e o título da compra se compensam: o carro
 * entra pelo custo inteiro e o que ainda não foi pago ao cliente está no
 * passivo. Venda de antes de 01/11/2026 não tem título (0119), então o
 * que um lojista ainda deve desse tempo não aparece — a tela diz isso.
 */
/**
 * O que o balanço não sabe sozinho (0140): imobilizado e empréstimos, digitados.
 *   GET                 todos, com o valor que entra no balanço hoje
 *   POST · PATCH ?id=   cria e edita
 *   DELETE ?id=         apaga (o caminho normal é desativar: ativo=false)
 * O imobilizado com vida útil deprecia em linha reta desde a data de aquisição; sem vida útil,
 * vale o valor atual digitado (ou o original). O empréstimo vale o saldo devedor digitado.
 */
const TIPOS_PATRIMONIO = { imobilizado: "ativo", outro_ativo: "ativo", emprestimo: "passivo", outro_passivo: "passivo" };
function valorNoBalanco(x, hoje) {
  const orig = Number(x.valor_original) || 0;
  if (x.tipo === "imobilizado" && x.vida_util_meses && x.data) {
    const [a, m] = String(x.data).slice(0, 7).split("-").map(Number);
    const [ha, hm] = String(hoje).slice(0, 7).split("-").map(Number);
    const meses = Math.max(0, (ha - a) * 12 + (hm - m));
    const deprec = Math.min(orig, orig * meses / Number(x.vida_util_meses));
    return { valor: r2(orig - deprec), depreciado: r2(deprec), meses };
  }
  return { valor: r2(x.valor_atual == null ? orig : Number(x.valor_atual) || 0), depreciado: 0, meses: null };
}
async function patrimonio(req, res, tok) {
  const hoje = hojeAqui();
  const id = idOuNulo(req.query.id);
  if (req.method === "GET") {
    const lista = await supa(`${base("fin_patrimonio")}?select=*&order=lado.asc,tipo.asc,nome.asc`, { headers: cab(tok) }) || [];
    return res.status(200).json({ itens: lista.map((x) => ({ ...x, ...valorNoBalanco(x, hoje) })) });
  }
  if (req.method === "DELETE") {
    if (!id) return res.status(400).json({ erro: "Diga qual item." });
    const r = await supa(`${base("fin_patrimonio")}?id=eq.${id}`, { method: "DELETE", headers: cab(tok, REP) });
    if (!um(r)) return recusado(res);
    return res.status(200).json({ ok: true });
  }
  if (req.method !== "POST" && req.method !== "PATCH") { res.setHeader("Allow", "GET, POST, PATCH, DELETE"); return res.status(405).json({ erro: "Use GET, POST, PATCH ou DELETE." }); }
  const c = await corpoDe(req);
  if (!c) return res.status(400).json({ erro: "Corpo vazio ou fora do formato JSON." });
  const l = {};
  if (c.tipo !== undefined) {
    if (!TIPOS_PATRIMONIO[c.tipo]) return res.status(400).json({ erro: "Tipo desconhecido." });
    l.tipo = c.tipo; l.lado = TIPOS_PATRIMONIO[c.tipo];
  }
  if (c.nome !== undefined) { l.nome = texto(c.nome); if (!l.nome) return res.status(400).json({ erro: "Dê um nome ao item." }); }
  if (c.valor_original !== undefined) l.valor_original = decimal(c.valor_original) || 0;
  if (c.valor_atual !== undefined) l.valor_atual = decimal(c.valor_atual);
  if (c.data !== undefined) l.data = dataISO(c.data);
  if (c.vida_util_meses !== undefined) { const v = parseInt(c.vida_util_meses, 10); l.vida_util_meses = v > 0 ? v : null; }
  if (c.credor !== undefined) l.credor = texto(c.credor);
  if (c.parcela_valor !== undefined) l.parcela_valor = decimal(c.parcela_valor);
  if (c.parcelas_restantes !== undefined) { const v = parseInt(c.parcelas_restantes, 10); l.parcelas_restantes = v >= 0 ? v : null; }
  if (c.observacao !== undefined) l.observacao = texto(c.observacao);
  if (c.ativo !== undefined) l.ativo = !!c.ativo;
  l.atualizado_em = new Date().toISOString();
  if (req.method === "POST") {
    if (!l.tipo || !l.nome) return res.status(400).json({ erro: "Diga o tipo e o nome." });
    const r = await supa(base("fin_patrimonio"), { method: "POST", headers: cab(tok, REP), body: JSON.stringify(l) });
    if (!um(r)) return recusado(res);
    return res.status(200).json({ ok: true, item: um(r) });
  }
  if (!id) return res.status(400).json({ erro: "Diga qual item." });
  const r = await supa(`${base("fin_patrimonio")}?id=eq.${id}`, { method: "PATCH", headers: cab(tok, REP), body: JSON.stringify(l) });
  if (!um(r)) return recusado(res);
  return res.status(200).json({ ok: true, item: um(r) });
}

async function balanco(req, res, tok) {
  if (req.method !== "GET") { res.setHeader("Allow", "GET"); return res.status(405).json({ erro: "Use GET." }); }
  const hoje = hojeAqui();
  const [contas, movs, abertos, estoque, manuais] = await Promise.all([
    supa(`${base("fin_conta")}?select=id,nome,tipo,ativa,saldo_inicial,saldo_inicial_em&order=nome.asc`, { headers: cab(tok) }),
    supa(`${base("fin_lancamento")}?select=conta_id,data,debito,credito&situacao=eq.efetivado&conta_id=not.is.null&data=lte.${hoje}&limit=100000`, { headers: cab(tok) }),
    supa(`${base("fin_lancamento")}?select=id,descricao,favorecido,vencimento,competencia,debito,credito,estoque_id,tipo_negociacao,investidor_id,` +
      `fin_favorecido(nome),fin_categoria(nome,grupo,pede_funcionario)&situacao=eq.aberto&limit=20000`, { headers: cab(tok) }),
    supa(`${base("estoque")}?select=id,entrou_em,valor_compra,compra_provisoria,natureza,veiculo(placa,marca_modelo),estoque_custo(tipo,previsto,realizado)` +
      `&situacao=eq.em_estoque&limit=2000`, { headers: cab(tok) }),
    // Sem a 0140 rodada, o balanço continua de pé sem os itens manuais.
    supa(`${base("fin_patrimonio")}?select=*&ativo=eq.true&order=nome.asc`, { headers: cab(tok) }).catch(() => null),
  ]);
  // O dinheiro dos investidores e sócios na loja (0158): é dívida da empresa com eles.
  const invs = ((await supa(`${base("rpc/fin_investidores_mes")}`, { method: "POST", headers: cab(tok), body: JSON.stringify({ p_comp: competenciaDe(hoje) }) })
    .catch(() => null)) || []).filter((x) => x && x.investidor && (x.investidor.ativo || Math.abs(Number(x.saldo_hoje) || 0) > 0.004))
    .map((x) => ({ id: x.investidor.id, nome: x.investidor.nome, tipo: x.investidor.tipo, saldo: r2(Number(x.saldo_hoje) || 0) }));
  const itens = (manuais || []).map((x) => ({ id: x.id, lado: x.lado, tipo: x.tipo, nome: x.nome, credor: x.credor, ...valorNoBalanco(x, hoje) }));
  const somaTipo = (t) => r2(itens.filter((x) => x.tipo === t).reduce((s, x) => s + x.valor, 0));

  // Contas: o mesmo corte da abertura (decisão 58).
  const por = {};
  (contas || []).forEach((c) => {
    por[c.id] = { id: c.id, nome: c.nome, tipo: c.tipo || "banco", ativa: c.ativa !== false,
      saldo: Number(c.saldo_inicial) || 0, inicio: c.saldo_inicial_em ? String(c.saldo_inicial_em).slice(0, 10) : "" };
  });
  (movs || []).forEach((m) => {
    const c = por[m.conta_id];
    if (!c || (c.inicio && String(m.data) < c.inicio)) return;
    c.saldo += (Number(m.credito) || 0) - (Number(m.debito) || 0);
  });
  const lista = Object.values(por).map((c) => ({ ...c, saldo: r2(c.saldo) }))
    .filter((c) => c.ativa || Math.abs(c.saldo) > 0.004);
  const caixa = lista.filter((c) => c.tipo !== "cartao");
  const cartoes = lista.filter((c) => c.tipo === "cartao");

  // Títulos em aberto, separados pelo que são.
  const linhaTit = (l) => ({
    id: l.id, descricao: l.descricao, quem: (l.fin_favorecido && l.fin_favorecido.nome) || l.favorecido || null,
    vencimento: l.vencimento, valor: r2((Number(l.credito) || 0) + (Number(l.debito) || 0)),
    vencido: !!(l.vencimento && String(l.vencimento) < hoje),
  });
  const grupos = {};
  const poe = (lado, chave, rot, l) => {
    const k = `${lado}:${chave}`;
    const g = grupos[k] = grupos[k] || { lado, chave, rotulo: rot, total: 0, vencido: 0, qtd: 0, titulos: [] };
    const t = linhaTit(l);
    g.total += t.valor; g.qtd += 1; if (t.vencido) g.vencido += t.valor;
    g.titulos.push(t);
  };
  (abertos || []).forEach((l) => {
    const c = l.fin_categoria || {};
    const receber = (Number(l.credito) || 0) > 0;
    const doCarro = c.grupo === "negociacao" || !!l.estoque_id;
    if (receber) {
      if (doCarro) poe("receber", "carros", "Venda de carros a receber (lojistas)", l);
      else poe("receber", "outros", "Outros valores a receber", l);
    } else {
      if (doCarro) poe("pagar", "carros", "Compra de carros a pagar (clientes, quitações, débitos)", l);
      else if (l.investidor_id) poe("pagar", "juros_investidores", "Juros a pagar a investidores e sócios", l);
      else if (c.grupo === "retirada") poe("pagar", "retiradas", "Retiradas dos sócios a pagar", l);
      else if (c.pede_funcionario) poe("pagar", "folha", "Folha a pagar", l);
      else poe("pagar", "fornecedores", "Fornecedores e contas a pagar", l);
    }
  });
  const fecha = (lado) => Object.values(grupos).filter((g) => g.lado === lado)
    .map((g) => ({ ...g, total: r2(g.total), vencido: r2(g.vencido),
      titulos: g.titulos.sort((a, b) => String(a.vencimento || "9").localeCompare(String(b.vencimento || "9"))) }))
    .sort((a, b) => b.total - a.total);
  const receber = fecha("receber"), pagar = fecha("pagar");

  // Carros no pátio, pelo custo de hoje.
  const val = (x) => (x.realizado == null ? Number(x.previsto) || 0 : Number(x.realizado) || 0);
  const carros = (estoque || []).filter((e) => (e.natureza || "compra") === "compra").map((e) => {
    // A receita extra (0165) não abate o custo do carro aqui: ela já está no ativo como título a receber.
    const custos = (e.estoque_custo || []).filter((x) => x.tipo !== "receita_extra").reduce((t, x) => t + val(x), 0);
    const compra = Number(e.valor_compra) || 0;
    return { id: e.id, placa: e.veiculo && e.veiculo.placa, carro: e.veiculo && e.veiculo.marca_modelo, entrou_em: e.entrou_em,
      compra: r2(compra), custos: r2(custos), total: r2(compra + custos), provisoria: !!e.compra_provisoria };
  }).sort((a, b) => b.total - a.total);
  // Compra zero com quitação ou outro custo é o carro em que o cliente não recebeu nada — vale. Só o
  // carro sem compra E sem custo entra por zero, e esse é o que precisa de correção.
  const semCompra = carros.filter((c) => !c.compra && !c.custos).length;

  const soma = (xs, k) => r2(xs.reduce((t, x) => t + (Number(x[k]) || 0), 0));
  const caixaPos = caixa.filter((c) => c.saldo >= 0), caixaNeg = caixa.filter((c) => c.saldo < 0);
  const cartaoDeve = cartoes.filter((c) => c.saldo < 0);
  const ativo = {
    disponivel: soma(caixaPos, "saldo"),
    receber: soma(receber, "total"),
    estoque: soma(carros, "total"),
    imobilizado: somaTipo("imobilizado"),
    outros: somaTipo("outro_ativo"),
  };
  ativo.total = r2(ativo.disponivel + ativo.receber + ativo.estoque + ativo.imobilizado + ativo.outros);
  const passivo = {
    pagar: soma(pagar, "total"),
    cartoes: r2(-soma(cartaoDeve, "saldo")),
    contas_negativas: r2(-soma(caixaNeg, "saldo")),
    emprestimos: somaTipo("emprestimo"),
    investidores: r2(invs.reduce((t, x) => t + x.saldo, 0)),
    outros: somaTipo("outro_passivo"),
  };
  passivo.total = r2(passivo.pagar + passivo.cartoes + passivo.contas_negativas + passivo.emprestimos + passivo.investidores + passivo.outros);

  return res.status(200).json({
    hoje, ativo, passivo, patrimonio_liquido: r2(ativo.total - passivo.total),
    contas: caixa, cartoes, receber, pagar, carros, carros_sem_compra: semCompra,
    manuais: itens, manuais_ligado: manuais != null, investidores: invs,
  });
}

async function saldos(req, res, tok) {
  if (req.method !== "GET") { res.setHeader("Allow", "GET"); return res.status(405).json({ erro: "Use GET." }); }
  const hoje = hojeAqui();
  const [contas, movs] = await Promise.all([
    supa(`${base("fin_conta")}?select=id,saldo_inicial,saldo_inicial_em`, { headers: cab(tok) }),
    supa(`${base("fin_lancamento")}?select=conta_id,data,debito,credito&situacao=eq.efetivado&conta_id=not.is.null&data=lte.${hoje}&limit=100000`, { headers: cab(tok) }),
  ]);
  const por = {};
  (contas || []).forEach((c) => {
    por[c.id] = { saldo: Number(c.saldo_inicial) || 0, inicio: c.saldo_inicial_em ? String(c.saldo_inicial_em).slice(0, 10) : "", ultimo: null };
  });
  (movs || []).forEach((m) => {
    const c = por[m.conta_id];
    if (!c || (c.inicio && String(m.data) < c.inicio)) return;
    c.saldo += (Number(m.credito) || 0) - (Number(m.debito) || 0);
    if (!c.ultimo || m.data > c.ultimo) c.ultimo = m.data;
  });
  const out = {};
  Object.keys(por).forEach((k) => { out[k] = { saldo: r2(por[k].saldo), ultimo_movimento: por[k].ultimo }; });
  return res.status(200).json({ hoje, saldos: out });
}

/* Os carros para o seletor dos lançamentos. INTEIRO, não os 400 mais
 * recentes: o estoque passou de 560 carros e o pagamento de um carro
 * antigo não tinha onde ser casado. Com ano e comprador, que é por onde
 * o financeiro procura (05/11/2026, o Derek: "pesquisar a placa, ou o
 * modelo do carro e ano"). */
async function estoqueLista(req, res, tok) {
  const lista = await supa(`${base("estoque")}?select=id,situacao,natureza,entrou_em,vendido_em,` +
    `veiculo(placa,marca_modelo,ano_fabricacao,ano_modelo),comprador(nome)&order=entrou_em.desc&limit=3000`, { headers: cab(tok) });
  return res.status(200).json({ estoque: (lista || []).map((e) => {
    const v = e.veiculo || {};
    return {
      id: e.id, situacao: e.situacao, natureza: e.natureza, placa: v.placa, carro: v.marca_modelo,
      ano: [v.ano_fabricacao, v.ano_modelo].filter(Boolean).filter((x, i, a) => a.indexOf(x) === i).join("/"),
      comprador: e.comprador && e.comprador.nome, entrou_em: e.entrou_em, vendido_em: e.vendido_em,
    };
  }) });
}

/**
 * Pendências: o que pede ação, num lugar só (11/10/2026).
 *
 * As conferências moram numa função do banco (0066), não aqui: são oito
 * contagens sobre milhares de linhas, e trazê-las para o Node só para
 * contar seria mandar meio megabyte a cada abertura da tela. A função é
 * `security invoker` — roda com a RLS de quem chama — e recusa quem não
 * é do financeiro em vez de devolver zeros, porque um painel que diz
 * "nada pendente" a quem não enxerga nada é a leitura errada mais cara.
 */
async function pendencias(req, res, tok) {
  if (req.method !== "GET") { res.setHeader("Allow", "GET"); return res.status(405).json({ erro: "Use GET." }); }
  const r = await supa(`${URL_BASE}/rest/v1/rpc/fin_pendencias`, { method: "POST", headers: cab(tok), body: "{}" });
  /* VENDA SEM RECEBIMENTO, nos últimos 90 dias (0067). Antes de contar,
   * casa o inequívoco: sem isso o cartão acusaria como pendente o que a
   * máquina resolveria sozinha, e o painel mentiria para mais. Dez dias
   * de carência porque o lojista paga quando revende — venda de ontem
   * sem PIX é o normal, não pendência.
   *
   * Falhar aqui não derruba as outras oito conferências. */
  let vsr = null;
  try {
    // 0120: as pendências começam em outubro/2026 (o histórico não é cobrado).
    const hoje = hojeAqui(), de = [somaDias(hoje, -90), "2026-10-01"].sort().pop();
    await casarAutomatico(tok, de, hoje);
    const { vend } = await dadosRecebimento(tok, de, hoje);
    const limite = somaDias(hoje, -10);
    const pend = vend.filter((v) => v.falta > 0 && v.base <= limite).sort((a, b) => (a.base < b.base ? -1 : 1));
    vsr = {
      qtd: pend.length, valor: r2(pend.reduce((t, v) => t + v.falta, 0)),
      itens: pend.slice(0, 5).map((v) => ({ data: v.base, comprador: v.comprador, placa: v.placa, falta: v.falta })),
    };
  } catch (e) { vsr = null; }
  return res.status(200).json({ ...(r || {}), vendas_sem_receber: vsr });
}

/* ------------------ o combinado de cada um, contra o mês (0081) ------------------
 *
 * O Derek, em 27/10/2026: *"na projeção do DRE mostrar automaticamente
 * qual seria o salário dele projetado de acordo com o resultado dele até
 * ali"*. A regra mora em `regras/remuneracao.js`; aqui só se juntam as
 * métricas do mês e se aplica o combinado de cada ficha.
 *
 * **Quem é "próprio"** é o nome da META ligada à ficha (`negociador`),
 * mais os apelidos escritos no combinado ("THIAGO SOUZA" da planilha).
 * Nome parecido não casa sozinho — a mesma régua da decisão 44.
 *
 * **Duas colunas: até agora e no ritmo.** O mês aberto mostra o que já
 * foi conquistado e, ao lado, as somas esticadas até o fim do mês no
 * mesmo passo — aritmética, não previsão (decisão 22). Mês fechado
 * tem as duas iguais. */
async function remuneracao(req, res, tok) {
  const comp = competenciaDe(req.query.competencia) || competenciaDe(hojeAqui());
  return res.status(200).json(await projecaoRemuneracao(tok, comp));
}
/* A CONTA DO COMBINADO DO MÊS, para a folha projetada do DRE e para a
 * Folha (28/10/2026, o Derek: "essa folha aqui deveria puxar o que
 * cadastramos no perfil de cada colaborador"). Um lugar só: duas contas
 * do mesmo salário dariam dois salários. */
async function projecaoRemuneracao(tok, comp, opts) {
  const R = require("../regras/remuneracao.js");
  // O lucro do combinado é o PREVISTO (07/11/2026, ver `lucroParaFolha`);
  // `opts.lucro` vem pronto quando é a própria conta dele que chama.
  const lucroUsado = opts && opts.lucro ? opts.lucro : await lucroParaFolha(tok, comp).catch(() => null);
  const fim = fimDoMes(comp);
  const chave = (t) => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/\s+/g, " ").trim();

  const [colabs, negs, vendidos, ats, dreMes, perfis] = await Promise.all([
    supa(`${base("colaborador")}?select=id,nome_completo,perfil_id,negociador_id,desligado_em,inicio_em,remuneracao`, { headers: cab(tok) }),
    supa(`${base("negociador")}?select=id,nome`, { headers: cab(tok) }),
    supa(`${base("estoque")}?select=valor_compra,valor_venda,negociador_nome,vendido_em,semana_venda,estoque_custo(tipo,previsto,realizado)` +
      `&situacao=eq.vendido&or=(and(vendido_em.gte.${comp},vendido_em.lte.${fim}),and(vendido_em.is.null,entrou_em.gte.${comp},entrou_em.lte.${fim}))&limit=2000`,
      { headers: cab(tok) }),
    supa(`${base("atendimento")}?select=negociador_nome,status,data&data=gte.${comp}&data=lte.${fim}&limit=5000`, { headers: cab(tok) }),
    dreDoMes(tok, comp),
    supa(`${base("perfil_remuneracao")}?select=id,nome,remuneracao`, { headers: cab(tok) }).catch(() => []),
  ]);
  const perfilPor = {}; (perfis || []).forEach((x) => { perfilPor[x.id] = x; });
  const nomeNeg = {}; (negs || []).forEach((n) => { nomeNeg[n.id] = n.nome; });

  // Por nome: carros e rentabilidade (estoque), atendimentos e fechados —
  // no mês, em cada semana e na 1ª quinzena (o bônus por período). A
  // semana é a da planilha: `semana_venda` quando a importação a trouxe,
  // senão dias 1–7, 8–14… (o `semanaDe` da tela). A quinzena é do dia 1
  // ao 15; carro importado só com a semana conta nela até a semana 2.
  const zero = () => ({ carros: 0, rent: 0, fluxo: 0, fechados: 0 });
  const novo = () => ({ mes: zero(), sem: [zero(), zero(), zero(), zero()], q1: zero() });
  const por = {};
  const de = (nome) => { const k = chave(nome) || "—"; return por[k] || (por[k] = novo()); };
  const L = novo();
  // As quatro semanas do mês: 1–8, 9–15, 16–22, 23–fim (a regra mora em
  // `regras/remuneracao.js`, ao lado do bônus que a usa).
  const semDoDia = R.semanaDoDia;
  (vendidos || []).forEach((e) => {
    const r = rentabilidadeDe(e).liquida;
    const dia = Number(String(e.vendido_em || "").slice(8, 10)) || null;
    // O dia da venda manda (05/11/2026); a semana da planilha só sem o dia.
    const sem = semDoDia(dia) || R.semanaDaPlanilha(Number(e.semana_venda));
    const naQ1 = dia ? dia <= 15 : (sem ? sem <= 2 : false);
    [de(e.negociador_nome), L].forEach((P) => {
      P.mes.carros += 1; P.mes.rent += r;
      if (sem) { P.sem[sem - 1].carros += 1; P.sem[sem - 1].rent += r; }
      if (naQ1) { P.q1.carros += 1; P.q1.rent += r; }
    });
  });
  (ats || []).forEach((a) => {
    const dia = Number(String(a.data || "").slice(8, 10)) || null;
    const sem = semDoDia(dia);
    const f = a.status === "fechado" ? 1 : 0;
    [de(a.negociador_nome), L].forEach((P) => {
      P.mes.fluxo += 1; P.mes.fechados += f;
      if (sem) { P.sem[sem - 1].fluxo += 1; P.sem[sem - 1].fechados += f; }
      if (dia && dia <= 15) { P.q1.fluxo += 1; P.q1.fechados += f; }
    });
  });
  const loja = L.mes;

  // O ritmo: dias do mês sobre dias passados, só no mês aberto.
  const hoje = hojeAqui();
  const diasMes = Number(fim.slice(8, 10));
  const aberto = hoje >= comp && hoje <= fim;
  const fator = aberto ? diasMes / Math.max(1, Number(hoje.slice(8, 10))) : 1;

  const pessoas = (colabs || []).filter((c) => c.remuneracao && ((c.remuneracao.pecas || []).length || perfilPor[c.remuneracao.perfil_id]))
    .filter((c) => !c.desligado_em || c.desligado_em >= comp)
    .map((c) => {
      const plano = c.remuneracao;
      const nomes = [nomeNeg[c.negociador_id]].concat(plano.apelidos || []).filter(Boolean).map(chave);
      const P = novo();
      const somar = (a, b) => Object.keys(a).forEach((x) => { a[x] += b[x]; });
      [...new Set(nomes)].forEach((k) => {
        const m = por[k]; if (!m) return;
        somar(P.mes, m.mes); somar(P.q1, m.q1); m.sem.forEach((w, i) => somar(P.sem[i], w));
      });
      const proprio = P.mes;
      const lucroAgora = lucroUsado ? lucroUsado.agora : dreMes.lucro;
      const met = { proprio, loja, lucro: lucroAgora, sem: { proprio: P.sem, loja: L.sem }, q1: { proprio: P.q1, loja: L.q1 } };
      const perfil = perfilPor[plano.perfil_id] || null;
      const pp = perfil ? perfil.remuneracao : null;
      const agora = R.calcular(plano, met, pp);
      const metRitmo = R.noRitmo(met, fator, aberto ? Number(hoje.slice(8, 10)) : 0, diasMes);
      // O ritmo estica a rentabilidade, não a despesa: o lucro do ritmo
      // vem pronto da previsão, em vez de o de hoje vezes o fator.
      if (lucroUsado) metRitmo.lucro = lucroUsado.ritmo;
      const ritmo = R.calcular(plano, metRitmo, pp);
      return { colaborador_id: c.id, perfil_id: c.perfil_id, negociador_id: c.negociador_id,
               nome: c.nome_completo || nomeNeg[c.negociador_id] || "—", nomes_nas_vendas: nomes,
               perfil: perfil ? perfil.nome : null,
               proprio, agora, ritmo };
    })
    .sort((a, b) => b.agora.total - a.agora.total);

  return {
    competencia: comp, aberto, fator: Math.round(fator * 100) / 100,
    loja, lucro: lucroUsado ? lucroUsado.agora : dreMes.lucro, lucro_usado: lucroUsado, lucro_realizado: dreMes.lucro, pessoas,
    total_agora: pessoas.reduce((t, p) => t + p.agora.total, 0),
    total_ritmo: pessoas.reduce((t, p) => t + p.ritmo.total, 0),
  };
}

// Perfis de remuneração (0082): o cadastro genérico, com o combinado
// passando pela mesma limpeza da ficha.
const perfilRemuneracao = cadastro("perfil_remuneracao", [["nome", texto], ["descricao", texto],
  ["remuneracao", (v) => require("../regras/remuneracao.js").limpar(v)], ["ativo", bool]], "nome.asc");


/* ------------------ o cartão de crédito (0131) ------------------ */
/* O CARTÃO É UMA CONTA (08/11/2026, o Derek: "tem que ter uma aba só pra ele… nele fazemos todos os
 * lançamentos que totalizam a fatura; o pagamento da fatura é como uma transferência da conta principal
 * para a fatura"). As compras são lançamentos efetivados na conta do cartão, cada um com a categoria, o
 * fornecedor e a competência — é o que o DRE soma. A fatura é derivada: a compra cai no ciclo pelo dia
 * do fechamento. Pagar a fatura é a transferência que já existe (fora do DRE), da conta pagadora para
 * o cartão, e o saldo devido do cartão volta a zero. */
const mesMais = (ref, n) => { const [y, m] = ref.split("-").map(Number); const d = new Date(Date.UTC(y, m - 1 + n, 1)); return d.toISOString().slice(0, 7); };
const dataNoMes = (ref, dia) => {   // o dia no mês, sem passar do último
  const [y, m] = ref.split("-").map(Number); const ult = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${ref}-${String(Math.min(dia, ult)).padStart(2, "0")}`;
};
/** A fatura de uma compra: depois do fechamento, vai para o mês seguinte. */
const refDaCompra = (data, fecha) => { const ref = String(data).slice(0, 7); return Number(String(data).slice(8, 10)) > fecha ? mesMais(ref, 1) : ref; };
const vencDaFatura = (ref, fecha, venc) => dataNoMes(venc > fecha ? ref : mesMais(ref, 1), venc);

async function cartao(req, res, tok) {
  const hoje = hojeAqui();
  const cartoes = await supa(`${base("fin_conta")}?select=*&tipo=eq.cartao&order=nome.asc`, { headers: cab(tok) }) || [];
  const cfg = (c) => ({ fecha: Number(c.dia_fechamento) || 28, venc: Number(c.dia_vencimento) || 10 });

  if (req.method === "GET") {
    const contaId = idOuNulo(req.query.conta);
    const alvo = contaId ? cartoes.find((c) => c.id === contaId) : null;
    const lista = [];
    for (const c of cartoes.filter((x) => !alvo || x.id === alvo.id)) {
      const { fecha, venc } = cfg(c);
      const linhas = await supa(`${base("fin_lancamento")}?select=${CAMPOS_LANC}&conta_id=eq.${c.id}&situacao=eq.efetivado&order=data.asc,criado_em.asc,id.asc&limit=8000`, { headers: cab(tok) }) || [];
      const pagas = await supa(`${base("fin_fatura")}?select=*&conta_id=eq.${c.id}`, { headers: cab(tok) }) || [];
      const pagaPor = {}; pagas.forEach((p) => { pagaPor[p.ref] = p; });
      const porRef = {};
      let saldo = Number(c.saldo_inicial) || 0;
      linhas.forEach((l) => {
        const transf = l.fin_categoria && l.fin_categoria.grupo === "transferencia";
        saldo += (Number(l.credito) || 0) - (Number(l.debito) || 0);
        if (transf) return;
        const ref = refDaCompra(l.data, fecha);
        const f = porRef[ref] = porRef[ref] || { ref, total: 0, qtd: 0 };
        f.total += (Number(l.debito) || 0) - (Number(l.credito) || 0); f.qtd += 1;
      });
      pagas.forEach((p) => { if (!porRef[p.ref]) porRef[p.ref] = { ref: p.ref, total: 0, qtd: 0 }; });
      const faturas = Object.keys(porRef).sort().reverse().map((ref) => {
        const f = porRef[ref], p = pagaPor[ref] || null;
        const fechamento = dataNoMes(ref, fecha), vencimento = vencDaFatura(ref, fecha, venc);
        const estado = p && p.pago_em ? "paga" : fechamento < hoje ? "fechada" : "aberta";
        return { ref, total: Math.round(f.total * 100) / 100, qtd: f.qtd, fechamento, vencimento, estado,
          vencida: estado === "fechada" && vencimento < hoje, pago_em: p ? p.pago_em : null, valor_pago: p ? p.valor_pago : null };
      });
      const item = { conta: c, devido: Math.round(-saldo * 100) / 100, faturas,
        limite_livre: c.limite != null ? Math.round((Number(c.limite) + saldo) * 100) / 100 : null };
      if (alvo) {
        const ref = /^\d{4}-\d{2}$/.test(String(req.query.ref || "")) ? String(req.query.ref) : (faturas.find((f) => f.estado !== "paga") || faturas[0] || { ref: refDaCompra(hoje, fecha) }).ref;
        item.ref = ref;
        item.compras = linhas.filter((l) => !(l.fin_categoria && l.fin_categoria.grupo === "transferencia") && refDaCompra(l.data, fecha) === ref);
        item.pagamentos = linhas.filter((l) => l.fin_categoria && l.fin_categoria.grupo === "transferencia");
      }
      lista.push(item);
    }
    return res.status(200).json({ cartoes: lista, contas: await supa(`${base("fin_conta")}?select=id,nome,tipo,ativa&ativa=eq.true&order=nome.asc`, { headers: cab(tok) }) || [] });
  }

  if (req.method === "POST" && String(req.query.acao || "") === "compra") {
    const c = await corpoDe(req) || {};
    const contaId = idOuNulo(c.conta_id);
    const cartaoCad = cartoes.find((x) => x.id === contaId);
    if (!cartaoCad) return res.status(400).json({ erro: "Escolha um cartão." });
    const data = dataISO(c.data) || hoje;
    const valor = Math.abs(decimal(c.valor) || 0);
    if (!(valor > 0)) return res.status(400).json({ erro: "Informe o valor." });
    const desc = texto(c.descricao);
    if (!desc) return res.status(400).json({ erro: "Descreva a compra." });
    const n = Math.min(48, Math.max(1, Math.trunc(Number(c.parcelas) || 1)));
    const estorno = c.estorno === true || c.estorno === "true";
    const cada = Math.round((valor / n) * 100) / 100;
    const grupo = n > 1 && typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : null;
    const compComp = competenciaDe(c.competencia);
    const novos = [];
    for (let i = 0; i < n; i++) {
      const refMes = mesMais(data.slice(0, 7), i);
      const dia = dataNoMes(refMes, Number(data.slice(8, 10)));
      const v = i === n - 1 ? Math.round((valor - cada * (n - 1)) * 100) / 100 : cada;
      novos.push({
        conta_id: contaId, data: dia, competencia: i === 0 && compComp ? compComp : competenciaDe(dia),
        categoria_id: idOuNulo(c.categoria_id), descricao: n > 1 ? `${desc} (${i + 1}/${n})` : desc,
        favorecido: texto(c.favorecido) || null, favorecido_id: idOuNulo(c.favorecido_id),
        debito: estorno ? 0 : v, credito: estorno ? v : 0, situacao: "efetivado", conciliado: true, origem: "cartao",
        observacao: texto(c.observacao) || null, grupo_id: grupo, parcela: n > 1 ? i + 1 : null, parcelas: n > 1 ? n : null,
        estoque_id: idOuNulo(c.estoque_id) || undefined, tipo_negociacao: texto(c.tipo_negociacao) || undefined,
      });
    }
    const r = await supa(base("fin_lancamento"), { method: "POST", headers: cab(tok, REP), body: JSON.stringify(novos) });
    if (!(r || []).length) return recusado(res);
    return res.status(201).json({ ok: true, criadas: r.length });
  }

  /* A FATURA EM PDF (04/12/2026, o Derek: "preciso colocar a fatura do cartão de crédito em pdf aqui pra lançar os
   * itens da fatura automaticamente"). Dois passos, e nada se grava no primeiro:
   *   ler_fatura     o PDF vai ao Claude, que devolve os itens (data, estabelecimento, valor, parcela k/n, estorno) e o
   *                  vencimento; aqui se escolhe a fatura, se sugere a categoria pelo histórico do cartão (a mesma loja
   *                  já lançada antes) e se marca o que JÁ está lançado nesta fatura — o parcelado de 12× lançado de
   *                  uma vez já tem a parcela deste mês, e lançar de novo dobraria.
   *   importar_fatura  grava os itens que a pessoa conferiu: UMA linha por item, na fatura escolhida (a parcela 4/12
   *                  entra como a 4ª; as próximas entram com as próximas faturas). */
  if (req.method === "POST" && String(req.query.acao || "") === "ler_fatura") {
    const c = await corpoDe(req) || {};
    const contaId = idOuNulo(c.conta_id);
    const cartaoCad = cartoes.find((x) => x.id === contaId);
    if (!cartaoCad) return res.status(400).json({ erro: "Escolha um cartão." });
    const pdf = String(c.pdf || "").replace(/^data:[^,]*,/, "");
    if (pdf.length < 200) return res.status(400).json({ erro: "Mande o PDF da fatura." });
    if (pdf.length > 14 * 1024 * 1024) return res.status(413).json({ erro: "PDF grande demais (até uns 10 MB)." });
    const chave = process.env.ANTHROPIC_API_KEY;
    if (!chave) return res.status(501).json({ erro: "A leitura por IA não está ligada (falta a ANTHROPIC_API_KEY)." });
    const modelo = process.env.IA_MODELO_FATURA || process.env.IA_MODELO || "claude-haiku-4-5-20251001";
    const instrucao = [
      "Você lê a fatura de um cartão de crédito empresarial brasileiro e devolve SÓ um JSON, sem texto antes ou depois:",
      '{"vencimento":"AAAA-MM-DD","total":0.00,"itens":[{"data":"AAAA-MM-DD","descricao":"","valor":0.00,"estorno":false,"parcela":null,"parcelas":null,"cartao":""}]}',
      "Regras:",
      "- itens são os LANÇAMENTOS desta fatura: compras, compras parceladas (a parcela deste mês), estornos/créditos, tarifas, anuidade, IOF, juros e encargos.",
      "- NÃO são itens: o pagamento da fatura anterior, o saldo anterior, os totais e subtotais, o limite, e as parcelas FUTURAS listadas como 'próximas faturas' ou 'compras parceladas a vencer'.",
      "- data: a data que aparece na linha (a da compra). Se a linha só tem dia/mês, use o ano que faz sentido pelo vencimento da fatura (compra de dezembro numa fatura que vence em janeiro é do ano anterior).",
      "- descricao: o estabelecimento como está escrito, sem o número da parcela.",
      "- valor: positivo, o valor que entra NESTA fatura (a parcela, não o total da compra). Valores em reais com vírgula decimal viram ponto.",
      "- estorno: true para crédito/estorno/devolução (valor que diminui a fatura).",
      "- parcela e parcelas: em 'LOJA 04/12' é parcela 4 de 12; compra à vista fica null e null.",
      "- cartao: os 4 últimos dígitos do cartão da linha, se a fatura separar por cartão; senão vazio.",
      "- total: o total da fatura como está impresso.",
      "Não invente linha. Se algo estiver ilegível, deixe de fora.",
    ].join("\n");
    let r;
    try {
      r = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST", signal: AbortSignal.timeout(110000),
        headers: { "x-api-key": chave, "anthropic-version": "2023-06-01", "Content-Type": "application/json" },
        body: JSON.stringify({ model: modelo, max_tokens: 16000, system: instrucao,
          messages: [{ role: "user", content: [
            { type: "document", source: { type: "base64", media_type: "application/pdf", data: pdf } },
            { type: "text", text: "Devolva o JSON da fatura." }] }] }),
      });
    } catch (e) { return res.status(502).json({ erro: "Não consegui falar com a IA (demorou demais). Tente de novo." }); }
    const corpo = await r.text();
    if (!r.ok) return res.status(502).json({ erro: r.status === 401 ? "A chave da IA foi recusada." : `A IA não leu o PDF (${r.status}).` });
    let lido = null;
    try {
      const d = JSON.parse(corpo);
      const txt = ((d.content || []).find((x) => x.type === "text") || {}).text || "";
      const ini = txt.indexOf("{"), fim = txt.lastIndexOf("}");
      lido = JSON.parse(txt.slice(ini, fim + 1));
    } catch (e) { return res.status(502).json({ erro: "A IA não devolveu a fatura num formato legível. Tente de novo." }); }
    const { fecha, venc } = cfg(cartaoCad);
    const vencPdf = dataISO(lido.vencimento);
    // A fatura do PDF: a que vence na data impressa (venc > fecha: vence no mesmo mês do fechamento).
    let ref = /^\d{4}-\d{2}$/.test(String(c.ref || "")) ? String(c.ref) : null;
    if (vencPdf) ref = venc > fecha ? vencPdf.slice(0, 7) : mesMais(vencPdf.slice(0, 7), -1);
    if (!ref) ref = refDaCompra(hoje, fecha);
    const itens = (Array.isArray(lido.itens) ? lido.itens : []).map((x) => ({
      data: dataISO(x.data), descricao: texto(x.descricao) || "", valor: Math.round(Math.abs(Number(x.valor) || 0) * 100) / 100,
      estorno: x.estorno === true, parcela: Number(x.parcela) > 0 ? Math.trunc(Number(x.parcela)) : null,
      parcelas: Number(x.parcelas) > 1 ? Math.trunc(Number(x.parcelas)) : null, cartao: String(x.cartao || "").replace(/\D/g, "").slice(-4) || null,
    })).filter((x) => x.valor > 0 && x.descricao);
    // O que já está no cartão: as compras desta fatura (para não dobrar) e o histórico (para a categoria).
    const linhas = await supa(`${base("fin_lancamento")}?select=id,data,descricao,debito,credito,categoria_id,fin_categoria(grupo)` +
      `&conta_id=eq.${contaId}&situacao=eq.efetivado&order=data.desc&limit=4000`, { headers: cab(tok) }) || [];
    const compras = linhas.filter((l) => !(l.fin_categoria && l.fin_categoria.grupo === "transferencia"));
    const daFatura = compras.filter((l) => refDaCompra(l.data, fecha) === ref);
    const norm = (t) => semAcentoS(t).toUpperCase().replace(/\(\d+\/\d+\)/g, " ").replace(/\d{2}\/\d{2}/g, " ").replace(/[^A-Z ]/g, " ").split(/\s+/).filter((w) => w.length >= 3);
    const chaveLoja = (t) => norm(t).slice(0, 2).join(" ");
    const catPor = {};
    compras.forEach((l) => { const k = chaveLoja(l.descricao); if (k && l.categoria_id && !catPor[k]) catPor[k] = l.categoria_id; });
    const usadas = new Set();
    itens.forEach((x) => {
      const v = x.estorno ? -x.valor : x.valor;
      const ws = norm(x.descricao);
      const ja = daFatura.find((l) => !usadas.has(l.id) && Math.abs(((Number(l.debito) || 0) - (Number(l.credito) || 0)) - v) < 0.011 &&
        (!ws.length || norm(l.descricao).some((w) => ws.indexOf(w) >= 0)));
      if (ja) { usadas.add(ja.id); x.ja_lancado = { id: ja.id, descricao: ja.descricao }; }
      x.categoria_id = catPor[chaveLoja(x.descricao)] || null;
    });
    const soNoSistema = daFatura.filter((l) => !usadas.has(l.id)).map((l) => ({ id: l.id, data: l.data, descricao: l.descricao,
      valor: Math.round(((Number(l.debito) || 0) - (Number(l.credito) || 0)) * 100) / 100 }));
    const soma = Math.round(itens.reduce((t, x) => t + (x.estorno ? -x.valor : x.valor), 0) * 100) / 100;
    return res.status(200).json({ ref, vencimento: vencPdf, total_pdf: Number(lido.total) || null, soma_itens: soma, itens, so_no_sistema: soNoSistema });
  }

  if (req.method === "POST" && String(req.query.acao || "") === "importar_fatura") {
    const c = await corpoDe(req) || {};
    const contaId = idOuNulo(c.conta_id);
    const cartaoCad = cartoes.find((x) => x.id === contaId);
    if (!cartaoCad) return res.status(400).json({ erro: "Escolha um cartão." });
    const ref = String(c.ref || "");
    if (!/^\d{4}-\d{2}$/.test(ref)) return res.status(400).json({ erro: "Escolha a fatura." });
    const { fecha } = cfg(cartaoCad);
    const itens = (Array.isArray(c.itens) ? c.itens : []).map((x) => ({
      data: dataISO(x.data), descricao: texto(x.descricao), valor: Math.round(Math.abs(decimal(x.valor) || 0) * 100) / 100,
      estorno: x.estorno === true, parcela: Number(x.parcela) > 0 ? Math.trunc(Number(x.parcela)) : null,
      parcelas: Number(x.parcelas) > 1 ? Math.trunc(Number(x.parcelas)) : null, categoria_id: idOuNulo(x.categoria_id),
      cartao: String(x.cartao || "").replace(/\D/g, "").slice(-4) || null, competencia: competenciaDe(x.competencia),
    })).filter((x) => x.valor > 0 && x.descricao);
    if (!itens.length) return res.status(400).json({ erro: "Nenhum item para lançar." });
    const novos = itens.map((x) => {
      // A data da compra cai nesta fatura; a parcela k/n vai k−1 meses adiante, e se ainda assim não cair aqui,
      // entra no último dia do ciclo desta fatura (o dia do fechamento).
      let dia = x.data || dataNoMes(ref, fecha);
      if (x.parcela && x.parcela > 1 && x.data) dia = dataNoMes(mesMais(x.data.slice(0, 7), x.parcela - 1), Number(x.data.slice(8, 10)));
      if (refDaCompra(dia, fecha) !== ref) dia = dataNoMes(ref, Math.min(Number(String(dia).slice(8, 10)) || fecha, fecha));
      const obs = [x.parcelas ? `parcela ${x.parcela || "?"}/${x.parcelas}${x.data ? ` · compra em ${x.data.split("-").reverse().join("/")}` : ""}` : null,
        x.cartao ? `cartão ${x.cartao}` : null, "lido do PDF da fatura"].filter(Boolean).join(" · ");
      return {
        // A competência escolhida na tela (para o item ou para todos); sem escolha, o mês da data na fatura.
        conta_id: contaId, data: dia, competencia: x.competencia || competenciaDe(dia), categoria_id: x.categoria_id,
        descricao: x.parcelas ? `${x.descricao} (${x.parcela || "?"}/${x.parcelas})` : x.descricao,
        debito: x.estorno ? 0 : x.valor, credito: x.estorno ? x.valor : 0, situacao: "efetivado", conciliado: true, origem: "cartao",
        observacao: obs, parcela: x.parcelas ? x.parcela : null, parcelas: x.parcelas || null,
      };
    });
    const r = await supa(base("fin_lancamento"), { method: "POST", headers: cab(tok, REP), body: JSON.stringify(novos) });
    if (!(r || []).length) return recusado(res);
    return res.status(201).json({ ok: true, criadas: r.length });
  }

  /* PAGAR A FATURA = a transferência da conta pagadora para o cartão. Fora do DRE (a despesa já foi
   * lançada compra a compra); o saldo devido do cartão cai pelo valor pago. */
  if (req.method === "POST" && String(req.query.acao || "") === "pagar") {
    const c = await corpoDe(req) || {};
    const contaId = idOuNulo(c.conta_id), de = idOuNulo(c.de);
    const cartaoCad = cartoes.find((x) => x.id === contaId);
    const ref = String(c.ref || "");
    if (!cartaoCad || !de || !/^\d{4}-\d{2}$/.test(ref)) return res.status(400).json({ erro: "Informe o cartão, a fatura e a conta de onde sai o pagamento." });
    if (de === contaId) return res.status(400).json({ erro: "A conta pagadora não pode ser o próprio cartão." });
    const valor = Math.abs(decimal(c.valor) || 0);
    if (!(valor > 0)) return res.status(400).json({ erro: "Informe o valor pago." });
    const data = dataISO(c.data) || hoje;
    const ja = um(await supa(`${base("fin_fatura")}?select=*&conta_id=eq.${contaId}&ref=eq.${ref}`, { headers: cab(tok) }));
    if (ja && ja.pago_em) return res.status(409).json({ erro: "Essa fatura já está paga. Desfaça o pagamento antes de pagar de novo." });
    const cat = um(await supa(`${base("fin_categoria")}?select=id&grupo=eq.transferencia&order=ordem&limit=1`, { headers: cab(tok) }));
    const pagadora = um(await supa(`${base("fin_conta")}?select=nome&id=eq.${de}`, { headers: cab(tok) })) || {};
    const grupo = (typeof crypto !== "undefined" && crypto.randomUUID) ? crypto.randomUUID() : null;
    const linha = (conta, deb, cred, desc) => ({ conta_id: conta, data, competencia: competenciaDe(data), categoria_id: cat ? cat.id : null,
      descricao: desc, debito: deb, credito: cred, situacao: "efetivado", conciliado: true, origem: "manual", grupo_id: grupo });
    const r = await supa(base("fin_lancamento"), { method: "POST", headers: cab(tok, REP), body: JSON.stringify([
      linha(de, valor, 0, `Pagamento da fatura ${cartaoCad.nome} ${ref.slice(5)}/${ref.slice(0, 4)}`),
      linha(contaId, 0, valor, `Pagamento da fatura (de ${pagadora.nome || "outra conta"})`),
    ]) });
    if ((r || []).length !== 2) return recusado(res);
    const reg = { conta_id: contaId, ref, pago_em: data, valor_pago: valor, grupo_id: grupo };
    if (ja) await supa(`${base("fin_fatura")}?id=eq.${ja.id}`, { method: "PATCH", headers: cab(tok), body: JSON.stringify(reg) });
    else await supa(base("fin_fatura"), { method: "POST", headers: cab(tok), body: JSON.stringify(reg) });
    return res.status(201).json({ ok: true });
  }

  if (req.method === "POST" && String(req.query.acao || "") === "desfazer_pagamento") {
    const c = await corpoDe(req) || {};
    const contaId = idOuNulo(c.conta_id), ref = String(c.ref || "");
    const f = um(await supa(`${base("fin_fatura")}?select=*&conta_id=eq.${contaId}&ref=eq.${ref}`, { headers: cab(tok) }));
    if (!f || !f.pago_em) return res.status(409).json({ erro: "Essa fatura não está marcada como paga." });
    if (f.grupo_id) await supa(`${base("fin_lancamento")}?grupo_id=eq.${f.grupo_id}`, { method: "DELETE", headers: cab(tok) });
    await supa(`${base("fin_fatura")}?id=eq.${f.id}`, { method: "DELETE", headers: cab(tok) });
    return res.status(200).json({ ok: true });
  }

  res.setHeader("Allow", "GET, POST");
  return res.status(405).json({ erro: "Use GET ou POST." });
}

/* ===================== NOTA FISCAL DE SERVIÇO (0138) =====================
 * Direto na API nacional (Sefin Nacional), sem intermediária. A montagem e a assinatura da declaração
 * (DPS) moram em regras/nfse.js. O certificado A1 nunca passa por aqui: a chave privada é segredo do
 * Worker (NFSE_KEY_PEM / NFSE_CERT_PEM) e a conexão vai pelo binding mTLS (req.nfse). */
const nfseRegras = require("../regras/nfse.js");
/* O CAMINHO ATÉ A RECEITA (09/11/2026): pelo container da ponte, que fala Node e
 * sabe a renegociação TLS que o servidor IIS da Receita exige — o fetch do Worker
 * não sabe e devolvia 520. Por um número de operação ativo (o do adm), que está
 * sempre ligado. Devolve um objeto com `fetch`, o mesmo formato do binding mTLS. */
async function viaPonte(req, tok) {
  if (!req.ponte || !process.env.PONTE_SEGREDO || !process.env.NFSE_KEY_PEM || !process.env.NFSE_CERT_PEM) return null;
  const cs = await supa(`${base("wa_canal")}?select=slug,uso,ativo&ativo=eq.true&order=uso.desc`, { headers: cab(tok) }).catch(() => []);
  const canal = ((cs || []).find((c) => c.uso === "operacao") || (cs || [])[0] || {}).slug;
  if (!canal) return null;
  return {
    fetch: async (url, init) => {
      const r = await req.ponte.fetch(`https://ponte/nfse?canal=${encodeURIComponent(canal)}`, {
        method: "POST", signal: AbortSignal.timeout(45000),
        headers: { "x-ponte-segredo": process.env.PONTE_SEGREDO, "Content-Type": "application/json" },
        body: JSON.stringify({ url, method: (init && init.method) || "POST", headers: (init && init.headers) || {}, body: (init && init.body) || "",
          key: process.env.NFSE_KEY_PEM, cert: process.env.NFSE_CERT_PEM, binario: !!(init && init.binario) }),
      });
      const cru = await r.text().catch(() => "");
      let d; try { d = JSON.parse(cru); } catch (e) { d = { ok: false, erro: `a ponte respondeu ${r.status}${cru ? ` (${cru.replace(/\s+/g, " ").slice(0, 160)})` : ""}` }; }
      if (!d.ok) throw new Error(`Não cheguei à Receita: ${d.erro || "a ponte não respondeu"}.`);
      if (init && init.binario) return { status: d.status, tipo: d.tipo || "", base64: d.base64 ? d.corpo : null, corpo: d.base64 ? "" : d.corpo };
      return new Response(d.corpo || "", { status: d.status >= 200 && d.status <= 599 ? d.status : 502 });
    },
  };
}

async function nfse(req, res, tok) {
  const acao = String(req.query.acao || "");
  const emp = async () => um(await supa(`${base("empresa")}?select=*&id=eq.1`, { headers: cab(tok) }));
  const certificado = () => !!(process.env.NFSE_KEY_PEM && process.env.NFSE_CERT_PEM && req.nfse);
  /* TESTE DE CONEXÃO COM A RECEITA (09/11/2026, o primeiro envio voltou "error
   * code: 520" — a conexão caiu sem resposta). Sem nota nenhuma: um POST vazio,
   * sem e com o certificado, para separar bloqueio de rede de recusa do
   * certificado. A Receita responde 400/403 com motivo quando a conexão fecha. */
  if (req.method === "GET" && acao === "diagnostico") {
    const N = require("../regras/nfse.js");
    const teste = async (rot, f, url) => {
      const t0 = Date.now();
      try {
        const r = await f(url, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: "{}", signal: AbortSignal.timeout(20000) });
        const t = await r.text();
        return { rot, url, status: r.status, ms: Date.now() - t0, corpo: t.slice(0, 300), cf: r.headers.get("cf-ray") || null, server: r.headers.get("server") || null };
      } catch (e) { return { rot, url, erro: String((e && e.message) || e).slice(0, 300), ms: Date.now() - t0 }; }
    };
    const urls = [`${N.BASE.restrita}/nfse`, `${N.BASE.restrita.replace("/API/", "/")}/nfse`];
    const out = [];
    const vp = await viaPonte(req, tok);
    for (const u of urls) {
      out.push(await teste("sem certificado", (a, b) => fetch(a, b), u));
      if (req.nfse) out.push(await teste("com certificado", (a, b) => req.nfse.fetch(a, b), u));
      if (vp) out.push(await teste("pela ponte, com certificado", (a, b) => vp.fetch(a, b), u));
    }
    return res.status(200).json({ certificado: certificado(), testes: out });
  }
  /* CANCELAR (evento 101101). Só a nota emitida; o motivo vai escrito (15 a 255 letras). Recusado, a nota
   * continua emitida e o motivo da recusa fica nos erros dela. */
  if (req.method === "POST" && acao === "cancelar") {
    const id = idOuNulo(req.query.id);
    const c = await corpoDe(req) || {};
    const n = id && um(await supa(`${base("nfse")}?select=*&id=eq.${id}`, { headers: cab(tok) }));
    if (!n) return res.status(404).json({ erro: "Nota não encontrada." });
    if (n.situacao !== "emitida" || !n.chave_acesso) return res.status(409).json({ erro: "Só se cancela nota emitida." });
    const motivo = String(c.motivo || "").replace(/\s+/g, " ").trim();
    if (motivo.length < 15 || motivo.length > 255) return res.status(400).json({ erro: "Escreva o motivo do cancelamento (de 15 a 255 letras)." });
    const e = await emp();
    const vp = await viaPonte(req, tok);
    if (!vp) return res.status(503).json({ erro: "O certificado ou a ponte não estão configurados." });
    const ped = nfseRegras.montarCancelamento(e, n.chave_acesso, n.ambiente, c.codigo, motivo, new Date());
    let r;
    try {
      const assinado = await nfseRegras.assinar(ped.xml, ped.id, process.env.NFSE_KEY_PEM, process.env.NFSE_CERT_PEM, null, "infPedReg");
      r = await nfseRegras.enviarEvento(assinado, n.chave_acesso, n.ambiente, vp);
    } catch (x) { return res.status(502).json({ erro: x.message }); }
    if (!r.ok) {
      const erros = (r.erros || []).map((x) => ({ ...x, descricao: `Cancelamento recusado: ${x.descricao}` }));
      await supa(`${base("nfse")}?id=eq.${id}`, { method: "PATCH", headers: cab(tok), body: JSON.stringify({ erros }) });
      return res.status(422).json({ ok: false, erros, erro: erros.map((x) => `${x.codigo || ""} ${x.descricao}`).join(" · ") });
    }
    const mud = { situacao: "cancelada", cancelada_em: new Date().toISOString(), erros: null };
    await supa(`${base("nfse")}?id=eq.${id}`, { method: "PATCH", headers: cab(tok), body: JSON.stringify(mud) });
    return res.status(200).json({ ok: true, ...mud });
  }
  if (req.method === "GET" && acao === "xml") {
    const id = idOuNulo(req.query.id);
    const n = id && um(await supa(`${base("nfse")}?select=dps_xml,nfse_xml&id=eq.${id}`, { headers: cab(tok) }));
    if (!n) return res.status(404).json({ erro: "Nota não encontrada." });
    return res.status(200).json(n);
  }
  /* OS CARROS NEGOCIADOS, PRONTOS PARA A NOTA (09/11/2026, o Derek: "esse
   * ambiente deve puxar automaticamente os carros negociados com os dados do
   * cliente pra já preencher a nota"). Os dos últimos 90 dias (entrada ou
   * venda), com os dois tomadores possíveis já montados: o cliente que vendeu
   * (CPF e endereço do atendimento; valor = a comissão do check list) e o
   * lojista que comprou (o cadastro do comprador; valor = a margem bruta do
   * carro). Quem é o tomador, e qual o valor, é escolha de quem emite — a tela
   * só preenche. E diz quais já têm nota. */
  if (req.method === "GET" && acao === "carros") {
    // Com competência, os carros que ENTRARAM naquele mês (é quando a intermediação aconteceu); sem, os 90 dias.
    const compC = competenciaDe(req.query.competencia);
    const de = new Date(Date.now() - 90 * 86400000).toISOString().slice(0, 10);
    const periodo = compC ? `entrou_em=gte.${compC}&entrou_em=lte.${fimDoMes(compC)}` : `or=(entrou_em.gte.${de},vendido_em.gte.${de})`;
    const [lista, notas] = await Promise.all([
      supa(`${base("estoque")}?select=id,situacao,natureza,entrou_em,vendido_em,valor_compra,valor_venda,` +
        `veiculo(placa,marca_modelo,ano_modelo),comprador(nome,tipo,documento,email,endereco,bairro,cep,cidade,uf),` +
        `atendimento(cliente_nome,cliente_cpf,cliente_email,cliente_endereco,cliente_bairro,cliente_cep,cliente_cidade,cliente_uf,checklist(comissao_vaapty,modo_conta)),` +
        `estoque_custo(tipo,previsto,realizado)&${periodo}&situacao=neq.baixado&order=entrou_em.desc&limit=300`, { headers: cab(tok) }),
      supa(`${base("nfse")}?select=estoque_id,tomador_doc,situacao&estoque_id=not.is.null&situacao=neq.cancelada&limit=2000`, { headers: cab(tok) }),
    ]);
    const jaTem = {};
    (notas || []).forEach((n) => { (jaTem[n.estoque_id] = jaTem[n.estoque_id] || []).push({ doc: n.tomador_doc, situacao: n.situacao }); });
    // "Rua das Flores, 123" → rua e número; sem vírgula, o número fica em branco.
    const partir = (end) => {
      const t = String(end || "").trim();
      const m = /^(.*?)[,\s]+(n[ºo°.]*\s*)?(\d+[A-Za-z]?)\b(.*)$/.exec(t);
      return m ? { rua: m[1].trim(), numero: m[3] } : { rua: t, numero: "" };
    };
    const um1 = (x) => (Array.isArray(x) ? x[0] : x) || null;
    return res.status(200).json({ carros: (lista || []).map((e) => {
      const v = um1(e.veiculo) || {}, at = um1(e.atendimento), cp = um1(e.comprador), cl = at && um1(at.checklist);
      const r = rentabilidadeDe(e);
      const ec = partir(at && at.cliente_endereco), el = partir(cp && cp.endereco);
      return {
        id: e.id, situacao: e.situacao, natureza: e.natureza, entrou_em: e.entrou_em, vendido_em: e.vendido_em,
        carro: [v.marca_modelo, v.ano_modelo].filter(Boolean).join(" "), placa: v.placa || "",
        notas: jaTem[e.id] || [],
        cliente: at ? { nome: at.cliente_nome || "", doc: String(at.cliente_cpf || "").replace(/\D/g, ""), email: at.cliente_email || "",
          cep: at.cliente_cep || "", logradouro: ec.rua, numero: ec.numero, bairro: at.cliente_bairro || "", cidade: at.cliente_cidade || "", uf: at.cliente_uf || "",
          valor: cl && cl.modo_conta !== "limpo" ? Number(cl.comissao_vaapty) || 0 : 0 } : null,
        lojista: cp && e.situacao === "vendido" ? { nome: cp.nome || "", doc: String(cp.documento || "").replace(/\D/g, ""), email: cp.email || "",
          cep: cp.cep || "", logradouro: el.rua, numero: el.numero, bairro: cp.bairro || "", cidade: cp.cidade || "",
          valor: Math.max(0, Math.round(r.bruta * 100) / 100) } : null,
      };
    }) });
  }
  if (req.method === "GET") {
    const comp = competenciaDe(req.query.competencia);
    // Pela COMPETÊNCIA da nota (o mês do serviço), não pelo dia em que foi criada.
    const filtro = comp ? `&competencia=eq.${comp}` : "";
    const [lista, e] = await Promise.all([
      supa(`${base("nfse")}?select=id,ambiente,serie,numero_dps,estoque_id,tomador_tipo,tomador_doc,tomador_nome,tomador_email,tomador_cep,tomador_logradouro,tomador_numero,tomador_bairro,tomador_cmun,descricao,valor,competencia,situacao,chave_acesso,numero_nfse,erros,emitida_em,cancelada_em,criado_em,` +
        `estoque(veiculo(placa,marca_modelo))&order=criado_em.desc&limit=500${filtro}`, { headers: cab(tok) }),
      emp(),
    ]);
    return res.status(200).json({ notas: lista || [], ambiente: (e && e.nfse_ambiente) || "restrita", certificado: certificado(),
      configurada: !!(e && e.cnpj && e.ibge_municipio && e.servico_ctribnac && e.opcao_simples) });
  }
  /* O rascunho, do POST e do PATCH. O endereço do tomador é conferido aqui (23/11/2026, o Derek: uma nota foi
     recusada pelo endereço do cadastro). Para CPF ele é opcional, mas vai inteiro ou não vai: CEP de 8, rua,
     bairro e o código IBGE do município — a tela tira o código do próprio CEP. Sem o código, a nota caía em
     Joinville com o CEP de outra cidade, e a Receita recusava. */
  const rascunhoDe = (c, e) => {
    const doc = String(c.tomador_doc || "").replace(/\D/g, "");
    const tipo = doc.length === 14 ? "cnpj" : doc.length === 11 ? "cpf" : null;
    if (!tipo) return { erro: "CPF ou CNPJ do tomador inválido." };
    const valor = Math.abs(decimal(c.valor) || 0);
    if (!(valor > 0)) return { erro: "Digite o valor do serviço." };
    if (!texto(c.tomador_nome)) return { erro: "Digite o nome do tomador." };
    const linha = { tomador_tipo: tipo, tomador_doc: doc, tomador_nome: texto(c.tomador_nome),
      tomador_email: texto(c.tomador_email), descricao: texto(c.descricao) || e.servico_descricao || "Intermediação de venda de veículo",
      valor, competencia: competenciaDe(c.competencia) || competenciaDe(hojeAqui()), estoque_id: idOuNulo(c.estoque_id),
      tomador_cep: String(c.tomador_cep || "").replace(/\D/g, "") || null, tomador_logradouro: texto(c.tomador_logradouro),
      tomador_numero: texto(c.tomador_numero), tomador_bairro: texto(c.tomador_bairro),
      tomador_cmun: String(c.tomador_cmun || "").replace(/\D/g, "") || null };
    const algum = linha.tomador_cep || linha.tomador_logradouro || linha.tomador_bairro || linha.tomador_numero;
    if (tipo === "cnpj" || algum) {
      const falta = [];
      if (!(linha.tomador_cep && linha.tomador_cep.length === 8)) falta.push("CEP");
      if (!linha.tomador_logradouro) falta.push("rua");
      if (!linha.tomador_bairro) falta.push("bairro");
      if (!(linha.tomador_cmun && linha.tomador_cmun.length === 7)) falta.push("município (busque pelo CEP)");
      if (falta.length) return { erro: `${tipo === "cnpj" ? "Tomador com CNPJ precisa do endereço completo" : "O endereço vai inteiro ou não vai"} — falta: ${falta.join(", ")}.` };
    }
    return { linha };
  };
  if (req.method === "POST" && !acao) {
    const c = await corpoDe(req) || {};
    const e = await emp();
    if (!e) return res.status(409).json({ erro: "Preencha o cadastro da empresa antes." });
    const { erro, linha } = rascunhoDe(c, e);
    if (erro) return res.status(400).json({ erro });
    linha.ambiente = e.nfse_ambiente || "restrita";
    const r = um(await supa(base("nfse"), { method: "POST", headers: cab(tok, REP), body: JSON.stringify(linha) }));
    if (!r) return recusado(res);
    return res.status(201).json({ ok: true, nota: r });
  }
  // Corrigir o rascunho ou a rejeitada (o endereço, quase sempre). O número da DPS reservado continua o mesmo.
  if (req.method === "PATCH" && !acao) {
    const id = idOuNulo(req.query.id);
    const n = id && um(await supa(`${base("nfse")}?select=situacao&id=eq.${id}`, { headers: cab(tok) }));
    if (!n) return res.status(404).json({ erro: "Nota não encontrada." });
    if (n.situacao !== "rascunho" && n.situacao !== "rejeitada") return res.status(409).json({ erro: "Só se corrige nota em rascunho ou recusada." });
    const e = await emp();
    if (!e) return res.status(409).json({ erro: "Preencha o cadastro da empresa antes." });
    const { erro, linha } = rascunhoDe(await corpoDe(req) || {}, e);
    if (erro) return res.status(400).json({ erro });
    const r = um(await supa(`${base("nfse")}?id=eq.${id}`, { method: "PATCH", headers: cab(tok, REP), body: JSON.stringify(linha) }));
    if (!r) return recusado(res);
    return res.status(200).json({ ok: true, nota: r });
  }
  if (req.method === "POST" && acao === "emitir") {
    const id = idOuNulo(req.query.id);
    const n = id && um(await supa(`${base("nfse")}?select=*&id=eq.${id}`, { headers: cab(tok) }));
    if (!n) return res.status(404).json({ erro: "Nota não encontrada." });
    if (n.situacao === "emitida" || n.situacao === "cancelada") return res.status(409).json({ erro: "Esta nota já foi emitida." });
    // Produção liberada em 09/11/2026, depois de emitir, gerar o PDF e cancelar na produção restrita. A nota
    // nasce no ambiente que o cadastro tinha ao criá-la: rascunho de teste continua de teste.
    const eAgora = await emp();
    if (n.ambiente !== ((eAgora && eAgora.nfse_ambiente) || "restrita")) {
      return res.status(409).json({ erro: `Esta nota foi criada no ambiente de ${n.ambiente === "producao" ? "produção" : "testes"} e o cadastro agora está em ${n.ambiente === "producao" ? "testes" : "produção"}. Apague e crie de novo.` });
    }
    const e = await emp();
    const falta = nfseRegras.faltaNaEmpresa(e);
    if (falta.length) return res.status(409).json({ erro: `Falta no cadastro da empresa: ${falta.join(", ")}.` });
    // O número da DPS é reservado no banco antes de montar: reenviar a mesma nota usa o mesmo número.
    const reserva = um(await supa(`${base("rpc/nfse_reservar_numero")}`, { method: "POST", headers: cab(tok), body: JSON.stringify({ p_nfse: id }) }));
    if (!reserva) return res.status(502).json({ erro: "Não consegui reservar o número da nota." });
    const dps = nfseRegras.montarDps(e, n, reserva.serie, reserva.numero, new Date());
    if (!certificado()) {
      await supa(`${base("nfse")}?id=eq.${id}`, { method: "PATCH", headers: cab(tok), body: JSON.stringify({ dps_xml: dps.xml }) });
      return res.status(412).json({ erro: "O certificado digital ainda não foi instalado no servidor. A declaração foi montada (veja o XML), mas não foi enviada.", dps_xml: dps.xml });
    }
    await supa(`${base("nfse")}?id=eq.${id}`, { method: "PATCH", headers: cab(tok), body: JSON.stringify({ situacao: "enviando" }) });
    let r;
    try {
      const assinado = await nfseRegras.assinar(dps.xml, dps.id, process.env.NFSE_KEY_PEM, process.env.NFSE_CERT_PEM);
      r = await nfseRegras.enviar(assinado, n.ambiente, (await viaPonte(req, tok)) || req.nfse);
      r.assinado = assinado;
    } catch (x) {
      await supa(`${base("nfse")}?id=eq.${id}`, { method: "PATCH", headers: cab(tok), body: JSON.stringify({ situacao: "rejeitada", erros: [{ descricao: x.message }] }) });
      return res.status(502).json({ erro: x.message });
    }
    const mud = r.ok
      ? { situacao: "emitida", chave_acesso: r.chave, numero_nfse: r.numero || null, nfse_xml: r.nfseXml || null, dps_xml: r.assinado, erros: null, emitida_em: new Date().toISOString() }
      : { situacao: "rejeitada", erros: (r.erros || [{ descricao: `A Receita respondeu ${r.status}` }]).concat(r.bruto ? [{ codigo: "resposta", descricao: r.bruto }] : []), dps_xml: r.assinado };
    await supa(`${base("nfse")}?id=eq.${id}`, { method: "PATCH", headers: cab(tok), body: JSON.stringify(mud) });
    return res.status(r.ok ? 200 : 422).json({ ok: r.ok, ...mud, ...(r.ok ? {} : { erro: "A Receita recusou a nota — o motivo está embaixo dela, na lista." }) });
  }
  if (req.method === "DELETE") {
    const id = idOuNulo(req.query.id);
    const n = id && um(await supa(`${base("nfse")}?select=situacao,numero_dps&id=eq.${id}`, { headers: cab(tok) }));
    if (!n) return res.status(404).json({ erro: "Nota não encontrada." });
    if (n.situacao === "emitida") return res.status(409).json({ erro: "Nota emitida não se apaga: cancele." });
    await supa(`${base("nfse")}?id=eq.${id}`, { method: "DELETE", headers: cab(tok) });
    return res.status(200).json({ ok: true });
  }
  res.setHeader("Allow", "GET, POST, PATCH, DELETE");
  return res.status(405).json({ erro: "Use GET, POST, PATCH ou DELETE." });
}

/* INVESTIDORES E SÓCIOS (0158, 16/11/2026). O saldo de cada um não é digitado: é o saldo inicial mais as
 * linhas do financeiro na conta "9.10 Capital" com o investidor — aporte e resgate entram pela conciliação.
 * Os juros do mês (no aniversário, ou no fim do mês para o sócio) saem de `fin_investidores_mes`, a mesma
 * conta que a geração automática (cron) usa: "pago" vira título a pagar em 7.01 Juros; "capitaliza" soma ao
 * saldo e entra no DRE como despesa.
 *   GET  ?competencia=            a lista, com saldo de hoje e os juros do mês
 *   GET  ?id=&acao=extrato        o que entrou e saiu dele, linha a linha
 *   POST / PATCH ?id=             o cadastro
 *   POST ?acao=gerar&competencia= gera os juros devidos */
const CAMPOS_INV = [["nome", texto], ["tipo", (v) => (String(v) === "socio" ? "socio" : "investidor")], ["documento", documento],
  ["telefone", texto], ["pix", texto], ["favorecido_id", idOuNulo],
  ["taxa_mensal", (v) => Math.max(0, Math.min(99, decimal(v) || 0))], ["juros_modo", (v) => (String(v) === "capitaliza" ? "capitaliza" : "pago")],
  ["dia_aniversario", (v) => (v === "" || v == null ? null : Math.min(31, Math.max(1, inteiro(v))))],
  ["conta_id", idOuNulo], ["centro_custo_id", idOuNulo], ["saldo_inicial", (v) => decimal(v) || 0], ["saldo_inicial_em", dataISO],
  ["ativo", bool], ["observacao", texto]];
async function investidor(req, res, tok) {
  const acao = String(req.query.acao || "");
  const comp = competenciaDe(req.query.competencia) || competenciaDe(hojeAqui());
  if (req.method === "GET" && acao === "lista") {
    const lista = await supa(`${base("fin_investidor")}?select=id,nome,tipo,ativo,centro_custo_id&order=nome.asc`, { headers: cab(tok) });
    return res.status(200).json({ lista: lista || [] });
  }
  if (req.method === "GET" && acao === "extrato") {
    const id = idOuNulo(req.query.id);
    if (!id) return res.status(400).json({ erro: "id inválido." });
    const linhas = await supa(`${base("fin_lancamento")}?select=id,data,competencia,descricao,debito,credito,situacao,origem,vencimento,` +
      `fin_categoria(nome,codigo,pede_investidor),fin_conta(nome,tipo)&investidor_id=eq.${id}&situacao=neq.cancelado&order=data.desc,criado_em.desc&limit=1000`,
      { headers: cab(tok) });
    return res.status(200).json({ linhas: linhas || [] });
  }
  if (req.method === "GET") {
    const lista = await supa(`${base("rpc/fin_investidores_mes")}`, { method: "POST", headers: cab(tok), body: JSON.stringify({ p_comp: comp }) });
    return res.status(200).json({ competencia: comp, lista: lista || [] });
  }
  if (req.method === "POST" && acao === "gerar") {
    const n = await supa(`${base("rpc/fin_juros_gerar")}`, { method: "POST", headers: cab(tok), body: JSON.stringify({ p_comp: comp }) });
    return res.status(200).json({ ok: true, criados: Number(n) || 0 });
  }
  if (req.method === "POST" || req.method === "PATCH") {
    const c = await corpoDe(req) || {};
    const linha = {};
    CAMPOS_INV.forEach(([k, conv]) => { if (c[k] !== undefined) linha[k] = conv(c[k]); });
    if (req.method === "POST") {
      if (!linha.nome) return res.status(400).json({ erro: "Escreva o nome." });
      if (!linha.centro_custo_id) {
        const cc = um(await supa(`${base("fin_centro_custo")}?select=id&nome=ilike.*investidor*&limit=1`, { headers: cab(tok) }).catch(() => []));
        if (cc) linha.centro_custo_id = cc.id;
      }
      const r = await supa(base("fin_investidor"), { method: "POST", headers: cab(tok, REP), body: JSON.stringify(linha) });
      if (!um(r)) return recusado(res);
      return res.status(201).json({ ok: true, item: um(r) });
    }
    const id = idOuNulo(req.query.id);
    if (!id) return res.status(400).json({ erro: "id inválido." });
    linha.atualizado_em = new Date().toISOString();
    const r = await supa(`${base("fin_investidor")}?id=eq.${id}`, { method: "PATCH", headers: cab(tok, REP), body: JSON.stringify(linha) });
    if (!um(r)) return recusado(res);
    return res.status(200).json({ ok: true, item: um(r) });
  }
  res.setHeader("Allow", "GET, POST, PATCH");
  return res.status(405).json({ erro: "Use GET, POST ou PATCH." });
}

const RECURSOS = { nfse, cartao, conta, categoria, funcionario, favorecido, lancamento, importar, dre, carros, vale, folha, remuneracao,
                   "contas-fixas": contasFixas, "config-folha": configFolha,
                   "perfil-remuneracao": perfilRemuneracao,
                   fechamento, orcamento, ano: anoGestao, "ano-antigo": ano, rateio, negociacao, titulo, fluxo, log, recibo, pendencias, recebimentos, saldos, balanco, patrimonio, investidor, centro: centroCusto,
                   estoque: estoqueLista };

module.exports = async function handler(req, res) {
  if (!URL_BASE || !ANON) return res.status(500).json({ erro: "SUPABASE_URL ou SUPABASE_ANON_KEY não configurados." });
  const tok = tokenDe(req);
  if (!tok) return res.status(401).json({ erro: "Sessão expirada. Entre de novo." });
  const r = RECURSOS[String(req.query.recurso || "")];
  if (!r) return res.status(404).json({ erro: "Recurso desconhecido." });
  try { return await r(req, res, tok); }
  catch (e) { return res.status(e.status || 502).json({ erro: e.message || "Falhou." }); }
};
module.exports.sincronizarTitulosDoCarro = sincronizarTitulosDoCarro;
