-- Capacitación de El Turquito: armador/repartidor del pedido, tiempos, vencimiento y tareas recurrentes.
-- Se corre con: npm run db:test -- supabase/tests/equipo_pedidos.sql
do $$
declare
  ca bigint; cb bigint;
  prod bigint; ua uuid := gen_random_uuid(); ub uuid := gen_random_uuid(); ua2 uuid := gen_random_uuid();
  cli bigint; clib bigint; ped bigint; act bigint; n int; r jsonb; v date;
begin
  insert into public.cuentas (nombre) values ('Equipo A') returning id into ca;
  insert into public.cuentas (nombre) values ('Equipo B') returning id into cb;
  insert into auth.users (id) values (ua), (ub), (ua2);
  insert into public.usuarios (id, nombre, apellido, email, rol, cuenta_id, modulos)
    values (ua, 'Ana', 'A', 'a@equipo.test', 'administrador', ca, '{pedidos,clientes,actividades,productos,stock}'),
           (ua2, 'Beto', 'A', 'a2@equipo.test', 'vendedor', ca, '{pedidos,clientes,actividades,productos,stock}'),
           (ub, 'Bruno', 'B', 'b@equipo.test', 'administrador', cb, '{pedidos,clientes,actividades,productos,stock}');
  insert into public.clientes (cuenta_id, nombre, apellido, tipo, estado) values (ca, 'Cli', 'A', 'persona', 'activo') returning id into cli;
  insert into public.clientes (cuenta_id, nombre, apellido, tipo, estado) values (cb, 'Cli', 'B', 'persona', 'activo') returning id into clib;

  insert into public.productos (cuenta_id, nombre, precio) values (ca, 'Pan', 5) returning id into prod;

  -- Sin sesión (bot / scripts): el pedido nace y pasa de estado sin asignar a nadie
  insert into public.pedidos (cuenta_id, cliente_id, tipo_entrega, direccion, productos)
    values (ca, cli, 'envio', 'Calle 1', jsonb_build_array(jsonb_build_object('producto_id', prod, 'cantidad', 1))) returning id into ped;
  update public.pedidos set estado = 'en_preparacion' where id = ped;
  if (select armado_por from public.pedidos where id = ped) is not null then
    raise exception 'FALLO: sin sesión no debería asignarse armador';
  end if;

  -- Con sesión: quien pasa a En preparación queda como armador; quien pasa a En camino, como repartidor
  perform set_config('request.jwt.claim.sub', ua::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'role', 'authenticated')::text, true);
  insert into public.pedidos (cliente_id, tipo_entrega, direccion, productos)
    values (cli, 'envio', 'Calle 2', jsonb_build_array(jsonb_build_object('producto_id', prod, 'cantidad', 1))) returning id into ped;
  update public.pedidos set estado = 'en_preparacion' where id = ped;
  if (select armado_por from public.pedidos where id = ped) is distinct from ua then
    raise exception 'FALLO: En preparación debería dejar a quien lo pasó como armador';
  end if;
  -- Ya había alguien elegido: no se pisa
  update public.pedidos set armado_por = ua2 where id = ped;
  update public.pedidos set estado = 'en_camino' where id = ped;
  if (select armado_por from public.pedidos where id = ped) is distinct from ua2
     or (select repartidor_id from public.pedidos where id = ped) is distinct from ua then
    raise exception 'FALLO: armador elegido pisado o repartidor sin asignar';
  end if;

  -- Una persona de otra cuenta no se puede asignar
  begin
    update public.pedidos set armado_por = ub where id = ped;
    raise exception 'FALLO: se asignó una persona de otra cuenta';
  exception when sqlstate '23503' then null;
  end;

  -- Tiempos: la vista y el panel
  update public.pedidos set estado = 'entregado' where id = ped;
  select count(*) into n from public.pedidos_tiempos where pedido_id = ped and preparacion_en is not null and salida_en is not null;
  if n <> 1 then raise exception 'FALLO: pedidos_tiempos sin los pasos del pedido'; end if;
  r := public.panel_pedidos(current_date - 1, current_date + 1);
  if (r ->> 'total')::int < 1 or jsonb_array_length(r -> 'por_hora') <> 24
     or jsonb_array_length(r -> 'armado') < 1 then
    raise exception 'FALLO: panel_pedidos incompleto: %', r;
  end if;

  -- Vencimiento del producto, también en stock_resumen
  insert into public.productos (nombre, precio, vence_en) values ('Yogur', 10, current_date + 3);
  select vence_en into v from public.stock_resumen where nombre = 'Yogur';
  if v is distinct from current_date + 3 then raise exception 'FALLO: stock_resumen sin vence_en'; end if;

  -- Tarea que se repite: al completarla nace la siguiente, en el futuro; completarla de nuevo no duplica
  insert into public.actividades (tipo, cliente_id, titulo, fecha, asignados, repite)
    values ('tarea', cli, 'Limpiar balanza', now() - interval '3 days', array[ua], 'diaria') returning id into act;
  update public.actividades set completada = true where id = act;
  select count(*) into n from public.actividades where titulo = 'Limpiar balanza' and not completada and fecha > now();
  if n <> 1 then raise exception 'FALLO: no nació la tarea siguiente (%)', n; end if;
  update public.actividades set completada = false where id = act;
  update public.actividades set completada = true where id = act;
  select count(*) into n from public.actividades where titulo = 'Limpiar balanza' and not completada;
  if n <> 1 then raise exception 'FALLO: se duplicó la tarea siguiente (%)', n; end if;
  -- Sin repetición no nace nada
  insert into public.actividades (tipo, cliente_id, titulo, fecha, asignados) values ('tarea', cli, 'Una sola vez', now(), array[ua]) returning id into act;
  update public.actividades set completada = true where id = act;
  select count(*) into n from public.actividades where titulo = 'Una sola vez';
  if n <> 1 then raise exception 'FALLO: una tarea sin repetición generó otra'; end if;

  -- Objetivos nuevos: el pedido entregado cuenta para quien lo armó (ua2) y para quien lo repartió (ua);
  -- «en horario» solo si tenía hora pactada y se entregó antes
  insert into public.objetivos (cuenta_id, usuario_id, tipo, meta, periodo, dias)
    values (ca, ua, 'pedidos_entregados', 1, 'diario', '{1,2,3,4,5,6,7}'),
           (ca, ua2, 'pedidos_entregados', 1, 'diario', '{1,2,3,4,5,6,7}'),
           (ca, ua, 'pedidos_en_horario', 1, 'diario', '{1,2,3,4,5,6,7}');
  select count(*) into n from privado.objetivos_unidades(ca, null, current_date, current_date, null, null, null, null, null)
    where tipo = 'pedidos_entregados' and logrado = 1;
  if n <> 2 then raise exception 'FALLO: pedidos_entregados mal medido (%)', n; end if;
  if exists (select 1 from privado.objetivos_unidades(ca, ua, current_date, current_date, null, null, null, null, null)
             where tipo = 'pedidos_en_horario' and logrado <> 0) then
    raise exception 'FALLO: un pedido sin hora pactada no cuenta como «en horario»';
  end if;
end $$;

select 'aislamiento_ok' as resultado;
