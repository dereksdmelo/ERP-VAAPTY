-- 0202 (04/12/2026, o Derek: "nao pode esquecer de gerar o pagamento de juros da zilma e da maria tambem, bem
-- como de qualquer outro investidor que tiver").
--
-- O juro do INVESTIDOR so nascia no dia do aniversario: a Maria (20.000 em 18/11) e a Zilma (5.000 em 16/11)
-- nao apareciam em Titulos financeiros, no DRE projetado nem no fluxo de dezembro ate 16 e 18/12. Agora o titulo
-- a pagar nasce no comeco do mes do aniversario, com o valor de hoje (o menor saldo ate agora), e o cron o ajusta
-- ate o dia: se houver resgate antes do aniversario, o valor acompanha; se o saldo zerar, o titulo e cancelado.
-- Depois do aniversario, ou depois de pago, nao mexe mais. O capitalizado e o do socio continuam como estavam
-- (o capitalizado nasce efetivado; o do socio depende do saldo do fim do mes).

create or replace function fin_inv_juros_de(i fin_investidor, p_comp date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  ini date := date_trunc('month', p_comp)::date;
  fim date := (date_trunc('month', p_comp) + interval '1 month - 1 day')::date;
  hoje date := (now() at time zone 'America/Sao_Paulo')::date;
  d int; ref date; prev date; venc date; base numeric; devido boolean; previsto boolean := false; pfim date;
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
    -- o juro pago do investidor ja e previsto desde o comeco do mes (0202)
    previsto := (not devido) and hoje >= ini and coalesce(i.juros_modo, 'pago') <> 'capitaliza';
  end if;
  select jsonb_build_object('id', l.id, 'valor', l.debito, 'situacao', l.situacao, 'origem', l.origem, 'vencimento', l.vencimento, 'obs', l.observacao)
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
    'devido', devido, 'previsto', previsto, 'gerado', ger);
end $$;
revoke all on function fin_inv_juros_de(fin_investidor, date) from public, anon, authenticated;

create or replace function fin_juros_gerar(p_comp date, p_segredo text default null) returns int
language plpgsql security definer set search_path = public as $$
declare
  i fin_investidor; j jsonb; n int := 0; g uuid; v numeric; venc date; obs text;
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
    obs := format('%s%% sobre %s', i.taxa_mensal, j->>'base');
    -- o previsto em aberto acompanha o saldo ate o aniversario (0202)
    -- e, no dia do aniversario (ou depois), o previsto vira o valor final uma vez
    if coalesce(j->'gerado', 'null'::jsonb) <> 'null'::jsonb
       and j->'gerado'->>'situacao' = 'aberto' and j->'gerado'->>'origem' = 'juros_investidor'
       and ((j->>'previsto')::boolean or ((j->>'devido')::boolean and coalesce(j->'gerado'->>'obs', '') like '%previsto%')) then
      if v <= 0 then
        update fin_lancamento set situacao = 'cancelado', observacao = coalesce(observacao || ' ', '') || '(sem saldo no aniversario)'
         where id = (j->'gerado'->>'id')::uuid and situacao = 'aberto';
      elsif (j->>'devido')::boolean then
        update fin_lancamento set debito = v, observacao = obs
         where id = (j->'gerado'->>'id')::uuid and situacao = 'aberto';
      elsif abs(v - (j->'gerado'->>'valor')::numeric) >= 0.01 then
        update fin_lancamento set debito = v, observacao = obs || U&' \00B7 previsto at\00E9 o anivers\00E1rio'
         where id = (j->'gerado'->>'id')::uuid and situacao = 'aberto';
      end if;
      continue;
    end if;
    continue when not ((j->>'devido')::boolean or (j->>'previsto')::boolean)
               or (coalesce(j->'gerado', 'null'::jsonb) <> 'null'::jsonb) or v <= 0;
    if i.juros_modo = 'capitaliza' then
      continue when not (j->>'devido')::boolean;
      g := gen_random_uuid();
      insert into fin_lancamento (conta_id, data, competencia, categoria_id, descricao, favorecido, debito, credito, situacao,
                                  origem, investidor_id, centro_custo_id, grupo_id, conciliado, observacao, juros_ref)
      values (cint, (j->>'referencia')::date, ini, jcat, format(U&'Juros de %s \2014 %s (capitalizado)', i.nome, rot), i.nome, v, 0, 'efetivado',
              'juros_capitalizado', i.id, i.centro_custo_id, g, true, obs, ini),
             (cint, (j->>'referencia')::date, ini, ccat, format(U&'Juros de %s \2014 %s somados ao saldo', i.nome, rot), i.nome, 0, v, 'efetivado',
              'juros_capitalizado', i.id, i.centro_custo_id, g, true, null, ini);
    else
      venc := (j->>'vencimento')::date;
      insert into fin_lancamento (conta_id, data, competencia, categoria_id, descricao, favorecido, favorecido_id, debito, credito,
                                  situacao, vencimento, origem, investidor_id, centro_custo_id, observacao, juros_ref)
      values (i.conta_id, venc, date_trunc('month', venc)::date, jcat, format(U&'Juros de %s \2014 %s', i.nome, rot), i.nome, i.favorecido_id, v, 0,
              'aberto', venc, 'juros_investidor', i.id, i.centro_custo_id,
              case when (j->>'previsto')::boolean then obs || U&' \00B7 previsto at\00E9 o anivers\00E1rio' else obs end, ini);
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function fin_juros_gerar(date, text) from public;
grant execute on function fin_juros_gerar(date, text) to anon, authenticated;

notify pgrst, 'reload schema';
insert into schema_migrations(arquivo) values ('0202_juros_investidor_previsto.sql') on conflict do nothing;
