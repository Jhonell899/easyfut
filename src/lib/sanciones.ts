// Sanciones (migración 044): el admin suspende una cuenta por su correo, con motivo y plazo.
// Sin imports con "@/": lo usan las pruebas.

const fechaLima = new Intl.DateTimeFormat("es-PE", {
  timeZone: "America/Lima",
  weekday: "short",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

export type MotivoSancion = "acoso" | "estafa" | "spam" | "faltas" | "pagos_falsos" | "otro";
export type OrigenSancion = "manual" | "reporte_chat" | "reporte_partido" | "faltas";

/** Una fila del tablero de sanciones (admin_sanciones). */
export type Sancion = {
  id: string;
  usuario_id: string;
  correo: string | null;
  nombre: string | null;
  rol: "cliente" | "dueno";
  celular: string | null;
  motivo: MotivoSancion;
  detalle: string | null;
  dias: number | null;
  hasta: string | null;
  origen: OrigenSancion;
  referencia: string | null;
  canchas_pausadas: number;
  creada_por: string | null;
  created_at: string;
  levantada_en: string | null;
  levantada_por: string | null;
  nota_levantar: string | null;
  activa: boolean;
  sanciones_cuenta: number;
  coincidencias: number;
};

export type ResumenSanciones = {
  activas: number;
  sin_fecha: number;
  vencen_semana: number;
  ultimos_30: number;
  reincidentes: number;
};

/** Lo que ve la persona sancionada (mi_sancion). */
export type MiSancion = { motivo: MotivoSancion; hasta: string | null; desde: string };

export const MOTIVOS_SANCION: { clave: MotivoSancion; texto: string }[] = [
  { clave: "acoso", texto: "Insultos o acoso" },
  { clave: "estafa", texto: "Estafa / pide plata por fuera" },
  { clave: "spam", texto: "Spam o publicidad" },
  { clave: "faltas", texto: "No se presenta a sus reservas" },
  { clave: "pagos_falsos", texto: "Pagos falsos" },
  { clave: "otro", texto: "Otro motivo" },
];

export const textoMotivo = (m: string) => MOTIVOS_SANCION.find((x) => x.clave === m)?.texto ?? m;

/** Plazos que ofrece la pantalla (null = sin fecha). */
export const PLAZOS: { dias: number | null; texto: string }[] = [
  { dias: 3, texto: "3 días" },
  { dias: 7, texto: "7 días" },
  { dias: 30, texto: "30 días" },
  { dias: null, texto: "Sin fecha" },
];

export const ORIGEN_SANCION: Record<OrigenSancion, string> = {
  manual: "Puesta por el admin",
  reporte_chat: "Por un chat reportado (dueño ↔ jugador)",
  reporte_partido: "Por un chat reportado (entre jugadores)",
  faltas: "Por faltas",
};

/** El motivo del reporte de chat sirve de motivo inicial de la sanción. */
export function motivoDesdeReporte(m: string): MotivoSancion {
  return m === "acoso" || m === "estafa" || m === "spam" ? m : "otro";
}

/** "hasta el jue 11 dic" o "sin fecha de fin". */
export function textoHasta(hasta: string | null): string {
  if (!hasta) return "sin fecha de fin";
  return `hasta el ${fechaLima.format(new Date(hasta))}`;
}

export const ERRORES_SANCION: Record<string, string> = {
  sin_permiso: "Tu cuenta no es administradora o esta sesión no está verificada.",
  cuenta_no_existe: "No hay ninguna cuenta con ese correo.",
  no_a_admin: "No se puede sancionar a una cuenta administradora.",
  motivo_invalido: "Elige un motivo.",
  dias_invalidos: "El plazo tiene que ser de 1 a 365 días, o sin fecha.",
  origen_invalido: "No se pudo guardar. Recarga la página.",
  no_es_del_reporte: "Esa cuenta no es parte del chat reportado.",
  sancion_no_activa: "Esa cuenta ya no tiene una sanción activa.",
  estado_invalido: "Filtro no válido. Recarga la página.",
};

/** ¿Falta ejecutar la 044 en esta base? */
export function falta044(msg: string): boolean {
  return /does not exist|schema cache|Could not find the function/i.test(msg);
}

/** Error de la base → texto para el admin. */
export function errorSancion(msg: string): string {
  const limpio = msg.trim();
  const clave = Object.keys(ERRORES_SANCION)
    .sort((a, b) => b.length - a.length)
    .find((k) => new RegExp(`\\b${k}\\b`).test(limpio));
  if (clave) return ERRORES_SANCION[clave];
  if (falta044(limpio)) return "Falta ejecutar la migración 044 en Supabase.";
  return "No se pudo guardar. Inténtalo de nuevo.";
}
