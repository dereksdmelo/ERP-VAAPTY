-- 0196 — o "conferido" da Rentabilidade (03/12/2026, a Amanda pelo suporte: "colocar algo que eu possa dar um check
-- que o processo foi conferido aqui pela rentabilidade"). Uma marca por carro vendido, com quem conferiu e quando,
-- carimbada pelo servidor. Só o financeiro e o gerente marcam (conferido no `api/veiculo.js`).

alter table estoque add column if not exists rent_conferido_em timestamptz;
alter table estoque add column if not exists rent_conferido_por uuid references perfil(id) on delete set null;
alter table estoque add column if not exists rent_conferido_por_nome text;

notify pgrst, 'reload schema';
