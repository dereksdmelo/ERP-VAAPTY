-- 0193 — A competência do juro é o mês em que o dinheiro rendeu, e não se troca (01/12/2026).
--
-- O juro de novembro do Derek (sócio) nasceu certo à meia-noite de 01/12, competência 11/2026,
-- vencendo 05/12. Às 15h40 a competência foi trocada para 12/2026 (o pagamento é em dezembro).
-- A guarda do `fin_juros_gerar` procura o juro do mês PELA COMPETÊNCIA: às 16h ela não achou o de
-- novembro e gerou outro — dois títulos de R$ 2.900 — e o de dezembro, quando chegasse a hora,
-- não seria gerado (já haveria um "de dezembro").
--
-- Trocar a competência de um juro gerado passa a ser recusado. O vencimento continua editável:
-- é ele que diz quando o dinheiro sai. Para tirar um juro, cancela-se.

create or replace function fin_juros_trava_competencia() returns trigger
language plpgsql as $$
begin
  if old.origem in ('juros_investidor', 'juros_capitalizado') and new.competencia is distinct from old.competencia then
    raise exception '%', U&'A compet\00EAncia de um juro \00E9 o m\00EAs em que o dinheiro rendeu e n\00E3o muda: trocar faz o sistema gerar o juro daquele m\00EAs de novo. Para mudar quando ele \00E9 pago, troque o vencimento.'
      using errcode = 'P0001';
  end if;
  return new;
end $$;

drop trigger if exists fin_juros_trava_competencia on fin_lancamento;
create trigger fin_juros_trava_competencia before update of competencia on fin_lancamento
  for each row execute function fin_juros_trava_competencia();

-- O título a mais: o original, que teve a competência trocada para 12/2026. Fica o de 11/2026
-- (3d5744a7…), gerado às 16h. Cancelado, não apagado (o histórico fica no fin_log).
update fin_lancamento set situacao = 'cancelado',
       observacao = coalesce(observacao, '') || U&' \00B7 cancelado em 01/12/2026: repetido (a compet\00EAncia foi trocada de 11 para 12/2026 e o juro de novembro foi gerado de novo)'
 where id = 'bf836fb1-a4ad-4cb4-bb45-ad6c75c39835' and situacao = 'aberto';
