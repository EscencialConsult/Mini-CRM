-- Dealflow · clientes que dejaron de comprar.
--
-- La lista de Clientes muestra la fecha de la última compra de cada uno y
-- permite filtrar «sin comprar hace más de N días» y «nunca compró», para
-- escribirles uno por uno. Nada se envía solo.
--
-- Una compra es:
--  · un pedido que no esté cancelado ni sea de prueba (fecha de alta del pedido), o
--  · una venta ganada (oportunidad con resultado 'ganada', fecha de cierre).
-- Un pedido «nuevo» ya cuenta (se entiende como pedido hecho). Un pedido entregado
-- ya genera su venta ganada: la fecha final es la mayor de las dos, en día de Argentina.
--
-- Cómo se guarda: una fila por cliente que compró, en `clientes_ultima_compra`, que
-- mantienen triggers sobre pedidos y oportunidades. Calcularla al leer (una función
-- por cliente) tardaba ~0,9 s con 5.000 clientes y 20.000 pedidos al filtrar u ordenar;
-- así es un join. Va en una tabla aparte y no en una columna de `clientes` porque
-- actualizar `clientes` dispararía su auditoría y cambiaría «actualizado por».
--
-- Va después de 20261205110000_rendimiento_y_endurecer (que define la vista).

-- ============================================================================
-- Índices: la última compra de un cliente es una búsqueda por (cliente, fecha)
-- ============================================================================
create index pedidos_cliente_creado_idx
  on public.pedidos (cliente_id, creado_en desc)
  where estado <> 'cancelado' and not prueba;

create index oportunidades_ganadas_cliente_idx
  on public.oportunidades (cliente_id, fecha_cierre desc)
  where resultado = 'ganada';

-- ============================================================================
-- Tabla: un día por cliente que compró (sin fila = nunca compró)
-- ============================================================================
create table public.clientes_ultima_compra (
  cliente_id bigint primary key references public.clientes (id) on delete cascade,
  cuenta_id bigint not null references public.cuentas (id) on delete cascade,
  ultima_compra date not null
);
-- Filtrar «anteriores a una fecha» dentro de la cuenta
create index clientes_ultima_compra_cuenta_idx on public.clientes_ultima_compra (cuenta_id, ultima_compra);

alter table public.clientes_ultima_compra enable row level security;
create policy aislar_cuenta on public.clientes_ultima_compra as restrictive
  for all to authenticated
  using (cuenta_id = (select public.mi_cuenta())) with check (cuenta_id = (select public.mi_cuenta()));
-- Quien puede ver la lista de clientes ve cuándo compró cada uno, aunque no tenga Pedidos ni Ventas:
-- las mismas condiciones que `clientes_select` (20261112120000_pedidos.sql)
create policy clientes_ultima_compra_select on public.clientes_ultima_compra
  for select to authenticated
  using ((select public.tiene_modulo('clientes', 'oportunidades', 'actividades', 'ventas', 'pedidos')));

-- Solo la escriben los triggers (security definer) y el servicio
revoke all on table public.clientes_ultima_compra from public, anon, authenticated;
grant select on public.clientes_ultima_compra to authenticated;
grant select, insert, update, delete on public.clientes_ultima_compra to service_role;

-- ============================================================================
-- Cálculo y mantenimiento
-- ============================================================================
-- Vuelve a calcular el día de un cliente desde sus pedidos y ventas
create function privado.recalcular_ultima_compra(p_cliente bigint)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_cuenta bigint;
  v_fecha date;
begin
  -- Un cliente por vez: dos transacciones que cambian pedidos del mismo cliente se turnan, y la segunda
  -- recalcula con lo que dejó la primera (sin esto, una fecha vieja podía pisar a la nueva).
  -- NO KEY UPDATE y no UPDATE: insertar un pedido toma KEY SHARE sobre el cliente, que choca con
  -- FOR UPDATE (dos pedidos simultáneos se bloquearían entre sí); con NO KEY UPDATE solo esperan el turno.
  select c.cuenta_id into v_cuenta from public.clientes c where c.id = p_cliente for no key update;
  -- El cliente ya no existe (borrado en cascada): su fila se va con él
  if v_cuenta is null then
    return;
  end if;

  select greatest(
    (
      select max((p.creado_en at time zone 'America/Argentina/Buenos_Aires')::date)
      from public.pedidos p
      where p.cliente_id = p_cliente and p.estado <> 'cancelado' and not p.prueba
    ),
    (
      select max(o.fecha_cierre)
      from public.oportunidades o
      where o.cliente_id = p_cliente and o.resultado = 'ganada'
    )
  ) into v_fecha;

  if v_fecha is null then
    delete from public.clientes_ultima_compra where cliente_id = p_cliente;
  else
    insert into public.clientes_ultima_compra (cliente_id, cuenta_id, ultima_compra)
    values (p_cliente, v_cuenta, v_fecha)
    on conflict (cliente_id) do update
      set ultima_compra = excluded.ultima_compra
      where public.clientes_ultima_compra.ultima_compra is distinct from excluded.ultima_compra;
  end if;
end;
$$;
revoke all on function privado.recalcular_ultima_compra(bigint) from public, anon, authenticated;

-- Triggers (AFTER, por fila): pedidos y oportunidades avisan qué cliente cambió
create function privado.ultima_compra_cambio()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if tg_op in ('INSERT', 'UPDATE') then
    perform privado.recalcular_ultima_compra(new.cliente_id);
  end if;
  if tg_op = 'DELETE' or (tg_op = 'UPDATE' and old.cliente_id is distinct from new.cliente_id) then
    perform privado.recalcular_ultima_compra(old.cliente_id);
  end if;
  return null;
end;
$$;
revoke all on function privado.ultima_compra_cambio() from public, anon, authenticated;

create trigger trg_91_pedidos_ultima_compra
  after insert or delete or update of estado, prueba, cliente_id, creado_en on public.pedidos
  for each row execute function privado.ultima_compra_cambio();
create trigger trg_91_oportunidades_ultima_compra
  after insert or delete or update of resultado, fecha_cierre, cliente_id on public.oportunidades
  for each row execute function privado.ultima_compra_cambio();

-- Lo que ya existe
insert into public.clientes_ultima_compra (cliente_id, cuenta_id, ultima_compra)
select c.id, c.cuenta_id, max(f.dia)
from public.clientes c
join (
  select p.cliente_id, (p.creado_en at time zone 'America/Argentina/Buenos_Aires')::date as dia
  from public.pedidos p
  where p.estado <> 'cancelado' and not p.prueba
  union all
  select o.cliente_id, o.fecha_cierre
  from public.oportunidades o
  where o.resultado = 'ganada'
) f on f.cliente_id = c.id
group by c.id, c.cuenta_id;

-- ============================================================================
-- clientes_resumen: las mismas 30 columnas de 20261205110000, en el mismo orden,
-- y `ultima_compra` al final (null = nunca compró).
-- ============================================================================
create or replace view public.clientes_resumen with (security_invoker = on) as
select
  c.id,
  c.tipo,
  c.nombre,
  c.apellido,
  c.razon_social,
  c.nombre_completo,
  c.documento,
  c.telefono,
  c.email,
  c.direccion,
  c.estado,
  c.proximo_contacto,
  c.asignado_a,
  c.creado_en,
  c.actualizado_en,
  c.creado_por,
  c.actualizado_por,
  c.landing_id,
  c.etiquetas,
  c.canal_id,
  nullif(btrim(concat_ws(' ', ua.nombre, ua.apellido)), '') as asignado_nombre,
  nullif(btrim(concat_ws(' ', uc.nombre, uc.apellido)), '') as creado_por_nombre,
  nullif(btrim(concat_ws(' ', um.nombre, um.apellido)), '') as actualizado_por_nombre,
  (
    select count(*) from public.oportunidades o
    where o.cliente_id = c.id and o.resultado = 'abierta'
  )::int as oportunidades_abiertas,
  coalesce((
    select sum(o.importe_estimado) from public.oportunidades o
    where o.cliente_id = c.id and o.resultado = 'abierta'
  ), 0) as importe_abierto,
  (
    select count(*) from public.actividades a
    where a.cliente_id = c.id and not a.completada
  )::int as actividades_pendientes,
  (
    select max(a.fecha) from public.actividades a
    where a.cliente_id = c.id and a.completada
  ) as ultima_actividad,
  public.normalizar_busqueda(concat_ws(' ',
    c.nombre_completo, c.documento, c.email, c.telefono,
    regexp_replace(coalesce(c.telefono, ''), '\D', '', 'g'), c.direccion,
    (select string_agg(e.nombre, ' ') from public.etiquetas e where e.id = any (c.etiquetas))
  )) as busqueda,
  l.nombre as landing_nombre,
  ca.nombre as canal_nombre,
  ucm.ultima_compra
from public.clientes c
left join public.usuarios ua on ua.id = c.asignado_a
left join public.usuarios uc on uc.id = c.creado_por
left join public.usuarios um on um.id = c.actualizado_por
left join public.landings l on l.id = c.landing_id
left join public.canales ca on ca.id = c.canal_id
left join public.clientes_ultima_compra ucm on ucm.cliente_id = c.id;
