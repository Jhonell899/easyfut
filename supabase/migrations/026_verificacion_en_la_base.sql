-- =============================================================================
-- 026 · La verificación en dos pasos también en la base de datos, contacto protegido
--       y mejoras del flujo de reservas
--
-- 1. Verificación en dos pasos EN LA BASE (antes solo la pedían las pantallas: con la
--    contraseña se podía hablar directo con Supabase y saltársela).
--    Una sesión cuenta como verificada si:
--      · empezó con un enlace del correo (crear cuenta, dispositivo nuevo, recuperar), o
--      · es de contraseña en un dispositivo de confianza (lo marca dispositivo_confiable
--        cada vez que se abre el panel, o al aprobarse el dispositivo).
--    Las acciones del dueño (canchas, horarios, reservas, medios de pago, saldo, fotos) y
--    del admin solo se aceptan desde una sesión verificada.
-- 2. Contacto protegido: el celular del dueño ya no es público. El jugador lo ve
--    recién cuando el dueño confirma su reserva (y desde ahí, en el chat). Así la
--    comisión no se salta arreglando todo por fuera.
-- 3. "Ya pagué" y "Cancelar" exigen la cuenta del jugador de esa reserva (antes bastaba
--    el código).
-- 4. La reserva guarda cómo va a pagar el jugador (efectivo, yape, plin, banco).
-- 5. "No se presentó": el dueño puede marcar una reserva confirmada cuyo partido ya
--    empezó (queda registrado; la comisión no se devuelve).
--
-- Tabla nueva: sesiones_verificadas. Columna nueva: reservas.medio_pago.
-- Estado nuevo de reserva: no_asistio.
-- Requiere la 025. Todo va en una sola transacción: si algo falla, no cambia nada.
-- =============================================================================

begin;

-- 1. Sesiones verificadas ------------------------------------------------------------
create table if not exists sesiones_verificadas (
  session_id  uuid primary key,
  usuario_id  uuid not null references auth.users(id) on delete cascade,
  creada      timestamptz not null default now()
);
create index if not exists sesiones_verificadas_usuario_idx on sesiones_verificadas (usuario_id, creada);
-- Sin políticas: solo la usan las funciones de abajo
alter table sesiones_verificadas enable row level security;

comment on table sesiones_verificadas is
  'Sesiones de contraseña que pasaron la verificación en dos pasos (dispositivo de confianza).';

-- Id de la sesión actual (viene en el token de Supabase)
create or replace function sesion_actual() returns uuid
language sql stable as $$
  select case when coalesce(auth.jwt() ->> 'session_id', '') ~ '^[0-9a-f-]{36}$'
              then (auth.jwt() ->> 'session_id')::uuid end;
$$;

-- Marca la sesión actual como verificada (interna)
create or replace function marcar_sesion_verificada() returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or sesion_actual() is null then return; end if;
  delete from sesiones_verificadas where usuario_id = auth.uid() and creada < now() - interval '35 days';
  insert into sesiones_verificadas (session_id, usuario_id)
  values (sesion_actual(), auth.uid())
  on conflict (session_id) do nothing;
end $$;
revoke execute on function marcar_sesion_verificada() from public, anon, authenticated;

-- ¿La sesión actual pasó la verificación en dos pasos?
create or replace function sesion_verificada() returns boolean
language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and (
    -- Empezó con un enlace del correo: ya probó que es el dueño del correo
    exists (
      select 1 from jsonb_array_elements(coalesce(auth.jwt() -> 'amr', '[]'::jsonb)) a
       where a ->> 'method' in ('otp', 'magiclink', 'email/signup', 'email', 'recovery')
    )
    -- O es una sesión de contraseña en un dispositivo de confianza
    or exists (
      select 1 from sesiones_verificadas s
       where s.session_id = sesion_actual() and s.usuario_id = auth.uid()
    )
  );
$$;

-- Dueño y admin solo con la sesión verificada (esto cubre todas las reglas y funciones
-- que ya los usan: canchas, bloqueos de clientes, fotos, recargas, admin…)
create or replace function es_dueno() returns boolean
language sql stable security definer set search_path = public as $$
  select sesion_verificada() and exists (select 1 from usuarios where id = auth.uid() and rol = 'dueno');
$$;

create or replace function es_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select sesion_verificada() and exists (select 1 from usuarios where id = auth.uid() and es_admin);
$$;

-- Reglas que no pasaban por es_dueno(): ahora también piden la sesión verificada
alter policy franjas_dueno on tarifas_horarias
  using (sesion_verificada() and exists (
    select 1 from canchas c where c.id = tarifas_horarias.cancha_id and c.dueno_id = auth.uid()))
  with check (sesion_verificada() and exists (
    select 1 from canchas c where c.id = tarifas_horarias.cancha_id and c.dueno_id = auth.uid()));

alter policy reservas_dueno on reservas
  using (sesion_verificada() and exists (
    select 1 from canchas c where c.id = reservas.cancha_id and c.dueno_id = auth.uid()))
  with check (sesion_verificada() and exists (
    select 1 from canchas c where c.id = reservas.cancha_id and c.dueno_id = auth.uid()));

alter policy canchas_dueno_ver on canchas
  using (dueno_id = auth.uid() and sesion_verificada());

alter policy movimientos_ver on movimientos_saldo
  using ((dueno_id = auth.uid() and sesion_verificada()) or es_admin());

alter policy recargas_ver on recargas_saldo
  using ((dueno_id = auth.uid() and sesion_verificada()) or es_admin());

alter policy cambios_pagos_dueno on historial_medios_pago
  using (sesion_verificada() and exists (
    select 1 from canchas c where c.id = historial_medios_pago.cancha_id and c.dueno_id = auth.uid()));

alter policy fotos_canchas_editar on storage.objects
  using (bucket_id = 'canchas' and (storage.foldername(name))[1] = auth.uid()::text and public.es_dueno());

alter policy fotos_canchas_borrar on storage.objects
  using (bucket_id = 'canchas' and (storage.foldername(name))[1] = auth.uid()::text and public.es_dueno());

-- El dispositivo de confianza verifica la sesión (lo consulta el panel en cada visita)
create or replace function dispositivo_confiable(p_token text, p_ip text, p_agente text)
returns boolean
language plpgsql security definer set search_path = public, extensions as $$
declare
  d  dispositivos_confiables%rowtype;
  v_ip text := texto_corto(p_ip, 64);
begin
  if auth.uid() is null or coalesce(p_token, '') = '' then return false; end if;

  select * into d from dispositivos_confiables
   where usuario_id = auth.uid()
     and token_hash = huella_token(p_token)
     and not revocado
     and creado > now() - interval '30 days';
  if not found then return false; end if;

  if v_ip is not null and v_ip is distinct from d.ip_ultima then
    update dispositivos_confiables set ip_ultima = v_ip, ultimo_uso = now() where id = d.id;
    -- Una sola anotación por IP nueva y hora, para no llenar el registro
    if not exists (select 1 from historial_accesos
                   where dispositivo_id = d.id and evento = 'ip_nueva' and ip = v_ip
                     and created_at > now() - interval '1 hour') then
      insert into historial_accesos (usuario_id, dispositivo_id, evento, ip, agente)
      values (auth.uid(), d.id, 'ip_nueva', v_ip, texto_corto(p_agente, 300));
    end if;
  elsif d.ultimo_uso < now() - interval '15 minutes' then
    update dispositivos_confiables set ultimo_uso = now() where id = d.id;
  end if;

  perform marcar_sesion_verificada();
  return true;
end $$;

-- Al quedar de confianza (enlace del correo o solicitud aprobada), la sesión queda verificada
create or replace function emitir_token_dispositivo(p_ip text, p_agente text)
returns text
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_token text;
  v_id    uuid;
  v_ip    text := texto_corto(p_ip, 64);
  v_ag    text := texto_corto(p_agente, 300);
begin
  if auth.uid() is null then raise exception 'sin_sesion'; end if;

  if (select count(*) from historial_accesos
      where usuario_id = auth.uid() and evento = 'confiado' and created_at > now() - interval '1 hour') >= 10 then
    insert into historial_accesos (usuario_id, evento, ip, agente) values (auth.uid(), 'limite', v_ip, v_ag);
    raise exception 'demasiados_intentos';
  end if;

  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  insert into dispositivos_confiables (usuario_id, token_hash, ip_inicial, ip_ultima, agente)
  values (auth.uid(), huella_token(v_token), v_ip, v_ip, v_ag)
  returning id into v_id;

  insert into historial_accesos (usuario_id, dispositivo_id, evento, ip, agente)
  values (auth.uid(), v_id, 'confiado', v_ip, v_ag);

  perform marcar_sesion_verificada();
  return v_token;
end $$;
revoke execute on function emitir_token_dispositivo(text, text) from public, anon, authenticated;

-- Medios de pago y horarios: además de dueño (ya verificado), su cancha
-- (guardar_medios_pago y guardar_tarifas_horarias usan es_dueno()/es_admin(): quedan cubiertas)

-- 2. Contacto protegido --------------------------------------------------------------
-- La página pública de la cancha solo muestra el nombre del dueño y si está verificado
drop function if exists contacto_cancha(uuid);
create function contacto_cancha(p_cancha_id uuid)
returns table (nombre text, verificado boolean)
language sql stable security definer set search_path = public as $$
  select p.nombre, p.celular_verificado is not null
  from canchas c join usuarios p on p.id = c.dueno_id
  where c.id = p_cancha_id and c.activa;
$$;
grant execute on function contacto_cancha(uuid) to anon, authenticated;

-- 4. Cómo va a pagar el jugador -------------------------------------------------------
alter table reservas add column if not exists medio_pago text
  check (medio_pago in ('efectivo', 'yape', 'plin', 'banco'));
comment on column reservas.medio_pago is 'Cómo dijo que va a pagar el jugador: efectivo, yape, plin o banco.';

-- El jugador de la reserva elige o cambia su forma de pago mientras no haya avisado el pago
create or replace function elegir_medio_pago(p_codigo text, p_medio text)
returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'sin_sesion'; end if;
  if p_medio not in ('efectivo', 'yape', 'plin', 'banco') then raise exception 'medio_invalido'; end if;
  update reservas
     set medio_pago = p_medio
   where codigo = upper(trim(p_codigo))
     and cliente_id = auth.uid()
     and estado = 'pendiente'
     and pago_avisado_en is null;
  return found;
end $$;
revoke execute on function elegir_medio_pago(text, text) from public, anon;
grant execute on function elegir_medio_pago(text, text) to authenticated;

-- La página de la reserva: el celular del dueño solo cuando la reserva está confirmada
drop function if exists obtener_reserva(text);
create function obtener_reserva(p_codigo text)
returns table (codigo text, estado text, inicio timestamptz, fin timestamptz,
               monto numeric, cancha_nombre text, direccion text, expira_en timestamptz,
               cancha_id uuid, cancha_slug text, nombre_cliente text,
               medios_pago jsonb, dueno_nombre text, dueno_celular text, pago_avisado_en timestamptz,
               medios_pago_cambiado_en timestamptz, politica_cancelacion text, medio_pago text)
language sql stable security definer set search_path = public as $$
  select r.codigo, r.estado, r.inicio, r.fin, r.monto,
         c.nombre, c.direccion, r.expira_en,
         c.id, c.slug, r.nombre_cliente,
         c.medios_pago, p.nombre,
         case when r.estado = 'confirmada' then coalesce(p.celular_verificado, p.celular) end,
         r.pago_avisado_en,
         c.medios_pago_cambiado_en, c.politica_cancelacion, r.medio_pago
  from reservas r
  join canchas c on c.id = r.cancha_id
  left join usuarios p on p.id = c.dueno_id
  where r.codigo = upper(trim(p_codigo));
$$;
grant execute on function obtener_reserva(text) to anon, authenticated;

-- 3. "Ya pagué" y "Cancelar" con la cuenta del jugador --------------------------------
-- Errores: reserva_no_existe, sin_permiso, reserva_vencida
create or replace function avisar_pago(p_codigo text) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v reservas%rowtype;
begin
  select * into v from reservas where codigo = upper(trim(p_codigo)) for update;
  if not found then raise exception 'reserva_no_existe'; end if;
  -- Reservas hechas con cuenta: solo su jugador
  if v.cliente_id is not null and v.cliente_id is distinct from auth.uid() then
    raise exception 'sin_permiso';
  end if;
  if v.estado <> 'pendiente' then return v.estado = 'confirmada'; end if;
  if v.pago_avisado_en is not null then return true; end if;
  if v.expira_en is not null and v.expira_en < now() then
    update reservas set estado = 'expirada' where id = v.id;
    raise exception 'reserva_vencida';
  end if;
  update reservas set pago_avisado_en = now(), expira_en = null where id = v.id;
  return true;
end $$;
revoke execute on function avisar_pago(text) from public, anon;
grant execute on function avisar_pago(text) to authenticated;

-- Errores: reserva_no_existe, sin_permiso, contacta_al_dueno
create or replace function cancelar_reserva(p_codigo text) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v reservas%rowtype;
begin
  select * into v from reservas where codigo = upper(trim(p_codigo)) for update;
  if not found then raise exception 'reserva_no_existe'; end if;
  if v.cliente_id is not null and v.cliente_id is distinct from auth.uid() then
    raise exception 'sin_permiso';
  end if;
  if v.estado in ('cancelada', 'expirada') then return true; end if;
  if v.estado <> 'pendiente' or v.pago_avisado_en is not null then
    raise exception 'contacta_al_dueno';
  end if;
  update reservas
     set estado = 'cancelada', expira_en = null, cancelada_por_cliente_en = now()
   where id = v.id;
  return true;
end $$;
revoke execute on function cancelar_reserva(text) from public, anon;
grant execute on function cancelar_reserva(text) to authenticated;

-- 5. "No se presentó" ---------------------------------------------------------------
alter table reservas drop constraint if exists reservas_estado_check;
alter table reservas add constraint reservas_estado_check
  check (estado in ('pendiente', 'confirmada', 'cancelada', 'expirada', 'bloqueo', 'no_asistio'));

-- El dueño (o el admin) marca una reserva confirmada cuyo partido ya empezó
-- Errores: sin_sesion, reserva_no_existe, sin_permiso, no_aplica
create or replace function marcar_no_asistio(p_codigo text) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v       reservas%rowtype;
  v_dueno uuid;
begin
  if auth.uid() is null then raise exception 'sin_sesion'; end if;
  select r.* into v from reservas r where r.codigo = upper(trim(p_codigo)) for update;
  if not found then raise exception 'reserva_no_existe'; end if;
  select dueno_id into v_dueno from canchas where id = v.cancha_id;
  if not ((v_dueno = auth.uid() and es_dueno()) or es_admin()) then raise exception 'sin_permiso'; end if;
  if v.estado <> 'confirmada' or v.inicio > now() then raise exception 'no_aplica'; end if;
  update reservas set estado = 'no_asistio' where id = v.id;
  return true;
end $$;
revoke execute on function marcar_no_asistio(text) from public, anon;
grant execute on function marcar_no_asistio(text) to authenticated;

comment on function sesion_verificada() is
  'Verificación en dos pasos en la base: la sesión empezó con un enlace del correo o está en un dispositivo de confianza.';
comment on function elegir_medio_pago(text, text) is
  'El jugador de la reserva dice cómo va a pagar (efectivo, yape, plin, banco) mientras no haya avisado el pago.';
comment on function marcar_no_asistio(text) is
  'El dueño marca que el jugador no se presentó (reserva confirmada cuyo partido ya empezó).';

commit;

notify pgrst, 'reload schema';
