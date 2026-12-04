// Textos de la sección "Actividad" de /admin (migración 042: admin_actividad).
// Cada evento que devuelve la base tiene aquí su ícono y su texto.

export type Categoria = "cuentas" | "reservas" | "pagos" | "recargas" | "reportes" | "accesos";

export type Evento = {
  cuando: string;
  categoria: Categoria;
  evento: string;
  detalle: string | null;
  monto: number | null;
  referencia: string | null;
  cancha: string | null;
  partido: string | null;
  actor: "jugador" | "dueno" | "admin" | "sistema" | "cuenta" | "otro" | null;
  usuario_id: string | null;
  usuario_nombre: string | null;
  usuario_correo: string | null;
  usuario_tipo: string | null;
  otro_id: string | null;
  otro_nombre: string | null;
  otro_correo: string | null;
  otro_tipo: string | null;
};

export const CATEGORIAS: { clave: Categoria; texto: string; icono: string }[] = [
  { clave: "cuentas", texto: "Cuentas", icono: "👤" },
  { clave: "reservas", texto: "Reservas", icono: "📅" },
  { clave: "pagos", texto: "Pagos", icono: "💵" },
  { clave: "recargas", texto: "Recargas y créditos", icono: "💰" },
  { clave: "reportes", texto: "Reportes", icono: "📨" },
  { clave: "accesos", texto: "Accesos", icono: "🔒" },
];

export const EVENTOS: Record<string, { icono: string; texto: string; alerta?: boolean }> = {
  // Cuentas
  cuenta_creada: { icono: "👤", texto: "Cuenta creada" },
  cuenta_suspendida: { icono: "⛔", texto: "Cuenta suspendida", alerta: true },
  cuenta_reactivada: { icono: "✅", texto: "Se quitó la suspensión" },
  // Reservas
  reserva_creada: { icono: "📅", texto: "Reserva hecha" },
  reserva_confirmada: { icono: "✔️", texto: "Reserva confirmada" },
  reserva_cancelada: { icono: "✖️", texto: "Reserva cancelada", alerta: true },
  reserva_expirada: { icono: "⌛", texto: "Reserva vencida (no pagó a tiempo)" },
  reserva_no_asistio: { icono: "🚷", texto: "No se presentó", alerta: true },
  reserva_pendiente: { icono: "↩️", texto: "La reserva volvió a pendiente" },
  // «Falta un jugador» (043)
  alerta_jugador: { icono: "🙋", texto: "El dueño busca jugadores para el partido" },
  jugador_apuntado: { icono: "🤝", texto: "Un jugador se apuntó al partido" },
  chat_partido_cerrado: { icono: "🔒", texto: "Se cerró un chat entre jugadores", alerta: true },
  // Pagos
  reserva_pagada: { icono: "💵", texto: "Pago recibido" },
  pago_aviso: { icono: "📲", texto: "El jugador avisó «Ya pagué»" },
  pago_rescate: { icono: "🛟", texto: "Pagó tarde y se rescató la reserva" },
  pago_tardio: { icono: "⏰", texto: "El jugador avisó un pago tardío" },
  pago_tardio_llego: { icono: "💵", texto: "El dueño dice que el pago tardío llegó" },
  pago_tardio_no_llego: { icono: "❓", texto: "El dueño dice que el pago tardío no llegó", alerta: true },
  pago_rechazo: { icono: "❓", texto: "El dueño dijo «No me llegó»", alerta: true },
  pago_deshacer: { icono: "↩️", texto: "El dueño deshizo el «No me llegó»" },
  pago_reclamo: { icono: "🙋", texto: "El jugador respondió «Sí pagué»", alerta: true },
  pago_acepta: { icono: "🤝", texto: "El jugador respondió «Tienes razón»" },
  pago_mantiene: { icono: "⚖️", texto: "El dueño insiste: pasa a EasyFut", alerta: true },
  pago_sin_respuesta_jugador: { icono: "⌛", texto: "El jugador no respondió a tiempo" },
  pago_monto_incompleto: { icono: "➗", texto: "El dueño dice que llegó otro monto", alerta: true },
  pago_diferencia: { icono: "📲", texto: "El jugador avisó que completó el pago" },
  pago_sin_completar: { icono: "⌛", texto: "No completó la diferencia a tiempo" },
  pago_pago_falso: { icono: "🚩", texto: "Marcado como pago falso", alerta: true },
  pago_resuelto_pagado: { icono: "⚖️", texto: "EasyFut decidió: sí pagó" },
  pago_resuelto_no_pagado: { icono: "⚖️", texto: "EasyFut decidió: no pagó", alerta: true },
  devolucion_pendiente: { icono: "↩️", texto: "Devolución pendiente" },
  devolucion_hecha: { icono: "✅", texto: "Devolución hecha" },
  devolucion_reclamada: { icono: "🙋", texto: "El jugador reclamó la devolución", alerta: true },
  devolucion_resuelta: { icono: "⚖️", texto: "EasyFut resolvió la devolución" },
  // Recargas y créditos
  recarga_pedida: { icono: "💰", texto: "Recarga pedida" },
  recarga_rechazada: { icono: "✖️", texto: "Recarga rechazada", alerta: true },
  creditos_recarga: { icono: "🪙", texto: "Créditos de una recarga" },
  creditos_reserva: { icono: "🪙", texto: "Crédito por una reserva" },
  creditos_regalo: { icono: "🎁", texto: "Créditos de regalo" },
  creditos_bono: { icono: "🎉", texto: "Créditos de promoción" },
  creditos_ajuste: { icono: "🛠️", texto: "Ajuste de créditos (admin)" },
  // Reportes
  reporte_abierto: { icono: "📨", texto: "Reporte abierto", alerta: true },
  reporte_cerrado: { icono: "✅", texto: "Reporte cerrado" },
  chat_reportado: { icono: "💬", texto: "Chat reportado", alerta: true },
  chat_partido_reportado: { icono: "💬", texto: "Chat entre jugadores reportado", alerta: true },
  resena_reportada: { icono: "⭐", texto: "Reseña denunciada", alerta: true },
  falta: { icono: "🚩", texto: "Falta: no se presentó", alerta: true },
  // Accesos
  acceso_confiado: { icono: "📱", texto: "Dispositivo nuevo aprobado" },
  acceso_ip_nueva: { icono: "🌐", texto: "Entró desde otra IP" },
  acceso_revocado: { icono: "🔒", texto: "Dispositivo quitado" },
  acceso_limite: { icono: "🚫", texto: "Demasiados intentos de entrar", alerta: true },
};

/** Ícono y texto de un evento; si la base trae uno nuevo, se muestra igual. */
export function textoEvento(evento: string) {
  return EVENTOS[evento] ?? { icono: "•", texto: evento.replace(/_/g, " ") };
}

const ACTORES: Record<string, string> = {
  jugador: "lo hizo el jugador",
  dueno: "lo hizo el dueño",
  admin: "lo hizo un admin",
  sistema: "automático",
  cuenta: "lo hizo la cuenta",
};

/** Quién lo hizo, en palabras ("" si no se sabe). */
export function textoActor(actor: string | null) {
  return (actor && ACTORES[actor]) || "";
}

/** Monto según el tipo: créditos (+1 / −1) o soles. */
export function textoMonto(e: Pick<Evento, "evento" | "monto">) {
  if (e.monto === null || e.monto === undefined) return "";
  const n = Number(e.monto);
  if (e.evento.startsWith("creditos_")) {
    const v = Math.round(n * 100) / 100;
    return `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v)} crédito${Math.abs(v) === 1 ? "" : "s"}`;
  }
  return `S/ ${n.toFixed(2)}`;
}

export type Periodo = "hoy" | "7" | "30" | "90" | "todo";

/** Desde cuándo buscar para cada periodo ("todo" = desde el inicio de EasyFut). */
export function desdePeriodo(periodo: Periodo, ahora = new Date()): string {
  if (periodo === "todo") return "2020-01-01T00:00:00.000Z";
  if (periodo === "hoy") {
    // Medianoche de Lima (UTC−5, sin horario de verano)
    const lima = new Date(ahora.getTime() - 5 * 3600_000);
    return new Date(Date.UTC(lima.getUTCFullYear(), lima.getUTCMonth(), lima.getUTCDate(), 5)).toISOString();
  }
  return new Date(ahora.getTime() - Number(periodo) * 86400_000).toISOString();
}
