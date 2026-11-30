-- 0187 · O CRM dos clientes particulares (30/11/2026, o Derek: "um CRM de clientes particulares, um controle pra saber
-- informações de cada cliente. se já passou ficha ou não. quais interesses deles, qual o momento do cliente. pesquisa
-- do cliente. ETC. um perfil bem completo pra poder trabalhar a venda").
--
-- É uma tabela própria, não o `comprador` (0019): o comprador é a ponta da VENDA (lojista, com contrato e cadastro
-- fiscal) e o vendedor não o lê (fora_vendedor, 0186). O cliente particular é quem ainda está procurando carro — o
-- perfil que se trabalha até a venda. Quando ele compra, vira comprador.
--
-- O que se filtra tem coluna (etapa, momento, temperatura, faixa de preço, dono, retorno); o resto do perfil —
-- interesse, pagamento, troca, pesquisa — mora em `perfil` jsonb, porque a lista de perguntas vai mudar com o uso e
-- não deve pedir migração. O histórico é uma lista de eventos com data e quem, como as observações dos atendimentos.
-- "Já passou ficha?" não é coluna: sai das fichas ligadas (`ficha_financiamento.cliente_id`).

create table if not exists cliente_particular (
  id                uuid primary key default gen_random_uuid(),
  franquia_id       uuid not null default minha_franquia() references franquia(id),
  nome              text not null,
  telefone          text,
  email             text,
  cidade            text,
  uf                text,
  origem            text,                 -- whatsapp, instagram, facebook, indicacao, loja, site, shinkai, outro
  indicado_por      text,
  etapa             text not null default 'novo'
                    check (etapa in ('novo', 'em_contato', 'visita', 'negociando', 'ficha', 'comprou', 'perdido')),
  momento           text check (momento in ('agora', '30_dias', '90_dias', 'pesquisando')),
  temperatura       text check (temperatura in ('quente', 'morno', 'frio')),
  preco_min         numeric(12,2),
  preco_max         numeric(12,2),
  perfil            jsonb not null default '{}'::jsonb,   -- interesse, pagamento, troca, pesquisa
  carros            jsonb not null default '[]'::jsonb,   -- [{estoque_id|vitrine_id, carro, placa, em, reacao}]
  historico         jsonb not null default '[]'::jsonb,   -- [{em, por, por_nome, tipo, texto}]
  proximo_contato   date,
  ultimo_contato_em timestamptz,
  motivo_perda      text,
  vendedor_id       uuid default auth.uid() references perfil(id) on delete set null,
  vendedor_nome     text,
  criado_em         timestamptz not null default now(),
  atualizado_em     timestamptz not null default now()
);
create index if not exists cliente_particular_vendedor_idx on cliente_particular (vendedor_id, atualizado_em desc);

alter table ficha_financiamento add column if not exists cliente_id uuid references cliente_particular(id) on delete set null;
create index if not exists ficha_financiamento_cliente_idx on ficha_financiamento (cliente_id);

alter table cliente_particular enable row level security;

-- Quem vende particular e o gerente. O vendedor vê os dele e os sem dono (para pegar o cliente que chegou); escreve
-- nos dele e pode tomar um sem dono. O gerente vê e mexe em todos.
drop policy if exists cliente_part_le on cliente_particular;
create policy cliente_part_le on cliente_particular for select to authenticated
  using (e_gerente() or (e_vendedor() and (vendedor_id = auth.uid() or vendedor_id is null)));
drop policy if exists cliente_part_cria on cliente_particular;
create policy cliente_part_cria on cliente_particular for insert to authenticated
  with check (e_gerente() or (e_vendedor() and (vendedor_id = auth.uid() or vendedor_id is null)));
drop policy if exists cliente_part_edita on cliente_particular;
create policy cliente_part_edita on cliente_particular for update to authenticated
  using (e_gerente() or (e_vendedor() and (vendedor_id = auth.uid() or vendedor_id is null)))
  with check (e_gerente() or (e_vendedor() and vendedor_id = auth.uid()));
drop policy if exists cliente_part_apaga on cliente_particular;
create policy cliente_part_apaga on cliente_particular for delete to authenticated using (e_gerente());

drop policy if exists franquia_isola on cliente_particular;
create policy franquia_isola on cliente_particular as restrictive for all to authenticated
  using (franquia_id = (select coalesce(nullif(auth.jwt() ->> 'franquia_id', '')::uuid, minha_franquia())))
  with check (franquia_id = (select coalesce(nullif(auth.jwt() ->> 'franquia_id', '')::uuid, minha_franquia())));
