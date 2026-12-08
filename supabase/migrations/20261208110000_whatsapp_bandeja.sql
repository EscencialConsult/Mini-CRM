-- Chats de WhatsApp dentro del CRM: el link de la bandeja de Kapso de cada número.
--
-- El link lleva su token: quien lo tiene lee y contesta los mensajes de ese número. Por eso la columna no se
-- concede a authenticated (el permiso de whatsapp_numeros es por columnas) y solo se llega por estas funciones:
--   · whatsapp_bandejas()            el administrador de una cuenta recibe las bandejas de SUS números activos;
--   · whatsapp_bandeja_guardar()     la plataforma carga o quita el link (no puede volver a leerlo);
--   · whatsapp_bandejas_cargadas()   la plataforma sabe qué números ya tienen uno.

alter table public.whatsapp_numeros
  add column bandeja_url text
  constraint whatsapp_numeros_bandeja_url_ok
  check (bandeja_url is null or bandeja_url ~ '^https://inbox\.kapso\.ai/embed/[A-Za-z0-9._~-]{8,200}$');

create function public.whatsapp_bandejas()
returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select coalesce(
    jsonb_agg(jsonb_build_object('id', n.id, 'numero', n.numero, 'url', n.bandeja_url) order by n.id),
    '[]'::jsonb
  )
  from public.whatsapp_numeros n
  where n.cuenta_id = (select public.mi_cuenta())
    and n.activo
    and n.bandeja_url is not null
    -- falso también para una cuenta suspendida o con la prueba vencida
    and (select public.es_administrador());
$$;

create function public.whatsapp_bandejas_cargadas(p_cuenta_id bigint)
returns bigint[]
language plpgsql stable security definer
set search_path = ''
as $$
begin
  if not public.es_plataforma() then
    raise exception 'Solo el administrador de Dealflow puede ver las bandejas' using errcode = '42501';
  end if;
  return array(
    select n.id from public.whatsapp_numeros n
    where n.cuenta_id = p_cuenta_id and n.activo and n.bandeja_url is not null
    order by n.id
  );
end;
$$;

-- p_url vacío o null quita la bandeja
create function public.whatsapp_bandeja_guardar(p_numero_id bigint, p_url text)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  -- Sin lo que venga después de «?»: el idioma y el tema los pone la pantalla
  v_url text := nullif(split_part(btrim(coalesce(p_url, ''), E' \t\r\n'), '?', 1), '');
  v_cuenta bigint;
  v_habia boolean;
begin
  if not public.es_plataforma() then
    raise exception 'Solo el administrador de Dealflow puede cargar la bandeja' using errcode = '42501';
  end if;
  if v_url is not null and v_url !~ '^https://inbox\.kapso\.ai/embed/[A-Za-z0-9._~-]{8,200}$' then
    raise exception 'Pegá el link completo que entrega Kapso (https://inbox.kapso.ai/embed/…)'
      using errcode = '22023';
  end if;

  select n.cuenta_id, n.bandeja_url is not null into v_cuenta, v_habia
  from public.whatsapp_numeros n
  where n.id = p_numero_id and n.activo
  for update;
  if v_cuenta is null then
    raise exception 'Ese número no está vinculado a ninguna cuenta' using errcode = '22023';
  end if;

  update public.whatsapp_numeros
  set bandeja_url = v_url, actualizada_en = now()
  where id = p_numero_id;

  -- El link no se anota en la auditoría: es una credencial
  insert into public.auditoria (cuenta_id, usuario_id, entidad, registro_id, accion, descripcion, cambios, origen)
  select c.id, (select auth.uid()), 'cuentas', c.id::text, 'editar', c.nombre,
         jsonb_build_object('whatsapp_bandeja', jsonb_build_object(
           'antes', case when v_habia then 'cargada' end,
           'despues', case when v_url is not null then 'cargada' end)),
         'Plataforma'
  from public.cuentas c
  where c.id = v_cuenta;
end;
$$;

revoke all on function public.whatsapp_bandejas() from public, anon;
revoke all on function public.whatsapp_bandejas_cargadas(bigint) from public, anon;
revoke all on function public.whatsapp_bandeja_guardar(bigint, text) from public, anon;
grant execute on function public.whatsapp_bandejas() to authenticated;
grant execute on function public.whatsapp_bandejas_cargadas(bigint) to authenticated;
grant execute on function public.whatsapp_bandeja_guardar(bigint, text) to authenticated;
