-- 0203 (04/12/2026, o Derek) - dividir o titulo financeiro em titulos menores.
-- O titulo do contrato do carro nasce da linha de custo (custo:<id>); dividi-lo e dividir a linha. A linha original
-- fica marcada `desdobrado` (o check list nao refaz o total dela) e guarda a chave com que o check list a achava;
-- os pedacos novos apontam para ela em `desdobrado_de` e nascem como digitados a mao (do_fechamento falso).
alter table estoque_custo add column if not exists desdobrado boolean not null default false;
alter table estoque_custo add column if not exists chave_checklist text;
alter table estoque_custo add column if not exists desdobrado_de uuid references estoque_custo(id) on delete set null;
notify pgrst, 'reload schema';
insert into schema_migrations(arquivo) values ('0203_custo_desdobrado.sql') on conflict do nothing;
