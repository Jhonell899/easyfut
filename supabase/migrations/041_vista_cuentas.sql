-- =============================================================================
-- 041 · Cuentas: cada cuenta con su correo, su tipo y sus créditos (2026-12-03)
--
-- En Authentication → Users, Supabase no muestra si una cuenta es jugador, dueño o
-- admin (eso está en public.usuarios, que no tiene el correo). Esto junta las dos cosas:
--
-- 1. Vista vistas.cuentas, para revisar en Supabase:
--      Table Editor → arriba a la izquierda, esquema "vistas" → "cuentas"
--      o en el SQL Editor:  select * from vistas.cuentas;
--    Es SOLO PARA EL DASHBOARD: el esquema "vistas" no lo puede leer la app ni la API
--    (ni visitantes ni cuentas con sesión, ni siquiera un admin).
--
-- 2. admin_cuentas y admin_resumen_cuentas, para la sección "Cuentas" de /admin
--    (buscar por correo, nombre, celular o referencia y filtrar por tipo).
--    Solo las puede usar un admin con la sesión verificada; a cualquier otro le
--    responden "sin_permiso". Devuelven como máximo 100 cuentas por búsqueda.
--
-- tipo: "Admin · Dueño", "Admin · Jugador", "Dueño" o "Jugador".
-- creditos: solo para dueños.
-- Solo lee; no cambia ningún dato. Requiere la 029 (suspensión). Va en una transacción.
-- =============================================================================

begin;

-- 1. Vista para el dashboard de Supabase ----------------------------------------------
create schema if not exists vistas;
comment on schema vistas is 'Vistas solo para revisar en el dashboard de Supabase (la API no las lee).';
revoke all on schema vistas from public, anon, authenticated;

create or replace view vistas.cuentas with (security_invoker = true) as
select u.email::text                                                as correo,
       p.nombre,
       concat_ws(' · ',
                 case when p.es_admin then 'Admin' end,
                 case when p.rol = 'dueno' then 'Dueño' else 'Jugador' end) as tipo,
       p.celular,
       p.celular_verificado,
       case when p.rol = 'dueno' then public.saldo_de(p.id) end      as creditos,
       p.suspendida_en                                               as suspendida,
       u.email_confirmed_at is not null                              as correo_confirmado,
       u.created_at                                                  as creada,
       u.last_sign_in_at                                             as ultimo_ingreso,
       p.rol,
       p.es_admin,
       u.id
  from auth.users u
  left join public.usuarios p on p.id = u.id
 order by p.es_admin desc nulls last, (p.rol = 'dueno') desc nulls last, u.created_at desc;

comment on view vistas.cuentas is 'Cada cuenta con su correo, tipo (Admin/Dueño/Jugador) y créditos. Solo dashboard.';
revoke all on vistas.cuentas from public, anon, authenticated;

-- 2. Buscar cuentas desde /admin ---------------------------------------------------------
-- p_buscar: parte del correo o del nombre, 3+ dígitos del celular o la referencia
--           (los 6 primeros caracteres del id, como en "Dueños").
-- p_tipo:   todas | admin | dueno | jugador | suspendida | sin_confirmar
create or replace function public.admin_cuentas(p_buscar text default null, p_tipo text default 'todas')
returns table (id uuid, correo text, nombre text, tipo text, rol text, es_admin boolean,
               celular text, celular_verificado text, creditos numeric, canchas bigint,
               reservas bigint, suspendida timestamptz, correo_confirmado boolean,
               creada timestamptz, ultimo_ingreso timestamptz, coincidencias bigint)
language plpgsql stable security definer set search_path = public, auth as $$
#variable_conflict use_column
declare
  v_q    text := lower(left(btrim(coalesce(p_buscar, '')), 100));
  v_dig  text := regexp_replace(lower(left(btrim(coalesce(p_buscar, '')), 100)), '\D', '', 'g');
  v_ref  text := replace(lower(left(btrim(coalesce(p_buscar, '')), 100)), '-', '');
  v_tipo text := coalesce(nullif(btrim(p_tipo), ''), 'todas');
begin
  if not public.es_admin() then raise exception 'sin_permiso'; end if;
  if v_tipo not in ('todas', 'admin', 'dueno', 'jugador', 'suspendida', 'sin_confirmar') then
    raise exception 'tipo_invalido';
  end if;

  return query
    select u.id,
           u.email::text,
           p.nombre,
           concat_ws(' · ',
                     case when p.es_admin then 'Admin' end,
                     case when p.rol = 'dueno' then 'Dueño' else 'Jugador' end),
           coalesce(p.rol, 'cliente'),
           coalesce(p.es_admin, false),
           p.celular,
           p.celular_verificado,
           case when p.rol = 'dueno' then public.saldo_de(u.id) end,
           (select count(*) from public.canchas c where c.dueno_id = u.id),
           (select count(*) from public.reservas r where r.cliente_id = u.id),
           p.suspendida_en,
           u.email_confirmed_at is not null,
           u.created_at,
           u.last_sign_in_at,
           count(*) over ()
      from auth.users u
      left join public.usuarios p on p.id = u.id
     where (v_q = ''
            or strpos(lower(coalesce(u.email::text, '')), v_q) > 0
            or strpos(lower(coalesce(p.nombre, '')), v_q) > 0
            or (length(v_dig) >= 3 and (strpos(coalesce(p.celular, ''), v_dig) > 0
                                        or strpos(coalesce(p.celular_verificado, ''), v_dig) > 0))
            or (length(v_ref) >= 6 and strpos(replace(u.id::text, '-', ''), v_ref) = 1))
       and case v_tipo
             when 'admin'         then coalesce(p.es_admin, false)
             when 'dueno'         then p.rol = 'dueno'
             when 'jugador'       then coalesce(p.rol, 'cliente') <> 'dueno'
             when 'suspendida'    then p.suspendida_en is not null
             when 'sin_confirmar' then u.email_confirmed_at is null
             else true
           end
     order by u.created_at desc
     limit 100;
end $$;

comment on function public.admin_cuentas(text, text) is
  'Busca cuentas (correo, tipo, celular, créditos…) para la sección Cuentas de /admin. Solo admin.';
revoke execute on function public.admin_cuentas(text, text) from public, anon;
grant execute on function public.admin_cuentas(text, text) to authenticated;

-- Números de arriba de la sección "Cuentas"
create or replace function public.admin_resumen_cuentas()
returns table (total bigint, duenos bigint, jugadores bigint, admins bigint,
               suspendidas bigint, sin_confirmar bigint, nuevas_semana bigint)
language plpgsql stable security definer set search_path = public, auth as $$
begin
  if not public.es_admin() then raise exception 'sin_permiso'; end if;
  return query
    select count(*),
           count(*) filter (where p.rol = 'dueno'),
           count(*) filter (where coalesce(p.rol, 'cliente') <> 'dueno'),
           count(*) filter (where p.es_admin),
           count(*) filter (where p.suspendida_en is not null),
           count(*) filter (where u.email_confirmed_at is null),
           count(*) filter (where u.created_at > now() - interval '7 days')
      from auth.users u
      left join public.usuarios p on p.id = u.id;
end $$;

comment on function public.admin_resumen_cuentas() is 'Cuántas cuentas hay de cada tipo (sección Cuentas de /admin). Solo admin.';
revoke execute on function public.admin_resumen_cuentas() from public, anon;
grant execute on function public.admin_resumen_cuentas() to authenticated;

commit;

notify pgrst, 'reload schema';
