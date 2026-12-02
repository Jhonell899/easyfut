-- =============================================================================
-- 034 · Cerrar puertas traseras de la base (auditoría del 2026-12-02)
--
-- Antes el dueño tenía permiso TOTAL sobre las reservas de sus canchas: hablando
-- directo con la base (sin la app) podía borrar, inventar o editar reservas de
-- jugadores y borrar su cancha completa. Ahora:
--
--  1. Borrar: el dueño solo borra sus bloqueos y reservas que anotó él (sin jugador).
--  2. Crear: el dueño solo crea reservas sin jugador; las de jugadores entran por la app.
--  3. Editar una reserva de jugador: solo confirmarla o rechazarla (pendiente →
--     confirmada / cancelada) y marcar su WhatsApp. Lo demás va por las funciones
--     (cobrar con código, no se presentó, cancelar con devolución).
--  4. Borrar canchas: solo el admin (el dueño la pausa o la cierra).
--  5. El celular del jugador ya no sale de la base al dueño hasta que la reserva está
--     confirmada (o hay devolución). El historial y el botón de bloquear funcionan por
--     número de reserva sin mostrar el celular. Los bloqueos del dueño se ven ocultos.
--  7. Suspender una cuenta también bloquea su celular en toda EasyFut.
--  8. La página de una reserva solo muestra datos personales a su jugador, al dueño de
--     la cancha o al admin; a cualquier otro, solo cancha, fecha y estado.
--  9. Una reserva en efectivo que el dueño no confirma a tiempo (12 h, o 1 h antes del
--     partido) se libera sola.
-- 10. El registro de dinero también anota los cambios de estado de las reservas.
--
-- Funciones nuevas: proteger_reserva (disparador), contactos_de_reservas,
--   bloquear_cliente_de_reserva, desbloquear_cliente_de_reserva, mis_bloqueados.
-- Cambian: reserva_viva, avisar_pago, obtener_reserva, admin_suspender_cuenta,
--   anotar_bitacora. Requiere la 033. Todo va en una sola transacción.
-- =============================================================================

begin;

-- 1-2. Reglas del dueño sobre reservas: ver, crear (sin jugador), editar, borrar (sin jugador)
drop policy if exists reservas_dueno on reservas;
drop policy if exists reservas_dueno_ver on reservas;
drop policy if exists reservas_dueno_crear on reservas;
drop policy if exists reservas_dueno_editar on reservas;
drop policy if exists reservas_dueno_borrar on reservas;

create policy reservas_dueno_ver on reservas for select
  using (sesion_verificada() and exists (
    select 1 from canchas c where c.id = reservas.cancha_id and c.dueno_id = auth.uid()));
create policy reservas_dueno_crear on reservas for insert
  with check (sesion_verificada() and cliente_id is null and exists (
    select 1 from canchas c where c.id = reservas.cancha_id and c.dueno_id = auth.uid()));
create policy reservas_dueno_editar on reservas for update
  using (sesion_verificada() and exists (
    select 1 from canchas c where c.id = reservas.cancha_id and c.dueno_id = auth.uid()))
  with check (sesion_verificada() and exists (
    select 1 from canchas c where c.id = reservas.cancha_id and c.dueno_id = auth.uid()));
create policy reservas_dueno_borrar on reservas for delete
  using (sesion_verificada() and cliente_id is null and exists (
    select 1 from canchas c where c.id = reservas.cancha_id and c.dueno_id = auth.uid()));

-- 3. Editar una reserva de jugador desde la app: solo confirmar / rechazar y el WhatsApp.
--    No aplica dentro de las funciones de la base (corren como su dueño, no como la app).
--    Se llama "a0_…" para correr antes que los demás disparadores.
create or replace function proteger_reserva() returns trigger
language plpgsql as $$
declare
  v_otros text[];
begin
  if current_user not in ('authenticated', 'anon') then return new; end if;
  if es_admin() then return new; end if;
  if new.cliente_id is distinct from old.cliente_id then raise exception 'cambio_no_permitido'; end if;
  if old.cliente_id is null then return new; end if;   -- reserva anotada por el dueño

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
drop trigger if exists a0_proteger_reserva on reservas;
create trigger a0_proteger_reserva before update on reservas
  for each row execute function proteger_reserva();

-- 4. Borrar canchas: solo el admin
drop policy if exists canchas_dueno_borrar on canchas;

-- 5. El celular del jugador no sale de la base por las tablas ------------------------
do $$
declare
  v_cols text;
begin
  select string_agg(quote_ident(column_name), ', ' order by ordinal_position) into v_cols
    from information_schema.columns
   where table_schema = 'public' and table_name = 'reservas' and column_name <> 'celular_cliente';
  execute 'revoke select on public.reservas from anon, authenticated';
  execute format('grant select (%s) on public.reservas to anon, authenticated', v_cols);

  select string_agg(quote_ident(column_name), ', ' order by ordinal_position) into v_cols
    from information_schema.columns
   where table_schema = 'public' and table_name = 'clientes_bloqueados' and column_name <> 'celular';
  execute 'revoke select on public.clientes_bloqueados from anon, authenticated';
  execute format('grant select (%s) on public.clientes_bloqueados to anon, authenticated', v_cols);
end $$;

-- Por número de reserva: el celular (solo cuando corresponde) y el historial del jugador
-- en toda EasyFut, sin mostrar el número. Solo reservas de canchas propias (o el admin).
create or replace function contactos_de_reservas(p_ids uuid[])
returns table (reserva_id uuid, celular text, pagadas bigint, vencidas bigint, canceladas bigint,
               pagos_falsos bigint, bloqueado_por_mi boolean, bloqueado_easyfut boolean)
language sql stable security definer set search_path = public as $$
  select x.id,
         case when x.cliente_id is null
                or x.estado in ('confirmada', 'no_asistio')
                or exists (select 1 from devoluciones d where d.reserva_id = x.id)
              then x.celular_cliente end,
         (select count(*) from reservas r where r.celular_cliente = x.celular_cliente and r.estado = 'confirmada'),
         (select count(*) from reservas r where r.celular_cliente = x.celular_cliente
            and (r.estado = 'expirada' or (r.estado = 'pendiente' and r.pago_avisado_en is null and r.expira_en < now()))),
         (select count(*) from reservas r where r.celular_cliente = x.celular_cliente
            and r.estado = 'cancelada' and r.pago_rechazado_en is null),
         (select count(*) from reservas r where r.celular_cliente = x.celular_cliente and r.pago_rechazado_en is not null),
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

-- Bloquear / desbloquear al jugador de una reserva en mis canchas (sin ver su número)
create or replace function bloquear_cliente_de_reserva(p_reserva uuid, p_motivo text default null) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_cel   text;
  v_dueno uuid;
begin
  if not es_dueno() then raise exception 'sin_permiso'; end if;
  select r.celular_cliente, k.dueno_id into v_cel, v_dueno
    from reservas r join canchas k on k.id = r.cancha_id where r.id = p_reserva;
  if v_dueno is distinct from auth.uid() or coalesce(v_cel, '') !~ '^9[0-9]{8}$' then raise exception 'sin_permiso'; end if;
  insert into clientes_bloqueados (celular, dueno_id, creado_por, motivo)
  values (v_cel, auth.uid(), auth.uid(), nullif(trim(p_motivo), ''))
  on conflict do nothing;
  return true;
end $$;
revoke execute on function bloquear_cliente_de_reserva(uuid, text) from public, anon;
grant execute on function bloquear_cliente_de_reserva(uuid, text) to authenticated;

create or replace function desbloquear_cliente_de_reserva(p_reserva uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_cel   text;
  v_dueno uuid;
begin
  if not es_dueno() then raise exception 'sin_permiso'; end if;
  select r.celular_cliente, k.dueno_id into v_cel, v_dueno
    from reservas r join canchas k on k.id = r.cancha_id where r.id = p_reserva;
  if v_dueno is distinct from auth.uid() then raise exception 'sin_permiso'; end if;
  delete from clientes_bloqueados where celular = v_cel and dueno_id = auth.uid();
  return found;
end $$;
revoke execute on function desbloquear_cliente_de_reserva(uuid) from public, anon;
grant execute on function desbloquear_cliente_de_reserva(uuid) to authenticated;

-- Mis bloqueados: el número oculto (solo los 3 últimos) y el nombre con que reservó
create or replace function mis_bloqueados()
returns table (id uuid, celular_oculto text, nombre text, motivo text, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select b.id, '••• ••• ' || right(b.celular, 3),
         (select r.nombre_cliente from reservas r join canchas k on k.id = r.cancha_id
           where r.celular_cliente = b.celular and k.dueno_id = auth.uid()
           order by r.created_at desc limit 1),
         b.motivo, b.created_at
  from clientes_bloqueados b
  where b.dueno_id = auth.uid() and es_dueno()
  order by b.created_at desc;
$$;
revoke execute on function mis_bloqueados() from public, anon;
grant execute on function mis_bloqueados() to authenticated;

-- 7. Suspender una cuenta también bloquea su celular en toda EasyFut -------------------
create or replace function admin_suspender_cuenta(p_usuario uuid, p_suspender boolean) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_cel text;
begin
  if not es_admin() then raise exception 'sin_permiso'; end if;
  update usuarios set suspendida_en = case when p_suspender then now() end where id = p_usuario
  returning coalesce(celular_verificado, celular) into v_cel;
  if not found then return false; end if;
  if coalesce(v_cel, '') ~ '^9[0-9]{8}$' then
    if p_suspender then
      insert into clientes_bloqueados (celular, dueno_id, creado_por, motivo)
      values (v_cel, null, auth.uid(), 'Cuenta suspendida por faltas')
      on conflict do nothing;
    else
      delete from clientes_bloqueados
       where celular = v_cel and dueno_id is null and motivo = 'Cuenta suspendida por faltas';
    end if;
  end if;
  return true;
end $$;
revoke execute on function admin_suspender_cuenta(uuid, boolean) from public, anon;
grant execute on function admin_suspender_cuenta(uuid, boolean) to authenticated;

-- 9. Efectivo: el dueño tiene un plazo para confirmar ----------------------------------
create or replace function reserva_viva(r reservas) returns boolean
language sql stable as $$
  select r.estado = 'pendiente' and (
    (r.pago_avisado_en is null and r.expira_en > now())
    or (r.pago_avisado_en is not null and r.fin > now() and (r.expira_en is null or r.expira_en > now()))
  );
$$;

create or replace function avisar_pago(p_codigo text) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v reservas%rowtype;
begin
  select * into v from reservas where codigo = upper(trim(p_codigo)) for update;
  if not found then raise exception 'reserva_no_existe'; end if;
  if v.cliente_id is not null and v.cliente_id is distinct from auth.uid() then
    raise exception 'sin_permiso';
  end if;
  if v.estado <> 'pendiente' then return v.estado = 'confirmada'; end if;
  if v.pago_avisado_en is not null then return true; end if;
  if v.expira_en is not null and v.expira_en < now() then
    update reservas set estado = 'expirada' where id = v.id;
    raise exception 'reserva_vencida';
  end if;
  -- Digital: ya no vence (el dueño revisa su Yape). Efectivo: el dueño confirma en 12 h
  -- o hasta 1 h antes del partido (mínimo 15 minutos); si no, el horario se libera.
  update reservas
     set pago_avisado_en = now(),
         expira_en = case when v.medio_pago = 'efectivo'
                          then greatest(least(now() + interval '12 hours', v.inicio - interval '1 hour'),
                                        now() + interval '15 minutes')
                     end
   where id = v.id;
  return true;
end $$;
revoke execute on function avisar_pago(text) from public, anon;
grant execute on function avisar_pago(text) to authenticated;

-- 8. La página de la reserva: datos personales solo para su jugador, el dueño o el admin --
drop function if exists obtener_reserva(text);
create function obtener_reserva(p_codigo text)
returns table (codigo text, estado text, inicio timestamptz, fin timestamptz,
               monto numeric, cancha_nombre text, direccion text, expira_en timestamptz,
               cancha_id uuid, cancha_slug text, nombre_cliente text,
               medios_pago jsonb, dueno_nombre text, dueno_celular text, pago_avisado_en timestamptz,
               medios_pago_cambiado_en timestamptz, politica_cancelacion text, medio_pago text,
               pagado_en timestamptz, cancelada_por text, motivo_cancelacion text,
               devolucion_monto numeric, devolucion_vence_en timestamptz, devuelta_en timestamptz,
               devolucion_reclamada_en timestamptz, es_parte boolean)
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
         x.parte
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

-- 10. El registro de dinero también anota los cambios de estado de las reservas -------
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
  if tg_op <> 'INSERT' then v_antes := to_jsonb(old) - 'huella' - 'ip'; end if;
  if tg_op <> 'DELETE' then v_despues := to_jsonb(new) - 'huella' - 'ip'; end if;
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
    -- En los cambios se guarda también el código, para saber qué reserva fue
    if tg_op = 'UPDATE' then v_despues := v_despues || jsonb_build_object('codigo', v_fila ->> 'codigo'); end if;
  end if;

  insert into bitacora_dinero (actor, es_admin, tabla, accion, registro, dueno_id, antes, despues)
  values (auth.uid(), coalesce(es_admin(), false), tg_table_name, lower(tg_op),
          coalesce(v_fila ->> 'id', v_fila ->> 'clave'), v_dueno, v_antes, v_despues);
  return null;
end $$;
revoke execute on function anotar_bitacora() from public, anon, authenticated;

drop trigger if exists bitacora on reservas;
create trigger bitacora after insert or delete or update of estado, pagado_en, medio_pago, cliente_id, monto
  on reservas for each row execute function anotar_bitacora();

comment on function contactos_de_reservas(uuid[]) is
  'Celular (solo si la reserva está confirmada, sin jugador o con devolución) e historial del jugador, por reserva.';

commit;

notify pgrst, 'reload schema';
