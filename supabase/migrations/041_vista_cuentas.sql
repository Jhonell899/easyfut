-- =============================================================================
-- 041 · Vista "cuentas": cada cuenta con su correo, su tipo y sus créditos (2026-12-03)
--
-- En Authentication → Users, Supabase no muestra si una cuenta es jugador, dueño o
-- admin (eso está en public.usuarios, que no tiene el correo). Esta vista junta las
-- dos cosas para revisarlas en Supabase:
--   Table Editor → arriba a la izquierda, esquema "vistas" → "cuentas"
--   o en el SQL Editor:  select * from vistas.cuentas;
--
-- tipo: "Admin · Dueño", "Admin · Jugador", "Dueño" o "Jugador".
-- creditos: solo para dueños.
--
-- Es SOLO PARA EL DASHBOARD: el esquema "vistas" no lo puede leer la app ni la API
-- (ni visitantes ni cuentas con sesión), porque tiene correos de todos.
-- Solo lee; no cambia ningún dato. Va en una transacción.
-- =============================================================================

begin;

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

commit;
