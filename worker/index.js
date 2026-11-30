/* O ADAPTADOR (req, res) -> fetch, 29/09/2026.
 *
 * As 12 funcoes em `api/` foram escritas para a Vercel: recebem
 * `(req, res)` do Node e respondem com `res.status(n).json(o)`. Sao
 * 7.265 linhas e 522 chamadas de `res.status` -- reescrever tudo seria
 * o caminho caro, e cada linha reescrita e uma chance de mudar
 * comportamento sem querer.
 *
 * Entao nao se reescreve nada: este arquivo monta um `req` e um `res`
 * de mentira a partir do `Request` do Worker, chama o handler como
 * ele esta, e devolve a `Response` que o `res` acumulou. **Os handlers
 * continuam rodando na Vercel sem alteracao nenhuma** -- e e isso que
 * permite manter os dois lados no ar durante a travessia.
 *
 * Quem mexer aqui lembra: o contrato a imitar e o da Vercel, nao um
 * contrato novo. Toda diferenca entre este `res` e o de la vira um bug
 * que so aparece numa rota especifica, em producao.
 */
import atendimento from "../api/atendimento.js";
import checklist from "../api/checklist.js";
import documento from "../api/documento.js";
import financeiro from "../api/financeiro.js";
import fipe from "../api/fipe.js";
import foto from "../api/foto.js";
import funil from "../api/funil.js";
import importar from "../api/importar.js";
import perfil from "../api/perfil.js";
import placa from "../api/placa.js";
import proposta from "../api/proposta.js";
import veiculo from "../api/veiculo.js";
import { atenderFila, lerLeads, retomar, lembrar, insistir } from "../ia/atender.js";
import { avisarPrazos } from "../ia/lojistas.js";

const ROTAS = { atendimento, checklist, documento, financeiro, fipe, foto,
                funil, importar, perfil, placa, proposta, veiculo };

/* A Vercel entrega o corpo JA parseado quando o content-type diz JSON,
   e como texto quando nao diz. Os handlers contam com isso: nenhum
   deles chama `await req.json()`. */
async function corpoDe(request) {
  if (request.method === "GET" || request.method === "HEAD") return undefined;
  const tipo = request.headers.get("content-type") || "";
  const cru = await request.text();
  if (!cru) return undefined;
  if (tipo.includes("application/json")) {
    try { return JSON.parse(cru); } catch { return cru; }
  }
  return cru;
}

/* O `res` da Vercel, na parte que estes 12 arquivos usam. Guarda o que
   foi dito e so no fim vira `Response` -- porque `res.status()` e
   encadeavel e pode ser chamado antes de se saber o corpo. */
function resposta() {
  const cab = new Headers();
  let codigo = 200, corpo = null, pronto;
  const espera = new Promise((r) => { pronto = r; });
  const fim = () => pronto(new Response(corpo, { status: codigo, headers: cab }));
  const res = {
    status(n) { codigo = n; return res; },
    setHeader(k, v) { cab.set(k, Array.isArray(v) ? v.join(", ") : String(v)); return res; },
    getHeader(k) { return cab.get(k); },
    json(o) { if (!cab.has("content-type")) cab.set("content-type", "application/json; charset=utf-8"); corpo = JSON.stringify(o); fim(); return res; },
    send(x) {
      if (x != null && typeof x === "object" && !(x instanceof ArrayBuffer) && !ArrayBuffer.isView(x)) return res.json(x);
      corpo = x == null ? null : x; fim(); return res;
    },
    end(x) { if (x != null) corpo = x; fim(); return res; },
    redirect(n, url) { if (typeof n === "string") { url = n; n = 302; } codigo = n; cab.set("location", url); corpo = null; fim(); return res; },
  };
  return { res, espera };
}

export default {
  async fetch(request, env, ctx) {
    let u = new URL(request.url);
    /* O LINK DE CADA CARRO ANUNCIADO (0191): /c/<código> é a página e /c/<código>/<n>.jpg a foto, os dois montados
       pelo api/foto.js. O endereço curto é o que vai no anúncio; a rota interna fica escondida. */
    const anuncio = /^\/c\/([0-9a-f]{8})(?:\/(\d{1,2})\.jpg)?\/?$/i.exec(u.pathname);
    if (anuncio && (request.method === "GET" || request.method === "HEAD")) {
      const f = u.searchParams.get("f") || "";
      u = new URL(`/api/foto?recurso=${anuncio[2] ? "anuncio-foto" : "anuncio-pagina"}&c=${anuncio[1].toLowerCase()}` +
        (anuncio[2] ? `&n=${anuncio[2]}` : "") + (f ? `&f=${encodeURIComponent(f)}` : ""), u.origin);
    }
    const m = /^\/api\/([a-z]+)\/?$/.exec(u.pathname);
    // O que nao e /api/ e arquivo: index.html, assinar.html, verificar.html.
    /* HTML NUNCA FICA EM CACHE NA BORDA.
     *
     * O Cloudflare estava respondendo `cf-cache-status: HIT` para o
     * `index.html` e servindo a versão ANTERIOR depois de cada
     * publicação — por vezes por muitos minutos. O sintoma é o pior
     * possível: a tela parece quebrada ou a mudança parece não ter
     * sido feita, e quem está olhando conclui que o sistema regrediu.
     * Aconteceu três vezes em 05/10/2026, com o Derek e comigo, e as
     * três me fizeram caçar um bug que não existia.
     *
     * **A aplicação inteira é UM arquivo** (decisão 7): servir o
     * anterior é servir o sistema inteiro anterior. `no-store` custa
     * um download de 300 KB por abertura e vale cada byte.
     *
     * O resto dos arquivos continua cacheável — fonte, PDF e as
     * páginas públicas mudam raramente.
     */
    if (!m) {
      const r = await env.ASSETS.fetch(request);
      const tipo = r.headers.get("content-type") || "";
      if (!tipo.includes("text/html")) return r;
      const h = new Headers(r.headers);
      h.set("Cache-Control", "no-store, must-revalidate");
      return new Response(r.body, { status: r.status, statusText: r.statusText, headers: h });
    }

    const handler = Object.prototype.hasOwnProperty.call(ROTAS, m[1]) ? ROTAS[m[1]] : null;
    if (!handler) return Response.json({ erro: "Rota desconhecida." }, { status: 404 });

    /* Os segredos chegam pelo `env` do Worker; os handlers os leem em
       `process.env`. Sao valores do SERVIDOR, iguais para todo mundo --
       nada aqui e de usuario, entao copiar para o global nao repete o
       vazamento entre requisicoes que a decisao 9 proibe (aquele e
       sobre o TOKEN de quem chama, que continua vindo no cabecalho e
       sendo passado como argumento). */
    if (typeof process !== "undefined" && process.env) {
      for (const k in env) if (typeof env[k] === "string") process.env[k] = env[k];
    }

    const query = {};
    for (const [k, v] of u.searchParams) query[k] = v;
    const headers = {};
    for (const [k, v] of request.headers) headers[k.toLowerCase()] = v;

    /* erp.shinkai.com.br (23/11/2026): o domínio está na conta do Mateus, e um Worker de repasse lá chama este.
       Num repasse o `cf-connecting-ip` e o `request.cf` são do Worker de lá, não de quem acessa — e o IP e o
       local são evidência da assinatura eletrônica (decisão 42). O repasse manda os de verdade em `x-erp-ip` e
       `x-erp-geo`, e eles SÓ valem com o segredo combinado (`ERP_PROXY_SEGREDO`, o mesmo valor dos dois lados).
       Sem o segredo, os dois cabeçalhos são apagados: quem chama de fora não forja IP nenhum. */
    let geoDoRepasse = null;
    const segredoRepasse = env.ERP_PROXY_SEGREDO || "";
    if (segredoRepasse && headers["x-erp-proxy"] === segredoRepasse) {
      if (headers["x-erp-ip"]) headers["cf-connecting-ip"] = headers["x-erp-ip"];
      try { geoDoRepasse = JSON.parse(decodeURIComponent(headers["x-erp-geo"] || "")) || null; } catch { geoDoRepasse = null; }
    }
    delete headers["x-erp-proxy"]; delete headers["x-erp-ip"]; delete headers["x-erp-geo"];

    const req = {
      method: request.method, url: u.pathname + u.search, query, headers,
      body: await corpoDe(request), cookies: {},
      /* A geolocalização da borda, que no Cloudflare NÃO vem em
         cabeçalho. É evidência da assinatura eletrônica (decisão 42),
         e o `localDe` do api/documento.js a lê daqui. */
      cf: geoDoRepasse || request.cf || null,
      /* A PONTE DO WHATSAPP VIAJA COMO BINDING, NÃO COMO ENDEREÇO.
         Worker chamando outro Worker pelo `*.workers.dev` **não sai da
         borda**: o Cloudflare resolve internamente e devolve 404 sem
         que a outra ponta veja a requisição -- conferido em
         01/10/2026, com o tail do outro lado em silêncio enquanto o
         curl de fora respondia 200. O service binding é o caminho
         oficial, e de quebra não passa pela internet. */
      ponte: env.PONTE || null,
      /* O Workers AI, pelo mesmo caminho: o Whisper que transcreve o
         audio que o cliente manda (api/atendimento.js, lerMidias). Na
         Vercel nao existe, e la o audio fica sem leitura -- dito. */
      ai: env.AI || null,
      /* O CERTIFICADO A1 NA CONEXÃO COM A RECEITA (0138): a API nacional da NFS-e exige mTLS, e o
         certificado do cliente é um binding da Cloudflare (mtls_certificates), nunca um arquivo. */
      nfse: env.NFSE_MTLS || null,
    };

    const { res, espera } = resposta();
    try {
      const r = handler(req, res);
      // Handler que estoura DEPOIS de ja ter respondido nao pode virar
      // 500 por cima de uma resposta boa.
      if (r && typeof r.catch === "function") r.catch((e) => { console.error("handler:", String((e && e.stack) || e).slice(0, 400)); try { res.status(500).json({ erro: "Falha interna." }); } catch {} });
    } catch (e) {
      return Response.json({ erro: String((e && e.message) || e) }, { status: 500 });
    }
    // Handler que termina sem responder não pode deixar a conexão aberta para sempre.
    return Promise.race([espera, new Promise((r) => setTimeout(() => r(Response.json({ erro: "O servidor demorou demais." }, { status: 504 })), 100000))]);
  },

  /* O DESPERTADOR DA PONTE DO WHATSAPP (21/10/2026).
   *
   * Cada número é um container, e o container dorme depois de 15
   * minutos sem pergunta (`sleepAfter` na ponte). Dormindo, ele não
   * escuta o WhatsApp. O comentário da ponte dizia que "o cron do ERP
   * pergunta o estado a cada minuto" — e esse cron NUNCA EXISTIU. A
   * ponte parou em 15/10 de madrugada e só acordou em 21/10 às 21h,
   * quando alguém abriu a tela dos números. Foram seis dias sem conversa
   * nova, sem lead novo e sem agendamento lido, e a tela dizia
   * "conectado" o tempo todo, porque perguntar o estado é justamente o
   * que acorda o container.
   *
   * A cada cinco minutos, pergunta o estado de cada número que já leu o
   * QR. Cinco e não um: o sono é de quinze, e se o Cloudflare reiniciar
   * o container no meio, o que se perde são no máximo cinco minutos — o
   * WhatsApp reentrega o que chegou nesse intervalo quando a sessão
   * volta, como se viu na própria recuperação de 21/10.
   *
   * A lista vem de `wa_canais_para_acordar()` (0072), pela chave
   * anônima: o cron não tem usuário, e a chave de serviço continua
   * confinada (decisão 9). */
  /* E A FLÁVIA ATENDENDO (22/10/2026, decisão 64): o cron passou a
   * rodar a cada MINUTO por causa dela — o cliente que escreve não
   * espera cinco. A falha de uma tarefa não derruba as outras. */
  async scheduled(evento, env, ctx) {
    /* TUDO EM TODA VOLTA, e não "de cinco em cinco minutos": o cron do
     * Cloudflare PULA minutos (em 23/10, das 11h00 às 11h13, rodou em 9
     * dos 14), e a leitura presa ao minuto 2 rodou uma vez em meia hora.
     * As três só fazem trabalho quando há o que fazer: a fila sai vazia,
     * a leitura só pega conversa com mensagem nova, e o despertador são
     * cinco perguntas de estado. */
    await Promise.all([
      atenderFila(env).catch((e) => console.error("flavia:", String((e && e.message) || e).slice(0, 200))),
      lerLeads(env).catch((e) => console.error("leitura:", String((e && e.message) || e).slice(0, 200))),
      despertar(env).catch((e) => console.error("despertador:", String((e && e.message) || e).slice(0, 200))),
      // A Flávia procurando quem não veio (0084): no máximo uma por volta,
      // e o banco decide se é hora.
      retomar(env).catch((e) => console.error("retomada:", String((e && e.message) || e).slice(0, 200))),
      // Os lembretes do agendado, véspera e dia (0177): um por volta, e o banco decide qual e se é hora.
      lembrar(env).catch((e) => console.error("lembrete:", String((e && e.message) || e).slice(0, 200))),
      // O follow-up de quem parou de responder (0180): um por volta, e o banco decide qual conversa e se é hora.
      insistir(env).catch((e) => console.error("follow-up:", String((e && e.message) || e).slice(0, 200))),
      // Os lembretes de prazo de transferência aos lojistas (0092): um
      // por volta, e o banco decide se é hora e se está ligado.
      avisarPrazos(env).catch((e) => console.error("lojistas:", String((e && e.message) || e).slice(0, 200))),
      // Os juros dos investidores e sócios (0158): no aniversário de cada um (e no fim do mês, o do sócio)
      // o título a pagar ou o juro capitalizado nasce sozinho. Duas vezes por hora basta.
      jurosInvestidores(env).catch((e) => console.error("juros:", String((e && e.message) || e).slice(0, 200))),
    ]);
  },
};

async function jurosInvestidores(env) {
  if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY || !env.IA_SEGREDO) return;
  if (new Date().getUTCMinutes() % 30 > 2) return;
  const hoje = new Date(Date.now() - 3 * 3600000);
  const comp = (d) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`;
  const antes = new Date(Date.UTC(hoje.getUTCFullYear(), hoje.getUTCMonth() - 1, 1));
  for (const c of [comp(antes), comp(hoje)]) {
    const r = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/fin_juros_gerar`, {
      method: "POST", signal: AbortSignal.timeout(20000),
      headers: { apikey: env.SUPABASE_ANON_KEY, Authorization: `Bearer ${env.SUPABASE_ANON_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ p_comp: c, p_segredo: env.IA_SEGREDO }),
    });
    if (!r.ok) console.error("juros:", c, r.status, (await r.text()).slice(0, 150));
  }
}

async function despertar(env) {
    if (!env.PONTE || !env.PONTE_SEGREDO || !env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) return;
    const r = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/wa_canais_para_acordar`, {
      method: "POST", signal: AbortSignal.timeout(15000),
      headers: { apikey: env.SUPABASE_ANON_KEY, Authorization: `Bearer ${env.SUPABASE_ANON_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ p_segredo: env.IA_SEGREDO || "" }),
    });
    if (!r.ok) { console.error("despertador: não li os números", r.status); return; }
    const canais = (await r.json().catch(() => [])) || [];
    await Promise.all(canais.map(async (c) => {
      const canal = typeof c === "string" ? c : c && c.wa_canais_para_acordar;
      if (!canal) return;
      try {
        // Com prazo: container que não responde não pode segurar o cron
        // inteiro (23/10/2026, das 11h19 em diante não rodou mais nada).
        const p = await env.PONTE.fetch(`https://ponte/estado?canal=${encodeURIComponent(canal)}`,
          { headers: { "x-ponte-segredo": env.PONTE_SEGREDO }, signal: AbortSignal.timeout(20000) });
        if (!p.ok && p.status !== 503) console.error("despertador:", canal, p.status);
      } catch (e) { console.error("despertador:", canal, String((e && e.message) || e).slice(0, 150)); }
    }));
}
