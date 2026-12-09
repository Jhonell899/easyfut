-- =============================================================================
-- 046 · «CONFIRMA CON TU CONTRASEÑA» SIN ABRIR OTRA SESIÓN
--
-- Antes, la ventana de contraseña (al subir el QR de pago y al cambiar los medios de
-- pago) volvía a iniciar sesión con la contraseña. Eso abría una sesión NUEVA que aún
-- no estaba verificada en dos pasos, y la base respondía sin_permiso aunque la
-- contraseña fuera correcta. Ahora la base comprueba la contraseña dentro de la sesión
-- que ya se tiene:
--
-- 1. confirmar_clave(p_clave): compara la contraseña con la que Supabase ya guarda
--    cifrada (bcrypt, en auth.users) y, si es correcta, anota «contraseña confirmada»
--    en ESTA sesión (tabla claves_confirmadas) por 10 minutos. No abre otra sesión ni
--    depende de la cookie del dispositivo. La contraseña no se guarda en ningún lado.
--      · solo desde una sesión ya verificada (código del correo o dispositivo de
--        confianza);
--      · 5 intentos fallidos en 15 minutos por cuenta → demasiados_intentos (tabla
--        intentos_clave); al acertar se borran sus intentos;
--      · devuelve true o false: un intento fallido no es un error, así queda anotado;
--      · si algún día la contraseña no está cifrada con bcrypt, responde false: nunca
--        deja pasar a nadie por error.
-- 2. clave_reciente() acepta las dos formas: entró con su contraseña hace menos de 10
--    minutos, o la confirmó en esta misma sesión hace menos de 10 minutos. Otra sesión
--    no hereda la confirmación.
-- 3. guardar_medios_pago usa clave_reciente() (antes tenía su propia copia de la regla,
--    desde la 019).
--
-- Requiere la 045. Se puede ejecutar más de una vez. Va en una transacción.
-- =============================================================================

begin;

-- 1. TABLAS ----------------------------------------------------------------------------
create table if not exists claves_confirmadas (
  session_id  uuid primary key,
  usuario_id  uuid not null references auth.users(id) on delete cascade,
  confirmada  timestamptz not null default now()
);
comment on table claves_confirmadas is
  'Sesiones en las que la persona confirmó su contraseña (046). Vale 10 minutos. Solo por funciones.';
create index if not exists claves_confirmadas_usuario_idx on claves_confirmadas (usuario_id, confirmada);
alter table claves_confirmadas enable row level security;
revoke all on claves_confirmadas from anon, authenticated;

create table if not exists intentos_clave (
  id          bigint generated always as identity primary key,
  usuario_id  uuid not null references auth.users(id) on delete cascade,
  created_at  timestamptz not null default now()
);
comment on table intentos_clave is
  'Contraseñas mal escritas en «Confirma con tu contraseña» (046): 5 en 15 minutos bloquean. Solo por funciones.';
create index if not exists intentos_clave_usuario_idx on intentos_clave (usuario_id, created_at);
alter table intentos_clave enable row level security;
revoke all on intentos_clave from anon, authenticated;

-- 2. CONFIRMAR LA CONTRASEÑA EN ESTA SESIÓN ---------------------------------------------
create or replace function confirmar_clave(p_clave text) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_hash text;
  v_ok   boolean := false;
begin
  if auth.uid() is null then raise exception 'sin_sesion'; end if;
  if sesion_actual() is null or not sesion_verificada() then raise exception 'sin_permiso'; end if;

  -- Uno a la vez por cuenta: el tope no se salta mandando muchos intentos a la vez
  perform pg_advisory_xact_lock(hashtext('confirmar_clave:' || auth.uid()::text));
  delete from intentos_clave where usuario_id = auth.uid() and created_at < now() - interval '1 day';
  if (select count(*) from intentos_clave
       where usuario_id = auth.uid() and created_at > now() - interval '15 minutes') >= 5 then
    raise exception 'demasiados_intentos';
  end if;

  -- La misma comprobación que hace Supabase al iniciar sesión (bcrypt). Hasta 72 bytes:
  -- bcrypt no mira más allá, así que una más larga no se acepta.
  select u.encrypted_password into v_hash from auth.users u where u.id = auth.uid();
  if octet_length(coalesce(p_clave, '')) between 1 and 72
     and coalesce(v_hash, '') ~ '^\$2[abxy]\$[0-9]{2}\$[./A-Za-z0-9]{53}$' then
    begin
      v_ok := extensions.crypt(p_clave, v_hash) = v_hash;
    exception when others then
      v_ok := false;
    end;
  end if;

  if not v_ok then
    insert into intentos_clave (usuario_id) values (auth.uid());
    return false;
  end if;

  delete from intentos_clave where usuario_id = auth.uid();
  delete from claves_confirmadas where usuario_id = auth.uid() and confirmada < now() - interval '1 day';
  insert into claves_confirmadas (session_id, usuario_id, confirmada)
  values (sesion_actual(), auth.uid(), now())
  on conflict (session_id) do update set confirmada = excluded.confirmada
   where claves_confirmadas.usuario_id = excluded.usuario_id;
  return true;
end $$;
revoke execute on function confirmar_clave(text) from public, anon;
grant execute on function confirmar_clave(text) to authenticated;

-- 3. ¿CONTRASEÑA RECIENTE? (actualiza la 045) -------------------------------------------
-- Entró con su contraseña hace menos de 10 minutos, o la confirmó en esta misma sesión.
create or replace function clave_reciente() returns boolean
language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and (
    exists (
      select 1
        from jsonb_array_elements(coalesce(auth.jwt() -> 'amr', '[]'::jsonb)) a
       where a ->> 'method' = 'password'
         and case when (a ->> 'timestamp') ~ '^[0-9]{1,12}$' then (a ->> 'timestamp')::bigint else 0 end
             > extract(epoch from now()) - 600
    )
    or exists (
      select 1 from claves_confirmadas c
       where c.session_id = sesion_actual()
         and c.usuario_id = auth.uid()
         and c.confirmada > now() - interval '10 minutes'
    )
  );
$$;
revoke execute on function clave_reciente() from public, anon, authenticated;

-- 4. MEDIOS DE PAGO: LA MISMA REGLA (actualiza la 019) ----------------------------------
create or replace function guardar_medios_pago(p_cancha_id uuid, p_pagos jsonb)
returns timestamptz
language plpgsql security definer set search_path = public as $$
declare
  v_cuando timestamptz;
begin
  if not (
    es_admin()
    or (es_dueno() and exists (select 1 from canchas where id = p_cancha_id and dueno_id = auth.uid()))
  ) then
    raise exception 'sin_permiso';
  end if;

  if not clave_reciente() then raise exception 'requiere_clave'; end if;

  if jsonb_typeof(coalesce(p_pagos, '{}'::jsonb)) <> 'object' then
    raise exception 'pagos_invalidos';
  end if;

  update canchas set medios_pago = coalesce(p_pagos, '{}'::jsonb)
   where id = p_cancha_id
  returning medios_pago_cambiado_en into v_cuando;
  return v_cuando;
end $$;

commit;
