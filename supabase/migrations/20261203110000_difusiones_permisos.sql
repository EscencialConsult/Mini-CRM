-- ============================================================================
-- Difusiones: también para vendedores a los que el administrador se las ceda
-- ============================================================================
-- Cambio de producto sobre 20261202100000: antes eran solo de administradores. Ahora las usa cualquier
-- administrador de una cuenta que las tenga (automático, como el resto de los módulos) y cualquier vendedor a
-- quien el administrador se las ceda en su lista de módulos. Sigue haciendo falta que la cuenta las tenga
-- (tiene_modulo exige las dos cosas).

-- Ya no es solo del administrador
alter table public.usuarios drop constraint usuarios_difusiones_solo_administrador;

-- Historial: quien tiene el módulo (se mantiene aislar_cuenta)
drop policy difusiones_select on public.difusiones;
-- Los destinatarios traen teléfonos de clientes: quien lee el historial también necesita el módulo Clientes
create policy difusiones_select on public.difusiones
  for select to authenticated
  using ((select public.tiene_modulo('difusiones')) and (select public.tiene_modulo('clientes')));

drop policy difusion_destinatarios_select on public.difusion_destinatarios;
create policy difusion_destinatarios_select on public.difusion_destinatarios
  for select to authenticated
  using ((select public.tiene_modulo('difusiones')) and (select public.tiene_modulo('clientes')));

-- «Marcar como que aceptaron»: ahora basta el módulo (ya no hace falta ser administrador). Sigue siendo SECURITY
-- INVOKER: quien llama necesita además poder editar clientes (módulo «clientes»), si no el UPDATE no toca nada.
create or replace function public.clientes_marcar_acepta_whatsapp(p_ids bigint[])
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
  -- Hace falta Difusiones y también Clientes: sin poder editar clientes el UPDATE no tocaría nada y
  -- devolvería 0 sin explicar por qué
  if not coalesce((select public.tiene_modulo('difusiones')), false)
     or not coalesce((select public.tiene_modulo('clientes')), false) then
    raise exception 'Para marcar clientes hacen falta los módulos Difusiones y Clientes' using errcode = '42501';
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
