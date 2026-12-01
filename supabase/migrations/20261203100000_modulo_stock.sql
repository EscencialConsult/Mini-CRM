-- ============================================================================
-- Módulo «Stock» (stock): control de existencias de los productos (pantalla /stock)
-- ============================================================================
--   · Es un módulo por cuenta: la plataforma lo activa (cuentas.modulos). NO está en el valor por defecto de las
--     cuentas nuevas. Acá solo se activa en la cuenta principal, para que el dueño lo pruebe.
--   · Requiere Productos (CHECK en la cuenta). Los administradores lo tienen si la cuenta lo tiene
--     (tiene_modulo ya los trata así) y el administrador se lo puede ceder a un vendedor.
--   · Cada producto puede controlar stock o no. El stock es la SUMA de sus movimientos (stock_movimientos,
--     cantidad con signo). Nada se escribe a mano en la tabla: solo las funciones stock_configurar y
--     stock_registrar, y el trigger que descuenta lo vendido.
--   · Una venta (oportunidad ganada, incluidos los pedidos entregados) descuenta; reabrirla, editarla o
--     borrarla lo corrige. El stock puede quedar negativo: nunca se bloquea una venta.

-- ============================================================================
-- 1) Módulo
-- ============================================================================
alter table public.cuentas drop constraint cuentas_modulos_validos;
alter table public.cuentas add constraint cuentas_modulos_validos check (
  modulos <@ array[
    'panel', 'clientes', 'importacion', 'oportunidades', 'pedidos', 'actividades',
    'productos', 'ventas', 'landings', 'etiquetas', 'auditoria',
    'asistente', 'asistente_altas', 'difusiones', 'stock'
  ]::text[]
);

alter table public.usuarios drop constraint usuarios_modulos_validos;
alter table public.usuarios add constraint usuarios_modulos_validos check (
  modulos <@ array[
    'panel', 'clientes', 'importacion', 'oportunidades', 'pedidos', 'actividades',
    'productos', 'ventas', 'landings', 'etiquetas', 'auditoria',
    'asistente', 'asistente_altas', 'difusiones', 'stock'
  ]::text[]
);

-- Stock no sirve sin Productos (también en la base, no solo en las Edge Functions)
alter table public.cuentas add constraint cuentas_stock_requiere_productos check (
  not (modulos @> array['stock']::text[]) or modulos @> array['productos']::text[]
);

-- El valor por defecto de las cuentas NO cambia. La cuenta principal lo recibe para que el dueño lo pruebe.
-- Los administradores no necesitan nada más: tiene_modulo() se lo da por ser administradores.
update public.cuentas
set modulos = modulos || array['stock']::text[]
where id = public.cuenta_principal()
  and modulos @> array['productos']::text[]
  and not (modulos @> array['stock']::text[]);

-- ============================================================================
-- 2) Productos: si controlan stock y desde qué cantidad avisa
-- ============================================================================
alter table public.productos
  add column controla_stock boolean not null default false,
  add column stock_minimo numeric(12, 2) not null default 0
    -- NaN pasa por «>= 0» (es mayor que todo número): se rechaza aparte
    check (stock_minimo >= 0 and stock_minimo <> 'NaN'::numeric);

-- ============================================================================
-- 3) Movimientos
-- ============================================================================
create table public.stock_movimientos (
  id bigint generated always as identity primary key,
  cuenta_id bigint not null references public.cuentas (id) on delete restrict,
  producto_id bigint not null references public.productos (id) on delete restrict,
  -- Con signo: entradas y devoluciones suman, salidas y ventas restan
  cantidad numeric(12, 2) not null check (cantidad <> 0 and cantidad <> 'NaN'::numeric),
  tipo text not null
    check (tipo in ('inicial', 'entrada', 'salida', 'ajuste', 'venta', 'devolucion_venta')),
  motivo text check (motivo is null or length(motivo) <= 200),
  -- La oportunidad que originó una venta o devolución. Sin FK a propósito: al borrar la oportunidad el
  -- historial conserva su número.
  oportunidad_id bigint,
  usuario_id uuid default auth.uid() references public.usuarios (id) on delete set null,
  creado_en timestamptz not null default now()
);
-- Cubriente: el stock de cada producto (suma de cantidad, último movimiento) se calcula solo con este índice, y
-- el historial de un producto sale ya ordenado por fecha.
create index stock_movimientos_producto_idx
  on public.stock_movimientos (cuenta_id, producto_id, creado_en desc) include (cantidad);
-- Para las claves foráneas y los chequeos que buscan por producto o por usuario sin la cuenta (borrar un
-- producto o un usuario no recorre toda la tabla)
create index stock_movimientos_producto_solo_idx on public.stock_movimientos (producto_id);
create index stock_movimientos_usuario_idx on public.stock_movimientos (usuario_id) where usuario_id is not null;
create index stock_movimientos_oportunidad_idx on public.stock_movimientos (oportunidad_id) where oportunidad_id is not null;

create trigger trg_00_cuenta_sellar before insert or update on public.stock_movimientos
  for each row execute function public.cuenta_sellar('producto_id:productos');

alter table public.stock_movimientos enable row level security;
create policy aislar_cuenta on public.stock_movimientos as restrictive
  for all to authenticated
  using (cuenta_id = (select public.mi_cuenta())) with check (cuenta_id = (select public.mi_cuenta()));
-- Solo lectura desde la API: se escribe por las funciones de abajo y por el trigger de ventas
create policy stock_movimientos_select on public.stock_movimientos
  for select to authenticated
  using ((select public.tiene_modulo('stock')) and (select public.tiene_modulo('productos')));

revoke all on table public.stock_movimientos from public, anon, authenticated;
grant select on public.stock_movimientos to authenticated;
grant select, insert, update, delete on public.stock_movimientos to service_role;

-- Un producto con movimientos de stock no se borra (es el historial de sus existencias): mensaje claro en
-- lugar del error de la clave foránea. Se deja de controlar y se desactiva. Corre antes de productos_proteger.
-- Nota: controla_stock y stock_minimo NO se pueden escribir por la API de productos, aunque la persona tenga
-- el módulo «productos»: los permisos de columna de authenticated (insert/update de nombre, descripcion, precio,
-- activo) no los incluyen. Solo cambian con stock_configurar.
create function public.productos_proteger_stock()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.stock_movimientos m where m.producto_id = old.id and m.cuenta_id = old.cuenta_id) then
    raise exception 'El producto tiene movimientos de stock: dejá de controlar su stock y desactivalo en vez de borrarlo'
      using errcode = '23503';
  end if;
  return old;
end;
$$;
revoke all on function public.productos_proteger_stock() from public, anon, authenticated;

create trigger trg_05_productos_proteger_stock
  before delete on public.productos
  for each row execute function public.productos_proteger_stock();

-- ============================================================================
-- 4) Vistas
-- ============================================================================
-- Una fila por producto de la cuenta (la RLS de productos y de movimientos es la del usuario).
-- estado: sin_control · sin_stock (<= 0) · bajo (<= mínimo) · ok
create view public.stock_resumen with (security_invoker = on) as
select
  p.id,
  p.nombre,
  p.precio,
  p.activo,
  p.controla_stock,
  p.stock_minimo,
  coalesce(s.stock_actual, 0)::numeric(14, 2) as stock_actual,
  round(p.precio * coalesce(s.stock_actual, 0), 2) as valor,
  case
    when not p.controla_stock then 'sin_control'
    when coalesce(s.stock_actual, 0) <= 0 then 'sin_stock'
    when coalesce(s.stock_actual, 0) <= p.stock_minimo then 'bajo'
    else 'ok'
  end as estado,
  s.ultimo_movimiento,
  public.normalizar_busqueda(concat_ws(' ', p.nombre, p.descripcion)) as busqueda,
  p.creado_en,
  p.actualizado_en
from public.productos p
left join lateral (
  select sum(m.cantidad) as stock_actual, max(m.creado_en) as ultimo_movimiento
  from public.stock_movimientos m
  where m.producto_id = p.id
) s on true;

create view public.stock_movimientos_resumen with (security_invoker = on) as
select
  m.id,
  m.producto_id,
  p.nombre as producto_nombre,
  m.tipo,
  m.cantidad,
  m.motivo,
  m.oportunidad_id,
  nullif(btrim(concat_ws(' ', u.nombre, u.apellido)), '') as usuario_nombre,
  m.creado_en
from public.stock_movimientos m
join public.productos p on p.id = m.producto_id
left join public.usuarios u on u.id = m.usuario_id;

grant select on public.stock_resumen, public.stock_movimientos_resumen to authenticated;

-- ============================================================================
-- 5) Funciones para la pantalla
-- ============================================================================
-- Son SECURITY DEFINER porque la tabla de movimientos no admite escritura directa; cada una exige el módulo
-- «stock» y trabaja solo con productos de la cuenta de quien llama. Se ejecutan con permiso de authenticated.

-- Exige los módulos Stock Y Productos. Distingue el motivo: una cuenta suspendida o con la prueba vencida sí tiene
-- los módulos, pero no acceso en este momento.
create function privado.stock_exigir_acceso()
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  if coalesce((select public.tiene_modulo('stock')), false) and coalesce((select public.tiene_modulo('productos')), false) then
    return;
  end if;
  if exists (
    select 1
    from public.usuarios u
    join public.cuentas c on c.id = u.cuenta_id
    where u.id = (select auth.uid()) and u.activo and not privado.cuenta_vigente(c.activa, c.prueba_hasta)
  ) then
    raise exception 'La cuenta no tiene acceso en este momento' using errcode = '42501';
  end if;
  raise exception 'Hacen falta los módulos Stock y Productos' using errcode = '42501';
end;
$$;
revoke all on function privado.stock_exigir_acceso() from public, anon, authenticated;

-- Activa o desactiva el control de un producto y fija el mínimo. Al activarlo (o si ya lo tenía) con p_inicial,
-- el stock queda exactamente en p_inicial: se registra un movimiento «inicial» por la diferencia (si hay
-- historial de antes, no se suma encima). p_minimo null = no cambiar.
-- NaN e infinito pasan las comparaciones y los CHECK de numeric (NaN es «mayor que todo» y round(NaN) = NaN):
-- se rechazan de forma explícita. Null no es inválido (cada función decide si lo admite).
create function privado.numero_invalido(p numeric)
returns boolean
language sql immutable
set search_path = ''
as $$
  select p = 'NaN'::numeric or p in ('Infinity'::numeric, '-Infinity'::numeric)
$$;
revoke all on function privado.numero_invalido(numeric) from public, anon, authenticated;

-- Lo que hacen stock_configurar y stock_cargar por cada producto (sin comprobar el acceso: lo comprueban ellas).
-- p_solo_nuevo (lo usa la carga masiva): si el producto ya tenía stock cargado (controla stock o tiene movimientos)
-- y el inicial pedido es distinto del que hay, no se pisa: se informa que hay que corregirlo con un ajuste.
create function privado.stock_aplicar_config(
  p_producto bigint, p_controla boolean, p_minimo numeric, p_inicial numeric, p_solo_nuevo boolean default false
)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_prod public.productos;
  v_actual numeric;
begin
  if p_controla is null then
    raise exception 'Indicá si el producto controla stock' using errcode = '22023';
  end if;
  if p_minimo is not null and (privado.numero_invalido(p_minimo) or p_minimo < 0 or p_minimo <> round(p_minimo, 2)) then
    raise exception 'El stock mínimo debe ser 0 o más, con hasta 2 decimales' using errcode = '22023';
  end if;
  if p_inicial is not null and (privado.numero_invalido(p_inicial) or p_inicial < 0 or p_inicial <> round(p_inicial, 2)) then
    raise exception 'El stock inicial debe ser 0 o más, con hasta 2 decimales' using errcode = '22023';
  end if;

  select * into v_prod
  from public.productos
  where id = p_producto and cuenta_id = (select public.mi_cuenta())
  for update;
  if not found then
    raise exception 'El producto no existe' using errcode = 'P0002';
  end if;

  select coalesce(sum(m.cantidad), 0) into v_actual
  from public.stock_movimientos m where m.producto_id = v_prod.id;

  if p_solo_nuevo and p_controla and p_inicial is not null and p_inicial <> v_actual
     and (v_prod.controla_stock or exists (select 1 from public.stock_movimientos m where m.producto_id = v_prod.id)) then
    raise exception 'El producto ya tiene stock cargado (% unidades): corregilo con un ajuste', v_actual using errcode = '22023';
  end if;

  update public.productos
  set controla_stock = p_controla,
      stock_minimo = coalesce(p_minimo, v_prod.stock_minimo)
  where id = v_prod.id;

  if p_controla and p_inicial is not null then
    if p_inicial <> v_actual then
      insert into public.stock_movimientos (cuenta_id, producto_id, cantidad, tipo, motivo, usuario_id)
      values (v_prod.cuenta_id, v_prod.id, p_inicial - v_actual, 'inicial', 'Stock inicial', (select auth.uid()));
    end if;
  end if;
end;
$$;
revoke all on function privado.stock_aplicar_config(bigint, boolean, numeric, numeric, boolean) from public, anon, authenticated;

create function public.stock_configurar(
  p_producto bigint, p_controla boolean, p_minimo numeric, p_inicial numeric default null
)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  perform privado.stock_exigir_acceso();
  perform privado.stock_aplicar_config(p_producto, p_controla, p_minimo, p_inicial);
end;
$$;
revoke all on function public.stock_configurar(bigint, boolean, numeric, numeric) from public, anon;
grant execute on function public.stock_configurar(bigint, boolean, numeric, numeric) to authenticated;

-- Carga masiva: activa el control y fija mínimo y stock inicial de muchos productos de una vez (un catálogo
-- entero). p_items = [{"producto_id": n, "inicial": n|null, "minimo": n|null}], hasta 500 por llamada.
-- Cada ítem hace lo mismo que stock_configurar(producto, true, minimo, inicial). Todo en UNA transacción, con los
-- productos bloqueados en orden de id (dos cargas a la vez no se traban). Un ítem inválido (producto ajeno,
-- cantidad negativa o con más de 2 decimales, repetido, o que ya tenía stock cargado distinto del inicial pedido
-- (no se pisa: se corrige con un ajuste)…) NO aborta el lote: se informa y se sigue. Volver a mandar el mismo
-- lote es inofensivo: lo que ya quedó con ese inicial no cambia.
-- Devuelve {"procesados": n, "errores": [{"producto_id": n|null, "motivo": "..."}]}.
create function public.stock_cargar(p_items jsonb)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_item record;
  v_minimo numeric;
  v_inicial numeric;
  v_procesados integer := 0;
  v_errores jsonb := '[]'::jsonb;
  v_vistos bigint[] := '{}';
begin
  perform privado.stock_exigir_acceso();
  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception 'Mandá una lista de productos' using errcode = '22023';
  end if;
  if jsonb_array_length(p_items) > 500 then
    raise exception 'Se pueden cargar hasta 500 productos por vez' using errcode = '22023';
  end if;

  for v_item in
    select x.valor,
           x.pos,
           case
             when jsonb_typeof(x.valor) = 'object'
                  and jsonb_typeof(x.valor -> 'producto_id') = 'number'
                  and (x.valor ->> 'producto_id') ~ '^[0-9]{1,18}$'
               then (x.valor ->> 'producto_id')::bigint
           end as producto_id
    from jsonb_array_elements(p_items) with ordinality as x(valor, pos)
    order by 3 nulls first, 2
  loop
    if v_item.producto_id is null then
      v_errores := v_errores || jsonb_build_object('producto_id', null, 'motivo', 'Falta un producto_id válido');
      continue;
    end if;
    if v_item.producto_id = any (v_vistos) then
      v_errores := v_errores || jsonb_build_object('producto_id', v_item.producto_id, 'motivo', 'El producto está repetido en la carga');
      continue;
    end if;
    v_vistos := v_vistos || v_item.producto_id;

    begin
      if jsonb_typeof(v_item.valor -> 'minimo') not in ('number', 'null') or jsonb_typeof(v_item.valor -> 'inicial') not in ('number', 'null') then
        raise exception 'El mínimo y el inicial tienen que ser números' using errcode = '22023';
      end if;
      v_minimo := case when jsonb_typeof(v_item.valor -> 'minimo') = 'number' then (v_item.valor ->> 'minimo')::numeric end;
      v_inicial := case when jsonb_typeof(v_item.valor -> 'inicial') = 'number' then (v_item.valor ->> 'inicial')::numeric end;
      perform privado.stock_aplicar_config(v_item.producto_id, true, v_minimo, v_inicial, true);
      v_procesados := v_procesados + 1;
    exception when others then
      v_errores := v_errores || jsonb_build_object('producto_id', v_item.producto_id, 'motivo', sqlerrm);
    end;
  end loop;

  return jsonb_build_object('procesados', v_procesados, 'errores', v_errores);
end;
$$;
revoke all on function public.stock_cargar(jsonb) from public, anon;
grant execute on function public.stock_cargar(jsonb) to authenticated;

-- Los números de arriba de la pantalla, calculados en la base (el listado se corta en 1000 filas). SECURITY
-- INVOKER: es la RLS de quien llama. sin_stock y bajos cuentan solo productos activos; valor suma max(0, precio ×
-- stock) de los que controlan; total = todos los productos de la cuenta.
create function public.stock_resumen_general()
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_resultado jsonb;
begin
  if not coalesce((select public.tiene_modulo('stock')), false) or not coalesce((select public.tiene_modulo('productos')), false) then
    raise exception 'Hacen falta los módulos Stock y Productos (o la cuenta no tiene acceso en este momento)' using errcode = '42501';
  end if;
  select jsonb_build_object(
    'controlados', count(*) filter (where r.controla_stock),
    'sin_stock', count(*) filter (where r.activo and r.estado = 'sin_stock'),
    'bajos', count(*) filter (where r.activo and r.estado = 'bajo'),
    'sin_control', count(*) filter (where not r.controla_stock),
    'valor', coalesce(sum(greatest(0, r.valor)) filter (where r.controla_stock), 0),
    'total', count(*)
  ) into v_resultado
  from public.stock_resumen r;
  return v_resultado;
end;
$$;
revoke all on function public.stock_resumen_general() from public, anon;
grant execute on function public.stock_resumen_general() to authenticated;

-- Registra un movimiento y devuelve el stock resultante.
--   entrada: suma p_cantidad (positiva).
--   salida:  resta p_cantidad (positiva en el pedido, se guarda negativa). Motivo obligatorio.
--   ajuste:  «conté y hay N»: p_cantidad es el TOTAL nuevo; se guarda la diferencia. Motivo obligatorio.
create function public.stock_registrar(p_producto bigint, p_tipo text, p_cantidad numeric, p_motivo text)
returns numeric
language plpgsql security definer
set search_path = ''
as $$
declare
  v_prod public.productos;
  v_motivo text := nullif(btrim(coalesce(p_motivo, '')), '');
  v_actual numeric;
  v_delta numeric;
begin
  perform privado.stock_exigir_acceso();
  if p_tipo is null or p_tipo not in ('entrada', 'salida', 'ajuste') then
    raise exception 'El tipo de movimiento debe ser entrada, salida o ajuste' using errcode = '22023';
  end if;
  if p_cantidad is null or privado.numero_invalido(p_cantidad) or p_cantidad <> round(p_cantidad, 2) then
    raise exception 'La cantidad debe tener hasta 2 decimales' using errcode = '22023';
  end if;
  if (p_tipo in ('entrada', 'salida') and p_cantidad <= 0) or (p_tipo = 'ajuste' and p_cantidad < 0) then
    raise exception 'La cantidad no es válida: %', case p_tipo
      when 'ajuste' then 'el total contado no puede ser negativo'
      else 'tiene que ser mayor que 0' end using errcode = '22023';
  end if;
  if p_tipo in ('salida', 'ajuste') and v_motivo is null then
    raise exception 'Indicá el motivo' using errcode = '22023';
  end if;
  if length(v_motivo) > 200 then
    raise exception 'El motivo admite hasta 200 caracteres' using errcode = '22023';
  end if;

  -- El producto se bloquea mientras se registra: dos ajustes a la vez no se pisan
  select * into v_prod
  from public.productos
  where id = p_producto and cuenta_id = (select public.mi_cuenta())
  for update;
  if not found then
    raise exception 'El producto no existe' using errcode = 'P0002';
  end if;
  if not v_prod.controla_stock then
    raise exception 'El producto «%» no controla stock: activalo primero', v_prod.nombre using errcode = '23514';
  end if;

  select coalesce(sum(m.cantidad), 0) into v_actual
  from public.stock_movimientos m where m.producto_id = v_prod.id;

  v_delta := case p_tipo
    when 'entrada' then p_cantidad
    when 'salida' then -p_cantidad
    else p_cantidad - v_actual
  end;
  if v_delta <> 0 then
    insert into public.stock_movimientos (cuenta_id, producto_id, cantidad, tipo, motivo, usuario_id)
    values (v_prod.cuenta_id, v_prod.id, v_delta, p_tipo, v_motivo, (select auth.uid()));
  end if;
  return v_actual + v_delta;
end;
$$;
revoke all on function public.stock_registrar(bigint, text, numeric, text) from public, anon;
grant execute on function public.stock_registrar(bigint, text, numeric, text) to authenticated;

-- ============================================================================
-- 6) Descuento al vender: reconciliación
-- ============================================================================
-- Después de cada cambio de una oportunidad se compara lo que DEBERÍA haber salido de cada producto que
-- controla stock (la suma de sus líneas si la oportunidad está ganada; 0 si no, o si se borró) con lo que YA
-- salió por esa oportunidad (movimientos «venta» y «devolucion_venta») y se registra la diferencia. Es
-- idempotente: repetir el mismo estado no agrega nada. Cubre ganar, reabrir, editar líneas o cantidades y
-- borrar. Los pedidos entregados crean una oportunidad ganada, así que descuentan por este mismo camino.
--
-- Ventas ANTERIORES al control: si la oportunidad ya estaba ganada antes del cambio, ese producto ya figuraba
-- en sus líneas y no tiene ningún movimiento de venta, se ganó antes de que el producto controlara stock. Esa
-- línea no se toca nunca (editarla, reabrir o borrar la venta): no se descuenta de más ni se «devuelve» lo que
-- nunca se descontó. Volver a ganar la oportunidad (abierta → ganada) es una venta nueva y descuenta completa.
-- Un producto que NO figuraba en la venta ganada y se agrega después es una línea nueva: descuenta. No depende
-- de fechas. (Si se saca esa línea anterior y se vuelve a agregar, se toma como línea nueva.)

-- Las líneas de una oportunidad como (producto, cantidad total), a prueba de líneas raras: lo que no es un
-- producto numérico entero se ignora y una cantidad no numérica o negativa vale 0, para que nunca aborte el
-- UPDATE de una oportunidad.
create function privado.stock_lineas(p_productos jsonb)
returns table (producto_id bigint, cantidad numeric)
language sql immutable
set search_path = ''
as $$
  select (l.valor ->> 'producto_id')::bigint,
         round(sum(
           case when jsonb_typeof(l.valor -> 'cantidad') = 'number'
                then least(greatest((l.valor ->> 'cantidad')::numeric, 0), 1000000000)
                else 0 end
         ), 2)
  from jsonb_array_elements(case when jsonb_typeof(p_productos) = 'array' then p_productos else '[]'::jsonb end) as l(valor)
  where jsonb_typeof(l.valor) = 'object'
    and jsonb_typeof(l.valor -> 'producto_id') = 'number'
    and (l.valor ->> 'producto_id') ~ '^[0-9]{1,18}$'
  group by 1
$$;
revoke all on function privado.stock_lineas(jsonb) from public, anon, authenticated;

create function public.stock_reconciliar_venta()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_op public.oportunidades;
  v_viejo jsonb := '[]'::jsonb;
  v_previa boolean := false;
  v_fila record;
begin
  if tg_op = 'DELETE' then
    v_op := old;
    v_previa := old.resultado = 'ganada';
    v_viejo := old.productos;
  else
    v_op := new;
    if tg_op = 'INSERT' and new.resultado <> 'ganada' then
      return null;
    end if;
    if tg_op = 'UPDATE' then
      if old.resultado = new.resultado and old.productos is not distinct from new.productos then
        return null;
      end if;
      v_previa := old.resultado = 'ganada';
      v_viejo := old.productos;
    end if;
  end if;

  -- Por orden de producto: dos oportunidades que tocan varios productos toman los bloqueos en el mismo orden
  for v_fila in
    with nuevo as (
      select * from privado.stock_lineas(
        case when tg_op <> 'DELETE' and v_op.resultado = 'ganada' then v_op.productos else '[]'::jsonb end
      )
    ),
    viejo as (
      select * from privado.stock_lineas(case when v_previa then v_viejo else '[]'::jsonb end)
    ),
    hecho as (
      select m.producto_id, -sum(m.cantidad) as cantidad
      from public.stock_movimientos m
      where m.oportunidad_id = v_op.id and m.cuenta_id = v_op.cuenta_id
        and m.tipo in ('venta', 'devolucion_venta')
      group by 1
    )
    select p.id as producto_id,
           case
             -- Lo normal: lo que debería haber salido menos lo que ya salió
             when h.producto_id is not null or not v_previa or v.producto_id is null
               then coalesce(n.cantidad, 0) - coalesce(h.cantidad, 0)
             -- Línea de una venta anterior al control (ya ganada, sin movimientos): no se toca
             else 0
           end as diferencia
    from public.productos p
    left join nuevo n on n.producto_id = p.id
    left join viejo v on v.producto_id = p.id
    left join hecho h on h.producto_id = p.id
    where p.cuenta_id = v_op.cuenta_id
      and p.controla_stock
      and (n.producto_id is not null or v.producto_id is not null or h.producto_id is not null)
    order by p.id
  loop
    continue when v_fila.diferencia = 0;
    -- El mismo bloqueo del producto que usa stock_registrar: ninguna venta se cruza con un ajuste
    perform 1 from public.productos where id = v_fila.producto_id for update;
    insert into public.stock_movimientos (cuenta_id, producto_id, cantidad, tipo, motivo, oportunidad_id, usuario_id)
    values (
      v_op.cuenta_id,
      v_fila.producto_id,
      -v_fila.diferencia,
      case when v_fila.diferencia > 0 then 'venta' else 'devolucion_venta' end,
      'Oportunidad #' || v_op.id,
      v_op.id,
      (select auth.uid())
    );
  end loop;
  return null;
end;
$$;
revoke all on function public.stock_reconciliar_venta() from public, anon, authenticated;

create trigger trg_90_stock_venta
  after insert or update or delete on public.oportunidades
  for each row execute function public.stock_reconciliar_venta();
