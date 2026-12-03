-- =============================================================================
-- 038 · Pago por Yape, Plin o banco más completo (propuestas P1 y P2 del mapa) (2026-12-02)
--
-- P1 · PAGAR
--  - "Ya pagué" acepta el número de operación (opcional) y le da al dueño un plazo para
--    responder: 2 horas, como máximo hasta 1 hora antes del partido (mínimo 15 minutos).
--    Si no responde, al dueño le llega un recordatorio y después se avisa a EasyFut.
--    La reserva del jugador NO se cae por el silencio del dueño (el jugador ya pagó).
--  - Si el jugador avisa tarde (se le pasaron los 10 minutos) y el horario sigue libre,
--    la reserva se rescata. Si ya no está libre, queda anotado como "pago tardío" para que
--    el dueño diga si le llegó; si le llegó, lo devuelve completo (devoluciones, 48 h).
--  - "Llegó otro monto": el dueño anota cuánto recibió; el jugador tiene 15 minutos para
--    completar la diferencia o pedir que le devuelvan lo que pagó.
--  - Avisos push también para el jugador (confirmada, "no me llegó", falta completar).
--
-- P2 · "NO ME LLEGÓ"
--  - Ya no cancela al toque: la reserva queda "en revisión" 30 minutos con el horario
--    separado y SIN marca de pago falso.
--  - El dueño puede "Deshacer" mientras tanto.
--  - El jugador responde "Sí pagué" (con número de operación o una nota) o "Tienes razón".
--    A un "Llegó otro monto" también puede responder "Pagué todo" (va directo a EasyFut).
--    Si no responde en 30 minutos, o dice "Tienes razón", se cancela con la marca de pago falso.
--  - Si el jugador dice "Sí pagué" y al dueño sigue sin llegarle, se abre un caso para EasyFut.
--  - EasyFut decide: pagó → se confirma (o se devuelve el 100 % si ya pasó la hora);
--    no pagó → se cancela con la marca. También corrige marcas de pago falso ya puestas.
--  - Historial de cada paso (historial_pago) y, para el admin, cuánto tarda cada dueño en
--    responder y cuántos "No me llegó" terminaron siendo pagos reales.
--
-- EL DUEÑO
--  - confirmar_pago: "Sí me llegó" (también en revisión o con la diferencia pagada).
--  - Ya no puede cancelar a mano un pago digital avisado: pasa por "No me llegó".
--  - "Deshacer" una sola vez y sin reiniciar su plazo para responder.
--
-- ARREGLOS
--  - horarios_ocupados y canchas_libres ya no muestran como ocupadas las pendientes vencidas
--    (también en efectivo); canchas_libres tampoco muestra canchas cerradas ese día.
--  - Rescatar un pago tardío exige número de operación y las mismas reglas que reservar.
--  - Los pagos que ya esperaban al dueño reciben su plazo para responder.
--  - Reseñas: solo el jugador de la reserva califica; la reseña solo la ven sus partes.
--  - El registro de dinero no guarda el número de operación ni notas del jugador.
--  - Índice de chats por jugador.
--
-- Nada cambia de fondo: los estados de la reserva son los mismos (pendiente, confirmada,
-- cancelada, expirada…). La revisión es una reserva "pendiente" con plazo (expira_en),
-- igual que los 10 minutos para pagar, y se cierra sola cuando vence (sin tareas programadas).
--
-- Requiere la 037. Todo va en una sola transacción.
-- =============================================================================

begin;

-- 1. Columnas nuevas de la reserva --------------------------------------------------------
alter table reservas add column if not exists operacion_pago text;
alter table reservas add column if not exists responder_antes timestamptz;
alter table reservas add column if not exists rechazo_en timestamptz;
alter table reservas add column if not exists reclamo_en timestamptz;
alter table reservas add column if not exists reclamo_nota text;
alter table reservas add column if not exists rechazo_mantenido_en timestamptz;
alter table reservas add column if not exists monto_recibido numeric(10,2);
alter table reservas add column if not exists diferencia_avisada_en timestamptz;
alter table reservas add column if not exists pago_tardio text;
alter table reservas add column if not exists pago_tardio_en timestamptz;

alter table reservas drop constraint if exists reservas_operacion_pago_valida;
alter table reservas add constraint reservas_operacion_pago_valida
  check (operacion_pago is null or operacion_pago ~ '^[0-9A-Z]{4,20}$');
alter table reservas drop constraint if exists reservas_reclamo_nota_largo;
alter table reservas add constraint reservas_reclamo_nota_largo
  check (reclamo_nota is null or char_length(reclamo_nota) between 1 and 300);
alter table reservas drop constraint if exists reservas_monto_recibido_valido;
alter table reservas add constraint reservas_monto_recibido_valido
  check (monto_recibido is null or (monto_recibido > 0 and monto_recibido < monto));
alter table reservas drop constraint if exists reservas_pago_tardio_valido;
alter table reservas add constraint reservas_pago_tardio_valido
  check (pago_tardio is null or pago_tardio in ('esperando', 'llego', 'no_llego'));

comment on column reservas.operacion_pago is 'Número de operación del Yape, Plin o transferencia que escribió el jugador (opcional).';
comment on column reservas.responder_antes is 'Hasta cuándo tiene el dueño para responder un pago avisado (2 h, máximo 1 h antes del partido).';
comment on column reservas.rechazo_en is 'El dueño dijo "No me llegó": la reserva queda 30 minutos en revisión (expira_en).';
comment on column reservas.reclamo_en is 'El jugador respondió "Sí pagué" a un "No me llegó".';
comment on column reservas.reclamo_nota is 'Lo que escribió el jugador al responder "Sí pagué".';
comment on column reservas.rechazo_mantenido_en is 'El dueño revisó de nuevo y sigue sin llegarle: lo decide EasyFut (caso).';
comment on column reservas.monto_recibido is 'Llegó otro monto: cuánto recibió el dueño. El jugador completa la diferencia en 15 minutos.';
comment on column reservas.diferencia_avisada_en is 'El jugador avisó que ya pagó la diferencia.';
comment on column reservas.pago_tardio is 'Avisó el pago cuando el horario ya no estaba: esperando / llego (se devuelve) / no_llego.';
comment on column reservas.pago_tardio_en is 'Cuándo avisó el pago tardío.';

create index if not exists reservas_pago_en_curso_idx on reservas (responder_antes)
  where estado = 'pendiente' and pago_avisado_en is not null;
create index if not exists reservas_pago_tardio_idx on reservas (pago_tardio_en) where pago_tardio = 'esperando';

-- Los pagos que ya esperaban al dueño antes de esta migración reciben su plazo (contado desde
-- el aviso), para que también aparezcan como atrasados y lleguen los recordatorios
update reservas
   set responder_antes = greatest(least(pago_avisado_en + interval '2 hours', inicio - interval '1 hour'),
                                  pago_avisado_en + interval '15 minutes')
 where estado = 'pendiente' and pago_avisado_en is not null
   and medio_pago is distinct from 'efectivo' and responder_antes is null;

-- Las columnas nuevas se pueden leer como las demás (sin celular ni IP del jugador; 035)
do $$
declare
  v_cols text;
begin
  select string_agg(quote_ident(column_name), ', ' order by ordinal_position) into v_cols
    from information_schema.columns
   where table_schema = 'public' and table_name = 'reservas' and column_name not in ('celular_cliente', 'ip');
  execute 'revoke select on public.reservas from anon, authenticated';
  execute format('grant select (%s) on public.reservas to anon, authenticated', v_cols);
end $$;

-- 2. Historial de cada paso del pago (para el admin y las métricas) ---------------------
create table if not exists historial_pago (
  id         bigint generated always as identity primary key,
  reserva_id uuid not null references reservas(id) on delete cascade,
  dueno_id   uuid references usuarios(id) on delete set null,
  evento     text not null check (evento in (
               'aviso', 'rescate', 'tardio', 'tardio_llego', 'tardio_no_llego',
               'rechazo', 'deshacer', 'reclamo', 'acepta', 'mantiene', 'sin_respuesta_jugador',
               'monto_incompleto', 'diferencia', 'sin_completar',
               'confirmada', 'pago_falso', 'resuelto_pagado', 'resuelto_no_pagado')),
  creado_en  timestamptz not null default now()
);
create index if not exists historial_pago_dueno_idx on historial_pago (dueno_id, evento, creado_en);
create index if not exists historial_pago_reserva_idx on historial_pago (reserva_id, creado_en);
alter table historial_pago enable row level security;
revoke all on historial_pago from anon, authenticated;
comment on table historial_pago is 'Cada paso del pago de una reserva (aviso, "No me llegó", reclamo, confirmación…). Solo lo lee el admin.';

create or replace function anotar_evento_pago(p_reserva uuid, p_evento text) returns void
language sql security definer set search_path = public as $$
  insert into historial_pago (reserva_id, dueno_id, evento)
  select r.id, c.dueno_id, p_evento from reservas r join canchas c on c.id = r.cancha_id where r.id = p_reserva;
$$;
revoke execute on function anotar_evento_pago(uuid, text) from public, anon, authenticated;

-- Lo que se puede deducir del cambio de la fila se anota solo (también cuando el dueño
-- confirma desde la app con un update directo)
create or replace function anotar_historial_pago() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.cliente_id is null or new.creada_por_dueno then return null; end if;
  if old.pago_avisado_en is null and new.pago_avisado_en is not null then
    perform anotar_evento_pago(new.id, case when old.estado = 'expirada' or old.expira_en < now() then 'rescate' else 'aviso' end);
  end if;
  if old.pago_tardio_en is null and new.pago_tardio_en is not null then perform anotar_evento_pago(new.id, 'tardio'); end if;
  if old.pago_tardio in ('esperando', 'no_llego') and new.pago_tardio = 'llego' then perform anotar_evento_pago(new.id, 'tardio_llego'); end if;
  if old.pago_tardio = 'esperando' and new.pago_tardio = 'no_llego' then perform anotar_evento_pago(new.id, 'tardio_no_llego'); end if;
  if old.rechazo_en is null and new.rechazo_en is not null then perform anotar_evento_pago(new.id, 'rechazo'); end if;
  if old.rechazo_en is not null and new.rechazo_en is null and new.estado = 'pendiente' then
    perform anotar_evento_pago(new.id, 'deshacer');
  end if;
  if old.reclamo_en is null and new.reclamo_en is not null then perform anotar_evento_pago(new.id, 'reclamo'); end if;
  if old.rechazo_mantenido_en is null and new.rechazo_mantenido_en is not null then perform anotar_evento_pago(new.id, 'mantiene'); end if;
  if old.monto_recibido is null and new.monto_recibido is not null then perform anotar_evento_pago(new.id, 'monto_incompleto'); end if;
  if old.diferencia_avisada_en is null and new.diferencia_avisada_en is not null then perform anotar_evento_pago(new.id, 'diferencia'); end if;
  if old.estado = 'pendiente' and new.estado = 'confirmada' and new.pago_avisado_en is not null then
    perform anotar_evento_pago(new.id, 'confirmada');
    -- Si el pago estaba en manos de EasyFut y el dueño lo encontró, el caso se cierra solo
    if new.rechazo_mantenido_en is not null then
      update casos set estado = 'cerrado', cerrado_en = now()
       where reserva_id = new.id and motivo = 'pago' and estado = 'abierto';
    end if;
  end if;
  if old.pago_rechazado_en is null and new.pago_rechazado_en is not null then perform anotar_evento_pago(new.id, 'pago_falso'); end if;
  return null;
end $$;
drop trigger if exists historial_pago on reservas;
create trigger historial_pago after update on reservas
  for each row
  when (old.estado is distinct from new.estado
        or old.pago_avisado_en is distinct from new.pago_avisado_en
        or old.pago_rechazado_en is distinct from new.pago_rechazado_en
        or old.rechazo_en is distinct from new.rechazo_en
        or old.reclamo_en is distinct from new.reclamo_en
        or old.rechazo_mantenido_en is distinct from new.rechazo_mantenido_en
        or old.monto_recibido is distinct from new.monto_recibido
        or old.diferencia_avisada_en is distinct from new.diferencia_avisada_en
        or old.pago_tardio is distinct from new.pago_tardio
        or old.pago_tardio_en is distinct from new.pago_tardio_en)
  execute function anotar_historial_pago();

-- 3. Devoluciones por pagos (pago tardío, monto incompleto, pago confirmado por EasyFut) --
do $$
declare
  v text;
begin
  for v in select conname from pg_constraint
            where conrelid = 'public.devoluciones'::regclass and contype = 'c'
              and pg_get_constraintdef(oid) ilike '%motivo%'
  loop
    execute format('alter table public.devoluciones drop constraint %I', v);
  end loop;
end $$;
alter table devoluciones add constraint devoluciones_motivo_check
  check (motivo in ('cierre', 'cancha', 'jugador', 'pago'));

-- Anota que el dueño debe devolver p_monto (100 % de lo que pagó el jugador). Si ya había
-- una devolución sin hacer por menos, se sube al monto nuevo.
create or replace function anotar_devolucion_pago(p_reserva uuid, p_monto numeric) returns void
language plpgsql security definer set search_path = public as $$
declare
  v reservas%rowtype;
  v_dueno uuid;
begin
  if coalesce(p_monto, 0) <= 0 then return; end if;
  select * into v from reservas where id = p_reserva;
  if not found or v.cliente_id is null then return; end if;
  select dueno_id into v_dueno from canchas where id = v.cancha_id;
  insert into devoluciones (reserva_id, dueno_id, cliente_id, monto, porcentaje, motivo)
  values (v.id, v_dueno, v.cliente_id, round(p_monto, 2), 100, 'pago')
  on conflict (reserva_id) do update
    set monto = greatest(devoluciones.monto, excluded.monto)
    where devoluciones.devuelta_en is null and devoluciones.resuelta_en is null;
end $$;
revoke execute on function anotar_devolucion_pago(uuid, numeric) from public, anon, authenticated;

-- 4. Plazos ---------------------------------------------------------------------------------
-- Plazo del dueño para responder: 2 h, como máximo 1 h antes del partido, mínimo 15 minutos
create or replace function plazo_respuesta(p_inicio timestamptz) returns timestamptz
language sql stable as $$
  select greatest(least(now() + interval '2 hours', p_inicio - interval '1 hour'), now() + interval '15 minutes');
$$;

-- Cierra una reserva pendiente cuyo plazo (expira_en) ya pasó, con el resultado que toca:
--   · en revisión y el jugador no respondió → cancelada con marca de pago falso
--   · faltaba completar el pago y no lo hizo  → cancelada (sin marca) y se le devuelve lo pagado
--   · lo demás (10 minutos sin pagar, efectivo sin confirmar) → expirada, como siempre
create or replace function cerrar_si_vencio(p_id uuid) returns text
language plpgsql security definer set search_path = public as $$
declare
  v reservas%rowtype;
begin
  select * into v from reservas where id = p_id for update;
  if not found or v.estado <> 'pendiente' or v.expira_en is null or v.expira_en >= now() then return null; end if;

  if v.rechazo_en is not null and v.reclamo_en is null then
    -- marcar_pago_rechazado pone la marca de pago falso
    update reservas
       set estado = 'cancelada', expira_en = null,
           motivo_cancelacion = 'No respondió cuando el dueño dijo que no le llegó el pago'
     where id = v.id;
    perform anotar_evento_pago(v.id, 'sin_respuesta_jugador');
    perform anotar_devolucion_pago(v.id, v.monto_recibido);
    return 'pago_falso';
  elsif v.monto_recibido is not null and v.diferencia_avisada_en is null then
    perform set_config('easyfut.cancelacion_dueno', '1', true);
    update reservas
       set estado = 'cancelada', expira_en = null, motivo_cancelacion = 'No completó el pago a tiempo'
     where id = v.id;
    perform set_config('easyfut.cancelacion_dueno', '', true);
    perform anotar_evento_pago(v.id, 'sin_completar');
    perform anotar_devolucion_pago(v.id, v.monto_recibido);
    return 'sin_completar';
  end if;
  update reservas set estado = 'expirada' where id = v.id;
  return 'expirada';
end $$;
revoke execute on function cerrar_si_vencio(uuid) from public, anon, authenticated;

-- Antes de guardar una reserva nueva, las pendientes vencidas que se crucen se cierran
-- (siempre en el mismo orden, por id, para que dos reservas a la vez no se traben). Primero se
-- toma el candado del número del jugador, como en avisar_pago: así los dos piden los candados
-- en el mismo orden y no se bloquean entre sí (tomarlo de nuevo después no hace nada).
create or replace function liberar_pendientes_vencidas() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
begin
  if new.celular_cliente ~ '^9[0-9]{8}$' then
    perform pg_advisory_xact_lock(hashtext('reserva:' || new.celular_cliente));
  end if;
  for v_id in
    select r.id from reservas r
     where r.cancha_id = new.cancha_id
       and r.estado = 'pendiente'
       and r.expira_en < now()
       and tstzrange(r.inicio, r.fin, '[)') && tstzrange(new.inicio, new.fin, '[)')
     order by r.id
  loop
    perform cerrar_si_vencio(v_id);
  end loop;
  return new;
end $$;

-- La app pide cerrar lo vencido al abrir una reserva o el panel (no hace falta un reloj).
-- Con código: esa reserva (cualquiera puede: solo aplica lo que el tiempo ya decidió).
-- Sin código: las del dueño (sus canchas) o las del jugador.
create or replace function cerrar_vencidas(p_codigo text default null) returns int
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
  v_n  int := 0;
begin
  if p_codigo is not null then
    select id into v_id from reservas
     where codigo = upper(trim(p_codigo)) and estado = 'pendiente' and expira_en < now();
    if v_id is not null and cerrar_si_vencio(v_id) is not null then v_n := 1; end if;
    return v_n;
  end if;
  if auth.uid() is null then return 0; end if;
  for v_id in
    select r.id from reservas r join canchas c on c.id = r.cancha_id
     where (c.dueno_id = auth.uid() or r.cliente_id = auth.uid())
       and r.estado = 'pendiente' and r.expira_en < now()
     order by r.id
     limit 200
  loop
    if cerrar_si_vencio(v_id) is not null then v_n := v_n + 1; end if;
  end loop;
  return v_n;
end $$;
revoke execute on function cerrar_vencidas(text) from public;
grant execute on function cerrar_vencidas(text) to anon, authenticated;

-- Confirmar: una reserva en revisión o esperando la diferencia se puede confirmar aunque su
-- plazo ya haya pasado (si el dueño encontró el pago, vale). Lo demás vencido, no.
create or replace function validar_confirmacion() returns trigger
language plpgsql as $$
begin
  if old.estado = 'pendiente' and new.estado = 'confirmada'
     and old.expira_en is not null and old.expira_en < now()
     and old.rechazo_en is null and old.monto_recibido is null then
    raise exception 'reserva_vencida';
  end if;
  return new;
end $$;

-- 5. El dueño ya no puede cancelar a mano un pago digital avisado: pasa por "No me llegó" --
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
       or new.celular_cliente is distinct from old.celular_cliente
       -- 038: los datos del pago de un jugador no aplican a una reserva anotada por el dueño
       or (new.operacion_pago, new.responder_antes, new.rechazo_en, new.reclamo_en, new.reclamo_nota,
           new.rechazo_mantenido_en, new.monto_recibido, new.diferencia_avisada_en, new.pago_tardio,
           new.pago_tardio_en)
          is distinct from
          (old.operacion_pago, old.responder_antes, old.rechazo_en, old.reclamo_en, old.reclamo_nota,
           old.rechazo_mantenido_en, old.monto_recibido, old.diferencia_avisada_en, old.pago_tardio,
           old.pago_tardio_en) then
      raise exception 'cambio_no_permitido';
    end if;
    return new;
  end if;

  select array_agg(k) into v_otros
    from jsonb_object_keys(to_jsonb(new)) as k
   where (to_jsonb(new) -> k) is distinct from (to_jsonb(old) -> k)
     and k not in ('estado', 'expira_en', 'whatsapp_cliente');
  if v_otros is not null then raise exception 'cambio_no_permitido'; end if;
  -- El vencimiento solo se puede quitar al confirmar o cancelar (junto con el estado), nunca
  -- moverlo ni quitarlo solo: así no se congela una revisión de 30 minutos ni una diferencia
  if new.expira_en is distinct from old.expira_en
     and (new.expira_en is not null or new.estado is not distinct from old.estado) then
    raise exception 'cambio_no_permitido';
  end if;
  if new.estado is distinct from old.estado
     and not (old.estado = 'pendiente' and new.estado in ('confirmada', 'cancelada')) then
    raise exception 'cambio_no_permitido';
  end if;
  -- 038: un pago por Yape/Plin/banco avisado no se cancela a mano (rechazar_pago)
  if old.estado = 'pendiente' and new.estado = 'cancelada'
     and old.pago_avisado_en is not null and old.medio_pago is distinct from 'efectivo' then
    raise exception 'usar_no_me_llego';
  end if;
  return new;
end $$;

-- Lo que anota el dueño desde la app: tampoco trae datos del pago de un jugador (035 + 038)
create or replace function proteger_reserva_nueva() returns trigger
language plpgsql as $$
begin
  if current_user not in ('authenticated', 'anon') then return new; end if;
  if es_admin() then return new; end if;
  if new.estado not in ('confirmada', 'bloqueo') or new.cliente_id is not null then
    raise exception 'cambio_no_permitido';
  end if;
  new.creada_por_dueno := true;
  new.pago_avisado_en := null;
  new.pago_rechazado_en := null;
  new.cancelada_por_cliente_en := null;
  new.cancelada_por := null;
  new.medio_pago := null;
  new.pagado_en := null;
  new.expira_en := null;
  new.operacion_pago := null;
  new.responder_antes := null;
  new.rechazo_en := null;
  new.reclamo_en := null;
  new.reclamo_nota := null;
  new.rechazo_mantenido_en := null;
  new.monto_recibido := null;
  new.diferencia_avisada_en := null;
  new.pago_tardio := null;
  new.pago_tardio_en := null;
  return new;
end $$;

-- 6. "Ya pagué" con número de operación, plazo del dueño y rescate si avisó tarde ---------
-- Devuelve: avisado | rescatada | tardio | confirmada
-- Errores: sin_sesion, reserva_no_existe, sin_permiso, operacion_invalida, falta_operacion,
--          reserva_vencida, no_aplica
drop function if exists avisar_pago(text);
drop function if exists avisar_pago(text, text);
create function avisar_pago(p_codigo text, p_operacion text default null) returns text
language plpgsql security definer set search_path = public as $$
declare
  v     reservas%rowtype;
  c     canchas%rowtype;
  v_id  uuid;
  v_cel text;
  v_op  text := nullif(upper(regexp_replace(coalesce(p_operacion, ''), '[\s-]', '', 'g')), '');
begin
  -- Avisar un pago exige sesión (como desde la 034)
  if auth.uid() is null then raise exception 'sin_sesion'; end if;
  if v_op is not null and v_op !~ '^[0-9A-Z]{4,20}$' then raise exception 'operacion_invalida'; end if;
  -- Mismo candado por número que al reservar (036), y antes que el de la fila: así un rescate
  -- y una reserva nueva del mismo jugador no se saltan el límite ni se traban entre sí
  select celular_cliente into v_cel from reservas where codigo = upper(trim(p_codigo));
  if v_cel is not null then perform pg_advisory_xact_lock(hashtext('reserva:' || v_cel)); end if;
  select * into v from reservas where codigo = upper(trim(p_codigo)) for update;
  if not found then raise exception 'reserva_no_existe'; end if;
  if v.cliente_id is not null and v.cliente_id is distinct from auth.uid() then
    raise exception 'sin_permiso';
  end if;
  if v.estado = 'confirmada' then return 'confirmada'; end if;

  -- Ya avisó: solo se puede agregar el número de operación si faltaba
  if v.estado = 'pendiente' and v.pago_avisado_en is not null then
    if v_op is not null and v.operacion_pago is null and v.medio_pago is distinct from 'efectivo' then
      update reservas set operacion_pago = v_op where id = v.id;
    end if;
    return 'avisado';
  end if;
  if v.pago_tardio is not null then return 'tardio'; end if;
  if v.creada_por_dueno or v.estado not in ('pendiente', 'expirada') then raise exception 'no_aplica'; end if;

  -- A tiempo
  if v.estado = 'pendiente' and (v.expira_en is null or v.expira_en >= now()) then
    -- Digital: ya no vence (el dueño tiene plazo para responder). Efectivo: el dueño confirma
    -- en 12 h o hasta 1 h antes del partido (mínimo 15 minutos); si no, el horario se libera.
    update reservas
       set pago_avisado_en = now(),
           operacion_pago = case when v.medio_pago = 'efectivo' then null else coalesce(v_op, v.operacion_pago) end,
           expira_en = case when v.medio_pago = 'efectivo'
                            then greatest(least(now() + interval '12 hours', v.inicio - interval '1 hour'),
                                          now() + interval '15 minutes')
                       end,
           responder_antes = case when v.medio_pago is distinct from 'efectivo' then plazo_respuesta(v.inicio) end
     where id = v.id;
    return 'avisado';
  end if;

  -- Tarde. En efectivo no se pagó nada: solo venció. Y no se rescata algo de hace más de un día.
  if v.medio_pago = 'efectivo'
     or coalesce(v.expira_en, v.created_at + interval '10 minutes') < now() - interval '24 hours' then
    raise exception 'reserva_vencida';
  end if;
  -- Avisar tarde exige el número de operación: así no sirve para guardar horarios sin pagar
  if v_op is null and v.operacion_pago is null then raise exception 'falta_operacion'; end if;

  -- ¿Se puede rescatar? El partido no empezó, la cancha sigue activa y abierta ese día, y el
  -- jugador cumple lo mismo que al reservar: sin suspensión ni bloqueo y máximo 2 sin confirmar.
  -- Si no, queda como pago tardío (y si el dueño lo recibió, lo devuelve).
  select * into c from canchas where id = v.cancha_id;
  if c.activa and v.inicio > now() + interval '15 minutes'
     and saldo_de(c.dueno_id) >= (select precio_reserva from ajustes_easyfut where id = 1)
     and not cancha_cerrada(v.cancha_id, (v.inicio at time zone 'America/Lima')::date)
     and not exists (select 1 from usuarios u where u.id = v.cliente_id and u.suspendida_en is not null)
     and not exists (select 1 from clientes_bloqueados b
                      where b.celular = v.celular_cliente
                        and (b.dueno_id is null or b.dueno_id = c.dueno_id)
                        and (b.hasta is null or b.hasta > now()))
     and (select count(*) from reservas r where r.celular_cliente = v.celular_cliente and reserva_viva(r)) < 2 then
    -- Otras pendientes vencidas que se crucen se cierran primero (como al reservar, por id)
    for v_id in
      select r.id from reservas r
       where r.cancha_id = v.cancha_id and r.id <> v.id
         and r.estado = 'pendiente' and r.expira_en < now()
         and tstzrange(r.inicio, r.fin, '[)') && tstzrange(v.inicio, v.fin, '[)')
       order by r.id
    loop
      perform cerrar_si_vencio(v_id);
    end loop;
    begin
      update reservas
         set estado = 'pendiente', pago_avisado_en = now(), expira_en = null,
             operacion_pago = coalesce(v_op, v.operacion_pago), responder_antes = plazo_respuesta(v.inicio)
       where id = v.id;
      return 'rescatada';
    exception when exclusion_violation then
      null; -- otro jugador ya tomó el horario
    end;
  end if;

  -- El horario ya no está: queda anotado para que el dueño diga si le llegó (y lo devuelva)
  update reservas
     set estado = 'expirada', pago_tardio = 'esperando', pago_tardio_en = now(),
         operacion_pago = coalesce(v_op, v.operacion_pago)
   where id = v.id;
  return 'tardio';
end $$;
revoke execute on function avisar_pago(text, text) from public, anon;
grant execute on function avisar_pago(text, text) to authenticated;

-- 7. El dueño: "No me llegó", "Deshacer", "Llegó otro monto" y pago tardío ----------------
-- ¿Quien llama es el dueño de la cancha de esta reserva (o el admin)?
create or replace function es_dueno_de_reserva(p_reserva uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select (c.dueno_id = auth.uid() and es_dueno()) or es_admin()
                     from reservas r join canchas c on c.id = r.cancha_id where r.id = p_reserva), false);
$$;
revoke execute on function es_dueno_de_reserva(uuid) from public, anon, authenticated;

-- "No me llegó". La primera vez: 30 minutos en revisión. Si el jugador ya respondió
-- "Sí pagué": se abre un caso para EasyFut.
-- Si la cuenta del jugador ya no existe, se cancela sin más (no hay a quién preguntar).
-- Devuelve: revision | caso | cancelada
-- Errores: sin_sesion, reserva_no_existe, sin_permiso, no_aplica, esperando_diferencia, ya_en_easyfut
create or replace function rechazar_pago(p_codigo text) returns text
language plpgsql security definer set search_path = public as $$
declare
  v      reservas%rowtype;
  v_due  uuid;
  v_caso uuid;
begin
  if auth.uid() is null then raise exception 'sin_sesion'; end if;
  select * into v from reservas where codigo = upper(trim(p_codigo)) for update;
  if not found then raise exception 'reserva_no_existe'; end if;
  if not es_dueno_de_reserva(v.id) then raise exception 'sin_permiso'; end if;
  if v.estado <> 'pendiente' or v.pago_avisado_en is null or v.medio_pago = 'efectivo' then
    raise exception 'no_aplica';
  end if;
  if v.cliente_id is null then
    perform set_config('easyfut.cancelacion_dueno', '1', true);
    update reservas
       set estado = 'cancelada', expira_en = null, motivo_cancelacion = 'La cuenta del jugador ya no existe'
     where id = v.id;
    perform set_config('easyfut.cancelacion_dueno', '', true);
    return 'cancelada';
  end if;
  if v.rechazo_mantenido_en is not null then raise exception 'ya_en_easyfut'; end if;

  if v.reclamo_en is not null then
    update reservas set rechazo_mantenido_en = now(), responder_antes = null where id = v.id;
    select dueno_id into v_due from canchas where id = v.cancha_id;
    insert into casos (reserva_id, dueno_id, cliente_id, abierto_por, motivo)
    values (v.id, v_due, v.cliente_id, 'dueno', 'pago')
    on conflict (reserva_id) do update set estado = 'abierto', cerrado_en = null
    returning id into v_caso;
    insert into mensajes_caso (caso_id, lado, autor_id, motivo, texto) values
      (v_caso, 'dueno', auth.uid(), 'pago',
       'Revisé de nuevo y el pago de la reserva ' || v.codigo || ' no me llegó.'),
      (v_caso, 'cliente', v.cliente_id, 'pago',
       'Sí pagué la reserva ' || v.codigo || '.'
       || coalesce(' Número de operación: ' || v.operacion_pago || '.', '')
       || coalesce(' ' || v.reclamo_nota, ''));
    return 'caso';
  end if;
  if v.rechazo_en is not null then return 'revision'; end if;
  if v.monto_recibido is not null and v.diferencia_avisada_en is null then raise exception 'esperando_diferencia'; end if;

  -- (responder_antes se conserva: si deshace, su plazo original sigue corriendo)
  update reservas
     set rechazo_en = now(), expira_en = now() + interval '30 minutes'
   where id = v.id;
  return 'revision';
end $$;
revoke execute on function rechazar_pago(text) from public, anon;
grant execute on function rechazar_pago(text) to authenticated;

-- "Sí me llegó": confirma la reserva de un jugador (también en revisión, con reclamo, con la
-- diferencia pagada o en manos de EasyFut: si el dueño encontró el pago, vale).
-- Errores: sin_sesion, reserva_no_existe, sin_permiso, no_aplica, reserva_vencida
create or replace function confirmar_pago(p_codigo text) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v reservas%rowtype;
begin
  if auth.uid() is null then raise exception 'sin_sesion'; end if;
  select * into v from reservas where codigo = upper(trim(p_codigo)) for update;
  if not found then raise exception 'reserva_no_existe'; end if;
  if not es_dueno_de_reserva(v.id) then raise exception 'sin_permiso'; end if;
  if v.estado = 'confirmada' then return true; end if;
  if v.estado <> 'pendiente' or v.cliente_id is null then raise exception 'no_aplica'; end if;
  -- validar_confirmacion decide si ya venció (reserva_vencida)
  update reservas set estado = 'confirmada', expira_en = null where id = v.id;
  update casos set estado = 'cerrado', cerrado_en = now()
   where reserva_id = v.id and motivo = 'pago' and estado = 'abierto';
  return true;
end $$;
revoke execute on function confirmar_pago(text) from public, anon;
grant execute on function confirmar_pago(text) to authenticated;

-- "Deshacer" un "No me llegó" mientras el jugador no respondió. Una sola vez por reserva, y
-- el plazo para responder sigue siendo el original (no se reinicia).
-- Errores: sin_sesion, reserva_no_existe, sin_permiso, no_aplica, ya_deshecho, reserva_vencida
create or replace function deshacer_rechazo(p_codigo text) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v reservas%rowtype;
begin
  if auth.uid() is null then raise exception 'sin_sesion'; end if;
  select * into v from reservas where codigo = upper(trim(p_codigo)) for update;
  if not found then raise exception 'reserva_no_existe'; end if;
  if not es_dueno_de_reserva(v.id) then raise exception 'sin_permiso'; end if;
  if v.estado <> 'pendiente' or v.rechazo_en is null or v.reclamo_en is not null then raise exception 'no_aplica'; end if;
  if exists (select 1 from historial_pago h where h.reserva_id = v.id and h.evento = 'deshacer') then
    raise exception 'ya_deshecho';
  end if;
  -- Si los 30 minutos ya pasaron sin respuesta, ya no se deshace (cerrar_vencidas la cierra)
  if v.expira_en is not null and v.expira_en < now() then raise exception 'reserva_vencida'; end if;
  update reservas
     set rechazo_en = null, expira_en = null, responder_antes = coalesce(v.responder_antes, plazo_respuesta(v.inicio))
   where id = v.id;
  return true;
end $$;
revoke execute on function deshacer_rechazo(text) from public, anon;
grant execute on function deshacer_rechazo(text) to authenticated;

-- "Llegó otro monto": el jugador tiene 15 minutos para completar la diferencia
-- Errores: sin_sesion, reserva_no_existe, sin_permiso, no_aplica, monto_invalido
create or replace function pago_incompleto(p_codigo text, p_recibido numeric) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v reservas%rowtype;
begin
  if auth.uid() is null then raise exception 'sin_sesion'; end if;
  select * into v from reservas where codigo = upper(trim(p_codigo)) for update;
  if not found then raise exception 'reserva_no_existe'; end if;
  if not es_dueno_de_reserva(v.id) then raise exception 'sin_permiso'; end if;
  if v.estado <> 'pendiente' or v.pago_avisado_en is null or v.medio_pago = 'efectivo' or v.cliente_id is null
     or v.rechazo_en is not null or v.monto_recibido is not null then
    raise exception 'no_aplica';
  end if;
  if p_recibido is null or round(p_recibido, 2) <= 0 or round(p_recibido, 2) >= v.monto then
    raise exception 'monto_invalido';
  end if;
  update reservas
     set monto_recibido = round(p_recibido, 2), expira_en = now() + interval '15 minutes', responder_antes = null
   where id = v.id;
  return true;
end $$;
revoke execute on function pago_incompleto(text, numeric) from public, anon;
grant execute on function pago_incompleto(text, numeric) to authenticated;

-- Pago tardío: ¿le llegó al dueño? Si llegó, lo devuelve completo (48 h). EasyFut también
-- puede corregir un "no llegó" si el jugador demuestra que pagó.
-- Errores: sin_sesion, reserva_no_existe, sin_permiso, no_aplica
create or replace function responder_pago_tardio(p_codigo text, p_llego boolean) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v reservas%rowtype;
begin
  if auth.uid() is null then raise exception 'sin_sesion'; end if;
  select * into v from reservas where codigo = upper(trim(p_codigo)) for update;
  if not found then raise exception 'reserva_no_existe'; end if;
  if not es_dueno_de_reserva(v.id) then raise exception 'sin_permiso'; end if;
  if p_llego is null
     or not (v.pago_tardio = 'esperando' or (es_admin() and v.pago_tardio = 'no_llego' and p_llego)) then
    raise exception 'no_aplica';
  end if;
  update reservas set pago_tardio = case when p_llego then 'llego' else 'no_llego' end where id = v.id;
  if p_llego then perform anotar_devolucion_pago(v.id, v.monto); end if;
  return true;
end $$;
revoke execute on function responder_pago_tardio(text, boolean) from public, anon;
grant execute on function responder_pago_tardio(text, boolean) to authenticated;

-- 8. El jugador responde ---------------------------------------------------------------------
-- A un "No me llegó": "Sí pagué" (p_pague = true, con número de operación o nota) o
-- "Tienes razón" (p_pague = false: se cancela con la marca de pago falso).
-- Devuelve: reclamo | cancelada
-- Errores: sin_sesion, reserva_no_existe, sin_permiso, no_aplica, reserva_vencida,
--          operacion_invalida, texto_invalido
create or replace function responder_rechazo(p_codigo text, p_pague boolean,
                                             p_operacion text default null, p_nota text default null)
returns text
language plpgsql security definer set search_path = public as $$
declare
  v      reservas%rowtype;
  v_op   text := nullif(upper(regexp_replace(coalesce(p_operacion, ''), '[\s-]', '', 'g')), '');
  v_nota text := nullif(trim(coalesce(p_nota, '')), '');
begin
  if auth.uid() is null then raise exception 'sin_sesion'; end if;
  select * into v from reservas where codigo = upper(trim(p_codigo)) for update;
  if not found then raise exception 'reserva_no_existe'; end if;
  if v.cliente_id is distinct from auth.uid() then raise exception 'sin_permiso'; end if;
  if v.estado <> 'pendiente' or v.rechazo_en is null or p_pague is null then raise exception 'no_aplica'; end if;
  if v.reclamo_en is not null then return 'reclamo'; end if;
  if v.expira_en < now() then raise exception 'reserva_vencida'; end if;

  if p_pague then
    if v_op is not null and v_op !~ '^[0-9A-Z]{4,20}$' then raise exception 'operacion_invalida'; end if;
    if v_nota is not null and char_length(v_nota) > 300 then raise exception 'texto_invalido'; end if;
    if v_op is null and v_nota is null and v.operacion_pago is null then raise exception 'falta_prueba'; end if;
    update reservas
       set reclamo_en = now(), reclamo_nota = v_nota, operacion_pago = coalesce(v_op, v.operacion_pago),
           expira_en = null, responder_antes = plazo_respuesta(v.inicio)
     where id = v.id;
    return 'reclamo';
  end if;

  -- "Tienes razón": marcar_pago_rechazado pone la marca de pago falso
  update reservas
     set estado = 'cancelada', expira_en = null,
         motivo_cancelacion = 'El jugador confirmó que el pago no se hizo'
   where id = v.id;
  perform anotar_evento_pago(v.id, 'acepta');
  perform anotar_devolucion_pago(v.id, v.monto_recibido);
  return 'cancelada';
end $$;
revoke execute on function responder_rechazo(text, boolean, text, text) from public, anon;
grant execute on function responder_rechazo(text, boolean, text, text) to authenticated;

-- A un "Llegó otro monto": "Ya pagué la diferencia" (true) o "Prefiero que me devuelvan" (false)
-- Devuelve: avisado | cancelada
-- Errores: sin_sesion, reserva_no_existe, sin_permiso, no_aplica, reserva_vencida
create or replace function responder_monto(p_codigo text, p_completo boolean) returns text
language plpgsql security definer set search_path = public as $$
declare
  v reservas%rowtype;
begin
  if auth.uid() is null then raise exception 'sin_sesion'; end if;
  select * into v from reservas where codigo = upper(trim(p_codigo)) for update;
  if not found then raise exception 'reserva_no_existe'; end if;
  if v.cliente_id is distinct from auth.uid() then raise exception 'sin_permiso'; end if;
  if v.estado <> 'pendiente' or v.monto_recibido is null or p_completo is null then raise exception 'no_aplica'; end if;
  if v.diferencia_avisada_en is not null then return 'avisado'; end if;
  if v.rechazo_mantenido_en is not null then raise exception 'no_aplica'; end if;
  if v.expira_en < now() then raise exception 'reserva_vencida'; end if;

  if p_completo then
    update reservas
       set diferencia_avisada_en = now(), expira_en = null, responder_antes = plazo_respuesta(v.inicio)
     where id = v.id;
    return 'avisado';
  end if;

  perform set_config('easyfut.cancelacion_dueno', '1', true);
  update reservas
     set estado = 'cancelada', expira_en = null,
         motivo_cancelacion = 'El jugador prefirió que le devuelvan lo que pagó'
   where id = v.id;
  perform set_config('easyfut.cancelacion_dueno', '', true);
  perform anotar_evento_pago(v.id, 'sin_completar');
  perform anotar_devolucion_pago(v.id, v.monto_recibido);
  return 'cancelada';
end $$;
revoke execute on function responder_monto(text, boolean) from public, anon;
grant execute on function responder_monto(text, boolean) to authenticated;

-- A un "Llegó otro monto": "Pagué todo". El dueño ya dijo cuánto le llegó, así que no se le
-- vuelve a preguntar: pasa directo a EasyFut (caso abierto), que decide quién tiene razón.
-- Devuelve: disputa
-- Errores: sin_sesion, reserva_no_existe, sin_permiso, no_aplica, reserva_vencida,
--          operacion_invalida, texto_invalido, falta_prueba
create or replace function reclamar_monto(p_codigo text, p_operacion text default null, p_nota text default null)
returns text
language plpgsql security definer set search_path = public as $$
declare
  v      reservas%rowtype;
  v_due  uuid;
  v_caso uuid;
  v_op   text := nullif(upper(regexp_replace(coalesce(p_operacion, ''), '[\s-]', '', 'g')), '');
  v_nota text := nullif(trim(coalesce(p_nota, '')), '');
begin
  if auth.uid() is null then raise exception 'sin_sesion'; end if;
  select * into v from reservas where codigo = upper(trim(p_codigo)) for update;
  if not found then raise exception 'reserva_no_existe'; end if;
  if v.cliente_id is distinct from auth.uid() then raise exception 'sin_permiso'; end if;
  if v.estado <> 'pendiente' or v.monto_recibido is null or v.diferencia_avisada_en is not null then
    raise exception 'no_aplica';
  end if;
  if v.rechazo_mantenido_en is not null then return 'disputa'; end if;
  if v.expira_en < now() then raise exception 'reserva_vencida'; end if;
  if v_op is not null and v_op !~ '^[0-9A-Z]{4,20}$' then raise exception 'operacion_invalida'; end if;
  if v_nota is not null and char_length(v_nota) > 300 then raise exception 'texto_invalido'; end if;
  if v_op is null and v_nota is null and v.operacion_pago is null then raise exception 'falta_prueba'; end if;

  update reservas
     set reclamo_en = now(), reclamo_nota = v_nota, operacion_pago = coalesce(v_op, v.operacion_pago),
         rechazo_mantenido_en = now(), expira_en = null, responder_antes = null
   where id = v.id;
  select dueno_id into v_due from canchas where id = v.cancha_id;
  insert into casos (reserva_id, dueno_id, cliente_id, abierto_por, motivo)
  values (v.id, v_due, v.cliente_id, 'cliente', 'pago')
  on conflict (reserva_id) do update set estado = 'abierto', cerrado_en = null
  returning id into v_caso;
  insert into mensajes_caso (caso_id, lado, autor_id, motivo, texto) values
    (v_caso, 'dueno', v_due, 'pago',
     'De la reserva ' || v.codigo || ' me llegaron S/ ' || to_char(v.monto_recibido, 'FM999990.00')
     || ' de S/ ' || to_char(v.monto, 'FM999990.00') || '.'),
    (v_caso, 'cliente', v.cliente_id, 'pago',
     'Pagué los S/ ' || to_char(v.monto, 'FM999990.00') || ' completos de la reserva ' || v.codigo || '.'
     || coalesce(' Número de operación: ' || coalesce(v_op, v.operacion_pago) || '.', '')
     || coalesce(' ' || v_nota, ''));
  return 'disputa';
end $$;
revoke execute on function reclamar_monto(text, text, text) from public, anon;
grant execute on function reclamar_monto(text, text, text) to authenticated;

-- 9. EasyFut decide un pago en disputa (o corrige una marca de pago falso) -------------------
-- p_pagado = true: el jugador sí pagó → se confirma si el partido no empezó; si ya empezó (o la
--   reserva ya estaba cancelada), se quita la marca y el dueño devuelve el 100 %.
-- p_pagado = false: no pagó → se cancela con la marca de pago falso.
-- p_pagado = false con un monto recibido (el jugador reclamó "Pagué todo"): se cancela sin
--   marca y el dueño devuelve lo que le llegó.
-- Devuelve: confirmada | devolucion | pago_falso
-- Errores: sin_permiso, reserva_no_existe, no_aplica, devolucion_ya_cerrada
create or replace function admin_resolver_pago(p_codigo text, p_pagado boolean) returns text
language plpgsql security definer set search_path = public as $$
declare
  v     reservas%rowtype;
  v_res text;
begin
  if not es_admin() then raise exception 'sin_permiso'; end if;
  if p_pagado is null then raise exception 'no_aplica'; end if;
  select * into v from reservas where codigo = upper(trim(p_codigo)) for update;
  if not found then raise exception 'reserva_no_existe'; end if;
  if v.cliente_id is null or v.medio_pago = 'efectivo' then raise exception 'no_aplica'; end if;
  -- Si ya se cerró una devolución por menos (lo que había llegado), no se puede subir sola:
  -- EasyFut lo arregla a mano con el dueño
  if p_pagado and exists (select 1 from devoluciones d
                           where d.reserva_id = v.id and (d.devuelta_en is not null or d.resuelta_en is not null)
                             and d.monto < v.monto) then
    raise exception 'devolucion_ya_cerrada';
  end if;

  if v.estado = 'pendiente' and v.pago_avisado_en is not null then
    if p_pagado and v.inicio > now() then
      update reservas set estado = 'confirmada', expira_en = null where id = v.id;
      v_res := 'confirmada';
    elsif p_pagado then
      perform set_config('easyfut.cancelacion_dueno', '1', true);
      update reservas
         set estado = 'cancelada', expira_en = null, cancelada_por = 'cancha',
             motivo_cancelacion = 'EasyFut confirmó tu pago, pero ya había pasado la hora del partido'
       where id = v.id;
      perform set_config('easyfut.cancelacion_dueno', '', true);
      perform anotar_devolucion_pago(v.id, v.monto);
      v_res := 'devolucion';
    elsif v.monto_recibido is not null then
      -- Llegó una parte (el jugador decía que pagó todo): se cancela SIN marca de pago falso
      -- y el dueño devuelve lo que sí le llegó
      perform set_config('easyfut.cancelacion_dueno', '1', true);
      update reservas
         set estado = 'cancelada', expira_en = null,
             motivo_cancelacion = 'EasyFut revisó el caso: no llegó el pago completo'
       where id = v.id;
      perform set_config('easyfut.cancelacion_dueno', '', true);
      perform anotar_devolucion_pago(v.id, v.monto_recibido);
      v_res := 'devolucion';
    else
      update reservas
         set estado = 'cancelada', expira_en = null, motivo_cancelacion = 'EasyFut revisó el caso: el pago no llegó'
       where id = v.id;
      v_res := 'pago_falso';
    end if;
  elsif v.estado = 'cancelada' and v.pago_rechazado_en is not null then
    if p_pagado then
      update reservas
         set pago_rechazado_en = null, cancelada_por = 'cancha',
             motivo_cancelacion = 'EasyFut confirmó tu pago: el dueño te devuelve el 100 %'
       where id = v.id;
      perform anotar_devolucion_pago(v.id, v.monto);
      v_res := 'devolucion';
    else
      v_res := 'pago_falso';
    end if;
  else
    raise exception 'no_aplica';
  end if;

  perform anotar_evento_pago(v.id, case when p_pagado then 'resuelto_pagado' else 'resuelto_no_pagado' end);
  update casos set estado = 'cerrado', cerrado_en = now() where reserva_id = v.id and estado = 'abierto';
  return v_res;
end $$;
revoke execute on function admin_resolver_pago(text, boolean) from public, anon;
grant execute on function admin_resolver_pago(text, boolean) to authenticated;

-- Admin: pagos que necesitan a EasyFut
--   sin_respuesta: el dueño no respondió a tiempo un pago avisado
--   reclamo:       el jugador dijo "Sí pagué" y el dueño no respondió a tiempo
--   disputa:       el dueño mantuvo el "No me llegó" después del reclamo
--   tardio:        un pago tardío sin respuesta del dueño por más de 2 horas
--   tardio_reclamo: el dueño dijo que el pago tardío no llegó y el jugador lo reportó
--   marca:         pago falso (últimos 30 días) que el jugador reportó en un caso abierto
create or replace function admin_pagos_en_disputa()
returns table (codigo text, cancha text, inicio timestamptz, monto numeric, monto_recibido numeric,
               medio_pago text, operacion_pago text, situacion text,
               dueno_id uuid, dueno_nombre text, dueno_celular text,
               jugador_nombre text, jugador_celular text,
               pago_avisado_en timestamptz, responder_antes timestamptz, rechazo_en timestamptz,
               reclamo_en timestamptz, reclamo_nota text, estado text, caso_id uuid)
language plpgsql stable security definer set search_path = public as $$
begin
  if not es_admin() then raise exception 'sin_permiso'; end if;
  return query
  select r.codigo, c.nombre, r.inicio, r.monto, r.monto_recibido, r.medio_pago, r.operacion_pago, x.situacion,
         c.dueno_id, du.nombre, coalesce(du.celular_verificado, du.celular),
         coalesce(cu.nombre, r.nombre_cliente), coalesce(cu.celular_verificado, cu.celular, r.celular_cliente),
         r.pago_avisado_en, r.responder_antes, r.rechazo_en, r.reclamo_en, r.reclamo_nota, r.estado,
         (select k.id from casos k where k.reserva_id = r.id)
  from reservas r
  join canchas c on c.id = r.cancha_id
  left join usuarios du on du.id = c.dueno_id
  left join usuarios cu on cu.id = r.cliente_id
  cross join lateral (
    select case
      when r.estado = 'pendiente' and r.rechazo_mantenido_en is not null then 'disputa'
      when r.estado = 'pendiente' and r.reclamo_en is not null and r.responder_antes < now() then 'reclamo'
      when r.estado = 'pendiente' and r.pago_avisado_en is not null and r.medio_pago is distinct from 'efectivo'
           and r.rechazo_en is null and r.responder_antes < now()
           and (r.monto_recibido is null or r.diferencia_avisada_en is not null) then 'sin_respuesta'
      when r.pago_tardio = 'esperando' and r.pago_tardio_en < now() - interval '2 hours' then 'tardio'
      when r.pago_tardio = 'no_llego' and r.pago_tardio_en > now() - interval '30 days'
           and exists (select 1 from casos k where k.reserva_id = r.id and k.estado = 'abierto') then 'tardio_reclamo'
      when r.estado = 'cancelada' and r.pago_rechazado_en > now() - interval '30 days'
           and exists (select 1 from casos k where k.reserva_id = r.id and k.estado = 'abierto') then 'marca'
    end as situacion
  ) x
  where x.situacion is not null
    and r.cliente_id is not null
    and r.created_at > now() - interval '90 days'
  order by case x.situacion when 'disputa' then 1 when 'reclamo' then 2 when 'sin_respuesta' then 3
                            when 'marca' then 4 when 'tardio_reclamo' then 5 else 6 end,
           r.inicio;
end $$;
revoke execute on function admin_pagos_en_disputa() from public, anon;
grant execute on function admin_pagos_en_disputa() to authenticated;

-- Admin: cómo responde cada dueño los pagos (últimos 30 días)
create or replace function admin_metricas_pago()
returns table (dueno_id uuid, dueno_nombre text, avisos bigint, confirmadas bigint, minutos_respuesta numeric,
               sin_responder_ahora bigint, rechazos bigint, rechazos_revertidos bigint, pagos_falsos bigint)
language plpgsql stable security definer set search_path = public as $$
begin
  if not es_admin() then raise exception 'sin_permiso'; end if;
  return query
  with h as (
    select hp.* from historial_pago hp where hp.creado_en > now() - interval '30 days'
  ), por_dueno as (
    select distinct h.dueno_id from h where h.dueno_id is not null
  )
  select d.dueno_id, u.nombre,
         (select count(*) from h where h.dueno_id = d.dueno_id and h.evento in ('aviso', 'rescate')),
         (select count(*) from h where h.dueno_id = d.dueno_id and h.evento = 'confirmada'),
         (select round(avg(extract(epoch from (r.confirmada_en - r.pago_avisado_en)) / 60)::numeric, 0)
            from reservas r join canchas c on c.id = r.cancha_id
           where c.dueno_id = d.dueno_id and r.estado in ('confirmada', 'no_asistio')
             and r.medio_pago is distinct from 'efectivo'
             and r.confirmada_en > now() - interval '30 days'
             and r.pago_avisado_en is not null and r.confirmada_en >= r.pago_avisado_en),
         (select count(*) from reservas r join canchas c on c.id = r.cancha_id
           where c.dueno_id = d.dueno_id and r.estado = 'pendiente' and r.pago_avisado_en is not null
             and r.medio_pago is distinct from 'efectivo' and r.rechazo_en is null and r.responder_antes < now()),
         (select count(*) from h where h.dueno_id = d.dueno_id and h.evento = 'rechazo'),
         (select count(distinct h1.reserva_id) from h h1
           where h1.dueno_id = d.dueno_id and h1.evento = 'rechazo'
             and exists (select 1 from historial_pago h2
                          where h2.reserva_id = h1.reserva_id and h2.creado_en >= h1.creado_en
                            and h2.evento in ('deshacer', 'confirmada', 'resuelto_pagado'))),
         (select count(*) from h where h.dueno_id = d.dueno_id and h.evento = 'pago_falso')
  from por_dueno d
  left join usuarios u on u.id = d.dueno_id
  order by 8 desc, 6 desc nulls last;
end $$;
revoke execute on function admin_metricas_pago() from public, anon;
grant execute on function admin_metricas_pago() to authenticated;

-- 10. Avisos push de cada paso (al jugador, al dueño o a EasyFut) ---------------------------
-- La app pide el aviso justo después de cada paso; la base decide si de verdad pasó (y hace
-- poco), a quién va y lo manda UNA sola vez por paso. Llamarla de más no sirve para nada.
create table if not exists avisos_push_eventos (
  reserva_id uuid not null references reservas(id) on delete cascade,
  tipo       text not null,
  marca      timestamptz not null,
  enviado_en timestamptz not null default now(),
  primary key (reserva_id, tipo, marca)
);
alter table avisos_push_eventos enable row level security;
revoke all on avisos_push_eventos from anon, authenticated;

create or replace function clave_push_valida(p_clave text) returns boolean
language sql stable security definer set search_path = public, extensions as $$
  select exists (select 1 from secretos_easyfut
                  where clave = 'avisos_push'
                    and huella = encode(extensions.digest(coalesce(p_clave, ''), 'sha256'), 'hex'));
$$;
revoke execute on function clave_push_valida(text) from public, anon, authenticated;

-- Tipos: confirmada, rechazo, monto (al jugador) · reclamo, diferencia, recordatorio, tardio (al dueño)
--        alerta, disputa (a EasyFut)
-- Errores: clave_invalida
create or replace function push_aviso_paso(p_clave text, p_codigo text, p_tipo text)
returns table (push_endpoint text, push_p256dh text, push_auth text, titulo text, cuerpo text, destino text)
language plpgsql security definer set search_path = public, extensions as $$
declare
  r        reservas%rowtype;
  c        canchas%rowtype;
  v_para   text;
  v_marca  timestamptz;
  v_titulo text;
  v_cuerpo text;
  v_url    text;
  v_cuando text;
begin
  if not clave_push_valida(p_clave) then raise exception 'clave_invalida'; end if;
  select * into r from reservas where codigo = upper(trim(p_codigo));
  if not found or r.cliente_id is null then return; end if;
  select * into c from canchas where id = r.cancha_id;
  v_cuando := c.nombre || ' · ' || to_char(r.inicio at time zone 'America/Lima', 'DD/MM HH24:MI');

  if p_tipo = 'confirmada' and r.estado = 'confirmada' and r.confirmada_en > now() - interval '30 minutes' then
    v_para := 'jugador'; v_marca := r.confirmada_en;
    v_titulo := '✅ Tu reserva está confirmada';
    v_cuerpo := v_cuando || '. Ya puedes escribirle al dueño por el chat.';
  elsif p_tipo = 'rechazo' and r.estado = 'pendiente' and r.reclamo_en is null
        and r.rechazo_en > now() - interval '30 minutes' then
    v_para := 'jugador'; v_marca := r.rechazo_en;
    v_titulo := '⚠️ El dueño dice que no le llegó tu pago';
    v_cuerpo := v_cuando || '. Tienes 30 minutos para responder con tu número de operación.';
  elsif p_tipo = 'monto' and r.estado = 'pendiente' and r.monto_recibido is not null
        and r.diferencia_avisada_en is null and r.expira_en > now() then
    v_para := 'jugador'; v_marca := r.expira_en;
    v_titulo := '💸 Falta completar tu pago';
    v_cuerpo := 'Llegaron S/ ' || to_char(r.monto_recibido, 'FM999990.00') || ' de S/ '
                || to_char(r.monto, 'FM999990.00') || '. Tienes 15 minutos para pagar la diferencia.';
  elsif p_tipo = 'reclamo' and r.estado = 'pendiente' and r.rechazo_mantenido_en is null
        and r.reclamo_en > now() - interval '30 minutes' then
    v_para := 'dueno'; v_marca := r.reclamo_en;
    v_titulo := '🔁 El jugador dice que sí pagó';
    v_cuerpo := v_cuando || coalesce(' · Operación ' || r.operacion_pago, '') || '. Búscalo de nuevo en tu cuenta.';
  elsif p_tipo = 'diferencia' and r.estado = 'pendiente'
        and r.diferencia_avisada_en > now() - interval '30 minutes' then
    v_para := 'dueno'; v_marca := r.diferencia_avisada_en;
    v_titulo := '💸 El jugador pagó la diferencia';
    v_cuerpo := v_cuando || '. Revisa tu cuenta y confirma la reserva.';
  elsif p_tipo in ('recordatorio', 'alerta') and r.estado = 'pendiente' and r.pago_avisado_en is not null
        and r.medio_pago is distinct from 'efectivo' and r.rechazo_mantenido_en is null
        and (r.rechazo_en is null or r.reclamo_en is not null)
        and (r.monto_recibido is null or r.diferencia_avisada_en is not null)
        and r.responder_antes < now() - (case when p_tipo = 'alerta' then interval '30 minutes' else interval '0' end)
        and r.inicio > now() - interval '2 hours' then
    v_marca := r.responder_antes;
    if p_tipo = 'recordatorio' then
      v_para := 'dueno';
      v_titulo := '⏰ Un jugador espera que confirmes su pago';
      v_cuerpo := v_cuando || ' · S/ ' || to_char(r.monto, 'FM999990.00') || '. Ya pasó el plazo para responder.';
    else
      v_para := 'admin';
      v_titulo := '🚨 Pago sin respuesta del dueño';
      v_cuerpo := v_cuando || ' · Reserva ' || r.codigo || '.';
    end if;
  elsif p_tipo = 'tardio' and r.pago_tardio = 'esperando' and r.pago_tardio_en > now() - interval '30 minutes' then
    v_para := 'dueno'; v_marca := r.pago_tardio_en;
    v_titulo := '💸 Un jugador pagó cuando el horario ya estaba tomado';
    v_cuerpo := v_cuando || '. Dinos si te llegó: si llegó, se lo devuelves.';
  elsif p_tipo = 'disputa' and r.estado = 'pendiente' and r.rechazo_mantenido_en > now() - interval '30 minutes' then
    v_para := 'admin'; v_marca := r.rechazo_mantenido_en;
    v_titulo := '⚖️ Pago en disputa';
    v_cuerpo := v_cuando || ' · Reserva ' || r.codigo || '.';
  else
    return;
  end if;

  -- Si nadie tiene los avisos activados, el paso no se gasta (se podrá avisar más adelante)
  if not exists (select 1 from suscripciones_push s
                  where (v_para = 'jugador' and s.usuario_id = r.cliente_id)
                     or (v_para = 'dueno' and s.usuario_id = c.dueno_id)
                     or (v_para = 'admin' and s.usuario_id in (select u.id from usuarios u where u.es_admin))) then
    return;
  end if;
  insert into avisos_push_eventos (reserva_id, tipo, marca) values (r.id, p_tipo, v_marca) on conflict do nothing;
  if not found then return; end if;

  v_url := case v_para when 'jugador' then '/r/' || r.codigo when 'dueno' then '/panel' else '/admin' end;
  return query
    select s.endpoint, s.p256dh, s.auth_clave, v_titulo, v_cuerpo, v_url
    from suscripciones_push s
    where (v_para = 'jugador' and s.usuario_id = r.cliente_id)
       or (v_para = 'dueno' and s.usuario_id = c.dueno_id)
       or (v_para = 'admin' and s.usuario_id in (select u.id from usuarios u where u.es_admin));
end $$;
revoke execute on function push_aviso_paso(text, text, text) from public;
grant execute on function push_aviso_paso(text, text, text) to anon, authenticated;

-- Si el envío falló, el servidor puede volver a intentarlo
create or replace function push_reintentar_paso(p_clave text, p_codigo text, p_tipo text) returns boolean
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not clave_push_valida(p_clave) then raise exception 'clave_invalida'; end if;
  delete from avisos_push_eventos a using reservas r
   where a.reserva_id = r.id and r.codigo = upper(trim(p_codigo)) and a.tipo = p_tipo;
  return found;
end $$;
revoke execute on function push_reintentar_paso(text, text, text) from public;
grant execute on function push_reintentar_paso(text, text, text) to anon, authenticated;

-- 11. La página de la reserva trae todo lo del pago -----------------------------------------
drop function if exists obtener_reserva(text);
create function obtener_reserva(p_codigo text)
returns table (codigo text, estado text, inicio timestamptz, fin timestamptz,
               monto numeric, cancha_nombre text, direccion text, expira_en timestamptz,
               cancha_id uuid, cancha_slug text, nombre_cliente text,
               medios_pago jsonb, dueno_nombre text, dueno_celular text, pago_avisado_en timestamptz,
               medios_pago_cambiado_en timestamptz, politica_cancelacion text, medio_pago text,
               pagado_en timestamptz, cancelada_por text, motivo_cancelacion text,
               devolucion_monto numeric, devolucion_vence_en timestamptz, devuelta_en timestamptz,
               devolucion_reclamada_en timestamptz, es_parte boolean, soy_jugador boolean, falta_estado text,
               -- 038
               operacion_pago text, responder_antes timestamptz, rechazo_en timestamptz, reclamo_en timestamptz,
               reclamo_nota text, rechazo_mantenido_en timestamptz, monto_recibido numeric,
               diferencia_avisada_en timestamptz, pago_tardio text, pago_tardio_en timestamptz,
               pago_rechazado_en timestamptz, devolucion_motivo text)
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
             from faltas f where f.reserva_id = r.id) end,
         case when x.parte then r.operacion_pago end,
         case when x.parte then r.responder_antes end,
         case when x.parte then r.rechazo_en end,
         case when x.parte then r.reclamo_en end,
         case when x.parte then r.reclamo_nota end,
         case when x.parte then r.rechazo_mantenido_en end,
         case when x.parte then r.monto_recibido end,
         case when x.parte then r.diferencia_avisada_en end,
         case when x.parte then r.pago_tardio end,
         case when x.parte then r.pago_tardio_en end,
         case when x.parte then r.pago_rechazado_en end,
         case when x.parte then d.motivo end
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

-- 12. Horarios: las pendientes vencidas (también en efectivo) ya no se ven ocupadas ---------
create or replace function horarios_ocupados(p_cancha_id uuid, p_desde timestamptz, p_hasta timestamptz)
returns table (inicio timestamptz, fin timestamptz, en_espera boolean, libera_en timestamptz)
language sql stable security definer set search_path = public as $$
  select r.inicio, r.fin,
         r.estado = 'pendiente',
         case when r.estado = 'pendiente' and r.pago_avisado_en is null then r.expira_en end
  from reservas r
  join canchas c on c.id = r.cancha_id and c.activa
  where r.cancha_id = p_cancha_id
    and r.estado in ('pendiente','confirmada','bloqueo')
    and not (r.estado = 'pendiente' and r.expira_en < now())
    and r.inicio < p_hasta
    and r.fin > p_desde;
$$;

-- 13. Un pago tardío que el dueño confirmó que le llegó no cuenta como "vencida" del jugador.
--     Mientras el dueño no responde sí cuenta (así avisar tarde no sirve para esquivar el límite).
create or replace function vencida_sin_pagar(r reservas) returns boolean
language sql stable as $$
  select (r.estado = 'expirada' and r.pago_tardio is distinct from 'llego')
      or (r.estado = 'pendiente' and r.pago_avisado_en is null and r.expira_en < now())
      -- En revisión, sin responder y con el plazo vencido: ya cuenta (aunque no se haya cerrado)
      or (r.estado = 'pendiente' and r.rechazo_en is not null and r.reclamo_en is null and r.expira_en < now());
$$;

create or replace function crear_reserva(
  p_cancha_id uuid, p_inicio timestamptz, p_fin timestamptz,
  p_nombre text, p_celular text)
returns table (r_codigo text, r_monto numeric, r_expira_en timestamptz)
language plpgsql security definer set search_path = public as $$
declare
  v_cancha    canchas%rowtype;
  v_franja    tarifas_horarias%rowtype;
  v_ini_local timestamp := p_inicio at time zone 'America/Lima';
  v_fin_local timestamp := p_fin    at time zone 'America/Lima';
  v_hora_fin  time;
  v_minutos   numeric   := extract(epoch from (p_fin - p_inicio)) / 60;
  v_monto     numeric;
  v_ip        text      := ip_solicitud();
  v_cel_cuenta text;
begin
  -- Reservar exige cuenta (019)
  if auth.uid() is null then raise exception 'requiere_cuenta'; end if;
  -- 023: la reserva usa SIEMPRE el celular vinculado a la cuenta (no uno escrito a mano)
  select coalesce(u.celular_verificado, u.celular) into v_cel_cuenta from usuarios u where u.id = auth.uid();
  if coalesce(v_cel_cuenta, '') !~ '^9[0-9]{8}$' then raise exception 'sin_celular'; end if;
  p_celular := v_cel_cuenta;
  select * into v_cancha from canchas where id = p_cancha_id and activa;
  if not found then raise exception 'cancha_no_disponible'; end if;
  -- 021: el dueño necesita saldo para recibir reservas
  if saldo_de(v_cancha.dueno_id) < (select precio_reserva from ajustes_easyfut where id = 1) then
    raise exception 'cancha_sin_saldo';
  end if;

  if p_inicio <= now() then raise exception 'horario_pasado'; end if;
  if p_inicio > now() + interval '30 days' then raise exception 'muy_lejos'; end if;

  if length(trim(coalesce(p_nombre, ''))) < 2
     or coalesce(p_celular, '') !~ '^9[0-9]{8}$' then
    raise exception 'datos_invalidos';
  end if;

  if exists (
    select 1 from clientes_bloqueados b
    where b.celular = p_celular
      and (b.dueno_id is null or b.dueno_id = v_cancha.dueno_id)
      and (b.hasta is null or b.hasta > now())
  ) then
    raise exception 'cliente_bloqueado';
  end if;

  -- Reincidencia: vencidas sin pagar + pagos falsos en 7 días (038: un pago tardío que le
  -- llegó al dueño no cuenta; un "No me llegó" cuenta recién cuando vence sin respuesta)
  if (
    select count(*) from reservas r
    where r.celular_cliente = p_celular
      and r.created_at > now() - interval '7 days'
      and (vencida_sin_pagar(r) or r.pago_rechazado_en is not null)
  ) >= 3 then
    raise exception 'demasiadas_vencidas';
  end if;

  -- Reservar y cancelar una y otra vez para retener un horario: máximo 4 cancelaciones propias en 24 h
  if (
    select count(*) from reservas r
    where r.celular_cliente = p_celular
      and r.cancelada_por_cliente_en > now() - interval '24 hours'
  ) >= 4 then
    raise exception 'demasiadas_cancelaciones';
  end if;

  -- 1 reserva sin pagar (sin "Ya pagué") a la vez por número
  if exists (
    select 1 from reservas r
    where r.celular_cliente = p_celular
      and r.estado = 'pendiente' and r.pago_avisado_en is null and r.expira_en > now()
  ) then
    raise exception 'pendiente_activa';
  end if;

  -- Máximo 2 sin confirmar por el dueño por número (incluye las de "Ya pagué")
  if (select count(*) from reservas r where r.celular_cliente = p_celular and reserva_viva(r)) >= 2 then
    raise exception 'demasiadas_sin_confirmar';
  end if;

  -- Máximo 3 sin confirmar desde la misma conexión (incluye las de "Ya pagué")
  if v_ip is not null and (select count(*) from reservas r where r.ip = v_ip and reserva_viva(r)) >= 3 then
    raise exception 'limite_conexion';
  end if;

  if v_minutos <= 0 or mod(v_minutos, v_cancha.duracion_turno_min) <> 0 then
    raise exception 'duracion_invalida';
  end if;

  if v_fin_local > ((v_ini_local::date + 1)::timestamp) then
    raise exception 'cruza_medianoche';
  end if;

  v_hora_fin := case when v_fin_local::time = '00:00'
                     then '24:00'::time else v_fin_local::time end;

  select * into v_franja from tarifas_horarias
   where cancha_id   = p_cancha_id
     and dia_semana  = extract(dow from v_ini_local)::smallint
     and hora_inicio <= v_ini_local::time
     and hora_fin    >= v_hora_fin
   limit 1;
  if not found then raise exception 'fuera_de_horario'; end if;

  v_monto := round(v_franja.precio_hora * v_minutos / 60, 2);

  begin
    insert into reservas
      (cancha_id, cliente_id, inicio, fin, nombre_cliente, celular_cliente, monto, expira_en, ip)
    values
      (p_cancha_id, auth.uid(), p_inicio, p_fin, trim(p_nombre), p_celular, v_monto,
       now() + interval '10 minutes', v_ip)
    returning reservas.codigo, reservas.monto, reservas.expira_en
      into r_codigo, r_monto, r_expira_en;
  exception when exclusion_violation then
    raise exception 'horario_ocupado';
  end;

  return next;
end $$;

-- El historial que ve el dueño cuenta igual
create or replace function contactos_de_reservas(p_ids uuid[])
returns table (reserva_id uuid, celular text, pagadas bigint, vencidas bigint, canceladas bigint,
               pagos_falsos bigint, bloqueado_por_mi boolean, bloqueado_easyfut boolean)
language sql stable security definer set search_path = public as $$
  select x.id,
         case when x.creada_por_dueno
                or x.estado in ('confirmada', 'no_asistio')
                or exists (select 1 from devoluciones d where d.reserva_id = x.id)
              then x.celular_cliente end,
         case when x.creada_por_dueno then 0 else
           (select count(*) from reservas r where r.celular_cliente = x.celular_cliente
              and not r.creada_por_dueno and r.estado = 'confirmada') end,
         case when x.creada_por_dueno then 0 else
           (select count(*) from reservas r where r.celular_cliente = x.celular_cliente and not r.creada_por_dueno
              and vencida_sin_pagar(r)) end,
         case when x.creada_por_dueno then 0 else
           (select count(*) from reservas r where r.celular_cliente = x.celular_cliente and not r.creada_por_dueno
              and r.estado = 'cancelada' and r.pago_rechazado_en is null) end,
         case when x.creada_por_dueno then 0 else
           (select count(*) from reservas r where r.celular_cliente = x.celular_cliente and not r.creada_por_dueno
              and r.pago_rechazado_en is not null) end,
         exists (select 1 from clientes_bloqueados b where b.celular = x.celular_cliente and b.dueno_id = k.dueno_id
                   and (b.hasta is null or b.hasta > now())),
         exists (select 1 from clientes_bloqueados b where b.celular = x.celular_cliente and b.dueno_id is null
                   and (b.hasta is null or b.hasta > now()))
  from reservas x
  join canchas k on k.id = x.cancha_id
  where x.id = any(p_ids)
    and x.celular_cliente ~ '^9[0-9]{8}$'
    and ((k.dueno_id = auth.uid() and es_dueno()) or es_admin());
$$;
revoke execute on function contactos_de_reservas(uuid[]) from public, anon;
grant execute on function contactos_de_reservas(uuid[]) to authenticated;

-- El registro de dinero no guarda el número de operación ni lo que escribió el jugador (035 + 038)
create or replace function anotar_bitacora() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_antes   jsonb;
  v_despues jsonb;
  v_fila    jsonb;
  v_a       jsonb;
  v_d       jsonb;
  v_dueno   uuid;
begin
  if tg_op <> 'INSERT' then
    v_antes := to_jsonb(old) - 'huella' - 'ip' - 'celular_cliente' - 'nombre_cliente'
                             - 'celular' - 'celular_verificado' - 'nombre'
                             - 'operacion_pago' - 'reclamo_nota';
  end if;
  if tg_op <> 'DELETE' then
    v_despues := to_jsonb(new) - 'huella' - 'ip' - 'celular_cliente' - 'nombre_cliente'
                               - 'celular' - 'celular_verificado' - 'nombre'
                               - 'operacion_pago' - 'reclamo_nota';
  end if;
  v_fila := coalesce(v_despues, v_antes);

  if tg_op = 'UPDATE' then
    select coalesce(jsonb_object_agg(k, v_antes -> k), '{}'::jsonb),
           coalesce(jsonb_object_agg(k, v_despues -> k), '{}'::jsonb)
      into v_a, v_d
      from jsonb_object_keys(v_despues) as k
     where (v_antes -> k) is distinct from (v_despues -> k);
    if v_d = '{}'::jsonb then return null; end if;
    v_antes := v_a;
    v_despues := v_d;
  end if;

  v_dueno := nullif(coalesce(
    v_fila ->> 'dueno_id',
    case when tg_table_name = 'usuarios' then v_fila ->> 'id' end
  ), '')::uuid;
  if tg_table_name = 'reservas' then
    select dueno_id into v_dueno from canchas where id = (v_fila ->> 'cancha_id')::uuid;
    if tg_op = 'UPDATE' then v_despues := v_despues || jsonb_build_object('codigo', v_fila ->> 'codigo'); end if;
  end if;

  insert into bitacora_dinero (actor, es_admin, tabla, accion, registro, dueno_id, antes, despues)
  values (auth.uid(), coalesce(es_admin(), false), tg_table_name, lower(tg_op),
          coalesce(v_fila ->> 'id', v_fila ->> 'clave'), v_dueno, v_antes, v_despues);
  return null;
end $$;
revoke execute on function anotar_bitacora() from public, anon, authenticated;

-- 14. Arreglos de la auditoría -----------------------------------------------------------
-- Reseñas: solo el jugador de la reserva puede calificarla (antes bastaba el código, que el
-- dueño también ve). Y la reseña de una reserva solo la consultan sus partes.
create or replace function crear_resena(p_codigo text, p_estrellas int, p_comentario text)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v reservas%rowtype;
  v_id uuid;
begin
  if auth.uid() is null then raise exception 'sin_sesion'; end if;
  select * into v from reservas where codigo = upper(trim(p_codigo));
  if not found then raise exception 'reserva_no_existe'; end if;
  if v.cliente_id is distinct from auth.uid() then raise exception 'sin_permiso'; end if;
  -- Solo quien jugó: reserva pagada, partido terminado, dentro de 30 días
  if v.estado <> 'confirmada' or v.fin > now() or v.fin < now() - interval '30 days' then
    raise exception 'no_calificable';
  end if;
  if exists (select 1 from resenas where reserva_id = v.id) then raise exception 'ya_calificada'; end if;
  if p_estrellas is null or p_estrellas < 1 or p_estrellas > 5
     or char_length(coalesce(p_comentario, '')) > 500 then
    raise exception 'datos_invalidos';
  end if;

  insert into resenas (cancha_id, reserva_id, estrellas, comentario, nombre)
  values (v.cancha_id, v.id, p_estrellas, nullif(trim(p_comentario), ''),
          split_part(trim(coalesce(v.nombre_cliente, '')), ' ', 1))
  returning id into v_id;
  return v_id;
end $$;
revoke execute on function crear_resena(text, int, text) from public, anon;
grant execute on function crear_resena(text, int, text) to authenticated;

create or replace function resena_de_reserva(p_codigo text)
returns table (estrellas smallint, comentario text, respuesta text, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select x.estrellas, x.comentario, x.respuesta, x.created_at
  from resenas x
  join reservas r on r.id = x.reserva_id
  join canchas c on c.id = r.cancha_id
  where r.codigo = upper(trim(p_codigo))
    and auth.uid() is not null
    and (r.cliente_id = auth.uid() or c.dueno_id = auth.uid() or es_admin());
$$;
revoke execute on function resena_de_reserva(text) from public, anon;
grant execute on function resena_de_reserva(text) to authenticated;

-- "¿Cuándo juegas?" ya no muestra canchas cerradas ese día (030) ni cuenta pendientes vencidas
create or replace function canchas_libres(p_fecha date, p_hora time)
returns table (cancha_id uuid, inicio timestamptz)
language sql stable security definer set search_path = public as $$
  select distinct on (c.id) c.id, s.ini
  from canchas c
  join tarifas_horarias f
    on f.cancha_id = c.id and f.dia_semana = extract(dow from p_fecha)::smallint
  cross join lateral generate_series(
    (p_fecha + f.hora_inicio) at time zone 'America/Lima',
    ((p_fecha + f.hora_fin) at time zone 'America/Lima') - make_interval(mins => c.duracion_turno_min),
    make_interval(mins => c.duracion_turno_min)
  ) as s(ini)
  where c.activa
    and not cancha_cerrada(c.id, p_fecha)
    and s.ini >= (p_fecha + p_hora) at time zone 'America/Lima'
    and s.ini <  ((p_fecha + p_hora) at time zone 'America/Lima') + interval '60 minutes'
    and s.ini > now()
    and not exists (
      select 1 from reservas r
      where r.cancha_id = c.id
        and r.estado in ('pendiente', 'confirmada', 'bloqueo')
        and not (r.estado = 'pendiente' and r.expira_en < now())
        and r.inicio < s.ini + make_interval(mins => c.duracion_turno_min)
        and r.fin > s.ini
    )
  order by c.id, s.ini;
$$;
grant execute on function canchas_libres(date, time) to anon, authenticated;

-- Los chats se buscan también por jugador
create index if not exists chats_cliente_idx on chats (cliente_id);

commit;

notify pgrst, 'reload schema';
