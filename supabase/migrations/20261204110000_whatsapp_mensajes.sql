-- ============================================================================
-- Respuesta automática de WhatsApp: configuración por empresa
-- ============================================================================
-- Una fila por cuenta con el mensaje de bienvenida, el de fuera de horario y los horarios de atención. La lee y la
-- escribe el administrador desde la pantalla (leer / guardar) y la lee la Edge Function `whatsapp` con la clave de
-- servicio (por eso service_role tiene acceso directo a la tabla; authenticated, ninguno).
--
-- Formato de «horarios»: objeto con las claves lun, mar, mie, jue, vie, sab, dom. Cada valor es un arreglo de
-- tramos [inicio, fin] en HH:MM (24 h), por ejemplo {"lun": [["08:00","13:00"],["16:00","21:00"]], "dom": []}.
-- Arreglo vacío o clave ausente = cerrado ese día. Máximo 3 tramos por día; inicio < fin («24:00» sirve de fin
-- para llegar hasta la medianoche); los tramos de un mismo día no se pisan (pueden tocarse: 08:00-13:00 y
-- 13:00-17:00 valen). Los tramos se interpretan en la zona horaria de la fila.
create table public.whatsapp_mensajes (
  cuenta_id bigint primary key references public.cuentas (id) on delete cascade,
  activo boolean not null default true,
  bienvenida text check (bienvenida is null or (btrim(bienvenida, E' \t\r\n') <> '' and length(bienvenida) <= 600)),
  fuera_de_horario text check (
    fuera_de_horario is null or (btrim(fuera_de_horario, E' \t\r\n') <> '' and length(fuera_de_horario) <= 600)
  ),
  usa_horario boolean not null default false,
  horarios jsonb not null default '{}'::jsonb,
  zona_horaria text not null default 'America/Argentina/Buenos_Aires',
  actualizada_en timestamptz not null default now()
);

alter table public.whatsapp_mensajes enable row level security;
create policy aislar_cuenta on public.whatsapp_mensajes as restrictive
  for all to authenticated
  using (cuenta_id = (select public.mi_cuenta())) with check (cuenta_id = (select public.mi_cuenta()));

-- Sin acceso directo desde la API: se lee y se guarda por las dos funciones de abajo
revoke all on table public.whatsapp_mensajes from public, anon, authenticated;
grant select, insert, update, delete on public.whatsapp_mensajes to service_role;

-- ----------------------------------------------------------------------------
-- Validación de los horarios y la zona horaria (en un trigger, así vale para cualquier forma de escribir)
-- ----------------------------------------------------------------------------
-- Devuelve el motivo en español si el formato no es válido, o null si lo es.
create function privado.whatsapp_horarios_error(p jsonb)
returns text
language plpgsql immutable
set search_path = ''
as $$
declare
  v_dia text;
  v_tramos jsonb;
  v_tramo jsonb;
  v_ini text;
  v_fin text;
  v_dias constant text[] := array['lun', 'mar', 'mie', 'jue', 'vie', 'sab', 'dom'];
  v_nombres constant text[] := array['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
begin
  if p is null or jsonb_typeof(p) <> 'object' then
    return 'Los horarios tienen que ser un objeto con los días lun, mar, mie, jue, vie, sab y dom';
  end if;
  for v_dia, v_tramos in select key, value from jsonb_each(p) loop
    if v_dia <> all (v_dias) then
      return format('«%s» no es un día válido (usá lun, mar, mie, jue, vie, sab, dom)', left(v_dia, 20));
    end if;
    if jsonb_typeof(v_tramos) <> 'array' then
      return format('Los horarios de «%s» tienen que ser una lista de tramos', v_dia);
    end if;
    if jsonb_array_length(v_tramos) > 3 then
      return format('«%s» admite hasta 3 tramos horarios por día', v_dia);
    end if;
    for v_tramo in select value from jsonb_array_elements(v_tramos) loop
      if jsonb_typeof(v_tramo) <> 'array' or jsonb_array_length(v_tramo) <> 2
         or jsonb_typeof(v_tramo -> 0) <> 'string' or jsonb_typeof(v_tramo -> 1) <> 'string' then
        return format('Cada tramo de «%s» tiene que ser [inicio, fin], por ejemplo ["08:00","13:00"]', v_dia);
      end if;
      v_ini := v_tramo ->> 0;
      v_fin := v_tramo ->> 1;
      if v_ini !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or v_fin !~ '^(([01][0-9]|2[0-3]):[0-5][0-9]|24:00)$' then
        return format('Los horarios de «%s» tienen que estar en formato HH:MM (por ejemplo 08:00)', v_dia);
      end if;
      if v_ini >= v_fin then
        return format('En «%s» el inicio de cada tramo tiene que ser anterior al fin', v_dia);
      end if;
    end loop;
    -- Ordenados por inicio, alcanza con comparar cada tramo con el anterior (mismo criterio que la pantalla);
    -- HH:MM se compara bien como texto
    if exists (
      select 1
      from (
        select e.t ->> 0 as ini, lag(e.t ->> 1) over (order by e.t ->> 0, e.t ->> 1) as fin_previo
        from jsonb_array_elements(v_tramos) as e(t)
      ) x
      where x.ini < x.fin_previo
    ) then
      return format('%s: los horarios se pisan', v_nombres[array_position(v_dias, v_dia)]);
    end if;
  end loop;
  return null;
end;
$$;
revoke all on function privado.whatsapp_horarios_error(jsonb) from public, anon, authenticated;

create function public.whatsapp_mensajes_validar()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_error text := privado.whatsapp_horarios_error(new.horarios);
begin
  if v_error is not null then
    raise exception '%', v_error using errcode = '22023';
  end if;
  -- Solo «UTC» o Región/Ciudad (el webhook usa Intl.DateTimeFormat, que no acepta posix/…, right/… ni alias sueltos)
  if new.zona_horaria is distinct from 'UTC'
     and new.zona_horaria !~ '^(America|Europe|Africa|Asia|Atlantic|Pacific|Australia|Indian)(/[A-Za-z0-9_+-]+)+$' then
    raise exception 'La zona horaria «%» no es válida: usá una de la forma Región/Ciudad (por ejemplo America/Argentina/Buenos_Aires)',
      left(new.zona_horaria, 60) using errcode = '22023';
  end if;
  if not exists (select 1 from pg_catalog.pg_timezone_names z where z.name = new.zona_horaria) then
    raise exception 'La zona horaria «%» no existe', left(new.zona_horaria, 60) using errcode = '22023';
  end if;
  new.actualizada_en := now();
  return new;
end;
$$;
revoke all on function public.whatsapp_mensajes_validar() from public, anon, authenticated;

create trigger trg_10_whatsapp_mensajes_validar
  before insert or update on public.whatsapp_mensajes
  for each row execute function public.whatsapp_mensajes_validar();

-- ----------------------------------------------------------------------------
-- Leer y guardar (solo administradores, de cualquier cuenta vigente)
-- ----------------------------------------------------------------------------
create function privado.whatsapp_mensajes_exigir_admin()
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  if coalesce((select public.es_administrador()), false) then
    return;
  end if;
  -- Un administrador de una cuenta suspendida o con la prueba vencida no es «administrador» para es_administrador():
  -- se le dice el motivo real
  if exists (
    select 1
    from public.usuarios u
    join public.cuentas c on c.id = u.cuenta_id
    where u.id = (select auth.uid()) and u.activo and u.rol = 'administrador'
      and not privado.cuenta_vigente(c.activa, c.prueba_hasta)
  ) then
    raise exception 'La cuenta no tiene acceso en este momento' using errcode = '42501';
  end if;
  raise exception 'Solo un administrador puede configurar los mensajes de WhatsApp' using errcode = '42501';
end;
$$;
revoke all on function privado.whatsapp_mensajes_exigir_admin() from public, anon, authenticated;

-- La configuración de una cuenta como JSON; si todavía no hay fila, los valores por defecto
create function privado.whatsapp_mensajes_json(p_cuenta bigint)
returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select coalesce(
    (
      select jsonb_build_object(
        'activo', m.activo,
        'bienvenida', m.bienvenida,
        'fuera_de_horario', m.fuera_de_horario,
        'usa_horario', m.usa_horario,
        'horarios', m.horarios,
        'zona_horaria', m.zona_horaria,
        'actualizada_en', m.actualizada_en
      )
      from public.whatsapp_mensajes m
      where m.cuenta_id = p_cuenta
    ),
    jsonb_build_object(
      'activo', true,
      'bienvenida', null,
      'fuera_de_horario', null,
      'usa_horario', false,
      'horarios', '{}'::jsonb,
      'zona_horaria', 'America/Argentina/Buenos_Aires',
      'actualizada_en', null
    )
  )
$$;
revoke all on function privado.whatsapp_mensajes_json(bigint) from public, anon, authenticated;

-- Devuelve {activo, bienvenida, fuera_de_horario, usa_horario, horarios, zona_horaria, actualizada_en} de MI cuenta
create function public.whatsapp_mensajes_leer()
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
begin
  perform privado.whatsapp_mensajes_exigir_admin();
  return privado.whatsapp_mensajes_json((select public.mi_cuenta()));
end;
$$;
revoke all on function public.whatsapp_mensajes_leer() from public, anon;
grant execute on function public.whatsapp_mensajes_leer() to authenticated;

-- Guarda (crea o actualiza) la configuración de MI cuenta y devuelve lo mismo que whatsapp_mensajes_leer.
-- p_datos es un objeto con cualquiera de: activo (boolean), bienvenida y fuera_de_horario (texto de hasta 600
-- caracteres o null para quitarlo), usa_horario (boolean), horarios (ver arriba) y zona_horaria (una de
-- pg_timezone_names de la forma Región/Ciudad, o UTC). Lo que no viene queda como estaba (o con el valor por
-- defecto si todavía no había
-- configuración). Una clave desconocida es un error, para no ignorar un typo en silencio.
create function public.whatsapp_mensajes_guardar(p_datos jsonb)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_cuenta bigint := (select public.mi_cuenta());
  v_clave text;
  v_actual public.whatsapp_mensajes;
  v_activo boolean;
  v_bienvenida text;
  v_fuera text;
  v_usa boolean;
  v_horarios jsonb;
  v_zona text;
begin
  perform privado.whatsapp_mensajes_exigir_admin();
  if p_datos is null or jsonb_typeof(p_datos) <> 'object' then
    raise exception 'Los datos de los mensajes no son válidos' using errcode = '22023';
  end if;
  for v_clave in select jsonb_object_keys(p_datos) loop
    if v_clave <> all (array['activo', 'bienvenida', 'fuera_de_horario', 'usa_horario', 'horarios', 'zona_horaria']) then
      raise exception 'El dato «%» no existe', left(v_clave, 40) using errcode = '22023';
    end if;
  end loop;

  -- La fila actual (bloqueada) o, si no hay, los valores por defecto
  select * into v_actual from public.whatsapp_mensajes where cuenta_id = v_cuenta for update;
  v_activo := coalesce(v_actual.activo, true);
  v_bienvenida := v_actual.bienvenida;
  v_fuera := v_actual.fuera_de_horario;
  v_usa := coalesce(v_actual.usa_horario, false);
  v_horarios := coalesce(v_actual.horarios, '{}'::jsonb);
  v_zona := coalesce(v_actual.zona_horaria, 'America/Argentina/Buenos_Aires');

  if p_datos ? 'activo' then
    if jsonb_typeof(p_datos -> 'activo') <> 'boolean' then
      raise exception '«Activo» tiene que ser verdadero o falso' using errcode = '22023';
    end if;
    v_activo := (p_datos ->> 'activo')::boolean;
  end if;
  if p_datos ? 'usa_horario' then
    if jsonb_typeof(p_datos -> 'usa_horario') <> 'boolean' then
      raise exception '«Usar horario» tiene que ser verdadero o falso' using errcode = '22023';
    end if;
    v_usa := (p_datos ->> 'usa_horario')::boolean;
  end if;

  if p_datos ? 'bienvenida' then
    if jsonb_typeof(p_datos -> 'bienvenida') not in ('string', 'null') then
      raise exception 'El mensaje de bienvenida tiene que ser un texto' using errcode = '22023';
    end if;
    v_bienvenida := nullif(btrim(p_datos ->> 'bienvenida', E' \t\r\n'), '');
    if length(v_bienvenida) > 600 then
      raise exception 'El mensaje de bienvenida admite hasta 600 caracteres' using errcode = '22023';
    end if;
  end if;
  if p_datos ? 'fuera_de_horario' then
    if jsonb_typeof(p_datos -> 'fuera_de_horario') not in ('string', 'null') then
      raise exception 'El mensaje de fuera de horario tiene que ser un texto' using errcode = '22023';
    end if;
    v_fuera := nullif(btrim(p_datos ->> 'fuera_de_horario', E' \t\r\n'), '');
    if length(v_fuera) > 600 then
      raise exception 'El mensaje de fuera de horario admite hasta 600 caracteres' using errcode = '22023';
    end if;
  end if;

  if p_datos ? 'horarios' then
    -- null equivale a «sin horarios»; el formato lo valida el trigger (con un mensaje que dice qué está mal)
    v_horarios := case when jsonb_typeof(p_datos -> 'horarios') = 'null' then '{}'::jsonb else p_datos -> 'horarios' end;
  end if;
  if p_datos ? 'zona_horaria' then
    if jsonb_typeof(p_datos -> 'zona_horaria') <> 'string' or btrim(p_datos ->> 'zona_horaria') = '' then
      raise exception 'Elegí una zona horaria' using errcode = '22023';
    end if;
    v_zona := btrim(p_datos ->> 'zona_horaria');
  end if;

  insert into public.whatsapp_mensajes (
    cuenta_id, activo, bienvenida, fuera_de_horario, usa_horario, horarios, zona_horaria
  )
  values (v_cuenta, v_activo, v_bienvenida, v_fuera, v_usa, v_horarios, v_zona)
  on conflict (cuenta_id) do update
  set activo = excluded.activo,
      bienvenida = excluded.bienvenida,
      fuera_de_horario = excluded.fuera_de_horario,
      usa_horario = excluded.usa_horario,
      horarios = excluded.horarios,
      zona_horaria = excluded.zona_horaria;

  return privado.whatsapp_mensajes_json(v_cuenta);
end;
$$;
revoke all on function public.whatsapp_mensajes_guardar(jsonb) from public, anon;
grant execute on function public.whatsapp_mensajes_guardar(jsonb) to authenticated;
