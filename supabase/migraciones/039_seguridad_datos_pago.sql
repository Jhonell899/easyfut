-- =============================================================================
-- 039 · Seguridad: números de pago privados, sin borrados en cascada, fotos de EasyFut (2026-12-03)
--
-- 1. NÚMEROS DE PAGO PRIVADOS
--    Antes, cualquiera (incluso sin cuenta) podía leer por la API la columna
--    canchas.medios_pago de TODAS las canchas: Yape, Plin, cuentas, CCI y titular.
--    Ahora esa columna no se lee de la tabla:
--      · el jugador ve los números en su reserva (obtener_reserva, como siempre);
--      · el dueño (o el administrador) los ve en su panel con medios_pago_de(cancha);
--      · la página pública de la cancha solo necesita saber QUÉ formas de pago hay:
--        columna nueva medios_activos (por ejemplo {efectivo,yape}), sin números.
--    OJO: como reservas desde la 034, canchas se lee por columnas. Si una migración
--    futura agrega una columna a canchas, debe darle "grant select (columna)".
--
-- 2. SIN BORRADOS EN CASCADA DESDE LA APP
--    Un usuario con sesión podía borrar por la API su fila de usuarios o su cancha.
--    Eso borraba en cascada reservas pagadas de jugadores, recargas y movimientos de
--    saldo. La app no ofrece borrar: ahora solo se puede desde Supabase (dashboard).
--
-- 3. FOTOS Y QR SOLO DE EASYFUT
--    Las fotos nuevas de una cancha y el QR de pago deben ser archivos subidos al
--    Storage (bucket canchas). Los medios de pago solo aceptan sus campos conocidos,
--    con textos de hasta 200 letras. Errores: fotos_invalidas, pagos_invalidos.
--    Lo que ya estaba guardado no se revisa hasta que se cambie.
--
-- Funciones nuevas: medios_activos_de, medios_pago_de, validar_fotos_y_pagos (disparador).
-- Todo va en una sola transacción: si algo falla, no cambia nada.
-- =============================================================================

begin;

-- 1. Números de pago privados ---------------------------------------------------------
create or replace function medios_activos_de(p jsonb) returns text[]
language sql immutable set search_path = public as $$
  select coalesce(array_agg(e.key order by e.key), '{}')
    from jsonb_each(case when jsonb_typeof(p) = 'object' then p else '{}'::jsonb end) e
   where jsonb_typeof(e.value) = 'string'
     and length(trim(e.value #>> '{}')) > 0
     and e.key in ('yape', 'plin', 'cuenta', 'cci', 'qr', 'efectivo', 'deposito');
$$;

alter table canchas add column if not exists medios_activos text[]
  generated always as (medios_activos_de(medios_pago)) stored;
comment on column canchas.medios_activos is
  'Formas de pago que tiene la cancha (sin números). Se calcula sola desde medios_pago.';

-- Todas las columnas menos medios_pago (se calcula al ejecutar: incluye medios_activos)
do $$
declare
  v_cols text;
begin
  select string_agg(quote_ident(column_name), ', ' order by ordinal_position) into v_cols
    from information_schema.columns
   where table_schema = 'public' and table_name = 'canchas' and column_name <> 'medios_pago';
  execute 'revoke select on public.canchas from anon, authenticated';
  execute format('grant select (%s) on public.canchas to anon, authenticated', v_cols);
end $$;

-- El dueño de la cancha (o el administrador) lee sus números para editarlos.
-- Otra persona recibe null (como si la cancha no tuviera medios).
create or replace function medios_pago_de(p_cancha_id uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select c.medios_pago
    from canchas c
   where c.id = p_cancha_id
     and ((c.dueno_id = auth.uid() and es_dueno()) or es_admin());
$$;
revoke execute on function medios_pago_de(uuid) from public, anon;
grant execute on function medios_pago_de(uuid) to authenticated;

-- 2. Sin borrados en cascada desde la app ----------------------------------------------
revoke delete on public.usuarios from anon, authenticated;
revoke delete on public.canchas from anon, authenticated;

-- 3. Fotos y QR solo de EasyFut; medios de pago con campos conocidos --------------------
create or replace function validar_fotos_y_pagos() returns trigger
language plpgsql set search_path = public as $$
declare
  -- Archivo público del bucket canchas (sirve con el dominio de Supabase o uno propio)
  v_archivo constant text := '^https://[A-Za-z0-9.-]+/storage/v1/object/public/canchas/[A-Za-z0-9/_.%-]+$';
  v_fotos_antes  text[] := '{}';
  v_pagos_antes  jsonb;
  v_foto  text;
  v_clave text;
  v_valor jsonb;
begin
  if tg_op = 'UPDATE' then
    v_fotos_antes := coalesce(old.fotos, '{}');
    v_pagos_antes := old.medios_pago;
  end if;

  if tg_op = 'INSERT' or new.fotos is distinct from v_fotos_antes then
    if coalesce(cardinality(new.fotos), 0) > 10 then
      raise exception 'fotos_invalidas';
    end if;
    foreach v_foto in array coalesce(new.fotos, '{}') loop
      -- Las que ya estaban se respetan; solo se revisan las nuevas
      if v_foto is null
         or (not (v_foto = any (v_fotos_antes)) and (length(v_foto) > 400 or v_foto !~ v_archivo)) then
        raise exception 'fotos_invalidas';
      end if;
    end loop;
  end if;

  if tg_op = 'INSERT' or new.medios_pago is distinct from v_pagos_antes then
    if jsonb_typeof(coalesce(new.medios_pago, '{}'::jsonb)) <> 'object' then
      raise exception 'pagos_invalidos';
    end if;
    for v_clave, v_valor in select e.key, e.value from jsonb_each(coalesce(new.medios_pago, '{}'::jsonb)) e loop
      if v_clave not in ('yape', 'plin', 'titular', 'banco', 'cuenta', 'cci', 'qr', 'efectivo', 'deposito')
         or jsonb_typeof(v_valor) <> 'string'
         or length(v_valor #>> '{}') > 200 then
        raise exception 'pagos_invalidos';
      end if;
    end loop;
    -- El QR nuevo debe ser un archivo subido a EasyFut (el que ya estaba se respeta)
    if coalesce(new.medios_pago ->> 'qr', '') <> ''
       and (new.medios_pago ->> 'qr') is distinct from (v_pagos_antes ->> 'qr')
       and (new.medios_pago ->> 'qr') !~ v_archivo then
      raise exception 'pagos_invalidos';
    end if;
  end if;
  return new;
end $$;
revoke execute on function validar_fotos_y_pagos() from public, anon, authenticated;

-- "a_" para que corra antes que al_cambiar_pagos (los disparadores van en orden alfabético)
drop trigger if exists a_validar_fotos_y_pagos on canchas;
create trigger a_validar_fotos_y_pagos
  before insert or update of fotos, medios_pago on canchas
  for each row execute function validar_fotos_y_pagos();

commit;

notify pgrst, 'reload schema';
