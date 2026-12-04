// «Falta un jugador» (migración 043): tipos y textos compartidos por el dueño, la lista
// de partidos, el chat entre jugadores y el admin. Sin imports con "@/": lo usan las pruebas.

/** Un partido que busca jugadores (lista pública: solo datos de la cancha). */
export type PartidoBusca = {
  alerta_id: string;
  cancha: string;
  distrito: string;
  direccion: string;
  inicio: string;
  fin: string;
  faltan: number;
  nota: string | null;
  km: number | string | null;
  mio: boolean;
  apuntado: boolean;
};

/** Un jugador apuntado, como lo ve el dueño (sin leer el chat). */
export type CupoChat = {
  id: string;
  jugador: string | null;
  estado: "abierto" | "cerrado";
  cerrado_por: "dueno" | "admin" | null;
  cupo_libre: boolean;
  desde: string;
};

/** La alerta de una reserva, como la ve el dueño. */
export type AlertaDueno = {
  alerta_id: string;
  cupos: number;
  nota: string | null;
  estado: "abierta" | "cerrada";
  ocupados: number;
  chats: CupoChat[];
};

/** El chat entre el jugador 1 (reservó) y el jugador 2 (se apuntó). */
export type DatosChatPartido = {
  chat_id: string;
  soy: "j1" | "j2";
  otro_nombre: string | null;
  cancha: string;
  direccion: string;
  distrito: string;
  inicio: string;
  fin: string;
  nota: string | null;
  estado: "abierto" | "cerrado";
  cerrado_por: "dueno" | "admin" | null;
  abierto: boolean;
};

export type MensajePartido = { id: string; lado: "j1" | "j2" | "sistema"; texto: string; created_at: string };

export type MiChatPartido = {
  chat_id: string;
  soy: "j1" | "j2";
  otro_nombre: string | null;
  cancha: string;
  inicio: string;
  ultimo_texto: string | null;
  ultimo_en: string | null;
  no_leidos: number;
  abierto: boolean;
  estado: "abierto" | "cerrado";
};

export const MAX_CUPOS = 10;
export const MAX_NOTA = 140;
export const MAX_MENSAJE = 500;

/** Cada error de las funciones de la 043, en palabras para el usuario. */
export const ERRORES_PARTIDO: Record<string, string> = {
  // El dueño
  sin_permiso: "No tienes permiso para esto, o tu sesión venció. Recarga la página.",
  cupos_invalidos: `Elige de 1 a ${MAX_CUPOS} jugadores.`,
  nota_larga: `La nota puede tener hasta ${MAX_NOTA} caracteres.`,
  sin_jugador: "Solo se puede en reservas que hizo un jugador con su cuenta de EasyFut.",
  reserva_no_confirmada: "Primero confirma el pago de la reserva.",
  partido_empezado: "El partido ya empezó.",
  cupos_ocupados: "Ya hay más jugadores apuntados que eso. Cierra un chat y libera su cupo primero.",
  chat_abierto: "Primero cierra el chat; después puedes volver a poner el cupo disponible.",
  // Los jugadores
  requiere_cuenta: "Ingresa con tu cuenta de jugador para apuntarte.",
  solo_jugadores: "Solo las cuentas de jugador pueden apuntarse a un partido.",
  alerta_no_disponible: "Este partido ya no busca jugadores.",
  alerta_completa: "Ya se completó: otro jugador tomó el último cupo.",
  es_tu_partido: "Este es tu propio partido.",
  ya_apuntado: "Ya te apuntaste a este partido. Lo encuentras en Mis reservas.",
  cuenta_suspendida: "Tu cuenta está suspendida. Escríbenos a easyfutinquiries@gmail.com.",
  sin_celular: "Agrega tu celular en tu cuenta para apuntarte.",
  celular_sin_verificar: "Verifica tu celular con el código por SMS para apuntarte.",
  cliente_bloqueado: "No puedes apuntarte a partidos de esta cancha.",
  demasiados_partidos: "Ya estás en 3 partidos por jugar. Juégalos antes de apuntarte a otro.",
  muy_rapido: "Vas muy rápido. Espera un momento e inténtalo de nuevo.",
  // El chat
  texto_invalido: `Escribe un mensaje de hasta ${MAX_MENSAJE} caracteres.`,
  chat_cerrado: "Este chat está cerrado: ya no se pueden enviar mensajes.",
  motivo_invalido: "Elige un motivo.",
  detalle_largo: "El detalle puede tener hasta 500 caracteres.",
  ya_reportado: "Ya reportaste este chat. El equipo de EasyFut lo está revisando.",
  // El admin
  sin_reporte: "Solo se pueden leer los chats que alguien reportó.",
  no_existe: "Ese reporte ya no existe.",
};

/** ¿Falta ejecutar la 043 en esta base? */
export function falta043(msg: string): boolean {
  return /does not exist|schema cache|Could not find the function/i.test(msg);
}

/** Error de la base → texto para el usuario. `propios` reemplaza textos según la pantalla. */
export function errorPartido(msg: string, propios: Record<string, string> = {}): string {
  const textos = { ...ERRORES_PARTIDO, ...propios };
  const limpio = msg.trim();
  if (textos[limpio]) return textos[limpio];
  // La clave más larga primero (ninguna clave es parte de otra, pero así es seguro)
  const clave = Object.keys(textos)
    .sort((a, b) => b.length - a.length)
    .find((k) => new RegExp(`\\b${k}\\b`).test(limpio));
  if (clave) return textos[clave];
  if (falta043(limpio)) return "Esta función aún no está activa. Inténtalo más tarde.";
  if (/permission denied|JWT|not authenticated/i.test(limpio)) return textos.requiere_cuenta;
  return "No se pudo. Revisa tu conexión e inténtalo de nuevo.";
}

/** "Falta 1 jugador" / "Faltan 3 jugadores". */
export function textoFaltan(n: number): string {
  return n === 1 ? "Falta 1 jugador" : `Faltan ${n} jugadores`;
}

/** Estado de un cupo, para el dueño. */
export function estadoCupo(c: Pick<CupoChat, "estado" | "cerrado_por" | "cupo_libre">): { texto: string; clase: string } {
  if (c.cupo_libre) return { texto: "Cupo liberado", clase: "bg-[#F4F4F4] text-[#5A5A5A]" };
  if (c.estado === "abierto") return { texto: "Chat abierto", clase: "bg-[#DCF5EA] text-[#0F7A55]" };
  if (c.cerrado_por === "admin") return { texto: "Cerrado por EasyFut", clase: "bg-red-50 text-red-700" };
  return { texto: "Chat cerrado", clase: "bg-amber-50 text-amber-800" };
}
