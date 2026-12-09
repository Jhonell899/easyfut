-- =============================================================================
-- PRUEBA COMPLETA DE EASYFUT (base de PRUEBA, nunca en producción)
--
-- Crea un dueño, dos jugadores, un admin y una cancha; hace de cada uno como si usara
-- la app (con su sesión verificada) y recorre todos los flujos: reservas, pagos,
-- efectivo con código, no se presentó, faltas y suspensión, cancelaciones y
-- devoluciones, cierres, reportes, recargas y créditos, registro de dinero, las
-- reglas de seguridad de la 034, el pago completo de la 038 (número de operación,
-- "No me llegó" con revisión, reclamo, EasyFut, otro monto, rescate y pago tardío),
-- la seguridad de la 039 (números de pago privados, sin borrados, fotos de EasyFut) y
-- el celular con código SMS de la 040 (interruptor, verificación, un número por cuenta)
-- las cuentas de la 041 (vista solo para el dashboard y búsqueda solo para admin), la
-- actividad de la 042 (todo lo que pasa, solo para admin), «Falta un jugador» de la 043
-- (el dueño busca jugadores; chat privado entre jugadores, cierre, cupos y reportes) y las
-- sanciones de la 044 (suspender por correo con plazo, desde un reporte o a mano; chats,
-- reservas y canchas bloqueados; se levanta sola al vencer; Jugadores con su correo) y el
-- QR de pago de la 045 (guardado en la base, sin enlaces, con contraseña, revisado por
-- EasyFut y visible solo para el jugador mientras paga, por 10 minutos y anotado) y
-- «Confirma con tu contraseña» de la 046 (la base la comprueba en la misma sesión, sin
-- abrir otra, con un tope de intentos fallidos) y los cambios de medios de pago «por revisar»
-- de la 047 (aviso en el admin hasta que los marca revisados).
--
-- AL FINAL DESHACE TODO: no queda ninguna cuenta, reserva ni movimiento.
-- Por eso Supabase lo muestra EN ROJO, como error: es a propósito. Lee el mensaje:
--   "RESULTADO: N de N pruebas bien ✅"  → todo funciona
--   "RESULTADO: X de N …" y la lista ✗   → qué falló y por qué
--
-- Requiere todas las migraciones hasta la 047. Pégalo entero en el SQL Editor → Run.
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

-- Hace de una persona que acaba de escribir su contraseña (hace p_hace segundos) en un
-- dispositivo de confianza: lo que piden guardar_medios_pago y subir_qr_pago
create function public._t_como_con_clave(p_uid uuid, p_hace int default 0) returns void
language plpgsql as $$
declare
  v_ses uuid := gen_random_uuid();
begin
  insert into public.sesiones_verificadas (session_id, usuario_id) values (v_ses, p_uid);
  perform set_config('request.jwt.claims', json_build_object(
    'sub', p_uid, 'role', 'authenticated',
    'amr', json_build_array(json_build_object('method', 'password',
                                              'timestamp', extract(epoch from now())::int - p_hace)),
    'session_id', v_ses)::text, true);
  perform set_config('request.jwt.claim.sub', p_uid::text, true);
  execute 'set local role authenticated';
end $$;

grant execute on function public._t_ok(text, boolean, text) to authenticated, anon;
grant execute on function public._t_como(uuid, boolean) to authenticated, anon;
grant execute on function public._t_sistema() to authenticated, anon;
-- Hace de una persona en UNA sesión dada (verificada con el código del correo, sin
-- contraseña reciente): para probar varios pasos en la misma sesión (046)
create function public._t_como_en(p_uid uuid, p_ses uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object(
    'sub', p_uid, 'role', 'authenticated',
    'amr', json_build_array(json_build_object('method', 'otp', 'timestamp', extract(epoch from now())::int)),
    'session_id', p_ses)::text, true);
  perform set_config('request.jwt.claim.sub', p_uid::text, true);
  execute 'set local role authenticated';
end $$;

grant execute on function public._t_como_con_clave(uuid, int) to authenticated, anon;
grant execute on function public._t_como_en(uuid, uuid) to authenticated, anon;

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
  -- 038: cuatro jugadores nuevos (sin el historial de las pruebas anteriores) y otra cancha
  v_p1 uuid := gen_random_uuid(); v_p2 uuid := gen_random_uuid();
  v_p3 uuid := gen_random_uuid(); v_p4 uuid := gen_random_uuid();
  v_c9 uuid;
  v_q1 text; v_q2 text; v_q3 text; v_q4 text; v_q5 text; v_q6 text; v_q7 text; v_q8 text;
  -- 040: dos jugadores y un dueño sin celular verificado
  v_p5 uuid := gen_random_uuid(); v_p6 uuid := gen_random_uuid(); v_d3 uuid := gen_random_uuid();
  v_q9 text; v_q10 text;
  -- 043: cuatro jugadores para «Falta un jugador»
  v_x1 uuid := gen_random_uuid(); v_x2 uuid := gen_random_uuid();
  v_x3 uuid := gen_random_uuid(); v_x4 uuid := gen_random_uuid();
  v_r43 uuid; v_r43b uuid; v_c43 text; v_al uuid; v_ch2 uuid; v_ch3 uuid; v_ch4 uuid; v_rep uuid;
  -- 045: un jugador y una cancha para el QR de pago
  v_p7 uuid := gen_random_uuid(); v_c45 uuid; v_cod45 text;
  v_png text; v_emv1 text; v_emv2 text; v_qr1 uuid; v_qr2 uuid;
  -- 046: dos sesiones para «Confirma con tu contraseña»
  v_ses46 uuid := gen_random_uuid(); v_ses46b uuid := gen_random_uuid(); v_malas int;
  -- 047: un cambio de medios de pago
  v_h47 uuid;
  u record;
begin
  -- Sin la 038 la prueba no puede correr: se avisa claro en vez de fallar a la mitad
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'reservas' and column_name = 'operacion_pago') then
    raise exception 'FALTA LA MIGRACIÓN 038: ejecuta supabase/migraciones/038_pago_completo.sql y vuelve a correr esta prueba.';
  end if;
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'canchas' and column_name = 'medios_activos') then
    raise exception 'FALTA LA MIGRACIÓN 039: ejecuta supabase/migraciones/039_seguridad_datos_pago.sql y vuelve a correr esta prueba.';
  end if;
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'ajustes_easyfut' and column_name = 'sms_activo') then
    raise exception 'FALTA LA MIGRACIÓN 040: ejecuta supabase/migraciones/040_celular_con_sms.sql y vuelve a correr esta prueba.';
  end if;
  if to_regclass('vistas.cuentas') is null then
    raise exception 'FALTA LA MIGRACIÓN 041: ejecuta supabase/migraciones/041_vista_cuentas.sql y vuelve a correr esta prueba.';
  end if;
  if to_regproc('public.admin_actividad') is null then
    raise exception 'FALTA LA MIGRACIÓN 042: ejecuta supabase/migraciones/042_actividad_admin.sql y vuelve a correr esta prueba.';
  end if;
  if to_regclass('public.alertas_jugador') is null then
    raise exception 'FALTA LA MIGRACIÓN 043: ejecuta supabase/migraciones/043_buscan_jugador.sql y vuelve a correr esta prueba.';
  end if;
  if to_regclass('public.sanciones') is null then
    raise exception 'FALTA LA MIGRACIÓN 044: ejecuta supabase/migraciones/044_sanciones.sql y vuelve a correr esta prueba.';
  end if;
  if to_regclass('public.qr_pagos') is null then
    raise exception 'FALTA LA MIGRACIÓN 045: ejecuta supabase/migraciones/045_qr_de_pago.sql y vuelve a correr esta prueba.';
  end if;
  if to_regproc('public.confirmar_clave') is null then
    raise exception 'FALTA LA MIGRACIÓN 046: ejecuta supabase/migraciones/046_confirmar_clave.sql y vuelve a correr esta prueba.';
  end if;
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'historial_medios_pago' and column_name = 'revisado_en') then
    raise exception 'FALTA LA MIGRACIÓN 047: ejecuta supabase/migraciones/047_cambios_pago_por_revisar.sql y vuelve a correr esta prueba.';
  end if;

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
                             bono_porcentaje = 0,  -- sin promoción: los montos esperados son exactos
                             sms_activo = false    -- la sección 11 la enciende y la apaga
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
  -- 9. Pago completo (038): número de operación, "No me llegó", reclamo, EasyFut,
  --    otro monto, vencimientos, rescate y pago tardío
  ---------------------------------------------------------------------------
  insert into movimientos_saldo (dueno_id, tipo, monto, detalle) values (v_d, 'ajuste', 20, 'Prueba 038: créditos');
  for u in select * from (values
      (v_p1, 'Jugador Tres',  '966666661'),
      (v_p2, 'Jugador Cuatro','966666662'),
      (v_p3, 'Jugador Cinco', '966666663'),
      (v_p4, 'Jugador Seis',  '966666664')
    ) as t(id, nombre, celular)
  loop
    insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                            raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                            confirmation_token, recovery_token, email_change_token_new, email_change)
    values ('00000000-0000-0000-0000-000000000000', u.id, 'authenticated', 'authenticated',
            'prueba-' || u.id || '@easyfut.test', '', now(),
            '{"provider": "email", "providers": ["email"]}'::jsonb,
            jsonb_build_object('nombre', u.nombre, 'celular', u.celular, 'rol', 'cliente'),
            now(), now(), '', '', '', '');
    update usuarios set nombre = u.nombre, celular = u.celular, rol = 'cliente' where id = u.id;
  end loop;
  insert into canchas (dueno_id, nombre, slug, deporte, direccion, distrito, duracion_turno_min, activa,
                       medios_pago, politica_cancelacion)
  values (v_d, 'Cancha de Prueba Pagos', 'prueba9-' || substr(md5(random()::text), 1, 8), 'futbol', 'Av. Prueba 789',
          'Lima', 60, true, '{"yape": "911111111", "titular": "Dueño Prueba", "efectivo": "si"}'::jsonb, 'moderada')
  returning id into v_c9;
  insert into tarifas_horarias (cancha_id, dia_semana, hora_inicio, hora_fin, precio_hora)
  select v_c9, d, '06:00', '23:00', 50 from generate_series(0, 6) d;

  -- 9a. "Ya pagué" con número de operación
  begin
    perform public._t_como(v_p1);
    select r_codigo into v_q1 from crear_reserva(v_c9, (v_dia1 + time '07:00') at time zone 'America/Lima',
                                                  (v_dia1 + time '08:00') at time zone 'America/Lima', 'Jugador Tres', null);
    perform elegir_medio_pago(v_q1, 'yape');
    begin
      perform avisar_pago(v_q1, 'AB');
      perform public._t_ok('9.1 Un número de operación inválido se rechaza', false, 'lo aceptó');
    exception when others then
      perform public._t_ok('9.1 Un número de operación inválido se rechaza', sqlerrm like '%operacion_invalida%', sqlerrm);
    end;
    v_res := avisar_pago(v_q1, '1234-5678');
    perform public._t_ok('9.2 "Ya pagué" con número de operación', v_res = 'avisado', v_res);
  exception when others then perform public._t_ok('9.2 "Ya pagué" con número de operación', false, sqlerrm);
  end;
  perform public._t_sistema();
  perform public._t_ok('9.3 Se guarda el número limpio y el dueño tiene plazo para responder',
                       exists (select 1 from reservas where codigo = v_q1 and operacion_pago = '12345678'
                                 and responder_antes > now() and expira_en is null));

  begin
    perform public._t_sistema();
    execute 'set local role authenticated';   -- conectado, pero sin sesión de nadie
    perform avisar_pago(v_q1, null);
    perform public._t_ok('9.4 Sin sesión no se puede avisar un pago', false, 'lo dejó');
  exception when others then
    perform public._t_ok('9.4 Sin sesión no se puede avisar un pago', sqlerrm like '%sin_sesion%', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_d);
    update reservas set estado = 'cancelada', expira_en = null where codigo = v_q1;
    perform public._t_ok('9.5 El dueño ya no cancela a mano un pago avisado (usa "No me llegó")', false, 'lo dejó');
  exception when others then
    perform public._t_ok('9.5 El dueño ya no cancela a mano un pago avisado (usa "No me llegó")', sqlerrm like '%usar_no_me_llego%', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_d2);
    perform rechazar_pago(v_q1);
    perform public._t_ok('9.6 Otro dueño no puede decir "No me llegó"', false, 'lo dejó');
  exception when others then
    perform public._t_ok('9.6 Otro dueño no puede decir "No me llegó"', sqlerrm like '%sin_permiso%', sqlerrm);
  end;
  perform public._t_sistema();

  -- 9b. "No me llegó": 30 minutos en revisión, sin marca; deshacer una sola vez
  begin
    perform public._t_como(v_d);
    v_res := rechazar_pago(v_q1);
    perform public._t_ok('9.7 "No me llegó" deja la reserva en revisión', v_res = 'revision', v_res);
  exception when others then perform public._t_ok('9.7 "No me llegó" deja la reserva en revisión', false, sqlerrm);
  end;
  perform public._t_sistema();
  perform public._t_ok('9.8 En revisión: sigue pendiente, 30 minutos, sin marca de pago falso',
                       exists (select 1 from reservas where codigo = v_q1 and estado = 'pendiente' and rechazo_en is not null
                                 and expira_en between now() + interval '29 minutes' and now() + interval '31 minutes'
                                 and pago_rechazado_en is null and responder_antes is not null));

  begin
    perform public._t_como(v_d);
    update reservas set expira_en = null where codigo = v_q1;
    perform public._t_ok('9.9 El dueño no puede congelar la revisión', false, 'lo dejó');
  exception when others then
    perform public._t_ok('9.9 El dueño no puede congelar la revisión', sqlerrm like '%cambio_no_permitido%', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_d);
    perform deshacer_rechazo(v_q1);
    perform public._t_ok('9.10 "Deshacer" vuelve a esperar al dueño',
                         exists (select 1 from reservas where codigo = v_q1 and rechazo_en is null and expira_en is null));
    perform rechazar_pago(v_q1);
    begin
      perform deshacer_rechazo(v_q1);
      perform public._t_ok('9.11 Solo se puede deshacer una vez', false, 'lo dejó');
    exception when others then
      perform public._t_ok('9.11 Solo se puede deshacer una vez', sqlerrm like '%ya_deshecho%', sqlerrm);
    end;
  exception when others then perform public._t_ok('9.10 "Deshacer"', false, sqlerrm);
  end;
  perform public._t_sistema();

  -- 9c. El jugador responde "Sí pagué"; el dueño mantiene → EasyFut decide
  begin
    perform public._t_como(v_k);
    perform responder_rechazo(v_q1, true, '12345678', null);
    perform public._t_ok('9.12 Otro jugador no puede responder', false, 'lo dejó');
  exception when others then
    perform public._t_ok('9.12 Otro jugador no puede responder', sqlerrm like '%sin_permiso%', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_p1);
    v_res := responder_rechazo(v_q1, true, null, 'Pagué a las 18:05 desde el Yape de mi mamá');
    perform public._t_ok('9.13 "Sí pagué" (con el número que ya había dado)', v_res = 'reclamo', v_res);
  exception when others then perform public._t_ok('9.13 "Sí pagué"', false, sqlerrm);
  end;
  perform public._t_sistema();
  perform public._t_ok('9.14 Con el reclamo la reserva ya no vence y el dueño tiene plazo nuevo',
                       exists (select 1 from reservas where codigo = v_q1 and reclamo_en is not null and expira_en is null
                                 and reclamo_nota like 'Pagué%' and responder_antes > now()));

  begin
    perform public._t_como(v_d);
    v_res := rechazar_pago(v_q1);
    perform public._t_ok('9.15 Si sigue sin llegarle, se abre un caso para EasyFut', v_res = 'caso', v_res);
  exception when others then perform public._t_ok('9.15 Caso para EasyFut', false, sqlerrm);
  end;
  perform public._t_sistema();
  -- (los casos solo los lee la base y el admin: se revisan como sistema)
  perform public._t_ok('9.15b …con el caso abierto y lo que dijo cada uno',
                       exists (select 1 from casos k where k.reserva_id = (select id from reservas where codigo = v_q1)
                                 and k.motivo = 'pago' and k.estado = 'abierto'
                                 and (select count(*) from mensajes_caso m where m.caso_id = k.id) = 2));

  begin
    perform public._t_como(v_d);
    perform admin_resolver_pago(v_q1, true);
    perform public._t_ok('9.16 El dueño no puede resolver como EasyFut', false, 'lo dejó');
  exception when others then
    perform public._t_ok('9.16 El dueño no puede resolver como EasyFut', sqlerrm like '%sin_permiso%', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_a);
    select count(*) into v_n from admin_pagos_en_disputa() x where x.codigo = v_q1 and x.situacion = 'disputa';
    perform public._t_ok('9.17 EasyFut ve el pago en disputa', v_n = 1, v_n || ' filas');
    v_res := admin_resolver_pago(v_q1, true);
    perform public._t_ok('9.18 EasyFut decide que sí pagó: la reserva se confirma', v_res = 'confirmada', v_res);
  exception when others then perform public._t_ok('9.18 EasyFut decide', false, sqlerrm);
  end;
  perform public._t_sistema();
  perform public._t_ok('9.19 Confirmada y con el caso cerrado',
                       exists (select 1 from reservas where codigo = v_q1 and estado = 'confirmada' and confirmada_en is not null)
                       and not exists (select 1 from casos where reserva_id = (select id from reservas where codigo = v_q1)
                                         and estado = 'abierto'));
  perform public._t_ok('9.20 El historial guarda cada paso',
                       (select count(distinct evento) from historial_pago
                         where reserva_id = (select id from reservas where codigo = v_q1)
                           and evento in ('aviso', 'rechazo', 'deshacer', 'reclamo', 'mantiene', 'confirmada', 'resuelto_pagado')) = 7,
                       (select string_agg(evento, ', ' order by id) from historial_pago
                         where reserva_id = (select id from reservas where codigo = v_q1)));

  -- 9d. "Tienes razón": se cancela con la marca de pago falso
  begin
    perform public._t_como(v_p2);
    select r_codigo into v_q2 from crear_reserva(v_c9, (v_dia1 + time '09:00') at time zone 'America/Lima',
                                                  (v_dia1 + time '10:00') at time zone 'America/Lima', 'Jugador Cuatro', null);
    perform elegir_medio_pago(v_q2, 'plin');
    perform avisar_pago(v_q2);
    perform public._t_como(v_d);
    perform rechazar_pago(v_q2);
    perform public._t_como(v_p2);
    begin
      perform responder_rechazo(v_q2, true, null, null);
      perform public._t_ok('9.21 "Sí pagué" sin número ni mensaje no se acepta', false, 'lo dejó');
    exception when others then
      perform public._t_ok('9.21 "Sí pagué" sin número ni mensaje no se acepta', sqlerrm like '%falta_prueba%', sqlerrm);
    end;
    v_res := responder_rechazo(v_q2, false);
    perform public._t_ok('9.22 "Tienes razón" cancela la reserva', v_res = 'cancelada', v_res);
  exception when others then perform public._t_ok('9.22 "Tienes razón"', false, sqlerrm);
  end;
  perform public._t_sistema();
  perform public._t_ok('9.23 …y queda la marca de pago falso',
                       exists (select 1 from reservas where codigo = v_q2 and estado = 'cancelada' and pago_rechazado_en is not null));

  -- 9e. "Llegó otro monto": completa la diferencia, o pide que le devuelvan
  begin
    perform public._t_como(v_p1);
    select r_codigo into v_q3 from crear_reserva(v_c9, (v_dia1 + time '11:00') at time zone 'America/Lima',
                                                  (v_dia1 + time '12:00') at time zone 'America/Lima', 'Jugador Tres', null);
    perform elegir_medio_pago(v_q3, 'yape');
    perform avisar_pago(v_q3, '87654321');
    perform public._t_como(v_d);
    begin
      perform pago_incompleto(v_q3, 50);
      perform public._t_ok('9.24 "Otro monto" debe ser menos que el total', false, 'lo dejó');
    exception when others then
      perform public._t_ok('9.24 "Otro monto" debe ser menos que el total', sqlerrm like '%monto_invalido%', sqlerrm);
    end;
    perform pago_incompleto(v_q3, 20);
    perform public._t_ok('9.25 "Llegó otro monto": 15 minutos para la diferencia',
                         exists (select 1 from reservas where codigo = v_q3 and monto_recibido = 20
                                   and expira_en between now() + interval '14 minutes' and now() + interval '16 minutes'));
    begin
      perform rechazar_pago(v_q3);
      perform public._t_ok('9.26 Mientras paga la diferencia no se puede decir "No me llegó"', false, 'lo dejó');
    exception when others then
      perform public._t_ok('9.26 Mientras paga la diferencia no se puede decir "No me llegó"', sqlerrm like '%esperando_diferencia%', sqlerrm);
    end;
    perform public._t_como(v_p1);
    v_res := responder_monto(v_q3, true);
    perform public._t_como(v_d);
    perform confirmar_pago(v_q3);
    perform public._t_ok('9.27 Pagó la diferencia y el dueño confirma', v_res = 'avisado'
                         and exists (select 1 from reservas where codigo = v_q3 and estado = 'confirmada'), v_res);
  exception when others then perform public._t_ok('9.27 Otro monto', false, sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_p2);
    select r_codigo into v_q4 from crear_reserva(v_c9, (v_dia1 + time '13:00') at time zone 'America/Lima',
                                                  (v_dia1 + time '14:00') at time zone 'America/Lima', 'Jugador Cuatro', null);
    perform elegir_medio_pago(v_q4, 'yape');
    perform avisar_pago(v_q4, '11112222');
    perform public._t_como(v_d);
    perform pago_incompleto(v_q4, 30);
    perform public._t_como(v_p2);
    v_res := responder_monto(v_q4, false);
    perform public._t_ok('9.28 Prefiere que le devuelvan: se cancela', v_res = 'cancelada', v_res);
  exception when others then perform public._t_ok('9.28 Otro monto con devolución', false, sqlerrm);
  end;
  perform public._t_sistema();
  perform public._t_ok('9.29 …sin marca de pago falso y con devolución de lo que llegó',
                       exists (select 1 from reservas r join devoluciones d on d.reserva_id = r.id
                                where r.codigo = v_q4 and r.estado = 'cancelada' and r.pago_rechazado_en is null
                                  and d.motivo = 'pago' and d.monto = 30 and d.porcentaje = 100));

  -- 9f. La revisión vence sin respuesta → se cierra sola con la marca
  begin
    perform public._t_como(v_p3);
    select r_codigo into v_q5 from crear_reserva(v_c9, (v_dia1 + time '15:00') at time zone 'America/Lima',
                                                  (v_dia1 + time '16:00') at time zone 'America/Lima', 'Jugador Cinco', null);
    perform elegir_medio_pago(v_q5, 'yape');
    perform avisar_pago(v_q5, '22223333');
    perform public._t_como(v_d);
    perform rechazar_pago(v_q5);
  exception when others then perform public._t_ok('9.30 Revisión que vence', false, sqlerrm);
  end;
  perform public._t_sistema();
  update reservas set expira_en = now() - interval '1 minute' where codigo = v_q5;
  begin
    perform public._t_como(v_p4);
    v_n := cerrar_vencidas(v_q5);
    perform public._t_ok('9.30 Cualquiera puede cerrar lo que el tiempo ya decidió', v_n = 1, v_n::text);
  exception when others then perform public._t_ok('9.30 Cerrar lo vencido', false, sqlerrm);
  end;
  perform public._t_sistema();
  perform public._t_ok('9.31 Sin respuesta en 30 minutos: cancelada con marca de pago falso',
                       exists (select 1 from reservas where codigo = v_q5 and estado = 'cancelada' and pago_rechazado_en is not null)
                       and exists (select 1 from historial_pago h join reservas r on r.id = h.reserva_id
                                    where r.codigo = v_q5 and h.evento = 'sin_respuesta_jugador'));

  -- 9g. Avisó tarde y el horario sigue libre → se rescata (con número de operación)
  begin
    perform public._t_como(v_p4);
    select r_codigo into v_q6 from crear_reserva(v_c9, (v_dia1 + time '17:00') at time zone 'America/Lima',
                                                  (v_dia1 + time '18:00') at time zone 'America/Lima', 'Jugador Seis', null);
    perform elegir_medio_pago(v_q6, 'yape');
  exception when others then perform public._t_ok('9.32 Rescate', false, sqlerrm);
  end;
  perform public._t_sistema();
  update reservas set expira_en = now() - interval '1 minute' where codigo = v_q6;
  perform cerrar_vencidas(v_q6);
  perform public._t_ok('9.32 Sin aviso en 10 minutos: expirada',
                       exists (select 1 from reservas where codigo = v_q6 and estado = 'expirada'));
  begin
    perform public._t_como(v_p4);
    begin
      perform avisar_pago(v_q6, null);
      perform public._t_ok('9.33 Avisar tarde exige el número de operación', false, 'lo dejó');
    exception when others then
      perform public._t_ok('9.33 Avisar tarde exige el número de operación', sqlerrm like '%falta_operacion%', sqlerrm);
    end;
    v_res := avisar_pago(v_q6, '33334444');
    perform public._t_ok('9.34 Con el horario libre, la reserva se rescata', v_res = 'rescatada'
                         and exists (select 1 from reservas where codigo = v_q6 and estado = 'pendiente'
                                       and pago_avisado_en is not null and responder_antes is not null), v_res);
  exception when others then perform public._t_ok('9.34 Rescate', false, sqlerrm);
  end;
  perform public._t_sistema();

  -- 9g2. "Llegó otro monto" y el jugador dice que pagó todo → EasyFut decide
  begin
    perform public._t_como(v_d);
    perform pago_incompleto(v_q6, 10);
    perform public._t_como(v_p4);
    begin
      perform reclamar_monto(v_q6, 'X', null);
      perform public._t_ok('9.34b Un número de operación inválido no sirve para reclamar', false, 'lo dejó');
    exception when others then
      perform public._t_ok('9.34b Un número de operación inválido no sirve para reclamar', sqlerrm like '%operacion_invalida%', sqlerrm);
    end;
    v_res := reclamar_monto(v_q6, null, 'Pagué los 50 en un solo Yape');
    perform public._t_ok('9.34c "Pagué todo" pasa directo a EasyFut', v_res = 'disputa', v_res);
  exception when others then perform public._t_ok('9.34c "Pagué todo"', false, sqlerrm);
  end;
  perform public._t_sistema();
  perform public._t_ok('9.34d …con el horario separado y un caso abierto',
                       exists (select 1 from reservas r join casos k on k.reserva_id = r.id
                                where r.codigo = v_q6 and r.estado = 'pendiente' and r.expira_en is null
                                  and r.rechazo_mantenido_en is not null and k.estado = 'abierto' and k.motivo = 'pago'));
  begin
    perform public._t_como(v_a);
    v_res := admin_resolver_pago(v_q6, false);
    perform public._t_ok('9.34e EasyFut decide que no llegó todo: se cancela y se devuelve lo que llegó', v_res = 'devolucion', v_res);
  exception when others then perform public._t_ok('9.34e EasyFut decide el monto', false, sqlerrm);
  end;
  perform public._t_sistema();
  perform public._t_ok('9.34f …sin marca de pago falso y con devolución de S/ 10',
                       exists (select 1 from reservas r join devoluciones d on d.reserva_id = r.id
                                where r.codigo = v_q6 and r.estado = 'cancelada' and r.pago_rechazado_en is null
                                  and d.motivo = 'pago' and d.monto = 10));

  -- 9h. Avisó tarde y el horario ya es de otro → pago tardío; si llegó, se devuelve completo
  begin
    perform public._t_como(v_p3);
    select r_codigo into v_q7 from crear_reserva(v_c9, (v_dia1 + time '19:00') at time zone 'America/Lima',
                                                  (v_dia1 + time '20:00') at time zone 'America/Lima', 'Jugador Cinco', null);
    perform elegir_medio_pago(v_q7, 'yape');
  exception when others then perform public._t_ok('9.35 Pago tardío', false, sqlerrm);
  end;
  perform public._t_sistema();
  update reservas set expira_en = now() - interval '1 minute' where codigo = v_q7;
  begin
    perform public._t_como(v_p1);
    select r_codigo into v_q8 from crear_reserva(v_c9, (v_dia1 + time '19:00') at time zone 'America/Lima',
                                                  (v_dia1 + time '20:00') at time zone 'America/Lima', 'Jugador Tres', null);
    perform public._t_como(v_p3);
    v_res := avisar_pago(v_q7, '44445555');
    perform public._t_ok('9.35 Con el horario tomado, queda como pago tardío', v_res = 'tardio'
                         and exists (select 1 from reservas where codigo = v_q7 and estado = 'expirada' and pago_tardio = 'esperando'), v_res);
    perform public._t_como(v_d);
    perform responder_pago_tardio(v_q7, true);
  exception when others then perform public._t_ok('9.35 Pago tardío', false, sqlerrm);
  end;
  perform public._t_sistema();
  perform public._t_ok('9.36 El dueño dice que llegó: devolución completa',
                       exists (select 1 from reservas r join devoluciones d on d.reserva_id = r.id
                                where r.codigo = v_q7 and r.pago_tardio = 'llego' and d.motivo = 'pago' and d.monto = 50));
  perform public._t_ok('9.37 Un pago tardío que llegó no cuenta como vencida del jugador',
                       not (select vencida_sin_pagar(r) from reservas r where r.codigo = v_q7));

  -- 9i. Más reglas de seguridad
  begin
    perform public._t_como(v_d);
    update reservas set operacion_pago = '99999999' where codigo = v_q8;
    perform public._t_ok('9.38 El dueño no puede escribir los datos del pago a mano', false, 'lo dejó');
  exception when others then
    perform public._t_ok('9.38 El dueño no puede escribir los datos del pago a mano', sqlerrm like '%cambio_no_permitido%', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_d);
    insert into reservas (cancha_id, inicio, fin, nombre_cliente, celular_cliente, monto, estado, rechazo_en, pago_tardio)
    values (v_c9, (v_dia1 + time '21:00') at time zone 'America/Lima', (v_dia1 + time '22:00') at time zone 'America/Lima',
            'Presencial', '-', 50, 'confirmada', now(), 'llego')
    returning id into v_uuid;
    perform public._t_ok('9.39 Una reserva anotada por el dueño no trae datos de pago de jugador',
                         exists (select 1 from reservas where id = v_uuid and rechazo_en is null and pago_tardio is null));
  exception when others then perform public._t_ok('9.39 Reserva anotada por el dueño', false, sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_k);
    perform crear_resena(v_q1, 5, 'Excelente');
    perform public._t_ok('9.40 Nadie más que su jugador califica una reserva', false, 'lo dejó');
  exception when others then
    perform public._t_ok('9.40 Nadie más que su jugador califica una reserva', sqlerrm like '%sin_permiso%', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform push_aviso_paso('clave-falsa', v_q1, 'confirmada');
    perform public._t_ok('9.41 Los avisos de cada paso piden la clave del servidor', false, 'lo dejó');
  exception when others then
    perform public._t_ok('9.41 Los avisos de cada paso piden la clave del servidor', sqlerrm like '%clave_invalida%', sqlerrm);
  end;

  begin
    perform public._t_como(v_a);
    select count(*) into v_n from admin_metricas_pago() m where m.dueno_id = v_d and m.rechazos >= 3;
    perform public._t_ok('9.42 EasyFut ve cómo responde cada dueño', v_n = 1, v_n || ' filas');
  exception when others then perform public._t_ok('9.42 Métricas de pago', false, sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_d);
    perform admin_metricas_pago();
    perform public._t_ok('9.43 Solo EasyFut ve las métricas', false, 'lo dejó');
  exception when others then
    perform public._t_ok('9.43 Solo EasyFut ve las métricas', sqlerrm like '%sin_permiso%', sqlerrm);
  end;
  perform public._t_sistema();

  ---------------------------------------------------------------------------
  -- 10. Seguridad 039: números de pago privados, sin borrados, fotos y QR de EasyFut
  ---------------------------------------------------------------------------
  -- Un visitante sin cuenta
  begin
    perform set_config('request.jwt.claims', '{"role": "anon"}', true);
    execute 'set local role anon';
    select count(*) into v_n from canchas c where c.id = v_c and c.medios_pago is not null;
    perform public._t_ok('10.1 Un visitante no lee los números de pago', false, 'los leyó');
  exception when others then
    perform public._t_ok('10.1 Un visitante no lee los números de pago', sqlstate = '42501', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform set_config('request.jwt.claims', '{"role": "anon"}', true);
    execute 'set local role anon';
    select array_to_string(c.medios_activos, ',') into v_txt from canchas c where c.id = v_c;
    perform public._t_ok('10.2 Un visitante ve qué formas de pago hay (sin números)', v_txt = 'efectivo,yape', v_txt);
  exception when others then perform public._t_ok('10.2 Formas de pago públicas', false, sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_j);
    select count(*) into v_n from canchas c where c.id = v_c and c.medios_pago is not null;
    perform public._t_ok('10.3 Un jugador no lee los números de la tabla', false, 'los leyó');
  exception when others then
    perform public._t_ok('10.3 Un jugador no lee los números de la tabla', sqlstate = '42501', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_j);
    v_json := medios_pago_de(v_c);
    perform public._t_ok('10.4 medios_pago_de no le da los números a otro', v_json is null, coalesce(v_json::text, 'null'));
  exception when others then perform public._t_ok('10.4 medios_pago_de a otro', false, sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_d);
    v_json := medios_pago_de(v_c);
    perform public._t_ok('10.5 El dueño ve sus números en el panel', v_json ->> 'yape' = '911111111', coalesce(v_json::text, 'null'));
    select c.nombre into v_txt from canchas c where c.id = v_c;
    perform public._t_ok('10.5b El dueño sigue leyendo los demás datos de su cancha', v_txt = 'Cancha de Prueba', v_txt);
  exception when others then perform public._t_ok('10.5 Números para el dueño', false, sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_a);
    v_json := medios_pago_de(v_c);
    perform public._t_ok('10.6 EasyFut también los ve', v_json ->> 'yape' = '911111111', coalesce(v_json::text, 'null'));
  exception when others then perform public._t_ok('10.6 Números para EasyFut', false, sqlerrm);
  end;
  perform public._t_sistema();

  -- Sin borrados en cascada
  begin
    perform public._t_como(v_j);
    delete from usuarios where id = v_j;
    get diagnostics v_n = row_count;
    perform public._t_ok('10.7 Nadie borra su cuenta desde la app', v_n = 0, v_n || ' borradas');
  exception when others then perform public._t_ok('10.7 Nadie borra su cuenta desde la app', sqlstate = '42501', sqlerrm);
  end;
  perform public._t_sistema();
  perform public._t_ok('10.7b La cuenta sigue ahí', exists (select 1 from usuarios where id = v_j));

  begin
    perform public._t_como(v_d);
    delete from canchas where id = v_c3;
    get diagnostics v_n = row_count;
    perform public._t_ok('10.8 El dueño no borra su cancha (ni sin reservas)', v_n = 0, v_n || ' borradas');
  exception when others then perform public._t_ok('10.8 El dueño no borra su cancha (ni sin reservas)', sqlstate = '42501', sqlerrm);
  end;
  perform public._t_sistema();

  -- Fotos y QR solo de EasyFut
  begin
    perform public._t_como(v_d);
    update canchas set fotos = array['https://sitio-malo.com/foto.jpg'] where id = v_c;
    perform public._t_ok('10.9 No se acepta una foto de otro sitio', false, 'la aceptó');
  exception when others then
    perform public._t_ok('10.9 No se acepta una foto de otro sitio', sqlerrm like '%fotos_invalidas%', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_d);
    update canchas set fotos = array['https://prueba.supabase.co/storage/v1/object/public/canchas/'
                                     || v_d || '/' || gen_random_uuid() || '.jpg']
     where id = v_c;
    get diagnostics v_n = row_count;
    perform public._t_ok('10.10 Se acepta una foto subida a EasyFut', v_n = 1, v_n || ' filas');
  exception when others then perform public._t_ok('10.10 Se acepta una foto subida a EasyFut', false, sqlerrm);
  end;
  perform public._t_sistema();

  begin
    update canchas set medios_pago = medios_pago || '{"qr": "https://sitio-malo.com/qr.png"}'::jsonb where id = v_c;
    perform public._t_ok('10.11 No se acepta un QR de otro sitio', false, 'lo aceptó');
  exception when others then
    perform public._t_ok('10.11 No se acepta un QR de otro sitio', sqlerrm like '%pagos_invalidos%', sqlerrm);
  end;

  begin
    update canchas set medios_pago = medios_pago || '{"otro": "x"}'::jsonb where id = v_c;
    perform public._t_ok('10.12 No se aceptan campos raros en los medios de pago', false, 'lo aceptó');
  exception when others then
    perform public._t_ok('10.12 No se aceptan campos raros en los medios de pago', sqlerrm like '%pagos_invalidos%', sqlerrm);
  end;

  begin
    update canchas set medios_pago = medios_pago || '{"plin": "922222222"}'::jsonb where id = v_c;
    select array_to_string(medios_activos, ',') into v_txt from canchas where id = v_c;
    perform public._t_ok('10.13 Al agregar Plin, las formas de pago públicas se actualizan solas',
                         v_txt = 'efectivo,plin,yape', v_txt);
  exception when others then perform public._t_ok('10.13 Formas de pago se actualizan', false, sqlerrm);
  end;

  begin
    perform public._t_como(v_d);
    insert into canchas (dueno_id, nombre, slug, deporte, direccion, distrito, duracion_turno_min, activa,
                         medios_pago, politica_cancelacion)
    values (v_d, 'Cancha 039', 'prueba039-' || substr(md5(random()::text), 1, 8), 'futbol', 'Av. Prueba 039',
            'Lima', 60, false, '{"efectivo": "si"}'::jsonb, 'moderada')
    returning id into v_uuid;
    perform public._t_ok('10.14 El dueño sigue creando canchas (y recibe su id)', v_uuid is not null);
  exception when others then perform public._t_ok('10.14 El dueño sigue creando canchas', false, sqlerrm);
  end;
  perform public._t_sistema();

  ---------------------------------------------------------------------------
  -- 11. Celular con código SMS (040): interruptor, verificación y un número por cuenta
  ---------------------------------------------------------------------------
  insert into movimientos_saldo (dueno_id, tipo, monto, detalle) values (v_d, 'ajuste', 5, 'Prueba 040: créditos');
  for u in select * from (values
      (v_p5, 'Jugador Siete', '966666665', 'cliente'),
      (v_p6, 'Jugador Ocho',  '966666666', 'cliente'),
      (v_d3, 'Dueño Tres',    '955555556', 'dueno')
    ) as t(id, nombre, celular, rol)
  loop
    insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                            raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                            confirmation_token, recovery_token, email_change_token_new, email_change)
    values ('00000000-0000-0000-0000-000000000000', u.id, 'authenticated', 'authenticated',
            'prueba-' || u.id || '@easyfut.test', '', now(),
            '{"provider": "email", "providers": ["email"]}'::jsonb,
            jsonb_build_object('nombre', u.nombre, 'celular', u.celular, 'rol', u.rol),
            now(), now(), '', '', '', '');
    update usuarios set nombre = u.nombre, celular = u.celular, rol = u.rol, celular_verificado = null
     where id = u.id;
  end loop;

  begin
    perform set_config('request.jwt.claims', '{"role": "anon"}', true);
    execute 'set local role anon';
    v_bool := sms_activo();
    perform public._t_ok('11.1 Cualquiera puede saber si la verificación por SMS está encendida', v_bool is not null);
  exception when others then
    perform public._t_ok('11.1 Cualquiera puede saber si la verificación por SMS está encendida', false, sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_d);
    perform admin_activar_sms(true);
    perform public._t_ok('11.2 Solo el admin enciende la verificación por SMS', false, 'lo dejó');
  exception when others then
    perform public._t_ok('11.2 Solo el admin enciende la verificación por SMS', sqlerrm like '%sin_permiso%', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_a);
    perform admin_activar_sms(true);
  exception when others then perform public._t_ok('11.3 El admin la enciende', false, sqlerrm);
  end;
  perform public._t_sistema();
  perform public._t_ok('11.3 El admin la enciende', sms_activo());

  begin
    perform public._t_como(v_p5);
    perform crear_reserva(v_c9, (v_dia2 + time '06:00') at time zone 'America/Lima',
                          (v_dia2 + time '07:00') at time zone 'America/Lima', 'Jugador Siete', null);
    perform public._t_ok('11.4 Con SMS, un jugador sin celular verificado no puede reservar', false, 'lo dejó');
  exception when others then
    perform public._t_ok('11.4 Con SMS, un jugador sin celular verificado no puede reservar',
                         sqlerrm like '%celular_sin_verificar%', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_p5);
    update usuarios set celular_verificado = '966666665' where id = v_p5;
    get diagnostics v_n = row_count;
    perform public._t_ok('11.5 El jugador no puede marcar su celular como verificado', v_n = 0, v_n || ' cambiadas');
  exception when others then
    perform public._t_ok('11.5 El jugador no puede marcar su celular como verificado', sqlstate = '42501', sqlerrm);
  end;
  perform public._t_sistema();

  -- Así queda cuando Supabase confirma el código SMS
  update auth.users set phone = '51966666665', phone_confirmed_at = now() where id = v_p5;
  perform public._t_ok('11.6 Al confirmar el código SMS, el número pasa a su cuenta',
                       exists (select 1 from usuarios where id = v_p5 and celular_verificado = '966666665'
                                 and celular = '966666665'));

  begin
    perform public._t_como(v_p5);
    select r_codigo into v_q9 from crear_reserva(v_c9, (v_dia2 + time '06:00') at time zone 'America/Lima',
                                                  (v_dia2 + time '07:00') at time zone 'America/Lima', 'Jugador Siete',
                                                  '999999999');
  exception when others then perform public._t_ok('11.7 Ya verificado, el jugador reserva', false, sqlerrm);
  end;
  perform public._t_sistema();
  perform public._t_ok('11.7 Ya verificado, reserva con su número verificado (no con uno escrito a mano)',
                       exists (select 1 from reservas where codigo = v_q9 and celular_cliente = '966666665'));

  begin
    perform public._t_como(v_a);
    perform admin_verificar_telefono(v_p6, '966666665');
    perform public._t_ok('11.8 Un número verificado no se puede aprobar en otra cuenta', false, 'lo dejó');
  exception when others then
    perform public._t_ok('11.8 Un número verificado no se puede aprobar en otra cuenta', sqlerrm like '%celular_en_uso%', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    update usuarios set celular_verificado = '966666665' where id = v_p6;
    perform public._t_ok('11.9 La base no deja dos cuentas con el mismo celular verificado', false, 'lo dejó');
  exception when others then
    perform public._t_ok('11.9 La base no deja dos cuentas con el mismo celular verificado', sqlstate = '23505', sqlerrm);
  end;

  begin
    update auth.users set phone = '51911111111', phone_confirmed_at = now() where id = v_p6;
    perform public._t_ok('11.10 El código SMS no sirve para un número verificado en otra cuenta', false, 'lo dejó');
  exception when others then
    perform public._t_ok('11.10 El código SMS no sirve para un número verificado en otra cuenta',
                         sqlerrm like '%celular_en_uso%', sqlerrm);
  end;

  begin
    update auth.users set phone = '14155550199', phone_confirmed_at = now() where id = v_p6;
    perform public._t_ok('11.11 Solo se aceptan celulares de Perú', false, 'lo dejó');
  exception when others then
    perform public._t_ok('11.11 Solo se aceptan celulares de Perú', sqlerrm like '%celular_invalido%', sqlerrm);
  end;

  begin
    update auth.users set phone = phone, phone_confirmed_at = phone_confirmed_at, updated_at = now() where id = v_p5;
    perform public._t_ok('11.12 Volver a ingresar (Auth reescribe la fila) no traba a nadie', true);
  exception when others then
    perform public._t_ok('11.12 Volver a ingresar (Auth reescribe la fila) no traba a nadie', false, sqlerrm);
  end;

  begin
    perform public._t_como(v_d3);
    insert into canchas (dueno_id, nombre, slug, deporte, direccion, distrito, duracion_turno_min, activa,
                         medios_pago, politica_cancelacion)
    values (v_d3, 'Cancha 040', 'prueba040-' || substr(md5(random()::text), 1, 8), 'futbol', 'Av. Prueba 040',
            'Lima', 60, false, '{"efectivo": "si"}'::jsonb, 'moderada');
    perform public._t_ok('11.13 Un dueño sin celular verificado no puede publicar', false, 'lo dejó');
  exception when others then
    perform public._t_ok('11.13 Un dueño sin celular verificado no puede publicar', sqlstate = '42501', sqlerrm);
  end;
  perform public._t_sistema();

  update auth.users set phone = '51955555556', phone_confirmed_at = now() where id = v_d3;
  v_uuid := null;
  begin
    perform public._t_como(v_d3);
    insert into canchas (dueno_id, nombre, slug, deporte, direccion, distrito, duracion_turno_min, activa,
                         medios_pago, politica_cancelacion)
    values (v_d3, 'Cancha 040', 'prueba040-' || substr(md5(random()::text), 1, 8), 'futbol', 'Av. Prueba 040',
            'Lima', 60, false, '{"efectivo": "si"}'::jsonb, 'moderada')
    returning id into v_uuid;
  exception when others then perform public._t_ok('11.14 Con el código SMS el dueño ya puede publicar', false, sqlerrm);
  end;
  perform public._t_sistema();
  perform public._t_ok('11.14 Con el código SMS el dueño ya puede publicar (sin esperar a EasyFut)', v_uuid is not null);

  begin
    perform public._t_como(v_a);
    perform admin_activar_sms(false);
    perform public._t_como(v_p6);
    select r_codigo into v_q10 from crear_reserva(v_c9, (v_dia2 + time '08:00') at time zone 'America/Lima',
                                                   (v_dia2 + time '09:00') at time zone 'America/Lima', 'Jugador Ocho', null);
  exception when others then perform public._t_ok('11.15 Con el SMS apagado se reserva como antes', false, sqlerrm);
  end;
  perform public._t_sistema();
  perform public._t_ok('11.15 Con el SMS apagado se reserva como antes (sin código)', v_q10 is not null and not sms_activo());

  ---------------------------------------------------------------------------
  -- 12. Vista de cuentas (041): correo + tipo, solo para el dashboard
  ---------------------------------------------------------------------------
  perform public._t_ok('12.1 La vista muestra el tipo de cada cuenta y los créditos del dueño',
                       (select c.tipo from vistas.cuentas c where c.id = v_a) = 'Admin · Jugador'
                       and (select c.tipo from vistas.cuentas c where c.id = v_d) = 'Dueño'
                       and (select c.tipo from vistas.cuentas c where c.id = v_j) = 'Jugador'
                       and (select c.creditos from vistas.cuentas c where c.id = v_d) = saldo_de(v_d)
                       and (select c.correo from vistas.cuentas c where c.id = v_j) = 'prueba-' || v_j || '@easyfut.test');

  begin
    perform set_config('request.jwt.claims', '{"role": "anon"}', true);
    execute 'set local role anon';
    select count(*) into v_n from vistas.cuentas;
    perform public._t_ok('12.2 Un visitante no puede leer la vista de cuentas', false, 'la leyó');
  exception when others then
    perform public._t_ok('12.2 Un visitante no puede leer la vista de cuentas', sqlstate = '42501', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_a);
    select count(*) into v_n from vistas.cuentas;
    perform public._t_ok('12.3 Desde la app nadie la lee (ni un admin): tiene correos de todos', false, 'la leyó');
  exception when others then
    perform public._t_ok('12.3 Desde la app nadie la lee (ni un admin): tiene correos de todos', sqlstate = '42501', sqlerrm);
  end;
  perform public._t_sistema();

  -- Sección "Cuentas" de /admin: buscar cuentas (solo admin con la sesión verificada)
  select count(*) into v_n from auth.users;
  v_num := saldo_de(v_d);  -- saldo_de no se puede llamar desde la app
  begin
    perform public._t_como(v_a);
    select exists (select 1 from admin_cuentas('prueba-' || v_j, 'todas') c
                    where c.id = v_j and c.tipo = 'Jugador' and c.coincidencias = 1) into v_bool;
    perform public._t_ok('12.4 El admin busca una cuenta por su correo y ve su tipo', v_bool);

    select bool_and(c.rol = 'dueno') and bool_or(c.id = v_d) and bool_or(c.id = v_d2)
      into v_bool from admin_cuentas(null, 'dueno') c;
    perform public._t_ok('12.5 El filtro "Dueños" trae solo dueños', v_bool);

    select exists (select 1 from admin_cuentas('911 111 111', 'todas') c
                    where c.id = v_d and c.creditos = v_num and c.canchas >= 1)
      and exists (select 1 from admin_cuentas(upper(left(replace(v_d::text, '-', ''), 6)), null) c where c.id = v_d)
      into v_bool;
    perform public._t_ok('12.6 Se encuentra por celular (con espacios) o por referencia, con créditos y canchas', v_bool);

    select r.total = v_n and r.admins >= 1 and r.duenos >= 2 and r.jugadores >= 3
      into v_bool from admin_resumen_cuentas() r;
    perform public._t_ok('12.7 El resumen cuenta todas las cuentas y cada tipo', v_bool);
  exception when others then
    perform public._t_ok('12.4 El admin busca cuentas', false, sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_j);
    perform admin_cuentas(null, 'todas');
    perform public._t_ok('12.8 Un jugador no puede buscar cuentas', false, 'lo dejó');
  exception when others then
    perform public._t_ok('12.8 Un jugador no puede buscar cuentas', sqlerrm like '%sin_permiso%', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_a, false);
    perform admin_resumen_cuentas();
    perform public._t_ok('12.9 Un admin sin verificar la sesión no ve las cuentas', false, 'lo dejó');
  exception when others then
    perform public._t_ok('12.9 Un admin sin verificar la sesión no ve las cuentas', sqlerrm like '%sin_permiso%', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform set_config('request.jwt.claims', '{"role": "anon"}', true);
    execute 'set local role anon';
    perform admin_cuentas('prueba', 'todas');
    perform public._t_ok('12.10 Un visitante no puede buscar cuentas', false, 'lo dejó');
  exception when others then
    perform public._t_ok('12.10 Un visitante no puede buscar cuentas', sqlstate = '42501', sqlerrm);
  end;
  perform public._t_sistema();

  ---------------------------------------------------------------------------
  -- 13. Actividad para el admin (042): todo lo que pasa, con quién lo hizo
  ---------------------------------------------------------------------------
  begin
    perform public._t_como(v_a);
    select exists (select 1 from admin_actividad(null, v_j) a where a.evento = 'cuenta_creada' and a.usuario_id = v_j)
       and exists (select 1 from admin_actividad(null, v_j) a
                    where a.evento = 'reserva_creada' and a.referencia = v_cod1 and a.otro_id = v_d and a.actor = 'jugador')
      into v_bool;
    perform public._t_ok('13.1 El historial de una cuenta trae su cuenta creada y sus reservas', v_bool);

    select exists (select 1 from admin_actividad('reservas', null, v_cod1) a
                    where a.evento = 'reserva_confirmada' and a.actor = 'dueno' and a.usuario_tipo = 'Jugador')
      into v_bool;
    perform public._t_ok('13.2 Buscar por código muestra quién confirmó la reserva', v_bool);

    select exists (select 1 from admin_actividad('pagos', null, v_cod1) a where a.evento = 'pago_aviso' and a.actor = 'jugador')
      into v_bool;
    perform public._t_ok('13.3 Los pagos traen el «Ya pagué» del jugador', v_bool);

    select bool_and(a.categoria = 'recargas') and count(*) > 0 into v_bool from admin_actividad('recargas') a;
    perform public._t_ok('13.4 El filtro de recargas trae solo recargas y créditos', v_bool);

    select r.cuentas_hoy >= 5 and r.reservas_hoy >= 1 and r.cuentas_semana >= r.cuentas_hoy
      into v_bool from admin_resumen_actividad() r;
    perform public._t_ok('13.5 El resumen del día cuenta las cuentas y reservas nuevas', v_bool);
  exception when others then
    perform public._t_ok('13.1 La actividad del admin', false, sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_j);
    perform admin_actividad();
    perform public._t_ok('13.6 Un jugador no puede ver la actividad', false, 'lo dejó');
  exception when others then
    perform public._t_ok('13.6 Un jugador no puede ver la actividad', sqlerrm like '%sin_permiso%', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform set_config('request.jwt.claims', '{"role": "anon"}', true);
    execute 'set local role anon';
    perform admin_resumen_actividad();
    perform public._t_ok('13.7 Un visitante no puede ver el resumen del admin', false, 'lo dejó');
  exception when others then
    perform public._t_ok('13.7 Un visitante no puede ver el resumen del admin', sqlstate = '42501', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_a);
    perform admin_actividad('inventada');
    perform public._t_ok('13.8 Una categoría que no existe da error', false, 'lo dejó');
  exception when others then
    perform public._t_ok('13.8 Una categoría que no existe da error', sqlerrm like '%categoria_invalida%', sqlerrm);
  end;
  perform public._t_sistema();

  ---------------------------------------------------------------------------
  -- 14. «Falta un jugador» (043): el dueño busca jugadores, chat entre jugadores
  ---------------------------------------------------------------------------
  insert into movimientos_saldo (dueno_id, tipo, monto, detalle) values (v_d, 'ajuste', 5, 'Prueba 043: créditos');
  for u in select * from (values
      (v_x1, 'Mateo Prueba Uno',  '977700001'),
      (v_x2, 'Lucía Prueba Dos',  '977700002'),
      (v_x3, 'Diego Prueba Tres', '977700003'),
      (v_x4, 'Rosa Prueba Cuatro', '977700004')
    ) as t(id, nombre, celular)
  loop
    insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                            raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                            confirmation_token, recovery_token, email_change_token_new, email_change)
    values ('00000000-0000-0000-0000-000000000000', u.id, 'authenticated', 'authenticated',
            'prueba-' || u.id || '@easyfut.test', '', now(),
            '{"provider": "email", "providers": ["email"]}'::jsonb,
            jsonb_build_object('nombre', u.nombre, 'celular', u.celular, 'rol', 'cliente'),
            now(), now(), '', '', '', '');
    update usuarios set nombre = u.nombre, celular = u.celular, rol = 'cliente', celular_verificado = null
     where id = u.id;
  end loop;

  -- La reserva del jugador 1 (confirmada, en 4 días) y otra que sigue pendiente
  perform set_config('request.jwt.claim.sub', v_x1::text, true);
  insert into reservas (cancha_id, cliente_id, inicio, fin, nombre_cliente, celular_cliente, monto, estado, medio_pago)
  values (v_c3, v_x1, (v_dia2 + 2 + time '21:00') at time zone 'America/Lima', (v_dia2 + 2 + time '22:00') at time zone 'America/Lima',
          'Mateo Prueba Uno', '977700001', 50, 'pendiente', 'efectivo')
  returning id, codigo into v_r43, v_c43;
  insert into reservas (cancha_id, cliente_id, inicio, fin, nombre_cliente, celular_cliente, monto, estado, medio_pago)
  values (v_c3, v_x1, (v_dia2 + 2 + time '19:00') at time zone 'America/Lima', (v_dia2 + 2 + time '20:00') at time zone 'America/Lima',
          'Mateo Prueba Uno', '977700001', 50, 'pendiente', 'efectivo')
  returning id into v_r43b;
  perform set_config('request.jwt.claim.sub', v_d::text, true);
  update reservas set estado = 'confirmada' where id = v_r43;
  perform set_config('request.jwt.claim.sub', '', true);
  perform public._t_ok('14.0 La reserva de prueba del jugador 1 está confirmada',
                       exists (select 1 from reservas where id = v_r43 and estado = 'confirmada' and cliente_id = v_x1));

  -- Solo el dueño de la cancha pone la alerta
  begin
    perform public._t_como(v_d2);
    perform poner_alerta_jugador(v_r43, 2, null);
    perform public._t_ok('14.1 Otro dueño no puede poner la alerta', false, 'lo dejó');
  exception when others then
    perform public._t_ok('14.1 Otro dueño no puede poner la alerta', sqlerrm like '%sin_permiso%', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_x1);
    perform poner_alerta_jugador(v_r43, 2, null);
    perform public._t_ok('14.2 El jugador no puede ponerla (solo el rentador)', false, 'lo dejó');
  exception when others then
    perform public._t_ok('14.2 El jugador no puede ponerla (solo el rentador)', sqlerrm like '%sin_permiso%', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_d);
    v_al := poner_alerta_jugador(v_r43, 2, 'Falta' || chr(8203) || ' arquero' || chr(7));
    perform public._t_ok('14.3 El dueño pone «Faltan 2 jugadores»', v_al is not null);
  exception when others then perform public._t_ok('14.3 El dueño pone «Faltan 2 jugadores»', false, sqlerrm);
  end;
  perform public._t_sistema();
  select nota into v_txt from alertas_jugador where id = v_al;
  perform public._t_ok('14.4 La nota se guarda limpia (sin caracteres invisibles ni de control)', v_txt = 'Falta arquero', v_txt);

  begin
    perform public._t_como(v_d);
    perform poner_alerta_jugador(v_r43b, 1, null);
    perform public._t_ok('14.5 No se puede en una reserva sin confirmar', false, 'lo dejó');
  exception when others then
    perform public._t_ok('14.5 No se puede en una reserva sin confirmar', sqlerrm like '%reserva_no_confirmada%', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_d);
    perform poner_alerta_jugador(v_r43, 11, null);
    perform public._t_ok('14.6 Como mucho 10 jugadores', false, 'lo dejó');
  exception when others then
    perform public._t_ok('14.6 Como mucho 10 jugadores', sqlerrm like '%cupos_invalidos%', sqlerrm);
  end;
  perform public._t_sistema();

  -- La lista: cualquiera la ve, solo con datos de la cancha
  begin
    perform set_config('request.jwt.claims', '{"role": "anon"}', true);
    execute 'set local role anon';
    select exists (select 1 from partidos_buscan_jugador(-12.1, -77.03, 'Lima') p
                    where p.alerta_id = v_al and p.faltan = 2 and p.cancha = 'Cancha de Prueba Dos'
                      and not p.mio and not p.apuntado)
      into v_bool;
    perform public._t_ok('14.7 Un visitante ve el partido en la lista (faltan 2)', v_bool);
  exception when others then perform public._t_ok('14.7 Un visitante ve el partido en la lista', false, sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform set_config('request.jwt.claims', '{"role": "anon"}', true);
    execute 'set local role anon';
    perform apuntarme_partido(v_al);
    perform public._t_ok('14.8 Sin cuenta no se puede apuntar', false, 'lo dejó');
  exception when others then
    perform public._t_ok('14.8 Sin cuenta no se puede apuntar', sqlstate = '42501', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_x1);
    perform apuntarme_partido(v_al);
    perform public._t_ok('14.9 El jugador 1 no se apunta a su propio partido', false, 'lo dejó');
  exception when others then
    perform public._t_ok('14.9 El jugador 1 no se apunta a su propio partido', sqlerrm like '%es_tu_partido%', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_d2);
    perform apuntarme_partido(v_al);
    perform public._t_ok('14.10 Una cuenta de dueño no se apunta (solo jugadores)', false, 'lo dejó');
  exception when others then
    perform public._t_ok('14.10 Una cuenta de dueño no se apunta (solo jugadores)', sqlerrm like '%solo_jugadores%', sqlerrm);
  end;
  perform public._t_sistema();

  -- El jugador 2 se apunta: se abre su chat con el jugador 1
  begin
    perform public._t_como(v_x2);
    v_ch2 := apuntarme_partido(v_al);
    perform public._t_ok('14.11 Un jugador se apunta y se abre su chat', v_ch2 is not null);
  exception when others then perform public._t_ok('14.11 Un jugador se apunta y se abre su chat', false, sqlerrm);
  end;
  perform public._t_sistema();
  perform public._t_ok('14.12 El chat es entre el jugador 1 y el 2, con un aviso de EasyFut',
                       exists (select 1 from chats_partido where id = v_ch2 and jugador1_id = v_x1 and jugador2_id = v_x2)
                       and exists (select 1 from mensajes_partido where chat_id = v_ch2 and lado = 'sistema'
                                     and texto like 'Lucía se apuntó%' and texto not like '%Prueba%'));

  begin
    perform public._t_como(v_x2);
    perform apuntarme_partido(v_al);
    perform public._t_ok('14.13 No se apunta dos veces', false, 'lo dejó');
  exception when others then
    perform public._t_ok('14.13 No se apunta dos veces', sqlerrm like '%ya_apuntado%', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_x2);
    perform enviar_mensaje_partido(v_ch2, 'Hola' || chr(8203) || ', llego 9:50' || chr(1));
  exception when others then perform public._t_ok('14.14 El jugador 2 escribe', false, sqlerrm);
  end;
  perform public._t_sistema();
  perform public._t_ok('14.14 El mensaje se guarda limpio y sin el id de quien escribe (solo "j2")',
                       exists (select 1 from mensajes_partido where chat_id = v_ch2 and lado = 'j2' and texto = 'Hola, llego 9:50'));

  begin
    perform public._t_como(v_x1);
    select count(*) into v_n from mensajes_partido where chat_id = v_ch2;
    select d.soy = 'j1' and d.otro_nombre = 'Lucía' and d.abierto into v_bool from datos_chat_partido(v_ch2) d;
    perform public._t_ok('14.15 El jugador 1 lee el chat y ve solo el primer nombre del otro', v_n = 2 and v_bool,
                         v_n || ' mensajes');
    select m.no_leidos = 2 and m.soy = 'j1' into v_bool from mis_chats_partido() m where m.chat_id = v_ch2;
    perform public._t_ok('14.16 En sus chats de partidos sale con 2 sin leer', v_bool);
  exception when others then perform public._t_ok('14.15 El jugador 1 lee el chat', false, sqlerrm);
  end;
  perform public._t_sistema();

  -- Nadie más lee el chat: ni otro jugador ni el dueño
  begin
    perform public._t_como(v_x3);
    select count(*) into v_n from mensajes_partido where chat_id = v_ch2;
    perform public._t_ok('14.17 Otro jugador no lee los mensajes ni los datos del chat',
                         v_n = 0 and not exists (select 1 from datos_chat_partido(v_ch2)), v_n || ' mensajes');
  exception when others then perform public._t_ok('14.17 Otro jugador no lee los mensajes', false, sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_d);
    select count(*) into v_n from mensajes_partido where chat_id = v_ch2;
    perform public._t_ok('14.18 El dueño de la cancha NO lee el chat',
                         v_n = 0 and not exists (select 1 from datos_chat_partido(v_ch2)), v_n || ' mensajes');
  exception when others then perform public._t_ok('14.18 El dueño de la cancha NO lee el chat', false, sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_x3);
    perform enviar_mensaje_partido(v_ch2, 'hola');
    perform public._t_ok('14.19 Otro jugador no puede escribir en el chat', false, 'lo dejó');
  exception when others then
    perform public._t_ok('14.19 Otro jugador no puede escribir en el chat', sqlerrm like '%sin_permiso%', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_x2);
    insert into mensajes_partido (chat_id, lado, texto) values (v_ch2, 'j1', 'me hago pasar por el otro');
    perform public._t_ok('14.20 No se escribe directo en la tabla (ni haciéndose pasar por el otro)', false, 'lo dejó');
  exception when others then
    perform public._t_ok('14.20 No se escribe directo en la tabla (ni haciéndose pasar por el otro)', sqlstate = '42501', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_x2);
    select count(*) into v_n from chats_partido;
    perform public._t_ok('14.21 La tabla de chats no se lee directo', false, 'la leyó');
  exception when others then
    perform public._t_ok('14.21 La tabla de chats no se lee directo', sqlstate = '42501', sqlerrm);
  end;
  perform public._t_sistema();

  -- Se completa: el jugador 3 toma el último cupo y el 4 ya no entra
  begin
    perform public._t_como(v_x3);
    v_ch3 := apuntarme_partido(v_al);
    perform public._t_ok('14.22 El jugador 3 toma el último cupo', v_ch3 is not null);
  exception when others then perform public._t_ok('14.22 El jugador 3 toma el último cupo', false, sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_x4);
    perform apuntarme_partido(v_al);
    perform public._t_ok('14.23 Con los cupos llenos nadie más entra', false, 'lo dejó');
  exception when others then
    perform public._t_ok('14.23 Con los cupos llenos nadie más entra', sqlerrm like '%alerta_completa%', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_x3);
    for v_n in 1..15 loop
      perform enviar_mensaje_partido(v_ch3, 'mensaje ' || v_n);
    end loop;
    perform enviar_mensaje_partido(v_ch3, 'uno más');
    perform public._t_ok('14.24 Como mucho 15 mensajes por minuto', false, 'lo dejó');
  exception when others then
    perform public._t_ok('14.24 Como mucho 15 mensajes por minuto', sqlerrm like '%muy_rapido%', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_x3);
    perform enviar_mensaje_partido(v_ch3, chr(8203) || chr(8206) || '  ');
    perform public._t_ok('14.25 Un mensaje vacío o solo invisible no se envía', false, 'lo dejó');
  exception when others then
    perform public._t_ok('14.25 Un mensaje vacío o solo invisible no se envía', sqlerrm like '%texto_invalido%', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_x3);
    perform enviar_mensaje_partido(v_ch3, repeat('a', 501));
    perform public._t_ok('14.26 Un mensaje de más de 500 caracteres no se envía', false, 'lo dejó');
  exception when others then
    perform public._t_ok('14.26 Un mensaje de más de 500 caracteres no se envía', sqlerrm like '%texto_invalido%', sqlerrm);
  end;
  perform public._t_sistema();

  -- Si va mal: primero se cierra el chat y después se pone el cupo disponible
  begin
    perform public._t_como(v_d);
    perform liberar_cupo_partido(v_ch3);
    perform public._t_ok('14.27 No se libera un cupo con el chat abierto', false, 'lo dejó');
  exception when others then
    perform public._t_ok('14.27 No se libera un cupo con el chat abierto', sqlerrm like '%chat_abierto%', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_d2);
    perform cerrar_chat_partido(v_ch2);
    perform public._t_ok('14.28 Otro dueño no cierra el chat', false, 'lo dejó');
  exception when others then
    perform public._t_ok('14.28 Otro dueño no cierra el chat', sqlerrm like '%sin_permiso%', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_d);
    perform public._t_ok('14.29 El dueño cierra el chat', cerrar_chat_partido(v_ch2));
  exception when others then perform public._t_ok('14.29 El dueño cierra el chat', false, sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_x2);
    perform enviar_mensaje_partido(v_ch2, '¿sigue en pie?');
    perform public._t_ok('14.30 Con el chat cerrado ya no se escribe', false, 'lo dejó');
  exception when others then
    perform public._t_ok('14.30 Con el chat cerrado ya no se escribe', sqlerrm like '%chat_cerrado%', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_d);
    perform public._t_ok('14.31 Después el dueño pone el cupo disponible otra vez', liberar_cupo_partido(v_ch2));
  exception when others then perform public._t_ok('14.31 El dueño pone el cupo disponible', false, sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_x4);
    select p.faltan into v_n from partidos_buscan_jugador() p where p.alerta_id = v_al;
    v_ch4 := apuntarme_partido(v_al);
    perform public._t_ok('14.32 La alerta se abre de nuevo y otro jugador entra', v_n = 1 and v_ch4 is not null, 'faltaban ' || v_n);
  exception when others then perform public._t_ok('14.32 La alerta se abre de nuevo y otro jugador entra', false, sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_d);
    select a.ocupados = 2 and a.cupos = 2 and jsonb_array_length(a.chats) = 3
           and a.chats @> '[{"jugador": "Lucía", "estado": "cerrado", "cupo_libre": true}]'::jsonb
           and a.chats::text not like '%Prueba%' and a.chats::text not like '%9777%'
      into v_bool from alerta_de_reserva(v_r43) a;
    perform public._t_ok('14.33 El dueño ve los cupos y el estado de cada chat (solo primeros nombres)', v_bool);
  exception when others then perform public._t_ok('14.33 El dueño ve los cupos', false, sqlerrm);
  end;
  perform public._t_sistema();

  -- Reportes: llegan al admin, que solo lee chats reportados
  begin
    perform public._t_como(v_x2);
    v_rep := reportar_chat_partido(v_ch2, 'acoso', 'Me insultó' || chr(8238));
    perform public._t_ok('14.34 El jugador reporta el chat', v_rep is not null);
  exception when others then perform public._t_ok('14.34 El jugador reporta el chat', false, sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_x4);
    perform reportar_chat_partido(v_ch2, 'spam', null);
    perform public._t_ok('14.35 Solo los dos jugadores del chat pueden reportarlo', false, 'lo dejó');
  exception when others then
    perform public._t_ok('14.35 Solo los dos jugadores del chat pueden reportarlo', sqlerrm like '%sin_permiso%', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_x2);
    perform reportar_chat_partido(v_ch2, 'acoso', null);
    perform public._t_ok('14.36 No se reporta dos veces lo mismo', false, 'lo dejó');
  exception when others then
    perform public._t_ok('14.36 No se reporta dos veces lo mismo', sqlerrm like '%ya_reportado%', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_a);
    select exists (select 1 from admin_reportes_partido() r
                    where r.id = v_rep and r.detalle = 'Me insultó' and r.j1_nombre = 'Mateo Prueba Uno'
                      and r.chat_cerrado and r.cerrado_por = 'dueno')
      into v_bool;
    select count(*) into v_n from admin_mensajes_partido(v_ch2);
    perform public._t_ok('14.37 El admin ve el reporte (texto limpio) y lee ese chat', v_bool and v_n >= 3, v_n || ' mensajes');
  exception when others then perform public._t_ok('14.37 El admin ve el reporte', false, sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_a);
    perform admin_mensajes_partido(v_ch4);
    perform public._t_ok('14.38 El admin NO lee un chat que nadie reportó', false, 'lo dejó');
  exception when others then
    perform public._t_ok('14.38 El admin NO lee un chat que nadie reportó', sqlerrm like '%sin_reporte%', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_x1);
    perform admin_reportes_partido();
    perform public._t_ok('14.39 Un jugador no ve los reportes', false, 'lo dejó');
  exception when others then
    perform public._t_ok('14.39 Un jugador no ve los reportes', sqlerrm like '%sin_permiso%', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_a);
    perform admin_revisar_reporte_partido(v_rep, 'Revisado en la prueba', false);
  exception when others then perform public._t_ok('14.40 El admin revisa el reporte', false, sqlerrm);
  end;
  perform public._t_sistema();
  perform public._t_ok('14.40 El admin revisa el reporte; no reabre un chat que cerró el dueño',
                       exists (select 1 from reportes_partido where id = v_rep and estado = 'revisado')
                       and exists (select 1 from chats_partido where id = v_ch2 and estado = 'cerrado' and cerrado_por = 'dueno'));

  begin
    perform public._t_como(v_a);
    select exists (select 1 from admin_actividad('reservas', null, v_c43) a where a.evento = 'alerta_jugador' and a.actor = 'dueno')
       and exists (select 1 from admin_actividad(null, v_x2) a where a.evento = 'jugador_apuntado' and a.otro_id = v_x1)
       and exists (select 1 from admin_actividad(null, v_x2) a where a.evento = 'chat_partido_cerrado' and a.actor = 'dueno')
       and exists (select 1 from admin_actividad('reportes', v_x2) a where a.evento = 'chat_partido_reportado')
      into v_bool;
    perform public._t_ok('14.41 La actividad del admin muestra la alerta, quién se apuntó, el cierre y el reporte', v_bool);
  exception when others then perform public._t_ok('14.41 La actividad del admin', false, sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_d);
    perform public._t_ok('14.42 El dueño deja de buscar', dejar_de_buscar_jugador(v_al));
  exception when others then perform public._t_ok('14.42 El dueño deja de buscar', false, sqlerrm);
  end;
  perform public._t_sistema();
  begin
    perform set_config('request.jwt.claims', '{"role": "anon"}', true);
    execute 'set local role anon';
    perform public._t_ok('14.43 Y el partido sale de la lista',
                         not exists (select 1 from partidos_buscan_jugador() p where p.alerta_id = v_al));
  exception when others then perform public._t_ok('14.43 El partido sale de la lista', false, sqlerrm);
  end;
  perform public._t_sistema();

  ---------------------------------------------------------------------------
  -- 15. Sanciones (044): suspender por correo, con plazo, desde un reporte o a mano
  ---------------------------------------------------------------------------
  begin
    perform public._t_como(v_x1);
    perform admin_sancionar('prueba-' || v_x4 || '@easyfut.test', 'acoso', 7);
    perform public._t_ok('15.1 Un jugador no puede sancionar', false, 'lo dejó');
  exception when others then
    perform public._t_ok('15.1 Un jugador no puede sancionar', sqlerrm like '%sin_permiso%', sqlerrm);
  end;
  perform public._t_sistema();

  foreach v_sql in array array[
    'select * from admin_sanciones()',
    'select * from admin_resumen_sanciones()',
    'select admin_levantar_sancion(''x@x.com'')',
    'select * from admin_dias_cuadre()',
    'select * from admin_clientes()'
  ] loop
    begin
      perform public._t_como(v_x1);
      execute v_sql;
      perform public._t_ok('15.2 Un jugador no usa ' || v_sql, false, 'lo dejó');
    exception when others then
      perform public._t_ok('15.2 Un jugador no usa ' || v_sql, sqlerrm like '%sin_permiso%', sqlerrm);
    end;
    perform public._t_sistema();
  end loop;

  begin
    perform public._t_como(v_a);
    perform admin_sancionar('nadie-' || gen_random_uuid() || '@easyfut.test', 'acoso', 7);
    perform public._t_ok('15.3 Un correo que no existe', false, 'lo dejó');
  exception when others then
    perform public._t_ok('15.3 Un correo que no existe', sqlerrm like '%cuenta_no_existe%', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_a);
    perform admin_sancionar('PRUEBA-' || v_a || '@EASYFUT.TEST', 'otro', null, 'yo mismo');
    perform public._t_ok('15.4 No se sanciona a un admin', false, 'lo dejó');
  exception when others then
    perform public._t_ok('15.4 No se sanciona a un admin', sqlerrm like '%no_a_admin%', sqlerrm);
  end;
  perform public._t_sistema();

  -- El jugador 1 reporta al jugador 4 en su chat de partido
  begin
    perform public._t_como(v_x1);
    v_rep := reportar_chat_partido(v_ch4, 'estafa', 'Me pidió plata por fuera');
  exception when others then perform public._t_ok('15.5 El jugador 1 reporta el chat', false, sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_a);
    perform admin_sancionar('prueba-' || v_d || '@easyfut.test', 'estafa', 7, null, 'reporte_partido', v_rep);
    perform public._t_ok('15.5 Desde un reporte solo se sanciona a alguien de ese chat', false, 'lo dejó');
  exception when others then
    perform public._t_ok('15.5 Desde un reporte solo se sanciona a alguien de ese chat', sqlerrm like '%no_es_del_reporte%', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_a);
    v_uuid := admin_sancionar(' Prueba-' || v_x4 || '@easyfut.test ', 'estafa', 7, 'Pidió plata' || chr(8238), 'reporte_partido', v_rep);
  exception when others then perform public._t_ok('15.6 El admin suspende al jugador 4 por 7 días', false, sqlerrm);
  end;
  perform public._t_sistema();
  perform public._t_ok('15.6 El admin suspende al jugador 4 por 7 días (por correo, con historial)',
                       exists (select 1 from sanciones s where s.id = v_uuid and s.usuario_id = v_x4 and s.motivo = 'estafa'
                                  and s.dias = 7 and s.hasta = now() + interval '7 days' and s.origen = 'reporte_partido'
                                  and s.referencia = v_rep and s.creada_por = v_a and s.detalle = 'Pidió plata'
                                  and s.levantada_en is null)
                       and exists (select 1 from usuarios where id = v_x4 and suspendida_en is not null
                                      and suspendida_hasta = now() + interval '7 days'));
  perform public._t_ok('15.7 El reporte queda revisado con la sanción como nota',
                       exists (select 1 from reportes_partido where id = v_rep and estado = 'revisado'
                                  and revisado_por = v_a and nota_admin like 'Se suspendió la cuenta de prueba-%'));
  perform public._t_ok('15.8 Su celular queda bloqueado en EasyFut hasta el mismo día',
                       exists (select 1 from clientes_bloqueados where celular = '977700004' and dueno_id is null
                                  and hasta = now() + interval '7 days' and motivo like 'Cuenta suspendida%'));

  begin
    perform public._t_como(v_x4);
    perform enviar_mensaje_partido(v_ch4, 'hola?');
    perform public._t_ok('15.9 Suspendido no escribe en el chat del partido', false, 'lo dejó');
  exception when others then
    perform public._t_ok('15.9 Suspendido no escribe en el chat del partido', sqlerrm like '%cuenta_suspendida%', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_x4);
    perform crear_reserva(v_c3, (v_dia2 + 3 + time '10:00') at time zone 'America/Lima',
                          (v_dia2 + 3 + time '11:00') at time zone 'America/Lima', 'Rosa Prueba Cuatro', null);
    perform public._t_ok('15.10 Suspendido no reserva', false, 'lo dejó');
  exception when others then
    perform public._t_ok('15.10 Suspendido no reserva', sqlerrm like '%cuenta_suspendida%' or sqlerrm like '%cliente_bloqueado%', sqlerrm);
  end;
  perform public._t_sistema();
  -- Aunque su celular no estuviera bloqueado (otro número) y sin pasar por las revisiones de
  -- crear_reserva, la base rechaza cualquier reserva de su cuenta. Se inserta como lo haría una
  -- función de la base con la sesión del jugador: sin su sesión, la base deja la reserva sin
  -- cliente (preparar_chat_reserva) y no sería una reserva de su cuenta.
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', v_x4, 'role', 'authenticated')::text, true);
    perform set_config('request.jwt.claim.sub', v_x4::text, true);
    insert into reservas (cancha_id, cliente_id, inicio, fin, nombre_cliente, celular_cliente, monto, estado)
    values (v_c3, v_x4, (v_dia2 + 3 + time '12:00') at time zone 'America/Lima', (v_dia2 + 3 + time '13:00') at time zone 'America/Lima',
            'Rosa Prueba Cuatro', '977700099', 50, 'confirmada');
    perform public._t_ok('15.10b La base rechaza cualquier reserva de una cuenta suspendida', false, 'lo dejó');
  exception when others then
    perform public._t_ok('15.10b La base rechaza cualquier reserva de una cuenta suspendida', sqlerrm like '%cuenta_suspendida%', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_x4);
    select count(*), bool_and(m.motivo = 'estafa' and m.hasta = now() + interval '7 days') into v_n, v_bool from mi_sancion() m;
    perform public._t_ok('15.11 La persona ve su sanción: motivo y hasta cuándo', v_n = 1 and v_bool, v_n || ' filas');
    perform public._t_como(v_x1);
    select count(*) into v_n from mi_sancion();
    perform public._t_ok('15.12 Otro jugador no tiene sanción', v_n = 0);
    perform public._t_ok('15.13 El otro jugador del chat sigue escribiendo', enviar_mensaje_partido(v_ch4, '¿Sigues ahí?') is not null);
  exception when others then perform public._t_ok('15.11 mi_sancion', false, sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_a);
    select exists (select 1 from admin_sanciones('prueba-' || v_x4) s
                    where s.id = v_uuid and s.activa and s.correo = 'prueba-' || v_x4 || '@easyfut.test'
                      and s.nombre = 'Rosa Prueba Cuatro' and s.creada_por = 'Admin Prueba' and s.sanciones_cuenta = 1)
       and exists (select 1 from admin_sanciones('rosa prueba') s where s.id = v_uuid)
       and not exists (select 1 from admin_sanciones('prueba-' || v_x4, 'levantadas'))
      into v_bool;
    perform public._t_ok('15.14 El tablero la muestra y se busca por correo o nombre', v_bool);
  exception when others then perform public._t_ok('15.14 El tablero', false, sqlerrm);
  end;
  perform public._t_sistema();

  -- El plazo termina: se levanta sola en cuanto vuelve a escribir
  update usuarios set suspendida_hasta = now() - interval '1 minute' where id = v_x4;
  update sanciones set hasta = now() - interval '1 minute' where id = v_uuid;
  begin
    perform public._t_como(v_x4);
    perform public._t_ok('15.15 Al terminar el plazo vuelve a escribir', enviar_mensaje_partido(v_ch4, 'Ya puedo') is not null);
  exception when others then perform public._t_ok('15.15 Al terminar el plazo vuelve a escribir', false, sqlerrm);
  end;
  perform public._t_sistema();
  perform public._t_ok('15.16 La sanción vencida queda levantada y el celular libre',
                       exists (select 1 from sanciones where id = v_uuid and levantada_en = hasta
                                  and levantada_por is null and nota_levantar = 'Terminó el plazo')
                       and exists (select 1 from usuarios where id = v_x4 and suspendida_en is null and suspendida_hasta is null)
                       and not exists (select 1 from clientes_bloqueados where celular = '977700004' and dueno_id is null));

  -- Un dueño: sus canchas se pausan y no las puede volver a publicar
  insert into canchas (dueno_id, nombre, slug, deporte, direccion, distrito, duracion_turno_min, activa,
                       medios_pago, politica_cancelacion)
  values (v_d2, 'Cancha 044', 'prueba044-' || substr(md5(random()::text), 1, 8), 'futbol', 'Av. Prueba 044',
          'Lima', 60, true, '{"efectivo": "si"}'::jsonb, 'moderada')
  returning id into v_r43b;
  insert into chats (dueno_id, cliente_id, abierto_hasta) values (v_d2, v_x1, now() + interval '1 day')
  returning id into v_al;

  begin
    perform public._t_como(v_a);
    v_uuid := admin_sancionar('prueba-' || v_d2 || '@easyfut.test', 'estafa', null, 'Cobra por fuera');
  exception when others then perform public._t_ok('15.17 El admin suspende a un dueño sin fecha', false, sqlerrm);
  end;
  perform public._t_sistema();
  perform public._t_ok('15.17 Suspender a un dueño pausa sus canchas (y lo recuerda)',
                       exists (select 1 from canchas where id = v_r43b and not activa)
                       and exists (select 1 from sanciones where id = v_uuid and v_r43b = any(canchas_pausadas)
                                      and hasta is null and dias is null and origen = 'manual'));

  begin
    perform public._t_como(v_d2);
    update canchas set activa = true where id = v_r43b;
    perform public._t_ok('15.18 El dueño suspendido no vuelve a publicar su cancha', false, 'lo dejó');
  exception when others then
    perform public._t_ok('15.18 El dueño suspendido no vuelve a publicar su cancha', sqlerrm like '%cuenta_suspendida%', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_d2);
    perform enviar_mensaje(v_al, 'Paga por fuera');
    perform public._t_ok('15.19 El dueño suspendido no escribe en el chat con el jugador', false, 'lo dejó');
  exception when others then
    perform public._t_ok('15.19 El dueño suspendido no escribe en el chat con el jugador', sqlerrm like '%cuenta_suspendida%', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_a);
    select r.activas >= 1 and r.sin_fecha >= 1 and r.ultimos_30 >= 2 into v_bool from admin_resumen_sanciones() r;
    perform public._t_ok('15.20 Los números del tablero', v_bool);
    -- Otra sanción la reemplaza: la anterior se cierra y la cancha sigue recordada
    v_id5 := admin_sancionar('prueba-' || v_d2 || '@easyfut.test', 'spam', 3);
  exception when others then perform public._t_ok('15.20 Tablero y reemplazo', false, sqlerrm);
  end;
  perform public._t_sistema();
  perform public._t_ok('15.21 Una sanción nueva reemplaza a la anterior (una sola activa)',
                       exists (select 1 from sanciones where id = v_uuid and levantada_en is not null
                                  and nota_levantar = 'Reemplazada por una nueva sanción')
                       and exists (select 1 from sanciones where id = v_id5 and levantada_en is null and v_r43b = any(canchas_pausadas))
                       and (select count(*) from sanciones where usuario_id = v_d2 and levantada_en is null) = 1);

  begin
    perform public._t_como(v_a);
    perform public._t_ok('15.22 El admin levanta la sanción por correo',
                         admin_levantar_sancion('prueba-' || v_d2 || '@easyfut.test', 'Aclarado por WhatsApp'));
  exception when others then perform public._t_ok('15.22 El admin levanta la sanción', false, sqlerrm);
  end;
  perform public._t_sistema();
  perform public._t_ok('15.23 Al levantarla, su cancha vuelve a publicarse y queda quién y por qué',
                       exists (select 1 from canchas where id = v_r43b and activa)
                       and exists (select 1 from sanciones where id = v_id5 and levantada_por = v_a
                                      and nota_levantar = 'Aclarado por WhatsApp')
                       and exists (select 1 from usuarios where id = v_d2 and suspendida_en is null));

  begin
    perform public._t_como(v_a);
    perform admin_levantar_sancion('prueba-' || v_d2 || '@easyfut.test');
    perform public._t_ok('15.24 No se levanta dos veces', false, 'lo dejó');
  exception when others then
    perform public._t_ok('15.24 No se levanta dos veces', sqlerrm like '%sancion_no_activa%', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_a);
    perform admin_suspender_cuenta(v_x3, true);
    perform admin_suspender_cuenta(v_x3, false);
  exception when others then perform public._t_ok('15.25 Faltas pasa por las sanciones', false, sqlerrm);
  end;
  perform public._t_sistema();
  perform public._t_ok('15.25 Suspender desde Faltas queda en el historial',
                       exists (select 1 from sanciones where usuario_id = v_x3 and origen = 'faltas' and motivo = 'faltas'
                                  and creada_por = v_a and levantada_por = v_a and nota_levantar = 'Reactivada desde Faltas'));

  -- Jugadores con su correo; buscar un nombre ya no trae a todos
  begin
    perform public._t_como(v_a);
    select exists (select 1 from admin_clientes('prueba-' || v_x1) c
                    where c.celular = '977700001' and c.correo = 'prueba-' || v_x1 || '@easyfut.test' and c.usuario_id = v_x1)
       and exists (select 1 from admin_clientes('Mateo Prueba') c where c.celular = '977700001')
       and not exists (select 1 from admin_clientes('Mateo Prueba') c where c.celular = '922222222')
      into v_bool;
    perform public._t_ok('15.26 Jugadores muestra el correo y se busca por correo o nombre', v_bool);
    select exists (select 1 from admin_dias_cuadre(31) d
                    where d.dia = (now() at time zone 'America/Lima')::date and d.recargas >= 1)
      into v_bool;
    perform public._t_ok('15.27 El cuadre lista los días con recargas', v_bool);
  exception when others then perform public._t_ok('15.26 Jugadores y cuadre', false, sqlerrm);
  end;
  perform public._t_sistema();

  ---------------------------------------------------------------------------
  -- 16. QR de pago (045): en la base, revisado por EasyFut, sin enlaces y según el rol
  ---------------------------------------------------------------------------
  -- Un PNG mínimo de 400 × 400 (firma, cabecera, datos y final) y dos QR de pago EMVCo con
  -- el código de control que calcula la app (src/lib/qrPago.ts): si la base lo calcula
  -- distinto, 16.14 lo dice.
  v_png := encode(decode('89504e470d0a1a0a0000000d49484452' || lpad(to_hex(400), 8, '0') || lpad(to_hex(400), 8, '0')
                         || '08060000000000000000000004494441540102030400000000'
                         || '0000000049454e44ae426082', 'hex'), 'base64');
  v_emv1 := '00020101021126340016pe.com.yape.app01109876543215802PE5910DUENO PRUE6004LIMA6304E033';
  v_emv2 := '00020101021126340016pe.com.yape.app01109555555555802PE5909DUENO DOS6004LIMA6304294F';
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                          raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                          confirmation_token, recovery_token, email_change_token_new, email_change)
  values ('00000000-0000-0000-0000-000000000000', v_p7, 'authenticated', 'authenticated',
          'prueba-' || v_p7 || '@easyfut.test', '', now(),
          '{"provider": "email", "providers": ["email"]}'::jsonb,
          jsonb_build_object('nombre', 'Jugador QR', 'celular', '966666667', 'rol', 'cliente'),
          now(), now(), '', '', '', '');
  update usuarios set nombre = 'Jugador QR', celular = '966666667', rol = 'cliente' where id = v_p7;
  insert into canchas (dueno_id, nombre, slug, deporte, direccion, distrito, duracion_turno_min, activa,
                       medios_pago, politica_cancelacion)
  values (v_d, 'Cancha QR', 'prueba45-' || substr(md5(random()::text), 1, 8), 'futbol', 'Av. Prueba 045',
          'Lima', 60, true, '{"yape": "911111111", "titular": "Dueño Prueba"}'::jsonb, 'moderada')
  returning id into v_c45;
  insert into movimientos_saldo (dueno_id, tipo, monto, detalle) values (v_d, 'ajuste', 5, 'Prueba 045: créditos');
  insert into tarifas_horarias (cancha_id, dia_semana, hora_inicio, hora_fin, precio_hora)
  select v_c45, d, '06:00', '23:00', 50 from generate_series(0, 6) d;

  -- Quién puede subir un QR
  begin
    perform public._t_como(v_d);
    perform subir_qr_pago(v_png, v_emv1);
    perform public._t_ok('16.1 Sin escribir la contraseña no se sube un QR', false, 'lo subió');
  exception when others then
    perform public._t_ok('16.1 Sin escribir la contraseña no se sube un QR', sqlerrm like '%requiere_clave%', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como_con_clave(v_d, 700);
    perform subir_qr_pago(v_png, v_emv1);
    perform public._t_ok('16.2 Con la contraseña de hace más de 10 minutos tampoco', false, 'lo subió');
  exception when others then
    perform public._t_ok('16.2 Con la contraseña de hace más de 10 minutos tampoco', sqlerrm like '%requiere_clave%', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_d, false);
    perform subir_qr_pago(v_png, v_emv1);
    perform public._t_ok('16.3 En un dispositivo sin verificar no se sube', false, 'lo subió');
  exception when others then
    perform public._t_ok('16.3 En un dispositivo sin verificar no se sube', sqlerrm like '%sin_permiso%', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como_con_clave(v_p7);
    perform subir_qr_pago(v_png, v_emv1);
    perform public._t_ok('16.4 Un jugador no sube QR de pago', false, 'lo subió');
  exception when others then
    perform public._t_ok('16.4 Un jugador no sube QR de pago', sqlerrm like '%sin_permiso%', sqlerrm);
  end;
  perform public._t_sistema();

  -- Filtros de la imagen y de lo que dice el QR
  for u in select * from (values
      ('16.5 Una imagen que no es PNG (JPEG) no se acepta',
       encode(decode('ffd8ffe000104a46494600010100000100010000ffdb0043000806060706050806', 'hex'), 'base64'),
       v_emv1, 'qr_invalido'),
      ('16.6 Un PNG con algo pegado al final no se acepta',
       encode(decode('89504e470d0a1a0a0000000d49484452' || lpad(to_hex(400), 8, '0') || lpad(to_hex(400), 8, '0')
                     || '08060000000000000000000004494441540102030400000000'
                     || '0000000049454e44ae426082' || '3c736372697074', 'hex'), 'base64'),
       v_emv1, 'qr_invalido'),
      ('16.7 Un texto que no es una imagen no se acepta', '@@@ no es una imagen @@@', v_emv1, 'qr_invalido'),
      ('16.8 Un QR muy pequeño (100 px) no se acepta',
       encode(decode('89504e470d0a1a0a0000000d49484452' || lpad(to_hex(100), 8, '0') || lpad(to_hex(100), 8, '0')
                     || '08060000000000000000000004494441540102030400000000'
                     || '0000000049454e44ae426082', 'hex'), 'base64'),
       v_emv1, 'qr_medidas'),
      ('16.9 Una imagen que no es casi cuadrada no se acepta',
       encode(decode('89504e470d0a1a0a0000000d49484452' || lpad(to_hex(800), 8, '0') || lpad(to_hex(400), 8, '0')
                     || '08060000000000000000000004494441540102030400000000'
                     || '0000000049454e44ae426082', 'hex'), 'base64'),
       v_emv1, 'qr_medidas'),
      ('16.10 Un QR que abre una página no se acepta', v_png, 'https://pagos-falsos.com/cobro', 'qr_con_enlace'),
      ('16.11 Un QR que manda un SMS no se acepta', v_png, 'SMSTO:987654321:hola', 'qr_con_enlace'),
      ('16.12 Un QR de pago con el código de control mal no se acepta', v_png, left(v_emv1, -4) || 'FFFF',
       'qr_contenido_invalido')
    ) as t(prueba, imagen, contenido, error)
  loop
    begin
      perform public._t_como_con_clave(v_d);
      perform subir_qr_pago(u.imagen, u.contenido);
      perform public._t_ok(u.prueba, false, 'lo aceptó');
    exception when others then
      perform public._t_ok(u.prueba, sqlerrm like '%' || u.error || '%', sqlerrm);
    end;
    perform public._t_sistema();
  end loop;

  -- El dueño sube su QR: queda pendiente y la base lo reconoce como QR de pago
  begin
    perform public._t_como_con_clave(v_d);
    v_qr1 := subir_qr_pago(v_png, v_emv1);
    v_uuid := subir_qr_pago(v_png, ' ' || v_emv1 || ' ');
    perform public._t_ok('16.13 El dueño sube su QR (y subirlo otra vez no lo duplica)',
                         v_qr1 is not null and v_uuid = v_qr1, coalesce(v_uuid::text, 'null'));
  exception when others then perform public._t_ok('16.13 El dueño sube su QR', false, sqlerrm);
  end;
  perform public._t_sistema();
  perform public._t_ok('16.14 Queda en revisión y la base lo reconoce como QR de pago EMVCo (mismo código de control que la app)',
                       exists (select 1 from qr_pagos where id = v_qr1 and dueno_id = v_d and estado = 'pendiente'
                                  and formato = 'emv' and ancho = 400 and alto = 400 and contenido = v_emv1));

  begin
    perform public._t_como_con_clave(v_d2);
    perform subir_qr_pago(v_png, v_emv1);
    perform public._t_ok('16.15 El mismo QR no puede estar en otra cuenta', false, 'lo aceptó');
  exception when others then
    perform public._t_ok('16.15 El mismo QR no puede estar en otra cuenta', sqlerrm like '%qr_de_otra_cuenta%', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como_con_clave(v_d2);
    v_qr2 := subir_qr_pago(v_png, v_emv2);
    perform public._t_ok('16.16 El otro dueño sube el suyo', v_qr2 is not null);
  exception when others then perform public._t_ok('16.16 El otro dueño sube el suyo', false, sqlerrm);
  end;
  perform public._t_sistema();

  -- Nadie lee la tabla directo; un QR subido no se cambia
  begin
    perform public._t_como(v_d);
    select count(*) into v_n from qr_pagos;
    perform public._t_ok('16.17 Nadie lee la tabla de QR directo (ni su dueño)', false, v_n || ' filas');
  exception when others then
    perform public._t_ok('16.17 Nadie lee la tabla de QR directo (ni su dueño)', sqlstate = '42501', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    update qr_pagos set contenido = 'OTRO-CONTENIDO-123' where id = v_qr1;
    perform public._t_ok('16.18 Un QR subido no se cambia (ni desde la base)', false, 'lo cambió');
  exception when others then
    perform public._t_ok('16.18 Un QR subido no se cambia (ni desde la base)', sqlerrm like '%qr_inmutable%', sqlerrm);
  end;

  -- Medios de pago: solo un QR propio
  begin
    perform public._t_como_con_clave(v_d);
    perform guardar_medios_pago(v_c45, medios_pago_de(v_c45) || jsonb_build_object('qr', 'qr:' || v_qr2));
    perform public._t_ok('16.19 El dueño no puede poner el QR de otro dueño', false, 'lo aceptó');
  exception when others then
    perform public._t_ok('16.19 El dueño no puede poner el QR de otro dueño', sqlerrm like '%pagos_invalidos%', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    update canchas
       set medios_pago = medios_pago || '{"qr": "https://prueba.supabase.co/storage/v1/object/public/canchas/x/qr.jpg"}'::jsonb
     where id = v_c45;
    perform public._t_ok('16.20 Un QR como enlace (aunque sea de EasyFut) ya no se acepta', false, 'lo aceptó');
  exception when others then
    perform public._t_ok('16.20 Un QR como enlace (aunque sea de EasyFut) ya no se acepta', sqlerrm like '%pagos_invalidos%', sqlerrm);
  end;

  begin
    perform public._t_como_con_clave(v_d);
    perform guardar_medios_pago(v_c45, medios_pago_de(v_c45) || jsonb_build_object('qr', 'qr:' || v_qr1));
    perform public._t_ok('16.21 Con su propio QR (aún en revisión) sí se guarda', true);
  exception when others then perform public._t_ok('16.21 Con su propio QR sí se guarda', false, sqlerrm);
  end;
  perform public._t_sistema();

  -- Mientras está en revisión, el jugador no lo ve
  begin
    perform public._t_como(v_p7);
    select r_codigo into v_cod45 from crear_reserva(v_c45, (v_dia2 + time '20:00') at time zone 'America/Lima',
                                                     (v_dia2 + time '21:00') at time zone 'America/Lima', 'Jugador QR', null);
    select (o.medios_pago ->> 'qr') is null and (o.medios_pago ->> 'yape') = '911111111' into v_bool
      from obtener_reserva(v_cod45) o;
    perform public._t_ok('16.22 En revisión: la reserva no muestra QR (sí el número)', coalesce(v_bool, false));
  exception when others then perform public._t_ok('16.22 En revisión: la reserva no muestra QR', false, sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_p7);
    perform ver_qr_pago(v_cod45);
    perform public._t_ok('16.23 El jugador no ve un QR que EasyFut no aprobó', false, 'lo vio');
  exception when others then
    perform public._t_ok('16.23 El jugador no ve un QR que EasyFut no aprobó', sqlerrm like '%qr_no_disponible%', sqlerrm);
  end;
  perform public._t_sistema();

  -- La revisión del admin
  begin
    perform public._t_como(v_d);
    perform admin_revisar_qr(v_qr1, 'aprobar');
    perform public._t_ok('16.24 Un dueño no aprueba QR', false, 'lo aprobó');
  exception when others then
    perform public._t_ok('16.24 Un dueño no aprueba QR', sqlerrm like '%sin_permiso%', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_a);
    perform admin_revisar_qr(v_qr2, 'rechazar', '   ');
    perform public._t_ok('16.25 Rechazar pide un motivo', false, 'lo rechazó');
  exception when others then
    perform public._t_ok('16.25 Rechazar pide un motivo', sqlerrm like '%falta_motivo%', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_a);
    select exists (select 1 from admin_qr_pagos('pendiente') x
                    where x.id = v_qr1 and x.dueno_id = v_d and x.formato = 'emv' and x.en_canchas = 'Cancha QR')
      into v_bool;
    perform public._t_ok('16.26 El admin ve los QR por revisar, con su formato y dónde se usan', v_bool);
    v_txt := admin_revisar_qr(v_qr1, 'aprobar');
    perform public._t_ok('16.27 El admin aprueba el QR', v_txt = 'aprobado', v_txt);
  exception when others then perform public._t_ok('16.26 La revisión del admin', false, sqlerrm);
  end;
  perform public._t_sistema();

  -- Aprobado: el jugador lo ve solo con su reserva, mientras paga, y queda anotado
  begin
    perform public._t_como(v_p7);
    select (o.medios_pago ->> 'qr') = '1' into v_bool from obtener_reserva(v_cod45) o;
    perform public._t_ok('16.28 Aprobado: la reserva dice que hay QR, sin dar su id', coalesce(v_bool, false));
    select x.imagen = replace(v_png, E'\n', '') and x.contenido = v_emv1
           and x.vence_en > now() and x.vence_en <= now() + interval '10 minutes'
      into v_bool
      from ver_qr_pago(v_cod45) x;
    perform public._t_ok('16.29 El jugador ve el QR mientras paga, con 10 minutos como máximo', coalesce(v_bool, false));
  exception when others then perform public._t_ok('16.28 El jugador ve el QR aprobado', false, sqlerrm);
  end;
  perform public._t_sistema();
  perform public._t_ok('16.30 Cada vez que se muestra queda anotado',
                       exists (select 1 from qr_vistas where qr_id = v_qr1 and usuario_id = v_p7));

  if v_qr1 is not null then
    insert into qr_vistas (qr_id, usuario_id) select v_qr1, v_p7 from generate_series(1, 30);
  end if;
  begin
    perform public._t_como(v_p7);
    perform ver_qr_pago(v_cod45);
    perform public._t_ok('16.31 Máximo 30 veces por hora', false, 'lo mostró');
  exception when others then
    perform public._t_ok('16.31 Máximo 30 veces por hora', sqlerrm like '%demasiadas_vistas%', sqlerrm);
  end;
  perform public._t_sistema();
  delete from qr_vistas where usuario_id = v_p7;

  begin
    perform public._t_como(v_k);
    perform ver_qr_pago(v_cod45);
    perform public._t_ok('16.32 Otro jugador no ve el QR de una reserva ajena', false, 'lo vio');
  exception when others then
    perform public._t_ok('16.32 Otro jugador no ve el QR de una reserva ajena', sqlerrm like '%sin_permiso%', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform set_config('request.jwt.claims', '{"role": "anon"}', true);
    execute 'set local role anon';
    perform ver_qr_pago(v_cod45);
    perform public._t_ok('16.33 Sin cuenta no se ve ningún QR', false, 'lo vio');
  exception when others then
    perform public._t_ok('16.33 Sin cuenta no se ve ningún QR', sqlstate = '42501', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_p7, false);
    perform ver_qr_pago(v_cod45);
    perform public._t_ok('16.34 Sin la sesión verificada no se ve', false, 'lo vio');
  exception when others then
    perform public._t_ok('16.34 Sin la sesión verificada no se ve', sqlerrm like '%sesion_sin_verificar%', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_d);
    select x.estado = 'aprobado' into v_bool from qr_pago_imagen(v_qr1) x;
    perform public._t_ok('16.35 El dueño ve su QR en el panel', coalesce(v_bool, false));
  exception when others then perform public._t_ok('16.35 El dueño ve su QR en el panel', false, sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_d2);
    perform qr_pago_imagen(v_qr1);
    perform public._t_ok('16.36 Otro dueño no ve ese QR', false, 'lo vio');
  exception when others then
    perform public._t_ok('16.36 Otro dueño no ve ese QR', sqlerrm like '%sin_permiso%', sqlerrm);
  end;
  perform public._t_sistema();

  -- Bloquear: deja de mostrarse al instante (con la reserva aún por pagar)
  begin
    perform public._t_como(v_a);
    v_txt := admin_revisar_qr(v_qr1, 'bloquear', 'Prueba de bloqueo');
    perform public._t_ok('16.37 El admin bloquea un QR aprobado', v_txt = 'bloqueado', v_txt);
  exception when others then perform public._t_ok('16.37 El admin bloquea un QR aprobado', false, sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_p7);
    select (o.medios_pago ->> 'qr') is null and (o.medios_pago ->> 'yape') = '911111111' into v_bool
      from obtener_reserva(v_cod45) o;
    perform public._t_ok('16.38 Bloqueado: la reserva ya no dice que hay QR (sí el número)', coalesce(v_bool, false));
  exception when others then perform public._t_ok('16.38 Bloqueado: la reserva ya no dice que hay QR', false, sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_p7);
    perform ver_qr_pago(v_cod45);
    perform public._t_ok('16.39 Bloqueado: el jugador ya no lo ve', false, 'lo vio');
  exception when others then
    perform public._t_ok('16.39 Bloqueado: el jugador ya no lo ve', sqlerrm like '%qr_no_disponible%', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_a);
    v_txt := admin_revisar_qr(v_qr1, 'aprobar');
    perform public._t_ok('16.40 El admin puede volver a aprobarlo', v_txt = 'aprobado', v_txt);
  exception when others then perform public._t_ok('16.40 El admin puede volver a aprobarlo', false, sqlerrm);
  end;
  perform public._t_sistema();

  -- Ya confirmada, el jugador no lo necesita: no lo ve
  begin
    perform public._t_como(v_d);
    update reservas set estado = 'confirmada', expira_en = null where codigo = v_cod45;
    get diagnostics v_n = row_count;
    perform public._t_ok('16.41 El dueño confirma el pago', v_n = 1, v_n || ' filas');
  exception when others then perform public._t_ok('16.41 El dueño confirma el pago', false, sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_p7);
    perform ver_qr_pago(v_cod45);
    perform public._t_ok('16.42 Con la reserva ya confirmada, el jugador ya no ve el QR', false, 'lo vio');
  exception when others then
    perform public._t_ok('16.42 Con la reserva ya confirmada, el jugador ya no ve el QR', sqlerrm like '%qr_no_disponible%', sqlerrm);
  end;
  perform public._t_sistema();

  -- Tope: 5 QR por día por dueño (el otro dueño ya subió 1)
  begin
    perform public._t_como_con_clave(v_d2);
    for v_n in 1 .. 5 loop
      perform subir_qr_pago(v_png, 'PRUEBA-TOPE-' || v_n || '-' || v_d2);
    end loop;
    perform public._t_ok('16.43 Máximo 5 QR por día por dueño', false, 'subió más de 5');
  exception when others then
    perform public._t_ok('16.43 Máximo 5 QR por día por dueño', sqlerrm like '%demasiados_qr%', sqlerrm);
  end;
  perform public._t_sistema();

  ---------------------------------------------------------------------------
  -- 17. «Confirma con tu contraseña» (046): la base la comprueba en la misma sesión
  ---------------------------------------------------------------------------
  -- El dueño y el otro dueño con una contraseña de prueba (cifrada como la guarda Supabase)
  update auth.users set encrypted_password = extensions.crypt('Clave-Prueba-046', extensions.gen_salt('bf', 4))
   where id in (v_d, v_d2);

  begin
    perform confirmar_clave('Clave-Prueba-046');
    perform public._t_ok('17.1 Sin sesión no se confirma la contraseña', false, 'la confirmó');
  exception when others then
    perform public._t_ok('17.1 Sin sesión no se confirma la contraseña', sqlerrm like '%sin_sesion%', sqlerrm);
  end;

  begin
    execute 'set local role anon';
    perform confirmar_clave('Clave-Prueba-046');
    perform public._t_ok('17.2 Sin cuenta (anon) no se puede llamar', false, 'la llamó');
  exception when others then
    perform public._t_ok('17.2 Sin cuenta (anon) no se puede llamar', sqlstate = '42501', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_d, false);
    perform confirmar_clave('Clave-Prueba-046');
    perform public._t_ok('17.3 En un dispositivo sin verificar no se confirma', false, 'la confirmó');
  exception when others then
    perform public._t_ok('17.3 En un dispositivo sin verificar no se confirma', sqlerrm like '%sin_permiso%', sqlerrm);
  end;
  perform public._t_sistema();

  -- Una sesión del dueño verificada con el código del correo, sin contraseña reciente
  begin
    perform public._t_como_en(v_d, v_ses46);
    v_bool := confirmar_clave('clave-mala');
    perform public._t_ok('17.4 Con la contraseña mala responde que no (sin error)', v_bool is false,
                         coalesce(v_bool::text, 'null'));
  exception when others then perform public._t_ok('17.4 Con la contraseña mala responde que no', false, sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como_en(v_d, v_ses46);
    perform guardar_medios_pago(v_c45, medios_pago_de(v_c45));
    perform public._t_ok('17.5 Con la contraseña mala sigue pidiendo la contraseña', false, 'guardó');
  exception when others then
    perform public._t_ok('17.5 Con la contraseña mala sigue pidiendo la contraseña', sqlerrm like '%requiere_clave%', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como_en(v_d, v_ses46);
    v_bool := confirmar_clave('Clave-Prueba-046');
    perform public._t_ok('17.6 Con la contraseña correcta responde que sí', v_bool is true, coalesce(v_bool::text, 'null'));
  exception when others then perform public._t_ok('17.6 Con la contraseña correcta responde que sí', false, sqlerrm);
  end;
  perform public._t_sistema();

  select count(*) into v_n from intentos_clave where usuario_id = v_d;
  perform public._t_ok('17.7 Al acertar se borran sus intentos fallidos', v_n = 0, v_n || ' intentos');

  begin
    perform public._t_como_en(v_d, v_ses46);
    perform guardar_medios_pago(v_c45, medios_pago_de(v_c45));
    perform public._t_ok('17.8 En la misma sesión ya guarda los medios de pago', true);
  exception when others then perform public._t_ok('17.8 En la misma sesión ya guarda los medios de pago', false, sqlerrm);
  end;
  perform public._t_sistema();

  -- Lo que fallaba en la app: confirmar la contraseña y subir el QR sin cambiar de sesión
  begin
    perform public._t_como_en(v_d, v_ses46);
    v_uuid := subir_qr_pago(v_png, 'PRUEBA-046-' || v_d);
    perform public._t_ok('17.9 En la misma sesión ya sube su QR de pago', v_uuid is not null);
  exception when others then perform public._t_ok('17.9 En la misma sesión ya sube su QR de pago', false, sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_d);
    perform guardar_medios_pago(v_c45, medios_pago_de(v_c45));
    perform public._t_ok('17.10 Otra sesión no hereda la confirmación', false, 'guardó');
  exception when others then
    perform public._t_ok('17.10 Otra sesión no hereda la confirmación', sqlerrm like '%requiere_clave%', sqlerrm);
  end;
  perform public._t_sistema();

  -- Pasan 11 minutos: la confirmación ya no vale
  update claves_confirmadas set confirmada = now() - interval '11 minutes' where session_id = v_ses46;
  begin
    perform public._t_como_en(v_d, v_ses46);
    perform guardar_medios_pago(v_c45, medios_pago_de(v_c45));
    perform public._t_ok('17.11 La confirmación vence a los 10 minutos', false, 'guardó');
  exception when others then
    perform public._t_ok('17.11 La confirmación vence a los 10 minutos', sqlerrm like '%requiere_clave%', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_d);
    select count(*) into v_n from claves_confirmadas;
    perform public._t_ok('17.12 Nadie lee las confirmaciones directo (ni su dueño)', false, v_n || ' filas');
  exception when others then
    perform public._t_ok('17.12 Nadie lee las confirmaciones directo (ni su dueño)', sqlstate = '42501', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_d);
    select count(*) into v_n from intentos_clave;
    perform public._t_ok('17.13 Nadie lee los intentos fallidos directo', false, v_n || ' filas');
  exception when others then
    perform public._t_ok('17.13 Nadie lee los intentos fallidos directo', sqlstate = '42501', sqlerrm);
  end;
  perform public._t_sistema();

  -- Una cuenta sin contraseña guardada (el jugador de la 045) nunca confirma
  begin
    perform public._t_como(v_p7);
    v_bool := confirmar_clave('cualquier-cosa');
    perform public._t_ok('17.14 Una cuenta sin contraseña guardada nunca confirma', v_bool is false,
                         coalesce(v_bool::text, 'null'));
  exception when others then perform public._t_ok('17.14 Una cuenta sin contraseña guardada nunca confirma', false, sqlerrm);
  end;
  perform public._t_sistema();

  -- Tope: 5 contraseñas malas en 15 minutos bloquean, aunque después la escriba bien
  begin
    perform public._t_como_en(v_d2, v_ses46b);
    v_malas := 0;
    for v_n in 1 .. 5 loop
      if confirmar_clave('mala-' || v_n) is false then v_malas := v_malas + 1; end if;
    end loop;
    perform public._t_ok('17.15 Cinco contraseñas malas: cinco veces que no', v_malas = 5, v_malas || ' de 5');
  exception when others then perform public._t_ok('17.15 Cinco contraseñas malas', false, sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como_en(v_d2, v_ses46b);
    perform confirmar_clave('Clave-Prueba-046');
    perform public._t_ok('17.16 Tras 5 intentos fallidos se bloquea (aunque ahora la escriba bien)', false, 'la confirmó');
  exception when others then
    perform public._t_ok('17.16 Tras 5 intentos fallidos se bloquea (aunque ahora la escriba bien)',
                         sqlerrm like '%demasiados_intentos%', sqlerrm);
  end;
  perform public._t_sistema();

  -- Pasan 16 minutos: puede volver a intentarlo
  update intentos_clave set created_at = now() - interval '16 minutes' where usuario_id = v_d2;
  begin
    perform public._t_como_en(v_d2, v_ses46b);
    v_bool := confirmar_clave('Clave-Prueba-046');
    perform public._t_ok('17.17 A los 15 minutos puede volver a intentarlo', v_bool is true, coalesce(v_bool::text, 'null'));
  exception when others then perform public._t_ok('17.17 A los 15 minutos puede volver a intentarlo', false, sqlerrm);
  end;
  perform public._t_sistema();

  ---------------------------------------------------------------------------
  -- 18. Cambios de medios de pago «por revisar» (047)
  ---------------------------------------------------------------------------
  -- El dueño agrega «efectivo» a la cancha del QR
  begin
    perform public._t_como_con_clave(v_d);
    perform guardar_medios_pago(v_c45, medios_pago_de(v_c45) || '{"efectivo": "si"}'::jsonb);
  exception when others then perform public._t_ok('18.0 El dueño agrega efectivo', false, sqlerrm);
  end;
  perform public._t_sistema();
  select x.id into v_h47 from historial_medios_pago x
   where x.cancha_id = v_c45 and x.despues ->> 'efectivo' = 'si' and coalesce(x.antes ->> 'efectivo', '') = ''
   order by x.created_at desc limit 1;

  begin
    perform public._t_como(v_a);
    select count(*) into v_n from admin_historial_medios_pago(true) h where h.id = v_h47 and h.revisado_en is null;
    perform public._t_ok('18.1 Un medio de pago agregado queda por revisar (aviso del admin)', v_n = 1, v_n || ' filas');
  exception when others then perform public._t_ok('18.1 Un medio de pago agregado queda por revisar', false, sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_d);
    perform admin_historial_medios_pago(true);
    perform public._t_ok('18.2 Un dueño no ve la lista del admin', false, 'la vio');
  exception when others then
    perform public._t_ok('18.2 Un dueño no ve la lista del admin', sqlerrm like '%sin_permiso%', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_d);
    perform admin_revisar_cambios_pago(array[v_h47]);
    perform public._t_ok('18.3 Un dueño no marca cambios como revisados', false, 'lo marcó');
  exception when others then
    perform public._t_ok('18.3 Un dueño no marca cambios como revisados', sqlerrm like '%sin_permiso%', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_d);
    update historial_medios_pago set revisado_en = now() where id = v_h47;
    perform public._t_ok('18.4 Nadie cambia el historial directo (ni su dueño)', false, 'lo cambió');
  exception when others then
    perform public._t_ok('18.4 Nadie cambia el historial directo (ni su dueño)', sqlstate = '42501', sqlerrm);
  end;
  perform public._t_sistema();

  begin
    perform public._t_como(v_a);
    v_n := admin_revisar_cambios_pago(array[v_h47]);
    perform public._t_ok('18.5 El admin lo marca revisado', v_n = 1, v_n || ' marcados');
    select count(*) into v_n from admin_historial_medios_pago(true) h where h.id = v_h47;
    perform public._t_ok('18.6 Revisado, ya no sale en el aviso', v_n = 0, v_n || ' filas');
    select count(*) into v_n from admin_historial_medios_pago() h
     where h.id = v_h47 and h.revisado_en is not null and h.revisado_por = 'Admin Prueba';
    perform public._t_ok('18.7 La lista dice cuándo y quién lo revisó', v_n = 1, v_n || ' filas');
    v_n := admin_revisar_cambios_pago(array[v_h47]);
    perform public._t_ok('18.8 Marcarlo otra vez no cuenta doble', v_n = 0, v_n || ' marcados');
  exception when others then perform public._t_ok('18.5 El admin lo marca revisado', false, sqlerrm);
  end;
  perform public._t_sistema();

  -- Un cambio nuevo vuelve a avisar
  begin
    perform public._t_como_con_clave(v_d);
    perform guardar_medios_pago(v_c45, medios_pago_de(v_c45) - 'efectivo');
  exception when others then perform public._t_ok('18.9 El dueño quita efectivo', false, sqlerrm);
  end;
  perform public._t_sistema();
  begin
    perform public._t_como(v_a);
    select count(*) into v_n from admin_historial_medios_pago(true) h where h.cancha_id = v_c45 and h.revisado_en is null;
    perform public._t_ok('18.9 Un cambio nuevo vuelve a salir por revisar', v_n >= 1, v_n || ' filas');
  exception when others then perform public._t_ok('18.9 Un cambio nuevo vuelve a salir por revisar', false, sqlerrm);
  end;
  perform public._t_sistema();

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
