-- ============================================================================
-- Objetivos: puntaje de vendedores, versiones de las metas e historial
-- ============================================================================
--   · peso (1 a 5): cuánto pesa la meta en el puntaje. dias (ISO 1 lunes … 7 domingo): en qué días cuenta una meta
--     diaria (por defecto lunes a sábado).
--   · Una meta es (vendedor, tipo, período). Puede tener varias versiones, sin superponerse: cambiarla «desde el
--     próximo período» cierra la vigente y crea otra, así los resultados pasados no se reescriben. «Dar de baja»
--     cierra la vigencia; activo = false queda para anular una carga errónea.
--   · Puntaje (0 a 100): promedio ponderado del avance de cada meta, con tope 100 por meta y redondeado hacia
--     abajo (100 solo si cumplió todas).
--       Día: metas diarias. Semana: diarias y semanales. Mes: las tres.
--       Una diaria en una semana o un mes: promedio de sus días. Una semanal en un mes: las semanas que terminan
--       en ese mes (semana de lunes a domingo).
--       Lo que todavía no empezó no cuenta. Un día o una semana en curso dentro de un rango mayor cuenta solo si
--       ya se cumplió; el período que se está mirando entra con su avance parcial y se marca provisional.
-- Va después de 20261206110000_objetivos.

-- ============================================================================
-- 1) Columnas
-- ============================================================================
alter table public.objetivos
  add column peso smallint not null default 1,
  add column dias smallint[] not null default '{1,2,3,4,5,6}';
alter table public.objetivos
  add constraint objetivos_peso_valido check (peso between 1 and 5),
  add constraint objetivos_dias_validos check (
    array_ndims(dias) = 1 and cardinality(dias) between 1 and 7 and dias <@ array[1, 2, 3, 4, 5, 6, 7]::smallint[]
  );

grant insert (peso, dias) on public.objetivos to authenticated;
grant update (peso, dias) on public.objetivos to authenticated;

-- ============================================================================
-- 2) Versiones: en vez de «una sola activa», activas que no se superpongan
-- ============================================================================
drop index public.objetivos_unico_activo;
create index objetivos_meta_idx on public.objetivos (usuario_id, tipo, periodo, vigente_desde) where activo;

create or replace function public.objetivos_validar()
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
  if new.peso not between 1 and 5 then
    raise exception 'El peso va de 1 a 5' using errcode = '23514';
  end if;
  -- Sin repetidos y en orden
  new.dias := array(select distinct d from unnest(new.dias) d order by d);
  if cardinality(new.dias) = 0 or not new.dias <@ array[1, 2, 3, 4, 5, 6, 7]::smallint[] then
    raise exception 'Marcá al menos un día de la semana (de lunes a domingo)' using errcode = '23514';
  end if;
  if new.activo then
    -- Dos cargas a la vez de la misma meta no pueden pasar las dos el control
    perform pg_advisory_xact_lock(hashtextextended(
      'objetivos:' || new.usuario_id::text || ':' || new.tipo || ':' || new.periodo, 0));
    if exists (
      select 1 from public.objetivos o
      where o.usuario_id = new.usuario_id and o.tipo = new.tipo and o.periodo = new.periodo and o.activo
        and o.id is distinct from new.id
        and (new.vigente_hasta is null or o.vigente_desde <= new.vigente_hasta)
        and (o.vigente_hasta is null or o.vigente_hasta >= new.vigente_desde)
    ) then
      raise exception 'Ese vendedor ya tiene una meta de ese tipo y período en esas fechas: cambiá la que existe o dala de baja'
        using errcode = '23505';
    end if;
  end if;
  return new;
end;
$$;

-- ============================================================================
-- 3) Cálculo: unidades medidas (un día, una semana o un mes de cada meta)
-- ============================================================================
-- Cada ventana pide las unidades de ese período que TERMINAN dentro de ella (nulas: ninguna). Con p_tope, solo lo
-- que ya empezó. Si en una unidad hay dos versiones de la meta, manda la última y se mide todo lo que cubren.
-- La llaman solo las funciones de abajo, que ya filtraron cuenta y usuario (p_usuario nulo: todos los de la cuenta).
create function privado.objetivos_unidades(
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
revoke all on function privado.objetivos_unidades(bigint, uuid, date, date, date, date, date, date, date)
  from public, anon, authenticated;

-- ============================================================================
-- 4) Puntaje por vendedor y por cada período (día, semana o mes) del rango
-- ============================================================================
-- Un renglón por vendedor y período en el que tenía alguna meta; puntaje nulo si todavía no hay nada que contar.
create function privado.objetivos_puntajes(
  p_cuenta bigint, p_usuario uuid, p_vista text, p_desde date, p_hasta date, p_hoy date
)
returns table (periodo_desde date, usuario_id uuid, puntaje int, metas int, cumplidas int, detalle jsonb)
language sql stable
set search_path = ''
as $$
  with unidades as (
    select
      un.*,
      (privado.objetivo_periodo(p_vista, un.unidad_hasta)).desde as periodo_desde,
      -- Lo que está en curso dentro de un rango mayor cuenta solo si ya se cumplió
      (un.periodo = p_vista or un.hasta < p_hoy or un.logrado >= un.meta) as cuenta
    from privado.objetivos_unidades(
      p_cuenta, p_usuario,
      p_desde, p_hasta,
      case when p_vista <> 'diario' then p_desde end, case when p_vista <> 'diario' then p_hasta end,
      case when p_vista = 'mensual' then p_desde end, case when p_vista = 'mensual' then p_hasta end,
      p_hoy
    ) un
  ),
  por_meta as (
    select
      u.periodo_desde, u.usuario_id, u.tipo, u.periodo,
      -- Si la meta cambió dentro del rango, se muestra la última versión que contó
      (array_agg(u.objetivo_id order by u.unidad_desde desc) filter (where u.cuenta))[1] as objetivo_id,
      (array_agg(u.peso order by u.unidad_desde desc) filter (where u.cuenta))[1] as peso,
      (array_agg(u.meta order by u.unidad_desde desc) filter (where u.cuenta))[1] as meta,
      sum(u.logrado) filter (where u.cuenta) as logrado,
      avg(least(100, u.logrado * 100 / u.meta)) filter (where u.cuenta) as avance,
      bool_and(u.logrado >= u.meta) filter (where u.cuenta) as cumplida,
      count(*) filter (where u.cuenta) as contadas,
      count(*) filter (where u.cuenta and u.logrado >= u.meta) as unidades_cumplidas
    from unidades u
    group by u.periodo_desde, u.usuario_id, u.tipo, u.periodo
  )
  select
    m.periodo_desde,
    m.usuario_id,
    case
      when count(*) filter (where m.contadas > 0) = 0 then null
      when bool_and(m.cumplida) filter (where m.contadas > 0) then 100
      -- El margen compensa decimales cortados (33,333…); sin cumplir todo nunca llega a 100
      else least(99, floor(
        sum(m.avance * m.peso) filter (where m.contadas > 0) / sum(m.peso) filter (where m.contadas > 0)
        + 0.000000001))::int
    end,
    (count(*) filter (where m.contadas > 0))::int,
    (count(*) filter (where m.contadas > 0 and m.cumplida))::int,
    coalesce(
      jsonb_agg(
        jsonb_build_object(
          'objetivo_id', m.objetivo_id, 'tipo', m.tipo, 'periodo', m.periodo, 'peso', m.peso, 'meta', m.meta,
          'logrado', m.logrado, 'avance', trunc(m.avance + 0.000000001, 1), 'cumplida', m.cumplida,
          'unidades', m.contadas, 'unidades_cumplidas', m.unidades_cumplidas
        )
        order by array_position(array['diario', 'semanal', 'mensual'], m.periodo), m.tipo
      ) filter (where m.contadas > 0),
      '[]'::jsonb
    )
  from por_meta m
  group by m.periodo_desde, m.usuario_id;
$$;
revoke all on function privado.objetivos_puntajes(bigint, uuid, text, date, date, date)
  from public, anon, authenticated;

-- ============================================================================
-- 5) RPC de lectura: puntaje, historial y avance
-- ============================================================================
create function public.objetivos_puntaje(p_periodo text, p_fecha date default null)
returns table (
  usuario_id uuid,
  vendedor text,
  desde date,
  hasta date,
  puntaje int,
  metas int,
  cumplidas int,
  provisional boolean,
  detalle jsonb
)
language plpgsql stable security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_uid uuid := (select auth.uid());
  v_cuenta bigint := public.mi_cuenta();
  v_admin boolean := public.es_administrador();
  v_hoy date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
  v_desde date;
  v_hasta date;
begin
  if v_uid is null or v_cuenta is null or not public.tiene_modulo('objetivos') then
    raise exception 'No tenés acceso a Objetivos' using errcode = '42501';
  end if;
  if p_periodo is null or p_periodo not in ('diario', 'semanal', 'mensual') then
    raise exception 'Período no válido' using errcode = '22023';
  end if;
  select pe.desde, pe.hasta into v_desde, v_hasta
  from privado.objetivo_periodo(p_periodo, coalesce(p_fecha, v_hoy)) pe;

  return query
  select
    r.usuario_id,
    coalesce(nullif(btrim(concat_ws(' ', u.nombre, u.apellido)), ''), 'Usuario'),
    v_desde,
    v_hasta,
    r.puntaje,
    r.metas,
    r.cumplidas,
    v_hasta >= v_hoy,
    r.detalle
  -- Quien no es administrador ve siempre y solo lo suyo
  from privado.objetivos_puntajes(
    v_cuenta, case when v_admin then null else v_uid end, p_periodo, v_desde, v_hasta, v_hoy) r
  join public.usuarios u on u.id = r.usuario_id
  order by u.nombre, u.apellido, r.usuario_id;
end;
$$;
revoke all on function public.objetivos_puntaje(text, date) from public, anon;
grant execute on function public.objetivos_puntaje(text, date) to authenticated;

-- Últimas p_cantidad semanas o meses hasta el que contiene p_fecha: cada vendedor con cada período (grilla completa)
create function public.objetivos_historial(p_periodo text, p_cantidad int default null, p_fecha date default null)
returns table (
  usuario_id uuid,
  vendedor text,
  desde date,
  hasta date,
  puntaje int,
  metas int,
  cumplidas int,
  provisional boolean
)
language plpgsql stable security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_uid uuid := (select auth.uid());
  v_cuenta bigint := public.mi_cuenta();
  v_admin boolean := public.es_administrador();
  v_hoy date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
  v_semanal boolean := p_periodo = 'semanal';
  v_cantidad int;
  v_paso interval;
  v_primero date;
  v_ultimo date;
  v_hasta date;
begin
  if v_uid is null or v_cuenta is null or not public.tiene_modulo('objetivos') then
    raise exception 'No tenés acceso a Objetivos' using errcode = '42501';
  end if;
  if p_periodo is null or p_periodo not in ('semanal', 'mensual') then
    raise exception 'El historial es por semana o por mes' using errcode = '22023';
  end if;
  v_cantidad := least(greatest(coalesce(p_cantidad, case when v_semanal then 8 else 6 end), 1),
    case when v_semanal then 26 else 24 end);
  v_paso := case when v_semanal then interval '7 days' else interval '1 month' end;
  select pe.desde, pe.hasta into v_ultimo, v_hasta
  from privado.objetivo_periodo(p_periodo, coalesce(p_fecha, v_hoy)) pe;
  v_primero := (v_ultimo - v_paso * (v_cantidad - 1))::date;

  return query
  with resultados as (
    select * from privado.objetivos_puntajes(
      v_cuenta, case when v_admin then null else v_uid end, p_periodo, v_primero, v_hasta, v_hoy)
  ),
  periodos as (
    select pe.desde, pe.hasta
    from generate_series(v_primero::timestamp, v_ultimo::timestamp, v_paso) g
    cross join lateral privado.objetivo_periodo(p_periodo, g::date) pe
  ),
  vendedores as (
    select distinct r.usuario_id from resultados r
  )
  select
    u.id,
    coalesce(nullif(btrim(concat_ws(' ', u.nombre, u.apellido)), ''), 'Usuario'),
    p.desde,
    p.hasta,
    r.puntaje,
    coalesce(r.metas, 0),
    coalesce(r.cumplidas, 0),
    p.hasta >= v_hoy
  from vendedores v
  join public.usuarios u on u.id = v.usuario_id
  cross join periodos p
  left join resultados r on r.usuario_id = v.usuario_id and r.periodo_desde = p.desde
  order by u.nombre, u.apellido, u.id, p.desde;
end;
$$;
revoke all on function public.objetivos_historial(text, int, date) from public, anon;
grant execute on function public.objetivos_historial(text, int, date) to authenticated;

-- Misma firma que en 20261206110000; ahora respeta los días de las metas diarias y las versiones
create or replace function public.objetivos_avance(p_fecha date default null)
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
  v_semana record;
  v_mes record;
begin
  -- tiene_modulo ya exige usuario activo y cuenta vigente (activa y sin la prueba vencida)
  if v_uid is null or v_cuenta is null or not public.tiene_modulo('objetivos') then
    raise exception 'No tenés acceso a Objetivos' using errcode = '42501';
  end if;
  select pe.desde, pe.hasta into v_semana from privado.objetivo_periodo('semanal', v_fecha) pe;
  select pe.desde, pe.hasta into v_mes from privado.objetivo_periodo('mensual', v_fecha) pe;

  return query
  select
    un.objetivo_id,
    un.usuario_id,
    coalesce(nullif(btrim(concat_ws(' ', u.nombre, u.apellido)), ''), 'Usuario'),
    un.tipo,
    un.periodo,
    un.meta,
    un.desde,
    un.hasta,
    un.logrado,
    round(un.logrado * 100 / un.meta, 1),
    un.logrado >= un.meta
  from privado.objetivos_unidades(
    v_cuenta, case when v_admin then null else v_uid end,
    v_fecha, v_fecha,
    v_semana.desde, v_semana.hasta,
    v_mes.desde, v_mes.hasta,
    null
  ) un
  join public.usuarios u on u.id = un.usuario_id
  order by u.nombre, u.apellido, un.periodo, un.tipo;
end;
$$;

-- ============================================================================
-- 6) RPC de escritura (security invoker: siguen valiendo la RLS, los permisos por columna y los triggers)
-- ============================================================================
-- La misma meta para varios vendedores. Quien ya la tiene en esas fechas se informa en «motivo»; el resto se carga.
create function public.objetivos_cargar(
  p_usuarios uuid[],
  p_tipo text,
  p_periodo text,
  p_meta numeric,
  p_peso int default 1,
  p_dias int[] default null,
  p_desde date default null,
  p_hasta date default null
)
returns table (usuario_id uuid, objetivo_id bigint, motivo text)
language plpgsql
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_usuario uuid;
  v_id bigint;
begin
  if not (public.tiene_modulo('objetivos') and public.es_administrador()) then
    raise exception 'Solo el administrador puede cargar metas' using errcode = '42501';
  end if;
  if coalesce(cardinality(p_usuarios), 0) not between 1 and 200 then
    raise exception 'Elegí al menos un vendedor' using errcode = '22023';
  end if;

  for v_usuario in select distinct x from unnest(p_usuarios) x loop
    begin
      insert into public.objetivos (usuario_id, tipo, meta, periodo, peso, dias, vigente_desde, vigente_hasta)
      values (
        v_usuario, p_tipo, p_meta, p_periodo, coalesce(p_peso, 1),
        coalesce(p_dias, array[1, 2, 3, 4, 5, 6])::smallint[],
        coalesce(p_desde, (now() at time zone 'America/Argentina/Buenos_Aires')::date), p_hasta
      )
      returning id into v_id;
      return query select v_usuario, v_id, null::text;
    exception when unique_violation then
      return query select v_usuario, null::bigint, 'Ya tiene esa meta en esas fechas'::text;
    end;
  end loop;
end;
$$;
revoke all on function public.objetivos_cargar(uuid[], text, text, numeric, int, int[], date, date) from public, anon;
grant execute on function public.objetivos_cargar(uuid[], text, text, numeric, int, int[], date, date) to authenticated;

-- Guarda la edición de una meta en una sola operación: si algo falla, no queda nada a medias.
--   p_meta, p_peso, p_dias: nulo = queda como está.
--     'proximo'  rige desde el próximo día, semana o mes: lo anterior conserva sus valores
--     'corregir' pisa la versión: también cambian sus resultados pasados
--   p_desde, p_hasta: la vigencia completa (p_hasta nulo = sin fin); con p_desde nulo no se toca. Se aplica primero.
-- rige_desde nulo: meta, peso y días no cambiaron.
create function public.objetivo_cambiar(
  p_id bigint,
  p_meta numeric default null,
  p_peso int default null,
  p_dias int[] default null,
  p_modo text default 'proximo',
  p_desde date default null,
  p_hasta date default null
)
returns table (objetivo_id bigint, rige_desde date)
language plpgsql
set search_path = ''
as $$
#variable_conflict use_column
declare
  v public.objetivos;
  v_hoy date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
  v_corte date;
  v_meta numeric;
  v_peso smallint;
  v_dias smallint[];
  v_siguiente bigint;
begin
  if not (public.tiene_modulo('objetivos') and public.es_administrador()) then
    raise exception 'Solo el administrador puede cambiar metas' using errcode = '42501';
  end if;
  if p_modo is null or p_modo not in ('proximo', 'corregir') then
    raise exception 'Modo no válido' using errcode = '22023';
  end if;
  if p_desde is null and p_hasta is not null then
    raise exception 'Para cambiar la vigencia indicá también desde cuándo' using errcode = '22023';
  end if;
  if p_hasta < p_desde then
    raise exception 'La meta no puede terminar antes de empezar' using errcode = '22023';
  end if;
  select * into v from public.objetivos o where o.id = p_id and o.activo for update;
  if not found then
    raise exception 'Esa meta no existe o está anulada' using errcode = 'P0002';
  end if;

  if p_desde is not null and (p_desde <> v.vigente_desde or p_hasta is distinct from v.vigente_hasta) then
    update public.objetivos set vigente_desde = p_desde, vigente_hasta = p_hasta where id = v.id
    returning * into v;
  end if;

  v_meta := coalesce(p_meta, v.meta);
  v_peso := coalesce(p_peso, v.peso);
  v_dias := array(select distinct d from unnest(coalesce(p_dias::smallint[], v.dias)) d order by d);
  if v_meta = v.meta and v_peso = v.peso and v_dias = v.dias then
    return query select v.id, null::date;
    return;
  end if;

  -- Primer día del próximo período
  v_corte := case v.periodo
    when 'diario' then v_hoy + 1
    when 'semanal' then date_trunc('week', v_hoy::timestamp)::date + 7
    else (date_trunc('month', v_hoy::timestamp) + interval '1 month')::date
  end;

  -- Todavía no llegó a regir: no hay pasado que cuidar
  if p_modo = 'corregir' or v.vigente_desde >= v_corte then
    update public.objetivos set meta = v_meta, peso = v_peso, dias = v_dias where id = v.id;
    return query select v.id, v.vigente_desde;
    return;
  end if;

  if v.vigente_hasta < v_corte then
    -- Ya había un cambio programado: se corrige ese
    select o.id into v_siguiente from public.objetivos o
    where o.usuario_id = v.usuario_id and o.tipo = v.tipo and o.periodo = v.periodo and o.activo
      and o.vigente_desde = v_corte and v.vigente_hasta = v_corte - 1;
    if v_siguiente is null then
      raise exception 'Esa meta termina antes del próximo período: cargá una nueva o corregí también lo anterior'
        using errcode = '22023';
    end if;
    update public.objetivos set meta = v_meta, peso = v_peso, dias = v_dias where id = v_siguiente;
    return query select v_siguiente, v_corte;
    return;
  end if;

  update public.objetivos set vigente_hasta = v_corte - 1 where id = v.id;
  insert into public.objetivos (usuario_id, tipo, meta, periodo, peso, dias, vigente_desde, vigente_hasta)
  values (v.usuario_id, v.tipo, v_meta, v.periodo, v_peso, v_dias, v_corte, v.vigente_hasta)
  returning id into v_siguiente;
  return query select v_siguiente, v_corte;
end;
$$;
revoke all on function public.objetivo_cambiar(bigint, numeric, int, int[], text, date, date) from public, anon;
grant execute on function public.objetivo_cambiar(bigint, numeric, int, int[], text, date, date) to authenticated;

-- Cierra la vigencia (sin p_hasta: cuenta hasta el fin del período en curso) y anula los cambios programados
-- después. Devuelve el último día que cuenta, o nulo si nunca llegó a contar y quedó anulada.
create function public.objetivo_dar_de_baja(p_id bigint, p_hasta date default null)
returns date
language plpgsql
set search_path = ''
as $$
declare
  v public.objetivos;
  v_hoy date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
  v_hasta date;
begin
  if not (public.tiene_modulo('objetivos') and public.es_administrador()) then
    raise exception 'Solo el administrador puede dar de baja metas' using errcode = '42501';
  end if;
  select * into v from public.objetivos o where o.id = p_id and o.activo for update;
  if not found then
    raise exception 'Esa meta no existe o está anulada' using errcode = 'P0002';
  end if;
  if p_hasta is null and v.vigente_hasta < v_hoy then
    raise exception 'Esa meta ya terminó' using errcode = '22023';
  end if;
  v_hasta := coalesce(p_hasta, case v.periodo
    when 'diario' then v_hoy
    when 'semanal' then date_trunc('week', v_hoy::timestamp)::date + 6
    else (date_trunc('month', v_hoy::timestamp) + interval '1 month')::date - 1
  end);

  update public.objetivos o set activo = false
  where o.usuario_id = v.usuario_id and o.tipo = v.tipo and o.periodo = v.periodo and o.activo
    and o.vigente_desde > v_hasta and o.vigente_desde > v.vigente_desde;

  if v.vigente_desde > v_hasta then
    update public.objetivos set activo = false where id = v.id;
    return null;
  end if;
  -- least ignora los nulos: una meta sin fin queda cerrada en v_hasta
  v_hasta := least(v.vigente_hasta, v_hasta);
  update public.objetivos set vigente_hasta = v_hasta where id = v.id;
  return v_hasta;
end;
$$;
revoke all on function public.objetivo_dar_de_baja(bigint, date) from public, anon;
grant execute on function public.objetivo_dar_de_baja(bigint, date) to authenticated;
