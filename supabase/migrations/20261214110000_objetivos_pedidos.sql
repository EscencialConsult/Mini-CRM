-- Objetivos del equipo de pedidos (capacitación de El Turquito, 2026-12-14): dos metas nuevas que se miden con los
-- pedidos entregados donde la persona figura como quien lo armó o lo repartió (pedidos.armado_por / repartidor_id).
--   pedidos_entregados   pedidos entregados en el período (sin los de prueba)
--   pedidos_en_horario   de esos, los que se entregaron a más tardar a la hora pactada (los «para ahora» no cuentan)
-- Las cantidades son enteras, como las demás metas que no son monto.

alter table public.objetivos drop constraint objetivos_tipo_check;
alter table public.objetivos add constraint objetivos_tipo_check check (
  tipo in ('ventas_cantidad', 'ventas_monto', 'clientes_contactados', 'tareas_completadas',
           'pedidos_entregados', 'pedidos_en_horario')
);

create index pedidos_entregado_en_idx on public.pedidos (entregado_en) where entregado_en is not null;

-- Misma función de 20261208100000 con los dos casos nuevos antes del último (tareas completadas). Conserva el
-- firmado y los permisos (create or replace).
create or replace function privado.objetivos_unidades(
  p_cuenta bigint, p_usuario uuid,
  p_dia_desde date, p_dia_hasta date,
  p_sem_desde date, p_sem_hasta date,
  p_mes_desde date, p_mes_hasta date,
  p_tope date
)
returns table (
  usuario_id uuid, tipo text, periodo text, objetivo_id bigint, meta numeric, peso smallint,
  unidad_desde date, unidad_hasta date, desde date, hasta date, logrado numeric
)
language sql stable
set search_path = ''
as $$
  with calendario as (
    select 'diario'::text as periodo, d::date as unidad_desde, d::date as unidad_hasta
    from generate_series(p_dia_desde::timestamp, p_dia_hasta::timestamp, interval '1 day') d
    union all
    select 'semanal', s::date, s::date + 6
    from generate_series(date_trunc('week', p_sem_desde::timestamp), p_sem_hasta::timestamp, interval '7 days') s
    where s::date + 6 between p_sem_desde and p_sem_hasta
    union all
    select 'mensual', m::date, (m + interval '1 month')::date - 1
    from generate_series(date_trunc('month', p_mes_desde::timestamp), p_mes_hasta::timestamp, interval '1 month') m
    where (m + interval '1 month')::date - 1 between p_mes_desde and p_mes_hasta
  ),
  versiones as (
    select
      ob.usuario_id, ob.tipo, ob.periodo, c.unidad_desde, c.unidad_hasta,
      ob.id, ob.meta, ob.peso, ob.vigente_desde,
      greatest(ob.vigente_desde, c.unidad_desde) as desde,
      least(coalesce(ob.vigente_hasta, c.unidad_hasta), c.unidad_hasta) as hasta
    from public.objetivos ob
    join public.usuarios u on u.id = ob.usuario_id and u.activo
    join calendario c on c.periodo = ob.periodo
      and ob.vigente_desde <= c.unidad_hasta
      and (ob.vigente_hasta is null or ob.vigente_hasta >= c.unidad_desde)
    where ob.cuenta_id = p_cuenta and ob.activo
      and (p_usuario is null or ob.usuario_id = p_usuario)
      and (ob.periodo <> 'diario' or extract(isodow from c.unidad_desde)::smallint = any (ob.dias))
      and (p_tope is null or greatest(ob.vigente_desde, c.unidad_desde) <= p_tope)
  ),
  unidades as (
    select
      v.usuario_id, v.tipo, v.periodo, v.unidad_desde, v.unidad_hasta,
      (array_agg(v.id order by v.vigente_desde desc))[1] as objetivo_id,
      (array_agg(v.meta order by v.vigente_desde desc))[1] as meta,
      (array_agg(v.peso order by v.vigente_desde desc))[1] as peso,
      min(v.desde) as desde,
      max(v.hasta) as hasta
    from versiones v
    group by v.usuario_id, v.tipo, v.periodo, v.unidad_desde, v.unidad_hasta
  ),
  -- Cada unidad se mide con su propia subconsulta por índice: el tiempo no depende de lo que el planificador
  -- estime de los parámetros (cruzar todas las unidades con toda la actividad daba planes de decenas de segundos)
  con_horas as (
    select
      un.*,
      (un.desde::timestamp at time zone 'America/Argentina/Buenos_Aires') as desde_ts,
      ((un.hasta + 1)::timestamp at time zone 'America/Argentina/Buenos_Aires') as hasta_ts
    from unidades un
  )
  select
    l.usuario_id, l.tipo, l.periodo, l.objetivo_id, l.meta, l.peso,
    l.unidad_desde, l.unidad_hasta, l.desde, l.hasta,
    case l.tipo
      when 'ventas_cantidad' then (
        select count(*)::numeric
        from public.oportunidades o
        where o.cuenta_id = p_cuenta and o.resultado = 'ganada'
          and o.fecha_cierre between l.desde and l.hasta
          and l.usuario_id = any (o.asignados)
      )
      when 'ventas_monto' then (
        select coalesce(sum(o.importe_estimado), 0)
        from public.oportunidades o
        where o.cuenta_id = p_cuenta and o.resultado = 'ganada'
          and o.fecha_cierre between l.desde and l.hasta
          and l.usuario_id = any (o.asignados)
      )
      when 'clientes_contactados' then (
        select count(distinct a.cliente_id)::numeric
        from public.actividades a
        where a.creado_por = l.usuario_id and a.cuenta_id = p_cuenta
          and a.completada and a.tipo in ('llamada', 'reunion', 'nota')
          and a.completada_en >= l.desde_ts and a.completada_en < l.hasta_ts
      )
      when 'pedidos_entregados' then (
        select count(*)::numeric
        from public.pedidos pe
        where pe.cuenta_id = p_cuenta and pe.estado = 'entregado' and not pe.prueba
          and (pe.armado_por = l.usuario_id or pe.repartidor_id = l.usuario_id)
          and pe.entregado_en >= l.desde_ts and pe.entregado_en < l.hasta_ts
      )
      when 'pedidos_en_horario' then (
        select count(*)::numeric
        from public.pedidos pe
        where pe.cuenta_id = p_cuenta and pe.estado = 'entregado' and not pe.prueba
          and pe.entrega_en is not null and pe.entregado_en <= pe.entrega_en
          and (pe.armado_por = l.usuario_id or pe.repartidor_id = l.usuario_id)
          and pe.entregado_en >= l.desde_ts and pe.entregado_en < l.hasta_ts
      )
      else (
        select count(*)::numeric
        from public.actividades a
        where a.cuenta_id = p_cuenta and a.completada and a.tipo = 'tarea'
          and l.usuario_id = any (a.asignados)
          and a.completada_en >= l.desde_ts and a.completada_en < l.hasta_ts
      )
    end
  from con_horas l;
$$;
