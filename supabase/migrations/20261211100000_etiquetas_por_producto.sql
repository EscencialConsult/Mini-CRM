-- ============================================================================
-- Etiquetas por producto
-- ============================================================================
-- Cada producto lleva sus etiquetas (`productos.etiquetas`, ids del catálogo de etiquetas, hasta 10). Cuando un
-- pedido de una landing o de WhatsApp se registra, el cliente recibe las etiquetas de TODOS los productos que
-- pidió, sumadas a las que ya tenía (nunca se le quita ninguna). Así «según lo que pidan» queda anotado en el
-- cliente y se filtra desde Clientes con el filtro de siempre.
--
-- Qué NO hace:
--   · los pedidos cargados a mano por el equipo (origen «manual») no etiquetan: lo decide una persona;
--   · los pedidos de prueba (`prueba = true`) no etiquetan;
--   · cambiar las etiquetas de un producto no re-etiqueta a quienes ya lo pidieron.
-- Borrar una etiqueta la quita también de los productos (como ya hacía con los clientes).

-- ----------------------------------------------------------------------------
-- 1) La columna
-- ----------------------------------------------------------------------------
alter table public.productos add column etiquetas bigint[] not null default '{}';
alter table public.productos
  add constraint productos_etiquetas_maximo check (cardinality(etiquetas) <= 10);
create index productos_etiquetas_idx on public.productos using gin (etiquetas);

-- Sin repetidas ni nulas, en el orden en que se pusieron, y todas existentes (y de la cuenta: con RLS, el
-- invocador solo ve las etiquetas de su cuenta). Mismo criterio que clientes_normalizar_etiquetas.
create function public.productos_normalizar_etiquetas()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.etiquetas := coalesce(
    array(
      select t.id
      from unnest(new.etiquetas) with ordinality as t(id, posicion)
      where t.id is not null
      group by t.id
      order by min(t.posicion)
    ),
    '{}'::bigint[]
  );
  if exists (
    select 1 from unnest(new.etiquetas) as t(id)
    where not exists (select 1 from public.etiquetas e where e.id = t.id)
  ) then
    raise exception 'Una de las etiquetas ya no existe: recargá la página' using errcode = '23514';
  end if;
  if cardinality(new.etiquetas) > 10 then
    raise exception 'Un producto puede llevar hasta 10 etiquetas' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function public.productos_normalizar_etiquetas() from public, anon, authenticated;

create trigger trg_03_productos_etiquetas
  before insert or update of etiquetas on public.productos
  for each row execute function public.productos_normalizar_etiquetas();

-- Como nombre, precio y códigos: quien tiene el módulo «productos» las escribe desde la API
grant insert (etiquetas), update (etiquetas) on public.productos to authenticated;

-- ----------------------------------------------------------------------------
-- 2) Borrar una etiqueta la quita de los clientes Y de los productos
-- ----------------------------------------------------------------------------
create or replace function public.etiquetas_quitar_de_clientes()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.clientes
  set etiquetas = array_remove(etiquetas, old.id)
  where etiquetas @> array[old.id];
  update public.productos
  set etiquetas = array_remove(etiquetas, old.id)
  where etiquetas @> array[old.id];
  return old;
end;
$$;

-- ----------------------------------------------------------------------------
-- 3) Vistas: las etiquetas del producto (y cuántos productos lleva cada etiqueta) van al final
-- ----------------------------------------------------------------------------
-- productos_resumen: las 16 columnas de 20261205110000 en el mismo orden, más `etiquetas`. La búsqueda también
-- encuentra por el nombre de las etiquetas, como Clientes.
create or replace view public.productos_resumen with (security_invoker = on) as
select
  p.id,
  p.nombre,
  p.descripcion,
  p.precio,
  p.activo,
  p.creado_en,
  p.actualizado_en,
  p.creado_por,
  p.actualizado_por,
  coalesce(op.n, 0)::int as oportunidades,
  nullif(btrim(concat_ws(' ', uc.nombre, uc.apellido)), '') as creado_por_nombre,
  nullif(btrim(concat_ws(' ', um.nombre, um.apellido)), '') as actualizado_por_nombre,
  public.normalizar_busqueda(concat_ws(' ',
    p.nombre, p.descripcion, p.codigo_barras, p.codigo,
    (select string_agg(e.nombre, ' ') from public.etiquetas e where e.id = any (p.etiquetas))
  )) as busqueda,
  coalesce(pe.n, 0)::int as pedidos,
  p.codigo_barras,
  p.codigo,
  p.etiquetas
from public.productos p
left join public.usuarios uc on uc.id = p.creado_por
left join public.usuarios um on um.id = p.actualizado_por
left join (
  select (l.valor ->> 'producto_id')::bigint as producto_id, count(distinct o.id) as n
  from public.oportunidades o
  cross join lateral jsonb_array_elements(o.productos) as l(valor)
  where jsonb_typeof(l.valor -> 'producto_id') = 'number' and (l.valor ->> 'producto_id') ~ '^[0-9]{1,18}$'
  group by 1
) op on op.producto_id = p.id
left join (
  select (l.valor ->> 'producto_id')::bigint as producto_id, count(distinct pe.id) as n
  from public.pedidos pe
  cross join lateral jsonb_array_elements(pe.productos) as l(valor)
  where jsonb_typeof(l.valor -> 'producto_id') = 'number' and (l.valor ->> 'producto_id') ~ '^[0-9]{1,18}$'
  group by 1
) pe on pe.producto_id = p.id;

-- etiquetas_resumen: las 7 columnas de 20261205110000, más cuántos productos la llevan
create or replace view public.etiquetas_resumen with (security_invoker = on) as
select
  e.id,
  e.nombre,
  e.color,
  e.creado_en,
  e.creado_por,
  coalesce(ce.n, 0)::int as clientes,
  nullif(btrim(concat_ws(' ', u.nombre, u.apellido)), '') as creado_por_nombre,
  coalesce(pr.n, 0)::int as productos
from public.etiquetas e
left join public.usuarios u on u.id = e.creado_por
left join (
  select t.etiqueta_id, count(distinct c.id) as n
  from public.clientes c
  cross join lateral unnest(c.etiquetas) as t(etiqueta_id)
  group by 1
) ce on ce.etiqueta_id = e.id
left join (
  select t.etiqueta_id, count(distinct p.id) as n
  from public.productos p
  cross join lateral unnest(p.etiquetas) as t(etiqueta_id)
  group by 1
) pr on pr.etiqueta_id = e.id;

grant select on public.productos_resumen to authenticated;
grant select on public.etiquetas_resumen to authenticated;

-- ----------------------------------------------------------------------------
-- 4) El pedido de una landing o de WhatsApp etiqueta al cliente según lo que pidió
-- ----------------------------------------------------------------------------
-- AFTER INSERT: las líneas ya las armó la base (trg_10) y el cliente ya existe. SECURITY DEFINER porque la
-- persona que pide es anónima (landing) o el bot. Se mira la cuenta del pedido en los productos y en las
-- etiquetas, así que nunca se cuela una etiqueta de otra cuenta. Si una etiqueta se borró del catálogo, la
-- unión con `etiquetas` la descarta.
create function public.pedidos_etiquetar_cliente()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_etiquetas bigint[];
  v_origen text;
begin
  if jsonb_typeof(new.productos) is distinct from 'array' then
    return new;
  end if;

  v_etiquetas := array(
    select distinct t.etiqueta_id
    from jsonb_array_elements(new.productos) as l(valor)
    join public.productos p
      on p.cuenta_id = new.cuenta_id
     and p.id = case
           when (l.valor ->> 'producto_id') ~ '^[0-9]{1,18}$' then (l.valor ->> 'producto_id')::bigint
         end
    cross join lateral unnest(p.etiquetas) as t(etiqueta_id)
    join public.etiquetas e on e.id = t.etiqueta_id and e.cuenta_id = new.cuenta_id
    order by t.etiqueta_id
  );

  if cardinality(v_etiquetas) = 0 then
    return new;
  end if;

  -- La auditoría del cliente dice de dónde vino el cambio; el origen anterior se devuelve al terminar
  v_origen := coalesce(current_setting('crm.origen', true), '');
  perform set_config('crm.origen', 'Pedido #' || new.id || ' (etiquetas de los productos)', true);

  update public.clientes c
  set etiquetas = c.etiquetas || array(
    select x.id from unnest(v_etiquetas) as x(id) where not x.id = any (c.etiquetas)
  )
  where c.id = new.cliente_id and not c.etiquetas @> v_etiquetas;

  perform set_config('crm.origen', v_origen, true);
  return new;
end;
$$;
revoke all on function public.pedidos_etiquetar_cliente() from public, anon, authenticated;

-- Después de que el pedido (y su stock) se aceptaron: un rechazo por falta de stock deshace todo, también esto
create trigger trg_50_pedidos_etiquetar_cliente
  after insert on public.pedidos
  for each row
  when (new.origen in ('landing', 'whatsapp') and not new.prueba)
  execute function public.pedidos_etiquetar_cliente();
