// Columnas de reservas que la app puede leer directo (migración 034). El celular del
// jugador NO está: la base lo entrega solo cuando corresponde, con contactos_de_reservas.
// Si agregas una columna a reservas, agrégala aquí y dale permiso de lectura en la base.
export const COLUMNAS_RESERVA =
  "id, codigo, cancha_id, cliente_id, estado, inicio, fin, monto, nombre_cliente, nota, expira_en, " +
  "pago_avisado_en, pago_rechazado_en, medio_pago, whatsapp_cliente, pagado_en, cancelada_por, " +
  "motivo_cancelacion, created_at";
