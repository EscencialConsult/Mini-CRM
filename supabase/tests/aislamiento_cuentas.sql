-- Mini-CRM · prueba de aislamiento entre cuentas.
--
-- Crea dos cuentas (X e Y) con datos, actúa como cada usuario y comprueba que
-- nadie ve ni toca lo de la otra. Cualquier falla corta con «FALLO: …».
-- Además comprueba el endurecimiento de 20261118100000: qué funciones pueden
-- ejecutar anon y authenticated, los topes contra abuso de las landings, el cupo
-- del asistente y el cambio de clave obligatorio; y la prueba gratis de
-- 20261118110000: la cuenta se corta sola al vencer.
-- Todo corre dentro de una transacción que termina en ROLLBACK: no deja nada.
-- Aun así, correrla en una base de pruebas (consume números de identidad).
--
--   npm run db:psql -- -v ON_ERROR_STOP=1 -f supabase/tests/aislamiento_cuentas.sql
--
-- Al final imprime «aislamiento_ok».

begin;

-- ----------------------------------------------------------------------------
-- Datos: cuenta X (adminX plataforma, vendX) y cuenta Y (adminY)
-- ----------------------------------------------------------------------------
do $$
declare
  x bigint; y bigint;
  u_ax uuid := gen_random_uuid(); u_vx uuid := gen_random_uuid(); u_ay uuid := gen_random_uuid();
  u_pp uuid := gen_random_uuid();
  v_json jsonb := '{"form":{"fields":[{"id":"n","type":"text","target":"full_name","label":"Nombre","required":true},{"id":"e","type":"email","target":"email","label":"Email"}],"consent":{"enabled":false}},"carrito":{"activo":true,"entrega":"ninguna"}}'::jsonb;
  c_x bigint; c_y bigint; p_x bigint; p_y bigint; ped_x bigint; l_x bigint; l_y bigint; c_x2 bigint;
begin
  insert into public.cuentas (nombre) values ('Prueba X') returning id into x;
  insert into public.cuentas (nombre) values ('Prueba Y') returning id into y;
  perform public.cuenta_sembrar(x);
  perform public.cuenta_sembrar(y);

  insert into auth.users (id, aud, role, email) values
    (u_ax, 'authenticated', 'authenticated', 'admin-x@prueba.invalid'),
    (u_vx, 'authenticated', 'authenticated', 'vend-x@prueba.invalid'),
    (u_ay, 'authenticated', 'authenticated', 'admin-y@prueba.invalid'),
    (u_pp, 'authenticated', 'authenticated', 'admin-principal@prueba.invalid');
  insert into public.usuarios (id, nombre, apellido, email, rol, cuenta_id, modulos, plataforma) values
    (u_ax, 'Admin', 'X', 'admin-x@prueba.invalid', 'administrador', x, '{}', true),
    (u_vx, 'Vend', 'X', 'vend-x@prueba.invalid', 'vendedor', x, '{panel,clientes,oportunidades,actividades}', false),
    (u_ay, 'Admin', 'Y', 'admin-y@prueba.invalid', 'administrador', y, '{}', false),
    -- administrador de la cuenta principal (la de menor id)
    (u_pp, 'Admin', 'Principal', 'admin-principal@prueba.invalid', 'administrador', public.cuenta_principal(), '{}', false);

  insert into public.clientes (cuenta_id, tipo, nombre, apellido, email, documento)
    values (x, 'persona', 'Ana', 'DeX', 'compartido@prueba.invalid', '20111222')
    returning id into c_x;
  insert into public.clientes (cuenta_id, tipo, nombre, apellido)
    values (x, 'persona', 'Borrable', 'DeX')
    returning id into c_x2;
  insert into public.actividades (cuenta_id, tipo, cliente_id, titulo)
    values (x, 'nota', c_x2, 'tarea-del-borrable');
  insert into public.clientes (cuenta_id, tipo, nombre, apellido, documento)
    values (y, 'persona', 'Beto', 'DeY', '20111222')   -- mismo documento: permitido entre cuentas
    returning id into c_y;
  insert into public.productos (cuenta_id, nombre, precio) values (x, 'Producto X', 100) returning id into p_x;
  insert into public.productos (cuenta_id, nombre, precio) values (y, 'Producto Y', 200) returning id into p_y;
  insert into public.etiquetas (cuenta_id, nombre) values (x, 'Etiqueta') ;
  insert into public.etiquetas (cuenta_id, nombre) values (y, 'Etiqueta');   -- mismo nombre: permitido

  insert into public.pedidos (cliente_id, origen, tipo_entrega, productos)
    values (c_x, 'manual', 'retiro', jsonb_build_array(jsonb_build_object('producto_id', p_x, 'cantidad', 1)))
    returning id into ped_x;

  insert into public.landings (cuenta_id, nombre, slug, estado, borrador, publicada) values
    (x, 'Landing X', 'prueba-aislamiento-x', 'publicada', v_json, v_json)
    returning id into l_x;
  insert into public.landings (cuenta_id, nombre, slug, estado, borrador, publicada) values
    (y, 'Landing Y', 'prueba-aislamiento-y', 'publicada', v_json, v_json)
    returning id into l_y;

  perform set_config('t.x', x::text, true);       perform set_config('t.y', y::text, true);
  perform set_config('t.ax', u_ax::text, true);   perform set_config('t.vx', u_vx::text, true);
  perform set_config('t.ay', u_ay::text, true);   perform set_config('t.pp', u_pp::text, true);
  perform set_config('t.c_x', c_x::text, true);   perform set_config('t.c_y', c_y::text, true);
  perform set_config('t.c_x2', c_x2::text, true);
  perform set_config('t.p_x', p_x::text, true);   perform set_config('t.p_y', p_y::text, true);
  perform set_config('t.ped_x', ped_x::text, true);
  perform set_config('t.l_x', l_x::text, true);   perform set_config('t.l_y', l_y::text, true);
end $$;

-- ----------------------------------------------------------------------------
-- 1) El administrador de Y solo ve y toca lo de Y
-- ----------------------------------------------------------------------------
select set_config('request.jwt.claim.sub', current_setting('t.ay'), true);
set local role authenticated;

do $$
declare
  n int;
  y bigint := current_setting('t.y')::bigint;
  v_id bigint;
  e1 text; e2 text;
begin
  select count(*) into n from public.clientes;
  if n <> 1 then raise exception 'FALLO: Y debería ver 1 cliente y ve %', n; end if;
  select count(*) into n from public.clientes where nombre = 'Ana';
  if n <> 0 then raise exception 'FALLO: Y ve un cliente de X'; end if;
  select count(*) into n from public.clientes_resumen where nombre_completo like '%DeX%';
  if n <> 0 then raise exception 'FALLO: Y ve un cliente de X por la vista'; end if;
  select count(*) into n from public.usuarios;
  if n <> 1 then raise exception 'FALLO: Y debería ver 1 usuario y ve %', n; end if;
  select count(*) into n from public.cuentas;
  if n <> 1 then raise exception 'FALLO: Y debería ver 1 cuenta y ve %', n; end if;
  select count(*) into n from public.productos;
  if n <> 1 then raise exception 'FALLO: Y debería ver 1 producto y ve %', n; end if;
  select count(*) into n from public.pedidos;
  if n <> 0 then raise exception 'FALLO: Y ve pedidos de X'; end if;
  select count(*) into n from public.landings;
  if n <> 1 then raise exception 'FALLO: Y debería ver 1 landing y ve %', n; end if;
  select count(*) into n from public.canales;
  if n <> 10 then raise exception 'FALLO: Y debería ver sus 10 canales y ve %', n; end if;
  if public.es_plataforma() then raise exception 'FALLO: adminY no es plataforma'; end if;

  -- Modificar o borrar lo de X no toca ninguna fila
  update public.clientes set telefono = '1111' where id = current_setting('t.c_x')::bigint;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FALLO: Y editó un cliente de X'; end if;
  delete from public.clientes where id = current_setting('t.c_x')::bigint;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FALLO: Y borró un cliente de X'; end if;

  -- Un alta propia queda en su cuenta, sin que mande cuenta_id
  insert into public.clientes (tipo, nombre, apellido) values ('persona', 'Nuevo', 'DeY') returning id into v_id;
  if (select cuenta_id from public.clientes where id = v_id) <> y then
    raise exception 'FALLO: el cliente nuevo no quedó en la cuenta de Y';
  end if;

  -- Escribir en otra cuenta, o referenciar lo ajeno, se rechaza
  begin
    insert into public.clientes (cuenta_id, tipo, nombre, apellido)
      values (current_setting('t.x')::bigint, 'persona', 'Intruso', 'X');
    raise exception 'FALLO: Y creó un cliente en la cuenta X';
  exception when others then
    if sqlerrm like 'FALLO:%' then raise; end if;
  end;
  begin
    insert into public.oportunidades (cliente_id, productos)
      values (current_setting('t.c_x')::bigint, '[]');
    raise exception 'FALLO: Y creó una oportunidad sobre un cliente de X';
  exception when others then
    if sqlerrm like 'FALLO:%' then raise; end if;
  end;
  begin
    insert into public.actividades (tipo, cliente_id, titulo)
      values ('nota', current_setting('t.c_x')::bigint, 'intruso');
    raise exception 'FALLO: Y creó una actividad sobre un cliente de X';
  exception when others then
    if sqlerrm like 'FALLO:%' then raise; end if;
  end;
  begin
    insert into public.oportunidades (cliente_id, productos)
      values (v_id, jsonb_build_array(jsonb_build_object('producto_id', current_setting('t.p_x')::bigint, 'cantidad', 1)));
    raise exception 'FALLO: Y vendió un producto de X';
  exception when others then
    if sqlerrm like 'FALLO:%' then raise; end if;
  end;
  begin
    perform public.pedido_cambiar_estado(current_setting('t.ped_x')::bigint, 'en_preparacion');
    raise exception 'FALLO: Y cambió el estado de un pedido de X';
  exception when others then
    if sqlerrm like 'FALLO:%' then raise; end if;
  end;
  begin
    perform public.landing_publicar(current_setting('t.l_x')::bigint);
    raise exception 'FALLO: Y publicó una landing de X';
  exception when others then
    if sqlerrm like 'FALLO:%' then raise; end if;
  end;

  -- Una referencia ajena y una inexistente dan el MISMO error: no se puede averiguar qué ids existen
  begin
    insert into public.oportunidades (cliente_id, productos) values (current_setting('t.c_x')::bigint, '[]');
  exception when others then
    e1 := sqlstate || ' ' || sqlerrm;
  end;
  begin
    insert into public.oportunidades (cliente_id, productos) values (9000000000000, '[]');
  exception when others then
    e2 := sqlstate || ' ' || sqlerrm;
  end;
  if e1 is null or e2 is null then raise exception 'FALLO: una referencia ajena o inexistente no dio error'; end if;
  if e1 <> e2 then raise exception 'FALLO: ajeno (%) e inexistente (%) dan errores distintos', e1, e2; end if;

  -- El responsable de un cliente tiene que ser de la misma cuenta
  begin
    insert into public.clientes (tipo, nombre, apellido, asignado_a)
      values ('persona', 'Asignado', 'Ajeno', current_setting('t.vx')::uuid);
    raise exception 'FALLO: Y asignó un cliente a un usuario de X';
  exception when others then
    if sqlerrm like 'FALLO:%' then raise; end if;
  end;

  -- Lo propio sí funciona (regresión: nada se rompió para una cuenta sola)
  insert into public.oportunidades (cliente_id, productos)
    values (v_id, jsonb_build_array(jsonb_build_object('producto_id', current_setting('t.p_y')::bigint, 'cantidad', 2)));
  insert into public.actividades (tipo, cliente_id, titulo) values ('nota', v_id, 'propia');
  perform public.landing_publicar(current_setting('t.l_y')::bigint);
  if (select count(*) from public.panel_indicadores(current_date - 30, current_date)) < 0 then
    raise exception 'FALLO: el panel no responde';
  end if;
end $$;

-- Imágenes de landings: solo en la carpeta de la propia cuenta
do $$
begin
  insert into storage.objects (bucket_id, name) values ('landing-imagenes', current_setting('t.y') || '/foto.png');
  begin
    insert into storage.objects (bucket_id, name) values ('landing-imagenes', current_setting('t.x') || '/foto.png');
    raise exception 'FALLO: Y subió una imagen a la carpeta de X';
  exception when others then
    if sqlerrm like 'FALLO:%' then raise; end if;
  end;
  begin
    insert into storage.objects (bucket_id, name) values ('landing-imagenes', 'suelta.png');
    raise exception 'FALLO: Y subió una imagen a la raíz (es de la cuenta principal)';
  exception when others then
    if sqlerrm like 'FALLO:%' then raise; end if;
  end;
end $$;

reset role;

-- La cuenta principal conserva la raíz del bucket (lo subido antes de las cuentas)
select set_config('request.jwt.claim.sub', current_setting('t.pp'), true);
set local role authenticated;
do $$
begin
  insert into storage.objects (bucket_id, name) values ('landing-imagenes', 'raiz-principal.png');
  begin
    insert into storage.objects (bucket_id, name) values ('landing-imagenes', current_setting('t.x') || '/ajena.png');
    raise exception 'FALLO: la cuenta principal subió una imagen a la carpeta de X';
  exception when others then
    if sqlerrm like 'FALLO:%' then raise; end if;
  end;
end $$;
reset role;

-- Y no lee ni borra lo que la principal tiene en la raíz del bucket
select set_config('request.jwt.claim.sub', current_setting('t.ay'), true);
set local role authenticated;
do $$
declare n int;
begin
  select count(*) into n from storage.objects where name = 'raiz-principal.png';
  if n <> 0 then raise exception 'FALLO: Y ve una imagen de la raíz (de la cuenta principal)'; end if;
  delete from storage.objects where name = 'raiz-principal.png';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FALLO: Y borró una imagen de la cuenta principal'; end if;
end $$;
reset role;

-- ----------------------------------------------------------------------------
-- 2) La plataforma (adminX) ve todas las cuentas pero no los datos de las demás
-- ----------------------------------------------------------------------------
select set_config('request.jwt.claim.sub', current_setting('t.ax'), true);
set local role authenticated;

do $$
declare n int;
begin
  if not public.es_plataforma() then raise exception 'FALLO: adminX debería ser plataforma'; end if;
  select count(*) into n from public.cuentas where id in (current_setting('t.x')::bigint, current_setting('t.y')::bigint);
  if n <> 2 then raise exception 'FALLO: la plataforma debería ver las 2 cuentas de prueba y ve %', n; end if;
  select count(*) into n from public.clientes where nombre in ('Beto', 'Nuevo');
  if n <> 0 then raise exception 'FALLO: la plataforma ve clientes de otra cuenta'; end if;
  select count(*) into n from public.usuarios where cuenta_id = current_setting('t.y')::bigint;
  if n <> 0 then raise exception 'FALLO: la plataforma ve usuarios de otra cuenta'; end if;
end $$;

reset role;

-- ----------------------------------------------------------------------------
-- 3) Cuenta suspendida y techo de módulos
-- ----------------------------------------------------------------------------
update public.cuentas set activa = false where id = current_setting('t.y')::bigint;
select set_config('request.jwt.claim.sub', current_setting('t.ay'), true);
set local role authenticated;
do $$
declare n int;
begin
  select count(*) into n from public.clientes;
  if n <> 0 then raise exception 'FALLO: una cuenta suspendida sigue viendo clientes (%)', n; end if;
  begin
    insert into public.clientes (tipo, nombre, apellido) values ('persona', 'Suspendido', 'Y');
    raise exception 'FALLO: una cuenta suspendida creó un cliente';
  exception when others then
    if sqlerrm like 'FALLO:%' then raise; end if;
  end;
end $$;
reset role;

update public.cuentas set activa = true, modulos = '{panel,clientes}' where id = current_setting('t.y')::bigint;
select set_config('request.jwt.claim.sub', current_setting('t.ay'), true);
set local role authenticated;
do $$
declare n int;
begin
  select count(*) into n from public.clientes;
  if n = 0 then raise exception 'FALLO: con el módulo Clientes comprado no ve clientes'; end if;
  select count(*) into n from public.oportunidades;
  if n <> 0 then raise exception 'FALLO: ve oportunidades sin tener el módulo comprado (%)', n; end if;
  begin
    insert into public.actividades (tipo, cliente_id, titulo)
      values ('nota', current_setting('t.c_y')::bigint, 'sin módulo');
    raise exception 'FALLO: creó una actividad sin el módulo comprado';
  exception when others then
    if sqlerrm like 'FALLO:%' then raise; end if;
  end;
end $$;
reset role;

-- Una cuenta suspendida, o sin el módulo Landings, no atiende sus landings públicas
update public.cuentas set activa = false, modulos = default where id = current_setting('t.y')::bigint;
set local role anon;
do $$
begin
  begin
    perform public.landing_recibir(jsonb_build_object(
      'slug', 'prueba-aislamiento-y', 'answers', jsonb_build_object('n', 'Zoe Suspendida')));
    raise exception 'FALLO: la landing de una cuenta suspendida recibió un contacto';
  exception when others then
    if sqlerrm like 'FALLO:%' then raise; end if;
  end;
  if public.landing_publica('prueba-aislamiento-y') is not null then
    raise exception 'FALLO: la landing de una cuenta suspendida sigue publicada';
  end if;
  if jsonb_array_length(public.landing_productos('prueba-aislamiento-y')) <> 0 then
    raise exception 'FALLO: el carrito de una cuenta suspendida sigue ofreciendo productos';
  end if;
end $$;
reset role;

update public.cuentas
   set activa = true, modulos = '{panel,clientes,oportunidades,pedidos,actividades,productos,ventas,etiquetas,auditoria}'
 where id = current_setting('t.y')::bigint;
set local role anon;
do $$
begin
  if public.landing_publica('prueba-aislamiento-y') is not null then
    raise exception 'FALLO: una cuenta sin el módulo Landings sigue publicando';
  end if;
end $$;
reset role;

-- ----------------------------------------------------------------------------
-- 4) Reglas de usuarios por cuenta
-- ----------------------------------------------------------------------------
do $$
declare y bigint := current_setting('t.y')::bigint;
begin
  -- máximo de usuarios activos: Y ya tiene 1 y el máximo es 1
  update public.cuentas set max_usuarios = 1 where id = y;
  begin
    insert into auth.users (id, aud, role, email) values ('00000000-0000-0000-0000-0000000000aa', 'authenticated', 'authenticated', 'extra-y@prueba.invalid');
    insert into public.usuarios (id, nombre, apellido, email, rol, cuenta_id)
      values ('00000000-0000-0000-0000-0000000000aa', 'Extra', 'Y', 'extra-y@prueba.invalid', 'vendedor', y);
    raise exception 'FALLO: se superó el máximo de usuarios de la cuenta';
  exception when others then
    if sqlerrm like 'FALLO:%' then raise; end if;
  end;
  update public.cuentas set max_usuarios = null where id = y;

  -- el último administrador de la cuenta no se puede dar de baja (aunque otras cuentas tengan)
  begin
    update public.usuarios set activo = false where id = current_setting('t.ay')::uuid;
    raise exception 'FALLO: se dio de baja al único administrador de la cuenta Y';
  exception when others then
    if sqlerrm like 'FALLO:%' then raise; end if;
  end;

  -- sin RLS (como las funciones SECURITY DEFINER) un pedido tampoco mezcla productos de otra cuenta
  begin
    insert into public.pedidos (cliente_id, origen, tipo_entrega, productos)
      values (
        current_setting('t.c_y')::bigint, 'manual', 'retiro',
        jsonb_build_array(jsonb_build_object('producto_id', current_setting('t.p_x')::bigint, 'cantidad', 1))
      );
    raise exception 'FALLO: un pedido de Y aceptó un producto de X';
  exception when others then
    if sqlerrm like 'FALLO:%' then raise; end if;
  end;

  -- los canales de sistema son por cuenta: cada una tiene el suyo
  if (select count(*) from public.canales where clave = 'landing' and cuenta_id in (current_setting('t.x')::bigint, y)) <> 2 then
    raise exception 'FALLO: cada cuenta debe tener su canal Landing';
  end if;
end $$;

-- Sin sesión (clave de servicio, scripts) y con varias cuentas, un usuario nuevo tiene que decir su cuenta
select set_config('request.jwt.claim.sub', '', true);
do $$
begin
  begin
    insert into auth.users (id, aud, role, email)
      values ('00000000-0000-0000-0000-0000000000bb', 'authenticated', 'authenticated', 'sin-cuenta@prueba.invalid');
    insert into public.usuarios (id, nombre, apellido, email, rol)
      values ('00000000-0000-0000-0000-0000000000bb', 'Sin', 'Cuenta', 'sin-cuenta@prueba.invalid', 'vendedor');
    raise exception 'FALLO: se creó un usuario sin cuenta habiendo varias cuentas';
  exception when others then
    if sqlerrm like 'FALLO:%' then raise; end if;
  end;
end $$;

-- ----------------------------------------------------------------------------
-- 5) Landings públicas (sin sesión): cada una lee y escribe en SU cuenta
-- ----------------------------------------------------------------------------
update public.cuentas set modulos = default where id = current_setting('t.y')::bigint;
set local role anon;
do $$
declare
  r jsonb;
  c_y_antes int; c_x_antes int; n int;
begin
  begin
    perform public.mi_cuenta();
    raise exception 'FALLO: anon puede ejecutar mi_cuenta()';
  exception when others then
    if sqlerrm like 'FALLO:%' then raise; end if;
  end;

  -- un visitante de la landing de Y con el MISMO email que un cliente de X
  r := public.landing_recibir(jsonb_build_object(
    'slug', 'prueba-aislamiento-y',
    'answers', jsonb_build_object('n', 'Carla Visitante', 'e', 'compartido@prueba.invalid')
  ));
  if r ->> 'ok' is distinct from 'true' then raise exception 'FALLO: landing_recibir no respondió ok'; end if;

  -- el catálogo del carrito es el de la cuenta de la landing
  r := public.landing_productos('prueba-aislamiento-y');
  if jsonb_array_length(r) <> 1 or r -> 0 ->> 'nombre' <> 'Producto Y' then
    raise exception 'FALLO: el carrito de Y muestra productos de otra cuenta: %', r;
  end if;

  -- pedir un producto de otra cuenta desde la landing de Y se rechaza
  begin
    perform public.landing_recibir(jsonb_build_object(
      'slug', 'prueba-aislamiento-y',
      'answers', jsonb_build_object('n', 'Dario Pedido', 'e', 'dario@prueba.invalid'),
      'lineas', jsonb_build_array(jsonb_build_object('producto_id', current_setting('t.p_x')::bigint, 'cantidad', 1))
    ));
    raise exception 'FALLO: la landing de Y aceptó un producto de X';
  exception when others then
    if sqlerrm like 'FALLO:%' then raise; end if;
  end;

  -- y uno propio se acepta
  r := public.landing_recibir(jsonb_build_object(
    'slug', 'prueba-aislamiento-y',
    'answers', jsonb_build_object('n', 'Eva Pedido', 'e', 'eva@prueba.invalid'),
    'lineas', jsonb_build_array(jsonb_build_object('producto_id', current_setting('t.p_y')::bigint, 'cantidad', 3))
  ));
  if r ->> 'pedido_id' is null then raise exception 'FALLO: el pedido propio de la landing no se creó'; end if;
end $$;
reset role;

do $$
declare x bigint := current_setting('t.x')::bigint; y bigint := current_setting('t.y')::bigint; n int;
begin
  -- Carla quedó como cliente NUEVO de Y; el cliente de X no se tocó
  if not exists (select 1 from public.clientes where nombre = 'Carla' and cuenta_id = y) then
    raise exception 'FALLO: el visitante de la landing de Y no quedó en la cuenta Y';
  end if;
  select count(*) into n from public.clientes where cuenta_id = x and nombre = 'Carla';
  if n <> 0 then raise exception 'FALLO: el visitante de Y se mezcló con un cliente de X'; end if;
  if (select count(*) from public.actividades where cuenta_id = x and titulo like '%Landing Y%') <> 0 then
    raise exception 'FALLO: la landing de Y escribió actividades en la cuenta X';
  end if;
  -- el pedido y su envío quedaron en Y
  if (select count(*) from public.pedidos p where p.cuenta_id = y and p.origen = 'landing') <> 1 then
    raise exception 'FALLO: el pedido de la landing no quedó en la cuenta Y';
  end if;
  if (select count(*) from public.landing_envios where cuenta_id = y) < 2 then
    raise exception 'FALLO: los envíos de la landing no quedaron en la cuenta Y';
  end if;
  -- entregarlo crea la venta en Y, con el canal Landing de Y
  perform public.pedido_cambiar_estado(
    (select id from public.pedidos where cuenta_id = y and origen = 'landing'), 'entregado');
  if not exists (
    select 1 from public.oportunidades o
    join public.canales ca on ca.id = o.canal_id
    where o.cuenta_id = y and o.pedido_id is not null and ca.cuenta_id = y and ca.clave = 'landing'
  ) then
    raise exception 'FALLO: la venta del pedido no quedó en la cuenta Y con su canal';
  end if;
  -- la auditoría de lo que hizo la landing quedó en Y
  if (select count(*) from public.auditoria where cuenta_id = x and origen like '%Landing Y%') <> 0 then
    raise exception 'FALLO: auditoría de la landing de Y en la cuenta X';
  end if;
end $$;

-- Otra persona escribe con el MISMO email de Carla: se suma a su ficha (no se duplica), pero lo que
-- dejó en el envío (nombre, email) no se pierde: queda en la nota para poder contactarla
set local role anon;
do $$
declare r jsonb;
begin
  r := public.landing_recibir(jsonb_build_object(
    'slug', 'prueba-aislamiento-y',
    'answers', jsonb_build_object('n', 'Marcos Otra Persona', 'e', 'compartido@prueba.invalid')
  ));
  if r ->> 'ok' is distinct from 'true' then raise exception 'FALLO: el envío con un email ya cargado no respondió ok'; end if;
end $$;
reset role;

do $$
declare y bigint := current_setting('t.y')::bigint; n int; v_nota text;
begin
  select count(*) into n from public.clientes where cuenta_id = y and lower(email) = 'compartido@prueba.invalid';
  if n <> 1 then raise exception 'FALLO: el mismo email creó % clientes en Y (debía sumarse a uno)', n; end if;
  select a.descripcion into v_nota
  from public.actividades a
  join public.clientes c on c.id = a.cliente_id
  where a.cuenta_id = y and a.tipo = 'nota' and c.nombre = 'Carla'
    and a.descripcion like '%Marcos Otra Persona%'
  order by a.id desc limit 1;
  if v_nota is null then
    raise exception 'FALLO: los datos del envío que se sumó a un cliente existente no quedaron en la nota';
  end if;
  if v_nota not like '%coincidió con un cliente ya cargado%' or v_nota not like '%Datos que dejó en el envío:%' then
    raise exception 'FALLO: la nota del envío fusionado no avisa que coincidió ni lista los datos: %', v_nota;
  end if;
  -- el cliente existente conserva sus datos
  if (select nombre || ' ' || coalesce(apellido, '') from public.clientes
      where cuenta_id = y and lower(email) = 'compartido@prueba.invalid') <> 'Carla Visitante' then
    raise exception 'FALLO: el envío fusionado pisó los datos del cliente existente';
  end if;
end $$;

-- Sin sesión (clave de servicio, psql) la auditoría queda en la cuenta de la propia fila
select set_config('request.jwt.claim.sub', '', true);
do $$
declare x bigint := current_setting('t.x')::bigint;
begin
  delete from public.clientes where id = current_setting('t.c_x2')::bigint;
  if exists (
    select 1 from public.auditoria
    where cuenta_id <> x and (descripcion like '%Borrable%' or descripcion = 'tarea-del-borrable')
  ) then
    raise exception 'FALLO: la auditoría de un borrado sin sesión quedó en otra cuenta';
  end if;
  if not exists (
    select 1 from public.auditoria where cuenta_id = x and accion = 'eliminar' and descripcion like '%Borrable%'
  ) then
    raise exception 'FALLO: la auditoría del borrado no quedó en la cuenta de X';
  end if;
end $$;

-- Alta completa de una cuenta en una transacción: cuenta + canales + titular, o nada
do $$
declare
  n_antes int; n_despues int; r public.cuentas; u_nuevo uuid := gen_random_uuid();
begin
  select count(*) into n_antes from public.cuentas;
  -- Falla al final (el titular ya existe): no puede quedar la cuenta ni sus canales
  begin
    perform public.cuenta_alta('Cuenta Atómica', array['panel'], 3, current_setting('t.ay')::uuid, 'atomica@prueba.invalid', 'At', 'Omica');
    raise exception 'FALLO: cuenta_alta aceptó un titular repetido';
  exception when others then
    if sqlerrm like 'FALLO:%' then raise; end if;
  end;
  select count(*) into n_despues from public.cuentas;
  if n_antes <> n_despues or exists (
    select 1 from public.canales ca join public.cuentas cu on cu.id = ca.cuenta_id where cu.nombre = 'Cuenta Atómica'
  ) then
    raise exception 'FALLO: cuenta_alta dejó datos a medias';
  end if;

  insert into auth.users (id, aud, role, email)
    values (u_nuevo, 'authenticated', 'authenticated', 'buena@prueba.invalid');
  r := public.cuenta_alta('Cuenta Buena', array['panel', 'clientes'], null, u_nuevo, 'buena@prueba.invalid', 'Bu', 'Ena');
  if (select count(*) from public.canales where cuenta_id = r.id) <> 10 then
    raise exception 'FALLO: faltan los canales de sistema de la cuenta nueva';
  end if;
  if not exists (select 1 from public.usuarios where id = u_nuevo and cuenta_id = r.id and rol = 'administrador') then
    raise exception 'FALLO: falta el administrador titular de la cuenta nueva';
  end if;
  if r.modulos <> array['panel', 'clientes'] then
    raise exception 'FALLO: los módulos de la cuenta nueva no son los pedidos';
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- 6) Quién puede ejecutar qué: una función nueva no queda abierta por olvido
-- ----------------------------------------------------------------------------
do $$
declare
  f record;
  -- Lo único que un visitante sin sesión puede llamar
  anon_ok text[] := array['landing_publica', 'landing_recibir', 'landing_productos', 'landing_pedido'];
  -- Lo que la app llama con sesión (RPC) y lo que usan las políticas como el propio usuario
  auth_ok text[] := array[
    'landing_publica', 'landing_recibir', 'landing_productos', 'landing_pedido',
    'usuario_activo', 'es_administrador', 'mi_cuenta', 'cuenta_principal', 'es_plataforma', 'cuenta_actual',
    'tiene_modulo', 'pedido_cambiar_estado', 'landing_publicar', 'landing_despublicar',
    'asistente_consumir', 'clave_cambiada',
    'panel_indicadores', 'panel_ventas_por_mes', 'panel_embudo', 'panel_pedidos', 'recordatorios_conteo',
    'reprogramar_actividades', 'cambiar_responsables_actividades', 'landing_estadisticas', 'landings_indicadores',
    'ventas_reporte', 'armar_lineas', 'normalizar_busqueda', 'clientes_marcar_acepta_whatsapp', 'stock_configurar', 'stock_registrar', 'stock_cargar', 'stock_resumen_general',
    'stock_recontar', 'whatsapp_mensajes_leer', 'whatsapp_mensajes_guardar', 'cuenta_marca_guardar',
    'objetivos_avance', 'objetivos_puntaje', 'objetivos_historial', 'objetivos_cargar', 'objetivo_cambiar',
    'objetivo_dar_de_baja', 'whatsapp_bandejas', 'whatsapp_bandejas_cargadas', 'whatsapp_bandeja_guardar'
  ];
begin
  for f in
    select p.proname, n.nspname,
           has_function_privilege('anon', p.oid, 'execute') as anon,
           has_function_privilege('authenticated', p.oid, 'execute') as autenticado
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'privado')
  loop
    if f.anon and not (f.nspname = 'public' and f.proname = any (anon_ok)) then
      raise exception 'FALLO: anon puede ejecutar %.%', f.nspname, f.proname;
    end if;
    if f.autenticado and not (f.nspname = 'public' and f.proname = any (auth_ok)) then
      raise exception 'FALLO: authenticated puede ejecutar %.%', f.nspname, f.proname;
    end if;
  end loop;

  -- Una función creada de acá en más nace cerrada: solo su dueño y service_role
  create function public.zz_prueba_privilegios() returns int language sql as 'select 1';
  if has_function_privilege('anon', 'public.zz_prueba_privilegios()', 'execute')
     or has_function_privilege('authenticated', 'public.zz_prueba_privilegios()', 'execute') then
    raise exception 'FALLO: una función nueva nace ejecutable por anon o authenticated';
  end if;
  drop function public.zz_prueba_privilegios();
end $$;

-- ----------------------------------------------------------------------------
-- 7) Topes contra abuso en las landings públicas
-- ----------------------------------------------------------------------------
-- Visitas: una misma conexión suma hasta 30 por día en cada landing
select set_config('request.headers', '{"cf-connecting-ip":"203.0.113.7"}', true);
set local role anon;
do $$
declare i int;
begin
  for i in 1..40 loop
    perform public.landing_recibir(jsonb_build_object('slug', 'prueba-aislamiento-y', 'event', 'visit'));
  end loop;
end $$;
reset role;
do $$
declare n bigint;
begin
  select coalesce(sum(visitas), 0) into n from public.landing_visitas where landing_id = current_setting('t.l_y')::bigint;
  if n <> 30 then raise exception 'FALLO: una misma conexión sumó % visitas en el día (el tope es 30)', n; end if;
end $$;

-- Otra conexión sí cuenta
select set_config('request.headers', '{"cf-connecting-ip":"203.0.113.8"}', true);
set local role anon;
do $$
begin
  perform public.landing_recibir(jsonb_build_object('slug', 'prueba-aislamiento-y', 'event', 'visit'));
end $$;
reset role;
do $$
declare n bigint;
begin
  select coalesce(sum(visitas), 0) into n from public.landing_visitas where landing_id = current_setting('t.l_y')::bigint;
  if n <> 31 then raise exception 'FALLO: la visita de otra conexión no se contó (hay %)', n; end if;
end $$;

-- Envíos: con el tope por hora de la landing agotado se rechazan (formulario y pedido)
insert into privado.limites (clave, n, vence)
values ('envio:landing:' || current_setting('t.l_y'), 300, now() + interval '1 hour')
on conflict (clave) do update set n = 300, vence = now() + interval '1 hour';
select set_config('request.headers', '{"cf-connecting-ip":"203.0.113.9"}', true);
set local role anon;
do $$
begin
  begin
    perform public.landing_recibir(jsonb_build_object(
      'slug', 'prueba-aislamiento-y', 'answers', jsonb_build_object('n', 'Fran Tope', 'e', 'fran@prueba.invalid')));
    raise exception 'FALLO: la landing aceptó un envío con el tope por hora agotado';
  exception when others then
    if sqlerrm like 'FALLO:%' then raise; end if;
    if sqlerrm <> 'rate_limited' then raise exception 'FALLO: error inesperado en el envío: %', sqlerrm; end if;
  end;
  begin
    perform public.landing_pedido(jsonb_build_object('slug', 'prueba-aislamiento-y'));
    raise exception 'FALLO: landing_pedido aceptó un pedido con el tope por hora agotado';
  exception when others then
    if sqlerrm like 'FALLO:%' then raise; end if;
    if sqlerrm not like 'Recibimos muchos pedidos%' then raise exception 'FALLO: error inesperado en el pedido: %', sqlerrm; end if;
  end;
  -- Una landing que no existe sigue dando el error de siempre (no gasta cupo)
  begin
    perform public.landing_recibir(jsonb_build_object('slug', 'no-existe-esta-landing', 'answers', jsonb_build_object('n', 'X')));
    raise exception 'FALLO: una landing inexistente aceptó un envío';
  exception when others then
    if sqlerrm like 'FALLO:%' then raise; end if;
    if sqlerrm <> 'not_found' then raise exception 'FALLO: error inesperado en landing inexistente: %', sqlerrm; end if;
  end;
end $$;
reset role;

-- Y con el tope por día de la CUENTA agotado
delete from privado.limites where clave like 'envio:%';
insert into privado.limites (clave, n, vence)
values ('envio:cuenta:' || current_setting('t.y'), 2000, now() + interval '1 day');
set local role anon;
do $$
begin
  begin
    perform public.landing_recibir(jsonb_build_object(
      'slug', 'prueba-aislamiento-y', 'answers', jsonb_build_object('n', 'Gus Tope', 'e', 'gus@prueba.invalid')));
    raise exception 'FALLO: la landing aceptó un envío con el tope por día de la cuenta agotado';
  exception when others then
    if sqlerrm like 'FALLO:%' then raise; end if;
    if sqlerrm <> 'rate_limited' then raise exception 'FALLO: error inesperado en el tope de cuenta: %', sqlerrm; end if;
  end;
end $$;
reset role;

-- Sin topes agotados un envío normal sigue entrando (regresión)
delete from privado.limites where clave like 'envio:%';
select set_config('request.headers', '{"cf-connecting-ip":"203.0.113.10"}', true);
set local role anon;
do $$
declare r jsonb;
begin
  r := public.landing_recibir(jsonb_build_object(
    'slug', 'prueba-aislamiento-y', 'answers', jsonb_build_object('n', 'Hugo Normal', 'e', 'hugo@prueba.invalid')));
  if r ->> 'ok' is distinct from 'true' then raise exception 'FALLO: un envío normal dejó de funcionar'; end if;
end $$;
reset role;
do $$
begin
  if not exists (select 1 from public.clientes where nombre = 'Hugo' and cuenta_id = current_setting('t.y')::bigint) then
    raise exception 'FALLO: el envío normal no creó el cliente';
  end if;
end $$;
select set_config('request.headers', '', true);

-- ----------------------------------------------------------------------------
-- 8) Cupo del asistente de IA
-- ----------------------------------------------------------------------------
select set_config('request.jwt.claim.sub', current_setting('t.ay'), true);
set local role authenticated;
do $$
declare i int;
begin
  for i in 1..30 loop
    if not public.asistente_consumir() then
      raise exception 'FALLO: la consulta % del asistente se rechazó antes del tope', i;
    end if;
  end loop;
  if public.asistente_consumir() then
    raise exception 'FALLO: el asistente no frenó la consulta 31 de la misma persona';
  end if;
end $$;
reset role;

-- El tope por cuenta alcanza a todas sus personas
insert into privado.limites (clave, n, vence)
values ('asistente:cuenta:' || current_setting('t.x'), 1000, now() + interval '1 day');
select set_config('request.jwt.claim.sub', current_setting('t.ax'), true);
set local role authenticated;
do $$
begin
  if public.asistente_consumir() then
    raise exception 'FALLO: el asistente no frenó con el cupo diario de la cuenta agotado';
  end if;
end $$;
reset role;

-- Sin sesión no se consume ni se ejecuta
set local role anon;
do $$
begin
  begin
    perform public.asistente_consumir();
    raise exception 'FALLO: anon puede consumir cupo del asistente';
  exception when others then
    if sqlerrm like 'FALLO:%' then raise; end if;
  end;
end $$;
reset role;

-- ----------------------------------------------------------------------------
-- 9) Cambio de clave obligatorio
-- ----------------------------------------------------------------------------
update public.usuarios set debe_cambiar_clave = true
 where id in (current_setting('t.ay')::uuid, current_setting('t.vx')::uuid);
select set_config('request.jwt.claim.sub', current_setting('t.ay'), true);
set local role authenticated;
do $$
begin
  -- No puede limpiar la marca por su cuenta (el permiso de columna es solo nombre y apellido)
  begin
    update public.usuarios set debe_cambiar_clave = false where id = current_setting('t.ay')::uuid;
    raise exception 'FALLO: una persona pudo limpiar su marca de cambio de clave sin clave_cambiada()';
  exception when others then
    if sqlerrm like 'FALLO:%' then raise; end if;
  end;
  -- Ni marcarle la clave a otra persona
  begin
    update public.usuarios set debe_cambiar_clave = true where id = current_setting('t.ay')::uuid;
    raise exception 'FALLO: una persona pudo escribir debe_cambiar_clave';
  exception when others then
    if sqlerrm like 'FALLO:%' then raise; end if;
  end;
  perform public.clave_cambiada();
end $$;
reset role;
do $$
begin
  if (select debe_cambiar_clave from public.usuarios where id = current_setting('t.ay')::uuid) then
    raise exception 'FALLO: clave_cambiada() no limpió la marca de quien la llamó';
  end if;
  if not (select debe_cambiar_clave from public.usuarios where id = current_setting('t.vx')::uuid) then
    raise exception 'FALLO: clave_cambiada() limpió la marca de otra persona';
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- 10) Prueba gratis: la cuenta se corta sola al vencer
-- ----------------------------------------------------------------------------
do $$
declare
  u uuid := gen_random_uuid();
  u_paga uuid := gen_random_uuid();
  r public.cuentas;
  v_json jsonb := '{"form":{"fields":[{"id":"n","type":"text","target":"full_name","label":"Nombre","required":true}],"consent":{"enabled":false}},"carrito":{"activo":false}}'::jsonb;
begin
  -- La Edge Function `cuentas` da de alta con la clave de servicio: tiene que poder ejecutar
  -- cuenta_alta, y el resto no. La versión de 7 argumentos ya no puede existir: con las dos
  -- sobrecargas la llamada por nombre desde PostgREST sería ambigua.
  if not has_function_privilege('service_role', 'public.cuenta_alta(text, text[], integer, uuid, text, text, text, integer)', 'execute') then
    raise exception 'FALLO: service_role no puede ejecutar cuenta_alta: la función cuentas no podría dar de alta';
  end if;
  if has_function_privilege('anon', 'public.cuenta_alta(text, text[], integer, uuid, text, text, text, integer)', 'execute')
     or has_function_privilege('authenticated', 'public.cuenta_alta(text, text[], integer, uuid, text, text, text, integer)', 'execute') then
    raise exception 'FALLO: cuenta_alta quedó abierta a anon o a authenticated';
  end if;
  if to_regprocedure('public.cuenta_alta(text, text[], integer, uuid, text, text, text)') is not null then
    raise exception 'FALLO: quedó la versión vieja de cuenta_alta (7 argumentos): la llamada por nombre sería ambigua';
  end if;

  insert into auth.users (id, aud, role, email) values
    (u, 'authenticated', 'authenticated', 'prueba-gratis@prueba.invalid'),
    (u_paga, 'authenticated', 'authenticated', 'cuenta-paga@prueba.invalid');

  -- Con días de prueba la cuenta nace con su vencimiento (3 días desde ahora)
  r := public.cuenta_alta('Cuenta de prueba gratis', array['panel', 'clientes', 'landings'], 2, u,
                          'prueba-gratis@prueba.invalid', 'Pru', 'Eba', 3);
  if r.prueba_hasta is null
     or r.prueba_hasta < now() + interval '2 days 23 hours'
     or r.prueba_hasta > now() + interval '3 days 1 hour' then
    raise exception 'FALLO: la cuenta de prueba no nació con 3 días de vencimiento (%)', r.prueba_hasta;
  end if;
  perform set_config('t.pr', r.id::text, true);
  perform set_config('t.pru', u::text, true);
  insert into public.landings (cuenta_id, nombre, slug, estado, borrador, publicada)
    values (r.id, 'Landing de prueba gratis', 'prueba-gratis-vence', 'publicada', v_json, v_json);

  -- Sin días de prueba (como siempre) la cuenta no vence nunca
  r := public.cuenta_alta('Cuenta paga sin prueba', array['panel'], 2, u_paga, 'cuenta-paga@prueba.invalid', 'Pa', 'Ga');
  if r.prueba_hasta is not null then
    raise exception 'FALLO: una cuenta dada de alta sin prueba nació con vencimiento';
  end if;
  perform set_config('t.paga', r.id::text, true);
  perform set_config('t.upaga', u_paga::text, true);

  -- Días inválidos
  begin
    perform public.cuenta_alta('Cuenta mala cero', array['panel'], 1, gen_random_uuid(), 'x0@prueba.invalid', 'X', 'Y', 0);
    raise exception 'FALLO: cuenta_alta aceptó 0 días de prueba';
  exception when others then
    if sqlerrm like 'FALLO:%' then raise; end if;
  end;
  begin
    perform public.cuenta_alta('Cuenta mala 61', array['panel'], 1, gen_random_uuid(), 'x61@prueba.invalid', 'X', 'Y', 61);
    raise exception 'FALLO: cuenta_alta aceptó 61 días de prueba';
  exception when others then
    if sqlerrm like 'FALLO:%' then raise; end if;
  end;
end $$;

-- Dentro de la prueba todo funciona
select set_config('request.jwt.claim.sub', current_setting('t.pru'), true);
set local role authenticated;
do $$
declare v_id bigint;
begin
  if not public.usuario_activo() then raise exception 'FALLO: una prueba vigente no está activa'; end if;
  if not public.es_administrador() then raise exception 'FALLO: el titular de una prueba vigente no es administrador'; end if;
  if not public.tiene_modulo('clientes') then raise exception 'FALLO: una prueba vigente no tiene su módulo'; end if;
  insert into public.clientes (tipo, nombre, apellido) values ('persona', 'Dentro', 'DeLaPrueba') returning id into v_id;
  if (select count(*) from public.clientes) <> 1 then raise exception 'FALLO: la prueba vigente no ve su cliente'; end if;
end $$;
reset role;
set local role anon;
do $$
begin
  if public.landing_publica('prueba-gratis-vence') is null then
    raise exception 'FALLO: la landing de una prueba vigente no se publica';
  end if;
end $$;
reset role;

-- Vencida: se corta sola, sin que nadie toque nada
update public.cuentas set prueba_hasta = now() - interval '1 minute' where id = current_setting('t.pr')::bigint;
select set_config('request.jwt.claim.sub', current_setting('t.pru'), true);
set local role authenticated;
do $$
declare n int;
begin
  if public.usuario_activo() then raise exception 'FALLO: una prueba vencida sigue activa'; end if;
  if public.es_administrador() then raise exception 'FALLO: el titular de una prueba vencida sigue siendo administrador'; end if;
  if public.tiene_modulo('clientes') then raise exception 'FALLO: una prueba vencida sigue teniendo módulos'; end if;
  select count(*) into n from public.clientes;
  if n <> 0 then raise exception 'FALLO: una prueba vencida sigue viendo clientes (%)', n; end if;
  begin
    insert into public.clientes (tipo, nombre, apellido) values ('persona', 'Despues', 'DelCorte');
    raise exception 'FALLO: una prueba vencida creó un cliente';
  exception when others then
    if sqlerrm like 'FALLO:%' then raise; end if;
  end;
  -- Sí puede leer su propia cuenta y su perfil: la pantalla «Tu prueba terminó» los necesita
  if (select count(*) from public.cuentas where prueba_hasta is not null and prueba_hasta <= now()) <> 1 then
    raise exception 'FALLO: una prueba vencida no puede leer su propia cuenta';
  end if;
  if (select count(*) from public.usuarios) <> 1 then
    raise exception 'FALLO: una prueba vencida no puede leer su propio perfil';
  end if;
end $$;
reset role;
-- Sus landings públicas dejan de atender
set local role anon;
do $$
begin
  if public.landing_publica('prueba-gratis-vence') is not null then
    raise exception 'FALLO: la landing de una prueba vencida sigue publicada';
  end if;
  begin
    perform public.landing_recibir(jsonb_build_object('slug', 'prueba-gratis-vence', 'answers', jsonb_build_object('n', 'Tarde Llegada')));
    raise exception 'FALLO: la landing de una prueba vencida recibió un contacto';
  exception when others then
    if sqlerrm like 'FALLO:%' then raise; end if;
  end;
end $$;
reset role;

-- Otra cuenta no se entera
select set_config('request.jwt.claim.sub', current_setting('t.upaga'), true);
set local role authenticated;
do $$
begin
  if not public.usuario_activo() then raise exception 'FALLO: el vencimiento de una prueba afectó a otra cuenta'; end if;
end $$;
reset role;

-- La plataforma puede darle más días: vuelve a funcionar
update public.cuentas set prueba_hasta = now() + interval '3 days' where id = current_setting('t.pr')::bigint;
select set_config('request.jwt.claim.sub', current_setting('t.pru'), true);
set local role authenticated;
do $$
begin
  if not public.usuario_activo() or not public.tiene_modulo('clientes') then
    raise exception 'FALLO: una prueba extendida no volvió a funcionar';
  end if;
end $$;
reset role;

-- ...o pasarla a cuenta paga (sin vencimiento): ya no se corta nunca
update public.cuentas set prueba_hasta = null where id = current_setting('t.pr')::bigint;
select set_config('request.jwt.claim.sub', current_setting('t.pru'), true);
set local role authenticated;
do $$
begin
  if not public.usuario_activo() or not public.tiene_modulo('clientes') then
    raise exception 'FALLO: una prueba pasada a cuenta paga no funciona';
  end if;
end $$;
reset role;

-- Suspender sigue cortando aunque la prueba no haya vencido
update public.cuentas set activa = false, prueba_hasta = now() + interval '3 days' where id = current_setting('t.pr')::bigint;
select set_config('request.jwt.claim.sub', current_setting('t.pru'), true);
set local role authenticated;
do $$
begin
  if public.usuario_activo() then raise exception 'FALLO: una cuenta suspendida con prueba vigente sigue activa'; end if;
end $$;
reset role;

-- ----------------------------------------------------------------------------
-- 9) WhatsApp por Kapso (20261201100000): entregas sin duplicar y registro atómico
-- ----------------------------------------------------------------------------
-- Sin sesión, como la clave de servicio: las secciones anteriores dejan un usuario en `sub`
select set_config('request.jwt.claim.sub', '', true);
do $$
declare
  a bigint; b bigint; u uuid := gen_random_uuid();
  r jsonb; r2 jsonb; r3 jsonb; rb jsonb; n int; viejas int;
begin
  insert into public.cuentas (nombre) values ('Kapso A') returning id into a;
  insert into public.cuentas (nombre) values ('Kapso B') returning id into b;
  perform public.cuenta_sembrar(a);
  perform public.cuenta_sembrar(b);
  insert into auth.users (id, aud, role, email) values (u, 'authenticated', 'authenticated', 'admin-kapso-a@prueba.invalid');
  insert into public.usuarios (id, nombre, apellido, email, rol, cuenta_id, modulos, plataforma)
    values (u, 'Admin', 'KapsoA', 'admin-kapso-a@prueba.invalid', 'administrador', a, '{}', false);
  perform set_config('t.kpu', u::text, true);
  perform set_config('t.kpa', a::text, true);

  -- Permisos: solo service_role
  if has_table_privilege('anon', 'public.kapso_entregas', 'select')
     or has_table_privilege('authenticated', 'public.kapso_entregas', 'select')
     or has_table_privilege('authenticated', 'public.kapso_entregas', 'insert') then
    raise exception 'FALLO: anon o authenticated acceden a kapso_entregas';
  end if;
  if not has_table_privilege('service_role', 'public.kapso_entregas', 'insert') then
    raise exception 'FALLO: service_role no puede escribir kapso_entregas';
  end if;
  if has_column_privilege('authenticated', 'public.whatsapp_numeros', 'webhook_secreto', 'select') then
    raise exception 'FALLO: authenticated puede leer el secreto del webhook';
  end if;
  if not has_function_privilege('service_role', 'public.kapso_entrega_registrar(text, text, bigint)', 'execute')
     or not has_function_privilege('service_role', 'public.kapso_registrar_mensaje(bigint, text, text, text, text, timestamptz)', 'execute')
     or not has_function_privilege('service_role', 'public.kapso_entregas_limpiar()', 'execute')
     or not has_function_privilege('service_role', 'public.whatsapp_numero_cuenta(text)', 'execute') then
    raise exception 'FALLO: service_role no puede ejecutar las funciones de Kapso';
  end if;
  if has_function_privilege('anon', 'public.kapso_registrar_mensaje(bigint, text, text, text, text, timestamptz)', 'execute')
     or has_function_privilege('authenticated', 'public.kapso_registrar_mensaje(bigint, text, text, text, text, timestamptz)', 'execute')
     or has_function_privilege('authenticated', 'public.kapso_entrega_registrar(text, text, bigint)', 'execute')
     or has_function_privilege('authenticated', 'public.whatsapp_numero_cuenta(text)', 'execute') then
    raise exception 'FALLO: anon o authenticated ejecutan funciones de Kapso';
  end if;

  -- Entregas: la primera vez true, la repetida false
  if not public.kapso_entrega_registrar('prueba-k-1', 'whatsapp.message.received', a) then
    raise exception 'FALLO: una entrega nueva no se registró como nueva';
  end if;
  if public.kapso_entrega_registrar('prueba-k-1', 'whatsapp.message.received', a) then
    raise exception 'FALLO: una entrega repetida se registró como nueva';
  end if;
  if not public.kapso_entrega_registrar('prueba-k-2', 'whatsapp.message.received') then
    raise exception 'FALLO: una entrega con otra clave (y sin cuenta) no se registró';
  end if;

  -- Limpieza: borra lo de más de 30 días y deja lo reciente
  insert into public.kapso_entregas (idempotency_key, evento, recibida_en)
    values ('prueba-k-vieja', 'x', now() - interval '31 days');
  viejas := public.kapso_entregas_limpiar();
  if viejas < 1 or exists (select 1 from public.kapso_entregas where idempotency_key = 'prueba-k-vieja')
     or not exists (select 1 from public.kapso_entregas where idempotency_key = 'prueba-k-1') then
    raise exception 'FALLO: la limpieza de entregas no borró lo viejo o borró lo reciente';
  end if;

  -- Números: un phone_number_id activo pertenece a UNA cuenta
  insert into public.whatsapp_numeros (cuenta_id, kapso_numero_id, webhook_secreto) values (a, 'pn-prueba-1', 's1');
  begin
    insert into public.whatsapp_numeros (cuenta_id, kapso_numero_id, webhook_secreto) values (b, 'pn-prueba-1', 's2');
    raise exception 'FALLO: el mismo número de Kapso quedó activo en dos cuentas';
  exception when unique_violation then null;
  end;
  insert into public.whatsapp_numeros (cuenta_id, kapso_numero_id, webhook_secreto, activo)
    values (b, 'pn-prueba-1', 's2', false);   -- inactivo: permitido
  begin
    insert into public.whatsapp_numeros (cuenta_id, webhook_secreto) values (b, 's3');
    raise exception 'FALLO: un número activo sin kapso_numero_id';
  exception when check_violation then null;
  end;
  if public.whatsapp_numero_cuenta('pn-prueba-1') is distinct from a
     or public.whatsapp_numero_cuenta('pn-inexistente') is not null then
    raise exception 'FALLO: whatsapp_numero_cuenta no resuelve la cuenta por kapso_numero_id';
  end if;

  -- Registrar mensaje: crea el cliente en LA cuenta, con canal WhatsApp y el administrador
  r := public.kapso_registrar_mensaje(a, '5491155551234', 'Ana Prueba', 'hola', 'wamid.prueba.1', now());
  if (r ->> 'cliente_nuevo')::boolean is not true
     or not exists (
       select 1 from public.clientes c
       where c.id = (r ->> 'cliente_id')::bigint and c.cuenta_id = a and c.asignado_a = u and c.nombre = 'Ana Prueba'
         and c.canal_id = (select ca.id from public.canales ca where ca.cuenta_id = a and ca.clave = 'whatsapp')
     ) then
    raise exception 'FALLO: el primer mensaje no creó el cliente en la cuenta con canal WhatsApp';
  end if;
  -- Mismo teléfono escrito de otra forma (0 + área + 15): el mismo cliente
  r2 := public.kapso_registrar_mensaje(a, '011 15 5555-1234', 'Otro Nombre', 'chau', 'wamid.prueba.2', now());
  if (r2 ->> 'cliente_id') <> (r ->> 'cliente_id') or (r2 ->> 'cliente_nuevo')::boolean then
    raise exception 'FALLO: el mismo teléfono con otro formato creó un cliente duplicado';
  end if;
  -- Mismo mensaje repetido: no se guarda otra nota
  r3 := public.kapso_registrar_mensaje(a, '+54 9 11 5555 1234', 'Ana Prueba', 'hola', 'wamid.prueba.1', now());
  select count(*) into n from public.actividades where cliente_id = (r ->> 'cliente_id')::bigint and tipo = 'nota';
  if n <> 2 or (r3 ->> 'duplicado')::boolean is not true then
    raise exception 'FALLO: un mismo mensaje (wamid) se guardó dos veces (% notas)', n;
  end if;
  select count(*) into n from public.clientes where cuenta_id = a and telefono is not null
    and regexp_replace(telefono, '\D', '', 'g') like '%55551234';
  if n <> 1 then raise exception 'FALLO: hay % clientes con el mismo teléfono en la cuenta', n; end if;
  -- El mismo teléfono en OTRA cuenta es otro cliente (nada se comparte entre cuentas)
  rb := public.kapso_registrar_mensaje(b, '5491155551234', null, 'hola', 'wamid.prueba.1', now());
  if (rb ->> 'cliente_nuevo')::boolean is not true or (rb ->> 'cliente_id') = (r ->> 'cliente_id')
     or not exists (select 1 from public.clientes where id = (rb ->> 'cliente_id')::bigint and cuenta_id = b and nombre = 'Cliente WhatsApp')
     or not exists (select 1 from public.actividades where cliente_id = (rb ->> 'cliente_id')::bigint and cuenta_id = b) then
    raise exception 'FALLO: el mensaje de otra cuenta se mezcló con la primera (o su wamid se tomó como repetido)';
  end if;
  begin
    perform public.kapso_registrar_mensaje(a, 'abc', null, 'x', null, null);
    raise exception 'FALLO: se aceptó un teléfono inválido';
  exception when sqlstate '22023' then null;
  end;
end $$;

-- Con sesión (authenticated): solo ve los números de su cuenta, sin el secreto, y no puede llamar a Kapso
select set_config('request.jwt.claim.sub', current_setting('t.kpu'), true);
set local role authenticated;
do $$
begin
  if not exists (select 1 from public.whatsapp_numeros) or exists (
    select 1 from public.whatsapp_numeros where cuenta_id <> current_setting('t.kpa')::bigint
  ) then
    raise exception 'FALLO: whatsapp_numeros muestra números de otra cuenta (o ninguno)';
  end if;
  begin
    perform webhook_secreto from public.whatsapp_numeros;
    raise exception 'FALLO: authenticated leyó webhook_secreto';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.kapso_registrar_mensaje(current_setting('t.kpa')::bigint, '5491100000000', null, 'x', null, null);
    raise exception 'FALLO: authenticated ejecutó kapso_registrar_mensaje';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- ----------------------------------------------------------------------------
-- 10) Difusiones y bajas por WhatsApp (20261201110000)
-- ----------------------------------------------------------------------------
-- La sección 9 termina con la sesión de un usuario de Kapso A: se vuelve a «sin sesión» (clave de servicio)
select set_config('request.jwt.claim.sub', '', true);
do $$
declare
  a bigint := current_setting('t.kpa')::bigint;
  b bigint; ub uuid := gen_random_uuid();
  cli bigint; d_a bigint; d_b bigint; n int; et bigint; notas_antes int;
begin
  select id into b from public.cuentas where nombre = 'Kapso B';
  insert into auth.users (id, aud, role, email) values (ub, 'authenticated', 'authenticated', 'admin-kapso-b@prueba.invalid');
  insert into public.usuarios (id, nombre, apellido, email, rol, cuenta_id, modulos, plataforma)
    values (ub, 'Admin', 'KapsoB', 'admin-kapso-b@prueba.invalid', 'administrador', b, '{}', false);
  perform set_config('t.kpub', ub::text, true);
  -- Difusiones es un módulo por cuenta (20261202100000): se activa en Kapso A; Kapso B no lo tiene
  update public.cuentas set modulos = modulos || array['difusiones']::text[] where id = a;

  if has_table_privilege('anon', 'public.difusiones', 'select')
     or has_table_privilege('authenticated', 'public.difusiones', 'insert')
     or has_table_privilege('authenticated', 'public.difusion_destinatarios', 'update')
     or has_function_privilege('authenticated', 'public.kapso_marcar_baja(bigint, text)', 'execute')
     or has_function_privilege('anon', 'public.kapso_marcar_baja(bigint, text)', 'execute')
     or not has_function_privilege('service_role', 'public.kapso_marcar_baja(bigint, text)', 'execute') then
    raise exception 'FALLO: permisos de difusiones o kapso_marcar_baja incorrectos';
  end if;

  insert into public.difusiones (cuenta_id, nombre, kapso_broadcast_id, plantilla_id, plantilla_nombre)
    values (a, 'Difusión A', 'bc-prueba-a', 'tpl', 'promo_navidad') returning id into d_a;
  insert into public.difusiones (cuenta_id, nombre, kapso_broadcast_id, plantilla_id) values (b, 'Difusión B', 'bc-prueba-b', 'tpl') returning id into d_b;
  select id into cli from public.clientes where cuenta_id = a and telefono = '+5491155551234';
  insert into public.difusion_destinatarios (difusion_id, cuenta_id, cliente_id, telefono) values (d_a, a, cli, '+5491155551234');
  begin
    -- un destinatario de la cuenta B en una difusión de la cuenta A
    insert into public.difusion_destinatarios (difusion_id, cuenta_id, cliente_id, telefono) values (d_a, b, null, '+5491100000000');
    raise exception 'FALLO: un destinatario de otra cuenta entró en una difusión ajena';
  exception when sqlstate '23503' then null;
  end;

  -- Baja: etiqueta creada en la cuenta, sumada sin pisar las existentes, una sola nota
  insert into public.etiquetas (cuenta_id, nombre) values (a, 'Otra etiqueta') returning id into et;
  update public.clientes set etiquetas = array[et] where id = cli;
  select count(*) into notas_antes from public.actividades where cliente_id = cli;
  if not public.kapso_marcar_baja(a, '011 15 5555-1234') then
    raise exception 'FALLO: la baja no encontró al cliente por teléfono';
  end if;
  if not exists (
       select 1 from public.clientes c join public.etiquetas e on e.id = any (c.etiquetas)
       where c.id = cli and e.cuenta_id = a and e.nombre = 'No enviar WhatsApp')
     or not (select etiquetas @> array[et] from public.clientes where id = cli) then
    raise exception 'FALLO: la baja no sumó la etiqueta o pisó las que tenía el cliente';
  end if;
  perform public.kapso_marcar_baja(a, '5491155551234');   -- repetida
  select count(*) into n from public.actividades where cliente_id = cli and titulo = 'Pidió no recibir más mensajes por WhatsApp';
  if n <> 1 or (select count(*) from public.actividades where cliente_id = cli) <> notas_antes + 1 then
    raise exception 'FALLO: la baja repetida duplicó la nota (%)', n;
  end if;
  select count(*) into n from public.etiquetas where cuenta_id = a and lower(nombre) = 'no enviar whatsapp';
  if n <> 1 then raise exception 'FALLO: la etiqueta de baja se duplicó (%)', n; end if;
  -- Sin cliente con ese teléfono (en esa cuenta): false y no crea nada
  if public.kapso_marcar_baja(a, '5493510000000') or public.kapso_marcar_baja(a, 'abc') then
    raise exception 'FALLO: una baja de un teléfono desconocido devolvió true';
  end if;
  if exists (select 1 from public.etiquetas where cuenta_id = b and lower(nombre) = 'no enviar whatsapp') then
    raise exception 'FALLO: la baja de una cuenta tocó las etiquetas de otra';
  end if;
end $$;

-- Con sesión: cada administrador ve solo las difusiones de su cuenta y no puede escribirlas
select set_config('request.jwt.claim.sub', current_setting('t.kpu'), true);
set local role authenticated;
do $$
begin
  if (select count(*) from public.difusiones) <> 1
     or exists (select 1 from public.difusiones where nombre <> 'Difusión A')
     or (select count(*) from public.difusion_destinatarios) <> 1 then
    raise exception 'FALLO: las difusiones se ven entre cuentas';
  end if;
  if (select plantilla_nombre from public.difusiones where nombre = 'Difusión A') is distinct from 'promo_navidad' then
    raise exception 'FALLO: la cuenta propia no lee plantilla_nombre de su difusión';
  end if;
  begin
    insert into public.difusiones (cuenta_id, nombre, kapso_broadcast_id, plantilla_id)
      values (current_setting('t.kpa')::bigint, 'Manual', 'bc-manual', 'tpl');
    raise exception 'FALLO: authenticated escribió una difusión';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- ----------------------------------------------------------------------------
-- 11) Módulo «difusiones» (20261202100000): por cuenta y solo para administradores
-- ----------------------------------------------------------------------------
select set_config('request.jwt.claim.sub', '', true);
do $$
declare
  a bigint := current_setting('t.kpa')::bigint;
  b bigint; uv uuid := gen_random_uuid(); mods text[];
begin
  select id into b from public.cuentas where nombre = 'Kapso B';

  -- El techo de la cuenta acepta 'difusiones' (la cuenta A lo tiene por el paso anterior) y no es el valor por defecto
  if not exists (select 1 from public.cuentas where id = a and modulos @> array['difusiones']::text[])
     or exists (select 1 from public.cuentas where id = b and modulos @> array['difusiones']::text[]) then
    raise exception 'FALLO: difusiones no quedó solo en la cuenta que lo tiene';
  end if;
  insert into public.cuentas (nombre) values ('Kapso sin difusiones') returning modulos into mods;
  if mods @> array['difusiones']::text[] then
    raise exception 'FALLO: una cuenta nueva trae el módulo difusiones por defecto';
  end if;
  -- Difusiones requiere Clientes también en la base
  begin
    update public.cuentas set modulos = array['panel', 'difusiones'] where id = b;
    raise exception 'FALLO: una cuenta quedó con difusiones y sin clientes';
  exception when check_violation then null;
  end;

  -- Un vendedor SIN el módulo cedido (la cuenta A sí lo tiene)
  insert into auth.users (id, aud, role, email) values (uv, 'authenticated', 'authenticated', 'vend-kapso-a@prueba.invalid');
  insert into public.usuarios (id, nombre, apellido, email, rol, cuenta_id, modulos, plataforma)
    values (uv, 'Vend', 'KapsoA', 'vend-kapso-a@prueba.invalid', 'vendedor', a, '{clientes}', false);
  perform set_config('t.kpv', uv::text, true);
end $$;

-- Administrador de una cuenta SIN el módulo (Kapso B): no ve nada, aunque la cuenta tenga difusiones
select set_config('request.jwt.claim.sub', current_setting('t.kpub'), true);
set local role authenticated;
do $$
begin
  if (select count(*) from public.difusiones) <> 0 or (select count(*) from public.difusion_destinatarios) <> 0 then
    raise exception 'FALLO: un administrador de una cuenta sin el módulo difusiones ve difusiones';
  end if;
end $$;
reset role;

-- Vendedor al que NO le cedieron el módulo (aunque la cuenta lo tenga): no ve nada
select set_config('request.jwt.claim.sub', current_setting('t.kpv'), true);
set local role authenticated;
do $$
begin
  if (select count(*) from public.difusiones) <> 0 or (select count(*) from public.difusion_destinatarios) <> 0 then
    raise exception 'FALLO: un vendedor sin el módulo ve difusiones';
  end if;
end $$;
reset role;

-- El administrador se lo cede (20261203110000): el vendedor ve las de su cuenta, y solo esas
select set_config('request.jwt.claim.sub', '', true);
update public.usuarios set modulos = modulos || array['difusiones']::text[] where id = current_setting('t.kpv')::uuid;
select set_config('request.jwt.claim.sub', current_setting('t.kpv'), true);
set local role authenticated;
do $$
begin
  if (select count(*) from public.difusiones) <> 1 or exists (select 1 from public.difusiones where nombre <> 'Difusión A')
     or (select count(*) from public.difusion_destinatarios) <> 1 then
    raise exception 'FALLO: un vendedor con el módulo cedido no ve (solo) las difusiones de su cuenta';
  end if;
end $$;
reset role;

-- Administrador de una cuenta CON el módulo: ve las suyas (y solo las suyas)
select set_config('request.jwt.claim.sub', current_setting('t.kpu'), true);
set local role authenticated;
do $$
begin
  if (select count(*) from public.difusiones) <> 1 or exists (select 1 from public.difusiones where nombre <> 'Difusión A') then
    raise exception 'FALLO: un administrador con el módulo difusiones no ve (solo) las suyas';
  end if;
end $$;
reset role;

-- Al activar el módulo en la cuenta B, su administrador ve la suya y no la de A
select set_config('request.jwt.claim.sub', '', true);
update public.cuentas set modulos = modulos || array['difusiones']::text[] where nombre = 'Kapso B';
select set_config('request.jwt.claim.sub', current_setting('t.kpub'), true);
set local role authenticated;
do $$
begin
  if (select count(*) from public.difusiones) <> 1 or exists (select 1 from public.difusiones where nombre <> 'Difusión B') then
    raise exception 'FALLO: tras activar difusiones en la cuenta B, su administrador no ve (solo) las suyas';
  end if;
end $$;
reset role;

-- ----------------------------------------------------------------------------
-- 12) «Marcar como que aceptaron» (clientes_marcar_acepta_whatsapp)
-- ----------------------------------------------------------------------------
select set_config('request.jwt.claim.sub', '', true);
do $$
declare
  a bigint := current_setting('t.kpa')::bigint; b bigint; c bigint; uc uuid := gen_random_uuid();
  et_acepta bigint; et_baja bigint;
  c1 bigint; c1b bigint; c2 bigint; c2b bigint; c3 bigint; c4 bigint; c5 bigint; cb bigint; c6 bigint;
begin
  select id into b from public.cuentas where nombre = 'Kapso B';
  select id into c from public.cuentas where nombre = 'Kapso sin difusiones';
  insert into auth.users (id, aud, role, email) values (uc, 'authenticated', 'authenticated', 'admin-sin-modulo@prueba.invalid');
  insert into public.usuarios (id, nombre, apellido, email, rol, cuenta_id, modulos, plataforma)
    values (uc, 'Admin', 'SinModulo', 'admin-sin-modulo@prueba.invalid', 'administrador', c, '{}', false);

  select id into et_baja from public.etiquetas where cuenta_id = a and lower(nombre) = 'no enviar whatsapp';
  if et_baja is null then raise exception 'FALLO: (preparación) falta la etiqueta de baja de la cuenta A'; end if;
  -- Con otras mayúsculas: se tiene que encontrar igual
  insert into public.etiquetas (cuenta_id, nombre) values (a, 'ACEPTA whatsapp') returning id into et_acepta;

  insert into public.clientes (cuenta_id, tipo, nombre, telefono) values (a, 'persona', 'M1', '+5491100000001') returning id into c1;
  insert into public.clientes (cuenta_id, tipo, nombre, telefono) values (a, 'persona', 'M1b', '1100000002') returning id into c1b;
  insert into public.clientes (cuenta_id, tipo, nombre) values (a, 'persona', 'M2 sin teléfono') returning id into c2;
  insert into public.clientes (cuenta_id, tipo, nombre, telefono) values (a, 'persona', 'M2b teléfono vacío', '  ') returning id into c2b;
  insert into public.clientes (cuenta_id, tipo, nombre, telefono, estado) values (a, 'persona', 'M3 inactivo', '+5491100000003', 'inactivo') returning id into c3;
  insert into public.clientes (cuenta_id, tipo, nombre, telefono, etiquetas) values (a, 'persona', 'M4 de baja', '+5491100000004', array[et_baja]) returning id into c4;
  insert into public.clientes (cuenta_id, tipo, nombre, telefono, etiquetas) values (a, 'persona', 'M5 ya acepta', '+5491100000005', array[et_acepta]) returning id into c5;
  insert into public.clientes (cuenta_id, tipo, nombre, telefono) values (b, 'persona', 'MB otra cuenta', '+5491100000006') returning id into cb;

  insert into public.clientes (cuenta_id, tipo, nombre, telefono) values (a, 'persona', 'M6 para el vendedor', '+5491100000007') returning id into c6;
  perform set_config('t.mc6', c6::text, true);
  perform set_config('t.mids', concat_ws(',', c1, c1b, c2, c2b, c3, c4, c5, cb), true);
  perform set_config('t.mc', concat_ws(',', c1, c1b, c4, cb), true);   -- c1, c1b, c4, cb
  perform set_config('t.muc', uc::text, true);
  perform set_config('t.metacep', et_acepta::text, true);
  perform set_config('t.metbaja', et_baja::text, true);
end $$;

-- Administrador de A (con el módulo): marca solo a quien corresponde
select set_config('request.jwt.claim.sub', current_setting('t.kpu'), true);
set local role authenticated;
do $$
declare n integer;
begin
  n := public.clientes_marcar_acepta_whatsapp(string_to_array(current_setting('t.mids'), ',')::bigint[]);
  if n <> 2 then raise exception 'FALLO: marcó % clientes y tenían que ser 2 (activos, con teléfono, sin baja y sin la etiqueta)', n; end if;
  if public.clientes_marcar_acepta_whatsapp(string_to_array(current_setting('t.mids'), ',')::bigint[]) <> 0 then
    raise exception 'FALLO: marcar de nuevo no es idempotente';
  end if;
  if public.clientes_marcar_acepta_whatsapp('{}') <> 0 or public.clientes_marcar_acepta_whatsapp(null) <> 0 then
    raise exception 'FALLO: una lista vacía no devolvió 0';
  end if;
  begin
    perform public.clientes_marcar_acepta_whatsapp(array(select generate_series(1, 501)::bigint));
    raise exception 'FALLO: aceptó más de 500 clientes';
  exception when sqlstate '22023' then null;
  end;
end $$;
reset role;

-- Lo que quedó: los dos marcados, la baja respetada y la otra cuenta intacta
do $$
declare
  ids bigint[] := string_to_array(current_setting('t.mc'), ',')::bigint[];
  acep bigint := current_setting('t.metacep')::bigint;
  baja bigint := current_setting('t.metbaja')::bigint;
begin
  if (select count(*) from public.clientes where id = any (ids[1:2]) and etiquetas = array[acep]) <> 2 then
    raise exception 'FALLO: los clientes elegibles no quedaron con «Acepta WhatsApp»';
  end if;
  if (select etiquetas from public.clientes where id = ids[3]) is distinct from array[baja] then
    raise exception 'FALLO: «Marcar como que aceptaron» le agregó la etiqueta a alguien que había pedido la baja';
  end if;
  if (select etiquetas from public.clientes where id = ids[4]) <> '{}' then
    raise exception 'FALLO: «Marcar como que aceptaron» tocó a un cliente de otra cuenta';
  end if;
  if exists (select 1 from public.clientes where nombre in ('M2 sin teléfono', 'M2b teléfono vacío', 'M3 inactivo') and etiquetas <> '{}') then
    raise exception 'FALLO: marcó a un cliente sin teléfono o inactivo';
  end if;
end $$;

-- Vendedor SIN el módulo cedido: 42501
select set_config('request.jwt.claim.sub', '', true);
update public.usuarios set modulos = array['clientes']::text[] where id = current_setting('t.kpv')::uuid;
select set_config('request.jwt.claim.sub', current_setting('t.kpv'), true);
set local role authenticated;
do $$
begin
  perform public.clientes_marcar_acepta_whatsapp('{1}');
  raise exception 'FALLO: un vendedor sin el módulo pudo marcar clientes';
exception when sqlstate '42501' then null;
end $$;
reset role;

-- Vendedor CON el módulo cedido (20261203110000): puede marcar, sin ser administrador
select set_config('request.jwt.claim.sub', '', true);
update public.usuarios set modulos = array['clientes', 'difusiones']::text[] where id = current_setting('t.kpv')::uuid;
select set_config('request.jwt.claim.sub', current_setting('t.kpv'), true);
set local role authenticated;
do $$
begin
  if public.clientes_marcar_acepta_whatsapp(array[current_setting('t.mc6')::bigint]) <> 1 then
    raise exception 'FALLO: un vendedor con el módulo difusiones no pudo marcar un cliente';
  end if;
end $$;
reset role;

-- Con difusiones pero sin clientes: error claro (42501), no un 0 sin explicación
select set_config('request.jwt.claim.sub', '', true);
update public.usuarios set modulos = array['difusiones']::text[] where id = current_setting('t.kpv')::uuid;
select set_config('request.jwt.claim.sub', current_setting('t.kpv'), true);
set local role authenticated;
do $$
begin
  if (select count(*) from public.difusiones) <> 0 or (select count(*) from public.difusion_destinatarios) <> 0 then
    raise exception 'FALLO: un vendedor con difusiones y sin clientes lee el historial (y los teléfonos de los destinatarios)';
  end if;
  perform public.clientes_marcar_acepta_whatsapp(array[current_setting('t.mc6')::bigint]);
  raise exception 'FALLO: un vendedor sin el módulo clientes pudo marcar';
exception when sqlstate '42501' then null;
end $$;
reset role;

-- Administrador de una cuenta SIN el módulo: 42501
select set_config('request.jwt.claim.sub', current_setting('t.muc'), true);
set local role authenticated;
do $$
begin
  perform public.clientes_marcar_acepta_whatsapp('{1}');
  raise exception 'FALLO: un administrador sin el módulo difusiones pudo marcar clientes';
exception when sqlstate '42501' then null;
end $$;
reset role;

-- Administrador con el módulo pero sin la etiqueta «Acepta WhatsApp» en su cuenta (B): error claro, sin tocar nada
select set_config('request.jwt.claim.sub', current_setting('t.kpub'), true);
set local role authenticated;
do $$
begin
  perform public.clientes_marcar_acepta_whatsapp(string_to_array(current_setting('t.mc'), ',')::bigint[]);
  raise exception 'FALLO: marcó clientes sin que la cuenta tenga la etiqueta «Acepta WhatsApp»';
exception when sqlstate 'P0002' then null;
end $$;
reset role;

-- ----------------------------------------------------------------------------
-- 13) Módulo «stock» (20261203100000)
-- ----------------------------------------------------------------------------
select set_config('request.jwt.claim.sub', '', true);
do $$
declare
  a bigint := current_setting('t.kpa')::bigint; b bigint; pa1 bigint; pa2 bigint; pb bigint; cl bigint;
begin
  select id into b from public.cuentas where nombre = 'Kapso B';
  -- El módulo existe en la cuenta, requiere productos y no es el valor por defecto
  update public.cuentas set modulos = modulos || array['stock']::text[] where id = a;
  begin
    update public.cuentas set modulos = array['panel', 'stock'] where id = b;
    raise exception 'FALLO: una cuenta quedó con stock y sin productos';
  exception when check_violation then null;
  end;
  if (select modulos @> array['stock']::text[] from public.cuentas where nombre = 'Kapso sin difusiones') then
    raise exception 'FALLO: una cuenta nueva trae el módulo stock por defecto';
  end if;

  insert into public.productos (cuenta_id, nombre, precio) values (a, 'Stock P1', 100) returning id into pa1;
  insert into public.productos (cuenta_id, nombre, precio) values (a, 'Stock sin control', 50) returning id into pa2;
  insert into public.productos (cuenta_id, nombre, precio) values (b, 'Stock producto B', 10) returning id into pb;
  insert into public.clientes (cuenta_id, tipo, nombre) values (a, 'persona', 'Cliente stock') returning id into cl;
  perform set_config('t.sp1', pa1::text, true);
  perform set_config('t.sp2', pa2::text, true);
  perform set_config('t.spb', pb::text, true);
  perform set_config('t.scl', cl::text, true);
end $$;

-- Administrador de A: configurar y registrar movimientos
select set_config('request.jwt.claim.sub', current_setting('t.kpu'), true);
set local role authenticated;
do $$
declare
  pa1 bigint := current_setting('t.sp1')::bigint; pa2 bigint := current_setting('t.sp2')::bigint;
  pb bigint := current_setting('t.spb')::bigint; r numeric; n int;
begin
  perform public.stock_configurar(pa1, true, 5, 10);
  if (select stock_actual from public.stock_resumen where id = pa1) <> 10
     or (select estado from public.stock_resumen where id = pa1) <> 'ok'
     or (select valor from public.stock_resumen where id = pa1) <> 1000
     or (select busqueda from public.stock_resumen where id = pa1) <> 'stock p1'
     or (select tipo from public.stock_movimientos where producto_id = pa1) <> 'inicial' then
    raise exception 'FALLO: configurar con stock inicial no dejó 10 unidades (ok, valor 1000)';
  end if;
  if public.stock_registrar(pa1, 'entrada', 5, null) <> 15 or public.stock_registrar(pa1, 'salida', 3, 'rotura') <> 12 then
    raise exception 'FALLO: entrada o salida no dan el stock esperado';
  end if;
  if (select cantidad from public.stock_movimientos where producto_id = pa1 and tipo = 'salida') <> -3 then
    raise exception 'FALLO: la salida no se guardó con signo negativo';
  end if;
  -- Ajuste: «conté y hay 20» guarda la diferencia
  r := public.stock_registrar(pa1, 'ajuste', 20, 'conteo');
  if r <> 20 or (select cantidad from public.stock_movimientos where producto_id = pa1 and tipo = 'ajuste') <> 8 then
    raise exception 'FALLO: el ajuste no guardó la diferencia (%)', r;
  end if;
  if public.stock_registrar(pa1, 'ajuste', 20, 'conteo') <> 20
     or (select count(*) from public.stock_movimientos where producto_id = pa1 and tipo = 'ajuste') <> 1 then
    raise exception 'FALLO: un ajuste sin diferencia registró un movimiento';
  end if;
  -- Validaciones
  begin perform public.stock_registrar(pa1, 'salida', 1, null); raise exception 'FALLO: salida sin motivo';
  exception when sqlstate '22023' then null; end;
  begin perform public.stock_registrar(pa1, 'ajuste', 1, '  '); raise exception 'FALLO: ajuste sin motivo';
  exception when sqlstate '22023' then null; end;
  begin perform public.stock_registrar(pa1, 'entrada', 0, null); raise exception 'FALLO: entrada de 0';
  exception when sqlstate '22023' then null; end;
  begin perform public.stock_registrar(pa1, 'venta', 1, 'x'); raise exception 'FALLO: tipo venta a mano';
  exception when sqlstate '22023' then null; end;
  begin perform public.stock_registrar(pa2, 'entrada', 1, null); raise exception 'FALLO: movimiento de un producto sin control';
  exception when sqlstate '23514' then null; end;
  if (select estado from public.stock_resumen where id = pa2) <> 'sin_control' then
    raise exception 'FALLO: un producto sin control no tiene estado sin_control';
  end if;
  -- Producto de otra cuenta: no existe para este usuario
  begin perform public.stock_registrar(pb, 'entrada', 1, null); raise exception 'FALLO: movió el stock de otra cuenta';
  exception when sqlstate 'P0002' then null; end;
  begin perform public.stock_configurar(pb, true, 0, 0); raise exception 'FALLO: configuró un producto de otra cuenta';
  exception when sqlstate 'P0002' then null; end;
  if exists (select 1 from public.stock_resumen where nombre = 'Stock producto B') then
    raise exception 'FALLO: stock_resumen muestra productos de otra cuenta';
  end if;
  -- Estados: bajo (<= mínimo), sin stock (<= 0), ok
  perform public.stock_registrar(pa1, 'ajuste', 5, 'conteo');
  if (select estado from public.stock_resumen where id = pa1) <> 'bajo' then raise exception 'FALLO: estado bajo'; end if;
  perform public.stock_registrar(pa1, 'ajuste', 0, 'conteo');
  if (select estado from public.stock_resumen where id = pa1) <> 'sin_stock' then raise exception 'FALLO: estado sin_stock'; end if;
  perform public.stock_registrar(pa1, 'ajuste', 20, 'conteo');
  if (select estado from public.stock_resumen where id = pa1) <> 'ok' or (select ultimo_movimiento from public.stock_resumen where id = pa1) is null then
    raise exception 'FALLO: estado ok o último movimiento';
  end if;
  -- El historial trae el nombre de quien lo hizo
  select count(*) into n from public.stock_movimientos_resumen where producto_id = pa1 and usuario_nombre = 'Admin KapsoA';
  if n < 5 then raise exception 'FALLO: stock_movimientos_resumen no trae el nombre de quien registró (%)', n; end if;
  -- Sin escritura directa
  begin
    insert into public.stock_movimientos (cuenta_id, producto_id, cantidad, tipo) values (current_setting('t.kpa')::bigint, pa1, 1000, 'entrada');
    raise exception 'FALLO: authenticated escribió un movimiento a mano';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- Ventas (sin sesión: así las hace una Edge Function o un trigger): descuentan, se corrigen y se devuelven
select set_config('request.jwt.claim.sub', '', true);
do $$
declare
  pa1 bigint := current_setting('t.sp1')::bigint; pa2 bigint := current_setting('t.sp2')::bigint;
  cl bigint := current_setting('t.scl')::bigint; op bigint; ped bigint; n int;
  stock numeric;
begin
  -- Producto sin control: ganar una oportunidad no genera movimientos
  insert into public.oportunidades (cliente_id, productos, resultado, fecha_cierre)
    values (cl, jsonb_build_array(jsonb_build_object('producto_id', pa2, 'cantidad', 2)), 'ganada', current_date);
  if exists (select 1 from public.stock_movimientos where producto_id = pa2) then
    raise exception 'FALLO: un producto sin control generó movimientos';
  end if;

  -- Abierta no descuenta; ganar descuenta
  insert into public.oportunidades (cliente_id, productos)
    values (cl, jsonb_build_array(jsonb_build_object('producto_id', pa1, 'cantidad', 4))) returning id into op;
  select coalesce(sum(cantidad), 0) into stock from public.stock_movimientos where producto_id = pa1;
  if stock <> 20 then raise exception 'FALLO: una oportunidad abierta descontó stock (%)', stock; end if;
  update public.oportunidades set resultado = 'ganada', fecha_cierre = current_date where id = op;
  select coalesce(sum(cantidad), 0) into stock from public.stock_movimientos where producto_id = pa1;
  if stock <> 16 or not exists (select 1 from public.stock_movimientos where oportunidad_id = op and tipo = 'venta' and cantidad = -4) then
    raise exception 'FALLO: ganar la oportunidad no descontó 4 (stock %)', stock;
  end if;
  -- Repetir el mismo estado no agrega nada
  update public.oportunidades set descripcion = 'toque' where id = op;
  update public.oportunidades set resultado = 'ganada' where id = op;
  select count(*) into n from public.stock_movimientos where oportunidad_id = op;
  if n <> 1 then raise exception 'FALLO: repetir el estado agregó movimientos (%)', n; end if;
  -- Editar la cantidad ajusta la diferencia
  update public.oportunidades set productos = jsonb_build_array(jsonb_build_object('producto_id', pa1, 'cantidad', 6)) where id = op;
  select coalesce(sum(cantidad), 0) into stock from public.stock_movimientos where producto_id = pa1;
  if stock <> 14 then raise exception 'FALLO: editar la cantidad a 6 no dejó 14 (stock %)', stock; end if;
  -- Reabrir devuelve todo
  update public.oportunidades set resultado = 'abierta', fecha_cierre = null where id = op;
  select coalesce(sum(cantidad), 0) into stock from public.stock_movimientos where producto_id = pa1;
  if stock <> 20 or not exists (select 1 from public.stock_movimientos where oportunidad_id = op and tipo = 'devolucion_venta' and cantidad = 6) then
    raise exception 'FALLO: reabrir la oportunidad no devolvió el stock (%)', stock;
  end if;
  -- Ganarla de nuevo y BORRARLA devuelve
  update public.oportunidades set resultado = 'ganada', fecha_cierre = current_date where id = op;
  select coalesce(sum(cantidad), 0) into stock from public.stock_movimientos where producto_id = pa1;
  if stock <> 14 then raise exception 'FALLO: ganar de nuevo no descontó (stock %)', stock; end if;
  delete from public.oportunidades where id = op;
  select coalesce(sum(cantidad), 0) into stock from public.stock_movimientos where producto_id = pa1;
  if stock <> 20 then raise exception 'FALLO: borrar la oportunidad no devolvió el stock (%)', stock; end if;

  -- Un pedido entregado crea una oportunidad ganada y descuenta
  insert into public.pedidos (cliente_id, origen, tipo_entrega, productos)
    values (cl, 'manual', 'retiro', jsonb_build_array(jsonb_build_object('producto_id', pa1, 'cantidad', 3)))
    returning id into ped;
  select coalesce(sum(cantidad), 0) into stock from public.stock_movimientos where producto_id = pa1;
  if stock <> 20 then raise exception 'FALLO: un pedido sin entregar descontó stock (%)', stock; end if;
  update public.pedidos set estado = 'entregado' where id = ped;
  select coalesce(sum(cantidad), 0) into stock from public.stock_movimientos where producto_id = pa1;
  if stock <> 17 then raise exception 'FALLO: un pedido entregado no descontó 3 (stock %)', stock; end if;

  -- El stock puede quedar negativo: una venta nunca se bloquea
  insert into public.oportunidades (cliente_id, productos, resultado, fecha_cierre)
    values (cl, jsonb_build_array(jsonb_build_object('producto_id', pa1, 'cantidad', 100)), 'ganada', current_date);
  select coalesce(sum(cantidad), 0) into stock from public.stock_movimientos where producto_id = pa1;
  if stock <> -83 or (select estado from public.stock_resumen where id = pa1) <> 'sin_stock' then
    raise exception 'FALLO: una venta mayor al stock no dejó el stock negativo (%)', stock;
  end if;

  -- Un producto que empieza a controlar DESPUÉS no descuenta lo vendido antes
  update public.productos set controla_stock = true where id = pa2;
  if exists (select 1 from public.stock_movimientos where producto_id = pa2) then
    raise exception 'FALLO: activar el control descontó ventas anteriores';
  end if;
end $$;

-- Administrador de B (sin el módulo stock) y vendedor sin el módulo: 42501; no ven stock de otra cuenta
select set_config('request.jwt.claim.sub', current_setting('t.kpub'), true);
set local role authenticated;
do $$
begin
  begin perform public.stock_registrar(current_setting('t.spb')::bigint, 'entrada', 1, null);
    raise exception 'FALLO: una cuenta sin el módulo stock registró un movimiento';
  exception when sqlstate '42501' then null; end;
  begin perform public.stock_configurar(current_setting('t.spb')::bigint, true, 0, 0);
    raise exception 'FALLO: una cuenta sin el módulo stock configuró un producto';
  exception when sqlstate '42501' then null; end;
  if exists (select 1 from public.stock_movimientos) or exists (select 1 from public.stock_resumen where nombre like 'Stock P1%') then
    raise exception 'FALLO: B ve movimientos o productos de stock de la cuenta A';
  end if;
end $$;
reset role;

select set_config('request.jwt.claim.sub', current_setting('t.kpv'), true);
set local role authenticated;
do $$
begin
  begin perform public.stock_registrar(current_setting('t.sp1')::bigint, 'entrada', 1, null);
    raise exception 'FALLO: un vendedor sin el módulo stock registró un movimiento';
  exception when sqlstate '42501' then null; end;
  begin perform public.stock_configurar(current_setting('t.sp1')::bigint, false, 0, null);
    raise exception 'FALLO: un vendedor sin el módulo stock configuró un producto';
  exception when sqlstate '42501' then null; end;
end $$;
reset role;

-- Un vendedor a quien se le cede stock (con productos) sí puede registrar
select set_config('request.jwt.claim.sub', '', true);
update public.usuarios set modulos = array['clientes', 'productos', 'stock']::text[] where id = current_setting('t.kpv')::uuid;
select set_config('request.jwt.claim.sub', current_setting('t.kpv'), true);
set local role authenticated;
do $$
begin
  if public.stock_registrar(current_setting('t.sp1')::bigint, 'entrada', 100, 'reposición') <> 17 then
    raise exception 'FALLO: un vendedor con el módulo stock no pudo registrar una entrada';
  end if;
  -- Con el módulo «productos» tampoco puede tocar el control de stock por la API de productos
  begin
    update public.productos set controla_stock = false where id = current_setting('t.sp1')::bigint;
    raise exception 'FALLO: la API de productos cambió controla_stock';
  exception when insufficient_privilege then null; end;
  begin
    update public.productos set stock_minimo = 99 where id = current_setting('t.sp1')::bigint;
    raise exception 'FALLO: la API de productos cambió stock_minimo';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.productos (nombre, precio, controla_stock) values ('Producto con control a mano', 1, true);
    raise exception 'FALLO: la API de productos creó un producto con controla_stock';
  exception when insufficient_privilege then null; end;
  -- ...pero sí edita lo suyo (nombre, precio, activo)
  update public.productos set precio = 101 where id = current_setting('t.sp1')::bigint;
  if (select precio from public.productos where id = current_setting('t.sp1')::bigint) <> 101 then
    raise exception 'FALLO: con el módulo productos no pudo editar el precio';
  end if;
end $$;
reset role;

-- Borrar un producto: con movimientos de stock, mensaje claro; sin movimientos, se borra
select set_config('request.jwt.claim.sub', '', true);
do $$
declare
  a bigint := current_setting('t.kpa')::bigint; pm bigint; pl bigint;
begin
  insert into public.productos (cuenta_id, nombre, precio) values (a, 'Stock con historial', 5) returning id into pm;
  insert into public.productos (cuenta_id, nombre, precio) values (a, 'Stock sin historial', 5) returning id into pl;
  perform set_config('t.spm', pm::text, true);
  delete from public.productos where id = pl;
  if exists (select 1 from public.productos where id = pl) then
    raise exception 'FALLO: no se pudo borrar un producto sin movimientos';
  end if;
end $$;
select set_config('request.jwt.claim.sub', current_setting('t.kpu'), true);
set local role authenticated;
do $$
begin
  perform public.stock_configurar(current_setting('t.spm')::bigint, true, 0, 5);
end $$;
reset role;
select set_config('request.jwt.claim.sub', '', true);
do $$
begin
  delete from public.productos where id = current_setting('t.spm')::bigint;
  raise exception 'FALLO: se borró un producto con movimientos de stock';
exception when sqlstate '23503' then
  if sqlerrm not like '%movimientos de stock%' then
    raise exception 'FALLO: el error al borrar un producto con stock no es claro: %', sqlerrm;
  end if;
end $$;

-- Ventas anteriores al control (20261203100000): no se descuentan de más ni se «devuelven» de más
select set_config('request.jwt.claim.sub', '', true);
do $$
declare
  a bigint := current_setting('t.kpa')::bigint; cl bigint := current_setting('t.scl')::bigint;
  pp bigint; ppx bigint; pq bigint; o1 bigint; o3 bigint;
begin
  -- Líneas raras: se ignoran o valen 0, nunca abortan
  if (select count(*) from privado.stock_lineas('[{"producto_id": 1.5, "cantidad": 2}, {"producto_id": 7, "cantidad": "x"}, 5, null, {"producto_id": 9, "cantidad": -3}, {"producto_id": 7, "cantidad": 2.456}, {"producto_id": "8", "cantidad": 1}]'::jsonb)) <> 2
     or (select cantidad from privado.stock_lineas('[{"producto_id": 7, "cantidad": "x"}, {"producto_id": 7, "cantidad": 2.456}]'::jsonb) where producto_id = 7) <> 2.46
     or (select cantidad from privado.stock_lineas('[{"producto_id": 9, "cantidad": -3}]'::jsonb) where producto_id = 9) <> 0 then
    raise exception 'FALLO: stock_lineas no es robusta con líneas raras';
  end if;

  insert into public.productos (cuenta_id, nombre, precio) values (a, 'Previa P', 10) returning id into pp;
  insert into public.productos (cuenta_id, nombre, precio) values (a, 'Previa X', 10) returning id into ppx;
  insert into public.productos (cuenta_id, nombre, precio) values (a, 'Previa Q', 10) returning id into pq;
  -- Ventas ganadas ANTES de que los productos controlen stock
  insert into public.oportunidades (cliente_id, productos, resultado, fecha_cierre)
    values (cl, jsonb_build_array(jsonb_build_object('producto_id', pp, 'cantidad', 5), jsonb_build_object('producto_id', pq, 'cantidad', 1)),
            'ganada', current_date) returning id into o1;
  insert into public.oportunidades (cliente_id, productos, resultado, fecha_cierre)
    values (cl, jsonb_build_array(jsonb_build_object('producto_id', ppx, 'cantidad', 4)), 'ganada', current_date) returning id into o3;
  perform set_config('t.pp', pp::text, true);
  perform set_config('t.ppx', ppx::text, true);
  perform set_config('t.o1', o1::text, true);
  perform set_config('t.o3', o3::text, true);
end $$;

select set_config('request.jwt.claim.sub', current_setting('t.kpu'), true);
set local role authenticated;
do $$
begin
  perform public.stock_configurar(current_setting('t.pp')::bigint, true, 0, 10);
  perform public.stock_configurar(current_setting('t.ppx')::bigint, true, 0, 10);
end $$;
reset role;

select set_config('request.jwt.claim.sub', '', true);
do $$
declare
  pp bigint := current_setting('t.pp')::bigint; ppx bigint := current_setting('t.ppx')::bigint;
  o1 bigint := current_setting('t.o1')::bigint; o3 bigint := current_setting('t.o3')::bigint;
  pq bigint; stock numeric; o4 bigint; cl bigint := current_setting('t.scl')::bigint;
begin
  select id into pq from public.productos where nombre = 'Previa Q';
  -- Editar OTRA línea de la venta anterior no toca el stock del producto controlado
  update public.oportunidades
    set productos = jsonb_build_array(jsonb_build_object('producto_id', pp, 'cantidad', 5), jsonb_build_object('producto_id', pq, 'cantidad', 3))
    where id = o1;
  select coalesce(sum(cantidad), 0) into stock from public.stock_movimientos where producto_id = pp;
  if stock <> 10 then raise exception 'FALLO: editar otra línea de una venta anterior al control descontó de más (stock %)', stock; end if;
  -- Cambiar la cantidad de esa línea anterior tampoco la descuenta
  update public.oportunidades
    set productos = jsonb_build_array(jsonb_build_object('producto_id', pp, 'cantidad', 7), jsonb_build_object('producto_id', pq, 'cantidad', 3))
    where id = o1;
  select coalesce(sum(cantidad), 0) into stock from public.stock_movimientos where producto_id = pp;
  if stock <> 10 then raise exception 'FALLO: editar la cantidad de una venta anterior al control movió el stock (%)', stock; end if;
  -- Reabrir no devuelve lo que nunca se descontó...
  update public.oportunidades set resultado = 'abierta', fecha_cierre = null where id = o1;
  select coalesce(sum(cantidad), 0) into stock from public.stock_movimientos where producto_id = pp;
  if stock <> 10 then raise exception 'FALLO: reabrir una venta anterior al control cambió el stock (%)', stock; end if;
  -- ...y ganarla de nuevo es una venta nueva: descuenta completa
  update public.oportunidades set resultado = 'ganada', fecha_cierre = current_date where id = o1;
  select coalesce(sum(cantidad), 0) into stock from public.stock_movimientos where producto_id = pp;
  if stock <> 3 then raise exception 'FALLO: ganar de nuevo una venta reabierta no descontó 7 (stock %)', stock; end if;
  delete from public.oportunidades where id = o1;
  select coalesce(sum(cantidad), 0) into stock from public.stock_movimientos where producto_id = pp;
  if stock <> 10 then raise exception 'FALLO: borrar la venta ya descontada no devolvió el stock (%)', stock; end if;
  -- Una línea NUEVA agregada a una venta ya ganada sí descuenta
  insert into public.oportunidades (cliente_id, productos, resultado, fecha_cierre)
    values (cl, jsonb_build_array(jsonb_build_object('producto_id', pq, 'cantidad', 1)), 'ganada', current_date) returning id into o4;
  update public.oportunidades
    set productos = jsonb_build_array(jsonb_build_object('producto_id', pq, 'cantidad', 1), jsonb_build_object('producto_id', pp, 'cantidad', 2))
    where id = o4;
  select coalesce(sum(cantidad), 0) into stock from public.stock_movimientos where producto_id = pp;
  if stock <> 8 then raise exception 'FALLO: una línea agregada a una venta ganada no descontó (stock %)', stock; end if;
  -- Borrar una venta anterior al control no devuelve nada
  delete from public.oportunidades where id = o3;
  select coalesce(sum(cantidad), 0) into stock from public.stock_movimientos where producto_id = ppx;
  if stock <> 10 or exists (select 1 from public.stock_movimientos where producto_id = ppx and tipo <> 'inicial') then
    raise exception 'FALLO: borrar una venta anterior al control movió el stock (%)', stock;
  end if;
end $$;

-- Lectura y registro: hacen falta Stock Y Productos
select set_config('request.jwt.claim.sub', '', true);
update public.usuarios set modulos = array['clientes', 'productos']::text[] where id = current_setting('t.kpv')::uuid;
select set_config('request.jwt.claim.sub', current_setting('t.kpv'), true);
set local role authenticated;
do $$
begin
  if (select count(*) from public.stock_movimientos) <> 0 then
    raise exception 'FALLO: un vendedor con solo productos lee los movimientos de stock';
  end if;
end $$;
reset role;

select set_config('request.jwt.claim.sub', '', true);
update public.usuarios set modulos = array['clientes', 'stock']::text[] where id = current_setting('t.kpv')::uuid;
select set_config('request.jwt.claim.sub', current_setting('t.kpv'), true);
set local role authenticated;
do $$
begin
  if (select count(*) from public.stock_movimientos) <> 0 then
    raise exception 'FALLO: un vendedor con stock pero sin productos lee los movimientos';
  end if;
  begin perform public.stock_registrar(current_setting('t.sp1')::bigint, 'entrada', 1, null);
    raise exception 'FALLO: un vendedor con stock y sin productos registró un movimiento';
  exception when sqlstate '42501' then null; end;
  begin perform public.stock_configurar(current_setting('t.sp1')::bigint, true, 1, null);
    raise exception 'FALLO: un vendedor con stock y sin productos configuró';
  exception when sqlstate '42501' then null; end;
end $$;
reset role;

-- Cuenta suspendida: el mensaje no dice que falte el módulo
select set_config('request.jwt.claim.sub', '', true);
update public.cuentas set activa = false where id = current_setting('t.kpa')::bigint;
select set_config('request.jwt.claim.sub', current_setting('t.kpu'), true);
set local role authenticated;
do $$
begin
  perform public.stock_registrar(current_setting('t.sp1')::bigint, 'entrada', 1, null);
  raise exception 'FALLO: una cuenta suspendida registró stock';
exception when sqlstate '42501' then
  if sqlerrm not like '%no tiene acceso en este momento%' then
    raise exception 'FALLO: mensaje de cuenta suspendida incorrecto: %', sqlerrm;
  end if;
end $$;
reset role;
select set_config('request.jwt.claim.sub', '', true);
update public.cuentas set activa = true where id = current_setting('t.kpa')::bigint;

-- Carga masiva y resumen general
select set_config('request.jwt.claim.sub', '', true);
do $$
declare
  a bigint := current_setting('t.kpa')::bigint; b bigint; i int; ids bigint[] := '{}'; nid bigint;
begin
  select id into b from public.cuentas where nombre = 'Kapso B';
  for i in 1..4 loop
    insert into public.productos (cuenta_id, nombre, precio) values (a, 'Carga ' || i, 10 * i) returning productos.id into nid;
    ids := ids || nid;
  end loop;
  perform set_config('t.cg', array_to_string(ids, ','), true);
end $$;

select set_config('request.jwt.claim.sub', current_setting('t.kpu'), true);
set local role authenticated;
do $$
declare
  ids bigint[] := string_to_array(current_setting('t.cg'), ',')::bigint[];
  r jsonb; g jsonb; r2 jsonb; r3 jsonb;
begin
  r := public.stock_cargar(jsonb_build_array(
    jsonb_build_object('producto_id', ids[1], 'inicial', 10, 'minimo', 3),
    jsonb_build_object('producto_id', ids[2], 'inicial', null, 'minimo', 1),
    jsonb_build_object('producto_id', ids[3], 'inicial', -5),
    jsonb_build_object('producto_id', ids[3], 'inicial', 2),
    jsonb_build_object('producto_id', ids[4], 'inicial', 1.234),
    jsonb_build_object('producto_id', current_setting('t.spb')::bigint, 'inicial', 1),
    jsonb_build_object('inicial', 1),
    jsonb_build_object('producto_id', ids[1], 'inicial', 99)
  ));
  -- ids[1] y ids[2] bien; ids[3] primero inválido (-5) y su repetido no se procesa por orden de aparición: ver abajo
  if (r ->> 'procesados')::int < 2 then raise exception 'FALLO: stock_cargar procesó menos de lo esperado: %', r; end if;
  if (select stock_actual from public.stock_resumen where id = ids[1]) <> 10
     or (select stock_minimo from public.stock_resumen where id = ids[1]) <> 3
     or not (select controla_stock from public.stock_resumen where id = ids[1]) then
    raise exception 'FALLO: stock_cargar no dejó el producto 1 con 10 unidades, mínimo 3 y control: %', r;
  end if;
  if not (select controla_stock from public.stock_resumen where id = ids[2])
     or (select stock_actual from public.stock_resumen where id = ids[2]) <> 0 then
    raise exception 'FALLO: stock_cargar sin inicial no activó el control en 0: %', r;
  end if;
  -- Ítems inválidos: el lote sigue y se informan
  if jsonb_array_length(r -> 'errores') < 4 then raise exception 'FALLO: stock_cargar no informó los errores: %', r; end if;
  if (select controla_stock from public.stock_resumen where id = ids[4]) then
    raise exception 'FALLO: un ítem con más de 2 decimales se aplicó';
  end if;
  if exists (select 1 from public.stock_resumen where nombre = 'Stock producto B') then
    raise exception 'FALLO: producto ajeno visible';
  end if;
  if (select controla_stock from public.productos where id = current_setting('t.spb')::bigint) is not null then
    raise exception 'FALLO: el producto de otra cuenta es visible por la API';
  end if;
  -- Volver a mandar lo mismo es inofensivo; un inicial distinto sobre un producto con stock no lo pisa
  r2 := public.stock_cargar(jsonb_build_array(jsonb_build_object('producto_id', ids[1], 'inicial', 10, 'minimo', 3)));
  if (r2 ->> 'procesados')::int <> 1 or jsonb_array_length(r2 -> 'errores') <> 0 then
    raise exception 'FALLO: repetir la misma carga dio error: %', r2;
  end if;
  r3 := public.stock_cargar(jsonb_build_array(jsonb_build_object('producto_id', ids[1], 'inicial', 99)));
  if (r3 ->> 'procesados')::int <> 0 or jsonb_array_length(r3 -> 'errores') <> 1
     or (select stock_actual from public.stock_resumen where id = ids[1]) <> 10 then
    raise exception 'FALLO: la carga masiva pisó el stock de un producto que ya tenía: %', r3;
  end if;
  -- Más de 500: 22023
  begin
    perform public.stock_cargar((select jsonb_agg(jsonb_build_object('producto_id', n)) from generate_series(1, 501) as n));
    raise exception 'FALLO: aceptó más de 500 ítems';
  exception when sqlstate '22023' then null; end;
  -- Resumen general
  g := public.stock_resumen_general();
  if (g ->> 'total')::int <> (select count(*) from public.stock_resumen)
     or (g ->> 'controlados')::int <> (select count(*) from public.stock_resumen where controla_stock)
     or (g ->> 'sin_control')::int <> (select count(*) from public.stock_resumen where not controla_stock)
     or (g ->> 'sin_stock')::int <> (select count(*) from public.stock_resumen where activo and estado = 'sin_stock')
     or (g ->> 'bajos')::int <> (select count(*) from public.stock_resumen where activo and estado = 'bajo')
     or (g ->> 'valor')::numeric <> (select coalesce(sum(greatest(0, valor)), 0) from public.stock_resumen where controla_stock) then
    raise exception 'FALLO: stock_resumen_general no coincide con stock_resumen: %', g;
  end if;
end $$;
reset role;

-- Sin los módulos (vendedor con solo clientes) o de otra cuenta sin stock: 42501
select set_config('request.jwt.claim.sub', '', true);
update public.usuarios set modulos = array['clientes']::text[] where id = current_setting('t.kpv')::uuid;
select set_config('request.jwt.claim.sub', current_setting('t.kpv'), true);
set local role authenticated;
do $$
begin
  begin perform public.stock_resumen_general(); raise exception 'FALLO: resumen general sin módulos';
  exception when sqlstate '42501' then null; end;
  begin perform public.stock_cargar('[]'::jsonb); raise exception 'FALLO: stock_cargar sin módulos';
  exception when sqlstate '42501' then null; end;
end $$;
reset role;

-- ----------------------------------------------------------------------------
-- 14) Baja por WhatsApp a TODAS las fichas con ese teléfono (20261203120000)
-- ----------------------------------------------------------------------------
select set_config('request.jwt.claim.sub', '', true);
do $$
declare
  a bigint := current_setting('t.kpa')::bigint; b bigint;
  c1 bigint; c2 bigint; c3 bigint; cb bigint; et_otra bigint; et_baja bigint; n int;
begin
  select id into b from public.cuentas where nombre = 'Kapso B';
  select id into et_baja from public.etiquetas where cuenta_id = a and lower(nombre) = 'no enviar whatsapp';
  insert into public.etiquetas (cuenta_id, nombre) values (a, 'Otra de la baja') returning id into et_otra;
  -- Tres fichas de A con el mismo número escrito distinto (una inactiva, una con otra etiqueta) y una de B
  insert into public.clientes (cuenta_id, tipo, nombre, telefono) values (a, 'persona', 'Baja 1', '+5491166660001') returning id into c1;
  insert into public.clientes (cuenta_id, tipo, nombre, telefono, etiquetas) values (a, 'persona', 'Baja 2', '011 15 6666-0001', array[et_otra]) returning id into c2;
  insert into public.clientes (cuenta_id, tipo, nombre, telefono, estado) values (a, 'persona', 'Baja 3 inactiva', '1166660001', 'inactivo') returning id into c3;
  insert into public.clientes (cuenta_id, tipo, nombre, telefono) values (b, 'persona', 'Baja B', '+5491166660001') returning id into cb;
  perform set_config('t.bj', concat_ws(',', c1, c2, c3, cb), true);
  perform set_config('t.bjotra', et_otra::text, true);

  if not public.kapso_marcar_baja(a, '5491166660001') then
    raise exception 'FALLO: la baja no encontró las fichas';
  end if;
  -- Las tres fichas de A quedan con la baja; la de B no
  if (select count(*) from public.clientes c where c.id in (c1, c2, c3) and c.etiquetas @> array[et_baja]) <> 3 then
    raise exception 'FALLO: la baja no etiquetó todas las fichas con ese teléfono';
  end if;
  if not (select etiquetas @> array[et_otra] from public.clientes where id = c2) then
    raise exception 'FALLO: la baja pisó una etiqueta que ya tenía la ficha';
  end if;
  if (select etiquetas from public.clientes where id = cb) <> '{}'
     or exists (select 1 from public.etiquetas where cuenta_id = b and lower(nombre) = 'no enviar whatsapp') then
    raise exception 'FALLO: la baja de una cuenta tocó fichas o etiquetas de otra';
  end if;
  -- Una nota por ficha
  select count(*) into n from public.actividades
    where cliente_id in (c1, c2, c3) and titulo = 'Pidió no recibir más mensajes por WhatsApp';
  if n <> 3 then raise exception 'FALLO: habría que tener 3 notas de baja y hay %', n; end if;
  -- Repetir no duplica notas ni etiquetas
  if not public.kapso_marcar_baja(a, '011 15 6666-0001') then
    raise exception 'FALLO: repetir la baja devolvió false';
  end if;
  select count(*) into n from public.actividades
    where cliente_id in (c1, c2, c3) and titulo = 'Pidió no recibir más mensajes por WhatsApp';
  if n <> 3 then raise exception 'FALLO: repetir la baja duplicó notas (%)', n; end if;
  if (select count(*) from public.etiquetas where cuenta_id = a and lower(nombre) = 'no enviar whatsapp') <> 1 then
    raise exception 'FALLO: la etiqueta de baja se duplicó';
  end if;
  -- Una ficha nueva con el mismo número que aparece después: la próxima baja la alcanza, solo ella suma nota
  insert into public.clientes (cuenta_id, tipo, nombre, telefono) values (a, 'persona', 'Baja 4 nueva', '+54 9 11 6666-0001') returning id into c1;
  perform public.kapso_marcar_baja(a, '5491166660001');
  if (select count(*) from public.actividades where cliente_id = c1 and titulo = 'Pidió no recibir más mensajes por WhatsApp') <> 1
     or (select count(*) from public.actividades where cliente_id in (c1) and titulo = 'Pidió no recibir más mensajes por WhatsApp') <> 1
     or (select count(*) from public.clientes where cuenta_id = a and nombre like 'Baja%' and etiquetas @> array[et_baja]) <> 4 then
    raise exception 'FALLO: la ficha nueva no recibió la baja o se repitieron notas en las anteriores';
  end if;
end $$;

-- NaN e infinito en el stock: se rechazan en las funciones y en la tabla
select set_config('request.jwt.claim.sub', current_setting('t.kpu'), true);
set local role authenticated;
do $$
declare p bigint := current_setting('t.sp1')::bigint; r jsonb;
begin
  begin perform public.stock_registrar(p, 'entrada', 'NaN'::numeric, null); raise exception 'FALLO: entrada NaN';
  exception when sqlstate '22023' then null; end;
  begin perform public.stock_registrar(p, 'entrada', 'Infinity'::numeric, null); raise exception 'FALLO: entrada Infinity';
  exception when sqlstate '22023' then null; end;
  begin perform public.stock_registrar(p, 'salida', '-Infinity'::numeric, 'x'); raise exception 'FALLO: salida -Infinity';
  exception when sqlstate '22023' then null; end;
  begin perform public.stock_registrar(p, 'ajuste', 'NaN'::numeric, 'x'); raise exception 'FALLO: ajuste NaN';
  exception when sqlstate '22023' then null; end;
  begin perform public.stock_configurar(p, true, 'NaN'::numeric, null); raise exception 'FALLO: mínimo NaN';
  exception when sqlstate '22023' then null; end;
  begin perform public.stock_configurar(p, true, 1, 'NaN'::numeric); raise exception 'FALLO: inicial NaN';
  exception when sqlstate '22023' then null; end;
  r := public.stock_cargar(jsonb_build_array(jsonb_build_object('producto_id', p, 'minimo', 'NaN')));
  if (r ->> 'procesados')::int <> 0 or jsonb_array_length(r -> 'errores') <> 1 then
    raise exception 'FALLO: stock_cargar aceptó un mínimo NaN: %', r;
  end if;
  if (select stock_actual <> 'NaN'::numeric and stock_minimo <> 'NaN'::numeric from public.stock_resumen where id = p) is not true then
    raise exception 'FALLO: el stock del producto quedó con NaN';
  end if;
end $$;
reset role;
select set_config('request.jwt.claim.sub', '', true);
do $$
begin
  begin
    insert into public.stock_movimientos (cuenta_id, producto_id, cantidad, tipo)
      values (current_setting('t.kpa')::bigint, current_setting('t.sp1')::bigint, 'NaN'::numeric, 'entrada');
    raise exception 'FALLO: la tabla aceptó un movimiento NaN';
  exception when check_violation then null; end;
  begin
    update public.productos set stock_minimo = 'NaN'::numeric where id = current_setting('t.sp1')::bigint;
    raise exception 'FALLO: la tabla aceptó un stock_minimo NaN';
  exception when check_violation then null; end;
end $$;

-- ----------------------------------------------------------------------------
-- 15) Códigos de producto y recuento de stock (20261204100000)
-- ----------------------------------------------------------------------------
select set_config('request.jwt.claim.sub', '', true);
do $$
declare
  a bigint := current_setting('t.kpa')::bigint; b bigint; uv2 uuid := gen_random_uuid();
  r1 bigint; r2 bigint; r3 bigint; r4 bigint; r5 bigint; r6 bigint; rb bigint; rd1 bigint; rd2 bigint; rd3 bigint; rd4 bigint; rd5 bigint;
  cols text; f1 timestamptz; f2 timestamptz;
begin
  select id into b from public.cuentas where nombre = 'Kapso B';

  -- Los códigos se recortan; vacío queda en null; el largo tiene tope
  insert into public.productos (cuenta_id, nombre, precio, codigo_barras, codigo)
    values (a, 'Rec 1', 10, '  7791234567890  ', '   ') returning id into r1;
  if (select codigo_barras from public.productos where id = r1) <> '7791234567890'
     or (select codigo from public.productos where id = r1) is not null then
    raise exception 'FALLO: los códigos no se recortaron o el vacío no quedó en null';
  end if;
  begin
    insert into public.productos (cuenta_id, nombre, precio, codigo) values (a, 'Rec largo', 1, repeat('9', 41));
    raise exception 'FALLO: aceptó un código de 41 caracteres';
  exception when check_violation then null; end;
  begin
    update public.productos set codigo_barras = repeat('9', 41) where id = r1;
    raise exception 'FALLO: aceptó un código de barras de 41 caracteres';
  exception when check_violation then null; end;
  insert into public.productos (cuenta_id, nombre, precio) values (a, 'Rec 2', 20) returning id into r2;
  -- Sin unicidad: dos fichas con el mismo código de barras
  update public.productos set codigo_barras = '7791234567890' where id = r2;
  insert into public.productos (cuenta_id, nombre, precio, codigo) values (a, 'Rec 3', 30, 'INT-3') returning id into r3;
  insert into public.productos (cuenta_id, nombre, precio) values (a, 'Rec 4', 40) returning id into r4;
  insert into public.productos (cuenta_id, nombre, precio) values (a, 'Rec 5', 50) returning id into r5;
  insert into public.productos (cuenta_id, nombre, precio) values (a, 'Rec 6', 60) returning id into r6;
  insert into public.productos (cuenta_id, nombre, precio) values (b, 'Rec B', 5) returning id into rb;

  -- Las vistas: columnas de siempre en el mismo orden, los códigos y las etiquetas (20261211100000) al final, luego el vencimiento (20261214100000), y la búsqueda los incluye
  select string_agg(attname, ',' order by attnum) into cols from pg_attribute
    where attrelid = 'public.productos_resumen'::regclass and attnum > 0 and not attisdropped;
  if cols <> 'id,nombre,descripcion,precio,activo,creado_en,actualizado_en,creado_por,actualizado_por,oportunidades,creado_por_nombre,actualizado_por_nombre,busqueda,pedidos,codigo_barras,codigo,etiquetas,vence_en' then
    raise exception 'FALLO: columnas de productos_resumen: %', cols;
  end if;
  select string_agg(attname, ',' order by attnum) into cols from pg_attribute
    where attrelid = 'public.stock_resumen'::regclass and attnum > 0 and not attisdropped;
  if cols <> 'id,nombre,precio,activo,controla_stock,stock_minimo,stock_actual,valor,estado,ultimo_movimiento,busqueda,creado_en,actualizado_en,codigo_barras,codigo,vence_en' then
    raise exception 'FALLO: columnas de stock_resumen: %', cols;
  end if;
  if not exists (select 1 from public.productos_resumen where id = r1 and busqueda like '%7791234567890%' and codigo_barras = '7791234567890')
     or not exists (select 1 from public.productos_resumen where id = r3 and busqueda like '%int-3%' and codigo = 'INT-3')
     or not exists (select 1 from public.stock_resumen where id = r2 and busqueda like '%7791234567890%')
     or not exists (select 1 from public.stock_resumen where id = r3 and busqueda like '%int-3%') then
    raise exception 'FALLO: la búsqueda de productos_resumen o stock_resumen no incluye los códigos';
  end if;

  -- Backfill (el mismo UPDATE de la migración): copia «Cód. barras <dígitos>» de la descripción, solo si no había
  -- código, y no toca nada más (ni la fecha de modificación)
  insert into public.productos (cuenta_id, nombre, precio, descripcion) values (a, 'Bf 1', 1, 'Leche. Cód. barras 7790070410120') returning id into rd1;
  insert into public.productos (cuenta_id, nombre, precio, descripcion, codigo_barras) values (a, 'Bf 2', 1, 'Cód. barras 111', '999') returning id into rd2;
  insert into public.productos (cuenta_id, nombre, precio, descripcion) values (a, 'Bf 3', 1, 'Sin código de ningún tipo') returning id into rd3;
  insert into public.productos (cuenta_id, nombre, precio, descripcion) values (a, 'Bf 4', 1, 'Cód. barras ' || repeat('7', 41)) returning id into rd4;
  insert into public.productos (cuenta_id, nombre, precio, descripcion) values (a, 'Bf 5', 1, 'CÓD. BARRAS 7790000000001') returning id into rd5;
  select actualizado_en into f1 from public.productos where id = rd1;
  perform pg_sleep(0.01);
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
  select actualizado_en into f2 from public.productos where id = rd1;
  if (select codigo_barras from public.productos where id = rd1) <> '7790070410120'
     or (select codigo_barras from public.productos where id = rd2) <> '999'
     or (select codigo_barras from public.productos where id = rd3) is not null
     or (select codigo_barras from public.productos where id = rd4) is not null
     or (select codigo_barras from public.productos where id = rd5) is distinct from '7790000000001'
     or (select descripcion from public.productos where id = rd1) <> 'Leche. Cód. barras 7790070410120'
     or f1 <> f2 then
    raise exception 'FALLO: el backfill de códigos de barras no hizo lo esperado';
  end if;

  perform set_config('t.rc', concat_ws(',', r1, r2, r3, r4, r5, r6, rb), true);

  -- Un vendedor con el módulo productos escribe los códigos pero no tiene stock (ni recuento)
  insert into auth.users (id, aud, role, email) values (uv2, 'authenticated', 'authenticated', 'vend-prod-a@prueba.invalid');
  insert into public.usuarios (id, nombre, apellido, email, rol, cuenta_id, modulos, plataforma)
    values (uv2, 'Vend', 'ProdA', 'vend-prod-a@prueba.invalid', 'vendedor', a, '{productos}', false);
  perform set_config('t.rcv', uv2::text, true);
end $$;

select set_config('request.jwt.claim.sub', current_setting('t.rcv'), true);
set local role authenticated;
do $$
declare ids bigint[] := string_to_array(current_setting('t.rc'), ',')::bigint[];
begin
  update public.productos set codigo = 'V-1', codigo_barras = ' 123 ' where id = ids[4];
  if (select codigo from public.productos where id = ids[4]) <> 'V-1'
     or (select codigo_barras from public.productos where id = ids[4]) <> '123' then
    raise exception 'FALLO: un vendedor con productos no pudo escribir los códigos';
  end if;
  insert into public.productos (nombre, precio, codigo_barras, codigo) values ('Rec V', 1, '555', 'Z');
  begin
    perform public.stock_recontar('[]'::jsonb);
    raise exception 'FALLO: un vendedor sin el módulo stock pudo recontar';
  exception when sqlstate '42501' then null; end;
end $$;
reset role;

-- Administrador de A: recuento
select set_config('request.jwt.claim.sub', current_setting('t.kpu'), true);
set local role authenticated;
do $$
declare
  ids bigint[] := string_to_array(current_setting('t.rc'), ',')::bigint[];
  r1 bigint := ids[1]; r2 bigint := ids[2]; r3 bigint := ids[3]; r4 bigint := ids[4]; r5 bigint := ids[5]; r6 bigint := ids[6]; rb bigint := ids[7];
  r jsonb; items jsonb; i int;
begin
  -- Producto sin control: se activa y queda en lo contado (movimiento «inicial»)
  r := public.stock_recontar(jsonb_build_array(jsonb_build_object('producto_id', r1, 'cantidad', 7, 'minimo', 2)));
  if r <> '{"procesados":1,"sin_cambios":0,"errores":[]}'::jsonb then raise exception 'FALLO: recuento inicial: %', r; end if;
  if not exists (select 1 from public.stock_resumen where id = r1 and controla_stock and stock_actual = 7 and stock_minimo = 2)
     or (select count(*) from public.stock_movimientos where producto_id = r1 and tipo = 'inicial' and cantidad = 7 and motivo = 'Recuento desde archivo') <> 1 then
    raise exception 'FALLO: el recuento no dejó el producto controlado con 7 unidades';
  end if;

  -- Repetir el mismo archivo no registra nada
  r := public.stock_recontar(jsonb_build_array(jsonb_build_object('producto_id', r1, 'cantidad', 7, 'minimo', 2)));
  if r <> '{"procesados":0,"sin_cambios":1,"errores":[]}'::jsonb
     or (select count(*) from public.stock_movimientos where producto_id = r1) <> 1 then
    raise exception 'FALLO: repetir el recuento registró algo: %', r;
  end if;

  -- Controla: el archivo manda, aunque haya stock cargado; queda un ajuste por la diferencia
  r := public.stock_recontar(jsonb_build_array(jsonb_build_object('producto_id', r1, 'cantidad', 4)));
  if r ->> 'procesados' <> '1'
     or (select stock_actual from public.stock_resumen where id = r1) <> 4
     or (select stock_minimo from public.stock_resumen where id = r1) <> 2
     or (select cantidad from public.stock_movimientos where producto_id = r1 and tipo = 'ajuste') <> -3
     or (select motivo from public.stock_movimientos where producto_id = r1 and tipo = 'ajuste') <> 'Recuento desde archivo' then
    raise exception 'FALLO: el recuento no pisó el stock existente con un ajuste de -3 (y sin tocar el mínimo): %', r;
  end if;

  -- Sin diferencia de stock pero con mínimo distinto: se actualiza el mínimo y no hay movimiento nuevo
  r := public.stock_recontar(jsonb_build_array(jsonb_build_object('producto_id', r1, 'cantidad', 4, 'minimo', 3)));
  if r ->> 'procesados' <> '1' or r ->> 'sin_cambios' <> '0'
     or (select stock_minimo from public.stock_resumen where id = r1) <> 3
     or (select count(*) from public.stock_movimientos where producto_id = r1) <> 2 then
    raise exception 'FALLO: cambiar solo el mínimo registró un movimiento: %', r;
  end if;
  -- Mínimo null o igual, sin diferencia: sin cambios
  r := public.stock_recontar(jsonb_build_array(
    jsonb_build_object('producto_id', r1, 'cantidad', 4, 'minimo', null)));
  if r ->> 'sin_cambios' <> '1' or (select stock_minimo from public.stock_resumen where id = r1) <> 3 then
    raise exception 'FALLO: un mínimo null cambió el mínimo: %', r;
  end if;

  -- Producto sin control contado en 0: se activa y no hay movimiento
  r := public.stock_recontar(jsonb_build_array(jsonb_build_object('producto_id', r2, 'cantidad', 0)));
  if r ->> 'procesados' <> '1'
     or not exists (select 1 from public.stock_resumen where id = r2 and controla_stock and stock_actual = 0)
     or (select count(*) from public.stock_movimientos where producto_id = r2) <> 0 then
    raise exception 'FALLO: contar 0 en un producto sin control: %', r;
  end if;

  -- Con historial de antes (dejó de controlarse con stock): se vuelve a activar y el archivo manda
  perform public.stock_configurar(r3, true, 0, 10);
  perform public.stock_configurar(r3, false, null);
  r := public.stock_recontar(jsonb_build_array(jsonb_build_object('producto_id', r3, 'cantidad', 0)));
  if r ->> 'procesados' <> '1'
     or not exists (select 1 from public.stock_resumen where id = r3 and controla_stock and stock_actual = 0)
     or (select count(*) from public.stock_movimientos where producto_id = r3 and tipo = 'ajuste' and cantidad = -10) <> 1 then
    raise exception 'FALLO: recontar un producto con historial: %', r;
  end if;
  -- Historial que suma 0 (stock 0): la diferencia es «ajuste», no «inicial», porque ya hubo movimientos
  perform public.stock_configurar(r3, false, null);
  r := public.stock_recontar(jsonb_build_array(jsonb_build_object('producto_id', r3, 'cantidad', 5)));
  if r ->> 'procesados' <> '1'
     or (select count(*) from public.stock_movimientos where producto_id = r3 and tipo = 'ajuste' and cantidad = 5) <> 1
     or exists (select 1 from public.stock_movimientos where producto_id = r3 and tipo = 'inicial' and cantidad = 5) then
    raise exception 'FALLO: recontar con historial en 0 no registró un ajuste: %', r;
  end if;

  -- Un lote con de todo: lo válido entra y cada ítem inválido se informa sin abortar el lote
  r := public.stock_recontar(jsonb_build_array(
    jsonb_build_object('producto_id', r4, 'cantidad', 5),                -- ok
    jsonb_build_object('producto_id', r4, 'cantidad', 6),                -- repetido
    jsonb_build_object('producto_id', rb, 'cantidad', 3),                -- de otra cuenta
    jsonb_build_object('producto_id', 999999999, 'cantidad', 1),         -- no existe
    jsonb_build_object('producto_id', r1, 'cantidad', -1),               -- negativo
    jsonb_build_object('producto_id', r2, 'cantidad', 1.234),           -- 3 decimales
    jsonb_build_object('producto_id', r3, 'cantidad', 'NaN'),            -- texto, no número
    jsonb_build_object('cantidad', 4),                                   -- sin producto
    to_jsonb(5),                                                         -- no es un objeto
    jsonb_build_object('producto_id', '7', 'cantidad', 1),               -- producto_id como texto
    jsonb_build_object('producto_id', r5),                               -- sin cantidad
    jsonb_build_object('producto_id', r6, 'cantidad', 1, 'minimo', -1)  -- mínimo negativo
  ));
  if r ->> 'procesados' <> '1' or jsonb_array_length(r -> 'errores') <> 11 then
    raise exception 'FALLO: el lote mixto no dio 1 procesado y 11 errores: %', r;
  end if;
  if (select stock_actual from public.stock_resumen where id = r4) <> 5
     or (select stock_actual from public.stock_resumen where id = r1) <> 4
     or exists (select 1 from public.stock_resumen where id in (r5, r6) and controla_stock) then
    raise exception 'FALLO: un ítem inválido dejó cambios';
  end if;
  if not exists (select 1 from jsonb_array_elements(r -> 'errores') e
                 where (e ->> 'producto_id')::bigint = rb and e ->> 'motivo' = 'El producto no existe') then
    raise exception 'FALLO: el producto de otra cuenta no figura como inexistente: %', r;
  end if;

  -- Stock negativo y conteo máximo: la diferencia no entra en numeric(12, 2) y el motivo sale en español
  perform public.stock_registrar(r1, 'salida', 6, 'Prueba');   -- 4 - 6 = -2
  r := public.stock_recontar(jsonb_build_array(jsonb_build_object('producto_id', r1, 'cantidad', 9999999999)));
  if r ->> 'procesados' <> '0'
     or r -> 'errores' -> 0 ->> 'motivo' is distinct from 'La diferencia con el stock actual es demasiado grande' then
    raise exception 'FALLO: una diferencia enorme en el recuento: %', r;
  end if;

  -- Tope de 500 y formato del argumento
  begin perform public.stock_recontar('{}'::jsonb); raise exception 'FALLO: aceptó un objeto';
  exception when sqlstate '22023' then null; end;
  begin perform public.stock_recontar(null); raise exception 'FALLO: aceptó null';
  exception when sqlstate '22023' then null; end;
  select jsonb_agg(jsonb_build_object('producto_id', r4, 'cantidad', 1)) into items from generate_series(1, 501);
  begin perform public.stock_recontar(items); raise exception 'FALLO: aceptó 501 productos';
  exception when sqlstate '22023' then null; end;
  select jsonb_agg(jsonb_build_object('producto_id', r4, 'cantidad', 5)) into items from generate_series(1, 500);
  r := public.stock_recontar(items);
  if jsonb_array_length(r -> 'errores') <> 499 or r ->> 'sin_cambios' <> '1' then
    raise exception 'FALLO: 500 ítems del mismo producto: %', r;
  end if;
end $$;
reset role;

-- Administrador de una cuenta SIN el módulo stock (Kapso B) y vendedor sin stock: 42501
select set_config('request.jwt.claim.sub', current_setting('t.kpub'), true);
set local role authenticated;
do $$
begin
  begin
    perform public.stock_recontar(jsonb_build_array(jsonb_build_object('producto_id', (string_to_array(current_setting('t.rc'), ','))[7]::bigint, 'cantidad', 3)));
    raise exception 'FALLO: una cuenta sin el módulo stock pudo recontar';
  exception when sqlstate '42501' then null; end;
end $$;
reset role;
select set_config('request.jwt.claim.sub', current_setting('t.kpv'), true);
set local role authenticated;
do $$
begin
  begin
    perform public.stock_recontar('[]'::jsonb);
    raise exception 'FALLO: un vendedor sin stock pudo recontar';
  exception when sqlstate '42501' then null; end;
end $$;
reset role;
select set_config('request.jwt.claim.sub', '', true);
do $$
declare rb bigint := (string_to_array(current_setting('t.rc'), ','))[7]::bigint;
begin
  if exists (select 1 from public.stock_movimientos where producto_id = rb) or (select controla_stock from public.productos where id = rb) then
    raise exception 'FALLO: el recuento de A tocó un producto de B';
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- 16) Mensajes de la respuesta automática de WhatsApp (20261204110000)
-- ----------------------------------------------------------------------------
-- Sin acceso directo desde la API
select set_config('request.jwt.claim.sub', current_setting('t.kpu'), true);
set local role authenticated;
do $$
begin
  begin
    perform 1 from public.whatsapp_mensajes;
    raise exception 'FALLO: authenticated lee whatsapp_mensajes directo';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.whatsapp_mensajes (cuenta_id) values (current_setting('t.kpa')::bigint);
    raise exception 'FALLO: authenticated escribe whatsapp_mensajes directo';
  exception when insufficient_privilege then null; end;
end $$;

-- Sin configuración todavía: los valores por defecto
do $$
declare r jsonb;
begin
  r := public.whatsapp_mensajes_leer();
  if r <> jsonb_build_object('activo', true, 'bienvenida', null, 'fuera_de_horario', null, 'usa_horario', false,
       'horarios', '{}'::jsonb, 'zona_horaria', 'America/Argentina/Buenos_Aires', 'actualizada_en', null) then
    raise exception 'FALLO: los valores por defecto de whatsapp_mensajes_leer: %', r;
  end if;

  -- Guardar crea la fila, recorta el texto y acepta tramos
  r := public.whatsapp_mensajes_guardar(jsonb_build_object(
    'bienvenida', '  Hola, ¿en qué te ayudamos?  ',
    'fuera_de_horario', 'Estamos cerrados',
    'usa_horario', true,
    'horarios', jsonb_build_object(
      'lun', jsonb_build_array(jsonb_build_array('08:00', '13:00'), jsonb_build_array('16:00', '21:00')),
      'sab', jsonb_build_array(jsonb_build_array('00:00', '24:00')),
      'dom', '[]'::jsonb)));
  if r ->> 'bienvenida' <> 'Hola, ¿en qué te ayudamos?' or r ->> 'fuera_de_horario' <> 'Estamos cerrados'
     or (r ->> 'usa_horario')::boolean is not true or (r ->> 'activo')::boolean is not true
     or r ->> 'zona_horaria' <> 'America/Argentina/Buenos_Aires' or r ->> 'actualizada_en' is null
     or jsonb_array_length(r -> 'horarios' -> 'lun') <> 2 then
    raise exception 'FALLO: whatsapp_mensajes_guardar: %', r;
  end if;
  if public.whatsapp_mensajes_leer() <> r then raise exception 'FALLO: leer no devuelve lo guardado'; end if;

  -- Guardar parcial: lo que no viene queda como estaba
  r := public.whatsapp_mensajes_guardar('{"activo": false, "zona_horaria": "America/Argentina/Cordoba"}'::jsonb);
  if (r ->> 'activo')::boolean is not false or r ->> 'zona_horaria' <> 'America/Argentina/Cordoba'
     or r ->> 'bienvenida' <> 'Hola, ¿en qué te ayudamos?' or jsonb_array_length(r -> 'horarios' -> 'lun') <> 2 then
    raise exception 'FALLO: un guardado parcial pisó lo anterior: %', r;
  end if;
  -- null o vacío quitan el mensaje; horarios null = sin horarios
  r := public.whatsapp_mensajes_guardar('{"bienvenida": null, "fuera_de_horario": "   ", "horarios": null}'::jsonb);
  if r -> 'bienvenida' <> 'null'::jsonb or r -> 'fuera_de_horario' <> 'null'::jsonb or r -> 'horarios' <> '{}'::jsonb then
    raise exception 'FALLO: no se pudieron quitar los mensajes: %', r;
  end if;
end $$;

-- Datos inválidos: 22023 con mensaje en español, y no cambian lo guardado
do $$
declare
  casos jsonb[] := array[
    '[]'::jsonb, '"hola"'::jsonb, 'null'::jsonb,
    '{"activo": "si"}'::jsonb, '{"usa_horario": 1}'::jsonb,
    '{"bienvenida": 5}'::jsonb, '{"fuera_de_horario": true}'::jsonb,
    '{"cosa_rara": 1}'::jsonb,
    '{"zona_horaria": "Marte/Olimpo"}'::jsonb, '{"zona_horaria": ""}'::jsonb, '{"zona_horaria": 3}'::jsonb,
    -- existen en pg_timezone_names pero Intl.DateTimeFormat (webhook) puede rechazarlos
    '{"zona_horaria": "posix/America/La_Paz"}'::jsonb, '{"zona_horaria": "right/America/La_Paz"}'::jsonb,
    '{"zona_horaria": "Etc/GMT+3"}'::jsonb, '{"zona_horaria": "EST5EDT"}'::jsonb,
    '{"horarios": []}'::jsonb, '{"horarios": "lun"}'::jsonb,
    '{"horarios": {"lunes": [["08:00","13:00"]]}}'::jsonb,
    '{"horarios": {"lun": "08:00-13:00"}}'::jsonb,
    '{"horarios": {"lun": [["01:00","02:00"],["03:00","04:00"],["05:00","06:00"],["07:00","08:00"]]}}'::jsonb,
    '{"horarios": {"lun": [["13:00","08:00"]]}}'::jsonb,
    '{"horarios": {"lun": [["08:00","08:00"]]}}'::jsonb,
    '{"horarios": {"lun": [["8:00","13:00"]]}}'::jsonb,
    '{"horarios": {"lun": [["08:00","25:00"]]}}'::jsonb,
    '{"horarios": {"lun": [["08:60","13:00"]]}}'::jsonb,
    '{"horarios": {"lun": [["24:00","24:00"]]}}'::jsonb,
    '{"horarios": {"lun": [["08:00"]]}}'::jsonb,
    '{"horarios": {"lun": [[8, 13]]}}'::jsonb,
    '{"horarios": {"lun": [["08:00","13:00","14:00"]]}}'::jsonb,
    '{"horarios": {"lun": ["08:00","13:00"]}}'::jsonb,
    '{"horarios": {"lun": [["08:00","13:00"],["12:00","14:00"]]}}'::jsonb,
    '{"horarios": {"vie": [["16:00","21:00"],["08:00","10:00"],["09:00","24:00"]]}}'::jsonb
  ];
  c jsonb; g jsonb; antes jsonb := public.whatsapp_mensajes_leer();
begin
  casos := casos || jsonb_build_object('bienvenida', repeat('a', 601)) || jsonb_build_object('fuera_de_horario', repeat('b', 601));
  foreach c in array casos loop
    begin
      perform public.whatsapp_mensajes_guardar(c);
      raise exception 'FALLO: whatsapp_mensajes_guardar aceptó %', c;
    exception when sqlstate '22023' then null; end;
  end loop;
  if public.whatsapp_mensajes_leer() <> antes then raise exception 'FALLO: un guardado inválido cambió la configuración'; end if;
  -- 600 caracteres sí; UTC y Región/Ciudad también
  perform public.whatsapp_mensajes_guardar(jsonb_build_object('bienvenida', repeat('a', 600)));
  perform public.whatsapp_mensajes_guardar('{"zona_horaria": "UTC"}'::jsonb);
  perform public.whatsapp_mensajes_guardar(jsonb_build_object('zona_horaria', antes ->> 'zona_horaria'));
  -- Tramos que se pisan: mismo mensaje que la pantalla
  begin
    perform public.whatsapp_mensajes_guardar('{"horarios": {"mie": [["16:00","21:00"],["08:00","17:00"]]}}'::jsonb);
    raise exception 'FALLO: whatsapp_mensajes_guardar aceptó tramos que se pisan';
  exception when sqlstate '22023' then
    if sqlerrm <> 'Miércoles: los horarios se pisan' then raise exception 'FALLO: mensaje de tramos pisados: %', sqlerrm; end if;
  end;
  -- Tramos que se tocan valen; una bienvenida de solo saltos y tabs queda null
  g := public.whatsapp_mensajes_guardar(jsonb_build_object('bienvenida', E'\n\t \r\n',
    'horarios', '{"lun": [["13:00","17:00"],["08:00","13:00"]]}'::jsonb));
  if g ->> 'bienvenida' is not null or g -> 'horarios' -> 'lun' is null then
    raise exception 'FALLO: blancos o tramos contiguos: %', g;
  end if;
  perform public.whatsapp_mensajes_guardar(jsonb_build_object('bienvenida', repeat('a', 600), 'horarios', antes -> 'horarios'));
end $$;
reset role;

-- Un administrador de A no ve ni toca lo de B
select set_config('request.jwt.claim.sub', current_setting('t.kpub'), true);
set local role authenticated;
do $$
declare r jsonb;
begin
  if (public.whatsapp_mensajes_leer() ->> 'bienvenida') is not null then
    raise exception 'FALLO: B lee la bienvenida de A';
  end if;
  r := public.whatsapp_mensajes_guardar('{"bienvenida": "Hola desde B", "activo": false}'::jsonb);
  if r ->> 'bienvenida' <> 'Hola desde B' then raise exception 'FALLO: B no pudo guardar lo suyo'; end if;
end $$;
reset role;
select set_config('request.jwt.claim.sub', '', true);
do $$
declare a bigint := current_setting('t.kpa')::bigint; b bigint;
begin
  select id into b from public.cuentas where nombre = 'Kapso B';
  if (select count(*) from public.whatsapp_mensajes where cuenta_id in (a, b)) <> 2
     or (select bienvenida from public.whatsapp_mensajes where cuenta_id = a) <> repeat('a', 600)
     or (select bienvenida from public.whatsapp_mensajes where cuenta_id = b) <> 'Hola desde B'
     or (select activo from public.whatsapp_mensajes where cuenta_id = a) is not false then
    raise exception 'FALLO: lo guardado por A y por B se mezcló';
  end if;

  -- Quien escribe directo (service_role) también pasa por la validación
  begin
    insert into public.whatsapp_mensajes (cuenta_id, horarios) values (current_setting('t.y')::bigint, '{"lun":[["10:00","09:00"]]}'::jsonb);
    raise exception 'FALLO: la tabla aceptó un horario con el fin antes del inicio';
  exception when sqlstate '22023' then null; end;
  begin
    insert into public.whatsapp_mensajes (cuenta_id, zona_horaria) values (current_setting('t.y')::bigint, 'No/Existe');
    raise exception 'FALLO: la tabla aceptó una zona horaria inexistente';
  exception when sqlstate '22023' then null; end;
  begin
    insert into public.whatsapp_mensajes (cuenta_id, bienvenida) values (current_setting('t.y')::bigint, repeat('x', 601));
    raise exception 'FALLO: la tabla aceptó una bienvenida de 601 caracteres';
  exception when check_violation then null; end;

  -- Una cuenta suspendida: ni su administrador lee ni guarda
  update public.cuentas set activa = false where id = b;
end $$;
select set_config('request.jwt.claim.sub', current_setting('t.kpub'), true);
set local role authenticated;
do $$
begin
  begin
    perform public.whatsapp_mensajes_leer();
    raise exception 'FALLO: una cuenta suspendida leyó los mensajes';
  exception when sqlstate '42501' then
    if sqlerrm not like 'La cuenta no tiene acceso%' then raise exception 'FALLO: mensaje inesperado: %', sqlerrm; end if;
  end;
  begin
    perform public.whatsapp_mensajes_guardar('{"activo": true}'::jsonb);
    raise exception 'FALLO: una cuenta suspendida guardó los mensajes';
  exception when sqlstate '42501' then null; end;
end $$;
reset role;
select set_config('request.jwt.claim.sub', '', true);
update public.cuentas set activa = true where nombre = 'Kapso B';

-- Un vendedor no lee ni guarda
select set_config('request.jwt.claim.sub', current_setting('t.kpv'), true);
set local role authenticated;
do $$
begin
  begin
    perform public.whatsapp_mensajes_leer();
    raise exception 'FALLO: un vendedor leyó los mensajes';
  exception when sqlstate '42501' then null; end;
  begin
    perform public.whatsapp_mensajes_guardar('{"activo": true}'::jsonb);
    raise exception 'FALLO: un vendedor guardó los mensajes';
  exception when sqlstate '42501' then null; end;
end $$;
reset role;
select set_config('request.jwt.claim.sub', '', true);

-- ----------------------------------------------------------------------------
-- 17) La landing no vende lo que no hay (20261204120000)
-- ----------------------------------------------------------------------------
do $$
declare
  c bigint; u uuid := gen_random_uuid(); leche bigint; manteca bigint; pan bigint; queso bigint; yogur bigint; cl bigint; vino bigint;
  v_json jsonb := '{"form":{"fields":[{"id":"n","type":"text","target":"full_name","label":"Nombre","required":true},{"id":"e","type":"email","target":"email","label":"Email"}],"consent":{"enabled":false}},"carrito":{"activo":true,"entrega":"ninguna"}}'::jsonb;
begin
  insert into public.cuentas (nombre) values ('Landing stock') returning id into c;
  perform public.cuenta_sembrar(c);
  update public.cuentas set modulos = array['panel', 'clientes', 'pedidos', 'landings', 'productos', 'stock']::text[] where id = c;
  insert into auth.users (id, aud, role, email) values (u, 'authenticated', 'authenticated', 'admin-lstock@prueba.invalid');
  insert into public.usuarios (id, nombre, apellido, email, rol, cuenta_id, modulos, plataforma)
    values (u, 'Admin', 'LStock', 'admin-lstock@prueba.invalid', 'administrador', c, '{}', false);
  insert into public.landings (cuenta_id, nombre, slug, estado, borrador, publicada)
    values (c, 'Landing stock', 'prueba-landing-stock', 'publicada', v_json, v_json);

  insert into public.productos (cuenta_id, nombre, precio) values (c, 'Leche Entera 1 L', 100) returning id into leche;
  insert into public.productos (cuenta_id, nombre, precio) values (c, 'Manteca 200 g', 200) returning id into manteca;
  insert into public.productos (cuenta_id, nombre, precio) values (c, 'Pan Lactal', 300) returning id into pan;
  insert into public.productos (cuenta_id, nombre, precio) values (c, 'Queso Cremoso', 400) returning id into queso;
  insert into public.productos (cuenta_id, nombre, precio) values (c, 'Yogur', 50) returning id into yogur;
  insert into public.productos (cuenta_id, nombre, precio) values (c, 'Vino | Malbec', 900) returning id into vino;
  update public.productos set controla_stock = true where id in (leche, manteca, queso, yogur, vino);
  insert into public.stock_movimientos (cuenta_id, producto_id, cantidad, tipo) values
    (c, leche, 5, 'inicial'), (c, queso, 3, 'inicial'), (c, yogur, -2, 'ajuste');   -- manteca y vino: 0; pan no controla
  insert into public.clientes (cuenta_id, tipo, nombre) values (c, 'persona', 'Cliente manual') returning id into cl;

  perform set_config('t.ls', concat_ws(',', c, leche, manteca, pan, queso, yogur, cl, vino), true);
end $$;

select set_config('request.headers', '{"cf-connecting-ip":"203.0.113.77"}', true);
set local role anon;
do $$
declare
  ids bigint[] := string_to_array(current_setting('t.ls'), ',')::bigint[];
  leche bigint := ids[2]; manteca bigint := ids[3]; pan bigint := ids[4]; queso bigint := ids[5]; vino bigint := ids[8];
  base jsonb; caso jsonb; r jsonb; nombres text; v_detail text;
  casos jsonb; i int := 0;
begin
  -- El catálogo no lista lo que está en 0 o en negativo; lo que no controla stock sigue
  select string_agg(e ->> 'nombre', ' | ' order by e ->> 'nombre') into nombres
  from jsonb_array_elements(public.landing_productos('prueba-landing-stock')) e;
  if nombres is distinct from 'Leche Entera 1 L | Pan Lactal | Queso Cremoso' then
    raise exception 'FALLO: el catálogo de la landing con stock: %', nombres;
  end if;

  base := jsonb_build_object('slug', 'prueba-landing-stock', 'nombre', 'Comprador Rechazo',
    'telefono', '1155550001', 'entrega', 'retiro');
  casos := jsonb_build_array(
    jsonb_build_object('esperado', 'sin_stock: Leche Entera 1 L',
      'lineas', jsonb_build_array(jsonb_build_object('producto_id', leche, 'cantidad', 6))),
    jsonb_build_object('esperado', 'sin_stock: Manteca 200 g | Queso Cremoso',
      'lineas', jsonb_build_array(
        jsonb_build_object('producto_id', queso, 'cantidad', 4),
        jsonb_build_object('producto_id', manteca, 'cantidad', 1),
        jsonb_build_object('producto_id', leche, 'cantidad', 1))),
    -- el mismo producto repetido se suma: 3 + 3 > 5
    jsonb_build_object('esperado', 'sin_stock: Leche Entera 1 L',
      'lineas', jsonb_build_array(
        jsonb_build_object('producto_id', leche, 'cantidad', 3),
        jsonb_build_object('producto_id', leche, 'cantidad', 3))),
    jsonb_build_object('esperado', 'sin_stock: Manteca 200 g',
      'lineas', jsonb_build_array(
        jsonb_build_object('producto_id', pan, 'cantidad', 1),
        jsonb_build_object('producto_id', manteca, 'cantidad', 1))),
    -- un «|» dentro del nombre sale como «/»: el separador « | » no se confunde
    jsonb_build_object('esperado', 'sin_stock: Manteca 200 g | Vino / Malbec',
      'lineas', jsonb_build_array(
        jsonb_build_object('producto_id', vino, 'cantidad', 1),
        jsonb_build_object('producto_id', manteca, 'cantidad', 1)))
  );
  -- El rechazo vuelve como respuesta (no como excepción, que desharía los topes de abuso). Cada caso desde
  -- otra conexión: los rechazos tienen su propio tope por conexión (5 cada 10 minutos)
  for caso in select value from jsonb_array_elements(casos) loop
    i := i + 1;
    perform set_config('request.headers', jsonb_build_object('cf-connecting-ip', '203.0.113.' || (100 + i))::text, true);
    r := public.landing_pedido(base || jsonb_build_object('lineas', caso -> 'lineas'));
    if r is distinct from jsonb_build_object('ok', false, 'error', 'sin_stock', 'message', caso ->> 'esperado') then
      raise exception 'FALLO: respuesta de stock inesperada %, se esperaba %', r, caso ->> 'esperado';
    end if;
  end loop;
  perform set_config('request.headers', '{"cf-connecting-ip":"203.0.113.77"}', true);

  -- El pedido con carrito que entra por landing_recibir pasa por el mismo control
  r := public.landing_recibir(jsonb_build_object(
    'slug', 'prueba-landing-stock',
    'answers', jsonb_build_object('n', 'Recibir Rechazo', 'e', 'rechazo@prueba.invalid'),
    'lineas', jsonb_build_array(jsonb_build_object('producto_id', leche, 'cantidad', 6))));
  if r is distinct from '{"ok": false, "error": "sin_stock", "message": "sin_stock: Leche Entera 1 L"}'::jsonb then
    raise exception 'FALLO: respuesta inesperada de landing_recibir sin stock: %', r;
  end if;

  -- Tope por conexión: tras 5 rechazos, esa conexión no puede mandar nada a esa landing (ni algo que sí hay)
  perform set_config('request.headers', '{"cf-connecting-ip":"203.0.113.90"}', true);
  for i in 1..5 loop
    r := public.landing_pedido(base || jsonb_build_object('lineas', jsonb_build_array(
      jsonb_build_object('producto_id', manteca, 'cantidad', i))));
    if r ->> 'error' is distinct from 'sin_stock' then raise exception 'FALLO: rechazo % del tope: %', i, r; end if;
  end loop;
  begin
    perform public.landing_pedido(base || jsonb_build_object('lineas', jsonb_build_array(
      jsonb_build_object('producto_id', pan, 'cantidad', 1))));
    raise exception 'FALLO: pasado el tope de rechazos la conexión siguió pidiendo';
  exception when sqlstate 'P0001' then
    if sqlerrm like 'FALLO:%' then raise; end if;
    get stacked diagnostics v_detail = pg_exception_detail;
    if v_detail is distinct from 'rate_limited' then raise exception 'FALLO: tope de rechazos: % / %', sqlerrm, v_detail; end if;
  end;
  begin
    perform public.landing_recibir(jsonb_build_object('slug', 'prueba-landing-stock',
      'answers', jsonb_build_object('n', 'Recibir Rechazo', 'e', 'rechazo2@prueba.invalid')));
    raise exception 'FALLO: pasado el tope de rechazos la conexión siguió enviando el formulario';
  exception when sqlstate 'P0001' then
    if sqlerrm <> 'rate_limited' then raise; end if;
  end;
  perform set_config('request.headers', '{"cf-connecting-ip":"203.0.113.77"}', true);

  -- Lo que hay alcanza (justo, y con un producto que no controla stock)
  r := public.landing_pedido(base || jsonb_build_object('nombre', 'Comprador Ok', 'lineas', jsonb_build_array(
    jsonb_build_object('producto_id', pan, 'cantidad', 20), jsonb_build_object('producto_id', leche, 'cantidad', 5))));
  if r ->> 'pedido_id' is null then raise exception 'FALLO: un pedido con stock suficiente no se creó'; end if;
  r := public.landing_pedido(base || jsonb_build_object('nombre', 'Comprador Justo', 'lineas', jsonb_build_array(
    jsonb_build_object('producto_id', queso, 'cantidad', 3))));
  if r ->> 'pedido_id' is null then raise exception 'FALLO: pedir exactamente el stock disponible se rechazó'; end if;
end $$;
reset role;

-- Los rechazados no dejaron nada (ni cliente ni pedido); los manuales no tienen el control; sin el módulo, tampoco
do $$
declare
  ids bigint[] := string_to_array(current_setting('t.ls'), ',')::bigint[];
  c bigint := ids[1]; manteca bigint := ids[3]; cl bigint := ids[7]; yogur bigint := ids[6]; r jsonb; nombres text; lid bigint;
begin
  if exists (select 1 from public.clientes where cuenta_id = c and apellido in ('Rechazo')) then
    raise exception 'FALLO: un pedido rechazado por stock dejó un cliente creado';
  end if;
  if (select count(*) from public.pedidos where cuenta_id = c and origen = 'landing') <> 2 then
    raise exception 'FALLO: debía haber exactamente 2 pedidos de landing';
  end if;
  if (select count(*) from public.landing_envios where landing_slug = 'prueba-landing-stock') <> 2
     or exists (select 1 from public.actividades a join public.clientes k on k.id = a.cliente_id
                where a.cuenta_id = c and k.apellido = 'Rechazo') then
    raise exception 'FALLO: un rechazo por stock dejó un envío o una nota';
  end if;
  -- 5 + 1 + 5 rechazos y 2 pedidos: los rechazos gastaron cupo (antes se deshacía con la transacción)
  select l.id into lid from public.landings l where l.slug = 'prueba-landing-stock';
  if coalesce((select n from privado.limites where clave = 'envio:landing:' || lid), 0) < 13
     or coalesce((select n from privado.limites where clave = 'envio:cuenta:' || c), 0) < 13 then
    raise exception 'FALLO: los rechazos por stock no gastaron cupo: %',
      (select jsonb_object_agg(clave, n) from privado.limites where clave like 'envio:%:' || lid or clave = 'envio:cuenta:' || c);
  end if;
  perform set_config('request.headers', '{"cf-connecting-ip":"203.0.113.90"}', true);
  if (select n from privado.limites where clave = 'sin_stock:' || lid || ':' || privado.ip_hash()) is distinct from 5 then
    raise exception 'FALLO: el tope de rechazos por conexión no quedó en 5';
  end if;
  perform set_config('request.headers', '', true);
  -- Pedido manual de un producto sin stock: sigue permitido
  insert into public.pedidos (cliente_id, origen, tipo_entrega, productos)
    values (cl, 'manual', 'retiro', jsonb_build_array(jsonb_build_object('producto_id', manteca, 'cantidad', 4)));
  insert into public.pedidos (cliente_id, origen, tipo_entrega, productos)
    values (cl, 'whatsapp', 'retiro', jsonb_build_array(jsonb_build_object('producto_id', manteca, 'cantidad', 4)));
  -- Sin el módulo stock en la cuenta, el stock cargado no se mira
  update public.cuentas set modulos = array['panel', 'clientes', 'pedidos', 'landings', 'productos']::text[] where id = c;
  select string_agg(e ->> 'nombre', ' | ' order by e ->> 'nombre') into nombres
  from jsonb_array_elements(public.landing_productos('prueba-landing-stock')) e;
  if nombres is distinct from 'Leche Entera 1 L | Manteca 200 g | Pan Lactal | Queso Cremoso | Vino | Malbec | Yogur' then
    raise exception 'FALLO: sin el módulo stock el catálogo no vuelve a listar todo: %', nombres;
  end if;
end $$;
select set_config('request.headers', '{"cf-connecting-ip":"203.0.113.78"}', true);
set local role anon;
do $$
declare
  ids bigint[] := string_to_array(current_setting('t.ls'), ',')::bigint[];
  r jsonb;
begin
  r := public.landing_pedido(jsonb_build_object('slug', 'prueba-landing-stock', 'nombre', 'Comprador Libre',
    'telefono', '1155550002', 'entrega', 'retiro',
    'lineas', jsonb_build_array(jsonb_build_object('producto_id', ids[3], 'cantidad', 2))));
  if r ->> 'pedido_id' is null then raise exception 'FALLO: sin el módulo stock el pedido de un producto sin stock se rechazó'; end if;
end $$;
reset role;
select set_config('request.headers', '', true);

-- ----------------------------------------------------------------------------
-- Marca por cuenta (logo y color): la pone la plataforma, la leen los de la cuenta
-- ----------------------------------------------------------------------------
do $$
begin
  if not has_table_privilege('authenticated', 'public.cuentas', 'select')
     or has_table_privilege('authenticated', 'public.cuentas', 'update')
     or has_table_privilege('authenticated', 'public.cuentas', 'insert')
     or has_table_privilege('authenticated', 'public.cuentas', 'delete') then
    raise exception 'FALLO: authenticated debe leer cuentas (grant de tabla) y no escribirlas';
  end if;
  if not exists (select 1 from storage.buckets where id = 'marcas' and public and file_size_limit = 524288
                 and allowed_mime_types = array['image/png', 'image/jpeg', 'image/webp']) then
    raise exception 'FALLO: el bucket marcas no quedó como se esperaba';
  end if;
  -- El CHECK de la tabla también ata el logo a la carpeta de la cuenta (aunque escriba alguien con más permisos)
  begin
    update public.cuentas set marca_logo = current_setting('t.x') || '/logo.png' where id = current_setting('t.y')::bigint;
    raise exception 'FALLO: el CHECK aceptó un logo de otra cuenta';
  exception when check_violation then null; end;
  begin
    update public.cuentas set marca_color = '#ABCDEF' where id = current_setting('t.y')::bigint;
    raise exception 'FALLO: el CHECK aceptó un color en mayúscula';
  exception when check_violation then null; end;
end $$;

-- Plataforma (adminX): guarda, valida y sube logos
select set_config('request.jwt.claim.sub', current_setting('t.ax'), true);
set local role authenticated;
do $$
declare
  x bigint := current_setting('t.x')::bigint; y bigint := current_setting('t.y')::bigint;
  r jsonb; c jsonb;
begin
  r := public.cuenta_marca_guardar(x, ' #1A2B3C ', x || '/logo_x-1.png');
  if r <> jsonb_build_object('marca_color', '#1a2b3c', 'marca_logo', x || '/logo_x-1.png') then
    raise exception 'FALLO: cuenta_marca_guardar (X): %', r;
  end if;
  r := public.cuenta_marca_guardar(y, '#00ff7f', y || '/Logo.webp');
  if r <> jsonb_build_object('marca_color', '#00ff7f', 'marca_logo', y || '/Logo.webp') then
    raise exception 'FALLO: cuenta_marca_guardar (Y): %', r;
  end if;

  for c in select value from jsonb_array_elements(jsonb_build_array(
    jsonb_build_object('color', '1a2b3c'), jsonb_build_object('color', '#12345'), jsonb_build_object('color', '#1234567'),
    jsonb_build_object('color', '#GGGGGG'), jsonb_build_object('color', 'red'),
    jsonb_build_object('logo', x || '/logo.png'),             -- carpeta de otra cuenta
    jsonb_build_object('logo', y || '/logo.svg'),             -- SVG no
    jsonb_build_object('logo', y || '/logo.jpeg'),
    jsonb_build_object('logo', 'logo.png'),
    jsonb_build_object('logo', y || '/../logo.png'),
    jsonb_build_object('logo', y || '/a b.png'),
    jsonb_build_object('logo', y || '/' || repeat('a', 65) || '.png'),
    jsonb_build_object('logo', y || '/sub/logo.png')
  )) loop
    begin
      perform public.cuenta_marca_guardar(y, c ->> 'color', c ->> 'logo');
      raise exception 'FALLO: cuenta_marca_guardar aceptó %', c;
    exception when sqlstate '22023' then null; end;
  end loop;
  begin
    perform public.cuenta_marca_guardar(-1, null, null);
    raise exception 'FALLO: cuenta_marca_guardar aceptó una cuenta inexistente';
  exception when sqlstate '22023' then null; end;
  begin
    perform public.cuenta_marca_guardar(null, null, null);
    raise exception 'FALLO: cuenta_marca_guardar aceptó una cuenta null';
  exception when sqlstate '22023' then null; end;

  -- Storage: sube a la carpeta de una cuenta que existe, con el mismo formato que marca_logo
  insert into storage.objects (bucket_id, name) values ('marcas', y || '/Logo.webp');
  update storage.objects set name = y || '/Logo2.webp' where bucket_id = 'marcas' and name = y || '/Logo.webp';
  if not found then raise exception 'FALLO: la plataforma no pudo reemplazar un logo'; end if;
  for c in select value from jsonb_array_elements(jsonb_build_array(
    '999999999999/logo.png', y || '/logo.svg', y || '/sub/logo.png', 'logo.png', 'abc/logo.png'
  )) loop
    begin
      insert into storage.objects (bucket_id, name) values ('marcas', c #>> '{}');
      raise exception 'FALLO: storage aceptó %', c;
    exception when insufficient_privilege then null; end;
  end loop;
end $$;
reset role;

-- Vendedor de X: ve la marca de su cuenta y no la de Y
select set_config('request.jwt.claim.sub', current_setting('t.vx'), true);
set local role authenticated;
do $$
begin
  if not exists (select 1 from public.cuentas where id = current_setting('t.x')::bigint
                 and marca_color = '#1a2b3c' and marca_logo = current_setting('t.x') || '/logo_x-1.png') then
    raise exception 'FALLO: el vendedor no ve la marca de su cuenta';
  end if;
  if exists (select 1 from public.cuentas where id = current_setting('t.y')::bigint) then
    raise exception 'FALLO: el vendedor de X ve la cuenta Y (y su marca)';
  end if;
  if exists (select 1 from storage.objects where bucket_id = 'marcas') then
    raise exception 'FALLO: alguien que no es la plataforma lista el bucket marcas';
  end if;
end $$;
reset role;

-- Administrador de Y (no plataforma): ve su marca, no la de X, y no la puede cambiar por ningún lado
select set_config('request.jwt.claim.sub', current_setting('t.ay'), true);
set local role authenticated;
do $$
declare y bigint := current_setting('t.y')::bigint;
begin
  if not exists (select 1 from public.cuentas where id = y and marca_color = '#00ff7f' and marca_logo = y || '/Logo.webp') then
    raise exception 'FALLO: el administrador no ve la marca de su cuenta';
  end if;
  if exists (select 1 from public.cuentas where id = current_setting('t.x')::bigint) then
    raise exception 'FALLO: el administrador de Y ve la cuenta X';
  end if;
  begin
    perform public.cuenta_marca_guardar(y, '#000000', null);
    raise exception 'FALLO: un administrador de cuenta cambió su marca';
  exception when sqlstate '42501' then
    if sqlerrm <> 'Solo el administrador de Dealflow puede cambiar la marca' then raise; end if;
  end;
  begin
    update public.cuentas set marca_color = '#000000' where id = y;
    raise exception 'FALLO: un administrador de cuenta actualizó cuentas directo';
  exception when insufficient_privilege then null; end;
  begin
    insert into storage.objects (bucket_id, name) values ('marcas', y || '/mio.png');
    raise exception 'FALLO: un administrador de cuenta subió un logo';
  exception when insufficient_privilege then null; end;
  update storage.objects set name = y || '/otro.webp' where bucket_id = 'marcas';
  delete from storage.objects where bucket_id = 'marcas';
end $$;
reset role;

-- Plataforma: el logo sigue ahí, se puede borrar, y la marca vuelve a la de Dealflow con null o ''
select set_config('request.jwt.claim.sub', current_setting('t.ax'), true);
set local role authenticated;
do $$
declare y bigint := current_setting('t.y')::bigint; r jsonb;
begin
  if (select count(*) from storage.objects where bucket_id = 'marcas' and name = y || '/Logo2.webp') <> 1 then
    raise exception 'FALLO: un no-plataforma tocó el bucket marcas';
  end if;
  delete from storage.objects where bucket_id = 'marcas' and name = y || '/Logo2.webp';
  if not found then raise exception 'FALLO: la plataforma no pudo borrar un logo'; end if;
  r := public.cuenta_marca_guardar(y, null, '');
  if r <> '{"marca_color": null, "marca_logo": null}'::jsonb then raise exception 'FALLO: volver a la marca de Dealflow (Y): %', r; end if;
  r := public.cuenta_marca_guardar(current_setting('t.x')::bigint, '  ', null);
  if r <> '{"marca_color": null, "marca_logo": null}'::jsonb then raise exception 'FALLO: volver a la marca de Dealflow (X): %', r; end if;
end $$;
reset role;

-- ----------------------------------------------------------------------------
-- 20261205110000: un cliente con ventas no se borra, conteos de las vistas, doble envío de un pedido
-- ----------------------------------------------------------------------------
update public.cuentas set modulos = modulos || array['stock']::text[]
where id = current_setting('t.x')::bigint and not (modulos @> array['stock']::text[]);

select set_config('request.jwt.claim.sub', current_setting('t.ax'), true);
set local role authenticated;
do $$
declare
  v_prod bigint; v_otro bigint; c_pedido bigint; c_ganada bigint; c_libre bigint; v_ped bigint; v_op bigint;
  v_stock numeric; n int;
begin
  insert into public.productos (nombre, precio) values ('Prueba ventas', 100) returning id into v_prod;
  insert into public.productos (nombre, precio) values ('Prueba ventas 2', 50) returning id into v_otro;
  perform public.stock_configurar(v_prod, true, 0, 10);

  -- con un pedido entregado (genera la venta y descuenta 2 del stock)
  insert into public.clientes (tipo, nombre, apellido) values ('persona', 'Con', 'Pedido') returning id into c_pedido;
  insert into public.pedidos (cliente_id, tipo_entrega, productos)
    values (c_pedido, 'retiro', jsonb_build_array(jsonb_build_object('producto_id', v_prod, 'cantidad', 2)))
    returning id into v_ped;
  perform public.pedido_cambiar_estado(v_ped, 'entregado', null);
  select sum(cantidad) into v_stock from public.stock_movimientos where producto_id = v_prod;
  if v_stock <> 8 then raise exception 'FALLO: el stock tras entregar debía ser 8 y es %', v_stock; end if;

  begin
    delete from public.clientes where id = c_pedido;
    raise exception 'FALLO: se borró un cliente con un pedido entregado';
  exception when sqlstate '23503' then
    if sqlerrm <> 'El cliente tiene ventas registradas: marcalo como inactivo en vez de borrarlo' then raise; end if;
  end;
  select sum(cantidad) into v_stock from public.stock_movimientos where producto_id = v_prod;
  if v_stock <> 8 then raise exception 'FALLO: intentar borrar el cliente cambió el stock a %', v_stock; end if;
  if not exists (select 1 from public.pedidos where id = v_ped and estado = 'entregado') then
    raise exception 'FALLO: el pedido entregado no sobrevivió al intento de borrar su cliente';
  end if;

  -- con una oportunidad ganada (sin pedido)
  insert into public.clientes (tipo, nombre, apellido) values ('persona', 'Con', 'Ganada') returning id into c_ganada;
  insert into public.oportunidades (cliente_id, producto_servicio, productos)
    values (c_ganada, 'Venta directa', jsonb_build_array(
      jsonb_build_object('producto_id', v_otro, 'cantidad', 1),
      jsonb_build_object('producto_id', v_prod, 'cantidad', 1)))
    returning id into v_op;
  update public.oportunidades set resultado = 'ganada', fecha_cierre = now() where id = v_op;
  begin
    delete from public.clientes where id = c_ganada;
    raise exception 'FALLO: se borró un cliente con una venta ganada';
  exception when sqlstate '23503' then null;
  end;

  -- sin ventas (una oportunidad abierta y un pedido nuevo): se borra con todo lo suyo
  insert into public.clientes (tipo, nombre, apellido) values ('persona', 'Sin', 'Ventas') returning id into c_libre;
  insert into public.oportunidades (cliente_id, producto_servicio, productos)
    values (c_libre, 'Abierta', jsonb_build_array(jsonb_build_object('producto_id', v_otro, 'cantidad', 1)));
  insert into public.pedidos (cliente_id, tipo_entrega, productos)
    values (c_libre, 'retiro', jsonb_build_array(jsonb_build_object('producto_id', v_otro, 'cantidad', 1)));
  delete from public.clientes where id = c_libre;
  if not found then raise exception 'FALLO: no se pudo borrar un cliente sin ventas'; end if;
  if exists (select 1 from public.pedidos where cliente_id = c_libre) then
    raise exception 'FALLO: el borrado del cliente sin ventas dejó pedidos';
  end if;

  -- productos_resumen y etiquetas_resumen cuentan lo mismo que el `@>` de antes (con RLS, como el CRM)
  select count(*) into n
  from public.productos_resumen pr
  where pr.oportunidades <> (select count(*) from public.oportunidades o
                             where o.productos @> jsonb_build_array(jsonb_build_object('producto_id', pr.id)))
     or pr.pedidos <> (select count(*) from public.pedidos pe
                       where pe.productos @> jsonb_build_array(jsonb_build_object('producto_id', pr.id)));
  if n <> 0 then raise exception 'FALLO: productos_resumen cuenta distinto que antes en % productos', n; end if;
  -- v_prod: la venta del pedido entregado + la ganada directa; un pedido
  if (select oportunidades from public.productos_resumen where id = v_prod) <> 2
     or (select pedidos from public.productos_resumen where id = v_prod) <> 1
     or (select oportunidades from public.productos_resumen where id = v_otro) < 1 then
    raise exception 'FALLO: productos_resumen no ve las ventas de prueba';
  end if;
  update public.clientes set etiquetas = array(select id from public.etiquetas order by id limit 1) where id = c_ganada;
  select count(*) into n
  from public.etiquetas_resumen er
  where er.clientes <> (select count(*) from public.clientes c where c.etiquetas @> array[er.id]);
  if n <> 0 then raise exception 'FALLO: etiquetas_resumen cuenta distinto que antes en % etiquetas', n; end if;
end $$;
reset role;

-- Doble envío del mismo pedido desde la landing: devuelve el mismo pedido. La misma clave en otra cuenta es
-- otro pedido (la clave es única por cuenta).
delete from privado.limites;
select set_config('request.jwt.claim.sub', '', true);
set local role anon;
do $$
declare r1 jsonb; r2 jsonb; r3 jsonb;
begin
  r1 := public.landing_recibir(jsonb_build_object(
    'slug', 'prueba-aislamiento-y', 'clave', 'clave-doble-envio',
    'answers', jsonb_build_object('n', 'Doble Envio', 'e', 'doble@prueba.invalid'),
    'lineas', jsonb_build_array(jsonb_build_object('producto_id', current_setting('t.p_y')::bigint, 'cantidad', 1))
  ));
  r2 := public.landing_recibir(jsonb_build_object(
    'slug', 'prueba-aislamiento-y', 'clave', 'clave-doble-envio',
    'answers', jsonb_build_object('n', 'Doble Envio', 'e', 'doble@prueba.invalid'),
    'lineas', jsonb_build_array(jsonb_build_object('producto_id', current_setting('t.p_y')::bigint, 'cantidad', 1))
  ));
  if r1 ->> 'pedido_id' is null or r1 ->> 'pedido_id' is distinct from r2 ->> 'pedido_id' then
    raise exception 'FALLO: el doble envío no devolvió el mismo pedido: % / %', r1, r2;
  end if;
  r3 := public.landing_recibir(jsonb_build_object(
    'slug', 'prueba-aislamiento-x', 'clave', 'clave-doble-envio',
    'answers', jsonb_build_object('n', 'Otra Cuenta', 'e', 'otra@prueba.invalid'),
    'lineas', jsonb_build_array(jsonb_build_object('producto_id', current_setting('t.p_x')::bigint, 'cantidad', 1))
  ));
  if r3 ->> 'pedido_id' is null or r3 ->> 'pedido_id' = r1 ->> 'pedido_id' then
    raise exception 'FALLO: la misma clave en otra cuenta no creó su propio pedido: %', r3;
  end if;
end $$;
reset role;
do $$
begin
  if (select count(*) from public.pedidos where clave_idempotencia = 'clave-doble-envio'
        and cuenta_id = current_setting('t.y')::bigint) <> 1 then
    raise exception 'FALLO: el doble envío creó más de un pedido';
  end if;
  if (select count(*) from public.clientes where email = 'doble@prueba.invalid') <> 1 then
    raise exception 'FALLO: el doble envío creó el cliente dos veces';
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- Última compra de cada cliente (20261206100000): pedido no cancelado ni de prueba, o venta
-- ganada, la más reciente. La mantienen triggers en `clientes_ultima_compra`. La ve quien puede
-- ver Clientes aunque no tenga Pedidos ni Ventas, y nunca la de otra cuenta.
-- ----------------------------------------------------------------------------
reset role;
do $$
declare
  x bigint := current_setting('t.x')::bigint;
  p_x bigint := current_setting('t.p_x')::bigint;
  hoy date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
  u_sin uuid := gen_random_uuid(); u_ped uuid := gen_random_uuid();
  c_nunca bigint; c_cancel bigint; c_vieja bigint; c_mixta bigint; c_prueba bigint; c_cambia bigint; c_borra bigint;
  ped bigint; opp bigint; f date;
  lineas jsonb := jsonb_build_array(jsonb_build_object('producto_id', p_x, 'cantidad', 1));
begin
  insert into public.clientes (cuenta_id, tipo, nombre, apellido) values (x, 'persona', 'Nunca', 'Compro') returning id into c_nunca;
  insert into public.clientes (cuenta_id, tipo, nombre, apellido) values (x, 'persona', 'Solo', 'Cancelado') returning id into c_cancel;
  insert into public.clientes (cuenta_id, tipo, nombre, apellido) values (x, 'persona', 'Venta', 'Vieja') returning id into c_vieja;
  insert into public.clientes (cuenta_id, tipo, nombre, apellido) values (x, 'persona', 'Venta', 'Mixta') returning id into c_mixta;
  insert into public.clientes (cuenta_id, tipo, nombre, apellido) values (x, 'persona', 'Solo', 'Prueba') returning id into c_prueba;
  insert into public.clientes (cuenta_id, tipo, nombre, apellido) values (x, 'persona', 'Cambia', 'Estado') returning id into c_cambia;
  insert into public.clientes (cuenta_id, tipo, nombre, apellido) values (x, 'persona', 'Se', 'Borra') returning id into c_borra;

  -- Solo un pedido cancelado: no cuenta como compra
  insert into public.pedidos (cliente_id, origen, tipo_entrega, productos)
    values (c_cancel, 'manual', 'retiro', lineas) returning id into ped;
  perform public.pedido_cambiar_estado(ped, 'cancelado', 'prueba');
  if exists (select 1 from public.clientes_ultima_compra where cliente_id = c_cancel) then
    raise exception 'FALLO: un pedido cancelado no cuenta como compra';
  end if;

  -- Solo un pedido de prueba (asistente de conexión): no cuenta como compra
  insert into public.pedidos (cliente_id, origen, tipo_entrega, productos, prueba)
    values (c_prueba, 'manual', 'retiro', lineas, true);
  if exists (select 1 from public.clientes_ultima_compra where cliente_id = c_prueba) then
    raise exception 'FALLO: un pedido de prueba no cuenta como compra';
  end if;

  -- Una venta ganada hace 45 días
  insert into public.oportunidades (cliente_id, productos, resultado, fecha_cierre)
    values (c_vieja, lineas, 'ganada', hoy - 45);

  -- Una venta ganada hace 100 días y un pedido de hace 20: gana el más reciente
  insert into public.oportunidades (cliente_id, productos, resultado, fecha_cierre)
    values (c_mixta, lineas, 'ganada', hoy - 100);
  insert into public.pedidos (cliente_id, origen, tipo_entrega, productos)
    values (c_mixta, 'manual', 'retiro', lineas) returning id into ped;
  -- El trigger de auditoría no deja cambiar creado_en: se lo apaga solo para fechar el pedido
  alter table public.pedidos disable trigger user;
  update public.pedidos set creado_en = now() - interval '20 days' where id = ped;
  alter table public.pedidos enable trigger user;
  -- (apagar los triggers también apagó el de última compra: se recalcula como lo haría un cambio de estado)
  perform privado.recalcular_ultima_compra(c_mixta);

  -- Un pedido nuevo cuenta; si se cancela, el cliente vuelve a «nunca compró»
  insert into public.pedidos (cliente_id, origen, tipo_entrega, productos)
    values (c_cambia, 'manual', 'retiro', lineas) returning id into ped;
  select ultima_compra into f from public.clientes_ultima_compra where cliente_id = c_cambia;
  if f is distinct from hoy then raise exception 'FALLO: el pedido nuevo debería dejar la fecha de hoy, hay %', f; end if;
  perform public.pedido_cambiar_estado(ped, 'cancelado', 'prueba');
  if exists (select 1 from public.clientes_ultima_compra where cliente_id = c_cambia) then
    raise exception 'FALLO: al cancelar el único pedido, el cliente debería volver a «nunca compró»';
  end if;

  -- Borrar al cliente (con su pedido) no deja filas sueltas ni falla
  insert into public.pedidos (cliente_id, origen, tipo_entrega, productos)
    values (c_borra, 'manual', 'retiro', lineas);
  delete from public.pedidos where cliente_id = c_borra;
  if exists (select 1 from public.clientes_ultima_compra where cliente_id = c_borra) then
    raise exception 'FALLO: al borrar su único pedido, el cliente debería volver a «nunca compró»';
  end if;
  insert into public.pedidos (cliente_id, origen, tipo_entrega, productos)
    values (c_borra, 'manual', 'retiro', lineas);
  delete from public.clientes where id = c_borra;
  if exists (select 1 from public.clientes_ultima_compra where cliente_id = c_borra) then
    raise exception 'FALLO: quedó la fila de última compra de un cliente borrado';
  end if;

  -- Usuarios de la cuenta X: sin módulos de clientes, y con solo Pedidos
  insert into auth.users (id, aud, role, email) values
    (u_sin, 'authenticated', 'authenticated', 'sin-modulos-x@prueba.invalid'),
    (u_ped, 'authenticated', 'authenticated', 'solo-pedidos-x@prueba.invalid');
  insert into public.usuarios (id, nombre, apellido, email, rol, cuenta_id, modulos, plataforma) values
    (u_sin, 'Sin', 'Modulos', 'sin-modulos-x@prueba.invalid', 'vendedor', x, '{panel}', false),
    (u_ped, 'Solo', 'Pedidos', 'solo-pedidos-x@prueba.invalid', 'vendedor', x, '{pedidos}', false);

  perform set_config('t.uc_sin', u_sin::text, true);       perform set_config('t.uc_ped', u_ped::text, true);
  perform set_config('t.uc_nunca', c_nunca::text, true);   perform set_config('t.uc_cancel', c_cancel::text, true);
  perform set_config('t.uc_vieja', c_vieja::text, true);   perform set_config('t.uc_mixta', c_mixta::text, true);
  perform set_config('t.uc_prueba', c_prueba::text, true); perform set_config('t.uc_cambia', c_cambia::text, true);
end $$;

-- vendX tiene Clientes pero no Pedidos ni Ventas: igual ve cuándo compró cada uno
select set_config('request.jwt.claim.sub', current_setting('t.vx'), true);
set local role authenticated;
do $$
declare
  hoy date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
  f date;
begin
  if (select count(*) from public.pedidos) <> 0 then
    raise exception 'FALLO: vendX no debería ver pedidos (no tiene el módulo)';
  end if;
  select ultima_compra into f from public.clientes_resumen where id = current_setting('t.uc_nunca')::bigint;
  if f is not null then raise exception 'FALLO: ultima_compra de quien nunca compró debería ser null y es %', f; end if;
  select ultima_compra into f from public.clientes_resumen where id = current_setting('t.uc_cancel')::bigint;
  if f is not null then raise exception 'FALLO: un pedido cancelado no cuenta como compra (%)', f; end if;
  select ultima_compra into f from public.clientes_resumen where id = current_setting('t.uc_prueba')::bigint;
  if f is not null then raise exception 'FALLO: un pedido de prueba no cuenta como compra (%)', f; end if;
  select ultima_compra into f from public.clientes_resumen where id = current_setting('t.uc_cambia')::bigint;
  if f is not null then raise exception 'FALLO: un pedido cancelado después no cuenta como compra (%)', f; end if;
  select ultima_compra into f from public.clientes_resumen where id = current_setting('t.uc_vieja')::bigint;
  if f is distinct from hoy - 45 then raise exception 'FALLO: ultima_compra de la venta ganada: esperaba %, hay %', hoy - 45, f; end if;
  select ultima_compra into f from public.clientes_resumen where id = current_setting('t.uc_mixta')::bigint;
  if f is distinct from hoy - 20 then raise exception 'FALLO: ultima_compra debe ser la más reciente (pedido): esperaba %, hay %', hoy - 20, f; end if;
  select ultima_compra into f from public.clientes_resumen where id = current_setting('t.c_x')::bigint;
  if f is distinct from hoy then raise exception 'FALLO: ultima_compra del pedido de hoy: esperaba %, hay %', hoy, f; end if;

  -- Filtrar y ordenar desde la lista: sin comprar hace más de 30 días y nunca compró
  if (select count(*) from public.clientes_resumen where ultima_compra < hoy - 30) <> 1 then
    raise exception 'FALLO: «más de 30 días» debería traer solo a quien compró hace 45';
  end if;
  if (select count(*) from public.clientes_resumen where ultima_compra is null and nombre_completo like '%Compro%') <> 1 then
    raise exception 'FALLO: «nunca compró» debería traer a un solo cliente de la prueba';
  end if;
  if (select id from public.clientes_resumen where ultima_compra is not null order by ultima_compra asc limit 1)
     <> current_setting('t.uc_vieja')::bigint then
    raise exception 'FALLO: el orden por ultima_compra no deja primero al más antiguo';
  end if;
  -- Escribir la tabla a mano no se puede
  begin
    insert into public.clientes_ultima_compra (cliente_id, cuenta_id, ultima_compra)
      values (current_setting('t.uc_nunca')::bigint, current_setting('t.x')::bigint, hoy);
    raise exception 'FALLO: un usuario escribió en clientes_ultima_compra';
  exception when insufficient_privilege then null;
  end;
end $$;

-- Con solo el módulo Pedidos también se ve la fecha real (no «Nunca»)
select set_config('request.jwt.claim.sub', current_setting('t.uc_ped'), true);
do $$
declare
  hoy date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
  f date;
begin
  select ultima_compra into f from public.clientes_resumen where id = current_setting('t.uc_vieja')::bigint;
  if f is distinct from hoy - 45 then
    raise exception 'FALLO: con solo Pedidos debería ver la fecha real (esperaba %, hay %)', hoy - 45, f;
  end if;
end $$;

-- adminY no ve las compras de X
select set_config('request.jwt.claim.sub', current_setting('t.ay'), true);
do $$
begin
  if (select count(*) from public.clientes_ultima_compra
      where cliente_id in (current_setting('t.c_x')::bigint, current_setting('t.uc_vieja')::bigint,
                           current_setting('t.uc_mixta')::bigint)) <> 0 then
    raise exception 'FALLO: Y ve la última compra de clientes de X';
  end if;
  if (select count(*) from public.clientes_resumen
      where id in (current_setting('t.c_x')::bigint, current_setting('t.uc_vieja')::bigint,
                   current_setting('t.uc_mixta')::bigint)) <> 0 then
    raise exception 'FALLO: Y ve clientes con compras de X por la vista';
  end if;
end $$;

-- Sin ninguno de los módulos que dan acceso a Clientes, la tabla no entrega nada
select set_config('request.jwt.claim.sub', current_setting('t.uc_sin'), true);
do $$
begin
  if (select count(*) from public.clientes_ultima_compra) <> 0 then
    raise exception 'FALLO: un usuario sin módulos de clientes ve fechas de compra';
  end if;
end $$;

-- anon no la lee
reset role;
do $$
begin
  if has_table_privilege('anon', 'public.clientes_ultima_compra', 'select') then
    raise exception 'FALLO: anon puede leer clientes_ultima_compra';
  end if;
  if has_table_privilege('authenticated', 'public.clientes_ultima_compra', 'insert')
     or has_table_privilege('authenticated', 'public.clientes_ultima_compra', 'update')
     or has_table_privilege('authenticated', 'public.clientes_ultima_compra', 'delete') then
    raise exception 'FALLO: authenticated puede escribir clientes_ultima_compra';
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- Objetivos (20261206110000): solo el administrador los carga, el vendedor ve solo los suyos (también por la
-- RPC objetivos_avance) y nadie ve los de otra cuenta. Cuentas OA y OB propias de este bloque.
-- ----------------------------------------------------------------------------
reset role;
select set_config('request.jwt.claim.sub', '', true);
do $$
declare
  a bigint; b bigint; c_a bigint; c_a2 bigint; c_b bigint; p_a bigint; p_b bigint;
  u_aa uuid := gen_random_uuid(); u_v1 uuid := gen_random_uuid(); u_v2 uuid := gen_random_uuid();
  u_v3 uuid := gen_random_uuid(); u_ab uuid := gen_random_uuid();
  hoy date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
begin
  insert into public.cuentas (nombre) values ('Objetivos A') returning id into a;
  insert into public.cuentas (nombre) values ('Objetivos B') returning id into b;
  perform public.cuenta_sembrar(a);
  perform public.cuenta_sembrar(b);
  update public.cuentas set modulos = modulos || array['objetivos']::text[] where id in (a, b);
  insert into auth.users (id, aud, role, email) values
    (u_aa, 'authenticated', 'authenticated', 'admin-obj-a@prueba.invalid'),
    (u_v1, 'authenticated', 'authenticated', 'vend1-obj-a@prueba.invalid'),
    (u_v2, 'authenticated', 'authenticated', 'vend2-obj-a@prueba.invalid'),
    (u_v3, 'authenticated', 'authenticated', 'vend3-obj-a@prueba.invalid'),
    (u_ab, 'authenticated', 'authenticated', 'admin-obj-b@prueba.invalid');
  insert into public.usuarios (id, nombre, apellido, email, rol, cuenta_id, modulos, plataforma) values
    (u_aa, 'Admin', 'ObjA', 'admin-obj-a@prueba.invalid', 'administrador', a, '{}', false),
    (u_v1, 'Vend1', 'ObjA', 'vend1-obj-a@prueba.invalid', 'vendedor', a, '{panel,objetivos}', false),
    (u_v2, 'Vend2', 'ObjA', 'vend2-obj-a@prueba.invalid', 'vendedor', a, '{panel,objetivos}', false),
    -- Sin el módulo
    (u_v3, 'Vend3', 'ObjA', 'vend3-obj-a@prueba.invalid', 'vendedor', a, '{panel}', false),
    (u_ab, 'Admin', 'ObjB', 'admin-obj-b@prueba.invalid', 'administrador', b, '{}', false);

  insert into public.clientes (cuenta_id, tipo, nombre, apellido) values (a, 'persona', 'Cli', 'ObjA') returning id into c_a;
  insert into public.clientes (cuenta_id, tipo, nombre, apellido) values (a, 'persona', 'Cli2', 'ObjA') returning id into c_a2;
  insert into public.clientes (cuenta_id, tipo, nombre, apellido) values (b, 'persona', 'Cli', 'ObjB') returning id into c_b;

  insert into public.productos (cuenta_id, nombre, precio) values (a, 'Prod ObjA', 500) returning id into p_a;
  insert into public.productos (cuenta_id, nombre, precio) values (b, 'Prod ObjB', 5000) returning id into p_b;
  -- Una venta de hoy con dos responsables (cuenta completa para cada uno) y una de B con un vendedor de A en asignados (no cuenta en A)
  insert into public.oportunidades (cliente_id, productos, importe_estimado, resultado, fecha_cierre, asignados)
    values (c_a, jsonb_build_array(jsonb_build_object('producto_id', p_a, 'cantidad', 2)), 0, 'ganada', hoy, array[u_v1, u_v2]);
  insert into public.oportunidades (cliente_id, productos, importe_estimado, resultado, fecha_cierre, asignados)
    values (c_b, jsonb_build_array(jsonb_build_object('producto_id', p_b, 'cantidad', 1)), 0, 'ganada', hoy, array[u_v1]);
  -- Contactos de v1: dos sobre el mismo cliente (uno solo cuenta), uno pendiente (no cuenta) y una nota sin autor
  -- (como las de las landings: no cuenta)
  insert into public.actividades (tipo, cliente_id, titulo, completada, creado_por) values
    ('llamada', c_a, 'llamó', true, u_v1),
    ('nota', c_a, 'anotó', true, u_v1),
    ('reunion', c_a2, 'pendiente', false, u_v1),
    ('nota', c_a2, 'automática', true, null);
  -- Tareas: una completada de v1, una pendiente
  insert into public.actividades (tipo, cliente_id, titulo, completada, asignados) values
    ('tarea', c_a, 'hecha', true, array[u_v1]),
    ('tarea', c_a, 'por hacer', false, array[u_v1]);
  -- Vigencia: ventas de v2 el lunes 8, el jueves 11 y el viernes 12 de junio de 2026. Su objetivo semanal vale
  -- del miércoles 10 al jueves 11: solo cuenta la del jueves
  insert into public.oportunidades (cliente_id, productos, importe_estimado, resultado, fecha_cierre, asignados) values
    (c_a, jsonb_build_array(jsonb_build_object('producto_id', p_a, 'cantidad', 1)), 0, 'ganada', date '2026-06-08', array[u_v2]),
    (c_a, jsonb_build_array(jsonb_build_object('producto_id', p_a, 'cantidad', 1)), 0, 'ganada', date '2026-06-11', array[u_v2]),
    (c_a, jsonb_build_array(jsonb_build_object('producto_id', p_a, 'cantidad', 1)), 0, 'ganada', date '2026-06-12', array[u_v2]);

  perform set_config('t.oa_admin', u_aa::text, true);
  perform set_config('t.oa_v1', u_v1::text, true);
  perform set_config('t.oa_v2', u_v2::text, true);
  perform set_config('t.oa_v3', u_v3::text, true);
  perform set_config('t.ob_admin', u_ab::text, true);
end $$;

-- El administrador de A carga objetivos; uno para un usuario de B se rechaza
select set_config('request.jwt.claim.sub', current_setting('t.oa_admin'), true);
set local role authenticated;
do $$
declare v1 uuid := current_setting('t.oa_v1')::uuid; v2 uuid := current_setting('t.oa_v2')::uuid;
begin
  insert into public.objetivos (usuario_id, tipo, meta, periodo, dias) values
    (v1, 'ventas_monto', 500, 'diario', '{1,2,3,4,5,6,7}'),
    (v1, 'clientes_contactados', 2, 'diario', '{1,2,3,4,5,6,7}'),
    (v1, 'tareas_completadas', 1, 'semanal', '{1,2,3,4,5,6,7}'),
    (v1, 'ventas_cantidad', 3, 'mensual', '{1,2,3,4,5,6,7}'),
    (v2, 'ventas_cantidad', 2, 'diario', '{1,2,3,4,5,6,7}');
  insert into public.objetivos (usuario_id, tipo, meta, periodo, vigente_desde, vigente_hasta)
    values (v2, 'ventas_cantidad', 1, 'semanal', date '2026-06-10', date '2026-06-11');
  begin
    insert into public.objetivos (usuario_id, tipo, meta, periodo)
      values (current_setting('t.ob_admin')::uuid, 'ventas_cantidad', 1, 'diario');
    raise exception 'FALLO: A cargó un objetivo para un usuario de B';
  exception when foreign_key_violation then null;
  end;
  begin
    insert into public.objetivos (usuario_id, tipo, meta, periodo) values (v1, 'ventas_monto', 900, 'diario');
    raise exception 'FALLO: se cargaron dos objetivos activos iguales';
  exception when unique_violation then null;
  end;
  begin
    insert into public.objetivos (usuario_id, tipo, meta, periodo) values (v2, 'tareas_completadas', 1.5, 'diario');
    raise exception 'FALLO: una cantidad aceptó decimales';
  exception when check_violation then null;
  end;
  if (select count(*) from public.objetivos_avance()) <> 5 then
    raise exception 'FALLO: el administrador no ve los 5 objetivos de su cuenta';
  end if;
  if not exists (select 1 from public.objetivos_avance()
                 where usuario_id = v1 and tipo = 'ventas_monto' and logrado = 1000 and cumplido and porcentaje = 200) then
    raise exception 'FALLO: ventas_monto de v1 mal calculado (o contó la venta de otra cuenta)';
  end if;
  if not exists (select 1 from public.objetivos_avance()
                 where usuario_id = v1 and tipo = 'clientes_contactados' and logrado = 1 and not cumplido) then
    raise exception 'FALLO: clientes_contactados de v1 mal calculado';
  end if;
  if not exists (select 1 from public.objetivos_avance()
                 where usuario_id = v1 and tipo = 'tareas_completadas' and logrado = 1 and cumplido) then
    raise exception 'FALLO: tareas_completadas de v1 mal calculado';
  end if;
  if not exists (select 1 from public.objetivos_avance()
                 where usuario_id = v2 and tipo = 'ventas_cantidad' and logrado = 1 and not cumplido) then
    raise exception 'FALLO: la venta compartida no cuenta completa para v2';
  end if;
  -- El período se recorta a la vigencia (miércoles 10 a jueves 11, no lunes 8 a domingo 14)
  if not exists (select 1 from public.objetivos_avance(date '2026-06-12')
                 where usuario_id = v2 and periodo = 'semanal' and logrado = 1 and cumplido
                   and desde = date '2026-06-10' and hasta = date '2026-06-11') then
    raise exception 'FALLO: el avance no se recorta a la vigencia del objetivo: %',
      (select jsonb_agg(to_jsonb(a)) from public.objetivos_avance(date '2026-06-12') a where a.usuario_id = v2);
  end if;
  -- Un día sin nada: logrado 0
  if exists (select 1 from public.objetivos_avance(current_date - 400) where logrado <> 0) then
    raise exception 'FALLO: hay avance en un período sin actividad';
  end if;
end $$;

-- v1 ve solo lo suyo (tabla y RPC) y no puede cargar ni cambiar objetivos
select set_config('request.jwt.claim.sub', current_setting('t.oa_v1'), true);
do $$
declare v1 uuid := current_setting('t.oa_v1')::uuid; n int;
begin
  if (select count(*) from public.objetivos) <> 4 or exists (select 1 from public.objetivos where usuario_id <> v1) then
    raise exception 'FALLO: el vendedor ve objetivos de otro';
  end if;
  if (select count(*) from public.objetivos_avance()) <> 4
     or exists (select 1 from public.objetivos_avance() where usuario_id <> v1) then
    raise exception 'FALLO: la RPC le muestra al vendedor objetivos de otro';
  end if;
  begin
    insert into public.objetivos (usuario_id, tipo, meta, periodo) values (v1, 'tareas_completadas', 1, 'diario');
    raise exception 'FALLO: un vendedor cargó un objetivo';
  exception when insufficient_privilege then null;
  end;
  update public.objetivos set meta = 1 where usuario_id = v1;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FALLO: un vendedor cambió su meta'; end if;
  delete from public.objetivos where usuario_id = v1;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FALLO: un vendedor borró su objetivo'; end if;
end $$;

-- Sin el módulo: ni la tabla ni la RPC
select set_config('request.jwt.claim.sub', current_setting('t.oa_v3'), true);
do $$
begin
  if (select count(*) from public.objetivos) <> 0 then
    raise exception 'FALLO: un vendedor sin el módulo ve objetivos';
  end if;
  begin
    perform public.objetivos_avance();
    raise exception 'FALLO: un vendedor sin el módulo llamó a objetivos_avance';
  exception when insufficient_privilege then null;
  end;
end $$;

-- B no ve nada de A, ni en la tabla ni por la RPC
select set_config('request.jwt.claim.sub', current_setting('t.ob_admin'), true);
do $$
begin
  if (select count(*) from public.objetivos) <> 0 or (select count(*) from public.objetivos_avance()) <> 0 then
    raise exception 'FALLO: B ve objetivos de A';
  end if;
  update public.objetivos set meta = 1;
  if exists (select 1 from public.objetivos) then raise exception 'FALLO: B tocó objetivos de A'; end if;
end $$;
reset role;

-- Sin el módulo en la cuenta, ni su administrador llama a la RPC
update public.cuentas set modulos = array_remove(modulos, 'objetivos')
where id = (select cuenta_id from public.usuarios where id = current_setting('t.oa_admin')::uuid);
select set_config('request.jwt.claim.sub', current_setting('t.oa_admin'), true);
set local role authenticated;
do $$
begin
  begin
    perform public.objetivos_avance();
    raise exception 'FALLO: una cuenta sin el módulo llamó a objetivos_avance';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
do $$
begin
  -- Las metas que cargó el administrador de A siguen intactas (500 + 2 + 1 + 3 + 2 + 1)
  if (select sum(o.meta) from public.objetivos o join public.usuarios u on u.id = o.usuario_id
      where u.cuenta_id = (select cuenta_id from public.usuarios where id = current_setting('t.oa_admin')::uuid)) <> 509 then
    raise exception 'FALLO: alguien sin permiso cambió o borró una meta';
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- Puntaje, versiones e historial (20261208100000). Junio de 2026 (lunes 1) tiene los mismos datos que
-- scripts/probar-objetivos.mjs y tiene que dar los mismos números.
-- ----------------------------------------------------------------------------
reset role;
select set_config('request.jwt.claim.sub', '', true);
do $$
declare
  a bigint; b bigint; c1 bigint; c2 bigint; c3 bigint; prod bigint;
  u_adm uuid := gen_random_uuid(); u_p1 uuid := gen_random_uuid(); u_p2 uuid := gen_random_uuid();
  u_p3 uuid := gen_random_uuid(); u_p4 uuid := gen_random_uuid(); u_p5 uuid := gen_random_uuid();
  u_sin uuid := gen_random_uuid(); u_otro uuid := gen_random_uuid();
begin
  insert into public.cuentas (nombre) values ('Puntaje A') returning id into a;
  insert into public.cuentas (nombre) values ('Puntaje B') returning id into b;
  perform public.cuenta_sembrar(a);
  perform public.cuenta_sembrar(b);
  update public.cuentas set modulos = modulos || array['objetivos']::text[] where id in (a, b);
  insert into auth.users (id, aud, role, email)
  select u, 'authenticated', 'authenticated', 'puntaje-' || n || '@prueba.invalid'
  from unnest(array[u_adm, u_p1, u_p2, u_p3, u_p4, u_p5, u_sin, u_otro]) with ordinality as t(u, n);
  insert into public.usuarios (id, nombre, apellido, email, rol, cuenta_id, modulos, plataforma)
  select u, nom, 'Puntaje', 'puntaje-' || n || '@prueba.invalid', rol, cta, mods::text[], false
  from (values
    (u_adm, 'Admin', 'administrador', a, '{}', 1), (u_p1, 'P1', 'vendedor', a, '{panel,objetivos}', 2),
    (u_p2, 'P2', 'vendedor', a, '{panel,objetivos}', 3), (u_p3, 'P3', 'vendedor', a, '{panel,objetivos}', 4),
    (u_p4, 'P4', 'vendedor', a, '{panel,objetivos}', 5), (u_p5, 'P5', 'vendedor', a, '{panel,objetivos}', 6),
    (u_sin, 'Sin', 'vendedor', a, '{panel}', 7), (u_otro, 'AdminB', 'administrador', b, '{}', 8)
  ) as t(u, nom, rol, cta, mods, n);
  insert into public.clientes (cuenta_id, tipo, nombre, apellido) values (a, 'persona', 'Uno', 'Pnt') returning id into c1;
  insert into public.clientes (cuenta_id, tipo, nombre, apellido) values (a, 'persona', 'Dos', 'Pnt') returning id into c2;
  insert into public.clientes (cuenta_id, tipo, nombre, apellido) values (a, 'persona', 'Tres', 'Pnt') returning id into c3;
  insert into public.productos (cuenta_id, nombre, precio) values (a, 'Prod Pnt', 50) returning id into prod;

  -- (vendedor, día, ventas, unidades por venta)
  insert into public.oportunidades (cliente_id, productos, importe_estimado, resultado, fecha_cierre, asignados)
  select c1, jsonb_build_array(jsonb_build_object('producto_id', prod, 'cantidad', t.unidades)), 0, 'ganada', t.dia,
    array[t.u]
  from (values
    (u_p1, date '2026-06-15', 2, 1), (u_p1, date '2026-06-16', 1, 1), (u_p1, date '2026-06-18', 4, 1),
    (u_p1, date '2026-06-19', 2, 1), (u_p1, date '2026-06-20', 5, 1),
    (u_p2, date '2026-06-17', 8, 1),
    (u_p3, date '2026-06-02', 1, 2), (u_p3, date '2026-06-09', 1, 1), (u_p3, date '2026-06-23', 1, 4),
    (u_p3, date '2026-06-30', 1, 2)
  ) as t(u, dia, ventas, unidades)
  cross join lateral generate_series(1, t.ventas) n;
  insert into public.actividades (tipo, cliente_id, titulo, completada, completada_en, creado_por) values
    ('llamada', c1, 'uno', true, '2026-06-17 12:00-03', u_p2),
    ('llamada', c2, 'dos', true, '2026-06-17 12:00-03', u_p2),
    ('nota', c3, 'tres', true, '2026-06-17 12:00-03', u_p2);
  insert into public.actividades (tipo, cliente_id, titulo, completada, completada_en, asignados) values
    ('tarea', c1, 'hecha', true, '2026-06-17 12:00-03', array[u_p2]);

  perform set_config('t.pa', a::text, true);
  perform set_config('t.p_admin', u_adm::text, true);
  perform set_config('t.p1', u_p1::text, true);
  perform set_config('t.p2', u_p2::text, true);
  perform set_config('t.p3', u_p3::text, true);
  perform set_config('t.p4', u_p4::text, true);
  perform set_config('t.p5', u_p5::text, true);
  perform set_config('t.p_sin', u_sin::text, true);
  perform set_config('t.p_otro', u_otro::text, true);
  perform set_config('t.p_cliente', c1::text, true);
end $$;

-- Reglas del puntaje, con el administrador
select set_config('request.jwt.claim.sub', current_setting('t.p_admin'), true);
set local role authenticated;
do $$
declare
  p1 uuid := current_setting('t.p1')::uuid; p2 uuid := current_setting('t.p2')::uuid;
  p3 uuid := current_setting('t.p3')::uuid; r record; d jsonb;
begin
  insert into public.objetivos (usuario_id, tipo, meta, periodo, peso, dias, vigente_desde, vigente_hasta) values
    -- P1: la diaria y la semanal cambian a mitad de semana
    (p1, 'ventas_cantidad', 2, 'diario', 1, '{1,2,3,4,5}', '2026-06-15', '2026-06-17'),
    (p1, 'ventas_cantidad', 4, 'diario', 3, '{1,2,3,4,5}', '2026-06-18', '2026-06-21'),
    (p1, 'ventas_cantidad', 10, 'semanal', 1, '{1}', '2026-06-15', '2026-06-16'),
    (p1, 'ventas_cantidad', 20, 'semanal', 1, '{1}', '2026-06-18', '2026-06-21'),
    -- P2: el ejemplo del plan
    (p2, 'ventas_cantidad', 10, 'semanal', 3, '{1}', '2026-06-15', '2026-06-21'),
    (p2, 'clientes_contactados', 2, 'semanal', 2, '{1}', '2026-06-15', '2026-06-21'),
    (p2, 'tareas_completadas', 1, 'semanal', 1, '{1}', '2026-06-15', '2026-06-21'),
    -- P3: semanas que cruzan el mes
    (p3, 'ventas_monto', 100, 'semanal', 1, '{1}', '2026-06-01', '2026-06-30'),
    (p3, 'ventas_cantidad', 5, 'mensual', 1, '{1}', '2026-06-01', '2026-06-30');

  -- Semana del 15 al 21 de junio
  select * into r from public.objetivos_puntaje('semanal', date '2026-06-17') where usuario_id = p1;
  d := r.detalle -> 0;
  if r.puntaje <> 62 or r.metas <> 2 or r.cumplidas <> 0 or r.provisional
     or r.desde <> date '2026-06-15' or r.hasta <> date '2026-06-21'
     or d ->> 'periodo' <> 'diario' or (d ->> 'avance')::numeric <> 60 or (d ->> 'logrado')::numeric <> 9
     or (d ->> 'unidades')::int <> 5 or (d ->> 'unidades_cumplidas')::int <> 2
     or (d ->> 'meta')::numeric <> 4 or (d ->> 'peso')::int <> 3
     or (r.detalle -> 1 ->> 'avance')::numeric <> 70 or (r.detalle -> 1 ->> 'meta')::numeric <> 20 then
    raise exception 'FALLO: dos versiones en el mismo rango mal calculadas: %', to_jsonb(r);
  end if;
  select * into r from public.objetivos_puntaje('semanal', date '2026-06-17') where usuario_id = p2;
  if r.puntaje <> 90 or r.metas <> 3 or r.cumplidas <> 2 then
    raise exception 'FALLO: el ejemplo del plan no da 90: %', to_jsonb(r);
  end if;

  -- Junio: P3 tiene 4 semanas que terminan en junio (la del 29 termina en julio) y la mensual
  select * into r from public.objetivos_puntaje('mensual', date '2026-06-10') where usuario_id = p3;
  d := r.detalle -> 0;
  if r.puntaje <> 71 or (d ->> 'unidades')::int <> 4 or (d ->> 'unidades_cumplidas')::int <> 2
     or (d ->> 'avance')::numeric <> 62.5 or (d ->> 'logrado')::numeric <> 350
     or (r.detalle -> 1 ->> 'avance')::numeric <> 80 then
    raise exception 'FALLO: junio de P3 mal calculado: %', to_jsonb(r);
  end if;
  if (select puntaje from public.objetivos_puntaje('mensual', date '2026-06-10') where usuario_id = p1) <> 62
     or (select puntaje from public.objetivos_puntaje('mensual', date '2026-06-10') where usuario_id = p2) <> 90 then
    raise exception 'FALLO: junio de P1 o P2 mal calculado';
  end if;

  -- Día: el jueves 18 P1 cumplió; el sábado 20 su diaria no cuenta (ni en el puntaje ni en el avance)
  if (select puntaje from public.objetivos_puntaje('diario', date '2026-06-18') where usuario_id = p1) <> 100 then
    raise exception 'FALLO: el 18 de junio P1 cumplió su meta';
  end if;
  if exists (select 1 from public.objetivos_puntaje('diario', date '2026-06-20') where usuario_id = p1)
     or exists (select 1 from public.objetivos_avance(date '2026-06-20') where usuario_id = p1 and periodo = 'diario') then
    raise exception 'FALLO: una diaria contó un día no marcado';
  end if;
  if (select count(*) from public.objetivos_avance(date '2026-06-17') where usuario_id = p1 and periodo = 'semanal'
        and meta = 20 and logrado = 14 and desde = date '2026-06-15' and hasta = date '2026-06-21') <> 1 then
    raise exception 'FALLO: dos versiones en la semana no se juntan en el avance';
  end if;

  -- Historial: grilla completa de junio y julio
  if (select string_agg(coalesce(puntaje::text, '-'), ',' order by vendedor, desde)
      from public.objetivos_historial('mensual', 2, date '2026-07-15') where usuario_id in (p1, p2, p3))
     is distinct from '62,-,90,-,71,100' then
    raise exception 'FALLO: historial mensual: %',
      (select jsonb_agg(to_jsonb(h)) from public.objetivos_historial('mensual', 2, date '2026-07-15') h);
  end if;
  if (select count(*) from public.objetivos_historial('semanal', null, date '2026-06-17') where usuario_id = p2) <> 8 then
    raise exception 'FALLO: el historial semanal no trae 8 semanas';
  end if;
  begin
    perform public.objetivos_puntaje('anual');
    raise exception 'FALLO: aceptó un período que no existe';
  exception when invalid_parameter_value then null;
  end;
end $$;

-- Lo que está en curso (P4, metas que arrancan hoy y una tarea hecha de dos)
reset role;
insert into public.actividades (tipo, cliente_id, titulo, completada, asignados)
values ('tarea', current_setting('t.p_cliente')::bigint, 'hoy 1', true, array[current_setting('t.p4')::uuid]);
set local role authenticated;
do $$
declare
  p4 uuid := current_setting('t.p4')::uuid; r record;
  hoy date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
  domingo date := date_trunc('week', (now() at time zone 'America/Argentina/Buenos_Aires')::date::timestamp)::date + 6;
begin
  insert into public.objetivos (usuario_id, tipo, meta, periodo, dias) values
    (p4, 'tareas_completadas', 2, 'diario', '{1,2,3,4,5,6,7}'),
    (p4, 'clientes_contactados', 5, 'semanal', '{1}');
  -- Vista Día: entra con el avance parcial
  select * into r from public.objetivos_puntaje('diario') where usuario_id = p4;
  if r.puntaje <> 50 or not r.provisional then
    raise exception 'FALLO: hoy debe entrar con avance parcial en la vista Día: %', to_jsonb(r);
  end if;
  -- Vista Semana: el día en curso sin cumplir no cuenta; la semanal sí
  select * into r from public.objetivos_puntaje('semanal') where usuario_id = p4;
  if r.puntaje <> 0 or r.metas <> 1 or not r.provisional then
    raise exception 'FALLO: hoy sin cumplir contó en la semana: %', to_jsonb(r);
  end if;
  -- Vista Mes: la semana en curso sin cumplir tampoco; el vendedor figura igual, sin puntaje
  select * into r from public.objetivos_puntaje('mensual', domingo) where usuario_id = p4;
  if r.usuario_id is null or r.puntaje is not null or r.metas <> 0 or r.detalle <> '[]'::jsonb then
    raise exception 'FALLO: lo que está en curso sin cumplir contó en el mes: %', to_jsonb(r);
  end if;
end $$;
reset role;
insert into public.actividades (tipo, cliente_id, titulo, completada, asignados)
values ('tarea', current_setting('t.p_cliente')::bigint, 'hoy 2', true, array[current_setting('t.p4')::uuid]);
set local role authenticated;
do $$
declare p4 uuid := current_setting('t.p4')::uuid;
begin
  if (select puntaje from public.objetivos_puntaje('diario') where usuario_id = p4) <> 100
     or (select puntaje from public.objetivos_puntaje('semanal') where usuario_id = p4) <> 50 then
    raise exception 'FALLO: hoy ya cumplido tiene que contar en la semana';
  end if;
end $$;

-- Cambiar y dar de baja sin reescribir el pasado (P5)
do $$
declare
  p4 uuid := current_setting('t.p4')::uuid; p5 uuid := current_setting('t.p5')::uuid;
  hoy date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
  lunes date; mes date; ultimo date; d bigint; s bigint; m bigint; futura bigint; nueva bigint; r record;
begin
  lunes := date_trunc('week', hoy::timestamp)::date;
  mes := date_trunc('month', hoy::timestamp)::date;
  insert into public.objetivos (usuario_id, tipo, meta, periodo, dias, vigente_desde)
    values (p5, 'ventas_cantidad', 2, 'diario', '{7,1,2,3,4,5,6,1}', hoy - 10) returning id into d;
  insert into public.objetivos (usuario_id, tipo, meta, periodo, vigente_desde)
    values (p5, 'ventas_monto', 100, 'semanal', hoy - 30) returning id into s;
  insert into public.objetivos (usuario_id, tipo, meta, periodo, vigente_desde)
    values (p5, 'tareas_completadas', 3, 'mensual', hoy - 60) returning id into m;
  if (select dias from public.objetivos where id = d) <> '{1,2,3,4,5,6,7}' then
    raise exception 'FALLO: los días no quedan ordenados y sin repetir';
  end if;

  select * into r from public.objetivo_cambiar(d, 4, 3);
  nueva := r.objetivo_id;
  if r.rige_desde <> hoy + 1 or nueva = d
     or not exists (select 1 from public.objetivos where id = d and meta = 2 and peso = 1 and vigente_hasta = hoy)
     or not exists (select 1 from public.objetivos where id = nueva and meta = 4 and peso = 3
                    and vigente_desde = hoy + 1 and vigente_hasta is null and activo) then
    raise exception 'FALLO: el cambio desde el próximo día no versionó bien';
  end if;
  -- Un segundo cambio corrige el programado, sin crear otra versión
  select * into r from public.objetivo_cambiar(d, 6);
  if r.objetivo_id <> nueva or r.rige_desde <> hoy + 1
     or (select count(*) from public.objetivos where usuario_id = p5 and periodo = 'diario') <> 2
     or (select meta from public.objetivos where id = nueva) <> 6 then
    raise exception 'FALLO: el segundo cambio no corrigió el programado';
  end if;
  if (select (detalle -> 0 ->> 'meta')::numeric from public.objetivos_puntaje('diario', hoy - 1) where usuario_id = p5) <> 2 then
    raise exception 'FALLO: cambiar la meta reescribió el día anterior';
  end if;
  select * into r from public.objetivo_cambiar(d, 8, null, null, 'corregir');
  if r.objetivo_id <> d
     or (select (detalle -> 0 ->> 'meta')::numeric from public.objetivos_puntaje('diario', hoy - 1) where usuario_id = p5) <> 8 then
    raise exception 'FALLO: corregir también lo anterior no cambió el pasado';
  end if;
  select * into r from public.objetivo_cambiar(d, 8);
  if r.rige_desde is not null then raise exception 'FALLO: un cambio sin cambios creó algo'; end if;
  select * into r from public.objetivo_cambiar(s, 200);
  if r.rige_desde <> lunes + 7 or (select vigente_hasta from public.objetivos where id = s) <> lunes + 6 then
    raise exception 'FALLO: la semanal no cambia desde el lunes que viene';
  end if;
  if (select rige_desde from public.objetivo_cambiar(m, 9)) <> (mes + interval '1 month')::date then
    raise exception 'FALLO: la mensual no cambia desde el mes que viene';
  end if;

  -- Baja: cuenta hasta el fin del período y anula el cambio programado
  ultimo := public.objetivo_dar_de_baja(d);
  if ultimo <> hoy or exists (select 1 from public.objetivos where id = nueva and activo) then
    raise exception 'FALLO: la baja de la diaria no cierra hoy o no anula el cambio programado';
  end if;
  ultimo := public.objetivo_dar_de_baja(s);
  if ultimo <> lunes + 6 or (select count(*) from public.objetivos where usuario_id = p5 and activo) <> 4 then
    raise exception 'FALLO: la baja de la semanal no cierra el domingo';
  end if;
  ultimo := public.objetivo_dar_de_baja(m, hoy - 5);
  if ultimo <> hoy - 5
     or (select count(*) from public.objetivos where usuario_id = p5 and periodo = 'mensual' and activo) <> 1 then
    raise exception 'FALLO: la baja con fecha no cierra bien';
  end if;
  insert into public.objetivos (usuario_id, tipo, meta, periodo, vigente_desde)
    values (p5, 'clientes_contactados', 2, 'diario', hoy + 30) returning id into futura;
  ultimo := public.objetivo_dar_de_baja(futura);
  if ultimo is not null or exists (select 1 from public.objetivos where id = futura and activo) then
    raise exception 'FALLO: la baja de una meta que no empezó debe anularla';
  end if;

  -- Sin superposición de fechas
  begin
    insert into public.objetivos (usuario_id, tipo, meta, periodo, vigente_desde)
      values (p5, 'ventas_cantidad', 1, 'diario', hoy);
    raise exception 'FALLO: dos versiones se superponen';
  exception when unique_violation then null;
  end;
  insert into public.objetivos (usuario_id, tipo, meta, periodo, vigente_desde)
    values (p5, 'ventas_cantidad', 1, 'diario', hoy + 1);
  begin
    insert into public.objetivos (usuario_id, tipo, meta, periodo, dias) values (p5, 'ventas_monto', 1, 'diario', '{}');
    raise exception 'FALLO: aceptó una meta sin días';
  exception when check_violation then null;
  end;
  begin
    insert into public.objetivos (usuario_id, tipo, meta, periodo, peso) values (p5, 'ventas_monto', 1, 'diario', 6);
    raise exception 'FALLO: aceptó un peso fuera de 1 a 5';
  exception when check_violation then null;
  end;

  -- Alta para varios: P5 ya la tiene, P4 no
  insert into public.objetivos (usuario_id, tipo, meta, periodo) values (p5, 'clientes_contactados', 5, 'mensual');
  if (select count(*) filter (where objetivo_id is not null and usuario_id = p4) * 10
             + count(*) filter (where objetivo_id is null and motivo is not null and usuario_id = p5)
      from public.objetivos_cargar(array[p4, p5, p4], 'clientes_contactados', 'mensual', 7, 2)) <> 11 then
    raise exception 'FALLO: la carga para varios vendedores';
  end if;
  perform set_config('t.p_meta', d::text, true);
end $$;

-- Fechas y meta se guardan en una sola operación: si algo falla, no queda nada a medias
do $$
declare
  p5 uuid := current_setting('t.p5')::uuid;
  hoy date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
  lunes date; v_id bigint; nueva bigint; r record;
begin
  lunes := date_trunc('week', hoy::timestamp)::date;
  insert into public.objetivos (usuario_id, tipo, meta, periodo, vigente_desde)
    values (p5, 'tareas_completadas', 3, 'semanal', hoy - 14) returning id into v_id;

  begin
    perform public.objetivo_cambiar(v_id, 2.5, null, null, 'proximo', hoy - 21, lunes + 13);
    raise exception 'FALLO: aceptó una cantidad con decimales';
  exception when check_violation then null;
  end;
  begin
    perform public.objetivo_cambiar(v_id, 5, null, null, 'proximo', hoy - 21, lunes + 6);
    raise exception 'FALLO: cambió desde la semana que viene una meta que termina esta';
  exception when invalid_parameter_value then null;
  end;
  if (select count(*) from public.objetivos where usuario_id = p5 and tipo = 'tareas_completadas' and periodo = 'semanal') <> 1
     or not exists (select 1 from public.objetivos
                    where id = v_id and meta = 3 and vigente_desde = hoy - 14 and vigente_hasta is null) then
    raise exception 'FALLO: una edición que falló dejó cambios a medias';
  end if;

  begin
    perform public.objetivo_cambiar(v_id, p_hasta => lunes + 6);
    raise exception 'FALLO: aceptó un hasta sin desde';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.objetivo_cambiar(v_id, p_desde => hoy, p_hasta => hoy - 1);
    raise exception 'FALLO: aceptó una vigencia que termina antes de empezar';
  exception when invalid_parameter_value then null;
  end;

  select * into r from public.objetivo_cambiar(v_id, 5, null, null, 'proximo', hoy - 21, lunes + 13);
  nueva := r.objetivo_id;
  if r.rige_desde <> lunes + 7
     or not exists (select 1 from public.objetivos
                    where id = v_id and meta = 3 and vigente_desde = hoy - 21 and vigente_hasta = lunes + 6)
     or not exists (select 1 from public.objetivos
                    where id = nueva and meta = 5 and vigente_desde = lunes + 7 and vigente_hasta = lunes + 13) then
    raise exception 'FALLO: fechas y meta juntas no versionaron bien';
  end if;
  -- Solo fechas: se guardan sin crear versiones; hasta nulo es «sin fin»
  select * into r from public.objetivo_cambiar(nueva, p_desde => lunes + 7);
  if r.rige_desde is not null or r.objetivo_id <> nueva
     or not exists (select 1 from public.objetivos where id = nueva and meta = 5 and vigente_hasta is null) then
    raise exception 'FALLO: cambiar solo las fechas';
  end if;
end $$;

-- El vendedor ve solo lo suyo y no escribe
select set_config('request.jwt.claim.sub', current_setting('t.p1'), true);
do $$
declare p1 uuid := current_setting('t.p1')::uuid; v_meta bigint;
begin
  if not exists (select 1 from public.objetivos_puntaje('semanal', date '2026-06-17'))
     or exists (select 1 from public.objetivos_puntaje('semanal', date '2026-06-17') where usuario_id <> p1)
     or exists (select 1 from public.objetivos_puntaje('mensual') where usuario_id <> p1)
     or exists (select 1 from public.objetivos_historial('mensual', 12) where usuario_id <> p1) then
    raise exception 'FALLO: el vendedor ve el puntaje de otro';
  end if;
  select id into v_meta from public.objetivos limit 1;
  begin
    perform public.objetivo_cambiar(v_meta, 1);
    raise exception 'FALLO: un vendedor cambió una meta';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.objetivo_dar_de_baja(v_meta);
    raise exception 'FALLO: un vendedor dio de baja una meta';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.objetivos_cargar(array[p1], 'ventas_monto', 'mensual', 1);
    raise exception 'FALLO: un vendedor cargó metas';
  exception when insufficient_privilege then null;
  end;
end $$;

-- Sin el módulo: ni puntaje ni historial
select set_config('request.jwt.claim.sub', current_setting('t.p_sin'), true);
do $$
begin
  begin
    perform public.objetivos_puntaje('mensual');
    raise exception 'FALLO: sin el módulo llamó a objetivos_puntaje';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.objetivos_historial('mensual');
    raise exception 'FALLO: sin el módulo llamó a objetivos_historial';
  exception when insufficient_privilege then null;
  end;
end $$;

-- Otra cuenta: no ve ni toca nada de A
select set_config('request.jwt.claim.sub', current_setting('t.p_otro'), true);
do $$
declare meta_a bigint := current_setting('t.p_meta')::bigint;
begin
  if exists (select 1 from public.objetivos_puntaje('mensual', date '2026-06-10'))
     or exists (select 1 from public.objetivos_historial('mensual', 12)) then
    raise exception 'FALLO: B ve el puntaje de A';
  end if;
  begin
    perform public.objetivo_cambiar(meta_a, 1, null, null, 'corregir');
    raise exception 'FALLO: B cambió una meta de A';
  exception when no_data_found then null;
  end;
  begin
    perform public.objetivo_dar_de_baja(meta_a, date '2026-01-01');
    raise exception 'FALLO: B dio de baja una meta de A';
  exception when no_data_found then null;
  end;
  begin
    perform public.objetivos_cargar(array[current_setting('t.p1')::uuid], 'ventas_monto', 'mensual', 1);
    raise exception 'FALLO: B cargó una meta a un vendedor de A';
  exception when foreign_key_violation then null;
  end;
end $$;

-- Sin el módulo en la cuenta, ni su administrador
reset role;
update public.cuentas set modulos = array_remove(modulos, 'objetivos') where id = current_setting('t.pa')::bigint;
select set_config('request.jwt.claim.sub', current_setting('t.p_admin'), true);
set local role authenticated;
do $$
begin
  begin
    perform public.objetivos_puntaje('mensual');
    raise exception 'FALLO: una cuenta sin el módulo llamó a objetivos_puntaje';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.objetivo_cambiar(current_setting('t.p_meta')::bigint, 1);
    raise exception 'FALLO: una cuenta sin el módulo cambió una meta';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- ----------------------------------------------------------------------------
-- Bandeja de chats de WhatsApp (20261208110000): el link es una credencial
-- ----------------------------------------------------------------------------
do $$
declare
  a bigint; b bigint; n_a bigint;
  u_p uuid := gen_random_uuid(); u_a uuid := gen_random_uuid(); u_v uuid := gen_random_uuid();
  u_b uuid := gen_random_uuid();
begin
  insert into public.cuentas (nombre) values ('Bandeja A') returning id into a;
  insert into public.cuentas (nombre) values ('Bandeja B') returning id into b;
  insert into auth.users (id, aud, role, email) values
    (u_p, 'authenticated', 'authenticated', 'bandeja-p@prueba.invalid'),
    (u_a, 'authenticated', 'authenticated', 'bandeja-a@prueba.invalid'),
    (u_v, 'authenticated', 'authenticated', 'bandeja-v@prueba.invalid'),
    (u_b, 'authenticated', 'authenticated', 'bandeja-b@prueba.invalid');
  insert into public.usuarios (id, nombre, apellido, email, rol, cuenta_id, modulos, plataforma) values
    (u_p, 'Plata', 'Forma', 'bandeja-p@prueba.invalid', 'administrador', b, '{}', true),
    (u_a, 'Admin', 'A', 'bandeja-a@prueba.invalid', 'administrador', a, '{}', false),
    (u_v, 'Vend', 'A', 'bandeja-v@prueba.invalid', 'vendedor', a, '{clientes}', false),
    (u_b, 'Admin', 'B', 'bandeja-b@prueba.invalid', 'administrador', b, '{}', false);
  insert into public.whatsapp_numeros (cuenta_id, kapso_numero_id, numero, activo, webhook_secreto)
    values (a, '990000000000001', '+54 9 11 0000-0001', true, 'secreto-de-prueba') returning id into n_a;
  perform set_config('t.ba', a::text, true);    perform set_config('t.bn', n_a::text, true);
  perform set_config('t.bp', u_p::text, true);  perform set_config('t.bua', u_a::text, true);
  perform set_config('t.bv', u_v::text, true);  perform set_config('t.bub', u_b::text, true);
end $$;

-- La plataforma carga el link de otra cuenta, pero no lo puede leer
select set_config('request.jwt.claim.sub', current_setting('t.bp'), true);
set local role authenticated;
do $$
declare
  n bigint := current_setting('t.bn')::bigint;
  a bigint := current_setting('t.ba')::bigint;
  malo text;
begin
  foreach malo in array array[
    'https://otro.example/embed/abcdefgh123', 'javascript:alert(1)', 'http://inbox.kapso.ai/embed/abcdefgh123',
    'https://inbox.kapso.ai.otro.example/embed/abcdefgh123', 'https://inbox.kapso.ai/embed/../abc def'
  ] loop
    begin
      perform public.whatsapp_bandeja_guardar(n, malo);
      raise exception 'FALLO: se aceptó el link %', malo;
    exception when invalid_parameter_value then null;
    end;
  end loop;
  perform public.whatsapp_bandeja_guardar(n, '  https://inbox.kapso.ai/embed/token_de_prueba-1?mode=dark  ');
  if public.whatsapp_bandejas_cargadas(a) <> array[n] then
    raise exception 'FALLO: la plataforma no ve la bandeja cargada';
  end if;
  if public.whatsapp_bandejas() <> '[]'::jsonb then
    raise exception 'FALLO: la plataforma recibió una bandeja de otra cuenta';
  end if;
end $$;
reset role;

-- El administrador de la cuenta la recibe; no la cambia ni lee la columna
select set_config('request.jwt.claim.sub', current_setting('t.bua'), true);
set local role authenticated;
do $$
begin
  if public.whatsapp_bandejas() -> 0 ->> 'url' <> 'https://inbox.kapso.ai/embed/token_de_prueba-1' then
    raise exception 'FALLO: el administrador no recibe su bandeja';
  end if;
  begin
    perform public.whatsapp_bandeja_guardar(current_setting('t.bn')::bigint, '');
    raise exception 'FALLO: un administrador de cuenta cambió la bandeja';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.whatsapp_bandejas_cargadas(current_setting('t.ba')::bigint);
    raise exception 'FALLO: un administrador de cuenta consultó como plataforma';
  exception when insufficient_privilege then null;
  end;
  begin
    perform bandeja_url from public.whatsapp_numeros;
    raise exception 'FALLO: authenticated lee la columna bandeja_url';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- Ni un vendedor de la cuenta ni el administrador de otra
select set_config('request.jwt.claim.sub', current_setting('t.bv'), true);
set local role authenticated;
do $$
begin
  if public.whatsapp_bandejas() <> '[]'::jsonb then raise exception 'FALLO: un vendedor recibió la bandeja'; end if;
end $$;
reset role;
select set_config('request.jwt.claim.sub', current_setting('t.bub'), true);
set local role authenticated;
do $$
begin
  if public.whatsapp_bandejas() <> '[]'::jsonb then raise exception 'FALLO: otra cuenta recibió la bandeja'; end if;
end $$;
reset role;

-- Cuenta suspendida o número desvinculado: no hay chats
update public.cuentas set activa = false where id = current_setting('t.ba')::bigint;
select set_config('request.jwt.claim.sub', current_setting('t.bua'), true);
set local role authenticated;
do $$
begin
  if public.whatsapp_bandejas() <> '[]'::jsonb then raise exception 'FALLO: cuenta suspendida con chats'; end if;
end $$;
reset role;
update public.cuentas set activa = true where id = current_setting('t.ba')::bigint;
update public.whatsapp_numeros set activo = false where id = current_setting('t.bn')::bigint;
select set_config('request.jwt.claim.sub', current_setting('t.bua'), true);
set local role authenticated;
do $$
begin
  if public.whatsapp_bandejas() <> '[]'::jsonb then raise exception 'FALLO: número desvinculado con chats'; end if;
end $$;
reset role;
do $$
begin
  if exists (select 1 from public.auditoria where cambios::text like '%token_de_prueba%') then
    raise exception 'FALLO: el link quedó en la auditoría';
  end if;
end $$;

select 'aislamiento_ok' as resultado;

rollback;
