-- Dealflow · Difusiones (envío masivo) por WhatsApp con Kapso y bajas por mensaje.
--
-- Qué agrega:
--   1. `difusiones` y `difusion_destinatarios`: el historial de cada envío masivo. Los escribe SOLO la Edge
--      Function `kapso-difusion` (clave de servicio); el CRM los lee, de su propia cuenta y con el módulo
--      «clientes» (el mismo que permite enviar la difusión).
--   2. `kapso_marcar_baja(cuenta, teléfono)`: cuando alguien contesta «BAJA» / «STOP», el webhook lo llama y el
--      cliente queda con la etiqueta «No enviar WhatsApp» (que la difusión respeta) y una nota.
-- Requiere 20261201100000 (privado.telefono_clave y el bloqueo por cuenta + teléfono).

do $$
begin
  if to_regprocedure('privado.telefono_clave(text)') is null then
    raise exception 'Falta aplicar antes la migración 20261201100000 (kapso_whatsapp): no existe privado.telefono_clave'
      using errcode = '55000';
  end if;
end $$;

-- ============================================================================
-- 1) Difusiones
-- ============================================================================
create table public.difusiones (
  id bigint generated always as identity primary key,
  cuenta_id bigint not null references public.cuentas (id) on delete restrict,
  usuario_id uuid references public.usuarios (id) on delete set null,
  nombre text not null check (btrim(nombre) <> '' and length(nombre) <= 200),
  kapso_broadcast_id text not null unique check (btrim(kapso_broadcast_id) <> ''),
  plantilla_id text not null check (btrim(plantilla_id) <> ''),
  -- Nombre de la plantilla de Meta, para mostrarlo en el historial
  plantilla_nombre text check (plantilla_nombre is null or length(plantilla_nombre) <= 200),
  whatsapp_numero_id bigint references public.whatsapp_numeros (id) on delete set null,
  estado text not null default 'borrador'
    check (estado in ('borrador', 'enviando', 'completada', 'detenida', 'fallida')),
  total_pedidos integer not null default 0 check (total_pedidos >= 0),
  total_excluidos integer not null default 0 check (total_excluidos >= 0),
  -- Lo que Kapso aceptó: cuenta para el tope diario
  total_agregados integer check (total_agregados is null or total_agregados >= 0),
  -- {"sin_consentimiento": 3, ...}
  excluidos jsonb,
  -- Última consulta de estado a Kapso
  metricas jsonb,
  error text,
  creada_en timestamptz not null default now(),
  iniciada_en timestamptz,
  terminada_en timestamptz
);
create index difusiones_cuenta_idx on public.difusiones (cuenta_id, creada_en desc);

create table public.difusion_destinatarios (
  id bigint generated always as identity primary key,
  difusion_id bigint not null references public.difusiones (id) on delete cascade,
  cuenta_id bigint not null references public.cuentas (id) on delete restrict,
  cliente_id bigint references public.clientes (id) on delete set null,
  telefono text not null check (btrim(telefono) <> ''),
  parametros jsonb
);
create index difusion_destinatarios_idx on public.difusion_destinatarios (difusion_id);
create index difusion_destinatarios_cliente_idx on public.difusion_destinatarios (cliente_id) where cliente_id is not null;
create index difusion_destinatarios_cuenta_idx on public.difusion_destinatarios (cuenta_id);

-- La cuenta se sella desde la referencia y no se puede mover; una referencia de otra cuenta se rechaza
create trigger trg_00_cuenta_sellar before insert or update on public.difusiones
  for each row execute function public.cuenta_sellar('usuario_id:usuarios', 'whatsapp_numero_id:whatsapp_numeros');
create trigger trg_00_cuenta_sellar before insert or update on public.difusion_destinatarios
  for each row execute function public.cuenta_sellar('difusion_id:difusiones', 'cliente_id:clientes');

alter table public.difusiones enable row level security;
alter table public.difusion_destinatarios enable row level security;

create policy aislar_cuenta on public.difusiones as restrictive
  for all to authenticated
  using (cuenta_id = (select public.mi_cuenta())) with check (cuenta_id = (select public.mi_cuenta()));
create policy aislar_cuenta on public.difusion_destinatarios as restrictive
  for all to authenticated
  using (cuenta_id = (select public.mi_cuenta())) with check (cuenta_id = (select public.mi_cuenta()));

-- Lectura: quien tiene el módulo «clientes». Escritura: ninguna desde la API (no hay política de escritura).
create policy difusiones_select on public.difusiones
  for select to authenticated using ((select public.tiene_modulo('clientes')));
create policy difusion_destinatarios_select on public.difusion_destinatarios
  for select to authenticated using ((select public.tiene_modulo('clientes')));

revoke all on table public.difusiones, public.difusion_destinatarios from public, anon, authenticated;
grant select on public.difusiones, public.difusion_destinatarios to authenticated;
grant select, insert, update, delete on public.difusiones, public.difusion_destinatarios to service_role;

-- ============================================================================
-- 2) Baja por mensaje («BAJA», «STOP»)
-- ============================================================================
-- Devuelve true si encontró al cliente (en ESA cuenta, por el mismo criterio de teléfono que
-- kapso_registrar_mensaje). Le suma la etiqueta «No enviar WhatsApp» (la crea en la cuenta si no existe, con el
-- color por defecto) sin tocar las que ya tiene, y deja una nota. Repetida es inofensiva: si ya estaba marcado
-- no agrega otra nota. Un teléfono inválido o sin cliente devuelve false y no crea nada.
create function privado.kapso_marcar_baja_base(p_cuenta bigint, p_telefono text)
returns boolean
language plpgsql security definer
set search_path = ''
as $$
declare
  v_clave text := privado.telefono_clave(p_telefono);
  v_nombre_etiqueta constant text := 'No enviar WhatsApp';
  v_cliente_id bigint;
  v_etiqueta_id bigint;
  v_responsable uuid;
  v_agregada boolean;
begin
  if p_cuenta is null or not exists (select 1 from public.cuentas c where c.id = p_cuenta) then
    raise exception 'La cuenta no existe' using errcode = '22023';
  end if;
  if v_clave is null then
    return false;
  end if;

  -- Mismo bloqueo que kapso_registrar_mensaje: no se cruzan un alta y una baja del mismo teléfono
  perform pg_advisory_xact_lock(hashtextextended('kapso:' || p_cuenta || ':' || v_clave, 0));

  select c.id into v_cliente_id
  from public.clientes c
  where c.cuenta_id = p_cuenta
    and c.telefono is not null
    and privado.telefono_clave(c.telefono) = v_clave
  order by c.creado_en, c.id
  limit 1;
  if v_cliente_id is null then
    return false;
  end if;

  perform set_config('crm.origen', 'WhatsApp (Kapso)', true);

  -- La etiqueta de la cuenta, sin importar mayúsculas ni tildes; si no está, se crea (el color lo pone el trigger)
  select e.id into v_etiqueta_id
  from public.etiquetas e
  where e.cuenta_id = p_cuenta
    and public.normalizar_busqueda(e.nombre) = public.normalizar_busqueda(v_nombre_etiqueta)
  order by e.id
  limit 1;
  if v_etiqueta_id is null then
    insert into public.etiquetas (cuenta_id, nombre) values (p_cuenta, v_nombre_etiqueta)
    on conflict (cuenta_id, (lower(nombre))) do nothing
    returning id into v_etiqueta_id;
    if v_etiqueta_id is null then
      -- Otra baja la creó en este mismo instante
      select e.id into v_etiqueta_id
      from public.etiquetas e
      where e.cuenta_id = p_cuenta and lower(e.nombre) = lower(v_nombre_etiqueta);
    end if;
  end if;

  update public.clientes c
  set etiquetas = c.etiquetas || v_etiqueta_id
  where c.id = v_cliente_id and not c.etiquetas @> array[v_etiqueta_id];
  v_agregada := found;

  if v_agregada then
    -- Si el cliente tiene responsable activo, la nota es suya; si no, el primer administrador activo
    select coalesce(
      (select u.id from public.clientes c join public.usuarios u on u.id = c.asignado_a and u.activo
        where c.id = v_cliente_id),
      (select u.id from public.usuarios u
        where u.cuenta_id = p_cuenta and u.rol = 'administrador' and u.activo and not u.sistema
        order by u.creado_en, u.id limit 1)
    ) into v_responsable;

    insert into public.actividades (cuenta_id, tipo, cliente_id, titulo, fecha, asignados)
    values (
      p_cuenta,
      'nota',
      v_cliente_id,
      'Pidió no recibir más mensajes por WhatsApp',
      now(),
      case when v_responsable is null then '{}'::uuid[] else array[v_responsable] end
    );
  end if;

  return true;
end;
$$;
revoke all on function privado.kapso_marcar_baja_base(bigint, text) from public, anon, authenticated;

create function public.kapso_marcar_baja(p_cuenta bigint, p_telefono text)
returns boolean
language sql security definer
set search_path = ''
as $$
  select privado.kapso_marcar_baja_base(p_cuenta, p_telefono);
$$;
revoke all on function public.kapso_marcar_baja(bigint, text) from public, anon, authenticated;
grant execute on function public.kapso_marcar_baja(bigint, text) to service_role;
