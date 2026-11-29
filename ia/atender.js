/* A FLÁVIA ATENDENDO DE VERDADE (22/10/2026, decisão 64).
 *
 * O cron do Worker do ERP chama `atenderFila(env)` a cada minuto. Para
 * cada conversa que espera resposta num número com a Flávia ligada:
 *
 *   1. reserva a mensagem do cliente (duas voltas não respondem a mesma);
 *   2. redige com a MESMA instrução do treino (ia/flavia.js) — o que o
 *      gerente corrigiu lá vale aqui no rascunho seguinte;
 *   3. manda pela ponte, uma mensagem de cada vez, com "digitando…" antes,
 *      no ritmo de uma pessoa (decisão 52: número que dispara em rajada
 *      é número que o WhatsApp bane);
 *   4. grava o que mandou: primeiro os ids na `ia_resposta`, DEPOIS a
 *      mensagem na conversa — na ordem inversa, a volta seguinte veria
 *      uma mensagem da loja que não está entre as da Flávia, acharia que
 *      uma pessoa assumiu e calaria a conversa por 12 horas;
 *   5. se ela confirmou um horário, o lead vai para AGENDADO pela mesma
 *      função que a conversa já usa (`wa_lead_avanca`, 0059).
 *
 * Sem usuário e sem a chave de serviço: tudo passa pelas funções
 * estreitas da 0075, com o `IA_SEGREDO`.
 *
 * **Ela lê a mídia antes de responder (0077, 23/10/2026).** O Derek viu
 * no treino: *"como assim não consegue abrir áudio? precisa conseguir
 * ouvir áudio"*. A foto, o documento e o áudio do cliente que ainda não
 * foram lidos são lidos aqui, pela mesma `ia/midia.js` do treino; o
 * arquivo vem pelo `api/foto.js` (a chave de serviço continua só lá),
 * autorizado pelo IA_SEGREDO, e a leitura fica gravada na mensagem. */
const FLAVIA = require("./flavia.js");
const MIDIA = require("./midia.js");

const ESPERA_ENTRE = (txt) => Math.min(6000, 1500 + 35 * String(txt || "").length);
const DO_CANAL = { "prospeccao-ativa": "prospeccao", tv: "tv", loja: "fluxo_loja" };

/* PAUSA QUANDO A IA OU A PONTE ESTÃO FORA (08/11/2026). Em 29/10 a chave da
 * Anthropic ficou inválida e o cron tentou ~4.000 vezes em cinco dias, uma
 * por conversa por minuto, sem aviso. Agora o primeiro 401/403/5xx pausa a
 * fila por alguns minutos (a reserva volta e a mensagem espera) — e a
 * falha continua gravada em `ia_falha`, que a tela de Números lê. Vale por
 * instância do Worker; se ela reiniciar, a pausa recomeça de zero. */
let pausaAte = 0;

async function atenderFila(env) {
  const URL_BASE = env.SUPABASE_URL, ANON = env.SUPABASE_ANON_KEY, SEG = env.IA_SEGREDO;
  const CHAVE = env.ANTHROPIC_API_KEY;
  if (!URL_BASE || !ANON || !SEG || !CHAVE || !env.PONTE || !env.PONTE_SEGREDO) return { pulado: "falta configuração" };
  const MODELO = env.IA_MODELO_FLAVIA || env.IA_MODELO || "claude-haiku-4-5-20251001";

  const rpc = async (nome, corpo) => {
    const r = await fetch(`${URL_BASE}/rest/v1/rpc/${nome}`, {
      method: "POST", signal: AbortSignal.timeout(20000),
      headers: { apikey: ANON, Authorization: `Bearer ${ANON}`, "Content-Type": "application/json" },
      body: JSON.stringify(/^wa_/.test(nome) ? { ...corpo, p_segredo: SEG } : corpo),
    });
    const t = await r.text();
    if (!r.ok) throw new Error(`${nome}: ${t.slice(0, 200)}`);
    try { return t ? JSON.parse(t) : null; } catch (e) { return null; }
  };
  const ponte = async (caminho, canal, corpo) => {
    const r = await env.PONTE.fetch(`https://ponte${caminho}?canal=${encodeURIComponent(canal)}`, {
      method: "POST", signal: AbortSignal.timeout(40000), headers: { "x-ponte-segredo": env.PONTE_SEGREDO, "Content-Type": "application/json" },
      body: JSON.stringify(corpo),
    });
    return r.json().catch(() => ({ ok: false, erro: `a ponte respondeu ${r.status}` }));
  };

  if (Date.now() < pausaAte) return { pulado: "pausada depois de falha" };
  const fila = (await rpc("ia_fila", { p_segredo: SEG })) || [];
  const feitos = [];
  for (const item of fila) {
    const id = await rpc("ia_reservar", { p_segredo: SEG, p_conversa: item.conversa_id, p_mensagem: item.mensagem_id });
    if (!id) continue;
    const fim = (estado, extra) => rpc("ia_concluir", {
      p_segredo: SEG, p_id: id, p_estado: estado, p_mensagens: extra.mensagens || null, p_agendar: extra.agendar || "",
      p_encerrar: !!extra.encerrar, p_wa_ids: extra.wa_ids || [], p_erro: extra.erro || null,
      p_modelo: MODELO, p_uso: extra.uso || null,
    });
    try {
      const ctx = await rpc("ia_contexto", { p_segredo: SEG, p_conversa: item.conversa_id });
      const msgs = (ctx && ctx.msgs) || [];
      // O áudio, a foto e o documento que o cliente mandou: lidos antes
      // de redigir, para ela responder ao que ele disse no áudio em vez
      // de pedir que escreva. Falha aqui não segura a resposta.
      try {
        const falta = MIDIA.faltaLer(msgs);
        if (falta.length) {
          const arquivos = await require("../api/foto.js").midiaParaIAServidor(SEG, falta.map((m) => m.id));
          const porId = Object.fromEntries(arquivos.map((a) => [a.id, a]));
          for (const m of falta) {
            const lido = await MIDIA.lerArquivo(m, porId[m.id] || { erro: "sem arquivo guardado" }, { ai: env.AI, chave: CHAVE, modelo: MODELO });
            m.leitura = lido.leitura;
            if (lido.definitiva) {
              try { await rpc("ia_gravar_leitura", { p_segredo: SEG, p_mensagem: m.id, p_leitura: lido.leitura, p_modelo: lido.modelo }); } catch (e) {}
            }
          }
        }
      } catch (e) { console.error("flavia: leitura de mídia", String((e && e.message) || e).slice(0, 200)); }
      // A conversa é relida aqui, não a da fila: mensagem que o cliente
      // mandou nesse meio-tempo entra na resposta.
      const agora = FLAVIA.paredeDe(new Date().toISOString());
      const linha = (ctx && ctx.config) || {};
      const cfg = { ...FLAVIA.CONFIG_PADRAO };
      Object.keys(cfg).forEach((k) => { if (linha[k] !== undefined && linha[k] !== null) cfg[k] = typeof linha[k] === "string" ? linha[k].slice(0, 5) : linha[k]; });
      if (linha.ia_nome) cfg.ia_nome = linha.ia_nome;
      if (Array.isArray(linha.bloqueios)) cfg.bloqueios = linha.bloqueios; if (Array.isArray(linha.horarios_especiais)) cfg.horarios_especiais = linha.horarios_especiais;
      const livres = FLAVIA.horariosLivres(cfg, agora, (ctx && ctx.ocupados) || []);
      // O número do administrativo, para o assunto que não é vender carro (0182).
      let adm = null;
      try { adm = await rpc("ia_adm_da_conversa", { p_segredo: SEG, p_conversa: item.conversa_id }); } catch (e) {}
      if (adm && adm.telefone) cfg.adm_fone = FLAVIA.foneLegivel(adm.telefone);
      // Conversa que a Flávia abriu procurando quem não veio (0084): ela
      // precisa saber o que está retomando.
      let retomada = null;
      try { retomada = await rpc("ia_retomada_da_conversa", { p_segredo: SEG, p_conversa: item.conversa_id }); } catch (e) {}
      const sistema = FLAVIA.instrucao(cfg, agora, livres, (ctx && ctx.exemplos) || [], retomada);

      // A IA FORA DO AR NÃO QUEIMA A MENSAGEM (0086, 28/10/2026). Crédito
      // esgotado, chave recusada, limite e pane devolvem a reserva: a
      // mensagem volta na volta seguinte, e a retomada para de abrir
      // conversa enquanto isso. 400 que não é crédito é pedido nosso
      // errado — tentar de novo a cada minuto não conserta.
      const liberar = (erro) => rpc("ia_liberar", { p_segredo: SEG, p_id: id, p_erro: erro });
      const passa = (status, corpo) => status === 401 || status === 403 || status === 429 || status >= 500
        || (status === 400 && /credit balance/i.test(corpo));
      let r;
      try {
        r = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST", signal: AbortSignal.timeout(45000),
        headers: { "x-api-key": CHAVE, "anthropic-version": "2023-06-01", "Content-Type": "application/json" },
        body: JSON.stringify({ model: MODELO, max_tokens: 1200, system: sistema,
          messages: [{ role: "user", content: FLAVIA.conversaEmTexto(msgs, null, (ctx && ctx.outras) || []) }] }),
        });
      } catch (e) { await liberar(`IA sem resposta: ${String((e && e.message) || e).slice(0, 200)}`); pausaAte = Date.now() + 2 * 60000; break; }
      const corpo = await r.text();
      if (!r.ok) {
        const erro = `IA ${r.status}: ${corpo.slice(0, 200)}`;
        if (passa(r.status, corpo)) {
          await liberar(erro);
          // Chave recusada ou sem crédito não se conserta sozinha: 10 min. Limite e pane: 2 min.
          pausaAte = Date.now() + (r.status === 401 || r.status === 403 || r.status === 400 ? 10 : 2) * 60000;
          break;
        }
        await fim("falhou", { erro });
        continue;
      }
      let saida = "", uso = null;
      try { const d = JSON.parse(corpo); saida = ((d.content || []).find((x) => x.type === "text") || {}).text || ""; uso = d.usage || null; } catch (e) {}
      const p = FLAVIA.lerSaida(saida, livres, agora);
      // Texto fora do formato não sai para o cliente: no treino ele é
      // mostrado marcado, aqui não há ninguém para julgar antes.
      if (!p || p.formato_livre) { await fim("falhou", { erro: "resposta fora do formato", uso }); continue; }

      const canal = item.canal, para = item.telefone;
      const enviados = [], wa_ids = [];
      let erro = "";
      for (const texto of p.mensagens) {
        const e = await ponte("/enviar", canal, { para, conteudo: { type: "text", text: { body: texto }, digitando: ESPERA_ENTRE(texto) } });
        if (!e || !e.ok) { erro = (e && e.erro) || "a ponte não mandou"; break; }
        enviados.push(texto); if (e.id) wa_ids.push(e.id);
      }
      // Ponte caída ou número desconectado não queima a mensagem do cliente:
      // a reserva volta e a conversa é atendida quando o número voltar.
      if (!enviados.length && /ponte|desconect|conex|503|QR/i.test(erro) && !/n[aã]o tem WhatsApp/i.test(erro)) {
        await liberar(`ponte: ${erro}`.slice(0, 200));
        pausaAte = Date.now() + 2 * 60000;
        break;
      }
      await fim(enviados.length ? "enviada" : "falhou", { mensagens: enviados, agendar: p.agendar, encerrar: p.encerrar, wa_ids, erro, uso });

      // Na conversa, como mensagem da loja. A ponte não devolve o eco do
      // que ela mesma mandou, então é aqui que a mensagem entra.
      let ultimaGravada = null;
      for (let i = 0; i < enviados.length; i++) {
        try {
          ultimaGravada = await rpc("wa_receber", {
            p_canal: canal, p_telefone: para, p_nome: "", p_wa_id: wa_ids[i] || `ia-${id}-${i}`, p_eco: true,
            p_tipo: "texto", p_texto: enviados[i], p_anexo: null, p_quando: new Date(Date.now() + i).toISOString(), p_anuncio: null,
          }) || ultimaGravada;
        } catch (e) {}
      }
      if (ultimaGravada && p.agendar) {
        try {
          await rpc("wa_lead_avanca", { p_mensagem: ultimaGravada, p_evento: "agendou", p_quando: `${p.agendar}:00`,
            p_origem: ctx && ctx.conversa && ctx.conversa.anuncio ? "facebook" : (DO_CANAL[canal] || "outro") });
        } catch (e) {}
      }
      // O CLIENTE CANCELOU (0185, 29/11/2026, o Derek): uns 12 dos 30 "não veio" da semana de 23/11 tinham cancelado
      // na conversa e ficaram na agenda. O lead perde o horário; lembrete e retomada param pelo status. Cancelar e
      // encerrar juntos é desistência.
      const desmarcar = p.desmarcar || (p.encerrar && !p.agendar ? "desistiu" : "");
      if (enviados.length && desmarcar) {
        try {
          const ult = msgs.filter((m) => m && !m.eco && m.texto).slice(-1)[0];
          await rpc("ia_lead_desmarcar", { p_segredo: SEG, p_conversa: item.conversa_id, p_tipo: desmarcar,
            p_motivo: String((ult && ult.texto) || "").slice(0, 300) });
        } catch (e) { console.error("flavia: desmarcar", String((e && e.message) || e).slice(0, 200)); }
      }
      // ASSUNTO DO ADMINISTRATIVO (0182, 26/11/2026, o Derek): o cliente que já fechou e fala de pagamento, multa,
      // documento… A Flávia passou o número do adm ao cliente; aqui o adm é avisado do caso, pelo mesmo número em que
      // o cliente escreveu, uma vez por conversa a cada 24 h. Falha aqui não desfaz a resposta ao cliente.
      if (enviados.length && p.administrativo && adm && adm.telefone && !adm.avisado_em) {
        try { await avisarAdm(env, rpc, { canal, conversa_id: item.conversa_id, cliente: para, nome: ctx && ctx.conversa && ctx.conversa.nome,
          motivo: p.administrativo, ultima: msgs.filter((m) => m && !m.eco && m.texto).slice(-1)[0], adm }); }
        catch (e) { console.error("flavia: aviso ao adm", String((e && e.message) || e).slice(0, 200)); }
      }
      feitos.push({ conversa: item.conversa_id, enviadas: enviados.length, erro: erro || undefined });
    } catch (e) {
      try { await fim("falhou", { erro: String((e && e.message) || e) }); } catch (x) {}
    }
  }
  return { fila: fila.length, feitos };
}

/* O aviso ao WhatsApp do administrativo (0182). Sai do número em que o cliente escreveu para o número do adm — que é
 * um número da loja ligado à ponte, então a mensagem também aparece na caixa do WhatsApp do adm, no ERP. */
async function avisarAdm(env, rpc, c) {
  const SEG = env.IA_SEGREDO;
  const ult = c.ultima && c.ultima.texto ? String(c.ultima.texto).replace(/\s+/g, " ").slice(0, 300) : "";
  const nome = FLAVIA.nomeParaChamar(c.nome);
  const aviso = [
    "🔔 Caso para o administrativo",
    `Cliente: ${nome || "sem nome"} — ${FLAVIA.foneLegivel(c.cliente)}`,
    `Assunto: ${c.motivo}`,
    ult ? `Última mensagem dele: "${ult}"` : "",
    `Ele escreveu no WhatsApp ${c.canal}. A Flávia passou o número do adm para ele chamar aqui.`,
    `Chamar: https://wa.me/${String(c.cliente || "").replace(/\D/g, "")}`,
  ].filter(Boolean).join("\n");
  let para = String(c.adm.telefone || "").replace(/\D/g, "");
  if (para.length <= 11) para = `55${para}`;
  const r = await env.PONTE.fetch(`https://ponte/enviar?canal=${encodeURIComponent(c.canal)}`, {
    method: "POST", signal: AbortSignal.timeout(40000), headers: { "x-ponte-segredo": env.PONTE_SEGREDO, "Content-Type": "application/json" },
    body: JSON.stringify({ para, conteudo: { type: "text", text: { body: aviso } } }),
  });
  const e = await r.json().catch(() => ({ ok: false, erro: `a ponte respondeu ${r.status}` }));
  await rpc("ia_encaminhamento_gravar", { p_segredo: SEG, p_conversa: c.conversa_id, p_motivo: c.motivo, p_canal: c.adm.canal,
    p_telefone: para, p_aviso: aviso, p_estado: e && e.ok ? "enviada" : "falhou", p_erro: e && e.ok ? null : (e && e.erro) || "a ponte não mandou" });
}

/* A RETOMADA DE QUEM NÃO VEIO (0084, 28/10/2026). Uma mensagem por volta
 * do cron, no máximo — quem decide se é hora (dia, horário, intervalo,
 * teto do dia) é `ia_retomada_proximo`, no banco. Manda a abertura do
 * Derek em duas mensagens com "digitando…", grava os ids ANTES de pôr a
 * mensagem na conversa (mesma ordem do atenderFila: senão a volta
 * seguinte acharia que uma pessoa assumiu) e deixa o resto com a fila
 * normal, que responde quando o cliente responder. */
async function retomar(env) {
  const URL_BASE = env.SUPABASE_URL, ANON = env.SUPABASE_ANON_KEY, SEG = env.IA_SEGREDO;
  if (!URL_BASE || !ANON || !SEG || !env.PONTE || !env.PONTE_SEGREDO) return { pulado: "falta configuração" };
  const rpc = async (nome, corpo) => {
    const r = await fetch(`${URL_BASE}/rest/v1/rpc/${nome}`, {
      method: "POST", signal: AbortSignal.timeout(20000),
      headers: { apikey: ANON, Authorization: `Bearer ${ANON}`, "Content-Type": "application/json" },
      body: JSON.stringify(/^wa_/.test(nome) ? { ...corpo, p_segredo: SEG } : corpo),
    });
    const t = await r.text();
    if (!r.ok) throw new Error(`${nome}: ${t.slice(0, 200)}`);
    try { return t ? JSON.parse(t) : null; } catch (e) { return null; }
  };
  const lead = await rpc("ia_retomada_proximo", { p_segredo: SEG });
  if (!lead || !lead.lead_id) return { nada: true };
  const cfg = await fetch(`${URL_BASE}/rest/v1/rpc/ia_contexto`, { method: "POST", signal: AbortSignal.timeout(20000),
    headers: { apikey: ANON, Authorization: `Bearer ${ANON}`, "Content-Type": "application/json" },
    body: JSON.stringify({ p_segredo: SEG, p_conversa: "00000000-0000-0000-0000-000000000000" }) })
    .then((r) => r.json()).then((d) => (d && d.config) || {}).catch(() => ({}));
  const agora = FLAVIA.paredeDe(new Date().toISOString());
  const textos = FLAVIA.aberturaRetomada(lead, agora, cfg.ia_nome);
  const canal = lead.canal;
  // NÚMERO DESCONECTADO NÃO QUEIMA LEAD (29/10/2026). A Prospecção Ativa
  // caiu às 10h24 no meio da retomada, e as voltas seguintes gravaram
  // quatro leads como "falhou" — e cada lead só é procurado uma vez.
  // Pergunta antes; e se o envio voltar "desconectado", não grava.
  const est = await env.PONTE.fetch(`https://ponte/estado?canal=${encodeURIComponent(canal)}`,
    { headers: { "x-ponte-segredo": env.PONTE_SEGREDO }, signal: AbortSignal.timeout(20000) })
    .then((r) => r.json()).catch(() => null);
  if (!est || est.estado !== "conectado") return { pulado: `${canal} não está conectado (${(est && est.estado) || "sem resposta"})` };
  let para = String(lead.telefone || "").replace(/\D/g, "");
  if (para.length <= 11) para = `55${para}`;
  const enviados = [], wa_ids = [];
  let erro = "";
  for (const texto of textos) {
    const r = await env.PONTE.fetch(`https://ponte/enviar?canal=${encodeURIComponent(canal)}`, {
      method: "POST", signal: AbortSignal.timeout(40000), headers: { "x-ponte-segredo": env.PONTE_SEGREDO, "Content-Type": "application/json" },
      body: JSON.stringify({ para, conteudo: { type: "text", text: { body: texto }, digitando: ESPERA_ENTRE(texto) } }),
    });
    const e = await r.json().catch(() => ({ ok: false, erro: `a ponte respondeu ${r.status}` }));
    if (!e || !e.ok) { erro = (e && e.erro) || "a ponte não mandou"; break; }
    enviados.push(texto); wa_ids.push(e.id || `ret-${lead.lead_id}-${enviados.length}`);
  }
  // Falha do NOSSO lado (número caiu, ponte fora) não é do lead: não grava,
  // e ele volta na próxima volta com o número de pé.
  if (!enviados.length && /desconectado|QR|ponte/i.test(erro)) return { pulado: erro };
  // Grava quando a falha é do lead: a trava é "cada lead uma vez", e um
  // número que não existe no WhatsApp não pode ser tentado a cada volta.
  await rpc("ia_retomada_gravar", { p_segredo: SEG, p_lead: lead.lead_id, p_canal: canal, p_telefone: para,
    p_mensagens: enviados, p_wa_ids: wa_ids, p_estado: enviados.length ? "enviada" : "falhou", p_erro: erro || null, p_horario: lead.horario || null });
  for (let i = 0; i < enviados.length; i++) {
    try {
      await rpc("wa_receber", { p_canal: canal, p_telefone: para, p_nome: "", p_wa_id: wa_ids[i], p_eco: true,
        p_tipo: "texto", p_texto: enviados[i], p_anexo: null, p_quando: new Date(Date.now() + i).toISOString(), p_anuncio: null });
    } catch (e) {}
  }
  return { lead: lead.lead_id, enviadas: enviados.length, erro: erro || undefined };
}

/* OS LEMBRETES DO AGENDADO (0177, 25/11/2026). Um por volta do cron, no máximo; o banco decide qual e se é hora
 * (`ia_lembrete_proximo`): véspera e dia, pelo número em que o cliente já conversa. Mesma ordem da retomada: os ids
 * ficam gravados ANTES de a mensagem entrar na conversa — senão a Flávia acharia que uma pessoa assumiu e não
 * responderia o "confirmo". */
async function lembrar(env) {
  const URL_BASE = env.SUPABASE_URL, ANON = env.SUPABASE_ANON_KEY, SEG = env.IA_SEGREDO;
  if (!URL_BASE || !ANON || !SEG || !env.PONTE || !env.PONTE_SEGREDO) return { pulado: "falta configuração" };
  const rpc = async (nome, corpo) => {
    const r = await fetch(`${URL_BASE}/rest/v1/rpc/${nome}`, {
      method: "POST", signal: AbortSignal.timeout(20000),
      headers: { apikey: ANON, Authorization: `Bearer ${ANON}`, "Content-Type": "application/json" },
      body: JSON.stringify(/^wa_/.test(nome) ? { ...corpo, p_segredo: SEG } : corpo),
    });
    const t = await r.text();
    if (!r.ok) throw new Error(`${nome}: ${t.slice(0, 200)}`);
    try { return t ? JSON.parse(t) : null; } catch (e) { return null; }
  };
  const lead = await rpc("ia_lembrete_proximo", { p_segredo: SEG });
  if (!lead || !lead.lead_id) return { nada: true };
  const canal = lead.canal;
  const est = await env.PONTE.fetch(`https://ponte/estado?canal=${encodeURIComponent(canal)}`,
    { headers: { "x-ponte-segredo": env.PONTE_SEGREDO }, signal: AbortSignal.timeout(20000) })
    .then((r) => r.json()).catch(() => null);
  // Número caído não pode segurar a fila (o mesmo lead seria o primeiro em toda volta): fica registrado como falha.
  if (!est || est.estado !== "conectado") {
    await rpc("ia_lembrete_gravar", { p_segredo: SEG, p_lead: lead.lead_id, p_tipo: lead.tipo, p_horario: lead.horario, p_canal: canal,
      p_telefone: String(lead.telefone || ""), p_mensagens: [], p_wa_ids: [], p_estado: "falhou", p_erro: `${canal} não está conectado` }).catch(() => {});
    return { pulado: `${canal} não está conectado` };
  }
  const cfg = await rpc("ia_contexto", { p_segredo: SEG, p_conversa: "00000000-0000-0000-0000-000000000000" })
    .then((d) => (d && d.config) || {}).catch(() => ({}));
  const agora = FLAVIA.paredeDe(new Date().toISOString());
  const textos = FLAVIA.textoLembrete(lead, agora, cfg.ia_nome);
  const para = String(lead.telefone || "").replace(/\D/g, "");
  const enviados = [], wa_ids = [];
  let erro = "";
  for (const texto of textos) {
    const r = await env.PONTE.fetch(`https://ponte/enviar?canal=${encodeURIComponent(canal)}`, {
      method: "POST", signal: AbortSignal.timeout(40000), headers: { "x-ponte-segredo": env.PONTE_SEGREDO, "Content-Type": "application/json" },
      body: JSON.stringify({ para, conteudo: { type: "text", text: { body: texto }, digitando: ESPERA_ENTRE(texto) } }),
    });
    const e = await r.json().catch(() => ({ ok: false, erro: `a ponte respondeu ${r.status}` }));
    if (!e || !e.ok) { erro = (e && e.erro) || "a ponte não mandou"; break; }
    enviados.push(texto); wa_ids.push(e.id || `lem-${lead.lead_id}-${lead.tipo}-${enviados.length}`);
  }
  // Falha do nosso lado (número caiu, ponte fora) não grava: tenta de novo na volta seguinte.
  if (!enviados.length && /desconectado|QR|ponte/i.test(erro)) return { pulado: erro };
  await rpc("ia_lembrete_gravar", { p_segredo: SEG, p_lead: lead.lead_id, p_tipo: lead.tipo, p_horario: lead.horario, p_canal: canal,
    p_telefone: para, p_mensagens: enviados, p_wa_ids: wa_ids, p_estado: enviados.length ? "enviada" : "falhou", p_erro: erro || null });
  for (let i = 0; i < enviados.length; i++) {
    try {
      await rpc("wa_receber", { p_canal: canal, p_telefone: para, p_nome: "", p_wa_id: wa_ids[i], p_eco: true,
        p_tipo: "texto", p_texto: enviados[i], p_anexo: null, p_quando: new Date(Date.now() + i).toISOString(), p_anuncio: null });
    } catch (e) {}
  }
  return { lead: lead.lead_id, tipo: lead.tipo, enviadas: enviados.length, erro: erro || undefined };
}

/* O FOLLOW-UP DE QUEM PAROU DE RESPONDER (0180, 26/11/2026). O Derek: "quando o cliente para de responder, como a IA
 * continua insistindo na conversa". Um por volta do cron, no máximo; o banco decide qual conversa e se é hora
 * (`ia_followup_proximo`, 0181: 20 min, 2 h e 5 h depois de a loja falar, dali de 22 em 22 h, até 5, das 8h30 às 18h30).
 * O texto quem escreve é a Flávia, lendo a conversa — a mesma instrução do atendimento, com a seção da insistência.
 * Mesma ordem dos outros: os ids gravados ANTES de a mensagem entrar na conversa, senão a fila acharia que uma pessoa
 * assumiu e não responderia quando o cliente voltasse. */
async function insistir(env) {
  const URL_BASE = env.SUPABASE_URL, ANON = env.SUPABASE_ANON_KEY, SEG = env.IA_SEGREDO, CHAVE = env.ANTHROPIC_API_KEY;
  if (!URL_BASE || !ANON || !SEG || !CHAVE || !env.PONTE || !env.PONTE_SEGREDO) return { pulado: "falta configuração" };
  if (Date.now() < pausaAte) return { pulado: "pausada depois de falha" };
  const MODELO = env.IA_MODELO_FLAVIA || env.IA_MODELO || "claude-haiku-4-5-20251001";
  const rpc = async (nome, corpo) => {
    const r = await fetch(`${URL_BASE}/rest/v1/rpc/${nome}`, {
      method: "POST", signal: AbortSignal.timeout(20000),
      headers: { apikey: ANON, Authorization: `Bearer ${ANON}`, "Content-Type": "application/json" },
      body: JSON.stringify(/^wa_/.test(nome) ? { ...corpo, p_segredo: SEG } : corpo),
    });
    const t = await r.text();
    if (!r.ok) throw new Error(`${nome}: ${t.slice(0, 200)}`);
    try { return t ? JSON.parse(t) : null; } catch (e) { return null; }
  };
  const alvo = await rpc("ia_followup_proximo", { p_segredo: SEG });
  if (!alvo || !alvo.conversa_id) return { nada: true };
  const canal = alvo.canal;
  const gravar = (estado, extra) => rpc("ia_followup_gravar", { p_segredo: SEG, p_conversa: alvo.conversa_id, p_n: alvo.n, p_canal: canal,
    p_telefone: String(alvo.telefone || ""), p_mensagens: extra.mensagens || [], p_wa_ids: extra.wa_ids || [], p_estado: estado, p_erro: extra.erro || null });
  const est = await env.PONTE.fetch(`https://ponte/estado?canal=${encodeURIComponent(canal)}`,
    { headers: { "x-ponte-segredo": env.PONTE_SEGREDO }, signal: AbortSignal.timeout(20000) })
    .then((r) => r.json()).catch(() => null);
  if (!est || est.estado !== "conectado") return { pulado: `${canal} não está conectado` };

  const ctx = await rpc("ia_contexto", { p_segredo: SEG, p_conversa: alvo.conversa_id });
  const msgs = (ctx && ctx.msgs) || [];
  // O cliente pode ter respondido entre a escolha e agora: aí é a fila normal que responde.
  const ult = msgs.filter((m) => m && m.tipo !== "reacao").slice(-1)[0];
  if (!ult || !ult.eco) return { pulado: "o cliente respondeu" };
  const agora = FLAVIA.paredeDe(new Date().toISOString());
  const linha = (ctx && ctx.config) || {};
  const cfg = { ...FLAVIA.CONFIG_PADRAO };
  Object.keys(cfg).forEach((k) => { if (linha[k] !== undefined && linha[k] !== null) cfg[k] = typeof linha[k] === "string" ? linha[k].slice(0, 5) : linha[k]; });
  if (linha.ia_nome) cfg.ia_nome = linha.ia_nome;
  if (Array.isArray(linha.bloqueios)) cfg.bloqueios = linha.bloqueios; if (Array.isArray(linha.horarios_especiais)) cfg.horarios_especiais = linha.horarios_especiais;
  const livres = FLAVIA.horariosLivres(cfg, agora, (ctx && ctx.ocupados) || []);
  const sistema = FLAVIA.instrucao(cfg, agora, livres, (ctx && ctx.exemplos) || [], null, { n: alvo.n, max: alvo.max, desde: alvo.desde, nome: FLAVIA.nomeParaChamar(alvo.nome) });

  let r;
  try {
    r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST", signal: AbortSignal.timeout(45000),
      headers: { "x-api-key": CHAVE, "anthropic-version": "2023-06-01", "Content-Type": "application/json" },
      body: JSON.stringify({ model: MODELO, max_tokens: 600, system: sistema,
        messages: [{ role: "user", content: FLAVIA.conversaEmTexto(msgs, null, (ctx && ctx.outras) || []) }] }),
    });
  } catch (e) { pausaAte = Date.now() + 2 * 60000; return { pulado: "IA sem resposta" }; }
  const corpo = await r.text();
  if (!r.ok) {
    // IA fora do ar não gasta a tentativa: pausa e volta depois.
    if (r.status === 401 || r.status === 403 || r.status === 429 || r.status >= 500 || /credit balance/i.test(corpo)) {
      pausaAte = Date.now() + 2 * 60000;
      return { pulado: `IA ${r.status}` };
    }
    await gravar("falhou", { erro: `IA ${r.status}: ${corpo.slice(0, 200)}` });
    return { erro: `IA ${r.status}` };
  }
  let saida = "";
  try { const d = JSON.parse(corpo); saida = ((d.content || []).find((x) => x.type === "text") || {}).text || ""; } catch (e) {}
  const p = FLAVIA.lerSaida(saida, livres, agora);
  if (!p || p.formato_livre || p.encerrar) { await gravar("falhou", { erro: p && p.encerrar ? "a IA preferiu encerrar" : "resposta fora do formato" }); return { erro: "fora do formato" }; }

  const para = String(alvo.telefone || "").replace(/\D/g, "");
  const enviados = [], wa_ids = [];
  let erro = "";
  for (const texto of p.mensagens.slice(0, 2)) {
    const res = await env.PONTE.fetch(`https://ponte/enviar?canal=${encodeURIComponent(canal)}`, {
      method: "POST", signal: AbortSignal.timeout(40000), headers: { "x-ponte-segredo": env.PONTE_SEGREDO, "Content-Type": "application/json" },
      body: JSON.stringify({ para, conteudo: { type: "text", text: { body: texto }, digitando: ESPERA_ENTRE(texto) } }),
    });
    const e = await res.json().catch(() => ({ ok: false, erro: `a ponte respondeu ${res.status}` }));
    if (!e || !e.ok) { erro = (e && e.erro) || "a ponte não mandou"; break; }
    enviados.push(texto); wa_ids.push(e.id || `fu-${alvo.conversa_id}-${alvo.n}-${enviados.length}`);
  }
  if (!enviados.length && /desconectado|QR|ponte/i.test(erro)) return { pulado: erro };
  await gravar(enviados.length ? "enviada" : "falhou", { mensagens: enviados, wa_ids, erro });
  for (let i = 0; i < enviados.length; i++) {
    try {
      await rpc("wa_receber", { p_canal: canal, p_telefone: para, p_nome: "", p_wa_id: wa_ids[i], p_eco: true,
        p_tipo: "texto", p_texto: enviados[i], p_anexo: null, p_quando: new Date(Date.now() + i).toISOString(), p_anuncio: null });
    } catch (e) {}
  }
  return { conversa: alvo.conversa_id, n: alvo.n, enviadas: enviados.length, erro: erro || undefined };
}

/* TODA CHAMADA DE FORA TEM PRAZO (23/10/2026). Uma pergunta pendurada —
 * um container da ponte que não responde — segurava a execução do cron
 * e o Cloudflare não começava a seguinte: das 11h19 em diante não rodou
 * mais nada, nem a Flávia. Banco 20 s, IA 45 s, ponte 40 s. */

/* A LEITURA DO AGENDADO (23/10/2026, decisão 65): qual é o carro, e se
 * o cliente confirmou que vem.
 *
 * O Derek viu a agenda com "sem carro" em quase todo cartão, e nenhum
 * ✓ de confirmado, com as duas coisas escritas na conversa. Quem
 * pergunta o carro é a Ana, a Camila ou a Flávia; quem confirma é o
 * cliente respondendo o lembrete. O leitor por expressão da 0059 só
 * procura data e hora — e modelo de carro em texto livre, ou um "pode
 * deixar, tô indo", não se pega por expressão sem errar para os dois
 * lados.
 *
 * **Confirmar não é agendar.** O cliente escolhendo o horário é o que
 * MARCA; confirmar é ele dizer, depois de marcado, que vem — quase
 * sempre respondendo o lembrete. Contar o primeiro como o segundo
 * poria ✓ em todo agendamento, e o ✓ deixaria de dizer alguma coisa.
 * Na dúvida, não confirma: a pré-venda liga, que é o que ela faz com
 * quem não tem ✓ (decisão 27). */
const INSTRUCAO_LEITURA = [
  "Você lê a conversa de WhatsApp entre a loja (LOJA) e um cliente (CLIENTE) que quer vender o carro.",
  "Responda SÓ um objeto JSON, sem cercas de código: {\"carro\": \"\", \"confirmou\": false}",
  "",
  "\"carro\": o carro que o cliente quer vender, como uma pessoa escreveria na agenda: marca ou modelo e o ano, se aparecer",
  "(ex.: \"Onix LT 2019\", \"Gol G5 2010\", \"Hilux 2015 diesel\"). Vale o que o cliente disse e o que aparece na leitura",
  "de foto ou documento. Se forem dois carros, os dois separados por \" e \". Se o carro não aparecer, \"\". Nunca invente.",
  "Nunca ponha placa, nome do dono ou número de documento.",
  "",
  "\"confirmou\": true só se o horário JÁ ESTAVA COMBINADO e, numa troca de mensagens POSTERIOR, o cliente disse com",
  "clareza que vem — quase sempre respondendo a um LEMBRETE ou a um pedido de confirmação da loja que veio depois",
  "(\"confirmado\", \"pode deixar, tô indo\", \"estarei aí\", \"sim, vou\", \"amanhã eu vou\").",
  "O \"ok\", \"pode ser\", \"combinado\" ou \"pode confirmar\" dito NA MESMA conversa em que o horário está sendo escolhido",
  "é o AGENDAMENTO, não a confirmação: false. Se depois ele disse que não pode, que vai remarcar, ou ficou em dúvida: false.",
  "Na dúvida, false.",
].join("\n");

async function lerLeads(env) {
  const URL_BASE = env.SUPABASE_URL, ANON = env.SUPABASE_ANON_KEY, SEG = env.IA_SEGREDO, CHAVE = env.ANTHROPIC_API_KEY;
  if (!URL_BASE || !ANON || !SEG || !CHAVE) return { pulado: "falta configuração" };
  const MODELO = env.IA_MODELO || "claude-haiku-4-5-20251001";
  const rpc = async (nome, corpo) => {
    const r = await fetch(`${URL_BASE}/rest/v1/rpc/${nome}`, {
      method: "POST", signal: AbortSignal.timeout(20000),
      headers: { apikey: ANON, Authorization: `Bearer ${ANON}`, "Content-Type": "application/json" },
      body: JSON.stringify(/^wa_/.test(nome) ? { ...corpo, p_segredo: SEG } : corpo),
    });
    const t = await r.text();
    if (!r.ok) throw new Error(`${nome}: ${t.slice(0, 200)}`);
    try { return t ? JSON.parse(t) : null; } catch (e) { return null; }
  };
  const leads = (await rpc("ia_leads_para_ler", { p_segredo: SEG })) || [];
  const feitos = [];
  for (const l of leads) {
    let carro = "", confirmou = false;
    try {
      const marcado = String(l.agendado_para || "").slice(0, 16).replace("T", " às ");
      const r = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST", signal: AbortSignal.timeout(45000),
        headers: { "x-api-key": CHAVE, "anthropic-version": "2023-06-01", "Content-Type": "application/json" },
        body: JSON.stringify({ model: MODELO, max_tokens: 120, system: INSTRUCAO_LEITURA,
          messages: [{ role: "user", content: `Horário marcado na agenda: ${marcado}.\n\n${FLAVIA.conversaEmTexto(l.msgs || [], 6000)}` }] }),
      });
      if (!r.ok) {   // não marca como lido: tenta na próxima
        const corpo = await r.text().catch(() => "");
        console.error("leitura: IA", r.status, corpo.slice(0, 300));
        feitos.push({ lead: l.lead_id, erro: `IA ${r.status}` });
        if (r.status === 401 || r.status === 400 || r.status === 404) break;   // erro de chave ou de modelo não melhora no lead seguinte
        continue;
      }
      const d = await r.json();
      const txt = ((d.content || []).find((x) => x.type === "text") || {}).text || "";
      const i = txt.indexOf("{"), j = txt.lastIndexOf("}");
      const o = i >= 0 && j > i ? JSON.parse(txt.slice(i, j + 1)) : {};
      carro = String(o.carro || "").replace(/\b[A-Z]{3}-?\d[A-Z0-9]\d{2}\b/gi, "").replace(/\s+/g, " ").trim().slice(0, 60);
      confirmou = o.confirmou === true;
    } catch (e) { console.error("leitura: resposta ilegível", String((e && e.message) || e).slice(0, 200)); }
    try {
      await rpc("ia_lead_gravar", { p_segredo: SEG, p_lead: l.lead_id, p_carro: carro, p_confirmou: confirmou });
      feitos.push({ lead: l.lead_id, carro: carro || undefined, confirmou });
    } catch (e) { feitos.push({ lead: l.lead_id, erro: String(e.message || e).slice(0, 120) }); }
  }
  if (leads.length) console.log("leitura:", leads.length, "leads,", feitos.filter((f) => !f.erro).length, "gravados", JSON.stringify(feitos.filter((f) => f.erro)).slice(0, 300));
  return { lidos: feitos };
}

module.exports = { retomar, atenderFila, lerLeads, lembrar, insistir };
