-- =============================================================================
-- 025 · Un toque en el enlace del correo: crear cuenta, entrar desde un dispositivo
--       nuevo y recuperar la cuenta, desde cualquier dispositivo
--
-- Con el correo de Supabase (sin SMTP propio) el correo trae solo un enlace, sin
-- código. El enlace llega SOLO al correo registrado de la cuenta y funciona aunque
-- se abra en OTRO dispositivo (por ejemplo, pides en la computadora y abres el
-- correo en el celular):
--
-- · Crear cuenta: la pantalla donde te registraste espera sola. Cuando tocas el
--   enlace (donde sea), detecta que el correo quedó confirmado, entra y deja ese
--   dispositivo de confianza. No hace falta un segundo correo.
-- · Entrar desde un dispositivo nuevo: se crea una "solicitud de ingreso" con los
--   datos de ese dispositivo (navegador e IP). El enlace del correo pregunta
--   "¿Eres tú?" y muestra esos datos. Si apruebas, la pantalla que esperaba entra
--   sola; si dices "No fui yo", ese ingreso queda bloqueado.
-- · Recuperar la cuenta (olvidé mi contraseña): el enlace abre "Crea tu nueva
--   contraseña". La pantalla que lo pidió se entera sola y entra con la contraseña
--   nueva, sin otro correo. "No pedí esto" lo anula y la contraseña no cambia.
-- · La pantalla que espera guarda un secreto de un solo uso; en la base solo se
--   guarda su huella. La solicitud se aprueba solo con la sesión que da el enlace
--   del correo (prueba de que eres el dueño del correo).
-- · Cada solicitud vence a los 10 minutos. Pedir una nueva anula las anteriores
--   que seguían pendientes.
--
-- Tabla nueva: aprobaciones_ingreso.
-- Funciones nuevas: agente_solicitud, estado_de_aprobacion, emitir_token_dispositivo
--   (interna), pedir_aprobacion_ingreso, pedir_recuperacion, estado_aprobacion,
--   ver_aprobacion, aprobar_ingreso, confiar_dispositivo_aprobado.
-- Cambian: handle_new_user (guarda la huella del registro), confiar_dispositivo
--   (misma regla, ahora usa emitir_token_dispositivo).
-- Nombres claros: sesion_con_codigo_reciente pasa a sesion_con_enlace_reciente (también
--   cuenta el enlace de recuperación) y el error requiere_codigo pasa a requiere_enlace.
-- Requiere la 018, la 019 y la 024. Todo va en una sola transacción: si algo falla, no cambia nada.
-- =============================================================================

begin;

-- 1. Solicitudes de ingreso -------------------------------------------------------
create table if not exists aprobaciones_ingreso (
  id            uuid primary key default gen_random_uuid(),
  usuario_id    uuid not null references auth.users(id) on delete cascade,
  motivo        text not null check (motivo in ('registro', 'dispositivo', 'recuperacion')),
  secreto_hash  text not null unique,
  ip            text,
  agente        text,
  creada        timestamptz not null default now(),
  vence         timestamptz not null,
  aprobada_en   timestamptz,
  rechazada_en  timestamptz,
  usada_en      timestamptz
);
create index if not exists aprobaciones_ingreso_usuario_idx on aprobaciones_ingreso (usuario_id, creada desc);
-- Sin políticas: nadie la lee ni escribe directamente, solo con las funciones de abajo
alter table aprobaciones_ingreso enable row level security;

comment on table aprobaciones_ingreso is
  'Lo que espera que el dueño del correo toque el enlace: crear cuenta, entrar desde un dispositivo nuevo o recuperar la cuenta.';
comment on column aprobaciones_ingreso.secreto_hash is 'Huella del secreto que guarda la pantalla que espera (nunca el secreto).';
comment on column aprobaciones_ingreso.motivo is 'registro = crear cuenta; dispositivo = entrar desde un dispositivo nuevo; recuperacion = olvidé mi contraseña.';

-- Navegador de quien llama (Supabase lo envía en las cabeceras)
create or replace function agente_solicitud() returns text
language sql stable as $$
  select texto_corto(current_setting('request.headers', true)::json ->> 'user-agent', 300);
$$;

-- pendiente · aprobada · usada · rechazada · vencida
create or replace function estado_de_aprobacion(a aprobaciones_ingreso) returns text
language sql stable security definer set search_path = public, auth as $$
  select case
    when a.rechazada_en is not null then 'rechazada'
    when a.usada_en is not null then 'usada'
    when a.vence < now() then 'vencida'
    -- Crear cuenta: queda aprobada cuando el correo se confirma con el enlace
    when a.motivo = 'registro' then
      case when exists (select 1 from auth.users u where u.id = a.usuario_id and u.email_confirmed_at is not null)
           then 'aprobada' else 'pendiente' end
    when a.aprobada_en is not null then 'aprobada'
    else 'pendiente'
  end;
$$;
revoke execute on function estado_de_aprobacion(aprobaciones_ingreso) from public, anon, authenticated;

-- 2. Crear cuenta: la huella del secreto viaja en el registro ----------------------
--    (handle_new_user de la 019 + la solicitud; si esa parte falla, el registro sigue igual)
create or replace function handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_huella text;
begin
  insert into usuarios (id, nombre, celular, rol)
  values (
    new.id,
    new.raw_user_meta_data->>'nombre',
    new.raw_user_meta_data->>'celular',
    case when new.raw_user_meta_data->>'rol' = 'dueno' then 'dueno' else 'cliente' end
  );

  v_huella := new.raw_user_meta_data->>'huella_espera';
  if v_huella ~ '^[0-9a-f]{64}$' then
    begin
      insert into aprobaciones_ingreso (usuario_id, motivo, secreto_hash, vence)
      values (new.id, 'registro', v_huella, now() + interval '10 minutes');
    exception when others then
      null; -- sin solicitud, la pantalla que espera pide entrar con la contraseña
    end;
  end if;
  return new;
end $$;

-- ¿La sesión empezó con un enlace del correo hace menos de 10 minutos?
-- (antes sesion_con_codigo_reciente, en la 018). También cuenta el enlace de recuperar la
-- cuenta: también prueba que eres el dueño del correo.
create or replace function sesion_con_enlace_reciente() returns boolean
language sql stable as $$
  select exists (
    select 1
    from jsonb_array_elements(coalesce(auth.jwt() -> 'amr', '[]'::jsonb)) a
    where a ->> 'method' in ('otp', 'magiclink', 'email/signup', 'email', 'recovery')
      and (a ->> 'timestamp')::bigint > extract(epoch from now()) - 600
  );
$$;

-- 3. Dar el token de dispositivo de confianza (interna) ----------------------------
--    Mismo cuerpo que confiar_dispositivo de la 019, sin la revisión de la sesión.
--    Límite: 10 dispositivos de confianza por hora y cuenta (antes 5).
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

  return v_token;
end $$;
revoke execute on function emitir_token_dispositivo(text, text) from public, anon, authenticated;

-- confiar_dispositivo: igual que antes (solo justo después de entrar con el enlace)
create or replace function confiar_dispositivo(p_ip text, p_agente text)
returns text
language plpgsql security definer set search_path = public, extensions as $$
begin
  if auth.uid() is null then raise exception 'sin_sesion'; end if;
  if not sesion_con_enlace_reciente() then raise exception 'requiere_enlace'; end if;
  return emitir_token_dispositivo(p_ip, p_agente);
end $$;
revoke execute on function confiar_dispositivo(text, text) from public, anon;
grant execute on function confiar_dispositivo(text, text) to authenticated;

-- 4. Entrar desde un dispositivo nuevo: pedir la aprobación -------------------------
--    Con la sesión de la contraseña. Devuelve el secreto SOLO esta vez.
--    Errores: sin_sesion, demasiados_intentos
create or replace function pedir_aprobacion_ingreso()
returns table (solicitud uuid, secreto text)
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_secreto text := encode(extensions.gen_random_bytes(32), 'hex');
  v_id      uuid;
begin
  if auth.uid() is null then raise exception 'sin_sesion'; end if;

  delete from aprobaciones_ingreso where creada < now() - interval '7 days';
  if (select count(*) from aprobaciones_ingreso
       where usuario_id = auth.uid() and motivo = 'dispositivo'
         and creada > now() - interval '1 hour') >= 8 then
    raise exception 'demasiados_intentos';
  end if;

  -- Una sola solicitud pendiente a la vez: las anteriores vencen
  update aprobaciones_ingreso
     set vence = least(vence, now())
   where usuario_id = auth.uid() and motivo = 'dispositivo'
     and aprobada_en is null and rechazada_en is null and usada_en is null;

  insert into aprobaciones_ingreso (usuario_id, motivo, secreto_hash, ip, agente, vence)
  values (auth.uid(), 'dispositivo', huella_token(v_secreto), ip_solicitud(), agente_solicitud(),
          now() + interval '10 minutes')
  returning id into v_id;

  return query select v_id, v_secreto;
end $$;
revoke execute on function pedir_aprobacion_ingreso() from public, anon;
grant execute on function pedir_aprobacion_ingreso() to authenticated;

-- 4b. Recuperar la cuenta (olvidé mi contraseña): sin sesión --------------------------
--     La pantalla manda la huella de su secreto. Devuelve la solicitud, o null si el
--     correo no tiene cuenta. Comparte el límite por conexión de correo_tiene_cuenta (024).
--     Errores: datos_invalidos, demasiados_intentos
create or replace function pedir_recuperacion(p_correo text, p_huella text)
returns uuid
language plpgsql security definer set search_path = public, auth as $$
declare
  v_ip      text := coalesce(left(ip_solicitud(), 64), 'desconocida');
  v_usuario uuid;
  v_id      uuid;
begin
  if coalesce(p_huella, '') !~ '^[0-9a-f]{64}$' then raise exception 'datos_invalidos'; end if;

  delete from consultas_correo where creado < now() - interval '1 day';
  if (select count(*) from consultas_correo
       where ip = v_ip and creado > now() - interval '10 minutes') >= 20 then
    raise exception 'demasiados_intentos';
  end if;
  insert into consultas_correo (ip) values (v_ip);

  select u.id into v_usuario
    from auth.users u
    join usuarios p on p.id = u.id
   where lower(u.email) = lower(trim(coalesce(p_correo, '')))
     and u.email_confirmed_at is not null;
  if v_usuario is null then return null; end if;

  if (select count(*) from aprobaciones_ingreso
       where usuario_id = v_usuario and motivo = 'recuperacion'
         and creada > now() - interval '1 hour') >= 5 then
    raise exception 'demasiados_intentos';
  end if;

  -- Una sola recuperación pendiente a la vez
  update aprobaciones_ingreso
     set vence = least(vence, now())
   where usuario_id = v_usuario and motivo = 'recuperacion'
     and aprobada_en is null and rechazada_en is null and usada_en is null;

  insert into aprobaciones_ingreso (usuario_id, motivo, secreto_hash, ip, agente, vence)
  values (v_usuario, 'recuperacion', p_huella, ip_solicitud(), agente_solicitud(), now() + interval '10 minutes')
  returning id into v_id;
  return v_id;
end $$;
revoke execute on function pedir_recuperacion(text, text) from public;
grant execute on function pedir_recuperacion(text, text) to anon, authenticated;

-- 5. La pantalla que espera pregunta cómo va (con su secreto) -----------------------
create or replace function estado_aprobacion(p_secreto text)
returns text
language plpgsql stable security definer set search_path = public, extensions as $$
declare
  a aprobaciones_ingreso%rowtype;
begin
  if coalesce(p_secreto, '') !~ '^[0-9a-f]{64}$' then return 'no_existe'; end if;
  select * into a from aprobaciones_ingreso where secreto_hash = huella_token(p_secreto);
  if not found then return 'no_existe'; end if;
  return estado_de_aprobacion(a);
end $$;
revoke execute on function estado_aprobacion(text) from public;
grant execute on function estado_aprobacion(text) to anon, authenticated;

-- 6. La página del enlace: ver la solicitud y aprobarla o rechazarla ----------------
--    Solo el dueño de la cuenta, con la sesión que acaba de dar el enlace del correo.
create or replace function ver_aprobacion(p_solicitud uuid)
returns table (motivo text, ip text, agente text, creada timestamptz, estado text)
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'sin_sesion'; end if;
  return query
    select a.motivo, a.ip, a.agente, a.creada, estado_de_aprobacion(a)
      from aprobaciones_ingreso a
     where a.id = p_solicitud and a.usuario_id = auth.uid();
end $$;
revoke execute on function ver_aprobacion(uuid) from public, anon;
grant execute on function ver_aprobacion(uuid) to authenticated;

-- p_este_dispositivo = el enlace se abrió en el mismo navegador que pidió entrar:
-- ese navegador ya queda de confianza con el enlace, así que la solicitud se da por usada.
-- Errores: sin_sesion, requiere_enlace, no_existe
create or replace function aprobar_ingreso(p_solicitud uuid, p_aprobar boolean, p_este_dispositivo boolean default false)
returns text
language plpgsql security definer set search_path = public as $$
declare
  a aprobaciones_ingreso%rowtype;
begin
  if auth.uid() is null then raise exception 'sin_sesion'; end if;
  if not sesion_con_enlace_reciente() then raise exception 'requiere_enlace'; end if;

  select * into a from aprobaciones_ingreso
   where id = p_solicitud and usuario_id = auth.uid() and motivo in ('dispositivo', 'recuperacion')
   for update;
  if not found then raise exception 'no_existe'; end if;
  if estado_de_aprobacion(a) <> 'pendiente' then return estado_de_aprobacion(a); end if;

  if p_aprobar then
    update aprobaciones_ingreso
       set aprobada_en = now(),
           usada_en = case when p_este_dispositivo then now() end
     where id = a.id
    returning * into a;
  else
    update aprobaciones_ingreso set rechazada_en = now() where id = a.id returning * into a;
  end if;
  return estado_de_aprobacion(a);
end $$;
revoke execute on function aprobar_ingreso(uuid, boolean, boolean) from public, anon;
grant execute on function aprobar_ingreso(uuid, boolean, boolean) to authenticated;

-- 7. La pantalla que esperaba entra y queda de confianza ----------------------------
--    Con la sesión de la contraseña y el secreto de una solicitud aprobada (una sola vez).
--    Errores: sin_sesion, sin_aprobacion, demasiados_intentos
create or replace function confiar_dispositivo_aprobado(p_secreto text, p_ip text, p_agente text)
returns text
language plpgsql security definer set search_path = public, extensions as $$
declare
  a aprobaciones_ingreso%rowtype;
begin
  if auth.uid() is null then raise exception 'sin_sesion'; end if;
  if coalesce(p_secreto, '') !~ '^[0-9a-f]{64}$' then raise exception 'sin_aprobacion'; end if;

  select * into a from aprobaciones_ingreso
   where secreto_hash = huella_token(p_secreto) and usuario_id = auth.uid()
   for update;
  if not found or estado_de_aprobacion(a) <> 'aprobada' then raise exception 'sin_aprobacion'; end if;

  update aprobaciones_ingreso set usada_en = now() where id = a.id;
  return emitir_token_dispositivo(p_ip, p_agente);
end $$;
revoke execute on function confiar_dispositivo_aprobado(text, text, text) from public, anon;
grant execute on function confiar_dispositivo_aprobado(text, text, text) to authenticated;

comment on function pedir_aprobacion_ingreso() is
  'Dispositivo nuevo: crea la solicitud de ingreso (vence en 10 min) y devuelve su secreto una sola vez.';
comment on function pedir_recuperacion(text, text) is
  'Olvidé mi contraseña: crea la solicitud de recuperación (vence en 10 min). null si el correo no tiene cuenta.';
comment on function estado_aprobacion(text) is
  'Pantalla que espera: pendiente, aprobada, usada, rechazada, vencida o no_existe.';
comment on function ver_aprobacion(uuid) is
  'Página del enlace: navegador, IP y estado de la solicitud (solo el dueño de la cuenta).';
comment on function aprobar_ingreso(uuid, boolean, boolean) is
  'Página del enlace: aprueba o rechaza la solicitud (dispositivo nuevo o recuperación). Exige la sesión del enlace del correo.';
comment on function confiar_dispositivo_aprobado(text, text, text) is
  'Pantalla que esperaba: con una solicitud aprobada, este dispositivo queda de confianza (una sola vez).';

-- El nombre viejo ya no lo usa nadie (confiar_dispositivo y aprobar_ingreso usan el nuevo)
drop function if exists sesion_con_codigo_reciente();

commit;

notify pgrst, 'reload schema';
