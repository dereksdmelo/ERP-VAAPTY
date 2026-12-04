-- 0200 (04/12/2026, o Derek) - duas coisas da folha e do DRE.
--
-- 1. O JURO VAI PARA O MES EM QUE E PAGO. O juro do socio rende sobre o saldo do fim de novembro e vence
--    em 05/12; nascia com competencia 11/2026 e aparecia no DRE de novembro. O Derek: "o juros joga pra
--    dezembro... joga pro outro mes". Agora a competencia e o mes do VENCIMENTO, e o mes em que o dinheiro
--    rendeu fica em `juros_ref` - e por ele que a geracao sabe se o juro daquele mes ja existe (a guarda
--    da 0193 procurava pela competencia). Para o investidor, o aniversario cai no proprio mes: nada muda.
--    O capitalizado continua no mes de referencia (nao sai dinheiro, nao ha vencimento).
--
-- 2. O VALE DE DESCONTO (falta, cobranca). Era lancado como vale e virava titulo a pagar - dinheiro que
--    nunca sai. `fin_vale.desconto`: nao gera titulo; abate do liquido na Folha e da folha prevista.

alter table fin_lancamento add column if not exists juros_ref date;
alter table fin_vale add column if not exists desconto boolean not null default false;

-- O mes de referencia dos juros que ja existem e a competencia deles (inclusive o titulo cancelado ligado
-- a linha do banco, e a propria linha do banco que herdou o investidor na 7.01).
update fin_lancamento set juros_ref = competencia
 where juros_ref is null and investidor_id is not null
   and categoria_id = (select id from fin_categoria where codigo = '7.01' limit 1);

create or replace function fin_inv_juros_de(i fin_investidor, p_comp date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  ini date := date_trunc('month', p_comp)::date;
  fim date := (date_trunc('month', p_comp) + interval '1 month - 1 day')::date;
  hoje date := (now() at time zone 'America/Sao_Paulo')::date;
  d int; ref date; prev date; venc date; base numeric; devido boolean; pfim date;
  jcat uuid := (select id from fin_categoria where codigo = '7.01' limit 1);
  ger jsonb;
begin
  if i.tipo = 'socio' then
    ref := fim;
    base := fin_inv_saldo(i.id, fim, ini);
    d := coalesce(i.dia_aniversario, 5);
    pfim := (fim + interval '1 month')::date;
    venc := make_date(extract(year from pfim)::int, extract(month from pfim)::int, least(d, extract(day from pfim)::int));
    devido := hoje > fim;
  else
    d := coalesce(i.dia_aniversario, extract(day from i.saldo_inicial_em)::int, 1);
    ref := make_date(extract(year from ini)::int, extract(month from ini)::int, least(d, extract(day from fim)::int));
    pfim := (ini - 1);
    prev := make_date(extract(year from pfim)::int, extract(month from pfim)::int, least(d, extract(day from pfim)::int));
    base := greatest(0, fin_inv_menor_saldo(i.id, prev, ref, ini));
    if i.saldo_inicial_em is not null and i.saldo_inicial_em > prev then base := 0; end if;
    venc := ref;
    devido := hoje >= ref;
  end if;
  -- o juro do mes e o de REFERENCIA ini (0200); sem juros_ref, a competencia
  select jsonb_build_object('id', l.id, 'valor', l.debito, 'situacao', l.situacao, 'origem', l.origem, 'vencimento', l.vencimento)
    into ger from fin_lancamento l
   where l.investidor_id = i.id and coalesce(l.juros_ref, l.competencia) = ini and l.categoria_id = jcat and l.situacao <> 'cancelado' and l.debito > 0
   order by l.criado_em limit 1;
  if ger is null then
    select jsonb_build_object('id', l.id, 'valor', l.debito, 'situacao', 'efetivado', 'origem', l.origem)
      into ger from fin_lancamento l
     where l.investidor_id = i.id and coalesce(l.juros_ref, l.competencia) = ini and l.categoria_id = jcat and l.situacao = 'cancelado' and l.extrato_id is not null
     limit 1;
  end if;
  return jsonb_build_object('investidor_id', i.id, 'competencia', ini, 'referencia', ref, 'vencimento', venc,
    'base', round(coalesce(base, 0), 2), 'taxa', i.taxa_mensal, 'juros', round(coalesce(base, 0) * i.taxa_mensal / 100, 2),
    'devido', devido, 'gerado', ger);
end $$;
revoke all on function fin_inv_juros_de(fin_investidor, date) from public, anon, authenticated;

create or replace function fin_juros_gerar(p_comp date, p_segredo text default null) returns int
language plpgsql security definer set search_path = public as $$
declare
  i fin_investidor; j jsonb; n int := 0; g uuid; v numeric; venc date;
  ini date := date_trunc('month', p_comp)::date;
  jcat uuid := (select id from fin_categoria where codigo = '7.01' limit 1);
  ccat uuid := (select id from fin_categoria where codigo = '9.10' limit 1);
  cint uuid := (select id from fin_conta where tipo = 'interna' order by criado_em limit 1);
  rot text := to_char(ini, 'MM/YYYY');
begin
  if not (e_financeiro() or ia_chave_ok(p_segredo)) then raise exception 'apenas o financeiro' using errcode = '42501'; end if;
  if jcat is null or ccat is null or cint is null then raise exception 'Falta a conta Juros (7.01), o Capital (9.10) ou a conta interna.'; end if;
  for i in select * from fin_investidor where ativo and taxa_mensal > 0 loop
    j := fin_inv_juros_de(i, ini);
    v := (j->>'juros')::numeric;
    continue when (not (j->>'devido')::boolean) or (coalesce(j->'gerado', 'null'::jsonb) <> 'null'::jsonb) or v <= 0;
    if i.juros_modo = 'capitaliza' then
      g := gen_random_uuid();
      insert into fin_lancamento (conta_id, data, competencia, categoria_id, descricao, favorecido, debito, credito, situacao,
                                  origem, investidor_id, centro_custo_id, grupo_id, conciliado, observacao, juros_ref)
      values (cint, (j->>'referencia')::date, ini, jcat, format(U&'Juros de %s \2014 %s (capitalizado)', i.nome, rot), i.nome, v, 0, 'efetivado',
              'juros_capitalizado', i.id, i.centro_custo_id, g, true, format('%s%% sobre %s', i.taxa_mensal, j->>'base'), ini),
             (cint, (j->>'referencia')::date, ini, ccat, format(U&'Juros de %s \2014 %s somados ao saldo', i.nome, rot), i.nome, 0, v, 'efetivado',
              'juros_capitalizado', i.id, i.centro_custo_id, g, true, null, ini);
    else
      venc := (j->>'vencimento')::date;
      insert into fin_lancamento (conta_id, data, competencia, categoria_id, descricao, favorecido, favorecido_id, debito, credito,
                                  situacao, vencimento, origem, investidor_id, centro_custo_id, observacao, juros_ref)
      values (i.conta_id, venc, date_trunc('month', venc)::date, jcat, format(U&'Juros de %s \2014 %s', i.nome, rot), i.nome, i.favorecido_id, v, 0,
              'aberto', venc, 'juros_investidor', i.id, i.centro_custo_id,
              format('%s%% sobre %s', i.taxa_mensal, j->>'base'), ini);
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function fin_juros_gerar(date, text) from public;
grant execute on function fin_juros_gerar(date, text) to anon, authenticated;

-- A trava da 0193 continua (trocar a competencia de um juro gerado a mao e recusado); ela so deixa passar
-- a mudanca para o mes do vencimento, que e a regra nova.
create or replace function fin_juros_trava_competencia() returns trigger
language plpgsql as $$
begin
  if old.origem in ('juros_investidor', 'juros_capitalizado') and new.competencia is distinct from old.competencia
     and not (old.origem = 'juros_investidor' and new.vencimento is not null and new.competencia = date_trunc('month', new.vencimento)::date) then
    raise exception '%', U&'A compet\00EAncia de um juro \00E9 o m\00EAs em que ele vence e n\00E3o muda \00E0 m\00E3o. Para mudar quando ele \00E9 pago, troque o vencimento.'
      using errcode = 'P0001';
  end if;
  return new;
end $$;

-- Os juros pagos (a pagar) em aberto passam para o mes do vencimento.
update fin_lancamento set competencia = date_trunc('month', vencimento)::date
 where origem = 'juros_investidor' and situacao = 'aberto' and vencimento is not null
   and competencia <> date_trunc('month', vencimento)::date;

-- Os vales de falta viram desconto: o titulo a pagar em aberto sai.
with f as (
  update fin_vale set desconto = true
   where descricao ilike '%falta%' and not desconto
  returning id, lancamento_id
)
update fin_lancamento l set situacao = 'cancelado',
       observacao = coalesce(l.observacao || ' ', '') || U&'\00B7 cancelado em 04/12/2026: era desconto (falta), n\00E3o sai dinheiro'
  from f where l.id = f.lancamento_id and l.situacao = 'aberto';
update fin_vale set lancamento_id = null
 where desconto and lancamento_id in (select id from fin_lancamento where situacao = 'cancelado' and extrato_id is null);

notify pgrst, 'reload schema';
insert into schema_migrations(arquivo) values ('0200_juros_no_mes_do_vencimento_vale_desconto.sql') on conflict do nothing;
