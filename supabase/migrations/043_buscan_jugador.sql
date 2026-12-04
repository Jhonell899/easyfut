-- =============================================================================
-- 043 · «Falta un jugador»: el dueño busca jugadores para un partido (2026-12-04)
--
-- 1. El DUEÑO (rentador), en una reserva CONFIRMADA de su cancha hecha por un jugador
--    con cuenta (el jugador 1), pone «Faltan N jugadores» (1 a 10) con una nota corta.
-- 2. La alerta se ve SOLO en la pantalla (sin avisos push), para cualquier jugador:
--    primero las canchas más cercanas (si comparte su ubicación) o de su distrito; las
--    de otros distritos salen al final.
-- 3. Un jugador (el jugador 2) toca «Me apunto»: toma un cupo y se abre un chat SOLO
--    entre el jugador 1 y el jugador 2. Cada jugador que se apunta tiene su chat.
-- 4. El dueño NO lee el chat. Si va mal: primero CIERRA el chat y después decide si
--    vuelve a poner ese cupo DISPONIBLE (la alerta se abre de nuevo para otro jugador).
-- 5. Los jugadores pueden reportar el chat: llega al admin («Chats reportados», con
--    filtros). El admin solo lee un chat si alguien lo reportó, y puede cerrarlo.
--
-- PRIVACIDAD: en la lista y en el chat nadie ve celulares, correos, apellidos, ids de
-- cuenta ni el código de la reserva: solo el primer nombre del otro jugador, la cancha
-- y la hora. Los mensajes no guardan el id de quien escribe (solo "j1" o "j2").
-- SEGURIDAD: las tablas no se leen ni se escriben directo (salvo leer los mensajes del
-- propio chat); todo pasa por funciones que revisan quién eres, validan cada dato,
-- limpian el texto (sin caracteres de control ni invisibles) y limitan la cantidad.
-- Sin SQL dinámico: nada de lo que se escribe se ejecuta.
--
-- También: la Actividad del admin (042) muestra las alertas, los jugadores que se
-- apuntan, los chats cerrados y sus reportes.
--
-- Tablas nuevas: alertas_jugador, chats_partido, mensajes_partido, reportes_partido.
-- Requiere la 042. Va en una transacción: si algo falla, no cambia nada.
-- =============================================================================

begin;

-- 0. Ayudas ---------------------------------------------------------------------------
-- Texto limpio: sin caracteres de control (deja saltos de línea), sin caracteres
-- invisibles o que invierten el texto, sin espacios de más. Vacío → null.
create or replace function texto_limpio(p text) returns text
language sql immutable set search_path = public as $$
  select nullif(btrim(regexp_replace(
           regexp_replace(coalesce(p, ''), '[\x01-\x09\x0B-\x1F\x7F\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]', '', 'g'),
           '\n{3,}', E'\n\n', 'g')), '');
$$;
revoke execute on function texto_limpio(text) from public, anon, authenticated;

-- Solo el primer nombre (nunca el apellido)
create or replace function primer_nombre(p text) returns text
language sql immutable set search_path = public as $$
  select nullif(split_part(btrim(coalesce(p, '')), ' ', 1), '');
$$;
revoke execute on function primer_nombre(text) from public, anon, authenticated;

-- 1. Alertas «Falta un jugador» (una por reserva) -------------------------------------
create table if not exists alertas_jugador (
  id          uuid primary key default gen_random_uuid(),
  reserva_id  uuid not null unique references reservas(id) on delete cascade,
  cancha_id   uuid not null references canchas(id) on delete cascade,
  dueno_id    uuid not null references usuarios(id) on delete cascade,
  jugador_id  uuid not null references usuarios(id) on delete cascade,
  cupos       int  not null check (cupos between 1 and 10),
  nota        text check (nota is null or char_length(nota) between 1 and 140),
  estado      text not null default 'abierta' check (estado in ('abierta', 'cerrada')),
  creada_en   timestamptz not null default now(),
  cerrada_en  timestamptz
);
create index if not exists alertas_jugador_estado_idx on alertas_jugador (estado, creada_en desc);
alter table alertas_jugador enable row level security;
revoke all on alertas_jugador from anon, authenticated;
comment on table alertas_jugador is
  '«Falta un jugador»: el dueño busca N jugadores para una reserva confirmada. jugador_id = el jugador 1 (el que reservó).';

-- 2. Chats entre jugadores (uno por cada jugador que se apunta) ----------------------
create table if not exists chats_partido (
  id           uuid primary key default gen_random_uuid(),
  alerta_id    uuid not null references alertas_jugador(id) on delete cascade,
  jugador1_id  uuid not null references usuarios(id) on delete cascade,
  jugador2_id  uuid not null references usuarios(id) on delete cascade,
  estado       text not null default 'abierto' check (estado in ('abierto', 'cerrado')),
  cerrado_por  text check (cerrado_por in ('dueno', 'admin')),
  cerrado_en   timestamptz,
  cupo_libre   boolean not null default false,
  leido_j1     timestamptz,
  leido_j2     timestamptz,
  created_at   timestamptz not null default now(),
  unique (alerta_id, jugador2_id),
  check (jugador1_id <> jugador2_id),
  check (not cupo_libre or estado = 'cerrado')
);
create index if not exists chats_partido_j1_idx on chats_partido (jugador1_id, created_at desc);
create index if not exists chats_partido_j2_idx on chats_partido (jugador2_id, created_at desc);
alter table chats_partido enable row level security;
revoke all on chats_partido from anon, authenticated;
comment on table chats_partido is
  'Chat entre el jugador 1 (reservó) y un jugador 2 (se apuntó). cupo_libre: el dueño lo cerró y volvió a poner el cupo disponible.';

-- ¿El usuario actual es uno de los dos jugadores de este chat?
create or replace function es_participante_partido(p_chat uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from chats_partido c
                  where c.id = p_chat and auth.uid() in (c.jugador1_id, c.jugador2_id));
$$;
revoke execute on function es_participante_partido(uuid) from public, anon;
grant execute on function es_participante_partido(uuid) to authenticated;

-- 3. Mensajes (sin el id de quien escribe: solo el lado) -------------------------------
create table if not exists mensajes_partido (
  id         uuid primary key default gen_random_uuid(),
  chat_id    uuid not null references chats_partido(id) on delete cascade,
  lado       text not null check (lado in ('j1', 'j2', 'sistema')),
  texto      text not null check (char_length(texto) between 1 and 500),
  created_at timestamptz not null default now()
);
create index if not exists mensajes_partido_chat_idx on mensajes_partido (chat_id, created_at);
alter table mensajes_partido enable row level security;
revoke all on mensajes_partido from anon, authenticated;
grant select on mensajes_partido to authenticated;   -- solo leer; se escribe con enviar_mensaje_partido
drop policy if exists mensajes_partido_ver on mensajes_partido;
create policy mensajes_partido_ver on mensajes_partido for select to authenticated
  using (es_participante_partido(chat_id));

-- Mensajes en vivo (Realtime respeta la regla de arriba)
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables
                      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'mensajes_partido') then
    alter publication supabase_realtime add table mensajes_partido;
  end if;
end $$;

-- 4. Reportes del chat (llegan al admin) -----------------------------------------------
create table if not exists reportes_partido (
  id            uuid primary key default gen_random_uuid(),
  chat_id       uuid not null references chats_partido(id) on delete cascade,
  reportado_por uuid references usuarios(id) on delete set null,
  motivo        text not null check (motivo in ('acoso', 'estafa', 'spam', 'otro')),
  detalle       text check (detalle is null or char_length(detalle) <= 500),
  estado        text not null default 'pendiente' check (estado in ('pendiente', 'revisado')),
  nota_admin    text check (nota_admin is null or char_length(nota_admin) <= 500),
  revisado_por  uuid references usuarios(id) on delete set null,
  revisado_en   timestamptz,
  created_at    timestamptz not null default now()
);
create unique index if not exists reportes_partido_pendiente_unico
  on reportes_partido (chat_id, reportado_por) where estado = 'pendiente';
alter table reportes_partido enable row level security;
revoke all on reportes_partido from anon, authenticated;

-- ¿El chat sigue abierto para escribir? (hasta 1 día después del partido)
create or replace function chat_partido_abierto(p_chat uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from chats_partido c
      join alertas_jugador a on a.id = c.alerta_id
      join reservas r on r.id = a.reserva_id
     where c.id = p_chat and c.estado = 'abierto' and r.estado = 'confirmada'
       and now() < r.fin + interval '1 day');
$$;
revoke execute on function chat_partido_abierto(uuid) from public, anon, authenticated;

-- 5. EL DUEÑO ---------------------------------------------------------------------------
-- Poner (o cambiar) «Faltan N jugadores» en una reserva confirmada de su cancha.
-- Errores: sin_permiso, cupos_invalidos, sin_jugador, reserva_no_confirmada,
--          partido_empezado, cupos_ocupados, nota_larga
create or replace function poner_alerta_jugador(p_reserva uuid, p_cupos int, p_nota text default null)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  r        reservas%rowtype;
  v_dueno  uuid;
  v_nota   text := texto_limpio(p_nota);
  v_ocup   int;
  v_id     uuid;
begin
  if not es_dueno() then raise exception 'sin_permiso'; end if;
  if p_cupos is null or p_cupos < 1 or p_cupos > 10 then raise exception 'cupos_invalidos'; end if;
  if char_length(coalesce(v_nota, '')) > 140 then raise exception 'nota_larga'; end if;

  select * into r from reservas where id = p_reserva for update;
  if not found then raise exception 'sin_permiso'; end if;
  select c.dueno_id into v_dueno from canchas c where c.id = r.cancha_id;
  if v_dueno is distinct from auth.uid() then raise exception 'sin_permiso'; end if;
  -- Solo en reservas de un jugador con cuenta (los jugadores hablan entre jugadores)
  if r.cliente_id is null or r.creada_por_dueno or r.cliente_id = v_dueno
     or not exists (select 1 from usuarios u where u.id = r.cliente_id and u.rol = 'cliente') then
    raise exception 'sin_jugador';
  end if;
  if r.estado <> 'confirmada' then raise exception 'reserva_no_confirmada'; end if;
  if r.inicio <= now() then raise exception 'partido_empezado'; end if;

  select count(*) into v_ocup
    from chats_partido c join alertas_jugador a on a.id = c.alerta_id
   where a.reserva_id = r.id and not c.cupo_libre;
  if p_cupos < v_ocup then raise exception 'cupos_ocupados'; end if;

  insert into alertas_jugador (reserva_id, cancha_id, dueno_id, jugador_id, cupos, nota)
  values (r.id, r.cancha_id, v_dueno, r.cliente_id, p_cupos, v_nota)
  on conflict (reserva_id) do update
     set cupos = excluded.cupos, nota = excluded.nota, estado = 'abierta', cerrada_en = null
  returning id into v_id;
  return v_id;
end $$;
revoke execute on function poner_alerta_jugador(uuid, int, text) from public, anon;
grant execute on function poner_alerta_jugador(uuid, int, text) to authenticated;

-- Del dueño: ¿esta alerta es de una cancha suya? (con la sesión verificada)
create or replace function alerta_es_mia(p_alerta uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select es_dueno() and exists (select 1 from alertas_jugador a where a.id = p_alerta and a.dueno_id = auth.uid());
$$;
revoke execute on function alerta_es_mia(uuid) from public, anon, authenticated;

-- Dejar de buscar (los chats que ya están abiertos siguen)
create or replace function dejar_de_buscar_jugador(p_alerta uuid) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if not alerta_es_mia(p_alerta) then raise exception 'sin_permiso'; end if;
  update alertas_jugador set estado = 'cerrada', cerrada_en = now() where id = p_alerta and estado = 'abierta';
  return found;
end $$;
revoke execute on function dejar_de_buscar_jugador(uuid) from public, anon;
grant execute on function dejar_de_buscar_jugador(uuid) to authenticated;

-- Paso 1 si va mal: el dueño CIERRA el chat (no lo lee; los jugadores ya no escriben)
create or replace function cerrar_chat_partido(p_chat uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_alerta uuid;
begin
  select c.alerta_id into v_alerta from chats_partido c where c.id = p_chat;
  if v_alerta is null or not alerta_es_mia(v_alerta) then raise exception 'sin_permiso'; end if;
  update chats_partido set estado = 'cerrado', cerrado_por = 'dueno', cerrado_en = now()
   where id = p_chat and estado = 'abierto';
  if not found then return false; end if;
  insert into mensajes_partido (chat_id, lado, texto)
  values (p_chat, 'sistema', 'El dueño de la cancha cerró este chat. Ya no se pueden enviar mensajes.');
  return true;
end $$;
revoke execute on function cerrar_chat_partido(uuid) from public, anon;
grant execute on function cerrar_chat_partido(uuid) to authenticated;

-- Paso 2: volver a poner ese cupo DISPONIBLE (solo con el chat ya cerrado).
-- La alerta se abre de nuevo para otro jugador. Errores: sin_permiso, chat_abierto,
-- partido_empezado
create or replace function liberar_cupo_partido(p_chat uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  c chats_partido%rowtype;
begin
  select * into c from chats_partido where id = p_chat for update;
  if not found or not alerta_es_mia(c.alerta_id) then raise exception 'sin_permiso'; end if;
  if c.estado <> 'cerrado' then raise exception 'chat_abierto'; end if;
  if c.cupo_libre then return false; end if;
  if (select r.inicio from alertas_jugador a join reservas r on r.id = a.reserva_id where a.id = c.alerta_id) <= now() then
    raise exception 'partido_empezado';
  end if;
  update chats_partido set cupo_libre = true where id = p_chat;
  update alertas_jugador set estado = 'abierta', cerrada_en = null where id = c.alerta_id;
  return true;
end $$;
revoke execute on function liberar_cupo_partido(uuid) from public, anon;
grant execute on function liberar_cupo_partido(uuid) to authenticated;

-- Lo que ve el dueño de la alerta de una reserva (sin leer los chats)
create or replace function alerta_de_reserva(p_reserva uuid)
returns table (alerta_id uuid, cupos int, nota text, estado text, ocupados int, chats jsonb)
language plpgsql stable security definer set search_path = public as $$
begin
  if not es_dueno() or not exists (select 1 from reservas r join canchas k on k.id = r.cancha_id
                                    where r.id = p_reserva and k.dueno_id = auth.uid()) then
    raise exception 'sin_permiso';
  end if;
  return query
    select a.id, a.cupos, a.nota, a.estado,
           (select count(*)::int from chats_partido c where c.alerta_id = a.id and not c.cupo_libre),
           coalesce((select jsonb_agg(jsonb_build_object(
                       'id', c.id, 'jugador', primer_nombre(u.nombre), 'estado', c.estado,
                       'cerrado_por', c.cerrado_por, 'cupo_libre', c.cupo_libre, 'desde', c.created_at)
                       order by c.created_at)
                       from chats_partido c join usuarios u on u.id = c.jugador2_id
                      where c.alerta_id = a.id), '[]'::jsonb)
      from alertas_jugador a
     where a.reserva_id = p_reserva;
end $$;
revoke execute on function alerta_de_reserva(uuid) from public, anon;
grant execute on function alerta_de_reserva(uuid) to authenticated;

-- 6. LOS JUGADORES ------------------------------------------------------------------------
-- Partidos que buscan jugador: los más cercanos primero (con ubicación) o los del distrito
-- elegido; los demás al final. Solo datos públicos de la cancha (nada del jugador 1).
create or replace function partidos_buscan_jugador(p_lat double precision default null,
                                                   p_lng double precision default null,
                                                   p_distrito text default null)
returns table (alerta_id uuid, cancha text, distrito text, direccion text, inicio timestamptz,
               fin timestamptz, faltan int, nota text, km numeric, mio boolean, apuntado boolean)
language sql stable security definer set search_path = public as $$
  with lugar as (
    select case when p_lat between -90 and 90 and p_lng between -180 and 180 then p_lat end as lat,
           case when p_lat between -90 and 90 and p_lng between -180 and 180 then p_lng end as lng,
           left(btrim(coalesce(p_distrito, '')), 60) as distrito
  ), lista as (
    select a.id, k.nombre, k.distrito, k.direccion, r.inicio, r.fin,
           a.cupos - (select count(*)::int from chats_partido x where x.alerta_id = a.id and not x.cupo_libre) as faltan,
           a.nota,
           case when l.lat is not null and k.latitud is not null and k.longitud is not null then
             round((2 * 6371 * asin(least(1, sqrt(
               power(sin(radians(k.latitud::float8 - l.lat) / 2), 2) +
               cos(radians(l.lat)) * cos(radians(k.latitud::float8)) *
               power(sin(radians(k.longitud::float8 - l.lng) / 2), 2)))))::numeric, 1)
           end as km,
           auth.uid() is not null and auth.uid() in (a.jugador_id, a.dueno_id) as mio,
           exists (select 1 from chats_partido x where x.alerta_id = a.id and x.jugador2_id = auth.uid()) as apuntado,
           (l.distrito <> '' and lower(k.distrito) = lower(l.distrito)) as mi_distrito
      from alertas_jugador a
      join reservas r on r.id = a.reserva_id
      join canchas k on k.id = a.cancha_id
      cross join lugar l
     where a.estado = 'abierta' and r.estado = 'confirmada' and r.inicio > now() and k.activa
  )
  select id, nombre, distrito, direccion, inicio, fin, faltan, nota, km, mio, apuntado
    from lista
   where faltan > 0
   order by mi_distrito desc, km asc nulls last, inicio asc
   limit 50;
$$;
revoke execute on function partidos_buscan_jugador(double precision, double precision, text) from public;
grant execute on function partidos_buscan_jugador(double precision, double precision, text) to anon, authenticated;

-- «Me apunto»: toma un cupo y abre el chat con el jugador 1. Devuelve el id del chat.
-- Solo cuentas de jugador (no de dueño). Errores: requiere_cuenta, solo_jugadores,
--          alerta_no_disponible, alerta_completa, es_tu_partido, ya_apuntado,
--          cuenta_suspendida, sin_celular, celular_sin_verificar, cliente_bloqueado,
--          demasiados_partidos, muy_rapido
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

  select * into u from usuarios where id = auth.uid();
  if not found then raise exception 'requiere_cuenta'; end if;
  if u.rol <> 'cliente' then raise exception 'solo_jugadores'; end if;
  if u.suspendida_en is not null then raise exception 'cuenta_suspendida'; end if;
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

-- 7. EL CHAT ------------------------------------------------------------------------------
-- Datos del chat para uno de los dos jugadores: solo el primer nombre del otro
create or replace function datos_chat_partido(p_chat uuid)
returns table (chat_id uuid, soy text, otro_nombre text, cancha text, direccion text, distrito text,
               inicio timestamptz, fin timestamptz, nota text, estado text, cerrado_por text, abierto boolean)
language sql stable security definer set search_path = public as $$
  select c.id,
         case when c.jugador1_id = auth.uid() then 'j1' else 'j2' end,
         primer_nombre(case when c.jugador1_id = auth.uid() then u2.nombre else u1.nombre end),
         k.nombre, k.direccion, k.distrito, r.inicio, r.fin, a.nota, c.estado, c.cerrado_por,
         chat_partido_abierto(c.id)
    from chats_partido c
    join alertas_jugador a on a.id = c.alerta_id
    join reservas r on r.id = a.reserva_id
    join canchas k on k.id = a.cancha_id
    join usuarios u1 on u1.id = c.jugador1_id
    join usuarios u2 on u2.id = c.jugador2_id
   where c.id = p_chat and auth.uid() in (c.jugador1_id, c.jugador2_id);
$$;
revoke execute on function datos_chat_partido(uuid) from public, anon;
grant execute on function datos_chat_partido(uuid) to authenticated;

-- Enviar. Errores: texto_invalido, sin_permiso, chat_cerrado, muy_rapido
create or replace function enviar_mensaje_partido(p_chat uuid, p_texto text) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  c       chats_partido%rowtype;
  v_texto text := texto_limpio(p_texto);
  v_lado  text;
  v_id    uuid;
begin
  if v_texto is null or char_length(v_texto) > 500 then raise exception 'texto_invalido'; end if;
  select * into c from chats_partido where id = p_chat;
  if not found then raise exception 'sin_permiso'; end if;
  if auth.uid() = c.jugador1_id then v_lado := 'j1';
  elsif auth.uid() = c.jugador2_id then v_lado := 'j2';
  else raise exception 'sin_permiso';
  end if;
  if not chat_partido_abierto(c.id) then raise exception 'chat_cerrado'; end if;
  if (select count(*) from mensajes_partido m
       where m.chat_id = c.id and m.lado = v_lado and m.created_at > now() - interval '1 minute') >= 15 then
    raise exception 'muy_rapido';
  end if;

  insert into mensajes_partido (chat_id, lado, texto) values (c.id, v_lado, v_texto) returning id into v_id;
  if v_lado = 'j1' then update chats_partido set leido_j1 = now() where id = c.id;
  else update chats_partido set leido_j2 = now() where id = c.id;
  end if;
  return v_id;
end $$;
revoke execute on function enviar_mensaje_partido(uuid, text) from public, anon;
grant execute on function enviar_mensaje_partido(uuid, text) to authenticated;

create or replace function marcar_leido_partido(p_chat uuid) returns void
language sql security definer set search_path = public as $$
  update chats_partido
     set leido_j1 = case when jugador1_id = auth.uid() then now() else leido_j1 end,
         leido_j2 = case when jugador2_id = auth.uid() then now() else leido_j2 end
   where id = p_chat and auth.uid() in (jugador1_id, jugador2_id);
$$;
revoke execute on function marcar_leido_partido(uuid) from public, anon;
grant execute on function marcar_leido_partido(uuid) to authenticated;

-- Mis chats de partidos (como jugador 1 o como jugador 2)
create or replace function mis_chats_partido()
returns table (chat_id uuid, soy text, otro_nombre text, cancha text, inicio timestamptz,
               ultimo_texto text, ultimo_en timestamptz, no_leidos bigint, abierto boolean, estado text)
language sql stable security definer set search_path = public as $$
  select c.id,
         case when c.jugador1_id = auth.uid() then 'j1' else 'j2' end,
         primer_nombre(case when c.jugador1_id = auth.uid() then u2.nombre else u1.nombre end),
         k.nombre, r.inicio, um.texto, um.created_at,
         (select count(*) from mensajes_partido m
           where m.chat_id = c.id
             and m.lado <> case when c.jugador1_id = auth.uid() then 'j1' else 'j2' end
             and m.created_at > coalesce(case when c.jugador1_id = auth.uid() then c.leido_j1 else c.leido_j2 end,
                                         '-infinity')),
         chat_partido_abierto(c.id), c.estado
    from chats_partido c
    join alertas_jugador a on a.id = c.alerta_id
    join reservas r on r.id = a.reserva_id
    join canchas k on k.id = a.cancha_id
    join usuarios u1 on u1.id = c.jugador1_id
    join usuarios u2 on u2.id = c.jugador2_id
    left join lateral (select m.texto, m.created_at from mensajes_partido m
                        where m.chat_id = c.id order by m.created_at desc limit 1) um on true
   where auth.uid() in (c.jugador1_id, c.jugador2_id)
   order by coalesce(um.created_at, c.created_at) desc
   limit 50;
$$;
revoke execute on function mis_chats_partido() from public, anon;
grant execute on function mis_chats_partido() to authenticated;

-- Reportar el chat (llega al admin). Errores: sin_permiso, motivo_invalido, ya_reportado
create or replace function reportar_chat_partido(p_chat uuid, p_motivo text, p_detalle text default null)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_detalle text := texto_limpio(p_detalle);
  v_id uuid;
begin
  if not es_participante_partido(p_chat) then raise exception 'sin_permiso'; end if;
  if p_motivo is null or p_motivo not in ('acoso', 'estafa', 'spam', 'otro') then raise exception 'motivo_invalido'; end if;
  if char_length(coalesce(v_detalle, '')) > 500 then raise exception 'detalle_largo'; end if;
  insert into reportes_partido (chat_id, reportado_por, motivo, detalle)
  values (p_chat, auth.uid(), p_motivo, v_detalle)
  returning id into v_id;
  return v_id;
exception when unique_violation then
  raise exception 'ya_reportado';
end $$;
revoke execute on function reportar_chat_partido(uuid, text, text) from public, anon;
grant execute on function reportar_chat_partido(uuid, text, text) to authenticated;

-- 8. EL ADMIN -------------------------------------------------------------------------------
create or replace function admin_reportes_partido()
returns table (id uuid, chat_id uuid, motivo text, detalle text, estado text, nota_admin text,
               created_at timestamptz, reporta_nombre text, reporta_correo text,
               j1_nombre text, j1_correo text, j2_nombre text, j2_correo text,
               cancha text, inicio timestamptz, chat_cerrado boolean, cerrado_por text, mensajes bigint)
language plpgsql stable security definer set search_path = public, auth as $$
#variable_conflict use_column
begin
  if not es_admin() then raise exception 'sin_permiso'; end if;
  return query
    select p.id, p.chat_id, p.motivo, p.detalle, p.estado, p.nota_admin, p.created_at,
           ur.nombre, ar.email::text, u1.nombre, a1.email::text, u2.nombre, a2.email::text,
           k.nombre, r.inicio, c.estado = 'cerrado', c.cerrado_por,
           (select count(*) from mensajes_partido m where m.chat_id = p.chat_id)
      from reportes_partido p
      join chats_partido c on c.id = p.chat_id
      join alertas_jugador al on al.id = c.alerta_id
      join reservas r on r.id = al.reserva_id
      join canchas k on k.id = al.cancha_id
      left join usuarios ur on ur.id = p.reportado_por
      left join auth.users ar on ar.id = p.reportado_por
      join usuarios u1 on u1.id = c.jugador1_id
      left join auth.users a1 on a1.id = c.jugador1_id
      join usuarios u2 on u2.id = c.jugador2_id
      left join auth.users a2 on a2.id = c.jugador2_id
     order by (p.estado = 'pendiente') desc, p.created_at desc
     limit 200;
end $$;
revoke execute on function admin_reportes_partido() from public, anon;
grant execute on function admin_reportes_partido() to authenticated;

-- Mensajes de un chat entre jugadores, SOLO si alguien lo reportó
create or replace function admin_mensajes_partido(p_chat uuid)
returns table (id uuid, autor text, autor_nombre text, texto text, created_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not es_admin() then raise exception 'sin_permiso'; end if;
  if not exists (select 1 from reportes_partido p where p.chat_id = p_chat) then raise exception 'sin_reporte'; end if;
  return query
    select m.id, m.lado,
           case m.lado when 'j1' then u1.nombre when 'j2' then u2.nombre end,
           m.texto, m.created_at
      from mensajes_partido m
      join chats_partido c on c.id = m.chat_id
      join usuarios u1 on u1.id = c.jugador1_id
      join usuarios u2 on u2.id = c.jugador2_id
     where m.chat_id = p_chat
     order by m.created_at
     limit 500;
end $$;
revoke execute on function admin_mensajes_partido(uuid) from public, anon;
grant execute on function admin_mensajes_partido(uuid) to authenticated;

-- Marcar revisado y, si hace falta, cerrar el chat. Con p_cerrar = false reabre un chat que
-- cerró el admin (nunca uno que cerró el dueño ni uno cuyo cupo ya se liberó).
create or replace function admin_revisar_reporte_partido(p_id uuid, p_nota text, p_cerrar boolean default null)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_chat uuid;
begin
  if not es_admin() then raise exception 'sin_permiso'; end if;
  update reportes_partido
     set estado = 'revisado', nota_admin = left(texto_limpio(p_nota), 500),
         revisado_por = auth.uid(), revisado_en = now()
   where id = p_id
  returning chat_id into v_chat;
  if v_chat is null then raise exception 'no_existe'; end if;
  if p_cerrar then
    update chats_partido set estado = 'cerrado', cerrado_por = 'admin', cerrado_en = now()
     where id = v_chat and estado = 'abierto';
    if found then
      insert into mensajes_partido (chat_id, lado, texto)
      values (v_chat, 'sistema', 'EasyFut cerró este chat después de revisar un reporte.');
    end if;
  elsif p_cerrar = false then
    update chats_partido set estado = 'abierto', cerrado_por = null, cerrado_en = null
     where id = v_chat and estado = 'cerrado' and cerrado_por = 'admin' and not cupo_libre;
  end if;
end $$;
revoke execute on function admin_revisar_reporte_partido(uuid, text, boolean) from public, anon;
grant execute on function admin_revisar_reporte_partido(uuid, text, boolean) to authenticated;

-- 9. Actividad del admin (042) con lo nuevo: alertas, jugadores apuntados, chats cerrados
--    y sus reportes. Es la misma función de la 042 con tres partes más.
create or replace function public.admin_actividad(
  p_categoria text        default null,
  p_usuario   uuid        default null,
  p_buscar    text        default null,
  p_desde     timestamptz default null,
  p_hasta     timestamptz default null,
  p_limite    int         default 200)
returns table (cuando timestamptz, categoria text, evento text, detalle text, monto numeric,
               referencia text, cancha text, partido timestamptz, actor text,
               usuario_id uuid, usuario_nombre text, usuario_correo text, usuario_tipo text,
               otro_id uuid, otro_nombre text, otro_correo text, otro_tipo text)
language plpgsql stable security definer set search_path = public, auth as $$
#variable_conflict use_column
declare
  v_cat   text := nullif(btrim(coalesce(p_categoria, '')), '');
  v_q     text := lower(left(btrim(coalesce(p_buscar, '')), 100));
  v_desde timestamptz := coalesce(p_desde, case when p_usuario is null then now() - interval '30 days'
                                                 else '-infinity'::timestamptz end);
  v_hasta timestamptz := coalesce(p_hasta, 'infinity'::timestamptz);
  v_lim   int := least(greatest(coalesce(p_limite, 200), 1), 500);
begin
  if not public.es_admin() then raise exception 'sin_permiso'; end if;
  if v_cat is not null and v_cat not in ('cuentas', 'reservas', 'pagos', 'recargas', 'reportes', 'accesos') then
    raise exception 'categoria_invalida';
  end if;

  return query
  with ev as (
    ---------------------------------------------------------------- CUENTAS
    select u.created_at as cuando, 'cuentas'::text as categoria, 'cuenta_creada'::text as evento,
           case when u.email_confirmed_at is null then 'Correo sin confirmar' end::text as detalle,
           null::numeric as monto, null::text as referencia, null::uuid as cancha_id,
           null::timestamptz as partido, null::text as actor, u.id as usuario_id, null::uuid as otro_id
      from auth.users u
     where (v_cat is null or v_cat = 'cuentas') and u.created_at between v_desde and v_hasta

    union all  -- suspensión y reactivación (registro de dinero: usuarios.suspendida_en)
    select b.creado_en, 'cuentas',
           case when b.despues ->> 'suspendida_en' is null then 'cuenta_reactivada' else 'cuenta_suspendida' end,
           null, null, null, null, null,
           case when b.actor is null then 'sistema' when b.es_admin then 'admin' else 'cuenta' end,
           b.dueno_id, null
      from bitacora_dinero b
     where (v_cat is null or v_cat = 'cuentas')
       and b.tabla = 'usuarios' and b.accion = 'update' and b.despues ? 'suspendida_en'
       and b.creado_en between v_desde and v_hasta

    --------------------------------------------------------------- RESERVAS
    union all  -- reserva hecha (por el jugador o anotada por el dueño)
    select r.created_at, 'reservas', 'reserva_creada',
           case when r.creada_por_dueno then concat_ws(' ', 'Anotada por el dueño',
                                                       case when r.cliente_id is null then 'para ' || r.nombre_cliente end) end,
           r.monto, r.codigo, r.cancha_id, r.inicio,
           case when r.creada_por_dueno then 'dueno' else 'jugador' end,
           r.cliente_id, c.dueno_id
      from reservas r
      join canchas c on c.id = r.cancha_id
     where (v_cat is null or v_cat = 'reservas') and r.estado <> 'bloqueo'
       and r.created_at between v_desde and v_hasta

    union all  -- cambios de estado y pago recibido (registro de dinero, desde la 034)
    select b.creado_en,
           case when b.despues ? 'estado' then 'reservas' else 'pagos' end,
           case when b.despues ? 'estado' then 'reserva_' || (b.despues ->> 'estado') else 'reserva_pagada' end,
           nullif(concat_ws(' · ',
             case when b.despues ->> 'estado' = 'cancelada' then
               case r.cancelada_por when 'cancha' then 'La canceló la cancha'
                                    when 'jugador' then 'La canceló el jugador' end end,
             case when b.despues ->> 'estado' = 'cancelada' then r.motivo_cancelacion end,
             case when b.despues ? 'estado' and b.despues ->> 'pagado_en' is not null then 'con el pago recibido' end
           ), ''),
           r.monto, r.codigo, r.cancha_id, r.inicio,
           case when b.actor is null then 'sistema'
                when b.actor = c.dueno_id then 'dueno'
                when b.actor = r.cliente_id then 'jugador'
                when b.es_admin then 'admin'
                else 'otro' end,
           r.cliente_id, c.dueno_id
      from bitacora_dinero b
      join reservas r on r.id = case when b.registro ~ '^[0-9a-f-]{36}$' then b.registro::uuid end
      join canchas c on c.id = r.cancha_id
     where b.tabla = 'reservas' and b.accion = 'update' and r.estado <> 'bloqueo'
       and (b.despues ? 'estado' or b.despues ->> 'pagado_en' is not null)
       and (v_cat is null or v_cat = case when b.despues ? 'estado' then 'reservas' else 'pagos' end)
       and b.creado_en between v_desde and v_hasta

    ------------------------------------------------------------------ PAGOS
    union all  -- historial del pago: "Ya pagué", "No me llegó", reclamos, decisión de EasyFut…
    select h.creado_en, 'pagos', 'pago_' || h.evento, null, r.monto, r.codigo, r.cancha_id, r.inicio,
           case when h.evento in ('aviso', 'rescate', 'tardio', 'reclamo', 'acepta', 'diferencia') then 'jugador'
                when h.evento in ('rechazo', 'deshacer', 'mantiene', 'tardio_llego', 'tardio_no_llego',
                                  'monto_incompleto') then 'dueno'
                when h.evento in ('resuelto_pagado', 'resuelto_no_pagado') then 'admin'
                else 'sistema' end,
           r.cliente_id, c.dueno_id
      from historial_pago h
      join reservas r on r.id = h.reserva_id
      join canchas c on c.id = r.cancha_id
     where (v_cat is null or v_cat = 'pagos') and h.evento <> 'confirmada'
       and h.creado_en between v_desde and v_hasta

    union all  -- devoluciones: pendiente, hecha, reclamada y resuelta
    select x.cuando, 'pagos', x.evento,
           case when x.evento = 'devolucion_pendiente' then
             d.porcentaje || '% · ' || case d.motivo when 'cierre' then 'cierre de la cancha'
                                                    when 'cancha' then 'la canceló la cancha'
                                                    else 'la canceló el jugador' end
           end,
           d.monto, r.codigo, r.cancha_id, r.inicio, x.actor, d.cliente_id, d.dueno_id
      from devoluciones d
      join reservas r on r.id = d.reserva_id
      cross join lateral (values
        (d.created_at,   'devolucion_pendiente', 'sistema'),
        (d.devuelta_en,  'devolucion_hecha',     'dueno'),
        (d.reclamada_en, 'devolucion_reclamada', 'jugador'),
        (d.resuelta_en,  'devolucion_resuelta',  'admin')
      ) as x(cuando, evento, actor)
     where (v_cat is null or v_cat = 'pagos') and x.cuando between v_desde and v_hasta

    --------------------------------------------------- RECARGAS Y CRÉDITOS
    union all  -- recarga pedida (con su estado de hoy)
    select s.created_at, 'recargas', 'recarga_pedida',
           concat_ws(' · ', upper(s.medio),
                     case s.estado when 'pendiente' then 'por aprobar' when 'aprobada' then 'aprobada' else 'rechazada' end,
                     case when s.creditos is not null then s.creditos::text || ' créditos' end),
           s.monto, s.operacion, null, null, 'dueno', s.dueno_id, null
      from recargas_saldo s
     where (v_cat is null or v_cat = 'recargas') and s.created_at between v_desde and v_hasta

    union all  -- recarga rechazada
    select s.revisada_en, 'recargas', 'recarga_rechazada', s.nota, s.monto, s.operacion, null, null,
           'admin', s.dueno_id, s.revisada_por
      from recargas_saldo s
     where (v_cat is null or v_cat = 'recargas') and s.estado = 'rechazada'
       and s.revisada_en between v_desde and v_hasta

    union all  -- créditos: acreditados por recarga, usados por reserva, regalos, bonos, ajustes
    select m.created_at, 'recargas', 'creditos_' || m.tipo, m.detalle, m.monto,
           coalesce(r.codigo, s.operacion), r.cancha_id, r.inicio,
           case when m.creado_por is null then 'sistema' when m.creado_por = m.dueno_id then 'dueno' else 'admin' end,
           m.dueno_id, null
      from movimientos_saldo m
      left join reservas r on r.id = m.reserva_id
      left join recargas_saldo s on s.id = m.recarga_id
     where (v_cat is null or v_cat = 'recargas') and m.created_at between v_desde and v_hasta

    --------------------------------------------------------------- REPORTES
    union all  -- reportes (casos) abiertos y cerrados
    select x.cuando, 'reportes', x.evento,
           case when x.evento = 'reporte_abierto' then
             'Lo abrió el ' || case k.abierto_por when 'dueno' then 'dueño' else 'jugador' end || ' · ' ||
             case k.motivo when 'devolucion' then 'devolución' when 'no_se_presento' then 'no se presentó'
                           when 'pago' then 'pago' when 'cancha' then 'la cancha'
                           when 'comportamiento' then 'comportamiento' else 'otro' end
           end,
           null, r.codigo, r.cancha_id, r.inicio, x.actor,
           case k.abierto_por when 'dueno' then k.dueno_id else k.cliente_id end,
           case k.abierto_por when 'dueno' then k.cliente_id else k.dueno_id end
      from casos k
      join reservas r on r.id = k.reserva_id
      cross join lateral (values
        (k.created_at, 'reporte_abierto', case k.abierto_por when 'dueno' then 'dueno' else 'jugador' end),
        (k.cerrado_en, 'reporte_cerrado', 'admin')
      ) as x(cuando, evento, actor)
     where (v_cat is null or v_cat = 'reportes') and x.cuando between v_desde and v_hasta

    union all  -- chats reportados
    select rc.created_at, 'reportes', 'chat_reportado',
           concat_ws(' · ', case rc.motivo when 'acoso' then 'acoso' when 'estafa' then 'estafa'
                                           when 'spam' then 'spam' else 'otro' end, rc.detalle),
           null, null, null, null, null,
           rc.reportado_por,
           case when rc.reportado_por = ch.dueno_id then ch.cliente_id else ch.dueno_id end
      from reportes_chat rc
      join chats ch on ch.id = rc.chat_id
     where (v_cat is null or v_cat = 'reportes') and rc.created_at between v_desde and v_hasta

    union all  -- reseñas denunciadas
    select rr.created_at, 'reportes', 'resena_reportada', rr.motivo, null, null, re.cancha_id, null, null,
           case when rr.origen ~ '^[0-9a-f-]{36}$' then rr.origen::uuid end, null
      from reportes_resenas rr
      join resenas re on re.id = rr.resena_id
     where (v_cat is null or v_cat = 'reportes') and rr.created_at between v_desde and v_hasta

    union all  -- faltas (no se presentó)
    select f.created_at, 'reportes', 'falta', null, null, r.codigo, f.cancha_id, r.inicio, 'dueno',
           f.usuario_id, null
      from faltas f
      left join reservas r on r.id = f.reserva_id
     where (v_cat is null or v_cat = 'reportes') and f.created_at between v_desde and v_hasta

    ---------------------------------------------- BUSCAN JUGADOR (043)
    union all  -- el dueño puso «Faltan N jugadores»
    select al.creada_en, 'reservas', 'alerta_jugador',
           'Faltan ' || al.cupos || case when al.cupos = 1 then ' jugador' else ' jugadores' end,
           null, r.codigo, al.cancha_id, r.inicio, 'dueno', al.jugador_id, al.dueno_id
      from alertas_jugador al
      join reservas r on r.id = al.reserva_id
     where (v_cat is null or v_cat = 'reservas') and al.creada_en between v_desde and v_hasta

    union all  -- un jugador se apuntó y, si pasó, se cerró su chat
    select x.cuando, 'reservas', x.evento, null, null, r.codigo, al.cancha_id, r.inicio, x.actor,
           cp.jugador2_id, cp.jugador1_id
      from chats_partido cp
      join alertas_jugador al on al.id = cp.alerta_id
      join reservas r on r.id = al.reserva_id
      cross join lateral (values
        (cp.created_at, 'jugador_apuntado',     'jugador'),
        (cp.cerrado_en, 'chat_partido_cerrado', cp.cerrado_por)
      ) as x(cuando, evento, actor)
     where (v_cat is null or v_cat = 'reservas') and x.cuando between v_desde and v_hasta

    union all  -- reportes del chat entre jugadores
    select rp.created_at, 'reportes', 'chat_partido_reportado',
           concat_ws(' · ', case rp.motivo when 'acoso' then 'acoso' when 'estafa' then 'estafa'
                                           when 'spam' then 'spam' else 'otro' end, rp.detalle),
           null, null, al.cancha_id, r.inicio, 'jugador',
           rp.reportado_por,
           case when rp.reportado_por = cp.jugador1_id then cp.jugador2_id else cp.jugador1_id end
      from reportes_partido rp
      join chats_partido cp on cp.id = rp.chat_id
      join alertas_jugador al on al.id = cp.alerta_id
      join reservas r on r.id = al.reserva_id
     where (v_cat is null or v_cat = 'reportes') and rp.created_at between v_desde and v_hasta

    ---------------------------------------------------------------- ACCESOS
    union all
    select a.created_at, 'accesos', 'acceso_' || a.evento, a.ip, null, null, null, null, null,
           a.usuario_id, null
      from historial_accesos a
     where (v_cat is null or v_cat = 'accesos') and a.created_at between v_desde and v_hasta
  )
  select ev.cuando, ev.categoria, ev.evento, ev.detalle, ev.monto, ev.referencia, ca.nombre, ev.partido,
         ev.actor,
         ev.usuario_id, pu.nombre, uu.email::text,
         case when pu.id is not null then concat_ws(' · ', case when pu.es_admin then 'Admin' end,
                                                     case when pu.rol = 'dueno' then 'Dueño' else 'Jugador' end) end,
         ev.otro_id, po.nombre, uo.email::text,
         case when po.id is not null then concat_ws(' · ', case when po.es_admin then 'Admin' end,
                                                     case when po.rol = 'dueno' then 'Dueño' else 'Jugador' end) end
    from ev
    left join public.usuarios pu on pu.id = ev.usuario_id
    left join auth.users      uu on uu.id = ev.usuario_id
    left join public.usuarios po on po.id = ev.otro_id
    left join auth.users      uo on uo.id = ev.otro_id
    left join public.canchas  ca on ca.id = ev.cancha_id
   where (p_usuario is null or ev.usuario_id = p_usuario or ev.otro_id = p_usuario)
     and (v_q = '' or strpos(lower(concat_ws(' ', uu.email, pu.nombre, uo.email, po.nombre, ca.nombre,
                                             ev.referencia, ev.detalle)), v_q) > 0)
   order by ev.cuando desc
   limit v_lim;
end $$;

comment on function public.admin_actividad(text, uuid, text, timestamptz, timestamptz, int) is
  'Todo lo que pasa en EasyFut (cuentas, reservas, pagos, recargas, reportes, accesos) para /admin. Solo admin.';
revoke execute on function public.admin_actividad(text, uuid, text, timestamptz, timestamptz, int) from public, anon;
grant execute on function public.admin_actividad(text, uuid, text, timestamptz, timestamptz, int) to authenticated;

commit;

notify pgrst, 'reload schema';
