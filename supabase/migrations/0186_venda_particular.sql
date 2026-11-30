-- 0186 · Venda a particular (30/11/2026, o Derek: "um módulo de vendas para pessoas físicas… um cargo novo, de
-- VENDEDOR… no Shinkai vão aparecer todos os carros que estão em ESTOQUE como disponíveis para a venda de
-- particulares, com PREÇOS DIFERENTES dos de lojista… um modo de passar ficha, que já vai mandar os dados completos
-- pro nosso correspondente bancário… os carros que não estão disponíveis em estoque também vão aparecer, desde que
-- aprovados pelo gerente e com preço… especialmente se for consignado").
--
-- Decisões dele no mesmo dia: o vendedor trabalha no ERP e no Shinkai; a ficha vai por WhatsApp; o preço particular
-- é SEMPRE MAIOR que o de lojista (o servidor confere); carro do estoque sem preço aparece como "preço a definir".
--
-- 1. papel `vendedor`. Comparado como TEXTO nas funções (`papel_atual()::text`): o valor novo de enum não pode ser
--    usado na mesma transação em que nasce, e a comparação por texto não depende disso.
-- 2. estoque.preco_particular e o histórico dele (de, para, em, por, origem: erp | shinkai).
-- 3. vitrine_particular: o carro FORA do estoque (consignado, ou outro atendimento) que o gerente aprova, com preço.
-- 4. ficha_financiamento e os documentos dela: o que vai ao correspondente bancário, com o consentimento do cliente.
-- 5. config_loja: nome e WhatsApp do correspondente.
-- 6. O vendedor NÃO lê atendimento, estoque, custo, comprador, check list, conversa nem financeiro (política
--    restritiva `fora_vendedor`): a vitrine chega a ele por `particular_vitrine()`, só com o que se mostra ao cliente.

alter type papel_usuario add value if not exists 'vendedor';

create or replace function e_vendedor()
returns boolean as $$
  select coalesce((select papel_atual()::text) = 'vendedor', false);
$$ language sql stable security definer set search_path = public, pg_temp;

-- ---------------------------------------------------------------- 2. o preço particular do carro do estoque
alter table estoque add column if not exists preco_particular numeric(12,2);
alter table estoque add column if not exists precos_particular jsonb not null default '[]'::jsonb;
comment on column estoque.preco_particular is
  'Preco de venda a pessoa fisica (0186). Sempre maior que o preco_pedido (lojista), conferido em particular_preco(). Nulo: preco a definir.';

-- ---------------------------------------------------------------- 3. o carro fora do estoque
create table if not exists vitrine_particular (
  id               uuid primary key default gen_random_uuid(),
  franquia_id      uuid not null default minha_franquia() references franquia(id),
  atendimento_id   uuid not null references atendimento(id) on delete cascade,
  estado           text not null default 'pendente' check (estado in ('pendente', 'aprovado', 'recusado', 'retirado')),
  preco            numeric(12,2),
  precos           jsonb not null default '[]'::jsonb,
  obs              text,
  proposto_por     uuid references perfil(id) on delete set null,
  proposto_por_nome text,
  aprovado_por     uuid references perfil(id) on delete set null,
  aprovado_por_nome text,
  aprovado_em      timestamptz,
  motivo           text,
  criado_em        timestamptz not null default now(),
  atualizado_em    timestamptz not null default now(),
  unique (atendimento_id)
);

-- ---------------------------------------------------------------- 4. a ficha de financiamento
create table if not exists ficha_financiamento (
  id                  uuid primary key default gen_random_uuid(),
  franquia_id         uuid not null default minha_franquia() references franquia(id),
  estoque_id          uuid references estoque(id) on delete set null,
  vitrine_id          uuid references vitrine_particular(id) on delete set null,
  carro               text,
  placa               text,
  valor_veiculo       numeric(12,2),
  entrada             numeric(12,2),
  prazo_meses         int,
  dados               jsonb not null default '{}'::jsonb,   -- o comprador: nome, CPF, renda, endereço…
  estado              text not null default 'rascunho'
                      check (estado in ('rascunho', 'enviada', 'em_analise', 'aprovada', 'recusada', 'cancelada')),
  banco               text,
  resultado_obs       text,
  consentimento_em    timestamptz,
  consentimento_texto text,
  vendedor_id         uuid default auth.uid() references perfil(id) on delete set null,
  vendedor_nome       text,
  enviada_em          timestamptz,
  enviada_para        text,
  envio_erro          text,
  historico           jsonb not null default '[]'::jsonb,
  criado_em           timestamptz not null default now(),
  atualizado_em       timestamptz not null default now()
);
create index if not exists ficha_financiamento_vendedor_idx on ficha_financiamento (vendedor_id, criado_em desc);

create table if not exists ficha_financiamento_doc (
  id          uuid primary key default gen_random_uuid(),
  franquia_id uuid not null default minha_franquia() references franquia(id),
  ficha_id    uuid not null references ficha_financiamento(id) on delete cascade,
  caminho     text not null,
  nome        text,
  tipo        text,
  bytes       int,
  rotulo      text,
  criado_em   timestamptz not null default now()
);
create index if not exists ficha_financiamento_doc_ficha_idx on ficha_financiamento_doc (ficha_id);

alter table vitrine_particular      enable row level security;
alter table ficha_financiamento     enable row level security;
alter table ficha_financiamento_doc enable row level security;

-- A vitrine: a equipe lê e propõe; só o gerente aprova, muda o preço e retira (o servidor confere de novo).
drop policy if exists vitrine_le on vitrine_particular;
create policy vitrine_le on vitrine_particular for select to authenticated using (e_equipe());
drop policy if exists vitrine_propoe on vitrine_particular;
create policy vitrine_propoe on vitrine_particular for insert to authenticated
  with check (e_gerente() or (e_equipe() and estado = 'pendente'));
drop policy if exists vitrine_gere on vitrine_particular;
create policy vitrine_gere on vitrine_particular for update to authenticated using (e_gerente()) with check (e_gerente());
drop policy if exists vitrine_apaga on vitrine_particular;
create policy vitrine_apaga on vitrine_particular for delete to authenticated using (e_gerente());

-- A ficha: CPF e renda de cliente. Quem a fez e o gerente; ninguém mais.
drop policy if exists ficha_dono on ficha_financiamento;
create policy ficha_dono on ficha_financiamento for all to authenticated
  using (e_equipe() and (vendedor_id = auth.uid() or e_gerente()))
  with check (e_equipe() and (vendedor_id = auth.uid() or e_gerente()));
drop policy if exists ficha_doc_dono on ficha_financiamento_doc;
create policy ficha_doc_dono on ficha_financiamento_doc for all to authenticated
  using (exists (select 1 from ficha_financiamento f where f.id = ficha_id))
  with check (exists (select 1 from ficha_financiamento f where f.id = ficha_id));

-- A franquia (0169), nas três tabelas novas.
do $$
declare t text;
begin
  foreach t in array array['vitrine_particular', 'ficha_financiamento', 'ficha_financiamento_doc'] loop
    execute format('drop policy if exists franquia_isola on public.%I', t);
    execute format('create policy franquia_isola on public.%I as restrictive for all to authenticated '
                   'using (franquia_id = (select coalesce(nullif(auth.jwt() ->> ''franquia_id'', '''')::uuid, minha_franquia()))) '
                   'with check (franquia_id = (select coalesce(nullif(auth.jwt() ->> ''franquia_id'', '''')::uuid, minha_franquia())))', t);
  end loop;
end $$;

-- ---------------------------------------------------------------- 5. o correspondente
alter table config_loja add column if not exists correspondente_nome text;
alter table config_loja add column if not exists correspondente_whats text;

-- ---------------------------------------------------------------- 6. o que o vendedor não lê
-- Restritiva: soma um "e não é vendedor" às regras que já existem. Avaliada uma vez por consulta (o select em volta).
do $$
declare t text;
begin
  foreach t in array array['atendimento', 'estoque', 'estoque_custo', 'comprador', 'checklist', 'checklist_doc',
                           'negociacao_viva', 'lead', 'wa_conversa', 'wa_mensagem', 'documento', 'anexo', 'proposta'] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop policy if exists fora_vendedor on public.%I', t);
      execute format('create policy fora_vendedor on public.%I as restrictive for all to authenticated '
                     'using ((select not e_vendedor())) with check ((select not e_vendedor()))', t);
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------- a vitrine, para quem vende
-- O que se mostra ao cliente, e mais nada: sem custo, sem margem, sem dono do consignado. O preço de lojista só volta
-- para quem não é vendedor (o gerente precisa dele para precificar). Uma linha por carro: os do pátio (origem
-- 'estoque') e os aprovados fora dele (origem 'consignado' ou 'outro').
create or replace function particular_vitrine()
returns table (
  origem text, id uuid, estoque_id uuid, vitrine_id uuid, veiculo_id uuid, placa text, carro text,
  ano_fabricacao int, ano_modelo int, km int, cor text, cambio text, combustivel text, opcionais text[],
  fipe numeric, preco numeric, preco_lojista numeric, desde timestamptz, estado text, consignado_ate date
) as $$
  with eu as (select e_equipe() as ok, e_vendedor() as vend, minha_franquia() as fr)
  select 'estoque', e.id, e.id, null::uuid, v.id, v.placa, v.marca_modelo,
         v.ano_fabricacao, v.ano_modelo, v.km_atual, v.cor, v.cambio, v.combustivel, v.opcionais,
         v.fipe_valor, e.preco_particular,
         case when (select vend from eu) then null else e.preco_pedido end,
         e.entrou_em::timestamptz, 'aprovado', null::date
    from estoque e join veiculo v on v.id = e.veiculo_id
   where (select ok from eu) and e.franquia_id = (select fr from eu)
     and e.situacao = 'em_estoque' and coalesce(e.natureza, 'compra') = 'compra'
  union all
  select case when a.status::text = 'consignado' then 'consignado' else 'outro' end,
         p.id, null::uuid, p.id, v.id, v.placa, v.marca_modelo,
         v.ano_fabricacao, v.ano_modelo, v.km_atual, v.cor, v.cambio, v.combustivel, v.opcionais,
         v.fipe_valor, p.preco,
         case when (select vend from eu) then null else coalesce(v.preco_pedido, v.valor_por) end,
         coalesce(p.aprovado_em, p.criado_em), p.estado, a.consignado_ate
    from vitrine_particular p
    join atendimento a on a.id = p.atendimento_id
    left join lateral (select * from veiculo x where x.atendimento_id = a.id order by x.criado_em desc limit 1) v on true
   where (select ok from eu) and p.franquia_id = (select fr from eu)
     and (p.estado = 'aprovado' or not (select vend from eu))
     and p.estado <> 'retirado'
$$ language sql stable security definer set search_path = public, pg_temp;

revoke all on function particular_vitrine() from public, anon;
grant execute on function particular_vitrine() to authenticated;
revoke all on function e_vendedor() from anon;

-- ---------------------------------------------------------------- o preço, num lugar só
-- A regra mora aqui, e não só no servidor: o Shinkai vai mudar o mesmo preço (o Derek: "pode ser modificado tanto no
-- ERP quanto no Shinkai"), e o vendedor não escreve no estoque (fora_vendedor). Quem pode: o gerente, e o vendedor
-- no carro do pátio. O preço particular é SEMPRE MAIOR que o de lojista quando ele existe. Cada mudança entra no
-- histórico com quem, quando e de onde.
create or replace function particular_preco(p_estoque uuid, p_vitrine uuid, p_preco numeric, p_origem text default 'erp')
returns jsonb as $$
declare
  v_ger  boolean := e_gerente();
  v_vend boolean := e_vendedor();
  v_fr   uuid := minha_franquia();
  v_nome text := (select nome from perfil where id = auth.uid());
  v_loj  numeric;
  v_ant  numeric;
  v_orig text := case when p_origem = 'shinkai' then 'shinkai' else 'erp' end;
begin
  if not e_equipe() then return jsonb_build_object('ok', false, 'erro', 'Sem acesso.'); end if;
  if p_preco is not null and p_preco <= 0 then return jsonb_build_object('ok', false, 'erro', U&'Pre\00E7o inv\00E1lido.'); end if;
  if p_estoque is not null then
    if not (v_ger or v_vend) then
      return jsonb_build_object('ok', false, 'erro', U&'S\00F3 o gerente e o vendedor mudam o pre\00E7o particular.');
    end if;
    select preco_pedido, preco_particular into v_loj, v_ant from estoque
     where id = p_estoque and franquia_id = v_fr and situacao = 'em_estoque';
    if not found then return jsonb_build_object('ok', false, 'erro', U&'Carro n\00E3o est\00E1 no p\00E1tio.'); end if;
  elsif p_vitrine is not null then
    if not v_ger then return jsonb_build_object('ok', false, 'erro', U&'S\00F3 o gerente muda o pre\00E7o de carro fora do estoque.'); end if;
    select coalesce(v.preco_pedido, v.valor_por), p.preco into v_loj, v_ant
      from vitrine_particular p
      left join lateral (select * from veiculo x where x.atendimento_id = p.atendimento_id order by x.criado_em desc limit 1) v on true
     where p.id = p_vitrine and p.franquia_id = v_fr;
    if not found then return jsonb_build_object('ok', false, 'erro', U&'Carro n\00E3o encontrado na vitrine.'); end if;
  else
    return jsonb_build_object('ok', false, 'erro', 'Diga o carro.');
  end if;
  if p_preco is not null and v_loj is not null and p_preco <= v_loj then
    return jsonb_build_object('ok', false, 'erro',
      U&'O pre\00E7o particular precisa ser maior que o de lojista (R$ ' || translate(to_char(v_loj, 'FM999,999,990.00'), ',.', '.,') || ').',
      'lojista', v_loj);
  end if;
  if p_preco is not distinct from v_ant then return jsonb_build_object('ok', true, 'preco', p_preco); end if;
  if p_estoque is not null then
    update estoque set preco_particular = p_preco,
           precos_particular = precos_particular || jsonb_build_array(jsonb_build_object(
             'de', v_ant, 'para', p_preco, 'em', now(), 'por', auth.uid(), 'por_nome', v_nome, 'origem', v_orig))
     where id = p_estoque;
  else
    update vitrine_particular set preco = p_preco, atualizado_em = now(),
           precos = precos || jsonb_build_array(jsonb_build_object(
             'de', v_ant, 'para', p_preco, 'em', now(), 'por', auth.uid(), 'por_nome', v_nome, 'origem', v_orig))
     where id = p_vitrine;
  end if;
  return jsonb_build_object('ok', true, 'preco', p_preco, 'antes', v_ant);
end $$ language plpgsql security definer set search_path = public, pg_temp;

revoke all on function particular_preco(uuid, uuid, numeric, text) from public, anon;
grant execute on function particular_preco(uuid, uuid, numeric, text) to authenticated;
