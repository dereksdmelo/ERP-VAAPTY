-- 0198 — O DIÁRIO DA PRÉ-VENDA (04/12/2026)
--
-- O Derek: "preciso fazer no pre vendas, um controle diario, de quantos leads vem, quantos agendamentos sao
-- feitos, quantos comparecimentos e quantos fechamentos. também o tempo que leva pra responder e outras medidas
-- importantes. talvez quantas recuperacoes de leads foram feitas, quantas recuperacoes de atendimentos" —
-- "algo parecido com o DIARIO de vendas na Camisetas Já" (uma linha por dia do mês, e hoje contra a média).
--
-- A conta mora aqui e não no Node porque o tempo de resposta lê as MENSAGENS do mês: trazê-las ao servidor
-- seriam dezenas de milhares de linhas a cada abertura. É security definer (a agenda de cada um e as tabelas da
-- IA não são legíveis pela equipe) e por isso filtra a franquia sozinha (decisão 79) e devolve só contagens.
--
-- Duas espécies de data, e confundir é o erro da decisão 51:
--   * instante de verdade (criado_em, agendado_em, quando, feito_em…): dia de Joinville;
--   * hora de parede (agendado_para e o `de` das remarcações): gravada como UTC, lida pela fatia — dia em UTC.

create or replace function pv_diario(p_de date, p_ate date)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_f   uuid := minha_franquia();
  v_ini timestamptz := p_de::timestamp at time zone 'America/Sao_Paulo';
  v_fim timestamptz := (p_ate + 1)::timestamp at time zone 'America/Sao_Paulo';
  v_hoje date := (now() at time zone 'America/Sao_Paulo')::date;
  v_dias jsonb;
  v_esperando int;
begin
  if not e_equipe() or e_vendedor() then raise exception 'sem permissao' using errcode = '42501'; end if;
  if p_de is null or p_ate is null or p_ate < p_de or p_ate - p_de > 62 then
    raise exception 'periodo invalido' using errcode = '22023';
  end if;

  with
  dias as (select d::date as dia from generate_series(p_de, p_ate, interval '1 day') d),
  -- Só os números COMERCIAIS: o do adm, o dos negociadores e o da venda a particular não são pré-venda (0058, 0122, 0189).
  canais as (
    select id, coalesce(atendente, '') as atendente from wa_canal
     where franquia_id = v_f and comercial is true and coalesce(uso, 'comercial') = 'comercial'),
  convs as (
    select c.id, (c.primeira_em at time zone 'America/Sao_Paulo')::date as dia, k.atendente
      from wa_conversa c join canais k on k.id = c.canal_id
     where c.franquia_id = v_f and not c.grupo and c.primeira_em >= v_ini and c.primeira_em < v_fim),
  -- O que a Flávia mandou: é por estes ids que se separa a resposta dela da de uma pessoa (decisão 64).
  ia_ids as (
    select jsonb_array_elements_text(wa_ids) as wa_id from ia_resposta  where franquia_id = v_f and criado_em >= v_ini - interval '1 day' and criado_em < v_fim + interval '3 days'
    union all
    select jsonb_array_elements_text(wa_ids) from ia_followup where franquia_id = v_f and criado_em >= v_ini - interval '1 day' and criado_em < v_fim + interval '3 days'
    union all
    select jsonb_array_elements_text(wa_ids) from ia_lembrete where franquia_id = v_f and criado_em >= v_ini - interval '1 day' and criado_em < v_fim + interval '3 days'
    union all
    select jsonb_array_elements_text(wa_ids) from ia_retomada where franquia_id = v_f and criado_em >= v_ini - interval '1 day' and criado_em < v_fim + interval '3 days'),
  -- PRIMEIRA RESPOSTA: da primeira mensagem do cliente até a primeira da loja depois dela.
  prim as (
    select c.id, c.dia, c.atendente,
           (select min(m.quando) from wa_mensagem m where m.conversa_id = c.id and not m.eco) as t_in
      from convs c),
  resp as (
    select p.dia, p.atendente, p.t_in, r.quando as t_out, r.wa_id
      from prim p
      left join lateral (
        select m.quando, m.wa_id from wa_mensagem m
         where m.conversa_id = p.id and m.eco and m.quando >= p.t_in
         order by m.quando limit 1) r on true
     where p.t_in is not null),
  resp2 as (
    select dia,
           extract(epoch from (t_out - t_in)) / 60.0 as min,
           t_out is null as sem,
           (t_out is not null and (atendente = 'ia' or wa_id in (select wa_id from ia_ids))) as por_ia
      from resp),
  r_dia as (
    select dia,
           count(*) as clientes,
           count(*) filter (where sem) as sem_resposta,
           count(*) filter (where por_ia) as por_ia,
           round(percentile_cont(0.5) within group (order by min) filter (where not sem)::numeric, 1) as mediana,
           round(percentile_cont(0.5) within group (order by min) filter (where not sem and not por_ia)::numeric, 1) as mediana_pessoa,
           round(100.0 * count(*) filter (where not sem and min <= 5) / nullif(count(*), 0)) as ate5
      from resp2 group by dia),
  c_dia as (select dia, count(*) as n from convs group by dia),
  msgs as (
    select (m.quando at time zone 'America/Sao_Paulo')::date as dia, count(*) as n
      from wa_mensagem m join wa_conversa c on c.id = m.conversa_id join canais k on k.id = c.canal_id
     where m.franquia_id = v_f and not m.eco and not c.grupo and m.quando >= v_ini and m.quando < v_fim
     group by 1),
  ld as (select * from lead where franquia_id = v_f and excluido_em is null),
  novos as (
    select (criado_em at time zone 'America/Sao_Paulo')::date as dia, count(*) as n
      from ld where criado_em >= v_ini and criado_em < v_fim group by 1),
  -- Vale a ÚLTIMA marcação do horário (agendado_em é carimbado a cada mudança, 0098).
  agendou as (
    select (agendado_em at time zone 'America/Sao_Paulo')::date as dia, count(*) as n,
           count(*) filter (where agendado_por_nome ilike 'IA%') as ia,
           count(*) filter (where recuperador_id is not null and agendado_em >= coalesce(recuperacao_em, '-infinity'::timestamptz)) as recup
      from ld where agendado_em >= v_ini and agendado_em < v_fim group by 1),
  remarcou as (
    select ((r->>'em')::timestamptz at time zone 'America/Sao_Paulo')::date as dia, count(*) as n
      from ld, jsonb_array_elements(case when jsonb_typeof(ld.remarcacoes) = 'array' then ld.remarcacoes else '[]'::jsonb end) r
     where r ? 'em' and (r->>'em') ~ '^\d{4}-' and not coalesce((r->>'nao_veio')::boolean, false) and not coalesce((r->>'cancelou')::boolean, false)
       and (r->>'em')::timestamptz >= v_ini and (r->>'em')::timestamptz < v_fim
     group by 1),
  confirmou as (
    select (confirmado_em at time zone 'America/Sao_Paulo')::date as dia, count(*) as n
      from ld where confirmado_em >= v_ini and confirmado_em < v_fim group by 1),
  -- Marcados PARA o dia: quem tem o horário nele (agendado, confirmado ou que veio) e quem faltou nele (0051).
  marcados as (
    select dia, count(*) as n from (
      select (agendado_para at time zone 'UTC')::date as dia from ld
       where status in ('agendado', 'confirmado', 'compareceu')
         and (agendado_para at time zone 'UTC')::date between p_de and p_ate
      union all
      select ((r->>'de')::timestamptz at time zone 'UTC')::date from ld,
             jsonb_array_elements(case when jsonb_typeof(ld.remarcacoes) = 'array' then ld.remarcacoes else '[]'::jsonb end) r
       where coalesce((r->>'nao_veio')::boolean, false) and (r->>'de') ~ '^\d{4}-'
         and ((r->>'de')::timestamptz at time zone 'UTC')::date between p_de and p_ate) x
     group by dia),
  faltou as (
    select ((r->>'de')::timestamptz at time zone 'UTC')::date as dia, count(*) as n
      from ld, jsonb_array_elements(case when jsonb_typeof(ld.remarcacoes) = 'array' then ld.remarcacoes else '[]'::jsonb end) r
     where coalesce((r->>'nao_veio')::boolean, false) and (r->>'de') ~ '^\d{4}-'
       and ((r->>'de')::timestamptz at time zone 'UTC')::date between p_de and p_ate
     group by 1),
  -- Veio pela pré-venda: o lead que compareceu, no dia em que o atendimento aconteceu.
  vieram as (
    select a.data as dia, count(distinct a.id) as n,
           count(distinct a.id) filter (where a.status::text = 'fechado') as fechou
      from ld join atendimento a on a.id = ld.atendimento_id
     where ld.status = 'compareceu' and a.data between p_de and p_ate
     group by a.data),
  loja as (
    select a.data as dia, count(*) as atend,
           count(*) filter (where a.status::text = 'fechado') as fechou,
           count(*) filter (where a.origem::text = 'fluxo_loja') as fluxo,
           count(*) filter (where a.origem::text = 'recuperacao') as recup_origem
      from atendimento a where a.franquia_id = v_f and a.data between p_de and p_ate group by a.data),
  voltou as (
    select (voltou_em at time zone 'America/Sao_Paulo')::date as dia, count(*) as n
      from atendimento where franquia_id = v_f and voltou_em >= v_ini and voltou_em < v_fim group by 1),
  -- RECUPERAÇÃO DE LEADS (0153): vale o último toque de cada lead (0156) — quem foi trabalhado de novo no dia seguinte
  -- conta no dia seguinte.
  rec_lead as (
    select (recuperacao_tocado_em at time zone 'America/Sao_Paulo')::date as dia, count(*) as n
      from ld where recuperacao_tocado_em >= v_ini and recuperacao_tocado_em < v_fim group by 1),
  -- RECUPERAÇÃO DE ATENDIMENTOS: os contatos feitos pela tela de Recuperação viram linha "recuperação" no Meu dia.
  rec_at as (
    select (feito_em at time zone 'America/Sao_Paulo')::date as dia, count(*) as n, count(distinct atendimento_id) as clientes
      from agenda where franquia_id = v_f and tipo = 'recuperacao' and feito_em >= v_ini and feito_em < v_fim group by 1),
  ligou as (
    select (ultima_ligacao_em at time zone 'America/Sao_Paulo')::date as dia, count(*) as n
      from ld where ultima_ligacao_em >= v_ini and ultima_ligacao_em < v_fim group by 1),
  fup as (
    select (criado_em at time zone 'America/Sao_Paulo')::date as dia, count(*) as n
      from ia_followup where franquia_id = v_f and estado = 'enviada' and criado_em >= v_ini and criado_em < v_fim group by 1),
  lemb as (
    select (criado_em at time zone 'America/Sao_Paulo')::date as dia, count(*) as n
      from ia_lembrete where franquia_id = v_f and estado = 'enviada' and criado_em >= v_ini and criado_em < v_fim group by 1),
  ret as (
    select (criado_em at time zone 'America/Sao_Paulo')::date as dia, count(*) as n
      from ia_retomada where franquia_id = v_f and estado = 'enviada' and criado_em >= v_ini and criado_em < v_fim group by 1)
  select jsonb_agg(jsonb_build_object(
           'dia', d.dia,
           'conversas', coalesce(c_dia.n, 0),
           'leads', coalesce(novos.n, 0),
           'mensagens', coalesce(msgs.n, 0),
           'resposta', jsonb_build_object(
              'clientes', coalesce(r_dia.clientes, 0), 'sem_resposta', coalesce(r_dia.sem_resposta, 0),
              'por_ia', coalesce(r_dia.por_ia, 0), 'mediana', r_dia.mediana, 'mediana_pessoa', r_dia.mediana_pessoa,
              'ate5', r_dia.ate5),
           'agendou', coalesce(agendou.n, 0), 'agendou_ia', coalesce(agendou.ia, 0), 'agendou_recuperacao', coalesce(agendou.recup, 0),
           'remarcou', coalesce(remarcou.n, 0),
           'confirmou', coalesce(confirmou.n, 0),
           'marcados', coalesce(marcados.n, 0),
           'vieram', coalesce(vieram.n, 0),
           'faltaram', coalesce(faltou.n, 0),
           'fecharam', coalesce(vieram.fechou, 0),
           'loja_atendimentos', coalesce(loja.atend, 0), 'loja_fechados', coalesce(loja.fechou, 0),
           'fluxo', coalesce(loja.fluxo, 0),
           'voltaram', coalesce(loja.recup_origem, 0) + coalesce(voltou.n, 0),
           'recuperacao_leads', coalesce(rec_lead.n, 0),
           'recuperacao_atendimentos', coalesce(rec_at.n, 0), 'recuperacao_clientes', coalesce(rec_at.clientes, 0),
           'ligacoes', coalesce(ligou.n, 0),
           'followups', coalesce(fup.n, 0), 'lembretes', coalesce(lemb.n, 0), 'retomadas', coalesce(ret.n, 0)
         ) order by d.dia)
    into v_dias
    from dias d
    left join c_dia using (dia) left join novos using (dia) left join msgs using (dia) left join r_dia using (dia)
    left join agendou using (dia) left join remarcou using (dia) left join confirmou using (dia)
    left join marcados using (dia) left join faltou using (dia) left join vieram using (dia)
    left join loja using (dia) left join voltou using (dia)
    left join rec_lead using (dia) left join rec_at using (dia) left join ligou using (dia)
    left join fup using (dia) left join lemb using (dia) left join ret using (dia);

  -- O retrato de AGORA: quem escreveu e ninguém respondeu (a mesma régua da caixa, 0105), nos últimos 7 dias.
  select count(*) into v_esperando
    from wa_conversa c join wa_canal k on k.id = c.canal_id
   where c.franquia_id = v_f and k.comercial is true and coalesce(k.uso, 'comercial') = 'comercial' and not c.grupo
     and c.ultima_de_fora > now() - interval '7 days'
     and (c.respondida_em is null or c.respondida_em < c.ultima_de_fora)
     and (c.lida_em is null or c.lida_em < c.ultima_de_fora or c.nao_lida);

  return jsonb_build_object('de', p_de, 'ate', p_ate, 'hoje', v_hoje, 'dias', coalesce(v_dias, '[]'::jsonb),
                            'esperando_agora', v_esperando);
end $$;

revoke all on function pv_diario(date, date) from public, anon;
grant execute on function pv_diario(date, date) to authenticated;
