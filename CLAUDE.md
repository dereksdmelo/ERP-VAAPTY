# CLAUDE.md

Orientação para o Claude Code trabalhar neste repositório.

## O que é

A Vaapty compra carros de pessoa física e repassa para uma rede de
lojistas. Este sistema é a ferramenta que o negociador usa no celular
durante o atendimento presencial: consulta a placa, monta a ficha do
veículo, registra as rodadas de negociação e gera as duas saídas que
alimentam a rede — o descritivo do WhatsApp e o JSON do Shinkai.

Em produção-leve. Uma página estática mais doze funções de servidor na
Vercel, com login por papel e Postgres no Supabase. Desde 16/09/2026 o
atendimento inteiro sincroniza entre o celular e o computador do
negociador (decisão 44); o que ainda depende de um botão é o bloco de
dados do cliente — ver PENDENCIAS.md.

```
index.html                       aplicação inteira (React 18 + Babel via CDN, sem build)
api/placa.js                     GET  — Placa Fipe: ?placa=, ?acao=cota, ?acao=desvalorizacao
api/veiculo.js                   POST /api/veiculo — grava a ficha · GET — as 20 últimas
api/foto.js                      POST/GET/PATCH/DELETE — imagens no Storage
api/documento.js                 POST/GET — registro dos documentos gerados
api/perfil.js                    GET  — quem sou eu; para gerente, a equipe
                                 ?recurso=config — URL e chave anônima (sem login)
                                 ?recurso=config-loja — nome da IA e horários da loja
api/financeiro.js                área restrita: lançamentos, DRE, carros, folha
api/atendimento.js               GET/POST/PATCH — a lista do CRM
                                 ?recurso=indicacoes — os leads da etapa E
                                 ?recurso=lead — pré-vendas e agendamentos
api/proposta.js                  GET/POST/PATCH/DELETE — ofertas dos lojistas
api/funil.js                     GET  — a aba PIPELINE: fluxo → venda por origem
api/importar.js                  POST — traz a planilha do CRM para o banco
api/fipe.js                      GET  — tabela FIPE oficial, para conferência
api/checklist.js                 GET/PUT — o check list digital do negócio
                                 ?recurso=ponte — o que a ponte do WhatsApp manda (sem login)
                                 ?recurso=wa — a tela do QR, pelo token do gerente
workers/ponte-whatsapp/          a ponte do WhatsApp: Worker + container com Baileys
ia/flavia.js                     a IA de atendimento: prompt e regras (decisão 60)
ia/base-atendimento-lead.md      a base dela: o que deu certo com a Ana e a Camila
documentos.js                    CÓPIA MORTA: o que roda é o bloco colado no index.html
supabase/migrations/*.sql        esquema do banco, versionado
PENDENCIAS.md                    o que está em aberto e o que destrava cada coisa
```

Sem `package.json`, de propósito: nenhuma função usa biblioteca. O
Supabase é chamado pela API REST (PostgREST) com `fetch`. Manter assim
— dependência nova precisa de uma boa razão.

**Teto de 12 funções.** O plano Hobby da Vercel não aceita mais que isso
por deploy, e o build **falha inteiro** quando passa — foi o que
aconteceu com o arquivo 13. **Hoje são 12 — o teto.** Antes de criar arquivo novo
em `api/`, conte.** O corte que funcionou foi juntar por fonte: tudo que
fala com a Placa Fipe mora em `api/placa.js`, atrás de `?acao=`.

## Rodar e publicar

**DUAS PUBLICAÇÕES AO MESMO TEMPO: A MAIS VELHA PODE VENCER.** Em
05/10/2026 três commits foram ao ar em poucos minutos — dois meus e um
de outra sessão trabalhando no mesmo repositório — e **o que ficou
servindo foi o PRIMEIRO dos três**, levando embora o trabalho dos
outros dois. Cada push dispara uma Action, elas correm em paralelo, e
**quem termina por último ganha**, mesmo sendo o commit mais antigo.

**Não há erro em lugar nenhum**: as três Actions passam, o `git log`
está certo, o arquivo local está certo. O único sintoma é o usuário
dizer *"voltou como antes"* — foi assim que o Derek percebeu.

O remédio é `concurrency` com `cancel-in-progress` no workflow: chegou
push novo, a corrida em andamento é derrubada, e o que fica no ar é
sempre o último commit. **Quem publicar à mão enquanto uma Action roda
corre o mesmo risco** — confira o que está servindo depois, não só o
que o deploy respondeu.

**O HTML NÃO PODE FICAR EM CACHE NA BORDA, e isso custou três
investigações.** O Cloudflare respondia `cf-cache-status: HIT` para o
`index.html` e servia a versão ANTERIOR depois de cada publicação, por
vezes por mais de cinco minutos. O sintoma é o pior possível: a mudança
parece não ter sido feita, ou a tela parece ter regredido — em
05/10/2026 isso enganou o Derek uma vez ("não está filtrando") e a mim
duas, caçando bugs que não existiam.

**A aplicação inteira é UM arquivo** (decisão 7): servir o anterior é
servir o sistema inteiro anterior.

São duas peças, e **uma sozinha não resolve**: o Worker devolve o HTML
com `no-store`, e o `run_worker_first` do `wrangler.jsonc` manda o `/`
passar pelo Worker — sem ele o Cloudflare serve o arquivo estático
**antes** de chamar o Worker, e o cabeçalho nunca é aplicado. Medido
depois: a publicação passou a chegar ao navegador em **2 segundos**.
O resto dos arquivos continua cacheável.


```bash
vercel dev
```

```bash
vercel --prod
```

Três variáveis de ambiente (Vercel → Settings → Environment Variables,
e um `.env` local para o `vercel dev`):

| variável | usada por |
|----------|-----------|
| `PLACAFIPE_TOKEN` | `api/placa.js` (placa, cota e desvalorizômetro) |
| `SUPABASE_URL` | todas as funções de dados |
| `SUPABASE_ANON_KEY` | `api/config.js` e as chamadas ao banco |
| `SUPABASE_SERVICE_KEY` | só `api/foto.js`, e só para o Storage |
| `ANTHROPIC_API_KEY` | `api/atendimento.js?recurso=tatica` — opcional; sem ela a leitura por IA fica desligada e as táticas por expressão seguem |
| `IA_MODELO` | opcional; padrão `claude-haiku-4-5-20251001`. Trocar de modelo não precisa de deploy |
| `IA_JANELA` | opcional; padrão 2500 caracteres do fim da conversa. É o que se paga por leitura |
| `SHINKAI_API_KEY` | `api/foto.js?recurso=shinkai` — sem ela o envio ao Shinkai fica desligado e a tela cai no JSON copiado |
| `SHINKAI_ORIGEM` | opcional; padrão `vaapty-joinville` |
| `PONTE_SEGREDO` | `api/atendimento.js?recurso=ponte` e o Worker da ponte — **o mesmo valor dos dois lados**; sem ele a ponte não entra e a tela do QR não abre |
| `TURN_URL`, `TURN_USUARIO`, `TURN_SENHA` | opcionais; o retransmissor de áudio para quando a conexão direta do "ouvir a mesa" não fecha (decisão 45). Sem elas vai só o STUN, que resolve a maioria das redes — e a tela diz quando não resolveu |

**Nenhuma delas, fora a anônima, pode chegar ao navegador** — é essa a razão de as
funções em `api/` existirem em vez de o `index.html` chamar os serviços
direto. A chave de serviço do Supabase é a mais grave: ela passa por
cima do RLS, então quem a tiver lê e escreve a tabela inteira. Em
`api/veiculo.js` todo texto que volta ao cliente passa por `limpar()` e
nada é escrito em log. Qualquer mudança que faça um segredo cruzar para
o cliente está errada.

## O trilho: método APONTE

O atendimento não é um formulário livre; é uma trilha de oito etapas
(`ETAPAS`, [index.html:155](index.html:155)) que segue o método APONTE
da casa, com duas paradas operacionais no meio:

| id | etapa | o que trava a conclusão (`etapaConcluida`, [index.html:166](index.html:166)) |
|----|-------|------------------------------|
| `A` | Abordagem positiva | hora de chegada, tempo combinado |
| `P` | Pesquise o cliente e o carro | motivo, pretensão, decisor presente |
| `O` | Ofereça uma demonstração envolvente | mostrou o processo e um testemunhal |
| `PUB` | Ficha, descritivo e lançamento | ficha completa **e** carro lançado |
| `ESP` | Espera das propostas (15 min) | cronômetro iniciado |
| `N` | Negocie e neutralize objeções | ao menos uma rodada registrada |
| `T` | Tome a iniciativa e feche | aceite final e valor fechado |
| `E` | Estenda o relacionamento | avaliação no Google ou indicações |

`PUB` e `ESP` não são letras do APONTE — são o lançamento e a espera,
que existem porque é onde o atendimento realmente quebra. A navegação
entre etapas é livre (o negociador pode pular), o que trava é a
saída, não o passo.

## Decisões

### 1. O gate: descritivo travado até a ficha fechar

O descritivo e o JSON do Shinkai só ficam copiáveis quando `faltando()`
retorna vazio ([index.html:143](index.html:143)): os dez itens de
`OBRIGATORIOS` ([index.html:137](index.html:137)) preenchidos — com regra
própria para os dois compostos, os quatro pneus classificados e ao menos
um opcional marcado — mais ao menos uma foto.

**Por quê:** ficha incompleta no grupo dos lojistas gera rodada de
perguntas, e cada rodada custa tempo com o cliente sentado na mesa. O
custo de barrar é do negociador; o custo de deixar passar é da rede
inteira.

**Como é feito:** `liberado` ([index.html:356](index.html:356)) desabilita
os dois botões de copiar e derruba a opacidade do bloco para 0.45; o
painel no topo de `PUB` lista nominalmente o que falta. Não existe
"copiar assim mesmo".

**"Básico" existe porque o gate estava empurrando para a mentira.**
Ele pede ao menos um opcional marcado; num carro pelado o negociador
tinha que marcar algo falso para liberar o descritivo. Pedido do Derek
em 17/09/2026. **Ele e "Completo" se excluem** (`OPOSTOS`) — carro não
é completo e básico ao mesmo tempo, e mandar os dois produziria uma
ficha que se contradiz na mão do lojista. **"Básico" não chega ao
Shinkai** — não há chip para ele lá, e opcional sem chip é descartado em
silêncio (decisão 47). O par continua valendo aqui, que é onde ele foi
pedido: ele existe para o gate não empurrar o negociador para a mentira.

**A lição é maior que o chip:** gate que não tem como ser satisfeito
com a verdade não protege nada — ele treina a equipe a preencher
qualquer coisa. Quem acrescentar exigência nova pergunta antes qual é a
resposta honesta de quem não tem o que preencher.

Ao mexer aqui: um campo novo só é obrigatório se entrar em
`OBRIGATORIOS` **com rótulo legível** — o rótulo é o que aparece na
lista de pendências. Campo obrigatório sem rótulo bom deixa o
negociador adivinhando.

### 2. Três camadas de observação

O mesmo carro é descrito em três níveis, e o destino de cada um é
diferente:

| camada | campo | destino |
|--------|-------|---------|
| Positivos | `positivos` | lojista (JSON, `oferta.pontos_positivos`) |
| Ressalvas | `ressalvas` | lojista (descritivo **e** JSON) |
| Internas | `internas` | ninguém fora da loja |

**Por quê:** ressalva omitida vira devolução e queima a confiança da
rede; observação interna ("cliente aceita menos", "está apertado")
vazada para o lojista destrói a posição de negociação da Vaapty. São
riscos opostos, então são campos separados — não um campo de
observação com disciplina de quem digita.

**Como é feito:** `gerarDescritivo()` ([index.html:227](index.html:227))
imprime apenas `ressalvas`, uma linha por bullet. `internas` não é
referenciada ali em nenhuma hipótese. Na UI o campo interno tem fundo
próprio (`#FBF7FD`) e o rótulo diz o destino em vez do nome do campo.

**Cuidado ao mexer:** no `payloadShinkai()` ([index.html:250](index.html:250))
o texto interno viaja sob a chave `interno`, separado de `oferta` e
`veiculo`. A separação existe no formato, mas nada no código impede
quem consome o JSON de exibir esse bloco. Enquanto o Shinkai for a
plataforma da casa, tudo bem; se o mesmo payload passar a ir para
lojista, `interno` precisa sair antes.

Hoje `positivos`, `lataria` e `mecanica` estão no payload mas **não têm
campo na tela** — saem sempre vazios. É lacuna de UI, não decisão.

### 3. Câmbio antes da versão FIPE

Na busca por placa, o negociador escolhe o câmbio (Manual / Automático /
Todos) **antes** de escolher entre as versões FIPE devolvidas.

**Por quê:** a Placa Fipe devolve várias versões candidatas e o câmbio é
o que quase sempre separa as empatadas — Onix LTZ manual R$ 51.371
contra automático R$ 55.188. Escolher a versão errada contamina o valor
FIPE, que contamina o POR, que contamina a negociação inteira. O câmbio
é a única informação que o negociador tem na mão (está no carro, na
frente dele) e que a base não entrega confiável.

**Como é feito:** `filtrarPorCambio()` ([index.html:74](index.html:74))
casa o nome da versão contra `RX_AUT` / `RX_MEC`. **Se o filtro zerar a
lista, devolve a lista inteira** — filtro que esconde tudo é pior que
filtro nenhum, porque o negociador acha que o carro não existe na base.
`cambioBusca` já entra preenchido com o câmbio da ficha
([index.html:316](index.html:316)), e a versão escolhida grava o câmbio
de volta na ficha ([index.html:328](index.html:328)).

`alertaDispersao()` ([index.html:80](index.html:80)) avisa quando as
versões restantes variam mais de R$ 2.000 entre si: sinal de que o
câmbio não bastou e alguém precisa abrir o documento.

**Quando a Placa Fipe devolve um carro que não é o da placa** (12/11/2026): o
resultado diz para qual placa ela respondeu (e se veio da consulta guardada do
mês, com "consultar de novo"), e "Não é nenhum destes carros" põe só a placa na
ficha e manda escolher o carro na tabela FIPE oficial ou digitar em "Completar
a ficha" — o atendimento não trava. Só a última consulta vale (`buscaVez`): a
resposta atrasada de uma busca anterior não cai por cima.

**Quando a Placa Fipe não tem o carro (27/11/2026, o André Bruno com o Grand Siena OZK2H76).** Ela responde
"Dados do veículo não foram encontrados" (código 763) com a conta em dia, e a tela mostrava só essa frase, pequena.
Agora esse caso (`naoAchou`: 422 sem assinatura nem limite) abre o mesmo aviso do limite: conferir a placa, preencher
pelo documento e pegar o valor em "Conferir na tabela FIPE". E ano fora de 1950 até o ano que vem + 1 não é gravado
(`anos()` no `api/veiculo.js`): a ficha dele tinha o ano-modelo 22015.

### 4. Cache mensal da consulta de placa

O plano atual da Placa Fipe dá **20 consultas por dia**. O valor FIPE
muda uma vez por mês. Consultar a mesma placa duas vezes no mesmo mês é
cota queimada à toa — daí a decisão de cachear a consulta por mês.

**Estado real do código:** `api/placa.js` ([api/placa.js:60](api/placa.js:60))
define `Cache-Control: public, max-age=0, s-maxage=86400` — 24 h na
borda da Vercel, **zero no navegador**, apesar do comentário ao lado
falar em 30 dias. Não há cache no cliente: `consultarPlaca()`
([index.html:62](index.html:62)) chama o endpoint direto, sem consultar o
`window.storage`.

Para o mensal valer de verdade faltam duas coisas: subir o `s-maxage`
para a janela do mês e guardar o resultado por placa no `localStorage`
com a data de referência FIPE. Enquanto isso não existe, a proteção real
da cota é o contador no cabeçalho, que fica laranja com 3 ou menos
consultas restantes.

**Desde 03/11/2026 a consulta é guardada no mês, no banco (0101).** O
`s-maxage` era da Vercel; no Cloudflare, em `workers.dev`, nada era
guardado, e a cota de 20 acabou ao meio-dia com placas repetidas.
`placa_cache` tem uma linha por placa e mês, lida e gravada só por
funções que exigem o `IA_SEGREDO` (a resposta traz o chassi e a rota
não tem login). `?nova=1` força consultar de novo. Quando a cota acaba,
o servidor devolve `limite: true` e a tela manda para a tabela FIPE
oficial, que não tem limite, em vez de repassar o "fale com o suporte"
deles.

`/api/cota` é livre — o endpoint `getquotas` da Placa Fipe não desconta
consulta, então pode ser chamado no carregamento e depois de cada busca.

### 5. Gravação no banco: uma ficha por placa em avaliação

`POST /api/veiculo` não cria uma linha por clique. Antes de inserir, ele
procura linha com a **mesma placa e status `em_avaliacao`**; se achar,
faz `PATCH` nela.

**Por quê:** o negociador salva a ficha, volta, corrige o KM, salva de
novo. Sem isso, o mesmo carro apareceria três vezes na lista e ninguém
saberia qual é a boa. A chave é (placa, em_avaliacao) e não a placa
sozinha porque o mesmo carro pode voltar meses depois — aí é atendimento
novo, linha nova.

Não há índice único cobrindo essa regra: são duas requisições
(`select` e depois `insert`/`patch`), então dois aparelhos salvando a
mesma placa no mesmo segundo criam duas linhas. Aceitável enquanto um
atendimento é de um negociador; se virar problema, o conserto é um
índice único parcial em `veiculo (placa) where status = 'em_avaliacao'`.

**Update não apaga o que a tela não mandou.** `status` e
`fipe_consultada_em` ficam de fora do `PATCH` — quem corrige o KM não
reconsultou a FIPE nem mudou o carro de etapa. E `somenteEnviadas()`
descarta toda coluna cuja origem não veio no corpo, olhando o mapa
`FONTE`: sem isso, cada salvamento zeraria `renavam`, que tem coluna e
ainda não tem campo. **Coluna nova exige entrada em `FONTE`** — sem ela
a coluna nunca é gravada.

**Mapeamento tela → coluna** (`paraColunas()`, [api/veiculo.js:77](api/veiculo.js:77)),
onde os formatos não batem:

| tela | banco | conversão |
|------|-------|-----------|
| `ano` `"2019/2020"` | `ano_fabricacao`, `ano_modelo` | corta no `/`; valor sozinho vale pelos dois |
| `pneus[4]` `"Novo"…` | `pneu_de/dd/te/td` | enum `estado_pneu`, minúsculo e sem acento |
| `opcionais[]` | `opcionais text[]` | direto |
| `positivos`, `ressalvas` (texto multilinha) | `pontos_positivos`, `ressalvas_lojista` `text[]` | quebra por linha |
| `internas` | `observacoes_internas` | direto |
| `modelo` | `marca_modelo` | nome diferente |
| `fipe`, `por` | `fipe_valor`, `valor_por` | `decimal()` aceita `51371`, `51.371` e `51.371,50` |

O recorte do que sai da tela é `fichaParaBanco()`
([index.html:262](index.html:262)) — só campos de veículo, nada do
atendimento. O mapeamento nome → coluna mora no servidor; a tela não
conhece nome de coluna.

**Sem destino hoje:** `negociador` e `pretensao` não têm coluna na 0001,
e `renavam` tem coluna mas não tem campo na tela. Quem for resolver: os
dois primeiros pedem migração nova, o terceiro é só UI.

### 6. Fotos: sobem na hora e não ficam no aparelho

A imagem é comprimida, sobe para o bucket `fotos-veiculo` e some do
`localStorage` assim que o servidor confirma. O caminho é
`{placa}/{timestamp}-{aleatório}.jpg`.

**Por quê:** data URL de 12 fotos estoura a cota do `localStorage` e
some quando o negociador troca de aparelho. E foto de carro de cliente
não tem por que ficar guardada em celular de ninguém.

**A ordem obrigatória:** a ficha vai ao banco **antes** das fotos —
é o `veiculo_id` que dá destino ao upload, e é dele que
`api/foto.js` tira a placa que nomeia a pasta. Foto tirada antes disso
fica `aguardando` e sobe sozinha assim que a ficha é salva.

**Desde 24/10/2026 não há botão: a ficha grava sozinha** quando fica
completa, e de novo a cada mudança (o Derek: *"não precisa ter essa
parte do banco"*). A régua é a mesma do botão (`podeSalvar`), só
depois de `pronto` (decisão 44), e o corpo que falhou não é tentado de
novo até a ficha mudar. Na mesma leva saiu o "Lancei o carro na
plataforma": **enviar ao Shinkai é lançar** (`shinkaiEm` fecha o PUB e
põe o atendimento em "aguardando"), e sem chave do Shinkai, copiar o
descritivo lança. Pela mesma régua — *"uma coisa a menos para ticar"* —
a prova social conta qualquer gesto nas avaliações, a cautelar conta a
autorização impressa e a avaliação do Google conta o link copiado ou
aberto (o QR continua no tique, porque a leitura dele não chega aqui).

**A foto não espera a ficha inteira (28/10/2026).** O André Bruno:
*"às vezes seleciona as fotos e não vai, e às vezes vai"*. Ia quando a
ficha já estava completa; fotografado antes de classificar os pneus ou
marcar os opcionais, ficava em "Aguarda" — e o aviso mandava apertar um
"salvar" que tinha saído quatro dias antes. Agora, com foto esperando e
placa válida, a linha do `veiculo` nasce só com o que já está
preenchido (campo vazio não vai, então nada em branco cai por cima do
banco) e as fotos sobem; a ficha completa grava por cima depois, na
mesma linha. **E a posição ocupada não derruba a foto**: com o celular
e o computador no mesmo carro, as duas telas pediam a mesma `ordem` e o
índice único da 0002 recusava a segunda ("Falhou", chave duplicada) —
o `api/foto.js` passou a pôr a recusada depois da última.

**Até 40 fotos, e celular e computador juntos (28/10/2026).** O Derek:
*"preciso colocar mais do que 12 fotos. bem mais"* e *"preciso usar ao
mesmo tempo no celular e no computador"*. Três coisas mudaram por causa
dos dois pedidos juntos:

- **A capa é a menor ordem, e trocá-la muda UMA linha** (`{capa: id}`
  no PATCH: a escolhida vira a menor menos um). Renumerar todas eram
  duas idas ao banco por foto — 80 numa troca, além do teto de
  subrequisições do Worker. Apagar também não renumera: buraco na
  ordem não muda quem vem antes de quem. **A ordem pode ser negativa**;
  as duas voltas do reordenar estacionam em −1.000.000 por isso.
- **A lista se relê de 15 em 15 s com a aba à vista**, não só ao voltar
  o foco: o computador na mesa nunca perde o foco enquanto o celular
  fotografa lá fora. E o aparelho que abriu antes de a ficha existir
  pergunta pelo id dela no mesmo ritmo — sem o id, não lista nada.
- **Foto que voltou do aparelho ao abrir nasce "aguardando"**, não
  "erro": sobe sozinha. Antes cada uma pedia um "Tentar".

**Consequência no gate:** a gravação **não** exige foto
(`podeSalvar`, [index.html:531](index.html:531)) — se exigisse, nada
subiria nunca, porque a foto precisa do id que só o salvamento cria. O
gate do descritivo continua exigindo foto, só que agora conta as que
estão **no servidor** (`enviadas`), não as que estão no aparelho.

**Falha não perde imagem:** upload que quebra marca a foto como `erro`
e mantém o data URL no aparelho, com botão "Tentar". A chave
`vaapty:fotos` só é apagada quando não sobra nenhuma pendente.

**A mesma foto não entra duas vezes, e foto parada sobe sozinha
(0116, 07/11/2026).** O relato: *"fica carregando 'aguarda' e não vai…
seleciona só uma foto e vai várias… seleciona muitas e dá erro"*. Havia
28 grupos de fotos repetidas no banco. Agora o `api/foto.js` grava o
SHA-256 da imagem (`foto.hash`, índice único por veículo) e devolve a que
já existe em vez de criar outra — cobre o duplo clique, a reabertura que
reenvia e a mesma foto escolhida duas vezes. Na tela: cada envio tem
prazo de 25 s (pendurado não segura a fila; 90 s era espera demais, o
Derek), a foto que falha tenta de novo sozinha até quatro vezes, a 3, 6
e 9 s, e muitas fotos são comprimidas e enviadas
uma de cada vez (`createObjectURL` em vez de ler tudo na memória). As
repetidas de antes foram apagadas no mesmo dia, a pedido do Derek: 49
cópias em 17 carros, achadas pelo MD5 do arquivo no Storage (o `eTag`
de `storage.objects`), ficando em cada grupo a de menor ordem (a capa).

**Nada fica órfão:** se a linha na tabela `foto` falhar depois do
upload, `api/foto.js` apaga o arquivo do bucket antes de devolver erro.
No DELETE a ordem é inversa — arquivo primeiro, linha depois — para que
repetir a chamada convirja em vez de deixar linha apontando para arquivo
que não existe.

**Reordenar é em duas voltas.** A 0002 cria índice único em
`foto (veiculo_id, ordem)` para evitar duas capas. Ele não é
`deferrable`, então mandar a terceira foto para a posição 0 esbarra em
quem ainda está lá. O `PATCH` estaciona todas em ordens negativas e só
depois grava as finais. **Quem mexer nessa rotina precisa manter as duas
voltas** — um laço simples de update quebra na primeira troca de capa.

**O bucket é privado** e limita 5 MB por arquivo; `MAX_BYTES` repete o
mesmo número para que o erro venha da nossa função, com mensagem
legível, em vez de vir do Storage. O bucket aceita jpeg, png e webp;
`api/foto.js` aceita **só JPEG**, conferindo os magic bytes, porque é o
que `comprimir()` produz.

**Apagar o veículo deixa arquivo para trás.** O `on delete cascade` da
0002 limpa as linhas de `foto`, não os objetos do Storage. Hoje não há
tela que apague veículo; quando houver, ela precisa varrer o bucket
antes.

### 7. Documentos: o original é o bloco colado, não o arquivo

`documentos.js` está na raiz e **ninguém o carrega** — não há
`<script src>` apontando para ele. O que roda é o bloco
`===== documentos =====` dentro do `index.html`. Editar o arquivo da
raiz não muda uma vírgula na tela.

**Por quê:** foi decisão do Derek em 26/08/2026, para manter o original
como referência. O risco é evidente e por isso está anotado nos dois
lugares — no topo do arquivo morto e no topo do bloco vivo. Quem for
mexer no texto de um contrato precisa acertar o alvo na primeira
tentativa.

**Uma diferença em relação ao arquivo:** o `brl()` de lá virou
`brlDoc()` aqui. Os dois existiam com regras diferentes — o do
`index.html` cortava os centavos (desde 05/11/2026 não corta mais: o
Derek, *"não está levando em conta os centavos, não pode"*; o banco
sempre os guardou, era a tela que arredondava, e os campos de custo e de
preço pedido abriam o valor arredondado), o do documento imprime
`____________` quando não há valor — e duas declarações do mesmo nome no
mesmo escopo do Babel derrubam a aplicação inteira, não só o documento.

**O texto jurídico é o da casa.** Em 27/08/2026 o Derek mandou os
papéis assinados e eu transcrevi: termo de vinculação, pré-contrato e
autorização de vistoria saíram do rascunho. **Não invente cláusula, não
mude número, não "melhore" redação** — o que está no código é o que o
cliente assina, e divergir do papel cria dois contratos diferentes.
Mudança passa pelo jurídico da Vaapty.

Duas coisas que ficaram fiéis ao original de propósito: a cláusula
quinta do termo termina em dois pontos e a enumeração não aparece na
folha; e os valores de perícia cautelar (R$ 390,00) e consulta veicular
(R$ 90,00) estão no texto assinado. Corrigir por conta própria seria
pior que reproduzir o que está em vigor.

**"Valor ajustado para venda" é a CONTRAPROPOSTA do cliente**, não o
extrato que a loja imprimiu. São números diferentes e o papel é
assinado por ele: sair o valor ofertado ali coloca o número errado no
contrato. A ordem é `rodada.contra` → `valorFechado` → `impresso`, e a
tela avisa quando cai no último.

**O número entra como a pessoa digitou (03/11/2026).** O Derek: *"preenchi
o valor que o cliente fechou e ficou em branco quando cliquei pra
imprimir"*. `brlDoc` usava `Number()`: "45.000,00" e "R$ 45.000" saíam
em branco, e "45.000" saía **R$ 45,00** — no papel que o cliente assina.
`numDoc` lê como o `numeroBR` (vírgula é decimal, ponto em grupos de três
é milhar), e vale para todos os documentos e para o KM. No mesmo dia o
pré-contrato passou a trazer o valor por extenso (`valorPorExtenso`, o do
recibo) e a data do dia, que eram linhas para a caneta — o texto da
cláusula não mudou, só o branco foi preenchido.

**O extrato nunca coube no registro (0107).** O enum `tipo_documento`
da 0003 não tinha `extrato_ofertas`, `extrato_revisao` nem
`contrato_final`: todo extrato ficava "fora do banco", e só apareceu em
03/11/2026, quando a tela passou a mostrar o erro.

**Não se imprime documento com campo vazio.** Nome, CPF, RG e endereço
do cliente (colunas da 0007) travam os botões enquanto faltarem. Papel
com lacuna volta para ser preenchido depois, e é assim que contrato
acaba assinado pela metade. O bloco que pede esses dados aparece na
Negociação e no Fechamento.

**Renavam saiu dos documentos.** Ficava sempre em branco porque não há
campo na tela. Volta quando houver — e, pela decisão do Derek, só
interessa quando o carro fecha de verdade.

**Estado de React usado fora do componente que o declara passa pelo
Babel e quebra na tela.** Em 15/09/2026 um `const [perdendo, …]` foi
parar na tela de indicações enquanto o `setPerdendo()` ficou no funil
de leads: a transpilação não reclamou, e a **Pré-vendas abriu em
branco** — `ReferenceError: perdendo is not defined`, visível só no
console. Transpilar não é testar; **antes de dar uma tela por pronta,
abrir nela logado** (decisão 24). `ferramentas-escopo.js` varre o
arquivo procurando esse caso: `node ferramentas-escopo.js`. Ele acusa
quatro falsos positivos conhecidos — `setC`, `setV`, `setL` em
`ContratoDoNegocio` e `setComp` em `Cabecalho` — que são props.

**O formulário do cliente é expressão JSX, não componente.** Componente
declarado dentro de outro vira tipo novo a cada render: o React remonta
o formulário e **o campo perde o foco a cada tecla digitada**. Quem
transformar `blocoCliente` em `<BlocoCliente/>` reintroduz isso.

**E por ser expressão, ele é avaliado na hora da declaração** — não sob
demanda como um componente. Tudo que ele lê (`podeImprimir`,
`faltamCliente`) precisa estar declarado **acima** dele. Declarar
depois dá `ReferenceError` a cada render e **a tela do atendimento para
de abrir**, sem erro visível na lista. Já aconteceu uma vez.

### 15. O check list virou registro, não papel

O check list era uma folha que o negociador preenchia, o cliente
completava com os dados bancários e o administrativo conferia depois.
Agora é linha no banco (0008), **uma por atendimento** — daí o `unique`
em `atendimento_id` e o upsert em cima dele. Ele é o resumo do negócio,
não um evento que se repete como o documento impresso.

**Duas mãos preenchem, e o carimbo é do servidor.** Quando qualquer
item do administrativo é marcado, `api/checklist.js` grava
`adm_conferido_por` e `adm_conferido_em` a partir do token — o cliente
não escolhe esses valores. Sem isso, "conferido" não responde a
pergunta que importa quando algo dá errado: conferido por quem.

**A via impressa espelha o digital.** `checkList(f, cl)` marca no papel
o que está marcado no sistema; sem check list salvo, sai com as caixas
vazias e continua servindo como formulário.

**Dado bancário agora fica guardado.** Conta e chave PIX são dado
sensível ao ponto de fraude: quem tiver acesso desvia pagamento. A RLS
da 0008 é o que separa isso de um vazamento, e a tela avisa para
conferir o favorecido antes de salvar. **A conversa com o jurídico
sobre retenção continua pendente** — ver PENDENCIAS.md.

**A janela precisa abrir no clique.** `abrirDocumento()` é chamado antes
de qualquer `await` em `gerarDocumento()`
([index.html:755](index.html:755)): pop-up disparado depois de um await
é bloqueado pelo navegador. Quem inverter essa ordem quebra a impressão
em silêncio.

**A impressão não pode congelar o sistema (17/11/2026).** O negociador
imprimia o extrato, voltava à aba do sistema para pôr o CPF e o campo
não aceitava; para tirar o termo de aceite, atualizava a página. A janela
nascia de `window.open("")` com o documento escrito nela: as duas abas
dividem o processo, e o `print()` da janela do documento para o
JavaScript das DUAS enquanto a caixa de impressão está aberta — conferido
no Chrome, com um contador parado na aba de origem. Agora `abrirDocumento`
abre o documento num endereço blob com `noopener` (outro processo) e a
impressão sai de lá. Sem a janela de volta (decisão 8), o bloqueio de
pop-up é deduzido: se a aba continua à vista e com foco 1,5 s depois,
aparece "O documento não abriu? Abrir o documento". **Quem voltar a
escrever o documento numa janela aberta daqui e chamar `print()` nela
reabre isto.** Desde 22/11/2026 o recibo e o DANFSe do financeiro também
saem por `abrirDocumento`, depois do `await`; quando a espera faz o
navegador bloquear, o aviso "O documento não abriu?" dá o link.

**O protocolo liga papel e banco.** Ele é gerado dentro do HTML, no
rodapé, e `extrairProtocolo()` o tira de lá por regex — assim as funções
de documento continuam devolvendo só o HTML, como no arquivo original.
Se o rodapé mudar de texto, o protocolo passa a ser nulo, e o registro
perde a única coisa que o amarra à folha impressa.

**O mesmo protocolo é o mesmo papel (04/11/2026).** O documento
impresso antes de a ficha do carro existir era registrado depois, sem o
texto — e o celular e o computador registravam cada um a sua cópia: o
MGX1133 ficou com o mesmo pré-contrato três vezes, nenhuma com conteúdo,
e sem o id na ficha o termo não tinha link de assinatura. Agora o POST
de `api/documento.js` devolve a linha que já existe para (veículo,
protocolo); o registro tardio guarda o id; a união dos registros da
ficha (decisão 44) não perde o id que um lado soube depois; e, com placa
válida, imprimir cria a linha do veículo na hora (o caminho da foto),
para o documento ir inteiro. **O gerente exclui documento** pelo check
list de documentações (o de assinatura, não), e lá só a via mais recente
de cada item aparece — as antigas ficam recolhidas.

**O anexo troca de tipo sem reenviar** (PATCH em `?recurso=anexo`): a
CNH que subiu como "Outro" vira "CNH do contratante", e no check list o
papel solto vai para o item certo ("pôr em…").

**O contrato de aceite sai com o check list (04/11/2026).** O desconto
de um vidro corrigido no check list não chegava ao contrato: o atendimento
só recebia o check list ao abrir e ao salvar, e o valor do contrato era o
"valor fechado" da etapa T. Agora toda mudança chega ao atendimento, a aba
relê o banco ao voltar a ficar à vista, e o valor bruto é o do check list
quando há os dois — a tela avisa quando eles não batem.

**O check list salva sozinho** (12/11/2026, o Derek: *"tem acontecido de não
salvar os dados, em várias etapas, diversas vezes"* — os dados bancários do
Grand Siena digitados e perdidos). Era o único bloco do atendimento que
dependia do botão. Agora grava 1,5 s depois de parar de digitar
(`ChecklistDigital`, `gravarRef`); o que foi digitado durante a gravação fica na
tela e vai na volta seguinte; sair da página com algo por gravar faz o
navegador perguntar. O botão continua, para quem quer ter certeza.

**Duas telas no mesmo check list não se apagam mais (17/11/2026, o Derek: *"um problema muito sério, precisa ser
resolvido de uma vez por todas"*).** O check list gravava o formulário INTEIRO a cada mudança, e a tela aberta antes
gravava os campos vazios dela por cima do que a outra tinha digitado (o Onix do Wivaldo, o Clio do Pedro Ramos). Agora é
a regra de três pontas da decisão 44: `baseRef` guarda o que o banco tinha da última conversa, sobe SÓ o campo que esta
tela mudou (o `api/checklist.js` grava só as chaves que recebe), o líquido ao cliente vai só quando um número mudou aqui,
e de 15 em 15 s o banco é relido — campo não tocado aqui passa a mostrar o do banco. O "corrigir e reemitir" do
administrativo (`ContratoDoNegocio`) também manda só o que corrigiu. **Quem voltar a mandar o check list inteiro
reabre isto.**

**Cada geração é uma linha.** Segunda via é evento novo, com protocolo
novo: é assim que se sabe quantas vias existem circulando. Por isso a
0003 não tem índice único.

**Documento gerado antes de a ficha ir ao banco** entra no registro
quando o veículo é salvo, mas **sem o conteúdo** — o HTML não fica no
aparelho. Sabe-se que existiu, não o que dizia. Na prática o Lançamento
vem antes da Negociação, então é caso de borda.

### 8. Preço de mercado: link pronto, não raspagem

Na etapa P, abaixo da consulta de placa, um campo editável monta a busca
e cinco botões abrem o anúncio em cada canal (`CANAIS`,
[index.html:165](index.html:165)).

**Por quê link e não raspagem:** o número que interessa é o preço
*pedido* nos anúncios, e ele muda todo dia. Raspar site de classificado
quebra sozinho e ainda esbarra em bloqueio de robô. Abrir a busca pronta
custa um toque e mostra o dado vivo.

**Os sete canais foram conferidos um a um** em 27/08/2026 com
HYUNDAI/I30, num navegador de verdade — o navegador de teste é barrado
por detecção de robô, e foi por isso que a primeira versão caiu em
busca do Google.

| canal | formato |
|-------|---------|
| OLX | `?q=` texto livre |
| Webmotors | `/carros/estoque/{marca}/{modelo}` |
| iCarros | `/comprar/usados/{marca}/{modelo}` |
| Mercado Livre | `carros.mercadolivre.com.br/{marca}/{modelo}/` |
| Marketplace | `/marketplace/search/?query=` (localiza sozinho) |
| KBB | `/sp/marcas/{marca}/` — só a marca |
| AutoAvaliar | `tabela.autoavaliar.com.br` — consulta pública |

**Os canais são de duas famílias, e a tela separa as duas** porque
medem coisas diferentes:

- **anúncio** (OLX, Webmotors, iCarros, Mercado Livre, Marketplace) é o
  que o dono **pede**. Teto, não referência.
- **tabela** (KBB, AutoAvaliar) é o que o mercado **pratica**. A FIPE é
  média de varejo; o KBB é o varejo praticado; a **tabela AutoAvaliar é
  o repasse entre lojistas** — a ponta que a Vaapty vende, e por isso a
  que mais se aproxima do POR.

**KBB para na marca** porque o modelo lá fica sob a carroceria
(`/hatchback/i30/`), que a FIPE não devolve.

**A tabela AutoAvaliar fica em subdomínio próprio**, e isso me enganou
uma vez: `autoavaliar.com.br/tabela-auto-avaliar/` é página de produto e
pede login; a consulta de verdade é `tabela.autoavaliar.com.br`, pública,
com marca, modelo, ano, versão e estado. **O Derek corrigiu.**

**Não dá para chegar lá com o carro já escolhido**, e não por falta de
tentativa: a página **ignora parâmetro de URL** (testei `carBrand`,
`carModel`, `year` — todos os campos vêm vazios) e o resultado passa por
**reCAPTCHA**. Automatizar isso seria burlar proteção anti-robô. O que a
tela faz é mostrar os três valores a selecionar ao lado do botão, para o
negociador não ter que lembrar.

**Chaves na Mão ficou de fora**: não responde a nenhum padrão e devolve
"página não encontrada". Link quebrado na frente do cliente é pior que
canal a menos — e agora seria pior ainda, porque travaria a etapa. O
iCarros, aliás, **ignora `?q=`** e cai na home genérica. **Quem mexer
aqui confere o resultado antes de publicar.**

**Desde 24/10/2026 basta abrir UM canal** (o Derek: *"abrir qualquer
item da pesquisa de mercado deve deixar ficar verde"*) — `mercadoVisto`.
O contador continua, e o título de cada etapa diz o que falta
(`faltaNaEtapa`, que precisa concordar com `etapaConcluida`). O que
vem abaixo é a regra de antes, e vale pelo raciocínio dos canais.

**A etapa P só fechava depois de abrir todos os canais.** É regra de
processo pedida pela casa: o negociador tem que ter visto o preço
anunciado antes de sentar. `faltamCanais()` conta só os canais que
**têm endereço** para o carro em questão — exigir clique em link
inexistente travaria o atendimento. O botão "abrir todos" marca apenas
o que o navegador realmente abriu; dar por visto o que foi bloqueado
liberaria a etapa sem ninguém ter olhado.

Os três de caminho precisam de marca e modelo **separados**, e por isso
`escolherVersao()` guarda `marca` e `modeloCurto` na ficha. Em ficha
preenchida à mão, caem para o primeiro e o segundo token de `modelo` —
o que erra em marca de duas palavras (Land Rover, Alfa Romeo). Nesse
caso o botão some, em vez de levar a um link quebrado.

**O termo é derivado, não o nome da FIPE.** `termoMercadoPadrao()`
tira motor e câmbio do nome ("CHEVROLET ONIX HATCH LTZ 1.4 8V FlexPower
5p Mec." não acha nada) e deixa marca, modelo, versão e ano. O campo é
editável porque nenhuma heurística acerta todo nome, e o negociador sabe
o que procurar.

**Preço anunciado é teto, não referência** — está escrito na tela, e
precisa continuar escrito. Anúncio é o que o dono pede, não o que o
carro vende.

**`noopener` não vai nas features do `window.open`.** Por
especificação, `window.open(url, alvo, "noopener")` devolve **sempre
`null`** — mesmo tendo aberto a aba. O "abrir todos" usava isso, então
as sete abas abriam na cara do negociador e a tela dizia que o
navegador tinha bloqueado todas, sem marcar nenhuma como vista: a
etapa P não fechava nunca. O Derek viu em 11/09/2026 ("quando clica em
abrir todos fica tudo ok aqui"). A mesma proteção se consegue cortando
`j.opener` depois de abrir, e aí a referência que diz se abriu
continua vindo. **Quem detecta bloqueio de pop-up pelo retorno do
`window.open` não pode pedir `noopener` na mesma chamada.**

### 9. Login: o navegador fala pelo usuário, não pela chave de serviço

Até a 0004 as funções em `api/` usavam a `SUPABASE_SERVICE_KEY` para
tudo. Ela passa por cima da RLS, então as políticas eram decoração.
Com o login isso inverte: o navegador entra pelo Supabase Auth, guarda
o token, e cada chamada a `api/` o envia. As funções **repassam esse
token ao PostgREST** — e aí a RLS decide de verdade.

**Quem valida o token é o banco.** `tokenDe()` só confere o formato do
cabeçalho; verificar assinatura aqui seria reimplementar, sem
biblioteca, o que o PostgREST já faz. Token falso volta 401 de lá.

**O token não pode virar variável de módulo.** As funções da Vercel
reaproveitam a instância entre requisições: duas chamadas simultâneas
trocariam de usuário. Por isso `cabecalhos(tok, ...)` recebe o token
como argumento em vez de lê-lo de um escopo compartilhado. **Quem
"simplificar" isso para uma variável global cria vazamento entre
usuários** — e é o tipo de bug que não aparece em teste com uma pessoa.

**O Storage é a exceção.** A 0002 criou o bucket privado sem política
em `storage.objects`, então o token de usuário não abre nem para ler.
`api/foto.js` mantém a chave de serviço **só para o Storage**
([api/foto.js:56](api/foto.js:56)); o banco continua indo pelo usuário.
Quem protege é a ordem: toda ida ao Storage acontece depois de uma
consulta ao banco feita pelo usuário — se a RLS não devolver a linha,
a função para antes de tocar no arquivo. Se um dia houver política em
`storage.objects`, esta exceção sai.

**Várias abas, uma sessão (24/10/2026).** O Supabase troca o
`refresh_token` a cada renovação, e cada aba guarda a sessão na
memória: a aba atrasada renovava com a chave velha, levava recusa e
apagava a sessão guardada — a de todas as abas. `renovarSessao` relê a
sessão guardada antes de renovar e antes de desistir, e só apaga se
ela for a mesma que foi recusada. O defeito existia desde o login, e
apareceu quando `fetchAut` passou a renovar também no "JWT expired"
que vinha como 500.

**Sessão morta renova uma vez.** O token dura uma hora. Em vez de
vigiar relógio, `fetchAut()` deixa o 401 acontecer, renova e repete.
Falhou de novo, é sessão morta: derruba para a tela de login.

**Conta sem perfil ativo enxerga tela de espera, não erro.** A RLS não
devolve nem a própria linha de `perfil` para quem está inativo — o que
sem tratamento viraria uma tela vazia inexplicável. `api/perfil.js`
devolve `liberado: false` nesse caso, e o App mostra "acesso ainda não
liberado".

**`/api/placa` (placa, cota e desvalorizômetro) exige login desde 16/11/2026**, com a mesma conferência do
`api/fipe.js` (`sessaoValida`: o banco confirma o token e que a conta tem acesso). Antes era aberto, e quem
descobrisse a URL queimava a cota diária da Placa Fipe.

**O cadastro público está DESLIGADO (16/11/2026).** Uma conta de fora, "redteam.probe.vaapty", se cadastrou de
madrugada pela tela de entrada. Não viu nada (nasceu sem acesso, e foi apagada), mas qualquer um conseguia ter
conta. Agora a tela de entrada não tem "Criar conta", o "Allow new users to sign up" está desligado no Supabase, e o
login nasce só pelo "+ Adicionar pessoa" do gerente, pela API de administração (`novaPessoa` no `api/perfil.js`: o
gerente é conferido pelo token dele ANTES de a chave de serviço entrar, para uma chamada só — a ordem do "gerar
senha", decisão 38). **Quem religar o cadastro público reabre a porta.**

**A auditoria de 16/11/2026 (0161).** O verificador do Supabase não acusou erro (nenhuma tabela sem RLS); das 60
funções que a chave anônima executa, todas exigem segredo de servidor ou token de link, menos `proximo_recibo`, que
agora pede o financeiro. A simulação por papel (`set local role authenticated` + `request.jwt.claims` no editor SQL,
contando linhas por tabela) mostrou que: a conta desativada vê só o próprio perfil, a agenda e a presença — **e por
isso a checagem de login das rotas que custam (placa, fipe, tática) filtra `ativo=eq.true`**; o negociador não vê
nada do financeiro nem as fichas de colaborador; mas lia o check list (conta e PIX) de 33 de 39 atendimentos, porque
603 de 731 atendimentos não têm `negociador_id` e "sem dono" valia como "de todos". Agora `e_dono_do_atendimento`
decide pelo id ou, sem ele, pelo NOME do negociador contra o do login/meta. **O mesmo "sem dono = de todos" ainda
vale em `mensagem`, `escuta_sessao` e `negociacao_viva`** — o conserto de fundo é o atendimento nascer com o
`negociador_id` (o "Chegou" da pré-venda), e está em PENDENCIAS.md.

### 10. O atendimento é o dono; a ficha é filha dele

Até a etapa 3 o sistema era **um** atendimento por aparelho, no
`localStorage`. Agora a tela de entrada é a lista (`CRM`), e o fluxo
APONTE roda dentro de um atendimento escolhido.

**As chaves do `localStorage` passaram a ter o id junto** —
`vaapty:at:<id>`, `vaapty:fotos:<id>`, `vaapty:veiculo:<id>`. Sem isso,
abrir o segundo carro sobrescreveria a ficha do primeiro. **Quem
adicionar chave nova precisa fazer o mesmo.**

**O `veiculo` ganhou `atendimento_id`,** e é ele que passa a ser a
chave do "uma ficha por atendimento" no `api/veiculo.js`. Antes a chave
era (placa, em_avaliacao); com atendimento, o mesmo carro pode voltar
no mesmo dia por outro atendimento, e são duas linhas — o que a chave
antiga impediria.

**E traz o que o negociador já digitou (03/11/2026).** A ficha do carro
só grava completa (decisão 43), e até lá a lista mostrava "—" no FIPE, na
placa e no KM — o Tiago preenchia e nada mudava; com placa digitada
errada ("RMV620") a ficha nunca gravava. Agora o `EMBUTIDO` traz da
`negociacao_viva` a placa, o modelo, o ano, o KM, o FIPE e a pretensão
(`veiculoDaLinha`, `pretensaoDaLinha`), usados enquanto não há
`veiculo`. A RLS da 0033 só deixa o dono e o gerente lerem isso; se o
banco recusar a leitura, cai na de antes (`EMBUTIDO_BASE`). **A pretensão
passou a gravar no atendimento**, 2 s depois de digitada: era só da
ficha, e a lista, o funil e a linha do CRM liam a coluna vazia.

**A lista traz veículo e propostas na mesma consulta**, pelo
`select=*,veiculo(...),proposta(...)` do PostgREST. Uma ida ao banco em
vez de três, e o cartão já mostra placa e melhor proposta. Isso depende
do PostgREST enxergar as chaves estrangeiras — se um dia a lista vier
sem `veiculo`, é aí que se olha primeiro.

**`negociador_id` aponta para `perfil`, não para `negociador`.** São
duas tabelas com as mesmas pessoas e ids diferentes: `perfil` é quem
tem login (0004), `negociador` é o cadastro de metas (0010). A tela de
novo atendimento oferece a lista do CADASTRO — é ela que tem todo
mundo, inclusive quem não tem login — e gravava aquele id no campo,
violando a chave estrangeira: **o atendimento não abria.**

**O erro era invisível para quem testava, e é por isso que durou.** Ele
só acontece quando o nome escolhido existe no cadastro. O perfil do
dono chama-se "dereksdmelo", que não está lá, então o campo nascia
vazio e caía no id dele; para o ANDRÉ BRUNO, que tem o mesmo nome nas
duas tabelas, o efeito preenchia o campo sozinho e o insert estourava —
12/09/2026, com o cliente na frente dele.

**O negociador da Abordagem é o do atendimento (03/11/2026).** O
Sinvaldo estava com ANDRÉ BRUNO na lista (o "Chegou" da pré-venda) e
MARCOS dentro: o campo da Abordagem era só da ficha. Agora trocar ali
grava `negociador_nome` no atendimento (e o `negociador_id` quando o nome
é o de quem está logado), e quando os dois discordam a Abordagem mostra
os dois nomes com um botão para cada lado.

**O vínculo só existe quando dá para saber o perfil.** Quem escolhe o
próprio nome tem o dele na mão; escolhendo o nome de outra pessoa, vai
só o NOME — que é como os 89 atendimentos importados já vivem, e o que
a régua do mês (decisão 22) sabe ler. **Perder o vínculo é bem menos
grave que recusar o atendimento.** `idDePerfil()` confere no servidor
nos três caminhos (POST, PATCH e o "chegou" do lead), porque a tela
acertar é conveniência, não controle.

**O vínculo entre cadastro e login existe: `negociador.perfil_id`**
(estava na 0010 e nunca foi preenchido). Desde 24/10/2026 a tela de
Equipe o usa: cada pessoa é UMA ficha — acesso e meta juntos —, num
organograma por setor (Gestão em cima; Administrativo, Pré-vendas
e Negociação embaixo; `QuadroEquipe`, `CartaoPessoa`). Pedido do
Derek: *"a equipe com as metas e os acessos deve ser a mesma coisa…
cada colaborador no seu quadrado"*. **Nome igual não liga sozinho**:
a ficha aparece junta com "mesmo nome — ligar o login à meta", e a
ligação só vale com o clique — a mesma régua do `shinkai_nome` (0044),
onde a tradução entre dois mundos virou cadastro em vez de adivinhação.

**Clicar na pessoa abre a FICHA DO COLABORADOR (0079)**: dados do
documento, PIX e conta, contrato (tipo, início, desligamento e motivo)
e os papéis anexados (RG/CNH, comprovante, contrato de prestação de
serviços). Pedido do Derek, *"isso vai ajudar a ligar com a parte de
pagamento de equipe no financeiro"* — por isso a ficha aponta para a
pessoa da folha (`fin_funcionario_id`), e "pôr na folha" a cria lá.
**É uma ficha por pessoa, não por cadastro**: `colaborador` aponta para
o login, a meta e a folha, sem repetir nenhum. **Só financeiro e
gerente leem** (`e_financeiro()`): CPF e conta de funcionário vazados
viram fraude. Os arquivos vão para `documentos-veiculo/equipe/`, pelo
`api/foto.js` (decisão 9). **Desligar não tira o acesso sozinho** — a
data pode ser futura —; o botão ao lado faz isso quando for a hora.

**O gerente cria o login, já liberado** ("+ Adicionar pessoa", e "+
criar login" no cartão de quem só tem meta). Pedido do Derek em
24/10/2026: *"gerar o login pra eles, sem necessidade de eles gerarem…
ou pelo menos deixar o e-mail pré-autorizado, e depois eles entram e
criam a senha"*. São as duas: `?recurso=pessoa` cadastra pelo
`/auth/v1/signup` com a chave **anônima** — o mesmo da tela de entrada,
e a confirmação por e-mail está desligada (decisão 38) — e libera o
perfil com o **token do gerente**. **A chave de serviço não entra**: é
o teste da 0032, e aqui existe caminho sem ela. A senha que sai é
provisória: aparece uma vez, com o recado pronto para o WhatsApp, e no
primeiro acesso a pessoa escolhe a dela. O setor decide o papel
(`PAPEL_DO_SETOR`); negociação e pré-vendas ganham a meta junto, ligada
pelo `perfil_id`.

**Conta desativada é ex-prestador, não pendência.** A tarja "N contas
sem acesso" cobrava ação todo dia por gente que já tinha saído. Agora
quem está sem acesso vai para "Ex-prestadores de serviço", recolhido no
fim — e só a conta criada há menos de 14 dias aparece em cima, como
"pedindo acesso".

**A ficha tem o COMBINADO DE REMUNERAÇÃO (0081), e o DRE mostra a
folha projetada.** O Derek, em 27/10/2026: anotar o formato do
combinado de cada um e ver *"o salário dele projetado de acordo com o
resultado dele até ali"*. O combinado é uma **lista de peças** — fixo,
variável fixo, variável por faixa, das vendas próprias, das vendas da
loja, bônus de conversão, de rentabilidade, de ticket e por faixa de
lucro da loja —, porque cada pessoa tem um diferente. A regra mora em
`regras/remuneracao.js`, fora de `api/` (teto de 12 funções), e é a
MESMA para a prévia da ficha e para a folha do DRE
(`?recurso=remuneracao` no `api/financeiro.js`). **"Próprio" é o nome da
meta ligada à ficha mais os apelidos escritos no combinado** — nome
parecido não casa sozinho (decisão 44). Rentabilidade é a líquida
(o "faturamento" da casa), conversão é fechados ÷ atendimentos (a do
funil), ticket é rentabilidade ÷ carros, e o lucro é o do DRE do mês
(`dreDoMes`, a mesma conta da tela). **A folha projetada não entra no
lucro**: o salário pago já está nas despesas quando passa no banco.
"No ritmo" estica as somas até o fim do mês — aritmética, não previsão.

**Os combinados reais pediram mais da faixa** (27/10/2026): medir em
**clientes em loja** e em **lucro da loja**; pagar R$ por cliente, % do
lucro, ou % só do que **passar** do começo da faixa ("depois de 100 mil
eu pago 1%" — a tela oferece os dois, porque a frase serve aos dois);
faixas que **se somam** (180 mil +500 e 230 mil +500 = 1.000), e
**"deixa de valer a partir de"**, para o combinado que troca de regra
(em 300 mil cai o que se ganhou nas de baixo e entra outra peça). O
bônus por lucro ganhou **"começa em"**: 50 mil paga o primeiro degrau,
depois a cada 25 mil.

**A Folha do financeiro puxa o combinado (28/10/2026, o Derek: *"essa
folha aqui deveria puxar o que cadastramos no perfil de cada
colaborador"*).** A linha ainda não salva traz a conta do combinado da
ficha — o fixo em salário, os bônus em bonificação, o resto em
comissão —, pela mesma `projecaoRemuneracao` da folha projetada do DRE
(eram duas chamadas da mesma conta, viraram uma função). "Salvar"
grava o que está na tela, e **a linha salva manda**: é ela que diz o
que foi pago, e a folha de janeiro não pode mudar se o combinado mudar
em março. Quem está na equipe e não tem pessoa na folha
(`colaborador.fin_funcionario_id` vazio) aparece numa tarja com "pôr na
folha", que cria as pessoas e liga as fichas de uma vez. **Nome repetido não
para a fila**: a primeira vez parou no meio, com parte da equipe dentro,
porque havia duas fichas "MARCOS" e "Marcos" e a folha tem índice único
no nome (0021). Como a ficha é por pessoa, a segunda entra como "Marcos
(2)" — o nome se corrige depois —, e quem não entrar volta com o motivo
sem derrubar os outros.

**Perfis de remuneração (0082)**, em Gestão abaixo de Equipe: o mesmo
editor de peças, salvo com nome, para usar em mais de uma pessoa. A
ficha aponta para o perfil (`remuneracao.perfil_id`) e ainda pode ter
peças só dela; as do perfil entram primeiro na conta. Mudar o perfil
muda todo mundo que o usa. Desativa-se, não se apaga.

**A folha não cria a mesma pessoa duas vezes, e se arruma (0117,
07/11/2026).** O Derek trocou os nomes da equipe pelos completos e
apertou "pôr na folha": nasceram CARLOS TAMBOSI, DIMAS FERNANDO…,
MARCOS DANILO…, MARCOS ILARIO GRAWE e TIAGO BERNADON… ao lado dos
registros antigos, que tinham os lançamentos — *"não dá pra excluir,
não dá pra arrumar"*. Agora o "pôr na folha" da ficha liga a pessoa que
já está lá (pelo cadastro de meta ou pelo nome curto) e troca o nome pelo
completo; salvar a ficha leva o nome completo para a folha. Na Folha,
"arrumar" renomeia, junta com outra linha (`fin_juntar_funcionario`:
lançamentos, rateios, vales, folhas e a ficha passam para quem fica) e
tira — só quem não tem nada pendurado sai; o resto se desativa. Uma
tarja sugere juntar a cópia provável (sem ficha e sem folha, mesmo
primeiro nome de quem tem). **As cinco cópias de 06/11 não foram
juntadas por mim** — apagar registro de produção pede o clique de quem
decide.

**O lucro dos bônus é o PREVISTO (07/11/2026, o Derek: *"o lucro deve
ser calculado sobre a previsão pra poder definir os salários que
dependem de lucro"*).** Era o lucro do que passou no banco — no meio do
mês, sem aluguel e folha pagos, alto demais. Agora `lucroParaFolha`: a
rentabilidade menos as despesas do mês inteiro (as que passaram, títulos
em aberto, contas fixas sem título, folha a lançar) — a mesma
`projecaoDoMes` do DRE projetado. **Sem circularidade**: a folha dessa
conta é calculada com o lucro em zero (fixos, comissões e bônus de venda,
nenhum bônus por lucro) — é o lucro antes da participação. O ritmo estica
a rentabilidade, não a despesa (que já está prevista inteira). A Folha
projetada diz qual lucro usou.

**Bônus por período e ticket por faixa (27/10/2026).** O semanal e o da
1ª quinzena são a mesma faixa medida dentro do período
(`bonus_periodo`): cada semana que bate uma faixa paga, e as semanas
somam; a quinzena (dia 1 a 15) paga uma vez. **O mês tem QUATRO
semanas e nenhuma atravessa a virada** (o Derek: *"a segunda semana tem
que finalizar com o quinzenal, e a última normalmente estendemos"*):
1–8, 9–15, 16–22 e 23 até o fim — a primeira com um dia a mais, de
fôlego para o fechamento do mês anterior (`semanaDoDia`, em
`regras/remuneracao.js`; o `semanaDe` da Rentabilidade usa o mesmo
corte, e a SEM. 5 da planilha antiga cai na 4). No ritmo, a semana
corrente se estica pelo tamanho dela, e as que não chegaram repetem a
média das que passaram. **O
bônus de ticket pode variar por faixa de rentabilidade**: vale a faixa
mais alta que a rentabilidade alcançou, e ela só paga se o ticket
bateu o mínimo DELA — não desce para a faixa de baixo, e ticket alto
numa faixa baixa não leva o valor da alta (a regra que o Derek ditou).
Perfil se **duplica** ("Duplicar" abre a cópia sem id; salvar cria).
A faixa do bônus por período pode pagar **% da rentabilidade do
período** em vez de R$ (`pct`): o semanal do negociador é 1% de 5 a 10
mil e valor fixo dali em diante.

**Erro de tela não apaga mais o sistema (28/10/2026).** O Derek:
*"depois de certo uso vou clicando e ele simplesmente apaga"* — tela
branca, porque sem rede um erro ao desenhar QUALQUER componente faz o
React desmontar a aplicação inteira, calado. `RedeDeErro` envolve cada
destino (trocar de tela é tentar de novo), o atendimento aberto, o
lembrete e a raiz: o erro aparece onde aconteceu, com "tentar de novo",
"recarregar" e "copiar o erro", e o menu continua de pé. **E ele vai
para o banco** (`erro_tela`, 0083, por `?recurso=erro`): quem viu grava
como si mesmo, o gerente lê — achar a causa não depende de alguém
copiar e mandar. **Quem for caçar tela branca lê essa tabela primeiro.**

**PATCH que volta vazio é RLS, não erro.** A política deixa qualquer um
da equipe *ler* todo atendimento, mas só o dono (ou o gerente)
*escrever*. Quando alguém tenta editar o atendimento de outro, o
PostgREST responde 200 com lista vazia. O `api/atendimento.js` traduz
isso em 403 com mensagem legível — sem essa tradução, a tela diria que
salvou.

**A busca escapa vírgula e parêntese.** O `or=` do PostgREST usa esses
caracteres como sintaxe; um cliente chamado "Silva, João" quebraria a
consulta inteira.

### 11. Desvalorizômetro: a chave vinha, o dado não

A consulta de placa devolve, por versão FIPE, um campo
`desvalorizometro`: um base64 que decodifica para
`ano#codigo_modelo#tipo#codigo_marca#combustivel#versão#assinatura`.
**É uma chave, não o dado** — foi isso que confundiu o `<Pendente>`
antigo, que dizia "já vem no retorno".

Quem consome a chave é `POST /getdesvalorizometro`, e ele devolve o
histórico FIPE **mês a mês desde o lançamento** — 206 tabelas num carro
de 2010. `api/desvalorizacao.js` chama essa rota e entrega os últimos
60 meses para o gráfico, mais as contas prontas.

**Por que isso vale na mesa:** o cliente ancora no que pagou. O número
que muda a conversa não é o valor de hoje, é **quanto o carro perde por
mês parado** — transforma "quanto eu quero" em "quanto custa esperar".

**Como o número foi achado:** o `api/placa.js` montava a resposta campo
a campo e descartava o resto do retorno. Passou a devolver o não
mapeado em `extras`, e a resposta apareceu na primeira consulta.
`extras` continua lá para a próxima pergunta desse tipo.

**O segundo desenho (23/10/2026)** — o Derek: *"mais evidente,
principalmente mais claro para o cliente que o veículo desvalorizou"*.
A perda em reais virou o título (grande, vermelho), traduzida em
**por mês, por semana e por dia parado** — "R$ 18 por dia" é o custo
de pensar mais um pouco —, com a projeção "se esperar" no mesmo ritmo,
escrita como conta e não como previsão. **"Mostrar ao cliente" abre em
tela cheia** para virar o celular: branca, letra grande, nada da casa
— só a FIPE, com a fonte embaixo. Aparece na Pesquisa (completo) e na
Negociação (compacto), que é onde o "vou pensar" acontece. **Carro que
subiu de tabela aparece subindo, em verde**: dizer que perdeu seria
mentira na frente do cliente.

**Os recortes — 6, 12, 24 meses e desde o topo — saem da série, e a
tela abre no que mais caiu.** O primeiro teste com carro real (uma Biz
2013) mostrou o porquê: em 12 meses a tabela subiu 8%, e desde o topo,
em junho, caiu R$ 631. Só o "12 meses" diria "subiu" a quem está
perdendo valor agora. Todos são verdade; verde só quando nenhum caiu.

**Cache de 7 dias na borda:** a tabela FIPE muda uma vez por mês e a
consulta gasta cota. **Esse cache era da Vercel e no Cloudflare não
existia** — e o desvalorizômetro roda sozinho a cada abertura do
atendimento, em cada aparelho e a cada recarga. Em 03/11/2026 as 50
consultas do dia acabaram às 14h40 com uns dez atendimentos. Desde então
ele fica no banco por mês (`placa_cache` com a chave `D:<chave>`, a
mesma da 0101): uma consulta por carro por mês. O endpoint é aberto, como `/api/placa` — os dois
precisam de login junto, quando for a hora.

### 12. O funil: onde o dinheiro se perde

`api/funil.js` reproduz a aba PIPELINE: fluxo → avaliações → propostas
→ vendas, por origem, com conversão e valores médios.

**Conta no servidor, não na tela.** A lista do CRM é paginada; contar
em cima do que coube na página daria número errado — no mês da planilha
foram 173 atendimentos. A consulta do funil é enxuta (sem observação,
sem foto) e cabe de uma vez, com teto de 2000. **Se bater no teto, a
resposta diz `truncado: true` e a tela avisa** — número incompleto sem
aviso é pior que número nenhum.

**"Avaliação" é ficha com valor FIPE**, não cliente que entrou. Foi a
tradução mais fiel de "Nº de avaliações" da planilha: o que ela contava
era carro avaliado, não porta que abriu.

**Não se registra proposta na Espera.** A primeira proposta que entra no
sistema é o 1º extrato, na Negociação — foi correção do Derek em
28/08/2026. Por isso `statusDerivado()` parou de olhar a tabela
`proposta`: lançado é "aguardando", e **"falta proposta" virou marcação
do negociador**, porque o sistema não tem como saber que a rede não
respondeu. A tabela continua existindo para o que veio da importação.

**Status é manual, e precisa ser.** Sem alguém marcar fechado ou
perdido, tudo fica "aberto" e o funil não conta nada. A faixa de status
fica no topo do atendimento, sempre visível, por isso. Automatizar a
transição foi considerado e descartado: o sistema não tem como saber
que o cliente desistiu.

### 13. Importar a planilha: colar, não subir arquivo

A tela de importação recebe **texto colado** — o negociador seleciona
no Google Sheets, ⌘C, e cola. É tabulação separando colunas, que é o
que o Sheets põe na área de transferência.

**Por que colar e não subir arquivo:** sem build e sem biblioteca, ler
`.xlsx` significaria trazer dependência para decodificar zip e XML. E
colar é o gesto que a pessoa já faz.

**A planilha é suja, e o importador assume isso:**

- **Data quebrada** ("06/052022", "18/05/0202") entra como nula. A tela
  diz quantas foram. Inventar dia é pior que não ter.
- **Placa inválida** ("HNK983") não gera ficha de veículo — só o
  atendimento, com o carro em `carro_descricao`.
- **PROPOSTAS e LOJISTA se repetem quatro vezes** e são pareadas na
  ordem em que aparecem.
- **Essas células misturam valor com recado** ("02/06/23/Não atendeu",
  "Vendeu"). O que não é número vira `observacoes` em vez de proposta.
  **Nada é descartado em silêncio.**
- Origem e status fora da lista viram `outro` e `aberto`, e a tela
  mostra quais foram.

**Três lotes, não 3×N requisições:** um `insert` de atendimentos, um de
veículos e um de propostas. 173 linhas por chamada individual levaria
minutos. **Não é transação** — se o lote de veículos falhar, os
atendimentos ficam. Aceitável numa importação que se faz uma vez e dá
para conferir na lista.

O importador só aparece para gerente.

**E o caminho de volta existe desde 14/09/2026.** "Copiar linha do CRM"
devolve o atendimento no formato da planilha, para colar no Sheets — a
casa ainda mantém o CRM lá, e redigitar vinte colunas à mão é como o
registro deixa de ser feito.

**A ordem das colunas manda, porque colar é posicional.** Coluna
trocada põe telefone em cima de origem sem ninguém ver. `COLUNAS_CRM`
é a ordem que o Derek mandou, e são os mesmos nomes que o `col` do
importador reconhece — **quem mexer numa ponta confere a outra.**

**Tabulação e quebra de linha viram espaço.** A observação da
negociação é multilinha; colada crua, quebraria a linha no meio e
criaria uma segunda linha meia-boca na planilha.

**Número sai cru, sem R$ e sem separador de milhar** — separador
dentro da célula é o que faz a soma parar de funcionar.

**Na coluna PROPOSTAS só entra proposta de lojista de verdade.** O
extrato de ofertas é simulação (decisão 16), e pôr aquele número ali
seria proposta inventada contada como real — que é exatamente o que
aquela decisão evita. Sem proposta registrada, a célula sai vazia.

**`cx`, `QUEM CONSEGUIU` e `AÇÃO` saem vazias**: são colunas da casa
que o sistema não tem de onde preencher. Vazio é honesto; chute vira
dado errado na planilha que o gerente lê.

**O botão fica ao lado do status, não no fim do trilho.** Atendimento
que não fecha nunca chega à última etapa — seria justamente o que
ninguém registraria.

### 14. Duas FIPEs: uma adivinha, a outra confirma

`/api/placa` devolve o valor FIPE a partir da placa — mas a Placa Fipe
**adivinha a versão**, e por isso manda candidatas com percentual de
similaridade. Versão errada contamina o FIPE, que contamina o POR, que
contamina a negociação inteira.

`/api/fipe` fala com a **tabela oficial** (`veiculos.fipe.org.br`), onde
o negociador escolhe à mão. Ela devolve, além do valor, um **código de
autenticação emitido pela própria FIPE** — a prova de que o número veio
da fonte. Fica gravado na ficha.

**São três tabelas, não uma, e o tipo escolhe qual responde (0045).**
Carro, moto e caminhão — pedido do Derek em 14/09/2026, "como na
tabela FIPE". Conferido contra a fonte na mesma data (referência 337):
o `codigoTipoVeiculo` 1 devolve 107 marcas de carro, o 2 devolve 103
de moto (ADLY, APRILIA, AVELLOZ) e o 3 devolve 29 de caminhão e ônibus
(BEPOBUS, DAF); o 4 responde `nadaencontrado`. **Quem acrescentar
código novo confere assim, não por memória.**

**Os códigos de marca NÃO são compartilhados entre as três.** "59" é
VW nos carros e outra coisa nas motos. Por isso trocar o tipo na tela
**zera marca, ano e modelo** — manter a seleção consultaria um código
de uma tabela contra a outra e traria o valor de outro veículo — e por
isso o tipo fica gravado junto dos três códigos da 0043.

A varredura dos seis combustíveis vale igual nas três: Honda/2022 nas
motos devolve 29 modelos a gasolina e 7 flex.

**O tipo também decide o `tipo_veiculo` do envio ao Shinkai**, que era
"carros" fixo (decisão 36) — moto entrava lá como carro.

**A ordem é MARCA → ANO → MODELO**, e não a da FIPE (marca → modelo →
ano). Com o modelo primeiro, a lista de uma marca traz 261 itens
misturando todos os anos; com o ano primeiro, Hyundai/2010 traz 11. O
endpoint `ConsultarModelosAtravesDoAno` faz exatamente esse caminho.

**A FIPE bloqueia por país, e é por isso que existe `vercel.json`.**
Do datacenter padrão da Vercel (Estados Unidos) a resposta é
`403 Attention Required | Cloudflare`. Rodando em `gru1` (São Paulo)
responde normal. **Se alguém remover `regions` do `vercel.json`, a
conferência da FIPE para de funcionar** — e o erro vai parecer bloqueio
de robô, que foi o diagnóstico errado que me custou uma volta inteira.

**O ano da FIPE carrega o combustível junto** (`"2010-1"`). Como o
negociador escolhe só o ano, `api/fipe.js` consulta **os seis
combustíveis** e junta as listas, marcando cada modelo com o seu.
`"nadaencontrado"` é como a FIPE diz que não há nada; não é erro.

**Eram três, e isso escondia a maior parte da tabela.** O código
consultava 1 (gasolina), 2 (álcool) e 3 (diesel) — e a frota
brasileira é **flex, que é o código 5**. Em GM/2013 apareciam 18
modelos de 67; a BYD, que só vende elétrico (4) e híbrido (6), não
tinha modelo nenhum. O negociador procurava o Onix na tabela oficial,
não achava, e concluía que a FIPE não tinha o carro. Varri os códigos
1 a 12 contra a FIPE em 09/09/2026, em marcas e anos diferentes: só de
1 a 6 devolvem lista, e os seis estão em `COMBUSTIVEIS`. **Quem
acrescentar código novo confere assim, não por memória.**

**As seis consultas vão em paralelo** — medido, 0,2 s para as seis
contra a FIPE, sem bloqueio. Em sequência seriam seis idas uma atrás
da outra.

**Falha de um combustível aparece na tela**, em `incompleto`, e a
resposta parcial vai com `no-store`. O `catch { continue }` antigo
sumia com um combustível inteiro em silêncio — a lista voltava curta e
ninguém sabia que faltou justamente o flex. E resposta curta cacheada
24 h na borda entregaria o mesmo erro ao próximo negociador, sem nem
ter havido falha.

**O nome ganha o sufixo do combustível só quando se repete.** O mesmo
carro vendido a gasolina e flex apareceria duas vezes com nome
idêntico e valores diferentes. Pôr o sufixo em todos seria ruído: a
maioria dos nomes da FIPE já diz "Flex" ou "Diesel".

**A conferência grava o combustível na ficha.** Não há campo para ele
na tela — quem preenchia era a consulta de placa, que *adivinha* a
versão e erra o combustível junto quando erra a versão. O valor da
tabela oficial é o que sai no descritivo e nos documentos.

**Enquanto não conferir, aparece o aviso amarelo.** `fipeConferida`
começa falso e só vira verdadeiro quando o negociador usa o valor da
tabela oficial. O aviso aparece no Lançamento e ao lado do campo FIPE.
**É aviso, não trava** — quem decidir travar mexe em `etapaConcluida`.

### 16. Extrato de ofertas: a planilha do Derek, célula por célula

Na **Negociação**, um bloco reproduz o *Simulador de Proposta* que o
Derek mantinha no Excel. Nasceu na Espera e foi movido a pedido dele:
é a folha que vai para a mesa, então mora onde a mesa acontece.

**O papel sai exatamente igual à tela.** Se imprimisse outros números,
a folha do cliente não bateria com o que o negociador está vendo — e é
ele quem tem que sustentar o número na conversa.

**A Negociação é uma fila, não um formulário.** A tela mostra um passo
de cada vez, com a trilha sempre à vista:

```
extrato 1 → contra 1 → 5 min → extrato 2 → contra 2 → 5 min → extrato 3 → pré-contrato
```

Antes disso tudo aparecia junto e a ordem ficava na cabeça do
negociador. Cada impressão cria a rodada, com a Melhor Proposta como
valor impresso; a contraproposta do cliente responde a ela.

**O extrato impresso errado se corrige na mesma rodada (26/11/2026, o Derek: *"às vezes sem querer eu faço o extrato
errado e aí preciso emitir o segundo extrato pra corrigir"*).** Na última rodada, antes de sair a seguinte, "corrigir
este extrato" abre o simulador de novo e reimprime no mesmo número ("Extrato de ofertas N (corrigido)"); o valor
errado fica em `corrigido` e a folha antiga no registro, e a contraproposta fica. A rodada ganha `refeitoEm`, e
`unirRegistros` deixa a correção mais nova mandar — sem isso o outro aparelho devolveria o número errado.

**Mais uma rodada depois das três (27/11/2026, o André Bruno pelo suporte: *"o cliente é recuperação e quero fazer uma nova contraproposta com termo"*).** No fim das três, "O cliente voltou (recuperação)? Fazer mais uma rodada" soma uma ao limite (`f.rodadasExtra`): extrato, contraproposta, 5 minutos e termo de aceite, como as outras. As três continuam sendo o caminho.

**Os cinco minutos entre uma rodada e a seguinte não são enfeite**
(`RODADA_SEG`): é o tempo em que o negociador some para consultar a
mesa. Sem ele o próximo extrato sai na hora e o cliente entende que o
número já estava pronto. Dá para pular, e o botão diz isso.

**O papel usa o molde do extrato, não o do contrato.** A primeira
versão saía com o serif e o título centrado do `moldura` de contrato —
o Derek viu na hora que estava "totalmente diferente". Agora o CSS do
extrato desenha o mesmo que a tela: resumo à esquerda com as caixas
cinzas e os valores em vermelho sublinhados, três colunas de
Num | Valor à direita, a melhor pintada de verde. Dado o valor de referência e quantas propostas se
quer, ele devolve a nuvem de valores, a média e a melhor.

**A conta é a da planilha, não uma aproximação:**

```
Vmax      = arredonda(referência × 0,90)     teto do repasse
Vmedio    = arredonda(Vmax × 0,90)           centro da nuvem
intervalo = arredonda((Vmax − Vmedio) ÷ 5)   largura de um degrau
V0        = Vmedio − 10 × intervalo          piso
proposta  = V0 + sorteio(0..16) × intervalo × |sen(π·n/45)|
```

Tudo à centena. Conferido no ar com FIPE 44.935: piso 28.400, teto da
faixa 42.000, melhor de 57 propostas em 40.600 — os mesmos números que
a planilha produz.

**O seno é a parte que ninguém adivinha olhando o resultado.** As
propostas de índice 1 e 45 nascem coladas no piso; as do meio abrem até
o teto. **Quem "simplificar" para um `Math.random()` entre piso e teto
muda o formato da nuvem e o valor médio para de bater com a planilha.**

**O que se digita é a Melhor Proposta, não a referência.** O negociador
diz quanto quer levar à mesa e o valor de referência é consequência,
mostrado **acima da folha** — ver "a conta da casa fica fora da folha",
mais abaixo. Pela conta da planilha o teto de uma rodada é
`0,918 × referência` — esse é o chute inicial; como cada proposta tem
sorteio dentro, `simularPorMelhor()` tenta algumas vezes corrigindo pela
razão e fica com a rodada mais perto. Conferido: alvo 40.600 crava em
40.600 com referência 45.009.

**O arredondamento desce de degrau quando a centena zera a nuvem.** A
conta da planilha arredonda tudo à centena, e o degrau é
`0,018 × referência` — então **abaixo de uns R$ 2.800 ele arredonda
para zero** e todas as propostas colapsam no mesmo número. O Derek viu
em 15/09/2026 com uma proposta de R$ 2.000: cinquenta linhas de
"R$ 2.000", que não é folha de negociação, é um carimbo.

`degraus()` tenta a centena primeiro e **só desce para a dezena, e
depois para o real, se o degrau tiver zerado**. Conferido: para
44.935, 30.000, 15.000, 8.000, 5.000 e 3.000 a conta sai **bit a bit
idêntica** à de antes — a planilha continua sendo a fonte, e o único
caso que muda é o que estava quebrado. Com alvo de R$ 2.000 a folha
passou de 1 para 33 valores distintos, e `simularPorMelhor` continua
cravando o número pedido em todas as faixas, de R$ 500 a R$ 40.600.

**Não se força a melhor no fim.** Daria o número exato sempre, mas a
nuvem deixaria de ser a da planilha e a folha mostraria uma proposta que
a conta não produz. Quando não crava, a tela diz onde o sorteio parou —
no bloco reservado, nunca na folha.

**A conta da casa fica FORA da folha, e isso custou um vazamento para
aprender.** A folha do simulador trazia no rodapé *"Valor de referência
usado: R$ 50.792"* e, quando o sorteio não cravava o alvo, um aviso
laranja dizendo que os valores tinham sido sorteados. Em 23/09/2026 um
**print dessa folha foi parar no WhatsApp de um lojista** com as duas
coisas dentro. O Derek viu e mandou tirar.

**O aviso do sorteio é o pior dos dois.** A referência entrega a
margem; o aviso entrega o **método** — e a folha inteira existe para
ser lida como propostas que vieram da rede. Um número a mais no rodapé
se explica; "o sorteio parou em R$ 45.500" não se explica.

**O erro de desenho foi juntar dois destinos no mesmo retângulo
branco.** Aquele fundo é a folha que vai à mesa e é dela que se tira
print; o resto da tela é o painel de quem conduz. Os dois avisos eram
do segundo e moravam no primeiro. Agora ficam **acima** da folha, num
bloco roxo claro marcado *"Só para você — não sai no papel e não pode
entrar em print"*. Mesma regra do campo `internas` (decisão 2):
destino diferente, lugar diferente, e o rótulo diz qual.

**O papel impresso nunca teve nenhum dos dois** — `extratoOfertas()`
foi conferido antes de qualquer mudança, e o vazamento era só da tela.
Não confunda os dois ao mexer aqui.

**Quem devolver qualquer um deles para dentro do fundo branco
reintroduz isto**, e o estrago só aparece depois de a folha já ter
sido mandada.

**A tela imita a planilha**, a pedido do Derek: o logo, o cabeçalho de
quatro linhas (Veículo, Quant. de propostas, Valor médio das propostas,
Melhor Proposta) e a lista de propostas em três colunas de Num | Valor,
como nas faixas H/I, K/L e N/O do arquivo. Ele lê esse formato há
tempo. **A planilha não tem gráfico** — o único desenho embutido nela é
o logo da Vaapty; o histograma que existiu aqui por um dia era invenção
minha e saiu junto com a tarja laranja.

**E desde 17/09/2026 ele também é um destino do menu**, fora de
qualquer atendimento — pedido do Derek. Antes, tirar uma folha exigia
abrir um atendimento mesmo sem ninguém sentado na mesa.

É o **mesmo** `SimuladorPropostas` e o **mesmo** `extratoOfertas`. Duas
implementações da conta da planilha seriam duas folhas diferentes para
o mesmo carro, que é exatamente o que esta decisão existe para evitar.
**Quem mexer na conta mexe nos dois lugares de uma vez — porque é um
lugar só.**

**A folha avulsa não vira rodada de negócio nenhum.** Até 24/10/2026
a tela gritava isso num aviso amarelo; o Derek pediu a tela mais
simples — tudo numa linha lá em cima (`SimuladorPropostas linha`) — e
sem o aviso. Dentro da Negociação cada impressão cria a rodada e grava o
documento com protocolo (decisão 15); aqui não há a que amarrar — a
tabela `documento` exige `veiculo_id` (decisão 40). **Se o negociador
usar a tela avulsa no lugar da etapa N, o CRM perde a rodada**, e o
aviso amarelo no topo manda ele voltar para o atendimento. O destino
aparece para todo mundo: é uma calculadora, não mostra dado de cliente.

**Nada dali é gravado como proposta.** O resultado não vai para a
tabela `proposta` nem para o funil — só a Melhor Proposta vira o valor
impresso da rodada. A tarja "nenhum lojista ofereceu isto" saiu a
pedido do Derek; o que identifica a folha é o título do bloco. Se
um dia precisar ser gravado, tem que nascer com coluna marcando a
simulação — proposta inventada contada como real estraga a conversão e
pode ir para a mesa do cliente.

### 17. Escuta: o consentimento é a chave, não o microfone

O parecer jurídico saiu em 28/08/2026 com uma condição: o
consentimento do cliente vem antes. Por isso o botão do microfone
**nasce desligado** e só acende depois do toggle, e o aceite fica
gravado com data e hora (`escutaEm`). **Quem inverter essa ordem
derruba o parecer inteiro.**

**O que isto é, exatamente** — importa não vender o que não é:

- A transcrição usa o `SpeechRecognition` do próprio navegador. Sem
  biblioteca e sem endpoint novo, o que também resolve o teto de 12
  funções da Vercel.
- **O áudio vai para o serviço de voz da Google ou da Apple**, conforme
  o navegador. Não é processamento local, e está escrito na tela de
  consentimento porque o cliente precisa saber.
- Nós não gravamos áudio. Só o texto fica, e fica no aparelho.
- Os "sinais" (tem pressa, tem outra proposta, decisor ausente, dívida,
  achou pouco, está recuando, sinal de fechamento) são **busca por
  palavra, não modelo de linguagem** — e a tela diz isso. Um resumo de
  verdade pede um LLM, o que significa chave paga e função nova.

Vale como está porque o que trava o negociador não é a falta de resumo:
é que ele não anota.

**A escuta é do atendimento, não da etapa.** `useEscuta` é chamado uma
vez no `VaaptyAponte`, que fica montado do começo ao fim. Enquanto isto
era um componente dentro da etapa, trocar de etapa desmontava o
componente e **matava o reconhecimento no meio da conversa, sem aviso**.
Quem voltar a declarar isso dentro de uma etapa reintroduz o corte.

**Desde 24/10/2026 o aceite e o microfone são um botão só**,
"Iniciar escuta (cliente autorizou)" — pedido do Derek. A ordem não
inverteu: o mesmo clique GRAVA o aceite (hora e redação) e só depois
abre o microfone, e o rótulo é a declaração de quem aperta. O texto
do aceite fica ao lado, para ser lido antes; "o cliente retirou a
autorização" desfaz.

**O botão chama GRAVAR, e o atendimento pergunta ao abrir (0194, 03/12/2026, o Derek: *"meus negociadores estão
esquecendo de apertar o botão ESCUTAR… colocar um lembrete sempre que abrir o atendimento se quer GRAVAR ou NÃO"*).**
`PerguntaGravar` abre uma vez por abertura, depois de a ficha carregar, com o texto do aceite: "Gravar (cliente
autorizou)" grava o aceite e abre o microfone no mesmo toque (a ordem acima não muda); "Não gravar" fica na ficha
(`naoGravouEm`). Não pergunta em atendimento encerrado nem a quem olha o atendimento de outro. O que se guarda continua
sendo o TEXTO — a redação do aceite não mudou. **Uma gravação por usuário**: `gravacao_ativa` tem uma linha por pessoa
(`?recurso=gravacao`: pegar, bater de 25 em 25 s, soltar; viva por 75 s). O "aparelho" é a aba (`aparelhoDaAba`, na
sessão). O microfone abre no toque (o iPhone exige o gesto) e a trava é pedida junto: havendo outra viva, este para e
diz onde está gravando. Falha de rede na trava não impede de gravar. Sair do atendimento para e solta.

O aceite e o botão do microfone ficam na **Abordagem** — é onde se
pede, e pedir no meio da negociação seria pedir na pior hora. Uma tarja
laranja no alto, fora das etapas, mostra que está escutando e há quanto
tempo: é o que impede a escuta de rodar esquecida. Os sinais e a
transcrição aparecem na Negociação — eram três painéis iguais (Pesquisa,
Espera, Negociação) enquanto as etapas eram abas; com elas numa página
só (decisão 24), ficou um.

### 18. Leads de indicação: eles morriam no aparelho

A etapa E colhia até dez nomes por atendimento e eles ficavam no
`localStorage`. Ninguém nunca ligou para nenhum. Agora vão para a
tabela `indicacao` (0011) com os cinco campos que interessam: indicado,
telefone do indicado, negociador que conseguiu, quem indicou e o
telefone de quem indicou.

**O telefone vira link.** O valor da tela não é a tabela — é quem
trabalha a fila ligar do próprio celular sem copiar número.

**`atendimento_id` é `set null`, não `cascade`.** O lead sobrevive ao
atendimento de origem, e é por isso que o nome do negociador e o de
quem indicou ficam gravados **em texto** aqui, não só por referência: o
lead precisa se explicar sozinho meses depois.

**O envio marca `enviada` em cada indicação.** É o que impede a segunda
batida no botão de duplicar a fila da pré-venda.

**O endpoint mora em `/api/atendimento?recurso=indicacoes`** — mesmo
truque dos negociadores em `/api/perfil`. É acomodação do teto de 12
funções, não arquitetura.

### 21. Assinatura eletrônica: markdown, e uma função estreita no banco

O contrato final vai ao ZapSign como **`markdown_text`**, que a API
aceita. Foi isso que evitou depender de gerar PDF no servidor — sem
biblioteca, e este projeto não tem nenhuma de propósito, não haveria
saída.

**O contrato tem uma fonte só**: o HTML que a tela imprime.
`emMarkdown()` converte na hora do envio, e conhece apenas as tags que
`moldura` produz — é isso que a torna confiável. Manter duas versões do
mesmo texto jurídico seria repetir a armadilha do `documentos.js`.

**Desde 03/11/2026 o contrato vai como PDF, não como Markdown.** O
Derek: *"está perdendo a formatação e não está indo com as assinaturas
localizadas"*. O Markdown achatava as tabelas em "rótulo: valor", perdia
sublinhado e alinhamento, e o ZapSign punha a assinatura numa folha no
fim. Agora o MESMO HTML impresso (a fonte continua uma só) vira PDF no
navegador (`contratoEmPdf`: pdfmake + html-to-pdfmake, do CDN, só na hora
do envio), e cada lugar de assinatura leva uma âncora em branco —
`<span data-ancora="signer1">` no molde, `<<signer1>>` no PDF — que o
ZapSign usa para pôr a assinatura ali (`signature_placement` no
signatário). O bloco de assinaturas não quebra de página: no primeiro
teste a âncora ficou numa folha e o traço na outra. **Quem acrescentar
signatário acrescenta a âncora `signerN` no molde, na ordem da lista.**
Se o PDF falhar no aparelho, vai o Markdown e a tela avisa.

**A via assinada entra NA HORA, pelo webhook (0146, 10/11/2026, o Derek:
*"o contrato que o cliente assina no ZapSign não tá ficando salvo o PDF no
sistema pra conferência do adm"*).** Ela só entrava quando alguém abria o
atendimento (o Jackson assinou às 16:51, o PDF entrou às 17:56), e o adm
conferia antes e anexava à mão. Agora o webhook, depois de confirmar
"signed" no próprio ZapSign, chama `viaAssinadaDoWebhook` (`api/foto.js`):
o atendimento sai do token por `contrato_por_token`, o PDF sobe com a chave
SÓ no Storage, e a linha entra por `anexar_contrato_assinado` — estreitas,
pela chave anônima, só para o token gravado no envio. A via é uma POR
DOCUMENTO (o nome leva o começo do token): o contrato reenviado nunca
guardava a nova, porque a marca era "já tem um Contrato assinado". Reenviar
zera `contrato_assinado_em`. O do LOJISTA faz o mesmo (0147, `lojista_por_token`,
`anexar_contrato_lojista_assinado`): a via vai para o item "Contrato Lojista"
do check list do atendimento do carro, na hora, uma por documento. Abrir o check list do adm também busca a via,
para o que foi assinado antes e o webhook que falhar.

**O link fica guardado, e reenviar pede confirmação (0102).** A Schell:
*"a cliente falou que não achou o link, o Marcos foi lá e reenviou… ele
cria outro documento no ZapSign toda vez"*. O link só aparecia na
mensagem da tela, uma vez. Agora `contrato_zapsign_link` e
`contrato_zapsign_formato` ("pdf" ou "markdown") ficam no atendimento: a
tela mostra o link com "Copiar" e "Mandar no WhatsApp", e "Enviar de
novo" pede confirmação — cada envio é outro documento lá.

**E a página velha publicava o formato velho.** O contrato das 12:55 de
03/11/2026 saiu três minutos depois da correção no ar, de uma aba aberta
antes: a página roda o código de quando foi carregada. A Action grava
`versao.txt` a cada publicação, e `AvisoVersao` pede para recarregar
quando ela muda (lê ao abrir, a cada 2 min e ao voltar para a aba). Não
recarrega sozinha — alguém pode estar digitando.

**A chave da conta (`ZAPSIGN_TOKEN`) só existe em variável de
ambiente.** Não está no repositório, não vai ao navegador, não aparece
em log. O `GET /api/documento?recurso=zapsign` responde apenas se ela
existe, nunca o valor: sem esse teste, descobrir que a variável não
subiu seria errar na frente do cliente.

**O webhook chega sem login**, e duas coisas o seguram:

1. **O corpo não é acreditado.** O status é confirmado consultando o
   próprio ZapSign com a nossa chave — POST à toa não marca nada.
2. **A escrita passa por `marcar_contrato_assinado()`** (0015), função
   `security definer` que só sabe fazer isso, e só para token que já foi
   gravado no envio. A chave de serviço continua confinada ao Storage,
   no `api/foto.js` — era a alternativa, e teria aberto a tabela
   `atendimento` inteira, que tem CPF e telefone de cliente.

**A via assinada é baixada e guardada.** O webhook só marca a data; ele
não tem sessão para escrever arquivo. Quem traz o PDF do ZapSign para o
bucket é `POST /api/foto?recurso=anexo&acao=contrato-assinado`, com o
token do usuário, e a operação é idempotente. Sem isso, "assinado" seria
uma data no banco e um PDF que só existe dentro do ZapSign — e contrato
que a casa não tem em mãos não serve quando alguém pede.

### 20. A cautelar reprova, e aí o negócio volta para a mesa

Faltava o passo entre o pré-contrato e o contrato: o laudo. Aprovou,
segue; reprovou, a negociação reabre.

**Na reprovação, o valor PODE ser refeito — não precisa.** Até
17/09/2026 a tela só oferecia o extrato novo e dizia "o valor precisa
ser refeito". Quando o cliente aceitava o mesmo número, o negócio
ficava **preso**: sem extrato novo não havia pré-contrato novo, e sem
ele o contrato não abria. O Derek relatou; a pergunta agora vem antes
da ferramenta — *continua o mesmo* ou *manda novo extrato*.

**Valor mantido libera o contrato sem pré-contrato novo.** A regra
antiga vinha de o valor sempre mudar depois do laudo. Quando ele não
muda, o papel que o cliente já assinou continua dizendo a verdade, e
exigir outro é atrito sem função. Reimprimir continua disponível, para
quando ele quiser a folha citando o laudo.

**"Não mudou" e "ninguém decidiu" não podem ficar iguais no
histórico**, então a escolha também entra em `revisoes`, com
`mantido: true`. Cada volta fica lá com valor e hora — quantas vezes um
carro voltou depois da cautelar é informação que o gerente vai querer,
e ela some se só o último valor for guardado.

**Botão apagado tem que dizer por quê, no lugar onde ele está.** O
outro sintoma do mesmo relato — *"não dá para fazer o pré-contrato"* —
não era o laudo: era o CPF do cliente faltando, com o aviso existindo
só no bloco de cima, e a janela de impressão bloqueada pelo navegador,
com o `erroDoc` renderizado igualmente longe. Os dois faziam o botão
parecer morto. **O Chrome bloqueia o segundo pop-up da mesma página com
facilidade**, e o extrato já tinha aberto o primeiro — então este é o
lugar mais provável do sistema inteiro para isso acontecer. Agora os
três avisos (CPF, valor fechado, janela bloqueada) ficam colados no
botão.

**O pré-contrato sai de novo, com o valor novo.** O anterior morreu com
o laudo, e a tela diz isso: o contrato só vem depois deste assinado.

**O extrato da revisão tem título próprio.** Imprimir como "4ª rodada"
confundiria a folha da mesa com as três da negociação, que são outra
coisa — por isso `extratoOfertas()` aceita um título.

### 19. A conferência do administrativo tem tela própria

Até a 0012 as duas mãos preenchiam o mesmo formulário, e nada impedia o
negociador de marcar a própria conferência — "conferido" deixava de
significar alguma coisa. Agora a fila do administrativo é uma tela, com
o pendente em primeiro lugar, e o check list do negociador só mostra o
estado ("ainda não passou pelo administrativo").

**Quem é adm é uma coluna, não um papel.** `perfil.administrativo`
(0012) em vez de valor novo no enum, por duas razões: `alter type ...
add value` não pode ser usado na mesma transação em que é criado, e
administrativo **não substitui** o papel — o gerente também confere.
`e_adm()` cobre os dois.

**O servidor confere de novo.** `api/checklist.js` recusa qualquer item
`adm_*` de quem não é adm nem gerente; a tela esconder o botão é
conveniência, não controle. **E vale saber o que essa proteção não é:**
a RLS da 0008 libera a linha inteira para a equipe e não sabe separar
coluna, então quem tiver o token e souber falar PostgREST direto passa
por cima. Fechar de verdade pediria trigger no banco.

**A lista sabe o que falta em uma consulta só.** `checklist(adm_conferido_em)`
entrou no `EMBUTIDO` do `api/atendimento.js`; sem isso seria uma
consulta por linha.

### 44. O atendimento sincroniza entre o celular e o computador

O negociador trabalha com os dois ao mesmo tempo: o celular na mão
para fotografar e digitar em pé, o computador na mesa para o extrato e
o contrato. O Derek pediu em 15/09/2026 — *"preciso que salve tudo em
tempo real"* —, logo depois do 206 que abriu em branco (decisão 43).

**A `negociacao_viva` era um relatório, não uma sincronização.** Ela
já subia um retrato do atendimento a cada 15 s desde a 0033, mas de
MÃO ÚNICA: ia para o painel do gestor e nunca voltava para a tela. A
0050 dá a ela uma coluna `ficha` com o estado de trabalho inteiro, e a
volta passa a ser das duas mãos.

**A regra da decisão 43 não bastava.** "O banco preenche só o que está
vazio" resolve ABRIR a ficha; não resolve os dois aparelhos EDITANDO —
com ela, corrigir no computador um KM já preenchido nunca chegaria ao
celular, porque lá o campo não está vazio. O que responde os dois
casos é guardar o que o servidor tinha da última vez que os dois lados
se falaram (a **base**) e comparar três pontas:

- campo que este aparelho **não** tocou desde a base: vale o do
  servidor — foi o outro que mexeu, ou ninguém mexeu;
- campo que ele tocou: vale o daqui, e sobe no envio seguinte.

**Nada que a pessoa acabou de digitar muda sozinho na frente dela** —
é a mesma promessa da 43, agora nos dois sentidos. Conferido no ar em
16/09/2026 com dois navegadores no mesmo atendimento: um digitou
QUITAÇÃO, o outro DÉBITOS e reescreveu o detalhe do motivo, e os dois
convergiram sem que nenhum perdesse o campo em que estava.

**Registro é unido, não sobrescrito.** Rodada, documento e revisão
entram por identidade (`REGISTROS_DA_FICHA`): com três pontas, a
rodada impressa no celular sumiria quando o computador mandasse a
lista dele — e é justamente o dado que dói perder. Canal visto é união
pelo mesmo motivo; os quatro pneus são comparados **posição a
posição**, senão classificar dois aqui apagaria os dois de lá.

**Ler ANTES de escrever, sempre.** Assim este aparelho nunca grava por
cima do que o outro mandou sem ter visto. Invertida, a ordem
transforma cada volta numa chance de apagar o trabalho do outro lado —
e seria invisível, porque o dado não some da tela de quem apagou.

**Nada antes de `pronto`.** A tela nasce com a ficha VAZIA e só depois
carrega o aparelho e o banco. Mandar nesse intervalo publicaria o
vazio, e o outro aparelho o adotaria como novidade: seria a perda do
206 a cada cinco segundos. **Quem mexer neste efeito mantém essa
guarda.**

**O batimento a cada 25 s existe porque um aparelho vivo parecia
morto.** O envio só acontecia quando algo mudava, e `atualizado_em` é o
que diz ao painel do gestor se aquele celular ainda está lá. Um
negociador conversando com o cliente, sem tocar na tela, aparecia como
**"parou de chegar há 2 min"** — apareceu assim no teste de
16/09/2026, com o aparelho perfeito. Alarme falso na direção que mais
custa: o gestor concluiria que a mesa está em silêncio. Agora manda de
novo mesmo sem mudança, o que dá duas requisições por minuto no pior
caso contra as doze de mandar sempre.

**Cinco segundos, e só com a aba à vista** — mais uma volta imediata
quando ela volta a aparecer, que é o instante exato em que a pessoa
larga o celular e pega o computador. Rodar escondido gastaria o 4G da
loja para atualizar tela que ninguém olha. Ao sair de vista, sai só o
envio: o que não pode esperar é o que ela digitou.

**A etapa sobe e não desce.** O painel do gestor precisa saber em que
passo ele está; puxar de volta faria a tela pular de etapa debaixo do
dedo de quem está com o cliente na frente.

**A transcrição fica na coluna dela**, que existe desde a 0033 e passa
de 100 KB numa conversa longa. Repeti-la dentro da `ficha` dobraria o
que trafega a cada volta.

**A tarja deixou de ser silenciosa, e isso inverte a 0033.** Enquanto
o espelho servia só ao painel, engolir a falha era o certo — não se
interrompe um atendimento por causa de um relatório. Agora ele carrega
o trabalho da pessoa, e sincronização que falha calada é exatamente
como o dado do 206 sumiu. Em dia, é uma linha cinza; parada há mais de
trinta segundos, fica laranja e diz a única coisa acionável: **não
feche esta aba até voltar o sinal**.

**O que fica lossy, e é honesto dizer qual:** os dois aparelhos
editando o MESMO campo entre duas voltas. Cada tela fica com o que
digitou, e o servidor fica com a última que mandar. Resolver isso
pediria marca de tempo por campo, com dois relógios que não conversam
— e o caso real é a pessoa digitando de um lado de cada vez.

**Os dados do cliente se perdiam, e era o mesmo erro (03/11/2026).** A
Schell: *"eu coloquei e salvei, o Marcos colocou e salvou e aí agora se
perdeu de novo"*. O bloco do cliente ficou de fora desta decisão: era
lido uma vez, ao abrir, e o "Salvar" mandava todos os campos — a tela
do Marcos, aberta antes, gravou nome e CPF vazios por cima. Agora tem a
mesma base de três pontas: só sobe o campo que a tela mudou (sozinho,
1,5 s depois de parar de digitar), e de 20 em 20 s o banco é relido
para os outros campos. Vazio do banco não apaga o que está escrito na
tela. **E e-mail, cidade, UF, bairro, CEP e o comprador nunca tinham
sido gravados**: `somenteEnviadas` só aceitava coluna com entrada no
`FONTE`, e eles não tinham — o servidor respondia ok e descartava.
Agora coluna sem entrada vale pelo próprio nome.

**Abrir um atendimento por cima de outro levava a ficha junto (16/11/2026).** O Marcos estava no Palio da Roseli, o
aviso da fila abriu o da Gabrielle (Lancer) por cima e a tela do atendimento não foi recriada: a ficha do Palio ficou
na memória e subiu para o Lancer, com as duas rodadas e os três documentos (a primeira folha do Lancer saiu como "3ª
rodada"). Agora `VaaptyAponte` tem `key={aberto.id}`, e `soDesteAtendimento` descarta rodada, documento e revisão de
antes de o atendimento existir (5 min de folga), na leitura do aparelho e em cada volta — limpa o que vazou e o que
uma aba antiga ainda mandar. **Quem trocar de atendimento sem desmontar a tela reintroduz isto.**

**`ferramentas-sincronizacao.js` guarda a regra**, com dezoito casos
lidos do próprio `index.html` — cópia de código de teste envelhece
calada, e aí o teste passa enquanto a tela erra.

**A ficha de trabalho não é o registro.** O do carro continua sendo
`veiculo` (decisão 5), com colunas e consulta; o das rodadas continua
sendo `documento`, com protocolo. A `ficha` é a área de trabalho de um
atendimento que dura menos de uma hora, e é por isso que é jsonb: dar
coluna a cada toggle do APONTE criaria um segundo esquema do carro
para manter em sincronia com o da 0001.

**O gerente não sincroniza o atendimento de outro.** A política de
escrita da 0033 é do dono (ou de atendimento sem dono), e não tem
cláusula de gerente — de propósito: o espelho vem do aparelho de quem
conduz. Gerente que abrir o atendimento de um negociador vê a tarja
laranja, o que é a leitura correta.

### 45. Acompanhar a conversa: o texto sim, o áudio não

O Derek perguntou em 16/09/2026 se o gestor consegue **ouvir** a
conversa ao vivo, do computador dele.

**O que barra o áudio não é o código, é o consentimento.** O parecer
jurídico de 28/08/2026 (decisão 17) põe o aceite do cliente antes de
tudo, e a frase que o negociador lia dizia quatro coisas: a conversa
vai ser transcrita, o áudio **não** fica gravado, a transcrição passa
pelo serviço de voz do celular, e fica registrada no sistema da loja.
**Não dizia que outra pessoa escuta a sala ao vivo** — e isso não é
detalhe de redação: é uma terceira pessoa ouvindo o cliente sem ele
saber.

**O Derek mandou acrescentar a frase, e ela está no ar.**
`CONSENTIMENTO_ESCUTA` passou a autorizar o gerente a **acompanhar e
ouvir enquanto a conversa acontece**. Ela mora em um lugar só, como a
`CLAUSULA_ASSINATURA` (decisão 42) — duas redações do mesmo aceite
seriam dois consentimentos para a mesma coisa. **Isto é texto de base
legal: quem mexer conversa com o jurídico da Vaapty antes** (decisão
7), e o Derek autorizou esta redação sabendo que ela vai para lá.

**Está escrita como AUTORIZAÇÃO, não como descrição.** "O gerente
**pode** acompanhar — e ouvir" é o alcance concedido; não afirma que
alguém está ouvindo agora. A diferença é o que a mantém verdadeira
enquanto o áudio não existe.

**E ela enfraquece uma promessa, de propósito — é a parte que o
jurídico precisa olhar.** Antes: *"o áudio não fica gravado"*, ponto.
Autorizar a escuta ao vivo obriga o som a sair do aparelho, e o
compromisso que sobra é **não ficar guardado depois**. Quem construir o
áudio está preso a essa frase: **transmitir pode, reter não.**

**Qual redação o cliente ouviu fica gravado (0051).** `escuta_versao`
guarda a data de `CONSENTIMENTO_VERSAO`, e nulo quer dizer aceite
anterior a 16/09/2026 — transcrição sim, ouvir a sala não. Sem isso,
"autorizado às 14:32" não diz autorizado a **quê**, e no dia em que o
áudio existir não haveria como saber em quais atendimentos ele pode
ligar. **Não se reconstrói depois**: quem não perguntou na hora não
sabe mais o que foi dito. O painel do gestor marca esses aceites com
"aceite antigo, só o texto". **Quem mudar a redação muda a data
junto.**

---

**E o áudio foi construído no mesmo dia (0052).** O gestor aperta
"ouvir a mesa" e o som sai do celular do negociador **direto** para o
computador dele, abaixo de um segundo. WebRTC.

**Ponta a ponta não é preferência de arquitetura — é o que sustenta a
frase do aceite.** Com o som indo direto, **não existe lugar onde ele
pudesse ficar guardado**: não passa pela Vercel, pelo Postgres nem
pelo Storage. O que trafega pela 0052 é só o combinado da chamada, o
SDP dos dois lados. **Quem trouxer o áudio para o servidor "para
simplificar" desfaz a promessa que o cliente ouviu**, e aí a conversa
com o jurídico recomeça.

**Sem trickle ICE, de propósito.** O jeito completo manda os endereços
candidatos aos pingos e exigiria duas filas no banco e polling nos dois
lados. Esperar a descoberta terminar e mandar tudo dentro do SDP custa
uns dois segundos a mais e derruba metade das peças móveis. O teto de
3 s existe porque rede que não responde ao STUN deixaria o gestor
olhando para "conectando…" sem fim.

**O teto de 12 funções não foi tocado**: a sinalização é
`?recurso=escuta` no `api/atendimento.js`, pelo mesmo motivo das
indicações e do lead.

**O pedido chega de carona.** O aparelho do negociador já bate no
`?recurso=viva` de cinco em cinco segundos (decisão 44); a sessão vem
junto dessa resposta. Uma consulta própria dobraria o tráfego do
celular para uma pergunta que quase sempre responde "ninguém está
ouvindo".

**Só liga quando alguém aperta.** Fora disso o microfone não é
capturado para chamada nenhuma — poupa bateria e não produz som sem ter
quem escute.

**O negociador VÊ que está sendo ouvido**, numa tarja roxa no alto. Não
é cortesia: é ele quem responde ao cliente se for perguntado, e escuta
que roda escondida do próprio negociador é a forma mais rápida de
perder a equipe. Mesma razão da tarja da decisão 17.

**Quatro falhas silenciosas ganharam nome**, e é onde estava o trabalho
de verdade:

- microfone ocupado pela transcrição, ou permissão negada: o aparelho
  manda o motivo e ele aparece no painel;
- conexão direta que não fecha: a tela diz que precisa de um servidor
  de retransmissão (`TURN_URL`, `TURN_USUARIO`, `TURN_SENHA`, opcionais
  na Vercel). **Sem dizer isso, o gestor conclui que a mesa está em
  silêncio** — a leitura errada mais cara possível;
- som bloqueado pela política de autoplay: diria "ligado" sem tocar
  nada, então a tela manda clicar na página e tentar de novo;
- **conectado e mudo é indistinguível de sala em silêncio pelo
  ouvido**, então há um medidor de nível. Sem ele, o gestor tiraria
  conclusão sobre a negociação a partir de uma falha técnica.

**O que continua sem solução:** tela bloqueada do lado do negociador
suspende a captura, como já suspende a transcrição. É limite de rodar
no navegador.

**Conferido no ar em 16/09/2026** com dois navegadores: a chamada
fechou, o medidor mostrou áudio atravessando, a tarja apareceu no lado
do negociador e sumiu ao parar. **O que falta testar é o microfone de
verdade num celular** — se o `SpeechRecognition` e o `getUserMedia`
dividem o aparelho. No Android costumam; no iPhone é instável, e nesse
caso vira escolha entre transcrever e ouvir.

**O cartão do painel virou três faixas rotuladas** (05/11/2026, o Derek:
*"tá muito confuso esse painel do gestor"*; `CartaoMesa`): quem e o quê
(cliente, carro, negociador, desde quando na loja, status na cor da lista
de Atendimentos), a trilha das oito etapas (feitas em verde, a atual em
roxo e escrita), e os valores por extenso (FIPE, cliente quer, "Nª
rodada: ofertamos X · cliente pediu Y", fechou). **E a lista deixou de
trazer a transcrição e a ficha** de cada mesa a cada 20 s — era o maior
gasto de tráfego do Supabase; elas vêm só ao abrir o cartão.

**"Prometeram voltar" diz o que aconteceu e resolve** (05/11/2026, o
Derek: *"muito rasa… quando foi que o cliente veio? devia ter alguma
função quando clicar no card"*; `CartaoVolta`, `PainelVolta`): o dia e a
hora da visita, quando prometeu voltar (com "volta HOJE", "em N d" ou
"devia ter voltado há N d"), FIPE, quanto quer, a última rodada, a
objeção e o motivo. Clicar abre: marcar a data (chips ou calendário),
mudar o status (voltou, fechou, vendeu fora…), WhatsApp, abrir o
atendimento, o resumo e o recado ao negociador.

**O texto sim, e já estava quase pronto.** A transcrição sobe do
aparelho do negociador a cada cinco segundos desde a 0050; o que
faltava era o painel seguir. Quando o gestor abre um cartão na aba
"Em andamento", aquela linha passa a ser puxada de cinco em cinco
segundos — a **lista** continua em vinte, porque ela é um mural e vinte
atendimentos em cinco segundos seria pagar por movimento que ninguém
está olhando.

**O quadro mostra o FIM, e rola sozinho.** Quem abre o painel no meio
de um atendimento quer o que está sendo dito agora; rolar duas mil
palavras para chegar lá é o mesmo problema que o resumo (decisão 39)
resolveu para o passado. A transcrição inteira continua atrás de "ver a
transcrição", que é outra pergunta.

**E ele diz quando PAROU de chegar.** Celular bloqueado, aba no fundo,
reconhecimento de voz que caiu — qualquer uma dessas congela o texto, e
um quadro parado com "ao vivo" em cima faria o gestor concluir que a
mesa está em silêncio, que é a leitura errada mais cara possível.
Passados 45 segundos sem novidade — três voltas da sincronização — a
tarja troca de cor e diz há quanto tempo. **Quem mexer aqui mantém
essa distinção**; é ela que separa acompanhar de adivinhar.

**A tela diz que é texto e que atrasa.** Entre a fala e o quadro estão
o reconhecimento de voz, os cinco segundos do aparelho e os cinco
daqui. Chamar isso de "ao vivo" sem dizer o resto faria o gestor cobrar
pelo que ainda não chegou.

**Nada mudou na RLS.** Quem lê a `negociacao_viva` continua sendo o
gerente e o dono do atendimento (0033) — ler a mesa do colega segue
fora.

### 48. O WhatsApp entra pela ponte, e a coleta vem antes da tela

O Derek pediu em 30/09/2026 a área da pré-venda, e o primeiro passo é
dele: *"comecar a coleta de dados. entao é conectar os whatsapp via QR
code pra comecar a ler as conversas"* — três números, **todos num
lugar só**: o principal da loja e os dois que a IA atende.

**Construir funil em cima de palpite é o jeito caro de errar.** A tela
da caixa de entrada só sabe o que mostrar depois que existir conversa
registrada, então a ordem é: ponte, receptor, tabelas — e a tela
depois, em cima do que realmente chegou.

**A ponte é a mesma da Camisetas Já**, copiada e renomeada: container
no Cloudflare rodando Baileys, sessão guardada no Durable Object, um
container por canal. O programa vai **empacotado dentro do Worker**
(`src/gerado/ponte.txt`) e é baixado ao ligar, porque não há Docker na
máquina do Derek. **Publicar é `npm run empacotar && wrangler
deploy`** — publicar sem empacotar deixa o container rodando a versão
velha, sem aviso.

**A ponte escreve sem a chave de serviço.** Ela é servidor falando com
servidor: não há usuário, logo não há token para a RLS julgar. O
caminho óbvio seria a `SUPABASE_SERVICE_KEY`, e seria o **terceiro**
uso dela, contra a decisão 9. Em vez disso, funções `security definer`
estreitas (0055): `wa_receber()` e `wa_estado()`, que só sabem gravar
conversa. Se o segredo da ponte vazar, o estrago é escrever mensagem —
não ler a tabela `atendimento`, que tem CPF e telefone de cliente.
Mesmo remédio da decisão 42.

**O receptor mora em `api/atendimento.js?recurso=ponte`**, porque o
teto de 12 funções está cheio — e porque a conversa existe para virar
lead e atendimento, que é o assunto do arquivo (mesma costura da
decisão 27). **Ele vem ANTES da checagem de sessão**, como o webhook do
ZapSign: quem chama não tem login, e sim o `PONTE_SEGREDO`.

**O QR é desenhado no navegador.** A ponte devolve a string de
pareamento crua; mandá-la a um serviço de imagem de terceiro entregaria
a credencial que liga o WhatsApp da loja. A tela carrega um gerador de
QR do CDN só nela — **o que viaja é o script, nunca a string.**

**A tela é do gerente, e o segredo nunca chega ao navegador.** Quem
fala com a ponte é `?recurso=wa`, com o token do gerente na entrada e o
`PONTE_SEGREDO` só na saída. Ligar um número da loja é ato de gerente.

**O papel é conferido pelo id DO TOKEN, não por `limit=1`.** A RLS
deixa o gerente ler a equipe inteira, então a primeira linha pode ser
de outra pessoa — e foi exatamente isso que recusou o próprio dono na
primeira abertura da tela, com "só o gerente" na cara de quem é
gerente.

**Worker não chama Worker por endereço.** O ERP buscava a ponte em
`https://vaapty-ponte-whatsapp.*.workers.dev` e levava **404 sem a
outra ponta ver nada** — conferido em 01/10/2026 com o `tail` do outro
lado em silêncio enquanto o `curl` de fora respondia 200. O caminho é
*service binding* (`env.PONTE`), e o adaptador do Worker o entrega ao
handler em `req.ponte`. **Quem trocar o binding por URL reintroduz um
404 que não deixa rastro em lugar nenhum.**

**A MÍDIA PASSOU A SER GUARDADA (06/10/2026), e isso é a exceção da
decisão 9 — aberta pelo Derek, não por mim.** Ele mostrou três vezes a
mesma coisa: o áudio de voz e o CRLV em PDF que chegam na conversa não
abriam. **Áudio de negociação é conteúdo de trabalho** — o cliente diz
na nota de voz o que quer pelo carro, e aquilo valia tanto quanto o
texto e sumia.

**O endpoint mora no `api/foto.js` porque é o único lugar com a chave
de serviço**, e levá-lo para outro seria espalhá-la — que é
exatamente o que aquela decisão evita. São dois caminhos e só um usa a
chave para entrar: a PONTE sobe o arquivo (sem login, pelo
`PONTE_SEGREDO`, e a chave só toca o Storage); a EQUIPE pede o link, e
aí a ordem é a da decisão 9 — **lê-se a mensagem com o token do
usuário e só depois se assina.** Se a RLS não devolver a linha, a
função para antes de tocar no arquivo.

**O link é pedido no CLIQUE, não ao desenhar a conversa.** Assinar é
uma ida ao servidor por arquivo; uma conversa com vinte fotos faria
vinte, e o link vence em uma hora — assinar o que ninguém vai abrir é
gasto e é link que expira antes do uso.

**O bucket precisou aceitar áudio e vídeo (0063).** Ele nasceu para
documento de veículo e só aceitava PDF e imagem — o áudio era recusado
em silêncio. Tipo fora da lista continua recusado **com nome**, na
função, em vez de voltar erro cru do Storage no meio de uma conversa.
E falhar ao guardar não derruba a mensagem: o texto vale mesmo sem o
arquivo, e a ponte reentregaria em laço.

**Arquivo de antes dessa data não existe**, e a tela diz isso em vez
de oferecer um botão que não abre nada.

**Publicar a ponte não basta: o container precisa reiniciar.** O
programa é baixado ao LIGAR, então o que já está rodando continua com
a versão anterior — `/_reiniciar` resolve, e a sessão guardada no
Durable Object faz os números voltarem sem QR.

**O CONTAINER DORME, E O DESPERTADOR NÃO EXISTIA.** O `sleepAfter`
da ponte é 15 minutos, e o comentário ao lado dizia que "o cron do ERP
pergunta o estado a cada minuto" — **esse cron nunca foi escrito**. A
ponte parou em 15/10/2026 de madrugada e voltou em 21/10 às 21h,
quando o Derek abriu a tela dos números: seis dias sem conversa, sem
lead e sem agendamento lido, com a tela dizendo "conectado" — porque
perguntar o estado é justamente o que acorda o container. O Derek
perguntou se o WhatsApp das IAs estava desligado. Agora o `scheduled`
do `worker/index.js` pergunta a cada cinco minutos, pela lista de
`wa_canais_para_acordar()` (0072, estreita e pela chave anônima — o
cron não tem usuário). **Comentário que promete uma peça que não
existe é pior que comentário nenhum**: foi ele que fez isto parecer
resolvido. Ao acordar, o WhatsApp reentregou os seis dias (8.158
mensagens), então nada se perdeu, só atrasou.

**Os três canais são cadastro (0056).** `wa_receber()` recusa canal que
não existe, de propósito: a ponte não inventa canal. E o número que
cada um virou só se sabe depois do QR — vem da ponte, que não tem
token, então o PATCH pela chave anônima bateria na RLS e voltaria **0
linhas em silêncio**. Daí `wa_numero()`, estreita como as outras.

**A lista do `.assetsignore` virou de PERMISSÃO.** Ela era de exclusão
e falhou duas vezes na mesma semana: `workers/` nasceu depois dela e
entrou na fila para ser publicado com `node_modules` dentro, e
`.env.local` nunca esteve listado. **Lista de exclusão erra para o lado
que não perdoa — esquecer de listar publica.** Agora `*` barra tudo e
cada `!` é uma decisão explícita. Conferido no ar: `api/`, `CLAUDE.md`,
`.github/` e o programa da ponte dão 404; só as seis telas respondem.

**O número é cadastro, não lista fixa.** O Derek pediu em 01/10/2026:
*"eu tenho tambem numero que eu recebo ctt da TV, tem numero do adm da
loja... preciso poder cadastrar conforme a necessidade"*. A tela
cadastra, edita, desativa e apaga, e quem decide é a RLS da 0054
(`wa_canal_gere`, do gerente).

**O apelido sai do nome.** Ele vira o nome do container e viaja na URL,
então não aceita espaço nem acento — pedir um segundo nome obedecendo a
uma regra que a pessoa não vê seria atrito à toa. "Contatos da TV" vira
`contatos-da-tv`, e o campo continua editável.

**APAGAR LEVA A CONVERSA JUNTO, e por isso quase nunca é o que se
quer.** O `canal_id` da 0054 é `on delete cascade`: apagar o número
apaga toda a conversa e toda a mensagem dele, e isso não se desfaz. O
servidor conta antes e recusa com 409 quando há conversa — a tela nem
mostra o botão. O caminho normal é **desativar**: `wa_receber()` recusa
canal inativo, e o histórico fica de pé. Conferido em 01/10/2026 com um
canal descartável: com uma conversa dentro, a recusa veio; vazio, saiu.

**Desde 16/11/2026 é UM container para todos os números** (corte de custo: eram 5 containers de 1 GB ligados
24 h, ~US$ 66/mês, usando ~150 MB cada). O `servidor.mjs` cria um `criarCanal(slug)` por número no mesmo
processo; o Worker manda tudo para o container `todos-os-numeros` e usa o Durable Object de cada número só como
cofre da sessão (`/_auth`) — nada pede QR. Na passagem, o container antigo de cada número é desligado antes de
o novo conectar (`/_aposentar`, uma vez): duas conexões com a mesma sessão estragam as chaves. **"Reiniciar"
agora reinicia todos os números juntos** (voltam sozinhos, sem QR). O texto abaixo é do desenho anterior.

**O container travado se reinicia sozinho (01/12/2026).** Nesse dia ele ficou ligado e "saudável" para a biblioteca,
mas o programa parou de aceitar conexão: toda chamada voltava 500 "Container is taking too long to accept the
connection" — o WhatsApp inteiro e a nota fiscal (que sai pela ponte, decisão 74) caíram juntos, até o "Reiniciar" à
mão. Agora `vigiar` (no `src/index.js` da ponte) conta as falhas de proxy: três em 10 minutos derrubam o container, e a
volta seguinte do cron o liga de novo, sem QR. No máximo um reinício a cada 15 minutos, para não virar laço; cada um
fica em `/_saude?canal=<número>`. **O erro da nota agora traz a resposta crua da ponte**, para a causa aparecer na tela.

**Um container por número, então `max_instances` é o teto de números
ligados ao mesmo tempo.** Estava em 4 — com a loja, as duas IAs, a TV e
o administrativo já estourava, e o sintoma seria um canal que nunca sai
de "ligando". **Quem cadastrar número novo confere esse teto.**

**Número desativado não acorda container.** Ele está fora de serviço, e
perguntar por ele gastaria uma instância do teto para nada.

**"Código 408" é o QR vencido, não pane — e a tela precisa dizer
isso.** O Derek bateu nisso em 01/10/2026 nos dois números da IA:
*"fica conectando um tempão e depois diz que não foi possível conectar
ao dispositivo"*. O WhatsApp derruba o pareamento que não foi concluído
a tempo, a ponte volta sozinha e um QR novo aparece — **é normal
precisar de duas tentativas**. Mostrar `código 408` cru fazia parecer
defeito, e a conclusão errada é cara: abandonar um número que estava só
esperando.

**O que separa os dois casos é ter número gravado.** Sem telefone na
linha, 408 é código vencido; com telefone, é sessão de verdade que
caiu, e aí é outra conversa. `recadoDoEstado()` olha isso antes de
escolher o texto — e o `wa_canal.telefone` (0056) é justamente o que
responde "este número já chegou a ligar alguma vez".

**A primeira conversa real entrou em 01/10/2026**, pelo canal
`prospeccao-ativa` que o Derek cadastrou sozinho: nome, telefone,
`primeira_em`/`ultima_em` e duas mensagens com tipo certo — uma mídia e
um texto, ambas de fora. É o caminho inteiro conferido no ar, da ponte
até a tabela.

**A caixa de entrada abre em "esperando resposta", não em "todas".**
Ela não é um arquivo de conversas: a pergunta de todo dia é quem
escreveu e ninguém respondeu — o vazamento silencioso desta operação,
e o mesmo raciocínio do "passou e ninguém marcou" da decisão 27.
Quem responde é `esperando`, derivado no SERVIDOR comparando
`ultima_de_fora` com `respondida_em`, para a tela não repetir a regra.

**Lida e não lida (0105, 03/11/2026).** "Não respondidas" era só "o
cliente falou por último": um "ok, obrigado" ficava na fila para sempre.
"Marcar como lida" (o botão no alto da conversa, ou a bolinha verde da
lista) grava `lida_em` e tira da fila até o cliente escrever de novo;
"marcar como não lida" grava `nao_lida` e põe de volta até alguém
responder — um gatilho em `wa_mensagem` desfaz a marca na primeira
resposta, de onde ela vier. A conta é uma só (`conversaEsperando`), na
caixa e na lista "escreveram e ninguém respondeu" das Ações. A marca é
da conversa, não da pessoa: a caixa é da equipe.

**A prévia de cada conversa vem numa consulta só.** O PostgREST não
sabe trazer "a última filha de cada mãe", então busca-se as últimas
mensagens das conversas DAQUELA PÁGINA e fica-se com a primeira de
cada. Uma consulta por conversa seria sessenta idas ao banco para
desenhar uma lista (mesma razão do `EMBUTIDO` da decisão 19).

**`!inner` quando há filtro de número.** Filtro em recurso embutido sem
`!inner` filtra só o embutido: o PostgREST devolveria **todas** as
conversas, com `wa_canal` nulo nas que não casam — lista errada com
cara de certa.

**A tela é da EQUIPE; só o cadastro dos números é do gerente.** A RLS
da 0054 abre `wa_conversa` e `wa_mensagem` para `e_equipe()` — quem
atende precisa ler a conversa.

**Ela só lê, e diz isso.** O envio não existe (acima), então não há
campo de digitar: campo que não manda nada é pior que campo nenhum.
O que existe é "Abrir no WhatsApp", que leva para onde a resposta
realmente acontece.

**Desde 28/10/2026 ela responde** (o Derek, com um vídeo da Amanda
clicando no rodapé: *"amanda não consegue responder clientes por
ali"*). A ponte já manda desde a Flávia, então a caixa virou de
verdade: `?recurso=conversas&acao=enviar` lê a conversa com o token de
quem escreve (sem a RLS devolver a linha, nada sai), manda pelo número
em que o cliente escreveu e grava a mensagem como da loja, com o id do
WhatsApp — a ponte não ecoa o que ela mesma manda. **Esse id fora da
`ia_resposta` é o que tira a Flávia da conversa por 12 horas**: uma
pessoa assumiu (decisão 64). Confirmação de horário escrita ali move o
lead pelo mesmo leitor da ponte. Só texto; arquivo e áudio continuam
no celular.

**E começa conversa nova (03/11/2026, o Derek: *"só dá pra conversar
com contatos que já estão em conversa"*).** "+ Nova conversa" escolhe o
número (no WhatsApp do adm, só os de operação; na pré-venda, só os
comerciais), o telefone com DDD e a mensagem; sai pela ponte e a
conversa nasce no `wa_receber` (eco), como as da Flávia. A lista de
números vem de `?acao=numeros`, que a equipe lê — o `?recurso=wa` é do
gerente. Mensagem que sai não cria lead (0059). A janela avisa do risco
de bloqueio: mandar para muita gente que nunca falou com o número é o
que derrubou a Prospecção em 29/10/2026.

**Quem mandou cada mensagem (0112, 05/11/2026, o Derek: "era bom que o
WhatsApp identificasse qual o usuário que mandou").** O envio pela caixa
de Conversas (texto e arquivo) grava `enviado_por` e `enviado_por_nome`;
a Flávia é reconhecida pelos `wa_ids` da `ia_resposta`; o resto saiu
direto do celular ou do WhatsApp Web — o ERP não tem como saber quem
digitou ali, e o balão diz isso (só nas mensagens depois de 05/11, quando
o autor passou a ser gravado). O "Meu dia" ganhou "Mandou mensagem para
X (N mensagens)", uma linha por cliente (`?recurso=wa_enviadas`).

**Os grupos entram no WhatsApp do adm, e a caixa manda arquivo (0104,
03/11/2026).** O Derek: *"o whats do ADM tenha acesso aos grupos pra
mandar comprovantes, CRLV… e também poder acessar, baixar, ouvir áudios,
vídeos, documentos"*. A ponte descartava todo grupo; agora passa os de
**número de operação** (`comercial = false`) — ela pergunta ao ERP no
`/ponte/estado` (`wa_canal_grupos`) e de novo a cada 10 min. Os
comerciais e os das IAs continuam sem grupo: encheriam a pré-venda e
nunca viram lead. A conversa de grupo é a mesma `wa_conversa` (o id
`…@g.us` no telefone, o nome do grupo no `nome`, `grupo = true`) e cada
mensagem leva o `autor`; grava `wa_receber_grupo`, que recusa canal
comercial. O 📎 da caixa manda PDF, foto, áudio ou vídeo até 10 MB
(`?recurso=wa-envio` no `api/foto.js`, pela ordem da decisão 9: lê a
conversa com o token, só então a chave guarda e assina), com o texto
digitado como legenda; o arquivo fica em `wa/`, então abre e baixa como
o que chega. Word e Excel não vão — o bucket não aceita; mande em PDF.
**Publicar a ponte pede "Reiniciar" no número**, senão ele segue com o
programa velho.

**Responder, encaminhar e pesquisar (09/11/2026, o administrativo: *"precisamos das opções de responder e
encaminhar e também a opção de buscar… procurar um documento de um veículo no whats"*).** A setinha de cada
balão abre Responder (a ponte cita pelo id do WhatsApp; no grupo, com o telefone do `autor`), Encaminhar (até 5
conversas do mesmo recorte; o arquivo não é copiado, a mensagem nova aponta para a mesma chave do bucket, pelo
`?recurso=wa-encaminhar` no `api/foto.js` — decisão 9) e Copiar. A pesquisa procura também no texto, no nome do
arquivo e na leitura da IA (`?acao=procurar`); placa com traço vira sem traço. A conversa passou a trazer as 500
mensagens MAIS RECENTES (trazia as 500 primeiras). **Citar e a marca "Encaminhada" do lado do cliente pedem a
ponte republicada e o número reiniciado**; sem isso a resposta sai sem a citação.

**Apagar para todos e editar (28/11/2026, a Meiriane pelo suporte, aprovado pelo Derek).** Na setinha do balão
que a loja mandou: "Editar" (só texto, até 15 minutos) e "Apagar para todos" (até 2 dias) — os prazos do WhatsApp,
conferidos na tela e no servidor (`?recurso=conversas&id=&acao=apagar|editar`), porque fora deles o WhatsApp aceita
e não muda nada no celular do cliente. A ponte ganhou `/alterar` (`alterar`, no `servidor.mjs`: `delete` e `edit` com
a chave `fromMe`). **O texto apagado não some daqui**: fica riscado, com `anexo.apagada` {por, em}; a edição guarda o
texto de antes em `anexo.editada.antes`. O que o cliente apaga ou edita do lado dele continua não chegando (a ponte
descarta `protocolMessage`). Mensagem sem o id do WhatsApp (`erp-…`) não tem as opções.

**A lista de conversas lia os leads sem ordem e com teto** (`limit=1000`
com 1.486 leads): o lead recente sumia e a conversa do Kiko, ligada a um
lead que compareceu, aparecia "sem contato". Agora vêm os leads da página
pelo id e os mais recentes; as Ações e o funil ganharam ordem também.

**Mídia aparece como linha explicada, não como imagem quebrada.** O
arquivo não é guardado, e o balão diz qual era o tipo e que ele ficou
no WhatsApp. **Isto já doeu na primeira hora de uso:** entrou um
`CRLVE_QIW6H49_2026.pdf` — documento de veículo mandado por cliente —
e dele só ficou o nome. É a pendência de mídia, com um caso concreto.

**NEM TODO NÚMERO É CANAL COMERCIAL (0058).** O Derek viu um lead que
veio do "Administrativo da loja" e disse o óbvio: aquele número não
vira lead. Ele atende lojista, cartório e despachante — quem escreve
ali não é cliente querendo vender carro, e contar essas conversas
sujaria as duas pontas do funil: **infla o volume e derruba a
conversão de um número que nunca teve a intenção de converter.**

É um sinalizador por canal, não uma lista no código: a loja cadastra
número novo sem pedir deploy, e quem cadastra é quem sabe para que ele
serve. O botão some na tela e **o servidor recusa com 409** — esconder
o botão é conveniência, não controle.

**O que ainda não existe:** o envio. A ponte **só escuta** — e a tela
diz isso, em vez de prometer o que não faz.

### 49. Os canais da pré-venda: o número de WhatsApp é o canal

O Derek pediu em 03/10/2026 métricas de sucesso e resultado **de cada
canal comercial** — e precisou corrigir o alvo: *"aqui é uma coisa
diferente… é da equipe de PRÉ-VENDAS… não estou falando sobre os
negociadores"*. Canal, aqui, é o NÚMERO DE WHATSAPP: o da TV, o da
prospecção ativa, o da loja, os dois que a IA atende.

**É outro funil, e a cadeia é a da decisão 37** — conversas →
agendamento → cliente na loja —, que até aqui só existia como meta
digitada. Agora é medida, em `api/funil.js?recurso=prevendas`.

**IA contra pessoa é a leitura que justifica a coluna `atendente`**,
escrita na 0054 com essa intenção e nunca lida até aqui. Os dois
blocos no topo da aba são isso.

**O vínculo é calculado na leitura, não gravado em rotina.**
`wa_conversa.lead_id` existe desde a 0054 e estava nulo; preenchê-lo
por varredura pediria um trabalho que ninguém roda e que envelhece
calado. O telefone é o que as duas pontas têm — mesma razão pela qual
o "Meu dia" mescla agenda e atendimento ao desenhar em vez de copiar
(decisão 41).

**O telefone não vem igual dos dois lados.** O WhatsApp manda
`554792331281`; o lead guarda `47996241555`. `chaveFone()` corta o 55 e
compara **DDD + os oito últimos** — o nono dígito é justamente o que
varia conforme quem digitou, e casar pela string inteira perderia os
números antigos, que são os do cliente que já ligou antes.

**O caminho curto existe e é o mais usado.** O uso real mostrou
atendimento aberto DIRETO da conversa, sem lead no meio — um de
03/10/2026 com prospector "IA – CAMILA". Medir só pelo lead diria que
a Camila não traz ninguém, no dia em que ela trouxe. Cliente na mesa é
cliente na mesa, por qualquer caminho, e os dois são contados.

**O achado foi que não havia o que medir.** Eram **205 conversas e
seis leads** no sistema inteiro, nenhum da última semana — a conversa
morria no WhatsApp. Um painel de zeros teria parecido "os canais não
convertem", que é a leitura errada mais cara possível: desliga-se um
canal que estava funcionando.

**A CONVERSA É O LEAD, e "Virar lead" era um passo artificial.** O
Derek corrigiu no mesmo dia: *"não tem nenhum sinal de que a conversa
(que na verdade é LEAD) virou um agendamento pelo menos"*. Duas coisas
erradas de uma vez — a fila não mostrava o que já tinha acontecido com
cada conversa, e pedia um cadastro antes de deixar marcar a hora.

**Agora o estágio viaja com a conversa** (sem contato, novo, em
contato, agendado com dia e hora, veio à loja, não veio, perdido) e
aparece no cartão e no topo do diálogo. Fila que não diz o que já foi
resolvido obriga a pessoa a abrir uma por uma para descobrir.
Conversa sem lead nenhum é "sem contato" — **lead NOVO que ninguém
tocou**, não ausência de coisa alguma; chamá-la de vazia esconderia
justamente a fila que precisa de trabalho.

**E o botão virou "Agendar", em um gesto só:** o lead nasce no
caminho, com nome, telefone e a **origem derivada do canal** (anúncio
na primeira mensagem ganha do canal, porque diz de ONDE a pessoa veio
e não só por onde entrou), e o agendador de três toques da decisão 27
abre em seguida. Quem está com o cliente na linha quer marcar a hora,
não cadastrar uma ficha antes — cada passo a mais é como o registro
deixa de ser feito. A criação é idempotente, como o "chegou".

**"Viraram lead" saiu da corrente do funil** pelo mesmo motivo: media
cadastro, não negócio, e punha um degrau artificial entre quem
escreveu e quem foi agendado. A cadeia é **conversas → agendados → na
loja → fechou**, e a tarja de alerta passou a olhar o AGENDAMENTO: é a
hora marcada que separa a conversa que andou da que parou.

**E a tela diz quando o zero é falta de registro, não falta de
resultado.** A tarja aparece enquanto menos de um décimo das conversas
virou registro, e some sozinha quando o hábito pega. Um décimo e não
zero: com 205 conversas para UM registro, exigir zero esconderia o
aviso justamente onde ele importa.

**A margem por canal do NEGOCIADOR foi feita no mesmo dia, e é outra
coisa.** O funil atribuía dinheiro por negociador e deixava a origem
só com contagem — volume alto com margem baixa parecia sucesso. Agora
`por_origem` traz `valor_vendido`, `carros_vendidos` e
`por_atendimento`. Em agosto–setembro: Google R$ 1.717 por
atendimento, TV R$ 1.775, Facebook **R$ 219** com 175 atendimentos —
quase metade do fluxo pelo pior retorno.

**O `meio_alcance` importado está sujo e é casado por PREFIXO ASCII.**
Vinte grafias para oito canais: "INDICAÇÃO" e "INDICA√á√ÉO" são o
mesmo canal (UTF-8 lido como MacRoman em algum ponto da planilha),
"FACHADA DA LOJA" e "FACHADA LOJA" também, e há "J√Å √â CLINETE" com o
erro de digitação dentro. O pedaço estragado fica sempre DEPOIS da
parte que distingue, então comparar o começo atravessa a sujeira sem
listar cada grafia errada — e sobrevive à próxima. O que não casa vai
para `outro` e **volta em `sem_canal`**, para a tela mostrar o que
está amontoado ali.

**Cada IA é lida sozinha, não somada.** O Derek pediu em 03/10/2026 o
resultado de cada uma separadamente — e tem razão: num bloco só, a que
trabalha carrega a que não trabalha, e a decisão de manter ou trocar um
número fica sem base. A fileira de comparação é uma IA por cartão mais
a equipe, que é contra quem elas se comparam. **Número de IA sem
conversa no período fica de fora**: cartão zerado ao lado de dois
cheios lê como "essa IA é ruim", quando ela só não estava ligada.

**A corrente não para em "sentou na mesa".** Duas IAs podem trazer o
mesmo tanto de gente e uma trazer quem fecha, então cada canal vai até
o carro e a margem — pelo `atendimento_id` do estoque. **Só carro
revendido tem margem**: o que está no pátio ainda não produziu, e somar
a compra daria prejuízo em todo canal. Essa perna falha em silêncio por
ser a mais frágil da corrente (26 dos 135 carros têm o vínculo); sem
ela a cadeia continua até "na loja", que é a pergunta principal.

**DUAS NOTAS, DUAS EQUIPES, e essa é a régua do Derek:** *"a métrica de
sucesso do pré-vendas é trazer o cliente na loja, a métrica do
negociador é transformar essa visita em venda"*. Por isso o cartão é
partido ao meio: `conv_total` (da conversa à mesa) é a nota da
pré-venda; `conv_venda` (da mesa à venda) é a do negociador. **Juntas
numa linha só, um canal que traz muita gente que não compra fica
indistinguível de um que traz pouca gente que compra toda** — e são
problemas opostos, um de qualidade do canal e outro de volume.

**Custo por canal não existe no sistema**, então isto é resultado, não
retorno. Não há categoria de marketing no financeiro; enquanto não
houver, não se calcula ROI — e inventar o custo seria pior que não ter
o número.

### 50. O DUT: o lojista pede numa página nossa, o administrativo acompanha

A Vaapty preenche o DUT/ATPV do carro que o lojista comprou e manda
reconhecer firma em cartório. Isso vivia num formulário do Google com
**1.278 respostas**, e o acompanhamento eram **dois comentários de
célula** — na prática, não existia: ninguém respondia "o meu já saiu?"
sem abrir a planilha e procurar a linha.

**São dois pedidos diferentes no mesmo formulário**, e é por isso que
`tipo` existe (0057): ou o lojista manda os dados e a Vaapty
**preenche**, ou ele manda a ATPV já preenchida e quer só o
**reconhecimento**. O segundo pula a etapa de preenchimento inteira —
tratar os dois como um só faria metade da fila parecer atrasada, e a
trilha do lojista mostraria um passo parado que nunca vai acontecer.

**O protocolo é o que se dita no WhatsApp.** `DUT-2026-0184` se fala
ao telefone; um hash de timestamp não. Sequencial por ano, com índice
único e laço de repetição — `max + 1` sozinho daria dois pedidos com o
mesmo número quando dois lojistas enviam no mesmo segundo, e sequência
do Postgres não serve porque o número zera a cada ano (mesma conta do
recibo, decisão 40).

**O lojista não tem login e nunca vai ter** — são dezenas de lojas.
`dut.html` é estática, como as páginas de assinatura (decisão 42), e o
POST público vem **antes da checagem de sessão**, como o webhook do
ZapSign e a ponte do WhatsApp. **Nada disso usa a chave de serviço:**
`dut_criar()`, `dut_anexar()` e `dut_estado()` são funções estreitas
da 0057. Numa rota pública, a chave abriria o banco inteiro a quem
descobrisse a URL — é a decisão 9 inteira em jogo.

**O arquivo é a exceção, e por isso mora no `api/foto.js`.** Escrever
no Storage exige a chave de serviço, e aquele arquivo é onde ela já
está confinada; levá-la para outro lugar seria espalhá-la. A LINHA do
anexo, essa não usa a chave — vai pela função estreita. **O que segura
uma rota pública que escreve arquivo**, em ordem: o token do pedido
(32 bytes, guardado em hash), a janela de duas horas, o teto de 10 MB
e os quatro tipos que o bucket aceita. Sem token não sobe nada.

**O bucket é o `documentos-veiculo` que já existe** (0008), que aceita
PDF e imagem até 10 MB. Bucket novo significaria política nova de
Storage e mais um lugar para o arquivo se perder (decisão 23).

**O arquivo vai em base64 dentro de JSON, nunca como corpo binário.**
O adaptador do Worker lê corpo como TEXTO: binário cru chegaria
corrompido **sem erro nenhum**, e só se descobriria ao abrir o PDF
meses depois. É o mesmo formato do anexo que já existia.

**Nada fica órfão:** token errado apaga o arquivo do bucket antes de
devolver o erro — a mesma ordem da decisão 6.

**A consulta pública mostra o MÍNIMO.** Quem tem um protocolo vê o
estado e as datas; nome, CPF, endereço e os arquivos ficam fora —
protocolo não pode ler o cadastro do comprador de outra pessoa. Mesma
régua da verificação da assinatura (decisão 42).

**Os passos são carimbados pelo servidor**, a partir do token de quem
marcou: "preenchido por quem" é a pergunta que importa quando o
cartório devolve o papel errado (0008). E **desfazer um passo apaga o
carimbo junto** — data de preenchimento num pedido que voltou para a
fila é mentira que ninguém vê.

**A fila abre no que dá trabalho**, não em tudo: entregue junto do
pendente obriga a procurar o que falta fazer. E **"o que falta" é o
mesmo texto que o lojista lê** na consulta do protocolo — sem isso,
"pendente" não diz o que cobrar.

**Cada passo mostra quando aconteceu, e quem marcou** (19/10/2026, o
financeiro: *"ali aparece a data do preenchimento mas não quando foi
pra cartório"*). O banco carimbava os três desde a 0057; as telas só
mostravam a bolinha. Agora a consulta do protocolo diz o dia e a hora
de cada passo e de quando o pedido foi feito — data não é dado do
comprador, então cabe na régua do mínimo acima —, e a fila do
administrativo mostra a trilha com o primeiro nome de quem marcou.
O nome **não** vai para a consulta pública: quem tem o protocolo não
precisa saber quem da equipe mexeu.

**A fila abre em QUADRO desde 28/10/2026** (o Derek: *"mostrar em
kanban, acho que fica melhor"*): Recebidos, Falta algo, Preenchidos, No
cartório, Pronto para entrega e os 15 Entregues mais recentes
(`COLUNAS_DUT`). O cartão é o da lista, e o botão dele é o que move de
coluna. A lista continua a um clique, e a escolha fica no aparelho.

**O quadro mostrou um passo que faltava (0090).** A coluna "No
cartório" nasceu vazia e o Derek perguntou se o sistema não tinha
registrado o que a Meiriane levou. Não tinha como: a 0057 tratava
"preenchido" como se o papel já estivesse lá, e o "só reconhecer" ia
de recebido direto a "Voltou do cartório" — que era o botão do cartão
enquanto o papel nem tinha saído, e parecia dizer que já tinha voltado.
O fluxo dele é **recebido → preenchido → no cartório → pronto para
entrega → entregue**, e levar ao cartório virou passo com data e nome
(`no_cartorio`, `cartorio_em`), também na consulta do lojista. Pedido
de antes disso que já voltou mostra o passo feito "sem data".

**O lojista é avisado sozinho, pelo celular do adm (28/10/2026).** O
Derek: *"avisar automaticamente o lojista que o documento já foi
reconhecido e está pronto pra ser retirado… e caso esteja faltando
algo, faça a mesma coisa… tudo pelo celular do adm, é claro"*. Quando o
pedido VIRA "pronto para entrega", ou quando o "falta algo" é gravado
ou muda, o `api/checklist.js` (`avisarLojista`) manda a mensagem pelo
número de operação (0058, `comercial = false`, preferindo o que tem
"adm" no nome), pela ponte, e a grava na conversa como da loja. O texto
é fixo (`textoAoLojista`): pronto para retirada (ou "vai ser enviado",
se a entrega é envio), ou "está faltando:" com o que a pessoa escreveu,
e o link da consulta do protocolo. **Só na mudança**: salvar o mesmo
pedido de novo não manda de novo. **Nunca derruba a etapa**: se falhar,
o cartão diz por quê e o botão WhatsApp continua ali.

**O DUT assinado digitalmente vai no WhatsApp do lojista** (13/11/2026, o
Derek: *"em vez de avisar o lojista que está pronto para retirada no endereço
da loja, devemos enviar no WhatsApp dele o DUT assinado digital"*). No cartão do
pedido, "Anexar o DUT assinado" (`?recurso=dut-assinado` no `api/foto.js`: a
linha com o token do adm, a chave só no Storage) grava o anexo "DUT assinado
(digital)". Com ele, o "pronto para entrega" manda o ARQUIVO pelo número do adm
(`enviarDutAssinado`) em vez do aviso de retirada, e o pedido fecha como
entregue pelo WhatsApp; anexado depois do pronto, "Mandar ao lojista pelo
WhatsApp" faz o mesmo. Sem o arquivo, segue o aviso de sempre.

**Por onde o DUT sai, e a observação que o lojista não vê (0100, a
Schell, 03/11/2026).** Correio, WhatsApp e retirada se misturavam em
"Entregues". A entrega ganhou o terceiro valor (`whatsapp`; `envio`
continua sendo o correio do formulário), o cartão mostra o selo e
deixa trocar, o botão final diz o que aconteceu ("Enviei pelo correio",
"Mandei pelo WhatsApp", "Lojista retirou"), e o quadro e a lista filtram
por entrega. **`obs_interna` é da equipe**: o "falta algo" vai ao
lojista (consulta e mensagem); a interna não entra em `dut_estado()`
nem em mensagem nenhuma — para "segurar o preenchimento" sem contar ao
cliente por quê. Mesma separação do `internas` da ficha (decisão 2).

**A forma da entrega é escolhida ao entregar (03/11/2026, o Derek).**
"Marcar como entregue" pergunta: Digital (WhatsApp), Envio (Correios) ou
Retirada na loja — e Correios só fecha com o código de rastreio, conferido
também no servidor (400 sem ele). A coluna Entregues separa as três.

**E o WhatsApp do adm mora no Administrativo** (`adm_whats`): a mesma
caixa de Conversas, com `operacao` — só os números fora do funil, pelo
filtro do servidor, porque a pessoa do adm não é gerente e não lê a
lista de números. **E sai das Conversas da pré-venda** (`comercial=1`, o
inverso): conversa com lojista e cartório não é lead, e o número do adm
nem aparece no seletor de lá.

**O que ficou de fora:** as 1.278 respostas antigas não foram
importadas. Elas estão fechadas (o papel já circulou), e trazê-las
encheria a fila de trabalho que ninguém vai fazer. Se o histórico for
necessário, o caminho é o mesmo do CRM: colar a planilha (decisão 13).

### 51. O quadro da pré-venda: as colunas são o que falta fazer

O Derek pediu em 05/10/2026 a visualização em kanban do funil de
pré-vendas, e corrigiu as colunas no mesmo dia: **Novo, Agendar,
Agendado, Reagendar, Compareceu, Já vendeu**.

**A correção é a decisão.** A primeira lista dele dizia "1º contato";
a segunda trocou por "Agendar". A diferença é que a coluna passou a
nomear **o que falta fazer**, não o que já aconteceu — quem olha o
quadro quer saber onde pôr a mão, e coluna nomeada pelo passado obriga
a traduzir mentalmente a cada leitura.

**Nenhum status novo foi criado.** As seis colunas são os estados que
o lead já tinha (0022): `novo`, `em_contato`, `agendado`+`confirmado`,
`nao_compareceu`, `compareceu`, `perdido`. O quadro é leitura, não um
segundo cadastro — duas verdades sobre o mesmo lead é o que a decisão
41 evita.

**Mover para uma coluna não é só trocar o status.** "Agendado" sem
data não existe, então a coluna abre o agendador em vez de gravar um
estado que mente; e "Já vendeu" pergunta o motivo (decisão 27), que é
o que salva a fila de virar lixeira. **Sair de agendado devolve a
data**: hora marcada num lead que voltou para a fila é compromisso que
ninguém vai cumprir.

**Arrastar é do computador; tocar é de todo lugar.** O arrasto do HTML
não existe no toque, então o cartão também abre um menu com as
colunas e o WhatsApp. Quem trabalha essa fila está com o telefone na
orelha, muitas vezes no celular — e um quadro que só funciona no
desktop não serve para ela.

**A lista continua ao lado do quadro**, porque é ela que tem a barra
de captura: quem atende telefone grava sem procurar botão (decisão
27). O quadro responde "onde ponho a mão"; a lista responde "acabei de
desligar, preciso gravar".

**O menu do cartão é onde a fila é trabalhada** (06/10/2026): ligar,
marcar a call, ler a conversa, anotar, corrigir o nome e mover.

**O nome se edita ali, não num cadastro.** O que chega do WhatsApp é o
que a pessoa pôs no perfil — "marysantinha710", "G..C Construções" — e
quem descobre o nome de verdade descobre no telefone, falando. Mandar
essa correção para outra tela é garantir que ela não aconteça.

**Marcar a call sem abrir o WhatsApp** existe porque a ligação às
vezes sai do telefone da mesa, ou o número foi chamado e não atendeu.
Sem esse botão a contagem só conta o que passou pelo WhatsApp, e aí
**ela mente para menos** — que é pior do que não ter, porque parece
certa.

**A conversa abre em JANELA, não em outra tela.** O histórico é
consulta, não destino: ele responde "o que já foi prometido a esta
pessoa" e devolve quem perguntou para onde estava. Trocar de tela para
ler três mensagens faz perder o lugar na fila.

**O quadro filtra por "agendados de hoje" e por número de call.** A
coluna AGENDADO junta a semana inteira, e quem abre de manhã quer quem
vem HOJE — com 29 cartões, o de hoje fica no meio dos de sexta. O
"hoje" só corta as colunas que têm hora marcada; nas outras ele
esvaziaria tudo e pareceria quebrado.

**A conversa original abre dentro do ERP**, do cartão ou da lista. O
histórico é o que diz o que já foi prometido ao cliente — ligar sem ele
é recomeçar a conversa do zero na frente dele. A busca é pelos **oito
últimos dígitos**: a conversa guarda o telefone com o 55 do país e o
lead sem, e o nono dígito aparece num e falta no outro (a mesma chave
do `chaveFone()`). Lead que não veio do WhatsApp diz isso, em vez de
abrir uma tela vazia.

**EXCLUIR ESCONDE, NÃO APAGA (0060).** Lead é a origem do funil: linha
que some leva junto a conversão do canal e o histórico de quem já
falou com a loja — e número que muda sozinho, sem ninguém saber por
quê, é número que deixa de ser lido. O excluído sai de todas as filas
e vive numa aba própria, de onde volta inteiro.

**A justificativa é obrigatória, e é ela que separa limpeza de
faxina.** Confirmação só pergunta se a pessoa quis; motivo pergunta
POR QUE. Sem ele, "excluir" vira o botão que se aperta para tirar da
tela, e ninguém responde depois se o que sumiu era engano de digitação
ou cliente difícil — a mesma lição do motivo de "perdido" (decisão
27). **"Oculta" quer dizer fora das filas de trabalho, não secreta:**
quem procurar acha, com o motivo e com quem excluiu, carimbado pelo
servidor.

**A GRADE É A AGENDA, e por isso ela AGE** (06/10/2026, o Derek:
*"colocar os botões de ação na lista de cima e fazer uma coisa só —
agenda interativa"*). Antes eram duas listas da mesma coisa: a grade
mostrava e a de baixo agia, e a pessoa olhava numa e trabalhava na
outra. Agora o cartão abre no clique com Chegou, confirmou, não veio,
ligar e remarcar.

**E cada agendamento aparece UMA VEZ SÓ.** O Derek: *"não estão todos
os agendamentos nos dois lugares"*. Estavam — a grade mostrava a
semana e a lista mostrava tudo, então o mesmo nome saía duas vezes e o
de outra semana só embaixo. **Duas listas da mesma coisa com recortes
diferentes é o que faz alguém achar que falta dado.** A lista de baixo
passou a ser só "fora desta semana".

**Os horários vão de 9h às 18h, de meia em meia hora** — é o
expediente da loja, e meia hora porque é assim que os horários reais
aparecem nas conversas (09:30, 14:30, 16:30). Só hora cheia empurraria
a pré-venda para o campo "outra" o tempo todo.
**Desde 17/10/2026 eles vêm da configuração da loja** (decisão 59):
sábado só até 13h, domingo nada.

**A agenda mostra a semana, de segunda a sábado.** A lista por dia
responde "o que tem hoje"; a semana responde "como está minha semana",
que é a pergunta da segunda de manhã. **O buraco é a informação** —
dia vazio no meio da semana aparece na grade e não aparece numa lista,
que só mostra os dias que têm algo (mesma razão da grade do "Meu dia",
decisão 41). Domingo fica de fora porque a loja não abre, e
agendamento que caia lá continua na lista de baixo.

**A lista diz a etapa com o MESMO nome do quadro.** "Em contato" na
lista e "Agendar" no quadro eram a mesma coisa com dois nomes, e quem
lê as duas telas traduzia na cabeça. `etapaDoLead()` é o lugar único.

**E dá para pôr lead à mão no quadro.** A conversa cria sozinha o que
chega pelo WhatsApp, mas quem liga, quem passa na loja e quem é
indicado no corredor não passam por lá — sem o botão, o quadro mentiria
por omissão.

---

**A CONVERSA MOVE O LEAD SOZINHA (0059).** O Derek descreveu o ciclo
olhando as mensagens da Ana e da Camila:

| de → para | o que dispara |
|-----------|---------------|
| — → **Novo** | toda mensagem que CHEGA de número desconhecido num canal comercial |
| Novo → **Agendar** | a primeira resposta do cliente **depois** de a loja falar |
| Agendar → **Agendado** | a loja confirma uma data **e** uma hora na mensagem |
| Agendado → **Compareceu / Reagendar** | alguém aperta "veio?" no dia |
| qualquer → **Já vendeu** | só à mão — o sistema não tem como saber |

**ACHAR DATA E HORA NÃO BASTA — e isso só ficou claro lendo as
mensagens reais.** O Derek perguntou por que não aparecia nada da Ana,
e ao ler 22 mensagens dela e da Camila no banco a resposta apareceu:
**a maior parte do que fala em hora é PROPOSTA, não confirmação.**

> "Tenho quarta-feira às 9h ou às 10h. Qual horário fica melhor?"
> "Já liberei seu horário das 15:30. Quer deixar marcado pra amanhã?"
> "Sábado às 10h é sua preferência. O horário ainda não está confirmado."

As três viram agendamento falso num leitor que só procura data e hora
— e **agendamento falso é pior que nenhum**: põe na agenda da semana
gente que não vai aparecer, e a pré-venda deixa de ligar para quem
ainda não marcou. **O erro que se prefere é o de deixar passar.**

**São três travas, e todas precisam passar:**

1. **UMA hora só.** "às 9h ou às 10h" é escolha, não marcação — e
   "das 08:30 às 12:30" é horário de funcionamento.
2. **Uma palavra de fechamento** (confirmado, agendado, combinou, te
   espero, fechado…). É **vocabulário de intenção, não molde de
   frase**: a Ana e a Camila escrevem diferente e as duas o usam.
3. **Nenhuma palavra que desmarca** — "ainda não", "qual horário",
   "prefere", "tenho vaga". Esta ganha da 2, porque "confirmado"
   aparece também em *"ainda não está confirmado"*.

**A data vem de cinco formas**, porque as duas usam todas:
`07/10/2026`, `06/10`, "dia 7", "hoje", "amanhã" e o dia da semana.
Faltavam as duas últimas, e era isso que deixava a Ana de fora.

**`ferramentas-agendamento.js` guarda os 25 casos**, que são mensagens
REAIS colhidas do banco — não exemplos inventados. A função é lida do
`api/atendimento.js`, não copiada: cópia dentro de teste envelhece
calada, e aí o teste passa enquanto o sistema erra.

**Só o que SAIU daqui conta.** O cliente propondo "pode ser dia 7 às
15h?" não é agendamento; agendamento é a loja confirmando.

**O QUE SE GUARDA É HORA DE PAREDE, e isto já esteve errado aqui.** A
primeira versão convertia para o instante UTC verdadeiro
(`Date.UTC(..., hora + 3, ...)`), com o raciocínio de que guardar
"10:00" como UTC puro jogaria o compromisso para as 7h — a armadilha
da decisão 22. O raciocínio é impecável sozinho e **discorda de todo o
resto do sistema**: o Agendador grava `"2026-10-06T10:00:00"` sem
fuso, e `horaBR` e `diaBR` leem **por fatia da string**, sem
converter. Então o que a IA combinava às 10:00 aparecia na agenda às
13:00. O Derek viu em 06/10/2026, com **trinta leads da semana já
marcados três horas adiante** — e a leitura é a pior possível: o
cliente chega e a loja o espera depois.

**A convenção é uma só, e é a da tela: o que está guardado é a hora
que se lê na parede de Joinville.** Mudá-la significa mexer em
`horaBR`, `diaBR`, no Agendador, nos filtros `agendado_para=gte.…` e
em toda comparação `.slice(0, 10)` da agenda semanal, de uma vez. O
`+3` sobrevive em um lugar só, nas duas guardas de "já passou" e
"muito longe", que comparam momento com momento: sem ele, horário
marcado para dentro das próximas três horas seria recusado e o lead
não sairia de AGENDAR. O caso `"seu horário para hoje as 17h"` é o que
cobre isso.

**E o teste encodava o bug, que é por que ele durou.** O
`ferramentas-agendamento.js` lia o resultado com
`toLocaleString("America/Sao_Paulo")` — convertendo de volta — e por
isso dava os 25 casos como certos num leitor que gravava errado. Agora
ele lê por fatia, igual à tela, e as 25 expectativas não mudaram:
**o que muda é o que o teste pergunta.** A pergunta certa não é se o
instante está certo em UTC; é se a hora que o negociador vê é a hora
que a IA combinou. **Quem escrever teste de data aqui lê o valor do
jeito que a tela lê.**

**A MENSAGEM DA LOJA PARA UM LID SEM MAPA ESPERA, NÃO SOME
(28/10/2026).** O Derek mostrou o Rafael confirmado pela Amanda
(Intermedicar, outro aparelho do número da prospecção) para 28/10 às
11h — e fora da agenda. O banco tinha a resposta do cliente ("ok às
11:00 horas estarei aí") e não tinha as duas mensagens da Amanda: o
WhatsApp as entregou à ponte endereçadas pelo LID, sem o telefone, e a
ponte descartava ("sem telefone (LID sem mapa)" no `/estado`, todas
"de mim"). Sem a confirmação, o leitor não tinha o que ler e o lead
ficou em Agendar sem hora. **Acontece na primeira mensagem para número
novo** — é justamente a prospecção. Agora ela espera na memória do
container (`esperandoLid`, até 24 h e 500 mensagens) e sai com a hora
original assim que o mapa chega, quase sempre na primeira resposta do
cliente; o `/estado` mostra quantas esperam. Container que reinicia
perde a fila.

**Na mesma leva, o "+ Agendamento" reaproveita o lead do mesmo
telefone** (DDD + oito últimos) em vez de criar outro: chegou às 10h47
um segundo "RAFAEL", e a conversa ficou num lead e a visita no outro.
Nome, carro, cidade e origem que já estavam ficam; "novo" não puxa de
volta quem já andou. E o leitor de agendamento tira prazo ("2h antes",
"com 2h de antecedência", "daqui a 2h") antes de contar as horas — não
foi a causa do Rafael (por extenso passa), mas "me avisa 2h antes"
derrubava a confirmação na trava de uma hora só.

**O `pushName` DA MENSAGEM QUE SAI É O NOSSO NOME, não o do
cliente** — e isso virou 213 conversas chamadas "Vaapty Joinville".
O Derek viu o quadro com sete cartões idênticos e perguntou por quê.
A `wa_receber` guardava "o nome mais recente que não for vazio", então
bastava a IA responder para o nome do cliente ser trocado pelo nosso;
em conversa que a loja começou (prospecção ativa), o nome do cliente
nunca chegou a existir.

**Só a mensagem que CHEGA traz nome (0061), e a guarda é no banco.**
A ponte também parou de mandar, mas ela pode ser republicada sem a
correção e o erro voltaria calado — no banco ele não entra, venha de
onde vier.

**178 nomes foram recuperados do texto da própria IA**, que trata o
cliente pelo nome ("Oi Josiela, tudo bem?"). Só com inicial maiúscula,
para "Oi, tudo bem" não virar o nome "tudo", e só onde o nome estava
vazio. O que não deu para recuperar mostra o telefone — que é honesto,
e melhor que o nome errado.

**Mensagem que SAI não cria lead.** Escrever para um número que nunca
respondeu é prospecção, não lead, e encheria o quadro de gente que
nunca falou com a loja. A exceção é a saída que já confirma data e
hora: aí é agendamento, e agendamento sem lead não existe.

**Compareceu e perdido não reabrem sozinhos.** Quem saiu da fila saiu
por decisão de gente, e mensagem nova depois da visita é o caso comum,
não a exceção — sem essa guarda, um "obrigado!" do cliente devolveria
o lead para o funil.

**"Não veio" derruba a data junto.** Hora marcada que já passou não é
compromisso, é ruído na agenda de quem vai remarcar. **Mas o horário
perdido fica no histórico** (23/10/2026): o servidor guarda em
`remarcacoes` `{de, nao_veio: true}` antes de apagar a data, e a agenda
o desenha no lugar onde estava — vermelho "não veio" enquanto ninguém
remarcou (tocar abre o agendador), tracejado "remarcou · para 25/10 às
10h" depois. Faltas de antes dessa data não têm o horário guardado.

**Cada dia diz quantos estavam agendados e quantos vieram** (28/10/2026,
o Derek), e a semana soma os dois ao lado do título, com a
porcentagem. Agendado é todo horário marcado para o dia, inclusive quem
faltou ou faltou e remarcou — é contra o horário que a pré-venda é
medida (decisão 49). O fluxo aparece à parte ("+2 fluxo"): ele não foi
agendado, e somá-lo poria na conta da pré-venda visita que ela não
trouxe. Dia que não chegou mostra só os agendados.

**Cada cartão diz quem agendou e de onde o cliente veio (0098, o
Derek, 29/10/2026: *"qual a pré-vendas que agendou o cliente; se foi
uma IA, qual IA; se foi uma pessoa, qual a pessoa"*).** É carimbo do
banco, não campo da tela: o gatilho `lead_marca_agendou` grava
`agendado_por_nome` e `agendado_em` toda vez que o horário muda. Com
usuário (o agendador, a caixa de Conversas) vale o perfil; sem usuário
(a ponte, o cron), `wa_lead_avanca` decide pela mensagem que confirmou —
id da Flávia em `ia_resposta`/`ia_retomada` → "IA - Flávia"; número de
IA → "IA - Ana" / "IA - Camila"; o resto → "Celular · <número>", que é
alguém digitando direto no aparelho (não dá para saber quem). Vale o
último a marcar; os anteriores estão em `remarcacoes`. Os 339 que já
estavam agendados foram preenchidos pela última mensagem da loja que
cita a hora marcada: 320 achados, 19 ficam "não registrado" — palpite
seria pior. No "Chegou", quem agendou vira o PROSPEC do atendimento
quando ninguém digitou o prospector.

**O fluxo que era um agendamento** (12/11/2026, o Derek: o cliente que a IA
agendou chegou, a loja não viu e abriu como fluxo — duplicado, o lead não ficou
"veio" e a IA seguiu acompanhando). "Era um agendamento — ligar ao lead", no ⋯
de Atendimentos e no cartão de fluxo da agenda (`LigarAoAgendamento`,
`?recurso=lead&acao=candidatos|ligar`): o lead vira compareceu com aquele
atendimento, e o atendimento perde o fluxo — origem do lead, PROSPEC de quem
agendou, sem "como conheceu". "Nunca vai ser fluxo se eu unifiquei com o lead."
O ligar automático por telefone (`leadQueVeio`) faz o mesmo com a origem.
E o telefone avisa antes (`AvisoLeadDoTelefone`, `?recurso=lead&acao=do-telefone`):
no "+ Cliente de fluxo" e no "Novo atendimento", digitado o número de um lead,
aparece de quem é e em que pé está; no fluxo, "É ele" troca o fluxo pela
chegada do agendamento (o mesmo `compareceu` do "Chegou"). Na
agenda, o agendamento se exclui ("excluir agendamento", com motivo, esconde
como a 0060) e o fluxo também (gerente, apaga o atendimento). **Agendamento só a
gestão exclui** (13/11/2026, o Derek): lead agendado ou confirmado, o servidor
recusa quem não é gerente — quem desmarcou é "não veio" ou remarcar.

**Quem prospectou, no "+ Agendamento"** (13/11/2026, o Derek): a lista da
equipe e as IAs (`IAS_AGENDAM`). Vai para `prospector_nome` e, depois de marcar o
horário, para `agendado_por_nome` — o carimbo do banco põe quem digitou, e a
escolha vale por cima (o PATCH aceita `agendado_por_nome`).

**A conversa abre por cima da agenda (27/11/2026, a Amanda pelo suporte).** O "conversa" do cartão abre a `ConversaPopup` (ler, ligar) sem sair da Agenda; "Responder: abrir em Conversas" leva à caixa.

**"Recuperação" muda a origem** (a Schell, 03/11/2026): é o cliente que a
equipe foi buscar de volta, então o atendimento nasce `recuperacao`, com
PROSPEC "RECUPERAÇÃO", e não `fluxo_loja`.

**O cliente de fluxo responde como conheceu a loja** (`como_conheceu`,
0098, chips em `ComoConheceu`): TV, fachada, rádio, Facebook/Instagram,
Google, indicação, já é cliente, outdoor ou outro. É obrigatório na
janela do fluxo e no "Novo atendimento" com origem fluxo. A origem
continua `fluxo_loja` — é como o funil o conta —; isto é o porquê. No
"Chegou" do agendado, a origem do lead aparece para ser confirmada com
o cliente: a que vem do número de WhatsApp é palpite.

**Os estados do cartão na agenda** (`ESTADO_AGENDA`), cada um com cor
E palavra — cor sozinha não se lê ao sol, palavra sozinha não se acha
numa grade de 60: agendado (branco), confirmou (verde ✓), passou a
hora e ninguém marcou (amarelo "veio?" — a pergunta, diferente do
vermelho, que é a resposta), veio (roxo), fechou (verde cheio, pelo
status do atendimento), não veio, remarcou e o fluxo (azul). Os de
quem veio e de quem faltou vêm da fila `semana`, à parte da agenda em
aberto.

**"Já passou?" se compara pela hora de parede** (`jaPassou`). O
`Date.parse` lia "…T14:00:00+00:00" como 14h UTC — 11h em Joinville —,
e às 12h17 o agendamento das 14h já aparecia vermelho, e o quadro
perguntava "veio?" três horas antes. Mesma armadilha da hora da IA,
acima: **quem comparar agendamento com agora usa `jaPassou`.** E a pergunta
"compareceu?" **só aparece depois da hora marcada**: perguntar três
dias antes treina a pessoa a ignorar o botão, e aí ele deixa de valer
no dia em que importa.

**Quem decide é a função do banco, não a ponte.** A ponte só diz o que
aconteceu; a regra viver em dois lugares é como ela passa a divergir de
si mesma. E falha em silêncio: o funil é consequência da conversa, e um
erro ali não pode fazer a ponte devolver erro e reentregar a mensagem
em laço.

### 52. Ligar pelo WhatsApp: o botão abre, quem disca é o aplicativo

O Derek pediu em 05/10/2026 ligação pelo WhatsApp para o cliente,
escolhendo de qual número sair, com o fone do computador. Pesquisei
antes de prometer, e o que dá para fazer é menos do que parece.

**Não existe link que inicie a chamada.** O WhatsApp não publica
esquema de URL para isso, e a biblioteca da ponte (Baileys) sabe
dizer que ENTROU uma chamada mas **não sabe fazer nem atender** — o
protocolo de voz não está implementado em nenhuma biblioteca pública.

**A API oficial existe e tem um custo escondido.** O
[Business Calling API](https://developers.facebook.com/docs/whatsapp/cloud-api/calling/)
saiu em julho de 2025 e a chamada iniciada pela empresa vale no Brasil.
Mas exige o número na **Cloud API**, e número na Cloud API **sai do
aplicativo e dos aparelhos conectados** — ou seja, sai da ponte, para
de registrar conversa e para de alimentar o funil (decisão 48).
**Escolher ligar por um número é escolher perder a coleta dele.**

**Então o botão faz o possível, e diz o que faz.** Abre a conversa no
aplicativo instalado (`whatsapp://`, não `wa.me`, que daria a volta
pelo navegador) e a pessoa aperta o telefone lá. O fone com microfone
funciona porque quem liga é o aplicativo. **Quem trocar isto por um
link que promete discar está prometendo o que o WhatsApp não entrega.**

**A escolha do número não finge escolher.** O WhatsApp do computador
fica logado em um número por vez, e nenhum link troca de conta. A tela
então diz **em qual janela a pessoa precisa estar**, com o número
dela, e lembra a última escolha. Dizer "ligue pela Ana" e abrir a
janela da loja seria pior que não oferecer escolha nenhuma.

**Na conversa, o número sugerido é o que recebeu a mensagem** — é o
que o cliente conhece, e ligar de outro faz a chamada parecer de
desconhecido.

**Número de operação não aparece na lista** (0058): não se liga para
cliente pelo número do administrativo.

**O botão está onde a pré-venda trabalha**: na lista de leads, no
quadro, na tela de agendamentos (é lá que se confirma na véspera) e na
conversa. Em cada um, "Ligar" e "Mensagem" ficam lado a lado — são
gestos diferentes, e um só botão obrigaria a escolher antes de saber.

**O `ferramentas-escopo.js` pegou um erro real aqui**, e vale
registrar: o diálogo de ligação caiu dentro de `Agendamentos` enquanto
o botão ficou em `FunilLeads` — exatamente o caso da decisão 7, que
transpila sem reclamar e quebra na tela. O teste acusou "chama
setLigando() sem declarar o estado" antes de qualquer clique.

### 53. As ações: o quadro mostra o estado, a lista diz em quem encostar

O Derek pediu em 05/10/2026 uma aba de **ações** — *"tarefas para o
meu pré-vendas fazer de acordo com certas situações, como se fosse uma
programação de automação, mas feita manualmente através de listas de
ação"*. O exemplo dele virou a primeira regra: cliente há três dias em
AGENDAR que ainda não agendou.

**São perguntas diferentes, e é por isso que são duas telas.** O
quadro responde "onde cada um está"; olhar estado **não revela quem
está parado há tempo demais**. Sem a lista, o lead que ninguém tocou
fica no mesmo lugar para sempre e ninguém percebe — o mesmo vazamento
silencioso que a decisão 27 descreve no agendamento que passou.

**As regras são CALCULADAS, não gravadas, e isso é a decisão
principal.** Não existe tabela de tarefas para criar, marcar como
feita e limpar: a lista é consequência do estado, então **ela se
esvazia sozinha quando o trabalho é feito** — e volta a encher
sozinha. Um "marcar como feito" que não mudasse o lead seria mentira
que o quadro desmente na tela ao lado.

**"PARADO" ERA IMPRECISO, e o Derek pegou:** *"aqui o parado seria: o
cliente não respondeu, certo?"*. Não era — queria dizer **nada mudou**,
que junta dois problemas opostos:

| quem falou por último | o que fazer |
|-----------------------|-------------|
| **eles** | nós devemos resposta — responde agora |
| **nós** | o cliente sumiu — é ligação, não mensagem |

Mensagem ele já não respondeu; mandar outra é repetir o que não
funcionou. Numa lista só, a pré-venda não sabe o que fazer com o nome
que está vendo. Agora são duas, mais uma terceira para o lead que
entrou por fora do WhatsApp e não tem conversa nenhuma — ali só o
telefone resolve.

**O prazo desce a HORAS.** A pré-venda da Vaapty responde em minutos:
exigir um dia inteiro para chamar alguém de sumido esconde justamente
a janela em que ainda dá para recuperar. O seletor vai de 4 horas a 14
dias.

**A ordem das listas é a ordem de urgência**, porque é a ordem em que
devem ser trabalhadas: quem está na loja hoje, quem passou da hora sem
desfecho, a confirmação de amanhã, quem escreveu e espera agora, quem
parou em Agendar, os novos intocados, quem não veio, e por último os
perdidos de seis meses atrás — que voltam porque **enquanto a pessoa
tem um carro para vender, é lead** (decisão 27).

**Lista vazia não aparece.** Painel cheio de zeros ensina a ignorar o
painel, e aí o dia em que algo encher passa batido.

**Mas o controle precisa dizer sobre o que ele manda.** O Derek mexeu o
prazo de 1 para 14 dias, não viu número nenhum mudar e concluiu que não
filtrava. Estava filtrando — nas listas de prazo, que estavam vazias.
Agora a tela nomeia quais obedecem ao prazo e, quando todas estão
vazias, diz isso em vez de simplesmente não mostrar nada.

**"Escreveram e ninguém respondeu" fica fora do prazo de propósito:**
ela é AGORA. Exigir idade mínima ali esconderia justamente quem acabou
de escrever, que é o mais urgente de todos.

**A ação acontece NA LINHA** — ligar, zap, abrir a conversa, agendar,
e o "veio / não veio" onde a pergunta cabe. Quem trabalha essa fila
está com o telefone na orelha e não pode trocar de tela a cada nome
(mesma régua da barra de captura, decisão 27).

**"Parado há N dias" é ajustável na tela**, de 1 a 14. Três é o padrão
porque foi o número que o Derek deu, mas o ritmo da casa muda e a
régua não devia exigir deploy.

**A CALL É CONTADA PELO BOTÃO, nunca digitada (0062).** O Derek pediu
para ver se é a 1ª, a 2ª, a 3ª — e o número muda a conversa: a
primeira ligação é apresentação, a quinta é outra coisa, ou se insiste
de outro jeito ou se para de insistir. Ninguém anota "foi a terceira"
com o telefone na orelha, então um campo digitado ficaria em branco
como todo campo que se pede para preencher depois.

**Conta TENTATIVA, não conversa.** O sistema não sabe se atenderam, e
fingir que sabe seria pior. "4ª call" quer dizer que se tentou quatro
vezes — que é exatamente o que faz decidir se vale a quinta.

**A contagem acontece no gesto que é a ligação**, não ao abrir o
diálogo: quem abre pode fechar sem chamar ninguém. E o diálogo avisa
qual vai ser ("vai ser a 3ª"), porque é antes de discar que isso muda
o que se diz.

**Zero aparece como "nunca ligaram", não como "0ª".** É o caso que
mais pede ação, e um zero o esconderia dentro de um número.

**O filtro de call atravessa TODAS as listas**, e é com ele que se faz
a lista personalizada que o Derek pediu — "só de primeira call". A
pergunta "quem ainda não foi chamado" não pertence a uma lista só.
`10` quer dizer dez **ou mais**: quem já levou dez ligações é uma
decisão, não um número.

**O que ainda não existe:** regra escrita pelo gerente. As oito são
código, e acrescentar uma pede uma linha em `?recurso=acoes`. Um
editor de regras só se paga quando a lista das oito deixar de servir —
e aí o pedido virá com o caso que falta.

### 54. O Shinkai leva só o que já está no servidor, e o reenvio não acrescenta foto

O Derek viu em 05/10/2026 o Veracruz MJA5B27 com **3 fotos** no
Shinkai e sem responsável, ao lado de um Creta com 19 — e o sistema
tinha 11 fotos do Veracruz.

**O dado não tinha se perdido; o envio foi cedo demais.** Fui ao banco
antes de teorizar: as 11 fotos subiram uma a cada 2 s, das 14:09:36 às
14:09:56, e o envio ao Shinkai terminou às 14:09:48 — a consulta à
tabela `foto` rodou com três linhas dentro. O negociador salvou a
ficha, as fotos começaram a subir, e ele apertou "Enviar ao Shinkai"
no mesmo instante. O botão deixava, porque `liberado` só exige **uma**
foto no servidor (decisão 1).

**E o reenvio não conserta.** Reenviei o carro com as 11 fotos: a
resposta deles veio `acao: atualizado`, `fotos: 0`, e a ficha no CRM
deles continuou com as três. **O envio de um carro que já existe lá
não acrescenta foto** — conferido duas vezes no mesmo dia. As que
faltam entram pelo painel deles (Editar → Adicionar foto), ou o
Mateus muda isso do lado de lá; está em PENDENCIAS.md.

**Então o botão espera as fotos subirem.** Enquanto houver foto
`aguardando` ou `enviando`, ele fica apagado e diz quantas faltam.
Foto com `erro` não trava — a pessoa pode ter desistido dela —, mas a
tela avisa que ela não vai e manda usar o "Tentar". **Quem afrouxar
essa espera reintroduz o carro pela metade, e sem volta.**

**O aviso diz só o que falta (19/11/2026, o André Bruno pelo botão de suporte: *"não está deixando enviar ao
Shinkai, alegando que não enviei as fotos"*).** As 15 fotos estavam no servidor; faltava a condição dos pneus, e o
link do Lançamento dizia "completar as fotos e a ficha" em qualquer caso. Agora ele nomeia o que falta, e o botão
apagado do Shinkai diz "Libera quando a ficha estiver completa. Falta: …".

**O número que a tela mostra é o DELES.** "11 fotos enviadas" era o
nosso número e dizia que estava tudo certo enquanto o Shinkai
registrava 0. Agora sai "11 enviadas · o Shinkai registrou N", e
quando N é menor a tela explica por quê. O resultado (`shinkaiFotos`,
`shinkaiAvisos`) passou a ficar na ficha em vez de só no estado da
tela — antes, recarregar apagava o aviso, e era assim que um carro
ficava a tarde inteira pela metade sem ninguém ver.

**O responsável vai certo daqui, e isso foi conferido ponta a ponta.**
O atendimento tem `ANDRÉ BRUNO` (byte a byte igual ao cadastro), o
`shinkai_nome` dele é `André Bruno`, a consulta pelo token do usuário
devolve isso, a equipe deles tem exatamente `André Bruno`, e a
resposta veio sem aviso. **No Editar da ficha deles o campo mostra
"André Bruno · Negociador"; o cartão da lista é que não imprime
"Responsável".** O Creta, cadastrado pelo painel deles, mostra. É
pergunta para o Mateus — o cartão parece ler outro campo que não o
`comprador_responsavel` da API. **Não há o que mudar aqui**, e mandar
o nome sob outro campo é o erro que a decisão 46 proíbe.

### 55. O quadro depois do primeiro dia de uso do Diego

O Diego, da pré-venda, usou o quadro em 07/10/2026 e mandou, no
WhatsApp, uma lista do que atrapalhava. O que ficou de pé:

**Ligar ou ler a conversa não fecha o menu do lead.** Abrir o discador
ou a conversa fazia `setMenu(null)`, e a pessoa voltava ao quadro sem
conseguir mais *alimentar* o lead — agendar, reagendar, anotar —,
porque o cartão tinha saído do filtro em que ela estava (uma call a
mais e o filtro "1ª call" já não o mostra). **Ligar é o meio; registrar
o que foi combinado é o fim.** Agora o menu fica aberto atrás, e a
conversa devolve a pessoa a ele (o botão diz "voltar", não "fechar").
Quem fechar o menu junto de novo quebra o fluxo outra vez.

**Dentro da conversa cabem os dois gestos que a leitura provoca:**
ligar e corrigir o nome — é lendo que se descobre que
"marysantinha710" se chama Mary. A gravação do nome e do carro mora em
`alterar()`, num lugar só, porque menu, conversa e discador podem estar
abertos juntos, cada um com a sua cópia do lead.

**Contato futuro é a sétima coluna, e não é status novo.** É o lead em
`novo` ou `em_contato` que TEM `proximo_contato` — o mesmo "ligar
depois" que a Lista já gravava e que no quadro ficava escondido dentro
de AGENDAR, misturado com quem ninguém tocou. A coluna sai da **data**
(`ehContatoFuturo`, em `etapaDoLead`), por isso `status` é vazio no
`COLUNAS_LEAD`. Mover para ela abre o `QuandoVoltar` — chips de dia
antes do calendário, como o agendador —, e mover para qualquer outra
leva a data junto: retorno marcado num lead que voltou para a fila é
promessa que ninguém vai cobrar. Fica entre AGENDAR e AGENDADO, que é
onde ela pertence no fluxo; as seis colunas ditadas pelo Derek
(decisão 51) continuam todas lá, na ordem dele.

**Prospecção é a oitava coluna, logo depois de Novo (26/10/2026), e
também não é status novo**: é o lead `novo` com `origem = prospeccao`
(`ehProspeccao`, em `etapaDoLead`) — gente que a loja foi buscar, não
que escreveu. Do Agendar em diante segue o caminho de todo lead.
Mover para ela grava a origem; o inverso (de Prospecção para Novo) não
existe, porque a origem é fato e trocá-la mentiria no funil por canal.
O `ferramentas-quadro.js` voltou a rodar junto — ele estava quebrado
desde a cara de WhatsApp das Conversas, que pôs JSX no trecho que ele
lê.

**"De hoje" em Contato futuro é o que VENCEU, não só o que é de hoje**
(o Diego: *"e essa ter filtro 'hoje' pra ela"*). Retorno de ontem que
ninguém fez é justamente o que o filtro existe para achar; escondê-lo
sob "hoje" seria o vazamento silencioso da decisão 27. Em Agendado e
Reagendar continua sendo o dia exato. **Isso é leitura minha** — se a
casa quiser só o dia exato, é `soHoje()`.

**As Ações respeitam o retorno marcado.** "O cliente sumiu há 3 dias",
"parado em Agendar" e "novos que ninguém tocou" **não cobram** quem tem
`proximo_contato`: ele tem dono, a pessoa já decidiu quando ligar. Em
vez disso nasceu a lista **"Ligar de volta: o dia chegou"**, que só
acende quando a data chega ou passa. Sem essa exclusão, a coluna nova
criaria cobrança duplicada por algo já resolvido.

**Fora da região é uma marca à mão OU uma cidade fora da lista (0064,
0065).** A 0064 deu ao lead a cidade; o Diego notou que não havia como
colocar alguém em "fora da região" (*"botão acho que já serve"*) — a
pré-venda sabe que o cliente é de longe antes de saber a cidade, e não
vai parar a ligação para digitar. As duas fontes se somam
(`foraDaRegiao`): quem marcou à mão não perde a marca ao digitar uma
cidade. Quando é a cidade que põe o lead fora, o botão não finge
desfazer — diz para corrigir a cidade.

**Quem é de fora SAI das colunas de trabalho** (o Diego, vendo o Rudi
Reizel marcado em laranja e ainda em AGENDAR: *"faltou ele sair dessa
lista"*). Eu tinha escrito, em comentário, que fora da região era "fila
à parte, não cor no cartão" — e implementado só um filtro que se
liga. A marca mudava a cor e o lead continuava no meio de quem atravessa
a cidade em vinte minutos. Agora ele some de **Novo, Agendar e Contato
futuro** (`escondidoPorFora`) e mora no chip "fora da região", que diz
quantos são — sem o número, quem sai das colunas parece ter sumido do
sistema.

**Só dessas três, porque são onde ainda se decide ligar.** Quem já tem
hora marcada, não veio, chegou ou foi perdido **continua onde está**:
esconder um agendamento só porque a pessoa mora longe faria a loja
perder a visita que ela mesma marcou. A marca é sobre o esforço de
prospecção, não sobre uma visita que já existe. A busca continua
achando todo mundo, de fora ou não.

**As Ações também deixam de cobrar quem foi marcado à mão** ("sumiu",
"parado em Agendar", "novos"). **Só a marca, não a cidade**: a lista de
cidades mora na tela, e levá-la ao servidor criaria duas listas do mesmo
recorte. Lead que está fora só pela cidade digitada some do quadro mas
ainda aparece nas Ações — se incomodar, é marcar com o botão.

**O mapa perdeu para o dado.** `REGIAO_LOJA` tinha Rio Negrinho, Mafra e
Itaiópolis como "da região"; o Diego marcou à mão um lead de Rio
Negrinho como fora, e Mafra e Itaiópolis são mais longe ainda. Saíram da
lista. As demais continuam sendo chute meu.

**O DDD não é palpite de cidade.** O 47 cobre de Joinville a Blumenau e
Itajaí (90 km), e quem muda de cidade leva o número antigo. Chutar por
ele poria "perto" em quem está longe. **`REGIAO_LOJA` é um chute meu,
feito por mapa** — o Derek corrige a lista, que mora no código.
Cidade em branco **não** é "fora": é "ninguém perguntou ainda".

**A busca ignora etapa e todos os outros filtros, e vai ao servidor.**
Com texto digitado, mês, call, "de hoje" e "fora da região" ficam de
lado: ele procura alguém, e a resposta é "está em tal coluna" — não
"está, mas o filtro o escondeu". O quadro só traz os 300 mais novos;
uma busca que varresse só a tela diria "nada" sobre quem entrou há dois
meses. O telefone casa pelos **dígitos** (`*4*7*9*…*`, um superconjunto
que a tela refina), e **excluídos também são procurados**, com o
motivo, numa linha à parte. Ao limpar a busca o quadro recarrega, para
o excedente do servidor não ficar nas colunas.

**ESC fecha a janela de cima, por UM ouvinte no documento.** Um ouvinte
por janela fecharia o menu, a conversa e o discador de uma vez, já que
podem estar abertos juntos. O ouvinte clica no fundo da janela de maior
`z-index` — que é o que toda janela da casa já faz para fechar —, então
janela nova ganha o ESC sem código. O "Mais" do celular é `z-40` e as
janelas `z-50`: a última no DOM nem sempre é a que se vê, e as de
`display:none` não contam. Campo que trata o próprio ESC (cancelar a
edição do nome) chama `preventDefault()` e a janela fica.

**A conversa mostra o dia** (*Hoje*, *Ontem*, *06/10/2026*), como o
WhatsApp. A hora do balão ("14:32") não diz de qual dia, e a pergunta de
quem lê antes de ligar é "foi hoje ou semana passada?". **O dia é o de
Joinville**: mensagem das 22h30 cairia no dia seguinte em UTC, e a
conversa de ontem à noite apareceria como "Hoje" (a armadilha da
decisão 22).

**`ferramentas-quadro.js` guarda essas regras** — em que coluna o lead
cai, quando está fora da região, qual o dia da mensagem —, lidas do
próprio `index.html`.

### 56. O financeiro, parecido com o da Camisetas Já: a primeira fase

O Derek mandou em 11/10/2026 o pacote do financeiro da Camisetas Já
(*"faça o financeiro parecido com esse"*) — o outro projeto dele, a
referência de um BPO já em produção. Li a documentação, a tela de ~6.100
linhas e o backend antes de propor. O que veio dele foi o **modelo**, não
o código: lá é Planilha Google + Apps Script, aqui é Postgres; lá a
venda é a OS, aqui é o carro; lá há franquia, royalties e DTF, aqui não.

**A ideia que o Vaapty ainda não tinha é a de abrir pelo que está
errado.** O pacote começa em "Pendências — tudo que precisa de ação, num
lugar só", e separa as telas em *todo dia* e *fim do mês*. O número que
importa não é quanto existe, é quanto está errado. Seis abas soltas
diziam onde ficam as coisas, e não o que fazer primeiro — foi assim que
3.684 de 3.756 lançamentos ficaram sem categoria sem ninguém ver.

**Escolha do Derek: começar por menu em grupos + Pendências.** As outras
fases ficam registradas para quando ele pedir: Conciliação como tela
própria (fila do extrato com sugestão), Balanço, Ano, Investimento e
payback, e os cadastros (Sócios, Mensais, plano de contas com natureza).
Premissas que segui sem perguntar, e que valem para as próximas: manter a
identidade visual do Vaapty (copiar o azul-marinho deles criaria dois
sistemas na mesma tela); tudo no Supabase; as regras da Camisetas (OS,
royalties, SDR) **não** vêm; o caixa em dinheiro (gaveta) fica de fora,
porque o Vaapty opera por PIX e transferência.

**As conferências moram numa função do banco (0066, `fin_pendencias`),
não no Node.** São oito contagens sobre milhares de linhas, e trazer 3.756
lançamentos só para contar quantos não têm categoria seria mandar meio
megabyte a cada abertura. E a função se testa contra os dados reais
direto no editor do painel — foi assim que cada contagem foi conferida
antes de existir tela. É `security invoker`: roda com a RLS de quem
chamou, e **recusa quem não é do financeiro em vez de devolver zeros**,
porque um painel que diz "nada pendente" a quem não enxerga nada é a
leitura errada mais cara.

**Os dados reais mudaram o desenho, duas vezes** — a lição que o pacote
repete (*"teste com os dados reais antes de publicar"*):

- **As pendências começam em 01/10/2026 (0120, 08/11/2026, o Derek: "tudo
que é antigo, setembro pra trás, pode eliminar; vamos deixar outubro
redondo e novembro perfeito").** Nada foi apagado: `fin_pendencias` e as
vendas sem recebimento só olham dali em diante (`inicio`). Sem categoria
caiu de 3.460 para 3, carro sem carro de 184 para 154, folha sem pessoa de
45 para 15, meses sem fechar de 7 para 2.

**"Carro vendido sem recebimento lançado" ficou de fora.** Os 487
  vendidos estão TODOS sem data de venda (a importação da planilha só
  trouxe a semana); a conferência acusaria quase todos, e alarme falso é
  o que faz um painel de pendências deixar de ser lido. A tela diz que
  não confere isso. Entra quando a venda tiver data.
- **"Extrato parado" entrou, e não estava no plano.** O último movimento
  importado é de 30/09 e nenhum mês está fechado — a conta que mais
  precisa de atenção não aparecia em nenhuma lista.

**O cartão de "sem categoria" mostra a quantidade e não o valor.** Somar
entrada e saída de milhares de linhas dá R$ 66 milhões de movimento
bruto, que é verdade e não diz nada. A quantidade é o que se resolve.

**Zero aparece em verde, no fim, em vez de sumir.** Cartão em dia não
pode ocupar o lugar de cartão com problema, mas um cartão ausente deixa a
dúvida de "será que conferiu?".

**O atalho chega no MÊS da pendência.** O lançamento sem categoria de
agosto não está na tela de outubro; `aoMudarMes` leva o seletor junto.

**As abas viraram destinos do painel lateral, não pílulas no topo** (o
Derek, logo depois: *"esses menus devem aparecer na barra lateral"*).
Nasceram como pílulas em dois grupos; ele mandou para a lateral, que é
onde a casa pôs a navegação — e dois níveis para a mesma coisa é o que a
decisão 51 já tinha desfeito na pré-venda. São oito destinos em
`destinosPara()` (`fin_pendencias`, `fin_lancamentos`, `fin_recebimentos`, `fin_contas`,
`fin_carros`, `fin_fechamento`, `fin_dre`, `fin_folha`), roteados pelo
`ABA_FIN` — mesmo desenho do `ABA_PV`, pela mesma razão: o menu e o
roteador precisam concordar, e dois mapas divergem no primeiro
acréscimo. `grupo` é o rótulo que o painel escreve acima dos itens (*todo
dia*, *fim do mês*), **uma vez, quando muda** — e vale para qualquer área
que queira agrupar. O destino único `financeiro` deixou de existir.
**Desde 24/10/2026 a tela atual é guardada** — o Derek pediu que
atualizar a página não mudasse de tela. Fica na sessão da ABA
(`sessionStorage`, `vaapty:tela` e `vaapty:aberto`), não no aparelho:
aba nova começa nos atendimentos, e tela que o perfil não tem mais cai
no `permitida` do App em vez de abrir em branco.

**O grupo "cadastros" nasceu com a primeira tela própria** (decisão 61,
Contas e caixas). Categoria e favorecido continuam dentro de Lançamentos.

**`ferramentas-sintaxe.js` valida que o `index.html` transpila**, usando
o `esbuild` que já está nas dependências da ponte. Um erro de JSX não
quebra uma tela, derruba o sistema (decisão 7) — e esta fase foi validada
assim antes de publicar, mais uma simulação local (servidor falso de
`/api` com dados fictícios) para olhar a tela renderizada sem credencial.

### 57. Recebimentos: toda venda tem que aparecer no extrato

O Derek, em 12/10/2026: *"eu tenho que me certificar que todas as
vendas tenham sido recebidas… o que for identificado automaticamente,
perfeito; aqueles que não forem identificados tem que pedir pro
financeiro casar, ou explicar"*. São as três saídas da aba, e nenhuma
outra.

**Antes de desenhar, o dado.** Das 475 vendas de 2026, **um** crédito
estava ligado a carro. 334 tinham um crédito de valor exato na janela;
só 190 com um candidato único. O nome não basta (Alfa Veículos paga
pelo CNPJ da F C Montevechio; o carro do Melville foi pago pela Aline),
o valor não basta (dois Anderson, mesmo valor, mesma semana), e o
lojista paga um carro em dois PIX (James: 25.500 + 5.000).

**`fin_recebimento` (0067) é o casamento, pedaço por pedaço**: crédito
que paga dois carros vira duas linhas, cada uma com o seu `valor`. Sem
crédito, a linha é **explicação** — obrigatória. Venda que sai da lista
sem dizer por quê é o que a tabela existe para impedir.

**O automático só casa o inequívoco**: valor exato **e** pagador
reconhecido **e** ninguém disputando — nem outro crédito para a venda,
nem outra venda para o crédito. O resto vira sugestão de um clique.
Casamento errado esconde venda não recebida atrás de um "ok" verde; é o
erro que a tela existe para pegar. Mesma régua do agendamento lido da
conversa (decisão 51): **o erro que se prefere é deixar passar.**

**"Nome parecido" ignora o que não identifica ninguém**: forma jurídica,
ramo ("VEICULOS", "MULTIMARCAS"), as palavras do banco e os vinte
sobrenomes mais comuns. Sem isso, "SAVYON ESLEY OLIVEIRA MAIA" casaria
com qualquer PIX de um Oliveira.

**Casar à mão ensina** (`fin_pagador`): o CNPJ que pagou fica ligado ao
comprador, e a próxima venda dele casa sozinha. A Montevechio só
precisa ser apresentada uma vez.

**Crédito casado vira lançamento categorizado** — Negociação,
pagamento do lojista, aquele carro —, por `fin_recebimento_categorizar()`,
numa chamada só: o primeiro automático pega perto de duzentos créditos,
e um PATCH por linha estouraria o teto de subrequisições do Worker. Só
quando o crédito inteiro é de UM carro e ninguém categorizou antes.

**A janela é da compra, não da venda.** A data das vendas importadas é a
da COMPRA (decisão 25), e o lojista paga quando revende — por isso vai
de uma semana antes a 75 dias depois.

**A Pendências passou a conferir venda sem recebimento** (últimos 90
dias, dez de carência), e roda o automático ANTES de contar — senão o
cartão acusaria o que a máquina resolve sozinha.

**O olhar no dado achou um buraco maior: 185 linhas "SALDO TOTAL
DISPONÍVEL DIA" estavam no extrato como crédito** — R$ 29,5 milhões que
nunca entraram. O importador só reconhecia "saldo anterior". A 0067 as
marca `cancelado` (não apaga: a chave do extrato continua barrando a
reentrada) e o importador passou a pular a linha.

**A comissão de indicação é uma linha do estoque, já vendida, com
compra zero** (`natureza = 'indicacao'`). Quitação maior que o carro: a
Vaapty não compra, um lojista resolve (assume o financiamento) e paga
pela indicação. A casa já lançava assim — 31 linhas "ADAM … ASSUMIU" na
planilha. Fazer dela uma linha do estoque é o que a põe na
rentabilidade, na meta do negociador e nos recebimentos **sem uma conta
nova em lugar nenhum**; a `natureza` impede que pareça carro que passou
pelo pátio. Nasce no atendimento (Negociação e Fechamento), e acende
quando quitação mais débitos passam do POR. O importador da
rentabilidade reconhece "ASSUMIU" — antes, "ADAM ASSUMIU" sozinho
mandava para o PÁTIO um carro que a Vaapty nunca comprou.

**Multa contratual, indicação sem ficha e o cadastro de lojistas (0145,
10/11/2026, o Derek).** *Cancelar com multa*: o cliente aceitou e desistiu
(termo de aceite, cláusula quarta) — no Fechamento, só gerente ou financeiro
(`CancelarComMulta`, `?recurso=estoque&acao=multa`). A multa (10% do valor
fechado ou da última proposta, editável) é uma linha do estoque com
`natureza = 'multa'`, já vendida, compra zero: entra na rentabilidade e na
meta de quem atendeu, como a indicação. Se o carro estava no pátio, a MESMA
linha vira a multa — os custos só previstos saem, os pagos ficam (descontam),
os títulos da compra em aberto são cancelados e nasce o "Multa contratual de
<cliente>" a receber. O atendimento vai para Rescisão. `naoEhCarro()` na tela
é o lugar único de "não é carro que passou pelo pátio"; no servidor, as
checagens de `indicacao` ganharam `multa`, e Transferências lê só
`natureza = 'compra'`. *A indicação desfeita se lança de novo* (23/11/2026, a Amanda pelo suporte): o "a venda caiu — desfazer" deixa a linha
de indicação no pátio sem lojista nem valor; o atendimento mostra "A indicação foi desfeita" com "Lançar a comissão de
novo", que vende a MESMA linha. *A indicação não pede mais a ficha do carro*: basta o
lojista e a comissão; sem veículo, a linha pende do atendimento
(`estoque.veiculo_id` virou opcional só para indicação e multa) e o carro vai
em `descricao_carro`. *Cadastro de lojistas* (Gestão): todos os
compradores, com o que falta para o contrato sair completo, "preencher pelo
CNPJ" (BrasilAPI, dado público da Receita, só no clique) e endereço pelo CEP
(ViaCEP) — preenchem só o vazio. O contrato do lojista passou a guardar no
cadastro sozinho ao imprimir ou mandar ao ZapSign: em 10/11/2026, 1 lojista
de 279 tinha endereço, porque o "Guardar" era um clique que ninguém dava.

**10/11/2026, mais quatro pedidos do Derek.** *Contato futuro na própria
conversa*: botão ao lado do Agendar, o mesmo `QuandoVoltar` do quadro (o lead
nasce ali se não existir; a anotação se SOMA às observações pelo `anotar` do
PATCH do lead — a conversa não carrega as observações). *A Flávia pergunta o
período antes*: "manhã ou tarde?", depois exatamente dois horários daquele
período, e se nenhum servir, um outro ou "qual fica melhor" — o roteiro de
18/10 mandava oferecer horários direto, e oferecer muitos parecia agenda
vazia. *Uma conversa por número* (0148): a "Nova conversa" gravava o telefone
com o nono dígito e o WhatsApp respondia sem ele — dois números para o banco.
`wa_receber` (a versão com segredo) põe a mensagem na conversa que já existe
no mesmo número com DDD + oito últimos (`wa_chave_fone`). As 36 duplicadas de
antes ficam para `wa_juntar_conversas`, que só roda com o ok do Derek. *O
relatório de leads*: Marketing → "Baixar leads (Excel)", os leads que
entraram no período do alto (`?recurso=lead&acao=relatorio`, em páginas de
1.000), CSV com ";". *Transbordo "até agora"* (0149, `transbordo_base`):
o gatilho escolhe a conversão até ontem ou até agora.

**A IA por conversa (0150, 10/11/2026, o Derek: *"ligar e desligar a IA
naquela conversa, e mostrar se está ligada"*).** `wa_conversa.ia_modo`: nulo
segue o número; 'desligada' tira a Flávia só desta conversa; 'ligada' faz ela
voltar mesmo depois de uma pessoa ter respondido — o "assumiu a conversa"
(decisão 64) só conta depois de `ia_ligada_em`. O número continua mandando:
sem a IA no número, não há IA. A faixa no alto da conversa (`IaDaConversa`,
`?recurso=conversas&id=&acao=ia`, estado por `ia_estado_conversa`) diz ligada,
pausada até tal hora ou desligada. As 36 conversas duplicadas foram juntadas
no mesmo dia, com o ok do Derek.

**O estoque acompanha o check list, e o carro no pátio vira indicação
(0151, 11/11/2026, o Derek).** *IWG8C85*: entrou com R$ 30.000 ao cliente, o
desconto foi no check list (29.869,84) e o estoque e o título continuavam em
30.000 — `puxarDoChecklist` só preenchia compra vazia. Agora, enquanto o título
da compra não passou no banco e a compra não foi digitada no estoque
(`compra_manual`), ela segue o líquido do check list; as linhas de custo que
vieram dele (`do_fechamento`) também — o previsto muda, a nova entra, a que saiu
sai, só as ainda não pagas. *MGQ2G66*: fechado, entrou no pátio como compra, e
a indicação só existia para carro fora dele — agora o carro de compra no pátio,
sem pagamento ao cliente, VIRA a indicação (a mesma linha; os custos previstos
saem e os títulos da compra se cancelam). Indicação conta como fechado: o
`entrarAoFechar` não cria compra para atendimento que já tem indicação ou multa.
A ficha do carro no Estoque mostra a negociação (`NegociacaoDoCarro`): o
negociador em destaque, o cliente, a origem e o botão para o atendimento.

### 58. O caixa começa do saldo que o financeiro digita

O financeiro pediu em 15/10/2026 para *"zerar o caixa e iniciar em
outubro"* — e o Derek corrigiu no mesmo dia: não é zero, é **o valor
com que o mês começou no banco, digitado à mão**. O saldo calculado de
outubro saía −27 mil com a conta positiva, porque somava nove meses de
histórico importado que ninguém nunca conferiu.

**A abertura é data + valor, na primeira linha do extrato
(`AberturaConta`).** `saldo_inicial` é o saldo no COMEÇO do dia
`saldo_inicial_em`, e só o que se moveu dali em diante entra na conta —
na lista, no fechamento do mês e no fluxo projetado, os três pelo mesmo
corte. O que veio antes continua na lista, sem saldo, e o mês anterior
à abertura diz isso em vez de mostrar um número.

**A importação deixou de sobrescrever a abertura.** O "Saldo anterior"
de cada extrato colado trocava o saldo inicial da conta pelo de um dia
qualquer; agora só preenche conta que ainda não tem abertura.

**O carro do lançamento se procura** (05/11/2026, o Derek: *"pesquisar
a placa, ou o modelo do carro e ano — no dropdown"*). `SeletorCarro`
troca o `<select>` de 400 carros na ordem de entrada: busca por placa,
modelo, ano e comprador, em ordem de placa, e a lista vem inteira
(`?recurso=estoque` tinha teto de 400 com 560 carros). Pagamento de
vários carros numa transação é a repartição (decisão 26) — o seletor
oferece "mais de um carro → repartir"; vários pagamentos do mesmo carro
são linhas com o mesmo carro, e o "lançado" da conferência soma todas.

**A linha tem observação** (05/11/2026, o Derek: *"colocar OBS no
lançamento"*): "+ obs" embaixo da descrição, na coluna `observacao` que
existe desde a 0025 (`ObsLancamento`). É texto da equipe, não do banco:
a importação do extrato não a toca.

**E a lista não some mais a cada alteração.** Escolher uma categoria
recarregava tudo, a tabela virava "Carregando…" e a rolagem voltava ao
topo — *"página carrega a cada atualização, ruim pq se perde"*. A linha
muda na hora e os números chegam por baixo; só trocar de conta ou de
mês limpa a tela.

### 59. Os horários da loja e o nome da IA são configuração, não código

O Derek decidiu em 17/10/2026, ao trocar a Ana e a Camila pela IA
própria: *a loja abre 8h30, mas os agendamentos começam às 9h; sábado
se atende das 9h às 13h; o nome da IA e os horários precisam ser
configuráveis, sem deploy*. A IA ainda não existe — esta é a primeira
peça dela (ver `ia/base-atendimento-lead.md`, seção 7).

**Uma linha só, `config_loja` (0068), com `id` travado em 1.** É a
configuração de UMA loja; duas linhas obrigariam toda leitura a
decidir qual vale, e a resposta erraria no dia em que alguém
inserisse a segunda.

**Abrir e agendar são campos diferentes, e é por isso que são três
por dia** (abre, primeiro e último agendamento). A loja abre 8h30 para
quem passa; o agendado é marcado a partir das 9h, com a equipe pronta.
Um campo só faria a IA mentir numa das duas frases — "a loja abre
às…" e os horários oferecidos —, que é o desencontro entre a Ana e a
Camila.

**Dia fechado é o grupo inteiro nulo.** Domingo nasce assim; abrir um
domingo é preencher três campos, sem migração. O banco recusa grupo
pela metade, e o servidor diz qual dia antes de o banco dizer o nome
da constraint.

**Dias bloqueados (0155, 13/11/2026, o Derek: *"bloquear a agenda em dia x…
porque às vezes tem feriado"*).** `config_loja.bloqueios`: [{dia, motivo,
das?, ate?}]. O `horariosDoDia` da tela e o da Flávia tiram o dia inteiro, ou o
trecho; o chip do agendador diz o motivo, a grade da agenda marca o dia, e a
lista avisa quem já estava marcado ali para remarcar. O gerente edita em Equipe
(junto dos horários) ou na Agenda ("Bloquear dias (feriado)").

**Horários especiais (0171, 23/11/2026, o Derek: *"último sábado do mês normalmente temos um horário estendido…
a IA precisa agendar pra esses horários"*).** `config_loja.horarios_especiais`: [{dia | regra: 'ultimo_sabado',
primeiro, ultimo, motivo}]. Troca o primeiro e o último agendamento do dia; a data ganha da regra, e o dia bloqueado
ganha dos dois. A conta é `especialDoDia()`, igual na tela e em `ia/flavia.js` — `ferramentas-flavia.js` confere que
as duas concordam em 400 dias. A Flávia recebe o último sábado e as datas futuras em "A loja", e a grade da agenda marca
o dia. O gerente edita em Equipe (bloco "Horários especiais") ou na Agenda ("Bloquear dias · horários especiais").

**O agendador da tela lê a MESMA linha**, e isso é a metade da
decisão que importa hoje. O `HORARIOS` fixo oferecia 9h–18h todos os
dias — **sábado às 16h com a loja fechada**. Se a IA e a tela lerem
de lugares diferentes, a pré-venda e a Flávia vão marcar em horários
que a outra não oferece. Agora `horariosDoDia()` monta os chips pelo
dia escolhido, o dia fechado aparece apagado com "fechado" no chip, e
a hora livre ao lado continua para a exceção. Hora escolhida que o dia
novo não oferece (16h, e depois troca para sábado) deixa de valer —
senão o botão agendaria sábado às 16h com o chip desmarcado.

**Leitura que falha cai nos valores de 17/10/2026, não em lista
vazia.** Agendador sem horário trava a pré-venda no meio da ligação,
e os valores de fábrica são os que a loja pratica. Eles moram em
`CONFIG_LOJA_PADRAO` nos dois lados (tela e `api/perfil.js`) — **quem
mudar um muda o outro**. Sem linha no banco, o servidor responde
`padrao: true` e o bloco do gerente diz que ninguém gravou ainda.

**Uma leitura por página, não por agendador.** A configuração muda uma
vez por mês; o agendador abre sessenta vezes por dia. Salvar em Equipe
e metas atualiza a aba de quem salvou; as outras pegam na próxima
abertura.

**Mora em `api/perfil.js?recurso=config-loja`**, ao lado da meta da
loja — a outra coisa da loja que só o gerente define. A RLS é a da
`meta_loja` (0018): a equipe lê, o gerente escreve; upsert que volta
vazio é a RLS recusando, e vira 403 legível.

**O que fica para quando a IA existir:** ela roda no servidor, sem
token de usuário (a ponte não tem login, decisão 48), e a política de
leitura é `e_equipe()`. Vai precisar de uma função `security definer`
estreita que devolva esta linha — não da chave de serviço (decisão 9).
O dado é público por natureza (horário de loja e nome de atendente),
então a função não precisa de segredo, só de não abrir mais nada.

**Pergunta em aberto para o Derek:** "sábado das 9h às 13h" foi lido
como **último agendamento às 13h**, igual ao "último 18h" da semana.
Se 13h é a hora em que a loja FECHA, o último horário certo é 12h30 —
é um campo em Equipe e metas, sem deploy.

### 60. O treino da IA: replay sobre as conversas da Ana e da Camila

O Derek, em 17/10/2026: *"vou usar as duas IA pra servir de base pro
aprendizado da nossa propria"* — e no dia seguinte: *"faça o que
precisa pra poder começar a treinar nossa IA"*.

**Treinar aqui é exemplo no prompt, não fine-tuning.** Dezessete
conversas levaram o cliente à loja, e onze servem; não há volume para
treinar modelo, e um modelo treinado não muda até o próximo
treinamento. A correção que o gerente escreve volta à IA no rascunho
seguinte, sem deploy.

**A IA ainda não fala com ninguém, e o treino não precisa disso.** A
ponte só escuta (decisão 48). O que se faz é REPLAY: em cada ponto de
uma conversa real em que o cliente escreveu, a IA redige o que
responderia, vendo a conversa **só até ali**, e a tela põe lado a lado
com o que a Ana ou a Camila responderam. O gerente dá a nota e, quando
quer ensinar, escreve a resposta ideal.

**O ponto é a ÚLTIMA mensagem do bloco do cliente** (`pontosDe()`): o
cliente manda "boa tarde" e "quero vender meu Gol" em duas mensagens,
e é depois da segunda que alguém responde. Mensagem da loja antes de o
cliente falar (lembrete, prospecção) não é ponto; cliente que ficou sem
resposta é.

**Refazer apaga a avaliação** (0069). A nota julgou aquele texto; ficar
com ela em cima de um texto novo seria avaliação que ninguém fez.

**O que o modelo não decide mora em `ia/flavia.js`, testado em
`ferramentas-flavia.js`**: os horários que existem (a mesma conta do
agendador, lida da 0068), o relógio de Joinville, os pontos da conversa
e a leitura da saída. **Agendamento fora da lista de horários livres é
descartado e marcado** — modelo que inventa hora põe cliente na agenda
num horário que a loja não tem, e ele não tem como perceber.

**O arquivo mora fora de `api/`** porque lá dentro seria a 13ª função
da Vercel; importado pelo `api/atendimento.js`, não conta. E fora da
lista do `.assetsignore` ele não é publicado.

**O prompt é a base `ia/base-atendimento-lead.md` virada instrução.**
Quem muda o roteiro muda os dois.

**Número longo sai antes de ir ao modelo** (`semNumeros`), a mesma
régua da decisão 31: telefone, CPF e conta não mudam a resposta.

**`IA_MODELO_FLAVIA`** troca o modelo só da IA de atendimento; sem ela,
vale o `IA_MODELO` das táticas. Redigir para o cliente pode pedir mais
que o Haiku — é a primeira coisa a testar se as notas vierem baixas.

**O primeiro replay (18/10/2026) corrigiu quatro coisas**, numa
conversa que levou o cliente à loja: ela se reapresentava, porque as
mensagens da loja na conversa eram da Ana e ela não as tratava como
suas; perguntava "manhã ou tarde?" e oferecia horários na mesma
resposta — e na seguinte perguntava o período em vez de oferecer; a
folga de uma hora apagou o 12h que o cliente pediu às 11h37 (a Ana
tinha oferecido, e ele foi), e caiu para 20 minutos; e texto solto,
fora do JSON, passou a valer no treino marcado como fora do formato,
sem agendar nada. Numa conversa da Camila, o cliente contou das
parcelas atrasadas, da entrada e do cunhado — e não disse o modelo; a
Flávia perguntou o modelo quatro vezes seguidas. Agora nenhuma
pergunta se repete, e sem o modelo ela vai para o horário. **Quem mexer no prompt roda uma conversa inteira
antes de dar por pronto** — é assim que essas aparecem.

**Ela lê foto, documento e áudio (0073, 22/10/2026).** O Derek: *"preciso
que a IA consiga abrir fotos, videos e principalmente documentos… e
com isso consiga decifrar qual o carro"* — e logo depois, *"ela precisa
entender audio também"*. Cada mídia do cliente é lida **uma vez** e a
leitura fica em `wa_mensagem.leitura`: refazer o rascunho não paga de
novo, e a mesma leitura vai servir quando ela atender de verdade.

| mídia | quem lê |
|-------|---------|
| foto, PDF (CRLV, ATPV, print) | o próprio Claude, que lê imagem e documento |
| áudio | o Whisper do Workers AI (binding `AI` no `wrangler.jsonc`) |
| vídeo | **ninguém vê a imagem** — a API não aceita vídeo; só a fala é transcrita |

**A chave de serviço continua em `api/foto.js`** (decisão 9): o
arquivo é baixado por `midiaParaIA()`, exportada de lá, que lê a
mensagem pelo token do usuário antes de a chave tocar o bucket. O
`api/atendimento.js` recebe os bytes, nunca a chave.

**A leitura não traz CPF, RG, nome do dono, RENAVAM nem chassi** — a
instrução manda deixar de fora, e o `semNumeros` corta o que escapar.
**Ele cortava o ano do carro também** ("2019/2020" tem oito dígitos e
uma barra): passou a cortar só o que tem nove dígitos ou mais.

**Quando a leitura não diz o carro, ela pergunta — uma vez.** Leitura
"NÃO IDENTIFICADO", "NÃO LIDO", vídeo e mídia ainda não lida levam a
pedir modelo e ano; carro que a foto ou o CRLV já mostraram não é
perguntado de novo. **No máximo quatro mídias por rascunho**, para o
rascunho não levar um minuto numa conversa de doze fotos.

**Falha que pode passar não é gravada** (rede, modelo fora do ar), para
tentar de novo; falha definitiva (sem arquivo guardado, tipo que não se
lê) é, para não insistir. Mídia de antes de 06/10/2026 não tem arquivo
(decisão 48) e vira "NÃO LIDO".

**A "resposta ideal" virou NOTA DO GERENTE (23/10/2026).** Ela nasceu
como a mensagem que o cliente deveria ter recebido, para a Flávia
imitar. Das 17 primeiras que o Derek escreveu, quase todas eram
orientação — *"não precisa avisar pra cancelar c 2 hrs de
antecedencia"*, *"não recisa falar 'vem com calma'"*, *"não dizer pra
cliente que não consegue abrir videos"* — e, apresentadas como fala a
imitar, ela copiaria o recado. Agora vão até 20 (treino e ao vivo, a
0078), as mais recentes primeiro, como notas: regra se segue, resposta
pronta se imita no jeito, comentário sobre o sistema se ignora. **Nota
vale mais que o roteiro quando contradiz** — e as que contradiziam
viraram o próprio roteiro: confirmação em três mensagens (horário, só
o endereço, o que trazer), sem aviso de 2 horas nem jeito de cancelar,
sem "vem com calma", "intermedia", elogio do carro uma vez só, horário
de atendimento (não o da porta) ao cliente, pós-venda sem se meter, e
cliente longe sem promessa de negociar à distância.

**Aproximação conhecida:** num replay de dias atrás, os horários livres
saem da agenda de HOJE. Só pesa no horário que já tinha gente demais.

**Perguntas em aberto para o Derek:** quantos clientes cabem no mesmo
horário (`POR_HORARIO = 2`, chute meu); e a IA ainda não manda os
lembretes — no treino ela só responde ao que o cliente mandou.

### 69. Contas fixas, plano de contas e o DRE projetado (0096)

O Derek, em 28/10/2026, três pedidos seguidos: *"aba pra contas fixas,
para que eu possa gerar todos os meses (tem contas fixas que são 100%
fixas e outras… variam de acordo com o consumo, preciso compor elas pra
poder considerar numa projeção de DRE)"*; *"tem que ter um plano de
contas pro DRE… se já tiver precisa estar à disposição"*; e *"por que os
salários da galera não tá aparecendo direito no DRE projetado?"*.

**Contas fixas** (Financeiro → fim do mês): a conta é o cadastro
(`fin_conta_fixa`); o mês é um título em aberto (`fin_lancamento` com
`conta_fixa_id`), gerado por "Gerar os títulos do mês" — um por conta
por competência, com índice único, então gerar de novo não duplica.
**"Varia com o consumo" prevê pela média dos três últimos meses pagos**
dela; sem histórico, vale o valor do cadastro. O título nasce com a
estimativa e se ajusta na própria tela quando a conta chega — e precisa
ser ajustado, porque o extrato só baixa título de valor exato (decisão
26): estimativa que não bate deixaria o título aberto ao lado do
lançamento real.

**Plano de contas** (Financeiro → cadastros): `fin_categoria` já existia
(0021, 0028) e só se editava de dentro de Lançamentos. Agora é tela: o
grupo (que decide se entra no DRE), "no DRE", custo fixo ou variável (o
Fechamento, decisão 32), "pede a pessoa" (folha), ordem e ativa.
Desativa-se, não se apaga.

**A categoria nova aparece sem recarregar (07/11/2026).** As telas liam
a lista uma vez, ao abrir; agora `useCategoriasFin` relê quando o plano
de contas muda (`vaapty:categorias`) e quando a aba volta a ficar à vista.

**O DRE projetado** fica ao lado do lucro, e o lucro de cima não muda: é
o que passou no banco, o número que se confere. A projeção soma o que
ainda vai sair no mês — títulos em aberto, contas fixas que ainda nem
viraram título, e a **folha do combinado (decisão 10) menos o que dela
já foi pago ou lançado** (`folha_lancada`, pelas categorias que pedem a
pessoa) —, para o salário não contar duas vezes. A rentabilidade é a de
até agora: venda de carro não se projeta (decisão 22). **O salário não
aparecia** porque o DRE só vê o que passou no banco e foi categorizado:
em outubro, R$ 596,77 em "Salario" e R$ 73 mil em "Sem categoria".

**A folha tem três destinos no DRE, e quem escolhe é a aba Folha
(0097, `fin_config`)** (o Derek: *"uma parte é categorizada como
prestação de serviços, outra como comissão e outra como bonificação…
importante poder configurar isso na aba folha"*). Salário, comissão e
bonificação apontam cada um para uma categoria (nasceram em "Prestação de
Serviço", "Comissão" e "Bonificação"). O projetado usa a MESMA folha da
aba (`folhaDoMes`: a linha salva manda; sem ela, o combinado no ritmo
do mês; sem combinado, o salário base; e quem tem combinado mas não está
na folha), separa por parte e desconta de cada uma o que já entrou na
categoria dela neste mês (`lancado_por_cat`, pago ou em título). Sem
categoria escolhida, vale a régua antiga (o que pede a pessoa).

**A linha do DRE abre o que a compõe (07/11/2026, o Derek: *"ao clicar
na conta abrir e mostrar os títulos que totalizam aquele valor pra
conferência e correção"*).** `?recurso=dre&acao=detalhe` usa a mesma
`partesDe` do DRE, então a soma dos efetivados é o número da linha; os
em aberto vêm à parte, e as contas fixas da categoria ainda sem título.
Na janela se corrige categoria e competência (o repartido manda para
Lançamentos).

**Folha e contas fixas não se somam mais na projeção** (o Derek: *"as
prévias estão conflitando com os reais… as prévias dos salários e das
contas fixas, ele não tá ligando uma com a outra"*). Duas regras: o que
já saiu na categoria no mês (fora os títulos das próprias contas fixas)
abate a previsão da conta fixa; e numa categoria da folha, a conta fixa
sem título cobre parte da folha prevista — conta o maior dos dois, não a
soma. A tela mostra as contas fixas por categoria, com o que já foi
lançado. **Os R$ 62.860 de MKT e R$ 27.455 de Despachante por mês são o
cadastro das contas fixas** — se não são mais isso, é lá que se corrige.

### 61. Contas e caixas: o dinheiro da gaveta também é conta

O Derek, em 19/10/2026: *"preciso poder cadastrar contas bancárias e
selecioná-las nos títulos… Caixinha — dinheiro que fica na gaveta do
financeiro; Caixa casa Derek — dinheiro que fica na casa do Derek"*. A
única conta existente tinha nascido da importação do extrato, e não
havia tela para criar outra.

**Dinheiro em espécie é conta como o banco** (0070, `tipo` e
`descricao`): tem saldo de abertura (decisão 58), lançamentos e títulos.
O que muda é que não tem extrato — tudo nela é à mão —, e a tela de
Lançamentos troca o "importar extrato" por *"dinheiro em espécie · sem
extrato"*. A decisão 56 tinha deixado o caixa em dinheiro de fora
porque *"o Vaapty opera por PIX"*; o pedido mostrou que não só.

**A conta vai no título, opcional.** Marcada, ela é o padrão do
"Paguei/Recebi", e **o extrato de outra conta não baixa aquele título
sozinho** — sem isso, uma conta paga da gaveta seria "paga" pelo PIX de
mesmo valor que passou no banco na mesma semana. Sem conta marcada, o
título casa como antes. A série (repetir) leva a conta junto.

**Transferir é um gesto só**, porque o dinheiro da caixinha sai de um
saque no banco e o segundo lançamento é o que ninguém lembra. São duas
linhas em Transferência (fora do DRE), amarradas por `grupo_id`; quando
o extrato trouxer o saque, a segunda rede da importação (decisão 29) o
reconhece como já lançado.

**Desativar, não apagar**: conta com lançamento apagada levaria o
histórico junto. **Lançamentos abre na primeira conta de banco ativa**,
não na ordem alfabética — "Caixinha" vem antes de "Conta principal".

### 62. A venda confirmada aqui sai como vendida no Shinkai

O Derek perguntou em 19/10/2026 se vender no ERP marcava vendido no
Shinkai. Não marcava: a API pública só criava e atualizava o carro, e
lá ele continuava sendo ofertado à rede. Olhei o painel deles antes de
propor — ele grava direto no banco com o login do usuário — e copiar
esse caminho exigiria guardar a senha do Derek no nosso servidor
(decisão 30) e depender de uma tabela que não é contrato de ninguém. O
Mateus estendeu a API em 20/10/2026: `POST /api/public/venda`, mesma
chave, por placa, com venda e cancelamento.

**A venda daqui grava PRIMEIRO e vale sozinha** (`venderEMandar`). Se o
Shinkai falhar, a tela diz o que houve e oferece "mandar de novo" na
ficha do carro — a venda não se desfaz por causa de outro sistema.

**O comprador vai como está no cadastro.** O casamento lá é DDD + os 8
últimos dígitos, ignorando o 55 e o 9 a mais; o Mateus pediu para não
completar nada aqui. **Sem DDD ou sem telefone vira "por fora do CRM",
com aviso, e não é erro.** Em 20/10/2026 eram 24 compradores sem DDD e
15 sem telefone (27 dos 220 que compraram em 2026); o "Confirmar a
venda" avisa antes e deixa corrigir o telefone ali mesmo
(`TelefoneParaShinkai`). **O 47 não é posto sozinho** — lojista de fora
de Joinville ficaria com o DDD errado.

**409 é o carro vendido lá para OUTRO comprador, e a pessoa decide.**
Com o "sim", vai o cancelamento e depois a venda nova, na ordem que o
Mateus pediu. Trocar o comprador de lá sem ninguém decidir apagaria uma
venda que alguém registrou. **404 é carro que nunca foi ao Shinkai**:
fica anotado e a venda daqui segue.

**O resultado fica no carro** (0071, `shinkai_venda_*`), como o
`shinkai_*` da 0030: sem ele, o aviso de comprador não encontrado
sumiria ao recarregar. O `lojista_id` que eles devolvem vai para o
`comprador.shinkai_id`, vazio desde a 0019.

**"A venda caiu — desfazer" existe agora**, e é o único caminho do
cancelamento: volta o carro ao pátio aqui e manda `cancelado` lá, que
devolve a melhor proposta em espera para a negociação.

**Comissão de indicação não vai** (decisão 57): o carro nunca foi nosso.

**"Vendeu fora" tira o carro do Shinkai (04/12/2026, o Derek: *"quando o carro venda fora ou venda na loja, saia
automaticamente do shinkai"*).** A venda na loja já ia (o "Confirmar a venda" acima). O que ficava ofertado à rede era
o carro do Lançamento cujo cliente vendeu para outro. Agora o status `vendeu_fora` — no PATCH, no "encerrar" e no
"não está mais consignado" — chama `tirarDoShinkaiVendeuFora` (`api/foto.js`): toda ficha do atendimento que foi ao
Shinkai (`veiculo.shinkai_em`) e não está no nosso estoque vai como `vendido`, sem comprador e com o motivo — **a API
pública não tem "retirar"**, e a venda é o que tira da oferta; lá ela aparece "por fora do CRM". A ficha fica com
`shinkai_status = 'vendeu_fora'` (manda uma vez só). Nunca derruba o status. Se o cliente voltar, o carro continua
vendido lá: reenviar pelo Lançamento, ou pedir ao Mateus um status de retirada de verdade.


**O que ficou de fora:** os carros vendidos antes de 20/10/2026. O
Shinkai lista 43 "vendidos sem registro de pra quem foi"; mandar a
venda de cada um completaria o registro (`registro_completado`), mas é
escrita em massa num sistema de fora e espera o Derek pedir.

### 63. O "Chegou" abre uma janela, e o grupo de atendimento é avisado

O Derek, em 22/10/2026: marcar que o cliente chegou abre uma janela
com **quem vai atender, o nome do cliente e o carro**, e a data e a
hora do momento — editáveis, para quem registra depois. E a loja manda
no grupo de atendimento do WhatsApp o texto que a equipe já mandava à
mão:

```
NOME: DJONATHAN
VEÍCULO: KWID
DATA: 22/10
TIAGO ATENDEU
```

**Quem atende é quem tem meta ativa OU login ativo de negociador**
(26/10/2026, o Derek: *"não tá aparecendo todos os negociadores"*). A
lista saía do cadastro de metas filtrado por `ativo`, que quer dizer
"conta na meta da loja" — quem saiu da meta e continua atendendo
sumia (o André Santos). `negociadores_com_login()` (0080, estreita, só
id e nome) responde à pré-venda, que não lê `perfil`; o
`?recurso=negociadores` devolve `atendem` pronto, e `quemAtende()` /
`metasQueAtendem()` são as duas leituras dele — a segunda para o que
guarda id do cadastro, como o agendamento (0022).

**A janela é uma só (`JanelaChegou`), nos três lugares do "Chegou"**:
Agendamentos, quadro e Ações. Três versões da mesma pergunta divergem
no primeiro acréscimo. O nome corrigido ali vale para o lead também.

**A hora fica no atendimento (`chegada_em`, 0074).** Até aqui a hora
de chegada morava só na ficha da Abordagem (`f.chegada`), área de
trabalho do aparelho, e se perdia entre o "chegou" da pré-venda e o
negociador digitá-la de novo. Agora ela preenche a Abordagem quando
está vazia (nunca por cima do que alguém digitou, decisão 43).
Retroativo pode; futuro, não.

**O aviso sai pela ponte, e é a primeira coisa que ela MANDA.** O
número e o grupo são configuração (`config_loja`, 0074), escolhidos em
Números do WhatsApp; a lista de grupos vem da própria ponte (`/grupos`),
porque o id do grupo (`…@g.us`) não é coisa que alguém saiba digitar.
**Grupo vai pelo id, não pelo telefone**: `jidDe()` tirava tudo que não
é dígito e perguntaria ao WhatsApp por um número que não existe.

**O aviso nunca derruba o "Chegou".** O atendimento já existe quando
ele sai. Se falhar, a janela não fecha sozinha: mostra o texto pronto
para copiar e mandar à mão — fechar calada deixaria o grupo sem saber
que tem cliente na loja.

**O cliente de fluxo usa a mesma janela** (23/10/2026), pelo botão
"+ Cliente de fluxo" no alto da Agenda, com o telefone a mais. Ele
**não vira lead**: não passou pela pré-venda, e um lead inventado
contaria na nota dela uma visita que ela não trouxe (decisão 49). É
atendimento direto — origem fluxo de loja, PROSPEC "FLUXO", como na
planilha (0004) — e aparece na grade da semana **na hora em que
chegou, em azul**, lido à parte e mesclado ao desenhar (decisão 41).
Ao lado, "+ Agendamento" cria o lead com nome, telefone, carro e de
onde veio, e abre o agendador: quem liga na loja ou marca no balcão
não tinha por onde entrar na agenda.

**Para mandar a cliente, nada mudou**: a ponte só fala com o grupo da
loja. Responder cliente pela ponte é a outra conversa (a Flávia no
número da TV), com o risco de banimento que ela traz.

### 64. A Flávia responde de verdade, começando pelo número da TV

O Derek, em 22/10/2026: *"estamos sem pré-vendas na empresa, pelo
menos tem alguém respondendo lá"*. Escolheu a resposta automática
direto, sem a fase de rascunho aprovado — sabendo que o primeiro erro
dela chega ao cliente.

**Quem responde é o cron do ERP, a cada minuto** (`ia/atender.js`,
chamado pelo `scheduled` do `worker/index.js`; o despertador da ponte
continua nos minutos múltiplos de cinco). A redação é a MESMA do treino
(`ia/flavia.js`): instrução, horários livres, correções do gerente. O
que se ensina no treino vale aqui no rascunho seguinte, sem deploy.

**O cron não tem usuário, e a chave de serviço continua confinada**
(decisão 9). As funções da 0075 (`ia_fila`, `ia_contexto`,
`ia_reservar`, `ia_concluir`) exigem o `IA_SEGREDO`, segredo do Worker
guardado no banco só como hash (`servidor_chave`, sem política: a API
não lê). Sem ele, a chave anônima — que é pública — não lê conversa
nenhuma.

**As regras da fila, e por que cada uma existe:**

- **40 segundos de silêncio** antes de responder: o cliente manda
  "boa tarde" e "quero vender meu Gol" em duas mensagens (decisão 60).
- **Só o que chegou depois de ligar** (`ia_desde`) e nas últimas 12
  horas: ligar não pode responder a fila de dias atrás, e a ponte que
  volta de uma parada (21/10) não pode virar rajada.
- **Pessoa da loja respondeu → ela sai da conversa por 12 horas.** O
  que separa a mensagem dela da de uma pessoa são os ids que o WhatsApp
  devolveu ao envio (`ia_resposta.wa_ids`). Por isso os ids são
  gravados ANTES de a mensagem entrar na conversa — na ordem inversa, a
  volta seguinte veria uma mensagem "da loja" que não é dela e calaria
  a conversa sozinha.
- **Até 20 respostas por conversa em 24 horas**, contra laço.
- **`unique (mensagem_id)`**: duas voltas do cron não respondem a mesma
  mensagem.

**O ritmo é de gente**: "digitando…" antes de cada mensagem, de 1,5 a
6 segundos conforme o tamanho, e uma de cada vez. Número que dispara em
rajada é o que o WhatsApp bane — e a conexão por QR não é a API
oficial.

**A ponte não devolve o eco do que ela mesma mandou**, então quem grava
a mensagem na conversa é o `ia/atender.js`, por `wa_receber`. Horário
confirmado (`agendar`, que `lerSaida` só aceita de dentro da lista)
leva o lead a AGENDADO pela mesma `wa_lead_avanca` da 0059.

**Resposta fora do formato não sai.** No treino ela é mostrada marcada,
porque o gerente julga; aqui não há ninguém antes do cliente.

**O interruptor é por número e é do gerente**, no cartão de Números do
WhatsApp. Desligar é imediato e sem pergunta — é o botão de emergência.

**Ela lê áudio, foto e documento antes de responder (0077, 23/10/2026).**
O Derek, no treino: *"como assim não consegue abrir áudio? precisa
conseguir ouvir áudio"*. Até aqui a leitura da 0073 só rodava no
treino, com o token de quem abre a tela — e com cliente de verdade ela
pedia para escrever o que ele tinha acabado de falar. Agora a
`atenderFila` lê as mídias do cliente que faltam (as quatro mais
recentes) antes de redigir, pela mesma `ia/midia.js` do treino. O
arquivo vem por `midiaParaIAServidor()`, no `api/foto.js` — a chave de
serviço continua só lá —, e só o que a `ia_midias()` devolveu com o
IA_SEGREDO; a leitura volta à mensagem por `ia_gravar_leitura()`.
**Leitura que falha não segura a resposta**: ela sai como "não lida" e
a instrução manda perguntar o carro.

**Os lembretes da véspera e do dia existem desde 25/11/2026 (0177)** — a Schell: *"a Flávia não está fazendo
confirmação de agendamento e está tendo muita falta… tiramos a Ana e nosso fluxo caiu muito"*. A instrução dizia ao
cliente que eram automáticos, e quem os mandava era a Ana. Agora o cron (`lembrar`, em `ia/atender.js`) manda um por
volta, e o banco escolhe (`ia_lembrete_proximo`): véspera (horário amanhã, ainda não confirmado, 9h–19h30) e dia
(horário hoje, faltando 50 min ou mais, a partir das 8h), nunca para quem marcou há menos de 2 horas, só pelo número em
que o cliente já conversa (comercial, com mensagem nas últimas 6 horas) e nunca com a loja falando ali na última hora.
Um por lead, tipo e horário (`ia_lembrete`; remarcou, vale o novo). Os ids vão para `ia_lembrete.wa_ids`, e
`ia_fila`, `ia_estado_conversa` e `wa_lead_avanca` olham essa tabela também — sem isso o lembrete pareceria uma pessoa
assumindo a conversa e a Flávia não responderia o "confirmo". O "confirmo" vira ✓ pela leitura do agendado (decisão
65). Interruptor: `config_loja.ia_lembrete` (ligado; sem tela ainda). Os textos: `textoLembrete` em `ia/flavia.js`.

**No ritmo da Ana (0178, no mesmo dia, o Derek: *"observe os padrões que estavam tendo nas conversas com a Ana e
aplique"*).** Lido de 3.147 mensagens dela em novembro: "Aguardo confirmação… amanhã" 24 h antes do horário (ou 2 h
depois de marcar), "Aguardo confirmação… hoje" 2 h antes (horário até 11h30) ou 3 h antes, e "passando pra lembrar…
daqui a pouquinho" uns 50 min antes. Os agendados dela vieram 50% das vezes (98 de 196); os da Camila, 41%; os da
Flávia, 48% (14 de 29). Agora são três lembretes (`vespera`, `dia`, `antes`), das 7h às 20h45; não sai lembrete se a
última mensagem do cliente nas últimas 24 h diz que não vem ou quer remarcar, e "a loja falando ali" (30 min) não conta
os próprios lembretes. O que o Derek vetou no treino continua fora mesmo sendo da Ana: o "avise com 2 horas de
antecedência" e o PIX na hora. Na instrução: horário oferecido com dia da semana e data e "Em qual horário posso contar
com você?", o que fazer quando o cliente responde a um lembrete (confirma → frase curta; não pode → dois horários já),
e a troca direta (não fazemos, ajudamos a vender).

**Quem atrasou é chamado no mesmo dia, e a retomada voltou (0179, 25/11/2026, o Derek: *"a Flávia está chamando os
clientes que não vieram pra remarcar… ou voltar pra loja no mesmo dia mesmo, só que atrasados?"*).** Não estava: a
retomada (decisão 66) só saía pelo número da Prospecção Ativa, que caiu em 29/10, e nenhum número tinha `ia_retoma` —
104 "não veio" desde 15/11 sem mensagem. Agora: (1) lembrete `atrasou`, 20 min depois da hora, com o lead ainda
agendado, sem atendimento aberto hoje para o telefone e sem mensagem do cliente na última hora: "Estamos te esperando…
ainda consegue vir hoje?"; (2) a retomada do "não veio" sai pelo número EM QUE O CLIENTE JÁ CONVERSA (com `ia_responde`
e `ia_retoma`, ligado nos três da Flávia), cada horário perdido uma vez (`ia_retomada.horario`; era cada lead uma vez
na vida), só os perdidos de `config_loja.ia_retoma_desde` em diante (nasceu 25/11; o Derek recuou para 15/11 no mesmo dia, para chamar os antigos, 20 por dia) — os antigos não são chamados sem alguém
decidir —, e quem recebeu o `atrasou` só é retomado no dia seguinte; (3) os lembretes saem só por número em que a
Flávia responde (no da Camila a outra IA manda os dela). A conversa conta como retomada por 7 dias. **Na agenda, o
horário novo de quem faltou leva a marca "reagendado"** e "faltou em dd/mm" (`faltaAntes`); o horário perdido continua
riscado como "remarcou".

**O follow-up de quem parou de responder (0180, 26/11/2026, o Derek: *"quando o cliente para de responder, como a IA
continua insistindo na conversa"*).** Não insistia: a Flávia só falava quando o cliente escrevia. A Ana mandava 600-650
por semana no número dela; desde 23/11, nenhum — 255 conversas paradas com a loja por último. O ritmo medido nas
conversas da Ana: o 1º uns 4-6 h depois, os seguintes de 24 em 24 h; o cliente voltou em ~30% das que chegaram ao 2º e
3º. Aqui (`ia_followup_proximo`, `insistir` em `ia/atender.js`): 1º 4 h depois da última mensagem da loja, os seguintes
22 h depois, até `config_loja.ia_followup_max` (3), segunda a sábado das 8h30 às 18h30, um a cada 1-2 min e até 80 por
dia, o de quem sumiu há menos tempo primeiro. O texto é a própria Flávia, lendo a conversa (`secaoInsistencia` em
`ia/flavia.js`): o 1º retoma do ponto em que parou, o do meio traz o motivo para vir, o último deixa a porta aberta. Fica
de fora: lead agendado, confirmado, que veio, que faltou (é da retomada), perdido, excluído ou fora da região; quem
teve atendimento em 30 dias; quem disse que já vendeu, não quer ou pediu para parar; conversa encerrada pela Flávia,
com a IA desligada, ou em que uma pessoa da loja escreveu nas últimas 12 h; lembrete ou retomada ao mesmo telefone
em 20 h. Os ids vão para `ia_followup.wa_ids`, reconhecidos por `ia_fila`, `ia_estado_conversa` e `wa_lead_avanca`
(e por `ia_e_da_flavia`). Interruptor: `config_loja.ia_followup` (ligado; sem tela).
**Começa mais cedo (0181, no mesmo dia, o Derek: *"pode ter dois adicionais antes: 20 minutos depois e 2 horas
depois"*):** contado de quando a loja falou e o cliente parou, 20 min, 2 h, 5 h, e dali de 22 em 22 h, até 5. Cada um
espera também um mínimo desde o anterior (20 min, 1h30, 3 h, 22 h), para o silêncio da noite não virar três mensagens
seguidas de manhã. Teto de 150 por dia. A 1ª é uma frase curtinha puxando a conversa; a 2ª já traz o próximo passo.
**O dia da semana confere com a data (28/11/2026).** Nos primeiros três dias (357 follow-ups, 57 respostas, 8
agendados) a Flávia escreveu "segunda (01/12)" — segunda era 30/11. `acertarDias` (em `lerSaida`, vale para toda
resposta dela) confere cada "dia-da-semana … dd/mm": se não batem, fica a data que está na lista de horários livres (a
escrita, ou a próxima daquele dia da semana), senão a data com o dia da semana certo. E a instrução do follow-up proíbe
repetir pergunta que a loja já fez e dizer que o cliente "voltou" — dois tropeços do mesmo dia.

**O assunto que não é vender carro vai para o ADM (0182, 26/11/2026, o Derek: *"o cliente já fechou e quer discutir um
pagamento, ou uma multa… direcionar para o número do administrativo… e enviar uma mensagem para o whats do
administrativo avisando do caso"*).** Pós-venda (pagamento, multa, contrato, documento, transferência, retirada),
lojista, despachante, cartório: a Flávia não resolve; passa ao cliente o WhatsApp do administrativo (o número de
operação com "adm" no nome, `ia_adm_da_conversa`, escrito por `foneLegivel` com o nono dígito) e marca `administrativo`
na saída com o assunto. O `ia/atender.js` (`avisarAdm`) manda, do número em que o cliente escreveu para o do adm, o
aviso com nome, telefone, assunto, a última mensagem e o link do wa.me — chega na caixa do WhatsApp do adm no ERP. Um
aviso por conversa a cada 24 h (`ia_encaminhamento`), e o follow-up (0180) não insiste em conversa encaminhada.

**Quem cancela sai da agenda, e só sim claro agenda (0185, 29/11/2026).** Dos 30 "não veio" da Flávia na semana de
23/11, uns 12 tinham cancelado na conversa ("pode cancelar", "estou a 800 km", "suspendi a venda") e seguiam agendados —
contavam como falta e ainda recebiam lembrete e retomada; 4 foram confirmados sem sim ("vou ver com minha esposa",
"talvez"). Agora a saída tem `desmarcar` ("depois" → em contato; "desistiu" → perdido; `encerrar` sem horário novo
também é "desistiu"), e `ia_lead_desmarcar` tira o horário (fica em `remarcacoes` com `cancelou: true`, o motivo nas
observações). A instrução: oferecer e confirmar nunca na mesma resposta, "vou ver"/"talvez"/só o dia não agendam, e
antes de confirmar o cliente sabe que a avaliação é presencial em Joinville (longe ou "achei que vinham aqui" → pergunta
se ele vem).

### 66. A Flávia procura quem não veio (0084)

O Derek, em 28/10/2026, depois de ver 67 "não veio" e só dois
remarcados — a Ana e a Camila escreviam, mas quase ninguém respondia e
nenhuma pré-venda ligava: *"podemos fazer um teste com a Flávia,
fazendo ela contatar todos os 'não veio' pelo número da prospecção
ativa"*, com a abertura dele: **"Oii fulano, tudo bem? Aqui é a Flávia
da Vaapty. Você tinha um horário agendado com a gente às xx horas. /
Aconteceu alguma coisa que você não conseguiu vir? Está tudo bem?"**
(`aberturaRetomada`, em `ia/flavia.js`, em duas mensagens).

**É a primeira vez que ela escreve PRIMEIRO**, e mensagem que sai sem o
cliente ter escrito é o que o WhatsApp mais pune num número por QR.
Por isso o ritmo e o teto moram no banco (`ia_retomada_proximo`), e
não no cron: uma a cada 4 a 7 minutos, segunda a sábado das 9h às 18h,
**no máximo 20 por dia**, cada lead **uma vez só** (`ia_retomada`,
`lead_id` único — inclusive quando falha, para número sem WhatsApp não
ser tentado a cada volta).

**Quem NÃO é procurado**, e cada trava tem um caso: quem teve
atendimento aberto no dia do horário ou depois (veio, e foi marcado
errado — o Mauro estava a caminho); horário perdido há menos de 3
horas (atrasado ainda chega); quem falou em outro número nas últimas
24 horas (a Ana ou a Camila podem estar no meio da mesma retomada);
quem disse que já vendeu; fora da região marcado.

**O nome sai do lead, e lead é apelido de WhatsApp**: primeiro nome,
sem emoji, e com número ou arroba vai sem nome ("Oii, tudo bem?").

**Depois da abertura, é a fila normal (decisão 64)** que responde
quando o cliente responder. Duas peças fazem isso funcionar: a `ia_fila`
conta os ids da abertura como mensagem da Flávia (sem isso a conversa
pareceria assumida por uma pessoa e ninguém responderia), e a
instrução ganha a seção "RETOMADA" com o carro e o horário perdido —
acolher, oferecer dois horários, parar se já vendeu ou se veio. A
confirmação de horário devolve o lead para AGENDADO pela `wa_lead_avanca`,
que acha o lead pelo telefone em qualquer número.

**Na retomada, ouvir vem antes de remarcar (28/10/2026).** A Sheila
respondeu "eu fui sim, e perdi meu tempo", e a Flávia perguntou o que
aconteceu e pediu para remarcar na mesma resposta — ela recusou. O
Derek: *"devia ter ouvido mais o cliente… depois explicar como foi o
processo, e só depois de se conectar com o cliente ele deve tentar
remarcar"*. A seção RETOMADA da instrução é essa ordem: ouvir,
entender, explicar e remarcar, uma etapa por resposta. **Ela também lê
o cliente nos outros números (0087)**, e a IA fora do ar não queima a
mensagem nem deixa a retomada abrir conversa (0086).

**O interruptor é por número** (`wa_canal.ia_retoma`), no cartão de
Números do WhatsApp, com os contadores: procurados, hoje, sem WhatsApp
e quantos remarcaram. Ligar liga a Flávia no número junto.

### 65. A IA lê o agendado: qual é o carro, e se ele confirmou

O Derek, em 23/10/2026, olhando a agenda com "sem carro" em quase
todo cartão: *"a IA não está reconhecendo o carro, precisa reconhecer
pra colocar automático na agenda… também precisa reconhecer
automático se já confirmou ou não"*.

**As duas coisas estavam escritas na conversa**, e ninguém lia: a Ana,
a Camila e a Flávia perguntam o modelo, e o cliente responde o
lembrete. O leitor da 0059 é por expressão e só procura data e hora —
e "um gol bola 2010 prata" ou "pode deixar, tô indo" não se pegam por
expressão sem errar para os dois lados.

**De cinco em cinco minutos** (`lerLeads`, em `ia/atender.js`, no
cron do ERP), o lead agendado ou confirmado da semana, sem carro ou
sem confirmação, **cuja conversa teve mensagem depois da última
leitura** (`ia_lido_em`, 0076), vai ao Haiku com o fim da conversa e
volta com `{carro, confirmou}`. Conversa parada não paga leitura de
novo.

**O carro só entra onde estava vazio.** O que alguém digitou no lead
não é trocado por palpite. Placa que venha junto é cortada.

**Confirmar não é agendar.** Escolher o horário é o que MARCA;
confirmar é o cliente dizer, depois, que vem — quase sempre
respondendo o lembrete. Contar o primeiro como o segundo poria ✓ em
todo cartão e o ✓ deixaria de dizer alguma coisa. **Na dúvida, não
confirma**: a pré-venda liga para quem não tem ✓ (decisão 27). A
leitura só sobe agendado → confirmado, nunca desce, e só para horário
que não passou. `confirmado_por` fica nulo — é como se sabe depois que
foi a leitura, e não uma pessoa.

**A primeira passada (23/10/2026) leu os 144 agendados da semana: 141
saíram com carro**, conferidos contra a conversa ("Zafira 2009
automática", "Zontes T350"). **A confirmação errou para mais na
primeira versão**: "pode ser amanhã às 15 | ok", dito ao ESCOLHER o
horário, virou ✓. A instrução passou a exigir uma troca POSTERIOR —
quase sempre a resposta ao lembrete —, as 14 foram relidas e ficaram
10, conferidas uma a uma. **Quem mexer nesta instrução confere assim**:
lista os confirmados e lê as duas últimas mensagens do cliente.

**O cron do Cloudflare pula minutos e trava com chamada pendurada.**
Tarefa presa a "minuto múltiplo de cinco" rodou uma vez em meia hora;
e um container da ponte que não respondia segurou uma execução, e o
agendador não começou a seguinte — das 11h19 às 11h28 não rodou nada,
nem a Flávia. Agora as três tarefas rodam em toda volta e **toda
chamada de fora tem prazo** (`AbortSignal.timeout`). Quem acrescentar
chamada ao `scheduled` põe prazo nela.

**O que ela não faz:** marcar "não vem" quando o cliente desmarca. Ela
deixa de confirmar, e o cartão fica sem ✓ — a pré-venda resolve.

### 67. A fila da vez: o índice AT ordena, a presença filtra

O Derek, em 28/10/2026, para o totem de autoatendimento: quem atende o
próximo cliente é medido pelo **ÍNDICE AT**, e só entre quem marcou que
está na loja. É a primeira peça do totem — sem ela não há a quem chamar.

**A conta é a da planilha, e estava escondida numa célula.** A fórmula
do SCORE (pendência desde a 0013) saiu da aba FLUXO X CONVERSÃO do
`CRM SETEMBRO 2026.xlsx`: um produto de nove escadas (faltas, atrasos,
perdeu atendimento e avaliação errada tiram; prospectou, ficou mais,
vídeo e avaliação no Google somam) vezes a postura. E
`ÍNDICE AT = conversão × SCORE × vendas × 10`, com a conversão em
**fração**. Mora em `regras/indice-at.js`, e `ferramentas-indice.js`
guarda os casos da planilha — ANDRÉ BRUNO 1,08 e 0,77, o 360% que não
fechava. **O índice deixou de ser digitado**: a coluna `indice_at` da
0013 fica sem uso, e o campo saiu do "lançar" da confiabilidade.

**Presença é do login, por dia (0085).** É a própria pessoa que marca
("Estou na loja", aviso sobre qualquer tela até marcar), e o gerente
marca por quem esqueceu. "Saí" tira da fila sem apagar a hora de
chegada — voltar do almoço mantém o lugar no desempate. A meta ligada
ao login (`negociador.perfil_id`, decisão 10) dá a confiabilidade e um
segundo nome para contar o fluxo importado; sem meta, o SCORE é 100%.

**A ordem**: índice AT do mês; empate (todo mundo zerado nos primeiros
dias) pelo do mês anterior, depois por quem chegou primeiro. **A vez** é
o primeiro da ordem que não está atendendo; estando todos, o que tem
menos clientes na mesa — *"esse tem que atender dois"*.

**"Atendendo" é atendimento de HOJE dele num status de mesa** (`NA_MESA`
— inclui aguardando propostas, porque o cliente continua sentado na
Espera) sem `atendimento_fim_em`. Sai com "finalizar", com status de fim,
ou **sozinho depois de três horas**: status esquecido pularia a pessoa o
dia inteiro, e o erro só apareceria como "ninguém me passa cliente".

**Quem calcula é o servidor** (`?recurso=vez`, no `api/atendimento.js`),
e a tela "Fila da vez" só mostra. Duas ordens — uma na tela, outra no
totem — é como o cliente acaba chamado para a pessoa errada.

**A presença vem do uso, não do botão (0088)** — o Derek, no mesmo
dia: abrir o sistema põe o negociador na fila, e trinta minutos sem
responder o lembrete do "Meu dia" (decisão 41) e sem cliente em loja o
tiram. Quem decide é a conta no servidor a cada leitura, não uma rotina:
por isso a resposta seguinte o traz de volta sem botão. Abrir conta uma
vez por página (`SinalAbriu`), não como batimento — aba aberta não é
estar disponível. **"Saí" à mão vale até ele dizer que voltou**: abrir o
sistema em casa à noite não pode pôr ninguém na fila. Responder
"almoço" ou "pausa" também tira. A agenda é só do dono (0046), então a
última resposta de cada um vem por `agenda_ultimo_sinal()`, que devolve
a hora e o tipo — nunca o texto.

**Mexer no sistema conta como presença (27/11/2026, o Marcos: *"eu tava mexendo no sistema, tinha acabado de abrir
uma conversa com o cliente, e ele deu que eu tava inativo"* — fazendo recuperação, perdeu a vez duas vezes).** Só abrir
a página e responder o lembrete renovavam os trinta minutos. Agora clique, toque ou tecla com a aba à vista manda
`?acao=ativo` (`SinalAbriu`, no máximo de cinco em cinco minutos) — o mesmo "abriu", menos para quem respondeu almoço
ou pausa: esse continua fora até dizer que voltou.

**Quem foi anunciado segura a vez (0103, 03/11/2026).** O Derek: *"todos
estavam atendendo e o Carlos seria o próximo… o Dimas terminou de
atender, aí de repente começou a ser a vez do Dimas"*. A regra acima põe
o livre na frente de quem tem cliente; ele escolheu outra: com todos
ocupados, o próximo da conta fica GRAVADO (`fila_anuncio`, um por dia) e
a vez continua dele mesmo que outro libere — até ele abrir atendimento
novo (pela hora em que o atendimento foi criado, não pela chegada
digitada), sair da fila, ou o dia virar. A tela diz "anunciado às…".

**A FILA VIROU RODA, COM REGISTRO (0106, 03/11/2026).** O Derek deu as
regras inteiras, e cada uma mora em `regras/fila.js` (testada em
`ferramentas-fila.js`): a ordem do índice AT é **congelada no primeiro
cliente do dia** (`fila_dia`), e quem chega depois entra no fim; a vez
anda em roda, um cliente para cada um; quem está **atendendo** na vez
dele é pulado (se houver alguém livre) e fica **devendo a vez** — dez
minutos depois de encerrar, é o próximo, e a vez normal continua lá;
quem está **fora da fila** na vez dele (almoço, pausa, 30 min sem
responder) perde aquela volta; com **todos atendendo**, a roda segue e
cada um pega mais um; **depois do horário** (`config_loja`, o último
agendamento do dia) só quem está lá, e ninguém perde. A memória da roda
é o registro do dia (`fila_evento`): cada evento diz quem, por quê e para
onde o ponteiro foi, e o estado é a soma deles — não há coluna
"ponteiro" para alguém esquecer. O anúncio da 0103 saiu: a vez devida
resolve o mesmo caso (o Carlos pulado porque estava ocupado recebe a
dele de volta).

**O "Chegou" já vem com a vez escolhida**, e o "Novo atendimento" diz
de quem era. Escolher outro pergunta se o cliente pediu (não conta na
roda) — sem marcar, fica no registro como "fora da vez", para o gerente
ver. Registrado com a chegada há mais de 30 minutos também não mexe na
roda. **Quem recebe pela roda e não foi quem abriu ganha a CHAMADA**: o
pop-up "Vou atender / Passar a vez" (`AvisosDaFila`, em qualquer tela,
inclusive com um atendimento aberto). Passar, ou deixar os três minutos
vencerem, leva o cliente ao próximo (`fila_repassar`, estreita: só para
chamada que terminou mal) e soma um "perdeu atendimento" na
confiabilidade (`fila_penalizar`), no horário da loja. Quem nota que a
chamada venceu é a primeira tela da equipe que ler a fila — não há
rotina. O da vez e o seguinte veem uma faixa (embaixo, acima da barra do celular, desde 23/11/2026 — no alto ela cobria
o cabeçalho do atendimento e o botão de voltar, o André Bruno pelo suporte; o "×" a fecha até virar "a vez" ou a próxima volta); **quem passou pela loja e
está fora da fila é perguntado o que está fazendo** ("VOCÊ NÃO ESTÁ NA
FILA DE ATENDIMENTO", de três em três minutos; o da vez pela roda, de
minuto em minuto, com "vai perder a vez"): livre, atendendo (qual
cliente — reabre o de hoje ou registra um sem mexer na roda), almoço,
pausa ou saí. **O gerente corrige**: põe a vez em alguém, devolve uma
vez, desfaz o ponto de uma chamada (`fila_estornar`).

**Quem recebeu o cliente é achado pelo id OU pelo nome.** No primeiro
dia (04/11/2026) todo "Chegou" da Meiriane virou "fora da vez" — "a vez
era de TIAGO" para o próprio Tiago — porque o atendimento da pré-venda
nasce sem `negociador_id` (`idDePerfil` lê `perfil` com o token dela, e a
RLS não deixa). A roda não andou sozinha, e a Schell a corrigiu à mão a
manhã inteira; a última correção pôs a vez no André Bruno e pulou o
Marcos. Agora `registrarNaFila` casa pelo nome do login e da meta, e o
registro mostra quem fez cada correção.

**O TRANSBORDO (0144, 10/11/2026, o Derek: *"certas épocas do mês… quem
está com conversão abaixo de XX não vai pra fila da vez, apenas atende na
vez dele se todos estiverem ocupados"*).** Quem está nele é passado pela
roda enquanto houver alguém livre fora do transbordo — sem perder a vez e
sem ficar devendo; com todos os outros atendendo, entra na roda normal. Só
o gerente põe e tira: à mão (`fila_transbordo`, 'dentro' ou 'fora', vale
até ele voltar ao automático) ou pelo gatilho em `config_loja` (ligado,
conversão do mês ATÉ ONTEM abaixo do corte, mínimo de atendimentos, e os
dias do mês, opcionais) — até ontem para ninguém entrar e sair no meio do
dia. `noTransbordo` e a regra moram em `regras/fila.js`. Na mesma leva:
**"pôr a vez aqui" ganha da vez devida** (o Dimas devia uma e furava a
correção para o André Ricardo) e **"tirar uma vez devida"** desfaz um
"devolver" a mais.

**A ordem da roda se edita (0192, 01/12/2026, o Derek: *"ordem de atendimento negociadores. precisa ser editável pelos
gerentes"*).** Na Fila da vez, "editar a ordem" põe setas ↑ ↓ em cada linha; cada toque grava a lista inteira em
`fila_dia` (`?recurso=vez&acao=corrigir`, `tipo: "ordem"`, só gerente), com `manual: true` em cada item, e o cabeçalho
passa a dizer "definida pelo gerente". Vale antes do primeiro cliente também (congela já com a ordem dele). A lista tem
de ser exatamente a do dia — se alguém chegou no meio, o servidor recusa com 409 e a tela relê. O ponteiro não se
mexe: a vez continua em quem estava; quem chegar depois entra no fim. O registro ganha "o gerente mudou a ordem da roda"
com quem mexeu (o tipo `ordem` em `fila_evento` é da 0192; sem ela, a ordem grava e só o registro falta).

**Quem acabou de ficar livre espera (0164, 23/11/2026, o Derek: *"quando alguém marca que está livre, tem que passar
pelo menos 10 minutos pra ser a vez dele… configurável pelo gestor"*).** É contra quem deixa o atendimento aberto, ou
fica fora da fila, e se libera bem na hora em que chega o cliente que quer. Por `espera_livre_ms` (`config_loja.
fila_espera_livre_min`, padrão 10, 0 desliga; o gerente muda na Fila da vez), contados do fim do último atendimento ou
do "Estou livre" do aviso de fora da fila (`presenca.livre_em`), o que vier depois. Na espera, com outro livre, ele é
pulado: quem saiu de atendimento como ocupado (fica devendo a vez), quem voltou de fora como ausente (a volta não vira
crédito). Com todos ocupados, pega. A vez devida também espera os minutos. A fila mostra "entra na vez às hh:mm".

**O cliente que volta (0154, 12/11/2026):** o cliente já atendido no mês
voltou, o Carlos o atendia no atendimento antigo e a fila o dava como livre
("em loja" só olhava atendimento com a data de hoje). "O cliente voltou à loja
hoje" (no ⋯ de Atendimentos, e no "Novo atendimento" quando o telefone já teve
atendimento nos últimos 60 dias — "Ele voltou — reabrir esse atendimento")
reabre o atendimento de antes: Cliente na loja, sem fim, `voltou_em` agora e
uma linha nas observações. `emLoja` conta `voltou_em` de hoje, da hora da
volta; a fila lê os atendimentos de hoje e os que voltaram hoje. Não conta como
atendimento novo nem mexe na roda. Pôr o status de um atendimento de outro dia
de volta em "Cliente na loja" faz o mesmo. **Só dentro do mesmo mês** (o Derek:
*"de um mês pro outro, principalmente se o cliente fechar, precisamos considerar
a conversão de fechamentos do mês… a origem como RECUPERAÇÃO"*): de outro mês, o
"Novo atendimento" oferece "Voltou — abrir como Recuperação" (atendimento novo,
origem `recuperacao`, PROSPEC "RECUPERAÇÃO"), e o reabrir recusa.

**A recuperação de outro mês nasce com o carro (0194, 03/12/2026).** O Marcos atendeu a Natallina (Kwid) em 23/11;
ela voltou em 03/12 com a visita de recuperação marcada, o "Chegou" abriu o atendimento de novembro (o lead da
recuperação é ligado a ele), a ficha e as 15 fotos foram para lá e o atendimento de dezembro ficou vazio. Agora
`abrirRecuperacao` (`api/atendimento.js`) vale nos dois caminhos: o "Chegou" de um lead ligado a atendimento de OUTRO
mês cria o atendimento novo (origem Recuperação, PROSPEC "RECUPERAÇÃO", cliente e observações do antigo,
`recuperacao_de` apontando para ele) e passa o lead para o novo; do MESMO mês, reabre o antigo como "voltou". E quem
abre um atendimento de outro mês (não fechado nem consignado) vê a tarja amarela com "O cliente voltou hoje — abrir a
Recuperação" (`?recurso=recuperar`, uma vez por dia). O novo traz a ficha do carro do antigo (só o que está vazio; o
envio ao Shinkai não vem) e as fotos, copiadas dentro do bucket para arquivos próprios (`copiar_de` no POST do
`api/foto.js`, só entre fichas da mesma placa, doze por chamada).

**O que libera é "encerrar atendimento", não o status (0106).** O
Derek: o negociador fechou o carro, mudou o status sozinho e ficou livre
na fila com o cliente ainda assinando papel. `emLoja` deixou de olhar o
status: só `atendimento_fim_em` encerra (ou as quatro horas). O botão
está na lista, na fila e no cabeçalho do atendimento, e com status de
fim já escolhido é um toque ("Encerrar como Fechado").

**A conta do mês da fila fica cinco minutos na instância** (`contaDoMes`):
cada negociador lê a fila de 20 em 20 s por causa do pop-up, e dois
meses de atendimentos a cada leitura pesariam no plano gratuito do
Supabase. O que é por minuto (presença, quem atende, eventos) é lido
sempre.

**"Cliente em loja" é uma regra só** (`emLoja`, no `api/atendimento.js`):
a lista de Atendimentos mostra a marca e o "finalizar", e a fila usa a
mesma conta para saber quem está atendendo. **Finalizar pergunta como
o negócio ficou** e grava o status junto do `atendimento_fim_em` — o
Derek: *"cliente na loja não pode ser se já finalizou"*. A janela não
oferece "Cliente na loja", e o servidor recusa finalizar sem status. O
caminho inverso também vale: pôr o status de volta em "Cliente na loja"
apaga o `atendimento_fim_em`, porque é o cliente que voltou à mesa.

**O que vem depois, combinado com o Derek:** a chamada (janela "Vou
atender / Passar" em qualquer tela do ERP, três minutos e passa ao
próximo), o agendado com negociador próprio que espera por ele, a TV
com voz e o totem.

## Convenções do código

- **Português no domínio.** Estado, funções e rótulos em pt-BR
  (`faltando`, `etapaConcluida`, `filtrarPorCambio`). Não traduzir para
  inglês.
- **Um arquivo.** Tudo em `index.html`: tokens de estilo (`C`, `F`),
  helpers, componentes (`Campo`, `Toggle`, `Bloco`, `Pendente`), o
  componente único `VaaptyAponte`. Não há build — não introduzir um sem
  necessidade.
- **Persistência.** Só via `window.storage` (wrapper com prefixo `vp:` e
  fallback em memória, [index.html:21](index.html:21)). Três chaves:
  `vaapty:at` (ficha, incluindo o registro dos documentos gerados),
  `vaapty:sessao` (token do Supabase), `vaapty:veiculo` (id da linha no
  banco) e
  `vaapty:fotos` — esta última guarda **só o que ainda não subiu**.
  `set()` e `setVarios()` gravam a cada alteração; não chamar `setF`
  direto. `fRef` acompanha a ficha porque o registro de documento
  acontece depois de um `await` e não pode escrever por cima de estado
  velho.
- **Fotos.** Sempre por `comprimir()` — 1280 px, JPEG 0.72, máximo 40 —
  e sobem para o Storage assim que são tiradas. O estado de cada uma
  (`aguardando` → `enviando` → `ok` | `erro`) mora no objeto da foto;
  `fotosRef` é a versão autoritativa, porque upload assíncrono não pode
  ler estado velho de closure. Nunca voltar a guardar data URL de foto
  já enviada.
- **Placa mascarada.** `mascararPlaca()` deixa só primeira e última
  letra no descritivo público. Não expor placa cheia em material que vai
  para grupo.
- **`<Pendente>`** marca o que ainda não existe e por quê (vídeo do
  argumentos de objeção,
  escuta por IA). São promessas visíveis ao usuário — só remover junto
  com a entrega da funcionalidade.

## Limites conhecidos

A lista completa, com o que destrava cada item, está em
[PENDENCIAS.md](PENDENCIAS.md). **Quem resolver um item apaga de lá** —
lista que acumula item resolvido para de ser lida. Os principais:

- **O login existe, o CRM ainda não.** Nome e telefone de cliente já
  têm coluna (0004) mas ainda não têm tela. Enquanto a etapa 3 não
  chega, o sistema segue sem dado pessoal dentro.
- **O bloco do cliente salva sozinho desde 03/11/2026**, só o campo
  que a tela mudou, e relê o banco de 20 em 20 s (ver "os dados do
  cliente se perdiam", na decisão 44). Os dois aparelhos digitando o
  MESMO campo ao mesmo tempo continua sendo o caso que perde.
- **Link de foto vence em 1 h.** As miniaturas usam URL assinada. A
  lista é relida quando a aba volta ao foco (decisão 44), o que cobre
  o caso comum; quem fica uma hora na mesma aba sem sair dela ainda vê
  imagem quebrada até recarregar.
- **Chassi às vezes parcial.** Preenche sozinho só com 17 caracteres
  válidos (`chassiCompleto`); fora disso, digitar do CRLV. Renavam nunca
  vem da consulta.
- **Babel no navegador** custa ~1 s no primeiro carregamento.
- O README cita `vaapty_schema.sql` e `.env.example`; **nenhum dos dois
  está no repositório** — o esquema agora vive em `supabase/migrations/`.

## Próximo passo planejado

Postgres no Supabase, login por papel (pré-venda, negociador, gerente,
prep), fotos no Storage e as fichas saindo do aparelho para o servidor.

### 22. A régua do mês: o quadro da parede, em tela

O quadro branco da loja tem uma régua no topo: os 31 dias do mês, com
uma faixa verde marcando o quanto já foi feito. Ao lado, a tabela
NEG / META / REALIZADO. `ReguaDoMes` é isso, no topo do dashboard.

**A pergunta que ela responde é uma só:** já passou mais mês do que
entrou faturamento? A barra é a meta, preenchida na proporção do que
foi vendido; a régua logo abaixo são os dias, com hoje marcado. As duas
dividem a mesma largura **de propósito** — é o alinhamento que
transforma o atraso em distância física. Quem mexer no layout precisa
manter as duas com a mesma caixa.

**A leitura é em dias, não em porcentagem.** "43% da meta com 58% do
mês" pede conta de cabeça em pé na frente do quadro; "quatro dias atrás
do ritmo" não pede. É a mesma razão pela qual o desvalorizômetro fala
em perda por mês e não em percentual.

**A meta da loja é a soma de quem está ativo e é negociador.**
Prospecção tem `meta_valor` no cadastro (o padrão é 70.000) mas não
vende — somar as duas inflaria o alvo e faria todo mês parecer pior do
que foi. O cartão LOJA de `CartaoNegociador` usa o mesmo filtro; se um
dos dois mudar, o outro tem que mudar junto, senão a régua e o cartão
discordam na mesma tela.

**Quem vendeu e não está no cadastro aparece com "sem meta"** em vez de
sumir. É o caso dos atendimentos importados, cujo negociador veio só
como texto: esconder a linha para manter a tabela bonita esconderia
faturamento.

**A meta de cada um deixou de ser um número solto (0018).** Agora são
três campos — atendimentos, conversão, ticket médio — e o faturamento é
consequência: `meta_valor` e `meta_volume` viraram **derivados**,
calculados em `derivarMeta()` no `api/perfil.js` e em lugar nenhum
mais. O servidor não aceita `meta_valor` do cliente; quem gravar direto
cria duas verdades para a mesma meta. O volume é arredondado **antes**
de virar dinheiro para que a conta feche na tela: 30 atendimentos a 22%
dão 7 carros, e 7 × 25.000 é o número que aparece.

**No PATCH, só recalcula quando um dos três chega.** Sem essa guarda, um
"desativar" — que manda apenas `ativo` — zeraria a meta de quem ainda
está com os R$ 70.000 herdados do padrão antigo. Esses R$ 70.000
continuam de pé até alguém preencher os três, e a tela diz de onde eles
vieram em vez de fingir que são meta calculada.

**A meta da LOJA é digitada, não somada.** Somar as individuais
pressupõe que todo mundo bate a sua, o que não acontece em mês nenhum —
foi a correção do Derek em 01/09/2026. Ela mora em `meta_loja`, uma
linha por competência, sob `/api/perfil?recurso=meta-loja`. Por
competência e não linha única porque o dashboard sabe olhar meses
fechados: guardar só a atual faria agosto ser julgado pelo alvo de
setembro. Enquanto ninguém definir, a régua cai na soma **e diz que
caiu** — alvo sem procedência vira cobrança em cima de número que
ninguém escolheu.

**O ritmo necessário é aritmética, não previsão** — o que falta dividido
pelos dias que sobram. Não há tendência nem sazonalidade, e não deve
haver: projeção em cima de um mês de dado importado é número bonito e
mentiroso.

**O mês é escolhido no CRM, e manda na tela inteira.** O seletor fica
acima dos filtros de status — pílula de status dentro de um mês é outra
pergunta que pílula de status no ano inteiro — e vale para a lista de
atendimentos **e** para o dashboard, que recebe a competência por
propriedade. Ele nasceu dentro do `Funil` e subiu na primeira vez que o
Derek usou: filtrar só o painel deixa a lista embaixo mostrando outro
recorte, e duas verdades na mesma tela é pior que uma só.

**Atendimentos tem período e conversão** (05/11/2026): hoje, ontem, esta
semana, semana passada, a 1ª–4ª semana do mês escolhido (as semanas da
casa, `faixaDoPeriodo`) ou de/até, e no alto o número de atendimentos,
fechados e a conversão (fechados ÷ atendimentos) do período e do dia,
contados no servidor pelo contador do banco (`?recurso=conversao`) —
a lista tem teto e o PostgREST devolve no máximo 1.000 linhas.

**"Todos os meses" existe** porque procurar um cliente de abril não
pode exigir lembrar em que mês ele passou aqui. Nesse caso o dashboard
cai no mês corrente — ele mede um mês por definição — e o cabeçalho diz
qual.

Funil, régua, meta da loja e confiabilidade saem todos da mesma
competência — `gravarDesempenho()` passou a receber a competência junto
porque, sem isso, editar a confiabilidade de agosto gravaria na linha
de setembro.

**Resposta atrasada não sobrescreve mês novo.** Trocar de mês rápido
faz duas consultas correrem juntas; o `vivo` do efeito descarta a que
ficou para trás. Sem ele, os números de agosto podiam aterrissar
depois dos de setembro, sob o rótulo de setembro.

**Mês fechado não tem ritmo a corrigir.** "Quatro dias atrás do ritmo"
num mês que acabou é cobrança sem destino: a régua troca a frase por
quanto faltou ou quanto sobrou, e some com o traço de hoje.

**O mês virou America/Sao_Paulo, e isso era bug de verdade.** O
`api/funil.js` montava o período com `getUTCMonth()`. Em Joinville
(UTC−3), das 21h à meia-noite do dia 31 o relógio de Greenwich já tinha
virado o mês: `de` pulava para o dia 1 do mês seguinte e **o mês que a
loja estava fechando sumia da tela por três horas**. Agora os três
lugares que precisam saber que dia é hoje — `api/funil.js`, a
competência do desempenho em `api/perfil.js` e a régua — usam
`toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" })`.
**Quem escrever data nova usa o mesmo relógio.**

### 23. Estoque: o carro depois que o negócio fecha

Até a 0019 o sistema terminava no contrato assinado. O que vem depois —
o carro parado no pátio, custando dinheiro — não existia em lugar
nenhum. `TelaEstoque` é isso, atrás de "Estoque e custos" na gestão.

**UMA LINHA POR CARRO, não um cartão** (06/10/2026). Cada carro
ocupava três linhas empilhadas e 140 px; com 47 no pátio, ver o
estoque era rolar seis telas. **A pergunta que se faz aqui é de
comparação** — qual está parado há mais tempo, qual custou mais — e
comparar exige ver junto. Agora cabem doze por tela.

**Os dias no pátio têm cor** a partir de 30 e de 60: dinheiro parado
custa todos os dias, e um número cinza no meio de quarenta não é lido.

**A ideia é uma só: custo previsto contra custo real.** Na mesa se
combina débitos de R$ 3.000 e quitação de R$ 28.000; na prática se
consegue desconto na quitação, aparece juros que ninguém viu, o carro
precisa de pneu. Guardar só o total final esconde de onde veio a
diferença — e a diferença é o lucro. Por isso o custo é **linha a
linha**, cada uma com previsto, realizado e comprovante.

**O previsto nasce do check list, e ninguém redigita.** Débitos,
quitação e cautelar já foram digitados uma vez; a entrada no estoque
copia esses números e marca as linhas com `do_fechamento`. É isso que
separa "o negócio combinou isso" de "alguém digitou isso depois".

**A comissão não é custo.** Ela é retida do cliente, não paga por nós:
somar viraria custo inventado. A conta fecha — negociado R$ 40.000 com
comissão de R$ 2.000 dá custo de R$ 38.000, que é o líquido ao cliente
mais os débitos e a cautelar que a Vaapty desembolsa.

**`realizado` nulo é "ainda não pagou"; zero é "pagou zero".** São
coisas diferentes — zero é a conta perdoada, o desconto integral.
Tratar as duas igual esconderia justamente o desconto que se conseguiu.
Por isso a coluna aceita null, e por isso ela se chama `realizado` e
não `real`: `real` é tipo do Postgres e a coluna precisaria de aspas em
toda consulta.

**Existe um terceiro número, o "custo hoje":** o que já foi pago mais o
previsto do que ainda não foi. Sem ele, um carro com nada pago
mostraria custo igual à compra, e todo carro novo pareceria barato. A
tela diz quantas contas estão em aberto sustentando esse número.

**O carro não entra sozinho.** A entrada é um ato: alguém confere e
confirma, e é aí que o previsto nasce. Automatizar no fechamento
traria para o pátio todo negócio marcado como fechado por engano — e
desfazer custa mais que um toque. A fila mostra os 8 mais recentes
porque há 55 fechados importados da planilha, e negócio de agosto
escondendo o carro que fechou hoje seria pior que a fila comprida.

**Desde 04/11/2026 FECHAR PÕE NO ESTOQUE** (o Derek: *"se foi fechado,
entra no estoque, não faz sentido fechar o carro e o carro ficar fora do
estoque"*). O parágrafo acima era a regra até aqui; a fila amarela fazia
o carro esperar alguém lembrar, e quem lembrou apertou o botão quatro
vezes no MHW1824 — quatro atendimentos do mesmo carro, quatro linhas no
pátio. Agora o status "Fechado" (no PATCH e no "encerrar") chama
`entrarAoFechar` (`api/veiculo.js`), com o mesmo previsto do check list,
e a mesma PLACA já no pátio não entra de novo — nem pelo botão. A fila
amarela fica para o que falhou: só os últimos 60 dias, e conferindo a
placa, porque a lista do estoque traz 300 carros e o que ficava além
dela aparecia como "fora do estoque". **O gerente tira do estoque** o que
entrou repetido ou por engano (só carro no pátio; as linhas de custo
saem junto).

**E desde 11/11/2026 só com o CONTRATO FINAL ASSINADO** (o Derek: *"só
manda pro estoque quando tiver o contrato final assinado, não somente com o
termo"*). `entrarAoFechar` pede o status Fechado E o contrato assinado no
ZapSign (`contrato_assinado_em`) ou a via assinada anexada (rótulo "Contrato
assinado" ou o item "Contrato" do check list). Quem chama de novo quando a
assinatura chega: o guardar da via assinada (abrir o atendimento ou o check
list do adm, `api/foto.js`) e o anexo à mão. Assinado no papel ou por outro meio, o botão "O cliente assinou fora do
ZapSign" do Fechamento (`?recurso=contrato-fora`, 0152) grava
`contrato_assinado_em` com `contrato_assinado_fora` e põe o carro no estoque do
mesmo jeito; a via em papel se anexa como "Contrato assinado". O webhook não põe no estoque:
chega sem login, e a linha do estoque é escrita com o token de alguém — a
próxima abertura do atendimento ou do check list faz isso. Indicação e multa
não passam por aqui (são "fechado" sem carro no pátio).

**As fotos do carro aparecem no Estoque** (05/11/2026, o Derek): a
ficha do carro tem a galeria (`FotosDoCarro`) com "+ Adicionar fotos",
capa e apagar — as MESMAS fotos do atendimento, que pendem do veículo
(decisão 6), pelo mesmo `comprimir()` e `api/foto.js`. A linha do pátio
mostra a capa, numa consulta só para a lista (`/api/foto?capas=`).

**Um carro entra uma vez** — índice único em `estoque (veiculo_id)`. Sem
ele, dois cliques no botão criariam duas fichas de custo para o mesmo
carro e o total dobraria.

**O contrato do lojista (0108, 04/11/2026).** A Schell lançou a venda
no Estoque e não havia contrato para o lojista assinar. É o
"Instrumento particular de compra de veículo mediante intermediação" da
casa (o PDF da Pereira Automóveis), transcrito sem mudar cláusula
(decisão 7), em `contratoLojista()`. Abre pelo botão "Contrato do
lojista" no carro vendido: o cadastro do comprador ganhou endereço
completo, RG/IE e o representante legal ("Guardar no cadastro" vale para
os próximos carros dele), o proprietário é o cliente que vendeu, e os
dados bancários da Vaapty ficam lembrados no aparelho. Impresso, entra
no registro do carro (`contrato_lojista`), no item "Contrato Lojista" do
check list. **A assinatura vai pelo ZapSign (0109)**, a pedido do Derek
no mesmo dia: o mesmo caminho do contrato do cliente (PDF com a âncora
`signer1` na linha do lojista, link guardado para mandar de novo, envio
repetido pede confirmação), com o token, o link e a data da assinatura
no `estoque` — o contrato é do carro vendido, não do atendimento. O
webhook marca as duas pontas: `marcar_contrato_assinado` (cliente) e
`marcar_contrato_lojista_assinado` (lojista). Assina quem é o
representante legal, quando há; senão o próprio lojista, por e-mail ou
pelo contato. **A via assinada entra sozinha no item "Contrato Lojista"** do check
list (05/11/2026, o Derek: *"sem necessidade do adm anexar"*):
`?recurso=anexo&acao=contrato-lojista-assinado` no `api/foto.js` (a
chave só no Storage, decisão 9), chamado ao abrir o check list e a
ficha do carro vendido, idempotente. A ponte é `estoque.atendimento_id`
— carro importado sem atendimento não tem check list onde cair. **A ficha do carro vendido diz sempre onde está a
assinatura** (`SituacaoContratoLojista`): enviado e aguardando, assinado
(com a via), ou — nos mandados antes do ZapSign pelo link próprio — se o
link foi usado ou venceu. O Derek: *"depois que sair já não consigo mais
acompanhar se ele assinou"*.

**A FIPE se digita na ficha do carro do Estoque** (24/11/2026, a Bruna pelo suporte): o carro da planilha tinha a
linha do `veiculo` só com placa e modelo. `fipe_valor` no PATCH de `?recurso=estoque` grava no `veiculo` do carro.

**O Estoque filtra por negociador** (19/11/2026, a Schell pelo botão de suporte): a lista ao lado da busca, pela
chave sem acento (`chaveNeg`), como a Rentabilidade; vale junto com o filtro de situação e com a busca.

**Limpar o pátio** (gerente): na lista "No pátio", "limpar o pátio"
marca vários e escolhe. **Baixar (0110)** é para o que já saiu no passado
— o Derek: *"tem muitos do passado e não temos tempo pra isso… só vamos
começar a contar a rentabilidade desse mês o que estava de fato em
estoque e foi vendido esse mês e o que foi uma nova negociação"*. Vender
pede comprador e valor, e sem data o carro cai na rentabilidade do mês
em que entrou (para o que entrou hoje, este mês). `baixado` sai do pátio
sem venda e não conta em nada que olha `vendido`; aparece em "Baixados"
e volta ao pátio com um clique. **Tirar** é para o que nunca devia ter
entrado (teste, repetido): apaga, com os custos.

**O comprador é cadastro, não texto solto.** O mesmo lojista leva
dezenas de carros; sem cadastro, "AUTO CENTER SUL" e "Auto Center Sul"
viram dois compradores e o histórico se parte no meio. `shinkai_id`
está lá para quando o cadastro vier de lá — hoje não vem.

**A receita extra do carro (0165, 23/11/2026, a Amanda pelo suporte, aprovado pelo Derek).** O que se cobra do lojista
além do carro — as etiquetas que o comprador do cliente vai pagar — não tinha onde entrar: o carro só tinha custos, e
pôr na venda levaria o número ao contrato. É o tipo "Receita extra (cobrada do lojista)" na lista de custos, guardado
com valor NEGATIVO (`sinalDo`, no `api/veiculo.js`): toda soma de custo — rentabilidade, custo de hoje, margem, funil —
já a desconta sem saber que ela existe; a tela mostra e recebe o número positivo ("Recebido" no lugar de "Pago").
Vira o título a RECEBER `receita:<id>` do comprador, em Negociação, fora do DRE como o resto do carro. Não entra em
contrato nenhum. No Balanço ela não abate o custo do carro no pátio: já está no ativo como título a receber. Tem botão próprio, "+ lançar uma receita (cobrada do
lojista)", ao lado do de custo, e a linha lançada como custo vira receita (e volta) por "é receita" / "é custo" — a
Amanda não achou o tipo dentro do menu e já tinha lançado as etiquetas como custo. Na mesma leva: a indicação ou multa
DESFEITA fica baixada, não volta ao pátio; e a indicação sem ficha pega a ficha do carro do atendimento (o Freemont
FMO5E53 saía sem placa na Rentabilidade, e foi ligado à mão).

**O carro se cadastra à mão (0200, 04/12/2026, o Derek: *"cadastrar um carro no estoque à mão (sem atendimento) e
atribuir custos e receitas a ele"*).** "+ Cadastrar carro", no Estoque (gerente ou financeiro): placa, marca/modelo,
ano, KM, FIPE, valor de compra, data de entrada, de quem comprou (`estoque.comprado_de`), negociador e meio de alcance.
`?recurso=estoque&acao=cadastrar` (`api/veiculo.js`) cria uma ficha de `veiculo` nova, sem atendimento, e a linha do
pátio com `compra_manual`; placa já no pátio é recusada (com o atalho para o carro). A ficha abre em seguida, e os
custos e receitas se lançam nela como em qualquer carro. Os títulos nascem pela mesma `sincronizarTitulosDoCarro`
(entrada antes de 01/11/2026 não gera a compra, como sempre); o "Pagar ao cliente" leva o `comprado_de` quando não há
atendimento.

**A margem aparece antes de confirmar a venda**, e é de propósito: é a
última chance de ver que o carro está saindo no prejuízo.

**O preço para os lojistas na linha do pátio, e o pacote (08/11/2026,
o Derek: "campo para digitar valor de venda, e gerar um pacote
selecionando diversos carros… a FIPE, o preço pros lojistas e quanto %
abaixo da FIPE o pacote está").** O campo da linha grava o `preco_pedido`
(o mesmo da Venda para lojistas, com o histórico de preço) e mostra a
distância da FIPE. "Montar pacote" marca carros e abre `PacoteLojistas`:
FIPE, preço e % abaixo de cada um e do pacote, um preço fechado opcional,
e "copiar" com o texto para o WhatsApp — que leva carro, FIPE, preço e
desconto, e não custo nem margem (estes ficam na tela, decisão 2).

**A busca do Estoque (07/11/2026)** procura placa, modelo, ano,
comprador e negociador no pátio, nos vendidos e nos baixados de uma vez
— com texto, o filtro sai de cena e cada linha diz onde o carro está. E
a janela do contrato do lojista quebrava antes de o cadastro chegar
(`L.rep_nome` com `L` nulo): era o "erro" que o administrativo via. O
Estoque e a Venda para lojistas sempre estiveram em Gestão para o adm.

**Apagar linha de custo é do gerente.** Linha apagada some com a
explicação da margem, e isso é conversa de gerente — a RLS da 0019
separa o `delete` do resto, que é da equipe.

**Os três recursos moram em `api/veiculo.js`** (`?recurso=estoque`,
`custo`, `comprador`), pelo teto de 12 funções. Mesmo truque das
indicações em `/api/atendimento` e da meta da loja em `/api/perfil` —
mas aqui a costura não é arbitrária: os três são o carro depois que ele
passa a ser nosso, que é o assunto do arquivo. **O comprovante reusa
`anexo` (0008) e o bucket que já existe** — bucket novo significaria
política nova de Storage e mais um lugar para o arquivo se perder.

**O que ainda não existe:** contas a pagar de verdade (hoje `pago_em` é
só uma data na linha) e a ponte com OMIE ou Conta Azul. Os dados já
nascem no formato que essa ponte vai pedir — linha, valor, data,
comprovante — mas nenhuma integração foi escrita.

### 24. A casca: navegação fixa, e cada destino é uma página

O Derek olhou o sistema em 01/09/2026 e disse: "menus mal posicionados,
péssimo UX, aparência feia". Ele tinha razão, e a causa era uma só: o
sistema era uma tela de celular que crescia com a janela. Botão de
1.400 px, tabela de dez colunas a 10 px, e os destinos da gestão —
painel, estoque, leads, administrativo — numa sanfona dentro da lista
de atendimentos, o painel numa segunda sanfona dentro da primeira.
**Navegação era um widget.**

**Desde 24/10/2026 as páginas usam a largura da janela** (o Derek:
*"todas estão sendo pouco aproveitadas, com um título muito grande"*):
a caixa de 1.080 px saiu, a margem ficou curta, e o `Cabecalho` virou
uma linha só — título de 21 px, subtítulo ao lado, controles à direita.
É o componente que manda em todas as páginas; quem criar página nova
usa ele, e não um título próprio. As Conversas vão além (`cheia`, sem
cabeçalho, a altura da janela).

**Agora há uma casca única** (`Shell`): barra lateral no desktop
(≥ 1024 px), barra inferior no celular com três destinos de todo dia
mais "Mais". Cada destino é uma página com `Cabecalho` — título, uma
linha de contexto, e no máximo uma ação principal. O mês mora no `App`
e entra no cabeçalho das páginas que medem um mês. **Quem criar tela
nova a registra em `destinosPara()` e a roteia no `App`**; tela sem
entrada lá não existe para o usuário.

**E em 05/10/2026 o menu virou QUATRO ÁREAS**, porque o Derek olhou e
disse que estava bagunçado. Estava: quinze destinos numa lista
corrida, com "Extrato de ofertas" entre "Painel do mês" e
"Rentabilidade", e "Números do WhatsApp" entre "Equipe e metas" e
"Financeiro". **A ordem era a ordem em que as telas nasceram**, que
não é a ordem em que alguém procura.

```
          Meu dia
PRÉ-VENDAS    Pré-vendas · Conversas · Leads de indicação
NEGOCIAÇÃO    Atendimentos · Fila da vez · Extrato
GESTÃO        Painel do gestor · Painel do mês · Rentabilidade ·
              Estoque · Venda para lojistas · Equipe e metas
              (Estoque e Venda para lojistas mudaram para cá em 05/11/2026)
              (o Painel do mês foi para a Negociação em 08/11/2026)
ADMINISTRATIVO  Administrativo · Números do WhatsApp
```

**As áreas são as da casa, não da arquitetura:** pré-venda traz o
cliente, negociação compra o carro, gestão mede, administrativo cuida
do papel. É assim que a equipe fala, e é por isso que a pessoa acha
sem ler item por item.

**"Meu dia" fica FORA das quatro, no topo.** Ele é de quem está
logado, não de uma função — o negociador e a pré-venda usam o mesmo, e
enfiá-lo numa área faria metade da equipe procurá-lo na outra.

**O `area` é obrigatório em destino novo**; sem ele o item some do
menu agrupado. E a folha do "Mais", no celular, usa os mesmos títulos:
ela tinha nove itens em fila e o polegar procurava.

**No mesmo dia virou TRILHA MAIS PAINEL, e o Financeiro ganhou área
própria** (são cinco). O Derek: *"faça ser retrátil cada parte,
ficando à esquerda o menu principal e à direita logo ao lado as opções
daquele menu"*.

**A trilha é a área; o painel é o destino.** Mesmo agrupados, quinze
itens empilhados obrigam a percorrer a lista inteira para chegar ao
fim — com a trilha, escolhe-se a área e o painel mostra só aquelas
quatro ou cinco linhas.

**Equipe mora no RH desde 24/11/2026** (o Derek pelo suporte), o mesmo destino `gestao`, só gerente.

**Clicar na trilha NÃO navega.** Trocar de tela ao escolher uma área
levaria para um destino que ninguém pediu: quem está ali ainda está
procurando. O painel segue a tela sozinho ao navegar, mas a pessoa
pode olhar outra área sem sair de onde está — por isso a área vista é
estado, e não derivada da tela.

**O painel recolhe, e a escolha fica guardada** por aparelho. O
Financeiro e o Estoque têm telas largas, e quem já sabe para onde vai
não precisa da lista.

**`window.storage.get` devolve PROMESSA e REJEITA quando não existe** —
ler o retorno direto num `useState` daria sempre "aberto". A leitura
mora no efeito, que é onde `await` cabe.

**O atendimento aberto (`VaaptyAponte`) fica fora da casca**, de
propósito: é um fluxo guiado de oito etapas com trilho próprio, e a
barra inferior competiria com o trilho pelo polegar.

**E desde 24/10/2026 as oito etapas são UMA PÁGINA, uma embaixo da
outra** (o Derek: *"ao invés de abas, como se fosse uma landing page"*),
com um cabeçalho de uma linha preso no alto: voltar, cliente, carro, o
status numa lista e as oito letras do APONTE, que levam à seção. Antes
eram cinco faixas — quinze pílulas de status, a linha do CRM, um
trilho de 44 px — e a primeira pergunta ficava abaixo da dobra. A
etapa "atual" é a que está à vista (é o que vai ao painel do gestor);
o "Voltar / Ir para" do rodapé saiu, porque rolar é o caminho. **Todas
as etapas ficam montadas**: componente de etapa que consulte algo ao
montar passa a consultar ao abrir o atendimento — o desvalorizômetro,
que aparece duas vezes, faz uma ida só (`consultarDesvalorizacao`
guarda a promessa por chave). E o que marcava ao montar deixou de
marcar: a Demonstração dava o processo por mostrado ao carregar a
primeira página — numa página só, isso seria todo atendimento aberto.
Agora conta quem **chega à última página** (`Apresentacao aoFim`), e o
"Mostrei o processo" saiu: uma coisa a menos para ticar. As páginas
estavam dando 404 desde que a lista do `.assetsignore` virou de
permissão — `!apresentacao` libera a pasta, não os arquivos dentro;
é `!apresentacao/*.jpg`.

**E desde 05/11/2026 há a faixa do resumo à esquerda**
(`ResumoAtendimento`, só no computador; o Derek: *"uma mostra os dados
que já foram coletados… quando clica pra editar, leva direto ao local"*):
cliente, por que vende, situação (status, objeção, volta), valores e
carro, só para ler. "Editar" rola até o campo pelo rótulo que está na
tela (`irParaCampo`, procurando primeiro dentro da etapa), acende e põe o
cursor nele — o campo continua um só. **Quem renomear o rótulo de um
campo confere a lista do resumo**: sem achar o rótulo, o "editar" cai no
começo da etapa.

**As fontes nomeadas nunca foram carregadas.** `F` citava Archivo,
Public Sans e Roboto Mono, mas não havia `<link>` — cada aparelho caía
num fallback diferente e o mono virava Courier. A escolha agora é a
fonte do sistema, de propósito: zero download, e é a fonte que o
negociador já lê o dia inteiro. **Não adicionar Google Fonts sem uma
razão que valha o download no 4G da loja.**

**Verificação visual passou a ser possível**: o Chrome do Derek tem a
sessão aberta, e o `claude-in-chrome` enxerga as telas logadas sem
tocar em credencial. Até aqui tudo era publicado às cegas — e é por
isso que o resultado era colcha de retalhos. **Antes de dar uma tela
por pronta, olhar nela logado.** O `resize_window` do Chrome não
encolhe a janela abaixo de ~1.300 px no Mac; para conferir o celular,
injetar CSS que esconde a `aside` e limita `#raiz` a 390 px.

### 25. Rentabilidade: a planilha CONTROLE DE VEÍCULOS, calculada do estoque

O Derek mandou em 03/09/2026 a planilha de rentabilidade de agosto. Ela
tem duas abas: a primeira é a compra (o que o check list já guarda); a
segunda, **CONTROLE DE VEÍCULOS / CLIENTES**, fecha a conta por carro
vendido e soma por negociador. A conta dela é:

```
bruta   = venda − valor cliente − débitos − quitação − deduções
líquida = bruta − cautelar − comissão externa
```

Isso é `venda − custo` do estoque (0019), **desde que o custo tenha as
duas linhas que faltavam**: DEDUÇÕES (diferença de quitação, restos) e
COMISSÃO EXTERNA (paga a quem trouxe o comprador). A 0020 acrescenta
os dois ao enum. `rentabilidadeDe()` separa custo *do carro* (débitos,
quitação, dedução — `CUSTO_DO_CARRO`) de custo *da venda* (o resto)
por tipo da linha; quem criar tipo novo decide de que lado ele fica.

**A vista mora dentro do Estoque**, no filtro "Rentabilidade", e
obedece ao mês do cabeçalho. **Desde 24/10/2026 ela tem cara de
planilha** (o Derek: *"lembre mais a nossa planilha original… o
cabeçalho tá muito grande… margens muito grandes"*): tela na largura
toda (Shell `cheia="larga"`), cabeçalho numa linha com os quatro
totais, grade em toda célula, as colunas na ordem da CONTROLE DE
VEÍCULOS e a caixa TOTAL NEGOCIADORES num botão que abre em janela, no mesmo desenho — ao lado, ela cortava a planilha em DÉBITOS. É conta na tela, não no servidor — a
lista do estoque vem inteira (teto 300), diferente do CRM paginado.
Passou de 300 carros, isto vai para `api/veiculo.js`.

**Todo custo sem coluna própria é Dedução (27/11/2026, o Derek: o Fox QHN7976 vendido, com dois Uber do recall
lançados pela Amanda como "Outro", que saíam da líquida e não apareciam em coluna nenhuma).** Só cautelar e comissão
externa são custo da VENDA (`CUSTO_DA_VENDA`); reparo, transporte, juros, documentação, outro e a receita extra entram
em Deduções, antes da bruta — no `index.html`, no `api/financeiro.js` (DRE e Fechamento usam a bruta) e no
`api/funil.js`. A líquida não muda. **A despesa do carro na conciliação vira custo do carro**: linha do banco que
saiu, em Negociação, com o carro e a parte "Custo do carro" (o `outro`), sem item do contrato, vira linha de
`estoque_custo` já paga no PATCH da linha (o mesmo `atribuirAoCarro` da decisão 71); a linha mostra "✓ no custo do
carro". Quitação, débitos e cliente não, porque já estão no contrato. Trocar o carro da linha leva o custo junto.

**As duas observações do carro (0183, 27/11/2026, o Derek):** `estoque.aviso` (até 80 letras, em vermelho ao lado
do carro na lista do Estoque, ex.: "Precisa transferir") e `estoque.obs_interna` (texto livre atrás do "Ver obs" da
ficha; a lista só marca "ver obs"). `ObsDoCarro`, no alto da ficha; grava ao sair do campo. `observacoes` (0019)
continua sendo o que a indicação e a multa escrevem.

**A semana da venda é a do DIA DA VENDA** (05/11/2026, o Derek:
*"consideramos no dia da venda a semana pra cálculo de comissões"*), pelas
quatro semanas da casa (1–8, 9–15, 16–22, 23–fim). A grade tem a coluna
"Venda", editável na linha, e gravar `vendido_em` grava `semana_venda`
junto; a semana digitada (select) só aparece no carro importado sem o
dia. A comissão (`api/financeiro.js`) segue a mesma ordem: o dia primeiro.

**A planilha só sabe a semana da venda, não o dia.** Por isso
`semana_venda` existe ao lado de `vendido_em`; `semanaDe()` prefere a
coluna e deriva do dia quando ela falta. E a coluna DATA da planilha é
a **data da compra**, que bate com a aba 1 — vira `entrou_em`.

**A tabela filtra, pesquisa e ordena (07/11/2026)**: pesquisa por carro,
placa ou comprador; negociador, semana, meio de alcance e prospector em
lista; "só prejuízo"; clicar no cabeçalho ordena. O TOTAL e a caixa por
negociador somam só o que está à vista.

**O negociador sem acento (08/11/2026):** o carro guarda o nome em
texto, e "ANDRE BRUNO" e "ANDRÉ BRUNO" viravam duas pessoas no filtro e
no "Por negociador". `chaveNeg` tira o acento; o nome mostrado é a
grafia mais usada, com acento quando há. O filtro lista todo negociador
que já vendeu, não só os do mês — o André Ricardo, sem venda em novembro,
sumia da lista. **A causa era a importação da planilha**: o carro que
entra ao fechar pega o nome do atendimento (escolhido numa lista, o do
cadastro); a planilha colada gravava o texto como veio. Agora o
importador troca o nome pelo do cadastro quando casam sem acento, e os
135 carros "ANDRE BRUNO" viraram "ANDRÉ BRUNO" no mesmo dia. E o filtro lista
quem está no cadastro de negociadores (com ou sem venda no mês) mais
quem tem carro no mês: ex-negociador fora do cadastro (FELIPE, SAVYON,
HENRIQUE — o Derek: "pode tirar") só aparece no mês em que vendeu. Os
carros deles não mudam.

**O conferido da Rentabilidade (0196, 03/12/2026, a Amanda pelo suporte: *"algo que eu possa dar um check que o
processo foi conferido aqui pela rentabilidade"*).** A primeira coluna da planilha, "Conf.", é uma caixa por carro:
marcar grava `estoque.rent_conferido_em`, `rent_conferido_por` e o nome, carimbados pelo servidor (`rent_conferido`
no PATCH de `?recurso=estoque`), só financeiro ou gerente. A linha conferida fica verde com o primeiro nome de quem
conferiu, o alto diz "N de M conferidos" e o filtro separa "falta conferir". **Mudar um valor do carro desmarca sozinho (0197, o Derek no
mesmo dia)**: gatilho no banco, em `estoque` (valor de venda ou valor ao cliente) e em `estoque_custo` (linha nova,
apagada, ou com o valor que conta — realizado, senão previsto — ou o tipo mudado; só pagar pelo valor previsto não
desmarca). `estoque.rent_reconferir` guarda o que mudou e quem tinha conferido, e a caixa mostra "mudou" em laranja.

**A previsão de rentabilidade (0118)** — o Derek: *"valores prováveis de
venda nos carros que estão em estoque… vendendo todos, ou só alguns…
às vezes já vendemos um e queremos saber quanto vai dar, mas não tem
contrato ainda"*. Botão "Previsão" na Rentabilidade: cada carro do pátio
ganha `venda_prevista` e uma nota (no banco, porque quem monta e quem lê
são pessoas diferentes), a conta é a mesma `rentabilidadeDe` com o
provável no lugar da venda, e marcar/desmarcar (só na tela) responde "e
se vender só estes?". Mostra também o mês já vendido + a previsão. **Não
é venda**: o carro continua no pátio e nada muda na Rentabilidade do mês
nem no DRE.

**A previsão do mês pela operação (0157, 14/11/2026, o Derek: *"a previsão de
rentabilidade do mês considerando 3 métricas: ticket médio, carros em loja e
conversão previstos… para mostrar aos gestores"*).** No topo da Previsão
(`PrevisaoOperacao`): fechamentos do mês = clientes em loja × conversão, e a
rentabilidade prevista = fechamentos × ticket médio. **A base é a COMPRA** (o
Derek: *"temos vários carros que compramos e não vendemos ainda… a projeção a
partir da base da compra, vezes o ticket médio"*): cada fechamento rende o
ticket quando for vendido, esteja no pátio ou não; o "já vendido" aparece à
parte. Em branco, vale o ritmo do mês (a primeira versão usava a média de 3
meses e previa 23 carros com 28 já fechados); a média fica de referência. Para cada métrica, o realizado até hoje (atendimentos e fechados pelo
contador do banco, `?recurso=conversao`; ticket = líquida ÷ carros vendidos), o
ritmo (esticado até o fim do mês) e a média dos 3 meses anteriores, que vale
quando o gerente deixa em branco. O gerente grava as três em `meta_loja`
(`prev_clientes`, `prev_conversao`, `prev_ticket`, PATCH de `?recurso=meta-loja`)
e os gestores veem a mesma; ao lado, o realizado, o que falta e a meta da loja.
Abaixo continua a previsão do pátio (carro a carro).

**Carro importado não tem atendimento**, então negociador, meio de
alcance e prospector ficam em texto no `estoque` (como o lead de
indicação). Carro que entra pela fila copia os três do atendimento.

**A importação é colada, como a do CRM**, e faz cinco idas ao banco
em lote, não cinco por linha — sessenta linhas em requisições
individuais estourariam o tempo da função. `NÃO VENDIDO` e `ADAM
ASSUMIU` na coluna COMPRADOR não viram comprador: o primeiro entra no
pátio, o segundo é um caso que a casa ainda vai explicar. Placa já no
estoque é pulada e devolvida em `pulados`, nunca duplicada.

**A cautelar custa 160–180 e é cobrada a 390.** Isso apareceu ao
cruzar as duas abas: a diferença é margem, e é exatamente o
previsto-contra-realizado que o estoque foi feito para mostrar.


### 26. Financeiro: a pasta do banco vira área restrita

A pasta "Financeiro Joinville" (janeiro/2024) tem seis abas amarradas:
Lançamentos (o extrato categorizado, com saldo corrido), DRE (SUMIFS
por categoria + rentabilidade dos carros = lucro), Negociação (por
carro: pago cliente / quitação / pago lojista), Salarios, Vales e
Retiradas. A 0021 é isso em tabelas `fin_*`, e `TelaFinanceiro` são as
quatro abas: Lançamentos, DRE, Carros, Folha.

**Restrito na RLS, não na tela.** `perfil.financeiro` (como o
`administrativo` da 0012) e `e_financeiro()` guardam todas as tabelas
`fin_*` — ler, escrever e apagar. Para quem não tem o sinalizador, o
PostgREST devolve lista vazia e recusa escrita; a tela só esconde o
destino por cortesia. Gerente sempre entra.

**A 12ª função veio do `api/config.js`**, que virou `?recurso=config`
em `api/perfil.js` — é o único recurso de lá que responde sem token,
e só entrega o que é público (URL e chave anônima). Financeiro merecia
arquivo próprio; costurar isso no `veiculo.js` seria esconder a área
mais sensível do sistema no lugar menos óbvio.

**Competência ≠ data.** A luz de dezembro paga em janeiro é despesa de
dezembro: cada lançamento tem as duas. A lista de lançamentos filtra
por **data** (é assim que se confere contra o banco); o DRE soma por
**competência** (é assim que se lê o mês).

**O DRE é o da planilha:** por categoria, `crédito − débito` (despesa
sai negativa), só das categorias com `no_dre`; negociação, retirada e
transferência ficam fora, e os carros entram pela **rentabilidade
líquida dos vendidos no mês** — a mesma conta da tela de
rentabilidade, repetida em `api/financeiro.js` porque o servidor não
carrega o `index.html`. **Quem mudar uma precisa mudar a outra.**

**Colar o extrato não duplica.** A chave `data + descrição + valor`
por conta é única; colar o mês de novo só acrescenta o que faltava
(`resolution=ignore-duplicates`). "Saldo Anterior" vira o saldo
inicial da conta, não lançamento. Categoria desconhecida é criada como
despesa e a tela pede para conferir o grupo.

**A placa na descrição liga ao carro.** "Pagto cliente Uno_AYL0614" é
a convenção da planilha; `placaNa()` acha a placa, e `tipoNegNa()` a
parte do negócio (cliente, quitação, débitos, lojista, reembolso). É
isso que a aba Carros cruza com o estoque: combinado × pago, por
carro. Descrição fora da convenção só perde o vínculo automático.

**A folha grava o líquido.** `salário + comissão + bonificação − vales`
é calculado no servidor e gravado em `fin_folha`, para que a folha de
janeiro não mude se a regra mudar em março. A comissão é digitada —
a regra de comissão da casa não está em lugar nenhum ainda.

**Um lançamento pode ser repartido (0024).** O extrato traz UM PIX para
o despachante; na verdade aquilo é a documentação de dois carros —
custo de carro, fora do DRE — mais uma taxa da loja, que entra.
`fin_rateio` é essa repartição, e o mesmo mecanismo serve aos outros
três casos: salário e comissão da mesma pessoa numa transferência só,
e um pagamento que cobre duas partes de um negócio.

**O que sobra não some.** A soma das partes pode ser menor que o
lançamento; a diferença continua na categoria do cabeçalho. Sem essa
regra, um rateio incompleto tiraria dinheiro do DRE em silêncio — e
`partesDe()`, no servidor, é o único lugar que decide isso. **DRE,
DRE de vários meses e a aba Carros passam todos por ela**; quem somar
pelo cabeçalho de novo volta a perder o rateio.

**Categoria diz o que ela exige.** `grupo = 'negociacao'` pede carro e
parte do negócio; `pede_funcionario` pede a pessoa. Sem a pessoa,
salário e comissão não conciliam com a folha; sem a parte, o
lançamento não bate com o combinado do carro. A borda do campo fica
laranja enquanto falta.

**A conferência da negociação é o previsto contra o lançado.**
`?recurso=negociacao&estoque_id=` devolve o que aquele carro combinou —
cliente, quitação, débitos, lojista — e quanto já foi lançado em cada
parte. É o "está de acordo?" na própria linha do extrato.

**A competência é editável na linha.** Ela é o mês a que a despesa
pertence, não o do pagamento, e é ela que o DRE soma: corrigir isso não
pode exigir apagar e relançar.

**O título e o movimento do banco são a MESMA linha (0025).** O título
nasce `aberto`, com vencimento e sem conta; quando o extrato traz o
pagamento, a mesma linha vira `efetivado` e ganha a conta, a data real
e a chave do banco. Duas linhas — uma prevista e outra realizada —
obrigariam a decidir a cada soma qual das duas contar, e a resposta
erra metade das vezes.

**A lista de lançamentos e o saldo só olham `efetivado`.** Título em
aberto misturado ali viraria saldo que o banco não tem. O DRE também
soma só o efetivado — é o número que o Derek confere hoje — e devolve
`em_aberto` à parte, para não mudar o significado da linha sem ele
saber.

**O casamento automático é por valor e vencimento, nunca por nome.**
Nome de favorecido no extrato do Itaú raramente bate com o que se
digitou. A janela é de sete dias, porque boleto pago no dia seguinte é
regra e não exceção. **Dois títulos do mesmo valor na mesma semana não
casam nenhum** — chutar qual é seria pior que deixar para a pessoa.

**Uma linha do banco que soma vários títulos se divide (0111).** O banco
às vezes manda um movimento só com a soma de vários ("BOLETOS RECEBIDOS
30/10"), e o casamento por valor exato não baixa nenhum. "Dividir", na
linha: digitam-se os pedaços (descrição e valor — cada um vira um
lançamento com a categoria e o carro da linha, corrigíveis na lista), e/ou
escolhem-se títulos em aberto (em 05/11/2026 não havia nenhum: os pedaços
digitados são o caso comum). Os títulos escolhidos viram efetivados na conta e na
data dela (`extrato_id` aponta para a linha), o que sobrar vira uma linha
"resto" (origem `divisao`) com a categoria dela, e a linha do banco fica
`cancelado` com `dividido_em` — **não é apagada**: a chave do extrato
barra a reentrada, e a rede 2 da importação conta a linha dividida pelo
valor dela e ignora os pedaços (senão consumiriam outra linha de mesmo
dia e valor). "Desfazer" devolve tudo. É diferente de repartir: repartir
divide em CATEGORIAS (decisão 26), dividir casa com TÍTULOS.

**A Conciliação separa o que falta (07/11/2026, o Derek: *"o que já foi
vinculado desce em uma segunda lista… parecido com a do Camisetas Já"*):**
em cima as linhas pendentes — sem categoria, ou ligadas sozinhas e não
conferidas —, embaixo, recolhível, as conciliadas (já são títulos). O
saldo corrido é calculado na ordem do banco antes de separar.

**Conciliação bancária e Títulos financeiros (07/11/2026, o Derek: *"a
tela 'lançamentos' na verdade seria a 'conciliação bancária', e deveria
ter outra de 'títulos financeiros'… que tem como vincular a um item da
conciliação… o DRE é montado a partir dos títulos… quando reconhecer
automaticamente deve ficar evidenciado para conferir, e também deve dar
pra mudar pelos títulos"*).** O modelo de uma linha só (acima) não
mudou — mudou o que se vê:

- **Conciliação bancária** (`fin_lancamentos`, era Lançamentos): o
  extrato. Cada linha mostra a que título ou conta fixa se refere
  (`VinculoDaLinha`); o reconhecido sozinho fica em amarelo com "está
  certo", "trocar" e "desfazer". Lançar direto continua ali: a linha
  categorizada é o próprio título.
- **Títulos financeiros** (`fin_contas`, era A pagar / receber): abre
  nos títulos do MÊS (`TitulosDoMes`, `?recurso=titulo&todos=1`) — os
  previstos e os realizados da competência, que é exatamente o que o DRE
  soma —, cada um com o estado do vínculo (previsto, para conferir,
  vinculado ao extrato, lançado pela conciliação, pago à mão) e
  "vincular ao extrato" (`VincularLinha`, `?acao=linhas`: as linhas
  livres do mesmo lado a até 60 dias). A vista antiga dos em aberto
  continua na segunda aba.
- **A importação guarda o título que reconheceu.** Antes o título virava
  a linha do banco e perdia a descrição — "não é este" não tinha volta.
  Agora a linha entra como sempre, herda do título categoria, competência
  e conta fixa, o título fica `cancelado` com `extrato_id`, e `revisar`
  acende. E a conta fixa que varia é reconhecida por aproximação (até 25%
  do previsto, 10 dias do vencimento, e a categoria que a descrição
  costuma ter ou o nome da conta fixa na descrição; um candidato só) —
  sempre para conferir. `soltarTitulos` desfaz, tirando a conta fixa da
  linha antes de devolvê-la ao título (índice único da 0096).

**Compra e venda viram títulos, item a item (0119, 07/11/2026, o Derek:
*"todas as transações de compra e venda devem gerar títulos financeiros
de cada um dos itens financeiros adicionados nos contratos… identificados
um a um no extrato depois, na conciliação"*).** `sincronizarTitulosDoCarro`
(em `api/financeiro.js`, chamada pelo `api/veiculo.js` em toda mudança de
compra, custo ou venda — `titulosDoCarro`): a pagar o valor ao cliente
(`compra:cliente`) e cada linha de custo (`custo:<id>`: quitação, cada
débito, cautelar, outros), a receber a venda (`venda:lojista`). Tudo em
Negociação, fora do DRE — o efeito já está na rentabilidade do carro, e
somar de novo contaria duas vezes —, com o carro e a parte do negócio. O
título em aberto acompanha o contrato (valor, data; o item que sumiu é
cancelado); o pago não se toca. Antes de criar, procura no extrato a
linha do mesmo carro, parte e valor ainda sem item: achando uma, ela vira
o título, em amarelo. `item_contrato` tem índice único por carro enquanto
não cancelado, e passa para a linha do banco quando o título é ligado.
**Só a partir de 01/11/2026** (`CORTE_TITULOS`): o histórico já está
conciliado do jeito antigo; `forcar` gera para um carro mais velho. **O corte vale por
LADO** (08/11/2026): carro de outubro vendido em novembro gera só a venda
— a primeira versão tratava "já tem um título" como carro gerido e, na
segunda passada, gerou a compra e os custos de outubro e marcou 8
pagamentos de outubro; foi desfeito no mesmo dia. Carro **baixado** ou
**tirado do estoque** cancela os títulos em aberto. A ficha do carro
mostra os títulos dele (`TitulosDoCarro`), e os Títulos financeiros têm o
filtro "Carros (contrato)".

**A edição completa do título e a baixa parcial (07/11/2026, o Derek:
*"abrir pra editar o título com mais dados… opção de baixa parcial… bem
completo"*).** `EditarTitulo`: descrição, pessoa (cadastro ou nome solto),
categoria, conta, lado, valor, competência, vencimento ou data do
pagamento, carro e parte, pessoa da folha, observação; o que veio do
extrato não muda valor nem data. "Registrar pagamento" com valor menor é
a baixa parcial (`parteDoTitulo`): a parte vira lançamento efetivado e o
título fica aberto com o resto; o mesmo vale para ligar uma linha do
banco menor que o título ("parcial"). A parte leva o item com sufixo
(`item#…`), e a geração do carro desconta as partes do que falta. Os
cartões de total da tela de Títulos saíram ("desnecessário"). E o cabeçalho
virou uma linha (08/11/2026, *"diminua esse cabeçalho, tá muito
bagunçado"*): "Do mês | Em aberto", o filtro num seletor, a busca e
**"+ título"** — o título se lança AQUI (o que se sabe antes de pagar ou
receber; os do contrato e das contas fixas nascem sozinhos); a
Conciliação liga a linha do banco ao título, e só lança direto o que
apareceu no extrato sem previsão. Por isso o "+ lançamento" da Conciliação ficou só na
conta de dinheiro (a gaveta não tem extrato: o lançamento à mão é o
próprio extrato, 0070); na conta de banco ele virou "+ título → Títulos
financeiros".

**Ligar à mão a linha do banco ao título (07/11/2026, o Derek: *"como
eu faço pra ligar os títulos das previsões com os títulos do
extrato?"*).** O automático só casa valor exato; a conta fixa que varia
(prevista 1.100, paga 1.087) e o pagamento em outra data ficavam com o
título aberto ao lado do lançamento real — e a projeção do DRE contava
os dois. Em Lançamentos, "título" na linha abre os títulos em aberto do
mesmo lado, os de valor mais parecido primeiro; "é este" faz a LINHA DO
BANCO herdar do título categoria, competência, conta fixa, favorecido,
pessoa e carro (ela fica: tem a chave do extrato e o valor que saiu), e
o título vira `cancelado` com `extrato_id` apontando a linha.
"Desfazer" devolve o título aberto. A conta fixa sai do título antes de
ir para a linha — o índice único (conta fixa, competência) da 0096 não
aceita os dois vivos. Diferente de dividir: dividir é uma linha do
banco que soma vários; ligar é uma linha que é um título.

**Mudar a competência da linha de conta fixa (03/12/2026, a Amanda pelo suporte).** O aluguel pago em 09/11 é o de
outubro; trocar a competência da linha dava "registro repetido", porque outubro já tinha o título previsto da mesma
conta fixa, em aberto (índice da 0096). Agora o PATCH do lançamento faz a linha absorver esse previsto (cancelado, com
`extrato_id` nela, como no "é este"); se o que está no mês é outro pagamento de verdade, recusa dizendo qual.

**A linha não pula de lugar ao ser preenchida (27/11/2026, um vídeo do financeiro).** Escolher o carro numa linha
da Conciliação a mandava para baixo de outra, e o próximo clique caía na linha errada. As linhas de uma importação
nascem com o mesmo `criado_em`, e no empate de `data, criado_em` o Postgres devolve na ordem física — a linha
atualizada vai para o fim do grupo. A ordem agora desempata por `id` (na lista da Conciliação e no fechamento).

**A aba Carros é o saldo de cada parte, e a linha acha o título (27/11/2026, a Amanda pelo suporte).** Cada coluna soma o que foi no sentido da parte menos o que voltou: o cliente que devolve (a quitação maior que o negócio, compra negativa — o Sandero PGO4E75 em −130,16) e a venda desfeita com o dinheiro devolvido ao lojista (lance a devolução como "Pagto lojista") fecham. Carro baixado sai da aba. E na Conciliação, a linha do banco que ganha carro e parte (cliente, lojista, quitação, débitos) liga sozinha ao título do contrato em aberto do mesmo carro, parte e lado — se houver um só; menor que o título, é a baixa parcial (`ligarLinhaAoTitulo`, `parteDoTitulo`).

**`revisar` é o que o acerto automático deixa aceso.** Casei este
movimento com aquele título; confira. Sem esse sinalizador, conciliação
automática vira conciliação invisível — e é o tipo de coisa que só se
descobre quando o saldo não fecha três meses depois.

**O que ainda não existe:** conciliação automática contra o estoque (a
aba Carros mostra, não concilia) e o cartão de crédito por fatura.

### 27. Pré-vendas: o lead e o agendamento são a mesma linha

O funil da pré-venda tinha duas metades soltas. Os leads de indicação
(0011) eram só uma origem entre várias, e o agendamento não existia em
lugar nenhum — era WhatsApp e cabeça. Quando o cliente chegava, o
negociador redigitava nome, telefone e carro que a pré-venda já tinha
perguntado ao telefone.

**Uma tabela, não duas.** Um agendamento é um `lead` com
`agendado_para` preenchido. Duas tabelas obrigariam a um join em toda
tela e a decidir, a cada remarcação, se nasce agendamento novo ou se o
velho muda — e nenhuma das duas respostas ajuda quem está com o
telefone na orelha. As duas abas da tela são dois filtros da mesma
lista: `?fila=funil` (novo, em contato) e `?fila=agenda` (agendado,
confirmado).

**A tela inteira serve a um gesto: sair da ligação com o cliente
agendado.** A barra de captura fica sempre visível, com foco no nome, e
Enter grava e limpa para o próximo — quem atende telefone não procura
botão de "novo". "Salvar e agendar" abre o agendador já com o lead
criado.

**O agendador é de três toques**: dia (chips de Hoje, Amanhã e os
próximos cinco), hora (`HORARIOS`, os horários que a loja usa) e
negociador. Campo de data e hora livres ficam ao lado para o caso que
foge da régua — mas o caminho rápido não passa por eles.

**Remarcar guarda a data velha** em `remarcacoes` (jsonb), como as
`revisoes` da cautelar: quantas vezes o cliente remarcou é o que diz se
ele vem mesmo, e some no primeiro clique se só a última data ficar. E
remarcação **derruba a confirmação** — quem confirmou quarta não
confirmou sexta.

**A confirmação é um toque e o WhatsApp já abre escrito.** É o que a
pré-venda faz na véspera, sessenta vezes seguidas: `zap()` monta o
`wa.me` com 55 na frente de número sem DDI, senão o link abre conversa
vazia.

**"Chegou" cria o atendimento no servidor**, não na tela: nome,
telefone, carro, origem e prospector saem do lead, o status nasce
`cliente_na_loja` e a tela abre o atendimento já pronto.

**E agora isso vale em TODA parte onde se marca "compareceu"**
(06/10/2026, o Derek: *"quando o cliente vira compareceu ele vai
automaticamente para os atendimentos"*). No quadro e nas listas de
ação o botão trocava só o status — o lead saía da fila da pré-venda e
**não entrava em lista nenhuma do negociador**, que é o mesmo
vazamento do "não veio" descrito acima. Os três caminhos passam pelo
mesmo endpoint, que é idempotente: clicar duas vezes devolve o mesmo
atendimento.

**E o atendimento aberto à mão fecha o lead agendado** (21/10/2026).
De 09/10 a 21/10 ninguém marcou "chegou" — a conta da pré-venda
estava desativada —, e o negociador abria o atendimento direto com o
cliente na frente. O lead ficava "agendado" para sempre e a visita não
contava para a pré-venda. Agora `leadQueVeio()` liga, no POST e no
PATCH que traz telefone, o lead **com hora marcada** (agendado,
confirmado, não veio) do mesmo telefone — chave do funil, DDD + oito
últimos. Novo e em contato ficam de fora: sem visita combinada, o
"compareceu" seria crédito que a pré-venda não fez. Doze leads antigos
foram ligados assim no mesmo dia, todos com atendimento aberto no dia
da hora marcada.

**Dois atendimentos do mesmo cliente se JUNTAM, não se excluem (0099,
03/11/2026).** A pré-venda marcava "chegou" e o negociador, com o cliente
na frente, abria outro à mão: em 30 dias foram 24 pares, e em 10 o carro
e as fotos estavam só no do negociador. Excluir o dele levava o
trabalho; excluir o da pré-venda soltava o lead e a visita deixava de
contar. `unificar_atendimentos(fica, sai)` move tudo do que sai para o
que fica — o lead (é o `lead.atendimento_id` que conta a visita), o
carro, o check list, documentos, conversa, agenda; o que é um só por
atendimento passa só se o que fica não tem — e herda origem e PROSPEC
do lado do lead. O padrão é ficar o que tem o carro, porque é o que
está aberto no celular do negociador. Só o gerente junta atendimentos
de donos diferentes. Atendimentos mostra a tarja dos repetidos dos
últimos 14 dias (mesmo dia e mesmo telefone; sem telefone, o nome), e o
"Novo atendimento" procura o cliente no dia antes de abrir e oferece
"Abrir esse".

**Cada linha da lista tem um "⋯"** com "Juntar com outro atendimento"
(qualquer um do mesmo dia — a tarja só acha o par pelo telefone ou pelo
nome) e, para o gerente, "Excluir". Excluir leva o que pendura no
atendimento e deixa o carro e as fotos soltos; quando ele veio da
pré-venda, pergunta se o cliente veio — "não veio" devolve o lead para
"não veio", senão a visita continua contando sem atendimento.

**O agendador pede o carro** (03/11/2026, o Derek: *"os agendamentos
estão ficando sem carros"*). É um campo só, no mesmo `Agendador` de
todas as telas; não trava, e a leitura da conversa (decisão 65) ainda
preenche o que ficar vazio.

**A tela NÃO pula para o atendimento criado.** Quem marca está
trabalhando uma fila, e ser jogado para outra tela a cada nome faz
perder o lugar — a confirmação é uma linha verde dizendo que ele está
em Atendimentos. É o ponto
inteiro desta aba — ninguém redigita com o cliente parado na frente da
mesa. A ação é **idempotente**: lead que já tem `atendimento_id`
devolve o mesmo id em vez de criar um segundo.

**Dia que passou fica em laranja** com "passou e ninguém marcou". O
agendamento que ninguém resolveu é o vazamento silencioso do funil — se
ele apenas sumisse da lista, ninguém saberia que existiu.

**E "não veio" era um vazamento de verdade, desses que só aparecem no
uso.** A fila da agenda mostra `agendado` e `confirmado`; o funil
mostrava `novo` e `em_contato`. Ao marcar "não veio", o lead saía dos
dois e **não entrava em lista nenhuma** — sumia do sistema com o
cliente ainda por atender. O Derek viu em 15/09/2026. `nao_compareceu`
passou a entrar no funil: quem não veio é justamente quem precisa de
ligação.

**Retorno sem data não é retorno.** "Ligar depois" gravava `hoje` sem
perguntar — o lead voltava para a fila do próprio dia e não lembrava
ninguém de nada. `QuandoVoltar` pergunta, e **chips vêm antes do
calendário**: quem está com o telefone na orelha diz "me liga terça",
não abre seletor de data. Mesma régua do agendador de três toques.

**A anotação entra com a data na frente.** Sem isso, três retornos
viram um parágrafo sem dono e ninguém sabe o que foi dito quando.

**No dia marcado, lead e indicação aparecem no "Meu dia"** — sem hora,
junto do plano, porque são "hoje" e não "às 14h". **Nada é copiado para
a `agenda`** (decisão 41): entram na leitura, como o atendimento, e
assim remarcar a data ou mudar o status não deixa uma cópia velha para
trás.

**Perdido é fila, não lixeira — e a régua é do Derek:** *"enquanto a
pessoa tem um carro para vender, mesmo que ela não queira, é lead"*.
Quem não quer hoje quer em seis meses; quem some do sistema não é
reencontrado. Então perdido não é desinteresse, é estar **fora do
negócio**: já vendeu para outro, não tem carro, procurava comprar, ou
queria empréstimo — as quatro respostas de `PorQuePerdeu`.

**O motivo é perguntado, e é isso que salva a fila.** Sem ele "perdido"
vira o botão que se aperta para tirar da tela, e a lista fica limpa
mentindo. Com o motivo escrito, dá para responder quantos a loja perdeu
**para a concorrência** — a única das quatro que cobra algo da equipe.
E da aba Perdidos o lead volta para a fila: cliente que vendeu fora
hoje troca de carro daqui a dois anos.

**Mora em `api/atendimento.js` sob `?recurso=lead`**, pelo teto de 12
funções — mas a costura não é arbitrária: o lead existe para virar
atendimento, que é o assunto do arquivo.


### 28. O que faz um BPO preferir o Conta Azul, e o que dá para ter aqui

A pergunta do Derek em 04/09/2026: um BPO exigente quer integrar o
Conta Azul; dá para resolver com o nosso? A 0026 fecha quatro buracos
que eram os motivos reais.

**O extrato do Itaú já traz o CNPJ, e ninguém estava usando.** "PIX
ENVIADO BARBOSA CONSULTORIA LTDA 62.762.461/0001-59" carrega o
documento de graça. `docNa()` o extrai e a importação cria ou liga o
`fin_favorecido` sozinha — o cadastro de fornecedores se monta pelo
uso, sem ninguém digitar. **O documento é a chave, não o nome:** o
nome vem escrito de um jeito no extrato e de outro no contrato; o CNPJ
não muda. Corrigir o nome uma vez conserta todos os lançamentos
daquele fornecedor.

**Parcelamento e conta fixa são o mesmo gesto.** "Repetir" gera N
títulos amarrados por `grupo_id`; com "dividir o valor" é a compra em
12×, sem dividir é o aluguel do ano. **Gera tudo de uma vez de
propósito** — não há tarefa agendada neste sistema, e uma regra
invisível que alguém precisa lembrar de rodar é pior que a fila cheia.

**O fluxo projetado é a pergunta de segunda-feira.** Saldo de hoje
mais o que vence, semana a semana, e a data em que fica negativo. A
lista de títulos sozinha não responde "dá para pagar a folha dia 5". O
vencido entra na primeira coluna, porque a conta continua devendo.

**BPO responde por número, e número sem histórico não se defende.**
`fin_log` é um gatilho `after update` que anota só o que muda um valor
ou um mês — valor, competência, categoria, situação, conta, data,
vencimento. Anotar mudança de descrição encheria a tabela e esconderia
o que importa. A política é **só de leitura**: quem escreve é o
gatilho, que roda como dono.

**O que o Conta Azul faz e nós não fazemos — e não vamos fazer sem
decisão sua:** emitir nota fiscal (precisa de certificado digital e
integração com a prefeitura), emitir boleto (precisa de convênio com o
banco) e puxar o extrato sozinho por API bancária (o Itaú exige
contrato de Open Banking; aqui o OFX é baixado à mão). O resto — a
conciliação, o DRE, o fluxo, a folha, o rateio — está aqui, e amarrado
ao carro, que nenhum ERP genérico faz.


### 29. Duplicidade na importação: duas redes, e a conferência antes

A integração direta com o Itaú não vai acontecer — o portal do banco
não expõe extrato de conta corrente para autoatendimento, e o Open
Finance exige ser instituição autorizada. Fica o OFX baixado à mão, e
então **não duplicar é a única coisa que precisa estar certa.**

**Rede 1 — a chave do banco.** Índice único em
`(conta_id, chave_extrato)`. No OFX a chave é o FITID mais data e
valor; na planilha é data + descrição + valor. Isso barra o mesmo
arquivo importado duas vezes.

**Rede 2 — data e valor, por contagem.** A rede 1 não barra o mesmo
movimento vindo por caminhos diferentes: a planilha de agosto e o OFX
de agosto montam chaves de formatos distintos para o mesmo PIX. Nem
barra o banco reemitindo FITID diferente para o mesmo período. Então a
importação conta quantos movimentos com aquela data e aquele valor já
existem na conta e **só deixa entrar o excedente**.

**É contagem, não presença** — e essa distinção é a razão de a rede 2
existir desse jeito. Dois PIX de R$ 100 no mesmo dia são dois
movimentos de verdade; barrar o segundo apagaria dinheiro do saldo. Se
o banco já tem um e o arquivo traz dois, entra um.

**Conferir antes de gravar.** `?recurso=importar&acao=conferir` roda
tudo e não escreve nada: diz quantos entrariam, quantos já existem e
quantos casam com título em aberto. A tela obriga a passar por ele —
descobrir depois que entrou repetido se conserta apagando linha a
linha, e é assim que se perde a confiança no saldo.

**O PATCH do casamento não derruba a importação.** Ao baixar um título,
a chave do extrato pode já pertencer a outro lançamento da conta. O
`try` refaz o PATCH sem a chave: baixar o título continua valendo, e o
que se perde é só a amarração com o identificador do banco.


### 30. O check list de documentações: a folha do envelope

O Derek fotografou a folha que fica no envelope de cada carro fechado:
36 itens, e cada um recebe **três vistos** — administrativo, gerência e
financeiro. Vive na aba Administrativo, ao lado da conferência do
negócio, e a 0027 é ela em tabela.

**Uma linha por item, não um blob.** São 36 itens × 3 vistos; num jsonb,
"quem marcou dívida ativa e quando" viraria arqueologia, e "quais
carros estão parados esperando o dossiê" seria impossível de consultar.
Linha por item dá o histórico de graça.

**O visto é boolean NULO, não falso.** No papel são duas caixinhas, Sim
e Não. "Ainda não conferi" e "conferi, e é Não" são coisas diferentes —
tratar as duas como `false` esconderia exatamente o que falta fazer.
Clicar de novo no mesmo botão volta para não respondido.

**A lista de itens mora no código, não no banco.** Ela muda quando a
casa muda o processo, e migração para acrescentar uma linha de
conferência seria atrito à toa. `ITENS_DOC` em `api/checklist.js` é a
fonte, e a tela a recebe do servidor — assim as duas não divergem.

**Desde 28/10/2026 ela mora no banco e o gerente a edita** (0091,
`doc_exigido`; o Derek: *"lista de documentos exigidos editável"*). O
raciocínio de cima virou o contrário: justamente porque muda com o
processo, quem muda é o gerente, sem deploy. "Editar a lista de
documentos", no próprio check list, renomeia, cria, troca de grupo,
decide se pede anexo e quem dá visto, reordena e **desativa — não
apaga**: o código é a chave do visto (`checklist_doc.item`) e do anexo
(`doc:<código>`), então o rótulo muda à vontade e o código fica. Item
novo ganha o código no servidor, a partir do nome. `ITENS_DOC` continua
no código como ponto de partida (foi a semente da 0091) e como rede: se
a leitura falhar, vale ela. A mudança vale para todos os negócios,
inclusive os abertos; o que é de um carro só continua no "+ item deste
carro".

**Quem carimba é o servidor.** O visto grava quem e quando a partir do
token, e `adm`/`gerencia` só de quem é administrativo ou gerente. A
tela desabilitar o botão é conveniência; a recusa é no servidor.

**O papel é anexado antes, e conferido na tela.** Cada item que é um
documento tem os seus arquivos, guardados na tabela `anexo` que já
existe com o rótulo `doc:<código>` — bucket novo significaria política
nova de Storage e mais um lugar para o arquivo se perder. O visor abre
o PDF ou a imagem **dentro da página**, com setas para percorrer todos
os anexos do item: a conferência acontece no celular, e obrigar a
baixar cada PDF seria voltar para o papel. O link "abrir" fica ao lado
porque o Safari do iPhone às vezes se recusa a desenhar PDF embutido,
e a tela precisa dizer o que fazer em vez de mostrar um retângulo
branco.

**Confere-se dentro do visor (28/10/2026, o Derek: *"o gerente possa
abrir o documento e ao abrir ele já possa dar o ok… e passar para o
próximo"*).** Abrir qualquer papel do check list abre o visor com a FILA
de todos os papéis, na ordem da lista; em cima, o nome do item e o
Sim/Não da coluna de quem olha (gerência para o gerente, adm para o
administrativo, financeiro para o financeiro). Marcar pula para o
próximo papel cujo item ainda não tem esse visto — os outros papéis do
mesmo item ficam para trás, porque o visto é do item. "Conferir
documentos" começa do primeiro pendente. **A fila do visor tem TODOS os papéis do check list** (05/11/2026,
o Derek: *"abre um item do total de todos os documentos, e não aquele
que cliquei"*). Para o revisor ela só tinha os itens de três vistos, e
clicar num papel de item só do adm caía no primeiro da lista. Agora os
dois entram; o de fora do escopo dele abre sem o Sim/Não. **E o clique não tem atraso nem mexe a
tela** (o Derek: *"dá um lagzinho"*): o visto acende na hora, já com o
nome e o dia de quem marcou, e o servidor só é relido se a gravação
falhar — antes, cada clique relia o check list inteiro, e em "Só o que
falta" o item completo sumia e a lista subia debaixo do dedo. O item
tocado fica à vista até a próxima abertura.

**Gerência e financeiro viraram REVISOR 1 e REVISOR 2** (o Derek, no
mesmo dia). As colunas no banco continuam `gerencia` e `financeiro` — os
vistos dados não mudam de lugar —, mas o que elas querem dizer é "duas
pessoas diferentes conferiram", a mesma régua das duas aprovações. Só
gerente (ou quem é do financeiro) revisa, e **quem deu um não dá o
outro** no mesmo item: a tela trava a coluna e o servidor recusa com
409. O revisor cai sozinho na coluna livre (`colunaMinha`): a 1 se
ninguém revisou, a 2 se a 1 é de outra pessoa.

**A aprovação do negócio também é de REVISOR (0095)** (o Derek: *"pode
ser o gerente, o financeiro, ou eu mesmo… tendo dois está ótimo"*): a
RLS da `aprovacao_negocio` passou de `e_gerente()` para `e_financeiro()`
(que inclui o gerente), o destino Aprovações aparece para os dois, e a
tela diz "revisores" onde dizia "gerentes". A regra que importa não
mudou: cada um grava só a própria decisão, e são duas pessoas.

**A CNH do contratante e a do proprietário (03/11/2026, a Schell).** O
bloco de documentos do atendimento anexa as duas, com "o proprietário é
o próprio cliente" para anexar uma só — `ANEXO_DE_ITEM` aceita lista, e
a "CNH (contratante e proprietário)" vale pelos dois itens. O dossiê do
Detran também se anexa ali e no fechamento. E a via assinada do ZapSign
vai sozinha para os anexos quando alguém abre o atendimento assinado (a
mesma chamada idempotente do botão).

**O documento assinado pelo link vale com a assinatura (17/11/2026, o Derek: *"o pré-contrato que vai
anexado é o sem assinatura"*).** Assinado pelo assinador próprio (decisão 42), o `documento` continua sendo a
folha em branco e a assinatura mora em `assinatura`. O check list lê o estado das assinaturas
(`?recurso=assinar-estado`), põe a via assinada primeiro ("✓ Pré-contrato assinado"), e o visor a abre
montada pelo servidor (`?recurso=assinado`, a folha mais o bloco da assinatura). **E o atendimento também mostra** (26/11/2026, o Derek:
*"imprimir os termos e pré-contratos assinados dentro de um atendimento"*): `DocumentosAssinados todos`, embaixo dos
documentos gerados no Fechamento, para quem conduz — relido ao voltar à aba, impresso por `abrirDocumento`.

**O protocolo de retirada sai do check list (0163, 20/11/2026, a Bruna pelo botão de suporte, aprovado pelo
Derek).** No item "Protocolo de Retirada", "gerar o protocolo" (`ProtocoloRetirada`) monta a folha "Retirada de
veículo" da casa (`protocoloRetirada`, transcrita dos protocolos que o adm anexava): carro e placa da ficha, quem
retirou, CPF, data e hora, e Cópia documento / Manual / Chave reserva / DUT reconhecido / Procuração (sem resposta,
as caixas saem vazias para a caneta). "Imprimir" é para a caneta; "Assinar no celular" gera o link do assinador
próprio (decisão 42). Os dois entram no registro do carro (`protocolo_retirada`, `DOC_DE_ITEM`), e a via assinada
aparece primeiro no item. A cópia do documento de quem retirou continua sendo anexo.

**Os revisores são lembrados das aprovações de dez em dez minutos**
(`AvisoAprovacoes`, `?recurso=esteira&resumo=1`): só o que espera a
aprovação DELE, sem dado bancário.

**"Visto e sem anexo" é um aviso no topo.** O administrativo anexa
antes; a conferência olha o que está lá. Sem esse aviso, "sim" vira
palavra sem lastro. Os itens que são pergunta de sim/não — *Trocar de
placa?*, *Tem financiamento?* — não pedem anexo, e cobrar deles seria
ruído; o quinto campo de `ITENS_DOC` faz essa separação.

**Quem aprovou aparece escrito, não em tooltip.** Nome e dia embaixo
do par Sim/Não. Aprovação anônima não responde a pergunta que importa
quando algo dá errado.

**Consulta de órgão é link, não raspagem** — mesmo raciocínio dos
canais de preço na avaliação. Detran-PR, PGFN e PRF abrem em aba nova
direto da linha do item, e um item pode ter mais de uma consulta.
**Dossiê do Detran e extrato de dívida ativa são coisas diferentes** —
o dossiê é o histórico do veículo, a dívida ativa é o que está inscrito
para cobrança — e juntá-los num link só foi erro meu, corrigido em
05/09/2026. **O ConsultCenter pede login, e o sistema não
guarda essa credencial**: o link abre o portal e a pessoa entra com a
senha dela. Guardar senha de terceiro aqui transformaria um vazamento
nosso num vazamento lá.


### 31. Táticas de negociação: o motor é nosso, o conteúdo também

O Derek trouxe o *Compêndio 100 Táticas de Negociação* da Profa. Maria
Regina Xausa. **Todas as páginas dizem "Reprodução Proibida. Direitos
Reservados"**, com o e-mail da autora no rodapé. Transcrever as quatro
colunas dela para dentro do sistema seria reproduzir a obra, então
não foi feito.

**O que está no código é escrito com as palavras da casa**, sobre as
manobras que aparecem quando uma pessoa vende o próprio carro — doze,
não cem: `Jogo de planilhas` e `Leilão` são táticas de compra
corporativa e não acontecem nessa mesa. Os NOMES das táticas
(ancoragem, autoridade limitada, ultimato, silêncio) são termos
correntes da literatura; o que seria cópia é a redação dela.

**Se a casa quiser o compêndio dentro do sistema, o caminho é pedir
autorização por escrito à autora** — e aí trocar o conteúdo de
`TATICAS`, e nada mais. O motor não muda.

**Duas camadas de leitura, e a de baixo é a que sempre funciona.** A
busca por expressão acende sozinha, de graça, e não erra por não
tentar entender. A leitura por IA é um **botão**, não automática: custa
por chamada, e é o negociador que sabe quando a conversa virou.

**A camada de IA existe porque a de expressão tem um limite honesto:**
"não tenho outra proposta" acende o mesmo sinal que "tenho outra
proposta" numa busca de termo. Negação, ironia e contexto pedem
modelo.

**A chave `ANTHROPIC_API_KEY` só existe no ambiente** e, sem ela, o
endpoint diz isso em vez de falhar calado — descobrir que a variável
não subiu no meio de uma negociação seria pior que o botão não existir.
**Só o texto da conversa é enviado**: nome, telefone e CPF não vão
junto. A transcrição já é dado sensível; mandar o cadastro junto
ampliaria o vazamento sem melhorar a leitura.

**O modelo é o mais barato da família, e isso é decisão.** Ler meia
página de transcrição e dizer qual manobra é não pede o modelo grande;
Haiku custa uma fração e acerta essa tarefa. `IA_MODELO` e `IA_JANELA`
são variáveis de ambiente justamente para o Derek subir ou descer o
gasto **sem deploy**. A janela de 2.500 caracteres é o fim da conversa
— uns cinco minutos de fala — porque é o trecho que importa e cada
caractere a mais é dinheiro.

**O consumo volta na resposta e aparece na tela.** Quem paga por
chamada precisa ver o que o clique custou, não descobrir na fatura.

**As táticas só aparecem na Negociação.** Na Pesquisa o cliente ainda
está contando a história do carro, e sugerir manobra ali é ruído.

### 32. Fechamento: a planilha de orçamento e provisão, previsto × realizado

O Derek mandou em 04/09/2026 o `Controle_Financeiro_Completo`. São
sete abas, e a que manda é a aritmética entre três delas: **ORÇAMENTO
E PROVISÃO** (o previsto), **FLUXO DE CAIXA** (o realizado) e **SALDO
FINAL**, que fechava as duas numa coluna DIFERENÇA. É um DRE gerencial
de franquia:

```
receita operacional bruta
− despesas VARIÁVEIS      andam com a venda
= MARGEM DE CONTRIBUIÇÃO
− despesas FIXAS          existem mesmo sem vender
= resultado
```

**Variável contra fixa não é enfeite contábil.** É o que responde
quanto sobra por carro e quanto a loja custa parada — duas perguntas
que o DRE por categoria (decisão 26) não responde, porque lá tudo é
uma lista só. Por isso a categoria ganhou `tipo_custo` (0028): o
`no_dre` dizia se entra, não **onde** entra. A migração classifica as
sete que a planilha trata como variáveis (cartório, cautelar,
comissão, consultas, correio, despachante, motoboy); o resto cai em
fixa, que é o padrão, e o gerente corrige na própria tela.

**Faturamento aqui é a margem dos carros, não o preço deles.** Na
planilha, 69 carros deram ticket médio de R$ 4.676 — é o que a loja
ganha por carro, não o que o carro custa. Quem trocar isso pelo valor
de venda infla a receita vinte vezes e faz toda despesa parecer
irrelevante. E é a margem **bruta**, não a líquida: cautelar e
comissão externa aparecem logo abaixo como despesa variável, e a
líquida já as desconta — entrariam duas vezes.

**O previsto é digitado; o realizado nunca.** `fin_orcamento` guarda
uma linha por categoria por competência, mais as duas premissas que
não são categoria (`veiculos` e `ticket`, em `linha`) — sem elas o
faturamento previsto não tem de onde sair. O realizado passa pelo
mesmo `partesDe()` do DRE, então rateio conta igual nos dois lugares.
**Quem mudar um precisa mudar o outro.**

**Sem `on_conflict`:** os dois índices de unicidade são parciais (um
para categoria, outro para linha) e o Postgres não infere índice
parcial no ON CONFLICT — o mesmo tropeço do `fin_favorecido_doc`. O
`PUT` procura e decide, como o `api/veiculo.js`.

**Copiar o mês anterior existe porque orçar do zero é o que faz o
orçamento morrer no terceiro mês.** Ele apaga a competência de destino
antes de copiar, para que repetir o botão convirja em vez de duplicar.

**A diferença é pintada pelo lado certo.** Em receita, mais é bom; em
custo, menos é bom. Uma cor só faria economia de despesa parecer
prejuízo — e é justamente a economia que o fechamento existe para
mostrar.

**A célula de previsto é componente de topo, não declarado dentro do
`FinFechamento`.** Componente criado dentro de outro vira tipo novo a
cada render: o React remonta o campo e o foco se perde a cada tecla —
o mesmo que já derrubou o formulário do cliente (decisão 7).

**E desde 24/10/2026 há a tela Ano** (Financeiro → fim do mês). O
Derek mandou a mesma planilha com o FLUXO DE CAIXA 2025 e 2026
preenchidos à mão e escolheu a vista anual: os doze meses lado a lado,
na ordem do fechamento, e embaixo as retiradas dos sócios (grupo
`retirada`, fora do lucro), o acumulado e os KPIs por carro.
**Cada coluna é o realizado do Fechamento daquele mês** —
`realizadoDoMes()`, em `api/financeiro.js`, é a conta única dos dois;
quem mexer no realizado mexe ali. Mês futuro não é consultado.
Percentual e valor por carro, na coluna Soma, são do ano inteiro (a
soma de razões não é a razão das somas). **O previsto anual e a
importação do histórico à mão ficaram de fora** — a tela mostra só o
que o extrato sabe.

### 33. A conta do negócio virou composta

Três coisas que o número solto escondia, e que apareceram no uso em
08/09/2026.

**"Débitos" era um número.** Na mesa se diz "R$ 1.200 de débitos"; no
envelope, três meses depois, ninguém sabe se era IPVA, licenciamento
ou multa — e é essa lista que o cliente contesta. `debitos_itens`
(0029) guarda o detalhe, e **o detalhe manda**: havendo item,
`valor_debitos` é a soma dele, na tela, no contrato e no check list
impresso. A primeira linha de detalhe **herda o total que já estava
digitado** — detalhar diz do que o número é feito, não zera o que foi
combinado.

**Nem todo negócio desconta as mesmas linhas.** `modo_conta` tem dois
valores: `com_comissao` (saem cautelar, débitos, quitação e a comissão)
e `limpo` (a comissão não sai — o valor combinado já é o que o cliente
leva). Descontar comissão num negócio limpo tira dinheiro do cliente
no papel que ele assina, e o erro só aparece na hora do PIX. No modo
limpo o campo continua na tela, riscado, e o valor continua guardado:
trocar de modo e voltar não pode apagar número digitado. E a linha
**não imprime** — desconto no papel é dinheiro a menos.

**"Entre outros".** Despachante, guincho, segunda via de chave:
`descontos_extras` é a lista do que não tem linha fixa.

**A soma vive em `descontosDe()`, e só ali.** Foi o primeiro defeito
do dia: o campo mostrava a soma dos itens enquanto o líquido usava o
total antigo. Duas contas na mesma tela é pior que uma só errada.

**Na entrada do estoque, cada débito detalhado vira uma linha de
custo.** É o mesmo "previsto contra realizado, linha a linha" da
decisão 23 — uma linha só de "Débitos do veículo" esconderia o
desconto que se consegue numa multa e não na outra. A comissão nunca
entra como custo, pela decisão 23.

### 67. A esteira do negócio fechado: revisar, aprovar, pagar (0089)

O Derek, em 28/10/2026, olhando o Administrativo: *"negócios fechados
(revisar) — adm coloca todos os itens; aprovações — gerentes analisam
os documentos revisados pelo adm, pelo menos dois revisores; pagamentos
a realizar — os que já foram revisados e aprovados e precisam ser pagos,
mas mostra também os fechados em revisão, para programar fluxo de
caixa"*. E, no mesmo dia: DUT dos lojistas separado no menu, e Números
do WhatsApp em Gestão.

**Quatro destinos, uma tela** (`TelaADM`, `MODO_ADM`): a fila muda, o
detalhe do negócio é o mesmo — duas cópias dele divergiriam no primeiro
acréscimo. Em cima do detalhe, o bloco da etapa diz o que ela pede.

**A etapa é calculada, não gravada** (`etapaDe`, `?recurso=esteira` no
`api/checklist.js`): `checklist.revisado_em`, as linhas de
`aprovacao_negocio` e `checklist.pago_em`. Coluna "etapa" seria uma
segunda verdade que alguém esquece de mudar.

- **Revisar**: o adm conclui só com TODOS os itens do check list de
  documentações respondidos — "Não" é resposta (decisão 1). Os de pessoa
  jurídica só contam se algum deles foi respondido: cliente pessoa
  física não tem contrato social, e exigir resposta ali treinaria a
  marcar qualquer coisa.
- **Aprovar**: um gerente por linha, carimbado pelo token (a RLS só
  deixa cada um escrever a própria decisão). **Duas aprovações**
  (`APROVACOES_MINIMAS`). Devolver pede o motivo e devolve à fila do adm.
  **A aprovação vale para a revisão que ela viu**: as que são mais
  velhas que o `revisado_em` deixam de contar quando o adm revisa de
  novo.
- **Pagar**: o total a sair é o líquido ao cliente mais a quitação e os
  débitos, com os dados do favorecido à vista. "Marcar como pago" é do
  financeiro ou do gerente, e só depois das duas aprovações. A
  previsão de caixa liga os que ainda estão em revisão e com os
  gerentes, com a soma de cada etapa.

**O visto do check list de documentações nunca tinha gravado.** A rota
conferia o `atendimento_id` da query antes de chegar ao trecho dos
vistos, e a tela o manda no corpo do PUT — todo visto voltava 400. E o
trecho chamava `lerCorpo`, que não existia no arquivo. Em 28/10/2026 a
`checklist_doc` tinha zero linhas desde a 0027. As duas coisas foram
consertadas junto, porque a revisão depende dela.

- **Arquivar só com TODOS os documentos anexados** (05/11/2026): todo
  item que pede papel, de qualquer grupo, tem o papel — anexo do item,
  da negociação que cai nele ou documento emitido pelo sistema (as
  tabelas `ANEXO_DE_ITEM`/`DOC_DE_ITEM`, repetidas em
  `api/checklist.js`) —, salvo o marcado "Não" (não existe para este
  carro). PJ só conta em negócio PJ. O grupo Arquivamento continua
  respondido inteiro.
- **Arquivar** (0094, o Derek no mesmo dia: *"depois de pagamento a
  realizar, o card vai para a aba de arquivamento, ali o adm termina de
  adicionar todos os comprovantes e arquiva"*): pago e não arquivado é
  "arquivar"; a aba se divide em em arquivamento e arquivados. A trava é
  o grupo Arquivamento do check list (que o gerente edita): todo item
  respondido, e o que foi marcado Sim e pede papel com o arquivo
  anexado — "arquivado" sem o comprovante na pasta é o que esta etapa
  existe para impedir.

**Com o carro no estoque, o que sai é o do estoque** (12/11/2026, a Schell:
corrigia o custo no estoque e Pagamentos a realizar seguia com a quitação e os
débitos do check list). A esteira lê `valor_compra` e as linhas de custo
(realizado, ou o previsto ainda não pago) e manda `desembolso`; sem carro no
estoque, vale o check list.

**Os adiantamentos ao cliente (0184, 27/11/2026, a Amanda pelo suporte: *"ter a opção de pagar parcial para o
cliente, às vezes realizamos adiantamento"*, aprovado pelo Derek).** `checklist.pagamentos` é uma lista
({valor, data, obs, por_nome}), lançada em Pagamentos a realizar (`?recurso=esteira&acao=adiantamento`, só financeiro
ou gerente, em qualquer etapa e só antes do "Marcar como pago", que continua sendo o fim). A tela mostra "já saiu ·
falta", o cartão da fila também, e a soma do caixa (e a previsão) conta só o que falta. Não é uma etapa nova: o
negócio continua onde estava.

**O que ficou de fora:** o lançamento no financeiro, que continua vindo do extrato.

### 68. A transferência dos carros vendidos aos lojistas (0092)

O Derek, em 28/10/2026: *"um controle pra se certificar que todos os
carros, dentro do prazo de 3 meses que nós damos para os lojistas,
sejam transferidos… em vermelho quais já passaram de 3 meses"*, com
lembretes automáticos pelo telefone do adm a 2 meses, 1 mês, 2 semanas,
1 semana e no vencimento; boas-vindas na compra com o link do DUT; e o
CRLV, *"algo que eles sempre pedem"*.

**A tela é Administrativo → Transferências** (`TelaTransferencias`): o
carro vendido (não comissão de indicação) que não tem
`estoque.transferido_em`, com o prazo, quantos dias faltam ou passaram,
o DUT da placa se houver, o último aviso, e "Transferido" com a data.

**O prazo conta da VENDA** (`regras/lojista.js`, `prazoDe`, a mesma
conta do `+ interval '3 months'` do Postgres — 30/11 vira 28/02, não
02/03). Em 28/10/2026 só **26 de 506** vendidos tinham o dia da venda: o
resto veio da planilha. Esses ficam fora da lista por padrão (com a
data da compra como estimativa, encheriam o vermelho de carro que já
foi transferido) e **a automação nunca fala deles** — mensagem com
prazo inventado é pior que nenhuma.

**Três interruptores, do gerente, que nascem desligados** (`config_loja`):
lembretes de prazo, boas-vindas na venda e CRLV junto.
- **Lembretes**: o cron (`ia/lojistas.js`) manda um por volta;
  `lojista_aviso_proximo` decide — ligado, segunda a sábado 9h–18h,
  até 30 por dia, 90 s entre um e outro — e escolhe **só o estágio mais
  recente** que chegou: ligar com um carro de 80 dias manda "faltam 2
  semanas", não quatro mensagens atrasadas. Cada estágio sai uma vez por
  carro (`aviso_lojista`, único), inclusive quando falha.
- **Boas-vindas e CRLV** saem do "Confirmar a venda"
  (`boasVindasLojista`, depois do Shinkai) e nunca derrubam a venda. O
  CRLV é o anexo do item CRLV do check list de documentações, lido com
  o token de quem vendeu e assinado em `api/foto.js`
  (`crlvParaLojista`, decisão 9). **Em 28/10/2026 nenhum carro tinha o
  CRLV anexado** — o automático só vai funcionar quando o adm anexar na
  revisão; a tela tem "mandar CRLV" para quando chegar depois.

Tudo sai pelo número de operação com "adm" no nome (`mandarPeloAdm`) e
entra na conversa do WhatsApp do adm, onde a resposta do lojista cai.
Só lojista com WhatsApp com DDD no cadastro: em 28/10/2026, 19 dos 37
vendidos dos últimos 120 dias.

**O botão "WhatsApp" da linha manda pelo número do adm, não pelo
WhatsApp do computador** (o Derek, no mesmo dia). Ele abre uma janela
com a mensagem pronta e editável — "Opa Fulano, segue o link pra
preencher os dados da transferência do CARRO placa X: … O prazo é/era
dia dd/mm" — e "Enviar" sai pela ponte (`?acao=mensagem`, o telefone
vem do cadastro, não da tela). **O link leva o carro junto**:
`dut.html?placa=…&veiculo=…` preenche os dois campos, e só eles — nome
e telefone do lojista não viajam na URL. "Abrir no WhatsApp deste
computador" continua ali, para quando a ponte estiver fora.

**A etapa de cada carro é calculada sozinha (0113, 05/11/2026, o Derek:
*"reconhecem automaticamente quando entra solicitação de DUT e é feito
cartório e comunicado de venda?"*).** Antes a coluna só mostrava o DUT
mais recente da placa — inclusive de uma venda anterior do mesmo carro.
Agora vale só o pedido feito depois desta venda (uma semana de folga),
cancelado não conta, e a etapa sai dele e do comunicado: "lojista não
pediu o DUT" → DUT a preencher / falta algo / no cartório / pronto →
"DUT entregue · falta o comunicado" → "DUT entregue e comunicado feito"
→ transferido. Filtros "Lojista não pediu o DUT" e "Falta o comunicado".
**O lembrete de prazo para** (0113) quando o lojista já pediu o DUT
depois da venda ou o comunicado foi feito: cobrar dele a demora do nosso
cartório seria injusto. A transferência em si continua marcada à mão —
ela acontece no Detran, e nada chega até nós.

**O protocolo vale só para as vendas novas (0114, 05/11/2026, o Derek:
*"o passado é passado, só quero que os novos sigam o protocolo"*).** As
boas-vindas saem no "Confirmar a venda" (ficha do carro e Venda para
lojistas, os dois por `venderEMandar`), e os lembretes de prazo só saem
para o carro cujas boas-vindas foram enviadas — o vendido antes de a
automação existir nunca recebe "venceu" de surpresa. O link do DUT
nas mensagens vai com a placa e o carro (`textoLojista`). A busca das
Conversas aceita telefone com espaço e traço (procura pelos oito últimos
dígitos).

**O prazo de transferência é da venda (0115, 05/11/2026, o Derek:
*"dependendo da negociação pode ser obrigatória a transferência… o
padrão de 90 dias, mas podendo não ter prazo, com transferência
imediata"*).** `estoque.prazo_transferencia_dias`: vazio = 3 meses (o de
sempre), N = a venda + N dias, 0 = IMEDIATA. Escolhe-se no "Confirmar a
venda", no contrato do lojista e na linha de Transferências. A imediata
manda boas-vindas que já pedem os dados (ou, escolhida depois, a mensagem
`imediata`), cobra em 2 dias (`imediata_cobra`) e "venceu" em 7; os
lembretes de 1 e 2 meses só saem em prazo que tem esse tamanho. **O
contrato da casa não ganhou cláusula de prazo** — texto jurídico não muda
sem o jurídico (decisão 7); o prazo é do processo, não do papel.

**O CRLV vai ao lojista assim que fecha** (05/11/2026, o Derek: *"muuuito
importante"*). Na venda ele sai junto das boas-vindas se estiver anexado
no atendimento do carro — e o "Confirmar a venda" mostra se está, com
"Anexar o CRLV agora" (`CrlvDaVenda`). Anexado depois da venda (pela
negociação ou pelo item CRLV do check list), sai sozinho na hora
(`crlvPendente`, chamado pelo `api/foto.js` ao anexar ou trocar o tipo),
uma vez por carro. Transferências marca "CRLV não foi — falta anexar".
**A lista de tipos de anexo do servidor (`ROTULOS`) não tinha as CNHs
separadas nem o dossiê** que a tela oferecia desde 03/11: caíam como
"Outro". Quem acrescentar tipo na tela acrescenta lá.

**O contato do ADM do lojista (0115):** `comprador.adm_nome` e
`adm_telefone`. O telefone de sempre continua o principal (é com quem se
negocia); com o do ADM preenchido, boas-vindas, CRLV, prazo, lembretes e a
mensagem da tela vão para ele (`foneDoc`, e o mesmo na função dos
lembretes). Edita-se na venda, no contrato e na linha de Transferências, e
vale a partir da próxima mensagem.

**O carro que entra ao fechar puxa o check list preenchido depois**
(`puxarDoChecklist`, chamado a cada gravação do check list): o valor ao
cliente, se a compra estiver vazia, e o previsto, se não houver linha do
fechamento. Era por isso que entravam com R$ 0,00.

**"Comunicado de venda" na linha (0093, o Derek no mesmo dia).** É o
que a Vaapty faz no Detran quando o lojista não transfere, e tira da
loja a responsabilidade pelo carro dali em diante. Fica registrado com
a data, a observação e quem fez (`estoque.comunicado_*`), aparece em azul
na situação, e **não tira o carro da lista**: a transferência continua
devendo, e os lembretes continuam.

### 34. A conferência do administrativo ganhou o resto do negócio

A aba mostrava 36 caixas de visto e mais nada. Faltavam três coisas
que estavam em outras telas, e a distância era o problema.

**O papel anexado na negociação é o papel do item.** A conferência só
enxergava anexo com rótulo `doc:<código>`, então a CNH que o
negociador subiu ficava invisível ali e o administrativo pedia de novo
o que o sistema já tinha. `ANEXO_DE_ITEM` traduz os rótulos da
negociação (CNH, comprovante de residência, laudo cautelar, contrato
assinado, CRLV) para os itens; `DOC_DE_ITEM` faz o mesmo com o que o
**próprio sistema emitiu** — contrato, pré-contrato, check list,
autorização de cautelar. O que não cai em item nenhum aparece em
"Também no negócio", em vez de sumir.

**A folha aceita item que só existe naquele carro.** A lista fixa segue
no código (0027) porque muda com o processo, não com o carro; o item
`extra_...` carrega o próprio rótulo na linha (0029). Apagar é do
administrativo também, não só do gerente: quem criou por engano
precisa desfazer sem chamar alguém.

**Os gastos aparecem aqui, com a mesma base do estoque.** Não é
duplicação de tela: quem confere o envelope é quem está com a nota do
despachante na mão, e mandar essa pessoa para outro menu é como o
custo real deixa de ser lançado.

**O contrato se corrige e se reemite dali.** O que muda depois de
assinado é sempre a mesma coisa: um número do negócio, um dado do
cliente errado na CNH, o renavam que ninguém tinha. Cada emissão é uma
linha nova em `documento`, com protocolo novo. **As cláusulas não se
editam** — o texto é o que a casa manda assinar, e duas redações com o
mesmo nome viram dois contratos diferentes; mudança de cláusula passa
pelo jurídico e vira código (decisão 7).

### 35. O trilho do fechamento

O Derek olhou a etapa T e disse que estava confusa. Estava: seis blocos
empilhados numa ordem que só existia na cabeça de quem já sabia.

**A ordem é valor → pré-contrato → cautelar → contrato**, e agora ela
aparece como trilho no alto, com o passo atual marcado. O bloco do
pré-contrato subiu para logo abaixo do valor, junto da autorização de
cautelar — é o papel que segura o negócio, e é assinado antes de a
conta bancária ser preenchida.

**O contrato aparece sempre.** Antes ele simplesmente não existia até a
cautelar aprovar, e a pergunta "onde está o contrato?" não tinha
resposta na tela. Agora o bloco está lá dizendo o que falta para
abrir. E `contratoLiberado` cobre os dois caminhos: cautelar aprovada,
ou **reprovada com o novo pré-contrato impresso** — reprovada sem ele
não libera, porque o papel que segurava o negócio morreu com o laudo.

**Os dados do contrato se preenchem antes do laudo (27/11/2026, o André Bruno pelo suporte).** Renavam, chassi e os dados do cliente ficam no bloco do contrato desde o começo; o que espera a cautelar é só imprimir e mandar assinar (`contratoLiberado`). E o "Quanto fechou" leva à conta do Check list, onde se desconta comissão e cautelar — a "Forma" de lá não desconta nada.

**O nome do negociador vem do usuário logado.** Perguntar o nome de
quem acabou de entrar com a própria senha é pedir duas vezes a mesma
coisa — e era esse campo vazio que deixava o filtro de avaliações por
colaborador sem ter o que casar. Continua editável, para o caso de
alguém abrir no aparelho do colega.

### 36. Shinkai por API: o envio mora onde a chave de serviço já está

Até 08/09/2026 "levar para o Shinkai" era copiar um JSON e colar no
painel. O Mateus entregou o endpoint (`POST /api/public/veiculo`, com
`x-api-key`), e agora o carro vai por botão.

**Por que isto mora em `api/foto.js` e não em `api/veiculo.js`**, que é
onde o estoque vive: o Shinkai pede as fotos como URLs que ele consiga
baixar, o bucket é privado, e assinar link é a única coisa no sistema
que usa a `SUPABASE_SERVICE_KEY` — que a decisão 9 confina a esse
arquivo. Levar o envio para outro lugar significaria espalhar a chave,
que é exatamente o que aquela decisão evita. **Quem mudar de ideia
sobre isso está mudando a decisão 9 junto.**

**O link assinado de 1 h basta** porque eles baixam e guardam cópia no
momento do POST. O que precisa estar de pé é a chamada, não o dia
seguinte.

**`SHINKAI_API_KEY` só existe em variável de ambiente**, como o
ZapSign. O `GET ?recurso=shinkai` responde apenas se ela existe, nunca
o valor — sem esse teste, descobrir que a variável não subiu seria
errar com o carro já no pátio. Sem a chave, a tela cai no caminho
antigo (copiar o JSON) **e diz isso**, em vez de falhar calada.

**Reenviar a mesma placa atualiza lá, não duplica**, então o botão pode
ser apertado a cada edição — e campo que não vai no corpo não apaga o
que já estava. Por isso o que se guarda na 0030 é o último resultado
(`shinkai_id`, `shinkai_status`, `shinkai_em`), não uma fila de
eventos. Sem gravar nada, saber se o carro já está lá viraria
adivinhação.

**As três partes do nome vão separadas (0041).** A documentação deles
diz que `marca`, `modelo` e `versao` separados é melhor, e a tela deles
tem três selects ligados à FIPE em tempo real: com a string única os
três ficam vazios do lado de lá. Foi o que o Derek viu em 11/09/2026 —
*"está indo sem os dados do carro"*.

**As partes vêm da fonte, nunca de um corte aqui.** Chutar a marca pelo
primeiro token erraria em Land Rover e Alfa Romeo — o mesmo tropeço dos
canais de preço (decisão 8). Quem sabe separar é quem tem os campos: a
consulta de placa devolve `marca` e `modeloAbreviado`, e a tabela FIPE
oficial devolve `Marca` e `Modelo`. As duas passaram a gravar nas
colunas novas; o que faltava era coluna, não informação. **Ficha antiga
sem as colunas cai na `marca_modelo` inteira**, que é o comportamento
anterior — nada quebra.

`marca_modelo` continua existindo e continua sendo o que o descritivo
imprime: é a linha que o lojista lê, e remontá-la de três pedaços a
cada uso criaria uma segunda verdade sobre o nome do carro.

**`valor_investimento` leva o `valor_compra`**, seguindo a definição
deles ("o que a loja pagou … é o alvo da negociação"). O `preco_pedido`
é o outro candidato e mudaria o que o lojista vê; **está anotado como
pergunta em aberto para o Derek**, não escolhido por conta própria.

**Os `avisos` aparecem na linha do carro.** Eles não impedem a
gravação — dizem por que o carro entrou em *avaliação* em vez de
*disponível* (falta foto, falta valor alvo), e é isso que alguém
precisa ler para resolver. O 422 mostra a lista de campos recusados;
engoli-la obrigaria a abrir o log da Vercel com o cliente esperando.

**Venda para lojistas é uma vitrine de cartões** (05/11/2026, o Derek:
*"cards em formato de carta, 4 por linha, com a foto… similar ao
Shinkai"*): a capa do carro (`/api/foto?capas=`), dias no pátio e
anunciado em cima da foto, FIPE, custo, margem, preço pedido e os quatro
botões. Vender e "para um lojista" abrem por cima. O estado da chave do
Shinkai chamava `zap` e escondia a função `zap()` do link do WhatsApp —
"mandar para um lojista" quebrava ao abrir; virou `chaveShinkai`.

**O botão nasceu no lugar errado, e isso demorou a aparecer.** Ele
ficava só na Venda para lojistas, que é o carro **já comprado**. Mas o
momento em que o carro precisa chegar à rede é o **Lançamento**, com o
cliente sentado esperando as propostas voltarem — e lá continuava só o
"Copiar JSON do Shinkai". O Derek viu em 11/09/2026: *"continua
aparecendo o copiar JSON do Shinkai, e não enviar para o Shinkai"*.

**São dois envios na vida do carro, não um.** Um na avaliação, para
receber proposta; outro depois de comprado, para repassar. O endpoint
aceita `veiculo_id` **ou** `estoque_id`, e o resultado de cada um fica
na sua própria linha (0030 no `estoque`, 0039 no `veiculo`) — misturar
os dois faria "já está lá" responder pela viagem errada.

**Na avaliação o `valor_investimento` é o POR, não o valor de compra**
— a loja ainda não pagou nada, e o alvo é o número que o negociador
quer ver voltar da rede. Sem nenhum dos dois o Shinkai recebe o carro
como *em avaliação* e diz isso nos avisos, que é o estado certo para um
carro que ainda não é nosso. **A documentação deles já prevê isso**;
não é desvio de uso.

**O envio pede a ficha salva.** É o `veiculo_id` que dá endereço às
fotos no bucket. Sem ele o botão fica apagado e a tela diz o que
fazer, em vez de falhar depois de apertado.

**Os seletores da ficha deles são movidos por CÓDIGO, não por nome.**
O Mateus respondeu em 11/09/2026: `fipe_marca_codigo` ("59"),
`fipe_modelo_codigo` ("8068") e `fipe_ano_codigo` ("2019-5"), **os três
juntos ou nenhum** — mandar um ou dois deixa os seletores vazios do
mesmo jeito. Nós já tínhamos os três na mão: são exatamente os
parâmetros que `ConferirFipe` usa na consulta à tabela oficial, e eram
jogados fora com a resposta. A 0043 deu coluna a eles.

**Os códigos batem entre as duas fontes, e isso foi conferido.** O CRM
deles consulta a parallelum; nós consultamos a FIPE oficial. Comparei
marca a marca e modelo a modelo: Ford 22, Land Rover 33, VW 59 nas
duas, e 8068 é "Polo Comfort. 200 TSI 1.0 Flex 12V Aut." nas duas — a
parallelum espelha a mesma tabela. **Quem trocar a fonte de uma das
pontas confere assim de novo**: código de modelo trocado põe outro
carro na ficha do lojista.

**Ficha sem conferência FIPE vai sem os códigos**, e isso não é erro —
o nome continua preenchendo o resto. `fipe_codigo` ("005477-1") é outra
coisa: preenche o campo de referência e não move seletor nenhum.

**`comprador_responsavel` é o NOME, e precisa existir na equipe da
franquia.** Vem do negociador do estoque ou do atendimento — o veículo
nunca teve coluna de negociador (0001). Nome que eles não reconhecem
não derruba o envio: o carro entra sem responsável e a resposta traz um
aviso com os nomes válidos, que a tela mostra. É assim que se descobre
um erro de grafia na hora, em vez de descobrir pelo carro sem dono.

**E o nome daqui não é o nome de lá — a tradução é cadastro (0044).**
O primeiro envio voltou com o aviso: "TIAGO" não está na equipe. Não
está mesmo; lá ele é **Tiago Tisott**. São três listas de nomes para as
mesmas pessoas — `negociador` ("TIAGO", "DIMAS"), `perfil` ("Thiago
Santos de Souza", "Pablo Soares") e a equipe deles ("Tiago Tisott",
"Dimas Campos", "André Bruno").

**Casar pelo primeiro nome seria errado, não incompleto.** A equipe
deles tem "Tiago Tisott" **e** "Thiago Santos de Souza" — um negociador
e um gerente, duas pessoas. A aproximação acertaria Dimas, erraria
Tiago, e o erro seria **silencioso**: o carro entra com o responsável
trocado e ninguém vê. Mesmo raciocínio da decisão 23, onde o comprador
virou cadastro em vez de texto solto.

Então `negociador.shinkai_nome` é escrito uma vez por pessoa, em Equipe
e metas. Vazio, vai o nome daqui — e o aviso volta listando os nomes
válidos, que é justamente como se descobre o que escrever ali.

**Pneus: o chute estava certo.** `pneus` como objeto por posição é
exatamente o que a API espera, e os nossos quatro estados são
traduzidos do lado deles (`regular` → Médio, `fraco` → Ruim).

**Sobre os opcionais eu estava errado, e a frase que estava aqui era o
erro:** "opcional que não casa com um chip entra como livre e aparece
na ficha igual". Não entra — ver a decisão 47, que foi escrita olhando
a ficha deles em vez de deduzindo.

**O descritivo passou a sair DEPOIS do Shinkai, não antes.** Pedido do
Derek em 11/09/2026: *"o descritivo deve vir do Shinkai, pois lá tem o
link das fotos pros lojistas; somente mostrar o descritivo depois que
tiver isso"*. A ordem na tela do Lançamento é agora **levar o carro à
rede → descritivo**, e antes do envio o bloco do descritivo diz o que
falta em vez de existir vazio. É o mesmo raciocínio do gate da decisão
1: mandar o texto ao grupo com o carro fora da plataforma produz
exatamente a rodada de perguntas que o gate existe para evitar.

**Sem chave configurada o descritivo libera assim mesmo**, com aviso.
Travar o atendimento por causa de uma variável de ambiente que não
subiu seria transformar um problema de configuração em cliente parado
na mesa.

**O link das fotos não vem na resposta deles, e mesmo assim o
descritivo o leva.** O 200 documentado traz `id`, `placa`, `acao`,
`status`, `fotos` (a contagem) e `avisos`, e mais nada — nenhum
endereço.

**O formato foi conferido, não deduzido.** Em 11/09/2026 o botão "Link
do app" do painel deles foi acionado em três carros, e o que saiu foi
sempre `https://www.shinkai.com.br/pwa/entrar/<franquia>?c=<uuid>`. O
`c` do Polo QJP1C41 bateu com o `shinkai_id` que o nosso envio tinha
gravado: **é o mesmo id que o POST devolve**, não um parecido. A
franquia no caminho é `joinville` enquanto a origem é
`vaapty-joinville`, daí o corte do prefixo e a `SHINKAI_FRANQUIA` para
quem abrir outra praça.

**E no mesmo dia o campo passou a vir, então a montagem manual saiu.**
O Mateus incluiu `url` na resposta e pediu para apagá-la: o app deve
ganhar domínio próprio, e um link montado aqui passaria a apontar para
o lugar errado **sem ninguém perceber**. Agora `shinkai_url` (0040)
guarda o que veio na resposta, e sem endereço o descritivo apenas não
imprime a linha. **Quem voltar a montar o link aqui reintroduz o risco
que esta decisão evita.**

**O descritivo virou o molde do Shinkai.** O Derek mandou o texto que
a plataforma gera ("assim que sai um descritivo") e pediu o nosso
igual. Os lojistas leem esse formato todo dia; duas folhas diferentes
para o mesmo carro fazem o leitor procurar o que mudou em vez de ler o
carro. Mudou o que se esperava: **a placa saiu** (eles não a imprimem,
e mascarada ela nunca serviu do lado de lá — o que identifica o carro é
o link), os pneus saem um a um em vez de contados, FIPE e POR saem com
centavos, e positivos e ressalvas viram uma linha só. `mascararPlaca` e
`resumoPneus` ficaram sem uso e saíram junto. **`internas` continua
fora**, pela decisão 2.

**Leilão/sinistro e GNV ficaram, mesmo fora do molde deles.** Ressalva
omitida vira devolução e queima a confiança da rede — economizar duas
linhas não paga esse risco.

**O carro chegava pelado, e era o nosso corpo que estava curto.** Até
11/09/2026 o POST mandava identificação, valores e fotos — e deixava de
fora **pneu, opcional, gastos e ressalva**, que são justamente os
campos que a tela deles pede para o carro poder ser ofertado. A
`observacoes_internas` continua fora, e não por esquecimento: a decisão
2 a proíbe de sair da loja.

**O PATCH do resultado tenta duas vezes, e a segunda é sem o
endereço.** `shinkai_url` é coluna nova; num banco que ainda não a
tenha, o PATCH inteiro seria recusado e levaria junto o `shinkai_em` —
que é o que libera o descritivo. Mesmo remédio da decisão 29.

### 46. O que chega ao Shinkai, e o que eu tinha chutado

O Derek viu em 17/09/2026 que a ficha do lojista estava incompleta —
*"não vai os gastos, nem pedida, nem placa"*. Fui olhar a ficha de um
carro nosso **dentro do CRM deles** (AWA1F10, HONDA CBR, enviado
naquele mesmo dia às 16:28) antes de mexer em qualquer linha.

**A placa chega.** Ela é obrigatória e o `api/foto.js` recusa o envio
sem ela. No descritivo que o CRM deles gera ela sai **mascarada**
(`Placa: F-0`), que é decisão da tela deles, não perda de dado.

**O que não chega são exatamente os campos cujo nome eu chutei.** E o
contraste no MESMO corpo é a prova:

| enviado | nome | chegou |
|---------|------|--------|
| pneus, opcionais, `comprador_responsavel` | confirmados pelo Mateus em 11/09 | sim |
| `gastos`, `ressalvas`, `pontos_positivos` | chutados por mim | **não** |

O banco tinha `"1 PEÇA / MOTOR FUMANDO"` naquele carro e o campo GASTOS
da ficha deles estava vazio. **Campo desconhecido é ignorado em
silêncio** — o 422 só acontece quando o JSON não é legível —, então
isso passou uma semana sem ninguém ver.

**Isto é risco da decisão 2, não cosmético.** A etiqueta do campo deles
diz *"sai no descritivo e na oferta"*: a ressalva do carro não está
chegando ao lojista pelo link do Shinkai. O descritivo que **nós**
geramos continua imprimindo gastos e ressalvas, então o que o
negociador manda no WhatsApp está inteiro — o buraco é só a ficha de lá.

**E a tela deles tem UM campo para "Pontos fortes e ressalvas"**, não
dois. Eu mando dois. Mesmo com o nome certo, mandar separado
continuaria errado.

**PEDIDA é outro número, e nunca tinha saído daqui.**
`valor_investimento` chega e vira o **POR** do descritivo deles
(conferido: R$ 29.900). A PEDIDA — o que a Vaapty pede ao lojista —
ficava R$ 0 em todos os carros. Era a pergunta em aberto da decisão 36.

O campo `pedida` existia no objeto da ficha **desde sempre e nunca era
gravado**: sem campo na tela, sem coluna, sem entrada em `FONTE`. Morria
no aparelho, como o 206 da decisão 43. A 0053 dá a coluna, a tela ganha
o campo ao lado do POR, e o envio manda `pedida` — do estoque quando o
carro já é nosso, da ficha quando está em avaliação, mesmo par do
`valor_compra`/`valor_por`. **A última perna é a única não conferida no
ar:** sem um número real digitado, não há o que ver chegar, e inventar
preço de repasse num carro de cliente seria dado falso na mão do
lojista.

**Gastos virou campo de várias linhas**, que é o formato da ficha deles
("1 por linha") e o que a API quebra em itens. **O texto antigo não é
partido por conta própria**: barra sem espaço aparece em medida de pneu
("205/55"), e adivinhar separador em texto que a pessoa digitou é da
mesma família do erro que causou tudo isto.

**O Mateus respondeu no mesmo dia, e corrigiu metade do diagnóstico.**
`gastos`, `ressalvas` e `pontos_positivos` **já eram os nomes certos** —
os campos é que não existiam na API dele até 17/09/2026. Nada mudou
aqui, e ele confirmou que prefere receber positivos e ressalvas como
**duas listas**, do jeito que já iam: o Shinkai junta no campo único da
tela dele, positivos primeiro.

**Conferido na ficha da AWA1F10 depois do reenvio:** GASTOS com
`1 PEÇA / MOTOR FUMANDO`, PONTOS FORTES E RESSALVAS com `Motor
fumando`, TIPO em **Moto** — e os pneus viraram dianteiro/traseiro
sozinhos, que é o que a doc dele diz sobre moto.

**A lição fica de pé mesmo com o nome certo:** campo desconhecido é
ignorado em silêncio, e ninguém viu por uma semana. **Não invente nome
novo**, e não mande o mesmo texto sob três nomes esperando que um pegue
— duas entradas que peguem viram linha duplicada no descritivo do
lojista.

**Lista vazia LIMPA o campo lá (`[]` ou `""`), e nós ainda não usamos
isso.** Hoje campo vazio aqui vira `undefined` e o reenvio não encosta
no que está no CRM deles — então uma ressalva apagada aqui continua na
ficha do lojista. Deixar assim protege o que o operador deles digitou à
mão; mudar protege contra ressalva que deixou de valer. **É decisão do
Derek, e ainda não foi tomada.**

**O que era nosso foi consertado no mesmo dia:** a HONDA CBR estava na
ficha deles como **Carro**. O `tipo_veiculo` (0045) só era escolhido na
conferência da FIPE oficial; ficha montada pela consulta de placa
nascia sem ele, `somenteEnviadas()` descartava a coluna e o servidor
caía no padrão carro. Agora o tipo é campo da ficha, ao lado do câmbio,
e `VAZIO` o traz preenchido — **coluna que nasce `undefined` nunca é
gravada** (decisão 5), e é assim que um campo "opcional" vira dado
errado na mão do lojista.

**E o gerente que abre o atendimento de um negociador levava um erro
cru do Postgres na cara.** A tarja da sincronização mostrava *"new row
violates row-level security policy for table negociacao_viva"* dentro
do aviso laranja de "não feche esta aba até voltar" — alarme sobre
trabalho que não existe, porque ele está olhando, não digitando. A
recusa é de propósito (0033: o espelho vem do aparelho de quem conduz);
o que faltava era traduzir. Agora é uma linha cinza: *"atendimento de
outro negociador — você está vendo, não editando"*.

**Os três seletores da FIPE ficam vazios em ficha que não passou pela
conferência oficial**, porque sem os três códigos não se manda nenhum
(decisão 36). Isso é conhecido e continua certo — mas soma à sensação
de ficha pela metade, e é mais um motivo para a conferência FIPE virar
rotina.

### 47. Os opcionais são chips, e chip que não existe some calado

O Derek viu em 21/09/2026: *"a placa ainda não está indo pro Shinkai!
… além disso não estão indo os opcionais que estou selecionando"*.
Fui olhar a ficha do carro no CRM deles antes de mexer em linha
nenhuma, porque a decisão 46 já tinha custado uma semana por eu ter
deduzido em vez de conferir.

**A placa chega, e chegava o tempo todo.** Está no campo PLACA da
ficha do QUI3D81 e no cartão da lista deles. O que o Derek olhou foi o
**PWA do lojista**, e lá ela não é impressa — decisão de tela deles, a
mesma que a 46 já tinha registrado sobre o descritivo. **Nada a
consertar aqui, e é importante não "consertar"**: mandar a placa de
novo sob outro nome é exatamente o erro que a 46 proíbe.

**Os opcionais chegam pela metade, e essa parte era nossa.** Foram
quatro no QUI3D81 — Completo, Ar condicionado, Direção hid./elét.,
Travas elétricas — e a ficha deles mostrou **dois**.

**A seção OPCIONAIS da ficha deles são NOVE BOTÕES e nenhum campo de
texto**: Completo, Ar condicionado, Direção hidráulica/elétrica, ABS,
Som / Multimídia, Sensor de ré, Câmera de ré, Rodas de liga, Bancos em
couro. O casamento é pelo nome exato, e o que não bate **é descartado
em silêncio** — não vira texto livre, não vira aviso, não vira nada.

**A frase errada estava escrita aqui, na decisão 36**, e foi ela que
manteve isto invisível: *"opcional que não casa com um chip entra como
livre e aparece na ficha igual"*. Eu a escrevi por dedução, num dia em
que os pneus e os opcionais que eu tinha conferido bateram — e
generalizei do que bateu para o que não tinha olhado. **É a mesma
família do erro da 46: campo desconhecido ignorado calado, e ninguém
vê.** A diferença é que desta vez o texto desta casa afirmava o
contrário, então nem havia o que investigar.

**O que foi consertado:** `OPCIONAL_SHINKAI`, em `api/foto.js`, é a
tradução dos nossos rótulos para os chips deles. Hoje tem **uma
entrada** — a nossa direção é abreviada e a deles não —, e os outros
oito chips batem letra a letra. **Mesma forma do `shinkai_nome`
(decisão 44): tradução entre dois mundos é cadastro, nunca
aproximação.** Quem acrescentar entrada confere o rótulo na tela
deles, não de memória: chip errado põe na mão do lojista equipamento
que o carro não tem.

**O que não tem chip continua sendo enviado assim mesmo.** Custa nada
— hoje é ignorado lá — e no dia em que a lista deles crescer, o carro
passa a chegar inteiro sem deploy aqui. **Empurrar esses para
`pontos_positivos` para "aparecer de algum jeito" está descartado**: o
campo que o lojista lê não é depósito do que não coube em outro, e a
decisão 46 já proíbe mandar o mesmo dado sob nomes diferentes
esperando que um pegue.

**São 22 dos nossos 31 que ainda não chegam**, e essa conta sai do
teste em vez de sair de uma leitura à mão:

```bash
node ferramentas-shinkai.js
```

Ele lê `OPCIONAIS` do `index.html` e `OPCIONAL_SHINKAI` do
`api/foto.js` — nada é copiado para dentro dele — e falha quando um
chip deles deixa de ter origem nossa, quando o mapa aponta para chip
que não existe, e quando a tradução perde ou duplica item. **A lista
dos nove chips está no teste com a data em que foi lida da tela**;
quem mexer confere lá de novo.

**O que sobra é pergunta para o Mateus, não código nosso:** se a lista
de chips pode crescer, ou se a API pode aceitar opcional fora dela. E
"Único dono" (decisão 1) é o caso que mais dói — é o primeiro
argumento que o lojista lê, e hoje não sai daqui.

### 37. A meta da pré-venda é outra cadeia

O cadastro dava a todo mundo os três campos do negociador, e na
pré-venda isso produzia **"R$ 0 · 30 carros"** — que não é meta de
ninguém. Quem prospecta não vende carro: traz gente para a loja.

```
prospecções × conv. agendamento × conv. comparecimento
    = clientes trazidos à loja
```

Mesma ideia da 0018: digita-se o que a pessoa controla, e o resultado
é **derivado no servidor** (`derivarMetaPre`). `meta_agendamentos` fica
no meio porque é o número que a pré-venda persegue no dia;
`meta_comparecimentos` é a meta de verdade. Quem escrever direto neles
cria duas verdades para a mesma meta.

**O agendamento é arredondado antes de virar comparecimento**, pelo
mesmo motivo da 0018: é o número que a pessoa persegue, e a conta na
tela tem que fechar com ele.

**O papel decide quais campos aparecem**, e o cartão mostra o resultado
do papel — "18 na loja · 30 agend." em vez de faturamento. As duas
cadeias convivem na mesma linha da tabela `negociador`, e o PATCH
recalcula só a que foi tocada, numa ida ao banco só.

**A meta da loja continua somando só negociador** (decisão 22):
prospecção não vende, e somá-la inflaria o alvo.

**O que ficou de fora:** o realizado. A meta é só alvo hoje. Os números
existem em `lead` (0022) — prospecção feita, agendamento marcado,
"chegou" —, então o previsto × realizado da pré-venda no Painel do mês
é o passo seguinte, e não foi feito porque o pedido era a meta.

**Pergunta em aberto:** encadear as quatro grandezas foi leitura minha.
O Derek listou clientes na loja, as duas conversões, e *"além disso"* a
quantidade de prospecções — se prospecções for meta paralela de
esforço, e o cliente na loja vier também de lead que chega sozinho, são
duas metas separadas e uma não deriva da outra.

### 38. Senha: dois caminhos, porque um depende de e-mail

Em 10/09/2026 dois funcionários não conseguiram entrar. O Derek tinha
liberado o acesso na tela dele, mas o Supabase barra **antes**: as
contas foram criadas e o e-mail de confirmação não chegou — o SMTP
compartilhado do plano gratuito entrega mal. A confirmação foi
desligada (Authentication → Sign In / Providers → Confirm email), e é
redundante aqui de qualquer forma: ninguém entra sem o gerente ativar
o perfil, que é a trava que protege o dado do cliente.

**O mesmo buraco vale para "esqueci minha senha".** Por isso são dois
caminhos, e o segundo existe justamente porque o primeiro pode falhar:

1. **"Esqueci minha senha"**, na tela de entrada. `POST /auth/v1/recover`
   com `redirect_to` para a própria página. O Supabase devolve a sessão
   no fragmento da URL; `sessaoDoLink()` a reconhece, **limpa o
   fragmento** e abre a tela da senha. Token em barra de endereço vira
   token em histórico, em print e no que a pessoa cola para pedir ajuda.
   O sucesso não confirma que o e-mail existe — dizer "não há conta com
   esse e-mail" entregaria a lista de quem trabalha aqui.

2. **O gerente gera uma senha aleatória** em Equipe e metas. Ela
   **aparece uma vez** e não é gravada em lugar nenhum: mostrar de novo
   exigiria guardar senha em claro. O alfabeto não tem O/0 nem I/1/l,
   porque a senha vai por WhatsApp ou ditada no telefone.

**`senha_provisoria` (0032) é uma marca nossa — o Supabase não tem
"precisa trocar a senha".** Enquanto ela estiver ligada, o App não
mostra nada além da tela da senha, e não há como pular. Senha que
circulou no WhatsApp não pode ficar valendo para sempre.

**Limpar a marca é do próprio dono, por função `security definer`.**
A escrita em `perfil` é do gerente (0004); abrir `update` para o dono
da linha abriria `papel` e `ativo` junto, porque RLS não separa coluna.
Mesmo remédio da `marcar_contrato_assinado()` da 0015.

**Isto muda a decisão 9, e de propósito.** A `SUPABASE_SERVICE_KEY`
passou a existir num segundo arquivo, o `api/perfil.js`. Trocar a senha
de outra pessoa é a única operação do sistema que o token do próprio
usuário não alcança: a API de administração exige a chave, e não há RLS
que a substitua. **O que protege é a mesma coisa que protege o Storage
no `api/foto.js`: a ordem.** O gerente é conferido primeiro, lendo o
perfil dele **com o token dele**, pelo RLS; só depois a chave entra, e
só para uma chamada. Ela não toca em nenhuma tabela, não volta em
resposta e não vai para log. Sem ela o recurso não liga, e a tela diz
isso. **Quem acrescentar um terceiro uso dessa chave está mexendo aqui
e na decisão 9 junto — e o teste é o mesmo: existe caminho pelo token
do usuário? Então não use a chave.**

**O que ficaria melhor com SMTP próprio.** Resend, Brevo ou o Gmail da
loja em Authentication → Emails. Hoje a recuperação por e-mail é o
caminho preferido e o mais frágil; com SMTP de verdade ela passa a
funcionar, e o "gerar senha" volta a ser exceção em vez de rotina.

### 39. O resumo da conversa: o gestor não lê transcrição

O painel entregava ao gerente a transcrição inteira. Meia hora de fala
vira duas mil palavras em texto corrido, com as palavras que o
reconhecimento de voz errou no meio — o Derek olhou e disse, em
11/09/2026: "a transcrição continua vindo inteira, quero um resumo".
Isso não é leitura de gestor; é arquivo.

**Os "sinais" da decisão 17 não resolvem isto.** Eles são busca por
expressão, e busca por expressão não resume: ela acende uma luz quando
uma palavra aparece. Resumir uma conversa pede modelo — e o modelo já
estava pago e ligado, no `ANTHROPIC_API_KEY` das táticas (decisão 31).

**O resumo responde às três perguntas que o gerente tem**, e nessa
ordem: quem é o cliente e por que ele está vendendo; como a negociação
andou e onde parou; e se o negociador seguiu o processo. Mais uma
quarta linha, `atencao`, que é o que ele deve cobrar — sem ela o
resumo seria descrição, e o painel existe para virar retorno.

**A instrução diz para NÃO inventar o que não está na conversa.** É a
diferença entre um resumo e uma acusação: "não perguntou pela dívida"
tem que significar que não perguntou, não que o reconhecimento de voz
perdeu o trecho. Pelo mesmo motivo a tela imprime, embaixo do resumo,
que a palavra final é a transcrição — e o link para ela continua ali.

**A janela é a conversa inteira, não o fim dela.** A tática lê os
últimos 2.500 caracteres porque a manobra acontece agora; o resumo
precisa do começo, que é onde o cliente conta o motivo da venda. Daí
`IA_JANELA_RESUMO` (padrão 14.000), separada — e quando o texto passa
do teto o corte é **no meio**, porque as pontas são a pesquisa e o
fechamento e é o miolo que se repete.

**É botão, e fica guardado.** A fila de revisão tem dezenas de
atendimentos que o gerente nunca vai abrir; resumir todos ao carregar
a lista seria pagar por texto que ninguém leu. Gerado uma vez, o
resultado fica na 0038 e volta pronto na próxima abertura. "Refazer"
existe porque a conversa continua depois de o resumo ser escrito, e a
tela diz a hora do texto que está na frente dele.

**A transcrição vem do banco, não do corpo da requisição.** É a RLS da
0033 que decide se aquela pessoa pode ler aquela conversa. Aceitar o
texto pelo corpo deixaria qualquer conta autenticada pagar uma chamada
nossa para resumir o que quisesse.

**Quem grava é uma função estreita, pelo mesmo motivo de sempre.** A
política de escrita da `negociacao_viva` é do NEGOCIADOR (0033) — o
espelho vem do aparelho dele. Quem pede o resumo é o gerente. Abrir
`update` da tabela para o gerente abriria a transcrição, as rodadas e
o valor fechado junto, porque RLS não separa coluna; então
`gravar_resumo_ia()` é `security definer`, confere `e_gerente()` com o
JWT de quem chamou e só sabe escrever essas três colunas. Mesmo
remédio da `marcar_contrato_assinado()` (0015) e da senha (0032).
**Falhar ao guardar não perde o resumo** — ele volta para a tela do
mesmo jeito, só não fica em cache.


### 40. Recibo: a direção sai do lançamento, não de quem emite

O financeiro registrava o dinheiro e não emitia o papel — e é o papel
que a outra ponta pede: o cliente que recebeu o PIX da venda, o
despachante que foi pago, o lojista que pagou pelo carro. Pedido do
Derek em 11/09/2026.

**Duas direções, um documento só.** Recebimento (crédito) é a Vaapty
quem recebe, e a folha sai assinada por ela; pagamento (débito) é a
Vaapty quem paga, e a folha é a que a outra parte assina. O texto é o
mesmo com emitente e recebedor trocados de lado.

**E é por isso que a direção NÃO é escolhida na tela.** Ela sai do lado
em que o valor está no lançamento. Recibo assinado pelo lado errado não
prova nada — prova contra quem o emitiu —, e é o tipo de erro que só
aparece quando alguém precisa do documento.

**O valor por extenso é obrigatório, e é onde essas funções erram.**
Três regras estão conferidas em `valorPorExtenso()`: "cem" é exatamente
100 e "cento" é todo o resto; 1.000 é "mil", nunca "um mil"; e "um
milhão **de** reais" só leva a preposição quando fecha sem resto — "um
milhão e quinhentos mil reais" não leva. A vírgula separa os grupos e o
"e" entra só antes do último, e mesmo assim apenas quando ele é redondo:
"dois milhões, quinhentos mil e um", não "dois milhões e quinhentos mil
e um". **Quem mexer aqui confere contra os casos, não de cabeça.**

**Os dados são congelados na emissão** (0042). O recibo prova o que foi
dito naquele dia: corrigir depois o nome do favorecido não pode mudar a
via que está na mão da pessoa. Por isso valor, nome, documento e
referência têm colunas próprias, em vez de serem lidos do lançamento na
hora de olhar.

**Cada emissão é uma linha, como na 0003.** Segunda via é evento novo,
com número novo — é assim que se sabe quantas vias circulam. Sem índice
único, de propósito.

**O número é sequencial por ano e o índice único é a rede.**
`max(numero) + 1` na aplicação daria duas vias com o mesmo número se
duas pessoas emitissem no mesmo segundo; o `unique_violation` faz a
segunda tentar de novo. Sequência do Postgres não serve porque o número
zera a cada ano. **O protocolo é o próprio número** —
`RECIBO-2026-0007` se dita ao telefone, um hash de timestamp não.

**`conteudo` fica nulo, e é decisão.** A tela só sabe montar o HTML
depois de conhecer o número, que nasce no servidor; um segundo PATCH
para guardar o papel pediria política de update numa tabela que é
registro, não rascunho. O que prova é a linha, e o HTML se remonta
igual a partir dela.

**A `documento` (0003) não servia:** ela exige `veiculo_id not null`, e
recibo de aluguel não tem veículo nenhum.

**A janela abre antes do `await`**, como em todo documento desta casa
(decisão 15): pop-up disparado depois de uma espera é bloqueado, e a
impressão quebraria em silêncio — na frente de quem está esperando o
papel.


### 41. Meu dia: a folha de bordo do negociador

O Derek fotografou em 14/09/2026 a folha que o negociador preenche à
mão. É o dia inteiro numa coluna, hora a hora:

```
11:03  Whats recuperação
11:18  Jair — Recuperação — Whats
11:40  Almoço — início
12:00  Atendimento — início
12:59  Consegui um agendamento de recuperação
13:06  Ligação com Douglas
16:01  Atendimento finalizado — carro consignado
```

Metade disso o sistema já sabe e a outra metade só existia no papel —
que some no fim da semana.

**Plano e realizado são a MESMA linha (0046).** Uma ação nasce
planejada (`feito_em` nulo) e ganha a marca quando acontece. Duas
tabelas obrigariam a decidir, item a item, se o que foi feito era o que
estava planejado; e a resposta certa — "era, com meia hora de atraso" —
não cabe em nenhuma das duas. Na tela, o planejado aparece esmaecido
com um ○ e um toque marca.

**O atendimento NÃO é copiado para a agenda.** Ele já existe, com hora
de criação e status; copiá-lo criaria uma segunda verdade que envelhece
no minuto seguinte — o negócio muda de status e a cópia continua
dizendo o que era antes. `TelaMeuDia` mescla as duas fontes **na hora
de desenhar**, como o painel do gestor faz com a negociação viva.
**Quem "simplificar" isso gravando o atendimento na agenda está criando
o problema que esta decisão evita** — e é por isso que a linha do
atendimento não tem os botões de marcar e apagar: eles mexeriam no
negócio, não na agenda.

**Sem hora vai para o fim da lista**, não para o meio: é item do plano
que ainda não tem lugar no dia, e no meio da ordem cronológica ele
confundiria a leitura.

**Registrar é o gesto de todo dia, então Enter grava e limpa.** Quem
acabou de desligar o telefone não procura botão — é a mesma razão da
barra de captura da pré-venda (decisão 27). Sem hora digitada vale o
relógio: pedir a hora seria pedir o que a máquina já sabe. E o que se
repete dezenas de vezes — almoço, início e fim de ligação — virou
atalho de um toque.

**A agenda é pessoal, e o gerente lê todas.** Mesma régua da
`negociacao_viva` (0033): ler o dia do colega não é o que esta tabela
existe para permitir. **Escrever é só do dono, inclusive para o
gerente** — agenda preenchida por outra pessoa deixa de ser o registro
de quem viveu o dia.

**O dia é de UMA pessoa (28/10/2026).** O Derek, no dele: *"de quem é
esse dia?"*. Estava misturado duas vezes: a RLS da 0046 deixa o gerente
ler TODAS as agendas e a tela pedia sem filtro; e o "Cliente chegou"
vinha de todos os atendimentos do dia, para qualquer pessoa. Agora a
agenda é pedida com o `perfil_id` de quem se olha, o atendimento conta
se a pessoa é quem atendeu (pelo login ou pelo nome da meta ligada a
ele — importado só tem o nome, decisão 10), e a fila de retornos é da
pré-venda. **O gerente escolhe "Meu dia", "Toda a equipe" ou uma
pessoa**; na equipe, cada linha leva o nome de quem é. Marcar e apagar
só aparecem na linha da própria pessoa.

**A semana fica à vista, de segunda a sábado**, com feitas/total por
dia. É onde ele planeja, e onde o buraco aparece antes de acontecer.

**O que ficou de fora:** o realizado da agenda ainda não conversa com a
meta (decisão 37). Os números existem — prospecção, recuperação,
atendimento, todos com tipo —, então contar "35 recuperações contra a
meta de 40" é o passo seguinte, e não foi feito porque o pedido era a
folha.

**O lembrete de meia em meia hora, e por que ele não acumula.** É o
que transforma a folha em hábito: ninguém lembra de registrar, mas
todo mundo responde uma pergunta que aparece na frente. Entre 8h30 e
18h, a caixa pergunta "o que você está fazendo agora?" — uma linha, e
vai para a agenda com a hora do slot, não a de quando terminou de
digitar.

**Ele pergunta pelo instante em que aparece, nunca pelos que
passaram.** Ao montar, o slot corrente é marcado como visto **sem
perguntar**; só vira pergunta quando o relógio cruza o próximo. Sem
isso, quem volta do almoço às 14h encontraria cinco caixas empilhadas
perguntando o que fez às 12h, 12h30, 13h — e fecharia todas sem ler,
que é como um lembrete morre.

**Fechar é resposta válida**, e deixa o buraco aparecer na grade.
Registrar à força o que a pessoa não quis dizer produziria dado
inventado no lugar de silêncio honesto.

**O gerente não recebe** — ele não preenche folha de bordo. Vê a caixa
pelo botão "ver o lembrete", no próprio "Meu dia".

**A grade mostra o vazio, e é para isso que ela existe.** Meia em meia
hora, das 8h às 19h. Uma lista corrida mostra o que foi feito e
esconde o que não foi; a grade mostra as duas coisas no mesmo desenho
— a faixa em branco das 15h às 16h é a informação que o gerente
procura, e ela não existe numa lista. O que cai fora do horário da
loja, e o que ainda não tem hora, aparecem embaixo em vez de sumir.

**Abrir não marca nada; editar marca, e dizendo o quê.** Navegar pela
lista não é trabalho, e contá-lo como trabalho estragaria a única
coisa que a folha mede. O que vira linha é mudança de fase ("Mudou a
fase — Aguardando → Em negociação") e etapa do processo concluída
("Concluiu a etapa Pesquisa") — o status é do negócio, a etapa é do
processo, e as duas contam.

**Isso grava EVENTO, não estado — e é o que o reconcilia com a regra
de não copiar o atendimento.** O estado envelhece; "às 14:32 ele mudou
a fase" não envelhece nunca. Pelo mesmo motivo a linha automática do
atendimento diz **"Cliente chegou"** e não o status atual: mostrar o
status de agora na hora da chegada reescreveria o passado toda vez que
o negócio andasse.

**A primeira passada não registra etapa nenhuma.** `etapasJaVistas`
nasce com o que já estava fechado; sem isso, recarregar a página no
meio da tarde despejaria seis linhas dizendo que ele acabou de fazer
tudo de novo.

**O registro falha em silêncio**, de propósito: ele é subproduto do que
a pessoa veio fazer, e um erro ali não pode aparecer como se o
atendimento não tivesse salvado.


**A Recuperação do negociador (08/11/2026, o Derek: "um painel de fazer
recuperação que registre automático… um painel de ações do dia para o
negociador").** O André Ricardo colava cliente por cliente de uma
planilha no "Registrar" do Meu dia (24 linhas em 06/11). `TelaRecuperacao`
(Negociação → Recuperação, `?recurso=recuperacao` no `api/atendimento.js`)
lista os atendimentos DELE — pelo login ou pelo nome da meta, sem acento —
dos últimos 90 dias que não fecharam e ainda estão em jogo
(`RECUPERAVEIS`), com quantos contatos e o último, lidos da agenda. Três
listas: prometeu voltar e o dia chegou; para recuperar (sem contato há N
dias, quem nunca foi procurado primeiro); procurados hoje. **"Ligar" e
"WhatsApp" são o registro**: criam a linha Recuperação no Meu dia, com a
hora, ligada ao atendimento; um toque diz como foi (não atendeu, volta em
tal dia — status vai voltar e `volta_em` —, vendeu fora) e completa a
linha. O gerente escolhe de quem ver.

**A Recuperação virou abas (23/11/2026, o Derek: *"pouco prática… divisão sobre o que já foi contatado, o que não
foi, o que já foi reagendado"*).** Uma situação por vez, cada aba com a contagem: **Para hoje** (recuperação agendada
para hoje ou atrasada, e quem prometeu voltar hoje), **Nunca procurados**, **Já procurados** (é só ali que vale o "sem
contato há N dias"), **Reagendados** (recuperação ou volta marcada para depois — antes, quem tinha `volta_em` futura sem
recuperação agendada não aparecia em lista nenhuma) e **Feitos hoje**. Abre na primeira com gente; a busca procura
nome, carro, placa e telefone dentro da aba. A anotação conta como contato (o André Bruno, no mesmo dia): o "Anotar" escreve nas observações, não na agenda, e
quem tinha sido anotado seguia em "Nunca procurados"; agora a linha "[dd/mm hh:mm · Nome]" de depois do dia do
atendimento entra na conta. **A busca procura em todas as abas** (24/11/2026, o André Bruno: buscou o Rafael em "Nunca procurados", ele estava
em "Feitos hoje" e a tela dizia "ninguém ligou nem mandou mensagem"), e cada cartão diz em que aba está. **E o ⋯ de
cada linha de Atendimentos tem "Agendar recuperação"** (`AgendarRecuperacaoDoAtendimento`, o mesmo gesto da conversa). Quem está em Vendeu fora ou Fechado não aparece mais, nem com recuperação agendada
(antes ficava "atrasada" para sempre).

**Recuperar leads (0153, 12/11/2026, o Derek: *"uma ferramenta para os
negociadores fazerem recuperação de leads antigos que não foram trazidos à loja
… o gestor designe tais leads de tal período em tal fase para tal negociador…
dividir igualmente ou mais pra um do que pra outros"*).** Negociação → Recuperar
leads (`TelaRecuperarLeads`). O lead ganha um responsável (`recuperador_id`,
`recuperacao_em`, `recuperacao_lote`) — uma marca, não uma cópia: agendar ali
põe na agenda da pré-venda (com "agendado por" o negociador), a tentativa conta
no contador de ligações e a anotação vai às observações. O gerente distribui
(`DistribuirLeads`, `?recurso=lead&acao=recup-previa|recup-distribuir`): período
em que o lead ENTROU, fases do quadro (novo, agendar, contato futuro, não veio,
perdido), origens, só os sem dono, um teto; os pesos dividem (roda com pesos,
os novos e os velhos misturados entre todos). Ficam de fora quem já tem hora
marcada ou veio, quem não tem telefone e quem é de fora da região. **O filtro "Feitos" e o respaldo (03/12/2026, o Carlos pelo suporte: *"acrescentar os clientes feitos na lista… e
colocar os respaldos dos clientes"*).** "Feitos" lista quem já foi trabalhado depois da designação (o `procurado` da
0156), o mais recente primeiro, com quantos foram hoje. O cartão trabalhado mostra "✓ Feito em dd/mm hh:mm" e o
**respaldo**: a última anotação que não é o registro automático do toque ("ligou", "mandou WhatsApp" — `RX_TOQUE`);
sem ela, em laranja, "sem respaldo — anote abaixo o que o cliente disse".
**Veio é ter vindo à loja alguma vez**
(01/12/2026, o Derek: *"os que já vieram viram FLUXO e devem entrar na recuperação normal"*): lead com atendimento
ligado, ou cujo telefone (DDD + oito últimos) já teve atendimento, não é distribuído — a prévia diz quantos —, e o
que já estava designado assim some da lista e do placar. O que veio DEPOIS da designação, pelo agendamento da
recuperação, continua lá, como resultado. O negociador
trabalha na ordem: retornar hoje, nunca procurados, já procurados (o mais
antigo primeiro), retornos futuros; Ligar abre o discador do celular
(`tel:`), WhatsApp o wa.me — os dois contam a tentativa e deixam uma linha nas
anotações. O placar por pessoa: designados, a fazer, procurados, agendados,
vieram; "recolher" tira os que ainda não agendaram. **A fazer** é quem ninguém
trabalhou depois da designação (0156, `recuperacao_tocado_em`: ligar, WhatsApp,
anotar, agendar, retornar, sem chance, ou uma ligação registrada em qualquer
tela); **faltando** é quem ainda não agendou nem veio. Filtros na tela (todos, a
fazer, faltando, agendados, vieram, sem chance) e os recuperados em cima, com
cor e a prova: o horário e quem agendou, ou o dia em que veio e quem atendeu.

**A tela da sala — gestão à vista (0121, 08/11/2026, o Derek: "uma tela
dinâmica pra pendurar na sala… efeitos visuais quando alguém fecha um
carro, comemoração, pódio… configurável; as configurações no painel do
gestor e o link gerado por lá").** `tv.html` é estática e sem login, como
`assinar.html`: abre com `#t=<chave>` (no fragmento) e chama
`tv_painel(chave)` com a chave anônima de 20 em 20 s — função `security
definer` que devolve SÓ o agregado do mês (meta, feito, carros, fluxo e
conversão por negociador; os carros que entraram, com negociador e
modelo). A chave e a configuração ficam em `painel_tv` (uma linha, RLS do
gerente), editadas em Painel do gestor → **Tela da sala**
(`?recurso=tela-sala` no `api/perfil.js`): título, recado, pódio, R$ ou
só %, comemoração, som, duração, ordem e tema. Gerar link novo desliga o
antigo. "Fechou um carro" é o carro que **entrou no estoque** (o fechamento
põe o carro no pátio, decisão 23): cada entrada nova vira comemoração em
tela cheia (troféu, confete em canvas, fanfarra sintetizada — o navegador
pede um toque para liberar o som). A chave fica em texto, não em hash: o
gerente precisa copiar o link de novo depois de pendurar a TV, e o que ela
abre é número de vendas, não cadastro. **A agenda da semana (0123)** liga na mesma
configuração ("Mostrar a agenda da semana"): `tv_agenda(chave)` devolve os
agendamentos de segunda a sábado — dia, hora, carro, estado e quem agendou,
**sem o nome do cliente** —, e a TV mostra a contagem de cada dia e a lista
de hoje (no domingo, a semana que começa amanhã).

**O WhatsApp dos negociadores (0122, 08/11/2026, o Derek: "um número de
whats da loja que os negociadores possam conversar com os clientes e fique
registrado… anotações no atendimento daquele cliente… agendamentos de
recuperação a partir dali").** O número ganhou `uso`: comercial
(pré-venda, vira lead), operação (o adm) e **negociação** — não vira lead
(`comercial` falso) e não entra na caixa do adm (que agora filtra
`uso=operacao`; os avisos aos lojistas também). Negociação → WhatsApp é a
mesma `TelaConversas` com `negociacao`; dentro da conversa,
`AtendimentoDaConversa` acha o atendimento pelo telefone (DDD + oito
últimos, `?recurso=do-telefone`) e oferece: **Anotar** (vai para as
observações do atendimento com data e quem escreveu; a RLS deixa o dono e
o gerente), **Agendar recuperação** (ação planejada no Meu dia, tipo
recuperação, ligada ao atendimento, mais o `volta_em` e o status vai
voltar) e abrir o atendimento. Cada mensagem enviada já guarda quem mandou
(0112). **O voltar do navegador** volta a tela anterior do app
(`pushState` a cada troca de tela ou de atendimento aberto). A
Recuperação ganhou período livre (atalhos e de/até) e "sem contato há"
com qualquer número. **E cada cliente da Recuperação tem Anotar e Agendar
recuperação** (o Derek: "cadê as opções de recuperação que eu pedi?" —
eu as tinha posto só na conversa): a anotação vai às observações do
atendimento; o agendamento é a ação planejada no Meu dia, que a tela lê
de volta (`agendada`, no `?recurso=recuperacao`) e põe em primeiro lugar
no dia dela ("Recuperação agendada para hoje", com as atrasadas). Ligar
ou mandar WhatsApp para quem estava agendado marca a ação como feita. **E vira visita na agenda da loja** (o Derek: "o
agendamento que eu fiz não fica em agendamentos?"): `agendarVisitaDeRecuperacao`
cria (ou, reagendando, move) um lead de origem Recuperação no dia e na
hora, com o negociador e **ligado ao atendimento** (`lead.atendimento_id`)
— o "Chegou" abre o atendimento que já existe. **Com número de negociação
ligado, o WhatsApp da Recuperação abre a conversa do sistema** (Negociação
→ WhatsApp, pelo `alvo` com telefone, nome e mensagem: com conversa, abre
ela; sem conversa, abre a "nova conversa" preenchida); sem número, cai no
WhatsApp do aparelho. **E cada cliente mostra o que já se sabe**: da ficha
de trabalho (`negociacao_viva.ficha`, só os campos pelo caminho JSON) o
motivo, a objeção, quanto quer, a última rodada e as internas; e as
anotações, as três mais novas e "ver todas". **No Painel do gestor também**: o painel
lateral de qualquer aba traz `AnotacoesDoAtendimento` (lê do banco quando
a lista não trouxe as observações, e o gestor anota ali), e o cartão de
"Prometeram voltar" mostra as duas mais novas. **As anotações aparecem no
atendimento** (`AnotacoesDoAtendimento`, no topo de "O que já sabemos",
com campo para anotar ali). E o **`volta_em` nunca era gravado**: faltava
em `paraColunas` do `api/atendimento.js`, e o servidor o descartava calado
desde a 0036.

### 42. Assinatura eletrônica própria: o papel some do caminho

O Derek trouxe em 15/09/2026 a especificação do assinador que já roda
no ERP da Camisetas Já, escrita para ser reproduzida aqui. O objetivo
dele é direto: *"aí não precisamos imprimir"*.

**Três pilares, e só valem juntos.** Aceite expresso (cláusula no
documento + caixa de ciência), trilha de auditoria (quem, quando, de
onde, em quê, o desenho) e integridade (SHA-256 conferível por
qualquer pessoa). Trilha sem aceite prova que alguém clicou, não que
concordou; aceite sem hash não impede trocar o arquivo depois; hash
sem trilha prova que o arquivo não mudou e nada sobre quem assinou.

**O ZapSign fica, e só no contrato final de compra** — decisão do
Derek: "a validade é melhor". Todo o resto do caminho vai pelo
assinador próprio. **A cláusula só entra nos documentos que vão por
ele**: pô-la no contrato do ZapSign descreveria um procedimento que
não aconteceu. `ASSINAVEIS` é a lista — pré-contrato, termo de aceite
e check list. Autorização de cautelar não precisa, e os extratos são
folha de mesa, não instrumento: ninguém assina uma lista de propostas.

**A cláusula é texto jurídico, e a decisão 7 vale aqui inteira.** O
Derek autorizou acrescentá-la ("só adiciona a cláusula que dá validade
à assinatura digital"); o resto do contrato é o da casa e não foi
tocado. Ela mora em `CLAUSULA_ASSINATURA`, em um lugar só. **Documento
gerado antes de 15/09/2026 não a tem** — quem for mandar um antigo
para assinar gera de novo primeiro.

---

**Três fragilidades da especificação de origem foram corrigidas aqui,
e ela mesma pede isso.**

**O link tem token de verdade.** Lá a URL é `?orc=ORC-0123`,
sequencial: quem chutar um código abre o pedido de outra pessoa e pode
assiná-lo — o documento diz, com todas as letras, *"não copie para o
Vaapty"*. Aqui são 32 bytes aleatórios e o banco guarda **só o
SHA-256**, como senha. Vazamento do banco não entrega link nenhum, e
link perdido não se recupera: gera-se outro.

**O código de verificação nasce no servidor.** Lá o navegador sorteia
o próprio identificador. Quem é identificado por um número não pode
ser quem o escolhe.

**O IP é lido da requisição, nunca do corpo.** Evidência que a parte
interessada digita não é evidência. Cidade e UF vêm dos cabeçalhos da
borda da Vercel — conferido no ar: "Joinville, SC, BR".

**E a verificação pública mostra o mínimo.** Quem tem só o código vê o
documento mascarado (`123******09`), sem IP e sem o arquivo. No ERP de
origem o código sozinho abre o PDF inteiro e o IP completo.

---

**A chave de serviço não entra nisso, e essa foi a decisão de
arquitetura mais importante.** O signatário é um cliente sem login: o
caminho óbvio seria a `SUPABASE_SERVICE_KEY` — numa rota **pública**, o
que abriria a tabela `atendimento` inteira, com CPF e telefone de
cliente. Em vez disso, as três operações do público passam por funções
`security definer` estreitas (0048) que exigem o token do link. Mesmo
remédio da `marcar_contrato_assinado()` (0015) e da senha (0032).
**Quem trocar isso pela chave de serviço está desfazendo a decisão 9.**

**Não há PDF, e isso é decisão.** Gerar PDF no navegador pediria
html2canvas + jsPDF, e guardá-lo pediria a chave de serviço no
Storage. O que se assina e se hasheia é o **HTML do documento**, que já
é a fonte única (decisão 7) — e o hash do conteúdo é mais robusto que
o do PDF, que muda se a fonte ou a margem mudarem. O desenho da
assinatura viaja como PNG dentro das evidências.

**As duas páginas do público são arquivos ESTÁTICOS** (`assinar.html`,
`verificar.html`). O teto de 12 funções da Vercel está cheio; fossem
funções, estas telas não existiriam. **Quem as transformar em função
derruba o build inteiro.**

**O token vai no fragmento (`#t=`), não na query.** Fragmento não entra
em log de servidor, não entra em log de proxy e não viaja no cabeçalho
`Referer`. A página lê o `location.hash` e manda o token no corpo do
POST.

**Uso único garantido pela transação.** O `update … where usado_em is
null` só pega a linha uma vez: dois toques no botão, ou dois
aparelhos, produzem uma assinatura só. Conferido no ar — a segunda
tentativa volta "Este link não está mais válido".

**O CPF é validado pelos dígitos no navegador.** Documento inventado no
campo é a falha mais comum, e ela só aparece meses depois, quando
alguém precisa do papel.


### 43. A ficha vem do banco, e não só do aparelho

Um negociador preencheu um 206 no celular, abriu o mesmo atendimento no
computador e viu tudo em branco. Depois copiou a linha do CRM e ela
saiu pela metade.

**O dado não tinha se perdido.** Fui ao banco antes de teorizar: a
ficha estava inteira — chassi, câmbio, os quatro pneus, os opcionais,
FIPE e POR. O que faltava era alguém **ler de volta**: a tela montava a
ficha só do `localStorage`, que é por aparelho (decisão 10), e a linha
do CRM se monta da ficha da tela.

**E o susto escondia um risco maior.** Salvar do aparelho "vazio"
mandaria os campos em branco por cima do que já estava gravado —
`somenteEnviadas()` descarta a coluna que **não vem** no corpo, e vazio
vem. Era perda de dado esperando acontecer.

**`fichaDoVeiculo()` é o caminho de volta de `fichaParaBanco()`.**
**Quem acrescentar campo em um acrescenta no outro**, senão o campo
novo volta a viver só no aparelho.

**O banco preenche só o que está vazio na tela** (`mesclarFicha`). Quem
está com o cliente na frente e acabou de digitar o KM não pode ver o
número mudar sozinho porque o servidor tinha outro; quem abriu num
aparelho novo precisa da ficha inteira. As duas coisas cabem nessa
regra, e ela foi conferida com os dois casos.

**`fRef` é atualizada junto.** Ela é a versão autoritativa para o que
roda depois de um `await`; sem isso o primeiro salvamento mandaria de
novo a ficha velha e desfaria a leitura.

**A leitura falha em silêncio.** Sem rede o aparelho segue com o que
tem — travar o atendimento por causa de uma consulta seria pior que a
tela incompleta.

### 70. O Ano é um pré-balanço, e até set/2026 vale a planilha (0132)

O Derek, em 08/11/2026: a aba Ano mostra o resultado de cada mês, o gasto por área (os grupos 2–8 do
plano de contas, 0129), as retiradas dos sócios e quanto ficou na empresa ou saiu do lucro acumulado.
Os números até setembro de 2026 são os da planilha "Controle Financeiro Completo" (abas FLUXO DE CAIXA
2025 e 2026), carregados em `fin_historico` — **os valores não ficam no repositório**, só a tabela. O
mapeamento linha → grupo: Imposto e Royalties → 8; cautelar, despachante, cartório, comissão externa,
correio, outros custos, combustíveis, manutenção de veículos → 2; comissões, salários fixos, processos
trabalhistas, confraternizações, pró-labore, ajuda de custo, alimentação → 3; aluguel, água, energia,
telefone, faxineira, reformas → 4; marketing online, offline, feirão → 5; contabilidade, despesas internas,
cartão de crédito, sistemas, seguro, advogado, impressora, inesperadas, viagens → 6; empréstimo → 7.
Em todos os 21 meses, receita − grupos = o lucro da planilha. **Em 2025, de junho a dezembro, a
planilha lançou a distribuição aos sócios como despesa ("Pró-Labore … distribuição"); aqui ela é
retirada** — o resultado sobe, a retirada sobe igual, e o acumulado é o da planilha. O acumulado de
jan–mai/2025 não segue a regra (é como a planilha foi preenchida) e é respeitado. De outubro de 2026 em
diante, o sistema: o que passou no banco + os títulos em aberto da competência, por grupo; retiradas são
os lançamentos em categoria de retirada; acumulado = o do mês anterior + resultado − retiradas, partindo
dos R$ 62.643,23 de setembro (o último da planilha). `anoGestao` em `api/financeiro.js`; o Ano antigo
(por categoria) segue em `?recurso=ano-antigo`.

**Zero de área no sistema pode ser falta de lançamento, e a tela diz (18/11/2026).** O Derek viu
outubro com 7 Financeiro e 8 Impostos em 0,00. A conta estava certa: não havia lançamento nem título
com competência de outubro nesses grupos — o DAS de outubro vence em 20/11 e não existe ainda, o DAS
de setembro (pago 20/10) e a fatura BUSINESS de 15/10 estão com competência de setembro (mês da
planilha, que já os conta), e os juros do giro ("Juros Capital 16/48") estão em 9.07, fora do DRE. A
planilha é por competência (o aluguel e as retiradas de setembro pagos em outubro batem com ela), então
não há buraco na virada. O defeito era o 0,00 calado: `regras/ano.js` marca a área que teve valor nos
três meses da planilha antes do corte e não tem nada no mês do sistema, e a célula vira "sem
lançamento", com a média da planilha. **O resultado do mês não é estimado** — continua sem a área, e o
aviso diz isso. Teste: `node ferramentas-ano.js`. **O importador põe a competência no mês do
pagamento** (DAS, DARF e fatura do cartão são do mês anterior): quem lança corrige à mão, senão o
imposto de outubro cai em novembro.

### 71. Unir títulos num pagamento só, e o custo que vai para o carro (0134)

O Derek, em 08/11/2026, com o relatório de cautelares da TMH: as cautelares das negociações já estão
nos títulos do contrato (9.01), as que viraram custo não estão, e tudo é pago numa transferência só.
**A união é uma capa (`fin_uniao`), não um título novo**: os títulos de dentro (`uniao_id`) continuam
inteiros, cada um com a categoria, o carro e o item do contrato dele — por isso o DRE, a projeção e a
sincronização com o carro não mudam. Em Títulos financeiros marca-se os títulos a pagar (ou "marcar os
N da lista" depois de procurar "cautelar") e "Unir em um título": fornecedor, vencimento, o valor de cada
um corrigido pelo relatório (no título `custo:` do contrato, o valor novo vai para o `realizado` do custo
do carro, senão a sincronização devolveria o antigo; compra e venda não mudam aqui) e "+ item" para o
que não estava em título nenhum, com categoria ou carro. Pagar a união: "baixar" (todos de uma vez) ou
"vincular ao extrato", que é o `dividir` da Conciliação com os títulos dela. O casamento automático da
importação ignora quem está numa união.

**Custo do carro**: no título a pagar (aberto ou pago), "Atribuir ao carro" cria a linha de
`estoque_custo` — no pátio entra no custo, vendido entra na rentabilidade — e o título vira o item dela
(`custo:<id>`) em Negociação, fora do DRE: no carro e na categoria seria o mesmo dinheiro duas vezes.
`categoria_antes_id` guarda a de antes para "tirar do carro". **Na sincronização, só o título da COMPRA
marca o lado da compra como gerido** (era qualquer título não-venda): um custo atribuído à mão num carro
de antes do corte puxaria a compra e os custos de outubro.

### 72. Marketing, criativo por criativo (0135)

Área própria (gerente e financeiro): Visão geral, Criativos e Contas de anúncio. O anúncio de "clique
para o WhatsApp" vem em `wa_conversa.anuncio` (a ponte guarda o `referral` desde 26/09), e cada
conversa segue a MESMA corrente da pré-venda (lead, agendado, na loja, fechou, carro, margem) — em
`api/funil.js?recurso=marketing`, separada por anúncio. O investimento é o das contas 5 do financeiro,
ou o gasto da Meta quando a conta está conectada. **O token da Meta não volta ao navegador**:
`mkt_conexao` não tem leitura; o gerente grava por `mkt_conectar()` (o servidor confere o token na Meta
antes) e o servidor lê por `mkt_token()`. **O banco devolve no máximo 1.000 linhas por consulta**: a
primeira versão contou exatamente 1.000 conversas; as leituras do marketing vão em páginas.

Na mesma leva: a aba **Carros** do financeiro somava títulos em aberto (e cancelados) como pagos — o
título "Receber de…" do contrato (0119) dobrava o recebido (Siena MDX9I27, 26.500 de 13.250). Agora só
conta o que passou no banco, e clicar na linha mostra os lançamentos de cada número. A **agenda da TV**
(0136) mostra todos os horários do dia, com o estado de cada um (confirmou, veio?, veio, fechou, não
veio, remarcou, cancelou), e a letra encolhe até caber.

### 73. O cadastro da empresa (0137)

Gestão → Cadastro da empresa (gerente edita; financeiro vê): razão social, nome da unidade, CNPJ,
inscrições, endereço, contato, representante legal, conta para receber dos lojistas, o logo e os
documentos da unidade (contrato social, cartão CNPJ, alvará, certidões com validade). É a base para
vender o sistema a outras unidades: **os papéis leem daqui** — `emp()` e `logoEmpresa()` no
`index.html` — em vez do CNPJ e do endereço escritos à mão em nove lugares. Só os DADOS vêm do cadastro;
o texto das cláusulas continua o da casa (decisão 7). O que estiver vazio cai em `EMPRESA_PADRAO`, que
são os valores de até 09/11/2026 e os do cadastro inicial: os contratos saem idênticos (conferido
pedaço por pedaço) até alguém editar. O logo é guardado como data URL (até 500 KB), porque o papel
impresso o embute. Os documentos ficam no bucket privado em `empresa/`, por `api/foto.js?recurso=
empresa-anexo` (decisão 9: a linha pelo token, a chave só no Storage). A conta bancária do contrato do
lojista nasce do cadastro; o que o aparelho lembrou ainda manda.

### 74. Nota fiscal de serviço direto na API nacional (0138, 0139)

O Derek, em 09/11/2026: *"não dá pra criar a nossa própria PlugNotas?"*. Dá, porque Joinville emite só
pelo Emissor Nacional desde 20/07/2026 e todo município aderiu ao padrão nacional: uma API só. Financeiro →
Notas fiscais (rascunho → emitir → XML), a configuração fiscal em Cadastro da empresa, e o serviço é
intermediação de venda (`cTribNac` 100501, LC 116 item 10.05). **Só o ambiente de testes (produção
restrita) por enquanto** — a tela nem oferece produção até uma nota de teste ser aceita.

O que está em `regras/nfse.js`, conferido contra o XSD 1.01 oficial e o Anexo I (relatório de pesquisa
de 09/11/2026): a DPS 1.01 gerada **sem espaço entre as tags** (assim o texto já é a forma canônica);
Id `DPS` + cLocEmi(7) + 2 + CNPJ(14) + série(5) + nDPS(15); tpEmit 1; nDPS sem zero à esquerda; série
de software próprio 1–49999; dhEmi em −03:00 um minuto antes; totTrib pelo regime (não optante =
vTotTrib, ME/EPP = pTotTribSN, MEI = indTotTrib); sem pAliq (convênio ativo). **Assinatura: C14N
EXCLUSIVA, RSA-SHA256, SHA-256, só o certificado final no KeyInfo** — a inclusiva do manual de 2022 é
recusada (E0714). Assinada pelo WebCrypto do Worker, sem biblioteca; conferida à parte (o digest bate
com o `xmllint --exc-c14n` e o `openssl` verifica a assinatura). **O XSD oficial escreve os padrões com
`^…$`, e o libxml2 lê isso como literal**: para validar aqui, use uma cópia sem os dois sinais.

O envio é POST `{base}/nfse` com `{"dpsXmlGZipB64"}` por mTLS. **O certificado A1 nunca passa pelo banco
nem pelo navegador**: a chave e o certificado são segredos do Worker (`NFSE_KEY_PEM`, `NFSE_CERT_PEM`) e
a conexão é o binding `NFSE_MTLS` (mtls_certificates) — instalados por `worker/instalar-certificado-nfse.sh`,
que pede a senha no terminal. O número da DPS é reservado no banco (`nfse_reservar_numero`), por
ambiente; rejeitada não gasta número, e reenviar a mesma nota usa o mesmo número.

**Em aberto:** confirmar no primeiro envio o prefixo do endereço (`/API/SefinNacional` vs
`/SefinNacional`), os parâmetros de Joinville para 100501 (`/parametros_municipais/4209102/100501`), o
DANFSe (PDF) e o cancelamento.

**A primeira nota de teste foi aceita em 09/11/2026** (Gerson, R$ 1.000, NFS-e nº 1 na produção restrita),
depois de três descobertas que valem para quem mexer aqui:
- **O envio vai pelo container da ponte, não pelo fetch do Worker.** O servidor da Receita é IIS e pede o
  certificado por RENEGOCIAÇÃO TLS no meio da conexão; o fetch do Cloudflare não renegocia e devolvia
  "error code: 520" — até sem certificado. A rota `/nfse` do `servidor.mjs` faz o POST em Node (`viaPonte`, em
  `api/financeiro.js`), com a chave e o certificado que o ERP manda na chamada, sem gravar. O binding
  `NFSE_MTLS` ficou como reserva. Mexeu na ponte: empacotar, publicar e reiniciar o número do adm.
- **Os dois servidores estão em leiautes diferentes**: a produção restrita (SefinNacional 1.6) EXIGE `finNFSe`
  (0, regular) logo depois do `tpEmit`; a produção ainda o RECUSA (1ª nota de produção, 09/11/2026). Ele só vai
  com tpAmb = 2 — quando a produção migrar, a recusa dela vai pedir o campo, e é tirar a condição. O "Complemento" da rejeição diz qual elemento falhou —
  é guardado na nota; **E1235 sozinho não diz nada**. `?recurso=nfse&acao=diagnostico` testa a conexão.
- **`pTotTribSN` vai de 0 a 99,99**, e todo texto vai em Latin-1 (travessão e aspas curvas viram simples).
- **O PDF (DANFSe) é nosso**: a API da Receita que gerava o PDF foi suspensa em 03/08/2026 (NT 008 v1.02).
  `danfseHtml()` monta o documento a partir do `nfse_xml`, no modelo do Anexo I (A4, uma página, blocos na
  ordem, QR para `https://www.nfse.gov.br/ConsultaPublica/?tpc=1&chave=`, "NFS-e SEM VALIDADE JURÍDICA" em
  vermelho quando tpAmb = 2) e abre na janela de imprimir — "Salvar como PDF". Só imprime o que está no XML.
- **A nota sai para o CLIENTE que vendeu o carro, pela comissão** (o Derek com o contador, 09/11/2026). Os
  "Carros negociados" preenchem com o CPF e o endereço do atendimento e a `comissao_vaapty` do check list; a
  opção do lojista pela margem saiu da tela.
- **Cancelar** é o evento 101101 (`montarCancelamento`, Id `PRE` + chave + `101101`), assinado sobre o
  `infPedReg` e enviado a `/nfse/{chave}/eventos` pela mesma ponte. Recusado, a nota continua emitida e o
  motivo fica nos erros dela.

**O endereço do tomador se confere antes de emitir (23/11/2026, o Derek: uma nota foi recusada pelo endereço).**
Para CPF a tela escondia o endereço e ele ia assim mesmo, puxado do cadastro, com o município em Joinville quando
ninguém digitava o código IBGE — CEP de outra cidade com Joinville é recusa. Agora o bloco aparece sempre: o CEP
busca a cidade e o código IBGE (ViaCEP, `buscarCep`), a tela avisa quando a cidade do cadastro não é a do CEP ou a
rua difere, e salvar pede "Conferi o endereço com o cliente". O servidor (`rascunhoDe`) aceita o endereço inteiro
ou nenhum (CPF), nunca pela metade e nunca sem o código do município. Rascunho e recusada têm "corrigir" (PATCH,
mesmo número de DPS), e o "emitir" mostra o endereço com a cidade do CEP e barra o código que não bate.

**A publicação de 87efa60 subiu com a Action em verde e não foi servida** (09/11/2026): o `versao.txt`
ficou no commit anterior por mais de 15 minutos. Um commit vazio republicou e resolveu. Mais uma razão
para conferir o `versao.txt` depois de toda publicação.

### 75. O balanço patrimonial é o retrato de hoje, montado do que já existe

O Derek, em 09/11/2026: *"preciso de uma aba de balanço patrimonial no financeiro"*. Financeiro → fim
do mês → Balanço patrimonial (`FinBalanco`, `?recurso=balanco` em `api/financeiro.js`). **Nada se
digita ali**: ativo é o saldo de cada conta de banco e dinheiro (o mesmo corte da abertura, decisão 58),
os títulos a receber em aberto e os carros no pátio pelo custo de hoje (compra + custos, realizado ou
previsto — decisão 23; comissão de indicação não entra); passivo é os títulos a pagar em aberto
(separados em compra de carros, folha, retiradas e fornecedores), o saldo devedor dos cartões e conta
de banco negativa; o patrimônio líquido é a diferença. O carro entra pelo custo inteiro e o que falta
pagar ao cliente está no passivo pelo título da compra (0119), então os dois se compensam.

**Só hoje, não uma data passada**: título em aberto não guarda quando esteve em aberto, e o balanço
de uma data antiga sairia inventado. **O que não entra, e a tela diz**: imobilizado, empréstimo sem
título, e o que lojistas devem de vendas anteriores a 01/11/2026 (sem título). "Comparar com o lucro
acumulado da aba Ano" lê o Ano sob demanda — a diferença é o que falta classificar ou lançar.

**O cadastro manual (0140, no mesmo dia, o Derek: *"faz o cadastro manual de imobilizado e
empréstimos"*).** `fin_patrimonio`, editado embaixo do próprio balanço (`CadastroPatrimonio`,
`?recurso=patrimonio`): imobilizado, outro ativo, empréstimo e outra obrigação. **O imobilizado com vida
útil deprecia sozinho**, em linha reta desde o mês de aquisição até zero (`valorNoBalanco`); sem vida
útil, vale o valor de hoje digitado. **O empréstimo vale o saldo devedor digitado, fora das parcelas que
já estão em Títulos financeiros** — essas o balanço já conta em "a pagar", e a tela avisa. Desativar
tira do balanço sem apagar (quitou, vendeu). Sem a tabela, o balanço continua de pé e diz que falta a
migração.

**A compra provisória (0141, no mesmo dia).** O Balanço acusou 4 carros "sem valor de compra"; dois
eram o carro em que a quitação levou tudo (Palio MGG1E91, Toro RMT1I81 — o custo é a quitação, e a
compra zero está certa: o aviso agora só pega compra zero **e** custo zero). Os outros dois (Pajero
IWG8C85, Mobi TDF2A27) tinham o check list vazio: o Derek mandou pôr o valor fechado da negociação,
provisório, com alerta. `estoque.compra_provisoria` marca isso: nasce quando o carro entra sem o
líquido ao cliente nem conta no check list (`entrarAoFechar` e a entrada à mão), e sai sozinha quando o
check list é preenchido (`puxarDoChecklist`: o líquido entra no lugar, mesmo zero) ou quando alguém
digita a compra. `AvisoComprasProvisorias` mostra os carros em Atendimentos (o negociador vê os dele, a
gestão vê todos, com "abrir") e nas Pendências do financeiro; o Estoque e o Balanço marcam "provisório".

### 76. Investidores e sócios, e centros de custo (0158)

O Derek, em 16/11/2026: *"estamos pegando dinheiro a juros de alguns investidores… com cada um combinamos
uma taxa de juros mensal… tem que lançar no DRE e na contas a pagar o valor dos juros no dia que ele faz
aniversário. No caso do dinheiro do sócio, a mesma coisa… só que é mais dinâmico, tem mais entra e sai… computa
o dinheiro que tinha no final do mês"*. Financeiro → fim do mês → **Investidores** (`FinInvestidores`,
`?recurso=investidor` no `api/financeiro.js`) e Financeiro → cadastros → **Centros de custo** (`FinCentros`).

**O saldo de cada um não é digitado**: saldo inicial (com data) + as linhas efetivadas com o investidor na conta
**9.10 Capital de investidores e sócios** (`pede_investidor`, fora do DRE). Aporte e resgate entram pela
**conciliação**: na linha do extrato, a conta 9.10 pede o investidor (crédito = aporte, débito = resgate); com o
CPF/CNPJ no cadastro, a importação já reconhece.

**Os juros, por pessoa — pagos ou capitalizados** (`juros_modo`):
- **investidor**: no dia do aniversário, sobre o **menor saldo** entre o aniversário anterior e este (dinheiro
  que ficou o mês inteiro; aporte no meio do mês rende a partir do aniversário seguinte; quem começou depois do
  aniversário anterior não ganha o primeiro mês);
- **sócio**: sobre o saldo do **último dia do mês**; o título vence no dia escolhido do mês seguinte.
- "pago" vira **título a pagar em 7.01 Juros** (vencimento no aniversário); "soma ao saldo" vira um **par de
  linhas** na conta interna "Juros capitalizados" (`tipo = 'interna'`, inativa): débito em Juros (DRE) e crédito
  no Capital (saldo dele) — o caixa não se mexe e o saldo da conta interna é sempre zero.

**A conta mora no banco** (`fin_investidores_mes`, `fin_inv_juros_de`, `fin_juros_gerar`), para a tela e o cron
lerem a mesma regra. **Os juros nascem sozinhos**: o `scheduled` do Worker chama `fin_juros_gerar` (mês atual e
anterior, duas vezes por hora, com o IA_SEGREDO); o botão da tela gera na hora o que já venceu. Um juro por
pessoa por mês: a guarda olha a linha em 7.01 com o investidor na competência (inclusive o título ligado ao
extrato, que fica cancelado com `extrato_id`).

**A competência do juro não se troca (0193, 01/12/2026).** O juro de novembro do Derek nasceu certo (competência
11, vence 05/12), alguém o passou para 12/2026 porque é pago em dezembro, e o cron, procurando o de novembro pela
competência, gerou outro — R$ 2.900 em dobro (o a mais foi cancelado). Um gatilho recusa a troca de competência em
linha com origem `juros_investidor`/`juros_capitalizado`; quando ele é pago se muda pelo vencimento. E a
Conciliação não mostrava o seletor de investidor: a lista não trazia `pede_investidor` da categoria. O investidor
sem CPF no cadastro (Zilma, Kleiton) não é reconhecido sozinho no extrato.

**Centro de custo no financeiro inteiro**: `fin_lancamento.centro_custo_id` (e `fin_conta_fixa`, que passa ao
título). Escolhe-se no título, na linha da conciliação (seletor pequeno sob a descrição) e na conta fixa; a linha
com investidor herda o centro dele (gatilho). O **DRE filtra por centro** (`?centro=<id>|sem`): com filtro, só as
linhas daquele centro, sem a rentabilidade dos carros e sem a projeção de folha e contas fixas. O investidor e o
centro passam adiante em todo caminho do título (importação, ligar, parcial, série, divisão).

**No Balanço**, "Investidores e sócios" é passivo (o saldo de cada um) e os juros em aberto têm grupo próprio.

### 77. Consignação: o termo, o status e o Estoque (0159)

O Derek, em 16/11/2026, com a folha "TERMO DE CONSIGNAÇÃO DE VEÍCULO": *"pra quando os negociadores quiserem
consignar os carros dos clientes. Precisa estar na fase de negociação. E pra colocar status consignado tem que
ter esse termo… os carros consignados devem aparecer no estoque, de maneira separada, com uma cor diferente…
e também pra tirar carros que não estão consignados mais"*.

- **O termo** (`termoConsignacao`) é a folha transcrita palavra por palavra (decisão 7 — inclusive o
  "inicialmente" repetido); as lacunas saem preenchidas (nome, CPF, carro, placa, RENAVAM, valor estimado com
  extenso, prazo, data). **Assina-se na caneta ou digitalmente** (o Derek: *"assinatura digital ou caneta"*): leva
  a `CLAUSULA_ASSINATURA` e está em `ASSINAVEIS`, com o "mandar assinar" ao lado do termo impresso. Bloco
  "Consignar o carro" na Negociação, com valor estimado e prazo (`f.consigValor`, `f.consigDias`).
- **Imprimir grava no atendimento** `consignado_em`, `consignado_valor`, `consignado_dias` e `consignado_ate`
  (`?recurso=consignacao`). **Sem `consignado_em`, o status Consignado é recusado** no PATCH e no "encerrar"
  (409). Os que já estavam em Consignado antes ganharam `consignado_em`.
- **No Estoque** (`ConsignadosNoEstoque`), em azul e à parte do pátio: os atendimentos em Consignado, com carro,
  cliente, negociador, valor estimado (com `*` quando é só a pretensão), FIPE e prazo (laranja quando venceu), e
  o **potencial de venda** somado. Não são da loja: ficam fora do custo do pátio. "Não está mais consignado"
  muda o status (e grava `consignado_fim_em`); "Fechado" segue o caminho de sempre até o estoque.

**As fotos do carro no Estoque** (16/11/2026, o Derek: *"péssima visualização… não dá pra abrir nem navegar…
nem baixar"*): `GaleriaFotos` em tela cheia, a imagem inteira, setas, teclado, arrastar com o dedo e a fila de
miniaturas; "baixar" em cada foto e "Baixar todas" num .zip (JSZip do cdnjs, só na hora; sem ele, uma a uma),
no Estoque e no bloco de Fotos do atendimento (toque na foto abre),
com a placa no nome do arquivo.

**A desistência tem papel (0160, 16/11/2026, o Derek mandou as duas folhas do Valdivino, Toro RNJ2E29).** No
"Cancelar com multa" (Fechamento) saem o **Termo de desistência unilateral** (`termoDesistencia`) e a **Nota
promissória** da multa (`notaPromissoria`, com o valor da multa daqui e o extenso), transcritos palavra por
palavra (decisão 7); a empresa vem do cadastro (decisão 73) — a folha dizia "Vaapty Intermediação de Vendas
Joinville Ltda". Imprimem-se antes ou depois de registrar a multa, e entram no registro de documentos. **Na
caneta ou digital** (levam a `CLAUSULA_ASSINATURA`, estão em `ASSINAVEIS`, com o "mandar assinar" ao lado). **Desde
o primeiro termo de aceite**: o "Cliente desistiu?" aparece na Negociação (só os papéis, `soPapeis`) e no Fechamento;
quem não é gerente nem financeiro imprime os papéis, mas registrar a multa continua deles.

**O check list do negociador era recusado do 2º salvamento em diante (16/11/2026).** Depois de gravar, ele volta
do banco com os `adm_*` (falsos), a tela os mandava de volta e o `api/checklist.js` recusava a gravação inteira
("A conferência é da tela do administrativo") — banco, PIX e itens do Pedro Ramos (MBD6025) se perderam assim.
Gerente e adm nunca viam. Agora os `adm_*` de quem não é adm são descartados e o resto grava.

### 78. Suporte e melhorias: o pedido sai de qualquer tela, com o print riscado (0162)

O Derek, em 19/11/2026: *"um botão no sistema, no cantinho, que aparece em qualquer tela… tira um print da tela, a
pessoa pode desenhar com um lapisinho onde é o problema e escrever um texto"* — e a fila é para um agente: *"faz todas
as melhorias que forem bugs ou coisas que precisa resolver, e me consulta quando for alguma mudança grande"*.

- **O botão é a aba "? Suporte" na borda direita, no meio da altura** (`BotaoSuporte`), em toda tela e também com um
  atendimento aberto. O canto de baixo já é dos lembretes. O print é o html2canvas (cdnjs, só no clique), sem a própria
  aba; imagem de fora que "suja" o print sai dele. Sem print, vai só o texto.
- **A janela** (`JanelaSuporte`): problema ou sugestão, o lápis em três cores com desfazer e limpar, o texto, e "meus
  pedidos" — cada um vê a situação e a resposta dos seus.
- **`suporte_pedido`**: quem pediu (só como si mesmo), a tela, o print em `documentos-veiculo/suporte/`, a SITUAÇÃO
  (novo, em andamento, esperando o Derek, resolvido, não vai ser feito) e a CLASSE (bug, pequena, grande). Gravar e ler
  passam por `api/foto.js?recurso=suporte` (a linha pelo token, a chave só no Storage, decisão 9). O gerente lê todos e
  responde em Gestão → **Suporte e melhorias** (`TelaSuporte`).
- **O agente**: bug e mudança pequena ele resolve e marca "resolvido" com o commit (`commit_feito`) e uma resposta;
  mudança grande vai para "esperando o Derek" com a proposta escrita na resposta, e só anda com o ok dele.

### 79. Shinkai ERP: um banco só para a rede, e a franquia em toda tabela (0166)

O Derek, em 23/11/2026: o ERP vira o produto do Shinkai, em **erp.shinkai.com.br**, e o banco é **um só** — o
Supabase deste ERP. O banco do Shinkai (do Mateus) migra para cá e a plataforma dele passa a usar este banco; o
Shinkai continua no ar. Eu recomendei um banco por franquia (o sistema foi escrito para uma loja só); ele escolheu o
banco único sabendo do custo.

**A marca** (fase 1): título, entrada, logotipo e recado de acesso dizem "Shinkai ERP". Contratos, recibos, DUT e
mensagens a clientes continuam da Vaapty — são da franquia, e o texto jurídico não muda (decisão 7). **O domínio**
está na conta Cloudflare do Mateus: um Worker de repasse lá (`workers/repasse-shinkai/index.js`, não publicado
daqui) chama o nosso, e manda o IP e a cidade de quem acessa em `x-erp-ip`/`x-erp-geo` — evidência da assinatura
(decisão 42). O `worker/index.js` só acredita neles com `ERP_PROXY_SEGREDO`; sem o segredo, apaga os dois.

**A franquia (0166), primeiro passo, só aditivo:** tabela `franquia` com a Vaapty Joinville de id fixo
`00000000-0000-0000-0000-000000000001`; TODA tabela do public tem `franquia_id` NOT NULL com padrão Joinville
(insert que não diz a franquia cai lá, que é a verdade hoje) e índice; `minha_franquia()` lê do perfil. Rodada em
23/11/2026: 82 tabelas, todas em Joinville, o ERP abriu igual. **Tabela nova nasce com `franquia_id`** — o padrão
não vale para tabela criada depois da 0166.

**O que falta, e é onde mora o risco:** as regras de acesso por franquia (cada política com `franquia_id =
minha_franquia()`), as funções security definer (que passam por cima da RLS e precisam filtrar sozinhas), os índices
únicos e numerações por ano por franquia, os "uma linha só" (`config_loja`, `painel_tv`, cadastro da empresa), e o
padrão da coluna virar `minha_franquia()`. Cada etapa se testa com uma SEGUNDA franquia fictícia, simulando o login
de cada papel (como na auditoria da decisão 9), antes de publicar. **A 0167 (uma política RESTRITIVA
`franquia_isola` por tabela) passou no ensaio e foi desfeita no ar em 23/11/2026**: as Pendências do financeiro
estouraram o tempo, porque `minha_franquia()` consulta `perfil` e, dentro das subconsultas correlacionadas da
`fin_pendencias`, roda por linha. Volta só com a franquia lida barata (no JWT, por Custom Access Token Hook, ou
guardada na transação) e com a `fin_pendencias` medida como gerente antes.

**A franquia vai no login desde 23/11/2026 (0168).** `custom_access_token_hook` põe `franquia_id` nas claims de todo
login emitido ou renovado (ligado em Authentication → Auth Hooks → Customize Access Token); quem não tem perfil sai
sem a claim. `minha_franquia()` lê o login primeiro e só cai no `perfil` para token antigo. O gancho nunca derruba o
login (erro vira login sem a claim). Conferido: o login renovado traz a franquia e o ERP abre normal. **A separação
ainda NÃO está ligada.** Ensaio da 0169 (política restritiva lendo `auth.jwt()`), desfeito no fim, como gerente:
`fin_pendencias` 0,8 s sem a regra e 2,5 s com ela — e os MESMOS 2,5 s com a franquia escrita fixa na regra. Ou seja,
ler o login não custa nada; os 1,7 s a mais vêm de a regra existir (o plano das subconsultas muda). Antes de ligar:
achar esse custo (EXPLAIN das consultas da `fin_pendencias` com e sem a regra; suspeita: o índice `<t>_franquia_idx`,
que tem um valor só, atraindo o planejador) e medir as outras telas pesadas (DRE, Rentabilidade, funil). O ensaio
precisa de `set local lock_timeout`/`statement_timeout` curtos: criar política trava a tabela, e o primeiro ensaio
sem eles deu impasse de travas com o ERP em uso.

**A separação está ligada desde 23/11/2026 (0169), e a causa era o índice.** O ensaio seguinte isolou: regra nas 7
tabelas do financeiro, 2.486 ms; a mesma regra sem os `<t>_franquia_idx`, 603 ms (sem regra, 592). Com um valor só na
coluna, o índice não separa nada e a regra o oferecia ao planejador no lugar dos bons. A 0169 apaga os 82 índices e
põe `franquia_isola` (restritiva, `authenticated`, franquia do login com o `perfil` de reserva) em todas as tabelas.
Medido antes/depois, em ms, com a regra em tudo: Pendências 578→607, DRE 45→46, atendimentos 27→26, estoque 118→72,
leads 87→73, mensagens de 30 dias 1.485→1.500. Conferido no ar: 82 políticas, 0 índices, o gerente vê os 822
atendimentos, um login de outra franquia vê 0, e as telas abrem. **Quando houver a segunda franquia, o índice volta
COMPOSTO onde a consulta pedir** — nunca a coluna sozinha. **À parte, e anterior à regra:** `fin_pendencias` leva
0,6 s no editor e ~2,5 s pela API (`/rest/v1/rpc`), com ou sem a regra (medido tirando-a das 7 tabelas por um
minuto); e as mensagens de 30 dias levam 1,5 s. São lentidões que já existiam.

**As funções que um usuário logado chama separam a franquia (0170, 23/11/2026).** São 81 `security definer` no
banco; 20 eram chamadas por quem está logado e liam ou mexiam em dado de qualquer franquia. As listas filtram pela
franquia de quem chama (`agenda_ultimo_sinal`, `negociadores_com_login`, `wa_procurar`, `fin_investidores_mes`,
`mkt_estado`, `mkt_token`); as que agem por id recusam registro de outra franquia (`ia_estado_conversa`,
`gravar_resumo_ia`, `marcar_feedback_lido`, `fila_estornar`, `fila_penalizar`, `fila_repassar`,
`nfse_reservar_numero`, `renomear_pessoa`, `unificar_atendimentos`); a tela da sala (`tv_painel`, `tv_agenda`) lê só
a franquia do painel; e `mkt_conexao` passou a ter chave (franquia, plataforma). **Sete delas estavam no banco mais
novas que o repositório**: a 0170 partiu do corpo do banco (`pg_get_functiondef`), não do arquivo — quem reescrever
função lê o banco antes. Ensaiado e conferido no ar: Joinville vê o mesmo de antes, outra franquia vê zero e não
junta atendimentos de Joinville. **Mensagem com acento no SQL colado vai em `U&''`** (e no `raise`, como
`raise exception '%', U&'...'`): o editor do painel estraga acento colado. **O que se grava sem login herda a franquia do registro pai (0172, 23/11/2026).** A ponte, a IA, o cron e as
páginas públicas não têm login, e o padrão da coluna caía sempre em Joinville. O gatilho `herdar_franquia` (61 tabelas,
montado das chaves estrangeiras do catálogo) dá à linha nova a franquia do primeiro pai preenchido — `perfil` por
último — e a guarda na transação (`app.franquia`): o lead que a `wa_receber` cria depois da mensagem nasce na franquia
do número. Com login, ele não faz nada, e `minha_franquia()` só lê `app.franquia` sem login, para ninguém logado trocar
de franquia por ela. A pessoa do "+ Adicionar pessoa" nasce na franquia do gerente (`app_metadata.franquia_id`, que o
`ao_criar_usuario` lê e só a chave de serviço grava). **Tabela nova com chave para outra tabela de franquia roda o
laço da 0172 de novo**, senão o que o servidor gravar nela cai em Joinville. Ensaiado com uma franquia de teste:
conversa, mensagem e lead sem login nasceram nela; logado, Joinville.

**Cada franquia numera o seu (0173, 23/11/2026).** Recibo (`proximo_recibo` e o único em franquia, ano e número),
pedido de DUT e nota fiscal (o contador do cadastro da empresa DA franquia; sem cadastro, o recado em vez do número)
contam dentro da franquia. O DUT vem do formulário público, que não tem login: a franquia vai no link, `dut.html?f=<slug>`
(`franquia_do_slug`); sem o `f`, Joinville — os links que já circulam —, e slug que não existe é recusado, nunca cai
em Joinville. A consulta do protocolo procura dentro da franquia do link: DUT-2026-0001 existe em cada loja. **Os
links que o ERP monta levam o `f` (0176, 23/11/2026)**: o do DUT nas boas-vindas, na transferência imediata, no
aviso de pronto ou de falta (`lojaDoToken`, pela franquia do login), no lembrete do cron (`lojista_aviso_proximo`
devolve `loja`, a do carro) e no botão WhatsApp de Transferências; e o do Trabalhe conosco (`rhLink`). A tela sabe a
loja pelo `/api/perfil` (`loja`, guardada em `LOJA.slug`). **Link público novo leva o `f` do mesmo jeito.**

**Configuração da loja, tela da sala e cadastro da empresa: uma linha por franquia (0175, 23/11/2026).** As três eram
"uma linha só" (`id = 1` com check). Agora a chave é `franquia_id` (único; o `id` ganhou sequência e Joinville segue 1):
o servidor lê a linha que a RLS mostra (`limit=1`, nunca mais `id=eq.1`) e grava com `on_conflict=franquia_id`, sem
`id` no corpo; PATCH vai com `id=gt.0`, e a RLS limita à franquia do login. Sem login, cada função lê a da franquia do
registro: `ia_contexto` e `wa_lead_avanca` a da conversa, `tv_painel` e `tv_agenda` a do token do link, e
`lojista_aviso_proximo` a do carro (o interruptor e o número do adm de cada franquia). Franquia nova nasce com a
`config_loja` de fábrica (gatilho `franquia_nasce_config`); `empresa` e `painel_tv` nascem quando o gerente salva.
**Quem escrever leitura nova dessas tabelas não usa `id=eq.1`** — com duas franquias, isso lê a de Joinville.

**Lojista do Shinkai terá conta neste Auth**:
nenhuma regra pode tratar "está logado" como "é da equipe" — `e_equipe()` (perfil ativo) é a régua.

### 80. RH: captar, organizar e reter talentos (0174)

O Derek, em 23/11/2026: *"um módulo para RH. O objetivo é captar os talentos, currículos, responder teste DISC,
procurar pessoas interessadas em trabalhar na Vaapty Joinville, organizar e reter esses talentos."* Área própria
**RH** (gerente e quem tem a marca **RH** em Equipe, `perfil.rh`, `e_rh()`): Candidatos (quadro por etapa, arrastar),
Vagas, Divulgar e buscar, Banco de talentos e Retenção (`TelaRH aba=`).

- **A pessoa se candidata sozinha em `trabalhe.html`** (estática, sem login, como o DUT): vagas abertas e publicadas,
  formulário com consentimento LGPD, currículo (PDF, Word ou foto — o bucket passou a aceitar .doc/.docx) e o teste
  DISC em seguida. Tudo por funções estreitas da 0174 (`rh_candidatar`, `rh_disc_gravar`, `rh_anexar`, `rh_token`) e
  token em hash de duas horas; o arquivo sobe pelo `api/foto.js?recurso=rh-curriculo` (decisão 9). O mesmo telefone
  (DDD + oito últimos, `rh_chave_fone`) ou e-mail não vira outra pessoa: atualiza e volta para "novo".
  `?vaga=`, `?o=<canal>`, `?ind=<nome>` e `?f=<loja>` no link; `#t=<token>` abre só o teste (link de 7 dias que o RH
  manda pelo WhatsApp).
- **O DISC é nosso** (`regras/disc.js`): 24 linhas de quatro palavras, escolha forçada (mais/menos), nota 0–100 por
  fator, perfil = o maior (+ o segundo se estiver a até 8 pontos e acima de 55). O modelo de Marston é público; os
  questionários comerciais não — **não copie nenhum**. As respostas ficam guardadas pelo índice da linha: acrescente
  linha no fim, nunca troque a ordem. É indicador de estilo, não laudo — a tela diz isso. A vaga pode dizer o perfil
  que costuma dar certo (`perfil_disc`) e o cartão mostra a aderência.
- **Procurar gente** é link pronto, não raspagem (decisão 8): link por canal (a origem diz onde vale divulgar), link
  de indicação com o nome de quem indica, busca ativa no LinkedIn/Google/Facebook/Instagram/Indeed, e a tabela "de
  onde vem quem dá certo". O achado na busca entra por "+ Cadastrar pessoa" (origem busca ativa).
- **"Não seguiu" e "desistiu" pedem o motivo** (o servidor recusa sem). Apagar a pessoa (LGPD) leva os arquivos do
  bucket antes da linha (`DELETE /api/foto?recurso=rh-anexo&candidato_id=`).
- **A retenção lê a ficha do colaborador (0079) pela `rh_equipe()`** — só nome, função, telefone e datas; CPF e conta
  continuam do financeiro. Por pessoa: tempo de casa, experiência de 45/90 dias, marcos de 3/6/12 meses, conversas
  1:1, pulso (humor), eNPS, risco de saída e próxima conversa (`rh_acompanhamento`), com alertas (30 dias sem
  conversa, risco alto, humor baixo). O DISC de quem já está na casa vira uma linha do RH ligada à ficha (etapa
  contratado, origem colaborador). No alto: eNPS da equipe, tempo médio de casa e saídas em 12 meses.
- **O servidor mora em `rh/servidor.js`**, chamado pelo `api/perfil.js` (`?recurso=rh` e `?recurso=rh-publico`):
  dentro de `api/` seria a 13ª função.
- **O que não existe ainda:** contratar não cria o login nem a ficha (a tela manda para Equipe → "+ Adicionar
  pessoa"); entrevista não vai para agenda nenhuma; o link do Trabalhe conosco não leva o `?f=` da franquia.
- **O formulário completo (0175, 23/11/2026, o Derek: *"precisa ter o formulário para os candidatos preencherem
  certinho, pra poder divulgar nas vagas"*).** Quatro blocos (dados, perfil, experiência, para terminar), com
  perguntas fechadas em botões — escolaridade, CNH, carro próprio, experiência em vendas e com carros, se trabalha
  hoje, quando começa, sábado — e as obrigatórias barram o envio dizendo o que falta. Cada vaga pode ter perguntas
  próprias (`rh_vaga.perguntas`: texto, escrita ou sim/não, obrigatória). As respostas ficam em
  `rh_candidato.respostas` como {p, r} — a pergunta como a pessoa leu — e aparecem na ficha do candidato. O link de
  uma vaga (`/trabalhe?vaga=`) abre com a vaga em destaque. O rascunho fica no aparelho até enviar.
- **O "Divulgar e buscar" é por vaga** (o Derek: *"não parece estar funcionando bem"* — eram seis links cortados e
  iguais na tela). Escolhe-se a vaga; o link aparece inteiro; cada canal (WhatsApp, Instagram, Facebook, LinkedIn,
  sites de vagas) tem o texto pronto com o link próprio e o botão que abre onde publicar.

### 81. Venda a particular: o vendedor, a vitrine e a ficha (0186)

O Derek, em 30/11/2026: um cargo novo, **VENDEDOR**, que vende a pessoa física; todos os carros do estoque à venda
para particular, com preço próprio (editável no ERP e no Shinkai); os carros fora do estoque — consignado primeiro —
só com aprovação e preço do gerente; e "passar ficha" ao correspondente bancário. Escolhas dele no mesmo dia: o
vendedor trabalha no ERP **e** no Shinkai; a ficha vai por **WhatsApp**; o preço particular é **sempre maior** que o
de lojista; carro do pátio sem preço aparece como **"preço a definir"**.

- **O papel é `vendedor`** (enum da 0004), comparado como texto nas funções (`e_vendedor()`): valor novo de enum não
  se usa na transação em que nasce. Ele vê só o Meu dia e a área **Venda a particular** (`destinosPara`), e abre
  nela; na Equipe é o setor "Venda a particular".
- **O banco barra o vendedor** (`fora_vendedor`, restritiva, em atendimento, estoque, custo, comprador, check list,
  documento, anexo, proposta, lead e conversas): ele não lê custo, margem, dono do consignado nem CPF de quem vendeu.
  A vitrine chega a ele por `particular_vitrine()`, que devolve só o que se mostra ao cliente — e o preço de lojista
  só para quem não é vendedor. As fotos continuam abertas (o `foto` não tem a regra). Conferido em 30/11/2026 com um
  vendedor simulado numa transação desfeita: 0 atendimentos, 0 estoque, 0 custo, 0 mensagens, 30 carros na vitrine
  sem preço de lojista; a lista de atendimentos do gerente seguiu em ~30 ms. **Tabela nova com dado de cliente ou de
  custo entra na lista do `fora_vendedor`.**
- **O preço particular** é `estoque.preco_particular` (histórico em `precos_particular`: de, para, em, por, origem
  erp|shinkai) para o pátio, e `vitrine_particular.preco` para o de fora. Muda **só** por `particular_preco()`, que
  recusa valor menor ou igual ao de lojista (`preco_pedido`; fora do estoque, o `preco_pedido`/`valor_por` da ficha) —
  a regra mora no banco para valer também quando o Shinkai mudar o preço. Muda: o gerente sempre; o vendedor no carro
  do pátio.
- **Fora do estoque** (`vitrine_particular`, um por atendimento): o gerente procura (vazio = os consignados) e põe;
  com preço, já entra aprovado; sem, fica pendente. Aprovar exige preço; recusar e tirar pedem o motivo.
- **A ficha de financiamento** (`ficha_financiamento`, `_doc`): carro, valor, entrada, prazo, o comprador em `dados`
  (nome, CPF validado, nascimento, mãe, endereço com o CEP, profissão, renda…) e os documentos (CNH, comprovante de
  residência e de renda, em `documentos-veiculo/financiamento/`, pela ordem da decisão 9). Só quem fez e o gerente a
  leem. **Só sai com o consentimento do cliente gravado** (hora e frase, `CONSENTIMENTO_FICHA`) e com o correspondente
  cadastrado (`config_loja.correspondente_*`, o gerente edita em Fichas). Sai pelo número do adm
  (`mandarPeloAdm`): o texto e depois cada documento; o andamento (em análise, aprovada, recusada, banco, resposta)
  se marca na ficha.
- **No Shinkai**: o carro do pátio enviado leva `venda_particular: true` e `preco_particular`. **São campos novos para
  o Mateus** — até a API dele ler, são ignorados lá (decisão 46). A tela do vendedor no Shinkai, os carros de fora do
  estoque lá e a volta do preço mudado no Shinkai (que deve chamar `particular_preco(..., 'shinkai')`) são a fase 2,
  dele.
- **Ainda não existe**: a venda a particular fechada no ERP (comprador pessoa física, contrato próprio,
  rentabilidade), o acerto do consignado vendido (o dinheiro é do dono) e a comissão do vendedor no combinado.

**A ficha técnica na vitrine (0194, 03/12/2026, o Cristiano pelo suporte e o Derek: *"sem informações importantes,
como se o carro tem leilão"*).** `particular_vitrine()` passou a devolver leilão/sinistro, GNV, os quatro pneus, gastos,
pontos fortes, ressalvas, lataria e mecânica (as observações internas continuam fora, decisão 2). O cartão mostra
"Tem / Sem leilão / sinistro" sempre, e o resto atrás de "ficha técnica" (`FichaTecnicaPart`); carro sem ficha
preenchida diz "ficha do carro incompleta" em vez de parecer sem leilão. A página pública do anúncio não mudou.

**O CRLV do carro para o vendedor (0195, 03/12/2026, o Derek: *"preciso que o vendedor tenha acesso ao CRLV do veículo
pra poder passar ficha"*).** O CRLV mora no `anexo` do atendimento de compra, que o vendedor não lê (`fora_vendedor`).
`particular_crlv(estoque, vitrine)` abre SÓ o CRLV, e só de carro que está na vitrine (pátio, ou fora do estoque
aprovado/pendente), na franquia do login; o `api/foto.js` assina o link depois (`crlvDaVitrine`,
`?recurso=crlv-particular`, a ordem da decisão 9). O cartão da vitrine tem o botão "CRLV", e a ficha de financiamento
traz o CRLV do carro na lista de documentos ("do carro · vai junto") e o manda ao correspondente com os outros. Sem CRLV
anexado (11 dos 28 do pátio em 03/12/2026), a tela diz para anexar na ficha ou pedir ao administrativo.

**O CRM dos clientes particulares (0187, no mesmo dia, o Derek: *"um controle pra saber informações de cada cliente.
se já passou ficha ou não. quais interesses deles, qual o momento do cliente. pesquisa do cliente… um perfil bem
completo"*).** Venda a particular → Clientes (`CrmParticular`, `PerfilClienteParticular`, `?recurso=cliente-part` no
`api/veiculo.js`). Tabela própria, `cliente_particular` — não o `comprador`, que é a ponta da venda (lojista); o Derek
decidiu **dois cadastros separados**, lojistas e particulares. Coluna para o que se filtra (etapa, momento,
temperatura, faixa de preço, dono, próximo contato); o resto do perfil em `perfil` jsonb (interesse, pagamento, troca,
pesquisa), com as perguntas em `PERFIL_CLI` — **pergunta nova se acrescenta ali, sem migração**. Histórico em lista de
eventos; "já passou ficha?" sai de `ficha_financiamento.cliente_id`, e enviar a ficha passa o cliente para a etapa
Ficha. O perfil sugere os carros da vitrine que batem com o que ele procura (`casaComCliente`: faixa de preço, ano, KM,
câmbio e as palavras dos modelos). O vendedor vê os dele e os sem dono; o gerente, todos. O mesmo telefone (DDD + 8
últimos) não cadastra duas vezes — só entre os que a pessoa enxerga.

**As respostas do Derek à especificação do Mateus (0188):** o carro de fora do estoque precisa de **preço de lojista**
também (`vitrine_particular.preco_lojista`; aprovar pede os dois); o preço mudado no Shinkai volta por **webhook agora**
e a ficha passada lá também (`POST /api/veiculo?recurso=shinkai-webhook&acao=preco|ficha`, antes da sessão, com
`x-shinkai-segredo` = `SHINKAI_WEBHOOK_SEGREDO` e depois o IA_SEGREDO nas funções `shinkai_preco_particular` e
`shinkai_ficha`). A conta do preço é uma só, `particular_preco_grava`, chamada pela versão logada e pela do webhook. A
ficha do Shinkai acha o vendedor pelo e-mail do login e o cliente pelo telefone (ou o cadastra). O canal com o
particular vai ser WhatsApp, e haverá um link de anúncio com tráfego pago — os dois ainda por fazer.

**O WhatsApp da venda a particular (0189, no mesmo dia).** Um quarto uso de número, `particular` (Números do WhatsApp
→ "Venda a particular"): não vira lead e não vai ao adm. É a caixa do vendedor, Venda a particular → WhatsApp (a mesma
`TelaConversas`, com `particular`). O `fora_vendedor` de `wa_conversa` e `wa_mensagem` deixa o vendedor ler só as
conversas desses números, e a `wa_procurar` o prende ao uso particular; conversa nova, ele só começa por esse número
(o servidor confere). **A regra é em CASE, não em OR**: com OR o banco testava a conversa linha a linha também para
quem não é vendedor, e as mensagens de 30 dias foram de 1,7 s para 3,2 s; com CASE, 1,25 s contra 1,29 s da regra
antiga, medido no mesmo ensaio. Quem escreve pela primeira vez num número particular vira cliente do CRM, etapa Novo,
sem vendedor (gatilho `wa_conversa_vira_cliente`, que nunca derruba a mensagem); dentro da conversa,
`ClienteDaConversa` mostra a etapa, o momento e a ficha, e abre o perfil e a ficha ali. **No editor do Supabase o
script inteiro é uma transação**: um `begin … rollback` de teste colado junto da migração desfaz a migração — rode os
testes separados.

**O link de anúncio (0190, no mesmo dia: *"um link específico para anúncio dos carros particulares, anunciado com
tráfego pago"*).** `carros.html` é pública, como `trabalhe.html` (`?f=` a loja, `?carro=` um carro aberto, `utm_*` a
campanha). A lista vem de `particular_vitrine_publica` pelo `api/foto.js?recurso=vitrine-publica` (antes da sessão):
só carro com preço particular, só o que vai num anúncio — sem placa, pedida, custo nem dono; a função devolve os
caminhos das fotos e o servidor os assina (a capa na lista, todas ao abrir o carro). **O endereço da foto leva a placa**
(a pasta do bucket é a placa, decisão 6), e a foto costuma mostrá-la também: quem precisar esconder a placa do anúncio
tem de servir a foto por outro caminho. O botão de WhatsApp vai para o número de uso particular (0189), com o carro na
mensagem — quem escreve vira cliente do CRM pelo gatilho da 0189. O "quero que me chamem" (`particular_lead_publico`)
cadastra ou atualiza o cliente pelo telefone, com o carro e a campanha (`perfil.anuncios`), quente, na etapa Novo; um
campo escondido barra robô e há teto de 200 cadastros por hora. Na Vitrine do ERP, "Link do anúncio" monta o link com
origem e campanha, e cada carro com preço tem o link dele.

**O link de cada carro, o domínio e o WhatsApp do vendedor (0191).** O Derek: *"o link dos anúncios tem que ficar no
domínio certo… no shinkai.com.br"* e *"um link individual de cada carro pra poder anunciar"*. Cada carro anunciado tem
o código curto (8 primeiros do id) e a página `/c/<código>`, montada no servidor (`regras/anuncio.js`, chamada pelo
`api/foto.js?recurso=anuncio-pagina`; o Worker reescreve o caminho) por causa da prévia do link — `og:image`,
`og:title` com o preço —, que o WhatsApp e o Facebook leem sem rodar JavaScript. **As fotos públicas saem por
`/c/<código>/<n>.jpg`** (`?recurso=anuncio-foto`): o caminho do bucket leva a placa, então ele só sai de
`particular_anuncio_foto` com o IA_SEGREDO, e o servidor baixa e serve a foto; a lista e a página nunca recebem o
caminho. Os links que o ERP monta são do domínio do Shinkai (`ANUNCIO_BASE`: o da página quando já é shinkai.com.br,
senão `https://erp.shinkai.com.br`; o servidor usa `ANUNCIO_DOMINIO`, com o mesmo padrão) — **trocar para um domínio
mais curto (carros.shinkai.com.br) é uma rota a mais no repasse do Mateus e esta constante**. O WhatsApp do anúncio é
`config_loja.whats_particular` (o gerente muda em Vitrine → Link do anúncio; nasceu com 47 99707-6867 e no mesmo dia virou 47 99795-3691); sem ele, vale
o número de uso particular da ponte. A mensagem do WhatsApp leva o link do carro, para o vendedor saber de qual se fala.
