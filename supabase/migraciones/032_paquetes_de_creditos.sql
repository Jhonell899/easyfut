-- =============================================================================
-- 032 · Créditos y paquetes de recarga
--
-- El saldo del dueño se muestra en CRÉDITOS: 1 crédito = S/ 1 = 1 reserva confirmada.
-- Se recarga con paquetes que arma el admin, con descuento por volumen. Regla fija:
-- NUNCA menos de S/ 0.80 por crédito (100 créditos por S/ 80 es lo más barato), ni
-- con paquetes ni sumando la promoción. Sigue existiendo "otro monto" a 1 crédito por sol.
--
-- Paquetes iniciales: 20 créditos S/ 20 · 50 créditos S/ 45 · 100 créditos S/ 80.
-- Tabla nueva: paquetes_creditos. Columnas nuevas: recargas_saldo.paquete_id, .creditos.
-- Cambian: sumar_recarga (aplica el paquete con el tope), pedir_recarga (acepta paquete),
--   admin_recargas (muestra créditos). Nueva: admin_guardar_paquete.
-- La promoción queda en máximo 25 % (S/ 0.80 por crédito).
-- Requiere la 027. Todo va en una sola transacción.
-- =============================================================================

begin;

-- 1. Paquetes ------------------------------------------------------------------------
create table if not exists paquetes_creditos (
  id         uuid primary key default gen_random_uuid(),
  creditos   int not null check (creditos between 1 and 500),
  precio     numeric(10,2) not null,
  activo     boolean not null default true,
  created_at timestamptz not null default now(),
  -- Nunca más caro que su valor (S/ 1 por crédito) ni más barato que S/ 0.80 por crédito
  constraint paquete_precio_valido check (precio <= creditos and precio >= round(creditos * 0.80, 2))
);
create unique index if not exists paquetes_creditos_unico on paquetes_creditos (creditos) where activo;
alter table paquetes_creditos enable row level security;
drop policy if exists paquetes_ver on paquetes_creditos;
create policy paquetes_ver on paquetes_creditos for select to authenticated using (activo or es_admin());
revoke insert, update, delete on paquetes_creditos from anon, authenticated;

insert into paquetes_creditos (creditos, precio)
select x.c, x.p from (values (20, 20.00), (50, 45.00), (100, 80.00)) as x(c, p)
where not exists (select 1 from paquetes_creditos);

-- 2. Cada recarga guarda cuántos créditos da ------------------------------------------
alter table recargas_saldo add column if not exists paquete_id uuid references paquetes_creditos(id) on delete set null;
alter table recargas_saldo add column if not exists creditos numeric(10,2);
alter table recargas_saldo drop constraint if exists recargas_creditos_validos;
alter table recargas_saldo add constraint recargas_creditos_validos
  check (creditos is null or (creditos >= monto and monto >= round(creditos * 0.80, 2)));
comment on column recargas_saldo.creditos is
  'Créditos del paquete (sin la promoción). Vacío = 1 crédito por sol pagado.';

-- 3. La promoción tampoco baja de S/ 0.80 por crédito (máximo 25 % extra) ---------------
update ajustes_easyfut set bono_porcentaje = least(bono_porcentaje, 25) where bono_porcentaje > 25;
alter table ajustes_easyfut drop constraint if exists ajustes_bono_tope;
alter table ajustes_easyfut add constraint ajustes_bono_tope check (bono_porcentaje <= 25);

-- 4. Sumar una recarga: lo pagado + los créditos extra del paquete y la promoción,
--    con tope de 1 crédito por cada S/ 0.80 pagado
create or replace function sumar_recarga(p_recarga uuid, p_creado_por uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v        recargas_saldo%rowtype;
  a        ajustes_easyfut%rowtype;
  v_paq    numeric := 0;
  v_promo  numeric := 0;
  v_tope   numeric;
  v_extra  numeric;
begin
  select * into v from recargas_saldo where id = p_recarga;
  insert into movimientos_saldo (dueno_id, tipo, monto, recarga_id, detalle, creado_por)
  values (v.dueno_id, 'recarga', v.monto, v.id,
          'Recarga ' || case v.medio when 'bcp' then 'BCP' else 'Yape' end || ' ' || v.operacion, p_creado_por);

  select * into a from ajustes_easyfut where id = 1;
  v_paq := greatest(coalesce(v.creditos, v.monto) - v.monto, 0);
  if a.bono_porcentaje > 0 and v.monto >= a.bono_desde
     and (a.bono_hasta is null or v.created_at <= a.bono_hasta) then
    v_promo := round(v.monto * a.bono_porcentaje / 100, 2);
  end if;
  v_tope  := floor(v.monto / 0.80 * 100) / 100 - v.monto;
  v_extra := least(v_paq + v_promo, v_tope);

  if v_extra > 0 then
    insert into movimientos_saldo (dueno_id, tipo, monto, recarga_id, detalle, creado_por)
    values (v.dueno_id, 'bono', v_extra, v.id,
            case
              when v_paq > 0 and v_promo > 0 then 'Paquete de ' || trim_scale(v.creditos)::text || ' créditos + promoción'
              when v_paq > 0 then 'Paquete de ' || trim_scale(v.creditos)::text || ' créditos'
              else 'Bono de promoción +' || trim_scale(a.bono_porcentaje)::text || ' %'
            end,
            p_creado_por);
  end if;
end $$;
revoke execute on function sumar_recarga(uuid, uuid) from public, anon, authenticated;

-- 5. El dueño avisa una recarga: ahora puede elegir un paquete (el precio lo pone la base)
-- Errores: los de antes + paquete_no_disponible
drop function if exists pedir_recarga(numeric, text, text, text);
create function pedir_recarga(p_monto numeric, p_operacion text, p_medio text default 'yape',
                              p_codigo_seguridad text default null, p_paquete uuid default null)
returns table (recarga_id uuid, al_instante boolean)
language plpgsql security definer set search_path = public as $$
declare
  v_op       text := upper(regexp_replace(coalesce(p_operacion, ''), '[\s-]', '', 'g'));
  v_codigo   text := nullif(regexp_replace(coalesce(p_codigo_seguridad, ''), '\D', '', 'g'), '');
  v_id       uuid;
  v_auto     boolean := false;
  v_monto    numeric(10,2);
  v_creditos numeric(10,2);
  a          ajustes_easyfut%rowtype;
  u          usuarios%rowtype;
  k          paquetes_creditos%rowtype;
begin
  if not es_dueno() then raise exception 'sin_permiso'; end if;
  if p_paquete is not null then
    select * into k from paquetes_creditos where id = p_paquete and activo;
    if not found then raise exception 'paquete_no_disponible'; end if;
    v_monto := k.precio;
    v_creditos := k.creditos;
  else
    v_monto := round(p_monto, 2);
    v_creditos := null;
  end if;
  if v_monto is null or v_monto < 1 or v_monto > 500 then raise exception 'monto_invalido'; end if;

  select * into a from ajustes_easyfut where id = 1;
  select * into u from usuarios where id = auth.uid();
  if p_medio = 'yape' then
    if a.yape_numero is null then raise exception 'medio_no_disponible'; end if;
  elsif p_medio = 'bcp' then
    if a.bcp_cuenta is null then raise exception 'medio_no_disponible'; end if;
  else
    raise exception 'medio_no_disponible';
  end if;
  if v_op !~ '^[0-9A-Z]{4,20}$' then raise exception 'operacion_invalida'; end if;
  if v_codigo is not null and v_codigo !~ '^[0-9]{3}$' then raise exception 'codigo_invalido'; end if;
  if (select count(*) from recargas_saldo where dueno_id = auth.uid() and estado = 'pendiente') >= 3 then
    raise exception 'demasiadas_pendientes';
  end if;

  -- ¿Se puede sumar al instante? (igual que en la 027, según lo pagado)
  v_auto := not u.recarga_auto_bloqueada
    and a.auto_hasta > 0 and v_monto <= a.auto_hasta
    and not exists (select 1 from recargas_saldo
                     where dueno_id = auth.uid() and verificacion = 'por_verificar')
    and (select coalesce(sum(monto), 0) from recargas_saldo
          where dueno_id = auth.uid() and verificacion in ('por_verificar', 'verificada')
            and verificada_por is distinct from 'admin_manual'
            and created_at > now() - interval '24 hours') + v_monto <= a.auto_por_dia;

  insert into recargas_saldo (dueno_id, monto, creditos, paquete_id, medio, operacion, codigo_seguridad,
                              pagador_nombre, pagador_celular, estado, verificacion)
  values (auth.uid(), v_monto, v_creditos, p_paquete, p_medio, v_op, v_codigo,
          u.nombre, coalesce(u.celular_verificado, u.celular),
          case when v_auto then 'aprobada' else 'pendiente' end,
          case when v_auto then 'por_verificar' else 'no_aplica' end)
  returning id into v_id;

  if v_auto then
    update recargas_saldo set revisada_en = now(), nota = 'Sumada al instante; falta verificar' where id = v_id;
    perform sumar_recarga(v_id, null);
  end if;

  return query select v_id, v_auto;
exception when unique_violation then
  raise exception 'operacion_repetida';
end $$;
revoke execute on function pedir_recarga(numeric, text, text, text, uuid) from public, anon;
grant execute on function pedir_recarga(numeric, text, text, text, uuid) to authenticated;

-- 6. Admin: crear, cambiar o desactivar un paquete ---------------------------------------
-- Errores: sin_permiso, precio_bajo_minimo, precio_mayor_al_valor, paquete_repetido, creditos_invalidos
create or replace function admin_guardar_paquete(p_id uuid, p_creditos int, p_precio numeric, p_activo boolean)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
begin
  if not es_admin() then raise exception 'sin_permiso'; end if;
  if p_creditos is null or p_creditos < 1 or p_creditos > 500 then raise exception 'creditos_invalidos'; end if;
  if p_precio < round(p_creditos * 0.80, 2) then raise exception 'precio_bajo_minimo'; end if;
  if p_precio > p_creditos then raise exception 'precio_mayor_al_valor'; end if;
  if p_id is null then
    insert into paquetes_creditos (creditos, precio, activo) values (p_creditos, round(p_precio, 2), coalesce(p_activo, true))
    returning id into v_id;
  else
    update paquetes_creditos set creditos = p_creditos, precio = round(p_precio, 2), activo = coalesce(p_activo, true)
     where id = p_id returning id into v_id;
  end if;
  return v_id;
exception when unique_violation then
  raise exception 'paquete_repetido';
end $$;
revoke execute on function admin_guardar_paquete(uuid, int, numeric, boolean) from public, anon;
grant execute on function admin_guardar_paquete(uuid, int, numeric, boolean) to authenticated;

-- 7. Admin: las recargas muestran cuántos créditos dan -----------------------------------
drop function if exists admin_recargas();
create function admin_recargas()
returns table (id uuid, dueno_id uuid, dueno_nombre text, dueno_correo text, monto numeric,
               medio text, operacion text, codigo_seguridad text, pagador_nombre text, pagador_celular text,
               estado text, verificacion text, verificada_por text, nota text, created_at timestamptz, saldo numeric,
               creditos numeric)
language plpgsql stable security definer set search_path = public, auth as $$
begin
  if not es_admin() then raise exception 'sin_permiso'; end if;
  return query
    select r.id, r.dueno_id, u.nombre, au.email::text, r.monto, r.medio, r.operacion, r.codigo_seguridad,
           r.pagador_nombre, r.pagador_celular, r.estado, r.verificacion, r.verificada_por, r.nota,
           r.created_at, saldo_de(r.dueno_id), coalesce(r.creditos, r.monto)
    from recargas_saldo r
    join usuarios u on u.id = r.dueno_id
    left join auth.users au on au.id = r.dueno_id
    order by (r.estado = 'pendiente' or r.verificacion = 'por_verificar') desc, r.created_at desc
    limit 200;
end $$;
revoke execute on function admin_recargas() from public, anon;
grant execute on function admin_recargas() to authenticated;

comment on table paquetes_creditos is
  'Paquetes de créditos (1 crédito = S/ 1 = 1 reserva). Nunca menos de S/ 0.80 por crédito.';

commit;

notify pgrst, 'reload schema';
