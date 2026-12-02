-- =============================================================================
-- 031 · Reportes de dueños y jugadores (casos aislados)
--
-- El jugador y el dueño de una reserva pueden reportar un problema (devolución que no
-- llegó, jugador que no se presentó, pago, comportamiento…). Cada reserva tiene UN caso
-- con DOS conversaciones aisladas:
--   · dueño ↔ EasyFut      · jugador ↔ EasyFut
-- Cada parte ve solo su conversación; el admin ve las dos y responde a cada una.
-- Quien reporta solo puede enviar mensajes de texto (sin borrar, editar ni adjuntar).
-- "No me llegó" de una devolución (030) ahora también abre el caso.
--
-- Tablas nuevas (cerradas, solo por funciones): casos, mensajes_caso.
-- Funciones nuevas: enviar_reporte, mi_caso, mis_casos, admin_casos, admin_caso,
--   admin_responder_caso, admin_cerrar_caso. Cambia: reclamar_devolucion.
-- Requiere la 030. Todo va en una sola transacción.
-- =============================================================================

begin;

create table if not exists casos (
  id          uuid primary key default gen_random_uuid(),
  reserva_id  uuid not null unique references reservas(id) on delete cascade,
  dueno_id    uuid not null references usuarios(id) on delete cascade,
  cliente_id  uuid not null references usuarios(id) on delete cascade,
  abierto_por text not null check (abierto_por in ('dueno', 'cliente')),
  motivo      text not null check (motivo in ('devolucion', 'no_se_presento', 'pago', 'cancha', 'comportamiento', 'otro')),
  estado      text not null default 'abierto' check (estado in ('abierto', 'cerrado')),
  cerrado_en  timestamptz,
  created_at  timestamptz not null default now()
);
create index if not exists casos_dueno_idx on casos (dueno_id);
create index if not exists casos_cliente_idx on casos (cliente_id);
alter table casos enable row level security;
revoke all on casos from anon, authenticated;

create table if not exists mensajes_caso (
  id         uuid primary key default gen_random_uuid(),
  caso_id    uuid not null references casos(id) on delete cascade,
  lado       text not null check (lado in ('dueno', 'cliente')),   -- conversación a la que pertenece
  de_admin   boolean not null default false,
  autor_id   uuid references usuarios(id) on delete set null,
  motivo     text,
  texto      text not null check (char_length(texto) between 1 and 1000),
  created_at timestamptz not null default now()
);
create index if not exists mensajes_caso_idx on mensajes_caso (caso_id, lado, created_at);
alter table mensajes_caso enable row level security;
revoke all on mensajes_caso from anon, authenticated;

-- ¿Qué lado es quien llama en esta reserva? 'cliente', 'dueno' o null
create or replace function lado_en_reserva(p_reserva uuid) returns text
language sql stable security definer set search_path = public as $$
  select case
    when r.cliente_id = auth.uid() then 'cliente'
    when c.dueno_id = auth.uid() and es_dueno() then 'dueno'
  end
  from reservas r join canchas c on c.id = r.cancha_id
  where r.id = p_reserva and r.cliente_id is not null;
$$;
revoke execute on function lado_en_reserva(uuid) from public, anon, authenticated;

-- Reportar o seguir escribiendo. La primera vez pide el motivo; después solo el texto.
-- Errores: sin_sesion, reserva_no_existe, sin_permiso, texto_invalido, motivo_invalido,
--   demasiados_mensajes
create or replace function enviar_reporte(p_codigo text, p_texto text, p_motivo text default null)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v       reservas%rowtype;
  v_dueno uuid;
  v_lado  text;
  v_caso  uuid;
  v_texto text := trim(coalesce(p_texto, ''));
begin
  if auth.uid() is null then raise exception 'sin_sesion'; end if;
  if char_length(v_texto) < 1 or char_length(v_texto) > 1000 then raise exception 'texto_invalido'; end if;
  if p_motivo is not null
     and p_motivo not in ('devolucion', 'no_se_presento', 'pago', 'cancha', 'comportamiento', 'otro') then
    raise exception 'motivo_invalido';
  end if;
  select * into v from reservas where codigo = upper(trim(p_codigo));
  if not found then raise exception 'reserva_no_existe'; end if;
  v_lado := lado_en_reserva(v.id);
  if v_lado is null then raise exception 'sin_permiso'; end if;
  if (select count(*) from mensajes_caso where autor_id = auth.uid() and created_at > now() - interval '1 day') >= 30 then
    raise exception 'demasiados_mensajes';
  end if;

  select id into v_caso from casos where reserva_id = v.id;
  if v_caso is null then
    if p_motivo is null then raise exception 'motivo_invalido'; end if;
    select dueno_id into v_dueno from canchas where id = v.cancha_id;
    insert into casos (reserva_id, dueno_id, cliente_id, abierto_por, motivo)
    values (v.id, v_dueno, v.cliente_id, v_lado, p_motivo)
    on conflict (reserva_id) do update set estado = 'abierto', cerrado_en = null
    returning id into v_caso;
  else
    -- Escribir de nuevo reabre el caso
    update casos set estado = 'abierto', cerrado_en = null where id = v_caso;
  end if;

  insert into mensajes_caso (caso_id, lado, autor_id, motivo, texto)
  values (v_caso, v_lado, auth.uid(), p_motivo, v_texto);
  return v_caso;
end $$;
revoke execute on function enviar_reporte(text, text, text) from public, anon;
grant execute on function enviar_reporte(text, text, text) to authenticated;

-- Lo que ve cada parte: SOLO su conversación con EasyFut
-- {"lado": "cliente"|"dueno", "caso": {...} | null, "mensajes": [...]}
-- Errores: sin_sesion, reserva_no_existe, sin_permiso
create or replace function mi_caso(p_codigo text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v      reservas%rowtype;
  v_lado text;
  c      casos%rowtype;
begin
  if auth.uid() is null then raise exception 'sin_sesion'; end if;
  select * into v from reservas where codigo = upper(trim(p_codigo));
  if not found then raise exception 'reserva_no_existe'; end if;
  v_lado := lado_en_reserva(v.id);
  if v_lado is null then raise exception 'sin_permiso'; end if;
  select * into c from casos where reserva_id = v.id;
  if not found then
    return jsonb_build_object('lado', v_lado, 'caso', null, 'mensajes', '[]'::jsonb);
  end if;
  return jsonb_build_object(
    'lado', v_lado,
    'caso', jsonb_build_object('id', c.id, 'estado', c.estado, 'motivo', c.motivo, 'abierto_por', c.abierto_por),
    'mensajes', coalesce((
      select jsonb_agg(jsonb_build_object('de_admin', m.de_admin, 'texto', m.texto, 'fecha', m.created_at)
                       order by m.created_at)
      from mensajes_caso m where m.caso_id = c.id and m.lado = v_lado
    ), '[]'::jsonb)
  );
end $$;
revoke execute on function mi_caso(text) from public, anon;
grant execute on function mi_caso(text) to authenticated;

-- Mis reportes (dueño o jugador): respuesta_nueva = el último mensaje de mi conversación es de EasyFut
create or replace function mis_casos()
returns table (codigo text, cancha text, otra_parte text, motivo text, estado text,
               ultimo timestamptz, respuesta_nueva boolean)
language sql stable security definer set search_path = public as $$
  select r.codigo, k.nombre,
         case when c.dueno_id = auth.uid() then r.nombre_cliente else du.nombre end,
         c.motivo, c.estado, u.created_at, coalesce(u.de_admin, false)
  from casos c
  join reservas r on r.id = c.reserva_id
  join canchas k on k.id = r.cancha_id
  left join usuarios du on du.id = c.dueno_id
  left join lateral (
    select m.created_at, m.de_admin from mensajes_caso m
    where m.caso_id = c.id
      and m.lado = case when c.dueno_id = auth.uid() then 'dueno' else 'cliente' end
    order by m.created_at desc limit 1
  ) u on true
  where (c.dueno_id = auth.uid() and es_dueno()) or c.cliente_id = auth.uid()
  order by u.created_at desc nulls last;
$$;
revoke execute on function mis_casos() from public, anon;
grant execute on function mis_casos() to authenticated;

-- "No me llegó" de una devolución también abre el caso del jugador
create or replace function reclamar_devolucion(p_codigo text) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_r    reservas%rowtype;
  v_d    devoluciones%rowtype;
  v_caso uuid;
begin
  if auth.uid() is null then raise exception 'sin_sesion'; end if;
  select * into v_r from reservas where codigo = upper(trim(p_codigo));
  if not found then return false; end if;
  update devoluciones
     set reclamada_en = now()
   where reserva_id = v_r.id and cliente_id = auth.uid()
     and (devuelta_en is not null or vence_en < now())
  returning * into v_d;
  if not found then return false; end if;

  insert into casos (reserva_id, dueno_id, cliente_id, abierto_por, motivo)
  values (v_r.id, v_d.dueno_id, auth.uid(), 'cliente', 'devolucion')
  on conflict (reserva_id) do update set estado = 'abierto', cerrado_en = null
  returning id into v_caso;
  insert into mensajes_caso (caso_id, lado, autor_id, motivo, texto)
  values (v_caso, 'cliente', auth.uid(), 'devolucion',
          'No me llegó la devolución de S/ ' || to_char(v_d.monto, 'FM999990.00') || '.');
  return true;
end $$;
revoke execute on function reclamar_devolucion(text) from public, anon;
grant execute on function reclamar_devolucion(text) to authenticated;

-- Admin: todos los casos, con quién espera respuesta en cada conversación
create or replace function admin_casos()
returns table (id uuid, codigo text, cancha text,
               dueno_id uuid, dueno_nombre text, dueno_celular text,
               cliente_id uuid, cliente_nombre text, cliente_celular text,
               motivo text, abierto_por text, estado text, creado timestamptz, ultimo timestamptz,
               espera_dueno boolean, espera_cliente boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  if not es_admin() then raise exception 'sin_permiso'; end if;
  return query
  select c.id, r.codigo, k.nombre,
         c.dueno_id, du.nombre, coalesce(du.celular_verificado, du.celular),
         c.cliente_id, coalesce(cu.nombre, r.nombre_cliente), coalesce(cu.celular_verificado, cu.celular, r.celular_cliente),
         c.motivo, c.abierto_por, c.estado, c.created_at,
         (select max(m.created_at) from mensajes_caso m where m.caso_id = c.id),
         coalesce((select not m.de_admin from mensajes_caso m where m.caso_id = c.id and m.lado = 'dueno'
                   order by m.created_at desc limit 1), false),
         coalesce((select not m.de_admin from mensajes_caso m where m.caso_id = c.id and m.lado = 'cliente'
                   order by m.created_at desc limit 1), false)
  from casos c
  join reservas r on r.id = c.reserva_id
  join canchas k on k.id = r.cancha_id
  left join usuarios du on du.id = c.dueno_id
  left join usuarios cu on cu.id = c.cliente_id
  order by 14 desc nulls last;
end $$;
revoke execute on function admin_casos() from public, anon;
grant execute on function admin_casos() to authenticated;

-- Admin: las dos conversaciones de un caso, por separado
create or replace function admin_caso(p_caso uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not es_admin() then raise exception 'sin_permiso'; end if;
  return jsonb_build_object(
    'dueno', coalesce((select jsonb_agg(jsonb_build_object('de_admin', m.de_admin, 'texto', m.texto,
                                                            'motivo', m.motivo, 'fecha', m.created_at) order by m.created_at)
                       from mensajes_caso m where m.caso_id = p_caso and m.lado = 'dueno'), '[]'::jsonb),
    'cliente', coalesce((select jsonb_agg(jsonb_build_object('de_admin', m.de_admin, 'texto', m.texto,
                                                              'motivo', m.motivo, 'fecha', m.created_at) order by m.created_at)
                         from mensajes_caso m where m.caso_id = p_caso and m.lado = 'cliente'), '[]'::jsonb)
  );
end $$;
revoke execute on function admin_caso(uuid) from public, anon;
grant execute on function admin_caso(uuid) to authenticated;

-- Admin responde en UNA de las conversaciones (la otra parte no lo ve)
create or replace function admin_responder_caso(p_caso uuid, p_lado text, p_texto text) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_texto text := trim(coalesce(p_texto, ''));
begin
  if not es_admin() then raise exception 'sin_permiso'; end if;
  if p_lado not in ('dueno', 'cliente') then raise exception 'no_aplica'; end if;
  if char_length(v_texto) < 1 or char_length(v_texto) > 1000 then raise exception 'texto_invalido'; end if;
  if not exists (select 1 from casos where id = p_caso) then return false; end if;
  insert into mensajes_caso (caso_id, lado, de_admin, autor_id, texto) values (p_caso, p_lado, true, auth.uid(), v_texto);
  return true;
end $$;
revoke execute on function admin_responder_caso(uuid, text, text) from public, anon;
grant execute on function admin_responder_caso(uuid, text, text) to authenticated;

create or replace function admin_cerrar_caso(p_caso uuid, p_cerrar boolean) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if not es_admin() then raise exception 'sin_permiso'; end if;
  update casos
     set estado = case when p_cerrar then 'cerrado' else 'abierto' end,
         cerrado_en = case when p_cerrar then now() end
   where id = p_caso;
  return found;
end $$;
revoke execute on function admin_cerrar_caso(uuid, boolean) from public, anon;
grant execute on function admin_cerrar_caso(uuid, boolean) to authenticated;

comment on table casos is 'Reporte de una reserva: una conversación aislada con el dueño y otra con el jugador.';
comment on table mensajes_caso is 'Mensajes de un caso. lado = conversación (dueno / cliente); cada parte solo ve la suya.';

commit;

notify pgrst, 'reload schema';
