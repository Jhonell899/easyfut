-- =============================================================================
-- 029 · Adelanto de S/ 10 para pagar en efectivo
--
-- Antes, quien elegía "efectivo" separaba la cancha sin pagar nada: si no llegaba,
-- el dueño perdía el horario. Ahora el jugador paga un ADELANTO (S/ 10 por defecto)
-- por Yape, Plin o banco al dueño para separar, y el resto lo paga en efectivo en
-- la cancha. El adelanto se devuelve según la política de cancelación de la cancha
-- (si el dueño cancela, completo; si el jugador no llega, no se devuelve).
--
-- Columnas nuevas:
--   ajustes_easyfut.adelanto_efectivo → monto del adelanto (soles)
--   reservas.adelanto                → cuánto adelanta esa reserva (vacío = paga todo)
-- Cambian: elegir_medio_pago (fija el adelanto) y obtener_reserva (lo devuelve).
-- Requiere la 026. Todo va en una sola transacción.
-- =============================================================================

begin;

alter table ajustes_easyfut add column if not exists adelanto_efectivo numeric(10,2)
  not null default 10 check (adelanto_efectivo > 0);
comment on column ajustes_easyfut.adelanto_efectivo is
  'Adelanto que paga por Yape/Plin/banco quien elige pagar en efectivo (soles).';

alter table reservas add column if not exists adelanto numeric(10,2) check (adelanto >= 0);
comment on column reservas.adelanto is
  'Adelanto digital de una reserva en efectivo (soles). Vacío = paga todo por Yape/Plin/banco.';

-- El jugador elige cómo paga. Si es efectivo, la reserva lleva el adelanto vigente
-- (nunca más que el total); con otro medio, paga todo y no hay adelanto.
create or replace function elegir_medio_pago(p_codigo text, p_medio text)
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_adelanto numeric(10,2);
begin
  if auth.uid() is null then raise exception 'sin_sesion'; end if;
  if p_medio not in ('efectivo', 'yape', 'plin', 'banco') then raise exception 'medio_invalido'; end if;
  v_adelanto := coalesce((select adelanto_efectivo from ajustes_easyfut where id = 1), 10);
  update reservas
     set medio_pago = p_medio,
         adelanto = case when p_medio = 'efectivo' then least(v_adelanto, monto) end
   where codigo = upper(trim(p_codigo))
     and cliente_id = auth.uid()
     and estado = 'pendiente'
     and pago_avisado_en is null;
  return found;
end $$;
revoke execute on function elegir_medio_pago(text, text) from public, anon;
grant execute on function elegir_medio_pago(text, text) to authenticated;

-- La página de la reserva ahora también dice cuánto es el adelanto
drop function if exists obtener_reserva(text);
create function obtener_reserva(p_codigo text)
returns table (codigo text, estado text, inicio timestamptz, fin timestamptz,
               monto numeric, cancha_nombre text, direccion text, expira_en timestamptz,
               cancha_id uuid, cancha_slug text, nombre_cliente text,
               medios_pago jsonb, dueno_nombre text, dueno_celular text, pago_avisado_en timestamptz,
               medios_pago_cambiado_en timestamptz, politica_cancelacion text, medio_pago text,
               adelanto numeric)
language sql stable security definer set search_path = public as $$
  select r.codigo, r.estado, r.inicio, r.fin, r.monto,
         c.nombre, c.direccion, r.expira_en,
         c.id, c.slug, r.nombre_cliente,
         c.medios_pago, p.nombre,
         case when r.estado = 'confirmada' then coalesce(p.celular_verificado, p.celular) end,
         r.pago_avisado_en,
         c.medios_pago_cambiado_en, c.politica_cancelacion, r.medio_pago,
         r.adelanto
  from reservas r
  join canchas c on c.id = r.cancha_id
  left join usuarios p on p.id = c.dueno_id
  where r.codigo = upper(trim(p_codigo));
$$;
grant execute on function obtener_reserva(text) to anon, authenticated;

comment on function elegir_medio_pago(text, text) is
  'El jugador elige cómo paga su reserva pendiente. En efectivo fija el adelanto (ajustes_easyfut.adelanto_efectivo).';

commit;

notify pgrst, 'reload schema';
