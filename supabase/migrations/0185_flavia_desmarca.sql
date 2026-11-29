-- =====================================================================
-- 0185 - A Flavia desmarca quando o cliente cancela
--
-- O Derek, em 29/11/2026, depois de ler os 30 "nao veio" da Flavia da
-- semana de 23/11: uns 12 tinham cancelado na conversa ("pode cancelar",
-- "estou a 800 km", "vou suspender a venda") e o horario ficou na agenda -
-- contou como falta e ainda recebeu lembrete, "estamos te esperando" e a
-- retomada.
--
-- `ia_lead_desmarcar`: o lead agendado ou confirmado do telefone da
-- conversa (DDD + oito ultimos) perde o horario. 'depois' volta para
-- em_contato (o follow-up e a pre-venda seguem); 'desistiu' vai para
-- perdido. O horario fica em `remarcacoes` com `cancelou: true` e o motivo
-- vai para as observacoes. Lembrete (agendado/confirmado) e retomada
-- (nao_compareceu) param sozinhos pelo status.
-- =====================================================================

create or replace function ia_lead_desmarcar(p_segredo text, p_conversa uuid, p_tipo text, p_motivo text)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  x wa_conversa;
  v_id uuid;
  v_nota text;
begin
  if not ia_chave_ok(p_segredo) then raise exception 'sem permissao' using errcode = '42501'; end if;
  if p_tipo not in ('depois', 'desistiu') then return null; end if;
  select * into x from wa_conversa where id = p_conversa;
  if x.id is null or length(regexp_replace(coalesce(x.telefone, ''), '\D', '', 'g')) < 10 then return null; end if;
  v_nota := '[' || to_char(now() at time zone 'America/Sao_Paulo', 'DD/MM HH24:MI') || ' - IA Flavia] Cliente desmarcou'
            || case when p_tipo = 'desistiu' then ' e desistiu' else '' end
            || coalesce(': ' || nullif(left(trim(p_motivo), 300), ''), '');
  update lead l
     set remarcacoes = coalesce(l.remarcacoes, '[]'::jsonb)
                       || jsonb_build_array(jsonb_build_object('de', l.agendado_para, 'em', now(), 'cancelou', true,
                                                               'motivo', left(coalesce(p_motivo, ''), 300))),
         agendado_para = null,
         status = case when p_tipo = 'desistiu' then 'perdido'::lead_status else 'em_contato'::lead_status end,
         observacoes = coalesce(nullif(l.observacoes, '') || E'\n', '') || v_nota
   where l.id = (select l2.id from lead l2
                  where l2.franquia_id = x.franquia_id and l2.excluido_em is null
                    and l2.status in ('agendado', 'confirmado')
                    and right(regexp_replace(coalesce(l2.telefone, ''), '\D', '', 'g'), 8) = right(regexp_replace(x.telefone, '\D', '', 'g'), 8)
                  order by l2.agendado_para nulls last limit 1)
  returning l.id into v_id;
  return v_id;
end;
$$;
revoke all on function ia_lead_desmarcar(text, uuid, text, text) from public;
grant execute on function ia_lead_desmarcar(text, uuid, text, text) to anon, authenticated;
