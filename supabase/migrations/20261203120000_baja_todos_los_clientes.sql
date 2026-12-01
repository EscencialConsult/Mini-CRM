-- ============================================================================
-- Baja por WhatsApp: se marcan TODAS las fichas con ese teléfono
-- ============================================================================
-- Reemplaza privado.kapso_marcar_baja_base de 20261201110000 (misma firma, mismos permisos; el wrapper público
-- public.kapso_marcar_baja no cambia). Antes tomaba solo la ficha más antigua con ese teléfono (`limit 1`): si
-- había dos fichas con el mismo número, la otra seguía recibiendo difusiones. Ahora:
--   · etiqueta a TODOS los clientes de la cuenta cuyo teléfono coincida (privado.telefono_clave), activos o no;
--   · suma la etiqueta «No enviar WhatsApp» sin pisar las que ya tienen (si la cuenta tiene más de una que
--     coincida por nombre sin mayúsculas ni tildes, las suma todas; si no hay ninguna, crea una);
--   · deja la nota «Pidió no recibir más mensajes por WhatsApp» solo en las fichas que todavía no estaban
--     marcadas (repetir la baja no duplica nada);
--   · devuelve true si encontró al menos una ficha; false si el teléfono no es válido o no hay ninguna.
-- Mismo bloqueo por cuenta + teléfono que kapso_registrar_mensaje.
create or replace function privado.kapso_marcar_baja_base(p_cuenta bigint, p_telefono text)
returns boolean
language plpgsql security definer
set search_path = ''
as $$
declare
  v_clave text := privado.telefono_clave(p_telefono);
  v_nombre_etiqueta constant text := 'No enviar WhatsApp';
  v_etiquetas bigint[];
  v_admin uuid;
  v_id_nueva bigint;
begin
  if p_cuenta is null or not exists (select 1 from public.cuentas c where c.id = p_cuenta) then
    raise exception 'La cuenta no existe' using errcode = '22023';
  end if;
  if v_clave is null then
    return false;
  end if;

  -- Mismo bloqueo que kapso_registrar_mensaje: no se cruzan un alta y una baja del mismo teléfono
  perform pg_advisory_xact_lock(hashtextextended('kapso:' || p_cuenta || ':' || v_clave, 0));

  if not exists (
    select 1
    from public.clientes c
    where c.cuenta_id = p_cuenta
      and c.telefono is not null
      and privado.telefono_clave(c.telefono) = v_clave
  ) then
    return false;
  end if;

  perform set_config('crm.origen', 'WhatsApp (Kapso)', true);

  -- Las etiquetas de la cuenta con ese nombre (sin importar mayúsculas ni tildes); si no hay, se crea una
  -- (el color lo pone el trigger)
  v_etiquetas := array(
    select e.id
    from public.etiquetas e
    where e.cuenta_id = p_cuenta
      and public.normalizar_busqueda(e.nombre) = public.normalizar_busqueda(v_nombre_etiqueta)
    order by e.id
  );
  if cardinality(v_etiquetas) = 0 then
    insert into public.etiquetas (cuenta_id, nombre) values (p_cuenta, v_nombre_etiqueta)
    on conflict (cuenta_id, (lower(nombre))) do nothing
    returning id into v_id_nueva;
    v_etiquetas := array(
      select e.id
      from public.etiquetas e
      where e.cuenta_id = p_cuenta and lower(e.nombre) = lower(v_nombre_etiqueta)
      order by e.id
    );
  end if;

  select u.id into v_admin
  from public.usuarios u
  where u.cuenta_id = p_cuenta and u.rol = 'administrador' and u.activo and not u.sistema
  order by u.creado_en, u.id
  limit 1;

  -- Todas las fichas con ese teléfono que todavía no tienen la etiqueta; la nota, solo a ellas. Si la ficha
  -- tiene responsable activo la nota es suya; si no, del primer administrador activo.
  with marcados as (
    update public.clientes c
    set etiquetas = c.etiquetas || v_etiquetas
    where c.cuenta_id = p_cuenta
      and c.telefono is not null
      and privado.telefono_clave(c.telefono) = v_clave
      and not (c.etiquetas @> v_etiquetas)
    returning c.id, c.asignado_a
  )
  insert into public.actividades (cuenta_id, tipo, cliente_id, titulo, fecha, asignados)
  select
    p_cuenta,
    'nota',
    m.id,
    'Pidió no recibir más mensajes por WhatsApp',
    now(),
    case when coalesce(u.id, v_admin) is null then '{}'::uuid[] else array[coalesce(u.id, v_admin)] end
  from marcados m
  left join public.usuarios u on u.id = m.asignado_a and u.activo;

  return true;
end;
$$;
revoke all on function privado.kapso_marcar_baja_base(bigint, text) from public, anon, authenticated;
