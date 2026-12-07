-- ============================================================================
-- Módulo «Objetivos» (objetivos): metas por vendedor y su avance (pantalla /objetivos)
-- ============================================================================
--   · Módulo por cuenta, complemento del plan: la plataforma lo activa (cuentas.modulos). NO está en el valor por
--     defecto de las cuentas ni se activa en las existentes. Los administradores lo tienen si la cuenta lo tiene
--     (tiene_modulo) y se lo ceden a cada vendedor que tenga que ver su avance.
--   · Solo el administrador crea, edita y borra objetivos. El vendedor ve solo los suyos.
--   · Un objetivo: a quién, qué se mide (tipo), cuánto (meta), cada cuánto (diario, semanal o mensual) y desde/hasta
--     cuándo vale (vigencia). Un vendedor tiene a lo sumo un objetivo activo por tipo y período.
--     El avance de cada período se recorta a la vigencia (no suma lo anterior a vigente_desde ni lo posterior
--     a vigente_hasta).
--   · Qué se mide (todo con lo que ya está en la base; días en hora de Buenos Aires):
--       ventas_cantidad      oportunidades ganadas por fecha_cierre, con el vendedor entre los responsables
--                            (asignados). Incluye los pedidos cargados a mano que él marcó como entregados; los de
--                            WhatsApp quedan a nombre del bot y no suman a ningún vendedor
--       ventas_monto         lo mismo, sumando importe_estimado. Igual que el ranking de ventas_reporte: si una venta
--                            tiene varios responsables, cuenta completa para cada uno
--       clientes_contactados clientes distintos con una llamada, reunión o nota completada (completada_en) que cargó
--                            el vendedor (creado_por): así no cuentan las notas automáticas de landings ni del bot
--       tareas_completadas   tareas (tipo «tarea») completadas en el período, con el vendedor entre los responsables
--   · El avance lo calcula objetivos_avance (security definer: un vendedor sin Ventas ni Tablero no ve las
--     oportunidades por RLS, y su avance daría 0). Filtra por la cuenta de quien llama y, si no es administrador,
--     siempre por sus propios objetivos.
-- Va después de 20261206100000_clientes_ultima_compra.

-- ============================================================================
-- 1) Módulo
-- ============================================================================
alter table public.cuentas drop constraint cuentas_modulos_validos;
alter table public.cuentas add constraint cuentas_modulos_validos check (
  modulos <@ array[
    'panel', 'clientes', 'importacion', 'oportunidades', 'pedidos', 'actividades',
    'productos', 'ventas', 'landings', 'etiquetas', 'auditoria',
    'asistente', 'asistente_altas', 'difusiones', 'stock', 'objetivos'
  ]::text[]
);

alter table public.usuarios drop constraint usuarios_modulos_validos;
alter table public.usuarios add constraint usuarios_modulos_validos check (
  modulos <@ array[
    'panel', 'clientes', 'importacion', 'oportunidades', 'pedidos', 'actividades',
    'productos', 'ventas', 'landings', 'etiquetas', 'auditoria',
    'asistente', 'asistente_altas', 'difusiones', 'stock', 'objetivos'
  ]::text[]
);

-- ============================================================================
-- 2) Tabla
-- ============================================================================
create table public.objetivos (
  id bigint generated always as identity primary key,
  cuenta_id bigint not null references public.cuentas (id) on delete cascade,
  usuario_id uuid not null references public.usuarios (id) on delete cascade,
  tipo text not null
    check (tipo in ('ventas_cantidad', 'ventas_monto', 'clientes_contactados', 'tareas_completadas')),
  -- NaN pasa por «> 0» (es mayor que todo número): se rechaza aparte. Las cantidades son enteras.
  meta numeric(14, 2) not null check (meta > 0 and meta <> 'NaN'::numeric),
  periodo text not null check (periodo in ('diario', 'semanal', 'mensual')),
  vigente_desde date not null default ((now() at time zone 'America/Argentina/Buenos_Aires')::date),
  vigente_hasta date,
  activo boolean not null default true,
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now(),
  creado_por uuid references public.usuarios (id) on delete set null,
  actualizado_por uuid references public.usuarios (id) on delete set null,
  constraint objetivos_meta_entera check (tipo = 'ventas_monto' or meta = trunc(meta)),
  constraint objetivos_vigencia check (vigente_hasta is null or vigente_hasta >= vigente_desde)
);

-- Un objetivo activo por vendedor, tipo y período (para cambiar la meta se edita)
create unique index objetivos_unico_activo on public.objetivos (usuario_id, tipo, periodo) where activo;
create index objetivos_cuenta_usuario_idx on public.objetivos (cuenta_id, usuario_id);
create index objetivos_creado_por_idx on public.objetivos (creado_por) where creado_por is not null;
create index objetivos_actualizado_por_idx on public.objetivos (actualizado_por) where actualizado_por is not null;

create trigger trg_00_cuenta_sellar before insert or update on public.objetivos
  for each row execute function public.cuenta_sellar('usuario_id:usuarios');
create trigger trg_20_objetivos_autoria before insert or update on public.objetivos
  for each row execute function public.sellar_autoria();

-- Mensajes claros en español antes que los de la base (el índice único queda de respaldo)
create function public.objetivos_validar()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.usuarios u where u.id = new.usuario_id and u.sistema) then
    raise exception 'Los objetivos son para personas, no para el usuario del sistema' using errcode = '23514';
  end if;
  if new.tipo <> 'ventas_monto' and new.meta <> trunc(new.meta) then
    raise exception 'Para cantidades, la meta tiene que ser un número entero' using errcode = '23514';
  end if;
  if new.activo and exists (
    select 1 from public.objetivos o
    where o.usuario_id = new.usuario_id and o.tipo = new.tipo and o.periodo = new.periodo and o.activo
      and o.id is distinct from new.id
  ) then
    raise exception 'Ese vendedor ya tiene un objetivo activo de ese tipo y período: editá el que existe'
      using errcode = '23505';
  end if;
  return new;
end;
$$;
revoke all on function public.objetivos_validar() from public, anon, authenticated;

create trigger trg_10_objetivos_validar before insert or update on public.objetivos
  for each row execute function public.objetivos_validar();

alter table public.objetivos enable row level security;
create policy aislar_cuenta on public.objetivos as restrictive
  for all to authenticated
  using (cuenta_id = (select public.mi_cuenta())) with check (cuenta_id = (select public.mi_cuenta()));
create policy objetivos_select on public.objetivos
  for select to authenticated
  using (
    (select public.tiene_modulo('objetivos'))
    and ((select public.es_administrador()) or usuario_id = (select auth.uid()))
  );
create policy objetivos_insert on public.objetivos
  for insert to authenticated
  with check ((select public.tiene_modulo('objetivos')) and (select public.es_administrador()));
create policy objetivos_update on public.objetivos
  for update to authenticated
  using ((select public.tiene_modulo('objetivos')) and (select public.es_administrador()))
  with check ((select public.tiene_modulo('objetivos')) and (select public.es_administrador()));
create policy objetivos_delete on public.objetivos
  for delete to authenticated
  using ((select public.tiene_modulo('objetivos')) and (select public.es_administrador()));

revoke all on table public.objetivos from public, anon, authenticated;
grant select, delete on public.objetivos to authenticated;
grant insert (usuario_id, tipo, meta, periodo, vigente_desde, vigente_hasta, activo) on public.objetivos to authenticated;
grant update (usuario_id, tipo, meta, periodo, vigente_desde, vigente_hasta, activo) on public.objetivos to authenticated;
grant select, insert, update, delete on public.objetivos to service_role;

-- ============================================================================
-- 3) Índices para el cálculo del avance
-- ============================================================================
-- Ventas de la cuenta por fecha de cierre (el de 20261206100000 es por cliente)
create index oportunidades_ganadas_cuenta_fecha_idx
  on public.oportunidades (cuenta_id, fecha_cierre) where resultado = 'ganada';
-- Contactos que cargó cada vendedor, por fecha de realización
-- (el predicado es el mismo que el de la consulta: así el planner lo puede usar)
create index actividades_contactos_autor_idx
  on public.actividades (creado_por, completada_en)
  where completada and tipo in ('llamada', 'reunion', 'nota');
-- Tareas completadas de la cuenta, por fecha de realización
create index actividades_tareas_completadas_idx
  on public.actividades (cuenta_id, completada_en) where completada and tipo = 'tarea';

-- ============================================================================
-- 4) Período que contiene una fecha (semana de lunes a domingo)
-- ============================================================================
create function privado.objetivo_periodo(p_periodo text, p_fecha date, out desde date, out hasta date)
language sql immutable
set search_path = ''
as $$
  select
    case p_periodo
      when 'diario' then p_fecha
      when 'semanal' then date_trunc('week', p_fecha)::date
      else date_trunc('month', p_fecha)::date
    end,
    case p_periodo
      when 'diario' then p_fecha
      when 'semanal' then date_trunc('week', p_fecha)::date + 6
      else (date_trunc('month', p_fecha) + interval '1 month')::date - 1
    end;
$$;
revoke all on function privado.objetivo_periodo(text, date) from public, anon, authenticated;

-- ============================================================================
-- 5) Avance: un renglón por objetivo activo que vale en el período que contiene p_fecha (por defecto, hoy).
--    desde/hasta devuelven el período recortado a la vigencia del objetivo.
-- ============================================================================
create function public.objetivos_avance(p_fecha date default null)
returns table (
  objetivo_id bigint,
  usuario_id uuid,
  vendedor text,
  tipo text,
  periodo text,
  meta numeric,
  desde date,
  hasta date,
  logrado numeric,
  porcentaje numeric,
  cumplido boolean
)
language plpgsql stable security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_uid uuid := (select auth.uid());
  v_cuenta bigint := public.mi_cuenta();
  v_admin boolean := public.es_administrador();
  v_fecha date := coalesce(p_fecha, (now() at time zone 'America/Argentina/Buenos_Aires')::date);
begin
  -- tiene_modulo ya exige usuario activo y cuenta vigente (activa y sin la prueba vencida)
  if v_uid is null or v_cuenta is null or not public.tiene_modulo('objetivos') then
    raise exception 'No tenés acceso a Objetivos' using errcode = '42501';
  end if;

  return query
  with vigentes as (
    -- El período se recorta a la vigencia: un objetivo semanal que empieza el miércoles no suma lo del lunes,
    -- y uno que termina el jueves no suma lo del viernes
    select
      ob.*,
      greatest(pe.desde, ob.vigente_desde) as desde,
      least(pe.hasta, coalesce(ob.vigente_hasta, pe.hasta)) as hasta
    from public.objetivos ob
    cross join lateral privado.objetivo_periodo(ob.periodo, v_fecha) pe
    join public.usuarios u on u.id = ob.usuario_id and u.activo
    where ob.cuenta_id = v_cuenta
      -- Quien no es administrador ve siempre y solo lo suyo
      and (v_admin or ob.usuario_id = v_uid)
      and ob.activo
      and ob.vigente_desde <= pe.hasta
      and (ob.vigente_hasta is null or ob.vigente_hasta >= pe.desde)
  ),
  medidos as (
    select
      v.*,
      case v.tipo
        when 'ventas_cantidad' then (
          select count(*)::numeric
          from public.oportunidades o
          where o.cuenta_id = v_cuenta and o.resultado = 'ganada'
            and o.fecha_cierre between v.desde and v.hasta
            and v.usuario_id = any (o.asignados)
        )
        when 'ventas_monto' then (
          select coalesce(sum(o.importe_estimado), 0)
          from public.oportunidades o
          where o.cuenta_id = v_cuenta and o.resultado = 'ganada'
            and o.fecha_cierre between v.desde and v.hasta
            and v.usuario_id = any (o.asignados)
        )
        when 'clientes_contactados' then (
          select count(distinct a.cliente_id)::numeric
          from public.actividades a
          where a.creado_por = v.usuario_id and a.cuenta_id = v_cuenta
            and a.completada and a.tipo in ('llamada', 'reunion', 'nota')
            and a.completada_en >= (v.desde::timestamp at time zone 'America/Argentina/Buenos_Aires')
            and a.completada_en < ((v.hasta + 1)::timestamp at time zone 'America/Argentina/Buenos_Aires')
        )
        else (
          select count(*)::numeric
          from public.actividades a
          where a.cuenta_id = v_cuenta and a.completada and a.tipo = 'tarea'
            and v.usuario_id = any (a.asignados)
            and a.completada_en >= (v.desde::timestamp at time zone 'America/Argentina/Buenos_Aires')
            and a.completada_en < ((v.hasta + 1)::timestamp at time zone 'America/Argentina/Buenos_Aires')
        )
      end as valor
    from vigentes v
  )
  select
    m.id,
    m.usuario_id,
    coalesce(nullif(btrim(concat_ws(' ', u.nombre, u.apellido)), ''), 'Usuario'),
    m.tipo,
    m.periodo,
    m.meta,
    m.desde,
    m.hasta,
    m.valor,
    round(m.valor * 100 / m.meta, 1),
    m.valor >= m.meta
  from medidos m
  join public.usuarios u on u.id = m.usuario_id
  order by u.nombre, u.apellido, m.periodo, m.tipo;
end;
$$;
revoke all on function public.objetivos_avance(date) from public, anon;
grant execute on function public.objetivos_avance(date) to authenticated;
