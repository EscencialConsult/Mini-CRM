-- Dealflow · WhatsApp por Kapso: entregas sin duplicar y registro atómico del mensaje.
--
-- Qué resuelve:
--   1. Kapso reintenta o repite las entregas del webhook: sin control, el mismo mensaje se procesaba dos veces
--      (los «hola» repetidos). `kapso_entregas` guarda la `idempotency_key` de cada entrega y
--      `kapso_entrega_registrar` dice, de forma atómica, si es la primera vez que se ve.
--   2. Dos entregas simultáneas del mismo teléfono creaban dos clientes. `kapso_registrar_mensaje` busca o crea
--      el cliente y guarda la nota en UNA transacción, serializada por cuenta + teléfono.
--   3. Corrige `whatsapp_numeros` (20261127100000): el número se busca por `kapso_numero_id` (phone_number_id de
--      Kapso), único entre las filas activas; el secreto del webhook ya no es legible por la API; y la función
--      que resuelve la cuenta ya no la puede llamar un usuario con sesión (filtraba qué cuenta tiene cada número).
--
-- Todo lo nuevo es solo para service_role (la Edge Function usa la clave de servicio). Ni anon ni authenticated.

-- ============================================================================
-- 1) whatsapp_numeros: el número lo identifica Kapso
-- ============================================================================
-- `numero` pasa a ser solo para mostrar (opcional) y deja de ser único.
alter table public.whatsapp_numeros alter column numero drop not null;
alter table public.whatsapp_numeros drop constraint whatsapp_numeros_numero_key;
drop index public.whatsapp_numeros_numero_idx;

-- NOT VALID: se exige en toda fila nueva o modificada sin revisar lo que ya hubiera.
alter table public.whatsapp_numeros
  add constraint whatsapp_numeros_kapso_id_ok
    check (kapso_numero_id is null or btrim(kapso_numero_id) <> '') not valid,
  add constraint whatsapp_numeros_activo_con_kapso_id
    check (not activo or kapso_numero_id is not null) not valid;

-- Un número de Kapso atiende a UNA sola cuenta (entre los activos, en todo el sistema).
create unique index whatsapp_numeros_kapso_activo_key
  on public.whatsapp_numeros (kapso_numero_id)
  where activo and kapso_numero_id is not null;

-- Como el resto de las tablas de negocio: la cuenta se sella y no se puede mover.
create trigger trg_00_cuenta_sellar before insert or update on public.whatsapp_numeros
  for each row execute function public.cuenta_sellar();

-- Políticas: solo la propia cuenta (nada de «o es plataforma»: la restrictiva aislar_cuenta ya la limitaba y la
-- permisiva lo escondía). La edge function usa service_role y no pasa por RLS.
drop policy whatsapp_numero_select on public.whatsapp_numeros;
create policy whatsapp_numero_select on public.whatsapp_numeros
  for select to authenticated
  using (cuenta_id = (select public.mi_cuenta()));

-- La UI puede mostrar el estado de la conexión, pero NUNCA el secreto del webhook.
revoke all on table public.whatsapp_numeros from public, anon, authenticated;
grant select (id, cuenta_id, numero, kapso_numero_id, activo, ultima_conexion, ultimo_error, creada_en, actualizada_en)
  on public.whatsapp_numeros to authenticated;
grant select, insert, update, delete on public.whatsapp_numeros to service_role;

-- La cuenta de un número entrante, por el phone_number_id de Kapso. Solo la Edge Function (service_role).
-- La anterior (por texto del número) la podía ejecutar cualquier usuario con sesión y devolvía la cuenta
-- de cualquier número: se elimina.
drop function if exists public.whatsapp_numero_cuenta(text);
create function public.whatsapp_numero_cuenta(p_kapso_numero_id text)
returns bigint
language sql stable security definer
set search_path = ''
as $$
  select w.cuenta_id
  from public.whatsapp_numeros w
  join public.cuentas c on c.id = w.cuenta_id
  where w.kapso_numero_id = p_kapso_numero_id
    and w.activo
    and privado.cuenta_vigente(c.activa, c.prueba_hasta)
  limit 1;
$$;
revoke all on function public.whatsapp_numero_cuenta(text) from public, anon, authenticated;
grant execute on function public.whatsapp_numero_cuenta(text) to service_role;

-- ============================================================================
-- 2) Entregas del webhook de Kapso ya vistas
-- ============================================================================
create table public.kapso_entregas (
  idempotency_key text primary key check (btrim(idempotency_key) <> '' and length(idempotency_key) <= 300),
  evento text not null check (btrim(evento) <> '' and length(evento) <= 100),
  cuenta_id bigint references public.cuentas (id) on delete cascade,
  recibida_en timestamptz not null default now()
);
create index kapso_entregas_recibida_idx on public.kapso_entregas (recibida_en);

-- RLS activada y sin ninguna política: anon y authenticated no ven ni tocan nada.
alter table public.kapso_entregas enable row level security;
revoke all on table public.kapso_entregas from public, anon, authenticated;
grant select, insert, delete on public.kapso_entregas to service_role;

-- ¿Es la primera vez que llega esta entrega? true = nueva (procesarla); false = ya estaba (ignorarla).
-- Una sola sentencia: dos entregas simultáneas con la misma clave no pueden dar las dos true.
create function public.kapso_entrega_registrar(p_clave text, p_evento text, p_cuenta bigint default null)
returns boolean
language plpgsql security definer
set search_path = ''
as $$
declare
  v_filas integer;
begin
  insert into public.kapso_entregas (idempotency_key, evento, cuenta_id)
  values (p_clave, p_evento, p_cuenta)
  on conflict (idempotency_key) do nothing;
  get diagnostics v_filas = row_count;
  return v_filas = 1;
end;
$$;
revoke all on function public.kapso_entrega_registrar(text, text, bigint) from public, anon, authenticated;
grant execute on function public.kapso_entrega_registrar(text, text, bigint) to service_role;

-- Limpieza: borra las entregas de más de 30 días y devuelve cuántas. Kapso no reintenta tanto tiempo después,
-- así que la clave ya no hace falta. NO está programada: quien la quiera automática puede llamarla desde la
-- Edge Function o con pg_cron (select cron.schedule('kapso-limpiar', '17 3 * * *', 'select public.kapso_entregas_limpiar()')).
create function public.kapso_entregas_limpiar()
returns integer
language plpgsql security definer
set search_path = ''
as $$
declare
  v_filas integer;
begin
  delete from public.kapso_entregas where recibida_en < now() - interval '30 days';
  get diagnostics v_filas = row_count;
  return v_filas;
end;
$$;
revoke all on function public.kapso_entregas_limpiar() from public, anon, authenticated;
grant execute on function public.kapso_entregas_limpiar() to service_role;

-- ============================================================================
-- 3) Registrar un mensaje entrante: cliente + nota en una transacción
-- ============================================================================
-- Identificador del mensaje de WhatsApp (wamid) en la nota: un mismo mensaje no se guarda dos veces en una cuenta.
alter table public.actividades add column wamid text check (wamid is null or btrim(wamid) <> '');
create unique index actividades_wamid_key on public.actividades (cuenta_id, wamid) where wamid is not null;

-- Clave de comparación de un teléfono argentino: los 10 dígitos «área + número», sin importar cómo se escribió.
--   549 11 1234 5678 · 54 11 1234 5678 · 011 1234 5678 · 011 15 1234 5678 · 11 15 1234 5678 · +54 9 11 …
-- Un teléfono que no se parece a uno argentino se compara por sus últimos 10 dígitos.
create function privado.telefono_clave(p_telefono text)
returns text
language plpgsql immutable
set search_path = ''
as $$
declare
  d text := regexp_replace(coalesce(p_telefono, ''), '\D', '', 'g');
begin
  if length(d) < 8 then
    return null;
  end if;
  -- código de país (54) y el 9 de los celulares
  if left(d, 2) = '54' and length(d) >= 12 then
    d := substr(d, 3);
  end if;
  if length(d) = 11 and left(d, 1) = '9' then
    d := substr(d, 2);
  end if;
  -- el 0 de discado
  if left(d, 1) = '0' and length(d) >= 11 then
    d := substr(d, 2);
  end if;
  -- el 15 de los celulares después del código de área (11 → 2 dígitos; resto → 3 o 4)
  if length(d) = 12 then
    if left(d, 2) = '11' and substr(d, 3, 2) = '15' then
      d := left(d, 2) || substr(d, 5);
    elsif substr(d, 4, 2) = '15' then
      d := left(d, 3) || substr(d, 6);
    elsif substr(d, 5, 2) = '15' then
      d := left(d, 4) || substr(d, 7);
    end if;
  end if;
  return right(d, 10);
end;
$$;
revoke all on function privado.telefono_clave(text) from public, anon, authenticated;

create function privado.kapso_registrar_mensaje_base(
  p_cuenta bigint, p_telefono text, p_nombre text, p_texto text, p_wamid text, p_fecha timestamptz
)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_clave text := privado.telefono_clave(p_telefono);
  v_digitos text := regexp_replace(coalesce(p_telefono, ''), '\D', '', 'g');
  v_wamid text := nullif(btrim(coalesce(p_wamid, '')), '');
  v_nombre text := left(nullif(regexp_replace(btrim(coalesce(p_nombre, '')), '\s+', ' ', 'g'), ''), 120);
  v_texto text := left(coalesce(p_texto, ''), 4000);
  v_fecha timestamptz := least(coalesce(p_fecha, now()), now() + interval '1 hour');
  v_cliente_id bigint;
  v_nuevo boolean := false;
  v_admin uuid;
  v_responsable uuid;
  v_actividad_id bigint;
begin
  if p_cuenta is null or not exists (select 1 from public.cuentas c where c.id = p_cuenta) then
    raise exception 'La cuenta no existe' using errcode = '22023';
  end if;
  if v_clave is null then
    raise exception 'El teléfono no es válido' using errcode = '22023';
  end if;

  -- Dos mensajes del mismo teléfono en la misma cuenta se atienden de a uno
  perform pg_advisory_xact_lock(hashtextextended('kapso:' || p_cuenta || ':' || v_clave, 0));

  -- Mismo mensaje ya guardado: no se repite nada
  if v_wamid is not null then
    select a.cliente_id into v_cliente_id
    from public.actividades a
    where a.cuenta_id = p_cuenta and a.wamid = v_wamid;
    if found then
      return jsonb_build_object('cliente_id', v_cliente_id, 'cliente_nuevo', false, 'duplicado', true);
    end if;
  end if;

  -- El cliente de ESTA cuenta con ese teléfono (más antiguo si hubiera varios)
  select c.id into v_cliente_id
  from public.clientes c
  where c.cuenta_id = p_cuenta
    and c.telefono is not null
    and privado.telefono_clave(c.telefono) = v_clave
  order by c.creado_en, c.id
  limit 1;

  -- Primer administrador activo de la cuenta (el usuario del sistema no cuenta)
  select u.id into v_admin
  from public.usuarios u
  where u.cuenta_id = p_cuenta and u.rol = 'administrador' and u.activo and not u.sistema
  order by u.creado_en, u.id
  limit 1;

  -- Lo que se escribe desde acá queda en la auditoría con este origen
  perform set_config('crm.origen', 'WhatsApp (Kapso)', true);

  if v_cliente_id is null then
    insert into public.clientes (cuenta_id, tipo, nombre, telefono, canal_id, asignado_a, etiquetas)
    values (
      p_cuenta,
      'persona',
      coalesce(v_nombre, 'Cliente WhatsApp'),
      '+' || v_digitos,
      (select ca.id from public.canales ca where ca.cuenta_id = p_cuenta and ca.clave = 'whatsapp'),
      v_admin,
      '{}'
    )
    returning id into v_cliente_id;
    v_nuevo := true;
    v_responsable := v_admin;
  else
    -- Si ya tiene responsable activo, el seguimiento es suyo
    select coalesce(u.id, v_admin) into v_responsable
    from public.clientes c
    left join public.usuarios u on u.id = c.asignado_a and u.activo
    where c.id = v_cliente_id;
  end if;

  insert into public.actividades (cuenta_id, tipo, cliente_id, titulo, descripcion, fecha, asignados, wamid)
  values (
    p_cuenta,
    'nota',
    v_cliente_id,
    'Mensaje de WhatsApp',
    v_texto,
    v_fecha,
    case when v_responsable is null then '{}'::uuid[] else array[v_responsable] end,
    v_wamid
  )
  on conflict (cuenta_id, wamid) where wamid is not null do nothing
  returning id into v_actividad_id;

  return jsonb_build_object(
    'cliente_id', v_cliente_id,
    'cliente_nuevo', v_nuevo,
    'duplicado', v_actividad_id is null
  );
end;
$$;
revoke all on function privado.kapso_registrar_mensaje_base(bigint, text, text, text, text, timestamptz)
  from public, anon, authenticated;

create function public.kapso_registrar_mensaje(
  p_cuenta bigint, p_telefono text, p_nombre text, p_texto text, p_wamid text, p_fecha timestamptz
)
returns jsonb
language sql security definer
set search_path = ''
as $$
  select privado.kapso_registrar_mensaje_base(p_cuenta, p_telefono, p_nombre, p_texto, p_wamid, p_fecha);
$$;
revoke all on function public.kapso_registrar_mensaje(bigint, text, text, text, text, timestamptz)
  from public, anon, authenticated;
grant execute on function public.kapso_registrar_mensaje(bigint, text, text, text, text, timestamptz) to service_role;
