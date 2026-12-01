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
    'panel_indicadores', 'panel_ventas_por_mes', 'panel_embudo', 'recordatorios_conteo',
    'reprogramar_actividades', 'cambiar_responsables_actividades', 'landing_estadisticas', 'landings_indicadores',
    'ventas_reporte', 'armar_lineas', 'normalizar_busqueda', 'clientes_marcar_acepta_whatsapp', 'stock_configurar', 'stock_registrar', 'stock_cargar', 'stock_resumen_general'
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

select 'aislamiento_ok' as resultado;

rollback;
