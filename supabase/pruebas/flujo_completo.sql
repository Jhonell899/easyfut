-- =============================================================================
-- PRUEBA COMPLETA DE EASYFUT (base de PRUEBA, nunca en producción)
--
-- Crea un dueño, dos jugadores, un admin y una cancha; hace de cada uno como si usara
-- la app (con su sesión verificada) y recorre todos los flujos: reservas, pagos,
-- efectivo con código, no se presentó, faltas y suspensión, cancelaciones y
-- devoluciones, cierres, reportes, recargas y créditos, registro de dinero y las
-- reglas de seguridad de la 034.
--
-- AL FINAL DESHACE TODO: no queda ninguna cuenta, reserva ni movimiento.
-- Por eso Supabase lo muestra EN ROJO, como error: es a propósito. Lee el mensaje:
--   "RESULTADO: N de N pruebas bien ✅"  → todo funciona
--   "RESULTADO: X de N …" y la lista ✗   → qué falló y por qué
--
-- Requiere todas las migraciones hasta la 037. Pégalo entero en el SQL Editor → Run.
-- =============================================================================

-- Ayudas de la prueba (se borran solas al deshacer todo)
create table public._t_resultados (n serial primary key, ok boolean not null, prueba text not null, detalle text);

create function public._t_ok(p_prueba text, p_ok boolean, p_detalle text default null) returns void
language sql security definer set search_path = public as $$
  insert into public._t_resultados (ok, prueba, detalle) values (coalesce(p_ok, false), p_prueba, p_detalle);
$$;

-- Hace de una persona: su sesión en la app (verificada o no)
create function public._t_como(p_uid uuid, p_verificada boolean default true) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object(
    'sub', p_uid, 'role', 'authenticated',
    'amr', json_build_array(json_build_object('method', case when p_verificada then 'otp' else 'password' end,
                                              'timestamp', extract(epoch from now())::int)),
    'session_id', gen_random_uuid())::text, true);
  perform set_config('request.jwt.claim.sub', p_uid::text, true);
  execute 'set local role authenticated';
end $$;

-- Vuelve a ser la base (sin persona)
create function public._t_sistema() returns void
language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
end $$;

grant execute on function public._t_ok(text, boolean, text) to authenticated, anon;
grant execute on function public._t_como(uuid, boolean) to authenticated, anon;
grant execute on function public._t_sistema() to authenticated, anon;

do $prueba$
declare
  v_d uuid := gen_random_uuid();   -- dueño
  v_j uuid := gen_random_uuid();   -- jugador 1
  v_k uuid := gen_random_uuid();   -- jugador 2
  v_a uuid := gen_random_uuid();   -- admin
  v_d2 uuid := gen_random_uuid();  -- otro dueño (no debe poder tocar lo del primero)
  v_c3 uuid;                       -- segunda cancha del dueño (pruebas de devolución)
  v_cod6 text; v_cod7 text; v_sql text; v_res text;
  v_c uuid;                        -- cancha
  v_dia1 date := (now() at time zone 'America/Lima')::date + 1;
  v_dia2 date := (now() at time zone 'America/Lima')::date + 2;
  v_cod1 text; v_cod2 text; v_cod3 text; v_cod4 text;
  v_id1 uuid; v_id3 uuid; v_id4 uuid; v_id5 uuid; v_cod5 text; v_man uuid;
  v_txt text; v_num numeric; v_n int; v_bool boolean; v_json jsonb; v_uuid uuid;
  v_saldo0 numeric; v_saldo1 numeric;
  v_paq uuid; v_rec1 uuid; v_rec2 uuid; v_cierre uuid; v_caso uuid; v_dev uuid; v_dev2 uuid;
  v_bien int; v_total int; v_fallas text;
  u record;
begin
  ---------------------------------------------------------------------------
  -- 0. Preparación: cuentas, cancha, horarios y Yape de EasyFut
  ---------------------------------------------------------------------------
  for u in select * from (values
      (v_d, 'Dueño Prueba',   '911111111', 'dueno',   false),
      (v_j, 'Jugador Uno',    '922222222', 'cliente', false),
      (v_k, 'Jugador Dos',    '933333333', 'cliente', false),
      (v_a, 'Admin Prueba',   '944444444', 'cliente', true),
      (v_d2, 'Dueño Dos',     '955555555', 'dueno',   false)
    ) as t(id, nombre, celular, rol, admin)
  loop
    insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                            raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                            confirmation_token, recovery_token, email_change_token_new, email_change)
    values ('00000000-0000-0000-0000-000000000000', u.id, 'authenticated', 'authenticated',
            'prueba-' || u.id || '@easyfut.test', '', now(),
            '{"provider": "email", "providers": ["email"]}'::jsonb,
            jsonb_build_object('nombre', u.nombre, 'celular', u.celular, 'rol', u.rol),
            now(), now(), '', '', '', '');
    update usuarios set nombre = u.nombre, celular = u.celular, rol = u.rol, es_admin = u.admin,
           celular_verificado = case when u.rol = 'dueno' then u.celular end
     where id = u.id;
  end loop;

  update ajustes_easyfut set yape_numero = coalesce(yape_numero, '987654321'),
                             yape_titular = coalesce(yape_titular, 'EasyFut Prueba'),
                             auto_hasta = 20, auto_por_dia = 50,
                             bono_porcentaje = 0   -- sin promoción: los montos esperados son exactos
   where id = 1;

  insert into canchas (dueno_id, nombre, slug, deporte, direccion, distrito, duracion_turno_min, activa,
                       medios_pago, politica_cancelacion)
  values (v_d, 'Cancha de Prueba', 'prueba-' || substr(md5(random()::text), 1, 8), 'futbol', 'Av. Prueba 123',
          'Lima', 60, true,
          '{"yape": "911111111", "titular": "Dueño Prueba", "efectivo": "si"}'::jsonb, 'moderada')
  returning id into v_c;
  insert into tarifas_horarias (cancha_id, dia_semana, hora_inicio, hora_fin, precio_hora)
  select v_c, d, '06:00', '23:00', 50 from generate_series(0, 6) d;

  -- Créditos de bienvenida (si el disparador no los dio, se agregan)
  insert into movimientos_saldo (dueno_id, tipo, monto, detalle)
  values (v_d, 'regalo', 5, 'Regalo de prueba')
  on conflict do nothing;
  perform public._t_ok('0.1 El dueño nuevo tiene créditos de bienvenida', saldo_de(v_d) >= 5, 'saldo ' || saldo_de(v_d));
  -- Créditos de sobra para todas las confirmaciones de la prueba
  insert into movimientos_saldo (dueno_id, tipo, monto, detalle) values (v_d, 'ajuste', 20, 'Saldo de prueba');
  insert into canchas (dueno_id, nombre, slug, deporte, direccion, distrito, duracion_turno_min, activa,
                       medios_pago, politica_cancelacion)
  values (v_d, 'Cancha de Prueba Dos', 'prueba2-' || substr(md5(random()::text), 1, 8), 'futbol', 'Av. Prueba 456',
          'Lima', 60, true, '{"yape": "911111111", "titular": "Dueño Prueba"}'::jsonb, 'moderada')
  returning id into v_c3;

  ---------------------------------------------------------------------------
  -- 1. Reserva pagada por Yape
  ---------------------------------------------------------------------------
  begin
    perform public._t_como(v_j);
    select r_codigo into v_cod1 from crear_reserva(v_c, (v_dia1 + time '08:00') at time zone 'America/Lima',
                                                    (v_dia1 + time '09:00') at time zone 'America/Lima', 'Jugador Uno', null);
    perform public._t_ok('1.1 El jugador reserva', v_cod1 is not null);
    perform public._t_ok('1.2 El jugador elige Yape', elegir_medio_pago(v_cod1, 'yape'));
  exception when others then perform public._t_ok('1.1 El jugador reserva', false, sqlerrm);
  end;
  perform public._t_sistema();
  select id into v_id1 from reservas where codigo = v_cod1;
  perform public._t_ok('1.0 Los códigos de reserva nuevos tienen 10 caracteres', length(v_cod1) = 10, v_cod1);

  begin
    perform public._t_como(v_k);
    perform avisar_pago(v_cod1);
    perform public._t_ok('1.3 Otro jugador no puede avisar el pago ajeno', false, 'lo dejó');
  exception when others then
    perform public._t_ok('1.3 Otro jugador no puede avisar el pago ajeno', sqlerrm like '%sin_permiso%', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_j);
    perform avisar_pago(v_cod1);
    select pago_avisado_en is not null and expira_en is null into v_bool from reservas where id = v_id1;
    perform public._t_ok('1.4 "Ya pagué" deja la reserva esperando al dueño (sin vencer)', v_bool);
  exception when others then perform public._t_ok('1.4 "Ya pagué"', false, sqlerrm);
  end;
  perform public._t_sistema();

  -- Privacidad (034)
  begin
    perform public._t_como(v_d);
    select celular_cliente into v_txt from reservas where id = v_id1;
    perform public._t_ok('1.5 El dueño NO puede leer el celular directo de la tabla', false, 'lo leyó: ' || coalesce(v_txt, 'null'));
  exception when others then
    perform public._t_ok('1.5 El dueño NO puede leer el celular directo de la tabla', sqlstate = '42501', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_d);
    select celular into v_txt from contactos_de_reservas(array[v_id1]);
    perform public._t_ok('1.6 Antes de confirmar, el dueño ve el historial pero no el celular', v_txt is null,
                         coalesce(v_txt, ''));
  exception when others then perform public._t_ok('1.6 Historial sin celular', false, sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_k);
    select nombre_cliente, es_parte into v_txt, v_bool from obtener_reserva(v_cod1);
    perform public._t_ok('1.7 Otra persona con el código no ve datos personales', v_txt is null and not v_bool);
    perform public._t_como(v_j);
    select nombre_cliente, es_parte into v_txt, v_bool from obtener_reserva(v_cod1);
    perform public._t_ok('1.8 El jugador sí ve su reserva completa', v_txt is not null and v_bool);
  exception when others then perform public._t_ok('1.7 Página de la reserva', false, sqlerrm);
  end;
  perform public._t_sistema();

  v_saldo0 := saldo_de(v_d);
  begin
    perform public._t_como(v_d);
    update reservas set estado = 'confirmada', expira_en = null where id = v_id1;
    get diagnostics v_n = row_count;
    perform public._t_ok('1.9 El dueño confirma el pago', v_n = 1);
  exception when others then perform public._t_ok('1.9 El dueño confirma el pago', false, sqlerrm);
  end;
  perform public._t_sistema();
  perform public._t_ok('1.10 Al confirmar se descuenta 1 crédito', saldo_de(v_d) = v_saldo0 - 1,
                       v_saldo0 || ' → ' || saldo_de(v_d));

  begin
    perform public._t_como(v_d);
    select celular into v_txt from contactos_de_reservas(array[v_id1]);
    perform public._t_ok('1.11 Confirmada: el dueño ya ve el celular del jugador', v_txt = '922222222', coalesce(v_txt, 'null'));
    perform public._t_como(v_j);
    select dueno_celular into v_txt from obtener_reserva(v_cod1);
    perform public._t_ok('1.12 Confirmada: el jugador ve el celular del dueño', v_txt is not null);
  exception when others then perform public._t_ok('1.11 Contactos al confirmar', false, sqlerrm);
  end;
  perform public._t_sistema();

  -- 1b. Límites: una reserva sin pagar a la vez y nada de horarios dobles
  begin
    perform public._t_como(v_j);
    select r_codigo into v_cod6 from crear_reserva(v_c, (v_dia1 + time '12:00') at time zone 'America/Lima',
                                                    (v_dia1 + time '13:00') at time zone 'America/Lima', 'Jugador Uno', null);
    begin
      perform crear_reserva(v_c, (v_dia1 + time '13:00') at time zone 'America/Lima',
                            (v_dia1 + time '14:00') at time zone 'America/Lima', 'Jugador Uno', null);
      perform public._t_ok('1.13 Solo una reserva sin pagar a la vez', false, 'lo dejó');
    exception when others then
      perform public._t_ok('1.13 Solo una reserva sin pagar a la vez', sqlerrm like '%pendiente_activa%', sqlerrm);
    end;
    perform public._t_ok('1.14 El jugador puede cancelar su reserva sin pagar', cancelar_reserva(v_cod6));
  exception when others then perform public._t_ok('1.13 Límites de reserva', false, sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_k);
    perform crear_reserva(v_c, (v_dia1 + time '08:00') at time zone 'America/Lima',
                          (v_dia1 + time '09:00') at time zone 'America/Lima', 'Jugador Dos', null);
    perform public._t_ok('1.15 Nadie puede reservar un horario ya tomado', false, 'lo dejó');
  exception when others then
    perform public._t_ok('1.15 Nadie puede reservar un horario ya tomado', sqlerrm like '%horario_ocupado%', sqlerrm);
  end;
  perform public._t_sistema();

  ---------------------------------------------------------------------------
  -- 2. Puertas traseras cerradas (034)
  ---------------------------------------------------------------------------
  begin
    perform public._t_como(v_d);
    update reservas set medio_pago = 'efectivo' where id = v_id1;
    perform public._t_ok('2.1 El dueño no puede cambiar el medio de pago', false, 'lo dejó');
  exception when others then
    perform public._t_ok('2.1 El dueño no puede cambiar el medio de pago', sqlerrm like '%cambio_no_permitido%', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_d);
    delete from reservas where id = v_id1;
    get diagnostics v_n = row_count;
    perform public._t_ok('2.2 El dueño no puede borrar reservas de jugadores', v_n = 0, v_n || ' borradas');
  exception when others then perform public._t_ok('2.2 El dueño no puede borrar reservas de jugadores', sqlstate = '42501', sqlerrm);
  end;
  perform public._t_sistema();
  perform public._t_ok('2.2b La reserva sigue ahí', exists (select 1 from reservas where id = v_id1));

  begin
    perform public._t_como(v_d);
    insert into reservas (cancha_id, cliente_id, inicio, fin, nombre_cliente, celular_cliente, monto, estado, medio_pago)
    values (v_c, v_j, now() - interval '3 hours', now() - interval '2 hours', 'Falsa', '922222222', 50, 'confirmada', 'efectivo');
    perform public._t_ok('2.3 El dueño no puede inventar reservas de un jugador', false, 'lo dejó');
  exception when others then
    perform public._t_ok('2.3 El dueño no puede inventar reservas de un jugador',
                         sqlerrm like '%cambio_no_permitido%' or sqlstate = '42501', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_d);
    update reservas set estado = 'cancelada' where id = v_id1;
    perform public._t_ok('2.4 El dueño no puede cancelar a mano una confirmada', false, 'lo dejó');
  exception when others then
    perform public._t_ok('2.4 El dueño no puede cancelar a mano una confirmada', sqlerrm like '%cambio_no_permitido%', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_j);
    update reservas set estado = 'cancelada' where id = v_id1;
    get diagnostics v_n = row_count;
    perform public._t_ok('2.5 El jugador no puede editar su reserva', v_n = 0, v_n || ' cambiadas');
  exception when others then perform public._t_ok('2.5 El jugador no puede editar su reserva', sqlstate = '42501', sqlerrm);
  end;
  perform public._t_sistema();
  perform public._t_ok('2.5b La reserva sigue confirmada', exists (select 1 from reservas where id = v_id1 and estado = 'confirmada'));

  begin
    perform public._t_como(v_d);
    delete from canchas where id = v_c;
    get diagnostics v_n = row_count;
    perform public._t_ok('2.6 El dueño no puede borrar su cancha', v_n = 0, v_n || ' borradas');
  exception when others then perform public._t_ok('2.6 El dueño no puede borrar su cancha', sqlstate = '42501', sqlerrm);
  end;
  perform public._t_sistema();
  perform public._t_ok('2.6b La cancha sigue ahí', exists (select 1 from canchas where id = v_c));

  begin
    perform public._t_como(v_d);
    insert into reservas (cancha_id, inicio, fin, nombre_cliente, celular_cliente, monto, estado)
    values (v_c, now() - interval '5 hours', now() - interval '4 hours', 'Falsa', '933333333', 50, 'expirada');
    perform public._t_ok('2.7 El dueño no puede anotar reservas "vencidas" para bloquear a alguien', false, 'lo dejó');
  exception when others then
    perform public._t_ok('2.7 El dueño no puede anotar reservas "vencidas" para bloquear a alguien',
                         sqlerrm like '%cambio_no_permitido%', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_d);
    select ip into v_txt from reservas where id = v_id1;
    perform public._t_ok('2.8 El dueño no puede ver la IP del jugador', false, 'la vio');
  exception when others then
    perform public._t_ok('2.8 El dueño no puede ver la IP del jugador', sqlstate = '42501', sqlerrm);
  end;
  perform public._t_sistema();

  perform public._t_ok('2.9 Ya no existe la función que dejaba adivinar celulares',
                       not exists (select 1 from pg_proc where proname = 'historial_clientes'));

  begin
    perform public._t_como(v_d);
    insert into reservas (cancha_id, inicio, fin, nombre_cliente, celular_cliente, monto, estado)
    values (v_c, (v_dia1 + time '20:00') at time zone 'America/Lima', (v_dia1 + time '21:00') at time zone 'America/Lima',
            'Cliente presencial', '-', 50, 'confirmada')
    returning id into v_man;
    perform public._t_ok('2.10 El dueño sí puede anotar una reserva presencial',
                         exists (select 1 from reservas where id = v_man and creada_por_dueno));
    delete from reservas where id = v_man;
    get diagnostics v_n = row_count;
    perform public._t_ok('2.11 Y puede borrar la que anotó él', v_n = 1);
  exception when others then perform public._t_ok('2.10 Reserva presencial del dueño', false, sqlerrm);
  end;
  perform public._t_sistema();

  -- 2b. Funciones del admin: ni el dueño ni el jugador las pueden usar
  foreach v_sql in array array[
    'select admin_revisar_recarga(gen_random_uuid(), true, null)',
    'select admin_guardar_paquete(null, 10, 10, true)',
    'select admin_resolver_falta(gen_random_uuid(), true)',
    'select admin_suspender_cuenta(gen_random_uuid(), true)',
    'select admin_cuadrar(array[gen_random_uuid()])',
    'select * from admin_faltas()',
    'select * from admin_devoluciones()',
    'select * from admin_bitacora(null, 5)',
    'select * from admin_casos()',
    'select * from admin_recargas()'
  ] loop
    foreach v_uuid in array array[v_d, v_j] loop
      begin
        perform public._t_como(v_uuid);
        execute v_sql;
        perform public._t_ok('2.12 Solo el admin [' || case when v_uuid = v_d then 'dueño' else 'jugador' end || '] ' || v_sql,
                             false, 'lo dejó');
      exception when others then
        perform public._t_ok('2.12 Solo el admin [' || case when v_uuid = v_d then 'dueño' else 'jugador' end || '] ' || v_sql,
                             sqlerrm like '%sin_permiso%', sqlerrm);
      end;
      perform public._t_sistema();
    end loop;
  end loop;

  ---------------------------------------------------------------------------
  -- 3. Cancelación del dueño, devolución, reclamo y reportes aislados
  ---------------------------------------------------------------------------
  v_saldo0 := saldo_de(v_d);
  begin
    perform public._t_como(v_d);
    v_num := cancelar_reserva_dueno(v_cod1, 'cancha', 'Lluvia');
    perform public._t_ok('3.1 "La cancha no puede": devolución completa al jugador', v_num = 50, 'devolver ' || v_num);
  exception when others then perform public._t_ok('3.1 Cancelación del dueño', false, sqlerrm);
  end;
  perform public._t_sistema();
  perform public._t_ok('3.2 El S/ 1 no se le devuelve al dueño', saldo_de(v_d) = v_saldo0);
  select id into v_dev from devoluciones where reserva_id = v_id1;
  perform public._t_ok('3.3 La devolución queda con plazo de 48 h',
                       exists (select 1 from devoluciones where id = v_dev and vence_en > now() + interval '47 hours'));

  begin
    perform public._t_como(v_d);
    perform public._t_ok('3.4 El dueño marca "Ya devolví"', marcar_devuelta(v_dev, 'OP123'));
    perform public._t_como(v_j);
    perform public._t_ok('3.5 El jugador avisa "No me llegó"', reclamar_devolucion(v_cod1));
    perform public._t_como(v_a);
    select count(*) into v_n from admin_devoluciones() where id = v_dev;
    perform public._t_ok('3.6 Al admin le llega la alerta', v_n = 1);
  exception when others then perform public._t_ok('3.4 Flujo de devolución', false, sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_d);
    v_caso := enviar_reporte(v_cod1, 'Sí devolví, aquí la operación OP123', null);
    perform public._t_como(v_j);
    v_json := mi_caso(v_cod1);
    perform public._t_ok('3.7 El jugador solo ve su conversación', jsonb_array_length(v_json -> 'mensajes') = 1,
                         (v_json -> 'mensajes')::text);
    perform public._t_como(v_d);
    v_json := mi_caso(v_cod1);
    perform public._t_ok('3.8 El dueño solo ve la suya', jsonb_array_length(v_json -> 'mensajes') = 1);
    perform public._t_como(v_a);
    perform admin_responder_caso(v_caso, 'cliente', 'Lo estamos revisando');
    v_json := admin_caso(v_caso);
    perform public._t_ok('3.9 El admin ve las dos conversaciones',
                         jsonb_array_length(v_json -> 'dueno') = 1 and jsonb_array_length(v_json -> 'cliente') = 2);
    perform public._t_como(v_d);
    v_json := mi_caso(v_cod1);
    perform public._t_ok('3.10 La respuesta al jugador no la ve el dueño', jsonb_array_length(v_json -> 'mensajes') = 1);
  exception when others then perform public._t_ok('3.7 Reportes', false, sqlerrm);
  end;
  perform public._t_sistema();

  -- 3b. Devolución según la política moderada: 0 % (5 h antes), 50 % (7 h) y 100 % (25 h)
  foreach v_num in array array[5, 7, 25]::numeric[] loop
    perform set_config('request.jwt.claim.sub', v_j::text, true);
    insert into reservas (cancha_id, cliente_id, inicio, fin, nombre_cliente, celular_cliente, monto, estado, medio_pago)
    values (v_c3, v_j, now() + make_interval(hours => v_num::int), now() + make_interval(hours => v_num::int + 1),
            'Jugador Uno', '922222222', 50, 'pendiente', 'yape')
    returning codigo into v_txt;
    perform set_config('request.jwt.claim.sub', v_d::text, true);
    update reservas set estado = 'confirmada' where codigo = v_txt;
    perform set_config('request.jwt.claim.sub', '', true);
    begin
      perform public._t_como(v_d);
      v_saldo1 := cancelar_reserva_dueno(v_txt, 'jugador', 'Lo pidió el jugador');
      perform public._t_ok('3.11 Política moderada, ' || v_num || ' h antes: devuelve S/ ' ||
                           case v_num when 5 then '0' when 7 then '25' else '50' end,
                           v_saldo1 = case v_num when 5 then 0 when 7 then 25 else 50 end, v_saldo1::text);
    exception when others then perform public._t_ok('3.11 Política moderada, ' || v_num || ' h antes', false, sqlerrm);
    end;
    perform public._t_sistema();
    if v_num = 25 then   -- devolución sin marcar: la usa la prueba 4.6
      select d.id into v_dev2 from devoluciones d join reservas r on r.id = d.reserva_id where r.codigo = v_txt;
    end if;
  end loop;

  perform public._t_ok('3.12 Porcentajes de devolución iguales a los de la app (tests/politicas.test.ts)',
    porcentaje_devolucion('moderada', now() + interval '24 hours') = 100
    and porcentaje_devolucion('moderada', now() + interval '23 hours 59 minutes') = 50
    and porcentaje_devolucion('moderada', now() + interval '6 hours') = 50
    and porcentaje_devolucion('moderada', now() + interval '5 hours 59 minutes') = 0
    and porcentaje_devolucion('flexible', now() + interval '12 hours') = 100
    and porcentaje_devolucion('flexible', now() + interval '1 hour') = 50
    and porcentaje_devolucion('estricta', now() + interval '48 hours') = 100
    and porcentaje_devolucion('estricta', now() + interval '24 hours') = 50
    and porcentaje_devolucion('estricta', now() + interval '23 hours') = 0
    and porcentaje_devolucion('moderada', now() - interval '1 hour') = 0);

  ---------------------------------------------------------------------------
  -- 4. Efectivo con código de pago
  ---------------------------------------------------------------------------
  begin
    perform public._t_como(v_j);
    select r_codigo into v_cod2 from crear_reserva(v_c, (v_dia1 + time '10:00') at time zone 'America/Lima',
                                                    (v_dia1 + time '11:00') at time zone 'America/Lima', 'Jugador Uno', null);
    perform elegir_medio_pago(v_cod2, 'efectivo');
    perform avisar_pago(v_cod2);
    select expira_en > now() into v_bool from reservas where codigo = v_cod2;
    perform public._t_ok('4.1 Efectivo: el dueño tiene un plazo para confirmar', v_bool);
    v_txt := clave_efectivo(v_cod2);
    perform public._t_ok('4.2 El jugador ve su código de 6 dígitos', v_txt ~ '^[0-9]{6}$');
  exception when others then perform public._t_ok('4.1 Reserva en efectivo', false, sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_d);
    update reservas set expira_en = now() - interval '1 hour' where codigo = v_cod2;
    perform public._t_ok('4.2b El dueño no puede forzar el vencimiento de una reserva de jugador', false, 'lo dejó');
  exception when others then
    perform public._t_ok('4.2b El dueño no puede forzar el vencimiento de una reserva de jugador',
                         sqlerrm like '%cambio_no_permitido%', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_d);
    select clave into v_txt from claves_efectivo limit 1;
    perform public._t_ok('4.3 El dueño no puede leer el código', false, 'lo leyó');
  exception when others then perform public._t_ok('4.3 El dueño no puede leer el código', sqlstate = '42501', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_d);
    update reservas set estado = 'confirmada', expira_en = null where codigo = v_cod2;
    perform public._t_ok('4.4 Código equivocado no sirve', marcar_pagada_efectivo(v_cod2, '000000') in ('incorrecta', 'bloqueada'));
  exception when others then perform public._t_ok('4.4 Código equivocado', false, sqlerrm);
  end;
  perform public._t_sistema();
  select clave into v_txt from claves_efectivo where reserva_id = (select id from reservas where codigo = v_cod2);
  begin
    perform public._t_como(v_d);
    perform public._t_ok('4.5 Con el código correcto queda pagada', marcar_pagada_efectivo(v_cod2, v_txt) = 'ok');
  exception when others then perform public._t_ok('4.5 Código correcto', false, sqlerrm);
  end;
  perform public._t_sistema();

  -- 4b. Otro dueño no puede tocar lo de este
  begin
    perform public._t_como(v_d2);
    perform public._t_ok('4.6 Otro dueño no puede marcar una devolución ajena', v_dev2 is not null and not marcar_devuelta(v_dev2, 'X'));
    select count(*) into v_n from contactos_de_reservas(array[v_id1]);
    perform public._t_ok('4.7 Otro dueño no ve contactos de reservas ajenas', v_n = 0);
  exception when others then perform public._t_ok('4.6 Otro dueño', false, sqlerrm);
  end;
  perform public._t_sistema();
  perform public._t_ok('4.6b La devolución sigue sin marcar',
                       exists (select 1 from devoluciones where id = v_dev2 and devuelta_en is null));
  foreach v_sql in array array[
    format('select cancelar_reserva_dueno(%L, %L, null)', v_cod2, 'cancha'),
    format('select marcar_no_asistio(%L)', v_cod2),
    format('select marcar_pagada_efectivo(%L, %L)', v_cod2, '000000'),
    format('select cerrar_canchas(array[%L]::uuid[], %L::date, %L::date, %L, false)', v_c, v_dia2, v_dia2, 'x')
  ] loop
    begin
      perform public._t_como(v_d2);
      execute v_sql;
      perform public._t_ok('4.8 Otro dueño no puede usar ' || split_part(split_part(v_sql, '(', 1), ' ', 2), false, 'lo dejó');
    exception when others then
      perform public._t_ok('4.8 Otro dueño no puede usar ' || split_part(split_part(v_sql, '(', 1), ' ', 2),
                           sqlerrm like '%sin_permiso%', sqlerrm);
    end;
    perform public._t_sistema();
  end loop;

  -- 4c. El código se bloquea a los 5 intentos y después ni el correcto sirve
  begin
    perform public._t_como(v_k);
    select r_codigo into v_cod7 from crear_reserva(v_c, (v_dia1 + time '16:00') at time zone 'America/Lima',
                                                    (v_dia1 + time '17:00') at time zone 'America/Lima', 'Jugador Dos', null);
    perform elegir_medio_pago(v_cod7, 'efectivo');
    perform avisar_pago(v_cod7);
    v_txt := clave_efectivo(v_cod7);
    perform public._t_como(v_d);
    update reservas set estado = 'confirmada', expira_en = null where codigo = v_cod7;
    for v_n in 1..4 loop
      v_res := marcar_pagada_efectivo(v_cod7, case when v_txt = '000000' then '111111' else '000000' end);
    end loop;
    perform public._t_ok('4.9 Los primeros intentos fallidos dicen "incorrecta"', v_res = 'incorrecta', v_res);
    v_res := marcar_pagada_efectivo(v_cod7, case when v_txt = '000000' then '111111' else '000000' end);
    perform public._t_ok('4.10 Al quinto intento fallido el código se bloquea', v_res = 'bloqueada', v_res);
    perform public._t_ok('4.11 Bloqueado, ni el código correcto sirve', marcar_pagada_efectivo(v_cod7, v_txt) = 'bloqueada');
  exception when others then perform public._t_ok('4.9 Código bloqueado', false, sqlerrm);
  end;
  perform public._t_sistema();

  ---------------------------------------------------------------------------
  -- 5. No se presentó: falta, devolución del S/ 1 y suspensión
  ---------------------------------------------------------------------------
  -- Se crea "como el jugador" (sin cambiar de rol) para que el disparador del chat no
  -- borre al jugador, y se confirma "como el dueño" (así se cobra el crédito)
  perform set_config('request.jwt.claim.sub', v_j::text, true);
  insert into reservas (cancha_id, cliente_id, inicio, fin, nombre_cliente, celular_cliente, monto, estado, medio_pago)
  values (v_c, v_j, now() - interval '3 hours', now() - interval '2 hours', 'Jugador Uno', '922222222', 50, 'pendiente', 'efectivo')
  returning id, codigo into v_id3, v_cod3;
  perform set_config('request.jwt.claim.sub', v_d::text, true);
  update reservas set estado = 'confirmada' where id = v_id3;   -- se cobra 1 crédito
  perform set_config('request.jwt.claim.sub', '', true);
  perform public._t_ok('5.0 La reserva de prueba es del jugador y se cobró',
                       exists (select 1 from reservas where id = v_id3 and cliente_id = v_j)
                       and exists (select 1 from movimientos_saldo where reserva_id = v_id3 and tipo = 'reserva'));
  v_saldo0 := saldo_de(v_d);

  begin
    perform public._t_como(v_d);
    perform marcar_no_asistio(v_cod3);
    perform public._t_ok('5.1 El dueño marca "No se presentó"', true);
  exception when others then perform public._t_ok('5.1 No se presentó', false, sqlerrm);
  end;
  perform public._t_sistema();
  perform public._t_ok('5.2 Al jugador se le anota una falta', exists (select 1 from faltas where reserva_id = v_id3));
  perform public._t_ok('5.3 Al dueño se le devuelve el crédito', saldo_de(v_d) = v_saldo0 + 1, v_saldo0 || ' → ' || saldo_de(v_d));

  begin
    perform public._t_como(v_d);
    select count(*) into v_n from faltas;
    perform public._t_ok('5.4 El dueño no ve las faltas (solo admin)', v_n = 0);
    perform public._t_como(v_a);
    select faltas into v_n from admin_faltas() where usuario_id = v_j;
    perform public._t_ok('5.5 El admin ve la falta del jugador', v_n = 1);
    perform public._t_ok('5.6 El admin suspende la cuenta', admin_suspender_cuenta(v_j, true));
  exception when others then perform public._t_ok('5.4 Faltas', false, sqlerrm);
  end;
  perform public._t_sistema();
  perform public._t_ok('5.7 Suspender también bloquea su celular en EasyFut',
                       exists (select 1 from clientes_bloqueados where celular = '922222222' and dueno_id is null));

  begin
    perform public._t_como(v_j);
    perform crear_reserva(v_c, (v_dia1 + time '14:00') at time zone 'America/Lima',
                          (v_dia1 + time '15:00') at time zone 'America/Lima', 'Jugador Uno', null);
    perform public._t_ok('5.8 Un jugador suspendido no puede reservar', false, 'lo dejó');
  exception when others then
    perform public._t_ok('5.8 Un jugador suspendido no puede reservar',
                         sqlerrm like '%cliente_bloqueado%' or sqlerrm like '%cuenta_suspendida%', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_a);
    perform admin_suspender_cuenta(v_j, false);
  exception when others then perform public._t_ok('5.9a El admin reactiva la cuenta', false, sqlerrm);
  end;
  perform public._t_sistema();
  perform public._t_ok('5.9 Reactivar quita el bloqueo del celular',
                       not exists (select 1 from clientes_bloqueados where celular = '922222222' and dueno_id is null));

  -- Disputa: el jugador dice "Sí fui" y el admin le da la razón (035)
  begin
    perform public._t_como(v_j);
    perform public._t_ok('5.10 El jugador puede decir "Sí fui"', disputar_falta(v_cod3, 'Llegué a las 10 y pagué'));
  exception when others then perform public._t_ok('5.10 El jugador puede decir "Sí fui"', false, sqlerrm);
  end;
  perform public._t_sistema();
  perform public._t_ok('5.11 La falta queda en disputa (no cuenta para suspender)',
                       exists (select 1 from faltas where reserva_id = v_id3 and en_disputa));
  select id into v_uuid from faltas where reserva_id = v_id3;
  v_saldo0 := saldo_de(v_d);
  begin
    perform public._t_como(v_a);
    perform admin_resolver_falta(v_uuid, false);
  exception when others then perform public._t_ok('5.12 El admin resuelve la disputa', false, sqlerrm);
  end;
  perform public._t_sistema();
  perform public._t_ok('5.12 Si sí fue: se anula la falta y se le vuelve a cobrar el crédito al dueño',
                       exists (select 1 from faltas where reserva_id = v_id3 and anulada_en is not null)
                       and saldo_de(v_d) = v_saldo0 - 1,
                       v_saldo0 || ' → ' || saldo_de(v_d));

  begin
    perform public._t_como(v_d);
    perform marcar_no_asistio(v_cod3);
    perform public._t_ok('5.13 El dueño no puede volver a marcar una reserva ya revisada', false, 'lo dejó');
  exception when others then
    perform public._t_ok('5.13 El dueño no puede volver a marcar una reserva ya revisada', sqlerrm like '%ya_revisada%', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_j);
    perform disputar_falta(v_cod3, 'otra vez');
    perform public._t_ok('5.14 El jugador no puede volver a disputar una falta ya revisada', false, 'lo dejó');
  exception when others then
    perform public._t_ok('5.14 El jugador no puede volver a disputar una falta ya revisada', sqlerrm like '%no_aplica%', sqlerrm);
  end;
  perform public._t_sistema();

  -- Código bloqueado: la falta nace en disputa y el crédito espera al admin
  perform set_config('request.jwt.claim.sub', v_j::text, true);
  insert into reservas (cancha_id, cliente_id, inicio, fin, nombre_cliente, celular_cliente, monto, estado, medio_pago)
  values (v_c, v_j, now() - interval '6 hours', now() - interval '5 hours', 'Jugador Uno', '922222222', 50, 'pendiente', 'efectivo')
  returning id, codigo into v_id5, v_cod5;
  perform set_config('request.jwt.claim.sub', v_d::text, true);
  update reservas set estado = 'confirmada' where id = v_id5;
  perform set_config('request.jwt.claim.sub', '', true);
  insert into claves_efectivo (reserva_id, clave, intentos) values (v_id5, '123456', 5);
  v_saldo0 := saldo_de(v_d);
  begin
    perform public._t_como(v_d);
    perform marcar_no_asistio(v_cod5);
  exception when others then perform public._t_ok('5.15 No se presentó con código bloqueado', false, sqlerrm);
  end;
  perform public._t_sistema();
  perform public._t_ok('5.15 Con el código bloqueado, la falta nace en disputa y el crédito no se devuelve aún',
                       exists (select 1 from faltas where reserva_id = v_id5 and en_disputa and devolucion_pendiente)
                       and saldo_de(v_d) = v_saldo0, v_saldo0 || ' → ' || saldo_de(v_d));
  select id into v_uuid from faltas where reserva_id = v_id5;
  begin
    perform public._t_como(v_a);
    perform admin_resolver_falta(v_uuid, true);
  exception when others then perform public._t_ok('5.16 El admin confirma la falta', false, sqlerrm);
  end;
  perform public._t_sistema();
  perform public._t_ok('5.16 Si el admin confirma la falta, recién se le devuelve el crédito al dueño',
                       saldo_de(v_d) = v_saldo0 + 1, v_saldo0 || ' → ' || saldo_de(v_d));

  ---------------------------------------------------------------------------
  -- 6. Cierres de cancha
  ---------------------------------------------------------------------------
  begin
    perform public._t_como(v_k);
    select r_codigo into v_cod4 from crear_reserva(v_c, (v_dia2 + time '12:00') at time zone 'America/Lima',
                                                    (v_dia2 + time '13:00') at time zone 'America/Lima', 'Jugador Dos', null);
    perform elegir_medio_pago(v_cod4, 'yape');
    perform avisar_pago(v_cod4);
  exception when others then perform public._t_ok('6.0 Reserva para el cierre', false, sqlerrm);
  end;
  perform public._t_sistema();
  update reservas set estado = 'confirmada', expira_en = null where codigo = v_cod4;
  select id into v_id4 from reservas where codigo = v_cod4;

  begin
    perform public._t_como(v_d);
    v_json := cerrar_canchas(array[v_c], v_dia2, v_dia2, 'Mantenimiento', false);
    perform public._t_ok('6.1 Antes de cerrar avisa cuántas reservas y devoluciones hay',
                         (v_json ->> 'canceladas')::int = 1 and (v_json ->> 'devoluciones')::int = 1, v_json::text);
    v_json := cerrar_canchas(array[v_c], v_dia2, v_dia2, 'Mantenimiento', true);
  exception when others then perform public._t_ok('6.1 Cerrar cancha', false, sqlerrm);
  end;
  perform public._t_sistema();
  perform public._t_ok('6.2 Al cerrar, la reserva se cancela con devolución completa',
                       exists (select 1 from reservas where id = v_id4 and estado = 'cancelada' and cancelada_por = 'cancha')
                       and exists (select 1 from devoluciones where reserva_id = v_id4 and porcentaje = 100));

  begin
    perform public._t_como(v_k);
    perform crear_reserva(v_c, (v_dia2 + time '15:00') at time zone 'America/Lima',
                          (v_dia2 + time '16:00') at time zone 'America/Lima', 'Jugador Dos', null);
    perform public._t_ok('6.3 Nadie puede reservar un día cerrado', false, 'lo dejó');
  exception when others then
    perform public._t_ok('6.3 Nadie puede reservar un día cerrado', sqlerrm like '%cancha_cerrada%', sqlerrm);
  end;
  perform public._t_sistema();

  select id into v_cierre from cierres_cancha where cancha_id = v_c limit 1;
  begin
    perform public._t_como(v_d);
    perform public._t_ok('6.4 El dueño reabre la cancha', abrir_cierre(v_cierre));
  exception when others then perform public._t_ok('6.4 Reabrir', false, sqlerrm);
  end;
  perform public._t_sistema();

  ---------------------------------------------------------------------------
  -- 7. Recargas, créditos y registro de dinero
  ---------------------------------------------------------------------------
  begin
    perform public._t_como(v_a);
    perform admin_guardar_paquete(null, 100, 79, true);
    perform public._t_ok('7.1 No se puede vender a menos de S/ 0.80 por crédito', false, 'lo dejó');
  exception when others then
    perform public._t_ok('7.1 No se puede vender a menos de S/ 0.80 por crédito', sqlerrm like '%precio_bajo_minimo%', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_a);
    v_paq := admin_guardar_paquete(null, 37, 30, true);
  exception when others then perform public._t_ok('7.1b El admin crea un paquete', false, sqlerrm);
  end;
  perform public._t_sistema();
  perform public._t_ok('7.1b El admin crea un paquete válido (37 créditos por S/ 30)', v_paq is not null);
  v_saldo0 := saldo_de(v_d);
  begin
    perform public._t_como(v_d);
    select recarga_id, al_instante into v_rec1, v_bool
      from pedir_recarga(1, upper('T' || substr(md5(random()::text), 1, 10)), 'yape', null, v_paq);
    perform public._t_ok('7.2 La recarga del paquete queda por aprobar', v_rec1 is not null and not v_bool);
  exception when others then perform public._t_ok('7.2 Recarga con paquete', false, sqlerrm);
  end;
  perform public._t_sistema();
  perform public._t_ok('7.2b El precio lo pone la base (la pantalla mandó S/ 1)',
                       (select monto from recargas_saldo where id = v_rec1) = 30);

  begin
    perform public._t_como(v_d);
    perform pedir_recarga(20, upper('T' || substr(md5(random()::text), 1, 10)), 'yape', null, null);
    perform public._t_ok('7.3 Solo una recarga pendiente a la vez', false, 'lo dejó');
  exception when others then
    perform public._t_ok('7.3 Solo una recarga pendiente a la vez', sqlerrm like '%recarga_pendiente%', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_a);
    perform admin_revisar_recarga(v_rec1, true, null);
  exception when others then perform public._t_ok('7.4 Admin aprueba', false, sqlerrm);
  end;
  perform public._t_sistema();
  perform public._t_ok('7.4 Aprobada: S/ 30 dan 37 créditos', saldo_de(v_d) = v_saldo0 + 37, v_saldo0 || ' → ' || saldo_de(v_d));

  v_saldo0 := saldo_de(v_d);
  begin
    perform public._t_como(v_d);
    select recarga_id, al_instante into v_rec2, v_bool
      from pedir_recarga(20, upper('T' || substr(md5(random()::text), 1, 10)), 'yape', null, null);
    perform public._t_ok('7.5 Recarga chica se suma al instante', v_bool);
  exception when others then perform public._t_ok('7.5 Recarga al instante', false, sqlerrm);
  end;
  perform public._t_sistema();
  perform public._t_ok('7.5b Y suma sus créditos', saldo_de(v_d) >= v_saldo0 + 20, v_saldo0 || ' → ' || saldo_de(v_d));

  begin
    perform public._t_como(v_a);
    v_n := admin_cuadrar(array[v_rec2]);
    perform public._t_ok('7.6 El cuadre diario la verifica', v_n = 1);
  exception when others then perform public._t_ok('7.6 Cuadre diario', false, sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_d, false);
    perform pedir_recarga(20, upper('T' || substr(md5(random()::text), 1, 10)), 'yape', null, null);
    perform public._t_ok('7.7 Sin sesión verificada no se puede recargar', false, 'lo dejó');
  exception when others then
    perform public._t_ok('7.7 Sin sesión verificada no se puede recargar',
                         sqlerrm like '%requiere_verificacion%' or sqlerrm like '%sin_permiso%', sqlerrm);
  end;
  perform public._t_sistema();

  perform public._t_ok('7.8 Cada movimiento de créditos quedó en el registro de dinero',
    (select count(*) from bitacora_dinero where tabla = 'movimientos_saldo' and accion = 'insert' and dueno_id = v_d)
    = (select count(*) from movimientos_saldo where dueno_id = v_d));
  begin
    perform public._t_como(v_d);
    select count(*) into v_n from bitacora_dinero;
    perform public._t_ok('7.9 El dueño no puede ver el registro', v_n = 0);
  exception when others then perform public._t_ok('7.9 El dueño no puede ver el registro', sqlstate = '42501', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    delete from bitacora_dinero where dueno_id = v_d;
    perform public._t_ok('7.10 Nadie puede borrar el registro', false, 'lo borró');
  exception when others then
    perform public._t_ok('7.10 Nadie puede borrar el registro', sqlerrm like '%bitacora_inmutable%', sqlerrm);
  end;

  begin
    update bitacora_dinero set accion = 'x' where dueno_id = v_d;
    perform public._t_ok('7.10b Nadie puede editar el registro', false, 'lo editó');
  exception when others then
    perform public._t_ok('7.10b Nadie puede editar el registro', sqlerrm like '%bitacora_inmutable%', sqlerrm);
  end;

  begin
    update movimientos_saldo set monto = monto + 1000 where dueno_id = v_d;
    perform public._t_ok('7.11 Nadie puede editar los movimientos de créditos', false, 'lo editó');
  exception when others then
    perform public._t_ok('7.11 Nadie puede editar los movimientos de créditos', sqlerrm like '%movimiento_inmutable%', sqlerrm);
  end;

  ---------------------------------------------------------------------------
  -- 8. Sin créditos no se reciben reservas; avisos push con clave
  ---------------------------------------------------------------------------
  insert into movimientos_saldo (dueno_id, tipo, monto, detalle) values (v_d, 'ajuste', -saldo_de(v_d), 'Prueba: saldo a cero');
  begin
    perform public._t_como(v_k);
    perform crear_reserva(v_c, (v_dia1 + time '18:00') at time zone 'America/Lima',
                          (v_dia1 + time '19:00') at time zone 'America/Lima', 'Jugador Dos', null);
    perform public._t_ok('8.1 Con 0 créditos la cancha no recibe reservas', false, 'lo dejó');
  exception when others then
    perform public._t_ok('8.1 Con 0 créditos la cancha no recibe reservas', sqlerrm like '%cancha_sin_saldo%', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_d);
    perform guardar_suscripcion_push('https://mi-servidor.example.com/espiar', 'x', 'y');
    perform public._t_ok('8.3 Los avisos solo van a Google, Mozilla, Microsoft o Apple', false, 'lo dejó');
  exception when others then
    perform public._t_ok('8.3 Los avisos solo van a Google, Mozilla, Microsoft o Apple', sqlerrm like '%endpoint_invalido%', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform push_aviso_reserva('clave-falsa', v_cod2);
    perform public._t_ok('8.2 Los avisos push piden la clave del servidor', false, 'lo dejó');
  exception when others then
    perform public._t_ok('8.2 Los avisos push piden la clave del servidor', sqlerrm like '%clave_invalida%', sqlerrm);
  end;

  ---------------------------------------------------------------------------
  -- Resultado (y se deshace todo)
  ---------------------------------------------------------------------------
  select count(*) filter (where ok), count(*),
         string_agg(case when not ok then '✗ ' || prueba || coalesce(' → ' || detalle, '') end, E'\n' order by n)
    into v_bien, v_total, v_fallas
    from public._t_resultados;

  raise exception '%', format(E'RESULTADO: %s de %s pruebas bien%s\n\n(Sale en rojo a propósito: así se deshace todo y no queda nada en la base.)',
                              v_bien, v_total,
                              case when v_fallas is null then ' ✅' else E'\n\n' || v_fallas end);
end
$prueba$;
