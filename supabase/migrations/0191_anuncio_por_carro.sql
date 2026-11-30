-- 0191 · O link de cada carro (30/11/2026, o Derek: "precisa ter um link individual de cada carro pra poder
-- anunciar. a pessoa olha o link e depois chama no whats" — e o link no domínio do Shinkai).
--
-- Cada carro anunciado ganha um CÓDIGO curto (os 8 primeiros caracteres do id): /c/<código> é a página dele. E as
-- fotos passam a sair por /c/<código>/<n>.jpg, servidas pelo ERP — o caminho do bucket leva a placa (decisão 6), e
-- o link público não pode levar. Por isso as funções públicas deixam de devolver o caminho: devolvem o código e
-- quantas fotos há. O caminho só sai de `particular_anuncio_foto`, que o servidor chama para baixar e servir a foto.

-- O WHATSAPP DO VENDEDOR DE CARROS PARTICULARES é configuração da loja (o Derek, no mesmo dia: "o número que vou usar
-- é esse… ele precisa ser configurável no ERP como um número específico para o vendedor de carros particular"). É o
-- que os anúncios usam. O número de uso particular ligado na ponte (0189) é o que traz a conversa para o ERP; sem ele
-- ligado, a conversa acontece só no celular.
alter table config_loja add column if not exists whats_particular text;
update config_loja set whats_particular = '47997076867'
 where franquia_id = '00000000-0000-0000-0000-000000000001' and whats_particular is null;

-- Os carros anunciados, num lugar só: o pátio com preço particular e os de fora do estoque aprovados com preço.
create or replace function particular_anunciados(p_fr uuid)
returns table (id uuid, codigo text, veiculo_id uuid, preco numeric, desde timestamptz)
language sql stable security definer set search_path = public, pg_temp as $$
  select e.id, left(e.id::text, 8), v.id, e.preco_particular, e.entrou_em::timestamptz
    from estoque e join veiculo v on v.id = e.veiculo_id
   where e.franquia_id = p_fr and e.situacao = 'em_estoque' and coalesce(e.natureza, 'compra') = 'compra'
     and e.preco_particular is not null
  union all
  select p.id, left(p.id::text, 8), v.id, p.preco, coalesce(p.aprovado_em, p.criado_em)
    from vitrine_particular p
    join lateral (select x.id from veiculo x where x.atendimento_id = p.atendimento_id order by x.criado_em desc limit 1) v on true
   where p.franquia_id = p_fr and p.estado = 'aprovado' and p.preco is not null
$$;
revoke all on function particular_anunciados(uuid) from public, anon, authenticated;

create or replace function particular_vitrine_publica(p_franquia text default null, p_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_fr uuid := franquia_do_slug(p_franquia);
  v_carros jsonb; v_whats text; v_loja text; v_cidade text;
begin
  if v_fr is null then return jsonb_build_object('ok', false, 'erro', 'loja desconhecida'); end if;
  select nullif(regexp_replace(coalesce(whats_particular, ''), '\D', '', 'g'), '') into v_whats from config_loja where franquia_id = v_fr limit 1;
  if v_whats is null then
    select telefone into v_whats from wa_canal
     where franquia_id = v_fr and uso = 'particular' and ativo and telefone is not null order by slug limit 1;
  end if;
  select coalesce(nullif(nome_unidade, ''), nullif(nome_fantasia, '')), cidade into v_loja, v_cidade
    from empresa where franquia_id = v_fr limit 1;
  if v_loja is null then select nome into v_loja from franquia where id = v_fr; end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', c.id, 'codigo', c.codigo, 'carro', v.marca_modelo, 'marca', v.marca, 'modelo', v.modelo,
           'ano_fabricacao', v.ano_fabricacao, 'ano_modelo', v.ano_modelo, 'km', v.km_atual, 'cor', v.cor,
           'cambio', v.cambio, 'combustivel', v.combustivel, 'opcionais', v.opcionais, 'fipe', v.fipe_valor,
           'preco', c.preco, 'desde', c.desde,
           'n_fotos', (select count(*) from foto f where f.veiculo_id = c.veiculo_id)
         ) order by c.desde desc), '[]'::jsonb)
    into v_carros
    from particular_anunciados(v_fr) c join veiculo v on v.id = c.veiculo_id
   where p_id is null or c.id = p_id;

  return jsonb_build_object('ok', true, 'loja', v_loja, 'cidade', v_cidade, 'whats', v_whats, 'carros', v_carros);
end $$;

-- Um carro pelo código, para a página dele.
create or replace function particular_anuncio(p_franquia text, p_codigo text)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_fr uuid := franquia_do_slug(p_franquia);
  v_id uuid;
  v jsonb;
begin
  if v_fr is null or coalesce(p_codigo, '') !~ '^[0-9a-f]{8}$' then return jsonb_build_object('ok', false); end if;
  select id into v_id from particular_anunciados(v_fr) where codigo = p_codigo limit 1;
  if v_id is null then return jsonb_build_object('ok', false); end if;
  v := particular_vitrine_publica(p_franquia, v_id);
  return jsonb_build_object('ok', true, 'loja', v -> 'loja', 'cidade', v -> 'cidade', 'whats', v -> 'whats', 'carro', v -> 'carros' -> 0);
end $$;
revoke all on function particular_anuncio(text, text) from public;
grant execute on function particular_anuncio(text, text) to anon, authenticated;

-- O caminho de uma foto de um carro anunciado (a n-ésima, contando de 1). Só para o servidor, que a baixa com a
-- chave do Storage e a serve no endereço sem placa.
create or replace function particular_anuncio_foto(p_segredo text, p_franquia text, p_codigo text, p_n int)
returns text language sql stable security definer set search_path = public, pg_temp as $$
  -- Com o IA_SEGREDO (0075): o caminho leva a placa, e só o servidor do ERP o recebe.
  select f.caminho
    from particular_anunciados(franquia_do_slug(p_franquia)) c
    join foto f on f.veiculo_id = c.veiculo_id
   where ia_chave_ok(p_segredo) and c.codigo = p_codigo
   order by f.ordem
   offset greatest(coalesce(p_n, 1), 1) - 1 limit 1
$$;
revoke all on function particular_anuncio_foto(text, text, text, int) from public;
grant execute on function particular_anuncio_foto(text, text, text, int) to anon, authenticated;
