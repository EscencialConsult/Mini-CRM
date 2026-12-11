-- Mini-CRM · prueba de las etiquetas por producto (20261211100000).
--
-- Un pedido de landing o de WhatsApp etiqueta al cliente con las etiquetas de lo que pidió; los manuales y los
-- de prueba no; no hay fuga entre cuentas; borrar una etiqueta la saca de los productos. Todo en una
-- transacción que termina en ROLLBACK.
--
--   npm run db:test -- supabase/tests/etiquetas_por_producto.sql
--
-- Al final imprime «aislamiento_ok» (es lo que espera db:test).

begin;

do $$
declare
  a bigint; b bigint;
  u_a uuid := gen_random_uuid();
  v_json jsonb := '{"form":{"fields":[{"id":"n","type":"text","target":"full_name","label":"Nombre","required":true},{"id":"e","type":"email","target":"email","label":"Email"}],"consent":{"enabled":false}},"carrito":{"activo":true,"entrega":"ninguna"}}'::jsonb;
  et_lacteos bigint; et_fiambres bigint; et_oferta bigint; et_b bigint;
  p_leche bigint; p_queso bigint; p_pan bigint; p_b bigint;
  cli bigint;
begin
  insert into public.cuentas (nombre) values ('Etiquetas A') returning id into a;
  insert into public.cuentas (nombre) values ('Etiquetas B') returning id into b;
  perform public.cuenta_sembrar(a);
  perform public.cuenta_sembrar(b);
  update public.cuentas set modulos = array['panel', 'clientes', 'pedidos', 'landings', 'productos', 'etiquetas']::text[]
    where id = a;

  insert into auth.users (id, aud, role, email) values (u_a, 'authenticated', 'authenticated', 'admin-et@prueba.invalid');
  insert into public.usuarios (id, nombre, apellido, email, rol, cuenta_id, modulos, plataforma)
    values (u_a, 'Admin', 'Etiquetas', 'admin-et@prueba.invalid', 'administrador', a, '{}', false);
  insert into public.landings (cuenta_id, nombre, slug, estado, borrador, publicada)
    values (a, 'Landing etiquetas', 'prueba-etiquetas', 'publicada', v_json, v_json);

  insert into public.etiquetas (cuenta_id, nombre) values (a, 'Pidió lácteos') returning id into et_lacteos;
  insert into public.etiquetas (cuenta_id, nombre) values (a, 'Pidió fiambres') returning id into et_fiambres;
  insert into public.etiquetas (cuenta_id, nombre) values (a, 'Oferta') returning id into et_oferta;
  insert into public.etiquetas (cuenta_id, nombre) values (b, 'De la otra cuenta') returning id into et_b;

  insert into public.productos (cuenta_id, nombre, precio, etiquetas) values (a, 'Leche', 100, array[et_lacteos, et_oferta, et_lacteos]) returning id into p_leche;
  insert into public.productos (cuenta_id, nombre, precio, etiquetas) values (a, 'Queso', 400, array[et_lacteos, et_fiambres]) returning id into p_queso;
  insert into public.productos (cuenta_id, nombre, precio) values (a, 'Pan', 300) returning id into p_pan;
  insert into public.productos (cuenta_id, nombre, precio, etiquetas) values (b, 'Producto B', 50, array[et_b]) returning id into p_b;

  -- Sin repetidas y en el orden en que se pusieron
  if (select etiquetas from public.productos where id = p_leche) is distinct from array[et_lacteos, et_oferta] then
    raise exception 'FALLO: las etiquetas del producto no quedaron sin repetidas y en orden';
  end if;

  -- Una etiqueta que no existe se rechaza
  begin
    update public.productos set etiquetas = array[999999999::bigint] where id = p_pan;
    raise exception 'FALLO: un producto aceptó una etiqueta inexistente';
  exception when sqlstate '23514' then
    if sqlerrm like 'FALLO:%' then raise; end if;
  end;

  -- Más de 10 etiquetas se rechaza (con mensaje claro)
  begin
    insert into public.etiquetas (cuenta_id, nombre)
      select a, 'Extra ' || g from generate_series(1, 10) g;
    update public.productos set etiquetas = array(select id from public.etiquetas where cuenta_id = a) where id = p_pan;
    raise exception 'FALLO: un producto aceptó más de 10 etiquetas';
  exception when sqlstate '23514' then
    if sqlerrm like 'FALLO:%' then raise; end if;
    if sqlerrm not like '%hasta 10 etiquetas%' then raise exception 'FALLO: mensaje del tope de etiquetas: %', sqlerrm; end if;
  end;

  insert into public.clientes (cuenta_id, tipo, nombre) values (a, 'persona', 'Cliente manual') returning id into cli;

  perform set_config('t.et', concat_ws(',', a, b, u_a, et_lacteos, et_fiambres, et_oferta, et_b, p_leche, p_queso, p_pan, p_b, cli), true);
end $$;

-- ----------------------------------------------------------------------------
-- 1) Alguien pide por la landing (anónimo): el cliente queda con las etiquetas de lo que pidió
-- ----------------------------------------------------------------------------
select set_config('request.headers', '{"cf-connecting-ip":"203.0.113.201"}', true);
set local role anon;
do $$
declare
  ids text[] := string_to_array(current_setting('t.et'), ',');
  p_leche bigint := ids[8]::bigint; p_pan bigint := ids[10]::bigint;
  r jsonb;
begin
  -- Solo leche y pan: lácteos + oferta (del pan no hay nada)
  r := public.landing_pedido(jsonb_build_object(
    'slug', 'prueba-etiquetas', 'nombre', 'Compradora Uno', 'telefono', '1155550101', 'entrega', 'retiro',
    'lineas', jsonb_build_array(
      jsonb_build_object('producto_id', p_leche, 'cantidad', 1),
      jsonb_build_object('producto_id', p_pan, 'cantidad', 2))));
  if r ->> 'pedido_id' is null then raise exception 'FALLO: el pedido de la landing falló: %', r; end if;
end $$;
reset role;

do $$
declare
  ids text[] := string_to_array(current_setting('t.et'), ',');
  et_lacteos bigint := ids[4]::bigint; et_fiambres bigint := ids[5]::bigint; et_oferta bigint := ids[6]::bigint;
  tiene bigint[];
begin
  select c.etiquetas into tiene from public.clientes c where c.nombre ilike 'Compradora%';
  if tiene is distinct from array[et_lacteos, et_oferta] then
    raise exception 'FALLO: el cliente de la landing quedó con % y tenía que quedar con lácteos y oferta', tiene;
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- 2) La misma persona vuelve y pide fiambres: SUMA, no pisa
-- ----------------------------------------------------------------------------
select set_config('request.headers', '{"cf-connecting-ip":"203.0.113.202"}', true);
set local role anon;
do $$
declare
  ids text[] := string_to_array(current_setting('t.et'), ',');
  p_queso bigint := ids[9]::bigint;
  r jsonb;
begin
  r := public.landing_pedido(jsonb_build_object(
    'slug', 'prueba-etiquetas', 'nombre', 'Compradora Uno', 'telefono', '1155550101', 'entrega', 'retiro',
    'lineas', jsonb_build_array(jsonb_build_object('producto_id', p_queso, 'cantidad', 1))));
  if r ->> 'pedido_id' is null then raise exception 'FALLO: el segundo pedido falló: %', r; end if;
end $$;
reset role;

do $$
declare
  ids text[] := string_to_array(current_setting('t.et'), ',');
  et_lacteos bigint := ids[4]::bigint; et_fiambres bigint := ids[5]::bigint; et_oferta bigint := ids[6]::bigint;
  n int; tiene bigint[];
begin
  select count(*) into n from public.clientes where nombre ilike 'Compradora%';
  if n <> 1 then raise exception 'FALLO: el segundo pedido creó otro cliente (%)', n; end if;
  select c.etiquetas into tiene from public.clientes c where c.nombre ilike 'Compradora%';
  if tiene is distinct from array[et_lacteos, et_oferta, et_fiambres] then
    raise exception 'FALLO: las etiquetas no se sumaron sin repetir: %', tiene;
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- 3) Un pedido manual y uno de prueba NO etiquetan
-- ----------------------------------------------------------------------------
do $$
declare
  ids text[] := string_to_array(current_setting('t.et'), ',');
  p_queso bigint := ids[9]::bigint; cli bigint := ids[12]::bigint;
  tiene bigint[];
begin
  insert into public.pedidos (cliente_id, origen, tipo_entrega, productos)
    values (cli, 'manual', 'retiro', jsonb_build_array(jsonb_build_object('producto_id', p_queso, 'cantidad', 1)));
  insert into public.pedidos (cliente_id, origen, tipo_entrega, productos, prueba)
    values (cli, 'landing', 'retiro', jsonb_build_array(jsonb_build_object('producto_id', p_queso, 'cantidad', 1)), true);
  select etiquetas into tiene from public.clientes where id = cli;
  if cardinality(tiene) <> 0 then
    raise exception 'FALLO: un pedido manual o de prueba etiquetó al cliente: %', tiene;
  end if;

  -- Y uno de WhatsApp sí
  insert into public.pedidos (cliente_id, origen, tipo_entrega, productos, telefono_whatsapp)
    values (cli, 'whatsapp', 'retiro', jsonb_build_array(jsonb_build_object('producto_id', p_queso, 'cantidad', 1)), '5491155550199');
  select etiquetas into tiene from public.clientes where id = cli;
  if cardinality(tiene) <> 2 then
    raise exception 'FALLO: un pedido de WhatsApp no etiquetó al cliente: %', tiene;
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- 4) Un usuario de la cuenta no puede poner etiquetas de otra cuenta a un producto
-- ----------------------------------------------------------------------------
select set_config('request.jwt.claim.sub', split_part(current_setting('t.et'), ',', 3), true);
set local role authenticated;
do $$
declare
  ids text[] := string_to_array(current_setting('t.et'), ',');
  et_b bigint := ids[7]::bigint; p_pan bigint := ids[10]::bigint; p_b bigint := ids[11]::bigint;
  n int;
begin
  begin
    update public.productos set etiquetas = array[et_b] where id = p_pan;
    raise exception 'FALLO: un producto aceptó una etiqueta de otra cuenta';
  exception when sqlstate '23514' then
    if sqlerrm like 'FALLO:%' then raise; end if;
  end;
  select count(*) into n from public.productos_resumen where id = p_b;
  if n <> 0 then raise exception 'FALLO: la vista de productos mostró un producto de otra cuenta'; end if;
  -- La vista muestra las etiquetas del producto y la búsqueda las encuentra por nombre
  select count(*) into n from public.productos_resumen where nombre = 'Leche' and cardinality(etiquetas) = 2;
  if n <> 1 then raise exception 'FALLO: productos_resumen no trae las etiquetas'; end if;
  select count(*) into n from public.productos_resumen where busqueda like '%lacteos%';
  if n <> 2 then raise exception 'FALLO: la búsqueda por etiqueta encontró % productos y eran 2', n; end if;
  -- El conteo por etiqueta
  select productos into n from public.etiquetas_resumen where nombre = 'Pidió lácteos';
  if n <> 2 then raise exception 'FALLO: etiquetas_resumen cuenta % productos y eran 2', n; end if;
end $$;
reset role;
select set_config('request.jwt.claim.sub', '', true);

-- ----------------------------------------------------------------------------
-- 5) Borrar una etiqueta la saca de los productos y de los clientes
-- ----------------------------------------------------------------------------
do $$
declare
  ids text[] := string_to_array(current_setting('t.et'), ',');
  et_lacteos bigint := ids[4]::bigint; p_leche bigint := ids[8]::bigint;
begin
  delete from public.etiquetas where id = et_lacteos;
  if exists (select 1 from public.productos where etiquetas @> array[et_lacteos]) then
    raise exception 'FALLO: borrar la etiqueta no la sacó de los productos';
  end if;
  if exists (select 1 from public.clientes where etiquetas @> array[et_lacteos]) then
    raise exception 'FALLO: borrar la etiqueta no la sacó de los clientes';
  end if;
  if cardinality((select etiquetas from public.productos where id = p_leche)) <> 1 then
    raise exception 'FALLO: borrar una etiqueta tocó las demás del producto';
  end if;
end $$;

select 'aislamiento_ok' as resultado;

rollback;
