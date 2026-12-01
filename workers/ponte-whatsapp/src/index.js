/* O WORKER DA PONTE DO WHATSAPP POR QR CODE (24/09/2026).
 *
 * Uma instancia de container por numero (`canal`), acordada e mantida por aqui. Duas coisas moram
 * neste Worker e nao no container:
 *   - a SESSAO do WhatsApp (as chaves que o QR code gerou), no armazenamento do Durable Object: o
 *     container pode ser reiniciado a qualquer hora e, sem isto, pediria o QR de novo;
 *   - a porta: so passa quem tem o segredo compartilhado com o Worker do ERP.
 *
 * Quem fala com a ponte e so o Worker do ERP (enviar, estado, sair) e o proprio container (sessao). */
import { Container, getContainer } from "@cloudflare/containers";
/* SEM DOCKER (24/09/2026). O Mac do Derek nao roda Docker (macOS 13), e montar imagem propria exige
 * Docker. Entao o container usa a imagem OFICIAL do Node (docker.io/library/node) e, ao ligar, baixa
 * daqui o programa da ponte — `container/servidor.mjs` empacotado num arquivo so (esbuild), gerado
 * por `npm run empacotar`. Trocar a ponte = empacotar + `wrangler deploy`, sem imagem nova. */
import CODIGO from "./gerado/ponte.txt";
const CARREGADOR = "(async()=>{const r=await fetch(process.env.PONTE_URL+'/_codigo',{headers:{'x-ponte-segredo':process.env.PONTE_SEGREDO}});"
  + "if(!r.ok){console.error('nao baixei a ponte',r.status);process.exit(1)}require('fs').writeFileSync('/tmp/ponte.mjs',await r.text());await import('/tmp/ponte.mjs')})()";

/* UM CONTAINER PARA TODOS OS NUMEROS (16/11/2026). Era um container por numero (5 x 1 GB ligados 24 h, ~US$ 66/mes);
 * agora um so, com nome fixo, segura todos (`criarCanal` no servidor.mjs). O Durable Object DE CADA NUMERO continua
 * existindo, mas so como cofre da sessao (`/_auth`) — ele nao liga container nenhum. Na passagem, o container antigo
 * do numero e desligado ANTES de o novo conectar (`/_aposentar`): duas conexoes com a mesma sessao ao mesmo tempo
 * brigam e podem estragar as chaves, e ai so com QR de novo. */
const COMPARTILHADO = "todos-os-numeros";
const aposentados = new Set();   // cache do isolate: o numero cujo container antigo ja foi desligado

export class Ponte extends Container {
  defaultPort = 8080;
  // O cron do ERP (worker/index.js, `scheduled`) pergunta o estado a cada 5 minutos: na pratica,
  // nunca dorme. ATE 21/10/2026 ESSE CRON NAO EXISTIA, e a ponte dormiu de 15/10 a 21/10 sem aviso.
  sleepAfter = "15m";

  constructor(ctx, env) {
    super(ctx, env);
    this.envVars = { PONTE_SEGREDO: env.PONTE_SEGREDO || "", PONTE_URL: env.PONTE_URL || "", ERP_URL: env.ERP_URL || "", LOG: "warn",
      BOTOES: env.BOTOES || "texto", BOTOES_NATIVO_PARA: env.BOTOES_NATIVO_PARA || "" };
    this.entrypoint = ["node", "-e", CARREGADOR];
  }

  async fetch(req) {
    const u = new URL(req.url);
    if (u.pathname === "/_auth") return this.sessao(req);
    // O container antigo deste numero sai de cena uma vez, para sempre (so nos DOs de numero).
    /* 16/11/2026: a 1ª versao gravava "aposentado" mesmo quando o destroy falhava em silencio — e os containers
       antigos seguiram ligados, disputando a sessao com o compartilhado (codigo 440). Agora a marca so e gravada
       quando o container deste numero nao esta mais rodando, e a resposta diz o que aconteceu. */
    if (u.pathname === "/_aposentar") {
      if (await this.ctx.storage.get("aposentado2")) return Response.json({ ok: true, ja: true });
      let erro = "", rodando = null;
      try { rodando = this.ctx.container.running; } catch (e) {}
      try { await this.ctx.container.destroy(); } catch (e) { erro = String((e && e.message) || e).slice(0, 150); }
      let depois = null;
      try { depois = this.ctx.container.running; } catch (e) {}
      if (!depois) await this.ctx.storage.put("aposentado2", true);
      return Response.json({ ok: !depois, rodando, depois, erro: erro || undefined });
    }
    /* REINICIAR sem desconectar (24/09/2026): o programa e baixado ao LIGAR, entao publicar uma
       versao nova nao muda o container que ja esta rodando. Parar e deixar a proxima pergunta
       (o cron de 1 minuto) ligar de novo — a sessao esta guardada aqui, o QR nao volta. */
    if (u.pathname === "/_reiniciar") {
      let antes = null, erro = "";
      try { antes = await this.getState(); } catch (e) {}
      try { await this.destroy(); } catch (e) { erro = String((e && e.message) || e).slice(0, 150); }
      return Response.json({ ok: !erro, reiniciando: true, antes: antes, erro: erro || undefined });
    }
    if (u.pathname === "/_saude") return Response.json({ ok: true, reinicios: (await this.ctx.storage.get("reinicios")) || [] });
    return this.vigiar(await this.containerFetch(req));
  }

  /* O CONTAINER TRAVADO SE REINICIA SOZINHO (01/12/2026). Em 01/12 o container ficou ligado e "saudável" para a
     biblioteca, mas o programa parou de aceitar conexão: toda chamada voltava 500 "Error proxying request to container:
     Container is taking too long to accept the connection". Caíram juntos o WhatsApp inteiro e a nota fiscal (que sai
     por aqui), e só voltou com o "Reiniciar" à mão. Agora três falhas de proxy em 10 minutos derrubam o container — o
     cron do ERP pergunta o estado de cada número de 5 em 5 minutos, então a próxima volta o liga de novo, e as sessões
     estão no cofre de cada número (sem QR). No máximo um reinício a cada 15 minutos: se não adiantar, não vira laço. */
  async vigiar(r) {
    const ct = r.headers.get("content-type") || "";
    if (r.status !== 500 || ct.includes("json")) { if (this.falhas) this.falhas = []; return r; }
    const texto = await r.text();
    const deProxy = /^(Error proxying request to container|Container suddenly disconnected|Failed to start container)/.test(texto);
    if (deProxy) {
      const agora = Date.now();
      this.falhas = (this.falhas || []).filter((t) => agora - t < 10 * 60000).concat(agora);
      const ultimo = (await this.ctx.storage.get("reiniciado_em")) || 0;
      if (this.falhas.length >= 3 && agora - ultimo > 15 * 60000) {
        this.falhas = [];
        await this.ctx.storage.put("reiniciado_em", agora);
        const log = ((await this.ctx.storage.get("reinicios")) || []).slice(-19);
        log.push({ em: new Date(agora).toISOString(), motivo: texto.slice(0, 160) });
        await this.ctx.storage.put("reinicios", log);
        console.warn("ponte travada, reiniciando o container:", texto.slice(0, 160));
        try { await this.destroy(); } catch (e) { console.error("não consegui reiniciar:", String((e && e.message) || e)); }
      }
    }
    return new Response(texto, { status: r.status, headers: r.headers });
  }

  /* A sessao: GET devolve tudo, PUT grava um lote (null apaga), DELETE zera (desconectado). O DO
     guarda ate 128 chaves por chamada — o lote e fatiado. */
  async sessao(req) {
    const s = this.ctx.storage;
    if (req.method === "GET") {
      const tudo = await s.list({ prefix: "a:" });
      const chaves = {};
      for (const [k, v] of tudo) chaves[k.slice(2)] = v;
      return Response.json({ ok: true, chaves });
    }
    if (req.method === "PUT") {
      const b = await req.json().catch(() => ({}));
      const pares = Object.entries(b.set || {});
      const por = [], tira = [];
      for (const [k, v] of pares) { if (v == null) tira.push("a:" + k); else por.push(["a:" + k, v]); }
      for (let i = 0; i < por.length; i += 100) await s.put(Object.fromEntries(por.slice(i, i + 100)));
      for (let i = 0; i < tira.length; i += 100) await s.delete(tira.slice(i, i + 100));
      return Response.json({ ok: true, gravadas: por.length, apagadas: tira.length });
    }
    if (req.method === "DELETE") {
      const tudo = await s.list({ prefix: "a:" });
      const ks = [...tudo.keys()];
      for (let i = 0; i < ks.length; i += 100) await s.delete(ks.slice(i, i + 100));
      return Response.json({ ok: true, apagadas: ks.length });
    }
    return Response.json({ ok: false, erro: "método" }, { status: 405 });
  }
}

export default {
  async fetch(req, env) {
    if (!env.PONTE_SEGREDO || req.headers.get("x-ponte-segredo") !== env.PONTE_SEGREDO)
      return Response.json({ ok: false, erro: "sem permissão" }, { status: 401 });
    const u = new URL(req.url);
    if (u.pathname === "/_codigo") return new Response(CODIGO, { headers: { "content-type": "text/javascript; charset=utf-8" } });
    const canal = String(u.searchParams.get("canal") || "").replace(/[^\w\-]/g, "").slice(0, 60);
    if (!canal || canal === COMPARTILHADO) return Response.json({ ok: false, erro: "faltou o canal" }, { status: 400 });
    const h = new Headers(req.headers); h.set("x-canal", canal);
    try {
      // A sessao continua no cofre do proprio numero.
      /* A sessao so abre para o container compartilhado (16/11/2026). Os containers antigos de cada numero
         ficaram ligados e brigavam pela mesma sessao; sem a marca, eles nao conseguem reconectar na proxima queda. */
      if (u.pathname === "/_auth") {
        if (req.headers.get("x-ponte-dono") !== COMPARTILHADO)
          return Response.json({ ok: false, erro: "a sessão deste número agora é do container compartilhado" }, { status: 409 });
        return await getContainer(env.PONTE, canal).fetch(new Request(req, { headers: h }));
      }
      if (u.pathname === "/_aposentar_ver") return await getContainer(env.PONTE, canal).fetch(new Request("https://ponte/_aposentar?canal=" + canal, { headers: h }));
      if (!aposentados.has(canal)) {
        await getContainer(env.PONTE, canal).fetch(new Request("https://ponte/_aposentar?canal=" + canal, { headers: h }));
        aposentados.add(canal);
      }
      // Reiniciar (para carregar uma ponte publicada) reinicia o container de todos: os numeros voltam sozinhos, sem QR.
      return await getContainer(env.PONTE, COMPARTILHADO).fetch(new Request(req, { headers: h }));
    } catch (e) {
      return Response.json({ ok: false, estado: "iniciando", erro: "a ponte está ligando: " + String((e && e.message) || e).slice(0, 160) }, { status: 503 });
    }
  },
};
