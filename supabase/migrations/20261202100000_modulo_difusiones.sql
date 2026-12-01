-- ============================================================================
-- Módulo «Difusiones» (difusiones): envío masivo por WhatsApp, vendible por cuenta
-- ============================================================================
-- Es un complemento con pantalla propia (/difusiones):
--   · La plataforma lo activa cuenta por cuenta (cuentas.modulos). NO está en el valor por defecto de las
--     cuentas nuevas: una cuenta no lo tiene salvo que se lo activen. Acá solo se activa en la cuenta principal,
--     para que el dueño lo pueda probar.
--   · Los administradores de una cuenta que lo tiene lo usan sin cederlo (tiene_modulo ya trata así a los
--     módulos que no son del asistente).
--   · Un usuario que no es administrador NO puede tenerlo: lo impide un CHECK en usuarios.
--   · El historial (difusiones y difusion_destinatarios) lo leen solo los administradores de una cuenta con
--     el módulo. Antes lo leía cualquiera con «clientes» (20261201110000).

-- Mismo conjunto en la cuenta (techo) y en el usuario, con 'difusiones' al final
alter table public.cuentas drop constraint cuentas_modulos_validos;
alter table public.cuentas add constraint cuentas_modulos_validos check (
  modulos <@ array[
    'panel', 'clientes', 'importacion', 'oportunidades', 'pedidos', 'actividades',
    'productos', 'ventas', 'landings', 'etiquetas', 'auditoria',
    'asistente', 'asistente_altas', 'difusiones'
  ]::text[]
);

alter table public.usuarios drop constraint usuarios_modulos_validos;
alter table public.usuarios add constraint usuarios_modulos_validos check (
  modulos <@ array[
    'panel', 'clientes', 'importacion', 'oportunidades', 'pedidos', 'actividades',
    'productos', 'ventas', 'landings', 'etiquetas', 'auditoria',
    'asistente', 'asistente_altas', 'difusiones'
  ]::text[]
);

-- Solo un administrador puede tener el módulo. Ninguna fila existente lo tiene todavía, así que no rompe nada.
-- Ojo al bajar de rol a un administrador: hay que sacarle 'difusiones' en la misma operación.
alter table public.usuarios add constraint usuarios_difusiones_solo_administrador check (
  rol = 'administrador' or not (modulos @> array['difusiones']::text[])
);

-- Difusiones no sirve sin Clientes (se eligen clientes y los destinatarios son clientes): la base también lo exige,
-- no solo las Edge Functions. Va en la cuenta (el techo); la lista de cada usuario siempre queda dentro de ella.
alter table public.cuentas add constraint cuentas_difusiones_requiere_clientes check (
  not (modulos @> array['difusiones']::text[]) or modulos @> array['clientes']::text[]
);

-- El valor por defecto de las cuentas NO cambia (sin 'difusiones'): se activa a mano por cuenta.

-- La cuenta principal lo recibe para que el dueño lo pruebe; las demás, no. Los administradores de esa cuenta
-- no necesitan nada más: tiene_modulo() se lo da por ser administradores (no se les agrega a la lista de
-- usuarios.modulos, así no queda un módulo «solo de administrador» pegado a quien después deje de serlo).
update public.cuentas
set modulos = modulos || array['difusiones']::text[]
where id = public.cuenta_principal()
  and modulos @> array['clientes']::text[]
  and not (modulos @> array['difusiones']::text[]);

-- ============================================================================
-- Historial de difusiones: módulo «difusiones» + administrador
-- ============================================================================
-- Se mantiene la política restrictiva aislar_cuenta (la cuenta propia); solo cambia la permisiva de lectura.
drop policy difusiones_select on public.difusiones;
create policy difusiones_select on public.difusiones
  for select to authenticated
  using ((select public.tiene_modulo('difusiones')) and (select public.es_administrador()));

drop policy difusion_destinatarios_select on public.difusion_destinatarios;
create policy difusion_destinatarios_select on public.difusion_destinatarios
  for select to authenticated
  using ((select public.tiene_modulo('difusiones')) and (select public.es_administrador()));

-- ============================================================================
-- «Marcar como que aceptaron»: suma la etiqueta «Acepta WhatsApp» sin pisar nada
-- ============================================================================
-- Un solo UPDATE que AGREGA la etiqueta a los clientes elegidos. A diferencia de leer la lista y escribir las
-- etiquetas completas de cada cliente desde el navegador, no puede pisar una baja que llegó en el medio
-- (kapso_marcar_baja): el UPDATE vuelve a evaluar la fila si otra transacción la cambió mientras tanto.
-- Solo marca a quien corresponde: activos, con teléfono, que no la tienen ya y que NO pidieron la baja.
-- SECURITY INVOKER: la RLS es la del usuario (solo ve y toca clientes de su cuenta), y el UPDATE pasa por los
-- mismos triggers y la misma auditoría que una edición normal. Devuelve cuántos clientes cambió.
create function public.clientes_marcar_acepta_whatsapp(p_ids bigint[])
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_acepta bigint;
  v_baja bigint[];
  v_filas integer;
begin
  if not coalesce((select public.es_administrador()), false)
     or not coalesce((select public.tiene_modulo('difusiones')), false) then
    raise exception 'Solo un administrador de una cuenta con difusiones puede marcar clientes' using errcode = '42501';
  end if;
  if p_ids is null or cardinality(p_ids) = 0 then
    return 0;
  end if;
  if cardinality(p_ids) > 500 then
    raise exception 'Se pueden marcar hasta 500 clientes por vez' using errcode = '22023';
  end if;

  -- Las etiquetas de la cuenta del usuario, sin importar mayúsculas ni tildes
  select e.id into v_acepta
  from public.etiquetas e
  where e.cuenta_id = (select public.mi_cuenta())
    and public.normalizar_busqueda(e.nombre) = public.normalizar_busqueda('Acepta WhatsApp')
  order by e.id
  limit 1;
  if v_acepta is null then
    raise exception 'La cuenta no tiene la etiqueta «Acepta WhatsApp»: creala en Etiquetas' using errcode = 'P0002';
  end if;
  v_baja := array(
    select e.id
    from public.etiquetas e
    where e.cuenta_id = (select public.mi_cuenta())
      and public.normalizar_busqueda(e.nombre) = public.normalizar_busqueda('No enviar WhatsApp')
  );

  update public.clientes c
  set etiquetas = c.etiquetas || v_acepta
  where c.id = any (p_ids)
    and c.estado = 'activo'
    and nullif(btrim(coalesce(c.telefono, '')), '') is not null
    and not (c.etiquetas @> array[v_acepta])
    and not (c.etiquetas && v_baja);
  get diagnostics v_filas = row_count;
  return v_filas;
end;
$$;
revoke all on function public.clientes_marcar_acepta_whatsapp(bigint[]) from public, anon;
grant execute on function public.clientes_marcar_acepta_whatsapp(bigint[]) to authenticated;
