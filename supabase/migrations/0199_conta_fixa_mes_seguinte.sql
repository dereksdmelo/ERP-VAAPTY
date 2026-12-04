-- 0199 — conta fixa que vence no mês seguinte (04/12/2026, o Derek)
--
-- O aluguel de outubro é pago em novembro. O título de outubro nascia vencendo em 08/10, e o pagamento
-- de 09/11 casava sozinho com o título de NOVEMBRO (vencimento 08/11): o aluguel de outubro ia para o
-- DRE de novembro. Com a marca, o título da competência X vence no mês X+1; a competência não muda.

alter table fin_conta_fixa add column if not exists vence_mes_seguinte boolean not null default false;
