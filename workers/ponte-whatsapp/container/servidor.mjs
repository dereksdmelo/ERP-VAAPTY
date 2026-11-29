/* A PONTE DO WHATSAPP POR QR CODE (24/09/2026).
 *
 * O Derek: "o sendboss conecta via QR code, tipo whatsapp web... e é com botões... e não tem janela
 * de 24h". Este programa faz o que o SendBoss faz: segura a sessão de um número como se fosse um
 * WhatsApp Web (biblioteca Baileys) e conversa com o sistema por HTTP.
 *
 *   o que CHEGA no número   → POST {ERP}/ponte/entrada   (o Worker trata igual a uma mensagem da Meta)
 *   o que o SISTEMA manda   ← POST /enviar                (no mesmo formato que a Meta recebe)
 *   o estado (QR, conectado) ← GET /estado
 *
 * A SESSAO NAO MORA AQUI. O container e descartavel (a Cloudflare reinicia quando quer); as chaves
 * da sessao ficam no Durable Object da ponte (`/_auth`), senao cada reinicio pediria o QR de novo.
 *
 * UM PROGRAMA, TODOS OS NUMEROS (16/11/2026). Era uma instancia por numero, cada uma num container de 1 GB
 * ligado 24 h — os 5 numeros custavam ~US$ 66/mes na fatura do Cloudflare, usando ~150 MB cada. Agora um
 * container so segura todos: cada numero e um `criarCanal(slug)` com o proprio socket, a propria fila e o
 * proprio estado, criado na primeira pergunta que chega com aquele `?canal=`. A sessao continua no Durable
 * Object DE CADA NUMERO (`/_auth?canal=`), entao nada pede QR de novo. */
import http from "node:http";
import https from "node:https";
import makeWASocket, { DisconnectReason, BufferJSON, initAuthCreds, proto, fetchLatestBaileysVersion,
  downloadMediaMessage, generateWAMessageFromContent } from "baileys";
import pino from "pino";

const SEGREDO = process.env.PONTE_SEGREDO || "";
const PONTE_URL = process.env.PONTE_URL || "";     // o Worker da ponte (guarda a sessao)
const ERP_URL = process.env.ERP_URL || "";
const GUARDA_MIDIA = process.env.GUARDA_MIDIA !== "0";         // o Worker do ERP (recebe as mensagens)
const log = pino({ level: process.env.LOG || "warn" });
const BOTOES_COMO = process.env.BOTOES || "texto";   // "nativo" = botoes pra todo mundo
// numeros que ja recebem os botoes nativos (teste antes de ligar pra todos)
const NATIVO_PARA = String(process.env.BOTOES_NATIVO_PARA || "").split(",").map((x) => x.replace(/\D/g, "")).filter(Boolean);

/* ======================= um numero ======================= */
function criarCanal(CANAL) {

const st = { estado: "iniciando", qr: "", numero: "", nome: "", desde: Date.now(), erro: "" };
let sock = null, ligando = false, tentativas = 0;
/* GRUPOS SO NO NUMERO DE OPERACAO (03/11/2026, o Derek: "o whats do ADM tenha acesso aos grupos"). O ERP diz,
   na resposta do /ponte/estado, se este numero recebe grupo (0104: `comercial = false`). Os comerciais e os das IAs
   continuam sem grupo. */
let aceitaGrupos = false;
const nomesDeGrupo = new Map();
async function nomeDoGrupo(jid) {
  const c = nomesDeGrupo.get(jid); if (c && Date.now() - c.q < 3600000) return c.nome;
  let nome = (c && c.nome) || "";
  try { const g = await sock.groupMetadata(jid); nome = (g && g.subject) || nome; } catch (e) {}
  nomesDeGrupo.set(jid, { nome, q: Date.now() });
  return nome;
}
async function perguntarGrupos() {
  const d = await proErp("/ponte/estado", { estado: "conectado", numero: st.numero, nome: st.nome });
  aceitaGrupos = !!(d && d.grupos);
}
// Mudar o numero de comercial para operacao (ou o contrario) vale sem reiniciar.
setInterval(() => { if (sock && st.estado === "conectado") perguntarGrupos(); }, 600000);
const enviadosPorMim = new Set();                  // ids que ESTE programa mandou: o eco deles nao volta como "mandado pelo celular"
const botoesPorConversa = new Map();               // jid -> [{id,title}] — pra entender "1", "2" ou o texto do botao

/* ---------- a sessao, guardada fora ---------- */
const H = () => ({ "x-ponte-segredo": SEGREDO, "content-type": "application/json", "x-ponte-dono": "todos-os-numeros" });
async function authCarregar() {
  const r = await fetch(PONTE_URL + "/_auth?canal=" + encodeURIComponent(CANAL), { headers: H() });
  if (!r.ok) throw new Error("não consegui ler a sessão guardada (" + r.status + ")");
  const d = await r.json();
  const mapa = new Map();
  for (const [k, v] of Object.entries(d.chaves || {})) mapa.set(k, JSON.parse(v, BufferJSON.reviver));
  return mapa;
}
let pendentes = {}, timerFlush = null;
function authGravar(k, v) {
  pendentes[k] = v == null ? null : JSON.stringify(v, BufferJSON.replacer);
  clearTimeout(timerFlush); timerFlush = setTimeout(authFlush, 400);
}
async function authFlush() {
  const lote = pendentes; pendentes = {};
  if (!Object.keys(lote).length) return;
  try {
    const r = await fetch(PONTE_URL + "/_auth?canal=" + encodeURIComponent(CANAL), { method: "PUT", headers: H(), body: JSON.stringify({ set: lote }) });
    if (!r.ok) throw new Error("status " + r.status);
  } catch (e) { log.error({ e: String(e) }, "falhou gravar sessão; tento de novo"); Object.assign(pendentes, lote, pendentes); timerFlush = setTimeout(authFlush, 3000); }
}
async function authZerar() {
  pendentes = {};
  await fetch(PONTE_URL + "/_auth?canal=" + encodeURIComponent(CANAL), { method: "DELETE", headers: H() }).catch(() => {});
}
async function estadoDeAuth() {
  const mapa = await authCarregar();
  const creds = mapa.get("creds") || initAuthCreds();
  return {
    state: {
      creds,
      keys: {
        get: async (tipo, ids) => {
          const out = {};
          for (const id of ids) {
            let v = mapa.get(tipo + "-" + id);
            if (v && tipo === "app-state-sync-key") v = proto.Message.AppStateSyncKeyData.fromObject(v);
            out[id] = v;
          }
          return out;
        },
        set: async (dados) => {
          for (const cat of Object.keys(dados)) for (const id of Object.keys(dados[cat])) {
            const v = dados[cat][id], k = cat + "-" + id;
            if (v) mapa.set(k, v); else mapa.delete(k);
            authGravar(k, v || null);
          }
        },
      },
    },
    salvarCreds: () => authGravar("creds", creds),
  };
}

/* ---------- o que chega vai pro ERP ----------
 *
 * NO ERP DA VAAPTY NÃO EXISTE /ponte/*, e não vai existir: o teto de 12
 * funções da Vercel está cheio (um 13º arquivo em api/ derruba o build
 * inteiro). O receptor mora em api/atendimento.js sob
 * `?recurso=ponte&acao=`, e `rota()` é a tradução -- um lugar só, para
 * que o resto deste arquivo continue falando em /ponte/entrada como no
 * ERP da Camisetas Já.
 */
const rota = (caminho) =>
  "/api/atendimento?recurso=ponte&acao=" + String(caminho).replace("/ponte/", "");

async function proErp(caminho, corpo) {
  try {
    const r = await fetch(ERP_URL + rota(caminho), { method: "POST", headers: H(), body: JSON.stringify(Object.assign({ canal: CANAL }, corpo)) });
    return await r.json().catch(() => ({}));
  } catch (e) { log.error({ e: String(e), caminho }, "ERP não respondeu"); return {}; }
}
/* O ARQUIVO VAI EM BASE64 DENTRO DE JSON, e para o api/foto.js — que
 * e o unico lugar com a chave de servico do Storage (decisao 9).
 * Binario cru nao serve: o adaptador do Worker le corpo como TEXTO, e
 * o arquivo chegaria corrompido sem erro nenhum. */
async function subirMidia(buf, mime, nome) {
  try {
    const r = await fetch(ERP_URL + "/api/foto?recurso=wa-midia", {
      method: "POST",
      headers: { "x-ponte-segredo": SEGREDO, "content-type": "application/json" },
      body: JSON.stringify({
        canal: CANAL, nome: nome || "arquivo",
        tipo: mime || "application/octet-stream",
        arquivo_base64: buf.toString("base64"),
      }),
    });
    const d = await r.json();
    if (d && d.erro) log.warn({ erro: d.erro, nome }, "midia nao guardada");
    return d && d.chave ? d.chave : "";
  } catch (e) { return ""; }
}
/* O TELEFONE POR TRAS DO "LID" (24/09/2026, o Derek: "preciso que apareca as mensagens enviadas
 * por outros lugares tambem"). O WhatsApp esta trocando o numero do contato por um id interno
 * (`...@lid`) em parte das conversas. Na mensagem que CHEGA o telefone costuma vir ao lado; na que a
 * LOJA manda pelo celular, muitas vezes nao — e a ponte descartava, sem saber de quem era. Tres
 * fontes, nessa ordem: o que veio junto, o mapa que a ponte vai aprendendo (toda mensagem que traz
 * os dois ensina), e o mapa do proprio WhatsApp (`lidMapping`, que fica guardado com a sessao). */
const lidPn = new Map();
function aprenderLid(lid, pn) {
  if (!(lid && pn && /@lid$/.test(lid) && /@s\.whatsapp\.net$/.test(pn))) return;
  const k = lid.split(":")[0].replace(/@lid$/, "");
  lidPn.set(k, pn.split("@")[0].split(":")[0]);
  if (esperandoLid.has(k)) soltarLid(k);
}
/* O QUE A LOJA MANDOU PARA UM LID SEM MAPA ESPERA, NAO SOME (28/10/2026).
   A Amanda (Intermedicar, outro aparelho do mesmo numero) abriu a conversa
   com o Rafael as 9h09 e confirmou o horario as 9h10; o WhatsApp entregou as
   duas aqui enderecadas pelo LID, sem o telefone, e a ponte descartava —
   "sem telefone (LID sem mapa)". O cliente respondeu um minuto depois, a
   resposta trouxe o telefone, mas as duas da loja ja tinham ido embora: o
   lead ficou em Agendar sem hora e nao apareceu na agenda. Agora a mensagem
   espera ate o mapa chegar (quase sempre na primeira resposta do cliente) e
   sai com a hora original. Vive na memoria: o container que reinicia perde a
   fila, como perde o mapa. */
const esperandoLid = new Map();   // lid sem sufixo -> [msg, ...]
const ESPERA_LID_MS = 24 * 3600000;
function guardarSemLid(k, msg) {
  let total = 0; for (const l of esperandoLid.values()) total += l.length;
  if (total >= 500) return false;
  const l = esperandoLid.get(k) || []; l.push(msg); esperandoLid.set(k, l); return true;
}
async function soltarLid(k) {
  const l = esperandoLid.get(k); if (!l) return; esperandoLid.delete(k);
  for (const msg of l) { try { await processar(msg); } catch (e) {} }
}
setInterval(async () => {
  for (const [k, l] of [...esperandoLid.entries()]) {
    const vivos = l.filter((m) => Number(m.messageTimestamp || 0) * 1000 > Date.now() - ESPERA_LID_MS);
    if (!vivos.length) { esperandoLid.delete(k); continue; }
    esperandoLid.set(k, vivos);
    const fone = await foneDoJid({ remoteJid: k + "@lid" }).catch(() => "");
    if (fone) soltarLid(k);
  }
}, 60000);
async function foneDoJid(key) {
  const cand = [key.remoteJid, key.remoteJidAlt, key.senderPn, key.participantPn, key.participantAlt];
  let pn = "";
  for (const j of cand) if (j && /@s\.whatsapp\.net$/.test(j)) { pn = j.split("@")[0].split(":")[0]; break; }
  const lid = [key.remoteJid, key.remoteJidAlt, key.participant].find((j) => j && /@lid$/.test(j)) || "";
  if (pn && lid) aprenderLid(lid, pn + "@s.whatsapp.net");
  if (pn) return pn;
  if (!lid) return "";
  const k = lid.split(":")[0].replace(/@lid$/, "");
  if (lidPn.has(k)) return lidPn.get(k);
  try {
    const r = sock && sock.signalRepository && sock.signalRepository.lidMapping && await sock.signalRepository.lidMapping.getPNForLID(lid);
    if (r) { const f = String(r).split("@")[0].split(":")[0]; lidPn.set(k, f); return f; }
  } catch (e) {}
  return "";
}
// o que a ponte deixou de passar, e por que — aparece no /estado (pra nao virar "sumiu")
const pulados = [];
const testeLog = [];   // o que foi mandado no teste de formatos de botao
function pular(motivo, msg) { pulados.unshift({ quando: Date.now(), motivo, jid: (msg && msg.key && msg.key.remoteJid) || "", deMim: !!(msg && msg.key && msg.key.fromMe) }); if (pulados.length > 30) pulados.pop(); }
function conteudoDe(m) {
  if (!m) return null;
  if (m.ephemeralMessage) return conteudoDe(m.ephemeralMessage.message);
  if (m.viewOnceMessage) return conteudoDe(m.viewOnceMessage.message);
  if (m.viewOnceMessageV2) return conteudoDe(m.viewOnceMessageV2.message);
  if (m.documentWithCaptionMessage) return conteudoDe(m.documentWithCaptionMessage.message);
  // o que a loja mandou por OUTRO aparelho (o celular) chega embrulhado pra sincronizar
  if (m.deviceSentMessage) return conteudoDe(m.deviceSentMessage.message);
  if (m.editedMessage) return null;
  return m;
}
async function traduzir(msg) {
  const m = conteudoDe(msg.message); if (!m) return null;
  const jid = msg.key.remoteJid;
  const base = { id: msg.key.id, quando: Number(msg.messageTimestamp || 0) * 1000 || Date.now(),
    nome: msg.key.fromMe ? "" : (msg.pushName || "") };
  /* DE QUAL ANUNCIO VEIO (26/09/2026). Anuncio de "clique pro WhatsApp" traz na primeira mensagem o `externalAdReply`
     (titulo, id e link do anuncio, ctwa). Vai pro ERP no formato `referral` da Meta — o relatorio de marketing casa
     com o funil e com as vendas. */
  try {
    const ci = Object.values(m).map((x) => x && typeof x === "object" ? x.contextInfo : null).find(Boolean);
    const ea = ci && ci.externalAdReply;
    if (ea && !msg.key.fromMe) base.referral = { source_type: String(ea.sourceType || "ad"), source_id: String(ea.sourceId || ""),
      headline: String(ea.title || ""), body: String(ea.body || ""), source_url: String(ea.sourceUrl || ""), ctwa_clid: String(ea.ctwaClid || "") };
    else if (ci && /ad/i.test(String(ci.entryPointConversionSource || ci.conversionSource || "")) && !msg.key.fromMe)
      base.referral = { source_type: "ad", source_id: "", headline: String(ci.entryPointConversionSource || ci.conversionSource), body: "", source_url: "", ctwa_clid: "" };
  } catch (e) {}
  // resposta de botao — nos formatos que o WhatsApp usa, e o "1"/"2"/texto do botao como reserva
  const nf = m.interactiveResponseMessage && m.interactiveResponseMessage.nativeFlowResponseMessage;
  if (nf) { try { const p = JSON.parse(nf.paramsJson || "{}"); const b = (botoesPorConversa.get(jid) || []).find((x) => x.id === p.id);
    return Object.assign(base, { tipo: "botao", botao: { id: p.id, title: (b && b.title) || (m.interactiveResponseMessage.body && m.interactiveResponseMessage.body.text) || "" } }); } catch (e) {} }
  if (m.listResponseMessage && m.listResponseMessage.singleSelectReply) return Object.assign(base, { tipo: "botao", botao: { id: m.listResponseMessage.singleSelectReply.selectedRowId, title: m.listResponseMessage.title || "" } });
  if (m.buttonsResponseMessage) return Object.assign(base, { tipo: "botao", botao: { id: m.buttonsResponseMessage.selectedButtonId, title: m.buttonsResponseMessage.selectedDisplayText || "" } });
  if (m.templateButtonReplyMessage) return Object.assign(base, { tipo: "botao", botao: { id: m.templateButtonReplyMessage.selectedId, title: m.templateButtonReplyMessage.selectedDisplayText || "" } });
  const texto = m.conversation || (m.extendedTextMessage && m.extendedTextMessage.text) || "";
  if (texto) {
    const bts = botoesPorConversa.get(jid);
    if (bts && !msg.key.fromMe) {
      // "1", "1.", "1)", "1️⃣", "opção 1": o numero sozinho, com enfeite em volta
      const t = texto.trim(), mn = /^\D{0,8}([1-9])\D{0,6}$/.exec(t), n = mn ? Number(mn[1]) : 0;
      const b = (n && bts[n - 1]) || bts.find((x) => x.title.toLowerCase() === t.toLowerCase());
      if (b) return Object.assign(base, { tipo: "botao", botao: { id: b.id, title: b.title } });
    }
    /* O CLIENTE RESPONDEU CITANDO (09/11/2026): vai o trecho citado, para a caixa mostrar a que ele respondeu. */
    try {
      const ci = m.extendedTextMessage && m.extendedTextMessage.contextInfo;
      if (ci && ci.stanzaId) {
        const qm = conteudoDe(ci.quotedMessage || {}) || {};
        const qt = qm.conversation || (qm.extendedTextMessage && qm.extendedTextMessage.text)
          || (qm.imageMessage && (qm.imageMessage.caption || "📷 foto")) || (qm.documentMessage && ("📎 " + (qm.documentMessage.fileName || "documento")))
          || (qm.audioMessage && "🎤 áudio") || (qm.videoMessage && "🎥 vídeo") || "";
        base.responde = { wa_id: String(ci.stanzaId), texto: String(qt).slice(0, 300) };
      }
    } catch (e) {}
    return Object.assign(base, { tipo: "texto", texto });
  }
  if (m.reactionMessage) return Object.assign(base, { tipo: "reacao", reacao: { emoji: m.reactionMessage.text || "", ao: (m.reactionMessage.key && m.reactionMessage.key.id) || "" } });
  const midias = [["imageMessage", "image"], ["audioMessage", "audio"], ["videoMessage", "video"], ["documentMessage", "document"], ["stickerMessage", "sticker"]];
  for (const [campo, tipo] of midias) {
    if (!m[campo]) continue;
    const x = m[campo], mime = String(x.mimetype || "").split(";")[0];
    let chave = "";
    /* NA COLETA O ARQUIVO NÃO É GUARDADO (ver api/atendimento.js,
     * ?recurso=ponte): guardar pediria a chave de serviço no Storage, um
     * terceiro uso que a decisão 9 proíbe sem conversa. Enquanto o ERP
     * devolve chave vazia, baixar o vídeo para jogar fora é só banda e
     * memória -- então nem se baixa. `GUARDA_MIDIA=1` religa quando o
     * outro lado souber guardar. */
    if (GUARDA_MIDIA) {
      try {
        const buf = await downloadMediaMessage(msg, "buffer", {}, { logger: log, reuploadRequest: sock.updateMediaMessage });
        chave = await subirMidia(buf, mime, x.fileName || tipo);
      } catch (e) { log.warn({ e: String(e) }, "midia nao baixou"); }
    }
    return Object.assign(base, { tipo: "midia", midia: { tipo, mime, nome: x.fileName || "", legenda: x.caption || "", voz: !!x.ptt, chave } });
  }
  return null;
}

async function processar(msg) {
  const jid = msg.key && msg.key.remoteJid || "";
  if (!jid || /@broadcast$|@newsletter$/.test(jid)) return;                    // status e canal: fora
  if (/@g\.us$/.test(jid)) {                                                   // grupo: so no numero de operacao
    if (!aceitaGrupos) return;
    if (msg.key.fromMe && enviadosPorMim.has(msg.key.id)) return;
    const chs = Object.keys(msg.message || {}).filter((k) => ["messageContextInfo", "senderKeyDistributionMessage"].indexOf(k) < 0);
    if (!chs.length || chs[0] === "protocolMessage") return;
    const tg = await traduzir(msg); if (!tg) { pular("tipo de mensagem não tratado (grupo): " + chs.join(","), msg); return; }
    const quem = msg.key.participant || msg.participant || "";
    let foneAutor = "";
    try { foneAutor = quem ? await foneDoJid({ remoteJid: quem, participant: quem, participantPn: msg.key.participantPn, participantAlt: msg.key.participantAlt }) : ""; } catch (e) {}
    const autor = msg.key.fromMe ? "" : [msg.pushName || "", foneAutor].filter(Boolean).join(" · ");
    await proErp("/ponte/entrada", Object.assign(tg, { fone: jid, eco: !!msg.key.fromMe, autor, grupo: { id: jid, nome: await nomeDoGrupo(jid) } }));
    return;
  }
  if (msg.key.fromMe && enviadosPorMim.has(msg.key.id)) return;               // o que nos mesmos mandamos
  const dsm = msg.message && msg.message.deviceSentMessage;
  const chave0 = dsm && dsm.destinationJid ? Object.assign({}, msg.key, { remoteJid: dsm.destinationJid }) : msg.key;
  const fone = await foneDoJid(chave0);
  if (!fone) {
    const lid = [chave0.remoteJid, chave0.remoteJidAlt, chave0.participant].find((j) => j && /@lid$/.test(j)) || "";
    const k = lid.split(":")[0].replace(/@lid$/, "");
    if (k && guardarSemLid(k, msg)) pular("LID sem mapa — esperando o telefone", msg);
    else pular("sem telefone (LID sem mapa)", msg);
    return;
  }
  if (st.numero && fone === st.numero) return;   // conversa consigo mesmo (anotacoes do celular)
  const chaves = Object.keys(msg.message || {}).filter((k) => ["messageContextInfo", "senderKeyDistributionMessage"].indexOf(k) < 0);
  if (!chaves.length || chaves[0] === "protocolMessage") return;   // mensagem tecnica, sem conteudo pra pessoa
  const t = await traduzir(msg); if (!t) { pular("tipo de mensagem não tratado: " + Object.keys(msg.message || {}).join(","), msg); return; }
  await proErp("/ponte/entrada", Object.assign(t, { fone, eco: !!msg.key.fromMe }));
}

/* ---------- ligar ---------- */
async function ligar() {
  if (ligando || !CANAL) return; ligando = true;
  try {
    const { state, salvarCreds } = await estadoDeAuth();
    const { version } = await fetchLatestBaileysVersion().catch(() => ({ version: undefined }));
    st.estado = "conectando"; st.erro = "";
    sock = makeWASocket({ auth: state, logger: log, version, browser: ["Vaapty", "Chrome", "1.0"], markOnlineOnConnect: false, syncFullHistory: false });
    sock.ev.on("creds.update", salvarCreds);
    sock.ev.on("connection.update", async (u) => {
      if (u.qr) { st.estado = "qr"; st.qr = u.qr; }
      if (u.connection === "open") {
        tentativas = 0; st.estado = "conectado"; st.qr = ""; st.desde = Date.now();
        st.numero = String((sock.user && sock.user.id) || "").split(":")[0].split("@")[0]; st.nome = (sock.user && sock.user.name) || "";
        perguntarGrupos();
      }
      if (u.connection === "close") {
        const cod = u.lastDisconnect && u.lastDisconnect.error && u.lastDisconnect.error.output && u.lastDisconnect.error.output.statusCode;
        sock = null;
        if (cod === DisconnectReason.loggedOut) {
          // desconectaram pelo celular (ou a sessao caiu de vez): limpa e volta a mostrar QR
          st.estado = "desligado"; st.numero = ""; st.erro = "desconectado pelo celular";
          proErp("/ponte/estado", { estado: "desligado" });
          await authZerar();
          setTimeout(() => { ligando = false; ligar(); }, 1500);
        } else {
          st.estado = "reconectando"; st.erro = "código " + cod;
          const espera = Math.min(60000, 2000 * Math.pow(2, tentativas++));
          setTimeout(() => { ligando = false; ligar(); }, espera);
        }
      }
    });
    sock.ev.on("lid-mapping.update", (m) => { try { for (const x of [].concat(m || [])) aprenderLid(x.lid, x.pn); } catch (e) {} });
    sock.ev.on("messaging-history.set", (h) => { try { for (const x of (h && h.lidPnMappings) || []) aprenderLid(x.lid, x.pn); } catch (e) {} });
    sock.ev.on("messages.upsert", async ({ messages, type }) => {
      if (type !== "notify" && type !== "append") return;
      for (const msg of messages) { try { await processar(msg); } catch (e) { log.warn({ e: String(e) }, "mensagem nao processada"); } }
    });
    /* RECIBOS (24/09/2026, o Derek: "consegue analisar se chegou pra cliente a mensagem do robo?").
       Entregue/lida chegam por aqui (recibo de cada destinatario) e nao so pelo `messages.update`
       — sem este, a conversa nunca mostrava os dois tracos nem dava pra saber se chegou. */
    sock.ev.on("message-receipt.update", async (ups) => {
      for (const u of ups || []) {
        const r = u.receipt || {}, nome = r.readTimestamp || r.playedTimestamp ? "read" : (r.receiptTimestamp ? "delivered" : "");
        if (!nome || !u.key || !u.key.id) continue;
        const fone = await foneDoJid(Object.assign({}, u.key, { remoteJid: u.key.remoteJid || r.userJid })); if (!fone) continue;
        proErp("/ponte/status", { id: u.key.id, status: nome, fone });
      }
    });
    sock.ev.on("messages.update", async (ups) => {
      for (const u of ups) {
        const s = u.update && u.update.status; if (!s || !u.key.fromMe) continue;
        const nome = s >= 4 ? "read" : (s === 3 ? "delivered" : (s === 2 ? "sent" : "")); if (!nome) continue;
        const fone = await foneDoJid(u.key); if (!fone) continue;
        proErp("/ponte/status", { id: u.key.id, status: nome, fone });
      }
    });
  } catch (e) {
    st.estado = "erro"; st.erro = String((e && e.message) || e).slice(0, 200);
    setTimeout(() => { ligando = false; ligar(); }, 10000);
    return;
  }
  ligando = false;
}

/* ---------- mandar (recebe o formato da Meta, que e o que o sistema ja fala) ---------- */
/* O ENDERECO REAL DO NUMERO (24/09/2026, o orcamento pro Derek "nao chegou"). Numero de celular antigo no Brasil
   esta registrado no WhatsApp SEM o nono digito (554788315272), e o sistema mandou pra 5547988315272: o servidor
   aceita, nao entrega e nao manda recibo nenhum — some calado. Antes de enviar, pergunta ao WhatsApp qual e o
   endereco (onWhatsApp), tentando com e sem o 9; guarda por 1 dia. Numero que nao tem WhatsApp vira ERRO. */
const _jids = new Map();
async function jidDe(para) {
  /* GRUPO VAI PELO ID, COMO VEIO (22/10/2026). O aviso de chegada do ERP vai para o grupo de atendimento da loja,
     e o id de grupo (`120363...@g.us`) nao e telefone: tirar o que nao e digito e perguntar ao onWhatsApp o
     transformaria num numero que nao existe. So passa grupo de que este numero e membro (`/grupos`). */
  if (/^[\d-]+@g\.us$/.test(String(para))) return String(para);
  const d = String(para).replace(/\D/g, "");
  const c = _jids.get(d); if (c && Date.now() - c.q < 86400000) return c.jid;
  const tenta = [d];
  if (/^55\d{2}9\d{8}$/.test(d)) tenta.push(d.slice(0, 4) + d.slice(5));            // sem o nono digito
  else if (/^55\d{2}[6-9]\d{7}$/.test(d)) tenta.push(d.slice(0, 4) + "9" + d.slice(4)); // com o nono digito
  for (const n of tenta) {
    try { const r = await sock.onWhatsApp(n); const x = (r || []).find((y) => y && y.exists); if (x && x.jid) { _jids.set(d, { jid: x.jid, q: Date.now() }); return x.jid; } } catch (e) { return d + "@s.whatsapp.net"; }   // consulta falhou: segue como antes
  }
  _jids.set(d, { jid: null, q: Date.now() });
  return null;
}
/* APAGAR PARA TODOS E EDITAR (28/11/2026, a Meiriane pelo suporte). So mensagem que ESTE numero mandou: a chave
   vai com fromMe. O WhatsApp e quem decide o prazo (editar uns 15 min, apagar uns 2 dias); passou, ele aceita
   aqui e nao muda nada do outro lado, por isso o ERP confere o prazo antes de chamar. */
async function alterar(para, b) {
  if (!sock || st.estado !== "conectado") return { ok: false, erro: "O número está desconectado — escaneie o QR code." };
  const jid = await jidDe(para);
  if (!jid) return { ok: false, erro: "Esse número não tem WhatsApp." };
  const id = String(b.id || "");
  if (!id) return { ok: false, erro: "faltou a mensagem" };
  const key = { remoteJid: jid, fromMe: true, id };
  try {
    if (b.acao === "apagar") await sock.sendMessage(jid, { delete: key });
    else if (b.acao === "editar" && String(b.texto || "").trim()) await sock.sendMessage(jid, { text: String(b.texto), edit: key });
    else return { ok: false, erro: "ação desconhecida" };
    return { ok: true };
  } catch (e) { return { ok: false, erro: String((e && e.message) || e).slice(0, 200) }; }
}
async function enviar(para, c) {
  if (!sock || st.estado !== "conectado") return { ok: false, erro: "O número está desconectado — escaneie o QR code." };
  const jid = await jidDe(para);
  if (!jid) return { ok: false, erro: "Esse número não tem WhatsApp (conferi com e sem o 9)." };
  /* "DIGITANDO…" ANTES DE MANDAR (24/09/2026, disparos: "tem que ser feito de um jeito que se certifique que
     nao bloqueie o whatsapp"). Quem chama pede `digitando` (ms, ate 8 s): o contato ve o numero escrevendo,
     como uma pessoa faria, e o envio nao sai no mesmo instante do anterior. Falhar aqui nao impede o envio. */
  if (Number(c.digitando) > 0) {
    try { await sock.sendPresenceUpdate("composing", jid); await new Promise((ok) => setTimeout(ok, Math.min(8000, Number(c.digitando)))); await sock.sendPresenceUpdate("paused", jid); } catch (e) {}
  }
  let r;
  /* RESPONDER CITANDO E ENCAMINHAR (09/11/2026, o administrativo). `responde` e o id do WhatsApp da mensagem
     citada (e, no grupo, quem a escreveu): a citacao se monta so com a chave e um trecho, sem precisar da
     mensagem inteira. `encaminhada` poe a marca "Encaminhada" do proprio WhatsApp. */
  const op = {};
  if (c.responde && c.responde.id) op.quoted = { key: { remoteJid: jid, fromMe: !!c.responde.deMim, id: String(c.responde.id),
    participant: c.responde.participante || undefined }, message: { conversation: String(c.responde.texto || "") } };
  const enc = c.encaminhada ? { contextInfo: { isForwarded: true, forwardingScore: 1 } } : {};
  if (c.type === "text") r = await sock.sendMessage(jid, { text: c.text.body, ...enc }, op);
  else if (c.type === "image") r = await sock.sendMessage(jid, { image: { url: c.image.link }, caption: c.image.caption || undefined, ...enc }, op);
  else if (c.type === "video") r = await sock.sendMessage(jid, { video: { url: c.video.link }, caption: c.video.caption || undefined, ...enc }, op);
  else if (c.type === "audio") r = await sock.sendMessage(jid, { audio: { url: c.audio.link }, mimetype: "audio/ogg; codecs=opus", ptt: true, ...enc }, op);
  else if (c.type === "document") r = await sock.sendMessage(jid, { document: { url: c.document.link }, fileName: c.document.filename || "arquivo", mimetype: c.document.mime_type || "application/octet-stream", caption: c.document.caption || undefined, ...enc }, op);
  else if (c.type === "interactive" && c.interactive.type === "button" && BOTOES_COMO !== "nativo" && NATIVO_PARA.indexOf(String(para).replace(/\D/g, "")) < 0) {
    /* OPCOES NUMERADAS (24/09/2026). O formato de botao "nativeFlow" foi ACEITO pelo servidor do
       WhatsApp e NUNCA CHEGOU no celular do Derek — descartado calado, sem erro. Mensagem que some
       sem aviso e o pior jeito de falhar num robo de atendimento. Texto sempre chega: a pergunta e
       as opcoes com numero; volta "1", "2", "3" ou o texto da opcao (ver `traduzir`). */
    const bts = c.interactive.action.buttons.map((b) => ({ id: b.reply.id, title: b.reply.title }));
    botoesPorConversa.set(jid, bts);
    const num = ["1️⃣", "2️⃣", "3️⃣"];
    r = await sock.sendMessage(jid, { text: c.interactive.body.text + "\n\n" + bts.map((b, i) => num[i] + " " + b.title).join("\n") + "\n\n_Responda com o número da opção._" });
  }
  else if (c.type === "interactive" && c.interactive.type === "button") {
    /* BOTOES CLICAVEIS (24/09/2026). Tres tentativas no iPhone do Derek: o interativo DENTRO do
       embrulho "viewOnce" era aceito pelo servidor e nunca entregue no iPhone (no Android chegava).
       O mesmo interativo SEM o embrulho, com o no "biz/native_flow", chegou — e foi o que ele
       escolheu (teste B; o C, formato antigo, tambem chegou, mas o WhatsApp o esta aposentando).
       O rodape diz o que fazer se num aparelho qualquer os botoes nao vierem, e "1/2/3" continua
       valendo na volta (aqui e no servidor). */
    const bts = c.interactive.action.buttons.map((b) => ({ id: b.reply.id, title: b.reply.title }));
    botoesPorConversa.set(jid, bts);
    const I = proto.Message.InteractiveMessage;
    try {
      const msg = generateWAMessageFromContent(jid, { interactiveMessage: I.create({
        // IGUAL ao teste B que chegou no iPhone (24/09): cabecalho SEM subtitulo e rodape curto — a
        // versao com subtitulo vazio e rodape longo foi aceita pelo servidor e nunca entregue
        header: I.Header.create({ title: "", hasMediaAttachment: false }),
        body: I.Body.create({ text: c.interactive.body.text }),
        footer: I.Footer.create({ text: "Toque numa opção" }),
        nativeFlowMessage: I.NativeFlowMessage.create({ messageParamsJson: "",
          buttons: bts.map((b) => ({ name: "quick_reply", buttonParamsJson: JSON.stringify({ display_text: b.title, id: b.id }) })) }),
      }) }, { userJid: sock.user.id });
      await sock.relayMessage(jid, msg.message, { messageId: msg.key.id,
        additionalNodes: [{ tag: "biz", attrs: {}, content: [{ tag: "interactive", attrs: { type: "native_flow", v: "1" }, content: [{ tag: "native_flow", attrs: { v: "9", name: "mixed" } }] }] }] });
      r = { key: msg.key };
    } catch (e) {
      log.warn({ e: String(e) }, "botão recusado, vai numerado");
      r = await sock.sendMessage(jid, { text: c.interactive.body.text + "\n\n" + bts.map((b, i) => (i + 1) + ". " + b.title).join("\n") + "\n\n_Responda com o número._" });
    }
  } else return { ok: false, erro: "tipo de mensagem não suportado pela conexão QR: " + c.type };
  const id = r && r.key && r.key.id || "";
  if (id) { enviadosPorMim.add(id); if (enviadosPorMim.size > 5000) enviadosPorMim.delete(enviadosPorMim.values().next().value); }
  return { ok: true, id };
}

  return {
    get st() { return st; }, get sock() { return sock; }, get ligando() { return ligando; },
    ligar, enviar, alterar, authZerar,
    info: () => ({ lids: lidPn.size, esperandoLid: [...esperandoLid.values()].reduce((a, l) => a + l.length, 0), pulados: pulados.slice(0, 10), testeBotoes: testeLog.slice(0, 9) }),
  };
}

const canais = new Map();
function canalDe(nome) {
  let c = canais.get(nome);
  if (!c) { c = criarCanal(nome); canais.set(nome, c); c.ligar(); }
  return c;
}

/* ---------- HTTP ---------- */
function json(res, cod, obj) { res.writeHead(cod, { "content-type": "application/json" }); res.end(JSON.stringify(obj)); }
async function lerCorpo(req) { const partes = []; for await (const p of req) partes.push(p); return Buffer.concat(partes).toString("utf8"); }
http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, "http://x");
    if (req.headers["x-ponte-segredo"] !== SEGREDO) return json(res, 401, { ok: false, erro: "sem permissão" });
    const canal = String(u.searchParams.get("canal") || req.headers["x-canal"] || "").replace(/[^\w\-]/g, "").slice(0, 60);
    // A nota fiscal nao e de numero nenhum: nao liga canal so por passar por aqui.
    const c = canal && u.pathname !== "/nfse" ? canalDe(canal) : null;
    if (!c && u.pathname !== "/nfse") return json(res, 400, { ok: false, erro: "faltou o canal" });
    if (u.pathname === "/estado") { if (!c.sock && !c.ligando) c.ligar(); return json(res, 200, Object.assign({ ok: true, canal }, c.info(), {
      // A memória do container INTEIRO (todos os números juntos) e quantos números ele segura.
      memoriaMB: Math.round(process.memoryUsage().rss / 1048576), heapMB: Math.round(process.memoryUsage().heapUsed / 1048576), numeros: canais.size }, c.st)); }
    const sock = c && c.sock, st = c && c.st;
    if (u.pathname === "/enviar" && req.method === "POST") { const b = JSON.parse(await lerCorpo(req) || "{}"); return json(res, 200, await c.enviar(b.para, b.conteudo || {})); }
    if (u.pathname === "/alterar" && req.method === "POST") { const b = JSON.parse(await lerCorpo(req) || "{}"); return json(res, 200, await c.alterar(b.para, b)); }
    /* OS GRUPOS DESTE NUMERO (22/10/2026), para o gerente escolher na tela para onde vai o aviso de chegada.
       So id, nome e quantos participantes: os numeros de quem esta no grupo nao saem daqui. */
    if (u.pathname === "/grupos") {
      if (!sock || st.estado !== "conectado") return json(res, 200, { ok: false, erro: "O número está desconectado — escaneie o QR code." });
      const g = await sock.groupFetchAllParticipating();
      const grupos = Object.values(g || {}).map((x) => ({ id: x.id, nome: x.subject || "(sem nome)", membros: (x.participants || []).length }))
        .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
      return json(res, 200, { ok: true, grupos });
    }
    /* A NOTA FISCAL PASSA POR AQUI (09/11/2026). O servidor da Receita (IIS) pede o certificado no meio da
       conexao, por renegociacao TLS, e o fetch do Worker do Cloudflare nao sabe renegociar: a conexao caia e
       voltava "error code: 520" — ate sem certificado. O Node daqui renegocia. A chave e o certificado chegam
       do ERP nesta chamada (Worker -> Worker -> container, dentro do Cloudflare), sao usados nesta conexao e
       nao ficam gravados em lugar nenhum. So vai para o dominio da NFS-e nacional. */
    if (u.pathname === "/nfse" && req.method === "POST") {
      const b = JSON.parse(await lerCorpo(req) || "{}");
      let alvo; try { alvo = new URL(String(b.url || "")); } catch (e) { return json(res, 400, { ok: false, erro: "url inválida" }); }
      if (alvo.protocol !== "https:" || !/(^|\.)nfse\.gov\.br$/.test(alvo.hostname)) return json(res, 400, { ok: false, erro: "só o domínio da NFS-e nacional" });
      const resp = await new Promise((ok) => {
        const r2 = https.request(alvo, { method: b.method || "POST", headers: b.headers || {}, key: b.key, cert: b.cert, timeout: 30000 }, (rr) => {
          const partes = []; rr.on("data", (x) => partes.push(x));
          // O PDF (DANFSe) vem binario: vai em base64, senao chega corrompido ao ERP.
          rr.on("end", () => { const buf = Buffer.concat(partes); ok({ ok: true, status: rr.statusCode, tipo: rr.headers["content-type"] || "",
            corpo: b.binario ? buf.toString("base64") : buf.toString("utf8"), base64: !!b.binario }); });
        });
        r2.on("timeout", () => { r2.destroy(new Error("a Receita não respondeu em 30 s")); });
        r2.on("error", (e) => ok({ ok: false, erro: String((e && e.message) || e).slice(0, 300) }));
        if (b.body) r2.write(b.body);
        r2.end();
      });
      return json(res, 200, resp);
    }
    if (u.pathname === "/sair" && req.method === "POST") { try { await sock.logout(); } catch (e) {} await c.authZerar(); return json(res, 200, { ok: true }); }
    return json(res, 404, { ok: false, erro: "caminho desconhecido" });
  } catch (e) { return json(res, 500, { ok: false, erro: String((e && e.message) || e).slice(0, 200) }); }
}).listen(8080, () => log.warn("ponte ouvindo na 8080"));
