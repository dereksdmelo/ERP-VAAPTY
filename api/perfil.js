/**
 * GET /api/perfil
 *
 * Quem sou eu neste sistema. Devolve nome, papel e se o perfil está
 * ativo — a tela precisa disso para dizer "seu acesso ainda não foi
 * liberado" em vez de mostrar telas vazias.
 *
 * Para o gerente, devolve também a equipe. A RLS da 0004 é que decide:
 * a mesma consulta traz uma linha para negociador e todas para gerente.
 * Não há checagem de papel aqui — se houvesse, seriam duas regras para
 * manter em sincronia.
 *
 * ---------------------------------------------------------------------
 * /api/perfil?recurso=negociadores
 *
 *   GET            lista o cadastro de negociadores e prospecção
 *   POST           cadastra { nome, papel } e a meta da cadeia do papel:
 *                  negociador  → meta_atendimentos, meta_conversao, meta_ticket
 *                  prospeccao  → meta_prospeccoes, meta_conv_agendamento,
 *                                meta_conv_comparecimento
 *                  Os resultados (meta_valor, meta_volume,
 *                  meta_agendamentos, meta_comparecimentos) são
 *                  DERIVADOS aqui e nunca aceitos do cliente.
 *   PATCH ?id=     edita
 *
 * Mora aqui, e não em arquivo próprio, porque o plano Hobby da Vercel
 * aceita no máximo 12 funções e já estamos nas 12. Cadastro de gente é
 * o assunto deste arquivo, então a costura não é arbitrária.
 *
 * ---------------------------------------------------------------------
 * /api/perfil?recurso=meta-loja
 *
 *   GET ?competencia=  a meta da loja no mês (padrão: mês corrente)
 *   PUT                grava { valor, volume }
 *
 * A meta da loja é independente da soma das individuais — ver 0018.
 *
 * ---------------------------------------------------------------------
 * /api/perfil?recurso=config-loja
 *
 *   GET   o nome da IA de atendimento e os horários da loja (0068)
 *   PUT   grava — só gerente, e quem decide é a RLS
 *
 * A IA e o agendador da pré-venda leem a MESMA linha: se cada um
 * tivesse a sua, a Flávia e a pré-venda marcariam em horários que a
 * outra não oferece (decisão 59).
 */

const URL_BASE = (process.env.SUPABASE_URL || "").replace(/\/+$/, "");
const ANON = process.env.SUPABASE_ANON_KEY || "";

/**
 * A chave de serviço, e **por que ela aparece num segundo arquivo**.
 *
 * A decisão 9 a confinou ao `api/foto.js`, porque ela passa por cima
 * do RLS: quem a tem lê e escreve a tabela inteira. Trocar a senha de
 * outra pessoa é a única operação do sistema que o token do próprio
 * usuário não alcança — a API de administração do Supabase exige esta
 * chave, e não há RLS que a substitua.
 *
 * O que protege aqui é a MESMA coisa que protege o Storage lá: a
 * ordem. O gerente é conferido primeiro, lendo o perfil dele **com o
 * token dele**, pelo RLS. Só depois a chave entra, e só para uma
 * chamada — trocar a senha de um id que já foi autorizado. Ela não
 * toca em nenhuma tabela, não volta em resposta e não vai para log.
 *
 * Sem ela, o recurso simplesmente não liga, e a tela diz isso.
 */
const CHAVE = process.env.SUPABASE_SERVICE_KEY || "";

const tokenDe = (req) => {
  const h = String((req.headers && req.headers.authorization) || "");
  return /^Bearer\s+\S+/.test(h) ? h : null;
};

/**
 * O id do usuário, lido do miolo do token sem verificar assinatura.
 * Serve só para saber qual das linhas devolvidas é a dele — o gerente
 * recebe a equipe inteira. Quem valida o token de verdade é o banco,
 * que já recusou a consulta se ele fosse falso.
 */
function donoDoToken(tok) {
  try {
    const meio = String(tok).replace(/^Bearer\s+/, "").split(".")[1];
    if (!meio) return null;
    const base = meio.replace(/-/g, "+").replace(/_/g, "/");
    const dados = JSON.parse(Buffer.from(base, "base64").toString("utf8"));
    return dados.sub || null;
  } catch (e) {
    return null;
  }
}

const RX_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PAPEIS = ["negociador", "prospeccao"];

const texto = (v) => {
  const t = String(v == null ? "" : v).trim();
  return t === "" ? null : t;
};
const numero = (v) => {
  const n = Number(String(v == null ? "" : v).replace(/[^\d.,-]/g, "").replace(/\./g, "").replace(",", "."));
  return Number.isFinite(n) ? n : null;
};

const CAMPOS_META = ["meta_atendimentos", "meta_conversao", "meta_ticket"];
const CAMPOS_META_PRE = ["meta_prospeccoes", "meta_conv_agendamento", "meta_conv_comparecimento"];

/**
 * O faturamento é consequência, não entrada (0018).
 *
 *     atendimentos × conversão = carros ;  carros × ticket = faturamento
 *
 * O volume é arredondado ANTES de virar dinheiro para que a conta na
 * tela feche: 30 atendimentos a 22% dão 7 carros, e 7 × 25.000 é o
 * número que o negociador vê. Multiplicar por 6,6 daria um
 * faturamento que nenhuma linha da tela explica.
 *
 * Isto roda no servidor porque `meta_valor` é lido pelo dashboard
 * inteiro: se a tela calculasse, um cliente desatualizado gravaria uma
 * meta que não corresponde aos três campos ao lado dela.
 */
function derivarMeta(atendimentos, conversao, ticket) {
  const a = Math.max(0, Math.trunc(Number(atendimentos) || 0));
  const c = Math.max(0, Number(conversao) || 0);
  const t = Math.max(0, Number(ticket) || 0);
  const volume = Math.round((a * c) / 100);
  return { meta_volume: volume, meta_valor: Math.round(volume * t * 100) / 100 };
}

/**
 * A pré-venda tem outra cadeia (0031).
 *
 *     prospecções × conv. agendamento = agendamentos
 *     agendamentos × conv. comparecimento = clientes na loja
 *
 * Quem prospecta não vende carro, traz gente — e por isso os três
 * campos do negociador davam "R$ 0 · 30 carros" no cartão dela, que
 * não é meta de ninguém.
 *
 * O agendamento é arredondado ANTES de virar comparecimento, pela
 * mesma razão da 0018: é o número que a pessoa persegue no dia, e a
 * conta na tela tem que fechar com ele.
 */
function derivarMetaPre(prospeccoes, convAgenda, convCompar) {
  const p = Math.max(0, Math.trunc(Number(prospeccoes) || 0));
  const a = Math.max(0, Number(convAgenda) || 0);
  const c = Math.max(0, Number(convCompar) || 0);
  const agendamentos = Math.round((p * a) / 100);
  return { meta_agendamentos: agendamentos, meta_comparecimentos: Math.round((agendamentos * c) / 100) };
}

async function lerCorpo(req) {
  let c = req.body;
  if (c && typeof Buffer !== "undefined" && Buffer.isBuffer(c)) c = c.toString("utf8");
  if (typeof c === "string") { try { c = JSON.parse(c); } catch (e) { c = null; } }
  return c && typeof c === "object" ? c : null;
}

async function negociadores(req, res, tok) {
  const base = `${URL_BASE}/rest/v1/negociador`;
  const cab = { apikey: ANON, Authorization: tok };
  const cabJson = { ...cab, "Content-Type": "application/json" };

  const responder = async (r) => {
    const corpo = await r.text();
    let d = null;
    try { d = corpo ? JSON.parse(corpo) : null; } catch (e) {}
    if (!r.ok) {
      const msg = (d && (d.message || d.hint || d.details)) || "O banco recusou a operação.";
      // 23505 é nome repetido: mensagem própria, porque a do Postgres
      // não diz nada a quem está cadastrando.
      const dup = d && d.code === "23505";
      return res.status(dup ? 409 : (r.status === 401 ? 401 : 502))
        .json({ erro: dup ? "Já existe alguém com esse nome nesse papel." : String(msg) });
    }
    return d;
  };

  if (req.method === "GET") {
    // `perfil_id` liga o cadastro ao login da pessoa (0010), e é o que
    // deixa a tela de Equipe mostrar meta e acesso numa ficha só.
    const r = await fetch(`${base}?select=id,nome,papel,ativo,shinkai_nome,perfil_id,meta_valor,meta_volume,` +
      `meta_agendamentos,meta_comparecimentos,` +
      `${CAMPOS_META.concat(CAMPOS_META_PRE).join(",")}&order=papel.asc,nome.asc`, { headers: cab });
    const d = await responder(r);
    if (d === undefined || res.writableEnded) return;
    // QUEM ATENDE (0080): a meta ativa OU o login ativo de negociador.
    // `ativo` no cadastro é "conta na meta da loja", e quem saiu da meta
    // continua atendendo — sumir da lista do "Chegou" era o defeito. O
    // id que vai é o do LOGIN quando há, que é o que o atendimento
    // guarda (decisão 10); sem login, o do cadastro, e o nome basta.
    const lista = d || [];
    let logins = [];
    try {
      const rl = await fetch(`${URL_BASE}/rest/v1/rpc/negociadores_com_login`, {
        method: "POST", headers: { ...cabJson }, body: "{}",
      });
      if (rl.ok) logins = (await rl.json().catch(() => [])) || [];
    } catch (e) {}
    const ativos = {};
    logins.forEach((p) => { ativos[p.id] = p.nome; });
    const atendem = [];
    const visto = {};
    lista.filter((n) => n.papel === "negociador" && (n.ativo || (n.perfil_id && ativos[n.perfil_id])))
      .forEach((n) => { const id = n.perfil_id || n.id; if (!visto[id]) { visto[id] = 1; atendem.push({ id, nome: n.nome }); } });
    logins.forEach((p) => { if (!visto[p.id]) { visto[p.id] = 1; atendem.push({ id: p.id, nome: p.nome }); } });
    atendem.sort((a, b) => String(a.nome).localeCompare(String(b.nome), "pt-BR"));
    return res.status(200).json({ negociadores: lista, atendem });
  }

  if (req.method === "POST") {
    const c = await lerCorpo(req);
    if (!c) return res.status(400).json({ erro: "Corpo vazio ou fora do formato JSON." });
    const nome = texto(c.nome);
    if (!nome) return res.status(400).json({ erro: "Informe o nome." });
    const papel = PAPEIS.indexOf(String(c.papel || "")) >= 0 ? c.papel : "negociador";
    const linha = { nome, papel };
    // O nome desta pessoa na equipe do Shinkai (0044). Vazio é o caso
    // normal: só precisa de tradução quem o nome daqui não encontra do
    // lado de lá.
    if (c.shinkai_nome !== undefined) linha.shinkai_nome = texto(c.shinkai_nome);
    if (c.perfil_id !== undefined) linha.perfil_id = RX_UUID.test(String(c.perfil_id || "")) ? c.perfil_id : null;
    // meta_valor e meta_volume não são aceitos do cliente: são
    // derivados dos três campos abaixo, e só aqui.
    if (CAMPOS_META.some((k) => c[k] !== undefined)) {
      linha.meta_atendimentos = Math.trunc(numero(c.meta_atendimentos) || 0);
      linha.meta_conversao = numero(c.meta_conversao) || 0;
      linha.meta_ticket = numero(c.meta_ticket) || 0;
      Object.assign(linha, derivarMeta(linha.meta_atendimentos, linha.meta_conversao, linha.meta_ticket));
    }
    if (CAMPOS_META_PRE.some((k) => c[k] !== undefined)) {
      linha.meta_prospeccoes = Math.trunc(numero(c.meta_prospeccoes) || 0);
      linha.meta_conv_agendamento = numero(c.meta_conv_agendamento) || 0;
      linha.meta_conv_comparecimento = numero(c.meta_conv_comparecimento) || 0;
      Object.assign(linha, derivarMetaPre(linha.meta_prospeccoes, linha.meta_conv_agendamento, linha.meta_conv_comparecimento));
    }
    const r = await fetch(base, { method: "POST", headers: { ...cabJson, Prefer: "return=representation" }, body: JSON.stringify(linha) });
    const d = await responder(r);
    if (d === undefined || res.writableEnded) return;
    return res.status(201).json({ ok: true, negociador: Array.isArray(d) ? d[0] : d });
  }

  if (req.method === "PATCH") {
    const id = String(req.query.id || "");
    if (!RX_UUID.test(id)) return res.status(400).json({ erro: "id inválido." });
    const c = await lerCorpo(req);
    if (!c) return res.status(400).json({ erro: "Corpo vazio ou fora do formato JSON." });
    const mud = {};
    if (c.nome !== undefined) mud.nome = texto(c.nome);
    if (c.papel !== undefined && PAPEIS.indexOf(String(c.papel)) >= 0) mud.papel = c.papel;
    if (c.ativo !== undefined) mud.ativo = !!c.ativo;
    if (c.shinkai_nome !== undefined) mud.shinkai_nome = texto(c.shinkai_nome);
    // Ligar (ou desligar) o cadastro ao login da pessoa.
    if (c.perfil_id !== undefined) mud.perfil_id = RX_UUID.test(String(c.perfil_id || "")) ? c.perfil_id : null;

    // Só recalcula quando um dos três chega. Sem esta guarda, um
    // "desativar" — que manda apenas `ativo` — zeraria a meta de quem
    // ainda está com os R$ 70.000 herdados do padrão antigo.
    // Uma ida ao banco só, mesmo quando as duas cadeias mudam: são dois
    // grupos de campo na mesma linha.
    const mexeuNeg = CAMPOS_META.some((k) => c[k] !== undefined);
    const mexeuPre = CAMPOS_META_PRE.some((k) => c[k] !== undefined);
    if (mexeuNeg || mexeuPre) {
      const quero = (mexeuNeg ? CAMPOS_META : []).concat(mexeuPre ? CAMPOS_META_PRE : []);
      const atual = await fetch(`${base}?id=eq.${id}&select=${quero.join(",")}`, { headers: cab });
      const linhas = atual.ok ? await atual.json().catch(() => []) : [];
      const antes = (Array.isArray(linhas) ? linhas[0] : null) || {};
      quero.forEach((k) => {
        mud[k] = c[k] !== undefined ? (numero(c[k]) || 0) : (Number(antes[k]) || 0);
      });
      if (mexeuNeg) {
        mud.meta_atendimentos = Math.trunc(mud.meta_atendimentos);
        Object.assign(mud, derivarMeta(mud.meta_atendimentos, mud.meta_conversao, mud.meta_ticket));
      }
      if (mexeuPre) {
        mud.meta_prospeccoes = Math.trunc(mud.meta_prospeccoes);
        Object.assign(mud, derivarMetaPre(mud.meta_prospeccoes, mud.meta_conv_agendamento, mud.meta_conv_comparecimento));
      }
    }
    if (!Object.keys(mud).length) return res.status(400).json({ erro: "Nada para atualizar." });
    const r = await fetch(`${base}?id=eq.${id}`, { method: "PATCH", headers: { ...cabJson, Prefer: "return=representation" }, body: JSON.stringify(mud) });
    const d = await responder(r);
    if (d === undefined || res.writableEnded) return;
    const salvo = Array.isArray(d) ? d[0] : d;
    // PATCH vazio é a RLS recusando: só gerente edita.
    if (!salvo) return res.status(403).json({ erro: "Só o gerente edita o cadastro." });
    return res.status(200).json({ ok: true, negociador: salvo });
  }

  res.setHeader("Allow", "GET, POST, PATCH");
  return res.status(405).json({ erro: "Use GET, POST ou PATCH." });
}

// Os valores do enum `papel_usuario` (0004), não os do cadastro de
// negociadores: lá `prospeccao` existe, aqui o valor é `pre_venda`.
// Mandar um valor fora do enum faz o Postgres recusar o update inteiro.
const PAPEIS_PERFIL = ["pre_venda", "negociador", "gerente", "prep", "vendedor"];  // vendedor: venda a particular (0186)

/**
 * Acessos (quem entra no sistema).
 *
 * Conta nova nasce desativada — é o oposto do padrão do Supabase, onde
 * quem se cadastra já entra valendo (0004). Esta é a tela onde o
 * gerente libera, e é a peça que faltava: sem ela, liberar um colega
 * exigia SQL no painel do banco.
 *
 * Quem pode escrever é a RLS da 0004 (`perfil_gerente_escreve`), não
 * código daqui. PATCH que volta vazio é ela recusando.
 */
/**
 * Uma senha aleatória que dá para ditar no telefone.
 *
 * Sem O/0 e sem I/1/l: a senha vai por WhatsApp ou de boca, e um zero
 * lido como letra devolve a pessoa para a fila do suporte. Três grupos
 * de quatro porque bloco curto se lê sem perder o lugar.
 */
function senhaAleatoria() {
  const alfabeto = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = new Uint8Array(12);
  globalThis.crypto.getRandomValues(bytes);
  const chars = Array.from(bytes, (b) => alfabeto[b % alfabeto.length]);
  return `${chars.slice(0, 4).join("")}-${chars.slice(4, 8).join("")}-${chars.slice(8, 12).join("")}`;
}

/**
 * O gerente gera uma senha nova para alguém.
 *
 * É a rede que não depende de e-mail. O "esqueci minha senha" da tela
 * de entrada resolve sozinho quando a mensagem chega; quando não chega
 * — e não chegou hoje, com dois funcionários —, é por aqui.
 *
 * A senha volta UMA vez, na resposta, e não é gravada em lugar nenhum.
 * Guardá-la seria guardar senha em claro, que é o que nenhum sistema
 * deve fazer; mostrá-la de novo depois exigiria exatamente isso.
 */
async function senha(req, res, tok) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ erro: "Use POST." });
  }
  if (!CHAVE) {
    return res.status(503).json({
      erro: "Gerar senha precisa da SUPABASE_SERVICE_KEY nas variáveis de ambiente da Vercel.",
    });
  }
  const c = await lerCorpo(req);
  const alvo = String((c && c.id) || "");
  if (!RX_UUID.test(alvo)) return res.status(400).json({ erro: "id inválido." });

  // 1. Quem pede é gerente? A pergunta vai ao banco COM O TOKEN DELE, e
  //    é o RLS que responde. A chave de serviço não participa disto —
  //    se participasse, a autorização seria decoração.
  const meuId = donoDoToken(tok);
  if (!meuId) return res.status(401).json({ erro: "Sessão expirada. Entre de novo." });
  const r0 = await fetch(`${URL_BASE}/rest/v1/perfil?select=papel&id=eq.${meuId}`,
    { headers: { apikey: ANON, Authorization: tok } });
  const meu = r0.ok ? (await r0.json().catch(() => []))[0] : null;
  if (!meu || meu.papel !== "gerente") {
    return res.status(403).json({ erro: "Só o gerente gera senha para outra pessoa." });
  }

  // 2. Agora sim a chave, para uma chamada só.
  const nova = senhaAleatoria();
  const r = await fetch(`${URL_BASE}/auth/v1/admin/users/${alvo}`, {
    method: "PUT",
    headers: { apikey: CHAVE, Authorization: `Bearer ${CHAVE}`, "Content-Type": "application/json" },
    body: JSON.stringify({ password: nova }),
  });
  if (!r.ok) {
    const t = await r.text();
    let d = null; try { d = t ? JSON.parse(t) : null; } catch (e) {}
    // A chave nunca viaja na mensagem de erro.
    return res.status(502).json({ erro: (d && (d.msg || d.message)) || "O Supabase recusou a troca de senha." });
  }

  // 3. A marca de provisória, pelo token do gerente — é escrita em
  //    `perfil`, e o RLS dela já é dele.
  await fetch(`${URL_BASE}/rest/v1/perfil?id=eq.${alvo}`, {
    method: "PATCH",
    headers: { apikey: ANON, Authorization: tok, "Content-Type": "application/json" },
    body: JSON.stringify({ senha_provisoria: true }),
  }).catch(() => {});

  return res.status(200).json({ ok: true, senha: nova });
}

/**
 * O gerente cria o login de uma pessoa nova, já liberado.
 *
 * O Derek, em 24/10/2026: *"preciso poder gerar o login pra eles, sem
 * necessidade de eles gerarem"*. Até aqui a pessoa se cadastrava na
 * tela de entrada e esperava alguém marcar "entra".
 *
 * **Sem a chave de serviço.** A 0032 deixou o teste anotado: existe
 * caminho pelo token do usuário? Existe — o cadastro público do
 * Supabase (`/auth/v1/signup`, com a chave anônima) é o mesmo que a
 * tela de entrada usa, e a confirmação por e-mail está desligada
 * (decisão 38). O gatilho da 0004 cria o perfil desativado, como
 * sempre; quem o libera, com papel e marcas, é o PATCH COM O TOKEN DO
 * GERENTE, e é a RLS que decide. Um não-gerente que chamasse isto
 * criaria uma conta desativada — a mesma coisa que a tela de entrada
 * já deixa qualquer um fazer.
 *
 * **A senha é provisória** (0032): volta uma vez, vai por WhatsApp, e
 * no primeiro acesso a pessoa é obrigada a escolher a dela. É o "eles
 * entram e criam a senha" — sem depender de e-mail que não chega.
 */
async function novaPessoa(req, res, tok) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ erro: "Use POST." });
  }
  const c = (await lerCorpo(req)) || {};
  const nome = texto(c.nome);
  const email = String(c.email || "").trim().toLowerCase();
  const papel = String(c.papel || "");
  if (!nome) return res.status(400).json({ erro: "Falta o nome." });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ erro: "E-mail inválido." });
  if (PAPEIS_PERFIL.indexOf(papel) < 0) return res.status(400).json({ erro: "Papel inválido." });

  // Gerente primeiro, pelo token dele: sem isso a conta nasceria e
  // ficaria desativada, um lixo a mais na lista.
  const meuId = donoDoToken(tok);
  if (!meuId) return res.status(401).json({ erro: "Sessão expirada. Entre de novo." });
  const r0 = await fetch(`${URL_BASE}/rest/v1/perfil?select=papel,franquia_id&id=eq.${meuId}`,
    { headers: { apikey: ANON, Authorization: tok } });
  const meu = r0.ok ? (await r0.json().catch(() => []))[0] : null;
  if (!meu || meu.papel !== "gerente") return res.status(403).json({ erro: "Só o gerente cria login para outra pessoa." });

  /* O CADASTRO PÚBLICO FOI DESLIGADO (16/11/2026). Uma conta "redteam.probe.vaapty" se cadastrou de madrugada pela
     tela de entrada — não viu nada (nasceu sem acesso), mas qualquer um conseguia ter conta. Com o cadastro público
     desligado no Supabase, o login da equipe nasce só aqui, pela API de administração: a chave de serviço entra DEPOIS
     de o gerente ser conferido pelo token dele, para uma chamada só — a mesma ordem do "gerar senha" (decisão 38). */
  if (!CHAVE) return res.status(503).json({ erro: "Criar login precisa da SUPABASE_SERVICE_KEY nas variáveis de ambiente." });
  const senhaNova = senhaAleatoria();
  const r = await fetch(`${URL_BASE}/auth/v1/admin/users`, {
    method: "POST",
    headers: { apikey: CHAVE, Authorization: `Bearer ${CHAVE}`, "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: senhaNova, email_confirm: true, user_metadata: { nome },
      // A pessoa nasce na franquia do gerente (0172): o `ao_criar_usuario` lê daqui, e só a chave de serviço grava.
      app_metadata: meu.franquia_id ? { franquia_id: meu.franquia_id } : undefined }),
  });
  const t = await r.text();
  let d = null; try { d = t ? JSON.parse(t) : null; } catch (e) {}
  const usuario = d && (d.user || (d.id ? d : null));
  // Com confirmação ligada, e-mail repetido volta 200 com `identities`
  // vazio em vez de erro — é o Supabase não entregando quem tem conta.
  const repetido = (!r.ok && /registered|already|exists|email_exists/i.test(String((d && (d.msg || d.message || d.error_description)) || "")))
    || (usuario && Array.isArray(usuario.identities) && usuario.identities.length === 0);
  if (repetido) {
    return res.status(409).json({ erro: "Já existe uma conta com esse e-mail. Procure a pessoa em \"Ex-prestadores\" e marque \"entra\", ou use \"gerar senha\"." });
  }
  if (!r.ok || !usuario || !RX_UUID.test(String(usuario.id || ""))) {
    return res.status(502).json({ erro: (d && (d.msg || d.message || d.error_description)) || "O Supabase recusou o cadastro." });
  }

  const mud = { nome, papel, ativo: true, senha_provisoria: true,
                administrativo: !!c.administrativo || papel === "prep", financeiro: !!c.financeiro };
  const r2 = await fetch(`${URL_BASE}/rest/v1/perfil?id=eq.${usuario.id}`, {
    method: "PATCH",
    headers: { apikey: ANON, Authorization: tok, "Content-Type": "application/json", Prefer: "return=representation" },
    body: JSON.stringify(mud),
  });
  const salvo = r2.ok ? (await r2.json().catch(() => []))[0] : null;
  if (!salvo) {
    return res.status(502).json({ erro: "A conta foi criada mas não consegui liberar. Marque \"entra\" na pessoa.", id: usuario.id, senha: senhaNova });
  }
  return res.status(200).json({ ok: true, id: usuario.id, senha: senhaNova, acesso: salvo });
}

async function acessos(req, res, tok) {
  const base = `${URL_BASE}/rest/v1/perfil`;
  const cab = { apikey: ANON, Authorization: tok };

  if (req.method === "GET") {
    const r = await fetch(`${base}?select=id,nome,email,papel,ativo,administrativo,financeiro,rh,senha_provisoria,criado_em&order=ativo.asc,nome.asc`, { headers: cab });
    if (!r.ok) return res.status(r.status === 401 ? 401 : 502).json({ erro: "Não consegui ler os acessos." });
    const d = await r.json().catch(() => []);
    return res.status(200).json({ acessos: Array.isArray(d) ? d : [] });
  }

  if (req.method === "PATCH") {
    const id = String(req.query.id || "");
    if (!RX_UUID.test(id)) return res.status(400).json({ erro: "id inválido." });
    const c = await lerCorpo(req);
    if (!c) return res.status(400).json({ erro: "Corpo vazio ou fora do formato JSON." });

    const mud = {};
    if (c.nome !== undefined) mud.nome = texto(c.nome);
    if (c.ativo !== undefined) mud.ativo = !!c.ativo;
    if (c.administrativo !== undefined) mud.administrativo = !!c.administrativo;
    if (c.financeiro !== undefined) mud.financeiro = !!c.financeiro;
    if (c.rh !== undefined) mud.rh = !!c.rh;
    if (c.papel !== undefined) {
      if (PAPEIS_PERFIL.indexOf(String(c.papel)) < 0) {
        return res.status(400).json({ erro: `Papel "${String(c.papel)}" não existe. Use: ${PAPEIS_PERFIL.join(", ")}.` });
      }
      mud.papel = c.papel;
    }
    if (!Object.keys(mud).length) return res.status(400).json({ erro: "Nada para atualizar." });

    // Ninguém tira o próprio acesso nem se rebaixa: seria a única
    // forma de a loja ficar sem gerente e sem quem conserte.
    const eu = donoDoToken(tok);
    if (eu && eu === id && (mud.ativo === false || (mud.papel && mud.papel !== "gerente"))) {
      return res.status(400).json({ erro: "Você não pode remover o próprio acesso. Peça a outro gerente." });
    }

    const r = await fetch(`${base}?id=eq.${id}`, {
      method: "PATCH",
      headers: { ...cab, "Content-Type": "application/json", Prefer: "return=representation" },
      body: JSON.stringify(mud),
    });
    // A razão do banco viaja junto: "O banco recusou" sozinho escondeu
    // por um dia que o papel enviado não existia no enum.
    const corpo = await r.text();
    let d = null;
    try { d = corpo ? JSON.parse(corpo) : null; } catch (e) {}
    if (!r.ok) {
      const msg = (d && (d.message || d.details || d.hint)) || "O banco recusou a alteração.";
      return res.status(r.status === 401 ? 401 : 502).json({ erro: String(msg) });
    }
    const salvo = Array.isArray(d) ? d[0] : d;
    if (!salvo) return res.status(403).json({ erro: "Só o gerente libera acesso." });
    return res.status(200).json({ ok: true, acesso: salvo });
  }

  res.setHeader("Allow", "GET, PATCH");
  return res.status(405).json({ erro: "Use GET ou PATCH." });
}

const CAMPOS_DESEMPENHO = [
  "faltas", "atrasos", "perdeu_atendimento", "prospectou", "avaliacao_google",
  "ficou_mais", "gravou_video", "avaliacao_errada", "postura",
];
// `indice_at` saiu da lista: deixou de ser digitado e passou a ser a
// conta da planilha (regras/indice-at.js). A coluna da 0013 fica, sem uso.

/**
 * A faixa CONFIABILIDADE do dashboard (0013).
 *
 * São observações de gestor — falta, atraso, perdeu atendimento — que
 * não existem em lugar nenhum do banco de atendimento. O servidor não
 * tem como calcular, então é digitado, uma linha por negociador por mês.
 *
 * Mora aqui e não em api/desempenho.js porque a Vercel do plano Hobby
 * para em 12 funções e nós estamos nas 12. Mesmo truque dos
 * negociadores logo abaixo — acomodação de teto, não arquitetura.
 *
 * Quem escreve é só o gerente, e quem garante isso é a RLS da 0013: a
 * política de escrita exige e_gerente(). O PUT que volta vazio é ela
 * recusando, e vira 403 com mensagem legível.
 */
/* A TELA DA SALA (0121, 08/11/2026). O gerente gera o link (uma chave de
 * 32 bytes; gerar de novo desliga o anterior) e guarda a configuração. A
 * RLS da `painel_tv` é do gerente: para os outros, o GET volta vazio e o
 * POST/PUT volta 403. A TV lê pela `tv_painel(chave)`, sem passar aqui. */
const TV_CONFIG = ["titulo", "podio", "valores", "comemorar", "som", "segundos", "recado", "tema", "ordem", "agenda"];
function limparConfigTv(c) {
  const o = {};
  TV_CONFIG.forEach((k) => {
    if (c[k] === undefined) return;
    if (["podio", "valores", "comemorar", "som", "agenda"].indexOf(k) >= 0) o[k] = !!c[k];
    else if (k === "segundos") o[k] = Math.max(3, Math.min(30, Math.round(Number(c[k]) || 8)));
    else if (k === "tema") o[k] = c[k] === "claro" ? "claro" : "escuro";
    else if (k === "ordem") o[k] = c[k] === "percentual" ? "percentual" : "valor";
    else o[k] = String(c[k] || "").slice(0, 140);
  });
  return o;
}
async function telaDaSala(req, res, tok) {
  const base = `${URL_BASE}/rest/v1/painel_tv`;
  const cab = { apikey: ANON, Authorization: tok };
  const cabJson = { ...cab, "Content-Type": "application/json", Prefer: "return=representation" };
  if (req.method === "GET") {
    const r = await fetch(`${base}?select=token,config,atualizado_em&limit=1`, { headers: cab });
    const l = await r.json().catch(() => []);
    return res.status(200).json({ tela: (Array.isArray(l) && l[0]) || null });
  }
  const c = (await lerCorpo(req)) || {};
  if (req.method === "POST" && String(req.query.acao || "") === "gerar") {
    const bytes = new Uint8Array(32); globalThis.crypto.getRandomValues(bytes);
    const token = Array.from(bytes).map((b) => b.toString(16).padStart(2, "0")).join("");
    const atual = await fetch(`${base}?select=config&limit=1`, { headers: cab }).then((r) => r.json()).catch(() => []);
    const config = (Array.isArray(atual) && atual[0] && atual[0].config) || limparConfigTv({ podio: true, valores: true, comemorar: true, som: true, segundos: 8, tema: "escuro", ordem: "valor" });
    const r = await fetch(`${base}?on_conflict=franquia_id`, { method: "POST", headers: { ...cabJson, Prefer: "resolution=merge-duplicates,return=representation" },
      body: JSON.stringify({ token, config, atualizado_em: new Date().toISOString() }) });
    const l = await r.json().catch(() => []);
    if (!r.ok || !(Array.isArray(l) && l[0])) return res.status(403).json({ erro: "Só o gerente gera o link da tela." });
    return res.status(200).json({ tela: { token: l[0].token, config: l[0].config } });
  }
  if (req.method === "PUT") {
    const config = limparConfigTv(c.config || {});
    const r = await fetch(`${base}?id=gt.0`, { method: "PATCH", headers: cabJson, body: JSON.stringify({ config, atualizado_em: new Date().toISOString() }) });
    const l = await r.json().catch(() => []);
    if (!r.ok || !(Array.isArray(l) && l[0])) return res.status(409).json({ erro: "Gere o link da tela primeiro (só o gerente)." });
    return res.status(200).json({ tela: { token: l[0].token, config: l[0].config } });
  }
  res.setHeader("Allow", "GET, POST, PUT");
  return res.status(405).json({ erro: "Use GET, POST ou PUT." });
}

async function desempenho(req, res, tok) {
  const base = `${URL_BASE}/rest/v1/desempenho`;
  const cab = { apikey: ANON, Authorization: tok };
  const cabJson = { ...cab, "Content-Type": "application/json" };

  // Sempre o primeiro dia do mês: é a chave do unique da 0013.
  const competencia = (() => {
    const c = String(req.query.competencia || "");
    if (/^\d{4}-\d{2}-\d{2}$/.test(c)) return `${c.slice(0, 8)}01`;
    // Mesmo relógio do funil: em UTC a virada do mês acontece três
    // horas antes daqui, e a competência trocaria com a loja aberta.
    const hoje = new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
    return `${hoje.slice(0, 8)}01`;
  })();

  if (req.method === "GET") {
    const r = await fetch(`${base}?select=*&competencia=eq.${competencia}`, { headers: cab });
    if (!r.ok) return res.status(r.status === 401 ? 401 : 502).json({ erro: "Não consegui ler o desempenho." });
    const d = await r.json().catch(() => []);
    // O SCORE vai calculado, pela conta da planilha (regras/indice-at.js):
    // a tela não repete a escada de fatores.
    const { score } = require("../regras/indice-at.js");
    const linhas = (Array.isArray(d) ? d : []).map((x) => ({ ...x, score: score(x) }));
    return res.status(200).json({ competencia, desempenho: linhas });
  }

  if (req.method === "PUT") {
    const c = await lerCorpo(req);
    if (!c) return res.status(400).json({ erro: "Corpo vazio ou fora do formato JSON." });
    const id = String(c.negociador_id || "");
    if (!RX_UUID.test(id)) return res.status(400).json({ erro: "negociador_id inválido." });

    const linha = { negociador_id: id, competencia, atualizado_em: new Date().toISOString() };
    CAMPOS_DESEMPENHO.forEach((k) => { if (c[k] !== undefined) linha[k] = numero(c[k]) || 0; });

    const r = await fetch(`${base}?on_conflict=negociador_id,competencia`, {
      method: "POST",
      headers: { ...cabJson, Prefer: "resolution=merge-duplicates,return=representation" },
      body: JSON.stringify(linha),
    });
    if (!r.ok) return res.status(r.status === 401 ? 401 : 502).json({ erro: "O banco recusou a gravação." });
    const d = await r.json().catch(() => []);
    const salvo = Array.isArray(d) ? d[0] : d;
    if (!salvo) return res.status(403).json({ erro: "Só o gerente edita a confiabilidade." });
    return res.status(200).json({ ok: true, desempenho: salvo });
  }

  res.setHeader("Allow", "GET, PUT");
  return res.status(405).json({ erro: "Use GET ou PUT." });
}

/**
 * A meta da loja, uma por mês (0018).
 *
 * Independente da soma das metas individuais — e é essa a decisão:
 * somar as individuais pressupõe que todo mundo bate a sua, o que não
 * acontece em mês nenhum. O alvo da loja é escolha de gestor.
 *
 * A competência é sempre o dia 1: é a chave primária da tabela.
 */
async function metaLoja(req, res, tok) {
  const base = `${URL_BASE}/rest/v1/meta_loja`;
  const cab = { apikey: ANON, Authorization: tok };

  const competencia = (() => {
    const c = String(req.query.competencia || "");
    if (/^\d{4}-\d{2}-\d{2}$/.test(c)) return `${c.slice(0, 8)}01`;
    // O mesmo relógio do funil: em UTC a virada do mês chega três
    // horas antes que em Joinville.
    const hoje = new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
    return `${hoje.slice(0, 8)}01`;
  })();

  if (req.method === "GET") {
    const r = await fetch(`${base}?select=*&competencia=eq.${competencia}`, { headers: cab });
    if (!r.ok) return res.status(r.status === 401 ? 401 : 502).json({ erro: "Não consegui ler a meta da loja." });
    const d = await r.json().catch(() => []);
    // Sem linha, `meta` é null — e a tela diz "não definida" em vez de
    // mostrar zero, que pareceria meta batida ao contrário.
    return res.status(200).json({ competencia, meta: (Array.isArray(d) ? d[0] : d) || null });
  }

  if (req.method === "PUT") {
    const c = await lerCorpo(req);
    if (!c) return res.status(400).json({ erro: "Corpo vazio ou fora do formato JSON." });
    const linha = {
      competencia,
      valor: Math.max(0, numero(c.valor) || 0),
      volume: Math.max(0, Math.trunc(numero(c.volume) || 0)),
      atualizado_em: new Date().toISOString(),
      atualizado_por: donoDoToken(tok),
    };
    const r = await fetch(`${base}?on_conflict=competencia`, {
      method: "POST",
      headers: { ...cab, "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=representation" },
      body: JSON.stringify(linha),
    });
    if (!r.ok) return res.status(r.status === 401 ? 401 : 502).json({ erro: "O banco recusou a gravação." });
    const d = await r.json().catch(() => []);
    const salvo = Array.isArray(d) ? d[0] : d;
    // Upsert que volta vazio é a RLS recusando: só gerente escreve.
    if (!salvo) return res.status(403).json({ erro: "Só o gerente define a meta da loja." });
    return res.status(200).json({ ok: true, competencia, meta: salvo });
  }

  /* A PREVISÃO DO MÊS PELA OPERAÇÃO (0157): só as três métricas, sem mexer na
   * meta (valor e volume). Upsert: o mês sem linha nasce com a meta zerada,
   * que a tela já lê como "não definida". Só o gerente (a RLS da 0018). */
  if (req.method === "PATCH") {
    const c = await lerCorpo(req);
    if (!c) return res.status(400).json({ erro: "Corpo vazio ou fora do formato JSON." });
    const n = (v) => (v === null || v === "" ? null : numero(v));
    const linha = { competencia, atualizado_em: new Date().toISOString(), atualizado_por: donoDoToken(tok) };
    if (c.prev_clientes !== undefined) { const v = n(c.prev_clientes); linha.prev_clientes = v == null ? null : Math.max(0, Math.trunc(v)); }
    if (c.prev_conversao !== undefined) { const v = n(c.prev_conversao); if (v != null && (v < 0 || v > 1)) return res.status(400).json({ erro: "A conversão vai de 0% a 100%." }); linha.prev_conversao = v; }
    if (c.prev_ticket !== undefined) { const v = n(c.prev_ticket); linha.prev_ticket = v == null ? null : Math.max(0, v); }
    const r = await fetch(`${base}?on_conflict=competencia`, {
      method: "POST",
      headers: { ...cab, "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=representation" },
      body: JSON.stringify(linha),
    });
    if (!r.ok) return res.status(r.status === 401 ? 401 : 502).json({ erro: "O banco recusou a gravação." });
    const d = await r.json().catch(() => []);
    const salvo = Array.isArray(d) ? d[0] : d;
    if (!salvo) return res.status(403).json({ erro: "Só o gerente define a previsão do mês." });
    return res.status(200).json({ ok: true, competencia, meta: salvo });
  }

  res.setHeader("Allow", "GET, PUT, PATCH");
  return res.status(405).json({ erro: "Use GET ou PUT." });
}

/**
 * A configuração da loja e da IA (0068).
 *
 * Sem linha no banco, devolve os valores de 17/10/2026 e diz que
 * caiu neles (`padrao: true`) — a tela precisa saber que ninguém
 * gravou ainda, em vez de achar que aquilo foi escolhido.
 */
const CONFIG_LOJA_PADRAO = {
  ia_nome: "Flávia",
  semana_abre: "08:30", semana_primeiro: "09:00", semana_ultimo: "18:00",
  sabado_abre: "09:00", sabado_primeiro: "09:00", sabado_ultimo: "13:00",
  domingo_abre: null, domingo_primeiro: null, domingo_ultimo: null,
  intervalo_min: 30,
};
const GRUPOS_DIA = ["semana", "sabado", "domingo"];
// O Postgres devolve "09:00:00"; a tela fala "09:00".
const horaCurta = (v) => {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(v || ""));
  if (!m) return null;
  const h = Number(m[1]), mi = Number(m[2]);
  if (h > 23 || mi > 59) return null;
  return `${String(h).padStart(2, "0")}:${m[2]}`;
};
function configDaLinha(l) {
  const c = { ...CONFIG_LOJA_PADRAO };
  if (!l) return c;
  c.ia_nome = texto(l.ia_nome) || CONFIG_LOJA_PADRAO.ia_nome;
  GRUPOS_DIA.forEach((g) => ["abre", "primeiro", "ultimo"].forEach((k) => {
    c[`${g}_${k}`] = horaCurta(l[`${g}_${k}`]);
  }));
  c.intervalo_min = Number(l.intervalo_min) || CONFIG_LOJA_PADRAO.intervalo_min;
  // O aviso de chegada no grupo do WhatsApp (0074): sem os dois, não sai.
  c.aviso_canal = texto(l.aviso_canal) || null;
  c.aviso_grupo = texto(l.aviso_grupo) || null;
  c.aviso_grupo_nome = texto(l.aviso_grupo_nome) || null;
  // Os dias bloqueados (0155): feriado, evento, loja fechada — [{ dia, motivo, das?, ate? }].
  c.bloqueios = Array.isArray(l.bloqueios) ? l.bloqueios : [];
  // Os horários especiais (0171): sábado estendido e afins — [{ dia | regra, primeiro, ultimo, motivo }].
  c.horarios_especiais = Array.isArray(l.horarios_especiais) ? l.horarios_especiais : [];
  c.atualizado_em = l.atualizado_em || null;
  return c;
}

/* O CADASTRO DA EMPRESA (0137): a linha única da unidade. A equipe lê (os contratos usam); o gerente
 * grava. O logo vai como data URL, porque os papéis impressos o embutem. */
const CAMPOS_EMPRESA = ["razao_social", "nome_fantasia", "nome_unidade", "cnpj", "inscricao_estadual", "inscricao_municipal",
  "logradouro", "numero", "complemento", "bairro", "cidade", "uf", "cep", "telefone", "whatsapp", "email", "site",
  "rep_nome", "rep_cpf", "rep_cargo", "banco", "agencia", "conta", "pix", "favorecido",
  // A configuração fiscal (0138).
  "ibge_municipio", "opcao_simples", "regime_especial", "nfse_ambiente", "nfse_serie_restrita", "nfse_serie_producao",
  "servico_ctribnac", "servico_descricao", "aliquota_iss", "regime_apuracao_sn", "perc_tot_trib_sn"];
async function empresa(req, res, tok) {
  const base = `${URL_BASE}/rest/v1/empresa`;
  const cab = { apikey: ANON, Authorization: tok };
  if (req.method === "GET") {
    const r = await fetch(`${base}?select=*&limit=1`, { headers: cab });
    if (!r.ok) return res.status(200).json({ empresa: null, padrao: true });
    const d = await r.json().catch(() => []);
    return res.status(200).json({ empresa: (Array.isArray(d) ? d[0] : d) || null });
  }
  if (req.method === "PUT") {
    const c = await lerCorpo(req);
    if (!c) return res.status(400).json({ erro: "Corpo vazio ou fora do formato JSON." });
    const linha = { atualizado_em: new Date().toISOString(), atualizado_por: donoDoToken(tok) };
    CAMPOS_EMPRESA.forEach((k) => { if (k in c) linha[k] = texto(c[k]) ? String(c[k]).trim().slice(0, 300) : null; });
    if ("logo" in c) {
      const lg = String(c.logo || "");
      if (lg && !/^data:image\/(png|jpeg|webp|svg\+xml);base64,/.test(lg)) return res.status(400).json({ erro: "O logo precisa ser PNG, JPEG, WEBP ou SVG." });
      if (lg.length > 690000) return res.status(413).json({ erro: "O logo passou de 500 KB. Use uma imagem menor." });
      linha.logo = lg || null;
    }
    if (linha.uf) linha.uf = linha.uf.toUpperCase().slice(0, 2);
    if ("nfse_ambiente" in linha && ["restrita", "producao"].indexOf(linha.nfse_ambiente) < 0) linha.nfse_ambiente = "restrita";
    if ("perc_tot_trib_sn" in linha) linha.perc_tot_trib_sn = linha.perc_tot_trib_sn ? Number(String(linha.perc_tot_trib_sn).replace(",", ".")) || null : null;
    if ("aliquota_iss" in linha) linha.aliquota_iss = linha.aliquota_iss ? Number(String(linha.aliquota_iss).replace(",", ".")) || null : null;
    // Nenhum dos dois pode ficar vazio: a coluna é not null.
    ["nfse_serie_restrita", "nfse_serie_producao"].forEach((k) => { if (k in linha && !linha[k]) delete linha[k]; });
    const r = await fetch(`${base}?on_conflict=franquia_id`, {
      method: "POST", headers: { ...cab, "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=representation" },
      body: JSON.stringify(linha),
    });
    if (!r.ok) return res.status(r.status === 401 ? 401 : 502).json({ erro: "O banco recusou a gravação." });
    const d = await r.json().catch(() => []);
    const salvo = Array.isArray(d) ? d[0] : d;
    if (!salvo) return res.status(403).json({ erro: "Só o gerente muda o cadastro da empresa." });
    return res.status(200).json({ ok: true, empresa: salvo });
  }
  res.setHeader("Allow", "GET, PUT");
  return res.status(405).json({ erro: "Use GET ou PUT." });
}

async function configLoja(req, res, tok) {
  const base = `${URL_BASE}/rest/v1/config_loja`;
  const cab = { apikey: ANON, Authorization: tok };

  if (req.method === "GET") {
    const r = await fetch(`${base}?select=*&limit=1`, { headers: cab });
    if (!r.ok) return res.status(r.status === 401 ? 401 : 502).json({ erro: "Não consegui ler a configuração da loja." });
    const d = await r.json().catch(() => []);
    const linha = (Array.isArray(d) ? d[0] : d) || null;
    return res.status(200).json({ config: configDaLinha(linha), padrao: !linha });
  }

  if (req.method === "PUT") {
    const c = await lerCorpo(req);
    if (!c) return res.status(400).json({ erro: "Corpo vazio ou fora do formato JSON." });
    const nome = texto(c.ia_nome);
    if (!nome || nome.length > 40) return res.status(400).json({ erro: "O nome da IA precisa ter de 1 a 40 letras." });
    const intervalo = Math.trunc(numero(c.intervalo_min) || 0);
    if (intervalo < 10 || intervalo > 120) return res.status(400).json({ erro: "O intervalo vai de 10 a 120 minutos." });
    const linha = { ia_nome: nome, intervalo_min: intervalo,
      atualizado_em: new Date().toISOString(), atualizado_por: donoDoToken(tok) };
    const ROT = { semana: "Segunda a sexta", sabado: "Sábado", domingo: "Domingo" };
    for (const g of GRUPOS_DIA) {
      const v = ["abre", "primeiro", "ultimo"].map((k) => horaCurta(c[`${g}_${k}`]));
      const preenchidos = v.filter(Boolean).length;
      // O grupo inteiro ou nada — a mesma regra do check da 0068, dita
      // aqui com o nome do dia em vez do nome da constraint.
      if (preenchidos && preenchidos < 3) return res.status(400).json({ erro: `${ROT[g]}: preencha abertura, primeiro e último horário, ou deixe os três vazios para fechado.` });
      if (preenchidos && v[1] > v[2]) return res.status(400).json({ erro: `${ROT[g]}: o primeiro horário vem depois do último.` });
      linha[`${g}_abre`] = v[0]; linha[`${g}_primeiro`] = v[1]; linha[`${g}_ultimo`] = v[2];
    }
    const r = await fetch(`${base}?on_conflict=franquia_id`, {
      method: "POST",
      headers: { ...cab, "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=representation" },
      body: JSON.stringify(linha),
    });
    if (!r.ok) return res.status(r.status === 401 ? 401 : 502).json({ erro: "O banco recusou a gravação." });
    const d = await r.json().catch(() => []);
    const salvo = Array.isArray(d) ? d[0] : d;
    // Upsert que volta vazio é a RLS recusando: só gerente escreve.
    if (!salvo) return res.status(403).json({ erro: "Só o gerente muda os horários da loja." });
    return res.status(200).json({ ok: true, config: configDaLinha(salvo), padrao: false });
  }

  /* O AVISO DE CHEGADA (0074) grava à parte dos horários: são dois
     blocos da tela, e salvar um não pode apagar o outro. PATCH na linha
     que já existe — sem ela, não há loja configurada para avisar. */
  const corpoPatch = req.method === "PATCH" ? (await lerCorpo(req)) : null;
  if (req.method === "PATCH" && corpoPatch && Array.isArray(corpoPatch.horarios_especiais)) {
    /* OS HORÁRIOS ESPECIAIS (0171, 23/11/2026, o Derek: "último sábado do mês normalmente temos um horário
     * estendido… a IA precisa agendar pra esses horários"). Uma data, ou a regra do último sábado do mês;
     * troca o primeiro e o último agendamento daquele dia. Vale para o agendador e para a Flávia. */
    const REGRAS = ["ultimo_sabado"];
    const lista = [];
    for (const h of corpoPatch.horarios_especiais.slice(0, 200)) {
      const dia = h && h.dia ? String(h.dia) : "";
      const regra = h && h.regra ? String(h.regra) : "";
      if (dia && !/^\d{4}-\d{2}-\d{2}$/.test(dia)) return res.status(400).json({ erro: "Dia inválido." });
      if (!dia && REGRAS.indexOf(regra) < 0) return res.status(400).json({ erro: "Diga a data ou a regra (último sábado do mês)." });
      const primeiro = horaCurta(h.primeiro), ultimo = horaCurta(h.ultimo);
      const qual = dia ? dia.split("-").reverse().join("/") : "Último sábado do mês";
      if (!primeiro || !ultimo) return res.status(400).json({ erro: `${qual}: diga o primeiro e o último agendamento.` });
      if (primeiro > ultimo) return res.status(400).json({ erro: `${qual}: o primeiro agendamento vem antes do último.` });
      lista.push({ ...(dia ? { dia } : { regra }), primeiro, ultimo, motivo: (texto(h.motivo) || "Horário estendido").slice(0, 80) });
    }
    lista.sort((a, b) => String(a.dia || "0").localeCompare(String(b.dia || "0")));
    const r = await fetch(`${base}?id=gt.0`, {
      method: "PATCH", headers: { ...cab, "Content-Type": "application/json", Prefer: "return=representation" },
      body: JSON.stringify({ horarios_especiais: lista, atualizado_em: new Date().toISOString(), atualizado_por: donoDoToken(tok) }),
    });
    if (!r.ok) return res.status(r.status === 401 ? 401 : 502).json({ erro: "O banco recusou a gravação." });
    const d = await r.json().catch(() => []);
    const salvo = Array.isArray(d) ? d[0] : d;
    if (!salvo) return res.status(403).json({ erro: "Só o gerente muda os horários — e os horários da loja precisam ter sido gravados antes." });
    return res.status(200).json({ ok: true, config: configDaLinha(salvo), padrao: false });
  }

  if (req.method === "PATCH" && corpoPatch && Array.isArray(corpoPatch.bloqueios)) {
    /* OS DIAS BLOQUEADOS (0155, 13/11/2026, o Derek: "bloquear a agenda em
     * dia x… porque às vezes tem feriado"). O dia inteiro, ou só um trecho
     * (das/até). Vale para o agendador da equipe e para a Flávia, que leem
     * esta mesma linha. */
    const lista = [];
    for (const b of corpoPatch.bloqueios.slice(0, 200)) {
      const dia = String((b && b.dia) || "");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dia)) return res.status(400).json({ erro: "Dia inválido." });
      const das = horaCurta(b.das), ate = horaCurta(b.ate);
      if ((das && !ate) || (!das && ate)) return res.status(400).json({ erro: `${dia.split("-").reverse().join("/")}: diga das e até, ou deixe os dois vazios para o dia inteiro.` });
      if (das && ate && das >= ate) return res.status(400).json({ erro: `${dia.split("-").reverse().join("/")}: o "das" vem antes do "até".` });
      lista.push({ dia, motivo: (texto(b.motivo) || "Feriado").slice(0, 80), ...(das ? { das, ate } : {}) });
    }
    lista.sort((a, b) => a.dia.localeCompare(b.dia));
    const r = await fetch(`${base}?id=gt.0`, {
      method: "PATCH", headers: { ...cab, "Content-Type": "application/json", Prefer: "return=representation" },
      body: JSON.stringify({ bloqueios: lista, atualizado_em: new Date().toISOString(), atualizado_por: donoDoToken(tok) }),
    });
    if (!r.ok) return res.status(r.status === 401 ? 401 : 502).json({ erro: "O banco recusou a gravação." });
    const d = await r.json().catch(() => []);
    const salvo = Array.isArray(d) ? d[0] : d;
    if (!salvo) return res.status(403).json({ erro: "Só o gerente bloqueia a agenda — e os horários da loja precisam ter sido gravados antes." });
    return res.status(200).json({ ok: true, config: configDaLinha(salvo), padrao: false });
  }

  if (req.method === "PATCH") {
    const c = corpoPatch;
    if (!c) return res.status(400).json({ erro: "Corpo vazio ou fora do formato JSON." });
    const canal = texto(c.aviso_canal) || null;
    const grupo = texto(c.aviso_grupo) || null;
    if (canal && !/^[a-z0-9_-]{2,40}$/.test(canal)) return res.status(400).json({ erro: "Número desconhecido." });
    if (grupo && !/^[\d-]+@g\.us$/.test(grupo)) return res.status(400).json({ erro: "Grupo desconhecido." });
    if (!!canal !== !!grupo) return res.status(400).json({ erro: "Escolha o número e o grupo, ou desligue o aviso." });
    const linha = { aviso_canal: canal, aviso_grupo: grupo, aviso_grupo_nome: grupo ? (texto(c.aviso_grupo_nome) || "").slice(0, 120) || null : null,
      atualizado_em: new Date().toISOString(), atualizado_por: donoDoToken(tok) };
    const r = await fetch(`${base}?id=gt.0`, {
      method: "PATCH",
      headers: { ...cab, "Content-Type": "application/json", Prefer: "return=representation" },
      body: JSON.stringify(linha),
    });
    if (!r.ok) return res.status(r.status === 401 ? 401 : 502).json({ erro: "O banco recusou a gravação." });
    const d = await r.json().catch(() => []);
    const salvo = Array.isArray(d) ? d[0] : d;
    if (!salvo) return res.status(403).json({ erro: "Só o gerente muda o aviso — e os horários da loja precisam ter sido gravados antes." });
    return res.status(200).json({ ok: true, config: configDaLinha(salvo), padrao: false });
  }

  res.setHeader("Allow", "GET, PUT, PATCH");
  return res.status(405).json({ erro: "Use GET, PUT ou PATCH." });
}

/* A FICHA DO COLABORADOR (0079): documento, pagamento, contrato,
 * entrada e saída. Lida e gravada com o token de quem pede — a RLS só
 * abre para financeiro e gerente, então para o resto do mundo a ficha
 * simplesmente não existe (GET devolve nulo, PUT volta 403). */
const CAMPOS_COLAB = ["nome_completo", "cpf", "rg", "telefone", "email", "endereco", "cidade", "uf", "cep",
  "pix", "banco", "agencia", "conta", "funcao", "motivo_desligamento", "observacoes"];
const DATAS_COLAB = ["nascimento", "inicio_em", "desligado_em"];
const TIPOS_CONTRATO = ["pj", "clt", "estagio", "autonomo", "outro"];
async function colaborador(req, res, tok) {
  const base = `${URL_BASE}/rest/v1/colaborador`;
  const cab = { apikey: ANON, Authorization: tok };
  const uuid = (v) => (RX_UUID.test(String(v || "")) ? String(v) : null);

  if (req.method === "GET") {
    const f = uuid(req.query.id) ? `id=eq.${req.query.id}`
      : uuid(req.query.perfil_id) ? `perfil_id=eq.${req.query.perfil_id}`
      : uuid(req.query.negociador_id) ? `negociador_id=eq.${req.query.negociador_id}` : "";
    if (!f) return res.status(400).json({ erro: "Diga de quem é a ficha." });
    const r = await fetch(`${base}?select=*&${f}&limit=1`, { headers: cab });
    if (!r.ok) return res.status(r.status === 401 ? 401 : 502).json({ erro: "Não consegui ler a ficha." });
    const d = await r.json().catch(() => []);
    return res.status(200).json({ colaborador: (Array.isArray(d) ? d[0] : null) || null });
  }

  if (req.method === "PUT") {
    const c = await lerCorpo(req);
    if (!c) return res.status(400).json({ erro: "Corpo vazio ou fora do formato JSON." });
    const linha = { atualizado_em: new Date().toISOString(), atualizado_por: donoDoToken(tok) };
    CAMPOS_COLAB.forEach((k) => { if (c[k] !== undefined) linha[k] = texto(c[k]); });
    DATAS_COLAB.forEach((k) => { if (c[k] !== undefined) linha[k] = /^\d{4}-\d{2}-\d{2}$/.test(String(c[k] || "")) ? c[k] : null; });
    // O combinado (0081): só peças conhecidas, só os campos de cada uma.
    if (c.remuneracao !== undefined) linha.remuneracao = require("../regras/remuneracao.js").limpar(c.remuneracao);
    if (c.tipo_contrato !== undefined) linha.tipo_contrato = TIPOS_CONTRATO.indexOf(String(c.tipo_contrato)) >= 0 ? c.tipo_contrato : null;
    ["perfil_id", "negociador_id", "fin_funcionario_id"].forEach((k) => { if (c[k] !== undefined) linha[k] = uuid(c[k]); });
    if (linha.cpf) linha.cpf = linha.cpf.replace(/\D/g, "").slice(0, 11) || null;
    if (linha.uf) linha.uf = linha.uf.toUpperCase().slice(0, 2);
    if (linha.desligado_em && linha.inicio_em && linha.desligado_em < linha.inicio_em) {
      return res.status(400).json({ erro: "O desligamento está antes do início." });
    }
    const id = uuid(c.id);
    const r = await fetch(id ? `${base}?id=eq.${id}` : base, {
      method: id ? "PATCH" : "POST",
      headers: { ...cab, "Content-Type": "application/json", Prefer: "return=representation" },
      body: JSON.stringify(linha),
    });
    const t = await r.text();
    if (!r.ok) {
      const dup = /23505/.test(t);
      return res.status(dup ? 409 : r.status === 401 ? 401 : 502).json({ erro: dup ? "Essa pessoa já tem ficha." : "O banco recusou a ficha." });
    }
    let d = null; try { d = JSON.parse(t); } catch (e) {}
    const salvo = Array.isArray(d) ? d[0] : d;
    if (!salvo) return res.status(403).json({ erro: "Só o financeiro e o gerente mexem na ficha do colaborador." });
    return res.status(200).json({ colaborador: salvo });
  }

  res.setHeader("Allow", "GET, PUT");
  return res.status(405).json({ erro: "Use GET ou PUT." });
}

module.exports = async function handler(req, res) {
  if (!URL_BASE || !ANON) {
    return res.status(500).json({ erro: "SUPABASE_URL ou SUPABASE_ANON_KEY não configurados." });
  }

  // ?recurso=config — o que o navegador precisa para falar com o
  // Supabase Auth, ANTES de ter login. Só sai o que é público por
  // natureza: a URL e a chave anônima (feita para viver no navegador;
  // sozinha não abre nada, quem decide é a RLS). Morava em
  // api/config.js; fundiu aqui para liberar a 12ª função da Vercel
  // para api/financeiro.js. A SUPABASE_SERVICE_KEY nunca entra aqui.
  if (String(req.query.recurso || "") === "config") {
    res.setHeader("Cache-Control", "public, max-age=0, s-maxage=300");
    return res.status(200).json({ url: URL_BASE, anon: ANON });
  }

  // O "Trabalhe conosco" (0174): a pessoa interessada não tem login. Antes da checagem de sessão, como o DUT.
  if (String(req.query.recurso || "") === "rh-publico") {
    try { return await require("../rh/servidor.js").rhPublico(req, res); }
    catch (e) { return res.status(e.status || 502).json({ erro: e.status ? e.message : "Não consegui registrar agora." }); }
  }

  const tok = tokenDe(req);
  if (!tok) return res.status(401).json({ erro: "Sessão expirada. Entre de novo." });

  // O RH (0174, decisão 80): vagas, candidatos, DISC e retenção.
  if (String(req.query.recurso || "") === "rh") {
    try { return await require("../rh/servidor.js").rh(req, res, tok); }
    catch (e) { return res.status(e.status || 502).json({ erro: e.status ? e.message : "Falhou." }); }
  }

  if (String(req.query.recurso || "") === "senha") {
    try { return await senha(req, res, tok); }
    catch (e) { return res.status(500).json({ erro: "Falha ao gerar a senha." }); }
  }

  // O erro de tela que a `RedeDeErro` pegou (0083). Grava como quem viu;
  // falhar aqui não importa a ninguém — a tela já está mostrando o erro.
  if (String(req.query.recurso || "") === "erro" && req.method === "POST") {
    const c = (await lerCorpo(req)) || {};
    const corta = (v, n) => String(v == null ? "" : v).slice(0, n);
    try {
      await fetch(`${URL_BASE}/rest/v1/erro_tela`, {
        method: "POST", headers: { apikey: ANON, Authorization: tok, "Content-Type": "application/json" },
        body: JSON.stringify({ onde: corta(c.onde, 200), mensagem: corta(c.mensagem, 1000), pilha: corta(c.pilha, 4000),
                               navegador: corta(req.headers["user-agent"], 300) }),
      });
    } catch (e) {}
    return res.status(204).end();
  }

  if (String(req.query.recurso || "") === "pessoa") {
    try { return await novaPessoa(req, res, tok); }
    catch (e) { return res.status(502).json({ erro: "Não consegui criar o login." }); }
  }

  if (String(req.query.recurso || "") === "acessos") {
    try { return await acessos(req, res, tok); }
    catch (e) { return res.status(502).json({ erro: "Não consegui falar com o banco." }); }
  }

  if (String(req.query.recurso || "") === "meta-loja") {
    try { return await metaLoja(req, res, tok); }
    catch (e) { return res.status(502).json({ erro: "Não consegui falar com o banco." }); }
  }

  if (String(req.query.recurso || "") === "empresa") {
    try { return await empresa(req, res, tok); }
    catch (e) { return res.status(502).json({ erro: "Falhou o cadastro da empresa." }); }
  }
  if (String(req.query.recurso || "") === "config-loja") {
    try { return await configLoja(req, res, tok); }
    catch (e) { return res.status(502).json({ erro: "Não consegui falar com o banco." }); }
  }

  if (String(req.query.recurso || "") === "tela-sala") {
    try { return await telaDaSala(req, res, tok); }
    catch (e) { return res.status(502).json({ erro: "Não consegui falar com o banco." }); }
  }

  if (String(req.query.recurso || "") === "desempenho") {
    try { return await desempenho(req, res, tok); }
    catch (e) { return res.status(502).json({ erro: "Não consegui falar com o banco." }); }
  }

  /* O NOME NO SISTEMA (0142, 09/11/2026, o Derek: "tudo deve seguir apenas
   * um nome: o nome do cadastro na pessoa da equipe"). Troca o login, a meta
   * e o histórico em texto de uma vez, pela função do banco — que confere se
   * quem pede é gerente ou financeiro e não reescreve nome de outra pessoa. */
  if (String(req.query.recurso || "") === "renomear" && req.method === "POST") {
    const c = (await lerCorpo(req)) || {};
    if (!RX_UUID.test(String(c.colaborador_id || ""))) return res.status(400).json({ erro: "Salve a ficha antes." });
    const r = await fetch(`${URL_BASE}/rest/v1/rpc/renomear_pessoa`, {
      method: "POST", headers: { apikey: ANON, Authorization: tok, "Content-Type": "application/json" },
      body: JSON.stringify({ p_colaborador: c.colaborador_id, p_nome: String(c.nome || "") }),
    });
    const t = await r.text();
    if (!r.ok) {
      let m = ""; try { m = JSON.parse(t).message || ""; } catch (e) {}
      return res.status(r.status === 401 ? 401 : 409).json({ erro: m || "Não consegui trocar o nome." });
    }
    let d = null; try { d = JSON.parse(t); } catch (e) {}
    return res.status(200).json({ ok: true, ...(d || {}) });
  }

  if (String(req.query.recurso || "") === "colaborador") {
    try { return await colaborador(req, res, tok); }
    catch (e) { return res.status(502).json({ erro: "Não consegui falar com o banco." }); }
  }

  if (String(req.query.recurso || "") === "negociadores") {
    try { return await negociadores(req, res, tok); }
    catch (e) { return res.status(502).json({ erro: "Não consegui falar com o banco." }); }
  }

  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ erro: "Use GET." });
  }

  let r, corpo;
  try {
    // `senha_provisoria` vem junto: é o App que decide, na abertura, se
    // a tela da senha vem antes de tudo.
    r = await fetch(`${URL_BASE}/rest/v1/perfil?select=id,nome,papel,ativo,administrativo,financeiro,rh,senha_provisoria,franquia_id&order=nome.asc`, {
      headers: { apikey: ANON, Authorization: tok },
    });
    corpo = await r.text();
  } catch (e) {
    return res.status(502).json({ erro: "Não consegui falar com o banco." });
  }

  if (!r.ok) return res.status(r.status === 401 ? 401 : 502).json({ erro: "Não consegui ler o perfil." });

  let linhas = [];
  try { linhas = JSON.parse(corpo) || []; } catch (e) {}

  // Sem perfil ativo a RLS não devolve nada — inclusive o próprio.
  // Nesse caso a conta existe mas ainda não foi liberada.
  if (!linhas.length) {
    return res.status(200).json({ eu: null, equipe: [], liberado: false });
  }

  const meuId = donoDoToken(tok);
  const eu = linhas.filter((l) => l.id === meuId)[0] || (linhas.length === 1 ? linhas[0] : null);

  // A loja (slug da franquia) vai junto: os links públicos que a tela monta (DUT, Trabalhe conosco) levam `?f=` (0173).
  let loja = "";
  try {
    if (eu && eu.franquia_id) {
      const rf = await fetch(`${URL_BASE}/rest/v1/franquia?select=slug&id=eq.${eu.franquia_id}`, { headers: { apikey: ANON, Authorization: tok } });
      const lf = await rf.json().catch(() => []);
      loja = (Array.isArray(lf) && lf[0] && lf[0].slug) || "";
    }
  } catch (e) {}

  // O gerente recebe a lista inteira; os outros, só a própria linha.
  return res.status(200).json({ eu, equipe: linhas, liberado: true, loja });
};
