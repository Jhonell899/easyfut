-- =============================================================================
-- 030 · Cierres de cancha, cancelaciones del dueño y devoluciones
--
-- A) Cierres: el dueño cierra una o varias canchas un día, varios días o hasta nuevo
--    aviso, sin borrarlas. Los jugadores ven esos días como "Cerrado" y la base rechaza
--    reservas nuevas en ellos. Al cerrar se cancelan las reservas de esos días.
--
-- B) Cancelación del dueño: una reserva de un jugador ya confirmada solo se cancela con
--    cancelar_reserva_dueno (la base bloquea cambiarla a mano). El S/ 1 NO se devuelve.
--      · "La cancha no puede" (o un cierre) → devolución completa al jugador.
--      · "El jugador lo pidió"              → devolución según la política de la cancha.
--
-- C) Devoluciones: lo que el dueño debe devolver queda anotado con plazo de 48 horas.
--    El dueño marca "Ya devolví"; si no lo hace a tiempo, o el jugador avisa que no le
--    llegó, aparece una alerta para el admin.
--
-- Tablas nuevas: cierres_cancha, devoluciones.
-- Columnas nuevas: reservas.cancelada_por, reservas.motivo_cancelacion.
-- Funciones nuevas: porcentaje_devolucion, cerrar_canchas, abrir_cierre,
--   cancelar_reserva_dueno, marcar_devuelta, reclamar_devolucion,
--   admin_devoluciones, admin_resolver_devolucion.
-- Cambian: marcar_pago_rechazado (un cierre no cuenta como pago falso) y obtener_reserva.
-- Requiere la 029. Todo va en una sola transacción.
-- =============================================================================

begin;

-- 1. Quién canceló ------------------------------------------------------------------
alter table reservas add column if not exists cancelada_por text check (cancelada_por in ('cancha', 'jugador'));
alter table reservas add column if not exists motivo_cancelacion text;
comment on column reservas.cancelada_por is
  'Cancelación hecha por el dueño: cancha = la cancha no podía (devolución completa); jugador = el jugador lo pidió.';

-- 2. Devoluciones -------------------------------------------------------------------
create table if not exists devoluciones (
  id           uuid primary key default gen_random_uuid(),
  reserva_id   uuid not null unique references reservas(id) on delete cascade,
  dueno_id     uuid not null references usuarios(id) on delete cascade,
  cliente_id   uuid references usuarios(id) on delete set null,
  monto        numeric(10,2) not null check (monto > 0),
  porcentaje   int not null check (porcentaje between 1 and 100),
  motivo       text not null check (motivo in ('cierre', 'cancha', 'jugador')),
  vence_en     timestamptz not null default now() + interval '48 hours',
  devuelta_en  timestamptz,
  operacion    text,
  reclamada_en timestamptz,
  resuelta_en  timestamptz,
  nota_admin   text,
  created_at   timestamptz not null default now()
);
create index if not exists devoluciones_dueno_idx on devoluciones (dueno_id, devuelta_en);
alter table devoluciones enable row level security;
drop policy if exists devoluciones_ver on devoluciones;
create policy devoluciones_ver on devoluciones for select to authenticated
  using ((dueno_id = auth.uid() and es_dueno()) or cliente_id = auth.uid() or es_admin());
revoke insert, update, delete on devoluciones from anon, authenticated;

-- Porcentaje según la política (igual que src/lib/politicas.ts)
create or replace function porcentaje_devolucion(p_politica text, p_inicio timestamptz)
returns int language sql stable as $$
  select case
    when h <= 0 then 0
    when p_politica = 'flexible' then case when h >= 12 then 100 else 50 end
    when p_politica = 'estricta' then case when h >= 48 then 100 when h >= 24 then 50 else 0 end
    else case when h >= 24 then 100 when h >= 6 then 50 else 0 end
  end
  from (select extract(epoch from p_inicio - now()) / 3600 as h) x;
$$;

-- Un cierre o una cancelación del dueño no cuenta como "pago falso" del jugador
create or replace function marcar_pago_rechazado() returns trigger
language plpgsql as $$
begin
  if old.estado = 'pendiente' and new.estado = 'cancelada' and old.pago_avisado_en is not null
     and coalesce(current_setting('easyfut.cancelacion_dueno', true), '') <> '1' then
    new.pago_rechazado_en := now();
  end if;
  return new;
end $$;

-- Una reserva confirmada de un jugador ya no se cancela a mano: hay que pasar por la
-- función, que anota la devolución
create or replace function proteger_cancelacion_confirmada() returns trigger
language plpgsql as $$
begin
  if old.estado = 'confirmada' and new.estado = 'cancelada' and new.cliente_id is not null
     and coalesce(current_setting('easyfut.cancelacion_dueno', true), '') <> '1' then
    raise exception 'usar_cancelar_reserva';
  end if;
  return new;
end $$;
drop trigger if exists proteger_cancelacion on reservas;
create trigger proteger_cancelacion before update of estado on reservas
  for each row execute function proteger_cancelacion_confirmada();

-- Cancela y anota la devolución. Uso interno (cerrar_canchas y cancelar_reserva_dueno).
-- p_quien: 'cancha' (completa) o 'jugador' (según política). Devuelve el monto a devolver.
create or replace function cancelar_y_anotar(p_reserva uuid, p_quien text, p_motivo text, p_tipo text)
returns numeric
language plpgsql security definer set search_path = public as $$
declare
  v        reservas%rowtype;
  v_cancha canchas%rowtype;
  v_pagado numeric(10,2);
  v_pct    int;
  v_dev    numeric(10,2);
begin
  select * into v from reservas where id = p_reserva for update;
  select * into v_cancha from canchas where id = v.cancha_id;

  -- Lo que el jugador ya pagó: todo si fue digital y confirmada; en efectivo solo si ya pagó
  v_pagado := case
    when v.estado <> 'confirmada' then 0
    when v.medio_pago = 'efectivo' then case when v.pagado_en is not null then v.monto else 0 end
    else v.monto
  end;
  v_pct := case when p_quien = 'cancha' then 100 else porcentaje_devolucion(v_cancha.politica_cancelacion, v.inicio) end;
  v_dev := round(v_pagado * v_pct / 100.0, 2);

  perform set_config('easyfut.cancelacion_dueno', '1', true);
  update reservas
     set estado = 'cancelada', expira_en = null, cancelada_por = p_quien, motivo_cancelacion = nullif(trim(p_motivo), '')
   where id = v.id;
  perform set_config('easyfut.cancelacion_dueno', '', true);

  if v_dev > 0 and v.cliente_id is not null then
    insert into devoluciones (reserva_id, dueno_id, cliente_id, monto, porcentaje, motivo)
    values (v.id, v_cancha.dueno_id, v.cliente_id, v_dev, v_pct, p_tipo)
    on conflict (reserva_id) do nothing;
  else
    v_dev := 0;
  end if;
  return v_dev;
end $$;
revoke execute on function cancelar_y_anotar(uuid, text, text, text) from public, anon, authenticated;

-- El dueño cancela una reserva. Errores: sin_sesion, reserva_no_existe, sin_permiso,
-- no_aplica, usar_no_me_llego (pago digital avisado y sin confirmar: se rechaza con "No me llegó")
create or replace function cancelar_reserva_dueno(p_codigo text, p_quien text, p_motivo text default null)
returns numeric
language plpgsql security definer set search_path = public as $$
declare
  v       reservas%rowtype;
  v_dueno uuid;
begin
  if auth.uid() is null then raise exception 'sin_sesion'; end if;
  if p_quien not in ('cancha', 'jugador') then raise exception 'no_aplica'; end if;
  select * into v from reservas where codigo = upper(trim(p_codigo)) for update;
  if not found then raise exception 'reserva_no_existe'; end if;
  select dueno_id into v_dueno from canchas where id = v.cancha_id;
  if not ((v_dueno = auth.uid() and es_dueno()) or es_admin()) then raise exception 'sin_permiso'; end if;
  if v.estado not in ('pendiente', 'confirmada') then raise exception 'no_aplica'; end if;
  if v.estado = 'pendiente' and v.pago_avisado_en is not null and v.medio_pago is distinct from 'efectivo' then
    raise exception 'usar_no_me_llego';
  end if;
  return cancelar_y_anotar(v.id, p_quien, p_motivo, p_quien);
end $$;
revoke execute on function cancelar_reserva_dueno(text, text, text) from public, anon;
grant execute on function cancelar_reserva_dueno(text, text, text) to authenticated;

-- 3. Cierres --------------------------------------------------------------------------
create table if not exists cierres_cancha (
  id         uuid primary key default gen_random_uuid(),
  cancha_id  uuid not null references canchas(id) on delete cascade,
  desde      date not null,
  hasta      date,                       -- vacío = hasta nuevo aviso
  motivo     text,
  creado_por uuid references usuarios(id) on delete set null,
  created_at timestamptz not null default now(),
  check (hasta is null or hasta >= desde)
);
create index if not exists cierres_cancha_idx on cierres_cancha (cancha_id, desde);
alter table cierres_cancha enable row level security;
-- Públicos: la página de la cancha muestra los días cerrados
drop policy if exists cierres_ver on cierres_cancha;
create policy cierres_ver on cierres_cancha for select to anon, authenticated using (true);
revoke insert, update, delete on cierres_cancha from anon, authenticated;

-- ¿La cancha está cerrada ese día (hora de Lima)?
create or replace function cancha_cerrada(p_cancha uuid, p_dia date) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from cierres_cancha k
    where k.cancha_id = p_cancha and p_dia >= k.desde and (k.hasta is null or p_dia <= k.hasta)
  );
$$;

-- La base rechaza reservas de jugadores en días cerrados (el dueño sí puede anotar)
create or replace function rechazar_reserva_en_cierre() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.cliente_id is not null
     and cancha_cerrada(new.cancha_id, (new.inicio at time zone 'America/Lima')::date) then
    raise exception 'cancha_cerrada';
  end if;
  return new;
end $$;
drop trigger if exists rechazar_reserva_en_cierre on reservas;
create trigger rechazar_reserva_en_cierre before insert on reservas
  for each row execute function rechazar_reserva_en_cierre();

-- Cerrar canchas. p_hasta vacío = hasta nuevo aviso. Con p_confirmar = false solo dice
-- qué pasaría (para mostrarlo antes de cerrar).
-- Devuelve {"canceladas": n, "devoluciones": n, "total_devolver": s, "por_revisar": n}
-- Errores: sin_sesion, sin_permiso, fecha_pasada, fechas_invalidas, hay_pagos_por_revisar
create or replace function cerrar_canchas(p_canchas uuid[], p_desde date, p_hasta date,
                                          p_motivo text, p_confirmar boolean)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_hoy     date := (now() at time zone 'America/Lima')::date;
  v_res     record;
  v_cant    int := 0;
  v_devs    int := 0;
  v_total   numeric(10,2) := 0;
  v_revisar int := 0;
  v_dev     numeric(10,2);
begin
  if auth.uid() is null then raise exception 'sin_sesion'; end if;
  if coalesce(array_length(p_canchas, 1), 0) = 0 then raise exception 'sin_permiso'; end if;
  if exists (
    select 1 from unnest(p_canchas) x(id)
    where not exists (select 1 from canchas c where c.id = x.id and c.dueno_id = auth.uid())
  ) and not es_admin() then
    raise exception 'sin_permiso';
  end if;
  if not (es_dueno() or es_admin()) then raise exception 'sin_permiso'; end if;
  if p_desde is null or p_desde < v_hoy then raise exception 'fecha_pasada'; end if;
  if p_hasta is not null and p_hasta < p_desde then raise exception 'fechas_invalidas'; end if;

  -- Reservas de jugadores en esos días que todavía no se juegan
  for v_res in
    select r.id, r.estado, r.medio_pago, r.pago_avisado_en, r.pagado_en, r.monto
    from reservas r
    where r.cancha_id = any(p_canchas)
      and r.cliente_id is not null
      and r.estado in ('pendiente', 'confirmada')
      and r.inicio > now()
      and (r.inicio at time zone 'America/Lima')::date >= p_desde
      and (p_hasta is null or (r.inicio at time zone 'America/Lima')::date <= p_hasta)
  loop
    if v_res.estado = 'pendiente' and v_res.pago_avisado_en is not null and v_res.medio_pago is distinct from 'efectivo' then
      v_revisar := v_revisar + 1;  -- dijo "Ya pagué": primero confirmar o rechazar el pago
    else
      v_cant := v_cant + 1;
      if v_res.estado = 'confirmada'
         and (v_res.medio_pago is distinct from 'efectivo' or v_res.pagado_en is not null) then
        v_devs := v_devs + 1;
        v_total := v_total + v_res.monto;
      end if;
    end if;
  end loop;

  if not p_confirmar then
    return jsonb_build_object('canceladas', v_cant, 'devoluciones', v_devs, 'total_devolver', v_total,
                              'por_revisar', v_revisar);
  end if;
  if v_revisar > 0 then raise exception 'hay_pagos_por_revisar'; end if;

  insert into cierres_cancha (cancha_id, desde, hasta, motivo, creado_por)
  select x.id, p_desde, p_hasta, nullif(trim(p_motivo), ''), auth.uid() from unnest(p_canchas) x(id);

  for v_res in
    select r.id from reservas r
    where r.cancha_id = any(p_canchas)
      and r.cliente_id is not null
      and r.estado in ('pendiente', 'confirmada')
      and r.inicio > now()
      and (r.inicio at time zone 'America/Lima')::date >= p_desde
      and (p_hasta is null or (r.inicio at time zone 'America/Lima')::date <= p_hasta)
  loop
    v_dev := cancelar_y_anotar(v_res.id, 'cancha', coalesce(nullif(trim(p_motivo), ''), 'Cierre de la cancha'), 'cierre');
  end loop;

  return jsonb_build_object('canceladas', v_cant, 'devoluciones', v_devs, 'total_devolver', v_total,
                            'por_revisar', 0);
end $$;
revoke execute on function cerrar_canchas(uuid[], date, date, text, boolean) from public, anon;
grant execute on function cerrar_canchas(uuid[], date, date, text, boolean) to authenticated;

-- Reabrir: quita el cierre
create or replace function abrir_cierre(p_cierre uuid) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'sin_sesion'; end if;
  delete from cierres_cancha k
   using canchas c
   where k.id = p_cierre and c.id = k.cancha_id
     and ((c.dueno_id = auth.uid() and es_dueno()) or es_admin());
  return found;
end $$;
revoke execute on function abrir_cierre(uuid) from public, anon;
grant execute on function abrir_cierre(uuid) to authenticated;

-- 4. Cumplir la devolución -------------------------------------------------------------
create or replace function marcar_devuelta(p_devolucion uuid, p_operacion text default null) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'sin_sesion'; end if;
  update devoluciones
     set devuelta_en = now(), operacion = nullif(trim(p_operacion), ''), reclamada_en = null
   where id = p_devolucion
     and ((dueno_id = auth.uid() and es_dueno()) or es_admin());
  return found;
end $$;
revoke execute on function marcar_devuelta(uuid, text) from public, anon;
grant execute on function marcar_devuelta(uuid, text) to authenticated;

-- El jugador avisa que no le llegó (cuando el dueño ya la marcó o pasó el plazo)
create or replace function reclamar_devolucion(p_codigo text) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'sin_sesion'; end if;
  update devoluciones d
     set reclamada_en = now()
    from reservas r
   where r.id = d.reserva_id and r.codigo = upper(trim(p_codigo))
     and d.cliente_id = auth.uid()
     and (d.devuelta_en is not null or d.vence_en < now());
  return found;
end $$;
revoke execute on function reclamar_devolucion(text) from public, anon;
grant execute on function reclamar_devolucion(text) to authenticated;

-- Alertas del admin: devoluciones vencidas sin marcar o reclamadas por el jugador
create or replace function admin_devoluciones()
returns table (id uuid, codigo text, cancha text, dueno_nombre text, dueno_celular text,
               jugador_nombre text, jugador_celular text, monto numeric, motivo text,
               vence_en timestamptz, devuelta_en timestamptz, operacion text, reclamada_en timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not es_admin() then raise exception 'sin_permiso'; end if;
  return query
  select d.id, r.codigo, c.nombre, du.nombre, coalesce(du.celular_verificado, du.celular),
         r.nombre_cliente, r.celular_cliente, d.monto, d.motivo,
         d.vence_en, d.devuelta_en, d.operacion, d.reclamada_en
  from devoluciones d
  join reservas r on r.id = d.reserva_id
  join canchas c on c.id = r.cancha_id
  left join usuarios du on du.id = d.dueno_id
  where d.resuelta_en is null
    and ((d.devuelta_en is null and d.vence_en < now()) or d.reclamada_en is not null)
  order by d.vence_en;
end $$;
revoke execute on function admin_devoluciones() from public, anon;
grant execute on function admin_devoluciones() to authenticated;

create or replace function admin_resolver_devolucion(p_devolucion uuid, p_nota text default null) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if not es_admin() then raise exception 'sin_permiso'; end if;
  update devoluciones set resuelta_en = now(), nota_admin = nullif(trim(p_nota), '') where id = p_devolucion;
  return found;
end $$;
revoke execute on function admin_resolver_devolucion(uuid, text) from public, anon;
grant execute on function admin_resolver_devolucion(uuid, text) to authenticated;

-- 5. La página de la reserva dice quién canceló y cómo va la devolución ----------------
drop function if exists obtener_reserva(text);
create function obtener_reserva(p_codigo text)
returns table (codigo text, estado text, inicio timestamptz, fin timestamptz,
               monto numeric, cancha_nombre text, direccion text, expira_en timestamptz,
               cancha_id uuid, cancha_slug text, nombre_cliente text,
               medios_pago jsonb, dueno_nombre text, dueno_celular text, pago_avisado_en timestamptz,
               medios_pago_cambiado_en timestamptz, politica_cancelacion text, medio_pago text,
               pagado_en timestamptz, cancelada_por text, motivo_cancelacion text,
               devolucion_monto numeric, devolucion_vence_en timestamptz, devuelta_en timestamptz,
               devolucion_reclamada_en timestamptz)
language sql stable security definer set search_path = public as $$
  select r.codigo, r.estado, r.inicio, r.fin, r.monto,
         c.nombre, c.direccion, r.expira_en,
         c.id, c.slug, r.nombre_cliente,
         c.medios_pago, p.nombre,
         case when r.estado = 'confirmada' then coalesce(p.celular_verificado, p.celular) end,
         r.pago_avisado_en,
         c.medios_pago_cambiado_en, c.politica_cancelacion, r.medio_pago,
         r.pagado_en, r.cancelada_por, r.motivo_cancelacion,
         d.monto, d.vence_en, d.devuelta_en, d.reclamada_en
  from reservas r
  join canchas c on c.id = r.cancha_id
  left join usuarios p on p.id = c.dueno_id
  left join devoluciones d on d.reserva_id = r.id
  where r.codigo = upper(trim(p_codigo));
$$;
grant execute on function obtener_reserva(text) to anon, authenticated;

comment on table cierres_cancha is 'Días en que el dueño cerró una cancha (hasta vacío = hasta nuevo aviso).';
comment on table devoluciones is 'Lo que el dueño debe devolver al jugador cuando cancela; plazo de 48 horas.';

commit;

notify pgrst, 'reload schema';
