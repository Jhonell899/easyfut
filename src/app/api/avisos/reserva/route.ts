import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import webpush from "web-push";

// Aviso push al dueño cuando un jugador avisa un pago o reserva en efectivo (migración 033).
// Lo llama el navegador del jugador justo después. La base decide a quién avisar y lo hace
// UNA sola vez por reserva y solo dentro de los 10 minutos del aviso, así que llamarla de
// más no sirve para mandar avisos falsos.

type Destino = { push_endpoint: string; push_p256dh: string; push_auth: string; titulo: string; cuerpo: string };

// Límite simple por IP (en cada instancia del servidor): 20 llamadas por minuto
const llamadas = new Map<string, number[]>();
function demasiadas(ip: string) {
  const ahora = Date.now();
  const recientes = (llamadas.get(ip) ?? []).filter((t) => ahora - t < 60_000);
  recientes.push(ahora);
  if (llamadas.size > 5000) llamadas.clear();
  llamadas.set(ip, recientes);
  return recientes.length > 20;
}

export async function POST(req: Request) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const publica = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const privada = process.env.VAPID_PRIVATE_KEY;
  const clave = process.env.PUSH_CLAVE;
  // Sin configurar: no hay avisos, pero tampoco es un error para el jugador
  if (!url || !anon || !publica || !privada || !clave) return NextResponse.json({ enviados: 0, configurado: false });

  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "desconocida";
  if (demasiadas(ip)) return NextResponse.json({ error: "demasiadas" }, { status: 429 });

  let codigo = "";
  try {
    codigo = String(((await req.json()) as { codigo?: unknown }).codigo ?? "")
      .trim()
      .toUpperCase();
  } catch {}
  if (!/^[A-Z0-9]{4,12}$/.test(codigo)) return NextResponse.json({ error: "codigo_invalido" }, { status: 400 });

  const supabase = createClient(url, anon, { auth: { persistSession: false } });
  const { data, error } = await supabase.rpc("push_aviso_reserva", { p_clave: clave, p_codigo: codigo });
  if (error) {
    console.error("avisos push: no se pudo consultar a quién avisar:", error.message);
    return NextResponse.json({ enviados: 0 }, { status: 200 });
  }
  const destinos = (data ?? []) as Destino[];
  if (destinos.length === 0) return NextResponse.json({ enviados: 0 });

  try {
    webpush.setVapidDetails(process.env.VAPID_CONTACTO || "mailto:easyfutinquiries@gmail.com", publica, privada);
  } catch (e) {
    console.error("avisos push: claves VAPID inválidas:", (e as Error).message);
    // Se deja listo para reintentar cuando se corrijan las claves
    const { error: errorReintento } = await supabase.rpc("push_reintentar", { p_clave: clave, p_codigo: codigo });
    if (errorReintento) console.error("avisos push: no se pudo dejar para reintentar:", errorReintento.message);
    return NextResponse.json({ enviados: 0 });
  }
  let enviados = 0;
  let fallidos = 0;
  await Promise.all(
    destinos.map(async (d) => {
      try {
        await webpush.sendNotification(
          { endpoint: d.push_endpoint, keys: { p256dh: d.push_p256dh, auth: d.push_auth } },
          JSON.stringify({ titulo: d.titulo, cuerpo: d.cuerpo, url: "/panel", tag: `reserva-${codigo}` }),
          { TTL: 600, urgency: "high", timeout: 8000 }
        );
        enviados++;
      } catch (e) {
        const estado = (e as { statusCode?: number }).statusCode;
        if (estado === 404 || estado === 410) {
          // El dispositivo ya no existe (desinstaló o quitó el permiso): se borra
          const { error: errorQuitar } = await supabase.rpc("push_quitar", { p_clave: clave, p_endpoint: d.push_endpoint });
          if (errorQuitar) console.error("avisos push: no se pudo borrar un dispositivo:", errorQuitar.message);
        } else {
          fallidos++;
          console.error("avisos push: envío fallido:", estado ?? (e as Error).message);
        }
      }
    })
  );
  // Si no llegó a ningún dispositivo por un fallo del servicio, se permite reintentar
  if (enviados === 0 && fallidos > 0) {
    const { error: errorReintento } = await supabase.rpc("push_reintentar", { p_clave: clave, p_codigo: codigo });
    if (errorReintento) console.error("avisos push: no se pudo dejar para reintentar:", errorReintento.message);
  }
  return NextResponse.json({ enviados, fallidos });
}
