-- =============================================================================
-- 035 · Correcciones de la revisión con los agentes de ECC (2026-12-02)
--
-- ALTOS
--  1. Se borra historial_clientes(text[]): dejaba adivinar el celular de un jugador
--     probando números (la app ya no la usa).
--  3. "No se presentó" con disputa: el jugador puede decir "Sí fui"; la falta queda EN
--     DISPUTA (no cuenta para suspender) hasta que el admin decida. Si el dueño agotó
--     los 5 intentos del código, la falta nace en disputa y el crédito NO se le devuelve
--     hasta que el admin confirme.
-- MEDIOS
--  5. Recargas: un candado por dueño evita saltarse "una sola pendiente" con envíos en
--     paralelo (más un índice único de respaldo).
--  6. El dueño ya no puede anotar reservas "vencidas" o con "pago falso" para bloquear
--     a un jugador: solo confirmadas o bloqueos, sin marcas de pago. Las reservas que
--     anota el dueño se marcan con creada_por_dueno (antes se usaba "sin jugador", que
--     también abarcaba reservas de cuentas borradas).
--  7. La IP del jugador ya no se puede leer.
--  8. El registro de dinero ya no guarda nombre ni celular del jugador.
--     Avisos push: si el envío falla, el servidor puede reintentar (push_reintentar).
-- BAJOS
--  - Reservas en paralelo de la misma cuenta no se saltan los límites (candado).
--  - Los ajustes de EasyFut (límites antifraude) solo los lee el admin.
--  - El código de efectivo usa azar seguro; los códigos de reserva nuevos son más largos.
--  - Índices para devoluciones, recargas y canchas.
--
-- Requiere la 034. Todo va en una sola transacción.
-- =============================================================================

begin;

-- 1. Adiós al "adivinador" de celulares ------------------------------------------------
drop function if exists historial_clientes(text[]);

-- 6. Reservas anotadas por el dueño -----------------------------------------------------
alter table reservas add column if not exists creada_por_dueno boolean not null default false;
comment on column reservas.creada_por_dueno is 'La anotó el dueño (presencial o bloqueo). Las de jugadores entran por crear_reserva.';
update reservas set creada_por_dueno = true where cliente_id is null and not creada_por_dueno;

drop policy if exists reservas_dueno_crear on reservas;
create policy reservas_dueno_crear on reservas for insert
  with check (sesion_verificada() and cliente_id is null and creada_por_dueno and exists (
    select 1 from canchas c where c.id = reservas.cancha_id and c.dueno_id = auth.uid()));
drop policy if exists reservas_dueno_borrar on reservas;
create policy reservas_dueno_borrar on reservas for delete
  using (sesion_verificada() and creada_por_dueno and exists (
    select 1 from canchas c where c.id = reservas.cancha_id and c.dueno_id = auth.uid()));

-- Lo que anota el dueño desde la app: solo confirmada o bloqueo, sin marcas de jugador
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
  return new;
end $$;
drop trigger if exists a0_proteger_reserva_nueva on reservas;
create trigger a0_proteger_reserva_nueva before insert on reservas
  for each row execute function proteger_reserva_nueva();

-- Editar desde la app: las del dueño sin marcas de pago; las de jugadores, solo confirmar/rechazar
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
       or new.pagado_en is distinct from old.pagado_en then
      raise exception 'cambio_no_permitido';
    end if;
    return new;
  end if;

  select array_agg(k) into v_otros
    from jsonb_object_keys(to_jsonb(new)) as k
   where (to_jsonb(new) -> k) is distinct from (to_jsonb(old) -> k)
     and k not in ('estado', 'expira_en', 'whatsapp_cliente');
  if v_otros is not null then raise exception 'cambio_no_permitido'; end if;
  if new.estado is distinct from old.estado
     and not (old.estado = 'pendiente' and new.estado in ('confirmada', 'cancelada')) then
    raise exception 'cambio_no_permitido';
  end if;
  return new;
end $$;

-- 7. Columnas que se pueden leer: sin celular ni IP del jugador -------------------------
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

-- Celular e historial por reserva: el historial solo cuenta reservas de jugadores, y
-- las que anota el dueño no muestran historial (no sirve para averiguar números)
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
              and (r.estado = 'expirada' or (r.estado = 'pendiente' and r.pago_avisado_en is null and r.expira_en < now()))) end,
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

-- Bajos: reservas en paralelo de la misma cuenta no se saltan los límites -------------
create or replace function limitar_reservas_en_paralelo() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.cliente_id is null or new.estado <> 'pendiente' or new.celular_cliente is null then return new; end if;
  -- Una reserva a la vez por celular: la segunda espera a que la primera termine y la ve
  perform pg_advisory_xact_lock(hashtext('reserva:' || new.celular_cliente));
  if exists (select 1 from reservas r
              where r.celular_cliente = new.celular_cliente and r.estado = 'pendiente'
                and r.pago_avisado_en is null and r.expira_en > now()) then
    raise exception 'pendiente_activa';
  end if;
  if (select count(*) from reservas r where r.celular_cliente = new.celular_cliente and reserva_viva(r)) >= 2 then
    raise exception 'demasiadas_sin_confirmar';
  end if;
  return new;
end $$;
drop trigger if exists b_limitar_en_paralelo on reservas;
create trigger b_limitar_en_paralelo before insert on reservas
  for each row execute function limitar_reservas_en_paralelo();

-- 5. Recargas: una sola abierta por dueño, también con envíos en paralelo ----------------
do $$
begin
  if not exists (select dueno_id from recargas_saldo
                  where estado = 'pendiente' or verificacion = 'por_verificar'
                  group by dueno_id having count(*) > 1) then
    create unique index if not exists recargas_una_abierta on recargas_saldo (dueno_id)
      where (estado = 'pendiente' or verificacion = 'por_verificar');
  end if;
end $$;
create unique index if not exists movimientos_recarga_unica on movimientos_saldo (recarga_id) where tipo = 'recarga';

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
  -- Candado por dueño: dos envíos a la vez se atienden uno detrás del otro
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
  raise exception 'operacion_repetida';
end $$;
revoke execute on function pedir_recarga(numeric, text, text, text, uuid) from public, anon;
grant execute on function pedir_recarga(numeric, text, text, text, uuid) to authenticated;

-- 8. El registro de dinero sin datos personales del jugador ---------------------------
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
                             - 'celular' - 'celular_verificado' - 'nombre';
  end if;
  if tg_op <> 'DELETE' then
    v_despues := to_jsonb(new) - 'huella' - 'ip' - 'celular_cliente' - 'nombre_cliente'
                               - 'celular' - 'celular_verificado' - 'nombre';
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

-- 3. No se presentó con disputa ---------------------------------------------------------
alter table faltas add column if not exists en_disputa boolean not null default false;
alter table faltas add column if not exists disputada_en timestamptz;
alter table faltas add column if not exists devolucion_pendiente boolean not null default false;
comment on column faltas.en_disputa is 'El jugador dice que sí fue (o el código se bloqueó): no cuenta hasta que el admin decida.';
comment on column faltas.devolucion_pendiente is 'El crédito del dueño se devuelve recién cuando el admin confirme la falta.';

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

  update reservas set estado = 'no_asistio' where id = v.id;

  if v.medio_pago = 'efectivo' and v.cliente_id is not null then
    -- Si el dueño agotó los intentos del código, lo revisa el admin antes de dar nada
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

-- El jugador dice "Sí fui": la falta queda en disputa y se abre su caso con EasyFut
-- Errores: sin_sesion, sin_permiso, no_aplica, texto_invalido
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
   where reserva_id = v.id and not en_disputa;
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

-- El admin decide: la falta vale (y si quedó pendiente, se devuelve el crédito al dueño)
-- o el jugador sí fue (se anula la falta y, si al dueño ya se le devolvió, se le cobra de nuevo)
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
  select * into v_res from reservas where id = f.reserva_id;
  select dueno_id into v_dueno from canchas where id = coalesce(f.cancha_id, v_res.cancha_id);
  select -monto into v_cobro from movimientos_saldo where reserva_id = f.reserva_id and tipo = 'reserva';

  if p_vale then
    update faltas set en_disputa = false, devolucion_pendiente = false where id = f.id;
    if f.devolucion_pendiente and coalesce(v_cobro, 0) > 0 then
      insert into movimientos_saldo (dueno_id, tipo, monto, detalle, creado_por)
      values (v_dueno, 'ajuste', v_cobro, 'Devolución: falta confirmada por EasyFut · ' || coalesce(v_res.codigo, ''), auth.uid());
    end if;
  else
    if not f.devolucion_pendiente and coalesce(v_cobro, 0) > 0 then
      insert into movimientos_saldo (dueno_id, tipo, monto, detalle, creado_por)
      values (v_dueno, 'ajuste', -v_cobro, 'Falta anulada: el jugador sí fue · ' || coalesce(v_res.codigo, ''), auth.uid());
    end if;
    if v_res.id is not null and v_res.estado = 'no_asistio' then
      update reservas set estado = 'confirmada' where id = v_res.id;
    end if;
    delete from faltas where id = f.id;
  end if;
  return true;
end $$;
revoke execute on function admin_resolver_falta(uuid, boolean) from public, anon;
grant execute on function admin_resolver_falta(uuid, boolean) to authenticated;

-- Las faltas en disputa no cuentan; el admin las ve aparte
drop function if exists admin_faltas();
create function admin_faltas()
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
           'en_disputa', f.en_disputa, 'devolucion_pendiente', f.devolucion_pendiente
         ) order by f.created_at desc)
  from faltas f
  join usuarios u on u.id = f.usuario_id
  left join auth.users au on au.id = u.id
  left join reservas r on r.id = f.reserva_id
  left join canchas c on c.id = f.cancha_id
  group by u.id, u.nombre, au.email, u.celular_verificado, u.celular, u.suspendida_en
  order by max(f.created_at) desc;
end $$;
revoke execute on function admin_faltas() from public, anon;
grant execute on function admin_faltas() to authenticated;

-- La página de la reserva sabe si quien mira es el jugador y si tiene una falta ---------
drop function if exists obtener_reserva(text);
create function obtener_reserva(p_codigo text)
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
         case when x.parte then (select case when f.en_disputa then 'en_disputa' else 'vigente' end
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

-- 8b. Avisos push: el servidor puede reintentar si el envío falló ------------------------
create or replace function push_reintentar(p_clave text, p_codigo text) returns boolean
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not exists (select 1 from secretos_easyfut
                  where clave = 'avisos_push'
                    and huella = encode(extensions.digest(coalesce(p_clave, ''), 'sha256'), 'hex')) then
    raise exception 'clave_invalida';
  end if;
  delete from avisos_push_enviados a using reservas r
   where a.reserva_id = r.id and r.codigo = upper(trim(p_codigo));
  return found;
end $$;
revoke execute on function push_reintentar(text, text) from public;
grant execute on function push_reintentar(text, text) to anon, authenticated;

-- Bajos ---------------------------------------------------------------------------------
-- Los ajustes de EasyFut (límites antifraude, promoción, cuentas) solo los lee el admin;
-- los dueños reciben lo que necesitan por mi_saldo()
drop policy if exists ajustes_ver on ajustes_easyfut;
create policy ajustes_ver on ajustes_easyfut for select to authenticated using (es_admin());

-- Código de efectivo con azar seguro
create or replace function clave_efectivo(p_codigo text) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare
  v       reservas%rowtype;
  v_clave text;
begin
  if auth.uid() is null then raise exception 'sin_sesion'; end if;
  select * into v from reservas where codigo = upper(trim(p_codigo));
  if not found then raise exception 'reserva_no_existe'; end if;
  if v.cliente_id is distinct from auth.uid() then raise exception 'sin_permiso'; end if;
  if v.medio_pago is distinct from 'efectivo' or v.estado not in ('pendiente', 'confirmada') then
    raise exception 'no_aplica';
  end if;
  insert into claves_efectivo (reserva_id, clave)
  values (v.id, lpad(((('x' || lpad(encode(extensions.gen_random_bytes(4), 'hex'), 16, '0'))::bit(64)::bigint) % 1000000)::text, 6, '0'))
  on conflict (reserva_id) do nothing;
  select clave into v_clave from claves_efectivo where reserva_id = v.id;
  return v_clave;
end $$;
revoke execute on function clave_efectivo(text) from public, anon;
grant execute on function clave_efectivo(text) to authenticated;

-- Códigos de reserva nuevos más largos (10 caracteres): más difíciles de adivinar
alter table reservas alter column codigo set default upper(substr(md5(gen_random_uuid()::text), 1, 10));

-- Índices
create index if not exists devoluciones_cliente_idx on devoluciones (cliente_id);
create index if not exists movimientos_recarga_idx on movimientos_saldo (recarga_id) where recarga_id is not null;
create index if not exists canchas_dueno_idx on canchas (dueno_id);

commit;

notify pgrst, 'reload schema';
