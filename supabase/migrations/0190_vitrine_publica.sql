-- 0190 · O link de anúncio dos carros particulares (30/11/2026, o Derek: "vai ter um link específico para anúncio dos
-- carros particulares, que vai ser anunciado com tráfego pago").
--
-- A página `carros.html` é pública, como `trabalhe.html` e `dut.html`: sem login, por funções estreitas e pela chave
-- anônima. Ela mostra SÓ o que vai num anúncio: carro, ano, KM, câmbio, combustível, cor, opcionais, FIPE e o preço
-- particular. Nunca a placa, a pedida, o custo nem o dono. Carro sem preço particular não aparece ("a definir" não se
-- anuncia).
--   particular_vitrine_publica(f, id?)  a lista (com a capa) ou um carro (com todas as fotos), o WhatsApp da venda a
--                                       particular e o nome da loja. Os caminhos das fotos vão ao servidor, que os
--                                       assina — a chave do Storage nunca vem ao navegador (decisão 9).
--   particular_lead_publico(...)        "quero que me chamem": vira cliente do CRM (0187), com a campanha (utm) do
--                                       anúncio e o carro. O mesmo telefone não vira outra pessoa.

create or replace function particular_vitrine_publica(p_franquia text default null, p_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_fr uuid := franquia_do_slug(p_franquia);
  v_carros jsonb;
  v_whats text;
  v_loja text;
  v_cidade text;
begin
  if v_fr is null then return jsonb_build_object('ok', false, 'erro', 'loja desconhecida'); end if;
  select telefone into v_whats from wa_canal
   where franquia_id = v_fr and uso = 'particular' and ativo and telefone is not null order by slug limit 1;
  select coalesce(nullif(nome_unidade, ''), nullif(nome_fantasia, '')), cidade into v_loja, v_cidade
    from empresa where franquia_id = v_fr limit 1;
  if v_loja is null then select nome into v_loja from franquia where id = v_fr; end if;

  with carros as (
    select e.id, 'estoque'::text as origem, v.id as veiculo_id, e.preco_particular as preco, e.entrou_em::timestamptz as desde
      from estoque e join veiculo v on v.id = e.veiculo_id
     where e.franquia_id = v_fr and e.situacao = 'em_estoque' and coalesce(e.natureza, 'compra') = 'compra'
       and e.preco_particular is not null
    union all
    select p.id, 'fora', v.id, p.preco, coalesce(p.aprovado_em, p.criado_em)
      from vitrine_particular p
      join lateral (select x.id from veiculo x where x.atendimento_id = p.atendimento_id order by x.criado_em desc limit 1) v on true
     where p.franquia_id = v_fr and p.estado = 'aprovado' and p.preco is not null
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', c.id, 'carro', v.marca_modelo, 'marca', v.marca, 'modelo', v.modelo,
           'ano_fabricacao', v.ano_fabricacao, 'ano_modelo', v.ano_modelo, 'km', v.km_atual, 'cor', v.cor,
           'cambio', v.cambio, 'combustivel', v.combustivel, 'opcionais', v.opcionais, 'fipe', v.fipe_valor,
           'preco', c.preco, 'desde', c.desde,
           'fotos', (select coalesce(jsonb_agg(f.caminho order by f.ordem), '[]'::jsonb)
                       from (select caminho, ordem from foto where veiculo_id = c.veiculo_id order by ordem
                             limit case when p_id is null then 1 else 40 end) f)
         ) order by c.desde desc), '[]'::jsonb)
    into v_carros
    from carros c join veiculo v on v.id = c.veiculo_id
   where p_id is null or c.id = p_id;

  return jsonb_build_object('ok', true, 'loja', v_loja, 'cidade', v_cidade, 'whats', v_whats, 'carros', v_carros);
end $$;
revoke all on function particular_vitrine_publica(text, uuid) from public;
grant execute on function particular_vitrine_publica(text, uuid) to anon, authenticated;

create or replace function particular_lead_publico(p_franquia text, p_nome text, p_telefone text, p_carro_id uuid default null,
                                                   p_utm jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_fr uuid := franquia_do_slug(p_franquia);
  v_fone text := regexp_replace(coalesce(p_telefone, ''), '\D', '', 'g');
  v_nome text := left(trim(coalesce(p_nome, '')), 120);
  v_cli uuid; v_ult timestamptz; v_carro jsonb; v_est uuid; v_vit uuid; v_desc text; v_preco numeric;
  v_utm jsonb := coalesce(p_utm, '{}'::jsonb);
begin
  if v_fr is null then return jsonb_build_object('ok', false, 'erro', 'loja desconhecida'); end if;
  if length(v_fone) > 11 and left(v_fone, 2) = '55' then v_fone := substr(v_fone, 3); end if;
  if length(v_fone) not between 10 and 11 then return jsonb_build_object('ok', false, 'erro', 'Telefone com DDD.'); end if;
  if length(v_nome) < 2 then return jsonb_build_object('ok', false, 'erro', 'Diga o seu nome.'); end if;
  -- Só o que se mede de campanha, e curto.
  v_utm := jsonb_strip_nulls(jsonb_build_object(
    'utm_source', left(v_utm ->> 'utm_source', 60), 'utm_medium', left(v_utm ->> 'utm_medium', 60),
    'utm_campaign', left(v_utm ->> 'utm_campaign', 120), 'utm_content', left(v_utm ->> 'utm_content', 120),
    'utm_term', left(v_utm ->> 'utm_term', 120), 'clique', left(v_utm ->> 'clique', 20), 'em', now()));

  if p_carro_id is not null then
    select e.id, v.marca_modelo || coalesce(' ' || v.ano_modelo, ''), e.preco_particular into v_est, v_desc, v_preco
      from estoque e join veiculo v on v.id = e.veiculo_id
     where e.id = p_carro_id and e.franquia_id = v_fr and e.situacao = 'em_estoque' and e.preco_particular is not null;
    if v_est is null then
      select p.id, v.marca_modelo || coalesce(' ' || v.ano_modelo, ''), p.preco into v_vit, v_desc, v_preco
        from vitrine_particular p
        join lateral (select * from veiculo x where x.atendimento_id = p.atendimento_id order by x.criado_em desc limit 1) v on true
       where p.id = p_carro_id and p.franquia_id = v_fr and p.estado = 'aprovado';
    end if;
    if v_est is not null or v_vit is not null then
      v_carro := jsonb_build_object('estoque_id', v_est, 'vitrine_id', v_vit, 'carro', v_desc, 'preco', v_preco,
                                    'em', now(), 'reacao', 'pediu contato');
    end if;
  end if;

  select id, atualizado_em into v_cli, v_ult from cliente_particular
   where franquia_id = v_fr and telefone like '%' || right(v_fone, 8) order by criado_em limit 1;
  if v_cli is not null then
    if v_ult > now() - interval '2 minutes' then return jsonb_build_object('ok', true); end if;   -- dois toques no botão
    update cliente_particular set
      carros = case when v_carro is null then carros else carros || jsonb_build_array(v_carro) end,
      perfil = jsonb_set(perfil, '{anuncios}', coalesce(perfil -> 'anuncios', '[]'::jsonb) || jsonb_build_array(v_utm)),
      etapa = case when etapa in ('comprou', 'perdido') then 'novo' else etapa end,
      historico = historico || jsonb_build_array(jsonb_build_object('em', now(), 'por_nome', U&'An\00FAncio', 'tipo', 'anuncio',
        'texto', 'Pediu contato pelo link de an' || U&'\00FA' || 'ncio' || coalesce(': ' || v_desc, '') || coalesce(' (' || (v_utm ->> 'utm_campaign') || ')', ''))),
      atualizado_em = now()
     where id = v_cli;
  else
    -- Um teto por loja, contra robô: 200 cadastros por hora pelo anúncio.
    if (select count(*) from cliente_particular where franquia_id = v_fr and origem = U&'An\00FAncio'
          and criado_em > now() - interval '1 hour') >= 200 then
      return jsonb_build_object('ok', false, 'erro', 'Tente de novo em alguns minutos.');
    end if;
    insert into cliente_particular (franquia_id, nome, telefone, origem, etapa, temperatura, carros, perfil, historico, vendedor_id)
    values (v_fr, v_nome, v_fone, U&'An\00FAncio', 'novo', 'quente',
            case when v_carro is null then '[]'::jsonb else jsonb_build_array(v_carro) end,
            jsonb_build_object('anuncios', jsonb_build_array(v_utm)),
            jsonb_build_array(jsonb_build_object('em', now(), 'por_nome', U&'An\00FAncio', 'tipo', 'cadastro',
              'texto', 'Pediu contato pelo link de an' || U&'\00FA' || 'ncio' || coalesce(': ' || v_desc, '') || coalesce(' (' || (v_utm ->> 'utm_campaign') || ')', ''))),
            null);
  end if;
  return jsonb_build_object('ok', true);
end $$;
revoke all on function particular_lead_publico(text, text, text, uuid, jsonb) from public;
grant execute on function particular_lead_publico(text, text, text, uuid, jsonb) to anon, authenticated;
