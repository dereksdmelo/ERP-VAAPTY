-- 0195 · O CRLV do carro para o vendedor (03/12/2026, o Derek: "preciso que o vendedor tenha acesso ao CRLV do
-- veículo pra poder passar ficha").
--
-- O CRLV mora em `anexo`, pendurado no atendimento de quem VENDEU o carro à Vaapty (0008), e o vendedor não lê essa
-- tabela (fora_vendedor, 0186): ali também estão a CNH e o comprovante do dono antigo. Esta função abre SÓ o CRLV, e
-- só de carro que está na vitrine particular — o do pátio, ou o de fora do estoque aprovado (ou pendente) pelo
-- gerente. Devolve o caminho no bucket privado; quem assina o link é o `api/foto.js` (decisão 9), e o caminho sozinho
-- não abre nada sem a chave do Storage.

create or replace function particular_crlv(p_estoque uuid default null, p_vitrine uuid default null)
returns table (caminho text, nome text, tipo text, criado_em timestamptz)
language sql stable security definer set search_path = public, pg_temp as $$
  with carro as (
    select coalesce(e.atendimento_id, v.atendimento_id) as atendimento_id
      from estoque e left join veiculo v on v.id = e.veiculo_id
     where p_estoque is not null and e.id = p_estoque and e.franquia_id = minha_franquia()
       and e.situacao = 'em_estoque' and coalesce(e.natureza, 'compra') = 'compra'
    union all
    select p.atendimento_id
      from vitrine_particular p
     where p_vitrine is not null and p.id = p_vitrine and p.franquia_id = minha_franquia()
       and p.estado in ('aprovado', 'pendente')
  )
  select a.caminho, a.nome, a.tipo, a.criado_em
    from carro c join anexo a on a.atendimento_id = c.atendimento_id
   where e_equipe() and a.rotulo ilike '%crlv%' and a.caminho is not null
   order by a.criado_em desc
   limit 1
$$;
revoke all on function particular_crlv(uuid, uuid) from public, anon;
grant execute on function particular_crlv(uuid, uuid) to authenticated;
