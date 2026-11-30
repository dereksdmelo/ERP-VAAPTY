-- 0189 · O WhatsApp da venda a particular (30/11/2026, o Derek: o canal com o cliente particular é WhatsApp).
--
-- Um quarto uso de número, `particular`, ao lado de comercial (pré-venda), operação (adm) e negociação (0122): não
-- vira lead (`comercial` falso) e não entra na caixa do adm. É a caixa do VENDEDOR.
--   1. o uso novo no cadastro dos números;
--   2. o vendedor lê só as conversas e mensagens dos números particulares (o `fora_vendedor` da 0186 barrava todas);
--   3. a busca de mensagens (wa_procurar, security definer) prende o vendedor ao uso particular;
--   4. quem escreve pela primeira vez num número particular vira cliente do CRM (0187), na etapa Novo, sem vendedor.

alter table wa_canal drop constraint if exists wa_canal_uso_check;
alter table wa_canal add constraint wa_canal_uso_check check (uso in ('comercial', 'operacao', 'negociacao', 'particular'));

-- A conversa do número particular, para a regra do vendedor. Security definer: lê wa_canal sem passar pela RLS dele.
create or replace function wa_conversa_particular(p_conversa uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from wa_conversa c join wa_canal k on k.id = c.canal_id where c.id = p_conversa and k.uso = 'particular');
$$;
revoke all on function wa_conversa_particular(uuid) from public, anon;
grant execute on function wa_conversa_particular(uuid) to authenticated;

drop policy if exists fora_vendedor on public.wa_conversa;
create policy fora_vendedor on public.wa_conversa as restrictive for all to authenticated
  using (case when (select not e_vendedor()) then true else canal_id in (select id from wa_canal where uso = 'particular') end)
  with check (case when (select not e_vendedor()) then true else canal_id in (select id from wa_canal where uso = 'particular') end);
drop policy if exists fora_vendedor on public.wa_mensagem;
create policy fora_vendedor on public.wa_mensagem as restrictive for all to authenticated
  using (case when (select not e_vendedor()) then true else wa_conversa_particular(conversa_id) end)
  with check (case when (select not e_vendedor()) then true else wa_conversa_particular(conversa_id) end);

create or replace function wa_procurar(p_q text, p_uso text default null, p_comercial boolean default null,
  p_canal text default null, p_arquivos boolean default false, p_limite int default 60)
returns setof jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare q text := lower(trim(coalesce(p_q, '')));
        v_uso text := case when e_vendedor() then 'particular' else p_uso end;   -- o vendedor só procura no dele (0189)
begin
  if not e_equipe() then raise exception 'sem acesso' using errcode = '42501'; end if;
  if length(q) < 3 then return; end if;
  return query
    select jsonb_build_object('id', m.id, 'conversa_id', m.conversa_id, 'eco', m.eco, 'tipo', m.tipo, 'texto', m.texto,
      'anexo', m.anexo, 'autor', m.autor, 'quando', m.quando,
      'conversa', jsonb_build_object('id', c.id, 'nome', c.nome, 'telefone', c.telefone, 'grupo', c.grupo, 'ultima_em', c.ultima_em,
        'primeira_em', c.primeira_em, 'ultima_de_fora', c.ultima_de_fora, 'respondida_em', c.respondida_em, 'lida_em', c.lida_em,
        'nao_lida', c.nao_lida, 'anuncio', c.anuncio, 'atendimento_id', c.atendimento_id, 'lead_id', c.lead_id,
        'canal', jsonb_build_object('slug', k.slug, 'nome', k.nome, 'atendente', k.atendente, 'comercial', k.comercial, 'uso', k.uso)))
    from wa_mensagem m
    join wa_conversa c on c.id = m.conversa_id
    join wa_canal k on k.id = c.canal_id
    where c.franquia_id = minha_franquia()
      and wa_busca_texto(m.texto, m.anexo, m.leitura) like '%' || replace(replace(q, '%', ''), '_', '\_') || '%'
      and (v_uso is null or k.uso = v_uso)
      and (p_comercial is null or k.comercial = p_comercial)
      and (p_canal is null or k.slug = p_canal)
      and (not p_arquivos or m.tipo = 'midia')
    order by m.quando desc
    limit least(greatest(coalesce(p_limite, 60), 1), 200);
end $$;

-- Quem escreve num número particular vira cliente do CRM. Nunca derruba a mensagem: erro aqui é engolido.
create or replace function wa_conversa_vira_cliente() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_fone text := regexp_replace(coalesce(new.telefone, ''), '\D', '', 'g');
begin
  if coalesce(new.grupo, false) then return new; end if;
  if not exists (select 1 from wa_canal k where k.id = new.canal_id and k.uso = 'particular') then return new; end if;
  if length(v_fone) > 11 and left(v_fone, 2) = '55' then v_fone := substr(v_fone, 3); end if;
  if length(v_fone) < 10 then return new; end if;
  if exists (select 1 from cliente_particular where franquia_id = new.franquia_id and telefone like '%' || right(v_fone, 8)) then return new; end if;
  insert into cliente_particular (franquia_id, nome, telefone, origem, etapa, vendedor_id, historico)
  values (new.franquia_id, coalesce(nullif(trim(new.nome), ''), v_fone), v_fone,
          case when new.anuncio is not null then U&'An\00FAncio' else 'WhatsApp' end, 'novo', null,
          jsonb_build_array(jsonb_build_object('em', now(), 'por_nome', 'WhatsApp', 'tipo', 'cadastro',
            'texto', 'Escreveu no WhatsApp da venda a particular' || case when new.anuncio is not null then U&' (an\00FAncio)' else '' end)));
  return new;
exception when others then return new;
end $$;
drop trigger if exists wa_conversa_vira_cliente on wa_conversa;
create trigger wa_conversa_vira_cliente after insert on wa_conversa for each row execute function wa_conversa_vira_cliente();
