-- 0200 · O carro cadastrado à mão no Estoque (04/12/2026).
-- Sem atendimento, não há cliente de onde tirar o nome de quem vendeu: ele
-- fica no próprio carro, e o título "Pagar ao cliente" (0119) o usa.
alter table estoque add column if not exists comprado_de text;
