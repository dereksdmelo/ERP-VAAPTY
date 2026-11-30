# Pendências

O que está em aberto no projeto, por que importa e o que destrava.

Atualizado em 27/08/2026. **Quem resolver um item, apaga daqui** — lista
que acumula item resolvido para de ser lida.

---

## A coleta do WhatsApp

### Ler o QR dos três números
**É o que falta para a coleta começar.**

A ponte está no ar e a tela está pronta em **Números do WhatsApp**
(menu do gerente). Enquanto ninguém ler o QR, nenhuma conversa entra e
não há funil para ler.

*Destrava com:* o Derek abrindo a tela e lendo o QR com cada aparelho.
Hoje são cinco cadastrados — loja, Ana, Camila, contatos da TV e
administrativo —, e dá para cadastrar mais na própria tela. No celular:
WhatsApp → Configurações → Aparelhos conectados → Conectar aparelho.

### Enviar pela ponte
Hoje ela **só escuta**. Mandar mensagem pede decidir quem manda (pessoa
ou IA), o que acontece quando as duas respondem, e o registro de quem
disse o quê. É conversa, não implementação.

### O registro da conversa, que é o que falta medir
A medição por canal está pronta (decisão 49), e o que a enche é o
hábito: em 03/10/2026 eram 205 conversas para um registro. O botão
"Virar lead" existe em Conversas, e abrir o atendimento direto também
conta.

*Destrava com:* a equipe usando o botão **Agendar** na conversa — ele
cria o lead no caminho, não é preciso cadastrar nada antes. A aba
**Canais**, na Pré-vendas, avisa enquanto a hora marcada não aparece.

### Custo por canal, para virar retorno em vez de resultado
Hoje dá para dizer quanto cada canal PRODUZIU, não quanto ele custou —
não há categoria de marketing no financeiro. Sem isso não existe ROI, e
TV com poucos contatos caros pode parecer melhor ou pior do que é.

*Destrava com:* uma categoria de mídia por canal no financeiro, ou o
gasto mensal digitado por canal. É decisão do Derek de onde vem o
número.

### Mídia da conversa
Foto e áudio não são guardados: o arquivo ficaria no Storage, e escrever
lá pede a `SUPABASE_SERVICE_KEY` — o terceiro uso que a decisão 9
proíbe sem conversa. Fica registrado que veio uma foto, não a foto.

**Já doeu no primeiro dia:** entrou um `CRLVE_QIW6H49_2026.pdf` —
documento de veículo mandado por cliente — e dele ficou só o nome.

*Destrava com:* uma política em `storage.objects` que aceite o token do
usuário, ou a decisão do Derek de abrir a exceção da chave de serviço.

---

## O DUT

### Avisar a rede do link novo
A página está no ar em `/dut.html` e o formulário do Google continua
recebendo. Enquanto os dois existirem, os pedidos chegam em dois
lugares.

*Destrava com:* o Derek mandando o link à rede e desligando o Forms —
ou deixando no Forms uma resposta automática com o endereço novo.

### As 1.278 respostas antigas
Não foram importadas: estão fechadas, e trazê-las encheria a fila de
trabalho que ninguém vai fazer. O histórico continua na planilha.

*Destrava com:* colar a planilha, se o histórico passar a ser
necessário — o mesmo caminho da importação do CRM.

### Avisar o lojista sozinho
Hoje o administrativo aperta o passo e o lojista só sabe se consultar o
protocolo. O botão de WhatsApp no cartão abre a conversa escrita, mas
quem manda é a pessoa.

*Destrava com:* o envio pela ponte do WhatsApp, que ainda não existe
(decisão 48) — aí o aviso sai sozinho a cada passo.

---

## Esperando terceiro

### Venda a particular no Shinkai (decisão 81)

A especificação está em https://claude.ai/artifact/MBChYaE5sEXQpKUph8tYrY. O que falta:
- **`SHINKAI_WEBHOOK_SEGREDO`** no Worker (`wrangler secret put`) e passado ao Mateus; sem ele o webhook do preço e
  da ficha responde 503.
- **Mateus:** perfil Vendedor no Shinkai, ler `venda_particular`/`preco_particular`, chamar os webhooks, mostrar o CRM.
- **Link de anúncio** (0190/0191, no ar em erp.shinkai.com.br/carros e /c/<código>): o WhatsApp dos anúncios é o
  47 99795-3691 (configurável; era 47 99707-6867 até 30/11). Para as conversas dele entrarem no ERP e no CRM, ligar o número na ponte com o uso
  "Venda a particular". Um domínio mais curto (carros.shinkai.com.br) é uma rota a mais no repasse do Mateus.
- **ERP:** mandar ao Shinkai os carros de fora do estoque (depois que ele confirmar a API); reenviar o carro quando o
  preço particular muda; ligar um número de WhatsApp com o uso "Venda a particular" (a caixa e o CRM já existem, 0189); a venda a particular fechada (contrato PF, rentabilidade), o
  acerto do consignado vendido e a comissão do vendedor.

### API da tabela AutoAvaliar
**Derek está em conversa com eles.**

A tabela AutoAvaliar é o preço praticado no **repasse entre lojistas** —
a ponta que a Vaapty vende, e por isso a que mais se aproxima do POR.
Hoje o negociador chega no POR por experiência; ter o número na tela ao
lado da FIPE mudaria a conversa.

Conferi em 27/08/2026: a tabela exige conta e **não tem consulta pública
por modelo**. Os únicos campos de `/tabela-auto-avaliar/` são e-mail e
senha. Por isso o link na etapa P leva só à página do produto.

*Destrava com:* resposta deles sobre API. Se houver, o trabalho é um
`api/autoavaliar.js` no mesmo molde do `api/desvalorizacao.js`.

*Plano B, se não houver API:* as propostas dos lojistas registradas na
etapa de Espera **são a nossa própria tabela de repasse**. Com alguns
meses de uso dá para mostrar "carros como este receberam entre X e Y
nos últimos 90 dias" — dado nosso, não de terceiro.

---

## Segurança e acesso

### `/api/placa`, `/api/cota` e `/api/desvalorizacao` estão abertos
São os únicos endpoints sem login. **Quem descobrir a URL queima as 20
consultas diárias da Placa Fipe.** Ficaram assim porque mexer no
`placa.js` estava fora do combinado na época.

*Conserto:* o mesmo `tokenDe()` que os outros usam. Uma linha em cada
arquivo.

### Só o Derek tem conta
Todo perfil nasce **desativado** e só gerente ativa. Os outros
negociadores precisam ser criados em Authentication → Users e liberados.

*Falta também* uma tela de gerente para ativar perfil — hoje é SQL no
painel.

### Storage sem política em `storage.objects`
A 0002 criou o bucket privado sem política, então `api/foto.js` mantém a
chave de serviço só para o Storage. O que protege é a ordem: toda ida ao
Storage vem depois de uma consulta ao banco feita pelo usuário.

*Quando houver política,* essa exceção sai e o `foto.js` passa a usar só
o token do usuário.

### LGPD
O banco guarda nome e telefone desde a 0004, **CPF, RG e endereço desde
a 0007, e conta bancária e chave PIX desde a 0008**. Dado bancário é
sensível ao ponto de fraude: quem tiver acesso desvia pagamento. Não há política
de retenção, nem registro de consentimento, nem rotina de exclusão a
pedido do titular. **Vale conversar com o jurídico antes de escalar o
uso.**

---

## Dados que ainda vivem só no aparelho

**Resolvido em 16/09/2026 para o atendimento inteiro** — ver a decisão
44. Rodadas, notas da espera, indicações, toggles do APONTE e
`fipeDesval` sobem para `negociacao_viva.ficha` a cada cinco segundos e
voltam para a tela do outro aparelho. Trocar de celular no meio do
atendimento deixou de perder o que foi digitado.

O que ainda é do aparelho, e por quê:

- **O bloco de dados do cliente** (nome, CPF, RG, endereço) tem botão
  de salvar próprio e grava no `atendimento`; enquanto ele não for
  apertado, o que está digitado é só daquele aparelho. *Conserto:*
  gravar com atraso, como a ficha faz.
- **Foto que ainda não subiu.** É de propósito (decisão 6) — o que já
  está no Storage não fica guardado no celular, e a lista é relida
  quando a aba volta ao foco.
- **A sessão** (`vaapty:sessao`), que é o token do Supabase e não pode
  sair dali.

E duas coisas continuam **sem coluna no `veiculo`**, vivendo só na
ficha de trabalho: `fipeConferida` com o código de autenticação da
FIPE, e `fipeDesval`. Sobrevivem à troca de aparelho, mas não são
registro consultável do carro.

---

## Lacunas de tela

| o que | situação |
|-------|----------|
| `renavam` | tem coluna no banco e não tem campo na tela. Saiu dos documentos por isso — volta quando houver campo, e só interessa em carro que fecha |
| conferência da FIPE | `fipeConferida` e o código de autenticação não têm coluna em `veiculo`. Desde a 0050 sobrevivem à troca de aparelho, na ficha de trabalho — mas não dá para consultar "quais carros foram conferidos na FIPE oficial" |
| `positivos`, `lataria`, `mecanica` | vão no JSON do Shinkai, sempre vazios — não têm campo |
| `proposta.apresentada` | coluna existe, não há botão para marcar |
| Ativar perfil de negociador | só por SQL |
| Editar dados do atendimento | dá para mudar status, não cliente/telefone/origem |

---

## Dívidas técnicas conhecidas

### Cache mensal da consulta de placa nunca foi feito
O `api/placa.js` põe `s-maxage=86400` (24 h na borda) e **zero no
navegador**, apesar do comentário falar em 30 dias. O valor FIPE muda uma
vez por mês. Falta subir o `s-maxage` e guardar por placa no
`localStorage` com a data de referência.

### Duas fichas para a mesma placa
Não há índice único cobrindo "uma ficha por atendimento" — são duas
requisições (`select` e depois `insert`). Dois aparelhos salvando ao
mesmo tempo criam duas linhas.

*Conserto:* índice único parcial em `veiculo (atendimento_id)`.

### Preencher o cliente pela CNH

O Derek perguntou se dá para fotografar a CNH e o sistema preencher
nome, CPF, RG e endereço sozinho. Dá, mas não com o que existe hoje:

- **Precisa de OCR pago.** Google Vision, AWS Textract ou um serviço
  brasileiro de leitura de documento. Não há como fazer isso no
  navegador com qualidade suficiente para um documento que vai para
  contrato.
- **O QR da CNH digital não serve.** Ele aponta para a validação do
  Denatran, não devolve os dados.
- **Precisa de função no servidor**, porque a chave do OCR não pode
  chegar ao navegador. Como a Vercel está em 12 de 12, o caminho é
  `api/placa.js?acao=documento` — o mesmo truque do `?acao=cota`.
- **É dado sensível.** Foto de documento de identidade tem regra de
  retenção própria; o parecer que liberou a escuta não cobre isso.

**O que destrava:** o Derek escolher o serviço (e o custo por leitura) e
o jurídico dizer por quanto tempo a imagem pode ficar guardada.

### As 262 linhas já importadas estão com o mapeamento antigo

A primeira importação (262 linhas) rodou com o parser procurando NEGOCIADOR,
PROSPEC e ANO/MOD, e o cabeçalho real diz NEGOCIADORES, PROSPECTO e
ANO. O parser foi corrigido em 28/08/2026, **mas as linhas que já estão
no banco não se corrigem sozinhas**: seguem sem negociador, sem
prospecto, sem ano, sem motivo da venda e com o status achatado em
"aberto".

O efeito visível é o dashboard por negociador vazio — a tabela avisa
"251 atendimentos sem negociador".

**O que destrava:** apagar as linhas importadas e importar de novo com
o parser novo. É destrutivo e leva junto veículos e propostas dessas
linhas, então **depende do Derek mandar** — e de conferir antes se
alguém já editou algum desses atendimentos à mão.

### Importador não é transação
Se o lote de veículos falhar, os atendimentos do lote anterior ficam.
Aceitável para algo que se faz uma vez; se virar rotina, vira função no
banco.

### Funil tem teto de 2000 linhas
Acima disso o número fica incompleto. A tela avisa (`truncado: true`),
mas o certo seria agregar no banco.

### Apagar veículo deixa arquivo órfão
O `on delete cascade` limpa as linhas de `foto`, não os objetos do
Storage. **Hoje não existe tela que apague veículo** — quando existir,
ela precisa varrer o bucket antes.

### Link de foto vence em 1 h
As miniaturas usam URL assinada. Atendimento que passe disso sem
recarregar mostra imagem quebrada. Recarregar refaz os links.

### Tabela `ERPVAAPPTY` no banco
Não veio de nenhuma migração nossa, e o nome tem dois P. Ninguém aponta
para ela. *Falta:* olhar o que tem dentro e decidir se apaga.

### `documentos.js` é cópia morta
O que roda é o bloco colado no `index.html`. Editar o arquivo da raiz
não muda nada na tela. Decisão consciente do Derek, anotada nos dois
lugares — mas é uma armadilha.

### README desatualizado
Cita `vaapty_schema.sql` e `.env.example`, que não existem. O esquema
vive em `supabase/migrations/`.

### Teto de 12 funções no plano Hobby da Vercel
**São 12 hoje — o teto.** Não cabe mais nenhuma; os anexos do
fechamento vão ter que entrar dentro do `api/foto.js`, que já cuida do
Storage. O décimo terceiro arquivo em `api/` **derrubou o build
inteiro** — não é aviso, é erro de deploy. O contorno foi juntar por
fonte: tudo da Placa Fipe em `api/placa.js`, atrás de `?acao=`.

*Quando o espaço acabar de novo:* ou junta mais por fonte, ou o plano
Pro. Vale contar antes de criar arquivo novo.

### Nada tem teste automatizado
Não há Node na máquina do Derek, então nem `node --check` roda. A
verificação é leitura, checagem de balanceamento por script, e teste
manual no site publicado.

---

## Promessas visíveis ao usuário

São os `<Pendente>` na tela. **Só saem de lá junto com a entrega** —
apagar sem entregar é mentir para o negociador.

| onde | o que falta | de quem depende |
|------|-------------|-----------------|


| Etapa N | argumentos de IA por objeção | coletar com os negociadores o que funciona |

| Espera | resumo da conversa por IA de verdade | chave paga de LLM e uma função — a Vercel está em 12 de 12. A escuta e a transcrição já estão no ar (28/08/2026); o que existe hoje são sinais por palavra-chave, e a tela diz isso |

---

## Abertos pela escuta (28/08/2026)

O parecer saiu e a escuta está no ar, com consentimento gravado antes de
o microfone ligar. O que ficou:

- **O áudio passa por Google/Apple.** É o `SpeechRecognition` do
  navegador que transcreve, não nós. Está escrito na tela de
  consentimento; se o jurídico quiser processamento local, o caminho é
  outro e custa serviço próprio.
- **Retenção não foi decidida, e agora isso pesa.** A transcrição está
  no banco desde a 0033 — a frase lida ao cliente já diz "e fica
  registrada no sistema da loja" —, e ninguém definiu por quanto tempo
  ela pode ficar guardada. Enquanto vivia no celular o problema era
  pequeno. É conversa com o jurídico, junto da retenção dos dados
  bancários do check list.

---

## Ideias que ficaram para depois

- **A PEDIDA no Shinkai ainda não foi vista chegando.** A tubulação
  está pronta (0053, campo na ficha ao lado do POR, `pedida` no envio),
  mas nenhum carro tem valor digitado — e inventar preço de repasse num
  carro de cliente seria dado falso na mão do lojista. **Digite a
  pedida em um carro, reenvie, e dá para confirmar em um minuto.**
- **Os carros que já estão no Shinkai foram enviados antes de tudo
  isto.** Só a AWA1F10 foi reenviada (e conferida). Os outros seis
  continuam lá sem gastos e sem ressalvas até alguém apertar "enviar de
  novo" — ou até a próxima edição da ficha.
- **Lista vazia LIMPA o campo do lado deles**, e nós não usamos isso:
  ressalva apagada aqui continua na ficha do lojista. Manter assim
  protege o que o operador deles digitou à mão; mudar protege contra
  ressalva que deixou de valer. **Decisão do Derek.**
- **Duas perguntas para o Mateus, do 05/10/2026 (decisão 54).** (1) O
  envio de um carro que **já existe** no Shinkai volta `fotos: 0` e não
  acrescenta as fotos novas — conferido no MJA5B27, que ficou com 3 de
  11. Enquanto for assim, as que faltam entram pelo painel deles
  (Editar → Adicionar foto). (2) O `comprador_responsavel` chega — o
  Editar da ficha mostra "André Bruno" — mas o **cartão** da lista não
  imprime "Responsável" para os carros que vêm pela API, e imprime para
  os cadastrados no painel. Parece ler outro campo.
- **O Veracruz MJA5B27 está com 3 fotos lá.** As outras 8 precisam
  entrar pelo painel do Shinkai até a resposta do Mateus.

- **O microfone de verdade ainda não foi testado.** O "ouvir a mesa"
  (decisão 45) foi conferido no ar com dois navegadores e um tom no
  lugar do microfone: a chamada fecha e o áudio atravessa. **Falta o
  celular.** A pergunta aberta é se o `SpeechRecognition` (transcrição)
  e o `getUserMedia` (chamada) dividem o microfone do aparelho — no
  Android costumam, no iPhone é instável. Se não dividirem, vira
  escolha entre transcrever e ouvir, e a tela precisa perguntar.
- **TURN não está configurado.** Sem ele, a chamada não fecha quando as
  duas pontas estão em redes que não se enxergam (celular no 4G e
  gestor em casa, por exemplo). A tela diz isso quando acontece.
  Destrava com `TURN_URL`, `TURN_USUARIO` e `TURN_SENHA` na Vercel —
  serviço pago, poucos dólares por mês.
- **A redação do aceite precisa passar pelo jurídico da Vaapty.** O
  Derek autorizou o texto e ele está no ar; a revisão continua devendo.
  Ele enfraquece, por necessidade, a promessa de que o áudio não é
  gravado — virou "não fica guardado depois".

- **KBB por modelo.** O link para na marca porque o modelo lá fica sob a
  carroceria (`/hatchback/i30/`), que a FIPE não devolve.
- **Chaves na Mão.** Não responde a nenhum padrão de URL; ficaria
  quebrado e, com a trava da etapa P, impediria o atendimento de seguir.
- **Transição automática de status.** Descartada: o sistema não tem como
  saber que o cliente desistiu. Status errado é pior que desatualizado.

## Atendimento sem `negociador_id` (16/11/2026, auditoria de segurança)

603 de 731 atendimentos têm só o `negociador_nome`. As regras de acesso tratam "sem dono" como de toda a equipe
(o check list já não: 0161, pelo nome). Falta: o "Chegou" da pré-venda e o "Novo atendimento" gravarem o
`negociador_id` pelo `negociador.perfil_id` (no servidor), preencher os antigos pelo nome, e então tirar o
`or negociador_id is null` de `mensagem`, `escuta_sessao` e `negociacao_viva`. Mexe em quem pode escrever em cada
atendimento — testar com a fila (repasse) e o "juntar atendimentos" antes.
