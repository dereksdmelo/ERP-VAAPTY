-- =====================================================================
-- 0192 — A ORDEM DA FILA EDITADA PELO GERENTE (01/12/2026)
-- O gerente reordena a roda do dia (fila_dia); o registro da fila
-- (fila_evento) ganha o tipo 'ordem' para dizer quem mexeu e quando.
-- =====================================================================
alter table fila_evento drop constraint if exists fila_evento_tipo_check;
alter table fila_evento add constraint fila_evento_tipo_check
  check (tipo in ('vez','pulou','perdeu','especifico','fora_da_vez','correcao','credito','ordem'));
