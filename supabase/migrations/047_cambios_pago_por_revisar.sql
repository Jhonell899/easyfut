-- =============================================================================
-- 047 · CAMBIOS DE MEDIOS DE PAGO: «POR REVISAR» EN EL ADMIN
--
-- Cada vez que una cancha pone o cambia a dónde llega el dinero (Yape, Plin, banco,
-- QR, efectivo o depósito) queda en historial_medios_pago. Hasta ahora el admin solo
-- veía la lista; ahora cada cambio queda POR REVISAR y sale como aviso en el inicio
-- del admin hasta que lo marca revisado:
--
-- 1. historial_medios_pago: revisado_en y revisado_por. Al ejecutar esta migración por
--    primera vez, los cambios de hace más de 7 días se dan por revisados (para no
--    empezar con un aviso enorme); los de la última semana quedan por revisar.
--    Nadie la cambia ni la borra directo: solo admin_revisar_cambios_pago.
-- 2. admin_historial_medios_pago(p_solo_pendientes): devuelve también si está revisado,
--    cuándo y por quién; con true, solo los pendientes (para el aviso). Primero los
--    pendientes, hasta 500.
-- 3. admin_revisar_cambios_pago(p_ids): marca revisados los cambios elegidos (uno o
--    todos los que el admin filtró). Devuelve cuántos marcó.
--
-- Requiere la 046. Se puede ejecutar más de una vez. Va en una transacción.
-- =============================================================================

begin;

-- 1. COLUMNAS ---------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'historial_medios_pago'
                    and column_name = 'revisado_en') then
    alter table historial_medios_pago add column revisado_en timestamptz;
    alter table historial_medios_pago add column revisado_por uuid references usuarios(id) on delete set null;
    -- Solo esta primera vez: lo de hace más de una semana se da por revisado
    update historial_medios_pago set revisado_en = now() where created_at < now() - interval '7 days';
  end if;
end $$;
comment on column historial_medios_pago.revisado_en is 'Cuándo un admin revisó este cambio (null = por revisar). 047.';
comment on column historial_medios_pago.revisado_por is 'Qué admin lo revisó. 047.';
create index if not exists historial_medios_pago_pendientes_idx
  on historial_medios_pago (created_at desc) where revisado_en is null;

-- El historial no se cambia ni se borra desde la app (solo con la función de abajo)
revoke update, delete on historial_medios_pago from anon, authenticated;

-- 2. LA LISTA DEL ADMIN (cambia lo que devuelve: se vuelve a crear) ----------------------
drop function if exists admin_historial_medios_pago();
create or replace function admin_historial_medios_pago(p_solo_pendientes boolean default false)
returns table (id uuid, cuando timestamptz, cancha_id uuid, cancha_nombre text,
               dueno_nombre text, autor_nombre text, autor_correo text, autor_es_dueno boolean,
               antes jsonb, despues jsonb, revisado_en timestamptz, revisado_por text)
language plpgsql stable security definer set search_path = public, auth as $$
#variable_conflict use_column
begin
  if not es_admin() then raise exception 'sin_permiso'; end if;
  return query
    select x.id, x.created_at, c.id, c.nombre,
           d.nombre, a.nombre, u.email::text, x.cambiado_por = c.dueno_id,
           x.antes, x.despues, x.revisado_en, r.nombre
      from historial_medios_pago x
      join canchas c on c.id = x.cancha_id
      left join usuarios d on d.id = c.dueno_id
      left join usuarios a on a.id = x.cambiado_por
      left join auth.users u on u.id = x.cambiado_por
      left join usuarios r on r.id = x.revisado_por
     where not coalesce(p_solo_pendientes, false) or x.revisado_en is null
     order by (x.revisado_en is null) desc, x.created_at desc
     limit 500;
end $$;
revoke execute on function admin_historial_medios_pago(boolean) from public, anon;
grant execute on function admin_historial_medios_pago(boolean) to authenticated;

-- 3. MARCAR REVISADOS --------------------------------------------------------------------
create or replace function admin_revisar_cambios_pago(p_ids uuid[]) returns int
language plpgsql security definer set search_path = public as $$
declare
  v_n int;
begin
  if not es_admin() then raise exception 'sin_permiso'; end if;
  if p_ids is null or cardinality(p_ids) = 0 then return 0; end if;
  if cardinality(p_ids) > 500 then raise exception 'demasiados'; end if;
  update historial_medios_pago
     set revisado_en = now(), revisado_por = auth.uid()
   where id = any (p_ids) and revisado_en is null;
  get diagnostics v_n = row_count;
  return v_n;
end $$;
revoke execute on function admin_revisar_cambios_pago(uuid[]) from public, anon;
grant execute on function admin_revisar_cambios_pago(uuid[]) to authenticated;

commit;
