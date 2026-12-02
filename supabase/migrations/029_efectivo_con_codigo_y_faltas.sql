-- =============================================================================
-- 029 · Efectivo: código de pago, faltas y cuentas suspendidas
--
-- Reserva en efectivo:
--   1. El jugador se compromete a ir y reserva (sin pagar nada por adelantado).
--   2. El dueño confirma la reserva: se le cobra el S/ 1 de siempre.
--   3. En la cancha el jugador paga y le dicta al dueño su CÓDIGO DE PAGO (6 dígitos,
--      solo lo ve el jugador). Con ese código el dueño la marca "pagada". Solo el dueño
--      (o el admin) puede marcarla pagada.
--   4. Si el jugador no se presenta, el dueño marca "No se presentó": al jugador se le
--      anota una FALTA (solo la ven los admins) y al dueño se le devuelve el S/ 1.
--   5. Con 2 o 3 faltas un admin suspende la cuenta a mano: ya no puede reservar.
--
-- Tablas nuevas: claves_efectivo (código de pago), faltas.
-- Columnas nuevas: reservas.pagado_en, usuarios.suspendida_en.
-- Funciones nuevas: clave_efectivo, marcar_pagada_efectivo, admin_faltas,
--   admin_quitar_falta, admin_suspender_cuenta.
-- Cambian: marcar_no_asistio (falta + devolución) y obtener_reserva (pagado_en).
-- Limpia la prueba anterior del adelanto, por si se llegó a ejecutar.
-- Requiere la 026. Todo va en una sola transacción.
-- =============================================================================

begin;

-- 0. Se quita la prueba del adelanto (no hace nada si no se ejecutó) ---------------
alter table reservas drop column if exists adelanto;
alter table ajustes_easyfut drop column if exists adelanto_efectivo;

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

-- 1. Reserva pagada en efectivo -----------------------------------------------------
alter table reservas add column if not exists pagado_en timestamptz;
comment on column reservas.pagado_en is
  'El dueño recibió el pago en efectivo y lo confirmó con el código del jugador.';

-- Código de pago: tabla aparte y cerrada, así el dueño no lo ve en su lista de reservas
create table if not exists claves_efectivo (
  reserva_id uuid primary key references reservas(id) on delete cascade,
  clave      text not null check (clave ~ '^[0-9]{6}$'),
  intentos   int  not null default 0,
  created_at timestamptz not null default now()
);
alter table claves_efectivo enable row level security;
revoke all on claves_efectivo from anon, authenticated;

-- El jugador ve su código (se crea la primera vez que lo pide)
-- Errores: sin_sesion, reserva_no_existe, sin_permiso, no_aplica
create or replace function clave_efectivo(p_codigo text) returns text
language plpgsql security definer set search_path = public as $$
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
  values (v.id, lpad((floor(random() * 1000000))::int::text, 6, '0'))
  on conflict (reserva_id) do nothing;
  select clave into v_clave from claves_efectivo where reserva_id = v.id;
  return v_clave;
end $$;
revoke execute on function clave_efectivo(text) from public, anon;
grant execute on function clave_efectivo(text) to authenticated;

-- El dueño escribe el código que le dicta el jugador. Devuelve:
--   'ok' | 'incorrecta' | 'bloqueada' (5 intentos fallidos) | 'sin_clave' (el jugador aún no abrió su reserva)
-- Errores: sin_sesion, reserva_no_existe, sin_permiso, no_aplica
create or replace function marcar_pagada_efectivo(p_codigo text, p_clave text) returns text
language plpgsql security definer set search_path = public as $$
declare
  v       reservas%rowtype;
  v_dueno uuid;
  c       claves_efectivo%rowtype;
begin
  if auth.uid() is null then raise exception 'sin_sesion'; end if;
  select * into v from reservas where codigo = upper(trim(p_codigo)) for update;
  if not found then raise exception 'reserva_no_existe'; end if;
  select dueno_id into v_dueno from canchas where id = v.cancha_id;
  if not ((v_dueno = auth.uid() and es_dueno()) or es_admin()) then raise exception 'sin_permiso'; end if;
  if v.estado <> 'confirmada' or v.medio_pago is distinct from 'efectivo' or v.pagado_en is not null then
    raise exception 'no_aplica';
  end if;

  select * into c from claves_efectivo where reserva_id = v.id for update;
  if not found then return 'sin_clave'; end if;
  if c.intentos >= 5 then return 'bloqueada'; end if;
  if c.clave <> regexp_replace(coalesce(p_clave, ''), '\D', '', 'g') then
    update claves_efectivo set intentos = intentos + 1 where reserva_id = v.id;
    return case when c.intentos + 1 >= 5 then 'bloqueada' else 'incorrecta' end;
  end if;

  update reservas set pagado_en = now() where id = v.id;
  return 'ok';
end $$;
revoke execute on function marcar_pagada_efectivo(text, text) from public, anon;
grant execute on function marcar_pagada_efectivo(text, text) to authenticated;

-- 2. Faltas (solo las ven los admins) ------------------------------------------------
create table if not exists faltas (
  id         uuid primary key default gen_random_uuid(),
  usuario_id uuid not null references usuarios(id) on delete cascade,
  reserva_id uuid unique references reservas(id) on delete set null,
  cancha_id  uuid references canchas(id) on delete set null,
  motivo     text not null default 'no_se_presento',
  created_at timestamptz not null default now()
);
create index if not exists faltas_usuario_idx on faltas (usuario_id, created_at desc);
alter table faltas enable row level security;
drop policy if exists faltas_admin on faltas;
create policy faltas_admin on faltas for select to authenticated using (es_admin());

-- "No se presentó": en efectivo sin pagar, falta al jugador y el S/ 1 vuelve al dueño
-- Errores: sin_sesion, reserva_no_existe, sin_permiso, no_aplica, ya_pagada
create or replace function marcar_no_asistio(p_codigo text) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v        reservas%rowtype;
  v_dueno  uuid;
  v_cobro  numeric(10,2);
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
    insert into faltas (usuario_id, reserva_id, cancha_id)
    values (v.cliente_id, v.id, v.cancha_id)
    on conflict (reserva_id) do nothing;

    -- Devuelve lo que se cobró por esta reserva (una sola vez: la falta es única por reserva)
    if found then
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

-- 3. Cuentas suspendidas (las suspende un admin a mano) ---------------------------------
alter table usuarios add column if not exists suspendida_en timestamptz;
comment on column usuarios.suspendida_en is 'Un admin suspendió la cuenta (por faltas): no puede reservar.';

create or replace function rechazar_cuenta_suspendida() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.cliente_id is not null
     and exists (select 1 from usuarios where id = new.cliente_id and suspendida_en is not null) then
    raise exception 'cuenta_suspendida';
  end if;
  return new;
end $$;
drop trigger if exists rechazar_cuenta_suspendida on reservas;
create trigger rechazar_cuenta_suspendida before insert on reservas
  for each row execute function rechazar_cuenta_suspendida();

-- Lista de jugadores con faltas (la más reciente primero)
create or replace function admin_faltas()
returns table (usuario_id uuid, nombre text, correo text, celular text, faltas int,
               ultima timestamptz, suspendida_en timestamptz, detalle jsonb)
language plpgsql stable security definer set search_path = public as $$
begin
  if not es_admin() then raise exception 'sin_permiso'; end if;
  return query
  select u.id, u.nombre, au.email::text, coalesce(u.celular_verificado, u.celular),
         count(f.id)::int, max(f.created_at), u.suspendida_en,
         jsonb_agg(jsonb_build_object(
           'id', f.id, 'codigo', r.codigo, 'cancha', c.nombre, 'inicio', r.inicio, 'fecha', f.created_at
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

-- Quitar una falta puesta por error (no devuelve ni cobra saldo)
create or replace function admin_quitar_falta(p_falta uuid) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if not es_admin() then raise exception 'sin_permiso'; end if;
  delete from faltas where id = p_falta;
  return found;
end $$;
revoke execute on function admin_quitar_falta(uuid) from public, anon;
grant execute on function admin_quitar_falta(uuid) to authenticated;

create or replace function admin_suspender_cuenta(p_usuario uuid, p_suspender boolean) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if not es_admin() then raise exception 'sin_permiso'; end if;
  update usuarios set suspendida_en = case when p_suspender then now() end where id = p_usuario;
  return found;
end $$;
revoke execute on function admin_suspender_cuenta(uuid, boolean) from public, anon;
grant execute on function admin_suspender_cuenta(uuid, boolean) to authenticated;

-- 4. La página de la reserva sabe si ya se pagó en efectivo ------------------------------
drop function if exists obtener_reserva(text);
create function obtener_reserva(p_codigo text)
returns table (codigo text, estado text, inicio timestamptz, fin timestamptz,
               monto numeric, cancha_nombre text, direccion text, expira_en timestamptz,
               cancha_id uuid, cancha_slug text, nombre_cliente text,
               medios_pago jsonb, dueno_nombre text, dueno_celular text, pago_avisado_en timestamptz,
               medios_pago_cambiado_en timestamptz, politica_cancelacion text, medio_pago text,
               pagado_en timestamptz)
language sql stable security definer set search_path = public as $$
  select r.codigo, r.estado, r.inicio, r.fin, r.monto,
         c.nombre, c.direccion, r.expira_en,
         c.id, c.slug, r.nombre_cliente,
         c.medios_pago, p.nombre,
         case when r.estado = 'confirmada' then coalesce(p.celular_verificado, p.celular) end,
         r.pago_avisado_en,
         c.medios_pago_cambiado_en, c.politica_cancelacion, r.medio_pago,
         r.pagado_en
  from reservas r
  join canchas c on c.id = r.cancha_id
  left join usuarios p on p.id = c.dueno_id
  where r.codigo = upper(trim(p_codigo));
$$;
grant execute on function obtener_reserva(text) to anon, authenticated;

comment on table claves_efectivo is 'Código de pago en efectivo de cada reserva: solo lo ve el jugador; el dueño lo escribe al cobrar.';
comment on table faltas is 'Faltas de los jugadores (no se presentaron a una reserva en efectivo). Solo las ven los admins.';
comment on function marcar_no_asistio(text) is
  'El dueño marca que el jugador no se presentó. En efectivo sin pagar: falta al jugador y devolución del S/ 1 al dueño.';

commit;

notify pgrst, 'reload schema';
