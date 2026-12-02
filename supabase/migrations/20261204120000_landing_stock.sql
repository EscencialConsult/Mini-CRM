-- ============================================================================
-- La landing no vende lo que no hay
-- ============================================================================
-- Solo cuenta para las cuentas que TIENEN el módulo «stock» (vigente) y para los productos que controlan
-- stock. Si la cuenta no tiene el módulo, el stock cargado no se mira (nadie lo podría mantener al día) y
-- todo funciona como antes. Los pedidos manuales y los de WhatsApp no cambian.
--
-- NO HAY RESERVA: el stock se mira al listar y al confirmar el pedido, pero no se aparta. Dos pedidos
-- simultáneos pueden pedir la última unidad y los dos entran; las ventas de caja que no pasan por el CRM
-- tampoco se ven hasta el próximo recuento. El stock puede quedar en negativo, igual que con las ventas por
-- oportunidades.

-- ----------------------------------------------------------------------------
-- 1) El catálogo del carrito no lista lo que está sin stock
-- ----------------------------------------------------------------------------
-- Igual que antes, más: si el producto controla stock y el stock es 0 o menos, no se muestra.
create or replace function public.landing_productos(p_slug text)
returns jsonb
language sql stable security definer
set search_path = ''
as $$
  with landing as (
    select l.publicada -> 'carrito' as carrito, l.cuenta_id,
           public.cuenta_habilitada(l.cuenta_id, 'stock') as con_stock
    from public.landings l
    where l.slug = lower(btrim(p_slug)) and l.estado = 'publicada'
      and public.cuenta_habilitada(l.cuenta_id, 'landings')
  ),
  permitidos as (
    select array(
      select (x.valor #>> '{}')::bigint
      from landing,
        jsonb_array_elements(
          case when jsonb_typeof(landing.carrito -> 'productoIds') = 'array'
            then landing.carrito -> 'productoIds' else '[]'::jsonb end
        ) as x(valor)
      where jsonb_typeof(x.valor) = 'number'
    ) as ids
  )
  select coalesce(
    (
      select jsonb_agg(
        jsonb_build_object('id', p.id, 'nombre', p.nombre, 'descripcion', p.descripcion, 'precio', p.precio)
        order by p.nombre
      )
      from landing, permitidos, public.productos p
      where coalesce((landing.carrito ->> 'activo')::boolean, false) is true
        and public.cuenta_habilitada(landing.cuenta_id, 'pedidos')
        and p.cuenta_id = landing.cuenta_id
        and p.activo
        and (cardinality(permitidos.ids) = 0 or p.id = any (permitidos.ids))
        -- Sin stock no se lista (los que no controlan stock siguen igual)
        and (
          not landing.con_stock
          or not p.controla_stock
          or coalesce((
            select sum(m.cantidad) from public.stock_movimientos m
            where m.cuenta_id = p.cuenta_id and m.producto_id = p.id
          ), 0) > 0
        )
    ),
    '[]'::jsonb
  )
$$;

-- ----------------------------------------------------------------------------
-- 2) El pedido se rechaza si pide más de lo que hay
-- ----------------------------------------------------------------------------
-- landing_pedido (y landing_recibir con carrito) no se redefinen: el control vive en un trigger de pedidos que
-- solo mira los de origen «landing», después de que la base armó las líneas (trg_10). Si alguna línea pide un
-- producto que controla stock y la cantidad supera el stock disponible, falla TODO el pedido (se deshace también
-- el cliente y la nota que se estaban creando).
--   · errcode P0001, hint «landing_pedido» y detail «sin_stock» (los wrappers públicos lo convierten en una
--     respuesta, ver 3)
--   · message: «sin_stock: Leche Entera 1 L | Manteca 200 g» (nombres separados por « | », cada uno de hasta 60
--     caracteres, hasta 30 productos: es el máximo del carrito). Un «|» dentro de un nombre sale como «/» para que
--     la landing no lo parta en dos
create function public.pedidos_verificar_stock_landing()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_faltan text;
begin
  if jsonb_typeof(new.productos) is distinct from 'array' or not public.cuenta_habilitada(new.cuenta_id, 'stock') then
    return new;
  end if;

  select string_agg(left(replace(p.nombre, '|', '/'), 60), ' | ' order by p.nombre, p.id) into v_faltan
  from (
    select (l.valor ->> 'producto_id')::bigint as producto_id, sum((l.valor ->> 'cantidad')::numeric) as cantidad
    from jsonb_array_elements(new.productos) as l(valor)
    where jsonb_typeof(l.valor -> 'producto_id') = 'number' and jsonb_typeof(l.valor -> 'cantidad') = 'number'
    group by 1
  ) t
  join public.productos p on p.id = t.producto_id and p.cuenta_id = new.cuenta_id
  where p.controla_stock
    and t.cantidad > coalesce((
      select sum(m.cantidad) from public.stock_movimientos m
      where m.cuenta_id = p.cuenta_id and m.producto_id = p.id
    ), 0);

  if v_faltan is not null then
    raise exception 'sin_stock: %', v_faltan
      using errcode = 'P0001', hint = 'landing_pedido', detail = 'sin_stock';
  end if;
  return new;
end;
$$;
revoke all on function public.pedidos_verificar_stock_landing() from public, anon, authenticated;

-- Después de trg_00 (cuenta), trg_01 (productos de la cuenta) y trg_10 (líneas armadas)
create trigger trg_11_pedidos_stock_landing
  before insert on public.pedidos
  for each row
  when (new.origen = 'landing')
  execute function public.pedidos_verificar_stock_landing();

-- ----------------------------------------------------------------------------
-- 3) Un rechazo por stock no deshace los topes de abuso
-- ----------------------------------------------------------------------------
-- Si el error sin_stock saliera de la RPC, se desharía TODA la transacción: también los contadores de
-- privado.limitar del wrapper y la fila de landing_envios que cuenta el tope por conexión. Un anónimo podría
-- probar cantidades (búsqueda binaria) y averiguar el stock exacto sin gastar cupo. Por eso los wrappers
-- llaman a la función de fondo dentro de un subbloque: el rechazo deshace pedido, cliente y nota, pero los
-- topes que ya corrieron quedan contados, y además cada rechazo suma a un tope propio por conexión y landing
-- (5 cada 10 minutos; pasado el tope, esa conexión no puede mandar nada a esa landing hasta que venza).
-- Respuesta del rechazo (en vez de excepción):
--   {"ok": false, "error": "sin_stock", "message": "sin_stock: A | B"} (el mismo texto de antes)
-- Cualquier otro error (rate_limited incluido) sigue saliendo como excepción, igual que antes. Lo que sale bien no cambia.
create or replace function public.landing_recibir(p_datos jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_slug text := lower(btrim(coalesce(p_datos ->> 'slug', '')));
  v_landing_id bigint;
  v_cuenta bigint;
  v_clave_stock text;
begin
  if jsonb_typeof(p_datos) is distinct from 'object'
     or v_slug = ''
     or coalesce(p_datos ->> 'website', '') <> '' then
    return privado.landing_recibir_base(p_datos);
  end if;

  select l.id, l.cuenta_id into v_landing_id, v_cuenta
  from public.landings l
  where l.slug = v_slug and l.estado = 'publicada';
  if not found then
    return privado.landing_recibir_base(p_datos);
  end if;

  if p_datos ->> 'event' = 'visit' then
    if not privado.limitar('visita:' || v_landing_id || ':' || privado.ip_hash(), interval '1 day', 30) then
      return jsonb_build_object('ok', true);
    end if;
    return privado.landing_recibir_base(p_datos);
  end if;

  v_clave_stock := 'sin_stock:' || v_landing_id || ':' || privado.ip_hash();
  if exists (select 1 from privado.limites t where t.clave = v_clave_stock and t.vence > now() and t.n >= 5)
     or not privado.limitar('envio:landing:' || v_landing_id, interval '1 hour', 300)
     or not privado.limitar('envio:cuenta:' || v_cuenta, interval '1 day', 2000) then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;

  begin
    return privado.landing_recibir_base(p_datos);
  exception when sqlstate 'P0001' then
    if sqlerrm not like 'sin\_stock: %' then
      raise;
    end if;
    perform privado.limitar(v_clave_stock, interval '10 minutes', 5);
    return jsonb_build_object('ok', false, 'error', 'sin_stock', 'message', sqlerrm);
  end;
end;
$$;

create or replace function public.landing_pedido(p_datos jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_slug text := lower(btrim(coalesce(p_datos ->> 'slug', '')));
  v_landing_id bigint;
  v_cuenta bigint;
  v_clave_stock text;
begin
  if jsonb_typeof(p_datos) is distinct from 'object'
     or v_slug = ''
     or coalesce(p_datos ->> 'website', '') <> '' then
    return privado.landing_pedido_base(p_datos);
  end if;

  select l.id, l.cuenta_id into v_landing_id, v_cuenta
  from public.landings l
  where l.slug = v_slug and l.estado = 'publicada';
  if not found then
    return privado.landing_pedido_base(p_datos);
  end if;

  v_clave_stock := 'sin_stock:' || v_landing_id || ':' || privado.ip_hash();
  if exists (select 1 from privado.limites t where t.clave = v_clave_stock and t.vence > now() and t.n >= 5)
     or not privado.limitar('envio:landing:' || v_landing_id, interval '1 hour', 300)
     or not privado.limitar('envio:cuenta:' || v_cuenta, interval '1 day', 2000) then
    raise exception 'Recibimos muchos pedidos en este momento: volvé a intentarlo en unos minutos'
      using errcode = 'P0001', hint = 'landing_pedido', detail = 'rate_limited';
  end if;

  begin
    return privado.landing_pedido_base(p_datos);
  exception when sqlstate 'P0001' then
    if sqlerrm not like 'sin\_stock: %' then
      raise;
    end if;
    perform privado.limitar(v_clave_stock, interval '10 minutes', 5);
    return jsonb_build_object('ok', false, 'error', 'sin_stock', 'message', sqlerrm);
  end;
end;
$$;
-- create or replace conserva los permisos (anon y authenticated ejecutan; public no)
