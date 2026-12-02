-- =============================================================================
-- 033 · Recargas más seguras, registro del dinero, cuadre diario y avisos push
--
-- A) Recargas: solo UNA recarga pendiente a la vez (por aprobar o por verificar) y
--    siempre con la sesión verificada (verificación en dos pasos).
-- B) Registro del dinero (bitacora_dinero): TODO cambio en recargas, movimientos de
--    saldo, paquetes, ajustes de EasyFut, claves, devoluciones y bloqueos de recarga
--    queda anotado con quién lo hizo y qué cambió. Nadie puede editarlo ni borrarlo.
--    Los movimientos de saldo tampoco se pueden editar.
-- C) Cuadre diario: el admin marca cada recarga del día que vio en su Yape / BCP.
-- D) Arreglo: rechazar una reserva en EFECTIVO ya no cuenta como "pago falso" (antes,
--    con 3 rechazos el jugador quedaba bloqueado sin haber avisado ningún pago).
-- E) Avisos push al celular del dueño cuando un jugador avisa un pago o reserva en
--    efectivo, aunque tenga la app cerrada.
--
-- Tablas nuevas: bitacora_dinero, suscripciones_push, avisos_push_enviados.
-- Columnas nuevas: recargas_saldo.cuadrada_en, recargas_saldo.cuadrada_por.
-- Requiere la 032. Todo va en una sola transacción.
-- =============================================================================

begin;

-- A) Una sola recarga pendiente, con sesión verificada ------------------------------
-- Errores nuevos: requiere_verificacion, recarga_pendiente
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
  a          ajustes_easyfut%rowtype;
  u          usuarios%rowtype;
  k          paquetes_creditos%rowtype;
begin
  if auth.uid() is null then raise exception 'sin_permiso'; end if;
  if not sesion_verificada() then raise exception 'requiere_verificacion'; end if;
  if not es_dueno() then raise exception 'sin_permiso'; end if;
  -- Una sola a la vez: ni por aprobar ni sumada al instante sin verificar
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

  -- ¿Se puede sumar al instante? (montos chicos, con tope diario)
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
  raise exception 'operacion_repetida';
end $$;
revoke execute on function pedir_recarga(numeric, text, text, text, uuid) from public, anon;
grant execute on function pedir_recarga(numeric, text, text, text, uuid) to authenticated;

-- B) Registro del dinero (no se edita ni se borra) ---------------------------------
create table if not exists bitacora_dinero (
  id        bigint generated always as identity primary key,
  creado_en timestamptz not null default now(),
  actor     uuid,                         -- quién lo hizo (vacío = el sistema: aviso del banco, tareas)
  es_admin  boolean not null default false,
  tabla     text not null,
  accion    text not null,                -- insert / update / delete
  registro  text,                         -- id del registro tocado
  dueno_id  uuid,
  antes     jsonb,                        -- en cambios, solo lo que cambió
  despues   jsonb
);
create index if not exists bitacora_fecha_idx on bitacora_dinero (creado_en desc);
create index if not exists bitacora_dueno_idx on bitacora_dinero (dueno_id, creado_en desc);
alter table bitacora_dinero enable row level security;
drop policy if exists bitacora_admin on bitacora_dinero;
create policy bitacora_admin on bitacora_dinero for select to authenticated using (es_admin());
revoke insert, update, delete, truncate on bitacora_dinero from anon, authenticated;

create or replace function bitacora_inmutable() returns trigger
language plpgsql as $$
begin
  raise exception 'bitacora_inmutable';
end $$;
drop trigger if exists bitacora_sin_cambios on bitacora_dinero;
create trigger bitacora_sin_cambios before update or delete on bitacora_dinero
  for each row execute function bitacora_inmutable();
drop trigger if exists bitacora_sin_vaciar on bitacora_dinero;
create trigger bitacora_sin_vaciar before truncate on bitacora_dinero
  for each statement execute function bitacora_inmutable();

-- Anota cualquier cambio de las tablas de dinero
create or replace function anotar_bitacora() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_antes   jsonb;
  v_despues jsonb;
  v_fila    jsonb;
  v_a       jsonb;
  v_d       jsonb;
begin
  if tg_op <> 'INSERT' then v_antes := to_jsonb(old) - 'huella'; end if;
  if tg_op <> 'DELETE' then v_despues := to_jsonb(new) - 'huella'; end if;
  v_fila := coalesce(v_despues, v_antes);

  if tg_op = 'UPDATE' then
    select coalesce(jsonb_object_agg(k, v_antes -> k), '{}'::jsonb),
           coalesce(jsonb_object_agg(k, v_despues -> k), '{}'::jsonb)
      into v_a, v_d
      from jsonb_object_keys(v_despues) as k
     where (v_antes -> k) is distinct from (v_despues -> k);
    if v_d = '{}'::jsonb then return null; end if;   -- no cambió nada
    v_antes := v_a;
    v_despues := v_d;
  end if;

  insert into bitacora_dinero (actor, es_admin, tabla, accion, registro, dueno_id, antes, despues)
  values (
    auth.uid(),
    coalesce(es_admin(), false),
    tg_table_name,
    lower(tg_op),
    coalesce(v_fila ->> 'id', v_fila ->> 'clave'),
    nullif(coalesce(
      v_fila ->> 'dueno_id',
      case when tg_table_name = 'usuarios' then v_fila ->> 'id' end
    ), '')::uuid,
    v_antes,
    v_despues
  );
  return null;
end $$;
revoke execute on function anotar_bitacora() from public, anon, authenticated;

drop trigger if exists bitacora on recargas_saldo;
create trigger bitacora after insert or update or delete on recargas_saldo
  for each row execute function anotar_bitacora();
drop trigger if exists bitacora on movimientos_saldo;
create trigger bitacora after insert or update or delete on movimientos_saldo
  for each row execute function anotar_bitacora();
drop trigger if exists bitacora on paquetes_creditos;
create trigger bitacora after insert or update or delete on paquetes_creditos
  for each row execute function anotar_bitacora();
drop trigger if exists bitacora on ajustes_easyfut;
create trigger bitacora after insert or update or delete on ajustes_easyfut
  for each row execute function anotar_bitacora();
drop trigger if exists bitacora on secretos_easyfut;
create trigger bitacora after insert or update or delete on secretos_easyfut
  for each row execute function anotar_bitacora();
drop trigger if exists bitacora on devoluciones;
create trigger bitacora after insert or update or delete on devoluciones
  for each row execute function anotar_bitacora();
drop trigger if exists bitacora on usuarios;
create trigger bitacora after update of recarga_auto_bloqueada, suspendida_en on usuarios
  for each row execute function anotar_bitacora();

-- Los movimientos de saldo no se editan: si algo está mal, se corrige con un ajuste nuevo
create or replace function movimientos_sin_editar() returns trigger
language plpgsql as $$
begin
  raise exception 'movimiento_inmutable';
end $$;
drop trigger if exists movimientos_sin_editar on movimientos_saldo;
create trigger movimientos_sin_editar before update on movimientos_saldo
  for each row execute function movimientos_sin_editar();

-- Admin: el registro, lo más reciente primero (opcional: de un dueño)
create or replace function admin_bitacora(p_dueno uuid default null, p_limite int default 200)
returns table (id bigint, creado_en timestamptz, actor_nombre text, por_admin boolean, tabla text,
               accion text, registro text, dueno_nombre text, antes jsonb, despues jsonb)
language plpgsql stable security definer set search_path = public as $$
begin
  if not es_admin() then raise exception 'sin_permiso'; end if;
  return query
  select b.id, b.creado_en, coalesce(ua.nombre, case when b.actor is null then 'Sistema' end), b.es_admin, b.tabla,
         b.accion, b.registro, ud.nombre, b.antes, b.despues
  from bitacora_dinero b
  left join usuarios ua on ua.id = b.actor
  left join usuarios ud on ud.id = b.dueno_id
  where p_dueno is null or b.dueno_id = p_dueno
  order by b.creado_en desc, b.id desc
  limit least(greatest(coalesce(p_limite, 200), 1), 1000);
end $$;
revoke execute on function admin_bitacora(uuid, int) from public, anon;
grant execute on function admin_bitacora(uuid, int) to authenticated;

-- C) Cuadre diario ------------------------------------------------------------------
alter table recargas_saldo add column if not exists cuadrada_en timestamptz;
alter table recargas_saldo add column if not exists cuadrada_por uuid references usuarios(id) on delete set null;
comment on column recargas_saldo.cuadrada_en is 'El admin vio este pago en el Yape / BCP de EasyFut (cuadre diario).';

-- Las recargas de un día (hora de Lima) para comparar con el Yape / BCP
create or replace function admin_cuadre(p_dia date)
returns table (id uuid, creada timestamptz, dueno_nombre text, medio text, operacion text,
               codigo_seguridad text, pagador_nombre text, monto numeric, creditos numeric,
               estado text, verificacion text, cuadrada_en timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not es_admin() then raise exception 'sin_permiso'; end if;
  return query
  select r.id, r.created_at, u.nombre, r.medio, r.operacion, r.codigo_seguridad, r.pagador_nombre,
         r.monto, coalesce(r.creditos, r.monto), r.estado, r.verificacion, r.cuadrada_en
  from recargas_saldo r
  join usuarios u on u.id = r.dueno_id
  where (r.created_at at time zone 'America/Lima')::date = p_dia
  order by r.medio, r.created_at;
end $$;
revoke execute on function admin_cuadre(date) from public, anon;
grant execute on function admin_cuadre(date) to authenticated;

-- Marca como vistas en el banco las recargas elegidas (las "por verificar" quedan verificadas)
create or replace function admin_cuadrar(p_ids uuid[]) returns int
language plpgsql security definer set search_path = public as $$
declare
  n int;
begin
  if not es_admin() then raise exception 'sin_permiso'; end if;
  update recargas_saldo
     set cuadrada_en = now(), cuadrada_por = auth.uid(),
         verificada_por = case when verificacion = 'por_verificar' then 'admin_cuadre' else verificada_por end,
         verificada_en = case when verificacion = 'por_verificar' then now() else verificada_en end,
         verificacion = case when verificacion = 'por_verificar' then 'verificada' else verificacion end
   where id = any(p_ids) and estado = 'aprobada' and cuadrada_en is null;
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function admin_cuadrar(uuid[]) from public, anon;
grant execute on function admin_cuadrar(uuid[]) to authenticated;

-- D) Rechazar una reserva en efectivo no es "pago falso" ----------------------------
create or replace function marcar_pago_rechazado() returns trigger
language plpgsql as $$
begin
  if old.estado = 'pendiente' and new.estado = 'cancelada' and old.pago_avisado_en is not null
     and old.medio_pago is distinct from 'efectivo'
     and coalesce(current_setting('easyfut.cancelacion_dueno', true), '') <> '1' then
    new.pago_rechazado_en := now();
  end if;
  return new;
end $$;
-- Limpia los que ya se marcaron mal
update reservas set pago_rechazado_en = null where medio_pago = 'efectivo' and pago_rechazado_en is not null;

-- E) Avisos push al dueño ------------------------------------------------------------
create table if not exists suscripciones_push (
  id         uuid primary key default gen_random_uuid(),
  usuario_id uuid not null references usuarios(id) on delete cascade,
  endpoint   text not null unique check (endpoint ~ '^https://' and char_length(endpoint) < 1000),
  p256dh     text not null check (char_length(p256dh) < 200),
  auth_clave text not null check (char_length(auth_clave) < 100),
  created_at timestamptz not null default now()
);
create index if not exists suscripciones_push_usuario_idx on suscripciones_push (usuario_id);
alter table suscripciones_push enable row level security;
revoke all on suscripciones_push from anon, authenticated;

-- Un aviso por reserva (aunque llamen muchas veces)
create table if not exists avisos_push_enviados (
  reserva_id uuid primary key references reservas(id) on delete cascade,
  enviado_en timestamptz not null default now()
);
alter table avisos_push_enviados enable row level security;
revoke all on avisos_push_enviados from anon, authenticated;

-- Este dispositivo recibe avisos (máximo 10 por cuenta)
create or replace function guardar_suscripcion_push(p_endpoint text, p_p256dh text, p_auth text) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'sin_sesion'; end if;
  insert into suscripciones_push (usuario_id, endpoint, p256dh, auth_clave)
  values (auth.uid(), p_endpoint, p_p256dh, p_auth)
  on conflict (endpoint) do update set usuario_id = auth.uid(), p256dh = excluded.p256dh, auth_clave = excluded.auth_clave;
  delete from suscripciones_push
   where usuario_id = auth.uid()
     and id not in (select s.id from suscripciones_push s where s.usuario_id = auth.uid() order by s.created_at desc limit 10);
  return true;
end $$;
revoke execute on function guardar_suscripcion_push(text, text, text) from public, anon;
grant execute on function guardar_suscripcion_push(text, text, text) to authenticated;

create or replace function quitar_suscripcion_push(p_endpoint text) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  delete from suscripciones_push where endpoint = p_endpoint and usuario_id = auth.uid();
  return found;
end $$;
revoke execute on function quitar_suscripcion_push(text) from public, anon;
grant execute on function quitar_suscripcion_push(text) to authenticated;

-- El servidor de EasyFut (con su clave) pide a quién avisar de una reserva. Solo responde
-- si un jugador avisó el pago (o reservó en efectivo) hace menos de 10 minutos, y una sola vez.
-- Errores: clave_invalida
create or replace function push_aviso_reserva(p_clave text, p_codigo text)
returns table (push_endpoint text, push_p256dh text, push_auth text, titulo text, cuerpo text)
language plpgsql security definer set search_path = public, extensions as $$
declare
  r reservas%rowtype;
  c canchas%rowtype;
  v_titulo text;
  v_cuerpo text;
begin
  if not exists (select 1 from secretos_easyfut
                  where clave = 'avisos_push'
                    and huella = encode(extensions.digest(coalesce(p_clave, ''), 'sha256'), 'hex')) then
    raise exception 'clave_invalida';
  end if;
  select * into r from reservas where codigo = upper(trim(p_codigo));
  if not found or r.cliente_id is null or r.estado <> 'pendiente' or r.pago_avisado_en is null
     or r.pago_avisado_en < now() - interval '10 minutes' then
    return;
  end if;
  insert into avisos_push_enviados (reserva_id) values (r.id) on conflict do nothing;
  if not found then return; end if;

  select * into c from canchas where id = r.cancha_id;
  v_titulo := case when r.medio_pago = 'efectivo' then '💵 Reserva en efectivo por confirmar' else '💸 Pago por confirmar' end;
  v_cuerpo := c.nombre || ' · ' || to_char(r.inicio at time zone 'America/Lima', 'DD/MM HH24:MI')
              || ' · ' || coalesce(r.nombre_cliente, 'Jugador') || ' · S/ ' || to_char(r.monto, 'FM999990.00');
  return query
    select s.endpoint, s.p256dh, s.auth_clave, v_titulo, v_cuerpo
    from suscripciones_push s where s.usuario_id = c.dueno_id;
end $$;
revoke execute on function push_aviso_reserva(text, text) from public;
grant execute on function push_aviso_reserva(text, text) to anon, authenticated;

-- El servidor borra un dispositivo que ya no recibe avisos (desinstaló o quitó el permiso)
create or replace function push_quitar(p_clave text, p_endpoint text) returns boolean
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not exists (select 1 from secretos_easyfut
                  where clave = 'avisos_push'
                    and huella = encode(extensions.digest(coalesce(p_clave, ''), 'sha256'), 'hex')) then
    raise exception 'clave_invalida';
  end if;
  delete from suscripciones_push where endpoint = p_endpoint;
  return found;
end $$;
revoke execute on function push_quitar(text, text) from public;
grant execute on function push_quitar(text, text) to anon, authenticated;

comment on table bitacora_dinero is 'Registro de todo cambio de dinero (recargas, saldo, paquetes, ajustes). No se edita ni se borra.';
comment on table suscripciones_push is 'Dispositivos de cada usuario que reciben avisos push.';

commit;

notify pgrst, 'reload schema';
