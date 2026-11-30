-- 0188 · As respostas do Derek à especificação da venda a particular (30/11/2026):
--   1. o carro de fora do estoque também precisa de preço de lojista → vitrine_particular.preco_lojista;
--   3. a volta do preço mudado no Shinkai é por webhook agora (e fica pronta para o banco único, que chama
--      particular_preco direto) → shinkai_preco_particular();
--   4. a ficha passada pelo Shinkai é para agora → shinkai_ficha().
-- As duas funções de webhook não têm login: exigem o IA_SEGREDO (ia_chave_ok, 0075), que só o servidor do ERP tem.
-- O servidor só as chama depois de conferir o segredo que o Shinkai manda (SHINKAI_WEBHOOK_SEGREDO).

alter table vitrine_particular add column if not exists preco_lojista numeric(12,2);
comment on column vitrine_particular.preco_lojista is
  'Preco de lojista do carro fora do estoque (0188). O particular precisa ser maior que ele.';

-- A vitrine passa a ler o preço de lojista do carro de fora do estoque da própria vitrine, antes do da ficha.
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
         case when (select vend from eu) then null else coalesce(p.preco_lojista, v.preco_pedido, v.valor_por) end,
         coalesce(p.aprovado_em, p.criado_em), p.estado, a.consignado_ate
    from vitrine_particular p
    join atendimento a on a.id = p.atendimento_id
    left join lateral (select * from veiculo x where x.atendimento_id = a.id order by x.criado_em desc limit 1) v on true
   where (select ok from eu) and p.franquia_id = (select fr from eu)
     and (p.estado = 'aprovado' or not (select vend from eu))
     and p.estado <> 'retirado'
$$ language sql stable security definer set search_path = public, pg_temp;

-- O núcleo do preço, sem conferir quem pede: o lojista, o "maior que", o histórico. É chamado pela versão de quem
-- está logado (particular_preco) e pela do webhook (shinkai_preco_particular). Ninguém chama direto.
create or replace function particular_preco_grava(p_fr uuid, p_estoque uuid, p_vitrine uuid, p_preco numeric,
                                                  p_origem text, p_por uuid, p_por_nome text)
returns jsonb as $$
declare
  v_loj  numeric;
  v_ant  numeric;
  v_orig text := case when p_origem = 'shinkai' then 'shinkai' else 'erp' end;
begin
  if p_preco is not null and p_preco <= 0 then return jsonb_build_object('ok', false, 'erro', U&'Pre\00E7o inv\00E1lido.'); end if;
  if p_estoque is not null then
    select preco_pedido, preco_particular into v_loj, v_ant from estoque
     where id = p_estoque and franquia_id = p_fr and situacao = 'em_estoque';
    if not found then return jsonb_build_object('ok', false, 'erro', U&'Carro n\00E3o est\00E1 no p\00E1tio.'); end if;
  elsif p_vitrine is not null then
    select coalesce(p.preco_lojista, v.preco_pedido, v.valor_por), p.preco into v_loj, v_ant
      from vitrine_particular p
      left join lateral (select * from veiculo x where x.atendimento_id = p.atendimento_id order by x.criado_em desc limit 1) v on true
     where p.id = p_vitrine and p.franquia_id = p_fr;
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
             'de', v_ant, 'para', p_preco, 'em', now(), 'por', p_por, 'por_nome', p_por_nome, 'origem', v_orig))
     where id = p_estoque;
  else
    update vitrine_particular set preco = p_preco, atualizado_em = now(),
           precos = precos || jsonb_build_array(jsonb_build_object(
             'de', v_ant, 'para', p_preco, 'em', now(), 'por', p_por, 'por_nome', p_por_nome, 'origem', v_orig))
     where id = p_vitrine;
  end if;
  return jsonb_build_object('ok', true, 'preco', p_preco, 'antes', v_ant);
end $$ language plpgsql security definer set search_path = public, pg_temp;
revoke all on function particular_preco_grava(uuid, uuid, uuid, numeric, text, uuid, text) from public, anon, authenticated;

create or replace function particular_preco(p_estoque uuid, p_vitrine uuid, p_preco numeric, p_origem text default 'erp')
returns jsonb as $$
begin
  if not e_equipe() then return jsonb_build_object('ok', false, 'erro', 'Sem acesso.'); end if;
  if p_estoque is not null and not (e_gerente() or e_vendedor()) then
    return jsonb_build_object('ok', false, 'erro', U&'S\00F3 o gerente e o vendedor mudam o pre\00E7o particular.');
  end if;
  if p_estoque is null and not e_gerente() then
    return jsonb_build_object('ok', false, 'erro', U&'S\00F3 o gerente muda o pre\00E7o de carro fora do estoque.');
  end if;
  return particular_preco_grava(minha_franquia(), p_estoque, p_vitrine, p_preco, p_origem, auth.uid(),
                                (select nome from perfil where id = auth.uid()));
end $$ language plpgsql security definer set search_path = public, pg_temp;
revoke all on function particular_preco(uuid, uuid, numeric, text) from public, anon;
grant execute on function particular_preco(uuid, uuid, numeric, text) to authenticated;

-- O webhook do preço: o Shinkai diz a placa e o preço novo. Vale o carro do pátio com essa placa; sem ele, o de fora
-- do estoque aprovado. A franquia vem do slug (sem slug, Joinville — a regra da 0173).
create or replace function shinkai_preco_particular(p_segredo text, p_franquia text, p_placa text, p_preco numeric, p_quem text default null)
returns jsonb as $$
declare
  v_fr uuid := franquia_do_slug(p_franquia);
  v_placa text := upper(regexp_replace(coalesce(p_placa, ''), '[^A-Za-z0-9]', '', 'g'));
  v_est uuid; v_vit uuid;
begin
  if not ia_chave_ok(p_segredo) then return jsonb_build_object('ok', false, 'erro', 'segredo'); end if;
  if v_fr is null then return jsonb_build_object('ok', false, 'erro', 'franquia desconhecida'); end if;
  select e.id into v_est from estoque e join veiculo v on v.id = e.veiculo_id
   where e.franquia_id = v_fr and e.situacao = 'em_estoque' and v.placa = v_placa order by e.entrou_em desc limit 1;
  if v_est is null then
    select p.id into v_vit from vitrine_particular p
      join veiculo v on v.atendimento_id = p.atendimento_id
     where p.franquia_id = v_fr and p.estado = 'aprovado' and v.placa = v_placa order by p.criado_em desc limit 1;
  end if;
  if v_est is null and v_vit is null then return jsonb_build_object('ok', false, 'erro', U&'Placa n\00E3o est\00E1 \00E0 venda para particular.'); end if;
  return particular_preco_grava(v_fr, v_est, v_vit, p_preco, 'shinkai', null, coalesce(nullif(trim(p_quem), ''), 'Shinkai'));
end $$ language plpgsql security definer set search_path = public, pg_temp;
revoke all on function shinkai_preco_particular(text, text, text, numeric, text) from public;
grant execute on function shinkai_preco_particular(text, text, text, numeric, text) to anon, authenticated;

-- A ficha passada pelo Shinkai. Entra como rascunho em Fichas (o envio ao correspondente continua no ERP, pelo
-- WhatsApp do adm). O vendedor é achado pelo e-mail do login; o cliente do CRM (0187), pelo telefone (DDD + 8
-- últimos) — sem ele, nasce. O carro, pela placa.
create or replace function shinkai_ficha(p_segredo text, p_franquia text, p_ficha jsonb)
returns jsonb as $$
declare
  v_fr uuid := franquia_do_slug(p_franquia);
  v_d jsonb := coalesce(p_ficha -> 'dados', '{}'::jsonb);
  v_fone text := regexp_replace(coalesce(v_d ->> 'telefone', ''), '\D', '', 'g');
  v_placa text := upper(regexp_replace(coalesce(p_ficha ->> 'placa', ''), '[^A-Za-z0-9]', '', 'g'));
  v_vend uuid; v_vend_nome text; v_cli uuid; v_est uuid; v_vit uuid; v_id uuid;
begin
  if not ia_chave_ok(p_segredo) then return jsonb_build_object('ok', false, 'erro', 'segredo'); end if;
  if v_fr is null then return jsonb_build_object('ok', false, 'erro', 'franquia desconhecida'); end if;
  if coalesce(trim(v_d ->> 'nome'), '') = '' then return jsonb_build_object('ok', false, 'erro', 'falta o nome do comprador'); end if;
  if length(v_fone) > 11 and left(v_fone, 2) = '55' then v_fone := substr(v_fone, 3); end if;

  select id, nome into v_vend, v_vend_nome from perfil
   where franquia_id = v_fr and ativo and lower(email) = lower(trim(coalesce(p_ficha ->> 'vendedor_email', '')))
     and papel::text in ('vendedor', 'gerente') limit 1;
  if v_vend is null then v_vend_nome := nullif(trim(coalesce(p_ficha ->> 'vendedor_nome', '')), ''); end if;

  if length(v_fone) >= 10 then
    select id into v_cli from cliente_particular where franquia_id = v_fr and telefone like '%' || right(v_fone, 8) limit 1;
  end if;
  if v_cli is null then
    insert into cliente_particular (franquia_id, nome, telefone, email, cidade, uf, origem, etapa, vendedor_id, vendedor_nome, historico)
    values (v_fr, trim(v_d ->> 'nome'), nullif(v_fone, ''), nullif(v_d ->> 'email', ''), nullif(v_d ->> 'cidade', ''),
            nullif(upper(left(coalesce(v_d ->> 'uf', ''), 2)), ''), 'Shinkai', 'ficha', v_vend, v_vend_nome,
            jsonb_build_array(jsonb_build_object('em', now(), 'por_nome', coalesce(v_vend_nome, 'Shinkai'), 'tipo', 'cadastro',
                                                 'texto', 'Cliente cadastrado pela ficha do Shinkai')))
    returning id into v_cli;
  end if;

  if v_placa <> '' then
    select e.id into v_est from estoque e join veiculo v on v.id = e.veiculo_id
     where e.franquia_id = v_fr and e.situacao = 'em_estoque' and v.placa = v_placa limit 1;
    if v_est is null then
      select p.id into v_vit from vitrine_particular p join veiculo v on v.atendimento_id = p.atendimento_id
       where p.franquia_id = v_fr and p.estado = 'aprovado' and v.placa = v_placa limit 1;
    end if;
  end if;

  insert into ficha_financiamento (franquia_id, cliente_id, estoque_id, vitrine_id, carro, placa, valor_veiculo, entrada,
                                   prazo_meses, dados, estado, consentimento_em, consentimento_texto, vendedor_id, vendedor_nome, historico)
  values (v_fr, v_cli, v_est, v_vit, nullif(p_ficha ->> 'carro', ''), nullif(v_placa, ''),
          nullif(p_ficha ->> 'valor_veiculo', '')::numeric, nullif(p_ficha ->> 'entrada', '')::numeric,
          nullif(p_ficha ->> 'prazo_meses', '')::int, v_d, 'rascunho',
          nullif(p_ficha ->> 'consentimento_em', '')::timestamptz, nullif(p_ficha ->> 'consentimento_texto', ''),
          v_vend, v_vend_nome,
          jsonb_build_array(jsonb_build_object('estado', 'rascunho', 'em', now(), 'por_nome', coalesce(v_vend_nome, 'Shinkai'), 'origem', 'shinkai')))
  returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id, 'cliente_id', v_cli);
end $$ language plpgsql security definer set search_path = public, pg_temp;
revoke all on function shinkai_ficha(text, text, jsonb) from public;
grant execute on function shinkai_ficha(text, text, jsonb) to anon, authenticated;
