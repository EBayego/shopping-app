begin;
create extension if not exists pgtap with schema extensions;
select extensions.plan(6);

select extensions.is((select method from private.resolve_product_concept('leche')), 'EXACT_NAME', 'exact concepts keep their existing resolution');
select extensions.is((select method from private.resolve_product_concept('papas')), 'EXACT_ALIAS', 'existing aliases remain usable');
select extensions.is((select count(*) from private.resolve_product_concept('leche corporal')), 0::bigint, 'excluded product types cannot resolve as milk');
select extensions.is((select product_concept_id from private.resolve_product_concept('tomate triturado')),
  (select id from public.product_concepts where normalized_name = 'tomate triturado'), 'specific tomato form wins without assigning fresh tomato');

insert into public.product_concepts (name, normalized_name, base_name, aliases)
values ('Concepto ambiguo de prueba', 'concepto ambiguo de prueba', 'concepto', array['leche']);
select extensions.is((select count(*) from private.resolve_product_concept('leche')), 0::bigint, 'competing aliases require review instead of UUID tie-breaking');
select extensions.is((select count(*) from private.resolve_product_concept('')), 0::bigint, 'empty input never resolves');

select * from extensions.finish();
rollback;
