-- =============================================================================
-- 040 · Celular verificado con código SMS y un celular por cuenta (2026-12-03)
--
-- 1. INTERRUPTOR "VERIFICACIÓN POR SMS" (empieza APAGADO)
--    ajustes_easyfut.sms_activo. Lo enciende el admin en /admin → Rentadores cuando
--    Supabase ya tiene un proveedor de SMS (docs/sms.md). Apagado, todo sigue como hoy.
--    sms_activo() lo puede leer cualquiera (la app decide qué pantalla mostrar).
--
-- 2. CON EL INTERRUPTOR ENCENDIDO
--    · Un jugador solo puede reservar con su celular VERIFICADO por SMS
--      (error celular_sin_verificar). La reserva usa siempre ese número.
--    · El dueño verifica su celular con el código SMS y ya puede publicar, sin esperar
--      la aprobación de EasyFut (la aprobación manual en /admin sigue como respaldo).
--
-- 3. UN CELULAR VERIFICADO = UNA SOLA CUENTA
--    usuarios.celular_verificado no se puede repetir (índice único). Al confirmar el
--    código SMS, si ese número ya está verificado en otra cuenta, no se acepta
--    (celular_en_uso). Solo se aceptan celulares de Perú (+51 9xx xxx xxx).
--    Si ya hubiera números verificados repetidos, la migración se detiene y avisa.
--
-- Funciones nuevas: sms_activo, admin_activar_sms, exigir_celular_verificado (disparador).
-- Cambia: sincronizar_telefono (disparador de auth.users).
-- Todo va en una sola transacción: si algo falla, no cambia nada.
-- =============================================================================

begin;

-- 1. Interruptor ------------------------------------------------------------------
alter table ajustes_easyfut add column if not exists sms_activo boolean not null default false;
comment on column ajustes_easyfut.sms_activo is
  'Verificación del celular por SMS: encendida, los jugadores la necesitan para reservar (040).';

create or replace function sms_activo() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select a.sms_activo from ajustes_easyfut a where a.id = 1), false);
$$;
revoke execute on function sms_activo() from public;
grant execute on function sms_activo() to anon, authenticated;

-- Admin: enciende o apaga la verificación por SMS. Errores: sin_permiso
create or replace function admin_activar_sms(p_activo boolean) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if not es_admin() then raise exception 'sin_permiso'; end if;
  update ajustes_easyfut set sms_activo = coalesce(p_activo, false) where id = 1;
  return coalesce(p_activo, false);
end $$;
revoke execute on function admin_activar_sms(boolean) from public, anon;
grant execute on function admin_activar_sms(boolean) to authenticated;

-- 2. Un celular verificado = una sola cuenta ---------------------------------------
do $$
declare
  v_repetidos text;
begin
  select string_agg(celular_verificado || ' (' || n || ' cuentas)', ', ')
    into v_repetidos
    from (select celular_verificado, count(*) as n from usuarios
           where celular_verificado is not null group by celular_verificado having count(*) > 1) x;
  if v_repetidos is not null then
    raise exception 'HAY CELULARES VERIFICADOS REPETIDOS: %. En /admin → Rentadores usa "Quitar confirmación" en las cuentas que sobran y vuelve a correr esta migración.', v_repetidos;
  end if;
end $$;

create unique index if not exists usuarios_celular_verificado_unico
  on usuarios (celular_verificado) where celular_verificado is not null;

-- Cuando Supabase Auth confirma el código SMS, el número pasa a la cuenta.
-- Solo celulares de Perú; si otra cuenta ya lo tiene verificado, no se acepta.
create or replace function sincronizar_telefono() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_digitos text := regexp_replace(coalesce(new.phone, ''), '\D', '', 'g');
  v_cel     text;
begin
  if new.phone_confirmed_at is null or v_digitos = '' then
    return new;
  end if;
  -- Solo cuando de verdad se confirma un número (Auth a veces reescribe la fila entera
  -- al ingresar: eso no debe trabar a nadie)
  if tg_op = 'UPDATE' and new.phone is not distinct from old.phone
     and new.phone_confirmed_at is not distinct from old.phone_confirmed_at then
    return new;
  end if;
  if v_digitos !~ '^519[0-9]{8}$' then
    raise exception 'celular_invalido';
  end if;
  v_cel := right(v_digitos, 9);
  if exists (select 1 from usuarios where celular_verificado = v_cel and id <> new.id) then
    raise exception 'celular_en_uso';
  end if;
  update usuarios set celular_verificado = v_cel, celular = v_cel where id = new.id;
  return new;
end $$;

-- El disparador es de la 005; se crea solo si no estuviera
do $$
begin
  if not exists (select 1 from pg_trigger
                  where tgname = 'on_auth_phone_confirmed' and tgrelid = 'auth.users'::regclass) then
    create trigger on_auth_phone_confirmed
      after update of phone, phone_confirmed_at on auth.users
      for each row execute function public.sincronizar_telefono();
  end if;
end $$;

-- 3. Con el interruptor encendido, el jugador reserva solo con su celular verificado
create or replace function exigir_celular_verificado() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.cliente_id is not null
     and sms_activo()
     and not exists (select 1 from usuarios where id = new.cliente_id and celular_verificado is not null) then
    raise exception 'celular_sin_verificar';
  end if;
  return new;
end $$;
drop trigger if exists exigir_celular_verificado on reservas;
create trigger exigir_celular_verificado before insert on reservas
  for each row execute function exigir_celular_verificado();

commit;

notify pgrst, 'reload schema';
