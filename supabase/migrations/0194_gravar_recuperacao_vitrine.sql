-- 0194 — três pedidos do Derek em 03/12/2026.
--
-- 1. GRAVAR: uma gravação por usuário. `gravacao_ativa` tem UMA linha por pessoa (a chave é o perfil): quem está
--    gravando, em qual atendimento e em qual aparelho, com um batimento. O segundo aparelho (ou o segundo
--    atendimento) lê a linha e não grava enquanto ela estiver viva.
-- 2. RECUPERAÇÃO DE OUTRO MÊS: o atendimento novo aponta para o antigo (`recuperacao_de`), e é por aí que a tela
--    traz a ficha e as fotos do carro em vez de o negociador redigitar (o Kwid da Natallina, 03/12/2026).
-- 3. VITRINE: a ficha técnica do carro (leilão/sinistro, GNV, pneus, gastos, pontos fortes e ressalvas) passa a vir
--    em `particular_vitrine()`. As observações internas continuam fora.

alter table atendimento add column if not exists recuperacao_de uuid references atendimento(id) on delete set null;

create table if not exists gravacao_ativa (
  perfil_id      uuid primary key references perfil(id) on delete cascade,
  franquia_id    uuid not null default minha_franquia() references franquia(id),
  atendimento_id uuid references atendimento(id) on delete cascade,
  aparelho       text not null,
  cliente        text,
  em             timestamptz not null default now()
);
alter table gravacao_ativa enable row level security;
drop policy if exists gravacao_dono on gravacao_ativa;
create policy gravacao_dono on gravacao_ativa for all to authenticated
  using (perfil_id = auth.uid()) with check (perfil_id = auth.uid());
drop policy if exists franquia_isola on gravacao_ativa;
create policy franquia_isola on gravacao_ativa as restrictive for all to authenticated
  using (franquia_id = (select coalesce(nullif(auth.jwt() ->> 'franquia_id', '')::uuid, minha_franquia())))
  with check (franquia_id = (select coalesce(nullif(auth.jwt() ->> 'franquia_id', '')::uuid, minha_franquia())));

-- O tipo de retorno muda: a função é recriada, e as permissões vão de novo.
drop function if exists particular_vitrine();
create function particular_vitrine()
returns table (
  origem text, id uuid, estoque_id uuid, vitrine_id uuid, veiculo_id uuid, placa text, carro text,
  ano_fabricacao int, ano_modelo int, km int, cor text, cambio text, combustivel text, opcionais text[],
  fipe numeric, preco numeric, preco_lojista numeric, desde timestamptz, estado text, consignado_ate date,
  leilao boolean, gnv boolean, pneus text[], gastos text, positivos text[], ressalvas text[], lataria text, mecanica text
) as $$
  with eu as (select e_equipe() as ok, e_vendedor() as vend, minha_franquia() as fr)
  select 'estoque', e.id, e.id, null::uuid, v.id, v.placa, v.marca_modelo,
         v.ano_fabricacao, v.ano_modelo, v.km_atual, v.cor, v.cambio, v.combustivel, v.opcionais,
         v.fipe_valor, e.preco_particular,
         case when (select vend from eu) then null else e.preco_pedido end,
         e.entrou_em::timestamptz, 'aprovado', null::date,
         coalesce(v.leilao_sinistro, false), coalesce(v.gnv, false),
         array[v.pneu_de::text, v.pneu_dd::text, v.pneu_te::text, v.pneu_td::text],
         v.gastos_descricao, v.pontos_positivos, v.ressalvas_lojista, v.detalhes_lataria, v.detalhes_mecanica
    from estoque e join veiculo v on v.id = e.veiculo_id
   where (select ok from eu) and e.franquia_id = (select fr from eu)
     and e.situacao = 'em_estoque' and coalesce(e.natureza, 'compra') = 'compra'
  union all
  select case when a.status::text = 'consignado' then 'consignado' else 'outro' end,
         p.id, null::uuid, p.id, v.id, v.placa, v.marca_modelo,
         v.ano_fabricacao, v.ano_modelo, v.km_atual, v.cor, v.cambio, v.combustivel, v.opcionais,
         v.fipe_valor, p.preco,
         case when (select vend from eu) then null else coalesce(p.preco_lojista, v.preco_pedido, v.valor_por) end,
         coalesce(p.aprovado_em, p.criado_em), p.estado, a.consignado_ate,
         coalesce(v.leilao_sinistro, false), coalesce(v.gnv, false),
         array[v.pneu_de::text, v.pneu_dd::text, v.pneu_te::text, v.pneu_td::text],
         v.gastos_descricao, v.pontos_positivos, v.ressalvas_lojista, v.detalhes_lataria, v.detalhes_mecanica
    from vitrine_particular p
    join atendimento a on a.id = p.atendimento_id
    left join lateral (select * from veiculo x where x.atendimento_id = a.id order by x.criado_em desc limit 1) v on true
   where (select ok from eu) and p.franquia_id = (select fr from eu)
     and (p.estado = 'aprovado' or not (select vend from eu))
     and p.estado <> 'retirado'
$$ language sql stable security definer set search_path = public, pg_temp;
revoke all on function particular_vitrine() from public, anon;
grant execute on function particular_vitrine() to authenticated;

notify pgrst, 'reload schema';
