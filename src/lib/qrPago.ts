// QR de pago (migración 045): reglas para revisar, subir y mostrar el QR de un dueño.
// La base aplica las mismas reglas (formato_qr, png_medidas): aquí sirven para avisar antes
// de subir y para revisar en el navegador lo que llega. Sin imports con "@/": lo usan las pruebas.

export const LIMITES_QR = {
  /** Lo que se guarda en la base: un PNG de hasta 150 KB */
  maxBytes: 153600,
  minLado: 160,
  maxLado: 1200,
  /** La foto que elige el dueño, antes de recortarla */
  maxBytesOriginal: 8 * 1024 * 1024,
  maxPixelesOriginal: 40_000_000,
  minTexto: 10,
  maxTexto: 600,
  /** Cuánto se muestra el QR al jugador como máximo */
  minutosVisible: 10,
} as const;

export type FormatoQr = "emv" | "otro" | "enlace";
export type EstadoQr = "pendiente" | "aprobado" | "rechazado" | "bloqueado";

/** Lo que abre otra cosa en vez de pagar: web, teléfono, SMS, correo, wifi, contactos, apps… */
export const ESQUEMAS_PROHIBIDOS = [
  "https?", "ftps?", "file", "data", "javascript", "vbscript", "intent", "market", "tel", "sms",
  "smsto", "mms", "mmsto", "mailto", "matmsg", "geo", "maps", "wifi", "begin", "mecard", "bizcard",
  "bitcoin", "ethereum", "whatsapp", "tg", "fb", "instagram", "otpauth", "about", "blob", "wss?",
  "sip", "skype", "facetime", "itms", "itms-apps", "zoommtg",
];

/** Terminaciones de direcciones web que no pueden aparecer en un QR que no es EMVCo. */
export const DOMINIOS = [
  "com", "net", "org", "pe", "io", "app", "link", "ly", "me", "co", "xyz", "info", "site", "online",
  "top", "shop", "store", "click", "biz", "ru", "cn", "tk", "gl", "gg", "to",
];

const RE_ESQUEMA = new RegExp(`^\\s*(${ESQUEMAS_PROHIBIDOS.join("|")})\\s*:`, "i");
const RE_WEB = /(https?:\/\/|www\.)/i;
const RE_DOMINIO = new RegExp(`(^|[\\s/@])([a-z0-9-]+\\.)+(${DOMINIOS.join("|")})(/|\\s|$)`, "i");
// eslint-disable-next-line no-control-regex
const RE_CONTROL = /[\x00-\x1F\x7F]/;

/** CRC-16/CCITT (el código de control de los QR de pago EMVCo), en 4 letras hexadecimales. */
export function crc16(texto: string): string {
  let crc = 0xffff;
  for (const b of new TextEncoder().encode(texto)) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

/**
 * Qué dice un QR: "emv" (pago EMVCo con su CRC correcto), "otro" (texto sin enlaces),
 * "enlace" (abre una página, un teléfono, un correo, una app…) o null (no sirve).
 * Igual que formato_qr de la migración 045.
 */
export function formatoQr(texto: string | null | undefined): FormatoQr | null {
  const p = (texto ?? "").trim();
  const largo = [...p].length;
  if (largo < LIMITES_QR.minTexto || largo > LIMITES_QR.maxTexto || RE_CONTROL.test(p)) return null;
  if (RE_ESQUEMA.test(p) || RE_WEB.test(p)) return "enlace";
  if (p.startsWith("000201")) {
    if (!/6304[0-9A-Fa-f]{4}$/.test(p)) return null;
    return crc16(p.slice(0, -4)) === p.slice(-4).toUpperCase() ? "emv" : null;
  }
  if (RE_DOMINIO.test(p)) return "enlace";
  return "otro";
}

/** Ancho y alto de un PNG completo (sin nada pegado al final), o null. Igual que png_medidas. */
export function pngMedidas(b: Uint8Array): [number, number] | null {
  const firma = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52];
  const fin = [0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82];
  const n = b.length;
  if (n < 57 || firma.some((v, i) => b[i] !== v) || fin.some((v, i) => b[n - 12 + i] !== v)) return null;
  const leer = (i: number) => b[i] * 16777216 + b[i + 1] * 65536 + b[i + 2] * 256 + b[i + 3];
  const ancho = leer(16);
  const alto = leer(20);
  if (ancho < 1 || alto < 1 || ancho > 100000 || alto > 100000) return null;
  return [ancho, alto];
}

/** ¿Medidas que acepta la base? De 160 a 1200 px y casi cuadrado. */
export function medidasValidas(ancho: number, alto: number): boolean {
  const { minLado, maxLado } = LIMITES_QR;
  return (
    ancho >= minLado && ancho <= maxLado && alto >= minLado && alto <= maxLado &&
    Math.abs(ancho - alto) * 5 <= Math.max(ancho, alto)
  );
}

/** medios_pago.qr guarda "qr:<id>" (045). */
export const REF_QR = /^qr:[0-9a-f-]{36}$/;
export const refQr = (id: string) => `qr:${id}`;
export const idDeRef = (ref: string | null | undefined) => (ref && REF_QR.test(ref) ? ref.slice(3) : null);

export const ESTADOS_QR: Record<EstadoQr, string> = {
  pendiente: "En revisión por EasyFut",
  aprobado: "Aprobado",
  rechazado: "Rechazado",
  bloqueado: "Bloqueado por EasyFut",
};

export const ERRORES_QR: Record<string, string> = {
  // Al subirlo (dueño)
  sin_sesion: "Tu sesión expiró. Vuelve a ingresar.",
  sin_permiso: "No tienes permiso para ver o cambiar este QR.",
  cuenta_suspendida: "Tu cuenta está suspendida: no puedes usar el QR de pago mientras dure.",
  celular_sin_verificar: "Primero verifica tu celular para subir un QR de pago.",
  requiere_clave: "Confirma con tu contraseña para subir el QR.",
  demasiados_qr: "Subiste demasiados QR. Puedes subir hasta 5 por día y 30 en total.",
  qr_muy_grande: "La imagen es muy pesada. Prueba con una captura más pequeña de tu QR.",
  qr_invalido: "No pudimos leer esa imagen. Sube una captura clara de tu QR de Yape o Plin.",
  qr_medidas: "La imagen es muy pequeña. Sube una captura donde el QR se vea grande y nítido.",
  no_es_qr: "No encontramos un QR en esa imagen. Sube una captura clara, sin cortes ni reflejos.",
  qr_con_enlace: "Ese QR lleva a una página, un teléfono o una app, no a un pago. Sube el QR para cobrar de tu Yape o Plin.",
  qr_contenido_invalido: "No reconocemos ese QR como un QR de pago. Sube el QR para cobrar de tu Yape o Plin.",
  qr_de_otra_cuenta: "Ese QR ya está en otra cuenta de EasyFut. Si es tuyo, escríbenos.",
  qr_inmutable: "Un QR subido no se puede cambiar: sube otro.",
  pagos_invalidos: "Ese QR no es de tu cuenta o fue rechazado. Vuelve a subirlo.",
  fotos_invalidas: "Alguna foto no es válida. Vuelve a subirla.",
  // Al verlo (jugador)
  sesion_sin_verificar: "Confirma este dispositivo con el código de tu correo para ver el QR.",
  reserva_no_existe: "No encontramos esa reserva.",
  qr_no_disponible: "El QR no está disponible ahora. Paga con el número de arriba.",
  demasiadas_vistas: "Abriste el QR muchas veces. Espera un rato o paga con el número de arriba.",
  qr_no_coincide: "Este QR no pasó la revisión de seguridad. Paga con el número de arriba.",
  // Al revisarlo (admin)
  estado_invalido: "Filtro no válido. Recarga la página.",
  qr_no_existe: "Ese QR ya no existe.",
  no_propio: "No puedes revisar tu propio QR: que lo revise otro admin.",
  motivo_largo: "El motivo puede tener hasta 300 letras.",
  qr_ya_revisado: "Ese QR ya fue revisado. Recarga la lista.",
  falta_motivo: "Escribe el motivo: lo verá el dueño.",
  decision_invalida: "Acción no válida. Recarga la página.",
};

/** ¿Falta ejecutar la 045 en esta base? */
export function falta045(msg: string): boolean {
  return /does not exist|schema cache|Could not find the function/i.test(msg);
}

/** Error de la base o del navegador → texto para la persona. */
export function errorQr(msg: string): string {
  const limpio = (msg ?? "").trim();
  const clave = Object.keys(ERRORES_QR)
    .sort((a, b) => b.length - a.length)
    .find((k) => new RegExp(`\\b${k}\\b`).test(limpio));
  if (clave) return ERRORES_QR[clave];
  if (falta045(limpio)) return "Falta ejecutar la migración 045 en Supabase.";
  return "No se pudo completar. Inténtalo de nuevo.";
}
