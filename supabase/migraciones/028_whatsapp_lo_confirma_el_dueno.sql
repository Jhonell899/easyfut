-- =============================================================================
-- 028 · El WhatsApp del jugador lo confirma el dueño
--
-- Antes el jugador marcaba él mismo "mi número tiene WhatsApp", lo que no comprobaba
-- nada. Ahora el dueño, al ver la reserva confirmada (recién ahí ve el número), dice
-- si ese número tiene WhatsApp. Queda guardado en la reserva.
-- El dueño lo cambia con su sesión verificada (regla reservas_dueno de la 026).
--
-- Columna nueva: reservas.whatsapp_cliente ('si' / 'no'; vacía = todavía no lo dijo).
-- Requiere la 026. Todo va en una sola transacción.
-- =============================================================================

begin;

alter table reservas add column if not exists whatsapp_cliente text
  check (whatsapp_cliente in ('si', 'no'));

comment on column reservas.whatsapp_cliente is
  'El dueño confirmó si el celular del jugador tiene WhatsApp: si / no (vacío = aún no).';

commit;

notify pgrst, 'reload schema';
