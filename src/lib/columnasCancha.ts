// Columnas de canchas que cualquiera puede leer. Desde la migración 039 los números de
// Yape, Plin y cuentas (medios_pago) no se leen de la tabla: el jugador los ve en su
// reserva (obtener_reserva) y el dueño en su panel (medios_pago_de). Por eso aquí no va
// "*" (fallaría por permisos) ni medios_pago.
export const COLUMNAS_CANCHA =
  "id, dueno_id, nombre, slug, deporte, descripcion, direccion, distrito, latitud, longitud, " +
  "superficie, servicios, fotos, duracion_turno_min, activa, modalidades, politica_cancelacion, " +
  "medios_pago_cambiado_en, created_at";

/** Formas de pago activas (039: medios_activos) con el mismo formato que medios_pago, sin números. */
export function pagosSinNumeros(activos: unknown): Record<string, string> {
  return Object.fromEntries((Array.isArray(activos) ? activos : []).filter((k) => typeof k === "string").map((k) => [k, "1"]));
}

/** ¿El error es porque falta una columna o función nueva (migración pendiente)? */
export function faltaMigracion(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  return (
    error.code === "42703" ||
    error.code === "PGRST202" ||
    error.code === "PGRST204" ||
    /does not exist|could not find/i.test(error.message ?? "")
  );
}
