"use client";

// El token del dispositivo lo crea y guarda el servidor en una cookie que esta
// página no puede leer (ver /api/dispositivo y la migración 018).

/**
 * true = de confianza, false = pide verificación, null = la migración 018 aún no existe.
 * Si la consulta falla (sin conexión, error del servidor) se trata como "no confiable":
 * es más seguro pedir el enlace del correo que dejar pasar.
 */
export async function esConfiable(): Promise<boolean | null> {
  try {
    const r = await fetch("/api/dispositivo", { cache: "no-store" });
    if (!r.ok) return false;
    const { confiable } = (await r.json()) as { confiable: boolean | null };
    return confiable === true ? true : confiable === null ? null : false;
  } catch {
    return false;
  }
}

/**
 * Marca este dispositivo como de confianza. Funciona justo después de entrar con el
 * enlace del correo, o con el secreto de una solicitud ya aprobada (migración 025).
 */
export async function confiarDispositivo(secreto?: string | null): Promise<boolean> {
  const pedir = async () => {
    try {
      const r = await fetch("/api/dispositivo", {
        method: "POST",
        ...(secreto ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ secreto }) } : {}),
      });
      return r.ok;
    } catch {
      return false;
    }
  };
  // Un reintento: justo después de entrar, la cookie de sesión puede tardar un instante
  if (await pedir()) return true;
  await new Promise((r) => setTimeout(r, 800));
  return pedir();
}

// ---------------------------------------------------------------------------
// Espera entre correos: 1 min, luego 2 min y después 5 min, para no saturar el
// correo ni el límite de Supabase. Se cuenta por dirección de correo en este navegador.

const CLAVE_ENVIOS = "easyfut:envios-correo";
const VENTANA_MS = 15 * 60 * 1000;
const ESPERAS = [60, 120, 300];

function leerEnvios(): Record<string, number[]> {
  try {
    return JSON.parse(localStorage.getItem(CLAVE_ENVIOS) ?? "{}");
  } catch {
    return {};
  }
}

function recientes(correo: string): number[] {
  const ahora = Date.now();
  return (leerEnvios()[correo.toLowerCase()] ?? []).filter((t) => ahora - t < VENTANA_MS).sort((a, b) => a - b);
}

/** Segundos que faltan para poder pedir otro correo (0 = ya se puede). */
export function esperaParaEnviar(correo: string): number {
  const lista = recientes(correo);
  if (!lista.length) return 0;
  const espera = ESPERAS[Math.min(lista.length - 1, ESPERAS.length - 1)];
  const falta = Math.ceil((lista[lista.length - 1] + espera * 1000 - Date.now()) / 1000);
  return Math.max(0, falta);
}

export function registrarEnvio(correo: string) {
  try {
    const todos = leerEnvios();
    todos[correo.toLowerCase()] = [...recientes(correo), Date.now()];
    localStorage.setItem(CLAVE_ENVIOS, JSON.stringify(todos));
  } catch {}
}
