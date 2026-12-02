-- ============================================================================
-- Códigos de producto (barras e interno) y recuento de stock desde un archivo
-- ============================================================================
-- 1) productos.codigo_barras y productos.codigo (opcionales, sin unicidad: dos fichas pueden compartir código y
--    la pantalla lo maneja), con búsqueda por código en productos_resumen y stock_resumen.
-- 2) public.stock_recontar(p_items): «el archivo manda». A diferencia de stock_cargar, ESTA sí pisa el stock que
--    ya existe: deja cada producto con la cantidad contada.

-- ============================================================================
-- 1) Códigos
-- ============================================================================
alter table public.productos
  add column codigo_barras text,
  add column codigo text;

-- Sin espacios en los bordes, no vacío y de hasta 40 caracteres. El trigger de abajo ya recorta y convierte
-- «» en null; el CHECK es el respaldo si algo escribe sin pasar por él.
alter table public.productos
  add constraint productos_codigo_barras_formato check (
    codigo_barras is null or (codigo_barras = btrim(codigo_barras) and codigo_barras <> '' and length(codigo_barras) <= 40)
  ),
  add constraint productos_codigo_formato check (
    codigo is null or (codigo = btrim(codigo) and codigo <> '' and length(codigo) <= 40)
  );

-- Backfill: los productos que traían el código de barras escrito en la descripción («Cód. barras 7790…») lo
-- reciben en su columna. No se toca nada más: ni la descripción, ni la fecha de modificación, ni la auditoría
-- (por eso se apagan un momento los triggers de usuario de la tabla). Si hay más de 40 dígitos no se copia.
alter table public.productos disable trigger user;
update public.productos p
set codigo_barras = t.codigo
from (
  select q.id, q.codigo
  from (
    select id, (regexp_match(descripcion, 'C[ÓóOo]d\.?\s*barras\s*:?\s*([0-9]+)', 'i'))[1] as codigo
    from public.productos
    where codigo_barras is null and descripcion is not null
  ) q
  where q.codigo is not null and length(q.codigo) <= 40
) t
where p.id = t.id;
alter table public.productos enable trigger user;

-- Recorta los códigos y guarda null si quedan vacíos (un CSV con «  » no es un código)
create function public.productos_normalizar_codigos()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.codigo_barras := nullif(btrim(new.codigo_barras), '');
  new.codigo := nullif(btrim(new.codigo), '');
  return new;
end;
$$;
revoke all on function public.productos_normalizar_codigos() from public, anon, authenticated;

create trigger trg_02_productos_codigos
  before insert or update on public.productos
  for each row execute function public.productos_normalizar_codigos();

-- Para buscar por escáner o por código sin recorrer el catálogo entero
create index productos_codigo_barras_idx on public.productos (cuenta_id, codigo_barras) where codigo_barras is not null;
create index productos_codigo_idx on public.productos (cuenta_id, codigo) where codigo is not null;

-- Como nombre, descripción, precio y activo: quien tiene el módulo «productos» los escribe desde la API
grant insert (codigo_barras, codigo), update (codigo_barras, codigo) on public.productos to authenticated;

-- ----------------------------------------------------------------------------
-- Vistas: los códigos van al final (no se rompe ninguna columna) y entran en la búsqueda
-- ----------------------------------------------------------------------------
-- productos_resumen: las 14 columnas de siempre, en el mismo orden. Se listan una por una porque `p.*` ahora
-- traería también cuenta_id, controla_stock y stock_minimo en el medio y la vista no se puede reordenar.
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
  (
    select count(*) from public.oportunidades o
    where o.productos @> jsonb_build_array(jsonb_build_object('producto_id', p.id))
  )::int as oportunidades,
  nullif(btrim(concat_ws(' ', uc.nombre, uc.apellido)), '') as creado_por_nombre,
  nullif(btrim(concat_ws(' ', um.nombre, um.apellido)), '') as actualizado_por_nombre,
  public.normalizar_busqueda(concat_ws(' ', p.nombre, p.descripcion, p.codigo_barras, p.codigo)) as busqueda,
  (
    select count(*) from public.pedidos pe
    where pe.productos @> jsonb_build_array(jsonb_build_object('producto_id', p.id))
  )::int as pedidos,
  p.codigo_barras,
  p.codigo
from public.productos p
left join public.usuarios uc on uc.id = p.creado_por
left join public.usuarios um on um.id = p.actualizado_por;

create or replace view public.stock_resumen with (security_invoker = on) as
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
  public.normalizar_busqueda(concat_ws(' ', p.nombre, p.descripcion, p.codigo_barras, p.codigo)) as busqueda,
  p.creado_en,
  p.actualizado_en,
  p.codigo_barras,
  p.codigo
from public.productos p
left join lateral (
  select sum(m.cantidad) as stock_actual, max(m.creado_en) as ultimo_movimiento
  from public.stock_movimientos m
  where m.producto_id = p.id
) s on true;

-- ============================================================================
-- 2) Recuento
-- ============================================================================
-- Lo que hace stock_recontar por cada producto (sin comprobar el acceso: lo comprueba ella). Devuelve true si
-- cambió algo (el control, el mínimo o el stock) y false si ya estaba así.
--  · Si el producto NO controla stock: lo activa, aplica el mínimo si viene y deja el stock en p_cantidad
--    (movimiento «inicial»; si tenía historial de antes, la diferencia queda como «ajuste»).
--  · Si controla: registra un «ajuste» por la diferencia con lo contado; sin diferencia no registra nada. El
--    mínimo se actualiza igual si viene y es distinto.
create function privado.stock_aplicar_recuento(p_producto bigint, p_cantidad numeric, p_minimo numeric)
returns boolean
language plpgsql security definer
set search_path = ''
as $$
declare
  v_prod public.productos;
  v_actual numeric;
  v_delta numeric;
  v_historial boolean;
  v_cambio boolean := false;
  v_motivo constant text := 'Recuento desde archivo';
begin
  if p_cantidad is null then
    raise exception 'Falta la cantidad contada' using errcode = '22023';
  end if;
  if privado.numero_invalido(p_cantidad) or p_cantidad < 0 or p_cantidad <> round(p_cantidad, 2) then
    raise exception 'La cantidad contada debe ser 0 o más, con hasta 2 decimales' using errcode = '22023';
  end if;
  if p_cantidad > 9999999999 then
    raise exception 'La cantidad contada es demasiado grande' using errcode = '22023';
  end if;
  if p_minimo is not null and (privado.numero_invalido(p_minimo) or p_minimo < 0 or p_minimo <> round(p_minimo, 2)) then
    raise exception 'El stock mínimo debe ser 0 o más, con hasta 2 decimales' using errcode = '22023';
  end if;
  if p_minimo is not null and p_minimo > 9999999999 then
    raise exception 'El stock mínimo es demasiado grande' using errcode = '22023';
  end if;

  -- El producto se bloquea mientras se recuenta: un descuento por venta a la vez no se pisa con el recuento
  select * into v_prod
  from public.productos
  where id = p_producto and cuenta_id = (select public.mi_cuenta())
  for update;
  if not found then
    raise exception 'El producto no existe' using errcode = 'P0002';
  end if;

  select coalesce(sum(m.cantidad), 0) into v_actual
  from public.stock_movimientos m where m.producto_id = v_prod.id;
  v_delta := p_cantidad - v_actual;
  -- stock_movimientos.cantidad es numeric(12, 2): sin este control el error sale en inglés (numeric field overflow)
  if abs(v_delta) >= 1e10 then
    raise exception 'La diferencia con el stock actual es demasiado grande' using errcode = '22023';
  end if;
  v_historial := exists (select 1 from public.stock_movimientos m where m.producto_id = v_prod.id);

  if not v_prod.controla_stock then
    update public.productos
    set controla_stock = true, stock_minimo = coalesce(p_minimo, v_prod.stock_minimo)
    where id = v_prod.id;
    v_cambio := true;
    if v_delta <> 0 then
      insert into public.stock_movimientos (cuenta_id, producto_id, cantidad, tipo, motivo, usuario_id)
      values (
        v_prod.cuenta_id, v_prod.id, v_delta,
        case when v_historial then 'ajuste' else 'inicial' end,
        v_motivo, (select auth.uid())
      );
    end if;
  else
    if p_minimo is not null and p_minimo <> v_prod.stock_minimo then
      update public.productos set stock_minimo = p_minimo where id = v_prod.id;
      v_cambio := true;
    end if;
    if v_delta <> 0 then
      insert into public.stock_movimientos (cuenta_id, producto_id, cantidad, tipo, motivo, usuario_id)
      values (v_prod.cuenta_id, v_prod.id, v_delta, 'ajuste', v_motivo, (select auth.uid()));
      v_cambio := true;
    end if;
  end if;
  return v_cambio;
end;
$$;
revoke all on function privado.stock_aplicar_recuento(bigint, numeric, numeric) from public, anon, authenticated;

-- Recuento masivo desde un archivo: «lo que contaste es lo que hay».
-- p_items = [{"producto_id": n, "cantidad": TOTAL contado (>= 0, hasta 2 decimales), "minimo": n|null}], hasta 500
-- por llamada. Todo en UNA transacción, con los productos bloqueados en orden de id (dos recuentos a la vez no se
-- traban). Un ítem inválido (producto ajeno o inexistente, cantidad negativa o con más de 2 decimales, NaN,
-- producto repetido en el lote…) NO aborta el lote: se informa y se sigue. Repetir el mismo lote es inofensivo:
-- lo que ya quedó igual cuenta como «sin_cambios» y no registra nada.
-- Devuelve {"procesados": n, "sin_cambios": n, "errores": [{"producto_id": n|null, "motivo": "..."}]}.
create function public.stock_recontar(p_items jsonb)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_item record;
  v_cantidad numeric;
  v_minimo numeric;
  v_procesados integer := 0;
  v_sin_cambios integer := 0;
  v_errores jsonb := '[]'::jsonb;
  v_vistos bigint[] := '{}';
begin
  perform privado.stock_exigir_acceso();
  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception 'Mandá una lista de productos' using errcode = '22023';
  end if;
  if jsonb_array_length(p_items) > 500 then
    raise exception 'Se pueden recontar hasta 500 productos por vez' using errcode = '22023';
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
      v_errores := v_errores || jsonb_build_object('producto_id', v_item.producto_id, 'motivo', 'El producto está repetido en el recuento');
      continue;
    end if;
    v_vistos := v_vistos || v_item.producto_id;

    begin
      if jsonb_typeof(v_item.valor -> 'cantidad') is distinct from 'number'
         or jsonb_typeof(v_item.valor -> 'minimo') not in ('number', 'null') then
        raise exception 'La cantidad contada y el mínimo tienen que ser números' using errcode = '22023';
      end if;
      v_cantidad := (v_item.valor ->> 'cantidad')::numeric;
      v_minimo := case when jsonb_typeof(v_item.valor -> 'minimo') = 'number' then (v_item.valor ->> 'minimo')::numeric end;
      if privado.stock_aplicar_recuento(v_item.producto_id, v_cantidad, v_minimo) then
        v_procesados := v_procesados + 1;
      else
        v_sin_cambios := v_sin_cambios + 1;
      end if;
    exception when others then
      v_errores := v_errores || jsonb_build_object('producto_id', v_item.producto_id, 'motivo', sqlerrm);
    end;
  end loop;

  return jsonb_build_object('procesados', v_procesados, 'sin_cambios', v_sin_cambios, 'errores', v_errores);
end;
$$;
revoke all on function public.stock_recontar(jsonb) from public, anon;
grant execute on function public.stock_recontar(jsonb) to authenticated;
