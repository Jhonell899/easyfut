// Avisos push (migración 033): el dueño los activa en su celular; el jugador los dispara
// al avisar un pago o reservar en efectivo. Desde la 038 también hay avisos para el jugador
// (y para EasyFut) en cada paso del pago: avisarPaso().
import type { SupabaseClient } from "@supabase/supabase-js";

/** Pide al servidor que avise al dueño de esta reserva. Nunca falla para el jugador. */
export function avisarAlDueno(codigo: string) {
  fetch("/api/avisos/reserva", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ codigo }),
    keepalive: true,
  })
    .then((r) => {
      if (!r.ok) console.warn("Aviso al dueño no enviado:", r.status);
    })
    .catch((e) => console.warn("Aviso al dueño no enviado:", e));
}

/** Pasos del pago que avisan a la otra parte (la base decide si de verdad pasó y a quién va). */
export type PasoAviso =
  | "confirmada" // al jugador: el dueño confirmó
  | "rechazo" // al jugador: el dueño dice que no le llegó
  | "monto" // al jugador: llegó otro monto
  | "reclamo" // al dueño: el jugador dice que sí pagó
  | "diferencia" // al dueño: el jugador pagó la diferencia
  | "recordatorio" // al dueño: pasó su plazo para responder
  | "alerta" // a EasyFut: el dueño sigue sin responder
  | "tardio" // al dueño: pago que llegó tarde
  | "disputa"; // a EasyFut: el dueño mantuvo el "No me llegó"

/** Pide al servidor el aviso push de un paso del pago (038). Nunca falla para quien lo llama. */
export function avisarPaso(codigo: string, tipo: PasoAviso) {
  fetch("/api/avisos/reserva", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ codigo, tipo }),
    keepalive: true,
  })
    .then((r) => {
      if (!r.ok) console.warn(`Aviso "${tipo}" no enviado:`, r.status);
    })
    .catch((e) => console.warn(`Aviso "${tipo}" no enviado:`, e));
}

export function pushDisponible() {
  return (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window &&
    !!process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY
  );
}

/** iPhone/iPad: los avisos solo funcionan con EasyFut agregado a la pantalla de inicio. */
export function iosSinInstalar() {
  if (typeof window === "undefined") return false;
  const ios = /iPhone|iPad|iPod/i.test(navigator.userAgent);
  const instalada = window.matchMedia("(display-mode: standalone)").matches;
  return ios && !instalada;
}

function claveServidor(base64: string) {
  const relleno = "=".repeat((4 - (base64.length % 4)) % 4);
  const b = atob((base64 + relleno).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}

/** ¿Este dispositivo ya recibe avisos? */
export async function suscripcionActual() {
  if (!pushDisponible()) return null;
  const reg = await navigator.serviceWorker.getRegistration("/sw.js");
  return (await reg?.pushManager.getSubscription()) ?? null;
}

/** Guarda una suscripción en la base a nombre de quien está ingresado (o la reasigna). */
async function guardar(supabase: SupabaseClient, sub: PushSubscription) {
  const j = sub.toJSON();
  const { error } = await supabase.rpc("guardar_suscripcion_push", {
    p_endpoint: sub.endpoint,
    p_p256dh: j.keys?.p256dh ?? "",
    p_auth: j.keys?.auth ?? "",
  });
  if (error) console.warn("No se pudo guardar este dispositivo para los avisos:", error.message);
  return !error;
}

/**
 * Si este navegador ya recibe avisos, se asegura de que sean de la cuenta que está
 * ingresada ahora (por si antes entró otra persona). Devuelve si quedó activo.
 */
export async function asegurarAvisos(supabase: SupabaseClient) {
  const sub = await suscripcionActual();
  if (!sub) return false;
  return guardar(supabase, sub);
}

/** Pide permiso, registra el service worker y guarda este dispositivo en la base. */
export async function activarAvisos(supabase: SupabaseClient): Promise<"ok" | "denegado" | "error"> {
  if (!pushDisponible()) return "error";
  const permiso = await Notification.requestPermission();
  if (permiso !== "granted") return "denegado";
  try {
    const reg = await navigator.serviceWorker.register("/sw.js");
    await navigator.serviceWorker.ready;
    const sub =
      (await reg.pushManager.getSubscription()) ??
      (await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: claveServidor(process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY!),
      }));
    return (await guardar(supabase, sub)) ? "ok" : "error";
  } catch (e) {
    console.warn("No se pudieron activar los avisos:", e);
    return "error";
  }
}

/** Deja de recibir avisos en este dispositivo. */
export async function desactivarAvisos(supabase: SupabaseClient) {
  const sub = await suscripcionActual();
  if (!sub) return;
  const { error } = await supabase.rpc("quitar_suscripcion_push", { p_endpoint: sub.endpoint });
  if (error) console.warn("No se pudo quitar el dispositivo de la base:", error.message);
  await sub.unsubscribe();
}
