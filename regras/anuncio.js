/* A PÁGINA DE UM CARRO ANUNCIADO (0191, 30/11/2026). O Derek: "precisa ter um link individual de cada carro pra
 * poder anunciar. a pessoa olha o link e depois chama no whats".
 *
 * /c/<código> é montada aqui, no servidor, e não numa página estática: o WhatsApp, o Facebook e o Instagram leem as
 * tags `og:` do HTML para desenhar a prévia do link (foto, título, preço), e robô não roda JavaScript. As fotos saem
 * por /c/<código>/<n>.jpg — o caminho do bucket leva a placa (decisão 6), e o link público não leva.
 *
 * Mora fora de `api/` (o teto de 12 funções); é o `api/foto.js` que a chama. Todo texto que vem do banco passa por
 * `esc`. Nada de placa, pedida, custo ou dono: só o que a função `particular_anuncio` devolve. */
const esc = (t) => String(t == null ? "" : t).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const brl = (n) => (n == null ? "" : Number(n).toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 }));
const bonito = (t) => String(t || "").toLowerCase()
  .replace(/(^|[\s(/-])([a-zà-ú]{3,})/g, (m, a, b) => a + b.charAt(0).toUpperCase() + b.slice(1))
  .replace(/\b(gm|vw|bmw|byd|caoa|jac|kia|ram|rs|gt|gti|gts|tsi|tfsi|cvt|dsg|ltz|lt|ls|lx|ex|exl|sx|xei|gli|hb20|suv|4x4|4x2)\b/gi, (m) => m.toUpperCase());
const ano = (c) => (c.ano_fabricacao && c.ano_modelo && c.ano_fabricacao !== c.ano_modelo ? `${c.ano_fabricacao}/${c.ano_modelo}` : String(c.ano_modelo || c.ano_fabricacao || ""));
const km = (c) => (c.km ? `${Number(c.km).toLocaleString("pt-BR")} km` : "");
const aut = (c) => /aut|cvt|dsg|tiptronic|s-tronic/i.test(`${c.cambio || ""} ${c.carro || ""}`);
const foneZap = (t) => { let d = String(t || "").replace(/\D/g, ""); if (!d) return ""; if (d.length <= 11) d = `55${d}`; return d; };

function paginaAnuncio(d, { codigo, f, site }) {
  const c = d.carro || {};
  const nome = `${bonito(c.carro)} ${ano(c)}`.trim();
  const q = f ? `?f=${encodeURIComponent(f)}` : "";
  const link = `${site}/c/${codigo}${q}`;
  const n = Math.max(0, Number(c.n_fotos) || 0);
  const foto = (i) => `${site}/c/${codigo}/${i}.jpg${q}`;
  const loja = d.loja || "Carros à venda";
  const linhas = [["Ano", ano(c)], ["KM", km(c)], ["Câmbio", c.cambio || (aut(c) ? "Automático" : "")], ["Combustível", c.combustivel], ["Cor", c.cor]]
    .filter((x) => x[1]);
  const opc = (c.opcionais || []).filter((o) => o && o !== "Básico");
  const abaixo = c.fipe && c.preco && Number(c.preco) < Number(c.fipe);
  const zap = foneZap(d.whats);
  const msg = `Olá! Vi o anúncio do ${nome} por ${brl(c.preco)} e quero saber mais: ${link}`;
  const zapLink = zap ? `https://wa.me/${zap}?text=${encodeURIComponent(msg)}` : "";
  const descricao = [brl(c.preco), km(c), c.cambio, d.cidade].filter(Boolean).join(" · ");
  const fotos = Array.from({ length: n }, (_, i) => foto(i + 1));
  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
<title>${esc(nome)} · ${esc(brl(c.preco))} · ${esc(loja)}</title>
<meta name="description" content="${esc(descricao)}" />
<link rel="canonical" href="${esc(link)}" />
<meta property="og:type" content="product" />
<meta property="og:title" content="${esc(nome)} · ${esc(brl(c.preco))}" />
<meta property="og:description" content="${esc(descricao)}. Chame no WhatsApp." />
<meta property="og:url" content="${esc(link)}" />
${n ? `<meta property="og:image" content="${esc(foto(1))}" />
<meta property="og:image:type" content="image/jpeg" />` : ""}
<meta property="og:site_name" content="${esc(loja)}" />
<meta name="twitter:card" content="summary_large_image" />
<style>
  :root { --roxo:#6D1B9E; --tinta:#1B1725; --mute:#625C6E; --linha:#E5E0EB; --fundo:#F6F4F9; --verde:#128C4A; --verde-claro:#E4F5EC; --claro:#F3EAF9 }
  * { box-sizing: border-box } [hidden] { display: none !important }
  body { margin: 0; background: var(--fundo); color: var(--tinta); font: 15px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; -webkit-text-size-adjust: 100%; padding-bottom: calc(84px + env(safe-area-inset-bottom)) }
  .topo { background: var(--roxo); color: #fff }
  .caixa { max-width: 880px; margin: 0 auto; padding: 0 16px }
  .topo .caixa { display: flex; align-items: center; gap: 10px; padding-top: 12px; padding-bottom: 12px }
  .topo a { color: #fff; text-decoration: none; font-size: 13.5px; margin-left: auto; opacity: .9 }
  .logo { width: 30px; height: 30px; border-radius: 8px; background: #fff; color: var(--roxo); display: grid; place-items: center; font-weight: 800 }
  .galeria { position: relative; background: #111; aspect-ratio: 4/3; max-height: 70vh; margin: 0 auto; max-width: 880px }
  .galeria img { width: 100%; height: 100%; object-fit: contain; display: block }
  .seta { position: absolute; top: 50%; transform: translateY(-50%); width: 44px; height: 44px; border-radius: 50%; border: 0; background: rgba(255,255,255,.88); font-size: 26px; cursor: pointer }
  .seta.e { left: 10px } .seta.d { right: 10px }
  .cont { position: absolute; left: 10px; bottom: 10px; color: #fff; background: rgba(0,0,0,.55); border-radius: 6px; padding: 2px 8px; font-size: 12.5px }
  .minis { display: flex; gap: 6px; overflow-x: auto; padding: 8px 16px; background: #1b1820; max-width: 880px; margin: 0 auto }
  .minis button { flex: none; width: 72px; height: 54px; border: 2px solid transparent; border-radius: 6px; padding: 0; overflow: hidden; cursor: pointer; background: #333 }
  .minis button.sel { border-color: #fff } .minis img { width: 100%; height: 100%; object-fit: cover }
  .det { display: grid; gap: 14px; padding-top: 16px; padding-bottom: 20px }
  h1 { font-size: clamp(21px, 5vw, 28px); line-height: 1.2; margin: 0; text-wrap: balance }
  .preco { font-size: 30px; font-weight: 800; letter-spacing: -.01em }
  .preco small { display: block; font-size: 13px; font-weight: 400; color: var(--mute); letter-spacing: 0 }
  .selo { display: inline-block; background: var(--verde-claro); color: var(--verde); font-weight: 700; font-size: 12.5px; border-radius: 6px; padding: 3px 9px }
  .tabela { display: grid; grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); gap: 8px }
  .tabela div { background: #fff; border: 1px solid var(--linha); border-radius: 10px; padding: 8px 10px }
  .tabela b { display: block; font-size: 11.5px; color: var(--mute); font-weight: 600; text-transform: uppercase; letter-spacing: .04em }
  .opc { display: flex; flex-wrap: wrap; gap: 6px } .opc span { background: var(--claro); color: #4E1172; border-radius: 999px; padding: 3px 10px; font-size: 13px }
  .chamar { background: #fff; border: 1px solid var(--linha); border-radius: 12px; padding: 14px; display: grid; gap: 8px }
  .chamar h2 { margin: 0; font-size: 15.5px }
  .chamar input[type=text], .chamar input[type=tel] { font: inherit; border: 1px solid var(--linha); border-radius: 10px; padding: 10px 12px; width: 100% }
  .chamar label { display: flex; gap: 8px; align-items: flex-start; font-size: 13px; color: var(--mute) }
  .btn { font: inherit; font-size: 15px; font-weight: 700; border-radius: 10px; padding: 11px 14px; border: 0; background: var(--roxo); color: #fff; cursor: pointer }
  .escondido { position: absolute; left: -9999px; width: 1px; height: 1px; overflow: hidden }
  .aviso { font-size: 13.5px } .aviso.bom { color: var(--verde) } .aviso.ruim { color: #B3261E }
  .mais { color: var(--roxo); font-weight: 600; text-decoration: none }
  .barra { position: fixed; left: 0; right: 0; bottom: 0; background: #fff; border-top: 1px solid var(--linha); padding: 10px 16px calc(10px + env(safe-area-inset-bottom)); z-index: 5 }
  .barra .caixa { display: flex; align-items: center; gap: 12px; padding: 0 }
  .barra .p { font-weight: 800; font-size: 18px; white-space: nowrap }
  .zap { flex: 1; display: inline-flex; align-items: center; justify-content: center; gap: 8px; background: #25D366; color: #0B3B1F; font-weight: 800; text-decoration: none; border-radius: 12px; padding: 13px 14px; font-size: 16px }
  footer { color: var(--mute); font-size: 12.5px; padding: 8px 0 24px }
  :focus-visible { outline: 3px solid #F2B705; outline-offset: 2px }
</style>
</head>
<body>
<div class="topo"><div class="caixa"><div class="logo" aria-hidden="true">V</div><b>${esc(loja)}</b><a href="/carros${q}">Ver todos os carros →</a></div></div>
<div class="galeria">
  ${n ? `<img id="img" src="${esc(fotos[0])}" alt="${esc(nome)} — foto 1" />` : ""}
  <button class="seta e" id="ant" aria-label="Foto anterior"${n > 1 ? "" : " hidden"}>‹</button>
  <button class="seta d" id="prox" aria-label="Próxima foto"${n > 1 ? "" : " hidden"}>›</button>
  <span class="cont" id="cont">${n ? `1 de ${n}` : "sem foto"}</span>
</div>
${n > 1 ? `<div class="minis" id="minis">${fotos.map((u, i) => `<button data-i="${i}" class="${i ? "" : "sel"}" aria-label="Foto ${i + 1}"><img loading="lazy" src="${esc(u)}" alt="" /></button>`).join("")}</div>` : ""}
<main class="caixa det">
  <div>
    <h1>${esc(nome)}</h1>
    <div class="preco">${esc(brl(c.preco))}${c.fipe ? `<small>FIPE ${esc(brl(c.fipe))}</small>` : ""}</div>
    ${abaixo ? `<span class="selo">Abaixo da FIPE</span>` : ""}
  </div>
  <div class="tabela">${linhas.map((x) => `<div><b>${esc(x[0])}</b>${esc(x[1])}</div>`).join("")}</div>
  ${opc.length ? `<div class="opc">${opc.map((o) => `<span>${esc(o)}</span>`).join("")}</div>` : ""}
  <p style="margin:0;color:var(--mute)">Aceitamos financiamento. Chame no WhatsApp para tirar dúvidas e agendar uma visita${d.cidade ? ` em ${esc(d.cidade)}` : ""}.</p>
  <form class="chamar" id="form" novalidate>
    <h2>Prefere que a gente te chame?</h2>
    <input id="nome" type="text" autocomplete="name" placeholder="Seu nome" />
    <input id="fone" type="tel" autocomplete="tel" inputmode="tel" placeholder="WhatsApp com DDD" />
    <div class="escondido" aria-hidden="true"><input id="site" type="text" tabindex="-1" autocomplete="off" /></div>
    <label><input id="ok" type="checkbox" /> Autorizo a loja a falar comigo pelo WhatsApp ou telefone sobre este carro.</label>
    <button class="btn" type="submit" id="enviar">Quero que me chamem</button>
    <div id="aviso" class="aviso" aria-live="polite"></div>
  </form>
  <a class="mais" href="/carros${q}">Ver os outros carros da loja</a>
  <footer>${esc(loja)} · Preço e disponibilidade podem mudar sem aviso. Fotos do próprio carro.</footer>
</main>
${zapLink ? `<div class="barra"><div class="caixa"><span class="p">${esc(brl(c.preco))}</span><a class="zap" href="${esc(zapLink)}" target="_blank" rel="noopener">Chamar no WhatsApp</a></div></div>` : ""}
<script>
(function () {
  var fotos = ${JSON.stringify(fotos).replace(/</g, "\\u003c")}, i = 0;
  var img = document.getElementById("img"), cont = document.getElementById("cont"), minis = document.getElementById("minis");
  function ver(k) {
    if (!fotos.length) return; i = (k + fotos.length) % fotos.length;
    img.src = fotos[i]; img.alt = ${JSON.stringify(nome).replace(/</g, "\\u003c")} + " — foto " + (i + 1); cont.textContent = (i + 1) + " de " + fotos.length;
    if (minis) Array.prototype.forEach.call(minis.children, function (b, j) { b.className = j === i ? "sel" : ""; if (j === i && b.scrollIntoView) b.scrollIntoView({ block: "nearest", inline: "center" }); });
  }
  var a = document.getElementById("ant"), p = document.getElementById("prox");
  if (a) a.onclick = function () { ver(i - 1); }; if (p) p.onclick = function () { ver(i + 1); };
  if (minis) minis.addEventListener("click", function (e) { var b = e.target.closest("[data-i]"); if (b) ver(Number(b.getAttribute("data-i"))); });
  document.addEventListener("keydown", function (e) { if (e.key === "ArrowRight") ver(i + 1); if (e.key === "ArrowLeft") ver(i - 1); });
  var x0 = null;
  if (img) { img.addEventListener("touchstart", function (e) { x0 = e.touches[0].clientX; }, { passive: true });
    img.addEventListener("touchend", function (e) { if (x0 == null) return; var d = e.changedTouches[0].clientX - x0; if (Math.abs(d) > 40) ver(i + (d < 0 ? 1 : -1)); x0 = null; }); }
  var q = new URLSearchParams(location.search), utm = {};
  ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"].forEach(function (k) { if (q.get(k)) utm[k] = q.get(k); });
  if (q.get("fbclid")) utm.clique = "facebook"; else if (q.get("gclid")) utm.clique = "google";
  document.getElementById("form").addEventListener("submit", function (e) {
    e.preventDefault();
    var av = document.getElementById("aviso"), nome = document.getElementById("nome").value.trim(), fone = document.getElementById("fone").value.replace(/\\D/g, "");
    if (nome.length < 2) { av.className = "aviso ruim"; av.textContent = "Diga o seu nome."; return; }
    if (fone.length < 10) { av.className = "aviso ruim"; av.textContent = "Digite o WhatsApp com DDD."; return; }
    if (!document.getElementById("ok").checked) { av.className = "aviso ruim"; av.textContent = "Marque a autorização para a gente poder te chamar."; return; }
    var b = document.getElementById("enviar"); b.disabled = true; av.className = "aviso"; av.textContent = "Enviando…";
    fetch("/api/foto?recurso=vitrine-publica", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ f: ${JSON.stringify(f || "")}, nome: nome, telefone: fone, carro_id: ${JSON.stringify(c.id || null)}, utm: utm, site: document.getElementById("site").value }) })
      .then(function (r) { return r.json().then(function (x) { return { ok: r.ok, x: x }; }); })
      .then(function (r) { if (!r.ok) throw new Error(r.x.erro || "Não consegui enviar."); av.className = "aviso bom"; av.textContent = "Pronto! Vamos te chamar em breve no WhatsApp."; })
      .catch(function (err) { av.className = "aviso ruim"; av.textContent = err.message || "Não consegui enviar. Tente de novo."; })
      .then(function () { b.disabled = false; });
  });
})();
</script>
</body>
</html>`;
}

function paginaNaoAchada({ f }) {
  const q = f ? `?f=${encodeURIComponent(f)}` : "";
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Carro não disponível</title><style>body{margin:0;font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;background:#F6F4F9;color:#1B1725;display:grid;place-items:center;min-height:100vh;padding:16px;text-align:center}a{color:#6D1B9E;font-weight:700}</style></head>
<body><div><h1 style="font-size:22px">Este carro não está mais anunciado</h1><p>Ele pode ter sido vendido. Veja os outros carros da loja.</p><p><a href="/carros${q}">Ver os carros à venda</a></p></div></body></html>`;
}

module.exports = { paginaAnuncio, paginaNaoAchada };
