-- =============================================================================
-- 036 · Correcciones de la segunda revisión con los agentes de ECC (2026-12-02)
--
-- MEDIOS
--  1. Faltas revisadas que no se reabren: la falta queda "resuelta" (vale) o "anulada"
--     (el jugador sí fue). Ya no se puede volver a disputar, ni el dueño puede volver a
--     marcar "no se presentó" en una reserva que EasyFut ya revisó.
--  2. El dueño ya no puede cambiar la hora de vencimiento de una reserva de jugador
--     (solo quitarla al confirmar o rechazar): no puede forzar una "vencida".
--  7. Se corrige la marca creada_por_dueno de la 035: las reservas antiguas de jugadores
--     (con cuenta ya borrada) vuelven a ser de jugador.
-- BAJOS
--  - Anular una falta ya no reabre el chat con un "Pago confirmado" repetido.
--  - Límite por conexión (3 reservas sin confirmar por IP) también con envíos en paralelo.
--  - pedir_recarga ya no disfraza otros errores como "operación repetida".
--  - Aviso si no se pudo crear el índice de "una recarga abierta".
--  - Se quitan nombre y celular del jugador de lo que ya estaba en el registro de dinero.
--  - El dueño no puede cambiar el celular de sus reservas anotadas.
--
-- Requiere la 035. Todo va en una sola transacción.
-- =============================================================================

begin;

-- 1. Faltas revisadas ------------------------------------------------------------------
alter table faltas add column if not exists resuelta_en timestamptz;
alter table faltas add column if not exists anulada_en timestamptz;
comment on column faltas.resuelta_en is 'EasyFut ya revisó esta falta: no se puede volver a disputar.';
comment on column faltas.anulada_en is 'EasyFut decidió que el jugador sí fue: la falta no cuenta.';

-- Ya no se borran faltas a mano (el admin las resuelve con admin_resolver_falta)
drop function if exists admin_quitar_falta(uuid);

-- "Anular una falta" vuelve la reserva a confirmada sin reabrir el chat
create or replace function preparar_chat_reserva() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_dueno uuid;
begin
  if tg_op = 'INSERT' then
    new.confirmada_en := null;
    -- Solo la app (crear_reserva, con la sesión del jugador) pone el cliente
    if new.cliente_id is not null and new.cliente_id is distinct from auth.uid() then
      new.cliente_id := null;
    end if;
    return new;
  end if;

  -- Nadie cambia esta marca a mano
  new.confirmada_en := old.confirmada_en;
  -- El cliente se puede dejar vacío (si se borra la cuenta), no cambiar por otro
  if new.cliente_id is not null and new.cliente_id is distinct from old.cliente_id then
    new.cliente_id := old.cliente_id;
  end if;

  -- ¿El dueño (o el admin) confirma el pago desde la app, con su sesión?
  -- (No cuando EasyFut solo corrige una falta: 036)
  if new.estado = 'confirmada' and old.estado is distinct from 'confirmada'
     and new.cliente_id is not null and auth.uid() is not null
     and coalesce(current_setting('easyfut.sin_chat', true), '') <> '1' then
    select dueno_id into v_dueno from canchas where id = new.cancha_id;
    if (auth.uid() = v_dueno or es_admin()) and v_dueno <> new.cliente_id then
      new.confirmada_en := now();
    end if;
  end if;
  return new;
end $$;

create or replace function marcar_no_asistio(p_codigo text) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v           reservas%rowtype;
  v_dueno     uuid;
  v_cobro     numeric(10,2);
  v_bloqueada boolean;
begin
  if auth.uid() is null then raise exception 'sin_sesion'; end if;
  select r.* into v from reservas r where r.codigo = upper(trim(p_codigo)) for update;
  if not found then raise exception 'reserva_no_existe'; end if;
  select dueno_id into v_dueno from canchas where id = v.cancha_id;
  if not ((v_dueno = auth.uid() and es_dueno()) or es_admin()) then raise exception 'sin_permiso'; end if;
  if v.estado <> 'confirmada' or v.inicio > now() then raise exception 'no_aplica'; end if;
  if v.pagado_en is not null then raise exception 'ya_pagada'; end if;
  -- EasyFut ya revisó esta reserva (por ejemplo, decidió que el jugador sí fue)
  if exists (select 1 from faltas where reserva_id = v.id) then raise exception 'ya_revisada'; end if;

  update reservas set estado = 'no_asistio' where id = v.id;

  if v.medio_pago = 'efectivo' and v.cliente_id is not null then
    v_bloqueada := exists (select 1 from claves_efectivo where reserva_id = v.id and intentos >= 5);
    insert into faltas (usuario_id, reserva_id, cancha_id, en_disputa, disputada_en, devolucion_pendiente)
    values (v.cliente_id, v.id, v.cancha_id, v_bloqueada, case when v_bloqueada then now() end, v_bloqueada)
    on conflict (reserva_id) do nothing;
    if found and not v_bloqueada then
      select -monto into v_cobro from movimientos_saldo where reserva_id = v.id and tipo = 'reserva';
      if coalesce(v_cobro, 0) > 0 then
        insert into movimientos_saldo (dueno_id, tipo, monto, detalle, creado_por)
        values (v_dueno, 'ajuste', v_cobro, 'Devolución: el jugador no se presentó · ' || v.codigo, auth.uid());
      end if;
    end if;
  end if;
  return true;
end $$;
revoke execute on function marcar_no_asistio(text) from public, anon;
grant execute on function marcar_no_asistio(text) to authenticated;

-- El jugador dice "Sí fui": solo una vez y solo si EasyFut todavía no la revisó
create or replace function disputar_falta(p_codigo text, p_texto text) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v      reservas%rowtype;
  v_due  uuid;
  v_caso uuid;
  v_txt  text := trim(coalesce(p_texto, ''));
begin
  if auth.uid() is null then raise exception 'sin_sesion'; end if;
  if char_length(v_txt) > 900 then raise exception 'texto_invalido'; end if;
  select * into v from reservas where codigo = upper(trim(p_codigo));
  if not found or v.cliente_id is distinct from auth.uid() then raise exception 'sin_permiso'; end if;
  update faltas set en_disputa = true, disputada_en = now()
   where reserva_id = v.id and not en_disputa and resuelta_en is null and anulada_en is null;
  if not found then raise exception 'no_aplica'; end if;

  select dueno_id into v_due from canchas where id = v.cancha_id;
  insert into casos (reserva_id, dueno_id, cliente_id, abierto_por, motivo)
  values (v.id, v_due, auth.uid(), 'cliente', 'no_se_presento')
  on conflict (reserva_id) do update set estado = 'abierto', cerrado_en = null
  returning id into v_caso;
  insert into mensajes_caso (caso_id, lado, autor_id, motivo, texto)
  values (v_caso, 'cliente', auth.uid(), 'no_se_presento',
          'Sí fui a jugar.' || case when v_txt <> '' then ' ' || v_txt else '' end);
  return true;
end $$;
revoke execute on function disputar_falta(text, text) from public, anon;
grant execute on function disputar_falta(text, text) to authenticated;

-- El admin decide una sola vez. "Vale": la falta cuenta (y si quedó pendiente, se le
-- devuelve el crédito al dueño). "Sí fue": se anula (no se borra, para que no se pueda
-- volver a marcar), la reserva vuelve a confirmada sin reabrir el chat, y si al dueño ya
-- se le devolvió el crédito, se le cobra de nuevo.
create or replace function admin_resolver_falta(p_falta uuid, p_vale boolean) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  f       faltas%rowtype;
  v_res   reservas%rowtype;
  v_dueno uuid;
  v_cobro numeric(10,2);
begin
  if not es_admin() then raise exception 'sin_permiso'; end if;
  select * into f from faltas where id = p_falta for update;
  if not found then return false; end if;
  if f.resuelta_en is not null then raise exception 'ya_resuelta'; end if;
  select * into v_res from reservas where id = f.reserva_id;
  select dueno_id into v_dueno from canchas where id = coalesce(f.cancha_id, v_res.cancha_id);
  select -monto into v_cobro from movimientos_saldo where reserva_id = f.reserva_id and tipo = 'reserva';

  if p_vale then
    update faltas set en_disputa = false, devolucion_pendiente = false, resuelta_en = now() where id = f.id;
    if f.devolucion_pendiente and coalesce(v_cobro, 0) > 0 then
      insert into movimientos_saldo (dueno_id, tipo, monto, detalle, creado_por)
      values (v_dueno, 'ajuste', v_cobro, 'Devolución: falta confirmada por EasyFut · ' || coalesce(v_res.codigo, ''), auth.uid());
    end if;
  else
    if not f.devolucion_pendiente and coalesce(v_cobro, 0) > 0 then
      insert into movimientos_saldo (dueno_id, tipo, monto, detalle, creado_por)
      values (v_dueno, 'ajuste', -v_cobro, 'Falta anulada: el jugador sí fue · ' || coalesce(v_res.codigo, ''), auth.uid());
    end if;
    update faltas set en_disputa = false, devolucion_pendiente = false, resuelta_en = now(), anulada_en = now()
     where id = f.id;
    if v_res.id is not null and v_res.estado = 'no_asistio' then
      perform set_config('easyfut.sin_chat', '1', true);
      update reservas set estado = 'confirmada' where id = v_res.id;
      perform set_config('easyfut.sin_chat', '', true);
    end if;
  end if;
  return true;
end $$;
revoke execute on function admin_resolver_falta(uuid, boolean) from public, anon;
grant execute on function admin_resolver_falta(uuid, boolean) to authenticated;

-- Las anuladas no cuentan ni se listan; las resueltas cuentan como faltas
create or replace function admin_faltas()
returns table (usuario_id uuid, nombre text, correo text, celular text, faltas int, en_disputa int,
               ultima timestamptz, suspendida_en timestamptz, detalle jsonb)
language plpgsql stable security definer set search_path = public as $$
begin
  if not es_admin() then raise exception 'sin_permiso'; end if;
  return query
  select u.id, u.nombre, au.email::text, coalesce(u.celular_verificado, u.celular),
         (count(f.id) filter (where not f.en_disputa))::int,
         (count(f.id) filter (where f.en_disputa))::int,
         max(f.created_at), u.suspendida_en,
         jsonb_agg(jsonb_build_object(
           'id', f.id, 'codigo', r.codigo, 'cancha', c.nombre, 'inicio', r.inicio, 'fecha', f.created_at,
           'en_disputa', f.en_disputa, 'devolucion_pendiente', f.devolucion_pendiente,
           'resuelta', f.resuelta_en is not null
         ) order by f.created_at desc)
  from faltas f
  join usuarios u on u.id = f.usuario_id
  left join auth.users au on au.id = u.id
  left join reservas r on r.id = f.reserva_id
  left join canchas c on c.id = f.cancha_id
  where f.anulada_en is null
  group by u.id, u.nombre, au.email, u.celular_verificado, u.celular, u.suspendida_en
  order by max(f.created_at) desc;
end $$;
revoke execute on function admin_faltas() from public, anon;
grant execute on function admin_faltas() to authenticated;

-- La página de la reserva sabe en qué quedó la falta
create or replace function obtener_reserva(p_codigo text)
returns table (codigo text, estado text, inicio timestamptz, fin timestamptz,
               monto numeric, cancha_nombre text, direccion text, expira_en timestamptz,
               cancha_id uuid, cancha_slug text, nombre_cliente text,
               medios_pago jsonb, dueno_nombre text, dueno_celular text, pago_avisado_en timestamptz,
               medios_pago_cambiado_en timestamptz, politica_cancelacion text, medio_pago text,
               pagado_en timestamptz, cancelada_por text, motivo_cancelacion text,
               devolucion_monto numeric, devolucion_vence_en timestamptz, devuelta_en timestamptz,
               devolucion_reclamada_en timestamptz, es_parte boolean, soy_jugador boolean, falta_estado text)
language sql stable security definer set search_path = public as $$
  select r.codigo, r.estado, r.inicio, r.fin, r.monto,
         c.nombre, c.direccion, r.expira_en,
         c.id, c.slug,
         case when x.parte then r.nombre_cliente end,
         case when x.parte then c.medios_pago end,
         p.nombre,
         case when x.parte and r.estado = 'confirmada' then coalesce(p.celular_verificado, p.celular) end,
         r.pago_avisado_en,
         c.medios_pago_cambiado_en, c.politica_cancelacion, r.medio_pago,
         r.pagado_en, r.cancelada_por,
         case when x.parte then r.motivo_cancelacion end,
         case when x.parte then d.monto end,
         case when x.parte then d.vence_en end,
         case when x.parte then d.devuelta_en end,
         case when x.parte then d.reclamada_en end,
         x.parte,
         coalesce(auth.uid() is not null and r.cliente_id = auth.uid(), false),
         case when x.parte then (
           select case when f.anulada_en is not null then 'anulada'
                       when f.resuelta_en is not null then 'resuelta'
                       when f.en_disputa then 'en_disputa'
                       else 'vigente' end
             from faltas f where f.reserva_id = r.id) end
  from reservas r
  join canchas c on c.id = r.cancha_id
  left join usuarios p on p.id = c.dueno_id
  left join devoluciones d on d.reserva_id = r.id
  cross join lateral (
    select coalesce(auth.uid() is not null
                    and (r.cliente_id = auth.uid() or c.dueno_id = auth.uid() or es_admin()), false) as parte
  ) x
  where r.codigo = upper(trim(p_codigo));
$$;
grant execute on function obtener_reserva(text) to anon, authenticated;

-- 2. El dueño no cambia vencimientos de reservas de jugadores; ni el celular de las suyas --
create or replace function proteger_reserva() returns trigger
language plpgsql as $$
declare
  v_otros text[];
begin
  if current_user not in ('authenticated', 'anon') then return new; end if;
  if es_admin() then return new; end if;
  if new.cliente_id is distinct from old.cliente_id
     or new.creada_por_dueno is distinct from old.creada_por_dueno then
    raise exception 'cambio_no_permitido';
  end if;

  if old.creada_por_dueno then
    if new.estado not in ('confirmada', 'cancelada', 'bloqueo', 'no_asistio')
       or new.pago_avisado_en is distinct from old.pago_avisado_en
       or new.pago_rechazado_en is distinct from old.pago_rechazado_en
       or new.cancelada_por_cliente_en is distinct from old.cancelada_por_cliente_en
       or new.medio_pago is distinct from old.medio_pago
       or new.pagado_en is distinct from old.pagado_en
       or new.celular_cliente is distinct from old.celular_cliente then
      raise exception 'cambio_no_permitido';
    end if;
    return new;
  end if;

  select array_agg(k) into v_otros
    from jsonb_object_keys(to_jsonb(new)) as k
   where (to_jsonb(new) -> k) is distinct from (to_jsonb(old) -> k)
     and k not in ('estado', 'expira_en', 'whatsapp_cliente');
  if v_otros is not null then raise exception 'cambio_no_permitido'; end if;
  -- El vencimiento solo se puede quitar (al confirmar o rechazar), nunca mover
  if new.expira_en is distinct from old.expira_en and new.expira_en is not null then
    raise exception 'cambio_no_permitido';
  end if;
  if new.estado is distinct from old.estado
     and not (old.estado = 'pendiente' and new.estado in ('confirmada', 'cancelada')) then
    raise exception 'cambio_no_permitido';
  end if;
  return new;
end $$;

-- 7. Corrección de la marca de la 035: lo que tiene huellas de reserva de jugador vuelve a serlo
update reservas set creada_por_dueno = false
 where creada_por_dueno
   and (ip is not null or pago_avisado_en is not null or pago_rechazado_en is not null
        or medio_pago is not null or cancelada_por_cliente_en is not null
        or estado in ('pendiente', 'expirada'));

-- Bajos ---------------------------------------------------------------------------------
-- Límites también con envíos en paralelo: por celular y por conexión (IP)
create or replace function limitar_reservas_en_paralelo() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.cliente_id is null or new.estado <> 'pendiente' or new.celular_cliente is null then return new; end if;
  -- Siempre en el mismo orden (celular, luego IP) para no trabarse entre sí
  perform pg_advisory_xact_lock(hashtext('reserva:' || new.celular_cliente));
  if new.ip is not null then
    perform pg_advisory_xact_lock(hashtext('reserva-ip:' || new.ip));
  end if;
  if exists (select 1 from reservas r
              where r.celular_cliente = new.celular_cliente and r.estado = 'pendiente'
                and r.pago_avisado_en is null and r.expira_en > now()) then
    raise exception 'pendiente_activa';
  end if;
  if (select count(*) from reservas r where r.celular_cliente = new.celular_cliente and reserva_viva(r)) >= 2 then
    raise exception 'demasiadas_sin_confirmar';
  end if;
  if new.ip is not null and (select count(*) from reservas r where r.ip = new.ip and reserva_viva(r)) >= 3 then
    raise exception 'limite_conexion';
  end if;
  return new;
end $$;

-- Si había dueños con dos recargas abiertas, el índice de respaldo no se crea: se avisa
do $$
begin
  if not exists (select 1 from pg_indexes where indexname = 'recargas_una_abierta') then
    if exists (select dueno_id from recargas_saldo
                where estado = 'pendiente' or verificacion = 'por_verificar'
                group by dueno_id having count(*) > 1) then
      raise notice 'No se creó recargas_una_abierta: hay dueños con más de una recarga abierta. Revísalas en Admin → Recargas.';
    else
      create unique index recargas_una_abierta on recargas_saldo (dueno_id)
        where (estado = 'pendiente' or verificacion = 'por_verificar');
    end if;
  end if;
end $$;

-- pedir_recarga: solo los choques conocidos tienen mensaje propio; lo demás se informa tal cual
drop function if exists pedir_recarga(numeric, text, text, text, uuid);
create function pedir_recarga(p_monto numeric, p_operacion text, p_medio text default 'yape',
                              p_codigo_seguridad text default null, p_paquete uuid default null)
returns table (recarga_id uuid, al_instante boolean)
language plpgsql security definer set search_path = public as $$
declare
  v_op       text := upper(regexp_replace(coalesce(p_operacion, ''), '[\s-]', '', 'g'));
  v_codigo   text := nullif(regexp_replace(coalesce(p_codigo_seguridad, ''), '\D', '', 'g'), '');
  v_id       uuid;
  v_auto     boolean := false;
  v_monto    numeric(10,2);
  v_creditos numeric(10,2);
  v_regla    text;
  a          ajustes_easyfut%rowtype;
  u          usuarios%rowtype;
  k          paquetes_creditos%rowtype;
begin
  if auth.uid() is null then raise exception 'sin_permiso'; end if;
  if not sesion_verificada() then raise exception 'requiere_verificacion'; end if;
  if not es_dueno() then raise exception 'sin_permiso'; end if;
  perform pg_advisory_xact_lock(hashtext('recarga:' || auth.uid()::text));
  if exists (select 1 from recargas_saldo
              where dueno_id = auth.uid() and (estado = 'pendiente' or verificacion = 'por_verificar')) then
    raise exception 'recarga_pendiente';
  end if;

  if p_paquete is not null then
    select * into k from paquetes_creditos where id = p_paquete and activo;
    if not found then raise exception 'paquete_no_disponible'; end if;
    v_monto := k.precio;
    v_creditos := k.creditos;
  else
    v_monto := round(p_monto, 2);
    v_creditos := null;
  end if;
  if v_monto is null or v_monto < 1 or v_monto > 500 then raise exception 'monto_invalido'; end if;

  select * into a from ajustes_easyfut where id = 1;
  select * into u from usuarios where id = auth.uid();
  if p_medio = 'yape' then
    if a.yape_numero is null then raise exception 'medio_no_disponible'; end if;
  elsif p_medio = 'bcp' then
    if a.bcp_cuenta is null then raise exception 'medio_no_disponible'; end if;
  else
    raise exception 'medio_no_disponible';
  end if;
  if v_op !~ '^[0-9A-Z]{4,20}$' then raise exception 'operacion_invalida'; end if;
  if v_codigo is not null and v_codigo !~ '^[0-9]{3}$' then raise exception 'codigo_invalido'; end if;

  v_auto := not u.recarga_auto_bloqueada
    and a.auto_hasta > 0 and v_monto <= a.auto_hasta
    and (select coalesce(sum(monto), 0) from recargas_saldo
          where dueno_id = auth.uid() and verificacion in ('por_verificar', 'verificada')
            and verificada_por is distinct from 'admin_manual'
            and created_at > now() - interval '24 hours') + v_monto <= a.auto_por_dia;

  insert into recargas_saldo (dueno_id, monto, creditos, paquete_id, medio, operacion, codigo_seguridad,
                              pagador_nombre, pagador_celular, estado, verificacion)
  values (auth.uid(), v_monto, v_creditos, p_paquete, p_medio, v_op, v_codigo,
          u.nombre, coalesce(u.celular_verificado, u.celular),
          case when v_auto then 'aprobada' else 'pendiente' end,
          case when v_auto then 'por_verificar' else 'no_aplica' end)
  returning id into v_id;

  if v_auto then
    update recargas_saldo set revisada_en = now(), nota = 'Sumada al instante; falta verificar' where id = v_id;
    perform sumar_recarga(v_id, null);
  end if;

  return query select v_id, v_auto;
exception when unique_violation then
  get stacked diagnostics v_regla = constraint_name;
  if v_regla = 'recargas_una_abierta' then raise exception 'recarga_pendiente'; end if;
  if v_regla = 'recargas_operacion_unica' then raise exception 'operacion_repetida'; end if;
  raise;
end $$;
revoke execute on function pedir_recarga(numeric, text, text, text, uuid) from public, anon;
grant execute on function pedir_recarga(numeric, text, text, text, uuid) to authenticated;

-- Se quitan nombre, celular e IP del jugador de lo que ya estaba en el registro de dinero.
-- Es la ÚNICA edición permitida del registro (limpieza de datos personales, una sola vez).
alter table bitacora_dinero disable trigger bitacora_sin_cambios;
update bitacora_dinero
   set antes = antes - 'celular_cliente' - 'nombre_cliente' - 'celular' - 'celular_verificado' - 'nombre' - 'ip',
       despues = despues - 'celular_cliente' - 'nombre_cliente' - 'celular' - 'celular_verificado' - 'nombre' - 'ip'
 where coalesce(antes, '{}'::jsonb) ?| array['celular_cliente', 'nombre_cliente', 'celular', 'celular_verificado', 'nombre', 'ip']
    or coalesce(despues, '{}'::jsonb) ?| array['celular_cliente', 'nombre_cliente', 'celular', 'celular_verificado', 'nombre', 'ip'];
alter table bitacora_dinero enable trigger bitacora_sin_cambios;

commit;

notify pgrst, 'reload schema';
