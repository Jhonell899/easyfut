// En qué punto del pago está una reserva (migración 038), visto por el jugador o por el dueño.
// Sin imports: se prueba directo con node (tests/estadoPago.test.ts).
//
// La base guarda los plazos (expira_en, responder_antes); aquí solo se interpretan. Los
// minutos de abajo son los mismos de la 038 y solo se usan si falta algún dato.

export const PLAZO_PAGO_MIN = 10; // para pagar y tocar "Ya pagué"
export const VENTANA_REVISION_MIN = 30; // para responder un "No me llegó"
export const PLAZO_DIFERENCIA_MIN = 15; // para completar un pago incompleto
/** Se puede avisar un pago tarde hasta 24 h después de vencer, si el partido no empezó (15 min antes) */
export const RESCATE_HORAS = 24;
export const RESCATE_ANTES_MIN = 15;

export type ReservaPago = {
  estado: string;
  medio_pago?: string | null;
  inicio: string;
  monto: number | string;
  expira_en: string | null;
  pago_avisado_en?: string | null;
  pago_rechazado_en?: string | null;
  // 038
  operacion_pago?: string | null;
  responder_antes?: string | null;
  rechazo_en?: string | null;
  reclamo_en?: string | null;
  reclamo_nota?: string | null;
  rechazo_mantenido_en?: string | null;
  monto_recibido?: number | string | null;
  diferencia_avisada_en?: string | null;
  pago_tardio?: string | null;
  pago_tardio_en?: string | null;
};

export type FasePago =
  | { fase: "confirmada" }
  | { fase: "cancelada"; pagoFalso: boolean }
  | { fase: "no_asistio" }
  | { fase: "pago_tardio"; respuesta: "esperando" | "llego" | "no_llego" }
  /** Venció sin "Ya pagué". rescatable: todavía puede avisar que pagó tarde */
  | { fase: "vencida"; rescatable: boolean }
  | { fase: "efectivo_vencida" }
  | { fase: "por_pagar"; vence: number | null }
  | { fase: "efectivo_esperando"; vence: number | null }
  | { fase: "esperando_dueno"; responderAntes: number | null; atrasado: boolean; diferencia: boolean }
  | { fase: "en_revision"; hasta: number }
  | { fase: "revision_vencida" }
  | { fase: "reclamado"; responderAntes: number | null; atrasado: boolean }
  | { fase: "en_easyfut" }
  | { fase: "monto_incompleto"; recibido: number; falta: number; vence: number }
  | { fase: "diferencia_vencida" }
  | { fase: "otra" };

const ms = (s: string | null | undefined) => (s ? new Date(s).getTime() : null);

/** Diferencia en soles sin errores de decimales: diferencia(60, 59.99) = 0.01 */
export function diferencia(monto: number | string, recibido: number | string): number {
  return Math.round(Number(monto) * 100 - Number(recibido) * 100) / 100;
}

export function fasePago(r: ReservaPago, ahora: number): FasePago {
  if (r.estado === "confirmada") return { fase: "confirmada" };
  if (r.estado === "no_asistio") return { fase: "no_asistio" };
  if (r.pago_tardio && (r.estado === "expirada" || r.estado === "cancelada")) {
    const respuesta = r.pago_tardio === "llego" || r.pago_tardio === "no_llego" ? r.pago_tardio : "esperando";
    return { fase: "pago_tardio", respuesta };
  }
  if (r.estado === "cancelada") return { fase: "cancelada", pagoFalso: !!r.pago_rechazado_en };

  const efectivo = r.medio_pago === "efectivo";
  const vence = ms(r.expira_en);
  const vencido = vence !== null && vence < ahora;
  const inicio = ms(r.inicio) ?? 0;
  const rescatable =
    !efectivo &&
    inicio - ahora > RESCATE_ANTES_MIN * 60_000 &&
    (vence === null || ahora - vence < RESCATE_HORAS * 3_600_000);

  if (r.estado === "expirada") {
    return r.pago_avisado_en && efectivo ? { fase: "efectivo_vencida" } : { fase: "vencida", rescatable };
  }
  if (r.estado !== "pendiente") return { fase: "otra" };

  if (!r.pago_avisado_en) return vencido ? { fase: "vencida", rescatable } : { fase: "por_pagar", vence };
  if (efectivo) return vencido ? { fase: "efectivo_vencida" } : { fase: "efectivo_esperando", vence };

  const responderAntes = ms(r.responder_antes);
  const atrasado = responderAntes !== null && responderAntes < ahora;
  if (r.rechazo_mantenido_en) return { fase: "en_easyfut" };
  if (r.rechazo_en && r.reclamo_en) return { fase: "reclamado", responderAntes, atrasado };
  if (r.rechazo_en) {
    const hasta = vence ?? (ms(r.rechazo_en) ?? ahora) + VENTANA_REVISION_MIN * 60_000;
    return hasta < ahora ? { fase: "revision_vencida" } : { fase: "en_revision", hasta };
  }
  if (r.monto_recibido != null && !r.diferencia_avisada_en) {
    if (vencido) return { fase: "diferencia_vencida" };
    const recibido = Number(r.monto_recibido);
    return {
      fase: "monto_incompleto",
      recibido,
      falta: diferencia(r.monto, recibido),
      vence: vence ?? ahora + PLAZO_DIFERENCIA_MIN * 60_000,
    };
  }
  return { fase: "esperando_dueno", responderAntes, atrasado, diferencia: !!r.diferencia_avisada_en };
}

export type TonoFase = "amarillo" | "morado" | "verde" | "rojo" | "gris";

export const CLASE_TONO: Record<TonoFase, string> = {
  amarillo: "bg-amber-50 text-amber-800",
  morado: "bg-[#EDE9FE] text-[#6D28D9]",
  verde: "bg-[#DCF5EA] text-[#0F7A55]",
  rojo: "bg-red-50 text-red-700",
  gris: "bg-[#F4F4F4] text-[#5A5A5A]",
};

/** Texto corto para la etiqueta de estado de la reserva. */
export function etiquetaFase(f: FasePago, quien: "jugador" | "dueno"): { texto: string; tono: TonoFase } {
  const j = quien === "jugador";
  switch (f.fase) {
    case "confirmada":
      return { texto: "Confirmada", tono: "verde" };
    case "cancelada":
      return f.pagoFalso ? { texto: "Cancelada · pago no recibido", tono: "rojo" } : { texto: "Cancelada", tono: "rojo" };
    case "no_asistio":
      return { texto: "No se presentó", tono: "gris" };
    case "pago_tardio":
      if (f.respuesta === "llego") return { texto: j ? "Pago tardío · te lo devuelven" : "Pago tardío · devuélvelo", tono: "morado" };
      if (f.respuesta === "no_llego") return { texto: "Pago tardío · no llegó", tono: "gris" };
      return { texto: j ? "Pago tardío · el dueño revisa" : "Pago tardío · ¿te llegó?", tono: "amarillo" };
    case "vencida":
    case "efectivo_vencida":
      return { texto: "Expirada", tono: "gris" };
    case "por_pagar":
      return { texto: j ? "Pendiente de pago" : "Sin aviso de pago", tono: "amarillo" };
    case "efectivo_esperando":
      return { texto: j ? "Efectivo · esperando al dueño" : "Efectivo por confirmar", tono: "morado" };
    case "esperando_dueno":
      if (f.atrasado) return { texto: j ? "El dueño aún no responde" : "¡Responde ya!", tono: j ? "amarillo" : "rojo" };
      if (f.diferencia) return { texto: j ? "Diferencia avisada" : "Pagó la diferencia", tono: "morado" };
      return { texto: j ? "Pago avisado · esperando al dueño" : "Dice que pagó", tono: "morado" };
    case "en_revision":
      return { texto: j ? "Responde: no le llegó tu pago" : "No me llegó · esperando al jugador", tono: j ? "rojo" : "amarillo" };
    case "revision_vencida":
      return { texto: j ? "No respondiste a tiempo" : "El jugador no respondió", tono: "rojo" };
    case "reclamado":
      return { texto: j ? "Dijiste que sí pagaste" : "Dice que sí pagó", tono: j ? "morado" : "rojo" };
    case "en_easyfut":
      return { texto: "EasyFut revisa el pago", tono: "morado" };
    case "monto_incompleto":
      return { texto: j ? "Falta completar el pago" : "Falta la diferencia", tono: "amarillo" };
    case "diferencia_vencida":
      return { texto: "No completó el pago", tono: "gris" };
    default:
      return { texto: "Reserva", tono: "gris" };
  }
}

/** Orden en la lista del dueño: primero lo que necesita su respuesta ya. */
export function prioridadDueno(f: FasePago): number {
  switch (f.fase) {
    case "reclamado":
      return 0;
    case "esperando_dueno":
      return f.atrasado ? 1 : f.diferencia ? 2 : 3;
    case "pago_tardio":
      return 4;
    case "efectivo_esperando":
      return 5;
    case "en_revision":
      return 6;
    case "monto_incompleto":
      return 7;
    case "en_easyfut":
      return 8;
    case "por_pagar":
      return 9;
    default:
      return 10;
  }
}

/** ¿Esta reserva está esperando que el dueño haga algo? */
export function esperaAlDueno(f: FasePago): boolean {
  return (
    f.fase === "reclamado" ||
    f.fase === "esperando_dueno" ||
    f.fase === "efectivo_esperando" ||
    (f.fase === "pago_tardio" && f.respuesta === "esperando")
  );
}

/** ¿Esta reserva está esperando que el jugador responda? */
export function esperaAlJugador(f: FasePago): boolean {
  return f.fase === "en_revision" || f.fase === "monto_incompleto" || f.fase === "por_pagar";
}

/** "40,5" o "40.50" → 40.5. Error si no es un monto entre 0 y el total (sin incluirlos). */
export function validarMontoRecibido(texto: string, monto: number | string): { valor: number | null; error: string | null } {
  const limpio = texto.trim().replace(/^s\/\s*/i, "").replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(limpio)) return { valor: null, error: "Escribe un monto como 40 o 40.50." };
  const valor = Number(limpio);
  if (valor <= 0) return { valor: null, error: "Escribe cuánto te llegó (más de S/ 0)." };
  if (valor >= Number(monto)) return { valor: null, error: "Si te llegó todo, confirma el pago." };
  return { valor, error: null };
}

/** mm:ss que falta (nunca negativo). */
export function mmss(restanteMs: number): string {
  const s = Math.max(0, Math.ceil(restanteMs / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
