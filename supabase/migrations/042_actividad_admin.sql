-- =============================================================================
-- 042 · Actividad de EasyFut para el admin: todo lo que pasa, en un solo lugar (2026-12-03)
--
-- Para la sección "Actividad" de /admin, el historial de cada cuenta (en "Cuentas")
-- y el resumen del inicio del admin. No crea tablas: junta lo que ya se guarda.
--
-- admin_actividad(categoria, usuario, buscar, desde, hasta, limite)
--   categoria (vacía = todo):
--     cuentas   cuenta creada, suspendida o reactivada
--     reservas  reserva hecha, confirmada, cancelada, vencida, no se presentó
--     pagos     "Ya pagué", "No me llegó", reclamos, pago recibido, devoluciones
--     recargas  recargas pedidas o rechazadas y créditos (acreditados, usados, regalos)
--     reportes  reportes de dueños y jugadores, chats y reseñas denunciadas, faltas
--     accesos   dispositivos nuevos, IP nueva, dispositivos quitados
--   usuario: solo lo de esa cuenta (como jugador, dueño o quien reportó). Sin fecha
--            "desde", trae todo su historial; sin usuario, los últimos 30 días.
--   Devuelve como máximo 500 filas, lo más nuevo primero.
--
-- admin_resumen_actividad(): números del día y de la semana para el inicio del admin.
--
-- Los cambios de estado de las reservas salen del registro de dinero (desde la 034),
-- con quién los hizo. Solo un admin con la sesión verificada; a los demás, "sin_permiso".
-- Solo lee; no cambia ningún dato. Requiere la 038 (historial del pago). Va en una
-- transacción.
-- =============================================================================

begin;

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

-- Números del inicio del admin ("hoy" es el día de Lima)
create or replace function public.admin_resumen_actividad()
returns table (cuentas_hoy bigint, cuentas_semana bigint, reservas_hoy bigint, reservas_semana bigint,
               partidos_hoy bigint, canceladas_semana bigint, recargas_por_aprobar bigint,
               recargado_semana numeric, creditos_usados_semana numeric, reportes_abiertos bigint)
language plpgsql stable security definer set search_path = public, auth as $$
declare
  v_hoy    timestamptz := date_trunc('day', now() at time zone 'America/Lima') at time zone 'America/Lima';
  v_semana timestamptz := now() - interval '7 days';
begin
  if not public.es_admin() then raise exception 'sin_permiso'; end if;
  return query select
    (select count(*) from auth.users u where u.created_at >= v_hoy),
    (select count(*) from auth.users u where u.created_at >= v_semana),
    (select count(*) from reservas r where r.estado <> 'bloqueo' and r.created_at >= v_hoy),
    (select count(*) from reservas r where r.estado <> 'bloqueo' and r.created_at >= v_semana),
    (select count(*) from reservas r where r.estado in ('pendiente', 'confirmada')
                                       and r.inicio >= v_hoy and r.inicio < v_hoy + interval '1 day'),
    (select count(*) from bitacora_dinero b where b.tabla = 'reservas' and b.accion = 'update'
                                              and b.despues ->> 'estado' = 'cancelada' and b.creado_en >= v_semana),
    (select count(*) from recargas_saldo s where s.estado = 'pendiente'),
    (select coalesce(sum(s.monto), 0) from recargas_saldo s where s.estado = 'aprobada' and s.created_at >= v_semana),
    (select coalesce(-sum(m.monto), 0) from movimientos_saldo m where m.tipo = 'reserva' and m.created_at >= v_semana),
    (select count(*) from casos k where k.estado = 'abierto');
end $$;

comment on function public.admin_resumen_actividad() is 'Resumen del día y de la semana para el inicio de /admin. Solo admin.';
revoke execute on function public.admin_resumen_actividad() from public, anon;
grant execute on function public.admin_resumen_actividad() to authenticated;

commit;

notify pgrst, 'reload schema';
