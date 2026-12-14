-- Capacitación de El Turquito (2026-12-14): quién arma y quién reparte cada pedido, tiempos del pedido,
-- vencimiento del producto y tareas que se repiten.

-- ============================================================================
-- 1) Pedidos: armado por / repartidor
-- ============================================================================
alter table public.pedidos
  add column armado_por uuid references public.usuarios (id) on delete set null,
  add column repartidor_id uuid references public.usuarios (id) on delete set null;

create index pedidos_armado_por_idx on public.pedidos (armado_por) where armado_por is not null;
create index pedidos_repartidor_idx on public.pedidos (repartidor_id) where repartidor_id is not null;

-- Las personas elegidas tienen que ser de la misma cuenta (mismo error que cualquier referencia ajena)
drop trigger trg_00_cuenta_sellar on public.pedidos;
create trigger trg_00_cuenta_sellar before insert or update on public.pedidos
  for each row execute function public.cuenta_sellar('cliente_id:clientes', 'armado_por:usuarios', 'repartidor_id:usuarios');

-- Quien pasa el pedido a «En preparación» queda como quien lo arma, y quien lo pasa a «En camino», como repartidor,
-- salvo que ya haya alguien elegido. El bot y los scripts (sin sesión) no asignan a nadie.
create function public.pedidos_equipo()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.estado is distinct from old.estado then
    if new.estado = 'en_preparacion' and new.armado_por is null then
      new.armado_por := (select auth.uid());
    elsif new.estado = 'en_camino' and new.repartidor_id is null then
      new.repartidor_id := (select auth.uid());
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.pedidos_equipo() from public, anon, authenticated;

create trigger trg_pedidos_equipo before update on public.pedidos
  for each row execute function public.pedidos_equipo();

grant insert (armado_por, repartidor_id), update (armado_por, repartidor_id) on public.pedidos to authenticated;

-- `p.*` se expande al crear la vista: se recrea para sumar las columnas nuevas
drop view public.pedidos_resumen;
create view public.pedidos_resumen with (security_invoker = on) as
select
  p.*,
  c.nombre_completo as cliente_nombre,
  c.telefono as cliente_telefono,
  (select o.id from public.oportunidades o where o.pedido_id = p.id) as venta_id,
  nullif(btrim(concat_ws(' ', uc.nombre, uc.apellido)), '') as creado_por_nombre,
  nullif(btrim(concat_ws(' ', um.nombre, um.apellido)), '') as actualizado_por_nombre,
  public.normalizar_busqueda(concat_ws(' ',
    p.id::text, p.titulo, c.nombre_completo, p.direccion, p.nota, p.telefono_whatsapp, c.telefono
  )) as busqueda,
  nullif(btrim(concat_ws(' ', ua.nombre, ua.apellido)), '') as armado_por_nombre,
  nullif(btrim(concat_ws(' ', ur.nombre, ur.apellido)), '') as repartidor_nombre
from public.pedidos p
join public.clientes c on c.id = p.cliente_id
left join public.usuarios uc on uc.id = p.creado_por
left join public.usuarios um on um.id = p.actualizado_por
left join public.usuarios ua on ua.id = p.armado_por
left join public.usuarios ur on ur.id = p.repartidor_id;

grant select on public.pedidos_resumen to authenticated;

-- ============================================================================
-- 2) Tiempos del pedido (salen del historial de estados; sin pedidos de prueba)
-- ============================================================================
create view public.pedidos_tiempos with (security_invoker = on) as
select
  p.id as pedido_id,
  p.estado,
  p.origen,
  p.tipo_entrega,
  p.creado_en,
  p.entrega_en,
  p.entregado_en,
  p.armado_por,
  p.repartidor_id,
  nullif(btrim(concat_ws(' ', ua.nombre, ua.apellido)), '') as armado_por_nombre,
  nullif(btrim(concat_ws(' ', ur.nombre, ur.apellido)), '') as repartidor_nombre,
  h.preparacion_en,
  h.salida_en,
  extract(hour from p.creado_en at time zone 'America/Argentina/Buenos_Aires')::int as hora
from public.pedidos p
left join public.usuarios ua on ua.id = p.armado_por
left join public.usuarios ur on ur.id = p.repartidor_id
left join lateral (
  select
    min(x.fecha) filter (where x.estado = 'en_preparacion') as preparacion_en,
    min(x.fecha) filter (where x.estado in ('en_camino', 'listo_para_retirar')) as salida_en
  from public.pedido_historial x
  where x.pedido_id = p.id
) h on true
where not p.prueba;

grant select on public.pedidos_tiempos to authenticated;

-- ============================================================================
-- 3) Vencimiento del producto
-- ============================================================================
alter table public.productos add column vence_en date;

grant insert (vence_en), update (vence_en) on public.productos to authenticated;

-- Las columnas nuevas van al final: se repiten las 17 de 20261211100000 y se suma `vence_en`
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
  p.etiquetas,
  p.vence_en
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

create or replace view public.stock_resumen with (security_invoker = on) as
select
  p.id,
  p.nombre,
  p.precio,
  p.activo,
  p.controla_stock,
  p.stock_minimo,
  coalesce(s.stock_actual, 0)::numeric(14, 2) as stock_actual,
  round(p.precio * coalesce(s.stock_actual, 0), 2) as valor,
  case
    when not p.controla_stock then 'sin_control'
    when coalesce(s.stock_actual, 0) <= 0 then 'sin_stock'
    when coalesce(s.stock_actual, 0) <= p.stock_minimo then 'bajo'
    else 'ok'
  end as estado,
  s.ultimo_movimiento,
  public.normalizar_busqueda(concat_ws(' ', p.nombre, p.descripcion, p.codigo_barras, p.codigo)) as busqueda,
  p.creado_en,
  p.actualizado_en,
  p.codigo_barras,
  p.codigo,
  p.vence_en
from public.productos p
left join lateral (
  select sum(m.cantidad) as stock_actual, max(m.creado_en) as ultimo_movimiento
  from public.stock_movimientos m
  where m.producto_id = p.id
) s on true;

grant select on public.productos_resumen to authenticated;
grant select on public.stock_resumen to authenticated;

-- ============================================================================
-- 4) Tareas que se repiten
-- ============================================================================
alter table public.actividades
  add column repite text check (repite in ('diaria', 'semanal', 'mensual'));

-- Al completar una tarea que se repite nace la siguiente, a la misma hora local, en la primera fecha futura.
-- Completarla de nuevo después de reabrirla no duplica: si ya hay una pendiente igual, no crea otra.
create function public.actividades_repetir()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_zona constant text := 'America/Argentina/Buenos_Aires';
  v_paso interval := case new.repite when 'diaria' then interval '1 day' when 'semanal' then interval '7 days' else interval '1 month' end;
  v_local timestamp := new.fecha at time zone v_zona;
  v_siguiente timestamptz;
  v_vueltas int := 0;
begin
  if new.repite is null or not new.completada or old.completada then
    return null;
  end if;
  loop
    v_local := v_local + v_paso;
    v_siguiente := v_local at time zone v_zona;
    v_vueltas := v_vueltas + 1;
    exit when v_siguiente > now() or v_vueltas >= 400;
  end loop;
  if exists (
    select 1 from public.actividades a
    where a.cliente_id = new.cliente_id and a.titulo = new.titulo and a.tipo = new.tipo
      and a.repite = new.repite and not a.completada and a.fecha = v_siguiente
  ) then
    return null;
  end if;
  insert into public.actividades (tipo, cliente_id, oportunidad_id, titulo, descripcion, fecha, asignados, repite, cuenta_id, creado_por)
  values (new.tipo, new.cliente_id, new.oportunidad_id, new.titulo, new.descripcion, v_siguiente, new.asignados, new.repite,
          new.cuenta_id, new.actualizado_por);
  return null;
end;
$$;

revoke all on function public.actividades_repetir() from public, anon, authenticated;

create trigger trg_actividades_repetir after update of completada on public.actividades
  for each row execute function public.actividades_repetir();

-- `a.*` se expande al crear la vista: se recrea para sumar `repite`
drop view public.actividades_resumen;
create view public.actividades_resumen with (security_invoker = on) as
select
  a.*,
  c.nombre_completo as cliente_nombre,
  op.producto_servicio as oportunidad_nombre,
  (
    select string_agg(nullif(btrim(concat_ws(' ', u.nombre, u.apellido)), ''), ', ' order by u.nombre, u.apellido)
    from public.usuarios u
    where u.id = any (a.asignados)
  ) as asignado_nombre,
  nullif(btrim(concat_ws(' ', uc.nombre, uc.apellido)), '') as creado_por_nombre,
  nullif(btrim(concat_ws(' ', um.nombre, um.apellido)), '') as actualizado_por_nombre,
  (not a.completada and a.fecha < now()) as vencida,
  public.normalizar_busqueda(concat_ws(' ', a.titulo, c.nombre_completo, a.descripcion)) as busqueda,
  c.tipo as cliente_tipo
from public.actividades a
join public.clientes c on c.id = a.cliente_id
left join public.oportunidades op on op.id = a.oportunidad_id
left join public.usuarios uc on uc.id = a.creado_por
left join public.usuarios um on um.id = a.actualizado_por;

grant select on public.actividades_resumen to authenticated;

-- ============================================================================
-- 5) Panel: carga de pedidos por hora, equipo y lo que está en curso
-- ============================================================================
-- Respeta los permisos de quien llama (security invoker): sin el módulo Pedidos no ve nada. Los tiempos van en
-- segundos. `por_hora` cuenta los pedidos del período según la hora (de Argentina) en que entraron.
create function public.panel_pedidos(p_desde date, p_hasta date)
returns jsonb
language sql stable
set search_path = ''
as $$
  with periodo as (
    select * from public.pedidos_tiempos t
    where (t.creado_en at time zone 'America/Argentina/Buenos_Aires')::date between p_desde and p_hasta
  )
  select jsonb_build_object(
    'total', (select count(*) from periodo),
    'por_hora', (
      select coalesce(jsonb_agg(jsonb_build_object('hora', h, 'pedidos', coalesce(c.n, 0)) order by h), '[]'::jsonb)
      from generate_series(0, 23) as h
      left join (select hora, count(*) as n from periodo group by hora) c on c.hora = h
    ),
    'armado', (
      select coalesce(jsonb_agg(x order by x.pedidos desc), '[]'::jsonb) from (
        select
          p.armado_por as usuario_id,
          coalesce(max(p.armado_por_nombre), 'Sin asignar') as nombre,
          count(*) as pedidos,
          avg(extract(epoch from (p.salida_en - p.preparacion_en)))
            filter (where p.salida_en >= p.preparacion_en) as segundos_promedio
        from periodo p
        where p.armado_por is not null
        group by p.armado_por
      ) x
    ),
    'reparto', (
      select coalesce(jsonb_agg(x order by x.pedidos desc), '[]'::jsonb) from (
        select
          p.repartidor_id as usuario_id,
          coalesce(max(p.repartidor_nombre), 'Sin asignar') as nombre,
          count(*) as pedidos,
          avg(extract(epoch from (p.entregado_en - p.salida_en)))
            filter (where p.entregado_en >= p.salida_en) as segundos_promedio
        from periodo p
        where p.repartidor_id is not null
        group by p.repartidor_id
      ) x
    ),
    'promedios', (
      select jsonb_build_object(
        'espera', avg(extract(epoch from (p.preparacion_en - p.creado_en))) filter (where p.preparacion_en >= p.creado_en),
        'armado', avg(extract(epoch from (p.salida_en - p.preparacion_en))) filter (where p.salida_en >= p.preparacion_en),
        'total', avg(extract(epoch from (p.entregado_en - p.creado_en))) filter (where p.entregado_en >= p.creado_en)
      )
      from periodo p
    ),
    'en_curso', (
      select jsonb_build_object(
        'nuevo', count(*) filter (where t.estado = 'nuevo'),
        'en_preparacion', count(*) filter (where t.estado = 'en_preparacion'),
        'salida', count(*) filter (where t.estado in ('en_camino', 'listo_para_retirar'))
      )
      from public.pedidos_tiempos t
      where t.estado in ('nuevo', 'en_preparacion', 'en_camino', 'listo_para_retirar')
    )
  );
$$;

revoke all on function public.panel_pedidos(date, date) from public, anon;
grant execute on function public.panel_pedidos(date, date) to authenticated;
