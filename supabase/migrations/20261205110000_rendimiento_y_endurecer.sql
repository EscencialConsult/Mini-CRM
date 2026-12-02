-- ============================================================================
-- Rendimiento con miles de filas y endurecimientos de la revisión de base
-- ============================================================================
-- 1. productos_resumen y etiquetas_resumen: los conteos por fila (`productos @> …`, `etiquetas @> …`) recorrían
--    la tabla entera una vez POR FILA. Con RLS (vistas security_invoker) Postgres no usa los índices GIN para
--    esos operadores porque no son leakproof. Con 30.000 ventas, ordenar Productos por «Oportunidades» tardaba
--    decenas de segundos. Ahora cada conteo es un único agregado por tabla. Mismas columnas, mismo orden y mismo
--    resultado.
-- 2. clientes: un cliente con un pedido entregado o una venta ganada no se borra. Antes el borrado en cascada
--    se saltaba la protección de pedidos entregados, devolvía al stock mercadería que ya había salido
--    (devolucion_venta) y borraba la venta de los reportes.
-- 3. clientes_resumen: los totales de oportunidades y tareas pasan de LATERAL a subconsultas escalares, que
--    Postgres calcula solo para las filas de la página (después del orden y el límite), no para toda la cuenta.
-- 4. whatsapp_numero_select: además de la cuenta, exige un usuario activo con la cuenta vigente.
-- 5. cuentas: los dos CHECK de dependencias de módulos que faltaban (asistente_altas → asistente,
--    importacion → clientes), los mismos que validan domain/modulos.ts y las Edge Functions users y cuentas.
-- 6. pedidos.clave_idempotencia: único por cuenta (antes global) y los reintentos simultáneos se hacen en fila.
-- 7. usuarios_proteger: dos administradores que se desactivan a la vez ya no dejan la cuenta sin ninguno.
-- 8. Higiene de permisos: anon sin USAGE en secuencias viejas; landing_publica sin EXECUTE para PUBLIC.

-- ----------------------------------------------------------------------------
-- 1. Conteos de las vistas: un agregado por tabla
-- ----------------------------------------------------------------------------
-- productos_resumen: las 16 columnas de 20261204100000, en el mismo orden. `@> [{"producto_id": id}]` contaba
-- una oportunidad (o pedido) por producto aunque lo tuviera en dos líneas: de ahí el count(distinct). El
-- producto_id siempre es un entero (lo escribe armar_lineas); el filtro descarta cualquier otra cosa.
create or replace view public.productos_resumen with (security_invoker = on) as
select
  p.id,
  p.nombre,
  p.descripcion,
  p.precio,
  p.activo,
  p.creado_en,
  p.actualizado_en,
  p.creado_por,
  p.actualizado_por,
  coalesce(op.n, 0)::int as oportunidades,
  nullif(btrim(concat_ws(' ', uc.nombre, uc.apellido)), '') as creado_por_nombre,
  nullif(btrim(concat_ws(' ', um.nombre, um.apellido)), '') as actualizado_por_nombre,
  public.normalizar_busqueda(concat_ws(' ', p.nombre, p.descripcion, p.codigo_barras, p.codigo)) as busqueda,
  coalesce(pe.n, 0)::int as pedidos,
  p.codigo_barras,
  p.codigo
from public.productos p
left join public.usuarios uc on uc.id = p.creado_por
left join public.usuarios um on um.id = p.actualizado_por
left join (
  select (l.valor ->> 'producto_id')::bigint as producto_id, count(distinct o.id) as n
  from public.oportunidades o
  cross join lateral jsonb_array_elements(o.productos) as l(valor)
  where jsonb_typeof(l.valor -> 'producto_id') = 'number' and (l.valor ->> 'producto_id') ~ '^[0-9]{1,18}$'
  group by 1
) op on op.producto_id = p.id
left join (
  select (l.valor ->> 'producto_id')::bigint as producto_id, count(distinct pe.id) as n
  from public.pedidos pe
  cross join lateral jsonb_array_elements(pe.productos) as l(valor)
  where jsonb_typeof(l.valor -> 'producto_id') = 'number' and (l.valor ->> 'producto_id') ~ '^[0-9]{1,18}$'
  group by 1
) pe on pe.producto_id = p.id;

-- etiquetas_resumen: las 7 columnas de 20261111190000 (`e.*` se expandió antes de que existiera cuenta_id)
create or replace view public.etiquetas_resumen with (security_invoker = on) as
select
  e.id,
  e.nombre,
  e.color,
  e.creado_en,
  e.creado_por,
  coalesce(ce.n, 0)::int as clientes,
  nullif(btrim(concat_ws(' ', u.nombre, u.apellido)), '') as creado_por_nombre
from public.etiquetas e
left join public.usuarios u on u.id = e.creado_por
left join (
  select t.etiqueta_id, count(distinct c.id) as n
  from public.clientes c
  cross join lateral unnest(c.etiquetas) as t(etiqueta_id)
  group by 1
) ce on ce.etiqueta_id = e.id;

-- stock_resumen no tiene el problema: suma por `producto_id = p.id` (igualdad leakproof) y usa
-- stock_movimientos_producto_idx.

-- ----------------------------------------------------------------------------
-- 2. Un cliente con ventas no se borra
-- ----------------------------------------------------------------------------
-- SECURITY DEFINER: ve los pedidos y las ventas aunque quien borra no tenga esos módulos (si no, el borrado
-- pasaría justo cuando no los ve). Mismo patrón y código que productos_proteger y canales_proteger: el CRM
-- muestra el mensaje tal cual. No hay flujo que borre cuentas enteras (cuenta_id es ON DELETE RESTRICT en
-- clientes y la Edge Function `cuentas` no borra cuentas).
create function public.clientes_proteger_ventas()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.pedidos p where p.cliente_id = old.id and p.estado = 'entregado')
     or exists (select 1 from public.oportunidades o where o.cliente_id = old.id and o.resultado = 'ganada') then
    raise exception 'El cliente tiene ventas registradas: marcalo como inactivo en vez de borrarlo'
      using errcode = '23503';
  end if;
  return old;
end;
$$;
revoke all on function public.clientes_proteger_ventas() from public, anon, authenticated;

create trigger trg_05_clientes_proteger_ventas
  before delete on public.clientes
  for each row execute function public.clientes_proteger_ventas();

-- ----------------------------------------------------------------------------
-- 3. clientes_resumen: totales solo para las filas que se muestran
-- ----------------------------------------------------------------------------
-- Las mismas 30 columnas de 20261111210000, en el mismo orden (`c.*` se expandió antes de que existiera
-- cuenta_id). El orden por defecto del listado es nombre_completo: el índice acompaña el filtro de cuenta.
create or replace view public.clientes_resumen with (security_invoker = on) as
select
  c.id,
  c.tipo,
  c.nombre,
  c.apellido,
  c.razon_social,
  c.nombre_completo,
  c.documento,
  c.telefono,
  c.email,
  c.direccion,
  c.estado,
  c.proximo_contacto,
  c.asignado_a,
  c.creado_en,
  c.actualizado_en,
  c.creado_por,
  c.actualizado_por,
  c.landing_id,
  c.etiquetas,
  c.canal_id,
  nullif(btrim(concat_ws(' ', ua.nombre, ua.apellido)), '') as asignado_nombre,
  nullif(btrim(concat_ws(' ', uc.nombre, uc.apellido)), '') as creado_por_nombre,
  nullif(btrim(concat_ws(' ', um.nombre, um.apellido)), '') as actualizado_por_nombre,
  (
    select count(*) from public.oportunidades o
    where o.cliente_id = c.id and o.resultado = 'abierta'
  )::int as oportunidades_abiertas,
  coalesce((
    select sum(o.importe_estimado) from public.oportunidades o
    where o.cliente_id = c.id and o.resultado = 'abierta'
  ), 0) as importe_abierto,
  (
    select count(*) from public.actividades a
    where a.cliente_id = c.id and not a.completada
  )::int as actividades_pendientes,
  (
    select max(a.fecha) from public.actividades a
    where a.cliente_id = c.id and a.completada
  ) as ultima_actividad,
  public.normalizar_busqueda(concat_ws(' ',
    c.nombre_completo, c.documento, c.email, c.telefono,
    regexp_replace(coalesce(c.telefono, ''), '\D', '', 'g'), c.direccion,
    (select string_agg(e.nombre, ' ') from public.etiquetas e where e.id = any (c.etiquetas))
  )) as busqueda,
  l.nombre as landing_nombre,
  ca.nombre as canal_nombre
from public.clientes c
left join public.usuarios ua on ua.id = c.asignado_a
left join public.usuarios uc on uc.id = c.creado_por
left join public.usuarios um on um.id = c.actualizado_por
left join public.landings l on l.id = c.landing_id
left join public.canales ca on ca.id = c.canal_id;

-- ----------------------------------------------------------------------------
-- 4. Números de WhatsApp: solo usuarios activos de una cuenta vigente
-- ----------------------------------------------------------------------------
drop policy whatsapp_numero_select on public.whatsapp_numeros;
create policy whatsapp_numero_select on public.whatsapp_numeros
  for select to authenticated
  using (cuenta_id = (select public.mi_cuenta()) and (select public.usuario_activo()));

-- ----------------------------------------------------------------------------
-- 5. Dependencias de módulos de la cuenta
-- ----------------------------------------------------------------------------
-- NOT VALID: rigen para toda escritura nueva sin revisar las filas viejas. Se validan en el acto si ninguna
-- cuenta las viola. Si alguna las viola, quedan sin validar y se avisa: hay que corregir esas cuentas en
-- Cuentas y después correr
-- `alter table public.cuentas validate constraint <nombre>`.
alter table public.cuentas add constraint cuentas_asistente_altas_requiere_asistente check (
  not (modulos @> array['asistente_altas']::text[]) or modulos @> array['asistente']::text[]
) not valid;
alter table public.cuentas add constraint cuentas_importacion_requiere_clientes check (
  not (modulos @> array['importacion']::text[]) or modulos @> array['clientes']::text[]
) not valid;

do $$
begin
  if exists (select 1 from public.cuentas
             where modulos @> array['asistente_altas']::text[] and not (modulos @> array['asistente']::text[])) then
    raise notice 'cuentas_asistente_altas_requiere_asistente queda NOT VALID: hay cuentas con Asistente: altas sin Asistente';
  else
    alter table public.cuentas validate constraint cuentas_asistente_altas_requiere_asistente;
  end if;
  if exists (select 1 from public.cuentas
             where modulos @> array['importacion']::text[] and not (modulos @> array['clientes']::text[])) then
    raise notice 'cuentas_importacion_requiere_clientes queda NOT VALID: hay cuentas con Carga masiva sin Clientes';
  else
    alter table public.cuentas validate constraint cuentas_importacion_requiere_clientes;
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- 6. Clave de idempotencia de los pedidos: única por cuenta
-- ----------------------------------------------------------------------------
-- La clave la elige la landing (el navegador del visitante). Como era única en toda la base, la misma clave
-- en dos cuentas chocaba con un error crudo. Las búsquedas de reintento ya filtran por cuenta.
alter table public.pedidos drop constraint pedidos_clave_idempotencia_key;
create unique index pedidos_cuenta_clave_idempotencia_key
  on public.pedidos (cuenta_id, clave_idempotencia) where clave_idempotencia is not null;

-- landing_recibir_base: el cuerpo vigente (20261120100000_landing_recibir_no_perder_datos.sql) con un solo
-- cambio: antes de buscar el reintento toma un lock por cuenta + clave. Así dos envíos simultáneos del mismo
-- pedido se hacen en fila y el segundo devuelve el pedido del primero. Atrapar unique_violation al insertar no
-- alcanzaba: para entonces el segundo envío ya había creado cliente, nota y tarea.
-- Mismos permisos: cerrada para anon y authenticated; la ejecuta public.landing_recibir.
create or replace function privado.landing_recibir_base(p_datos jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_slug text := lower(btrim(coalesce(p_datos ->> 'slug', '')));
  v_landing public.landings;
  v_form jsonb;
  v_seguimiento jsonb;
  v_respuestas jsonb := coalesce(p_datos -> 'answers', '{}'::jsonb);
  v_utm jsonb := coalesce(p_datos -> 'utm', '{}'::jsonb);
  v_es_whatsapp boolean := p_datos ->> 'kind' = 'whatsapp';
  v_campo jsonb;
  v_valor text;
  v_tipo text;
  v_destino text;
  v_lineas text[] := '{}';
  v_nombre_completo text;
  v_nombre text;
  v_apellido text;
  v_empresa text;
  v_email text;
  v_telefono text;
  v_digitos text;
  v_palabras text[];
  v_consentimiento text;
  v_ip text;
  v_ip_hash text;
  v_admin uuid;
  v_responsable uuid;
  v_cliente_id bigint;
  v_cliente_nuevo boolean := false;
  v_tarea text;
  v_dias int;
  v_etiquetas bigint[];
  -- Pedido (carrito dentro del formulario)
  v_carrito jsonb;
  v_entrada jsonb := p_datos -> 'lineas';
  v_agrupadas jsonb;
  v_permitidos bigint[];
  v_linea jsonb;
  v_cantidad numeric;
  v_producto_id numeric;
  v_hay_pedido boolean := false;
  v_entrega text := p_datos ->> 'entrega';
  v_modo_entrega text;
  v_direccion text;
  v_clave text := nullif(left(btrim(coalesce(p_datos ->> 'clave', '')), 100), '');
  v_pedido public.pedidos;
  v_resumen text;
  v_datos_envio text;
begin
  -- Solo los bots completan el campo trampa: reciben un ok y no se guarda nada
  if coalesce(p_datos ->> 'website', '') <> '' then
    return jsonb_build_object('ok', true);
  end if;
  if v_slug = '' or jsonb_typeof(v_respuestas) <> 'object' or jsonb_typeof(v_utm) <> 'object' then
    raise exception 'invalid' using errcode = '22023';
  end if;

  -- Una visita nunca crea un cliente ni falla para el visitante
  if p_datos ->> 'event' = 'visit' then
    insert into public.landing_visitas as v (landing_id, dia, visitas)
    select l.id, (now() at time zone 'America/Argentina/Buenos_Aires')::date, 1
    from public.landings l
    where l.slug = v_slug and l.estado = 'publicada'
      and public.cuenta_habilitada(l.cuenta_id, 'landings')
    on conflict (landing_id, dia) do update set visitas = v.visitas + 1;
    return jsonb_build_object('ok', true);
  end if;

  select * into v_landing from public.landings
  where slug = v_slug and estado = 'publicada'
    and public.cuenta_habilitada(cuenta_id, 'landings');
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  -- 5 envíos por conexión cada 10 minutos
  v_ip := coalesce(
    nullif(coalesce(nullif(current_setting('request.headers', true), ''), '{}')::jsonb ->> 'cf-connecting-ip', ''),
    nullif(btrim(split_part(
      coalesce(nullif(current_setting('request.headers', true), ''), '{}')::jsonb ->> 'x-forwarded-for', ',', 1
    )), ''),
    'desconocida'
  );
  v_ip_hash := encode(sha256(convert_to(
    (select valor from privado.ajustes where clave = 'ip_sal') || ':' || v_ip, 'UTF8'
  )), 'hex');
  if (
    select count(*) from public.landing_envios
    where ip_hash = v_ip_hash and creado_en > now() - interval '10 minutes'
  ) >= 5 then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;

  v_form := v_landing.publicada -> 'form';
  v_carrito := v_landing.publicada -> 'carrito';
  v_seguimiento := coalesce(v_landing.publicada -> 'automation', '{}'::jsonb);
  -- Las etiquetas del seguimiento que siguen en el catálogo
  v_etiquetas := array(
    select e.id
    from jsonb_array_elements(
      case when jsonb_typeof(v_seguimiento -> 'tagIds') = 'array' then v_seguimiento -> 'tagIds' else '[]'::jsonb end
    ) as x(valor)
    join public.etiquetas e on jsonb_typeof(x.valor) = 'number' and e.id = (x.valor #>> '{}')::bigint
      and e.cuenta_id = v_landing.cuenta_id
  );

  if v_es_whatsapp then
    if coalesce((v_landing.publicada -> 'whatsapp' ->> 'enabled')::boolean, false) is not true then
      raise exception 'invalid' using errcode = '22023';
    end if;
    v_nombre_completo := left(btrim(coalesce(p_datos ->> 'name', '')), 120);
    v_telefono := left(btrim(coalesce(p_datos ->> 'phone', '')), 40);
    if v_nombre_completo = '' or length(regexp_replace(v_telefono, '\D', '', 'g')) < 8 then
      raise exception 'invalid' using errcode = '22023';
    end if;
    v_lineas := array['Pidió hablar por WhatsApp.'];
  else
    -- Cada pregunta, validada contra lo publicado (nunca contra lo que diga el visitante)
    for v_campo in select * from jsonb_array_elements(coalesce(v_form -> 'fields', '[]'::jsonb)) loop
      v_tipo := v_campo ->> 'type';
      v_destino := coalesce(v_campo ->> 'target', 'answer');
      v_valor := privado.texto_respuesta(v_respuestas -> (v_campo ->> 'id'));
      v_valor := left(v_valor, case when v_tipo = 'textarea' then 2000 else 300 end);

      if v_valor = '' then
        if coalesce((v_campo ->> 'required')::boolean, false) then
          raise exception 'invalid' using errcode = '22023', detail = v_campo ->> 'id';
        end if;
        continue;
      end if;
      if v_tipo in ('select', 'radio') and not (coalesce(v_campo -> 'options', '[]'::jsonb) ? v_valor) then
        raise exception 'invalid' using errcode = '22023', detail = v_campo ->> 'id';
      end if;
      if (v_tipo = 'email' or v_destino = 'email') and v_valor !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
        raise exception 'invalid' using errcode = '22023', detail = v_campo ->> 'id';
      end if;
      if (v_tipo = 'phone' or v_destino = 'phone') and length(regexp_replace(v_valor, '\D', '', 'g')) not between 8 and 15 then
        raise exception 'invalid' using errcode = '22023', detail = v_campo ->> 'id';
      end if;

      case v_destino
        when 'full_name' then v_nombre_completo := v_valor;
        when 'first_name' then v_nombre := v_valor;
        when 'last_name' then v_apellido := v_valor;
        when 'email' then v_email := lower(v_valor);
        when 'phone' then v_telefono := v_valor;
        when 'company' then v_empresa := v_valor;
        else null;
      end case;
      if v_destino not in ('full_name', 'first_name', 'last_name', 'email', 'phone') then
        v_lineas := v_lineas || ((v_campo ->> 'label') || ': ' || v_valor);
      end if;
    end loop;

    if coalesce((v_form -> 'consent' ->> 'enabled')::boolean, true)
       and btrim(coalesce(v_form -> 'consent' ->> 'text', '')) <> '' then
      if coalesce(p_datos ->> 'consent', 'false') <> 'true' then
        raise exception 'invalid' using errcode = '22023', detail = 'consent';
      end if;
      v_consentimiento := v_form -> 'consent' ->> 'text';
    end if;

    -- Pedido opcional: sin líneas es solo una consulta, como siempre
    if v_entrada is not null and v_entrada <> 'null'::jsonb then
      if jsonb_typeof(v_entrada) <> 'array' then
        raise exception 'Hay un producto del pedido con datos inválidos' using errcode = '22023', hint = 'landing_pedido';
      end if;
      v_hay_pedido := jsonb_array_length(v_entrada) > 0;
    end if;

    if v_hay_pedido then
      if coalesce((v_carrito ->> 'activo')::boolean, false) is not true
         or not public.cuenta_habilitada(v_landing.cuenta_id, 'pedidos') then
        raise exception 'El pedido no está disponible en esta página' using errcode = '22023', hint = 'landing_pedido';
      end if;
      if jsonb_array_length(v_entrada) > 30 then
        raise exception 'El pedido admite hasta 30 productos distintos' using errcode = '22023', hint = 'landing_pedido';
      end if;

      -- Entrega: la decide la configuración PUBLICADA de la landing, no el visitante
      --   'ninguna': se ignora lo que mande y el pedido queda "a coordinar" (NULL)
      --   'envio' / 'retiro': se fuerza ese tipo
      --   'elegir' (o ausente): elige el visitante, es obligatorio
      v_modo_entrega := coalesce(v_carrito ->> 'entrega', 'elegir');
      if v_modo_entrega not in ('elegir', 'envio', 'retiro', 'ninguna') then
        v_modo_entrega := 'elegir';
      end if;
      if v_modo_entrega = 'ninguna' then
        v_entrega := null;
        v_direccion := null;
      else
        if v_modo_entrega in ('envio', 'retiro') then
          v_entrega := v_modo_entrega;
        end if;
        if v_entrega is null or v_entrega not in ('envio', 'retiro') then
          raise exception 'Elegí si es envío o retiro' using errcode = '22023', hint = 'landing_pedido';
        end if;
        v_direccion := nullif(left(btrim(coalesce(p_datos ->> 'direccion', '')), 300), '');
        if v_entrega = 'envio' and v_direccion is null then
          raise exception 'Escribí la dirección de entrega' using errcode = '22023', hint = 'landing_pedido';
        end if;
        if v_entrega = 'retiro' then
          v_direccion := null;
        end if;
      end if;

      -- Cantidades enteras de 1 a 99
      for v_linea in select value from jsonb_array_elements(v_entrada) loop
        if jsonb_typeof(v_linea) is distinct from 'object'
           or jsonb_typeof(v_linea -> 'producto_id') is distinct from 'number'
           or jsonb_typeof(v_linea -> 'cantidad') is distinct from 'number' then
          raise exception 'Hay un producto del pedido con datos inválidos' using errcode = '22023', hint = 'landing_pedido';
        end if;
        v_producto_id := (v_linea ->> 'producto_id')::numeric;
        v_cantidad := (v_linea ->> 'cantidad')::numeric;
        if v_producto_id <> trunc(v_producto_id) or v_producto_id < 1 or v_producto_id > 9007199254740991 then
          raise exception 'Hay un producto del pedido con datos inválidos' using errcode = '22023', hint = 'landing_pedido';
        end if;
        if v_cantidad <> trunc(v_cantidad) or v_cantidad < 1 or v_cantidad > 99 then
          raise exception 'La cantidad de cada producto debe ser de 1 a 99' using errcode = '22023', hint = 'landing_pedido';
        end if;
      end loop;

      -- Un mismo producto repetido se suma
      select jsonb_agg(jsonb_build_object('producto_id', t.producto_id, 'cantidad', t.cantidad) order by t.producto_id)
        into v_agrupadas
      from (
        select (l.valor ->> 'producto_id')::bigint as producto_id, sum((l.valor ->> 'cantidad')::numeric) as cantidad
        from jsonb_array_elements(v_entrada) as l(valor)
        group by 1
      ) t;
      if exists (select 1 from jsonb_array_elements(v_agrupadas) as l(valor) where (l.valor ->> 'cantidad')::numeric > 99) then
        raise exception 'La cantidad de cada producto debe ser de 1 a 99' using errcode = '22023', hint = 'landing_pedido';
      end if;

      -- Productos activos y, si la landing lo restringe, de los permitidos
      v_permitidos := array(
        select (x.valor #>> '{}')::bigint
        from jsonb_array_elements(
          case when jsonb_typeof(v_carrito -> 'productoIds') = 'array' then v_carrito -> 'productoIds' else '[]'::jsonb end
        ) as x(valor)
        where jsonb_typeof(x.valor) = 'number'
      );
      if exists (
        select 1
        from jsonb_array_elements(v_agrupadas) as l(valor)
        left join public.productos p on p.id = (l.valor ->> 'producto_id')::bigint
          and p.cuenta_id = v_landing.cuenta_id
        where p.id is null
           or not p.activo
           or (cardinality(v_permitidos) > 0 and p.id <> all (v_permitidos))
      ) then
        raise exception 'Alguno de los productos ya no está disponible: actualizá la página y elegí de nuevo'
          using errcode = '22023', hint = 'landing_pedido';
      end if;

      -- Para un pedido hace falta cómo contactar al cliente
      if v_nombre_completo is null and v_nombre is null and v_email is null and v_telefono is null then
        raise exception 'Completá tus datos de contacto para hacer el pedido' using errcode = '22023', hint = 'landing_pedido';
      end if;
    end if;
  end if;

  -- Reintento del mismo pedido (corte de red, doble toque): ya está guardado, se
  -- devuelve tal cual y no se vuelve a crear cliente, actividad ni envío
  if v_hay_pedido and v_clave is not null then
    -- Dos envíos simultáneos con la misma clave (doble toque) se hacen en fila: el segundo espera al primero y
    -- encuentra su pedido, en vez de chocar con el índice único y crear cliente y notas que después se deshacen
    perform pg_advisory_xact_lock(hashtextextended('landing_pedido:' || v_landing.cuenta_id || ':' || v_clave, 0));
    select * into v_pedido from public.pedidos
    where clave_idempotencia = v_clave and cuenta_id = v_landing.cuenta_id;
    if found then
      return jsonb_build_object(
        'ok', true,
        'pedido_id', v_pedido.id,
        'total', v_pedido.total,
        'lineas', (
          select jsonb_agg(
            jsonb_build_object(
              'nombre', l.valor ->> 'nombre',
              'cantidad', (l.valor ->> 'cantidad')::numeric,
              'precio', (l.valor ->> 'precio_unitario')::numeric,
              'subtotal', (l.valor ->> 'subtotal')::numeric
            ) order by l.posicion
          )
          from jsonb_array_elements(v_pedido.productos) with ordinality as l(valor, posicion)
        )
      );
    end if;
  end if;

  -- "Juan Pablo Pérez": el apellido es la última palabra
  if v_nombre is null and v_nombre_completo is not null then
    v_palabras := regexp_split_to_array(btrim(regexp_replace(v_nombre_completo, '\s+', ' ', 'g')), ' ');
    if array_length(v_palabras, 1) > 1 then
      v_nombre := array_to_string(v_palabras[1:array_length(v_palabras, 1) - 1], ' ');
      v_apellido := coalesce(v_apellido, v_palabras[array_length(v_palabras, 1)]);
    else
      v_nombre := v_palabras[1];
    end if;
  end if;

  v_digitos := nullif(regexp_replace(coalesce(v_telefono, ''), '\D', '', 'g'), '');
  if length(v_digitos) < 8 then
    v_digitos := null;
  end if;

  -- El mismo cliente si coincide el email o el teléfono (últimos 10 dígitos)
  select c.id into v_cliente_id
  from (select * from public.clientes where cuenta_id = v_landing.cuenta_id) c
  where (v_email is not null and lower(c.email) = v_email)
     or (
       v_digitos is not null
       and length(regexp_replace(coalesce(c.telefono, ''), '\D', '', 'g')) >= 8
       and right(regexp_replace(c.telefono, '\D', '', 'g'), least(10, length(v_digitos)))
           = right(v_digitos, least(10, length(regexp_replace(c.telefono, '\D', '', 'g'))))
     )
  order by coalesce(v_email is not null and lower(c.email) = v_email, false) desc, c.creado_en
  limit 1;

  -- El administrador elegido en la landing, si sigue activo; si no, el primero
  select u.id into v_admin
  from public.usuarios u
  where u.rol = 'administrador' and u.activo and not u.sistema and u.cuenta_id = v_landing.cuenta_id
  order by coalesce(u.id::text = (v_seguimiento ->> 'adminId'), false) desc, u.creado_en
  limit 1;

  -- Lo que se escribe desde acá queda en la auditoría con este origen
  perform set_config('crm.origen', 'Landing «' || v_landing.nombre || '»', true);

  if v_cliente_id is null then
    insert into public.clientes (tipo, nombre, apellido, razon_social, email, telefono, direccion, asignado_a, landing_id, etiquetas)
    values (
      case when coalesce(v_nombre, '') = '' and v_empresa is not null then 'empresa' else 'persona' end,
      case when coalesce(v_nombre, '') = '' and v_empresa is not null then null
           else coalesce(nullif(v_nombre, ''), v_email, v_telefono, 'Sin nombre') end,
      nullif(v_apellido, ''),
      case when coalesce(v_nombre, '') = '' then v_empresa end,
      v_email,
      nullif(v_telefono, ''),
      v_direccion,
      v_admin,
      v_landing.id,
      v_etiquetas
    )
    returning id into v_cliente_id;
    v_cliente_nuevo := true;
    v_responsable := v_admin;
  else
    -- Si ya tiene responsable activo, el seguimiento es suyo
    select coalesce(u.id, v_admin) into v_responsable
    from public.clientes c
    left join public.usuarios u on u.id = c.asignado_a and u.activo
    where c.id = v_cliente_id;

    -- Suma las de la landing a las que ya tenía
    update public.clientes
    set etiquetas = etiquetas || v_etiquetas
    where id = v_cliente_id and not etiquetas @> v_etiquetas;
  end if;

  if v_consentimiento is not null then
    v_lineas := v_lineas || ('Aceptó: ' || v_consentimiento);
  end if;
  if coalesce(v_utm ->> 'utm_source', v_utm ->> 'utm_campaign') is not null then
    v_lineas := v_lineas || ('Campaña: ' || concat_ws(' / ', v_utm ->> 'utm_source', v_utm ->> 'utm_campaign'));
  end if;

  -- Si ya existía (mismo email o teléfono), el cliente conserva sus datos: los de este envío
  -- (nombre, email, teléfono) no se pisan, pero quedan en la nota para no perder a quien escribió.
  if not v_cliente_nuevo then
    v_datos_envio := concat_ws(' · ',
      nullif(concat_ws(' ', v_nombre, v_apellido), ''),
      v_email,
      nullif(v_telefono, '')
    );
    v_lineas :=
      array['Este envío coincidió con un cliente ya cargado (mismo email o teléfono) y se sumó a su ficha.']
      || case when v_datos_envio <> '' then array['Datos que dejó en el envío: ' || v_datos_envio] else '{}'::text[] end
      || v_lineas;
  end if;

  insert into public.actividades (tipo, cliente_id, titulo, descripcion, asignados)
  values (
    'nota',
    v_cliente_id,
    case when v_es_whatsapp then 'WhatsApp desde la landing «' else 'Formulario de la landing «' end
      || v_landing.nombre || '»',
    nullif(array_to_string(v_lineas, E'\n'), ''),
    array[v_responsable]
  );

  v_tarea := btrim(coalesce(v_seguimiento ->> 'taskTitle', ''));
  if v_tarea <> '' then
    v_dias := least(365, greatest(0, coalesce((v_seguimiento ->> 'taskDueInDays')::int, 1)));
    insert into public.actividades (tipo, cliente_id, titulo, fecha, asignados)
    values ('tarea', v_cliente_id, left(v_tarea, 200), now() + make_interval(days => v_dias), array[v_responsable]);
  end if;

  -- El pedido: los precios los toma la base (pedidos_preparar completa nombre,
  -- precio y subtotal a partir de producto y cantidad)
  if v_hay_pedido then
    insert into public.pedidos (cliente_id, origen, tipo_entrega, direccion, productos, clave_idempotencia)
    values (v_cliente_id, 'landing', v_entrega, v_direccion, v_agrupadas, v_clave)
    returning * into v_pedido;

    v_resumen := (
      select string_agg(
        (l.valor ->> 'cantidad') || ' × ' || (l.valor ->> 'nombre') || ' ($ ' || (l.valor ->> 'subtotal') || ')',
        E'\n' order by l.posicion
      )
      from jsonb_array_elements(v_pedido.productos) with ordinality as l(valor, posicion)
    );
    insert into public.actividades (tipo, cliente_id, titulo, descripcion, asignados)
    values (
      'nota',
      v_cliente_id,
      'Pedido #' || v_pedido.id || ' de la landing «' || v_landing.nombre || '»',
      concat_ws(
        E'\n',
        v_resumen,
        'Total: $ ' || v_pedido.total,
        case v_entrega
          when 'envio' then 'Envío a: ' || v_direccion
          when 'retiro' then 'Retira en el local'
          else 'Entrega a coordinar'
        end
      ),
      array[v_responsable]
    );
  end if;

  insert into public.landing_envios (
    landing_id, landing_slug, cliente_id, tipo, cliente_nuevo,
    consentimiento_en, consentimiento_texto, utm_source, utm_campaign, ip_hash
  )
  values (
    v_landing.id, v_slug, v_cliente_id,
    case when v_es_whatsapp then 'whatsapp' else 'formulario' end,
    v_cliente_nuevo,
    case when v_consentimiento is not null then now() end,
    v_consentimiento,
    left(nullif(btrim(v_utm ->> 'utm_source'), ''), 100),
    left(nullif(btrim(v_utm ->> 'utm_campaign'), ''), 100),
    v_ip_hash
  );

  if v_hay_pedido then
    return jsonb_build_object(
      'ok', true,
      'pedido_id', v_pedido.id,
      'total', v_pedido.total,
      'lineas', (
        select jsonb_agg(
          jsonb_build_object(
            'nombre', l.valor ->> 'nombre',
            'cantidad', (l.valor ->> 'cantidad')::numeric,
            'precio', (l.valor ->> 'precio_unitario')::numeric,
            'subtotal', (l.valor ->> 'subtotal')::numeric
          ) order by l.posicion
        )
        from jsonb_array_elements(v_pedido.productos) with ordinality as l(valor, posicion)
      )
    );
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function privado.landing_recibir_base(jsonb) from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 7. Último administrador activo: sin carreras
-- ----------------------------------------------------------------------------
-- Cuerpo de 20261114100000_cuentas.sql con un lock por cuenta antes de contar los administradores. Si dos
-- administradores se desactivan a la vez, el segundo espera al primero y ve que ya no queda otro. Lock
-- consultivo y no `for update` en cuentas: authenticated (que edita su propio nombre) no tiene UPDATE en
-- cuentas.
create or replace function public.usuarios_proteger()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  quedaria_sin_admin boolean;
begin
  if old.sistema then
    raise exception '«% %» es un usuario del sistema: no se modifica ni se borra', old.nombre, old.apellido
      using errcode = '42501';
  end if;

  if old.rol = 'administrador' and old.activo then
    perform pg_advisory_xact_lock(hashtextextended('usuarios_administradores:' || old.cuenta_id, 0));
  end if;

  quedaria_sin_admin := old.rol = 'administrador' and old.activo
    and not exists (
      select 1 from public.usuarios u
      where u.id <> old.id and u.cuenta_id = old.cuenta_id and u.rol = 'administrador' and u.activo
    );

  if tg_op = 'DELETE' then
    if quedaria_sin_admin then
      raise exception 'Debe quedar al menos un administrador activo' using errcode = 'P0001';
    end if;
    return old;
  end if;

  new.actualizado_en := now();
  if quedaria_sin_admin and (new.rol <> 'administrador' or not new.activo) then
    raise exception 'Debe quedar al menos un administrador activo' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

-- ----------------------------------------------------------------------------
-- 8. Higiene de permisos
-- ----------------------------------------------------------------------------
-- Secuencias creadas antes de que 20261111120200 recortara los privilegios por defecto. Los id son
-- `generated always as identity`: nadie necesita USAGE para insertar.
revoke all on sequence public.clientes_id_seq, public.oportunidades_id_seq, public.actividades_id_seq,
  public.auditoria_id_seq from anon;
-- landing_publica conserva sus grants explícitos a anon y authenticated (20261114100000)
revoke execute on function public.landing_publica(text) from public;
