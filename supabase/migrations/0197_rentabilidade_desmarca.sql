-- 0197 — o conferido da Rentabilidade se desmarca sozinho quando um valor do carro muda (03/12/2026, o Derek).
-- Mora no banco, em gatilho, porque o valor muda por muitos caminhos (a ficha do estoque, o check list que puxa a
-- compra, a conciliacao que cria custo, a receita extra). `rent_reconferir` guarda o que mudou e quem tinha conferido,
-- para a tela dizer por que a marca saiu; marcar de novo limpa.
-- Custo que so foi PAGO pelo mesmo valor previsto nao desmarca: a rentabilidade nao mudou.

alter table estoque add column if not exists rent_reconferir text;

create or replace function rent_desmarca_estoque() returns trigger as $$
begin
  if old.rent_conferido_em is not null and new.rent_conferido_em is not distinct from old.rent_conferido_em
     and (new.valor_compra is distinct from old.valor_compra or new.valor_venda is distinct from old.valor_venda) then
    new.rent_reconferir := (case when new.valor_venda is distinct from old.valor_venda then 'o valor de venda' else 'o valor ao cliente' end)
      || ' mudou em ' || to_char(now() at time zone 'America/Sao_Paulo', 'DD/MM HH24:MI')
      || '; estava conferido por ' || coalesce(old.rent_conferido_por_nome, '?');
    new.rent_conferido_em := null; new.rent_conferido_por := null; new.rent_conferido_por_nome := null;
  elsif new.rent_conferido_em is not null and old.rent_conferido_em is null then
    new.rent_reconferir := null;
  end if;
  return new;
end $$ language plpgsql;

drop trigger if exists rent_desmarca on estoque;
create trigger rent_desmarca before update on estoque for each row execute function rent_desmarca_estoque();

create or replace function rent_desmarca_custo() returns trigger as $$
declare eid uuid;
begin
  if tg_op = 'UPDATE' then
    if coalesce(new.realizado, new.previsto) is not distinct from coalesce(old.realizado, old.previsto)
       and new.tipo is not distinct from old.tipo and new.estoque_id = old.estoque_id then return null; end if;
  end if;
  if tg_op = 'DELETE' then eid := old.estoque_id; else eid := new.estoque_id; end if;
  update estoque set
      rent_reconferir = 'um custo do carro mudou em ' || to_char(now() at time zone 'America/Sao_Paulo', 'DD/MM HH24:MI')
        || '; estava conferido por ' || coalesce(rent_conferido_por_nome, '?'),
      rent_conferido_em = null, rent_conferido_por = null, rent_conferido_por_nome = null
    where id = eid and rent_conferido_em is not null;
  return null;
end $$ language plpgsql security definer set search_path = public, pg_temp;

drop trigger if exists rent_desmarca_custo on estoque_custo;
create trigger rent_desmarca_custo after insert or update or delete on estoque_custo for each row execute function rent_desmarca_custo();

notify pgrst, 'reload schema';
