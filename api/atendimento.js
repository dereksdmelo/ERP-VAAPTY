/**
 * /api/atendimento — a lista do CRM e cada linha dela.
 *
 * GET                      as últimas, com filtro
 * GET ?id=                 um atendimento, com o veículo e as propostas
 * POST                     abre um atendimento
 * PATCH ?id=               atualiza
 *
 * Filtros do GET de lista: status, origem, negociador_id,
 * negociador_nome (ou `__sem__`), de, ate, q
 * (q busca em cliente, carro e placa), limite.
 *
 * ?recurso=indicacoes      GET lista · POST cria · PATCH ?id= atualiza
 * ?recurso=vez             a fila da vez: presença, ordem pelo índice AT, "terminei"
 *
 * As indicações moram aqui, e não em api/indicacao.js, porque a Vercel
 * do plano Hobby para em 12 funções e nós estamos nas 12. Um lead de
 * indicação nasce dentro de um atendimento, então é o vizinho menos
 * estranho — mas é acomodação de teto, não arquitetura.
 *
 * Como todo o resto de api/, fala com o banco pelo token do usuário —
 * quem decide o que ele enxerga é a RLS da 0004, não código daqui.
 */

const URL_BASE = (process.env.SUPABASE_URL || "").replace(/\/+$/, "");
const ANON = process.env.SUPABASE_ANON_KEY || "";

const REST = (t) => `${URL_BASE}/rest/v1/${t}`;

const tokenDe = (req) => {
  const h = String((req.headers && req.headers.authorization) || "");
  return /^Bearer\s+\S+/.test(h) ? h : null;
};

const cabecalhos = (tok, extra) => ({ apikey: ANON, Authorization: tok, ...extra });
const json = (tok, extra) => cabecalhos(tok, { "Content-Type": "application/json", ...extra });

const limpar = (s) => String(s == null ? "" : s);

const RX_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const ORIGENS = ["fluxo_loja", "prospeccao", "indicacao", "tv", "google",
                 "facebook", "outdoor", "recuperacao", "faceleads", "outro"];
// Os quinze status reais da planilha (0009) mais os três da primeira
// versão. Esta lista ficou nos cinco antigos por três dias: a tela
// mandava `cliente_na_loja`, daLista() devolvia null, e o banco
// recusava o INSERT — e as pílulas de status novas na lista não
// filtravam nada, porque o filtro também passava por aqui. Manter
// igual à do api/importar.js.
const STATUS = [
  "fechado", "cliente_na_loja", "aguardando", "baixar_expectativa", "vai_voltar",
  "consignado", "vendeu_fora", "perseguir", "em_negociacao", "nao_avaliou",
  "nao_lancado", "falta_proposta", "quitacao_futura", "rescisao", "restricao",
  "aberto", "aguardando_propostas", "perdido",
];

/* ------------------ conversões ------------------ */

const texto = (v) => {
  const s = String(v == null ? "" : v).trim();
  return s === "" ? null : s;
};

// Aceita 51371, 51.371 e 51.371,50 — o mesmo do api/veiculo.js.
const decimal = (v) => {
  let s = String(v == null ? "" : v).trim();
  if (s === "") return null;
  if (s.indexOf(",") >= 0) s = s.replace(/\./g, "").replace(",", ".");
  else if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, "");
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};

// A planilha usa dd/mm/aaaa; o banco quer aaaa-mm-dd.
const data = (v) => {
  const s = String(v == null ? "" : v).trim();
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/.exec(s);
  if (!m) return null;
  const ano = m[3].length === 2 ? `20${m[3]}` : m[3];
  return `${ano}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
};

const daLista = (v, lista) => (lista.indexOf(String(v || "")) >= 0 ? String(v) : null);

// O relógio da casa é America/Sao_Paulo, não UTC — mesmo de api/funil.js.
const hojeAqui = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });

// "4 horas" e "3 dias" na mesma régua: a pré-venda responde em
// minutos, e exigir um dia inteiro para chamar alguém de sumido
// esconde a janela em que ainda dá para recuperar.
const rotuloPrazo = (d) => (d < 1
  ? `${Math.round(d * 24)} hora${Math.round(d * 24) > 1 ? "s" : ""}`
  : `${d} dia${d > 1 ? "s" : ""}`);

// O id do usuário, do miolo do token. Quem valida é o banco.
/* QUEM MANDOU (0112): o login de quem escreveu na caixa de Conversas vai
 * na mensagem. Falha calada — a mensagem já saiu para o cliente, e não
 * saber o autor não é motivo para a tela dizer que não foi. */
async function marcarAutor(tok, msgId) {
  if (!msgId) return;
  try {
    const eu = donoDoToken(tok);
    if (!eu) return;
    const p = (await banco(`${URL_BASE}/rest/v1/perfil?select=nome&id=eq.${eu}&limit=1`, { headers: cabecalhos(tok) }) || [])[0];
    await banco(`${URL_BASE}/rest/v1/wa_mensagem?id=eq.${msgId}`, {
      method: "PATCH", headers: json(tok), body: JSON.stringify({ enviado_por: eu, enviado_por_nome: (p && p.nome) || null }),
    });
  } catch (e) {}
}

function donoDoToken(tok) {
  try {
    const meio = String(tok).replace(/^Bearer\s+/, "").split(".")[1];
    if (!meio) return null;
    const base = meio.replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(Buffer.from(base, "base64").toString("utf8")).sub || null;
  } catch (e) { return null; }
}

/**
 * De qual campo veio cada coluna. Como no api/veiculo.js: coluna que
 * a tela não mandou não é apagada no update. Coluna nova exige entrada
 * aqui, senão nunca é gravada.
 */
const FONTE = {
  data: "data", negociador_id: "negociador_id", negociador_nome: "negociador_nome",
  prospec: "prospec", cliente_nome: "cliente_nome", cliente_telefone: "cliente_telefone",
  cliente_cpf: "cliente_cpf", cliente_rg: "cliente_rg", cliente_endereco: "cliente_endereco",
  origem: "origem", status: "status", carro_descricao: "carro_descricao",
  pretensao: "pretensao", valor_fechado: "valor_fechado",
  forma_fechamento: "forma_fechamento", proximo_contato: "proximo_contato",
  observacoes: "observacoes", chegada_em: "chegada_em", como_conheceu: "como_conheceu",
};

/* CONSIGNADO SÓ COM O TERMO (0159, 16/11/2026, o Derek: "pra colocar status consignado tem que ter esse
 * termo"). O termo impresso na Negociação grava `consignado_em`; sem ele, o status é recusado aqui — a tela
 * esconder é conveniência. */
async function semTermoDeConsignacao(tok, id) {
  const a = ((await banco(`${REST("atendimento")}?select=consignado_em,status&id=eq.${id}`, { headers: cabecalhos(tok) }).catch(() => [])) || [])[0];
  return !(a && (a.consignado_em || a.status === "consignado"));
}
const ERRO_SEM_TERMO = "Para Consignado, imprima antes o Termo de consignação, na Negociação.";

function paraColunas(c) {
  return {
    data: data(c.data),
    negociador_id: RX_UUID.test(String(c.negociador_id || "")) ? c.negociador_id : null,
    negociador_nome: texto(c.negociador_nome),
    prospec: texto(c.prospec),
    cliente_nome: texto(c.cliente_nome),
    cliente_telefone: texto(c.cliente_telefone),
    cliente_cpf: texto(c.cliente_cpf),
    cliente_rg: texto(c.cliente_rg),
    cliente_endereco: texto(c.cliente_endereco),
    cliente_email: texto(c.cliente_email),
    cliente_cidade: texto(c.cliente_cidade),
    cliente_uf: texto(c.cliente_uf),
    cliente_cep: texto(c.cliente_cep),
    cliente_bairro: texto(c.cliente_bairro),
    // O comprador é o lojista que leva o carro (0014): a outra parte do
    // contrato final, e não o cliente que vende.
    comprador_nome: texto(c.comprador_nome),
    comprador_cpf: texto(c.comprador_cpf),
    comprador_nacionalidade: texto(c.comprador_nacionalidade),
    comprador_estado_civil: texto(c.comprador_estado_civil),
    comprador_profissao: texto(c.comprador_profissao),
    comprador_endereco: texto(c.comprador_endereco),
    comprador_email: texto(c.comprador_email),
    comprador_telefone: texto(c.comprador_telefone),
    origem: daLista(c.origem, ORIGENS),
    status: daLista(c.status, STATUS),
    carro_descricao: texto(c.carro_descricao),
    // Como o cliente de fluxo conheceu a loja (0098): a origem continua
    // `fluxo_loja`; isto é o porquê de ele ter entrado.
    como_conheceu: texto(c.como_conheceu),
    pretensao: decimal(c.pretensao),
    valor_fechado: decimal(c.valor_fechado),
    forma_fechamento: texto(c.forma_fechamento),
    proximo_contato: data(c.proximo_contato),
    // O "volta em" (0036) nunca entrava aqui, e o servidor o descartava
    // calado: a tela dizia "volta 09/11" e a coluna seguia vazia (achado em
    // 08/11/2026, com a recuperação agendada do Picasso).
    volta_em: data(c.volta_em),
    observacoes: texto(c.observacoes),
    // A hora em que o cliente chegou (0074), com o fuso: "…T14:30:00-03:00".
    chegada_em: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?([+-]\d{2}:\d{2}|Z)$/.test(String(c.chegada_em || "")) ? c.chegada_em : null,
  };
}

const somenteEnviadas = (linha, corpo) => {
  const r = {};
  Object.keys(linha).forEach((col) => {
    // Sem entrada no FONTE, o campo da tela tem o nome da coluna. Antes
    // isso descartava calado e-mail, cidade, UF, bairro, CEP e o comprador
    // inteiro: o "Salvar dados do cliente" respondia ok e não gravava
    // (achado em 03/11/2026).
    if (corpo[FONTE[col] || col] !== undefined) r[col] = linha[col];
  });
  return r;
};

/* ------------------ banco ------------------ */

async function banco(url, opcoes) {
  let r;
  try {
    r = await fetch(url, opcoes);
  } catch (e) {
    const erro = new Error("Não consegui falar com o banco.");
    erro.status = 502;
    throw erro;
  }
  const corpo = await r.text();
  let dado = null;
  try { dado = corpo ? JSON.parse(corpo) : null; } catch (e) {}
  if (!r.ok) {
    const msg = (dado && (dado.message || dado.hint || dado.details)) || "O banco recusou a operação.";
    const erro = new Error(limpar(msg));
    erro.status = r.status === 401 ? 401 : r.status === 403 ? 403 : 502;
    throw erro;
  }
  return dado;
}

async function lerCorpo(req) {
  let c = req.body;
  if (c && typeof Buffer !== "undefined" && Buffer.isBuffer(c)) c = c.toString("utf8");
  if (typeof c === "string") { try { c = JSON.parse(c); } catch (e) { c = null; } }
  return c && typeof c === "object" ? c : null;
}

/* ------------------ handler ------------------ */

// O veículo e as propostas vêm junto na mesma consulta: uma ida ao
// banco em vez de três, e a lista já mostra placa e melhor proposta.
// Os valores do check list viajam junto porque o estoque (0019) monta
// o custo previsto a partir deles — sem isso seria uma consulta por
// carro só para descobrir quanto foi combinado na mesa.
// `checklist(adm_conferido_em)` entra só para a tela do administrativo
// saber, na lista, o que já foi conferido — sem isso seria uma consulta
// por linha. Vem como objeto porque a 0008 tem unique em
// atendimento_id; a tela aceita os dois formatos por segurança.
const EMBUTIDO = "*,veiculo(id,placa,marca_modelo,ano_fabricacao,ano_modelo,km_atual,fipe_valor,valor_por,status),proposta(id,lojista,valor,apresentada),checklist(adm_conferido_em,valor_debitos,valor_quitacao,valor_cautelar,comissao_vaapty,valor_cliente),lead(id,agendado_por_nome),negociacao_viva(placa:ficha->>placa,modelo:ficha->>modelo,ano:ficha->>ano,km:ficha->>km,fipe:ficha->>fipe,pretensao:ficha->>pretensao)";
// O que o negociador já digitou e a ficha ainda não gravou (03/11/2026): a
// lista mostrava "—" no FIPE e na pretensão do Tiago enquanto a ficha não
// estava completa. Se o banco recusar esta leitura, cai na de antes.
const EMBUTIDO_BASE = "*,veiculo(id,placa,marca_modelo,ano_fabricacao,ano_modelo,km_atual,fipe_valor,valor_por,status),proposta(id,lojista,valor,apresentada),checklist(adm_conferido_em,valor_debitos,valor_quitacao,valor_cautelar,comissao_vaapty,valor_cliente),lead(id,agendado_por_nome)";

const STATUS_INDICACAO = ["novo", "em_contato", "agendado", "virou_atendimento", "sem_interesse"];

/**
 * A leitura da conversa por IA.
 *
 * O que a busca por expressão não faz: entender ironia, negação e
 * contexto. "Não tenho outra proposta" acende o mesmo sinal que "tenho
 * outra proposta" numa busca de termo — aqui não.
 *
 * A chave é `ANTHROPIC_API_KEY`, e ela **só existe no ambiente**: não
 * está no repositório, não vai ao navegador, não aparece em log. Sem
 * ela, o endpoint diz isso em vez de falhar em silêncio — descobrir
 * que a variável não subiu no meio de uma negociação seria pior.
 *
 * Só o texto da conversa é enviado. Nome, telefone e CPF do cliente
 * não vão junto: a transcrição já é dado sensível, e mandar o cadastro
 * junto seria ampliar o vazamento sem ganhar nada na leitura.
 */
const IA_CHAVE = process.env.ANTHROPIC_API_KEY || "";
// Haiku é o mais barato da família e sobra para esta tarefa: ler
// meia página de transcrição e dizer qual manobra é. Trocar o modelo
// não precisa de deploy — basta a variável IA_MODELO no ambiente.
const IA_MODELO = process.env.IA_MODELO || "claude-haiku-4-5-20251001";
// Só o fim da conversa importa, e cada caractere a mais é dinheiro.
// 2.500 caracteres são uns cinco minutos de fala.
const IA_JANELA = Math.max(500, Math.min(20000, Number(process.env.IA_JANELA) || 2500));

const INSTRUCAO_TATICA = [
  "Você ajuda um negociador da Vaapty, que COMPRA carros de pessoas físicas para revender a lojistas.",
  "Você recebe a transcrição imperfeita de uma conversa ao vivo, feita por reconhecimento de voz do navegador:",
  "há palavras trocadas, pontuação faltando e trechos sem sentido. Leia com essa margem.",
  "",
  "Diga qual manobra o CLIENTE está usando agora, se alguma, e o que o negociador deve fazer.",
  "Use estes nomes quando couber: ancoragem alta, proposta concorrente, autoridade limitada, ultimato,",
  "silêncio, valor sentimental, vitimização, recuo tático, concessão fatiada, desqualificação da oferta,",
  "informação retida, balão de ensaio. Se nada se encaixar, descreva em poucas palavras.",
  "",
  "Responda SÓ com um objeto JSON, sem cercas de código, com estas chaves:",
  '  "tatica"  nome curto da manobra, ou "" se não houver nenhuma clara',
  '  "leitura" uma frase sobre o que está acontecendo na mesa',
  '  "faca"    uma frase com a ação concreta do negociador agora',
  '  "frase"   uma frase pronta para ele falar em voz alta, em português do Brasil, respeitosa e direta',
  "",
  "Se a transcrição for curta ou confusa demais para uma leitura honesta, devolva tatica vazia e diga isso em leitura.",
].join("\n");

async function tatica(req, res, tok) {
  if (req.method !== "POST") { res.setHeader("Allow", "POST"); return res.status(405).json({ erro: "Use POST." }); }
  if (!IA_CHAVE) {
    return res.status(501).json({
      erro: "A leitura por IA não está ligada. Falta a variável ANTHROPIC_API_KEY nas configurações da Vercel — as táticas por expressão continuam funcionando.",
    });
  }
  // A leitura por IA custa por chamada: confere no banco que o token é de um usuário ativo
  // (`tokenDe` só olha o formato do cabeçalho — varredura de 08/11/2026).
  try {
    const eu = await banco(`${URL_BASE}/rest/v1/perfil?select=id&ativo=eq.true&limit=1`, { headers: cabecalhos(tok) });
    if (!Array.isArray(eu) || !eu.length) return res.status(401).json({ erro: "Sessão expirada. Entre de novo." });
  } catch (e) { return res.status(401).json({ erro: "Sessão expirada. Entre de novo." }); }
  const c = await lerCorpo(req);
  const texto = String((c && c.texto) || "").trim();
  if (texto.length < 40) return res.status(400).json({ erro: "Conversa curta demais para ler." });

  let r;
  try {
    r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": IA_CHAVE, "anthropic-version": "2023-06-01", "Content-Type": "application/json" },
      body: JSON.stringify({
        model: IA_MODELO,
        max_tokens: 300,
        system: INSTRUCAO_TATICA,
        messages: [{ role: "user", content: texto.slice(-IA_JANELA) }],
      }),
    });
  } catch (e) {
    return res.status(502).json({ erro: "Não consegui falar com a IA." });
  }
  const corpo = await r.text();
  if (!r.ok) {
    // A mensagem da API pode conter a chave em eco; nada dela volta ao
    // cliente por isso.
    return res.status(502).json({ erro: r.status === 401 ? "A chave da IA foi recusada." : "A IA não respondeu." });
  }
  let saida = "";
  try {
    const d = JSON.parse(corpo);
    saida = ((d.content || []).filter((x) => x.type === "text")[0] || {}).text || "";
  } catch (e) {}
  // O modelo às vezes embrulha o JSON em cerca de código, mesmo pedindo
  // que não. Pegar do primeiro { ao último } é mais barato que insistir.
  const i = saida.indexOf("{"), j = saida.lastIndexOf("}");
  let obj = null;
  if (i >= 0 && j > i) { try { obj = JSON.parse(saida.slice(i, j + 1)); } catch (e) {} }
  if (!obj) return res.status(502).json({ erro: "A IA respondeu fora do formato. Tente de novo." });

  // O consumo volta junto: quem paga por chamada precisa ver o que
  // cada clique custou, não descobrir na fatura.
  let uso = null;
  try { const d = JSON.parse(corpo); uso = d.usage || null; } catch (e) {}
  return res.status(200).json({
    tatica: texto0(obj.tatica), leitura: texto0(obj.leitura),
    faca: texto0(obj.faca), frase: texto0(obj.frase),
    modelo: IA_MODELO, uso,
  });
}
const texto0 = (v) => String(v == null ? "" : v).trim().slice(0, 600);

/**
 * ===== o treino da Flávia (0069) =====
 *
 * A Flávia ainda não manda nada a ninguém — a ponte só escuta (decisão
 * 48). O que ela faz desde já é o REPLAY: num ponto de uma conversa
 * real da Ana ou da Camila, ela redige o que responderia, e o gerente
 * compara com o que foi respondido de verdade. O roteiro mora em
 * `ia/flavia.js`, que é a base `ia/base-atendimento-lead.md` virada
 * instrução.
 *
 *   GET                       as conversas das IAs, as que levaram o
 *                             cliente à loja primeiro
 *   GET   ?conversa_id=       os pontos daquela conversa, com o que a
 *                             IA respondeu e o rascunho da Flávia
 *   POST  {conversa_id, mensagem_id}   redige o ponto (refazer apaga a
 *                             avaliação, que julgou o texto anterior)
 *   PATCH {id, nota, correcao}         a avaliação do gerente
 *
 * **A correção é o que ensina**: as mais recentes voltam à Flávia como
 * exemplo a cada rascunho novo. É aprendizado por exemplo no prompt, e
 * não fine-tuning — com dezessete conversas que deram certo, não há
 * volume para treinar modelo, e o exemplo muda o comportamento no
 * clique seguinte, sem deploy.
 *
 * **Só o gerente.** A RLS da 0069 já recusa os outros; a conferência
 * aqui é para a lista de conversas, que a equipe enxerga, não virar a
 * porta de uma tela que ela não deveria abrir.
 */
const FLAVIA = require("../ia/flavia.js");
// O modelo da Flávia pode ser outro que o das táticas: redigir para o
// cliente pede mais cuidado que dizer o nome de uma manobra. Sem a
// variável, vale o mesmo Haiku.
const IA_MODELO_FLAVIA = process.env.IA_MODELO_FLAVIA || IA_MODELO;
// Quantas notas do gerente voltam à Flávia. Eram oito "respostas
// aprovadas"; viraram notas de orientação (23/10/2026), e regra que sai
// da lista deixa de valer — vinte cabem com folga, curtas como são.
const FLAVIA_EXEMPLOS = 20;

// Os mesmos oito dígitos do `chaveFone()` do funil (decisão 49): DDD +
// os oito últimos, porque o nono aparece num lado e falta no outro.
const chaveFone = (t) => {
  let d = String(t || "").replace(/\D/g, "");
  if (d.length > 11 && d.startsWith("55")) d = d.slice(2);
  return d.length >= 10 ? d.slice(0, 2) + d.slice(-8) : null;
};

/* O ATENDIMENTO ABERTO À MÃO FECHA O LEAD QUE ESTAVA AGENDADO (21/10/2026).
 *
 * O "chegou" da pré-venda é um caminho; o outro é o negociador abrir o
 * atendimento direto, com o cliente na frente. Pelo segundo, o lead
 * ficava "agendado" para sempre — e a visita que a pré-venda marcou não
 * contava no funil dela. Entre 09/10 e 21/10 nenhum "chegou" foi
 * marcado, e cinco clientes agendados vieram e foram atendidos assim.
 *
 * O casamento é pelo telefone, com a chave do funil (DDD + os oito
 * últimos), e só com lead que tinha hora marcada: agendado, confirmado
 * ou não veio. Novo e em contato ficam de fora — não houve visita
 * combinada, e dar à pré-venda um "compareceu" que ela não marcou nem
 * agendou inflaria a nota dela (decisão 49). Lead que já tem
 * atendimento não é tocado. Havendo dois, vale o de hora mais recente.
 *
 * Falha em silêncio: o atendimento é o que a pessoa veio fazer, e um
 * erro aqui não pode aparecer como se ele não tivesse sido salvo. */
/* O AVISO NO GRUPO DE ATENDIMENTO (22/10/2026, decisão 63).
 *
 * A loja avisa no grupo do WhatsApp quando um cliente chega, e o Derek
 * mandou o formato que a equipe já usa à mão:
 *
 *     NOME: DJONATHAN
 *     VEÍCULO: KWID
 *     DATA: 22/10
 *     TIAGO ATENDEU
 *
 * Sai pelo número escolhido em Números do WhatsApp (`config_loja`,
 * 0074), pela ponte. Sem número ou sem grupo configurado, não sai nada.
 *
 * NUNCA DERRUBA O "CHEGOU". O atendimento já foi criado quando isto
 * roda; a ponte fora do ar ou o número desconectado viram um aviso na
 * tela ("o grupo não foi avisado"), para alguém mandar à mão. */
function textoDaChegada(at) {
  const caixa = (v) => String(v || "").trim().toLocaleUpperCase("pt-BR");
  const [, mes, dia] = /^\d{4}-(\d{2})-(\d{2})/.exec(String(at.data || "")) || [];
  return [
    `NOME: ${caixa(at.cliente_nome) || "SEM NOME"}`,
    `VEÍCULO: ${caixa(at.carro_descricao) || "NÃO INFORMADO"}`,
    `DATA: ${dia ? `${dia}/${mes}` : ""}`,
    at.negociador_nome ? `${caixa(at.negociador_nome)} ATENDEU` : "QUEM ATENDE: A DEFINIR",
  ].join("\n");
}
async function avisoDeChegada(req, tok, at) {
  try {
    const cfg = ((await banco(`${REST("config_loja")}?limit=1&select=aviso_canal,aviso_grupo`, { headers: cabecalhos(tok) })) || [])[0];
    if (!cfg || !cfg.aviso_canal || !cfg.aviso_grupo) return { configurado: false };
    const segredo = process.env.PONTE_SEGREDO || "";
    const base = process.env.PONTE_URL || "";
    if (!segredo || (!req.ponte && !base)) return { configurado: true, enviado: false, erro: "a ponte do WhatsApp não está configurada" };
    const alvo = `${base || "https://ponte"}/enviar?canal=${encodeURIComponent(cfg.aviso_canal)}`;
    const pedido = {
      method: "POST", headers: { "x-ponte-segredo": segredo, "Content-Type": "application/json" },
      body: JSON.stringify({ para: cfg.aviso_grupo, conteudo: { type: "text", text: { body: textoDaChegada(at) } } }),
    };
    const r = req.ponte ? await req.ponte.fetch(alvo, pedido) : await fetch(alvo, pedido);
    const d = await r.json().catch(() => ({}));
    return d && d.ok ? { configurado: true, enviado: true } : { configurado: true, enviado: false, erro: limpar((d && d.erro) || `a ponte respondeu ${r.status}`) };
  } catch (e) {
    return { configurado: true, enviado: false, erro: "a ponte não respondeu" };
  }
}

async function leadQueVeio(tok, at) {
  try {
    const k = chaveFone(at && at.cliente_telefone);
    if (!k || !at.id) return null;
    const padrao = "*" + k.slice(-8).split("").join("*") + "*";
    const ls = await banco(`${REST("lead")}?select=id,telefone,status,agendado_para,criado_em` +
      `&status=in.(agendado,confirmado,nao_compareceu)&atendimento_id=is.null&excluido_em=is.null` +
      `&telefone=like.${encodeURIComponent(padrao)}&limit=20`, { headers: cabecalhos(tok) }) || [];
    const certos = ls.filter((l) => chaveFone(l.telefone) === k)
      .sort((a, b) => String(b.agendado_para || b.criado_em).localeCompare(String(a.agendado_para || a.criado_em)));
    if (!certos.length) return null;
    const r = await banco(`${REST("lead")}?id=eq.${certos[0].id}&atendimento_id=is.null`, {
      method: "PATCH", headers: json(tok, { Prefer: "return=representation" }),
      body: JSON.stringify({ status: "compareceu", atendimento_id: at.id }),
    });
    const ligado = (Array.isArray(r) ? r[0] : r) || null;
    // Aberto como fluxo, mas era agendado (12/11/2026): a origem passa a ser a do lead.
    if (ligado && (at.origem === "fluxo_loja" || !at.origem)) {
      const l = (await banco(`${REST("lead")}?select=origem,agendado_por_nome,prospector_nome&id=eq.${ligado.id}`, { headers: cabecalhos(tok) }) || [])[0] || {};
      const mud = { origem: l.origem && l.origem !== "fluxo_loja" ? l.origem : "outro", como_conheceu: null };
      if (l.agendado_por_nome || l.prospector_nome) mud.prospec = caixaAlta(l.agendado_por_nome || l.prospector_nome);
      await banco(`${REST("atendimento")}?id=eq.${at.id}`, { method: "PATCH", headers: json(tok), body: JSON.stringify(mud) }).catch(() => {});
    }
    return (ligado || {}).id || null;
  } catch (e) { return null; }
}

async function flavia(req, res, tok) {
  const eu = donoDoToken(tok);
  const p = await banco(`${REST("perfil")}?id=eq.${encodeURIComponent(eu || "")}&select=papel`, { headers: cabecalhos(tok) });
  if (!(Array.isArray(p) && p[0] && p[0].papel === "gerente")) {
    return res.status(403).json({ erro: "O treino da Flávia é do gerente." });
  }

  if (req.method === "GET" && !req.query.conversa_id) {
    const canais = await banco(`${REST("wa_canal")}?atendente=eq.ia&select=id,nome,slug`, { headers: cabecalhos(tok) }) || [];
    if (!canais.length) return res.status(200).json({ conversas: [] });
    const ids = canais.map((c) => c.id).join(",");
    const [conv, leads, ats, treinos] = await Promise.all([
      banco(`${REST("wa_conversa")}?canal_id=in.(${ids})&select=id,canal_id,nome,telefone,lead_id,primeira_em,ultima_em&order=ultima_em.desc&limit=2000`, { headers: cabecalhos(tok) }),
      banco(`${REST("lead")}?select=id,telefone,status,atendimento_id&excluido_em=is.null&limit=5000`, { headers: cabecalhos(tok) }),
      banco(`${REST("atendimento")}?select=cliente_telefone,criado_em&order=criado_em.desc&limit=3000`, { headers: cabecalhos(tok) }),
      banco(`${REST("ia_treino")}?select=conversa_id,nota&limit=10000`, { headers: cabecalhos(tok) }),
    ]);
    const canalDe = Object.fromEntries(canais.map((c) => [c.id, c.nome]));
    const leadId = {}, leadFone = {};
    (leads || []).forEach((l) => { leadId[l.id] = l; const k = chaveFone(l.telefone); if (k) leadFone[k] = l; });
    const atFone = {};
    (ats || []).forEach((a) => { const k = chaveFone(a.cliente_telefone); if (k && !atFone[k]) atFone[k] = a.criado_em; });
    const tr = {};
    (treinos || []).forEach((t) => { const x = (tr[t.conversa_id] = tr[t.conversa_id] || { feitos: 0, avaliados: 0 }); x.feitos++; if (t.nota) x.avaliados++; });
    // O mesmo critério da base: na loja é lead que compareceu ou virou
    // atendimento, ou atendimento aberto com o mesmo telefone depois da
    // primeira mensagem.
    const ORDEM = { na_loja: 0, agendou: 1, conversou: 2 };
    const lista = (conv || []).map((c) => {
      const k = chaveFone(c.telefone);
      const l = leadId[c.lead_id] || (k && leadFone[k]) || null;
      const naLoja = (l && (l.status === "compareceu" || l.atendimento_id)) || (k && atFone[k] && atFone[k] >= String(c.primeira_em).slice(0, 10));
      const resultado = naLoja ? "na_loja" : l && ["agendado", "confirmado", "nao_compareceu"].includes(l.status) ? "agendou" : "conversou";
      return { id: c.id, nome: c.nome || null, canal: canalDe[c.canal_id] || "", ultima_em: c.ultima_em, resultado, ...(tr[c.id] || { feitos: 0, avaliados: 0 }) };
    }).sort((a, b) => ORDEM[a.resultado] - ORDEM[b.resultado] || String(b.ultima_em).localeCompare(String(a.ultima_em)));
    const corr = await banco(`${REST("ia_treino")}?correcao=not.is.null&select=id`, { headers: cabecalhos(tok) });
    return res.status(200).json({ conversas: lista, correcoes: (corr || []).length });
  }

  const cid = String((req.query && req.query.conversa_id) || "");

  if (req.method === "GET") {
    if (!RX_UUID.test(cid)) return res.status(400).json({ erro: "conversa_id inválido." });
    const [msgs, treinos] = await Promise.all([
      banco(`${REST("wa_mensagem")}?conversa_id=eq.${cid}&select=id,eco,tipo,texto,anexo,leitura,quando&order=quando.asc&limit=1000`, { headers: cabecalhos(tok) }),
      banco(`${REST("ia_treino")}?conversa_id=eq.${cid}&select=*`, { headers: cabecalhos(tok) }),
    ]);
    const por = Object.fromEntries((treinos || []).map((t) => [t.mensagem_id, t]));
    // Abrir a conversa já lê as mídias que faltam (as mais recentes,
    // quatro por vez): ver "o arquivo ainda não foi lido" ao lado de um
    // rascunho que fala do áudio confundia quem está treinando.
    try { await lerMidias(req, tok, eu, msgs || []); } catch (e) {}
    const pontos = FLAVIA.pontosDe(msgs || []).map((p) => ({ ...p, treino: por[p.mensagem_id] || null }));
    return res.status(200).json({ pontos });
  }

  if (req.method === "POST") {
    if (!IA_CHAVE) return res.status(501).json({ erro: "A IA não está ligada: falta a variável ANTHROPIC_API_KEY." });
    const c = await lerCorpo(req) || {};
    const conversa = String(c.conversa_id || ""), mid = String(c.mensagem_id || "");
    if (!RX_UUID.test(conversa) || !RX_UUID.test(mid)) return res.status(400).json({ erro: "conversa_id e mensagem_id são obrigatórios." });

    const msgs = await banco(`${REST("wa_mensagem")}?conversa_id=eq.${conversa}&select=id,eco,tipo,texto,anexo,leitura,quando&order=quando.asc&limit=1000`, { headers: cabecalhos(tok) }) || [];
    let ponto = FLAVIA.pontosDe(msgs).find((p) => p.mensagem_id === mid);
    if (!ponto) return res.status(404).json({ erro: "Esse ponto não existe nesta conversa." });
    // A conversa ATÉ o ponto: a Flávia não pode ver a resposta que ela
    // está tentando escrever, nem o que o cliente disse depois.
    const ate = msgs.filter((m) => m.quando <= ponto.quando);
    // As mídias do cliente até aqui que ainda não foram lidas são lidas
    // agora, e o ponto é remontado: o "cliente escreveu" do treino
    // passa a dizer o que estava na foto ou no áudio.
    const lidas = await lerMidias(req, tok, eu, ate);
    if (lidas) ponto = FLAVIA.pontosDe(msgs).find((p) => p.mensagem_id === mid) || ponto;
    const agora = FLAVIA.paredeDe(ponto.quando);

    const [cfgL, ocup, ex] = await Promise.all([
      banco(`${REST("config_loja")}?limit=1&select=*`, { headers: cabecalhos(tok) }).catch(() => []),
      // Os agendados de HOJE. Num replay de duas semanas atrás isso é
      // aproximado — a agenda daquele dia já mudou —, e só pesa no
      // horário que já tinha gente demais.
      banco(`${REST("lead")}?status=in.(agendado,confirmado)&agendado_para=gte.${agora.slice(0, 10)}&select=agendado_para&limit=2000`, { headers: cabecalhos(tok) }).catch(() => []),
      banco(`${REST("ia_treino")}?correcao=not.is.null&mensagem_id=neq.${mid}&select=cliente,correcao&order=avaliado_em.desc&limit=${FLAVIA_EXEMPLOS}`, { headers: cabecalhos(tok) }).catch(() => []),
    ]);
    const linha = (Array.isArray(cfgL) && cfgL[0]) || {};
    const cfg = { ...FLAVIA.CONFIG_PADRAO };
    Object.keys(cfg).forEach((k) => { if (linha[k] !== undefined) cfg[k] = typeof linha[k] === "string" ? linha[k].slice(0, 5) : linha[k]; });
    if (linha.ia_nome) cfg.ia_nome = linha.ia_nome;
      if (Array.isArray(linha.bloqueios)) cfg.bloqueios = linha.bloqueios; if (Array.isArray(linha.horarios_especiais)) cfg.horarios_especiais = linha.horarios_especiais;
    const livres = FLAVIA.horariosLivres(cfg, agora, (ocup || []).map((o) => o.agendado_para));
    const sistema = FLAVIA.instrucao(cfg, agora, livres, ex || []);

    let r;
    try {
      r = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "x-api-key": IA_CHAVE, "anthropic-version": "2023-06-01", "Content-Type": "application/json" },
        body: JSON.stringify({
          model: IA_MODELO_FLAVIA, max_tokens: 700, system: sistema,
          messages: [{ role: "user", content: FLAVIA.conversaEmTexto(ate) }],
        }),
      });
    } catch (e) { return res.status(502).json({ erro: "Não consegui falar com a IA." }); }
    const corpo = await r.text();
    if (!r.ok) return res.status(502).json({ erro: r.status === 401 ? "A chave da IA foi recusada." : "A IA não respondeu." });
    let saidaTxt = "", uso = null;
    try { const d = JSON.parse(corpo); saidaTxt = ((d.content || []).find((x) => x.type === "text") || {}).text || ""; uso = d.usage || null; } catch (e) {}
    const proposta = FLAVIA.lerSaida(saidaTxt, livres);
    // O começo do que veio volta junto: sem ele, "fora do formato" não
    // diz se faltou fechar o JSON, se veio cortado ou se veio outra
    // coisa. A tela é do gerente e o texto é o que a IA escreveu.
    if (!proposta) return res.status(502).json({ erro: "A Flávia respondeu fora do formato. Tente de novo.", bruto: saidaTxt.slice(0, 600), parou: (() => { try { return JSON.parse(corpo).stop_reason; } catch (e) { return null; } })() });

    // Refazer zera a avaliação: a nota julgou o texto anterior.
    const salvo = await banco(`${REST("ia_treino")}?on_conflict=mensagem_id`, {
      method: "POST",
      headers: json(tok, { Prefer: "resolution=merge-duplicates,return=representation" }),
      body: JSON.stringify({
        conversa_id: conversa, mensagem_id: mid, cliente: ponto.cliente, original: ponto.original || null,
        proposta, modelo: IA_MODELO_FLAVIA, uso, nota: null, correcao: null,
        avaliado_por: null, avaliado_em: null, criado_por: eu, criado_em: new Date().toISOString(),
      }),
    });
    return res.status(200).json({ treino: (Array.isArray(salvo) ? salvo[0] : salvo) || null });
  }

  if (req.method === "PATCH") {
    const c = await lerCorpo(req) || {};
    const id = String(c.id || "");
    if (!RX_UUID.test(id)) return res.status(400).json({ erro: "id inválido." });
    const nota = c.nota == null || c.nota === "" ? null : String(c.nota);
    if (nota && !["flavia", "original", "empate", "ruim"].includes(nota)) return res.status(400).json({ erro: "Nota desconhecida." });
    const correcao = String(c.correcao || "").trim().slice(0, 2000) || null;
    const salvo = await banco(`${REST("ia_treino")}?id=eq.${id}`, {
      method: "PATCH",
      headers: json(tok, { Prefer: "return=representation" }),
      body: JSON.stringify({ nota, correcao, avaliado_por: nota || correcao ? eu : null, avaliado_em: nota || correcao ? new Date().toISOString() : null }),
    });
    const t = (Array.isArray(salvo) ? salvo[0] : salvo) || null;
    if (!t) return res.status(403).json({ erro: "O banco não deixou gravar a avaliação." });
    return res.status(200).json({ treino: t });
  }

  res.setHeader("Allow", "GET, POST, PATCH");
  return res.status(405).json({ erro: "Use GET, POST ou PATCH." });
}

/* ===== a leitura das mídias (0073) =====
 * Ela mesma mora em ia/midia.js, compartilhada com a Flávia ao vivo.
 * Aqui só se baixa pelo token do gerente e se grava o resultado. */
const MIDIA = require("../ia/midia.js");

async function lerMidias(req, tok, eu, msgs) {
  const falta = MIDIA.faltaLer(msgs);
  if (!falta.length) return 0;
  const arquivos = await require("./foto.js").midiaParaIA(tok, falta.map((m) => m.id));
  const porId = Object.fromEntries(arquivos.map((a) => [a.id, a]));
  let feitas = 0;
  for (const m of falta) {
    const r = await MIDIA.lerArquivo(m, porId[m.id] || { erro: "sem arquivo guardado" },
      { ai: req.ai, chave: IA_CHAVE, modelo: IA_MODELO_FLAVIA });
    m.leitura = r.leitura;
    if (r.definitiva) {
      try {
        await banco(`${REST("wa_mensagem")}?id=eq.${m.id}`, {
          method: "PATCH", headers: json(tok, { Prefer: "return=minimal" }),
          body: JSON.stringify({ leitura: r.leitura, leitura_em: new Date().toISOString(), leitura_modelo: r.modelo }),
        });
      } catch (e) {}
    }
    feitas++;
  }
  return feitas;
}

/**
 * ===== o resumo da conversa =====
 *
 * O gestor não lê transcrição. Meia hora de fala vira duas mil
 * palavras em texto corrido, com o que o reconhecimento de voz errou
 * no meio — e o painel existe para ele ajudar a tempo, não para
 * arquivar. O que ele precisa saber cabe em três parágrafos: o que o
 * cliente quer e por quê, como a negociação andou, e se o negociador
 * seguiu o processo da casa.
 *
 * **A janela aqui é a conversa inteira, não o fim dela.** A tática
 * (decisão 31) lê os últimos 2.500 caracteres porque a manobra
 * acontece agora; o resumo precisa do começo, que é onde o cliente
 * conta o motivo da venda. Por isso `IA_JANELA_RESUMO`, separada — e
 * quando o texto passa do teto o corte é no MEIO: as pontas são a
 * pesquisa e o fechamento, e é o miolo que se repete.
 *
 * **Uma chamada por pedido, e o resultado fica guardado** (0038).
 * Sem o cache, abrir a ficha três vezes custaria três chamadas para
 * ler o mesmo texto.
 *
 * Só a transcrição e os números do negócio são enviados. Nome,
 * telefone e CPF do cliente não vão junto, pela mesma razão da
 * decisão 31 — e aqui pesa mais, porque o texto enviado é maior.
 */
const IA_JANELA_RESUMO = Math.max(1000, Math.min(60000, Number(process.env.IA_JANELA_RESUMO) || 14000));

const INSTRUCAO_RESUMO = [
  "Você escreve para o GERENTE de uma loja da Vaapty, que COMPRA carros de pessoas físicas para revender a lojistas.",
  "Ele vai revisar o atendimento e dar um retorno ao negociador. Ele não vai ler a transcrição — você é o resumo dela.",
  "",
  "A transcrição é imperfeita: foi feita pelo reconhecimento de voz do navegador, com palavras trocadas,",
  "sem pontuação e com trechos sem sentido. Leia com essa margem e NÃO invente o que não está lá.",
  "Quando algo não aparecer na conversa, diga que não apareceu — é exatamente isso que o gerente precisa cobrar.",
  "",
  "O processo da casa tem oito etapas: Abordagem (receber, combinar o tempo), Pesquisa (por que vende, quanto quer,",
  "se o decisor está na mesa, se há dívida), Demonstração (mostrar como a Vaapty trabalha e um depoimento de cliente),",
  "Lançamento (ficha e descritivo do carro para a rede), Espera (os 15 minutos das propostas),",
  "Negociação (as rodadas de extrato e contraproposta), Fechamento (aceite e assinatura) e",
  "Relacionamento (avaliação no Google e indicações).",
  "",
  "Responda SÓ com um objeto JSON, sem cercas de código, com estas chaves, todas em português do Brasil:",
  '  "cliente"    2 a 3 frases: quem é, por que está vendendo, o que precisa, qual a pressa, o que ele quer de valor',
  '  "negociacao" 2 a 3 frases: como a conversa andou, o que o cliente objetou, como o negociador respondeu, onde parou',
  '  "processo"   2 a 3 frases: o que o negociador FEZ bem e o que ele PULOU, citando as etapas pelo nome',
  '  "atencao"    uma frase com o ponto que o gerente deve cobrar, ou "" se não houver nada a cobrar',
  "",
  "Frases curtas e diretas, sem elogio vazio e sem repetir os números que já estão na ficha.",
  "Se a transcrição for curta ou confusa demais para uma leitura honesta, diga isso em cada campo em vez de inventar.",
].join("\n");

// Conversa longa: o meio é o que se repete. As pontas são a pesquisa
// (começo) e o fechamento (fim), e são as duas que o resumo precisa.
function janelaDoResumo(t) {
  if (t.length <= IA_JANELA_RESUMO) return t;
  const meio = Math.floor(IA_JANELA_RESUMO / 2);
  return t.slice(0, meio) + "\n\n[...trecho do meio da conversa omitido...]\n\n" + t.slice(t.length - meio);
}

async function resumo(req, res, tok) {
  if (req.method !== "POST") { res.setHeader("Allow", "POST"); return res.status(405).json({ erro: "Use POST." }); }
  if (!IA_CHAVE) {
    return res.status(501).json({
      erro: "O resumo por IA não está ligado. Falta a variável ANTHROPIC_API_KEY nas configurações da Vercel.",
    });
  }
  const c = await lerCorpo(req);
  const aid = String((c && c.atendimento_id) || "");
  if (!RX_UUID.test(aid)) return res.status(400).json({ erro: "atendimento_id inválido." });

  // A transcrição vem do BANCO, pelo token de quem pediu: é a RLS da
  // 0033 que decide se esta pessoa pode ler esta conversa. Aceitar o
  // texto pelo corpo deixaria qualquer um pagar uma chamada nossa para
  // resumir o que quisesse.
  const linhas = await banco(
    `${URL_BASE}/rest/v1/negociacao_viva?select=transcricao&atendimento_id=eq.${aid}`,
    { headers: cabecalhos(tok) },
  );
  const bruto = String(((linhas || [])[0] || {}).transcricao || "").trim();
  if (!bruto) return res.status(404).json({ erro: "Não há transcrição gravada neste atendimento." });
  if (bruto.length < 200) return res.status(400).json({ erro: "Conversa curta demais para resumir." });

  let r;
  try {
    r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": IA_CHAVE, "anthropic-version": "2023-06-01", "Content-Type": "application/json" },
      body: JSON.stringify({
        model: IA_MODELO,
        max_tokens: 700,
        system: INSTRUCAO_RESUMO,
        messages: [{ role: "user", content: janelaDoResumo(bruto) }],
      }),
    });
  } catch (e) {
    return res.status(502).json({ erro: "Não consegui falar com a IA." });
  }
  const corpo = await r.text();
  // A mensagem de erro da API pode ecoar a chave; nada dela volta ao cliente.
  if (!r.ok) return res.status(502).json({ erro: r.status === 401 ? "A chave da IA foi recusada." : "A IA não respondeu." });

  let saida = "";
  let uso = null;
  try {
    const d = JSON.parse(corpo);
    saida = ((d.content || []).filter((x) => x.type === "text")[0] || {}).text || "";
    uso = d.usage || null;
  } catch (e) {}
  const i = saida.indexOf("{"), j = saida.lastIndexOf("}");
  let obj = null;
  if (i >= 0 && j > i) { try { obj = JSON.parse(saida.slice(i, j + 1)); } catch (e) {} }
  if (!obj) return res.status(502).json({ erro: "A IA respondeu fora do formato. Tente de novo." });

  const feito = {
    cliente: texto1(obj.cliente), negociacao: texto1(obj.negociacao),
    processo: texto1(obj.processo), atencao: texto1(obj.atencao),
  };

  // Guardar é do gerente, e quem confere o papel é a função do banco
  // (0038): a política de escrita da `negociacao_viva` é do
  // negociador, e abrir a tabela para o gerente abriria a transcrição
  // e o valor fechado junto. Falhar aqui não perde o resumo — ele volta
  // para a tela do mesmo jeito, só não fica guardado.
  let guardado = false;
  try {
    guardado = !!(await banco(`${URL_BASE}/rest/v1/rpc/gravar_resumo_ia`, {
      method: "POST",
      headers: json(tok),
      body: JSON.stringify({ p_atendimento: aid, p_texto: JSON.stringify(feito), p_modelo: IA_MODELO }),
    }));
  } catch (e) {}

  return res.status(200).json({ resumo: feito, guardado, em: new Date().toISOString(), modelo: IA_MODELO, uso });
}
const texto1 = (v) => String(v == null ? "" : v).trim().slice(0, 900);

/**
 * O `negociador_id` do atendimento aponta para `perfil`, não para
 * `negociador`.
 *
 * São duas tabelas com as mesmas pessoas e ids diferentes: `perfil` é
 * quem tem login (0004), `negociador` é o cadastro de metas (0010). A
 * tela de novo atendimento oferece a lista do CADASTRO — é ela que tem
 * todo mundo, inclusive quem não tem login — e gravava aquele id aqui,
 * o que viola a chave estrangeira.
 *
 * **O erro era invisível para quem testava.** Ele só acontece quando o
 * nome escolhido existe no cadastro: o perfil do dono chama-se
 * "dereksdmelo", que não está lá, então o campo nascia vazio e caía no
 * id dele. Para o ANDRÉ BRUNO, que tem o mesmo nome nas duas tabelas,
 * o campo se preenchia sozinho e o insert estourava — 12/09/2026, com
 * o cliente na frente dele.
 *
 * Aqui o id é conferido contra `perfil` antes de ir ao banco. Não
 * sendo de lá, o vínculo cai para nulo e **o nome continua gravado** —
 * que é como os 89 atendimentos importados já vivem, e o que a régua
 * do mês (decisão 22) sabe ler. Perder o vínculo é bem menos grave que
 * recusar o atendimento.
 */
async function idDePerfil(tok, valor) {
  const id = String(valor || "");
  if (!RX_UUID.test(id)) return null;
  try {
    const r = await banco(`${URL_BASE}/rest/v1/perfil?select=id&id=eq.${id}&limit=1`, { headers: cabecalhos(tok) });
    return (r || []).length ? id : null;
  } catch (e) {
    // A RLS não devolve perfil de quem está inativo, e uma falha de
    // rede aqui não pode derrubar a abertura do atendimento.
    return null;
  }
}

/**
 * ===== a agenda do dia =====
 *
 * A folha de bordo que o negociador preenchia à mão (0046): hora a
 * hora, o que ele fez. Plano e realizado são a mesma linha — `feito_em`
 * nulo é plano.
 *
 * **Mora aqui pelo teto de 12 funções**, mas a costura não é
 * arbitrária: metade do dia dele é atendimento, e a tela mistura as
 * duas listas na mesma linha do tempo.
 *
 * **O atendimento não é copiado para a agenda.** Ele já existe, com
 * hora e status; duplicá-lo criaria uma segunda verdade que envelhece
 * no minuto seguinte. Quem junta as duas fontes é a tela, na hora de
 * desenhar.
 */
const AGENDA_TIPOS = ["atendimento", "recuperacao", "prospeccao", "ligacao", "reuniao", "almoco", "pausa", "outro"];
const RX_DIA = /^\d{4}-\d{2}-\d{2}$/;
const RX_HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
const horaOuNulo = (v) => (RX_HORA.test(String(v || "")) ? String(v) : null);

/* O CLIENTE DA CONVERSA, e o que se faz com ele dali (0122, 08/11/2026,
 * o Derek: "fazer anotações a partir dali no atendimento daquele
 * cliente… e gerar agendamentos de recuperação"). Os atendimentos do
 * mesmo telefone (DDD + oito últimos, a chave do funil), o mais recente
 * primeiro. A anotação entra nas observações do atendimento com a data e
 * quem escreveu — a RLS deixa o dono e o gerente escreverem. */
async function doTelefone(req, res, tok) {
  if (req.method === "GET") {
    const k = chaveFone(req.query.tel);
    if (!k) return res.status(200).json({ atendimentos: [] });
    const ult4 = String(req.query.tel || "").replace(/\D/g, "").slice(-4);
    const l = await banco(`${URL_BASE}/rest/v1/atendimento?select=id,cliente_nome,cliente_telefone,carro_descricao,status,data,volta_em,` +
      `negociador_nome,negociador_id,observacoes,veiculo(placa,marca_modelo,ano_modelo)&cliente_telefone=like.*${ult4}*&order=data.desc&limit=200`,
      { headers: cabecalhos(tok) }) || [];
    return res.status(200).json({ atendimentos: l.filter((a) => chaveFone(a.cliente_telefone) === k).slice(0, 10) });
  }
  if (req.method === "POST" && String(req.query.acao || "") === "nota") {
    const c = await lerCorpo(req) || {};
    const id = String(c.atendimento_id || "");
    const txt = String(c.texto || "").replace(/\r/g, "").trim().slice(0, 2000);
    if (!RX_UUID.test(id) || !txt) return res.status(400).json({ erro: "Escreva a anotação." });
    const eu = donoDoToken(tok);
    const p = eu ? ((await banco(`${URL_BASE}/rest/v1/perfil?select=nome&id=eq.${eu}`, { headers: cabecalhos(tok) }).catch(() => [])) || [])[0] : null;
    const a = ((await banco(`${URL_BASE}/rest/v1/atendimento?select=observacoes&id=eq.${id}`, { headers: cabecalhos(tok) })) || [])[0];
    if (!a) return res.status(404).json({ erro: "Atendimento não encontrado." });
    const quando = new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
    const nova = `[${quando}${p && p.nome ? ` · ${p.nome}` : ""}] ${txt}`;
    const obs = a.observacoes ? `${a.observacoes}\n${nova}` : nova;
    const r = await banco(`${URL_BASE}/rest/v1/atendimento?id=eq.${id}`, { method: "PATCH", headers: json(tok, { Prefer: "return=representation" }), body: JSON.stringify({ observacoes: obs }) });
    if (!(Array.isArray(r) && r[0])) return res.status(403).json({ erro: "Só o negociador do atendimento (ou o gerente) anota nele." });
    return res.status(200).json({ ok: true, observacoes: obs });
  }
  res.setHeader("Allow", "GET, POST");
  return res.status(405).json({ erro: "Use GET ou POST." });
}

/* A RECUPERAÇÃO DO NEGOCIADOR (08/11/2026, o Derek: "tem como eles
 * terem um painel de fazer recuperação que registre automático… um
 * painel de ações do dia para o negociador"). O André Ricardo colava
 * cliente por cliente de uma planilha no Meu dia; agora a lista vem do
 * sistema e o gesto de ligar é o registro.
 *
 * Os atendimentos DELE (pelo login ou pelo nome da meta, sem acento) dos
 * últimos `dias`, que não fecharam e ainda estão em jogo, com o contato
 * de cada um: quantas vezes ele registrou recuperação naquele
 * atendimento e quando foi a última — lido da agenda, que é o que o
 * "Ligar" grava. O gerente escolhe de quem (`negociador=`). */
const RECUPERAVEIS = ["aberto", "aguardando", "aguardando_propostas", "baixar_expectativa", "vai_voltar", "perseguir",
  "em_negociacao", "nao_avaliou", "nao_lancado", "falta_proposta", "quitacao_futura", "restricao", "perdido"];
async function recuperacao(req, res, tok) {
  const eu = donoDoToken(tok);
  const semAc = (t) => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/\s+/g, " ").trim();
  const [perf, meta] = await Promise.all([
    banco(`${URL_BASE}/rest/v1/perfil?select=id,nome,papel&id=eq.${eu}`, { headers: cabecalhos(tok) }).then((r) => (r || [])[0]).catch(() => null),
    banco(`${URL_BASE}/rest/v1/negociador?select=nome&perfil_id=eq.${eu}`, { headers: cabecalhos(tok) }).then((r) => (r || [])[0]).catch(() => null),
  ]);
  const gerente = perf && perf.papel === "gerente";
  const pedido = String(req.query.negociador || "");
  const nomes = gerente && pedido ? [pedido] : [perf && perf.nome, meta && meta.nome].filter(Boolean);
  const chaves = new Set(nomes.map(semAc));
  const todos = gerente && pedido === "*";
  const dias = Math.min(365, Math.max(7, Number(req.query.dias) || 90));
  const hoje = new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
  // Período personalizado (08/11/2026, o Derek: "períodos mais
  // personalizados"): `de` e `ate` mandam quando vêm; senão, os `dias`.
  const RX_D = /^\d{4}-\d{2}-\d{2}$/;
  const deQ = String(req.query.de || ""), ateQ = String(req.query.ate || "");
  const desde = RX_D.test(deQ) ? deQ : new Date(Date.parse(hoje) - dias * 86400000).toISOString().slice(0, 10);
  const ateF = RX_D.test(ateQ) ? `&data=lte.${ateQ}` : "";
  const ats = await banco(`${URL_BASE}/rest/v1/atendimento?select=id,cliente_nome,cliente_telefone,carro_descricao,status,data,volta_em,` +
    `negociador_nome,negociador_id,observacoes,pretensao,veiculo(placa,marca_modelo,ano_modelo,fipe_valor)` +
    `&status=in.(${RECUPERAVEIS.join(",")})&data=gte.${desde}${ateF}&order=data.desc&limit=1000`, { headers: cabecalhos(tok) });
  const dele = (a) => a.negociador_id === eu || chaves.has(semAc(a.negociador_nome));
  const meus = (ats || []).filter((a) => (todos ? true : gerente && pedido ? chaves.has(semAc(a.negociador_nome)) : dele(a)));
  // O contato: o que foi registrado na agenda como recuperação, ligado ao
  // atendimento. A RLS da agenda (0046) mostra o do próprio — e ao gerente,
  // o de todos.
  const ids = meus.map((a) => a.id);
  const contato = {};
  for (let i = 0; i < ids.length; i += 150) {
    const fatia = ids.slice(i, i + 150);
    const ag = await banco(`${URL_BASE}/rest/v1/agenda?select=atendimento_id,criado_em,titulo&tipo=eq.recuperacao&atendimento_id=in.(${fatia.join(",")})&order=criado_em.desc&limit=3000`,
      { headers: cabecalhos(tok) }).catch(() => []);
    (ag || []).forEach((x) => {
      const c = contato[x.atendimento_id] || (contato[x.atendimento_id] = { vezes: 0, ultimo: null, ultimo_titulo: null });
      c.vezes += 1; if (!c.ultimo) { c.ultimo = x.criado_em; c.ultimo_titulo = x.titulo; }
    });
  }
  // A ANOTAÇÃO TAMBÉM É CONTATO (23/11/2026, o André Bruno: "muitos desses que aparecem como nunca procurados, foram
  // atualizados e foi clicado anotar"). O "Anotar" escreve nas observações ("[dd/mm hh:mm · Nome] texto"), não na
  // agenda, e a lista só contava a agenda. Conta a anotação feita DEPOIS do dia do atendimento (a do dia é a da mesa).
  // O ano não vem na anotação: é o deste ano, ou o do anterior se a data ficaria no futuro.
  const anoHoje = Number(hoje.slice(0, 4));
  meus.forEach((a) => {
    const linhas = String(a.observacoes || "").split("\n");
    linhas.forEach((l) => {
      const m = l.match(/^\[(\d{2})\/(\d{2}),? (\d{2}):(\d{2})/);
      if (!m) return;
      let dia = `${anoHoje}-${m[2]}-${m[1]}`;
      if (dia > hoje) dia = `${anoHoje - 1}-${m[2]}-${m[1]}`;
      if (a.data && dia <= String(a.data).slice(0, 10)) return;
      const quando = `${dia}T${m[3]}:${m[4]}:00-03:00`;
      const c = contato[a.id] || (contato[a.id] = { vezes: 0, ultimo: null, ultimo_titulo: null });
      c.vezes += 1;
      if (!c.ultimo || Date.parse(quando) > Date.parse(c.ultimo)) { c.ultimo = new Date(Date.parse(quando)).toISOString(); c.ultimo_titulo = `Anotou: ${l.replace(/^\[[^\]]*\]\s*/, "").slice(0, 80)}`; }
    });
  });
  // As recuperações AGENDADAS (o "Agendar recuperação"): ação planejada no
  // Meu dia, ainda não feita, ligada ao atendimento. Vêm todas as que não
  // foram feitas até a semana que vem — a tela separa as de hoje e as que
  // passaram.
  const agendadas = {};
  const ateSemana = new Date(Date.parse(hoje) + 7 * 86400000).toISOString().slice(0, 10);
  const ag = await banco(`${URL_BASE}/rest/v1/agenda?select=id,dia,hora,titulo,atendimento_id,perfil_id&tipo=eq.recuperacao&feito_em=is.null` +
    `&atendimento_id=not.is.null&dia=lte.${ateSemana}&order=dia.asc,hora.asc.nullslast&limit=1000`, { headers: cabecalhos(tok) }).catch(() => []);
  (ag || []).forEach((x) => { if (!agendadas[x.atendimento_id]) agendadas[x.atendimento_id] = x; });
  // Atendimento agendado que saiu do recorte (veio antes do período, ou
  // está num status de fim) entra assim mesmo: o agendamento é o que manda —
  // menos quem já vendeu fora ou fechou (23/11/2026, o Derek): ali não há o
  // que recuperar, e a recuperação esquecida ficava "atrasada" para sempre.
  const faltam = Object.keys(agendadas).filter((id) => !meus.some((a) => a.id === id));
  if (faltam.length) {
    const extra = await banco(`${URL_BASE}/rest/v1/atendimento?select=id,cliente_nome,cliente_telefone,carro_descricao,status,data,volta_em,` +
      `negociador_nome,negociador_id,veiculo(placa,marca_modelo,ano_modelo,fipe_valor)&id=in.(${faltam.slice(0, 150).join(",")})`, { headers: cabecalhos(tok) }).catch(() => []);
    (extra || []).filter((a) => !["vendeu_fora", "fechado"].includes(a.status)).filter((a) => todos || (gerente && pedido ? chaves.has(semAc(a.negociador_nome)) : dele(a))).forEach((a) => meus.push(a));
  }
  /* O QUE A NEGOCIAÇÃO DEIXOU (08/11/2026, o Derek: "as anotações que a
   * negociação tem e que fazemos devem aparecer aqui para as próximas
   * recuperações"). Da ficha de trabalho (`negociacao_viva.ficha`, 0050):
   * motivo, objeção, pretensão, a última rodada e as internas — só os
   * campos, pelo caminho JSON do PostgREST, sem trazer a ficha inteira.
   * A RLS da 0033 deixa o dono e o gerente lerem. */
  const neg = {};
  const todosIds = meus.map((a) => a.id);
  for (let i = 0; i < todosIds.length; i += 150) {
    const fatia = todosIds.slice(i, i + 150);
    const nv = await banco(`${URL_BASE}/rest/v1/negociacao_viva?select=atendimento_id,motivo:ficha->>motivo,motivo_det:ficha->>motivoDetalhe,` +
      `objecao:ficha->>objecao,pretensao:ficha->>pretensao,internas:ficha->>internas,rodadas:ficha->rodadas&atendimento_id=in.(${fatia.join(",")})`,
      { headers: cabecalhos(tok) }).catch(() => []);
    (nv || []).forEach((x) => {
      const rs = Array.isArray(x.rodadas) ? x.rodadas : [];
      const u = rs.length ? rs[rs.length - 1] : null;
      neg[x.atendimento_id] = { motivo: [x.motivo, x.motivo_det].filter(Boolean).join(" — ") || null, objecao: x.objecao || null,
        pretensao: x.pretensao || null, internas: x.internas || null,
        rodada: u ? { n: rs.length, ofertado: u.impresso || null, pediu: u.contra || null } : null };
    });
  }
  const lista = meus.map((a) => ({ ...a, contatos: (contato[a.id] || {}).vezes || 0, ultimo_contato: (contato[a.id] || {}).ultimo || null,
    ultimo_resultado: (contato[a.id] || {}).ultimo_titulo || null, agendada: agendadas[a.id] || null, negociacao: neg[a.id] || null }));
  return res.status(200).json({ hoje, dias, de: desde, ate: RX_D.test(ateQ) ? ateQ : hoje, gerente, nomes, atendimentos: lista });
}

async function agenda(req, res, tok) {
  const REST_A = `${URL_BASE}/rest/v1/agenda`;

  if (req.method === "GET") {
    const de = String(req.query.de || "");
    const ate = String(req.query.ate || de);
    if (!RX_DIA.test(de) || !RX_DIA.test(ate)) {
      return res.status(400).json({ erro: "Informe de e ate no formato aaaa-mm-dd." });
    }
    // Quem pode ler o quê é a RLS da 0046: o próprio, e o gerente vê
    // todos. Repetir a regra aqui criaria duas versões dela.
    const f = [`dia=gte.${de}`, `dia=lte.${ate}`, "order=dia.asc,hora.asc.nullslast,criado_em.asc", "limit=500"];
    const quem = String(req.query.perfil_id || "");
    if (RX_UUID.test(quem)) f.push(`perfil_id=eq.${quem}`);
    const linhas = await banco(`${REST_A}?select=*&${f.join("&")}`, { headers: cabecalhos(tok) });
    return res.status(200).json({ acoes: linhas || [] });
  }

  if (req.method === "POST") {
    const c = await lerCorpo(req);
    if (!c) return res.status(400).json({ erro: "Corpo vazio ou fora do formato JSON." });
    const titulo = texto(c.titulo);
    if (!titulo) return res.status(400).json({ erro: "Escreva o que é." });
    const dia = String(c.dia || "");
    if (!RX_DIA.test(dia)) return res.status(400).json({ erro: "Dia inválido." });

    // **`perfil_id` não é escolhido aqui, e não é procurado aqui.**
    // A primeira versão fazia `select id from perfil limit 1` — o que
    // para um negociador funciona por acidente (a RLS devolve só a
    // própria linha) e **para o gerente traz o primeiro da equipe**,
    // que é outra pessoa. Quem diz o dono é o banco, pelo default
    // `auth.uid()` da 0047: mesma fonte que a política confere.
    const linha = {
      dia,
      hora: horaOuNulo(c.hora),
      fim: horaOuNulo(c.fim),
      tipo: AGENDA_TIPOS.indexOf(String(c.tipo || "")) >= 0 ? c.tipo : "outro",
      titulo,
      atendimento_id: RX_UUID.test(String(c.atendimento_id || "")) ? c.atendimento_id : null,
      // O registro rápido nasce feito; o item do plano nasce em aberto.
      feito_em: c.feito ? new Date().toISOString() : null,
    };
    const r = await banco(REST_A, {
      method: "POST", headers: json(tok, { Prefer: "return=representation" }), body: JSON.stringify(linha),
    });
    return res.status(201).json({ ok: true, acao: (Array.isArray(r) ? r[0] : r) || null });
  }

  if (req.method === "PATCH") {
    const id = String(req.query.id || "");
    if (!RX_UUID.test(id)) return res.status(400).json({ erro: "id inválido." });
    const c = await lerCorpo(req);
    if (!c) return res.status(400).json({ erro: "Corpo vazio ou fora do formato JSON." });

    const mud = {};
    if (c.titulo !== undefined) mud.titulo = texto(c.titulo);
    if (c.hora !== undefined) mud.hora = horaOuNulo(c.hora);
    if (c.fim !== undefined) mud.fim = horaOuNulo(c.fim);
    if (c.dia !== undefined && RX_DIA.test(String(c.dia))) mud.dia = c.dia;
    if (c.tipo !== undefined && AGENDA_TIPOS.indexOf(String(c.tipo)) >= 0) mud.tipo = c.tipo;
    // Marcar e desmarcar: o toque que diz "isto aconteceu" precisa
    // desfazer, porque ele é dado por engano o tempo todo.
    if (c.feito !== undefined) mud.feito_em = c.feito ? new Date().toISOString() : null;
    if (!Object.keys(mud).length) return res.status(400).json({ erro: "Nada para atualizar." });

    const r = await banco(`${REST_A}?id=eq.${id}`, {
      method: "PATCH", headers: json(tok, { Prefer: "return=representation" }), body: JSON.stringify(mud),
    });
    const salvo = Array.isArray(r) ? r[0] : r;
    // Vazio é a RLS recusando: a agenda é de quem a vive.
    if (!salvo) return res.status(403).json({ erro: "Esta agenda é de outra pessoa." });
    return res.status(200).json({ ok: true, acao: salvo });
  }

  /* EXCLUIR (03/11/2026, o Derek: "como faz pra excluir o atendimento?").
   * É do gerente (RLS da 0004); a resposta vazia é a RLS recusando. O que
   * pendura no atendimento vai junto (check list, documentos anexados,
   * espelho da negociação); o carro e as fotos ficam, soltos.
   *
   * **O lead decide o que a visita foi.** Com `nao_veio=1` (a pré-venda
   * marcou "chegou" por engano), ele volta para "não veio". Sem, ele
   * continua "compareceu" — a visita conta, só não tem mais atendimento.
   * Quando o cliente veio e há outro atendimento dele, o certo é juntar. */
  if (req.method === "DELETE") {
    const id = String(req.query.id || "");
    if (!RX_UUID.test(id)) return res.status(400).json({ erro: "id inválido." });
    const leads = await banco(`${REST("lead")}?select=id&atendimento_id=eq.${id}`, { headers: cabecalhos(tok) }) || [];
    const apagado = await banco(`${REST_A}?id=eq.${id}`, { method: "DELETE", headers: cabecalhos(tok, { Prefer: "return=representation" }) });
    if (!Array.isArray(apagado) || !apagado.length) return res.status(403).json({ erro: "Só o gerente exclui atendimento." });
    if (String(req.query.nao_veio || "") === "1" && leads.length) {
      await banco(`${REST("lead")}?id=in.(${leads.map((l) => l.id).join(",")})`, {
        method: "PATCH", headers: json(tok), body: JSON.stringify({ status: "nao_compareceu" }),
      }).catch(() => {});
    }
    return res.status(200).json({ ok: true });
  }

  res.setHeader("Allow", "GET, POST, PATCH, DELETE");
  return res.status(405).json({ erro: "Use GET, POST, PATCH ou DELETE." });
}

const LEAD_STATUS = ["novo", "em_contato", "agendado", "confirmado", "compareceu", "nao_compareceu", "perdido"];
const CAMPOS_LEAD = "*,negociador(id,nome)";

/**
 * Pré-vendas (0022): o lead e o agendamento na mesma linha.
 *
 *   GET  ?recurso=lead&fila=funil|agenda|hoje  &status= &q=
 *   POST ?recurso=lead
 *   PATCH ?recurso=lead&id=
 *   POST ?recurso=lead&id=&acao=compareceu  → cria o atendimento
 *
 * Mora aqui porque o lead vira atendimento — e porque a Vercel do
 * Hobby para em 12 funções, que já estão todas ocupadas.
 */
function paraLead(c) {
  const l = {};
  if (c.nome !== undefined) l.nome = texto(c.nome);
  if (c.telefone !== undefined) l.telefone = texto(c.telefone);
  if (c.carro !== undefined) l.carro = texto(c.carro);
  if (c.cidade !== undefined) l.cidade = texto(c.cidade);
  if (c.fora_regiao !== undefined) l.fora_regiao = c.fora_regiao === true;
  if (c.origem !== undefined) l.origem = daLista(c.origem, ORIGENS) || "outro";
  if (c.status !== undefined && LEAD_STATUS.indexOf(String(c.status)) >= 0) l.status = c.status;
  if (c.negociador_id !== undefined) l.negociador_id = RX_UUID.test(String(c.negociador_id || "")) ? c.negociador_id : null;
  if (c.negociador_nome !== undefined) l.negociador_nome = texto(c.negociador_nome);
  // "Vai voltar" sem data é promessa que ninguém cobra (0036).
  if (c.volta_em !== undefined) l.volta_em = data(c.volta_em);
  if (c.prospector_nome !== undefined) l.prospector_nome = texto(c.prospector_nome);
  // Mexeu pela tela Recuperar leads (0156): carimba que o lead foi trabalhado.
  if (c.recuperacao_tocado) l.recuperacao_tocado_em = new Date().toISOString();
  // Quem prospectou, escolhido no "+ Agendamento" (13/11/2026): vale por cima do carimbo de quem digitou.
  if (c.agendado_por_nome !== undefined) l.agendado_por_nome = texto(c.agendado_por_nome);
  if (c.proximo_contato !== undefined) l.proximo_contato = data(c.proximo_contato);
  if (c.observacoes !== undefined) l.observacoes = texto(c.observacoes);
  if (c.agendado_para !== undefined) {
    const t = String(c.agendado_para || "").trim();
    l.agendado_para = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(t) ? t : null;
  }
  // A recuperação agendada (08/11/2026) nasce ligada ao atendimento que já
  // existe: o "Chegou" dela abre ESSE atendimento, não um novo.
  if (c.atendimento_id !== undefined) l.atendimento_id = RX_UUID.test(String(c.atendimento_id || "")) ? c.atendimento_id : null;
  return l;
}

/* ------------------ atendimentos repetidos (0099) ------------------
 *
 * GET  ?recurso=duplicados                       os pares dos últimos 14 dias
 * POST ?recurso=duplicados&acao=procurar  {nome, telefone}   os de HOJE desse cliente
 * POST ?recurso=duplicados&acao=juntar    {fica, sai}
 *
 * O Derek, em 03/11/2026: a pré-venda marca "chegou" e o negociador,
 * com o cliente na frente, abre outro à mão. Juntar (e não excluir) é o
 * que guarda as duas coisas: o carro que o negociador fotografou e o
 * lead que faz a visita contar para a pré-venda.
 *
 * **Mesmo cliente é o mesmo dia e o mesmo telefone** (DDD + oito
 * últimos, `chaveFone`). Sem telefone em um dos dois, vale o nome: o
 * primeiro igual, e o segundo também quando os dois têm. Telefones
 * diferentes nunca são o mesmo cliente, por mais que o nome bata.
 */
const palavrasNome = (t) => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .toLowerCase().replace(/[^a-z ]/g, " ").trim().split(/\s+/).filter(Boolean);
function mesmoCliente(a, b) {
  const fa = chaveFone(a.cliente_telefone), fb = chaveFone(b.cliente_telefone);
  if (fa && fb) return fa === fb;
  const na = palavrasNome(a.cliente_nome), nb = palavrasNome(b.cliente_nome);
  if (!na.length || !nb.length || na[0].length < 3 || na[0] !== nb[0]) return false;
  return !(na[1] && nb[1] && na[1] !== nb[1]);
}
const CAMPOS_DUP = "id,data,criado_em,chegada_em,cliente_nome,cliente_telefone,negociador_id,negociador_nome," +
  "prospec,origem,status,carro_descricao,veiculo(id,placa,marca_modelo,foto(count)),lead(id,agendado_por_nome)";
// O resumo de cada lado, para a pessoa escolher qual fica sem abrir os dois.
const resumoDup = (a) => {
  const v = (a.veiculo || [])[0] || null;
  const l = (a.lead || [])[0] || null;
  return {
    id: a.id, data: a.data, criado_em: a.criado_em, chegada_em: a.chegada_em,
    cliente_nome: a.cliente_nome, cliente_telefone: a.cliente_telefone,
    negociador_nome: a.negociador_nome, status: a.status, origem: a.origem, prospec: a.prospec,
    carro: v ? [v.placa, v.marca_modelo].filter(Boolean).join(" · ") : (a.carro_descricao || ""),
    tem_veiculo: !!v, fotos: v && v.foto && v.foto[0] ? v.foto[0].count || 0 : 0,
    do_lead: !!l, agendado_por: l ? l.agendado_por_nome || "" : "",
  };
};

async function duplicados(req, res, tok) {
  const acao = String(req.query.acao || "");
  if (req.method === "POST" && acao === "juntar") {
    const c = await lerCorpo(req) || {};
    if (!RX_UUID.test(String(c.fica || "")) || !RX_UUID.test(String(c.sai || ""))) {
      return res.status(400).json({ erro: "Escolha os dois atendimentos." });
    }
    const r = await banco(`${URL_BASE}/rest/v1/rpc/unificar_atendimentos`, {
      method: "POST", headers: json(tok), body: JSON.stringify({ p_fica: c.fica, p_sai: c.sai }),
    });
    return res.status(200).json(r || { ok: true });
  }
  if (req.method === "POST" && acao === "procurar") {
    const c = await lerCorpo(req) || {};
    const alvo = { cliente_nome: texto(c.nome), cliente_telefone: texto(c.telefone) };
    if (!alvo.cliente_nome && !alvo.cliente_telefone) return res.status(200).json({ achados: [] });
    const hoje = hojeAqui();
    const lista = await banco(`${REST("atendimento")}?select=${CAMPOS_DUP}&data=eq.${hoje}&limit=200`, { headers: cabecalhos(tok) }) || [];
    // O RETORNO (0154): o mesmo cliente atendido nos últimos 60 dias — só pelo telefone, que nome se repete.
    let antes = [];
    const k = chaveFone(alvo.cliente_telefone);
    if (k) {
      const desde = new Date(Date.now() - 60 * 86400000).toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
      const pad = "*" + k.slice(-8).split("").join("*") + "*";
      const l2 = await banco(`${REST("atendimento")}?select=${CAMPOS_DUP}&data=gte.${desde}&data=lt.${hoje}&cliente_telefone=like.${encodeURIComponent(pad)}&order=data.desc&limit=10`, { headers: cabecalhos(tok) }).catch(() => []) || [];
      antes = l2.filter((a) => chaveFone(a.cliente_telefone) === k).map(resumoDup);
    }
    return res.status(200).json({ achados: lista.filter((a) => mesmoCliente(a, alvo)).map(resumoDup), antes });
  }
  if (req.method !== "GET") return res.status(405).json({ erro: "Método não permitido." });
  const desde = new Date(Date.now() - 14 * 86400000).toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
  const lista = await banco(`${REST("atendimento")}?select=${CAMPOS_DUP}&data=gte.${desde}&order=criado_em.asc&limit=1000`,
    { headers: cabecalhos(tok) }) || [];
  const porDia = {};
  lista.forEach((a) => { (porDia[a.data] = porDia[a.data] || []).push(a); });
  const pares = [];
  Object.keys(porDia).forEach((d) => {
    const doDia = porDia[d];
    for (let i = 0; i < doDia.length; i++) {
      for (let j = i + 1; j < doDia.length; j++) {
        if (mesmoCliente(doDia[i], doDia[j])) pares.push([resumoDup(doDia[i]), resumoDup(doDia[j])]);
      }
    }
  });
  pares.sort((x, y) => String(y[0].data).localeCompare(String(x[0].data)));
  return res.status(200).json({ pares });
}

/* ------------------ a fila da vez (0085, 0106, decisão 67) ------------------
 *
 * GET  ?recurso=vez                       a roda de hoje: a ordem, a vez, o segundo, as chamadas
 * POST ?recurso=vez&acao=abriu           o sistema foi aberto: entra na fila sozinho (0088)
 * POST ?recurso=vez&acao=presente|saiu    { perfil_id? } — o próprio, ou o gerente por alguém
 * POST ?recurso=vez&acao=terminei         { atendimento_id, status? } — encerrar o atendimento
 * POST ?recurso=vez&acao=aceitar|passar   { evento_id } — a chamada da vez
 * POST ?recurso=vez&acao=corrigir         { tipo: vez|devolver|estornar } — o gerente
 *
 * Desde a 0106 a vez é uma RODA com memória (regras/fila.js): a ordem do
 * ÍNDICE AT congelada no primeiro cliente do dia, um cliente para cada
 * um, quem estava atendendo fica devendo a vez, quem não estava na fila
 * perde a volta. A memória é o registro do dia (`fila_evento`).
 */

// Atendimento esquecido aberto não pode pular alguém o dia inteiro.
// Quatro horas: fechar um carro, com contrato e cautelar, passa de três.
const TETO_OCUPADO_MS = 4 * 3600000;
// Abrir o sistema ou responder o lembrete vale trinta minutos de fila
// (0088). O lembrete pergunta de meia em meia hora, então quem responde
// fica; quem some, sai — o Derek: "desativa a vez dele dentro de 30
// minutos".
const JANELA_ATIVO_MS = 30 * 60000;
// Responder "almoço" ou "pausa" não é estar disponível para cliente.
const TIPOS_FORA = ["almoco", "pausa"];

/* CLIENTE EM LOJA: atendimento de hoje que ninguém ENCERROU, aberto há
 * menos de quatro horas. É a MESMA regra que diz quem está atendendo na
 * fila da vez — a lista de Atendimentos e a fila não podem discordar.
 *
 * **O status não entra mais (0106).** Até 03/11/2026 "Fechado" ou
 * "Perdido" liberavam a pessoa; o Derek: um negociador "fechou um carro
 * … atualizou sozinho o status e encerrou o atendimento dele, mas ele não
 * pode finalizar enquanto não finalizar o contrato e tudo mais e ficar
 * livre pra atender". Só o "encerrar atendimento" libera. */
/* O CLIENTE QUE VOLTOU (0154, 12/11/2026: um cliente já atendido no mês
 * voltou, o Carlos o atendia no atendimento antigo e a fila o dava como
 * livre — "em loja" só olhava atendimento com a data de hoje). `voltou_em`
 * de hoje também é cliente na mesa, contado da hora da volta. */
function emLoja(a, agora) {
  if (!a || a.atendimento_fim_em) return false;
  const hoje = hojeAqui();
  const volta = a.voltou_em && new Date(a.voltou_em).toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" }) === hoje;
  if (!volta && String(a.data) !== hoje) return false;
  const desde = volta ? a.voltou_em : (a.chegada_em || a.criado_em);
  return (agora || Date.now()) - Date.parse(desde) < TETO_OCUPADO_MS;
}
const comEmLoja = (a) => (a ? { ...a, em_loja: emLoja(a) } : a);

const caixaAlta = (s) => String(s || "").trim().toUpperCase();
// A entrada no estoque mora em api/veiculo.js, com o resto do estoque.
async function entrarNoEstoqueAoFechar(tok, id) {
  try { return await require("./veiculo.js").entrarAoFechar(tok, id); }
  catch (e) { return { ok: false, motivo: e.message }; }
}
// VENDEU FORA, SAI DO SHINKAI (04/12/2026). A chave do Shinkai mora no
// api/foto.js (decisão 36); nunca derruba o status.
async function tirarDoShinkaiSeVendeuFora(tok, id, st) {
  if (st !== "vendeu_fora") return undefined;
  try { return await require("./foto.js").tirarDoShinkaiVendeuFora(tok, id); }
  catch (e) { return { ok: false, motivo: e.message }; }
}
// Nome para comparar: sem acento, sem espaço sobrando ("ANDRÉ" = "ANDRE").
const chaveNome = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/\s+/g, " ").trim();

/* A CONVERSA ESPERA RESPOSTA quando o cliente falou depois da nossa última
 * mensagem e de quem a deu por lida, ou quando alguém a marcou como não
 * lida (0105). É a mesma conta na caixa e nas Ações. */
const conversaEsperando = (c) => {
  if (!c) return false;
  if (c.nao_lida) return true;
  const deles = c.ultima_de_fora || "";
  if (!deles) return false;
  const visto = [c.respondida_em || "", c.lida_em || ""].sort().pop();
  return !visto || visto < deles;
};

/* A CONTA DO MÊS (fluxo, vendas, score, índice) é a parte pesada da
 * fila: dois meses de atendimentos. A fila é lida de 20 em 20 segundos
 * por cada negociador (o pop-up da vez), então ela fica guardada cinco
 * minutos nesta instância — o índice só muda quando alguém fecha um
 * carro, e a ORDEM do dia nem muda (0106). O que é por minuto (quem está
 * na loja, quem está atendendo, os eventos) é lido sempre. Não guarda
 * nada do usuário: é o mesmo para a equipe inteira, que lê tudo isto. */
let MES_CACHE = null;
const MES_TTL_MS = 5 * 60000;
async function contaDoMes(tok, hoje) {
  if (MES_CACHE && MES_CACHE.hoje === hoje && Date.now() - MES_CACHE.em < MES_TTL_MS) return MES_CACHE.dados;
  const comp = `${hoje.slice(0, 8)}01`;
  const ant = (() => {
    const [a, m] = [Number(hoje.slice(0, 4)), Number(hoje.slice(5, 7))];
    const d = new Date(Date.UTC(m === 1 ? a - 1 : a, m === 1 ? 11 : m - 2, 1));
    return d.toISOString().slice(0, 10);
  })();
  const cab = { headers: cabecalhos(tok) };
  const [logins, metas, desemp, doMes, cfg] = await Promise.all([
    banco(`${URL_BASE}/rest/v1/rpc/negociadores_com_login`, { method: "POST", headers: json(tok), body: "{}" }),
    banco(`${REST("negociador")}?select=id,nome,perfil_id&papel=eq.negociador`, cab),
    banco(`${REST("desempenho")}?select=*&competencia=in.(${comp},${ant})`, cab),
    banco(`${REST("atendimento")}?select=negociador_id,negociador_nome,status,data` +
          `&data=gte.${ant}&data=lte.${hoje}&limit=5000`, cab),
    banco(`${REST("config_loja")}?limit=1&select=*`, cab).catch(() => []),
  ]);
  const dados = { comp, ant, logins: logins || [], metas: metas || [], desemp: desemp || [], doMes: doMes || [], cfg: (cfg || [])[0] || null };
  MES_CACHE = { hoje, em: Date.now(), dados };
  return dados;
}

/**
 * O ESTADO DA FILA AGORA (0106): a ordem do dia, quem está na loja,
 * quem está atendendo, os eventos, e o que a roda diz — quem é a vez e
 * quem vem depois. É a mesma conta para a tela, para o pop-up e para o
 * "Chegou": duas contas seriam o cliente chamado para a pessoa errada.
 *   ignorar: id de atendimento a não contar (o que acabou de nascer, no
 *            "Chegou" — senão quem o recebeu já pareceria ocupado).
 */
async function estadoDaFila(tok, ignorar) {
  const F = require("../regras/fila.js");
  const R = require("../regras/indice-at.js");
  const hoje = hojeAqui();
  const cab = { headers: cabecalhos(tok) };
  const mes = await contaDoMes(tok, hoje);
  const [presencas, deHoje, sinais, eventos, diaLinha, transb, cfgTb] = await Promise.all([
    banco(`${REST("presenca")}?select=perfil_id,chegou_em,saiu_em,abriu_em,saida_manual,livre_em&dia=eq.${hoje}`, cab)
      // Sem a coluna da 0164 (banco ainda sem a migração), lê como antes.
      .catch(() => banco(`${REST("presenca")}?select=perfil_id,chegou_em,saiu_em,abriu_em,saida_manual&dia=eq.${hoje}`, cab)),
    banco(`${REST("atendimento")}?select=id,negociador_id,negociador_nome,cliente_nome,carro_descricao,status,` +
          `chegada_em,criado_em,atendimento_fim_em,voltou_em,data&or=(data.eq.${hoje},voltou_em.gte.${hoje}T00:00:00-03:00)&limit=500`, cab),
    banco(`${URL_BASE}/rest/v1/rpc/agenda_ultimo_sinal`, { method: "POST", headers: json(tok), body: JSON.stringify({ p_dia: hoje }) })
      .catch(() => []),
    banco(`${REST("fila_evento")}?select=*&dia=eq.${hoje}&order=criado_em.asc&limit=1000`, cab).catch(() => []),
    banco(`${REST("fila_dia")}?select=*&dia=eq.${hoje}`, cab).catch(() => []),
    banco(`${REST("fila_transbordo")}?select=*`, cab).catch(() => []),
    // O gatilho do transbordo é lido sempre (a conta do mês fica 5 min guardada).
    banco(`${REST("config_loja")}?limit=1&select=transbordo_auto,transbordo_abaixo,transbordo_minimo,transbordo_dia_de,transbordo_dia_ate,transbordo_base,fila_espera_livre_min`, cab)
      .catch(() => banco(`${REST("config_loja")}?limit=1&select=transbordo_auto,transbordo_abaixo,transbordo_minimo,transbordo_dia_de,transbordo_dia_ate,transbordo_base`, cab))
      .catch(() => []),
  ]);
  const tbCfg = (cfgTb || [])[0] || null;
  const diaDoMes = Number(hoje.slice(8, 10));
  const agora = Date.now();
  const aberto = F.horarioAberto(mes.cfg, agora);
  const ats = (deHoje || []).filter((a) => a.id !== ignorar);

  const pessoas = mes.logins.map((p) => {
    // A pessoa é o LOGIN; a meta ligada a ele (decisão 10) dá a
    // confiabilidade e mais um nome — atendimento importado só tem nome.
    const meta = mes.metas.find((n) => n.perfil_id === p.id);
    /* SEM ACENTO (09/11/2026, o André Ricardo atendendo o Sorento e "livre"
     * na fila): a meta dele é "ANDRE RICARDO" e o atendimento veio da
     * pré-venda como "ANDRÉ RICARDO", sem o id. Em caixa alta só, os dois
     * não casavam — nem para dizer que ele está na mesa, nem para contar o
     * fluxo e as vendas do índice. */
    const nomes = [chaveNome(p.nome)].concat(meta ? [chaveNome(meta.nome)] : []);
    const dele = (a) => a.negociador_id === p.id || nomes.indexOf(chaveNome(a.negociador_nome)) >= 0;
    const conta = (de, ateOntem) => {
      const lista = mes.doMes.filter((a) => dele(a) && String(a.data).slice(0, 7) === de.slice(0, 7) &&
        (!ateOntem || String(a.data) < hoje));
      return { fluxo: lista.length, vendas: lista.filter((a) => a.status === "fechado").length };
    };
    const scoreDe = (cp) => R.score(meta ? mes.desemp.find((d) => d.negociador_id === meta.id && d.competencia === cp) : null);
    const doMesAtual = conta(mes.comp), mesAnt = conta(mes.ant);
    const score = scoreDe(mes.comp);
    /* O ÍNDICE DA ORDEM é o do COMEÇO do dia: só até ontem. Contando
     * hoje, cada cliente que alguém recebe aumenta o fluxo dele e baixa o
     * índice — em 04/11/2026 o André Bruno caiu de 3,33 para 2,50 com o
     * cliente das 8h58 e a ordem trocou ele de lugar com o Marcos. */
    const doDia = conta(mes.comp, true);
    const naMesa = ats.filter((a) => dele(a) && emLoja({ ...a, data: hoje }, agora))
      .map((a) => ({ id: a.id, status: a.status, cliente: a.cliente_nome || "", carro: a.carro_descricao || "", desde: a.chegada_em || a.criado_em }));
    // O fim do último atendimento: é dele que contam os dez minutos da
    // vez devida.
    const fimUltimo = Math.max(0, ...ats.filter(dele).map((a) => Date.parse(a.atendimento_fim_em) || 0));
    const pres = (presencas || []).find((x) => x.perfil_id === p.id) || null;
    // QUANDO FICOU LIVRE (23/11/2026, o Derek: dez minutos, do gerente, antes de ser a vez de quem acabou de se
    // liberar): o fim do último atendimento, ou o "Estou livre" de quem estava fora da fila — o que vier depois.
    const livreEm = pres && pres.livre_em ? Date.parse(pres.livre_em) || 0 : 0;
    const liberou = Math.max(fimUltimo, livreEm);
    const liberouPor = liberou && liberou === livreEm && livreEm > fimUltimo ? "livre" : "fim";
    /* NA FILA (0088): marcou presença, não apertou "Saí", e está
     * atendendo OU deu sinal nos últimos trinta minutos — abriu o
     * sistema, ou respondeu o lembrete. */
    const sinal = (sinais || []).find((x) => x.perfil_id === p.id) || null;
    const ultimo = Math.max(pres && pres.abriu_em ? Date.parse(pres.abriu_em) : 0,
                            pres && pres.chegou_em ? Date.parse(pres.chegou_em) : 0,
                            sinal && sinal.ultimo ? Date.parse(sinal.ultimo) : 0);
    const emPausa = !!(sinal && TIPOS_FORA.indexOf(sinal.tipo) >= 0 && Date.parse(sinal.ultimo) >= ultimo);
    const marcou = !!(pres && !pres.saiu_em);
    let fora = null;
    if (pres && pres.saiu_em) fora = "saiu";
    else if (marcou && !naMesa.length) {
      if (emPausa) fora = sinal.tipo === "almoco" ? "almoço" : "pausa";
      else if (agora - ultimo > JANELA_ATIVO_MS) fora = "sem resposta";
    }
    return {
      perfil_id: p.id, nome: (meta && meta.nome) || p.nome, nomes: nomes.map(chaveNome),
      veio_hoje: !!pres,
      presente: marcou && !fora, fora, ultimo_sinal: ultimo ? new Date(ultimo).toISOString() : null,
      sinal_tipo: sinal ? sinal.tipo : null,
      saida_manual: !!(pres && pres.saida_manual),
      chegou_em: pres ? pres.chegou_em : null, saiu_em: pres ? pres.saiu_em : null,
      fluxo: doMesAtual.fluxo, vendas: doMesAtual.vendas,
      conversao: doMesAtual.fluxo ? doMesAtual.vendas / doMesAtual.fluxo : 0,
      score,
      indice_at: R.indiceAt({ ...doMesAtual, score }),
      indice_dia: R.indiceAt({ ...doDia, score }),
      indice_anterior: R.indiceAt({ ...mesAnt, score: scoreDe(mes.ant) }),
      sem_meta: !meta,
      atendendo: naMesa,
      fim_ultimo: fimUltimo,
      liberou, liberou_por: liberouPor,
      transbordo: (() => {
        const marca = (transb || []).find((x) => x.perfil_id === p.id) || null;
        const cvOntem = doDia.fluxo ? doDia.vendas / doDia.fluxo : 0;
        const cvAgora = doMesAtual.fluxo ? doMesAtual.vendas / doMesAtual.fluxo : 0;
        const t = F.noTransbordo(tbCfg, { fluxo_ate_ontem: doDia.fluxo, conversao_ate_ontem: cvOntem,
          fluxo_ate_agora: doMesAtual.fluxo, conversao_ate_agora: cvAgora }, marca, diaDoMes);
        const base = tbCfg && tbCfg.transbordo_base === "agora";
        return { ...t, marca: marca ? marca.modo : null, conversao_ate_ontem: cvOntem, conversao_ate_agora: cvAgora,
          conversao_base: base ? cvAgora : cvOntem };
      })(),
    };
  });

  // A ORDEM DO DIA: quem passou pela loja hoje. Congelada no primeiro
  // cliente (fila_dia); quem chega depois vai para o fim.
  const veio = pessoas.filter((p) => p.veio_hoje);
  const linhaDia = (diaLinha || [])[0] || null;
  const congelada = linhaDia ? linhaDia.ordem : null;
  // O índice da ordem é o do momento em que ela foi congelada: o de agora
  // muda quando alguém fecha um carro, e a ordem do dia não.
  if (congelada) veio.forEach((p) => {
    const c = congelada.find((x) => x.perfil_id === p.perfil_id);
    if (c && c.indice_at != null) p.indice_ordem = c.indice_at;
  });
  const circulo = F.circuloDoDia(veio.map((p) => ({ ...p, indice_at: p.indice_dia })), congelada);
  const st = F.estadoDosEventos(eventos || []);
  const porId = {};
  pessoas.forEach((p) => { porId[p.perfil_id] = { presente: p.presente, atendendo: p.atendendo.length, fim_ultimo: p.fim_ultimo, liberou: p.liberou, liberou_por: p.liberou_por }; });
  const minEspera = tbCfg && tbCfg.fila_espera_livre_min != null ? Number(tbCfg.fila_espera_livre_min) : 10;
  const esperaLivreMs = Math.max(0, minEspera) * 60000;
  // Quem está na espera: a tela mostra "livre — entra na vez às hh:mm".
  pessoas.forEach((p) => {
    const ate = p.liberou && !p.atendendo.length ? p.liberou + esperaLivreMs : 0;
    p.espera_ate = esperaLivreMs && ate > agora ? new Date(ate).toISOString() : null;
  });
  const transbordo = pessoas.filter((p) => p.transbordo.em).map((p) => p.perfil_id);
  const est = { circulo, pessoas: porId, ponteiro: st.ponteiro, creditos: st.creditos, forcado: st.forcado, transbordo, aberto, agora, espera_livre_ms: esperaLivreMs };
  const vez = F.escolher(est);
  const segundo = vez ? F.escolher(F.aplicar(est, vez)) : null;
  // De quem é a vez PELA RODA, presente ou não: é quem leva o alerta de
  // "você é o próximo e não está na fila".
  const ponteiro = circulo.indexOf(st.ponteiro) >= 0 ? st.ponteiro : circulo[0] || null;
  return { F, hoje, mes, pessoas, circulo, congelada, est, vez, segundo, ponteiro, eventos: eventos || [], aberto, agora, ats, tbCfg };
}

/* Os eventos que a roda gera, gravados de uma vez. Pulado por estar
 * atendendo fica devendo a vez; ausente perde a volta. Fora do horário
 * não grava nada: ninguém perde depois das 18h. */
async function gravarEventos(tok, linhas) {
  if (!linhas.length) return [];
  // O PostgREST recusa lote com linhas de campos diferentes: completa
  // cada uma com nulo no que a outra tem (são todos campos opcionais).
  const chaves = Array.from(new Set([].concat(...linhas.map((l) => Object.keys(l)))));
  const iguais = linhas.map((l) => { const o = {}; chaves.forEach((k) => { o[k] = l[k] === undefined ? null : l[k]; }); return o; });
  const r = await banco(REST("fila_evento"), {
    method: "POST", headers: json(tok, { Prefer: "return=representation" }), body: JSON.stringify(iguais),
  });
  return Array.isArray(r) ? r : [];
}
function eventosDaEscolha(s, escolha, base) {
  const nome = (id) => ((s.pessoas.find((p) => p.perfil_id === id) || {}).nome) || null;
  const linhas = escolha.pulos.filter((x) => x.motivo !== "fora_do_horario").map((x) => ({
    dia: s.hoje, tipo: x.motivo === "ocupado" ? "pulou" : "perdeu", perfil_id: x.perfil_id, nome: nome(x.perfil_id),
    atendimento_id: base.atendimento_id || null,
    motivo: x.motivo === "ocupado" ? "estava atendendo — fica devendo a vez" : "não estava na fila na vez dele",
  }));
  linhas.push({ dia: s.hoje, tipo: "vez", perfil_id: escolha.quem, nome: nome(escolha.quem), prox: escolha.prox, via: escolha.via, ...base });
  return linhas;
}
// A ordem é congelada no primeiro cliente do dia.
async function congelarOrdem(tok, s) {
  if (s.congelada) return;
  const ordem = s.circulo.map((id) => {
    const p = s.pessoas.find((x) => x.perfil_id === id) || {};
    return { perfil_id: id, nome: p.nome, indice_at: p.indice_dia, indice_anterior: p.indice_anterior };
  });
  await banco(`${REST("fila_dia")}?on_conflict=dia`, {
    method: "POST", headers: json(tok, { Prefer: "resolution=ignore-duplicates,return=minimal" }),
    body: JSON.stringify({ dia: s.hoje, ordem }),
  }).catch(() => {});
}

/**
 * O CLIENTE CHEGOU: registra na roda a quem ele foi (0106). Chamado pelo
 * "Chegou" da pré-venda e pelo atendimento aberto à mão, depois de o
 * atendimento existir.
 *   modo "especifico": o cliente pediu este negociador, ou o agendamento
 *   já era dele — não conta na roda (o Derek: "não conta").
 * Se quem recebeu é a vez, grava a vez (e os pulos); se não é, grava
 * "fora da vez" — a roda não anda, e o gerente vê no registro.
 * Quem recebeu e não foi quem abriu ganha a CHAMADA: o pop-up de "Vou
 * atender / Passar", que vence em três minutos.
 */
async function registrarNaFila(tok, at, modo) {
  try {
    if (!at || String(at.data) !== hojeAqui() || at.atendimento_fim_em) return null;
    // Registrado depois (a pré-venda anotou às 16h quem chegou às 10h):
    // a vez daquela hora já não é a de agora, então não mexe na roda.
    if (!modo && at.chegada_em && Date.now() - Date.parse(at.chegada_em) > 30 * 60000) modo = "ja_atendendo";
    const s = await estadoDaFila(tok, at.id);
    const eu = donoDoToken(tok);
    /* QUEM RECEBEU, pelo id OU pelo nome. O "Chegou" da pré-venda grava
     * só o NOME: `idDePerfil` lê `perfil` com o token de quem chama, e a
     * pré-venda não lê o perfil dos outros (a RLS da 0004) — o id volta
     * nulo. Em 04/11/2026 isso registrou todo cliente da Meiriane como
     * "fora da vez" ("a vez era de TIAGO" para o próprio Tiago), a roda
     * não andou sozinha e a Schell corrigiu à mão a manhã inteira. */
    const quemRecebeu = at.negociador_id ||
      ((s.pessoas.find((p) => at.negociador_nome && p.nomes.indexOf(chaveNome(at.negociador_nome)) >= 0) || {}).perfil_id) || null;
    const nomeDe = (id) => ((s.pessoas.find((p) => p.perfil_id === id) || {}).nome) || at.negociador_nome || null;
    const base = { dia: s.hoje, atendimento_id: at.id, perfil_id: quemRecebeu, nome: nomeDe(quemRecebeu) };
    // A ordem congela no PRIMEIRO cliente, venha ele como vier.
    await congelarOrdem(tok, s);
    if (modo === "especifico" || modo === "ja_atendendo") {
      await gravarEventos(tok, [{ ...base, tipo: "especifico",
        motivo: modo === "ja_atendendo" ? "registrou depois um cliente que já estava atendendo"
          : "o cliente pediu ou já era dele — não conta na fila" }]);
      return { tipo: "especifico" };
    }
    if (s.vez && quemRecebeu && s.vez.quem === quemRecebeu) {
      await congelarOrdem(tok, s);
      const resp = eu && eu === quemRecebeu ? { resposta: "aceitou", respondido_em: new Date().toISOString() } : {};
      const g = await gravarEventos(tok, eventosDaEscolha(s, s.vez, { atendimento_id: at.id, ...resp }));
      return { tipo: "vez", via: s.vez.via, evento: g[g.length - 1] || null };
    }
    const daVez = s.vez ? nomeDe(s.vez.quem) : null;
    await gravarEventos(tok, [{ ...base, tipo: "fora_da_vez",
      motivo: daVez ? `a vez era de ${daVez}` : "ninguém estava na fila" }]);
    return { tipo: "fora_da_vez", vez_era: daVez };
  } catch (e) {
    // A fila é consequência do atendimento: falhar aqui não pode
    // derrubar o "Chegou" com o cliente na frente.
    return { erro: e.message };
  }
}

/**
 * A CHAMADA TERMINOU MAL: passou ou venceu. Quem era perde o cliente e,
 * no horário da loja, ganha um "perdeu atendimento" (o Derek: "se a
 * pessoa não aceitar ou não responder passa a vez e ele perde e ganha
 * um ponto negativo na confiabilidade"). O cliente vai para o próximo
 * da roda, que recebe a chamada.
 */
async function encerrarChamada(tok, s, ev, resposta) {
  const r = await banco(`${REST("fila_evento")}?id=eq.${ev.id}&resposta=is.null`, {
    method: "PATCH", headers: json(tok, { Prefer: "return=representation" }),
    body: JSON.stringify({ resposta, respondido_em: new Date().toISOString() }),
  }).catch(() => null);
  if (!Array.isArray(r) || !r.length) return { ja: true };   // outra tela chegou antes
  if (resposta === "aceitou") return { ok: true };
  if (s.aberto) await banco(`${URL_BASE}/rest/v1/rpc/fila_penalizar`, { method: "POST", headers: json(tok), body: JSON.stringify({ p_evento: ev.id }) }).catch(() => {});
  if (!ev.atendimento_id) return { ok: true };
  // Quem já passou ESTE cliente não volta para ele.
  const passaram = s.eventos.filter((x) => x.atendimento_id === ev.atendimento_id && x.tipo === "vez" && x.resposta && x.resposta !== "aceitou")
    .map((x) => x.perfil_id).concat([ev.perfil_id]);
  const s2 = await estadoDaFila(tok, ev.atendimento_id);
  const prox = s2.F.escolher(s2.est, passaram);
  if (!prox) return { ok: true, sem_proximo: true };
  const nome = ((s2.pessoas.find((p) => p.perfil_id === prox.quem) || {}).nome) || "";
  const ok = await banco(`${URL_BASE}/rest/v1/rpc/fila_repassar`, {
    method: "POST", headers: json(tok), body: JSON.stringify({ p_atendimento: ev.atendimento_id, p_para: prox.quem, p_nome: nome }),
  }).catch(() => false);
  if (ok !== true) return { ok: true, sem_repasse: true };
  await gravarEventos(tok, eventosDaEscolha(s2, prox, { atendimento_id: ev.atendimento_id,
    motivo: `${resposta === "passou" ? "passou" : "não respondeu"}: ${ev.nome || ""}` }));
  return { ok: true, para: nome };
}

async function vez(req, res, tok) {
  const eu = donoDoToken(tok);
  const c = req.method === "POST" ? (await lerCorpo(req)) || {} : {};
  const acao = String(req.query.acao || "");
  const hoje = hojeAqui();

  /* USAR O SISTEMA É ESTAR NA LOJA (27/11/2026, o Marcos: "eu tava mexendo no sistema, tinha acabado de abrir uma
   * conversa com o cliente, e ele deu que eu tava inativo" — fazendo recuperação, perdeu a vez). Só abrir a página e
   * responder o lembrete contavam; agora clicar ou digitar conta também (`ativo`, de cinco em cinco minutos no máximo,
   * pela tela). É o "abriu", com uma diferença: quem respondeu almoço ou pausa continua fora — mexer no celular no
   * almoço não é estar livre para cliente. */
  if (req.method === "POST" && acao === "ativo") {
    if (!eu) return res.status(401).json({ erro: "Sessão expirada. Entre de novo." });
    const sinais = await banco(`${URL_BASE}/rest/v1/rpc/agenda_ultimo_sinal`, { method: "POST", headers: json(tok), body: JSON.stringify({ p_dia: hoje }) })
      .catch(() => []);
    const meu = (sinais || []).find((x) => x.perfil_id === eu);
    if (meu && TIPOS_FORA.indexOf(meu.tipo) >= 0) {
      const pres = await banco(`${REST("presenca")}?select=abriu_em,chegou_em&perfil_id=eq.${eu}&dia=eq.${hoje}`, { headers: cabecalhos(tok) }).catch(() => []);
      const p = (pres || [])[0] || {};
      const antes = Math.max(Date.parse(p.abriu_em) || 0, Date.parse(p.chegou_em) || 0);
      if (Date.parse(meu.ultimo) >= antes) return res.status(200).json({ ok: true, fila: false, pausa: true });
    }
  }
  if (req.method === "POST" && (acao === "abriu" || acao === "ativo")) {
    // Só quem atende entra na fila: abrir o sistema como pré-venda ou
    // financeiro não cria presença nenhuma.
    if (!eu) return res.status(401).json({ erro: "Sessão expirada. Entre de novo." });
    const logins = await banco(`${URL_BASE}/rest/v1/rpc/negociadores_com_login`, { method: "POST", headers: json(tok), body: "{}" });
    if (!(logins || []).some((p) => p.id === eu)) return res.status(200).json({ ok: true, fila: false });
    const atual = await banco(`${REST("presenca")}?select=saida_manual&perfil_id=eq.${eu}&dia=eq.${hoje}`, { headers: cabecalhos(tok) });
    // "Saí" à mão vale até a pessoa dizer que voltou: abrir o sistema em
    // casa à noite não pode pôr ninguém na fila.
    if (Array.isArray(atual) && atual[0] && atual[0].saida_manual) return res.status(200).json({ ok: true, fila: false, saiu: true });
    const agoraIso = new Date().toISOString();
    await banco(`${REST("presenca")}?on_conflict=perfil_id,dia`, {
      method: "POST",
      headers: json(tok, { Prefer: "resolution=merge-duplicates,return=minimal" }),
      body: JSON.stringify({ perfil_id: eu, dia: hoje, abriu_em: agoraIso, saiu_em: null, atualizado_em: agoraIso }),
    });
    return res.status(200).json({ ok: true, fila: true });
  }

  if (req.method === "POST" && (acao === "presente" || acao === "saiu")) {
    const quem = RX_UUID.test(String(c.perfil_id || "")) ? c.perfil_id : eu;
    if (!quem) return res.status(401).json({ erro: "Sessão expirada. Entre de novo." });
    let d;
    if (acao === "presente") {
      // Upsert sem `chegou_em`: quem volta do almoço mantém a hora em
      // que chegou de manhã, e o lugar na roda.
      d = await banco(`${REST("presenca")}?on_conflict=perfil_id,dia`, {
        method: "POST",
        headers: json(tok, { Prefer: "resolution=merge-duplicates,return=representation" }),
        // "Estou na loja" à mão conta como abrir: trinta minutos de fila.
        body: JSON.stringify({ perfil_id: quem, dia: hoje, saiu_em: null, saida_manual: false,
          abriu_em: new Date().toISOString(), atualizado_em: new Date().toISOString() }),
      });
      // "Estou livre" de quem estava fora da fila começa a espera antes da vez (0164). Falha (banco sem a
      // coluna) não derruba a presença.
      if (c.livre && Array.isArray(d) && d.length) {
        await banco(`${REST("presenca")}?perfil_id=eq.${quem}&dia=eq.${hoje}`, { method: "PATCH", headers: json(tok, { Prefer: "return=minimal" }),
          body: JSON.stringify({ livre_em: new Date().toISOString() }) }).catch(() => {});
      }
    } else {
      d = await banco(`${REST("presenca")}?perfil_id=eq.${quem}&dia=eq.${hoje}`, {
        method: "PATCH",
        headers: json(tok, { Prefer: "return=representation" }),
        body: JSON.stringify({ saiu_em: new Date().toISOString(), saida_manual: true, atualizado_em: new Date().toISOString() }),
      });
    }
    // Volta vazio = a RLS recusou: só o gerente marca pelos outros.
    if (!Array.isArray(d) || !d.length) {
      return res.status(acao === "saiu" && quem === eu ? 200 : 403)
        .json(acao === "saiu" && quem === eu ? { ok: true } : { erro: "Só o gerente marca a presença de outra pessoa." });
    }
    return res.status(200).json({ ok: true, presenca: d[0] });
  }

  if (req.method === "POST" && acao === "terminei") {
    const id = String(c.atendimento_id || "");
    if (!RX_UUID.test(id)) return res.status(400).json({ erro: "atendimento_id inválido." });
    /* ENCERRAR O ATENDIMENTO é o que libera para a fila (0106) — mudar o
     * status não libera: quem fechou o carro ainda está na mesa com o
     * cliente assinando papel. O status vai junto quando a pessoa escolhe;
     * sem escolher, vale o que já está, desde que não seja "Cliente na
     * loja" — o Derek: *"cliente na loja não pode ser se já finalizou"*. */
    let st = daLista(c.status, STATUS);
    if (!st) {
      const atual = ((await banco(`${REST("atendimento")}?select=status&id=eq.${id}`, { headers: cabecalhos(tok) })) || [])[0];
      if (atual && atual.status !== "cliente_na_loja") st = atual.status;
    }
    if (!st || st === "cliente_na_loja") return res.status(400).json({ erro: "Escolha como o atendimento ficou." });
    if (st === "consignado" && await semTermoDeConsignacao(tok, id)) return res.status(409).json({ erro: ERRO_SEM_TERMO });
    const d = await banco(`${REST("atendimento")}?id=eq.${id}`, {
      method: "PATCH",
      headers: json(tok, { Prefer: "return=representation" }),
      body: JSON.stringify({ atendimento_fim_em: new Date().toISOString(), status: st }),
    });
    if (!Array.isArray(d) || !d.length) return res.status(403).json({ erro: "Só quem atende (ou o gerente) encerra este atendimento." });
    const estoque = st === "fechado" ? await entrarNoEstoqueAoFechar(tok, id) : undefined;
    const shinkai = await tirarDoShinkaiSeVendeuFora(tok, id, st);
    return res.status(200).json({ ok: true, atendimento: comEmLoja(d[0]), estoque, shinkai });
  }

  /* "ESTOU ATENDENDO ESTE" (0106): a pergunta de quem está fora da fila
   * aponta um atendimento de hoje que foi encerrado cedo demais — ele
   * volta para a mesa, e a pessoa conta como ocupada. */
  if (req.method === "POST" && acao === "voltei_mesa") {
    const id = String(c.atendimento_id || "");
    if (!RX_UUID.test(id)) return res.status(400).json({ erro: "atendimento_id inválido." });
    const d = await banco(`${REST("atendimento")}?id=eq.${id}&data=eq.${hoje}`, {
      method: "PATCH", headers: json(tok, { Prefer: "return=representation" }),
      body: JSON.stringify({ atendimento_fim_em: null }),
    });
    if (!Array.isArray(d) || !d.length) return res.status(403).json({ erro: "Só quem atende (ou o gerente) mexe neste atendimento." });
    return res.status(200).json({ ok: true });
  }

  // A CHAMADA: "Vou atender" ou "Passar a vez".
  if (req.method === "POST" && (acao === "aceitar" || acao === "passar")) {
    const id = String(c.evento_id || "");
    if (!RX_UUID.test(id)) return res.status(400).json({ erro: "evento_id inválido." });
    const s = await estadoDaFila(tok);
    const ev = s.eventos.find((x) => x.id === id);
    if (!ev || ev.tipo !== "vez") return res.status(404).json({ erro: "Chamada não encontrada." });
    if (ev.resposta) return res.status(409).json({ erro: ev.resposta === "aceitou" ? "Já foi aceita." : "Esta chamada já passou para o próximo." });
    const perfil = await banco(`${URL_BASE}/rest/v1/perfil?select=papel&id=eq.${eu}`, { headers: cabecalhos(tok) });
    const gerente = !!(perfil && perfil[0] && perfil[0].papel === "gerente");
    if (ev.perfil_id !== eu && !gerente) return res.status(403).json({ erro: "A chamada é de outra pessoa." });
    const r = await encerrarChamada(tok, s, ev, acao === "aceitar" ? "aceitou" : "passou");
    return res.status(200).json({ ok: true, ...r, atendimento_id: ev.atendimento_id });
  }

  /* O TRANSBORDO (0144) — só o gerente:
   *   acao=transbordo        { perfil_id, modo: dentro | fora | auto }
   *   acao=transbordo-config { ligado, abaixo (fração), minimo, dia_de, dia_ate } */
  if (req.method === "POST" && (acao === "transbordo" || acao === "transbordo-config" || acao === "espera-config")) {
    const perfil = await banco(`${URL_BASE}/rest/v1/perfil?select=papel&id=eq.${eu}`, { headers: cabecalhos(tok) });
    if (!(perfil && perfil[0] && perfil[0].papel === "gerente")) return res.status(403).json({ erro: "Só o gerente mexe no transbordo." });
    // A espera depois de ficar livre (0164): minutos, de 0 (desligada) a 60.
    if (acao === "espera-config") {
      const m = Number(c.minutos);
      if (!(Number.isInteger(m) && m >= 0 && m <= 60)) return res.status(400).json({ erro: "A espera vai de 0 a 60 minutos." });
      const r = await banco(`${REST("config_loja")}?id=gt.0`, { method: "PATCH", headers: json(tok, { Prefer: "return=representation" }),
        body: JSON.stringify({ fila_espera_livre_min: m }) });
      if (!Array.isArray(r) || !r.length) return res.status(403).json({ erro: "O banco não gravou a configuração." });
      return res.status(200).json({ ok: true });
    }
    if (acao === "transbordo") {
      const quem = String(c.perfil_id || "");
      if (!RX_UUID.test(quem)) return res.status(400).json({ erro: "perfil_id inválido." });
      const modo = String(c.modo || "");
      if (modo === "auto") {
        await banco(`${REST("fila_transbordo")}?perfil_id=eq.${quem}`, { method: "DELETE", headers: cabecalhos(tok) });
      } else if (modo === "dentro" || modo === "fora") {
        await banco(`${REST("fila_transbordo")}?on_conflict=perfil_id`, {
          method: "POST", headers: json(tok, { Prefer: "resolution=merge-duplicates,return=minimal" }),
          body: JSON.stringify({ perfil_id: quem, modo, motivo: texto(c.motivo) || null, por: eu, em: new Date().toISOString() }),
        });
      } else return res.status(400).json({ erro: "Modo desconhecido." });
      return res.status(200).json({ ok: true });
    }
    const num = (v) => (v === "" || v == null ? null : Number(v));
    const abaixo = num(c.abaixo), minimo = num(c.minimo), de = num(c.dia_de), ate = num(c.dia_ate);
    if (abaixo == null || !(abaixo > 0 && abaixo < 1)) return res.status(400).json({ erro: "A conversão de corte vai de 1% a 99%." });
    if (minimo != null && !(minimo >= 0 && minimo <= 500)) return res.status(400).json({ erro: "Mínimo de atendimentos inválido." });
    for (const d of [de, ate]) if (d != null && !(Number.isInteger(d) && d >= 1 && d <= 31)) return res.status(400).json({ erro: "O dia do mês vai de 1 a 31." });
    const r = await banco(`${REST("config_loja")}?id=gt.0`, {
      method: "PATCH", headers: json(tok, { Prefer: "return=representation" }),
      body: JSON.stringify({ transbordo_base: c.base === "agora" ? "agora" : "ontem", transbordo_auto: !!c.ligado, transbordo_abaixo: abaixo, transbordo_minimo: minimo == null ? 0 : minimo, transbordo_dia_de: de, transbordo_dia_ate: ate }),
    });
    if (!Array.isArray(r) || !r.length) return res.status(403).json({ erro: "O banco não gravou a configuração." });
    return res.status(200).json({ ok: true });
  }

  /* A CORREÇÃO DO GERENTE (o Derek: "ele precisa poder corrigir"):
   *   vez      — a vez passa a ser de alguém (a roda anda daí);
   *   devolver — devolve uma vez a quem perdeu sem dever;
   *   tirar    — desfaz um "devolver" (tira a vez devida mais recente);
   *   estornar — desfaz o "perdeu atendimento" de uma chamada. */
  if (req.method === "POST" && acao === "corrigir") {
    const perfil = await banco(`${URL_BASE}/rest/v1/perfil?select=papel&id=eq.${eu}`, { headers: cabecalhos(tok) });
    if (!(perfil && perfil[0] && perfil[0].papel === "gerente")) return res.status(403).json({ erro: "Só o gerente corrige a fila." });
    const tipo = String(c.tipo || "");
    if (tipo === "estornar") {
      if (!RX_UUID.test(String(c.evento_id || ""))) return res.status(400).json({ erro: "evento_id inválido." });
      const ok = await banco(`${URL_BASE}/rest/v1/rpc/fila_estornar`, { method: "POST", headers: json(tok), body: JSON.stringify({ p_evento: c.evento_id }) });
      return res.status(200).json({ ok: ok === true });
    }
    /* A ORDEM DO DIA, À MÃO (01/12/2026, o Derek: "ordem de atendimento
     * negociadores. precisa ser editável pelos gerentes"). A lista nova
     * substitui a congelada (fila_dia); quem chegar depois continua
     * entrando no fim. A roda não pula: o ponteiro fica em quem estava. */
    if (tipo === "ordem") {
      const s = await estadoDaFila(tok);
      const ids = Array.isArray(c.ordem) ? c.ordem.map(String) : [];
      const doDia = s.circulo.slice();
      const iguais = ids.length === doDia.length && new Set(ids).size === ids.length && ids.every((id) => doDia.indexOf(id) >= 0);
      if (!iguais) return res.status(409).json({ erro: "A fila mudou enquanto você editava. Abra de novo e mova outra vez." });
      const antes = s.congelada || [];
      const ordem = ids.map((id) => {
        const p = s.pessoas.find((x) => x.perfil_id === id) || {};
        const v = antes.find((x) => x.perfil_id === id) || {};
        return { perfil_id: id, nome: p.nome, indice_at: v.indice_at != null ? v.indice_at : p.indice_dia,
          indice_anterior: v.indice_anterior != null ? v.indice_anterior : p.indice_anterior, manual: true };
      });
      const r = await banco(`${REST("fila_dia")}?on_conflict=dia`, {
        method: "POST", headers: json(tok, { Prefer: "resolution=merge-duplicates,return=representation" }),
        body: JSON.stringify({ dia: s.hoje, ordem }),
      });
      if (!Array.isArray(r) || !r.length) return res.status(403).json({ erro: "O banco não gravou a ordem." });
      // O registro diz quem mexeu (0192). Sem a migração, a ordem vale do mesmo jeito.
      await gravarEventos(tok, [{ dia: s.hoje, tipo: "ordem", motivo: texto(c.motivo) || ("ordem: " + ordem.map((o) => o.nome).join(", ")) }]).catch(() => {});
      return res.status(200).json({ ok: true });
    }
    const quem = String(c.perfil_id || "");
    if (!RX_UUID.test(quem)) return res.status(400).json({ erro: "perfil_id inválido." });
    const s = await estadoDaFila(tok);
    const p = s.pessoas.find((x) => x.perfil_id === quem);
    if (!p) return res.status(404).json({ erro: "Essa pessoa não está na lista de quem atende." });
    if (tipo === "vez") {
      await congelarOrdem(tok, s);
      await gravarEventos(tok, [{ dia: s.hoje, tipo: "correcao", perfil_id: quem, nome: p.nome, prox: quem, motivo: texto(c.motivo) || "o gerente pôs a vez aqui" }]);
    } else if (tipo === "devolver") {
      await gravarEventos(tok, [{ dia: s.hoje, tipo: "credito", perfil_id: quem, nome: p.nome, motivo: texto(c.motivo) || "o gerente devolveu a vez" }]);
    } else if (tipo === "tirar") {
      // Desfaz um "devolver" a mais: tira a vez devida mais recente.
      if (!((s.est.creditos[quem] || []).length)) return res.status(409).json({ erro: `${p.nome} não deve nenhuma vez.` });
      await gravarEventos(tok, [{ dia: s.hoje, tipo: "credito", via: "tirar", perfil_id: quem, nome: p.nome, motivo: texto(c.motivo) || "o gerente tirou uma vez devida" }]);
    } else return res.status(400).json({ erro: "Correção desconhecida." });
    return res.status(200).json({ ok: true });
  }

  if (req.method !== "GET") {
    res.setHeader("Allow", "GET, POST");
    return res.status(405).json({ erro: "Use GET ou POST." });
  }

  let s = await estadoDaFila(tok);
  // A CHAMADA QUE VENCEU é resolvida por quem ler primeiro — qualquer
  // tela da equipe. Não há rotina: as telas leem de 20 em 20 segundos.
  const vencidas = s.eventos.filter((e) => e.tipo === "vez" && !e.resposta && e.atendimento_id &&
    s.agora - Date.parse(e.criado_em) > s.F.PRAZO_CHAMADA_MS);
  if (vencidas.length) {
    for (const ev of vencidas) await encerrarChamada(tok, s, ev, "expirou").catch(() => {});
    s = await estadoDaFila(tok);
  }

  const nomeDe = (id) => ((s.pessoas.find((p) => p.perfil_id === id) || {}).nome) || "";
  const deve = (id) => (s.est.creditos[id] || []).length;
  const pessoa = (p) => ({
    ...p, deve_vez: deve(p.perfil_id),
    vez_devida_em: deve(p.perfil_id) && p.fim_ultimo ? new Date(p.fim_ultimo + s.F.ESPERA_CREDITO_MS).toISOString() : null,
  });
  const ordem = s.circulo.map((id) => pessoa(s.pessoas.find((p) => p.perfil_id === id)));
  const chamadas = s.eventos.filter((e) => e.tipo === "vez" && !e.resposta && e.atendimento_id).map((e) => {
    const a = s.ats.find((x) => x.id === e.atendimento_id) || {};
    return { id: e.id, perfil_id: e.perfil_id, nome: e.nome, desde: e.criado_em, atendimento_id: e.atendimento_id,
      cliente: a.cliente_nome || "", carro: a.carro_descricao || "",
      vence_em: new Date(Date.parse(e.criado_em) + s.F.PRAZO_CHAMADA_MS).toISOString() };
  });

  return res.status(200).json({
    dia: s.hoje, competencia: s.mes.comp, aberto: s.aberto,
    congelada_em: s.congelada ? true : false,
    ordem_manual: !!(s.congelada && s.congelada.some((x) => x.manual)),
    transbordo_cfg: s.tbCfg,
    ordem,
    vez: s.vez ? s.vez.quem : null, vez_via: s.vez ? s.vez.via : null,
    segundo: s.segundo ? s.segundo.quem : null,
    ponteiro: s.ponteiro, ponteiro_nome: nomeDe(s.ponteiro),
    chamadas,
    eventos: await (async () => {
      // Quem corrigiu aparece no registro: correção anônima não responde
      // "por que a vez pulou fulano" (04/11/2026, o Marcos). Só o gerente
      // lê o perfil dos outros; para o resto, fica sem o nome.
      const ult = s.eventos.slice(-80).reverse();
      const ids = Array.from(new Set(ult.filter((e) => e.tipo === "correcao" || e.tipo === "credito" || e.tipo === "ordem").map((e) => e.por).filter(Boolean)));
      let nomes = {};
      if (ids.length) {
        const l = await banco(`${URL_BASE}/rest/v1/perfil?select=id,nome&id=in.(${ids.join(",")})`, { headers: cabecalhos(tok) }).catch(() => []);
        (l || []).forEach((x) => { nomes[x.id] = x.nome; });
      }
      return ult.map((e) => ({ ...e, por_nome: nomes[e.por] || null }));
    })(),
    // Quem atende e não passou pela loja hoje (ou não está na fila).
    ausentes: s.pessoas.filter((p) => !p.presente).map(pessoa).sort((a, b) => String(a.nome).localeCompare(String(b.nome), "pt-BR")),
    eu,
  });
}

async function leads(req, res, tok) {
  const base = REST("lead");
  const cabJson = json(tok);

  /* O RELATÓRIO DE LEADS DO PERÍODO (10/11/2026, o Derek: "como faz para
   * puxar o relatório de leads de outubro… precisava em Excel"). Todos os
   * leads que ENTRARAM entre `de` e `ate` (dia de Joinville), com o número
   * de WhatsApp e o anúncio de onde vieram, o agendamento, se vieram e como
   * o atendimento terminou. Em páginas de 1.000 — o teto do PostgREST. A
   * tela monta a planilha. */
  /* A RECUPERAÇÃO DE LEADS ANTIGOS (0153, 12/11/2026, o Derek: "listas de
   * ações para os negociadores ligarem dos celulares deles… o gestor designe
   * tais leads de tal período em tal fase para tal negociador… dividir
   * igualmente ou mais pra um do que pra outros").
   *   GET  acao=recup-previa   ?de&ate&fases=a,b&origens=x,y&livres=1  quantos o filtro pega (gerente)
   *   POST acao=recup-distribuir { de, ate, fases, origens, livres, limite, pesos: [{perfil_id, nome, peso}] }
   *   POST acao=recup-devolver   { perfil_id } ou { ids } — tira a designação (gerente)
   *   GET  acao=recup-lista      ?perfil=<id>|* — os leads de quem recupera, e o placar
   * As FASES são as colunas do quadro (decisão 51): novo, agendar (em contato
   * sem retorno), futuro (com retorno marcado), nao_veio, perdido. Quem já tem
   * hora marcada ou veio fica de fora: não é recuperação. */
  const acaoRec = String(req.query.acao || "");
  if (acaoRec.indexOf("recup-") === 0) {
    const eu = donoDoToken(tok);
    const pf = (await banco(`${REST("perfil")}?select=id,nome,papel&id=eq.${eu}`, { headers: cabecalhos(tok) }) || [])[0] || {};
    const gerente = pf.papel === "gerente";
    const filtroRec = (q) => {
      const f = ["excluido_em=is.null", "atendimento_id=is.null", "status=not.in.(agendado,confirmado,compareceu)"];
      if (/^\d{4}-\d{2}-\d{2}$/.test(String(q.de || ""))) f.push(`criado_em=gte.${q.de}T00:00:00-03:00`);
      if (/^\d{4}-\d{2}-\d{2}$/.test(String(q.ate || ""))) f.push(`criado_em=lte.${q.ate}T23:59:59-03:00`);
      const fases = String(q.fases || "").split(",").filter(Boolean);
      const ors = [];
      fases.forEach((x) => {
        if (x === "novo") ors.push("and(status.eq.novo,proximo_contato.is.null)");
        if (x === "agendar") ors.push("and(status.eq.em_contato,proximo_contato.is.null)");
        if (x === "futuro") ors.push("and(status.in.(novo,em_contato),proximo_contato.not.is.null)");
        if (x === "nao_veio") ors.push("status.eq.nao_compareceu");
        if (x === "perdido") ors.push("status.eq.perdido");
      });
      // Os dois "ou" (a fase e a região) vão num "e" só: o PostgREST não soma dois or= na mesma consulta.
      const grupos = [];
      if (ors.length) grupos.push(`or(${ors.join(",")})`);
      if (String(q.foraRegiao || "") !== "1") grupos.push("or(fora_regiao.is.null,fora_regiao.is.false)");
      if (grupos.length) f.push(`and=(${grupos.join(",")})`);
      const origens = String(q.origens || "").split(",").filter((x) => /^[a-z_]+$/.test(x));
      if (origens.length) f.push(`origem=in.(${origens.join(",")})`);
      if (String(q.livres || "") === "1" || q.livres === true) f.push("recuperador_id=is.null");
      return f.join("&");
    };
    const lerTodos = async (sel, f, teto) => {
      const out = [];
      for (let pg = 0; pg < Math.ceil((teto || 5000) / 1000); pg++) {
        const l = await banco(`${base}?select=${sel}&${f}&order=criado_em.desc&offset=${pg * 1000}&limit=1000`, { headers: cabecalhos(tok) });
        (l || []).forEach((x) => out.push(x));
        if (!l || l.length < 1000) break;
      }
      return out;
    };
    /* QUEM JÁ VEIO À LOJA NÃO É LEAD A RECUPERAR (01/12/2026, o Derek: "os que já vieram viram FLUXO e devem entrar
     * na RECUPERAÇÃO normal, não na de leads"). Veio = o lead tem atendimento ligado, ou o telefone dele (DDD + oito
     * últimos) já teve atendimento. Devolve, por telefone, a hora do PRIMEIRO atendimento. */
    const atendidosPorFone = async () => {
      const m = {};
      for (let pg = 0; pg < 10; pg++) {
        const l = await banco(`${REST("atendimento")}?select=cliente_telefone,criado_em&cliente_telefone=not.is.null&order=criado_em.asc&offset=${pg * 1000}&limit=1000`, { headers: cabecalhos(tok) });
        (l || []).forEach((a) => { const k = chaveFone(a.cliente_telefone); if (k && !m[k]) m[k] = a.criado_em; });
        if (!l || l.length < 1000) break;
      }
      return m;
    };
    const jaVeio = (l, porFone) => !!l.atendimento_id || !!porFone[chaveFone(l.telefone)];

    if (req.method === "GET" && acaoRec === "recup-previa") {
      if (!gerente) return res.status(403).json({ erro: "Só o gerente distribui leads." });
      const [ls0, porFone] = await Promise.all([lerTodos("id,status,recuperador_id,telefone,atendimento_id", filtroRec(req.query), 10000), atendidosPorFone()]);
      const ls = ls0.filter((l) => !jaVeio(l, porFone));
      const comFone = ls.filter((l) => String(l.telefone || "").replace(/\D/g, "").length >= 10);
      return res.status(200).json({ total: comFone.length, sem_telefone: ls.length - comFone.length,
        ja_designados: comFone.filter((l) => l.recuperador_id).length, ja_vieram: ls0.length - ls.length });
    }

    if (req.method === "POST" && acaoRec === "recup-distribuir") {
      if (!gerente) return res.status(403).json({ erro: "Só o gerente distribui leads." });
      const c = await lerCorpo(req) || {};
      const pesos = (Array.isArray(c.pesos) ? c.pesos : []).filter((p) => RX_UUID.test(String(p.perfil_id || "")) && Number(p.peso) > 0)
        .map((p) => ({ perfil_id: p.perfil_id, nome: texto(p.nome) || "", peso: Number(p.peso) }));
      if (!pesos.length) return res.status(400).json({ erro: "Escolha ao menos um negociador." });
      const q = { de: c.de, ate: c.ate, fases: (c.fases || []).join(","), origens: (c.origens || []).join(","), livres: c.livres ? "1" : "", foraRegiao: c.foraRegiao ? "1" : "" };
      const porFone = await atendidosPorFone();
      let ls = (await lerTodos("id,telefone,criado_em,atendimento_id", filtroRec(q), 10000))
        .filter((l) => String(l.telefone || "").replace(/\D/g, "").length >= 10 && !jaVeio(l, porFone));
      const limite = Number(c.limite) > 0 ? Math.floor(Number(c.limite)) : 0;
      if (limite) ls = ls.slice(0, limite);
      if (!ls.length) return res.status(409).json({ erro: "Nenhum lead com telefone neste filtro." });
      // Roda com pesos (a "suave"): cada um recebe na proporção do peso, e os
      // leads mais novos e os mais velhos se misturam entre todos.
      const tot = pesos.reduce((t, p) => t + p.peso, 0);
      const atual = pesos.map(() => 0); const de = pesos.map(() => []);
      ls.forEach((l) => {
        pesos.forEach((p, i) => { atual[i] += p.peso; });
        let m = 0; atual.forEach((v, i) => { if (v > atual[m]) m = i; });
        atual[m] -= tot; de[m].push(l.id);
      });
      const lote = ((await banco(REST("recuperacao_lote"), { method: "POST", headers: json(tok, { Prefer: "return=representation" }),
        body: JSON.stringify({ descricao: texto(c.descricao) || null, filtro: q, divisao: pesos.map((p, i) => ({ ...p, qtd: de[i].length })), total: ls.length }) })) || [])[0];
      const agora = new Date().toISOString();
      for (let i = 0; i < pesos.length; i++) {
        for (let k = 0; k < de[i].length; k += 120) {
          const ids = de[i].slice(k, k + 120);
          await banco(`${base}?id=in.(${ids.join(",")})`, { method: "PATCH", headers: json(tok),
            body: JSON.stringify({ recuperador_id: pesos[i].perfil_id, recuperador_nome: pesos[i].nome, recuperacao_em: agora, recuperacao_lote: lote ? lote.id : null }) });
        }
      }
      return res.status(200).json({ ok: true, total: ls.length, divisao: pesos.map((p, i) => ({ nome: p.nome, qtd: de[i].length })) });
    }

    if (req.method === "POST" && acaoRec === "recup-devolver") {
      if (!gerente) return res.status(403).json({ erro: "Só o gerente tira leads de alguém." });
      const c = await lerCorpo(req) || {};
      const limpa = JSON.stringify({ recuperador_id: null, recuperador_nome: null, recuperacao_em: null, recuperacao_lote: null });
      if (RX_UUID.test(String(c.perfil_id || ""))) {
        // Só os que ainda estão por recuperar: quem já agendou ou veio fica com o crédito de quem trouxe.
        await banco(`${base}?recuperador_id=eq.${c.perfil_id}&status=not.in.(agendado,confirmado,compareceu)`, { method: "PATCH", headers: json(tok), body: limpa });
      } else if (Array.isArray(c.ids) && c.ids.every((x) => RX_UUID.test(String(x)))) {
        await banco(`${base}?id=in.(${c.ids.join(",")})`, { method: "PATCH", headers: json(tok), body: limpa });
      } else return res.status(400).json({ erro: "Diga de quem ou quais." });
      return res.status(200).json({ ok: true });
    }

    if (req.method === "GET" && acaoRec === "recup-lista") {
      const quem = String(req.query.perfil || eu);
      if (quem !== eu && !gerente) return res.status(403).json({ erro: "Cada um vê a própria lista." });
      const sel = "id,nome,telefone,carro,cidade,origem,status,criado_em,agendado_para,proximo_contato,observacoes,ligacoes,ultima_ligacao_em," +
        "recuperador_id,recuperador_nome,recuperacao_em,recuperacao_tocado_em,agendado_por_nome,agendado_em,atendimento_id," +
        "atendimento:atendimento_id(data,chegada_em,status,negociador_nome,criado_em)";
      const f = quem === "*" ? "recuperador_id=not.is.null&excluido_em=is.null" : `recuperador_id=eq.${quem}&excluido_em=is.null`;
      const [ls1, porFone] = await Promise.all([lerTodos(sel, f, 6000), atendidosPorFone()]);
      // Quem já tinha vindo à loja ANTES de ser designado sai da lista e do placar: é da Recuperação normal (o
      // atendimento dele). O que veio DEPOIS, pelo agendamento da recuperação, fica — é o resultado dela.
      const ls = ls1.filter((l) => {
        const desde = l.recuperacao_em || "";
        const at = l.atendimento && l.atendimento.criado_em;
        const fone = porFone[chaveFone(l.telefone)];
        if (l.atendimento_id && at && at >= desde) return true;
        if (l.atendimento_id) return false;
        return !fone;
      });
      // O placar, por pessoa: designados, procurados, agendados, vieram.
      const placar = {};
      ls.forEach((l) => {
        const k = l.recuperador_id;
        const p = placar[k] || (placar[k] = { perfil_id: k, nome: l.recuperador_nome || "", designados: 0, procurados: 0, agendados: 0, vieram: 0, a_fazer: 0, faltando: 0 });
        p.designados += 1;
        const desde = l.recuperacao_em || "";
        // Trabalhado: alguém ligou, mandou WhatsApp, anotou ou mexeu nele depois da designação (0156).
        const tocado = (l.recuperacao_tocado_em && l.recuperacao_tocado_em >= desde) || (l.ultima_ligacao_em && l.ultima_ligacao_em >= desde);
        if (tocado) p.procurados += 1;
        if (l.status === "agendado" || l.status === "confirmado") p.agendados += 1;
        else if (l.status === "compareceu") p.vieram += 1;
        else { p.faltando += 1; if (!tocado) p.a_fazer += 1; }
      });
      return res.status(200).json({ leads: quem === "*" ? [] : ls, placar: Object.values(placar), gerente });
    }
    return res.status(405).json({ erro: "Ação desconhecida." });
  }

  /* DE QUEM É ESTE TELEFONE (12/11/2026, o Derek: "quando for o mesmo
   * telefone que um lead ele avisar — esse telefone é de um lead tal,
   * agendado ou não"). DDD + oito últimos, a chave do funil. */
  if (req.method === "GET" && String(req.query.acao || "") === "do-telefone") {
    const k = chaveFone(String(req.query.telefone || ""));
    if (!k) return res.status(200).json({ leads: [] });
    const pad = "*" + k.slice(-8).split("").join("*") + "*";
    const ls = await banco(`${base}?select=id,nome,telefone,carro,status,origem,agendado_para,agendado_por_nome,atendimento_id,criado_em` +
      `&excluido_em=is.null&telefone=like.${encodeURIComponent(pad)}&order=criado_em.desc&limit=10`, { headers: cabecalhos(tok) }) || [];
    return res.status(200).json({ leads: ls.filter((l) => chaveFone(l.telefone) === k) });
  }
  if (req.method === "GET" && String(req.query.acao || "") === "candidatos") {
    const aid = String(req.query.atendimento_id || "");
    if (!RX_UUID.test(aid)) return res.status(400).json({ erro: "atendimento_id inválido." });
    const at = (await banco(`${REST("atendimento")}?select=id,data,cliente_nome,cliente_telefone&id=eq.${aid}`, { headers: cabecalhos(tok) }) || [])[0];
    if (!at) return res.status(404).json({ erro: "Atendimento não encontrado." });
    const q = String(req.query.q || "").trim().replace(/[,()*]/g, " ");
    const sel = "id,nome,telefone,carro,status,origem,agendado_para,agendado_por_nome,criado_em,atendimento_id";
    let ls;
    if (q.length >= 2) {
      const dig = q.replace(/\D/g, "");
      const f = dig.length >= 4 ? `telefone.like.*${dig.slice(-8).split("").join("*")}*` : `nome.ilike.*${encodeURIComponent(q)}*`;
      ls = await banco(`${base}?select=${sel}&excluido_em=is.null&or=(${f})&order=criado_em.desc&limit=30`, { headers: cabecalhos(tok) });
    } else {
      // Sem busca: os de hora marcada perto do dia do atendimento, mais o do mesmo telefone.
      const d0 = new Date(Date.parse(at.data || hojeAqui()) - 7 * 86400000).toISOString().slice(0, 10);
      const d1 = new Date(Date.parse(at.data || hojeAqui()) + 2 * 86400000).toISOString().slice(0, 10);
      ls = await banco(`${base}?select=${sel}&excluido_em=is.null&atendimento_id=is.null&status=in.(agendado,confirmado,nao_compareceu)` +
        `&agendado_para=gte.${d0}&agendado_para=lt.${d1}&order=agendado_para.desc&limit=80`, { headers: cabecalhos(tok) });
      const k = chaveFone(at.cliente_telefone);
      if (k) {
        const pf = await banco(`${base}?select=${sel}&excluido_em=is.null&telefone=like.${encodeURIComponent("*" + k.slice(-8).split("").join("*") + "*")}&limit=10`, { headers: cabecalhos(tok) }).catch(() => []);
        (pf || []).filter((l) => chaveFone(l.telefone) === k).forEach((l) => { if (!(ls || []).some((x) => x.id === l.id)) (ls = ls || []).unshift({ ...l, mesmo_telefone: true }); });
      }
    }
    return res.status(200).json({ leads: (ls || []).filter((l) => !l.atendimento_id || l.atendimento_id === aid) });
  }
  if (req.method === "GET" && String(req.query.acao || "") === "relatorio") {
    const de = String(req.query.de || ""), ate = String(req.query.ate || "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(de) || !/^\d{4}-\d{2}-\d{2}$/.test(ate)) return res.status(400).json({ erro: "Período inválido." });
    const sel = "id,nome,telefone,carro,cidade,origem,status,criado_em,agendado_para,agendado_por_nome,negociador_nome,prospector_nome," +
      "proximo_contato,ligacoes,fora_regiao,excluido_em,excluido_motivo,observacoes," +
      "atendimento(data,status,negociador_nome,chegada_em),wa_conversa(anuncio,primeira_em,wa_canal(nome))";
    const todos = [];
    for (let pag = 0; pag < 20; pag++) {
      const l = await banco(`${base}?select=${sel}&criado_em=gte.${de}T00:00:00-03:00&criado_em=lt.${ate}T23:59:59.999-03:00` +
        `&order=criado_em.asc&offset=${pag * 1000}&limit=1000`, { headers: cabecalhos(tok) });
      (l || []).forEach((x) => todos.push(x));
      if (!l || l.length < 1000) break;
    }
    return res.status(200).json({ leads: todos });
  }

  if (req.method === "GET") {
    const f = [];
    const fila = String(req.query.fila || "funil");
    // "O que eu tenho para ligar neste dia" — é o que leva o lead para
    // a agenda do Meu dia sem virar linha na tabela `agenda`.
    const proximo = String(req.query.proximo || "");
    const st = String(req.query.status || "");
    if (LEAD_STATUS.indexOf(st) >= 0) f.push(`status=eq.${st}`);
    // A agenda é o que tem hora marcada e ainda não foi resolvido; o
    // funil é o resto. Separar aqui evita a tela filtrar 500 linhas
    // para mostrar 8.
    /* A SEMANA DA AGENDA, além do que está em aberto (23/10/2026, o
     * Derek: *"mostrar que confirmou, outro que veio e outro que
     * fechou… e o cliente que não veio e não remarcou ainda do que não
     * veio mas já remarcou"*). Quem VEIO tem a hora marcada guardada e
     * o atendimento ligado — o estado dele diz se fechou. Quem NÃO
     * VEIO perde a data no lead (decisão 51), mas o horário perdido
     * fica em `remarcacoes` com `nao_veio` — é de lá que a grade o
     * desenha no lugar onde estava. */
    if (fila === "semana") {
      const de = data(req.query.de), ate = data(req.query.ate);
      if (!de || !ate) return res.status(400).json({ erro: "Informe de e ate." });
      /* QUEM VEIO aparece no dia em que VEIO (12/11/2026: o Diego, agendado
       * para sexta às 15h, chegou na quinta e a agenda o mostrava "veio" na
       * sexta). Entram os com horário nesta semana e os que chegaram nesta
       * semana; a tela desenha pela chegada. */
      const [vieramH, faltaram, vieramC] = await Promise.all([
        banco(`${base}?select=${CAMPOS_LEAD},atendimento:atendimento_id(status,data,chegada_em,criado_em)&status=eq.compareceu&excluido_em=is.null` +
              `&agendado_para=gte.${de}T00:00:00&agendado_para=lte.${ate}T23:59:59&limit=300`, { headers: cabecalhos(tok) }),
        banco(`${base}?select=${CAMPOS_LEAD}&excluido_em=is.null&remarcacoes=cs.${encodeURIComponent('[{"nao_veio":true}]')}` +
              `&order=atualizado_em.desc&limit=500`, { headers: cabecalhos(tok) }),
        banco(`${base}?select=${CAMPOS_LEAD},atendimento:atendimento_id!inner(status,data,chegada_em,criado_em)&status=eq.compareceu&excluido_em=is.null` +
              `&atendimento.data=gte.${de}&atendimento.data=lte.${ate}&limit=300`, { headers: cabecalhos(tok) }).catch(() => []),
      ]);
      const naSemana = (t) => { const d = String(t || "").slice(0, 10); return d >= de && d <= ate; };
      const vieram = (vieramH || []).concat((vieramC || []).filter((l) => !(vieramH || []).some((x) => x.id === l.id)));
      return res.status(200).json({
        vieram,
        faltaram: (faltaram || []).filter((l) => (l.remarcacoes || []).some((r) => r && r.nao_veio && naSemana(r.de))),
      });
    }
    if (fila === "agenda") f.push("status=in.(agendado,confirmado)");
    // **Perdido tem fila própria, e não é lixeira.** É onde se confere
    // se o cliente foi mesmo embora — vendeu fora, ou não tem
    // interesse no negócio — e de onde ele volta se mudar de ideia.
    else if (fila === "perdidos") f.push("status=eq.perdido");
    // **`nao_compareceu` entra no funil, e isso era um vazamento.** A
    // fila da agenda só mostra `agendado` e `confirmado`; ao marcar
    // "não veio" o lead saía dos dois e não entrava em lista nenhuma —
    // sumia do sistema com o cliente ainda por atender. O Derek viu em
    // 15/09/2026. Quem não veio é justamente quem precisa de ligação.
    else if (fila === "funil" && !f.length) f.push("status=in.(novo,em_contato,nao_compareceu)");
    /* O EXCLUÍDO SAI DE TODA FILA, menos da dele.
     *
     * **Esconder, não apagar** (0060): lead é a origem do funil, e
     * linha que some leva junto a conversão do canal e o histórico de
     * quem já falou com a loja. Número que muda sozinho, sem ninguém
     * saber por quê, é número que deixa de ser lido. */
    if (fila === "excluidos") f.push("excluido_em=not.is.null");
    else f.push("excluido_em=is.null");
    const de = data(req.query.de), ate = data(req.query.ate);
    if (de) f.push(`agendado_para=gte.${de}T00:00:00`);
    if (ate) f.push(`agendado_para=lte.${ate}T23:59:59`);
    const q = String(req.query.q || "").trim().replace(/[(),*]/g, " ").trim();
    if (q) {
      /* O TELEFONE CASA PELOS DÍGITOS, com curinga entre eles. O lead
       * guarda "(47) 9159-6011" ou "47991596011" conforme quem digitou,
       * e `ilike` compara texto: "47 9159" não acharia nenhum dos dois.
       * `*4*7*9*1*5*9*` casa a sequência com qualquer formatação no
       * meio. É um superconjunto — pode trazer um número com os mesmos
       * dígitos espalhados —, e a tela refaz o corte exato; aqui só
       * importa não deixar de trazer quem existe. */
      const dig = q.replace(/\D/g, "");
      const tel = dig.length >= 3 ? `,telefone.ilike.*${dig.split("").join("*")}*` : "";
      f.push(`or=(nome.ilike.*${q}*,telefone.ilike.*${q}*,carro.ilike.*${q}*${tel})`);
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(proximo)) f.push(`proximo_contato=eq.${proximo}`);
    const ordem = fila === "agenda" ? "agendado_para.asc"
      : fila === "excluidos" ? "excluido_em.desc" : "criado_em.desc";
    const url = `${base}?select=${CAMPOS_LEAD}&order=${ordem}&limit=300${f.length ? `&${f.join("&")}` : ""}`;
    const lista = await banco(url, { headers: cabecalhos(tok) });
    return res.status(200).json({ leads: lista || [] });
  }

  /* EXCLUIR E DESFAZER.
   *
   * **A justificativa é obrigatória**, e é ela que separa limpeza de
   * faxina: sem motivo escrito, "excluir" vira o botão que se aperta
   * para tirar da tela — a mesma armadilha que o motivo de "perdido"
   * evita (decisão 27). Com o motivo, dá para responder depois se o
   * que se exclui é engano de digitação ou cliente difícil.
   *
   * **Quem excluiu é carimbado pelo servidor**, do token: a tela não
   * escolhe o nome (mesma regra da 0008).
   */
  /* A LIGAÇÃO É CONTADA PELO BOTÃO, nunca digitada.
   *
   * Ninguém anota "foi a terceira" com o telefone na orelha; o que se
   * faz é apertar ligar. Campo digitado aqui ficaria em branco como
   * todo campo que se pede para preencher depois.
   *
   * **Conta tentativa, não conversa** — o sistema não sabe se
   * atenderam, e fingir que sabe seria pior. "4ª call" quer dizer que
   * se tentou quatro vezes, que é exatamente o que faz decidir se
   * vale a quinta.
   */
  if (req.method === "POST" && String(req.query.acao || "") === "ligacao") {
    const id = String(req.query.id || "");
    if (!RX_UUID.test(id)) return res.status(400).json({ erro: "id inválido." });
    const atual = (await banco(`${base}?select=ligacoes&id=eq.${id}`, { headers: cabecalhos(tok) }) || [])[0];
    if (!atual) return res.status(404).json({ erro: "Lead não encontrado." });
    const r = await banco(`${base}?id=eq.${id}`, {
      method: "PATCH", headers: json(tok, { Prefer: "return=representation" }),
      body: JSON.stringify({ ligacoes: (Number(atual.ligacoes) || 0) + 1, ultima_ligacao_em: new Date().toISOString(), recuperacao_tocado_em: new Date().toISOString() }),
    });
    const linha = (Array.isArray(r) ? r[0] : r) || null;
    if (!linha) return res.status(403).json({ erro: "Não consegui registrar a ligação." });
    return res.status(200).json({ lead: linha });
  }

  /* O FLUXO QUE ERA UM AGENDAMENTO (12/11/2026, o Derek: o cliente que a
   * IA agendou chegou, a loja não viu e abriu como fluxo — ficou duplicado,
   * o lead não ficou como "veio" e a IA seguiu acompanhando). Ligar o lead
   * ao atendimento: o lead vira "compareceu" com o atendimento dele (sai da
   * agenda e das filas da IA), e o atendimento deixa de ser fluxo — ganha a
   * origem do lead e, no PROSPEC, quem agendou (decisão 51). "Nunca vai ser
   * fluxo se eu unifiquei com o lead."
   *   GET  acao=candidatos&atendimento_id=&q=  os leads que podem ser
   *   POST acao=ligar { lead_id, atendimento_id } */
  if (req.method === "POST" && String(req.query.acao || "") === "ligar") {
    const c2 = await lerCorpo(req) || {};
    const lid = String(c2.lead_id || ""), aid = String(c2.atendimento_id || "");
    if (!RX_UUID.test(lid) || !RX_UUID.test(aid)) return res.status(400).json({ erro: "lead_id ou atendimento_id inválido." });
    const l = (await banco(`${base}?select=id,origem,status,atendimento_id,agendado_por_nome,prospector_nome,agendado_para&id=eq.${lid}`, { headers: cabecalhos(tok) }) || [])[0];
    if (!l) return res.status(404).json({ erro: "Agendamento não encontrado." });
    if (l.atendimento_id && l.atendimento_id !== aid) {
      return res.status(409).json({ erro: "Este agendamento já tem outro atendimento (o do \"Chegou\"). Junte os dois atendimentos pelo ⋯ em Atendimentos." });
    }
    const r = await banco(`${base}?id=eq.${lid}`, {
      method: "PATCH", headers: json(tok, { Prefer: "return=representation" }),
      body: JSON.stringify({ status: "compareceu", atendimento_id: aid, proximo_contato: null }),
    });
    if (!(Array.isArray(r) && r.length)) return res.status(403).json({ erro: "Não consegui marcar o agendamento como compareceu." });
    const mud = { origem: l.origem && l.origem !== "fluxo_loja" ? l.origem : "outro", como_conheceu: null };
    const prosp = l.agendado_por_nome || l.prospector_nome;
    if (prosp) mud.prospec = caixaAlta(prosp);
    const ra = await banco(`${REST("atendimento")}?id=eq.${aid}`, {
      method: "PATCH", headers: json(tok, { Prefer: "return=representation" }), body: JSON.stringify(mud),
    }).catch(() => null);
    return res.status(200).json({ ok: true, lead: r[0], atendimento: ra && ra[0] ? comEmLoja(ra[0]) : null,
      aviso: ra && ra[0] ? null : "O agendamento ficou como compareceu, mas a origem do atendimento não mudou (só o dono ou o gerente muda)." });
  }

  if (req.method === "POST" && String(req.query.acao || "") === "excluir") {
    const id = String(req.query.id || "");
    if (!RX_UUID.test(id)) return res.status(400).json({ erro: "id inválido." });
    const c2 = (req.body && typeof req.body === "object") ? req.body : {};
    const motivo = String(c2.motivo || "").trim();
    if (motivo.length < 3) return res.status(400).json({ erro: "Escreva por que está excluindo." });
    // AGENDAMENTO SÓ O GERENTE EXCLUI (13/11/2026, o Derek): lead com hora marcada é visita que a loja
    // espera — sumir com ele é decisão de gestão.
    const alvo = (await banco(`${base}?select=status,agendado_para&id=eq.${id}`, { headers: cabecalhos(tok) }) || [])[0];
    if (alvo && (alvo.status === "agendado" || alvo.status === "confirmado")) {
      const pf = (await banco(`${REST("perfil")}?select=papel&id=eq.${donoDoToken(tok)}`, { headers: cabecalhos(tok) }) || [])[0];
      if (!pf || pf.papel !== "gerente") return res.status(403).json({ erro: "Só a gestão exclui agendamento. Se o cliente desmarcou, use \"não veio\" ou remarque." });
    }
    const r = await banco(`${base}?id=eq.${id}`, {
      method: "PATCH", headers: json(tok, { Prefer: "return=representation" }),
      body: JSON.stringify({
        excluido_em: new Date().toISOString(), excluido_por: donoDoToken(tok),
        excluido_motivo: motivo.slice(0, 400),
      }),
    });
    const linha = (Array.isArray(r) ? r[0] : r) || null;
    if (!linha) return res.status(403).json({ erro: "Não consegui excluir." });
    return res.status(200).json({ lead: linha });
  }

  if (req.method === "POST" && String(req.query.acao || "") === "restaurar") {
    const id = String(req.query.id || "");
    if (!RX_UUID.test(id)) return res.status(400).json({ erro: "id inválido." });
    // O motivo fica: ele conta por que a linha saiu e voltou, e apagar
    // junto seria perder metade da história.
    const r = await banco(`${base}?id=eq.${id}`, {
      method: "PATCH", headers: json(tok, { Prefer: "return=representation" }),
      body: JSON.stringify({ excluido_em: null, excluido_por: null }),
    });
    const linha = (Array.isArray(r) ? r[0] : r) || null;
    if (!linha) return res.status(403).json({ erro: "Não consegui restaurar." });
    return res.status(200).json({ lead: linha });
  }

  if (req.method === "POST" && String(req.query.acao || "") === "compareceu") {
    const id = String(req.query.id || "");
    if (!RX_UUID.test(id)) return res.status(400).json({ erro: "id inválido." });
    const atual = (await banco(`${base}?select=*&id=eq.${id}`, { headers: cabecalhos(tok) }) || [])[0];
    if (!atual) return res.status(404).json({ erro: "Lead não encontrado." });
    if (atual.atendimento_id) {
      /* O lead de uma visita de RECUPERAÇÃO já nasce ligado ao atendimento que existe. Devolver
         "já existia" sem mudar o status deixava o cartão em AGENDADO para sempre — a visita
         nunca contava como "veio" (varredura de 08/11/2026). */
      /* DE OUTRO MÊS (0194): o atendimento antigo não é reaberto — nasce o de Recuperação, e o lead passa a
         apontar para ele (é o que conta a visita). Do MESMO mês, o antigo reabre como "o cliente voltou" (0154),
         para a fila ver o negociador ocupado. */
      const jaVeio = atual.status === "compareceu";
      let alvo = atual.atendimento_id, novoAt = null, extra = {};
      if (!jaVeio) {
        const corpoR = await lerCorpo(req) || {};
        const mR = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/.exec(String(corpoR.chegada || ""));
        try {
          const r = await abrirRecuperacao(req, tok, atual.atendimento_id, {
            cliente_nome: corpoR.cliente_nome, carro: corpoR.carro, fila: corpoR.fila,
            negociador_id: corpoR.negociador_id, negociador_nome: corpoR.negociador_nome || atual.negociador_nome,
            chegada_em: mR ? `${mR[1]}T${mR[2]}:00-03:00` : null });
          if (r.atendimento) { alvo = r.atendimento.id; novoAt = r.atendimento; extra = { aviso: r.aviso, fila: r.fila }; }
          else if (r.mesmoMes && String(r.antigo.data) !== hojeAqui() && r.antigo.status !== "cliente_na_loja") {
            await banco(`${REST("atendimento")}?id=eq.${atual.atendimento_id}`, { method: "PATCH", headers: json(tok),
              body: JSON.stringify({ status: "cliente_na_loja", atendimento_fim_em: null, voltou_em: new Date().toISOString() }) }).catch(() => {});
          }
        } catch (e) { /* sem o novo, vale o de antes: a visita ainda conta */ }
        try {
          await banco(`${base}?id=eq.${id}`, { method: "PATCH", headers: json(tok),
            body: JSON.stringify(alvo !== atual.atendimento_id ? { status: "compareceu", atendimento_id: alvo } : { status: "compareceu" }) });
        } catch (e) {}
      }
      return res.status(200).json({ ok: true, atendimento_id: alvo, atendimento: novoAt, ja_existia: !novoAt, ...extra });
    }

    // O atendimento nasce com o que a pré-venda já perguntou ao
    // telefone. É o ponto inteiro desta tela: ninguém redigita nome,
    // telefone e carro com o cliente parado na frente da mesa.
    const corpo = await lerCorpo(req) || {};
    /* A JANELA DO "CHEGOU" (22/10/2026): quem atende, o nome e o carro
       como estão na frente da pessoa, e a hora da chegada — a do
       momento, ou outra para quem registra depois. A hora vem como
       parede de Joinville ("2026-10-22T14:30") e é guardada como
       instante, com o -03:00 que o Brasil não troca desde 2019. */
    const nome = texto(corpo.cliente_nome) || atual.nome;
    const carro = texto(corpo.carro) || atual.carro;
    const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/.exec(String(corpo.chegada || ""));
    const chegadaEm = m ? `${m[1]}T${m[2]}:00-03:00` : new Date().toISOString();
    if (m && Date.parse(chegadaEm) > Date.now() + 10 * 60000) return res.status(400).json({ erro: "A chegada está no futuro." });
    const novoAt = {
      data: m ? m[1] : hojeAqui(),
      chegada_em: chegadaEm,
      cliente_nome: nome,
      cliente_telefone: atual.telefone,
      carro_descricao: carro,
      // A origem pode ser corrigida na janela (0098): a que veio do número
      // de WhatsApp é palpite, e quem pergunta na mesa sabe a verdade.
      origem: daLista(corpo.origem, ORIGENS) || atual.origem || "outro",
      status: "cliente_na_loja",
      negociador_id: await idDePerfil(tok, corpo.negociador_id),
      negociador_nome: texto(corpo.negociador_nome) || atual.negociador_nome,
      // Quem trouxe é a coluna PROSPEC da planilha; sem o nome digitado,
      // vale quem agendou (0098).
      prospec: atual.prospector_nome || atual.agendado_por_nome,
      observacoes: atual.observacoes,
    };
    const criado = await banco(REST("atendimento"), {
      method: "POST", headers: json(tok, { Prefer: "return=representation" }), body: JSON.stringify(novoAt),
    });
    const at = Array.isArray(criado) ? criado[0] : criado;
    if (!at) return res.status(403).json({ erro: "O banco recusou a criação do atendimento." });

    // O nome corrigido na janela vale para o lead também: é o mesmo
    // cliente, e o quadro continuaria chamando-o pelo apelido do WhatsApp.
    await banco(`${base}?id=eq.${id}`, {
      method: "PATCH", headers: cabJson,
      body: JSON.stringify({ status: "compareceu", atendimento_id: at.id, nome, carro, origem: novoAt.origem }),
    });
    const aviso = await avisoDeChegada(req, tok, at);
    // A roda da fila (0106): a quem o cliente foi, e a chamada dele.
    const fila = await registrarNaFila(tok, at, corpo.fila);
    return res.status(201).json({ ok: true, atendimento: at, atendimento_id: at.id, aviso, fila });
  }

  if (req.method === "POST") {
    const c = await lerCorpo(req);
    if (!c) return res.status(400).json({ erro: "Corpo vazio ou fora do formato JSON." });
    const l = paraLead(c);
    if (!l.nome) return res.status(400).json({ erro: "Informe o nome." });
    if (l.agendado_para && !l.status) l.status = "agendado";
    /* O MESMO TELEFONE É O MESMO LEAD (28/10/2026). O Rafael foi agendado
     * pela Amanda às 9h10, a confirmação não chegou ao sistema, e às
     * 10h47 alguém pôs "+ Agendamento" para ele: nasceu um segundo lead,
     * "RAFAEL", ao lado do "Rafael Soares Tatsch" que já estava em
     * Agendar — e a conversa ficou num, a visita no outro. Lead em aberto
     * com o mesmo telefone (DDD + os oito últimos) é reaproveitado: o
     * nome e o carro que já estavam ficam, o resto entra. */
    /* A RECUPERAÇÃO DO MESMO ATENDIMENTO É O MESMO AGENDAMENTO (08/11/2026):
     * reagendar a volta do cliente mexe no lead que já está na agenda, com
     * a data antiga guardada em `remarcacoes`, em vez de criar outro. */
    if (l.atendimento_id) {
      try {
        const ja = ((await banco(`${base}?select=id,agendado_para,remarcacoes&atendimento_id=eq.${l.atendimento_id}` +
          `&status=in.(agendado,confirmado,nao_compareceu)&excluido_em=is.null&order=criado_em.desc&limit=1`, { headers: cabecalhos(tok) })) || [])[0];
        if (ja) {
          const mudar = { agendado_para: l.agendado_para, status: "agendado" };
          if (ja.agendado_para && ja.agendado_para !== l.agendado_para) {
            mudar.remarcacoes = (Array.isArray(ja.remarcacoes) ? ja.remarcacoes : []).concat([{ de: ja.agendado_para, para: l.agendado_para, em: new Date().toISOString() }]);
          }
          const r = await banco(`${base}?id=eq.${ja.id}`, { method: "PATCH", headers: json(tok, { Prefer: "return=representation" }), body: JSON.stringify(mudar) });
          const salvo = Array.isArray(r) ? r[0] : r;
          if (salvo) return res.status(200).json({ ok: true, lead: salvo, reaproveitado: true });
        }
      } catch (e) { /* segue criando */ }
    }
    const k = l.atendimento_id ? null : chaveFone(l.telefone);
    if (k) {
      try {
        const padrao = "*" + k.slice(-8).split("").join("*") + "*";
        const ls = await banco(`${base}?select=id,nome,telefone,carro,cidade,origem,observacoes,agendado_para,remarcacoes,status` +
          `&status=in.(novo,em_contato,agendado,confirmado,nao_compareceu)&atendimento_id=is.null&excluido_em=is.null` +
          `&telefone=like.${encodeURIComponent(padrao)}&order=criado_em.desc&limit=20`, { headers: cabecalhos(tok) }) || [];
        const ja = ls.find((x) => chaveFone(x.telefone) === k);
        if (ja) {
          const mudar = {};
          Object.keys(l).forEach((c) => {
            if (["nome", "carro", "cidade", "origem"].indexOf(c) >= 0 && ja[c]) return;
            if (c === "status" && l.status === "novo") return;   // "novo" não puxa de volta quem já andou
            mudar[c] = l[c];
          });
          if (l.observacoes && ja.observacoes) delete mudar.observacoes;
          if (mudar.agendado_para && ja.agendado_para && ja.agendado_para !== mudar.agendado_para) {
            mudar.remarcacoes = (Array.isArray(ja.remarcacoes) ? ja.remarcacoes : [])
              .concat([{ de: ja.agendado_para, para: mudar.agendado_para, em: new Date().toISOString() }]);
          }
          const r = await banco(`${base}?id=eq.${ja.id}`, { method: "PATCH", headers: json(tok, { Prefer: "return=representation" }), body: JSON.stringify(mudar) });
          const salvo = Array.isArray(r) ? r[0] : r;
          if (salvo) return res.status(200).json({ ok: true, lead: salvo, reaproveitado: true });
        }
      } catch (e) { /* procurar falhou: segue criando, como antes */ }
    }
    const r = await banco(base, { method: "POST", headers: json(tok, { Prefer: "return=representation" }), body: JSON.stringify(l) });
    const salvo = Array.isArray(r) ? r[0] : r;
    if (!salvo) return res.status(403).json({ erro: "O banco recusou o lead." });
    return res.status(201).json({ ok: true, lead: salvo });
  }

  if (req.method === "PATCH") {
    const id = String(req.query.id || "");
    if (!RX_UUID.test(id)) return res.status(400).json({ erro: "id inválido." });
    const c = await lerCorpo(req);
    if (!c) return res.status(400).json({ erro: "Corpo vazio ou fora do formato JSON." });
    const l = paraLead(c);
    // Uma anotação que SE SOMA às observações (a conversa não carrega as
    // observações do lead, e mandar só a nova apagaria as de antes).
    const acresc = typeof c.anotar === "string" ? c.anotar.trim().slice(0, 2000) : "";
    if (acresc) {
      const ob = (await banco(`${base}?select=observacoes&id=eq.${id}`, { headers: cabecalhos(tok) }) || [])[0];
      l.observacoes = [ob && ob.observacoes, acresc].filter(Boolean).join("\n");
    }

    // Remarcar guarda a data antiga. Sem isso, "remarcou três vezes"
    // — que é o que diz se o cliente vem mesmo — some no primeiro
    // clique.
    if (l.agendado_para !== undefined || l.status === "nao_compareceu") {
      const atual = (await banco(`${base}?select=agendado_para,remarcacoes,status&id=eq.${id}`, { headers: cabecalhos(tok) }) || [])[0];
      /* "NÃO VEIO" GUARDA O HORÁRIO QUE ELE PERDEU (23/10/2026). A data
       * sai do lead, como sempre (decisão 51: hora que passou não é
       * compromisso), mas fica no histórico marcada `nao_veio` — é o
       * que deixa a agenda mostrar, no lugar dele, quem faltou e ainda
       * não remarcou, separado de quem faltou e já remarcou. */
      if (l.status === "nao_compareceu" && atual && atual.agendado_para) {
        const hist = Array.isArray(atual.remarcacoes) ? atual.remarcacoes : [];
        // Quem marcou fica junto (28/10/2026): a Sheila veio e foi marcada
        // "não veio", e não havia como saber quem marcou.
        l.remarcacoes = hist.concat([{ de: atual.agendado_para, nao_veio: true, em: new Date().toISOString(), por: donoDoToken(tok) || undefined }]);
        l.agendado_para = null;
      } else if (atual && atual.agendado_para && l.agendado_para && atual.agendado_para !== l.agendado_para) {
        const hist = Array.isArray(atual.remarcacoes) ? atual.remarcacoes : [];
        l.remarcacoes = hist.concat([{ de: atual.agendado_para, para: l.agendado_para, em: new Date().toISOString(), motivo: texto(c.motivo) }]);
        // Remarcou: a confirmação anterior não vale mais.
        l.status = l.status || "agendado";
        l.confirmado_em = null; l.confirmado_por = null;
      } else if (atual && !atual.agendado_para && l.agendado_para && !l.status) {
        l.status = "agendado";
      }
    }
    if (c.confirmado === true) { l.status = "confirmado"; l.confirmado_em = new Date().toISOString(); l.confirmado_por = donoDoToken(tok); }
    if (c.confirmado === false) { l.status = "agendado"; l.confirmado_em = null; l.confirmado_por = null; }
    if (!Object.keys(l).length) return res.status(400).json({ erro: "Nada para atualizar." });

    const r = await banco(`${base}?id=eq.${id}`, { method: "PATCH", headers: json(tok, { Prefer: "return=representation" }), body: JSON.stringify(l) });
    const salvo = Array.isArray(r) ? r[0] : r;
    if (!salvo) return res.status(403).json({ erro: "A regra do banco recusou a alteração." });
    return res.status(200).json({ ok: true, lead: salvo });
  }

  res.setHeader("Allow", "GET, POST, PATCH");
  return res.status(405).json({ erro: "Use GET, POST ou PATCH." });
}

/**
 * Leads de indicação (0011).
 *
 * O nome do negociador e o do cliente vêm em texto e ficam gravados em
 * texto: o lead precisa se explicar sozinho meses depois, quando
 * ninguém lembrar de qual atendimento ele saiu.
 *
 * Status fora da lista vira `novo` em vez de 400 — a tela manda o que
 * o botão oferece, e recusar o atendimento inteiro por causa de um
 * rótulo de lead seria desproporcional.
 */
async function indicacoes(req, res, tok) {
  if (req.method === "GET") {
    const st = String(req.query.status || "");
    let filtro = STATUS_INDICACAO.indexOf(st) >= 0 ? `&status=eq.${st}` : "";
    // "O que eu tenho para ligar neste dia" — o que leva a indicação
    // para a agenda do Meu dia sem virar linha na tabela `agenda`.
    const proximo = String(req.query.proximo || "");
    if (/^\d{4}-\d{2}-\d{2}$/.test(proximo)) filtro += `&proximo_contato=eq.${proximo}`;
    const lim = Math.min(500, Math.max(1, Number(req.query.limite) || 200));
    const lista = await banco(
      `${REST("indicacao")}?select=*&order=criado_em.desc&limit=${lim}${filtro}`,
      { headers: cabecalhos(tok) }
    );
    return res.status(200).json({ indicacoes: Array.isArray(lista) ? lista : [] });
  }

  if (req.method === "POST") {
    const corpo = await lerCorpo(req);
    if (!corpo) return res.status(400).json({ erro: "Corpo vazio ou fora do formato JSON." });

    const nomes = Array.isArray(corpo.indicacoes) ? corpo.indicacoes : [corpo];
    const linhas = nomes
      .map((c) => ({
        atendimento_id: RX_UUID.test(String(c.atendimento_id || "")) ? c.atendimento_id : null,
        nome: texto(c.nome),
        telefone: texto(c.telefone),
        negociador_nome: texto(c.negociador_nome),
        cliente_nome: texto(c.cliente_nome),
        cliente_telefone: texto(c.cliente_telefone),
        status: STATUS_INDICACAO.indexOf(String(c.status || "")) >= 0 ? c.status : "novo",
        observacoes: texto(c.observacoes),
      }))
      .filter((l) => l.nome);

    if (!linhas.length) return res.status(400).json({ erro: "Indicação sem nome." });

    // Lote só de ida: mandar cinco indicações é uma requisição, não cinco.
    const salvo = await banco(REST("indicacao"), {
      method: "POST",
      headers: json(tok, { Prefer: "return=representation" }),
      body: JSON.stringify(linhas),
    });
    return res.status(201).json({ ok: true, indicacoes: Array.isArray(salvo) ? salvo : [] });
  }

  if (req.method === "PATCH") {
    const id = String(req.query.id || "");
    if (!RX_UUID.test(id)) return res.status(400).json({ erro: "id inválido." });

    const corpo = await lerCorpo(req);
    if (!corpo) return res.status(400).json({ erro: "Corpo vazio ou fora do formato JSON." });

    const linha = { atualizado_em: new Date().toISOString() };
    if (corpo.status != null) {
      if (STATUS_INDICACAO.indexOf(String(corpo.status)) < 0) {
        return res.status(400).json({ erro: "Status de indicação desconhecido." });
      }
      linha.status = corpo.status;
    }
    ["nome", "telefone", "negociador_nome", "cliente_nome", "cliente_telefone", "observacoes"]
      .forEach((k) => { if (corpo[k] != null) linha[k] = texto(corpo[k]); });
    // A data do próximo contato (0049). Vazia limpa o retorno — é como
    // se tira da fila do dia quem já foi resolvido.
    if (corpo.proximo_contato !== undefined) {
      const d = String(corpo.proximo_contato || "");
      linha.proximo_contato = /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null;
    }

    const r = await banco(`${REST("indicacao")}?id=eq.${id}`, {
      method: "PATCH",
      headers: json(tok, { Prefer: "return=representation" }),
      body: JSON.stringify(linha),
    });
    const salvo = Array.isArray(r) ? r[0] : r;
    if (!salvo) return res.status(403).json({ erro: "Indicação fora do seu alcance." });
    return res.status(200).json({ ok: true, indicacao: salvo });
  }

  res.setHeader("Allow", "GET, POST, PATCH");
  return res.status(405).json({ erro: "Use GET, POST ou PATCH." });
}

/* ===================== painel do gestor (0033) ===================== */

/**
 * O espelho da negociação aberta.
 *
 * PUT — o aparelho do negociador manda o estado de agora e sobrescreve.
 *       Não é histórico: é onde ele está neste momento. O histórico das
 *       rodadas já existe em `documento`, com protocolo.
 * GET — sem `atendimento_id`, devolve as negociações vivas para o
 *       painel; com, devolve uma.
 *
 * Quem pode ler o quê é decidido pela RLS da 0033, não aqui: gerente vê
 * todas, o negociador vê a dele. Repetir a regra neste arquivo criaria
 * duas versões dela para manter em sincronia.
 */
/**
 * OUVIR A MESA — só o combinado da chamada (0052).
 *
 * O som vai do celular do negociador direto para o computador do
 * gestor (WebRTC). **Nada de áudio passa por aqui**; o que trafega é
 * o SDP dos dois lados. É isso que mantém verdadeira a frase que o
 * cliente ouviu: não há lugar onde o áudio pudesse ficar guardado.
 *
 * **A trava do consentimento é AQUI, não na tela.** A tela esconder o
 * botão é conveniência; a recusa é do servidor — mesma régua do
 * `api/checklist.js` com os vistos do administrativo (decisão 19).
 * Sem aceite, ou com aceite anterior à redação de 16/09/2026
 * (`escuta_versao` nulo, 0051), não abre sessão nenhuma: aquele
 * cliente autorizou a transcrição e não autorizou ninguém ouvir a
 * sala.
 */
/* A RECUPERAÇÃO DE OUTRO MÊS (0194, 03/12/2026). O Marcos atendeu a Natallina (Kwid) em 23/11; ela voltou em 03/12
 * com a visita de recuperação marcada, o "Chegou" abriu o atendimento de novembro, ele preencheu carro e fotos lá, e
 * o atendimento de dezembro ficou vazio — precisou refazer tudo. A regra do Derek (decisão 67) já dizia: de um mês
 * para o outro, o retorno é atendimento NOVO, origem Recuperação. Aqui ela vale também para o "Chegou" e para quem
 * abre o atendimento antigo: nasce o novo, com o cliente e o que se sabia, apontando para o antigo
 * (`recuperacao_de`) — é por aí que a tela traz a ficha e as fotos do carro. Uma vez por dia: chamar de novo
 * devolve o mesmo. */
async function abrirRecuperacao(req, tok, antigoId, extra) {
  const cab = { headers: cabecalhos(tok) };
  const ant = (await banco(`${REST("atendimento")}?select=*&id=eq.${antigoId}`, cab) || [])[0];
  if (!ant) { const e = new Error("Atendimento não encontrado."); e.status = 404; throw e; }
  const hoje = hojeAqui();
  if (String(ant.data).slice(0, 7) === hoje.slice(0, 7)) return { mesmoMes: true, antigo: ant };
  const ja = (await banco(`${REST("atendimento")}?select=*&recuperacao_de=eq.${antigoId}&data=eq.${hoje}&order=criado_em.desc&limit=1`, cab).catch(() => []) || [])[0];
  if (ja) return { atendimento: ja, ja_existia: true };
  const x = extra || {};
  const diaAnt = String(ant.data).split("-").reverse().slice(0, 2).join("/");
  const novo = {
    data: hoje, chegada_em: x.chegada_em || new Date().toISOString(),
    cliente_nome: texto(x.cliente_nome) || ant.cliente_nome, cliente_telefone: ant.cliente_telefone,
    cliente_cpf: ant.cliente_cpf, cliente_rg: ant.cliente_rg, cliente_endereco: ant.cliente_endereco,
    carro_descricao: texto(x.carro) || ant.carro_descricao,
    origem: "recuperacao", prospec: "RECUPERAÇÃO", status: "cliente_na_loja",
    negociador_id: x.negociador_id !== undefined ? await idDePerfil(tok, x.negociador_id) : ant.negociador_id,
    negociador_nome: texto(x.negociador_nome) || ant.negociador_nome,
    pretensao: ant.pretensao,
    observacoes: [`Recuperação do atendimento de ${diaAnt}.`, ant.observacoes].filter(Boolean).join("\n"),
    recuperacao_de: antigoId,
  };
  ["cliente_email", "cliente_cidade", "cliente_uf", "cliente_bairro", "cliente_cep"].forEach((k) => { if (ant[k] != null) novo[k] = ant[k]; });
  const criado = await banco(REST("atendimento"), { method: "POST", headers: json(tok, { Prefer: "return=representation" }), body: JSON.stringify(novo) });
  const at = Array.isArray(criado) ? criado[0] : criado;
  if (!at) { const e = new Error("O banco recusou a criação do atendimento."); e.status = 403; throw e; }
  const aviso = await avisoDeChegada(req, tok, at).catch(() => null);
  const fila = await registrarNaFila(tok, at, x.fila || "ja_atendendo").catch(() => null);
  return { atendimento: at, aviso, fila };
}

/* UMA GRAVAÇÃO POR USUÁRIO (0194, o Derek: "se já tiver gravando em um dispositivo não grava no outro… somente
 * grava de uma negociação por vez de cada usuário"). `gravacao_ativa` tem uma linha por pessoa. `pegar` recusa
 * quando outro aparelho (ou outra aba) está com a linha viva; `bater` renova e diz se a perdeu; `soltar` apaga.
 * Viva = batimento nos últimos 75 s: aparelho que fechou sem soltar libera sozinho. */
async function gravacao(req, res, tok) {
  const eu = donoDoToken(tok);
  if (!eu) return res.status(401).json({ erro: "Sessão inválida." });
  const R = `${URL_BASE}/rest/v1/gravacao_ativa`;
  const viva = (l) => l && Date.now() - Date.parse(l.em) < 75000;
  const ler = async () => (await banco(`${R}?select=*&perfil_id=eq.${eu}`, { headers: cabecalhos(tok) }) || [])[0] || null;
  if (req.method === "GET") {
    const l = await ler();
    return res.status(200).json({ ativa: viva(l) ? { atendimento_id: l.atendimento_id, aparelho: l.aparelho, cliente: l.cliente, em: l.em } : null });
  }
  const c = await lerCorpo(req) || {};
  const aparelho = String(c.aparelho || "").slice(0, 60);
  const aid = String(c.atendimento_id || "");
  const acao = String(c.acao || "");
  if (!aparelho) return res.status(400).json({ erro: "aparelho?" });
  if (acao === "soltar") {
    await banco(`${R}?perfil_id=eq.${eu}&aparelho=eq.${encodeURIComponent(aparelho)}`, { method: "DELETE", headers: cabecalhos(tok) });
    return res.status(200).json({ ok: true });
  }
  if (!RX_UUID.test(aid)) return res.status(400).json({ erro: "atendimento_id inválido." });
  const l = await ler();
  const minha = l && l.aparelho === aparelho && l.atendimento_id === aid;
  if (viva(l) && !minha) {
    return res.status(acao === "bater" ? 200 : 409).json({ ok: false, perdeu: true,
      outra: { atendimento_id: l.atendimento_id, cliente: l.cliente, mesmo_atendimento: l.atendimento_id === aid, mesmo_aparelho: l.aparelho === aparelho } });
  }
  if (acao === "bater" && !minha) return res.status(200).json({ ok: false, perdeu: true });
  const r = await banco(`${R}?on_conflict=perfil_id`, { method: "POST",
    headers: json(tok, { Prefer: "resolution=merge-duplicates,return=representation" }),
    body: JSON.stringify({ perfil_id: eu, atendimento_id: aid, aparelho, cliente: texto(c.cliente) || null, em: new Date().toISOString() }) });
  if (!(Array.isArray(r) && r.length)) return res.status(403).json({ erro: "O banco recusou." });
  return res.status(200).json({ ok: true });
}

async function escuta(req, res, tok) {
  const REST_E = `${URL_BASE}/rest/v1/escuta_sessao`;

  // STUN é de graça e resolve a maioria das redes. TURN é o
  // retransmissor para quando a conexão direta não fecha — serviço
  // pago, opcional, e as credenciais só saem daqui para quem já está
  // autenticado. Sem as variáveis, vai só o STUN e a tela avisa se a
  // conexão não fechar.
  const ice = () => {
    const lista = [{ urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] }];
    if (process.env.TURN_URL && process.env.TURN_USUARIO && process.env.TURN_SENHA) {
      lista.push({
        urls: String(process.env.TURN_URL).split(",").map((x) => x.trim()).filter(Boolean),
        username: process.env.TURN_USUARIO,
        credential: process.env.TURN_SENHA,
      });
    }
    return lista;
  };

  if (req.method === "POST") {
    const c = await lerCorpo(req);
    if (!c) return res.status(400).json({ erro: "Corpo vazio ou fora do formato JSON." });
    const aid = String(c.atendimento_id || "");
    if (!RX_UUID.test(aid)) return res.status(400).json({ erro: "atendimento_id inválido." });
    const oferta = String(c.oferta || "");
    if (!oferta) return res.status(400).json({ erro: "Sem a oferta da chamada." });

    // O aceite do cliente, lido do banco — nunca do corpo.
    const viv = await banco(
      `${URL_BASE}/rest/v1/negociacao_viva?select=escuta_ok,escuta_versao&atendimento_id=eq.${aid}`,
      { headers: cabecalhos(tok) });
    const v = (viv || [])[0];
    if (!v || !v.escuta_ok) {
      return res.status(403).json({ erro: "O cliente não autorizou a escuta neste atendimento." });
    }
    if (!v.escuta_versao) {
      return res.status(403).json({
        erro: "O aceite deste atendimento é anterior a 16/09/2026: ele autoriza a transcrição, não ouvir a conversa.",
      });
    }

    // Uma aberta por vez (índice único da 0052). Encerrar a anterior
    // antes é o que deixa o gestor tentar de novo depois de uma
    // tentativa que ficou pendurada.
    await banco(`${REST_E}?atendimento_id=eq.${aid}&encerrado_em=is.null`, {
      method: "PATCH", headers: json(tok),
      body: JSON.stringify({ encerrado_em: new Date().toISOString() }),
    }).catch(() => {});

    const r = await banco(REST_E, {
      method: "POST",
      headers: json(tok, { Prefer: "return=representation" }),
      // `gestor_id` não vai no corpo: o padrão da coluna é `auth.uid()`
      // (0052). Quem é identificado por um id não pode ser quem o
      // escolhe — mesma lição da agenda (0047).
      body: JSON.stringify({ atendimento_id: aid, oferta }),
    });
    const sessao = Array.isArray(r) ? r[0] : r;
    if (!sessao) return res.status(403).json({ erro: "Só o gerente pode ouvir a mesa." });
    return res.status(200).json({ sessao, ice: ice() });
  }

  if (req.method === "GET") {
    const id = String(req.query.id || "");
    if (RX_UUID.test(id)) {
      const r = await banco(`${REST_E}?select=*&id=eq.${id}`, { headers: cabecalhos(tok) });
      return res.status(200).json({ sessao: (r || [])[0] || null });
    }
    const aid = String(req.query.atendimento_id || "");
    if (!RX_UUID.test(aid)) return res.status(400).json({ erro: "Informe id ou atendimento_id." });
    const r = await banco(
      `${REST_E}?select=*&atendimento_id=eq.${aid}&encerrado_em=is.null&order=criado_em.desc&limit=1`,
      { headers: cabecalhos(tok) });
    return res.status(200).json({ sessao: (r || [])[0] || null, ice: ice() });
  }

  if (req.method === "PATCH") {
    const c = await lerCorpo(req);
    if (!c) return res.status(400).json({ erro: "Corpo vazio ou fora do formato JSON." });
    const id = String(c.id || "");
    if (!RX_UUID.test(id)) return res.status(400).json({ erro: "id inválido." });

    const mud = {};
    if (c.resposta !== undefined) mud.resposta = String(c.resposta || "") || null;
    // O erro é para ser LIDO pelo gestor: microfone ocupado pela
    // transcrição, permissão negada, aparelho sem suporte. Sem isso
    // ele fica olhando para um botão que não acontece.
    if (c.erro !== undefined) mud.erro = texto(c.erro);
    if (c.encerrar) mud.encerrado_em = new Date().toISOString();
    if (!Object.keys(mud).length) return res.status(400).json({ erro: "Nada para mudar." });

    const r = await banco(`${REST_E}?id=eq.${id}`, {
      method: "PATCH", headers: json(tok, { Prefer: "return=representation" }),
      body: JSON.stringify(mud),
    });
    const sessao = Array.isArray(r) ? r[0] : r;
    if (!sessao) return res.status(403).json({ erro: "Esta chamada não é sua." });
    return res.status(200).json({ sessao });
  }

  return res.status(405).json({ erro: "Método não suportado." });
}

async function viva(req, res, tok) {
  const REST_V = `${URL_BASE}/rest/v1/negociacao_viva`;

  if (req.method === "PUT") {
    const c = await lerCorpo(req);
    if (!c) return res.status(400).json({ erro: "Corpo vazio ou fora do formato JSON." });
    const aid = String(c.atendimento_id || "");
    if (!RX_UUID.test(aid)) return res.status(400).json({ erro: "atendimento_id inválido." });

    const linha = { atendimento_id: aid, atualizado_em: new Date().toISOString() };
    if (c.etapa !== undefined) linha.etapa = texto(c.etapa);
    if (c.objecao !== undefined) linha.objecao = texto(c.objecao);
    if (c.valor_fechado !== undefined) linha.valor_fechado = decimal(c.valor_fechado);
    if (c.escuta_ok !== undefined) linha.escuta_ok = !!c.escuta_ok;
    if (c.escuta_em !== undefined) linha.escuta_em = c.escuta_em || null;
    // Qual redação o cliente ouviu (0051). Nulo é "aceite antigo", que
    // é a resposta certa para tudo que veio antes de 16/09/2026.
    if (c.escuta_versao !== undefined) linha.escuta_versao = texto(c.escuta_versao) || null;
    // A transcrição tem teto. Uma conversa de uma hora dá uns 30 KB; o
    // teto existe para o caso de o reconhecimento entrar em laço e
    // encher a coluna — e corta o COMEÇO, porque o fim é o que importa
    // para quem está acompanhando agora.
    if (c.transcricao !== undefined) {
      const t = String(c.transcricao || "");
      linha.transcricao = t.length > 120000 ? t.slice(t.length - 120000) : t;
    }
    // O resultado de `etapaConcluida()`, não a regra: quem decide se a
    // etapa fechou é a tela do negociador, e reescrever isso aqui faria
    // o painel cobrar coisa que a tela não pede.
    // O retrato da pesquisa: motivo, pretensão, dívida, decisor. É o
    // que o gestor lê no lugar da transcrição.
    if (c.pesquisa && typeof c.pesquisa === "object") {
      const p = c.pesquisa;
      linha.pesquisa = {
        motivo: texto(p.motivo), motivo_detalhe: texto(p.motivo_detalhe),
        pretensao: decimal(p.pretensao), quitacao: decimal(p.quitacao), debitos: decimal(p.debitos),
        decisor: !!p.decisor, entrega_hoje: !!p.entrega_hoje,
        necessidade: texto(p.necessidade), objecao: texto(p.objecao),
        forma: texto(p.forma), canais: Math.trunc(Number(p.canais) || 0),
      };
    }
    if (Array.isArray(c.etapas_ok)) {
      linha.etapas_ok = c.etapas_ok.filter((x) => typeof x === "string").slice(0, 12);
    }
    if (Array.isArray(c.rodadas)) {
      linha.rodadas = c.rodadas.slice(0, 20).map((r) => ({
        impresso: decimal(r && r.impresso),
        contra: decimal(r && r.contra),
        em: (r && r.em) || null,
      }));
    }

    // A ficha de trabalho inteira (0050). Ela volta para a tela do
    // outro aparelho, então aqui não se recorta nada: campo que este
    // arquivo não conhecesse sumiria no caminho de volta, e o
    // negociador veria o dado evaporar — que é o problema que a 0050
    // existe para resolver.
    //
    // **Grande demais é erro, não silêncio.** Enquanto o espelho
    // servia só ao painel do gestor, engolir a falha era o certo: não
    // se interrompe um atendimento por causa de um relatório. Agora
    // ele carrega o trabalho da pessoa, e sincronização que falha
    // calada é exatamente como o dado do 206 sumiu.
    if (c.ficha !== undefined) {
      if (!c.ficha || typeof c.ficha !== "object" || Array.isArray(c.ficha)) {
        return res.status(400).json({ erro: "ficha fora do formato." });
      }
      if (JSON.stringify(c.ficha).length > 600000) {
        return res.status(413).json({ erro: "A ficha passou do tamanho que cabe na sincronização." });
      }
      linha.ficha = c.ficha;
    }

    // **RLS aqui não é erro, é resposta.** A política da 0033 deixa
    // escrever só quem conduz o atendimento — nem o gerente escreve no
    // de outro, de propósito: o espelho vem do aparelho de quem está
    // com o cliente. Sem esta tradução, o gerente que abre o
    // atendimento de um negociador para OLHAR leva na tela o texto cru
    // do Postgres ("new row violates row-level security policy for
    // table negociacao_viva") dentro de uma tarja laranja dizendo que
    // o trabalho dele pode se perder. Não pode: ele não está digitando
    // nada.
    let r;
    try {
      r = await banco(`${REST_V}?on_conflict=atendimento_id`, {
        method: "POST",
        headers: json(tok, { Prefer: "resolution=merge-duplicates,return=representation" }),
        body: JSON.stringify(linha),
      });
    } catch (e) {
      if (/row-level security|violates row/i.test(String(e && e.message))) {
        return res.status(403).json({ erro: "alheio", detalhe: "Este atendimento é de outro negociador." });
      }
      throw e;
    }
    const salvo = Array.isArray(r) ? r[0] : r;
    // Vazio é a RLS recusando: quem não conduz o atendimento não
    // espelha. A tela não mostra isso — o espelho é silencioso de
    // propósito, para não interromper o atendimento por causa dele.
    return res.status(200).json({ ok: !!salvo });
  }

  if (req.method === "GET") {
    const aid = String(req.query.atendimento_id || "");
    if (aid) {
      if (!RX_UUID.test(aid)) return res.status(400).json({ erro: "atendimento_id inválido." });
      // O pedido de escuta vem junto (0052). O aparelho do negociador
      // já bate aqui de cinco em cinco segundos; uma consulta própria
      // para isso dobraria o tráfego dele para uma pergunta que quase
      // sempre responde "ninguém está ouvindo".
      const [r, ses] = await Promise.all([
        banco(`${REST_V}?select=*&atendimento_id=eq.${aid}`, { headers: cabecalhos(tok) }),
        banco(`${URL_BASE}/rest/v1/escuta_sessao?select=*&atendimento_id=eq.${aid}&encerrado_em=is.null&order=criado_em.desc&limit=1`,
          { headers: cabecalhos(tok) }).catch(() => []),
      ]);
      return res.status(200).json({ viva: (r || [])[0] || null, sessao: (ses || [])[0] || null });
    }

    // O painel é o que está na mesa AGORA. Um atendimento presencial
    // dura menos de uma hora — a própria tela combina "cerca de 40
    // minutos" com o cliente —, então a janela é de horas, não de
    // dias. O que passou disso não está mais acontecendo: está na fila
    // de revisão, que é outra pergunta. O teto é 12 h — um dia de loja —
    // e não é configurável de fora: janela maior transformaria o painel
    // em lista de arquivo, que é o que ele existe para não ser.
    const horas = Math.min(12, Math.max(1, Number(req.query.horas) || 3));
    const desde = new Date(Date.now() - horas * 3600000).toISOString();
    /* SÓ O QUE O CARTÃO MOSTRA (05/11/2026). Era `select=*`: a
     * transcrição inteira (até 100 KB por conversa) e a ficha de cada
     * mesa, de 20 em 20 s, em cada tela de gestor aberta — o maior gasto
     * de tráfego do Supabase. A conversa e a ficha vêm quando o gestor
     * ABRE um cartão (`?recurso=viva&atendimento_id=`). */
    const linhas = await banco(
      `${REST_V}?select=atendimento_id,etapa,etapas_ok,rodadas,valor_fechado,objecao,escuta_ok,escuta_em,escuta_versao,atualizado_em,` +
      `pretensao:ficha->>pretensao,chegada:ficha->>chegada` +
      `&atualizado_em=gte.${desde}&order=atualizado_em.desc&limit=200`,
      { headers: cabecalhos(tok) }) || [];

    if (!linhas.length) return res.status(200).json({ negociacoes: [] });

    // Os dados do atendimento numa consulta só, e as mensagens não
    // lidas noutra. Duas idas ao banco em vez de duas por linha.
    const ids = linhas.map((x) => x.atendimento_id);
    const [ats, recados] = await Promise.all([
      banco(`${REST("atendimento")}?select=id,cliente_nome,cliente_telefone,carro_descricao,status,negociador_nome,data,pretensao,chegada_em,criado_em,atendimento_fim_em,` +
            `veiculo(placa,marca_modelo,fipe_valor,valor_por)&id=in.(${ids.join(",")})`, { headers: cabecalhos(tok) }),
      banco(`${REST("mensagem")}?select=atendimento_id,de,criado_em,lida_em&atendimento_id=in.(${ids.join(",")})` +
            `&order=criado_em.desc&limit=500`, { headers: cabecalhos(tok) }),
    ]);
    const porId = {};
    (ats || []).forEach((a) => { porId[a.id] = a; });
    const naoLidas = {};
    const ultima = {};
    (recados || []).forEach((m) => {
      if (!m.lida_em) naoLidas[m.atendimento_id] = (naoLidas[m.atendimento_id] || 0) + 1;
      if (!ultima[m.atendimento_id]) ultima[m.atendimento_id] = m.criado_em;
    });

    return res.status(200).json({
      negociacoes: linhas.map((v) => ({
        ...v,
        atendimento: porId[v.atendimento_id] || null,
        nao_lidas: naoLidas[v.atendimento_id] || 0,
        ultima_mensagem: ultima[v.atendimento_id] || null,
      })),
    });
  }

  res.setHeader("Allow", "GET, PUT");
  return res.status(405).json({ erro: "Use GET ou PUT." });
}

/**
 * A revisão do gestor.
 *
 * GET  ?de=&ate=          a fila: atendimentos do período, com a
 *                         revisão quando existe. Sem linha = pendente.
 * PUT  { atendimento_id, feedback }   grava o retorno.
 * PATCH ?atendimento_id=  o negociador marca como lido.
 *
 * A fila é toda a lista do período, e não só os fechados: **acompanhar
 * ao vivo ajuda um atendimento, revisar depois ensina o próximo** — e
 * o que mais ensina costuma ser o que não fechou.
 */
/**
 * Quem prometeu voltar, e quando.
 *
 * É o status mais comum depois de "baixar expectativa", e o único que
 * deixa um compromisso em aberto. A lista vem ordenada pela data, com
 * o que já venceu primeiro — o vencido é o que custa dinheiro.
 */
async function voltas(req, res, tok) {
  const hoje = new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
  /* A VISITA E A NEGOCIAÇÃO JUNTO (05/11/2026, o Derek: "muito rasa a
   * função desse vai voltar… quando foi que o cliente veio?"). O dia e a
   * hora em que ele esteve na loja, o carro com FIPE, quanto ele quer e
   * a última rodada (da `negociacao_viva`, que só o dono e o gerente
   * leem — sem ela, cai na consulta de antes). */
  const base0 = "id,cliente_nome,cliente_telefone,carro_descricao,volta_em,status,negociador_nome,data,criado_em,chegada_em,pretensao,observacoes,origem," +
    "veiculo(placa,marca_modelo,fipe_valor)";
  const filtro = "&status=eq.vai_voltar&order=volta_em.asc.nullslast&limit=200";
  let linhas;
  try {
    linhas = await banco(`${REST("atendimento")}?select=${base0},negociacao_viva(rodadas,valor_fechado,objecao,etapa,motivo:ficha->>motivo,pretensao_ficha:ficha->>pretensao)${filtro}`,
      { headers: cabecalhos(tok) }) || [];
  } catch (e) {
    linhas = await banco(`${REST("atendimento")}?select=${base0}${filtro}`, { headers: cabecalhos(tok) }) || [];
  }
  return res.status(200).json({
    hoje,
    voltas: linhas.map((a) => ({
      ...a,
      // `sem_data` é o caso que mais importa: alguém marcou "vai
      // voltar" e não combinou quando. Some da cobrança e some do
      // funil junto.
      sem_data: !a.volta_em,
      atrasada: !!a.volta_em && a.volta_em < hoje,
    })),
  });
}

async function revisao(req, res, tok) {
  const REST_R = REST("revisao");

  if (req.method === "PUT") {
    const c = await lerCorpo(req);
    const aid = String((c && c.atendimento_id) || "");
    if (!RX_UUID.test(aid)) return res.status(400).json({ erro: "atendimento_id inválido." });
    const fb = texto(c && c.feedback);
    if (!fb) return res.status(400).json({ erro: "Escreva o retorno." });
    const eu = donoDoToken(tok);

    const r = await banco(`${REST_R}?on_conflict=atendimento_id`, {
      method: "POST",
      headers: json(tok, { Prefer: "resolution=merge-duplicates,return=representation" }),
      body: JSON.stringify({
        atendimento_id: aid, feedback: fb.slice(0, 4000),
        revisado_por: eu, revisado_em: new Date().toISOString(),
        // Reescrever o retorno zera o "ele leu": é outro texto, e o
        // negociador precisa ver o novo.
        lida_em: null,
      }),
    });
    const salvo = Array.isArray(r) ? r[0] : r;
    if (!salvo) return res.status(403).json({ erro: "Só o gerente escreve a revisão." });
    return res.status(200).json({ ok: true, revisao: salvo });
  }

  if (req.method === "PATCH") {
    const aid = String(req.query.atendimento_id || "");
    if (!RX_UUID.test(aid)) return res.status(400).json({ erro: "atendimento_id inválido." });
    await banco(`${URL_BASE}/rest/v1/rpc/marcar_feedback_lido`, {
      method: "POST", headers: json(tok), body: JSON.stringify({ alvo: aid }),
    }).catch(() => {});
    return res.status(200).json({ ok: true });
  }

  if (req.method !== "GET") {
    res.setHeader("Allow", "GET, PUT, PATCH");
    return res.status(405).json({ erro: "Use GET, PUT ou PATCH." });
  }

  // Uma só, para o negociador ver o retorno dentro do atendimento dele.
  const um = String(req.query.atendimento_id || "");
  if (um) {
    if (!RX_UUID.test(um)) return res.status(400).json({ erro: "atendimento_id inválido." });
    const r = await banco(`${REST_R}?select=*&atendimento_id=eq.${um}`, { headers: cabecalhos(tok) });
    const linha = (r || [])[0] || null;
    let quem = null;
    if (linha && linha.revisado_por) {
      const g = await banco(`${URL_BASE}/rest/v1/perfil?select=nome&id=eq.${linha.revisado_por}`, { headers: cabecalhos(tok) });
      quem = (g || [])[0] ? g[0].nome : null;
    }
    return res.status(200).json({ revisao: linha ? { ...linha, por_nome: quem } : null });
  }

  const de = data(req.query.de);
  const ate = data(req.query.ate);
  const filtro = [de ? `data=gte.${de}` : "", ate ? `data=lte.${ate}` : ""].filter(Boolean).join("&");
  const ats = await banco(
    // `pretensao` e `observacoes` vêm junto: para o atendimento
    // importado — que nunca teve espelho — são a única pesquisa que
    // existe, e é o que o gestor tem para ler.
    `${REST("atendimento")}?select=id,cliente_nome,carro_descricao,status,negociador_nome,data,valor_fechado,` +
    `pretensao,observacoes,origem,` +
    `veiculo(placa,marca_modelo,fipe_valor)&order=data.desc&limit=300${filtro ? `&${filtro}` : ""}`,
    { headers: cabecalhos(tok) }) || [];
  if (!ats.length) return res.status(200).json({ fila: [] });

  const ids = ats.map((a) => a.id);
  const [revs, vivas] = await Promise.all([
    banco(`${REST_R}?select=*&atendimento_id=in.(${ids.join(",")})`, { headers: cabecalhos(tok) }),
    banco(`${URL_BASE}/rest/v1/negociacao_viva?select=*&atendimento_id=in.(${ids.join(",")})`, { headers: cabecalhos(tok) }),
  ]);
  const porRev = {}; (revs || []).forEach((r) => { porRev[r.atendimento_id] = r; });
  const porViva = {}; (vivas || []).forEach((v) => { porViva[v.atendimento_id] = v; });

  return res.status(200).json({
    fila: ats.map((a) => ({
      atendimento: a,
      revisao: porRev[a.id] || null,
      viva: porViva[a.id] || null,
    })),
  });
}

/**
 * O recado entre gestor e negociador.
 *
 * `de` NÃO vem do corpo: sai do token. Aceitar do cliente permitiria
 * mandar recado assinado por outra pessoa — e a RLS da 0033 recusaria,
 * mas a tela mostraria um erro sem sentido em vez de simplesmente não
 * ter o problema.
 */
async function mensagem(req, res, tok) {
  const REST_M = REST("mensagem");
  const aid = String(req.query.atendimento_id || "");
  if (!RX_UUID.test(aid)) return res.status(400).json({ erro: "atendimento_id inválido." });

  if (req.method === "GET") {
    const linhas = await banco(
      `${REST_M}?select=*&atendimento_id=eq.${aid}&order=criado_em.asc&limit=300`,
      { headers: cabecalhos(tok) }) || [];
    // Os nomes numa consulta à parte: são chaves estrangeiras para
    // `perfil`, e o embed do PostgREST pediria o nome exato da
    // constraint — que muda se a migração for reescrita.
    const gente = await banco(`${URL_BASE}/rest/v1/perfil?select=id,nome`, { headers: cabecalhos(tok) }) || [];
    const nomes = {};
    gente.forEach((p) => { nomes[p.id] = p.nome; });
    return res.status(200).json({
      mensagens: linhas.map((m) => ({ ...m, de_nome: nomes[m.de] || null })),
      eu: donoDoToken(tok),
    });
  }

  if (req.method === "POST") {
    const c = await lerCorpo(req);
    const t = texto(c && c.texto);
    if (!t) return res.status(400).json({ erro: "Escreva a mensagem." });
    const eu = donoDoToken(tok);
    if (!eu) return res.status(401).json({ erro: "Sessão expirada. Entre de novo." });
    const r = await banco(REST_M, {
      method: "POST", headers: json(tok, { Prefer: "return=representation" }),
      body: JSON.stringify({ atendimento_id: aid, de: eu, texto: t.slice(0, 2000) }),
    });
    const salvo = Array.isArray(r) ? r[0] : r;
    if (!salvo) return res.status(403).json({ erro: "Sem permissão para mandar recado neste atendimento." });
    return res.status(201).json({ ok: true, mensagem: salvo });
  }

  // Marcar como lidas as que NÃO são minhas: marcar a própria não diz
  // nada, e apagaria o "ele ainda não viu" do outro lado.
  if (req.method === "PATCH") {
    const eu = donoDoToken(tok);
    if (!eu) return res.status(401).json({ erro: "Sessão expirada. Entre de novo." });
    await banco(`${REST_M}?atendimento_id=eq.${aid}&lida_em=is.null&de=neq.${eu}`, {
      method: "PATCH", headers: json(tok),
      body: JSON.stringify({ lida_em: new Date().toISOString() }),
    });
    return res.status(200).json({ ok: true });
  }

  res.setHeader("Allow", "GET, POST, PATCH");
  return res.status(405).json({ erro: "Use GET, POST ou PATCH." });
}

/* ===================== A PONTE DO WHATSAPP =====================
 *
 * Quem chama aqui é o container do Baileys, não um navegador: **não há
 * usuário e não há token**, então isto vem ANTES da checagem de sessão
 * -- como o webhook do ZapSign em api/documento.js.
 *
 * A porta é um segredo compartilhado (`PONTE_SEGREDO`), o mesmo dos
 * dois lados. E a escrita passa pelas funções estreitas da 0055, não
 * pela chave de serviço: se este segredo vazar, o estrago é gravar
 * conversa, não ler a tabela `atendimento` com CPF de cliente dentro
 * (decisões 9 e 42).
 *
 * Mora em api/atendimento.js porque **o teto de 12 funções da Vercel
 * está cheio** e porque a conversa existe para virar lead e
 * atendimento, que é o assunto deste arquivo (mesma razão da
 * decisão 27).
 */
/* A DATA E A HORA QUE A IA CONFIRMOU.
 *
 * O Derek mostrou a mensagem da Ana — "confirmado para o dia
 * 05/10/2026 às 10:00" — e avisou que **a Camila escreve algo
 * completamente diferente, mas sempre confirma uma data e uma hora**.
 * Então o que se procura são as duas coisas juntas, não um molde de
 * frase: molde quebra no dia em que alguém reescreve o texto da IA, e
 * quebra em silêncio.
 *
 * **As duas são obrigatórias.** Hora sozinha ("às 10h") aparece em
 * conversa o tempo todo — "ligo às 10h", "abrimos às 9h" — e viraria
 * agendamento inventado. Data sozinha também: "o carro é de 2019".
 *
 * **Só olha o que SAIU daqui.** O cliente propondo "pode ser dia 7 às
 * 15h?" não é agendamento; agendamento é a loja confirmando.
 *
 * **Data no passado é descartada**, porque é quase sempre referência a
 * outra coisa (a data da compra, a do CRLV). O teto de 120 dias à
 * frente é pela mesma razão, do outro lado.
 */
const MESES_TXT = {
  jan: 1, fev: 2, mar: 3, abr: 4, mai: 5, jun: 6,
  jul: 7, ago: 8, set: 9, out: 10, nov: 11, dez: 12,
};
const SEMANA_TXT = { domingo: 0, segunda: 1, terca: 2, quarta: 3, quinta: 4, sexta: 5, sabado: 6 };

/* CONFIRMAR NÃO É PROPOR, e essa é a distinção inteira.
 *
 * Lendo 22 mensagens reais da Ana e da Camila ficou claro que a maior
 * parte das que falam em hora é **proposta**, não confirmação:
 *
 *   "Tenho quarta-feira às 9h ou às 10h. Qual horário fica melhor?"
 *   "Já liberei seu horário das 15:30. Quer deixar marcado pra amanhã?"
 *   "Perfeito! Sábado às 10h é sua preferência. Ainda não está confirmado."
 *
 * Achar data e hora não basta — **essas três viram agendamento falso**,
 * e agendamento falso é pior que nenhum: põe na agenda da semana gente
 * que não vai aparecer, e a pré-venda deixa de ligar para quem ainda
 * não marcou.
 *
 * Então são três travas, e todas precisam passar:
 *
 *  1. **UMA hora só.** "às 9h ou às 10h" é escolha, não marcação.
 *  2. **Uma palavra de fechamento** (confirmado, agendado, combinado,
 *     te espero, fechado…). É vocabulário de intenção, não molde de
 *     frase: a Ana e a Camila escrevem diferente e as duas usam essas
 *     palavras.
 *  3. **Nenhuma palavra que desmarca** — "ainda não", "qual horário",
 *     "prefere", "tenho vaga". Elas ganham da trava 2, porque
 *     "confirmado" aparece também em "ainda não está confirmado".
 *
 * **O erro que se prefere é o de deixar passar.** Lead que fica em
 * AGENDAR quando já tinha hora marcada custa uma conferência; lead que
 * vai para AGENDADO sem ter hora custa um horário vazio na loja.
 */
const FECHA = /confirmad|agendad|combin(?:ad|ou|amos|ei)|te espero|te aguardo|esperamos voc|fechado|deixei tudo certo|marcad[oa]\s+(?:pra|para)|ficou agendada|j[aá] est[aá] marcad/i;
const DESMARCA = /ainda n[aã]o|n[aã]o est[aá] confirmad|sujeito a|preciso confirmar|qual (?:hor[aá]rio|desses|dia|fica)|fica melhor|prefere|gostaria|quer aproveitar|ficaria bom|hor[aá]rio livre|tenho vaga|tenho dispon[ií]vel|liberei|posso te (?:oferecer|dar)|op[cç][oõ]es/i;

function dataHoraConfirmada(texto, base) {
  const t = String(texto || "");
  if (!t) return null;
  /* PRAZO NÃO É UMA SEGUNDA HORA (28/10/2026). A confirmação da
   * Intermedicar termina em "avise com 2 horas de antecedência"; escrito
   * por extenso passa, mas "me avisa 2h antes" contava como segunda hora
   * e a trava de "uma hora só" descartava a confirmação inteira.
   * Duração ("daqui a 2h", "com 2h de antecedência", "2h antes") sai
   * antes da contagem. */
  const limpo = t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/\b(?:com|em|daqui a|ate)?\s*\d{1,2}\s*(?:h|hs|hrs?|horas?)\s+(?:de\s+)?(?:antecedencia|antes)\b/g, " ")
    .replace(/\bdaqui a\s+\d{1,2}\s*(?:h|hs|hrs?|horas?)\b/g, " ");

  if (!FECHA.test(limpo)) return null;
  if (DESMARCA.test(limpo)) return null;

  // TODAS as horas do texto: duas ou mais e é proposta.
  const horas = [];
  const rxH = /\b(\d{1,2})\s*(?::|h)\s*(\d{2})?\b/g;
  let m;
  while ((m = rxH.exec(limpo))) {
    const h = Number(m[1]), mi = m[2] == null ? 0 : Number(m[2]);
    if (h > 23 || mi > 59) continue;
    // "das 08:30 às 12:30" é horário de funcionamento, não marcação —
    // e aparece como duas horas, que a regra abaixo já recusa.
    const chave = `${h}:${mi}`;
    if (horas.indexOf(chave) < 0) horas.push(chave);
  }
  if (horas.length !== 1) return null;
  const [hora, min] = horas[0].split(":").map(Number);

  const ref = base ? new Date(base) : new Date();
  // O dia de hoje em Joinville, que é o que "amanhã" quer dizer.
  const hojeAqui = new Date(ref.getTime() - 3 * 3600000);
  let ano = null, mes = null, dia = null;

  const md = limpo.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/);
  const mx = limpo.match(/\b(\d{1,2})\s+de\s+([a-z]{3})/);
  const mdia = limpo.match(/\bdia\s+(\d{1,2})\b(?!\s*\/)/);
  const msem = limpo.match(/\b(domingo|segunda|terca|quarta|quinta|sexta|sabado)(?:-feira)?\b/);

  if (md) {
    dia = Number(md[1]); mes = Number(md[2]);
    if (md[3]) { ano = Number(md[3]); if (ano < 100) ano += 2000; }
  } else if (mx && MESES_TXT[mx[2]]) {
    dia = Number(mx[1]); mes = MESES_TXT[mx[2]];
  } else if (/\bamanha\b/.test(limpo)) {
    const d = new Date(hojeAqui.getTime() + 86400000);
    ano = d.getUTCFullYear(); mes = d.getUTCMonth() + 1; dia = d.getUTCDate();
  } else if (/\bhoje\b/.test(limpo)) {
    ano = hojeAqui.getUTCFullYear(); mes = hojeAqui.getUTCMonth() + 1; dia = hojeAqui.getUTCDate();
  } else if (mdia) {
    // "dia 7" sem mês: o mês corrente, e o seguinte se o dia já passou.
    dia = Number(mdia[1]);
    ano = hojeAqui.getUTCFullYear(); mes = hojeAqui.getUTCMonth() + 1;
    if (dia < hojeAqui.getUTCDate()) { mes += 1; if (mes > 12) { mes = 1; ano += 1; } }
  } else if (msem) {
    // "sábado" é o próximo sábado; hoje mesmo não, porque quem marca
    // para hoje escreve "hoje".
    const alvo = SEMANA_TXT[msem[1]];
    const d = new Date(hojeAqui);
    const falta = ((alvo - d.getUTCDay()) + 7) % 7 || 7;
    d.setUTCDate(d.getUTCDate() + falta);
    ano = d.getUTCFullYear(); mes = d.getUTCMonth() + 1; dia = d.getUTCDate();
  } else return null;

  if (!(dia >= 1 && dia <= 31) || !(mes >= 1 && mes <= 12)) return null;
  if (ano == null) {
    ano = hojeAqui.getUTCFullYear();
    if (Date.UTC(ano, mes - 1, dia) < hojeAqui.getTime() - 7 * 86400000) ano += 1;
  }

  /* HORA DE PAREDE, COMO O RESTO DO SISTEMA. Isto já esteve errado, e
   * o erro durou porque o raciocínio parecia o certo: a versão antiga
   * convertia para o instante UTC verdadeiro (`hora + 3`), que é
   * impecável em isolamento e discorda de todos os outros. O Agendador
   * grava `"2026-10-06T10:00:00"` sem fuso, e `horaBR`/`diaBR` LEEM
   * POR FATIA da string — não convertem. Então "10:00" combinado na
   * conversa aparecia na agenda como 13:00, três horas adiante, e o
   * Derek viu em 06/10/2026 com a semana inteira já marcada errada.
   *
   * **A convenção da casa é uma só: o que está guardado é a hora que
   * se lê na parede de Joinville.** Quem mudar isso muda `horaBR`, o
   * `diaBR`, o Agendador, os filtros `agendado_para=gte.…` e as
   * comparações `.slice(0, 10)` da agenda semanal — todos de uma vez. */
  const parede = Date.UTC(ano, mes - 1, dia, hora, min, 0);
  if (isNaN(parede)) return null;
  /* As duas guardas abaixo comparam MOMENTO com MOMENTO, e é por isso
   * que o `+3` continua existindo aqui: sem ele, um horário marcado
   * para dentro das próximas três horas cairia na recusa de "já
   * passou" e o lead não sairia de AGENDAR. */
  const instante = parede + 3 * 3600000;
  const agora = ref.getTime();
  if (instante < agora - 2 * 3600000) return null;
  if (instante > agora + 120 * 86400000) return null;
  return new Date(parede).toISOString();
}

async function ponte(req, res) {
  const segredo = process.env.PONTE_SEGREDO || "";
  if (!segredo || req.headers["x-ponte-segredo"] !== segredo) {
    return res.status(401).json({ ok: false, erro: "sem permissão" });
  }
  if (req.method !== "POST") { res.setHeader("Allow", "POST"); return res.status(405).json({ ok: false }); }

  const c = (req.body && typeof req.body === "object") ? req.body : {};
  const canal = String(c.canal || "").trim();
  const acao = String(req.query.acao || "");

  // `fetch` direto na RPC: estas funções são o único caminho de
  // escrita da ponte, e chamá-las pela chave anônima é o que mantém a
  // de serviço fora daqui.
  const rpc = async (nome, corpo) => {
    const r = await fetch(`${URL_BASE}/rest/v1/rpc/${nome}`, {
      method: "POST",
      headers: { apikey: ANON, Authorization: `Bearer ${ANON}`, "Content-Type": "application/json" },
      // As funções wa_* do banco exigem o segredo (0124): a chave anônima é pública.
      body: JSON.stringify(/^wa_/.test(nome) ? { ...corpo, p_segredo: process.env.IA_SEGREDO || "" } : corpo),
    });
    const txt = await r.text();
    if (!r.ok) { const e = new Error(txt.slice(0, 200)); e.status = r.status; throw e; }
    try { return txt ? JSON.parse(txt) : null; } catch (x) { return null; }
  };

  if (acao === "entrada") {
    const tipo = ["texto", "midia", "botao", "reacao"].indexOf(String(c.tipo)) >= 0 ? String(c.tipo) : null;
    if (!tipo) return res.status(200).json({ ok: true, pulado: "tipo não tratado" });
    // Botão e mídia viajam inteiros em `anexo`: o formato é da ponte e
    // pode crescer sem migration nova.
    const anexo = c.tipo === "midia" ? (c.midia || null) : c.tipo === "botao" ? (c.botao || null) : c.tipo === "reacao" ? (c.reacao || null)
      // Texto que responde a outro (a ponte manda o trecho citado, 09/11/2026).
      : c.tipo === "texto" && c.responde && typeof c.responde === "object"
        ? { responde: { wa_id: String(c.responde.wa_id || "").slice(0, 80), texto: String(c.responde.texto || "").slice(0, 300) } } : null;
    const texto = c.tipo === "texto" ? String(c.texto || "")
      : c.tipo === "botao" ? String((c.botao && c.botao.title) || "")
      : c.tipo === "midia" ? String((c.midia && c.midia.legenda) || "") : "";
    /* MENSAGEM DE GRUPO (0104): só número de operação recebe, e a função
     * do banco recusa os outros. Não passa pelo funil: grupo não é lead. */
    if (c.grupo && c.grupo.id) {
      try {
        const id = await rpc("wa_receber_grupo", {
          p_canal: canal, p_grupo: String(c.grupo.id), p_nome: String(c.grupo.nome || ""), p_autor: String(c.autor || ""),
          p_wa_id: String(c.id || ""), p_eco: !!c.eco, p_tipo: tipo, p_texto: texto, p_anexo: anexo,
          p_quando: new Date(Number(c.quando) || Date.now()).toISOString(),
        });
        return res.status(200).json({ ok: true, novo: !!id });
      } catch (e) { return res.status(200).json({ ok: false, erro: String(e.message || e).slice(0, 180) }); }
    }
    try {
      const id = await rpc("wa_receber", {
        p_canal: canal, p_telefone: String(c.fone || ""), p_nome: String(c.nome || ""),
        p_wa_id: String(c.id || ""), p_eco: !!c.eco, p_tipo: tipo, p_texto: texto,
        p_anexo: anexo, p_quando: new Date(Number(c.quando) || Date.now()).toISOString(),
        p_anuncio: c.referral || null,
      });
      /* A CONVERSA MOVE O LEAD (0059), e aqui só se diz o que
       * aconteceu — quem decide se isso muda alguma coisa é a função
       * do banco. A regra viver em dois lugares é como ela passa a
       * divergir de si mesma.
       *
       * Falha em silêncio: o funil é consequência da conversa, e um
       * erro aqui não pode fazer a ponte devolver erro e reentregar a
       * mensagem em laço. */
      if (id) {
        try {
          const quando = c.eco ? dataHoraConfirmada(texto, c.quando ? Number(c.quando) : Date.now()) : null;
          const DO_CANAL = { "prospeccao-ativa": "prospeccao", tv: "tv", loja: "fluxo_loja" };
          await rpc("wa_lead_avanca", {
            p_mensagem: id,
            p_evento: quando ? "agendou" : c.eco ? "nada" : "respondeu",
            p_quando: quando,
            p_origem: c.referral ? "facebook" : (DO_CANAL[canal] || "outro"),
          });
        } catch (e) {}
      }
      // `novo: false` = a ponte reentregou algo que já estava aqui.
      return res.status(200).json({ ok: true, novo: !!id });
    } catch (e) { return res.status(200).json({ ok: false, erro: String(e.message || e).slice(0, 180) }); }
  }

  if (acao === "status") {
    try {
      const ok = await rpc("wa_estado", {
        p_canal: canal, p_telefone: String(c.fone || ""),
        p_wa_id: String(c.id || ""), p_estado: String(c.status || ""),
      });
      return res.status(200).json({ ok: !!ok });
    } catch (e) { return res.status(200).json({ ok: false }); }
  }

  if (acao === "estado") {
    // Guarda o número assim que o QR é lido -- antes disso ninguém
    // sabe qual número aquele canal virou.
    const fone = String(c.numero || "").replace(/\D/g, "");
    // Pela função da 0056, não por PATCH: a RLS da 0054 recusaria a
    // chave anônima com 0 linhas e silêncio, e a coluna ficaria vazia
    // para sempre sem ninguém saber por quê.
    if (fone && canal) {
      try { await rpc("wa_numero", { p_canal: canal, p_telefone: fone }); } catch (e) {}
    }
    // A ponte pergunta ao conectar se este número recebe grupo (0104).
    let grupos = false;
    try { grupos = !!(await rpc("wa_canal_grupos", { p_canal: canal })); } catch (e) {}
    return res.status(200).json({ ok: true, grupos });
  }

  /* COLETA NÃO GUARDA ARQUIVO, e isso é decisão, não esquecimento.
   * Guardar mídia pediria a chave de serviço no Storage -- um terceiro
   * uso que a decisão 9 proíbe sem conversa. A mensagem fica
   * registrada com tipo, mime, nome e legenda; o arquivo em si
   * continua no WhatsApp. Quando a mídia for necessária, isto vira
   * assunto próprio. */
  if (acao === "midia") return res.status(200).json({ ok: true, chave: "" });

  return res.status(400).json({ ok: false, erro: "ação desconhecida" });
}

module.exports = async function handler(req, res) {
  if (!URL_BASE || !ANON) {
    return res.status(500).json({ erro: "SUPABASE_URL ou SUPABASE_ANON_KEY não configurados." });
  }

  // Antes da checagem de sessão: quem chama é servidor, não gente.
  if (String(req.query.recurso || "") === "ponte") {
    try { return await ponte(req, res); }
    catch (e) { return res.status(200).json({ ok: false, erro: "falhou" }); }
  }

  const tok = tokenDe(req);
  if (!tok) return res.status(401).json({ erro: "Sessão expirada. Entre de novo." });

  /* ===================== AS AÇÕES =====================
   *
   * Pedido do Derek em 05/10/2026: *"tarefas para o meu pré-vendas
   * fazer de acordo com certas situações. como se fosse uma
   * programação de automação, mas feita manualmente através de listas
   * de ação"*. O exemplo dele é a primeira regra: cliente há três dias
   * em AGENDAR que ainda não agendou.
   *
   * **O quadro mostra onde cada um está; as ações dizem em quem
   * encostar hoje.** São perguntas diferentes: o quadro é o estado, e
   * olhar estado não diz quem está parado há tempo demais. Sem isto,
   * o lead que ninguém tocou continua no mesmo lugar para sempre e
   * ninguém percebe — é o vazamento silencioso que a decisão 27 já
   * descreve no agendamento que passou.
   *
   * **As regras são calculadas, não gravadas.** Nada de uma tabela de
   * tarefas que precisa ser criada, marcada como feita e limpa: a
   * lista é consequência do estado, então ela se esvazia sozinha
   * quando o trabalho é feito — e volta a encher sozinha. Marcar
   * "feito" sem mudar o lead seria mentira que o quadro desmente.
   *
   * **A ordem das listas é a ordem de urgência**, porque é a ordem em
   * que elas devem ser trabalhadas: primeiro quem está na loja hoje,
   * depois quem está esperando resposta agora, e por último quem
   * esfriou.
   */
  if (String(req.query.recurso || "") === "acoes") {
    const dias = Math.min(60, Math.max(0.05, Number(req.query.dias) || 3));
    /* O FILTRO DE CALL monta a lista personalizada que o Derek pediu:
     * "só de primeira call", por exemplo. `10` quer dizer dez OU MAIS
     * — quem já levou dez ligações é uma decisão, não um número. */
    const call = req.query.call == null || req.query.call === "" ? null : Number(req.query.call);
    const agora = Date.now();
    const atras = (n) => new Date(agora - n * 86400000).toISOString();

    const [leads, convs] = await Promise.all([
      // Com ordem e folga (03/11/2026): eram 1.000 sem ordem com 1.486 leads,
      // e lead recente podia ficar fora de todas as listas.
      banco(`${REST("lead")}?select=${CAMPOS_LEAD}&excluido_em=is.null&order=atualizado_em.desc&limit=4000`, { headers: cabecalhos(tok) }),
      banco(`${URL_BASE}/rest/v1/wa_conversa?select=telefone,lead_id,ultima_de_fora,respondida_em,lida_em,nao_lida,ultima_em,wa_canal(slug,nome,comercial)&order=ultima_em.desc&limit=4000`,
        { headers: cabecalhos(tok) }).catch(() => []),
    ]);

    /* QUEM ESTÁ CALADO, E DE QUAL LADO — a pergunta do Derek em
     * 05/10/2026: *"aqui o parado seria: o cliente não respondeu,
     * certo?"*. Estava impreciso: "parado" queria dizer **nada
     * mudou**, que junta dois problemas opostos.
     *
     *  - a ÚLTIMA foi deles  → nós é que devemos resposta;
     *  - a ÚLTIMA foi nossa  → o cliente sumiu.
     *
     * São ações diferentes: no primeiro caso responde-se agora, no
     * segundo liga-se. Juntos numa lista só, a pré-venda não sabe o
     * que fazer com o nome que está vendo.
     */
    const esperando = {};   // eles falaram por último
    const semResposta = {}; // nós falamos por último
    (convs || []).forEach((c) => {
      const ca = Array.isArray(c.wa_canal) ? c.wa_canal[0] : c.wa_canal;
      if (!ca || ca.comercial === false || !c.lead_id) return;
      const deles = c.ultima_de_fora || "";
      const nossa = c.respondida_em || "";
      // Dada por lida sem resposta (0105): não está esperando, e também
      // não é "nós falamos por último" — alguém decidiu que não precisava.
      if (conversaEsperando(c)) esperando[c.lead_id] = deles || c.ultima_em;
      else if (nossa && !(c.lida_em && c.lida_em > nossa)) semResposta[c.lead_id] = c.ultima_em || nossa;
    });

    const hoje = hojeAqui();
    const todos = leads || [];
    const vivo = (l) => ["compareceu", "perdido"].indexOf(l.status) < 0;

    /* QUEM TEM RETORNO MARCADO TEM DONO: a coluna "Contato futuro" do
     * quadro (o Diego, 07/10/2026). Lead em `novo`/`em_contato` com
     * `proximo_contato` é um combinado — "me liga quinta" — e não
     * pode aparecer como "o cliente sumiu" ou "parado em Agendar", que
     * cobram a pessoa por algo que ela já resolveu. Ele tem lista
     * própria, que só acende quando a data chega. */
    const comRetorno = (l) => ["novo", "em_contato"].indexOf(l.status) >= 0 && !!l.proximo_contato;

    /* QUEM FOI MARCADO COMO FORA DA REGIÃO TAMBÉM SAI DESSAS COBRANÇAS
     * (o Diego, 07/10/2026): ele não está mais na fila de trabalho do
     * quadro, e cobrar "o cliente sumiu" de quem a pré-venda decidiu
     * não perseguir é fazer a pessoa resolver duas vezes. **Só vale
     * para a marca à mão (`fora_regiao`)**: a lista de cidades da loja
     * mora na tela, e levá-la para cá criaria duas listas do mesmo
     * recorte — quem mexer em uma teria de lembrar da outra. Lead que
     * está fora só pela cidade digitada continua aparecendo aqui, e o
     * quadro o esconde; se isso incomodar, é marcar com o botão. */
    const deFora = (l) => l.fora_regiao === true;

    const naCall = (l) => call == null ? true
      : call >= 10 ? (Number(l.ligacoes) || 0) >= 10
      : (Number(l.ligacoes) || 0) === call;

    /* AS LISTAS DE PRAZO SÃO SÓ ALGUMAS, e a tela precisa dizer
     * quais. O Derek mexeu o prazo de 1 para 14 dias, não viu número
     * nenhum mudar e concluiu que não filtrava — estava filtrando, mas
     * em listas que estavam vazias, e o controle parecia morto.
     *
     * **"Escreveram e ninguém respondeu" fica de fora de propósito**:
     * ela é AGORA. Exigir idade mínima ali esconderia justamente quem
     * acabou de escrever, que é o mais urgente de todos.
     */
    const listas = [
      {
        id: "hoje",
        titulo: "Na loja hoje",
        porque: "Confirme que vêm, e marque quem chegou.",
        cor: "verde",
        leads: todos.filter((l) => ["agendado", "confirmado"].indexOf(l.status) >= 0 &&
          String(l.agendado_para || "").slice(0, 10) === hoje),
      },
      {
        id: "passou",
        titulo: "Passou a hora e ninguém marcou",
        porque: "Diga se veio ou não — sem isso o lead fica parado e o funil não fecha.",
        cor: "laranja",
        leads: todos.filter((l) => ["agendado", "confirmado"].indexOf(l.status) >= 0 &&
          l.agendado_para && String(l.agendado_para).slice(0, 16) < new Date(agora - (3 + 2) * 3600000).toISOString().slice(0, 16)),
      },
      {
        id: "amanha",
        titulo: "Amanhã, ainda sem confirmar",
        porque: "A confirmação da véspera é o que separa agendado de comparecido.",
        cor: "roxo",
        leads: todos.filter((l) => l.status === "agendado" && !l.confirmado_em &&
          String(l.agendado_para || "").slice(0, 10) ===
            new Date(Date.parse(`${hoje}T12:00:00Z`) + 86400000).toISOString().slice(0, 10)),
      },
      {
        id: "esperando",
        titulo: "Escreveram e ninguém respondeu",
        porque: "O cliente está esperando agora. É o que esfria mais rápido.",
        cor: "laranja",
        leads: todos.filter((l) => vivo(l) && esperando[l.id]),
      },
      {
        id: "retorno",
        titulo: "Ligar de volta: o dia chegou",
        porque: "Ficou combinado de ligar hoje — ou o dia já passou. Promessa feita ao cliente e não cumprida é o que mais esfria.",
        cor: "laranja",
        leads: todos.filter((l) => comRetorno(l) && String(l.proximo_contato).slice(0, 10) <= hoje),
      },
      {
        id: "sumiu",
        prazo: true,
        titulo: `Mandamos e o cliente sumiu há ${rotuloPrazo(dias)}`,
        porque: "A última palavra foi nossa e ele não voltou. É ligação, não mensagem — mensagem ele já não respondeu.",
        cor: "roxo",
        leads: todos.filter((l) => vivo(l) && !comRetorno(l) && !deFora(l) && semResposta[l.id] && semResposta[l.id] < atras(dias)),
      },
      {
        id: "parado",
        prazo: true,
        titulo: `Em Agendar há ${rotuloPrazo(dias)}, sem conversa`,
        porque: "Entrou por fora do WhatsApp e ninguém moveu. Só o telefone resolve.",
        cor: "roxo",
        leads: todos.filter((l) => l.status === "em_contato" && !comRetorno(l) && !deFora(l) && !esperando[l.id] && !semResposta[l.id] &&
          String(l.atualizado_em || l.criado_em) < atras(dias)),
      },
      {
        id: "novo",
        titulo: `Novos há ${rotuloPrazo(dias)} que ninguém tocou`,
        porque: "Entraram e ninguém falou com eles ainda.",
        cor: "roxo",
        prazo: true,
        leads: todos.filter((l) => l.status === "novo" && !comRetorno(l) && !deFora(l) && String(l.criado_em) < atras(dias)),
      },
      {
        id: "remarcar",
        prazo: true,
        titulo: "Não vieram e não foram remarcados",
        porque: "Quem não veio é justamente quem precisa de ligação (decisão 27).",
        cor: "laranja",
        leads: todos.filter((l) => l.status === "nao_compareceu" &&
          String(l.atualizado_em || l.criado_em) < atras(dias)),
      },
      {
        id: "voltar",
        titulo: "Perdidos de seis meses atrás",
        porque: "Quem não quis naquele dia pode querer agora — enquanto tem carro, é lead.",
        cor: "cinza",
        leads: todos.filter((l) => l.status === "perdido" && String(l.atualizado_em || l.criado_em) < atras(180)),
      },
    ];

    // Lista vazia não aparece: painel cheio de zeros ensina a ignorar
    // o painel.
    return res.status(200).json({
      dias,
      call,
      // Para a tela poder dizer "ninguém passou do prazo" em vez de
      // simplesmente não mostrar nada.
      listas_de_prazo: listas.filter((x) => x.prazo).map((x) => x.id),
      listas: listas.map((x) => ({ ...x, leads: x.leads.filter(naCall) }))
        .filter((x) => x.leads.length).map((x) => ({
        ...x,
        leads: x.leads
          .sort((a, b) => String(a.agendado_para || a.proximo_contato || a.atualizado_em || "").localeCompare(String(b.agendado_para || b.proximo_contato || b.atualizado_em || "")))
          .slice(0, 60),
        total: x.leads.length,
      })),
    });
  }

  /* A CAIXA DE ENTRADA: TODAS AS CONVERSAS NUM LUGAR SÓ.
   *
   * Era o pedido do Derek desde o começo -- seis números de WhatsApp,
   * e hoje cada um só existe no celular em que está.
   *
   * **É da equipe, não do gerente.** A RLS da 0054 abre `wa_conversa`
   * e `wa_mensagem` para `e_equipe()`: quem atende precisa ver a
   * conversa. Só o CADASTRO dos números é do gerente (`?recurso=wa`).
   *
   * **A lista traz o canal e a última mensagem na mesma consulta**,
   * pelo embutido do PostgREST. Uma ida ao banco em vez de uma por
   * linha -- mesma razão da lista do CRM (decisão 10).
   */
  if (String(req.query.recurso || "") === "conversas") {
    const REST_CV = `${URL_BASE}/rest/v1/wa_conversa`;
    const id = String(req.query.id || "");

    /* "VIRAR LEAD": o elo que faltava, e sem redigitar nada.
     *
     * Em 03/10/2026 havia 205 conversas e SEIS leads no sistema
     * inteiro, nenhum da última semana. Não é que o canal não
     * converta: é que a conversa nunca vira registro, então não há o
     * que medir por canal (decisão 37). Pedir que a pré-venda digite
     * de novo um nome e um telefone que já estão na tela é como esse
     * registro deixa de ser feito -- a mesma lição do "chegou" da
     * decisão 27.
     *
     * **A ligação é gravada aqui**, em `wa_conversa.lead_id`. O funil
     * também casa por telefone, para alcançar lead criado por outro
     * caminho; isto é o vínculo explícito, que não depende de o
     * telefone ter sido digitado igual.
     *
     * **Idempotente**: conversa que já tem lead devolve o mesmo, como
     * o "chegou". Dois toques no botão não criam duas fichas.
     */
    /* RESPONDER DAQUI (28/10/2026). O Derek mostrou a Amanda, da
     * pré-venda, clicando no rodapé da conversa e não conseguindo
     * escrever: *"amanda não consegue responder clientes por ali"*. A
     * caixa de entrada nasceu só de leitura porque a ponte não mandava
     * nada (decisão 48); desde a Flávia ela manda, e a resposta pode sair
     * do número em que o cliente escreveu sem a pessoa ter de achar o
     * celular dele.
     *
     * A conversa é lida com o token de quem escreve: se a RLS não a
     * devolve, nada sai. A ponte não ecoa o que ela mesma mandou, então
     * a mensagem é gravada aqui, como da loja (`eco`), com o id que o
     * WhatsApp devolveu — e é esse id, fora da `ia_resposta`, que faz a
     * Flávia entender que uma pessoa assumiu e sair da conversa por 12
     * horas (decisão 64). Uma confirmação de horário escrita aqui move o
     * lead como a da ponte, pelo mesmo leitor. */
    /* CONVERSA NOVA, COM QUEM AINDA NÃO ESTÁ NA CAIXA (03/11/2026, o
     * Derek: "fui tentar chamar um contato novo pelo WhatsApp do adm e não
     * consegui, só dá pra conversar com contatos que já estão em
     * conversa"). A caixa só respondia a quem tinha escrito.
     *
     *   GET  ?recurso=conversas&acao=numeros        os números ativos (a equipe lê, 0054)
     *   POST ?recurso=conversas&acao=nova  {canal, telefone, texto, nome?}
     *
     * O número é lido com o token de quem escreve, como no "enviar". A
     * mensagem sai pela ponte, e a conversa nasce no `wa_receber` (eco),
     * como as da Flávia: a ponte não ecoa o que ela mesma manda. Mensagem
     * que sai NÃO cria lead (0059) — escrever para quem nunca falou com a
     * loja é contato, não lead. */
    if (req.method === "GET" && String(req.query.acao || "") === "numeros") {
      const ns = await banco(`${URL_BASE}/rest/v1/wa_canal?select=slug,nome,comercial,uso&ativo=eq.true&order=nome`, { headers: cabecalhos(tok) });
      return res.status(200).json({ numeros: ns || [] });
    }
    if (req.method === "POST" && String(req.query.acao || "") === "nova") {
      const c = await lerCorpo(req) || {};
      const texto = String(c.texto || "").replace(/\r/g, "").trim();
      if (!texto) return res.status(400).json({ erro: "Escreva a mensagem." });
      if (texto.length > 4000) return res.status(400).json({ erro: "Mensagem longa demais (o limite é 4.000 caracteres)." });
      let fone = String(c.telefone || "").replace(/\D/g, "");
      if (fone.length === 10 || fone.length === 11) fone = `55${fone}`;
      if (!/^55\d{10,11}$/.test(fone)) return res.status(400).json({ erro: "Telefone com DDD, por exemplo (47) 99999-9999." });
      const slug = String(c.canal || "").trim();
      const ca = (await banco(`${URL_BASE}/rest/v1/wa_canal?select=slug,nome,ativo,uso&slug=eq.${encodeURIComponent(slug)}`, { headers: cabecalhos(tok) }) || [])[0];
      if (!ca) return res.status(404).json({ erro: "Escolha o número que vai mandar." });
      // O vendedor (0189) só começa conversa pelo número da venda a particular.
      if (ca.uso !== "particular") {
        const p = await banco(`${URL_BASE}/rest/v1/perfil?select=papel&id=eq.${donoDoToken(tok)}`, { headers: cabecalhos(tok) }).catch(() => null);
        if (p && p[0] && p[0].papel === "vendedor") return res.status(403).json({ erro: "O vendedor manda só pelo número da venda a particular." });
      }
      if (ca.ativo === false) return res.status(409).json({ erro: "Este número está desativado." });
      const segredo = process.env.PONTE_SEGREDO || "";
      const base = process.env.PONTE_URL || "";
      if (!segredo || (!req.ponte && !base)) return res.status(503).json({ erro: "A ponte do WhatsApp não está configurada." });
      let d = {};
      try {
        const alvo = `${base || "https://ponte"}/enviar?canal=${encodeURIComponent(ca.slug)}`;
        const pedido = {
          method: "POST", signal: AbortSignal.timeout(30000),
          headers: { "x-ponte-segredo": segredo, "Content-Type": "application/json" },
          body: JSON.stringify({ para: fone, conteudo: { type: "text", text: { body: texto } } }),
        };
        const r = req.ponte ? await req.ponte.fetch(alvo, pedido) : await fetch(alvo, pedido);
        d = await r.json().catch(() => ({ ok: false, erro: `a ponte respondeu ${r.status}` }));
      } catch (e) { d = { ok: false, erro: "a ponte não respondeu" }; }
      if (!d || !d.ok) return res.status(502).json({ erro: `Não foi enviada: ${limpar((d && d.erro) || "a ponte não mandou")}.` });
      const agora = Date.now();
      let msgId = null;
      try {
        msgId = await banco(`${URL_BASE}/rest/v1/rpc/wa_receber`, {
          method: "POST", headers: json(tok),
          body: JSON.stringify({ p_canal: ca.slug, p_telefone: fone, p_nome: "", p_wa_id: String(d.id || `erp-${agora}`),
            p_eco: true, p_tipo: "texto", p_texto: texto, p_anexo: null, p_quando: new Date(agora).toISOString(), p_anuncio: null, p_segredo: process.env.IA_SEGREDO || "" }),
        });
      } catch (e) {}
      await marcarAutor(tok, msgId);
      let conversaId = null;
      if (msgId) {
        try {
          const m = (await banco(`${URL_BASE}/rest/v1/wa_mensagem?select=conversa_id&id=eq.${msgId}`, { headers: cabecalhos(tok) }) || [])[0];
          conversaId = m ? m.conversa_id : null;
          // O nome digitado vale só para conversa sem nome: o que o cliente
          // pôs no perfil chega na primeira resposta dele (0061).
          const nome = texto && typeof c.nome === "string" ? c.nome.trim().slice(0, 120) : "";
          if (conversaId && nome) {
            await banco(`${REST_CV}?id=eq.${conversaId}&or=(nome.is.null,nome.eq.)`, {
              method: "PATCH", headers: json(tok), body: JSON.stringify({ nome }),
            }).catch(() => {});
          }
        } catch (e) {}
      }
      return res.status(200).json({ ok: true, registrada: !!msgId, conversa_id: conversaId, telefone: fone });
    }

    /* A IA NESTA CONVERSA (0150, o Derek: "uma opção de ligar e desligar a
     * IA naquela conversa, e mostrar se está ligada"). GET diz o estado
     * (ligada, desligada, pausada porque uma pessoa respondeu, número sem
     * IA); POST { modo: "ligada" | "desligada" | null } muda. Ligar zera a
     * pausa: o que uma pessoa escreveu antes deixa de calar a Flávia. */
    if (RX_UUID.test(id) && String(req.query.acao || "") === "ia") {
      if (req.method === "POST") {
        const c = await lerCorpo(req) || {};
        const modo = c.modo === "ligada" || c.modo === "desligada" ? c.modo : null;
        const r = await banco(`${REST_CV}?id=eq.${id}`, {
          method: "PATCH", headers: json(tok, { Prefer: "return=representation" }),
          body: JSON.stringify({ ia_modo: modo, ...(modo === "ligada" ? { ia_ligada_em: new Date().toISOString() } : {}) }),
        });
        if (!(Array.isArray(r) && r.length)) return res.status(403).json({ erro: "Não consegui mudar a IA desta conversa." });
      }
      try {
        const e = await banco(`${URL_BASE}/rest/v1/rpc/ia_estado_conversa`, { method: "POST", headers: json(tok), body: JSON.stringify({ p_conversa: id }) });
        return res.status(200).json({ ia: e || null });
      } catch (x) {
        const msg = String((x && x.message) || "");
        // Login vencido volta 401, para a tela renovar e repetir.
        if (/JWT/i.test(msg)) return res.status(401).json({ erro: "Sessão expirada." });
        // Sem o estado, a faixa some — não derruba a conversa.
        return res.status(200).json({ ia: null, erro: limpar(msg).slice(0, 200) });
      }
    }

    /* LIDA / NÃO LIDA (0105, o Derek: "opção de marcar como LIDO / não
     * lido"). Lida tira de "Não respondidas" até o cliente escrever de
     * novo; não lida põe de volta até alguém responder ou marcar lida. */
    if (RX_UUID.test(id) && req.method === "POST" && String(req.query.acao || "") === "lida") {
      const c = await lerCorpo(req) || {};
      const mud = c.lida === false ? { nao_lida: true, lida_em: null } : { nao_lida: false, lida_em: new Date().toISOString() };
      const r = await banco(`${REST_CV}?id=eq.${id}`, { method: "PATCH", headers: json(tok, { Prefer: "return=representation" }), body: JSON.stringify(mud) });
      const linha = (Array.isArray(r) ? r[0] : r) || null;
      if (!linha) return res.status(403).json({ erro: "Não consegui marcar esta conversa." });
      return res.status(200).json({ ok: true, esperando: conversaEsperando(linha) });
    }

    if (RX_UUID.test(id) && req.method === "POST" && String(req.query.acao || "") === "enviar") {
      const c = await lerCorpo(req);
      const texto = String((c && c.texto) || "").replace(/\r/g, "").trim();
      if (!texto) return res.status(400).json({ erro: "Escreva a mensagem." });
      if (texto.length > 4000) return res.status(400).json({ erro: "Mensagem longa demais (o limite é 4.000 caracteres)." });
      const cv = (await banco(`${REST_CV}?select=id,telefone,grupo,wa_canal(slug,nome,ativo)&id=eq.${id}`, { headers: cabecalhos(tok) }) || [])[0];
      if (!cv || !cv.wa_canal) return res.status(404).json({ erro: "Conversa não encontrada." });
      if (cv.wa_canal.ativo === false) return res.status(409).json({ erro: "Este número está desativado." });
      const segredo = process.env.PONTE_SEGREDO || "";
      const base = process.env.PONTE_URL || "";
      if (!segredo || (!req.ponte && !base)) return res.status(503).json({ erro: "A ponte do WhatsApp não está configurada." });
      const slug = cv.wa_canal.slug;
      /* RESPONDER CITANDO (09/11/2026, o administrativo: "precisamos das
       * opções de responder e encaminhar"). A mensagem citada é lida com o
       * token e DENTRO desta conversa — não se cita o que é de outra. A
       * ponte monta a citação do WhatsApp com o id dela (`responde`); aqui
       * fica o trecho, para o balão mostrar a que se respondeu. No grupo,
       * a citação precisa de quem escreveu: o telefone que veio no `autor`. */
      let responde = null, citada = null;
      const rid = String((c && c.responde) || "");
      if (RX_UUID.test(rid)) {
        const q = (await banco(`${URL_BASE}/rest/v1/wa_mensagem?select=id,wa_id,eco,tipo,texto,anexo,autor&id=eq.${rid}&conversa_id=eq.${id}`, { headers: cabecalhos(tok) }) || [])[0];
        if (q && q.wa_id && !/^erp-/.test(q.wa_id)) {
          const an = q.anexo && typeof q.anexo === "object" ? q.anexo : {};
          const trecho = String(q.texto || (q.tipo === "midia" ? `📎 ${an.nome || "arquivo"}` : "") || "").slice(0, 300);
          const foneAutor = (String(q.autor || "").match(/(\d{10,15})\s*$/) || [])[1] || "";
          responde = { id: q.wa_id, deMim: !!q.eco, texto: trecho,
            participante: cv.grupo && !q.eco && foneAutor ? `${foneAutor}@s.whatsapp.net` : undefined };
          citada = { id: q.id, texto: trecho, autor: q.eco ? "Você" : (String(q.autor || "").split(" · ")[0] || "") };
        }
      }
      let d = {};
      try {
        const alvo = `${base || "https://ponte"}/enviar?canal=${encodeURIComponent(slug)}`;
        const pedido = {
          method: "POST", signal: AbortSignal.timeout(30000),
          headers: { "x-ponte-segredo": segredo, "Content-Type": "application/json" },
          body: JSON.stringify({ para: cv.telefone, conteudo: { type: "text", text: { body: texto }, ...(responde ? { responde } : {}) } }),
        };
        const r = req.ponte ? await req.ponte.fetch(alvo, pedido) : await fetch(alvo, pedido);
        d = await r.json().catch(() => ({ ok: false, erro: `a ponte respondeu ${r.status}` }));
      } catch (e) { d = { ok: false, erro: "a ponte não respondeu" }; }
      if (!d || !d.ok) return res.status(502).json({ erro: `Não foi enviada: ${limpar((d && d.erro) || "a ponte não mandou")}. O número está conectado em Números do WhatsApp?` });
      const agora = Date.now();
      let msgId = null;
      try {
        // Grupo grava pela função de grupo: pela `wa_receber` o id
        // `…@g.us` viraria um telefone e a resposta cairia em outra conversa.
        const comum = { p_canal: slug, p_wa_id: String(d.id || `erp-${agora}`), p_eco: true, p_tipo: "texto", p_texto: texto,
          p_anexo: citada ? { responde: citada } : null, p_quando: new Date(agora).toISOString(), p_segredo: process.env.IA_SEGREDO || "" };
        msgId = cv.grupo
          ? await banco(`${URL_BASE}/rest/v1/rpc/wa_receber_grupo`, { method: "POST", headers: json(tok), body: JSON.stringify({ ...comum, p_grupo: cv.telefone, p_nome: "", p_autor: "" }) })
          : await banco(`${URL_BASE}/rest/v1/rpc/wa_receber`, { method: "POST", headers: json(tok), body: JSON.stringify({ ...comum, p_telefone: cv.telefone, p_nome: "", p_anuncio: null }) });
      } catch (e) { /* saiu para o cliente; só não ficou registrada aqui */ }
      await marcarAutor(tok, msgId);
      if (msgId) {
        try {
          const quando = dataHoraConfirmada(texto, agora);
          if (quando) {
            const DO_CANAL = { "prospeccao-ativa": "prospeccao", tv: "tv", loja: "fluxo_loja" };
            await banco(`${URL_BASE}/rest/v1/rpc/wa_lead_avanca`, {
              method: "POST", headers: json(tok),
              body: JSON.stringify({ p_mensagem: msgId, p_evento: "agendou", p_quando: quando, p_origem: DO_CANAL[slug] || "outro", p_segredo: process.env.IA_SEGREDO || "" }),
            });
          }
        } catch (e) {}
      }
      return res.status(200).json({ ok: true, registrada: !!msgId });
    }

    /* APAGAR PARA TODOS E EDITAR (28/11/2026, a Meiriane pelo suporte: "há
     * possibilidade de editar ou apagar a mensagem enviada"). Só mensagem
     * que a loja mandou, lida com o token e DENTRO desta conversa. O prazo
     * é o do WhatsApp (editar 15 min, apagar 2 dias): fora dele o servidor
     * de lá aceita e não muda nada no celular do cliente, então a recusa é
     * aqui, com o motivo. O texto original NÃO some do sistema: fica em
     * `anexo.apagada` / `anexo.editada`, com quem fez e quando. */
    if (RX_UUID.test(id) && req.method === "POST" && ["apagar", "editar"].indexOf(String(req.query.acao || "")) >= 0) {
      const acao = String(req.query.acao);
      const c = await lerCorpo(req) || {};
      const mid = String(c.mensagem || "");
      if (!RX_UUID.test(mid)) return res.status(400).json({ erro: "Faltou a mensagem." });
      const novoTexto = String(c.texto || "").replace(/\r/g, "").trim();
      if (acao === "editar" && !novoTexto) return res.status(400).json({ erro: "Escreva o texto novo." });
      if (novoTexto.length > 4000) return res.status(400).json({ erro: "Mensagem longa demais (o limite é 4.000 caracteres)." });
      const cv = (await banco(`${REST_CV}?select=id,telefone,grupo,wa_canal(slug,ativo)&id=eq.${id}`, { headers: cabecalhos(tok) }) || [])[0];
      if (!cv || !cv.wa_canal) return res.status(404).json({ erro: "Conversa não encontrada." });
      const m = (await banco(`${URL_BASE}/rest/v1/wa_mensagem?select=id,wa_id,eco,tipo,texto,anexo,quando&id=eq.${mid}&conversa_id=eq.${id}`, { headers: cabecalhos(tok) }) || [])[0];
      if (!m) return res.status(404).json({ erro: "Mensagem não encontrada nesta conversa." });
      if (!m.eco) return res.status(409).json({ erro: "Só dá para apagar ou editar mensagem que a loja mandou." });
      if (!m.wa_id || /^erp-/.test(String(m.wa_id))) return res.status(409).json({ erro: "Esta mensagem ficou sem o identificador do WhatsApp; apague pelo celular." });
      const an = m.anexo && typeof m.anexo === "object" ? m.anexo : {};
      if (an.apagada) return res.status(409).json({ erro: "Esta mensagem já foi apagada." });
      const idadeMin = (Date.now() - Date.parse(m.quando)) / 60000;
      if (acao === "editar") {
        if (m.tipo !== "texto") return res.status(409).json({ erro: "Só mensagem de texto pode ser editada." });
        if (idadeMin > 15) return res.status(409).json({ erro: "O WhatsApp só deixa editar até 15 minutos depois de enviar." });
        if (novoTexto === String(m.texto || "")) return res.status(200).json({ ok: true });
      } else if (idadeMin > 2 * 24 * 60) {
        return res.status(409).json({ erro: "O WhatsApp só deixa apagar para todos até 2 dias depois de enviar." });
      }
      const segredo = process.env.PONTE_SEGREDO || "";
      const base = process.env.PONTE_URL || "";
      if (!segredo || (!req.ponte && !base)) return res.status(503).json({ erro: "A ponte do WhatsApp não está configurada." });
      let d = {};
      try {
        const alvo = `${base || "https://ponte"}/alterar?canal=${encodeURIComponent(cv.wa_canal.slug)}`;
        const pedido = {
          method: "POST", signal: AbortSignal.timeout(30000),
          headers: { "x-ponte-segredo": segredo, "Content-Type": "application/json" },
          body: JSON.stringify({ para: cv.telefone, id: m.wa_id, acao, texto: novoTexto }),
        };
        const r = req.ponte ? await req.ponte.fetch(alvo, pedido) : await fetch(alvo, pedido);
        d = await r.json().catch(() => ({ ok: false, erro: `a ponte respondeu ${r.status}` }));
      } catch (e) { d = { ok: false, erro: "a ponte não respondeu" }; }
      if (!d || !d.ok) return res.status(502).json({ erro: `Não deu: ${limpar((d && d.erro) || "a ponte não aceitou")}.` });
      let nome = null;
      try {
        const eu = donoDoToken(tok);
        nome = eu ? ((await banco(`${URL_BASE}/rest/v1/perfil?select=nome&id=eq.${eu}&limit=1`, { headers: cabecalhos(tok) }) || [])[0] || {}).nome || null : null;
      } catch (e) {}
      const marca = { por: nome, em: new Date().toISOString() };
      const mud = acao === "apagar"
        ? { anexo: { ...an, apagada: marca } }
        : { texto: novoTexto, anexo: { ...an, editada: { ...marca, antes: String((an.editada && an.editada.antes) || m.texto || "").slice(0, 4000) } } };
      let gravou = false;
      try {
        const g = await banco(`${URL_BASE}/rest/v1/wa_mensagem?id=eq.${mid}`, { method: "PATCH", headers: json(tok, { Prefer: "return=representation" }), body: JSON.stringify(mud) });
        gravou = Array.isArray(g) ? g.length > 0 : !!g;
      } catch (e) {}
      return res.status(200).json({ ok: true, registrada: gravou });
    }

    if (RX_UUID.test(id) && req.method === "POST" && String(req.query.acao || "") === "lead") {
      const atual = (await banco(`${REST_CV}?select=id,telefone,nome,lead_id,anuncio,wa_canal(slug,nome,comercial)&id=eq.${id}`,
        { headers: cabecalhos(tok) }) || [])[0];
      if (!atual) return res.status(404).json({ erro: "Conversa não encontrada." });
      if (atual.lead_id) return res.status(200).json({ lead_id: atual.lead_id, ja_existia: true });

      const ca = Array.isArray(atual.wa_canal) ? atual.wa_canal[0] : atual.wa_canal;
      /* NEM TODO NÚMERO É CANAL COMERCIAL (0058). O administrativo
       * atende lojista, cartório e despachante: quem escreve ali não é
       * cliente querendo vender carro, e virar lead sujaria as duas
       * pontas do funil — infla o volume e derruba a conversão de um
       * número que nunca teve a intenção de converter.
       *
       * A recusa é aqui e não só na tela: esconder o botão é
       * conveniência, não controle. */
      if (ca && ca.comercial === false) {
        return res.status(409).json({ erro: `"${ca.nome}" não é canal comercial — conversa dele não vira lead.` });
      }
      /* A ORIGEM SAI DO CANAL, que é o que esta tela toda existe para
       * medir. Anúncio na primeira mensagem ganha do canal: ele diz de
       * onde a pessoa veio, enquanto o canal diz só por onde ela
       * entrou. O que não se sabe vira `outro` em vez de um palpite --
       * origem errada estraga o funil inteiro. */
      const DO_CANAL = { "prospeccao-ativa": "prospeccao", tv: "tv", loja: "fluxo_loja", "administrativo-da-loja": "fluxo_loja" };
      const c2 = (req.body && typeof req.body === "object") ? req.body : {};
      const origem = ORIGENS.indexOf(String(c2.origem || "")) >= 0 ? String(c2.origem)
        : atual.anuncio ? "facebook"
        : (DO_CANAL[(ca && ca.slug) || ""] || "outro");

      // O telefone entra como o lead guarda: sem o 55 do país, que é
      // coisa do WhatsApp (ver `chaveFone` no api/funil.js).
      const fone = String(atual.telefone || "").replace(/\D/g, "").replace(/^55(?=\d{10,11}$)/, "");
      const r = await banco(REST("lead"), {
        method: "POST",
        headers: json(tok, { Prefer: "return=representation" }),
        body: JSON.stringify({
          nome: String(c2.nome || atual.nome || "").trim() || fone,
          telefone: fone, origem, status: "novo",
          carro: String(c2.carro || "").trim() || null,
          observacoes: `Veio do WhatsApp${ca && ca.nome ? ` — ${ca.nome}` : ""}.`,
        }),
      });
      const lead = (Array.isArray(r) ? r[0] : r) || null;
      if (!lead) return res.status(403).json({ erro: "Não consegui criar o lead." });
      // Falhar aqui não perde o lead: ele existe, e o funil ainda o
      // alcança pelo telefone. Por isso o PATCH não derruba a resposta.
      try {
        await banco(`${REST_CV}?id=eq.${id}`, {
          method: "PATCH", headers: json(tok, { Prefer: "return=minimal" }),
          body: JSON.stringify({ lead_id: lead.id }),
        });
      } catch (e) {}
      return res.status(200).json({ lead_id: lead.id, lead });
    }

    // A conversa aberta: as mensagens, em ordem de relógio.
    if (RX_UUID.test(id)) {
      /* AS 500 MAIS RECENTES (09/11/2026). Era `order=quando.asc&limit=500`:
       * num grupo do adm com mais de 500 mensagens, vinham as 500 PRIMEIRAS
       * e o que chegou hoje não aparecia. E a mensagem achada na pesquisa
       * (`foco`), se for mais antiga que isso, vem junto com as do dia dela. */
      let msgs = (await banco(
        `${URL_BASE}/rest/v1/wa_mensagem?select=*&conversa_id=eq.${id}&order=quando.desc&limit=500`,
        { headers: cabecalhos(tok) }) || []).reverse();
      const foco = String(req.query.foco || "");
      if (RX_UUID.test(foco) && !msgs.some((m) => m.id === foco)) {
        try {
          const f = (await banco(`${URL_BASE}/rest/v1/wa_mensagem?select=quando&id=eq.${foco}&conversa_id=eq.${id}`, { headers: cabecalhos(tok) }) || [])[0];
          if (f) {
            const de = new Date(Date.parse(f.quando) - 86400000).toISOString();
            const perto = await banco(`${URL_BASE}/rest/v1/wa_mensagem?select=*&conversa_id=eq.${id}&quando=gte.${encodeURIComponent(de)}&order=quando.asc&limit=200`, { headers: cabecalhos(tok) }) || [];
            const ja = new Set(msgs.map((m) => m.id));
            msgs = perto.filter((m) => !ja.has(m.id)).concat(msgs).sort((a, b) => String(a.quando).localeCompare(String(b.quando)));
          }
        } catch (e) {}
      }
      /* QUEM MANDOU cada mensagem da loja (0112): o login gravado no
       * envio pelo ERP; a Flávia pelos ids que o WhatsApp deu ao que ela
       * mandou (`ia_resposta.wa_ids`); o resto saiu direto do aparelho. */
      const daIA = {};
      try {
        const ia = await banco(`${URL_BASE}/rest/v1/ia_resposta?select=wa_ids&conversa_id=eq.${id}&limit=500`, { headers: cabecalhos(tok) }) || [];
        ia.forEach((r) => (Array.isArray(r.wa_ids) ? r.wa_ids : []).forEach((w) => { daIA[String(w)] = true; }));
      } catch (e) {}
      return res.status(200).json({ mensagens: msgs.map((m) => (!m.eco ? m : {
        ...m, quem_mandou: m.enviado_por_nome || (daIA[String(m.wa_id)] ? "IA Flávia" : null),
      })) });
    }

    /* PESQUISAR NAS MENSAGENS (09/11/2026, o administrativo: "a opção de
     * buscar/pesquisar… por exemplo, procurar um documento de um veículo no
     * whats"). Procura no texto, no nome do arquivo ("CRLVE_QIW6H49_2026.pdf")
     * e na leitura da IA (0073), com os mesmos recortes de número da lista —
     * a pessoa do adm só acha o que é do número dela. Placa com traço vira
     * sem traço, que é como ela aparece no nome do arquivo. */
    if (req.method === "GET" && String(req.query.acao || "") === "procurar") {
      let q = String(req.query.q || "").trim().slice(0, 80);
      if (/^[A-Za-z]{3}-?\d[A-Za-z0-9]\d{2}$/.test(q)) q = q.replace("-", "");
      q = q.replace(/[(),*%\\]/g, " ").trim();
      if (q.length < 3) return res.status(200).json({ mensagens: [] });
      /* Pela função do banco (0143): índice de trigramas e a equipe
       * conferida uma vez. Falhar aqui diz o que houve — antes era um
       * "Falha interna" no alto da caixa. */
      const can = String(req.query.canal || "").replace(/[^\w-]/g, "");
      const uso = String(req.query.operacao || "") === "1" ? "operacao" : String(req.query.negociacao || "") === "1" ? "negociacao"
        : String(req.query.particular || "") === "1" ? "particular" : null;
      try {
        const ms = await banco(`${URL_BASE}/rest/v1/rpc/wa_procurar`, { method: "POST", headers: json(tok),
          body: JSON.stringify({ p_q: q, p_uso: uso, p_comercial: String(req.query.comercial || "") === "1" ? true : null,
            p_canal: can || null, p_arquivos: String(req.query.tipo || "") === "arquivos", p_limite: 60 }) }) || [];
        return res.status(200).json({ mensagens: ms });
      } catch (e) {
        return res.status(200).json({ mensagens: [], erro_busca: "A pesquisa demorou demais — tente uma palavra mais específica." });
      }
    }

    const canal = String(req.query.canal || "").replace(/[^\w-]/g, "");
    // `!inner` quando há filtro de canal: sem ele o PostgREST filtra só
    // o embutido e devolve TODAS as conversas, com `wa_canal` nulo nas
    // que não casam -- a lista viria errada parecendo certa.
    // `operacao=1`: só os números fora do funil (0058), para a área do
    // administrativo — o mesmo `!inner`, pela mesma razão.
    const soOperacao = String(req.query.operacao || "") === "1";
    // `comercial=1`: o inverso, para a pré-venda — o número do adm tem
    // aba própria no Administrativo e não é conversa de lead (28/10/2026).
    const soComercial = String(req.query.comercial || "") === "1";
    // `negociacao=1` (0122): o número dos negociadores — nem lead, nem adm.
    const soNegociacao = String(req.query.negociacao || "") === "1";
    // `particular=1` (0189): o número da venda a particular — a caixa do vendedor.
    const soParticular = String(req.query.particular || "") === "1";
    const emb = canal || soOperacao || soComercial || soNegociacao || soParticular ? "wa_canal!inner(slug,nome,atendente,comercial,uso)" : "wa_canal(slug,nome,atendente,comercial,uso)";
    const partes = [
      `select=id,telefone,nome,grupo,ultima_em,primeira_em,ultima_de_fora,respondida_em,lida_em,nao_lida,anuncio,atendimento_id,lead_id,${emb}`,
      "order=ultima_em.desc",
      `limit=${Math.min(200, Number(req.query.limite) || 60)}`,
    ];
    if (canal) partes.push(`wa_canal.slug=eq.${encodeURIComponent(canal)}`);
    if (soOperacao) partes.push("wa_canal.uso=eq.operacao");
    if (soComercial) partes.push("wa_canal.comercial=eq.true");
    if (soNegociacao) partes.push("wa_canal.uso=eq.negociacao");
    if (soParticular) partes.push("wa_canal.uso=eq.particular");
    const busca = String(req.query.busca || "").trim();
    if (busca) {
      // Vírgula e parêntese são sintaxe do `or=` do PostgREST: um nome
      // com vírgula quebraria a consulta inteira (mesma lição da
      // decisão 10).
      const b = busca.replace(/[(),]/g, " ");
      /* Telefone colado com espaço, traço ou parêntese ("47 99187-7855")
       * não achava nada: a conversa guarda só dígitos, com o 55. Quando a
       * busca é número, procura pelos dígitos — os oito últimos, que
       * atravessam o 55 e o nono dígito (a chave do `chaveFone`). */
      const dig = busca.replace(/\D/g, "");
      const ehFone = dig.length >= 8 && dig.length >= busca.replace(/[\s().+-]/g, "").length;
      if (ehFone) partes.push(`telefone=ilike.*${dig.slice(-8)}*`);
      else partes.push(`or=(nome.ilike.*${encodeURIComponent(b)}*,telefone.ilike.*${encodeURIComponent(b)}*)`);
    }
    const linhas = await banco(`${REST_CV}?${partes.join("&")}`, { headers: cabecalhos(tok) });

    /* A PRÉVIA VEM NUMA CONSULTA SÓ, não uma por conversa. O PostgREST
     * não sabe trazer "a última filha de cada mãe", então pegamos as
     * últimas mensagens DAS CONVERSAS DESTA PÁGINA e ficamos com a
     * primeira de cada -- elas já vêm em ordem decrescente de relógio. */
    const ids = (linhas || []).map((l) => l.id);
    const previa = {};
    if (ids.length) {
      const m = await banco(
        `${URL_BASE}/rest/v1/wa_mensagem?select=conversa_id,eco,tipo,texto,quando&conversa_id=in.(${ids.join(",")})&order=quando.desc&limit=${ids.length * 8}`,
        { headers: cabecalhos(tok) });
      for (const x of m || []) if (!previa[x.conversa_id]) previa[x.conversa_id] = x;
    }

    /* O ESTÁGIO VIAJA COM A CONVERSA.
     *
     * O Derek em 03/10/2026: *"não tem nenhum sinal de que a conversa
     * (que na verdade é LEAD) virou um agendamento pelo menos"*. Tem
     * razão nas duas pontas — a conversa **é** o lead, e a caixa de
     * entrada não mostrava nada do que aconteceu depois dela. Uma fila
     * que não diz o que já foi resolvido obriga a pessoa a abrir cada
     * uma para descobrir.
     *
     * O lead é alcançado pelo vínculo gravado e, quando não há, pelo
     * telefone — a mesma dupla do `api/funil.js`. São poucos leads e
     * uma página de conversas, então vêm numa consulta só em vez de
     * uma por linha.
     */
    const fones = {};
    const chave = (f) => {
      let d = String(f || "").replace(/\D/g, "");
      if (d.length > 11 && d.slice(0, 2) === "55") d = d.slice(2);
      return d.length < 10 ? null : d.slice(0, 2) + d.slice(-8);
    };
    let porId = {};
    try {
      /* OS LEADS DA PÁGINA, SEMPRE (03/11/2026). A leitura era `limit=1000`
       * sem ordem, e com 1.486 leads o recente podia ficar de fora: a
       * conversa do Kiko, ligada ao lead dele (VALMIR, compareceu), aparecia
       * "sem contato". Agora vêm os ligados às conversas desta página pelo
       * id, e os mais recentes para casar pelo telefone. */
      const SEL = "id,nome,telefone,status,agendado_para,proximo_contato,atendimento_id";
      const idsPag = [...new Set((linhas || []).map((x) => x.lead_id).filter((x) => RX_UUID.test(String(x || ""))))];
      const [doPag, recentes] = await Promise.all([
        idsPag.length ? banco(`${URL_BASE}/rest/v1/lead?select=${SEL}&id=in.(${idsPag.join(",")})`, { headers: cabecalhos(tok) }) : [],
        banco(`${URL_BASE}/rest/v1/lead?select=${SEL}&order=criado_em.desc&limit=3000`, { headers: cabecalhos(tok) }),
      ]);
      const leads = (recentes || []).concat(doPag || []);
      const ORDEM = { perdido: 0, novo: 1, em_contato: 2, nao_compareceu: 3, agendado: 4, confirmado: 5, compareceu: 6 };
      leads.forEach((l) => {
        porId[l.id] = l;
        const k = chave(l.telefone);
        if (!k) return;
        // O mais adiantado manda: a mesma pessoa pode ter voltado, e
        // mostrar o retorno como "não veio" apagaria a visita que houve.
        if (!fones[k] || (ORDEM[l.status] || 0) >= (ORDEM[fones[k].status] || 0)) fones[k] = l;
      });
    } catch (e) { porId = {}; }

    return res.status(200).json({
      conversas: (linhas || []).map((l) => {
        const { wa_canal, ...resto } = l;
        const lead = (l.lead_id && porId[l.lead_id]) || fones[chave(l.telefone)] || null;
        return {
          ...resto,
          canal: wa_canal || null,
          lead: lead ? { id: lead.id, status: lead.status, agendado_para: lead.agendado_para, atendimento_id: lead.atendimento_id, proximo_contato: lead.proximo_contato || null } : null,
          // "Esperando resposta" é a pergunta de todo dia, e ela é
          // derivada aqui para a tela não repetir a regra.
          esperando: conversaEsperando(l),
          ultima: previa[l.id] || null,
        };
      }),
    });
  }

  /* A TELA DO QR, E POR QUE ELA NÃO USA O SEGREDO DA PONTE.
   *
   * Tudo no Worker da ponte exige o `PONTE_SEGREDO`, então o navegador
   * não alcança o QR sozinho -- e não deve: segredo que chega ao
   * navegador deixou de ser segredo (decisão 9). Quem fala com a ponte
   * é esta função, com o token do GERENTE na entrada e o segredo só na
   * saída. Ligar um número da loja é ato de gerente, não de equipe.
   */
  if (String(req.query.recurso || "") === "wa") {
    // No Cloudflare quem fala com a ponte é o BINDING (`req.ponte`),
    // porque fetch de Worker para Worker pelo endereço workers.dev não
    // chega. `PONTE_URL` fica como caminho de quem roda em servidor
    // comum, onde o endereço funciona.
    const base = process.env.PONTE_URL || "";
    const segredo = process.env.PONTE_SEGREDO || "";
    if ((!req.ponte && !base) || !segredo) {
      return res.status(503).json({ erro: "A ponte do WhatsApp não está configurada." });
    }
    // Pelo id DO TOKEN, nunca por `limit=1`: a RLS deixa o gerente ler
    // a equipe inteira, então a primeira linha pode ser de outra
    // pessoa -- e foi isso que recusou o próprio dono na primeira
    // abertura da tela.
    const meuId = donoDoToken(tok);
    if (!meuId) return res.status(401).json({ erro: "Sessão expirada. Entre de novo." });
    const eu = await banco(`${URL_BASE}/rest/v1/perfil?select=papel&id=eq.${meuId}`, { headers: cabecalhos(tok) });
    if (((eu || [])[0] || {}).papel !== "gerente") {
      return res.status(403).json({ erro: "Só o gerente liga e desliga os números." });
    }

    const canal = String(req.query.canal || "").replace(/[^\w-]/g, "").slice(0, 60);
    const REST_C = `${URL_BASE}/rest/v1/wa_canal`;

    /* O CADASTRO DOS NÚMEROS.
     *
     * Quem decide é a RLS da 0054 (`wa_canal_gere`, do gerente) -- a
     * conferência de papel aí em cima é a mesma de sempre: conveniência
     * para a mensagem sair legível, não controle.
     */
    /* A SAÚDE DA IA (08/11/2026). A chave da Anthropic ficou inválida por cinco dias
       (29/10 a 03/11) com a tela dizendo "respondendo": a última falha e a última
       resposta enviada vão para a tela de Números, que avisa quando a falha é mais
       nova que a última resposta. */
    if (req.method === "GET" && !canal && String(req.query.acao || "") === "saude") {
      let falha = null, resposta = null;
      try { falha = ((await banco(`${URL_BASE}/rest/v1/ia_falha?select=quando,erro&order=quando.desc&limit=1`, { headers: cabecalhos(tok) })) || [])[0] || null; } catch (e) {}
      try { resposta = ((await banco(`${URL_BASE}/rest/v1/ia_resposta?select=criado_em&estado=eq.enviada&order=criado_em.desc&limit=1`, { headers: cabecalhos(tok) })) || [])[0] || null; } catch (e) {}
      return res.status(200).json({ falha: falha ? { quando: falha.quando, erro: String(falha.erro || "").slice(0, 160) } : null,
        ultima_resposta: resposta ? resposta.criado_em : null });
    }

    if (req.method === "GET" && !canal) {
      // A contagem vem embutida: sem ela seria uma consulta por número
      // só para saber se dá para apagar.
      const canais = await banco(`${REST_C}?select=*,wa_conversa(count)&order=slug`, { headers: cabecalhos(tok) });
      // A retomada de quem não veio (0084), por número: quantas saíram,
      // quantas hoje e quantas já voltaram a ter horário.
      let ret = [];
      try { ret = (await banco(`${URL_BASE}/rest/v1/ia_retomada?select=canal,estado,criado_em,lead(status)&limit=2000`, { headers: cabecalhos(tok) })) || []; } catch (e) { ret = []; }
      const hojeSP = new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
      const retPor = {};
      ret.forEach((r) => {
        const x = retPor[r.canal] || (retPor[r.canal] = { enviadas: 0, hoje: 0, falharam: 0, reagendados: 0 });
        if (r.estado === "enviada") x.enviadas++; else x.falharam++;
        if (new Date(r.criado_em).toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" }) === hojeSP) x.hoje++;
        const st = r.lead && r.lead.status;
        if (st === "agendado" || st === "confirmado" || st === "compareceu") x.reagendados++;
      });
      (canais || []).forEach((c) => { c.retomada = retPor[c.slug] || null; });
      return res.status(200).json({
        canais: (canais || []).map((c) => {
          const n = Array.isArray(c.wa_conversa) ? ((c.wa_conversa[0] || {}).count || 0) : 0;
          const { wa_conversa, ...resto } = c;
          return { ...resto, conversas: n };
        }),
      });
    }

    if (req.method === "POST" && !canal) {
      const c2 = (req.body && typeof req.body === "object") ? req.body : {};
      // O slug vira o nome do container e viaja na URL, então ele é
      // apertado de propósito -- e a mensagem diz a regra, em vez de
      // devolver o erro cru do check do banco.
      const slug = String(c2.slug || "").trim().toLowerCase();
      if (!/^[a-z0-9_-]{2,40}$/.test(slug)) {
        return res.status(400).json({ erro: "O apelido aceita letras minúsculas, números, hífen e _, de 2 a 40 caracteres." });
      }
      const nome = String(c2.nome || "").trim();
      if (!nome) return res.status(400).json({ erro: "Falta o nome do número." });
      const atendente = c2.atendente === "ia" ? "ia" : "humano";
      try {
        const r = await banco(REST_C, {
          method: "POST",
          headers: json(tok, { Prefer: "return=representation" }),
          body: JSON.stringify({ slug, nome, atendente }),
        });
        const linha = (Array.isArray(r) ? r[0] : r) || null;
        if (!linha) return res.status(403).json({ erro: "Só o gerente cadastra número." });
        return res.status(200).json({ canal: { ...linha, conversas: 0 } });
      } catch (e) {
        const t = String((e && e.message) || e);
        if (/duplicate key|already exists/i.test(t)) return res.status(409).json({ erro: `Já existe um número com o apelido "${slug}".` });
        throw e;
      }
    }

    if (!canal) return res.status(400).json({ erro: "faltou o canal" });

    if (req.method === "PATCH") {
      const c2 = (req.body && typeof req.body === "object") ? req.body : {};
      const mud = {};
      if (typeof c2.nome === "string" && c2.nome.trim()) mud.nome = c2.nome.trim();
      if (c2.atendente === "ia" || c2.atendente === "humano") mud.atendente = c2.atendente;
      if (typeof c2.ativo === "boolean") mud.ativo = c2.ativo;
      if (typeof c2.comercial === "boolean") { mud.comercial = c2.comercial; mud.uso = c2.comercial ? "comercial" : "operacao"; }
      // O uso (0122): pré-venda (vira lead), operação (o adm) ou negociação.
      if (["comercial", "operacao", "negociacao", "particular"].indexOf(String(c2.uso)) >= 0) { mud.uso = c2.uso; mud.comercial = c2.uso === "comercial"; }
      // A Flávia responde este número (0075). Ligar marca o momento: ela
      // só responde o que chegar DEPOIS, nunca a fila que já estava lá.
      if (typeof c2.ia_responde === "boolean") {
        mud.ia_responde = c2.ia_responde;
        if (c2.ia_responde) mud.ia_desde = new Date().toISOString();
      }
      // A retomada de quem não veio (0084). Ligar liga a Flávia junto: é
      // ela quem responde quando o cliente responder a abertura.
      if (typeof c2.ia_retoma === "boolean") {
        mud.ia_retoma = c2.ia_retoma;
        if (c2.ia_retoma && mud.ia_responde === undefined) { mud.ia_responde = true; mud.ia_desde = new Date().toISOString(); }
      }
      if (!Object.keys(mud).length) return res.status(400).json({ erro: "nada para mudar" });
      const r = await banco(`${REST_C}?slug=eq.${encodeURIComponent(canal)}`, {
        method: "PATCH",
        headers: json(tok, { Prefer: "return=representation" }),
        body: JSON.stringify(mud),
      });
      // Lista vazia é a RLS recusando, não "não achei" -- o PostgREST
      // responde 200 com nada (mesma tradução da decisão 10).
      const linha = (Array.isArray(r) ? r[0] : r) || null;
      if (!linha) return res.status(403).json({ erro: "Só o gerente muda número." });
      return res.status(200).json({ canal: linha });
    }

    if (req.method === "DELETE") {
      /* APAGAR LEVA A CONVERSA JUNTO. O `canal_id` da 0054 é
       * `on delete cascade`: apagar o número apaga toda a conversa e
       * toda a mensagem dele, e isso não se desfaz. Então só sai o
       * número que nunca recebeu nada -- apelido digitado errado. Para
       * o resto existe DESATIVAR, que é o que a loja quer dizer quando
       * diz "tira esse número": `wa_receber()` recusa canal inativo, e
       * o histórico fica de pé. */
      const tem = await banco(`${REST_C}?select=id,wa_conversa(count)&slug=eq.${encodeURIComponent(canal)}`, { headers: cabecalhos(tok) });
      const linha = (tem || [])[0];
      if (!linha) return res.status(404).json({ erro: "número não encontrado" });
      const n = Array.isArray(linha.wa_conversa) ? ((linha.wa_conversa[0] || {}).count || 0) : 0;
      if (n > 0) {
        return res.status(409).json({
          erro: `Este número já tem ${n} conversa${n > 1 ? "s" : ""} guardada${n > 1 ? "s" : ""}. Apagar levaria tudo junto — desative em vez de apagar.`,
        });
      }
      const r = await banco(`${REST_C}?slug=eq.${encodeURIComponent(canal)}`, {
        method: "DELETE",
        headers: json(tok, { Prefer: "return=representation" }),
      });
      if (!((Array.isArray(r) ? r[0] : r) || null)) return res.status(403).json({ erro: "Só o gerente apaga número." });
      return res.status(200).json({ ok: true });
    }

    const acao = String(req.query.acao || "estado");
    // `grupos`: os grupos de que o número é membro, para escolher para
    // onde vai o aviso de chegada (0074). Só id, nome e tamanho.
    const CAMINHO = { estado: "/estado", reiniciar: "/_reiniciar", sair: "/sair", grupos: "/grupos" };
    if (!CAMINHO[acao]) return res.status(400).json({ erro: "ação desconhecida" });
    try {
      const alvo = `${base || "https://ponte.invalido"}${CAMINHO[acao]}?canal=${encodeURIComponent(canal)}`;
      const pedido = { method: acao === "estado" || acao === "grupos" ? "GET" : "POST", headers: { "x-ponte-segredo": segredo } };
      const r = req.ponte ? await req.ponte.fetch(alvo, pedido) : await fetch(alvo, pedido);
      const d = await r.json().catch(() => ({}));
      // 503 é a ponte LIGANDO, não erro: o container leva uns segundos
      // na primeira pergunta, e a tela precisa saber esperar em vez de
      // dizer que falhou.
      return res.status(r.ok ? 200 : r.status === 503 ? 200 : r.status).json(d);
    } catch (e) {
      return res.status(502).json({ erro: "a ponte não respondeu" });
    }
  }

  try {
    if (String(req.query.recurso || "") === "tatica") {
    try { return await tatica(req, res, tok); }
    catch (e) { return res.status(502).json({ erro: "Não consegui analisar." }); }
  }

  if (String(req.query.recurso || "") === "do-telefone") {
    try { return await doTelefone(req, res, tok); }
    catch (e) { return res.status(e.status || 502).json({ erro: e.message || "Falhou." }); }
  }

  if (String(req.query.recurso || "") === "recuperacao") {
    try { return await recuperacao(req, res, tok); }
    catch (e) { return res.status(e.status || 502).json({ erro: e.message || "Falhou." }); }
  }

  if (String(req.query.recurso || "") === "agenda") {
    try { return await agenda(req, res, tok); }
    catch (e) { return res.status(e.status || 502).json({ erro: e.message || "Falhou." }); }
  }

  if (String(req.query.recurso || "") === "flavia") {
    try { return await flavia(req, res, tok); }
    catch (e) { return res.status(e.status || 502).json({ erro: e.message || "Falhou." }); }
  }

  if (String(req.query.recurso || "") === "resumo") {
    try { return await resumo(req, res, tok); }
    catch (e) { return res.status(e.status || 502).json({ erro: e.message || "Não consegui resumir." }); }
  }

  if (String(req.query.recurso || "") === "escuta") {
    try { return await escuta(req, res, tok); }
    catch (e) { return res.status(500).json({ erro: limpar(e.message) }); }
  }

  if (String(req.query.recurso || "") === "gravacao") {
    try { return await gravacao(req, res, tok); }
    catch (e) { return res.status(e.status || 502).json({ erro: limpar(e.message) }); }
  }

  if (String(req.query.recurso || "") === "recuperar" && req.method === "POST") {
    try {
      const c = await lerCorpo(req) || {};
      const aid = String(c.atendimento_id || "");
      if (!RX_UUID.test(aid)) return res.status(400).json({ erro: "atendimento_id inválido." });
      const r = await abrirRecuperacao(req, tok, aid, { negociador_id: c.negociador_id, negociador_nome: c.negociador_nome });
      if (r.mesmoMes) return res.status(409).json({ erro: "Este atendimento é deste mês: use \"O cliente voltou à loja hoje\"." });
      return res.status(r.ja_existia ? 200 : 201).json({ ok: true, atendimento: comEmLoja(r.atendimento), ja_existia: !!r.ja_existia });
    } catch (e) { return res.status(e.status || 502).json({ erro: limpar(e.message) }); }
  }

  if (String(req.query.recurso || "") === "viva") {
    try { return await viva(req, res, tok); }
    catch (e) { return res.status(e.status || 502).json({ erro: e.message || "Falhou." }); }
  }

  if (String(req.query.recurso || "") === "voltas") {
    try { return await voltas(req, res, tok); }
    catch (e) { return res.status(e.status || 502).json({ erro: e.message || "Falhou." }); }
  }

  if (String(req.query.recurso || "") === "revisao") {
    try { return await revisao(req, res, tok); }
    catch (e) { return res.status(e.status || 502).json({ erro: e.message || "Falhou." }); }
  }

  if (String(req.query.recurso || "") === "mensagem") {
    try { return await mensagem(req, res, tok); }
    catch (e) { return res.status(e.status || 502).json({ erro: e.message || "Falhou." }); }
  }

  /* A CONVERSÃO DO PERÍODO E A DO DIA (05/11/2026, o Derek: "mostrar a
   * conversão do dia e conversão e número de atendimentos do período").
   * Contada aqui, não em cima da lista: a lista tem teto de 100–200 e um
   * mês passa disso (decisão 12). Conversão é fechados ÷ atendimentos, a
   * mesma do funil e da remuneração. Respeita o negociador escolhido. */
  /* AS MENSAGENS QUE A PESSOA MANDOU NO DIA (0112), para o "Meu dia":
   * uma linha por cliente, com a hora da primeira e quantas foram. Sem
   * `perfil_id`, a equipe inteira (a tela só oferece isso ao gerente). */
  if (String(req.query.recurso || "") === "wa_enviadas") {
    try {
      const dia = data(req.query.dia) || hojeAqui();
      const pid = String(req.query.perfil_id || "");
      const de = new Date(`${dia}T00:00:00-03:00`).toISOString(), ate = new Date(`${dia}T23:59:59-03:00`).toISOString();
      const ls = await banco(`${URL_BASE}/rest/v1/wa_mensagem?select=conversa_id,quando,enviado_por,enviado_por_nome,` +
        `wa_conversa(nome,telefone,grupo,wa_canal(nome))&enviado_por=${RX_UUID.test(pid) ? `eq.${pid}` : "not.is.null"}` +
        `&quando=gte.${de}&quando=lte.${ate}&order=quando.asc&limit=2000`, { headers: cabecalhos(tok) }) || [];
      const por = {};
      ls.forEach((m) => {
        const k = `${m.conversa_id}|${m.enviado_por}`;
        const cv = m.wa_conversa || {};
        if (!por[k]) por[k] = { conversa_id: m.conversa_id, perfil_id: m.enviado_por, quem: m.enviado_por_nome, primeira: m.quando, n: 0,
          cliente: cv.nome || cv.telefone || "cliente", grupo: !!cv.grupo, canal: cv.wa_canal ? cv.wa_canal.nome : "" };
        por[k].n += 1; por[k].ultima = m.quando;
      });
      return res.status(200).json({ enviadas: Object.values(por) });
    } catch (e) { return res.status(e.status || 502).json({ erro: limpar(e.message) }); }
  }

  if (String(req.query.recurso || "") === "conversao") {
    try {
      const de = data(req.query.de), ate = data(req.query.ate) || de;
      const negNome = String(req.query.negociador_nome || "").replace(/[(),*]/g, " ").trim();
      const fNeg = negNome === "__sem__" ? "&negociador_nome=is.null" : negNome ? `&negociador_nome=ilike.${encodeURIComponent(negNome)}` : "";
      const hoje = hojeAqui();
      // Pelo contador do banco (Content-Range), não pelas linhas: o
      // PostgREST do Supabase devolve no máximo 1.000 por consulta.
      const contar = async (filtro) => {
        const r = await fetch(`${REST("atendimento")}?select=id${filtro}&limit=1`, { headers: { ...cabecalhos(tok), Prefer: "count=exact" } });
        if (!r.ok) { const e = new Error("Não consegui contar os atendimentos."); e.status = 502; throw e; }
        const m = String(r.headers.get("content-range") || "").match(/\/(\d+)$/);
        return m ? Number(m[1]) : 0;
      };
      const conta = async (a, b) => {
        const base0 = `&data=gte.${a}&data=lte.${b}${fNeg}`;
        const [n, fechados] = await Promise.all([contar(base0), contar(`${base0}&status=eq.fechado`)]);
        return { atendimentos: n, fechados, conversao: n ? Math.round((fechados / n) * 1000) / 10 : null };
      };
      const [periodo, dia] = await Promise.all([de ? conta(de, ate) : null, conta(hoje, hoje)]);
      return res.status(200).json({ de, ate, periodo, hoje: dia });
    } catch (e) { return res.status(e.status || 502).json({ erro: limpar(e.message) }); }
  }

  if (String(req.query.recurso || "") === "duplicados") {
    try { return await duplicados(req, res, tok); }
    catch (e) { return res.status(e.status || 502).json({ erro: limpar(e.message) }); }
  }

  /* O CONTRATO ASSINADO FORA DO ZAPSIGN (0152, 11/11/2026, o Derek: "se o
   * contrato for assinado por outro meio preciso registrar a venda e o
   * estoque do mesmo jeito"). Marca a assinatura — com a forma — e põe o
   * carro fechado no estoque, como a assinatura do ZapSign. A via em papel
   * se anexa no Fechamento ("Contrato assinado"). `desfazer` volta atrás. */
  /* "O CLIENTE VOLTOU À LOJA" (0154): reabre o atendimento que ele já tem
   * em vez de abrir outro — status Cliente na loja, sem fim, e `voltou_em`
   * agora, que é o que a fila lê para ver o negociador ocupado. Não mexe na
   * roda: o cliente é dele. `negociador_*` muda se outro for atender. */
  if (String(req.query.recurso || "") === "voltou" && req.method === "POST") {
    try {
      const c = await lerCorpo(req) || {};
      const aid = String(c.atendimento_id || "");
      if (!RX_UUID.test(aid)) return res.status(400).json({ erro: "atendimento_id inválido." });
      // Só no MESMO mês (o Derek): de um mês para o outro, o retorno é atendimento novo, origem Recuperação.
      const orig = (await banco(`${REST("atendimento")}?select=data&id=eq.${aid}`, { headers: cabecalhos(tok) }) || [])[0];
      if (orig && String(orig.data).slice(0, 7) !== hojeAqui().slice(0, 7)) {
        return res.status(409).json({ erro: "Este atendimento é de outro mês: abra um atendimento novo, com origem Recuperação (o Novo atendimento oferece isso pelo telefone)." });
      }
      const mud = { status: "cliente_na_loja", atendimento_fim_em: null, voltou_em: new Date().toISOString() };
      if (c.negociador_nome) {
        mud.negociador_nome = texto(c.negociador_nome);
        mud.negociador_id = RX_UUID.test(String(c.negociador_id || "")) ? c.negociador_id : null;
      }
      const r = await banco(`${REST("atendimento")}?id=eq.${aid}`, {
        method: "PATCH", headers: json(tok, { Prefer: "return=representation" }), body: JSON.stringify(mud),
      });
      const linha = (Array.isArray(r) ? r[0] : r) || null;
      if (!linha) return res.status(403).json({ erro: "Só quem atende (ou o gerente) reabre este atendimento." });
      // O histórico do atendimento diz quando ele voltou.
      const nota = `${new Date().toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })} ${new Date().toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" })}: o cliente voltou à loja${mud.negociador_nome ? ` — atendido por ${mud.negociador_nome}` : ""}.`;
      await banco(`${REST("atendimento")}?id=eq.${aid}`, { method: "PATCH", headers: json(tok),
        body: JSON.stringify({ observacoes: [linha.observacoes, nota].filter(Boolean).join("\n") }) }).catch(() => {});
      return res.status(200).json({ ok: true, atendimento: comEmLoja(linha) });
    } catch (e) { return res.status(e.status || 502).json({ erro: limpar(e.message) }); }
  }

  /* OS CONSIGNADOS (0159). GET: os atendimentos em Consignado, com o carro, o valor estimado e o prazo —
   * é o que o Estoque mostra à parte, em azul. POST {atendimento_id, valor, dias}: o termo foi impresso.
   * POST ?acao=tirar {atendimento_id, status}: o carro não está mais consignado (vendeu, o cliente levou). */
  if (String(req.query.recurso || "") === "consignacao") {
    try {
      if (req.method === "GET") {
        const lista = await banco(`${REST("atendimento")}?select=id,data,cliente_nome,cliente_telefone,negociador_nome,status,pretensao,` +
          `consignado_em,consignado_valor,consignado_dias,consignado_ate,carro_descricao,veiculo(id,placa,marca_modelo,ano_modelo,km_atual,fipe_valor,valor_por)` +
          `&status=eq.consignado&order=consignado_em.desc.nullslast&limit=300`, { headers: cabecalhos(tok) });
        return res.status(200).json({ consignados: lista || [] });
      }
      if (req.method !== "POST") { res.setHeader("Allow", "GET, POST"); return res.status(405).json({ erro: "Use GET ou POST." }); }
      const c = await lerCorpo(req) || {};
      const aid = String(c.atendimento_id || "");
      if (!RX_UUID.test(aid)) return res.status(400).json({ erro: "atendimento_id inválido." });
      if (String(req.query.acao || "") === "tirar") {
        const st = daLista(c.status, STATUS);
        if (!st || st === "consignado") return res.status(400).json({ erro: "Escolha como o atendimento ficou." });
        const r = await banco(`${REST("atendimento")}?id=eq.${aid}`, { method: "PATCH", headers: json(tok, { Prefer: "return=representation" }),
          body: JSON.stringify({ status: st, consignado_fim_em: new Date().toISOString() }) });
        const linha = (Array.isArray(r) ? r[0] : r) || null;
        if (!linha) return res.status(403).json({ erro: "Só quem atende (ou o gerente) muda este atendimento." });
        const estoque = st === "fechado" ? await entrarNoEstoqueAoFechar(tok, aid) : undefined;
        const shinkai = await tirarDoShinkaiSeVendeuFora(tok, aid, st);
        return res.status(200).json({ ok: true, atendimento: comEmLoja(linha), estoque, shinkai });
      }
      const valor = decimal(c.valor);
      const dias = Math.max(1, Math.min(365, Math.round(Number(c.dias) || 0))) || null;
      const ate = dias ? new Date(Date.parse(hojeAqui() + "T12:00:00Z") + dias * 86400000).toISOString().slice(0, 10) : null;
      const r = await banco(`${REST("atendimento")}?id=eq.${aid}`, { method: "PATCH", headers: json(tok, { Prefer: "return=representation" }),
        body: JSON.stringify({ consignado_em: new Date().toISOString(), consignado_valor: valor, consignado_dias: dias, consignado_ate: ate, consignado_fim_em: null }) });
      const linha = (Array.isArray(r) ? r[0] : r) || null;
      if (!linha) return res.status(403).json({ erro: "Só quem atende (ou o gerente) registra a consignação." });
      return res.status(200).json({ ok: true, atendimento: comEmLoja(linha) });
    } catch (e) { return res.status(e.status || 502).json({ erro: limpar(e.message) }); }
  }

  if (String(req.query.recurso || "") === "contrato-fora" && req.method === "POST") {
    try {
      const c = await lerCorpo(req) || {};
      const aid = String(c.atendimento_id || "");
      if (!RX_UUID.test(aid)) return res.status(400).json({ erro: "atendimento_id inválido." });
      const desfazer = !!c.desfazer;
      const forma = ["papel", "outro"].indexOf(String(c.forma || "")) >= 0 ? String(c.forma) : "papel";
      const r = await banco(`${REST("atendimento")}?id=eq.${aid}${desfazer ? "&contrato_assinado_fora=not.is.null" : ""}`, {
        method: "PATCH", headers: json(tok, { Prefer: "return=representation" }),
        body: JSON.stringify(desfazer ? { contrato_assinado_em: null, contrato_assinado_fora: null }
          : { contrato_assinado_em: new Date().toISOString(), contrato_assinado_fora: forma }),
      });
      const linha = (Array.isArray(r) ? r[0] : r) || null;
      if (!linha) return res.status(403).json({ erro: desfazer ? "Não havia assinatura fora do ZapSign para desfazer." : "Só quem atende (ou o gerente) registra a assinatura." });
      const estoque = !desfazer && linha.status === "fechado" ? await entrarNoEstoqueAoFechar(tok, aid) : undefined;
      return res.status(200).json({ ok: true, atendimento: comEmLoja(linha), estoque });
    } catch (e) { return res.status(e.status || 502).json({ erro: limpar(e.message) }); }
  }

  if (String(req.query.recurso || "") === "vez") {
    try { return await vez(req, res, tok); }
    catch (e) { return res.status(e.status || 502).json({ erro: limpar(e.message) }); }
  }

  if (String(req.query.recurso || "") === "lead") {
    try { return await leads(req, res, tok); }
    catch (e) { return res.status(e.status || 502).json({ erro: limpar(e.message) }); }
  }

  if (String(req.query.recurso || "") === "indicacoes") {
      return await indicacoes(req, res, tok);
    }

    if (req.method === "GET") {
      const id = String(req.query.id || "");
      if (id) {
        if (!RX_UUID.test(id)) return res.status(400).json({ erro: "id inválido." });
        let r;
        try { r = await banco(`${REST("atendimento")}?select=${EMBUTIDO}&id=eq.${id}&limit=1`, { headers: cabecalhos(tok) }); }
        catch (e) { r = await banco(`${REST("atendimento")}?select=${EMBUTIDO_BASE}&id=eq.${id}&limit=1`, { headers: cabecalhos(tok) }); }
        const linha = Array.isArray(r) ? r[0] : null;
        if (!linha) return res.status(404).json({ erro: "Atendimento não encontrado." });
        return res.status(200).json({ atendimento: comEmLoja(linha) });
      }

      const f = [];
      const status = daLista(req.query.status, STATUS);
      const origem = daLista(req.query.origem, ORIGENS);
      const de = data(req.query.de);
      const ate = data(req.query.ate);
      const neg = String(req.query.negociador_id || "");
      // Pelo NOME, e não só pelo id, porque é o nome que existe: dos
      // 267 atendimentos, 4 têm negociador_id. O resto veio da planilha
      // do CRM, onde o negociador é texto — filtrar só por id deixaria
      // o filtro sem nada para achar. Os parênteses e a vírgula saem
      // pelo mesmo motivo do `q`: quebram a sintaxe do PostgREST.
      const negNome = String(req.query.negociador_nome || "").replace(/[(),*]/g, " ").trim();
      const q = String(req.query.q || "").trim();

      if (status) f.push(`status=eq.${status}`);
      if (origem) f.push(`origem=eq.${origem}`);
      if (de) f.push(`data=gte.${de}`);
      if (ate) f.push(`data=lte.${ate}`);
      if (RX_UUID.test(neg)) f.push(`negociador_id=eq.${neg}`);
      // `__sem__` é o "sem negociador" da tela. Sem ele, os 263 sem
      // dono ficariam invisíveis em qualquer filtro — e são justamente
      // os que precisam de alguém para reivindicá-los.
      if (negNome === "__sem__") f.push("negociador_nome=is.null");
      else if (negNome) f.push(`negociador_nome=ilike.${encodeURIComponent(negNome)}`);
      if (q) {
        // Vírgula e parêntese quebram a sintaxe do or= do PostgREST.
        const t = q.replace(/[(),*]/g, " ").trim();
        if (t) f.push(`or=(cliente_nome.ilike.*${t}*,carro_descricao.ilike.*${t}*,cliente_telefone.ilike.*${t}*)`);
      }

      const limite = Math.min(200, Math.max(1, Number(req.query.limite) || 100));
      const url = `${REST("atendimento")}?select=${EMBUTIDO}&order=data.desc,criado_em.desc&limit=${limite}` +
                  (f.length ? `&${f.join("&")}` : "");

      let lista;
      try { lista = await banco(url, { headers: cabecalhos(tok) }); }
      catch (e) { lista = await banco(url.replace(`select=${EMBUTIDO}`, `select=${EMBUTIDO_BASE}`), { headers: cabecalhos(tok) }); }
      return res.status(200).json({ atendimentos: (lista || []).map(comEmLoja) });
    }

    if (req.method === "POST") {
      const corpo = await lerCorpo(req);
      if (!corpo) return res.status(400).json({ erro: "Corpo vazio ou fora do formato JSON." });

      const linha = somenteEnviadas(paraColunas(corpo), corpo);
      // A chave estrangeira é para `perfil`; a tela oferece a lista de
      // `negociador`. Ver `idDePerfil`.
      if (linha.negociador_id !== undefined) {
        linha.negociador_id = await idDePerfil(tok, linha.negociador_id);
      }
      const r = await banco(REST("atendimento"), {
        method: "POST",
        headers: json(tok, { Prefer: "return=representation" }),
        body: JSON.stringify(linha),
      });
      const salvo = Array.isArray(r) ? r[0] : r;
      const lead = salvo ? await leadQueVeio(tok, salvo) : null;
      // O cliente de fluxo (decisão 63) avisa o grupo como o "Chegou".
      const aviso = salvo && corpo.avisar_grupo === true ? await avisoDeChegada(req, tok, salvo) : undefined;
      // Cliente de hoje entra na roda da fila (0106) — pelo "Chegou" do
      // fluxo ou aberto à mão. Sem negociador é só registro.
      const fila = salvo && corpo.fila !== "nao" ? await registrarNaFila(tok, salvo, corpo.fila) : undefined;
      return res.status(201).json({ ok: true, atendimento: salvo, lead_ligado: lead, aviso, fila });
    }

    if (req.method === "PATCH") {
      const id = String(req.query.id || "");
      if (!RX_UUID.test(id)) return res.status(400).json({ erro: "id inválido." });

      const corpo = await lerCorpo(req);
      if (!corpo) return res.status(400).json({ erro: "Corpo vazio ou fora do formato JSON." });

      const linha = somenteEnviadas(paraColunas(corpo), corpo);
      if (linha.negociador_id !== undefined) {
        linha.negociador_id = await idDePerfil(tok, linha.negociador_id);
      }
      // Pôr de volta em "Cliente na loja" é o cliente que voltou à mesa:
      // o "finalizar" de antes deixa de valer (decisão 67).
      if (linha.status === "cliente_na_loja") {
        linha.atendimento_fim_em = null;
        // Atendimento de outro dia voltando para a loja é o cliente que voltou (0154): a fila precisa ver.
        const antes = (await banco(`${REST("atendimento")}?select=data,status&id=eq.${id}`, { headers: cabecalhos(tok) }).catch(() => []) || [])[0];
        if (antes && String(antes.data) !== hojeAqui() && String(antes.data).slice(0, 7) === hojeAqui().slice(0, 7) && antes.status !== "cliente_na_loja") linha.voltou_em = new Date().toISOString();
      }
      if (!Object.keys(linha).length) return res.status(400).json({ erro: "Nada para atualizar." });
      if (linha.status === "consignado" && await semTermoDeConsignacao(tok, id)) return res.status(409).json({ erro: ERRO_SEM_TERMO });

      const r = await banco(`${REST("atendimento")}?id=eq.${id}`, {
        method: "PATCH",
        headers: json(tok, { Prefer: "return=representation" }),
        body: JSON.stringify(linha),
      });
      const salvo = Array.isArray(r) ? r[0] : r;
      // A RLS deixa ler e recusa escrever: o PATCH volta vazio, sem erro.
      if (!salvo) return res.status(403).json({ erro: "Este atendimento é de outro negociador." });
      // Telefone digitado depois de abrir o atendimento também liga o lead.
      const lead = linha.cliente_telefone ? await leadQueVeio(tok, salvo) : null;
      // FECHOU, ENTRA NO ESTOQUE (04/11/2026, o Derek). Nunca derruba o
      // status: se falhar, o carro continua na fila do Estoque.
      const estoque = linha.status === "fechado" ? await entrarNoEstoqueAoFechar(tok, id) : undefined;
      // VENDEU FORA, sai do Shinkai (uma vez: a ficha guarda shinkai_status).
      const shinkai = await tirarDoShinkaiSeVendeuFora(tok, id, linha.status);
      return res.status(200).json({ ok: true, atendimento: salvo, lead_ligado: lead, estoque, shinkai });
    }

    res.setHeader("Allow", "GET, POST, PATCH");
    return res.status(405).json({ erro: "Use GET, POST ou PATCH." });
  } catch (e) {
    return res.status(e.status || 500).json({ erro: limpar(e.message) || "Falha no atendimento." });
  }
};
