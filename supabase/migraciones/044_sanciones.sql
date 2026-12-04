-- =============================================================================
-- 044 · SANCIONES (por correo) Y CORREOS EN LO QUE REVISA EL ADMIN
--
-- 1. Sanciones: el admin suspende una cuenta POR SU CORREO, con motivo y plazo
--    (3, 7, 30 días o sin fecha), desde un chat reportado, Cuentas, Jugadores,
--    Faltas o la nueva sección «Sanciones». Todo queda en un historial que no se
--    borra (tabla `sanciones`: quién, por qué, hasta cuándo, quién la puso y quién
--    la levantó). Una cuenta suspendida:
--      · no reserva ni se apunta a partidos (como antes),
--      · no escribe en los chats (dueño–jugador y entre jugadores),
--      · si es dueño, sus canchas se pausan y no las puede volver a publicar;
--        vuelven solas al levantar la sanción.
--    Su celular queda bloqueado en EasyFut mientras dure. La suspensión con plazo
--    se levanta sola al vencer (al volver la persona, al abrir Sanciones o, si
--    pg_cron está activo, cada 15 minutos).
--    La persona ve en su cuenta que está suspendida, por qué y hasta cuándo.
-- 2. Jugadores (/admin): cada celular muestra el correo de su cuenta y se busca
--    por correo. Arregla que buscar un nombre trajera a todos.
-- 3. Cuadre diario: los últimos días con recargas, para ir directo a uno.
--
-- Requiere la 043. Se puede ejecutar más de una vez.
-- =============================================================================

-- 1. SANCIONES -------------------------------------------------------------------------
alter table usuarios add column if not exists suspendida_hasta timestamptz;
comment on column usuarios.suspendida_hasta is
  'Hasta cuándo dura la suspensión (null = sin fecha). La pone y la quita la tabla sanciones.';
create index if not exists usuarios_suspendida_hasta_idx on usuarios (suspendida_hasta)
  where suspendida_hasta is not null;

create table if not exists sanciones (
  id               uuid primary key default gen_random_uuid(),
  usuario_id       uuid not null references usuarios(id) on delete cascade,
  motivo           text not null check (motivo in ('acoso', 'estafa', 'spam', 'faltas', 'pagos_falsos', 'otro')),
  detalle          text check (detalle is null or char_length(detalle) <= 300),
  dias             int check (dias is null or dias between 1 and 365),
  hasta            timestamptz,
  origen           text not null default 'manual'
                   check (origen in ('manual', 'reporte_chat', 'reporte_partido', 'faltas')),
  referencia       uuid,
  -- Lo que la sanción cambió, para devolverlo igual al levantarla
  canchas_pausadas uuid[] not null default '{}',
  celular          text,
  creada_por       uuid references usuarios(id) on delete set null,
  created_at       timestamptz not null default now(),
  levantada_en     timestamptz,
  levantada_por    uuid references usuarios(id) on delete set null,
  nota_levantar    text check (nota_levantar is null or char_length(nota_levantar) <= 300)
);
comment on table sanciones is
  'Historial de suspensiones de cuentas (044). Solo el admin la lee, por funciones; nadie la escribe directo.';
-- Una sola sanción activa por cuenta
create unique index if not exists sanciones_una_activa on sanciones (usuario_id) where levantada_en is null;
create index if not exists sanciones_usuario_idx on sanciones (usuario_id, created_at desc);
alter table sanciones enable row level security;
revoke all on sanciones from anon, authenticated;

-- Quita la suspensión activa de una cuenta: vuelve a reservar y escribir, su celular se
-- desbloquea y, si es dueño, las canchas que pausó la sanción se vuelven a publicar.
create or replace function sancion_quitar(p_usuario uuid, p_por uuid, p_nota text, p_vencio boolean default false)
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  s sanciones%rowtype;
begin
  update usuarios set suspendida_en = null, suspendida_hasta = null
   where id = p_usuario and (suspendida_en is not null or suspendida_hasta is not null);
  update sanciones
     set levantada_en  = case when p_vencio then coalesce(hasta, now()) else now() end,
         levantada_por = p_por,
         nota_levantar = left(p_nota, 300)
   where usuario_id = p_usuario and levantada_en is null
  returning * into s;
  if s.id is null then return false; end if;
  if s.celular is not null then
    delete from clientes_bloqueados
     where celular = s.celular and dueno_id is null and motivo like 'Cuenta suspendida%';
  end if;
  if cardinality(s.canchas_pausadas) > 0 then
    update canchas set activa = true
     where id = any(s.canchas_pausadas) and dueno_id = p_usuario and not activa;
  end if;
  return true;
end $$;
revoke execute on function sancion_quitar(uuid, uuid, text, boolean) from public, anon, authenticated;

-- Levanta las suspensiones que ya vencieron (de una cuenta o de todas)
create or replace function vencer_suspensiones(p_usuario uuid default null) returns int
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
  n    int := 0;
begin
  for v_id in
    select u.id from usuarios u
     where u.suspendida_hasta is not null and u.suspendida_hasta <= now()
       and (p_usuario is null or u.id = p_usuario)
     for update skip locked
  loop
    perform sancion_quitar(v_id, null, 'Terminó el plazo', true);
    n := n + 1;
  end loop;
  return n;
end $$;
revoke execute on function vencer_suspensiones(uuid) from public, anon, authenticated;

-- ¿Está suspendida? (si el plazo ya venció, primero la levanta)
create or replace function cuenta_suspendida(p_usuario uuid) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if p_usuario is null then return false; end if;
  perform vencer_suspensiones(p_usuario);
  return exists (select 1 from usuarios where id = p_usuario and suspendida_en is not null);
end $$;
revoke execute on function cuenta_suspendida(uuid) from public, anon, authenticated;

-- Pone una sanción (reemplaza la que tuviera). La usan admin_sancionar y Faltas.
create or replace function sancion_poner(p_usuario uuid, p_motivo text, p_dias int, p_detalle text,
                                         p_origen text, p_referencia uuid, p_por uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  u         usuarios%rowtype;
  previa    sanciones%rowtype;
  v_hasta   timestamptz := case when p_dias is null then null else now() + make_interval(days => p_dias) end;
  v_cel     text;
  v_canchas uuid[];
  v_id      uuid;
begin
  if p_motivo is null or p_motivo not in ('acoso', 'estafa', 'spam', 'faltas', 'pagos_falsos', 'otro') then
    raise exception 'motivo_invalido';
  end if;
  if p_dias is not null and (p_dias < 1 or p_dias > 365) then raise exception 'dias_invalidos'; end if;
  select * into u from usuarios where id = p_usuario for update;
  if not found then raise exception 'cuenta_no_existe'; end if;
  if u.es_admin then raise exception 'no_a_admin'; end if;

  -- La anterior se cierra como reemplazada: lo que pausó sigue pausado y pasa a la nueva
  update sanciones
     set levantada_en = now(), levantada_por = p_por, nota_levantar = 'Reemplazada por una nueva sanción'
   where usuario_id = p_usuario and levantada_en is null
  returning * into previa;
  v_canchas := coalesce(previa.canchas_pausadas, '{}');

  -- Dueño: sus canchas publicadas se pausan
  if u.rol = 'dueno' then
    with pausadas as (
      update canchas set activa = false where dueno_id = p_usuario and activa returning id
    )
    select v_canchas || coalesce(array_agg(id), '{}') into v_canchas from pausadas;
  end if;

  update usuarios set suspendida_en = now(), suspendida_hasta = v_hasta where id = p_usuario;

  -- Su celular, bloqueado en toda EasyFut mientras dure (un bloqueo de EasyFut ya vencido no estorba)
  if previa.celular is not null then
    delete from clientes_bloqueados
     where celular = previa.celular and dueno_id is null and motivo like 'Cuenta suspendida%';
  end if;
  v_cel := coalesce(u.celular_verificado, u.celular);
  if coalesce(v_cel, '') ~ '^9[0-9]{8}$' then
    delete from clientes_bloqueados
     where celular = v_cel and dueno_id is null
       and (motivo like 'Cuenta suspendida%' or (hasta is not null and hasta <= now()));
    insert into clientes_bloqueados (celular, dueno_id, creado_por, motivo, hasta)
    values (v_cel, null, p_por, 'Cuenta suspendida por EasyFut', v_hasta)
    on conflict do nothing;
  else
    v_cel := null;
  end if;

  insert into sanciones (usuario_id, motivo, detalle, dias, hasta, origen, referencia,
                         canchas_pausadas, celular, creada_por)
  values (p_usuario, p_motivo, left(texto_limpio(p_detalle), 300), p_dias, v_hasta, p_origen, p_referencia,
          v_canchas, v_cel, p_por)
  returning id into v_id;
  return v_id;
end $$;
revoke execute on function sancion_poner(uuid, text, int, text, text, uuid, uuid) from public, anon, authenticated;

-- Las suspensiones de antes (desde Faltas) entran al historial
insert into sanciones (usuario_id, motivo, detalle, origen, celular, created_at)
select u.id, 'faltas', 'Suspendida antes del historial de sanciones', 'faltas',
       (select b.celular from clientes_bloqueados b
         where b.celular = coalesce(u.celular_verificado, u.celular) and b.dueno_id is null
           and b.motivo like 'Cuenta suspendida%' limit 1),
       u.suspendida_en
  from usuarios u
 where u.suspendida_en is not null
   and not exists (select 1 from sanciones s where s.usuario_id = u.id and s.levantada_en is null);

-- 1b. Lo que una cuenta suspendida no puede hacer ------------------------------------
-- Reservar (la regla de la 029, ahora con plazo)
create or replace function rechazar_cuenta_suspendida() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.cliente_id is not null and cuenta_suspendida(new.cliente_id) then
    raise exception 'cuenta_suspendida';
  end if;
  return new;
end $$;
revoke execute on function rechazar_cuenta_suspendida() from public, anon, authenticated;

-- Escribir en el chat con el dueño o el jugador (023)
create or replace function rechazar_mensaje_chat_suspendido() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.autor <> 'sistema' and cuenta_suspendida(new.autor_id) then
    raise exception 'cuenta_suspendida';
  end if;
  return new;
end $$;
revoke execute on function rechazar_mensaje_chat_suspendido() from public, anon, authenticated;
drop trigger if exists rechazar_mensaje_suspendido on mensajes_chat;
create trigger rechazar_mensaje_suspendido before insert on mensajes_chat
  for each row execute function rechazar_mensaje_chat_suspendido();

-- Escribir en el chat de un partido (043)
create or replace function rechazar_mensaje_partido_suspendido() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_autor uuid;
begin
  if new.lado in ('j1', 'j2') then
    select case new.lado when 'j1' then c.jugador1_id else c.jugador2_id end
      into v_autor from chats_partido c where c.id = new.chat_id;
    if cuenta_suspendida(v_autor) then raise exception 'cuenta_suspendida'; end if;
  end if;
  return new;
end $$;
revoke execute on function rechazar_mensaje_partido_suspendido() from public, anon, authenticated;
drop trigger if exists rechazar_mensaje_suspendido on mensajes_partido;
create trigger rechazar_mensaje_suspendido before insert on mensajes_partido
  for each row execute function rechazar_mensaje_partido_suspendido();

-- Volver a publicar sus canchas (el admin sí puede). No levanta aquí la sanción vencida:
-- se mira el plazo, y sancion_quitar devuelve las canchas al levantarla.
create or replace function rechazar_cancha_suspendida() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not new.activa or es_admin() then return new; end if;
  if tg_op = 'UPDATE' then
    if old.activa then return new; end if;
  end if;
  if exists (select 1 from usuarios u
              where u.id = new.dueno_id and u.suspendida_en is not null
                and (u.suspendida_hasta is null or u.suspendida_hasta > now())) then
    raise exception 'cuenta_suspendida';
  end if;
  return new;
end $$;
revoke execute on function rechazar_cancha_suspendida() from public, anon, authenticated;
drop trigger if exists rechazar_cancha_suspendida on canchas;
create trigger rechazar_cancha_suspendida before insert or update of activa on canchas
  for each row execute function rechazar_cancha_suspendida();

-- Apuntarse a un partido (la 043, igual pero con el plazo de la suspensión)
create or replace function apuntarme_partido(p_alerta uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  a      alertas_jugador%rowtype;
  r      reservas%rowtype;
  u      usuarios%rowtype;
  v_cel  text;
  v_id   uuid;
begin
  if auth.uid() is null then raise exception 'requiere_cuenta'; end if;
  -- Bloquea la alerta: dos jugadores a la vez no pueden tomar el mismo cupo
  select * into a from alertas_jugador where id = p_alerta for update;
  if not found then raise exception 'alerta_no_disponible'; end if;
  select * into r from reservas where id = a.reserva_id;
  if a.estado <> 'abierta' or r.estado <> 'confirmada' or r.inicio <= now() then
    raise exception 'alerta_no_disponible';
  end if;
  if auth.uid() in (a.jugador_id, a.dueno_id) then raise exception 'es_tu_partido'; end if;

  if cuenta_suspendida(auth.uid()) then raise exception 'cuenta_suspendida'; end if;
  select * into u from usuarios where id = auth.uid();
  if not found then raise exception 'requiere_cuenta'; end if;
  if u.rol <> 'cliente' then raise exception 'solo_jugadores'; end if;
  if sms_activo() and u.celular_verificado is null then raise exception 'celular_sin_verificar'; end if;
  v_cel := coalesce(u.celular_verificado, u.celular);
  if coalesce(v_cel, '') !~ '^9[0-9]{8}$' then raise exception 'sin_celular'; end if;
  if exists (select 1 from clientes_bloqueados b
              where b.celular = v_cel and (b.dueno_id is null or b.dueno_id = a.dueno_id)
                and (b.hasta is null or b.hasta > now())) then
    raise exception 'cliente_bloqueado';
  end if;
  if exists (select 1 from chats_partido c where c.alerta_id = a.id and c.jugador2_id = auth.uid()) then
    raise exception 'ya_apuntado';
  end if;
  -- Como mucho 3 partidos por sumarse a la vez y 10 por día
  if (select count(*) from chats_partido c
        join alertas_jugador x on x.id = c.alerta_id
        join reservas rr on rr.id = x.reserva_id
       where c.jugador2_id = auth.uid() and c.estado = 'abierto' and rr.inicio > now()) >= 3 then
    raise exception 'demasiados_partidos';
  end if;
  if (select count(*) from chats_partido c
       where c.jugador2_id = auth.uid() and c.created_at > now() - interval '1 day') >= 10 then
    raise exception 'muy_rapido';
  end if;
  if (select count(*) from chats_partido c where c.alerta_id = a.id and not c.cupo_libre) >= a.cupos then
    raise exception 'alerta_completa';
  end if;

  insert into chats_partido (alerta_id, jugador1_id, jugador2_id)
  values (a.id, a.jugador_id, auth.uid())
  returning id into v_id;
  insert into mensajes_partido (chat_id, lado, texto)
  values (v_id, 'sistema',
          coalesce(primer_nombre(u.nombre), 'Un jugador') ||
          ' se apuntó al partido. Pónganse de acuerdo aquí: EasyFut no comparte sus celulares ni correos.');
  return v_id;
end $$;
revoke execute on function apuntarme_partido(uuid) from public, anon;
grant execute on function apuntarme_partido(uuid) to authenticated;

-- 1c. Lo que usa el admin ------------------------------------------------------------
-- Suspender por correo. Desde un reporte: la persona tiene que ser una de las dos del
-- chat reportado, y el reporte queda revisado.
create or replace function admin_sancionar(p_correo text, p_motivo text, p_dias int default null,
                                           p_detalle text default null, p_origen text default 'manual',
                                           p_referencia uuid default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_uid    uuid;
  v_correo text;
  v_origen text := coalesce(nullif(btrim(p_origen), ''), 'manual');
  v_ref    uuid := case when coalesce(nullif(btrim(p_origen), ''), 'manual') like 'reporte_%' then p_referencia end;
  v_id     uuid;
begin
  if not es_admin() then raise exception 'sin_permiso'; end if;
  if v_origen not in ('manual', 'reporte_chat', 'reporte_partido', 'faltas') then raise exception 'origen_invalido'; end if;
  select au.id, au.email::text into v_uid, v_correo
    from auth.users au where lower(au.email) = lower(btrim(coalesce(p_correo, '')));
  if v_uid is null then raise exception 'cuenta_no_existe'; end if;
  if v_origen = 'reporte_chat' and not exists (
       select 1 from reportes_chat x join chats c on c.id = x.chat_id
        where x.id = v_ref and v_uid in (c.dueno_id, c.cliente_id)) then
    raise exception 'no_es_del_reporte';
  end if;
  if v_origen = 'reporte_partido' and not exists (
       select 1 from reportes_partido x join chats_partido c on c.id = x.chat_id
        where x.id = v_ref and v_uid in (c.jugador1_id, c.jugador2_id)) then
    raise exception 'no_es_del_reporte';
  end if;

  v_id := sancion_poner(v_uid, p_motivo, p_dias, p_detalle, v_origen, v_ref, auth.uid());

  if v_origen = 'reporte_chat' then
    update reportes_chat
       set estado = 'revisado', revisado_por = auth.uid(), revisado_en = now(),
           nota_admin = left(coalesce(nota_admin || ' · ', '') || 'Se suspendió la cuenta de ' || v_correo, 500)
     where id = v_ref;
  elsif v_origen = 'reporte_partido' then
    update reportes_partido
       set estado = 'revisado', revisado_por = auth.uid(), revisado_en = now(),
           nota_admin = left(coalesce(nota_admin || ' · ', '') || 'Se suspendió la cuenta de ' || v_correo, 500)
     where id = v_ref;
  end if;
  return v_id;
end $$;
revoke execute on function admin_sancionar(text, text, int, text, text, uuid) from public, anon;
grant execute on function admin_sancionar(text, text, int, text, text, uuid) to authenticated;

-- Levantar la sanción activa de una cuenta (por correo)
create or replace function admin_levantar_sancion(p_correo text, p_nota text default null) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid;
begin
  if not es_admin() then raise exception 'sin_permiso'; end if;
  select au.id into v_uid from auth.users au where lower(au.email) = lower(btrim(coalesce(p_correo, '')));
  if v_uid is null then raise exception 'cuenta_no_existe'; end if;
  perform vencer_suspensiones(v_uid);
  if not exists (select 1 from sanciones where usuario_id = v_uid and levantada_en is null) then
    raise exception 'sancion_no_activa';
  end if;
  return sancion_quitar(v_uid, auth.uid(), coalesce(texto_limpio(p_nota), 'Levantada por EasyFut'), false);
end $$;
revoke execute on function admin_levantar_sancion(text, text) from public, anon;
grant execute on function admin_levantar_sancion(text, text) to authenticated;

-- Faltas (029/034) ahora pasa por las sanciones: queda en el historial
create or replace function admin_suspender_cuenta(p_usuario uuid, p_suspender boolean) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if not es_admin() then raise exception 'sin_permiso'; end if;
  if not exists (select 1 from usuarios where id = p_usuario) then return false; end if;
  if p_suspender then
    -- Si ya tiene una sanción activa (por ejemplo, por estafa) se deja como está
    if not exists (select 1 from sanciones where usuario_id = p_usuario and levantada_en is null) then
      perform sancion_poner(p_usuario, 'faltas', null, 'Suspendida desde Faltas', 'faltas', null, auth.uid());
    end if;
  else
    perform sancion_quitar(p_usuario, auth.uid(), 'Reactivada desde Faltas', false);
  end if;
  return true;
end $$;
revoke execute on function admin_suspender_cuenta(uuid, boolean) from public, anon;
grant execute on function admin_suspender_cuenta(uuid, boolean) to authenticated;

-- El tablero: sanciones activas, levantadas o todas; se busca por correo, nombre o celular
create or replace function admin_sanciones(p_buscar text default null, p_estado text default 'activas')
returns table (id uuid, usuario_id uuid, correo text, nombre text, rol text, celular text,
               motivo text, detalle text, dias int, hasta timestamptz, origen text, referencia uuid,
               canchas_pausadas int, creada_por text, created_at timestamptz,
               levantada_en timestamptz, levantada_por text, nota_levantar text, activa boolean,
               sanciones_cuenta bigint, coincidencias bigint)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare
  v_q      text := lower(left(btrim(coalesce(p_buscar, '')), 100));
  v_dig    text := regexp_replace(left(coalesce(p_buscar, ''), 100), '\D', '', 'g');
  v_estado text := coalesce(nullif(btrim(p_estado), ''), 'activas');
begin
  if not es_admin() then raise exception 'sin_permiso'; end if;
  if v_estado not in ('activas', 'levantadas', 'todas') then raise exception 'estado_invalido'; end if;
  perform vencer_suspensiones();
  return query
    select s.id, s.usuario_id, au.email::text, u.nombre, coalesce(u.rol, 'cliente'),
           coalesce(u.celular_verificado, u.celular),
           s.motivo, s.detalle, s.dias, s.hasta, s.origen, s.referencia,
           cardinality(s.canchas_pausadas),
           coalesce(nullif(btrim(pc.nombre), ''), ac.email::text),
           s.created_at, s.levantada_en,
           coalesce(nullif(btrim(pl.nombre), ''), al.email::text),
           s.nota_levantar, s.levantada_en is null,
           (select count(*) from sanciones t where t.usuario_id = s.usuario_id),
           count(*) over ()
      from sanciones s
      join usuarios u on u.id = s.usuario_id
      left join auth.users au on au.id = s.usuario_id
      left join usuarios pc on pc.id = s.creada_por
      left join auth.users ac on ac.id = s.creada_por
      left join usuarios pl on pl.id = s.levantada_por
      left join auth.users al on al.id = s.levantada_por
     where case v_estado
             when 'activas'    then s.levantada_en is null
             when 'levantadas' then s.levantada_en is not null
             else true
           end
       and (v_q = ''
            or strpos(lower(coalesce(au.email::text, '')), v_q) > 0
            or strpos(lower(coalesce(u.nombre, '')), v_q) > 0
            or (v_q ~ '^[0-9 +()-]+$' and length(v_dig) >= 3
                and strpos(coalesce(u.celular_verificado, u.celular, ''), v_dig) > 0))
     order by (s.levantada_en is null) desc, s.created_at desc
     limit 200;
end $$;
revoke execute on function admin_sanciones(text, text) from public, anon;
grant execute on function admin_sanciones(text, text) to authenticated;

-- Números del tablero
create or replace function admin_resumen_sanciones()
returns table (activas bigint, sin_fecha bigint, vencen_semana bigint, ultimos_30 bigint, reincidentes bigint)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not es_admin() then raise exception 'sin_permiso'; end if;
  perform vencer_suspensiones();
  return query
    select count(*) filter (where s.levantada_en is null),
           count(*) filter (where s.levantada_en is null and s.hasta is null),
           count(*) filter (where s.levantada_en is null and s.hasta <= now() + interval '7 days'),
           count(*) filter (where s.created_at > now() - interval '30 days'),
           (select count(*) from (select 1 from sanciones t group by t.usuario_id having count(*) > 1) x)
      from sanciones s;
end $$;
revoke execute on function admin_resumen_sanciones() from public, anon;
grant execute on function admin_resumen_sanciones() to authenticated;

-- Para la persona: ¿estoy suspendida?, ¿por qué y hasta cuándo? (sin el detalle interno)
create or replace function mi_sancion()
returns table (motivo text, hasta timestamptz, desde timestamptz)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
begin
  if auth.uid() is null then return; end if;
  perform vencer_suspensiones(auth.uid());
  return query
    select s.motivo, s.hasta, s.created_at
      from sanciones s
     where s.usuario_id = auth.uid() and s.levantada_en is null;
end $$;
revoke execute on function mi_sancion() from public, anon;
grant execute on function mi_sancion() to authenticated;

-- Si pg_cron está activo, las suspensiones con plazo se levantan solas cada 15 minutos
-- (sin pg_cron se levantan igual: al volver la persona o al abrir Sanciones).
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('vencer-suspensiones', '*/15 * * * *', 'select public.vencer_suspensiones()');
  end if;
end $$;

-- 2. JUGADORES CON SU CORREO -----------------------------------------------------------
-- Cambian las columnas: se borra y se vuelve a crear
drop function if exists admin_clientes(text);
create function admin_clientes(p_buscar text default null)
returns table (celular text, nombre text, correo text, usuario_id uuid, total bigint, pagadas bigint,
               vencidas bigint, canceladas bigint, pagos_falsos bigint, ultima timestamptz, conexiones bigint,
               bloqueado boolean, bloqueo_hasta timestamptz, bloqueo_motivo text, suspendida boolean)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare
  v_q   text := lower(left(btrim(coalesce(p_buscar, '')), 100));
  v_dig text := regexp_replace(left(coalesce(p_buscar, ''), 100), '\D', '', 'g');
begin
  if not es_admin() then raise exception 'sin_permiso'; end if;
  return query
    select r.celular_cliente,
           (array_agg(r.nombre_cliente order by r.created_at desc))[1],
           (array_agg(au.email::text order by r.created_at desc) filter (where au.email is not null))[1],
           (array_agg(r.cliente_id order by r.created_at desc) filter (where r.cliente_id is not null))[1],
           count(*),
           count(*) filter (where r.estado = 'confirmada'),
           count(*) filter (where r.estado = 'expirada'
                            or (r.estado = 'pendiente' and r.pago_avisado_en is null and r.expira_en < now())),
           count(*) filter (where r.estado = 'cancelada' and r.pago_rechazado_en is null),
           count(*) filter (where r.pago_rechazado_en is not null),
           max(r.created_at),
           count(distinct r.ip),
           b.id is not null,
           b.hasta,
           b.motivo,
           coalesce(bool_or(p.suspendida_en is not null and (p.suspendida_hasta is null or p.suspendida_hasta > now())), false)
      from reservas r
      left join auth.users au on au.id = r.cliente_id
      left join usuarios p on p.id = r.cliente_id
      left join clientes_bloqueados b
        on b.celular = r.celular_cliente and b.dueno_id is null and (b.hasta is null or b.hasta > now())
     where r.estado <> 'bloqueo'
       and r.celular_cliente ~ '^9[0-9]{8}$'
     group by r.celular_cliente, b.id, b.hasta, b.motivo
    having v_q = ''
        or (v_q ~ '^[0-9 +()-]+$' and length(v_dig) >= 3 and strpos(r.celular_cliente, v_dig) > 0)
        or bool_or(strpos(lower(coalesce(r.nombre_cliente, '')), v_q) > 0)
        or bool_or(strpos(lower(coalesce(au.email::text, '')), v_q) > 0)
     order by (count(*) filter (where r.pago_rechazado_en is not null)
               + count(*) filter (where r.estado = 'expirada')) desc,
              max(r.created_at) desc
     limit 200;
end $$;
revoke execute on function admin_clientes(text) from public, anon;
grant execute on function admin_clientes(text) to authenticated;

-- 3. CUADRE: LOS ÚLTIMOS DÍAS CON RECARGAS ---------------------------------------------
-- Cada recarga cuenta el día en que el dueño la envió (hora de Lima), aunque se apruebe después.
create or replace function admin_dias_cuadre(p_dias int default 31)
returns table (dia date, recargas bigint, aprobadas bigint, por_cuadrar bigint, por_aprobar bigint, monto numeric)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare
  v_desde date := (now() at time zone 'America/Lima')::date - least(greatest(coalesce(p_dias, 31), 1), 366);
begin
  if not es_admin() then raise exception 'sin_permiso'; end if;
  return query
    select (r.created_at at time zone 'America/Lima')::date,
           count(*),
           count(*) filter (where r.estado = 'aprobada'),
           count(*) filter (where r.estado = 'aprobada' and r.cuadrada_en is null),
           count(*) filter (where r.estado = 'pendiente'),
           coalesce(sum(r.monto) filter (where r.estado = 'aprobada'), 0)
      from recargas_saldo r
     where r.created_at >= (v_desde::timestamp at time zone 'America/Lima')
     group by 1
     order by 1 desc;
end $$;
revoke execute on function admin_dias_cuadre(int) from public, anon;
grant execute on function admin_dias_cuadre(int) to authenticated;
