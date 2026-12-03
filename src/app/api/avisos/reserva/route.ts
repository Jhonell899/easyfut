import { NextResponse } from "next/server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import webpush from "web-push";

// Avisos push de una reserva.
// - Sin "tipo" (migración 033): al dueño, cuando un jugador avisa un pago o reserva en efectivo.
//   Lo llama el navegador del jugador justo después.
// - Con "tipo" (migración 038): cada paso del pago (confirmada, "no me llegó", reclamo, monto
//   incompleto, recordatorio, alerta a EasyFut…). Lo llama el navegador de quien hizo el paso.
// La base decide si el paso de verdad pasó (y hace poco), a quién avisar, y lo hace UNA sola
// vez por paso, así que llamarla de más no sirve para mandar avisos falsos.

type Destino = {
  push_endpoint: string;
  push_p256dh: string;
  push_auth: string;
  titulo: string;
  cuerpo: string;
  destino?: string;
};

const TIPOS = new Set(["confirmada", "rechazo", "monto", "reclamo", "diferencia", "recordatorio", "alerta", "tardio", "disputa"]);
// Cuánto puede esperar el aviso si el celular está apagado: lo urgente vence antes
const VIGENCIA: Record<string, number> = { rechazo: 1800, monto: 900, recordatorio: 3600, alerta: 3600 };

// Límite simple (en cada instancia del servidor), por minuto: 20 llamadas por IP y 6 por
// reserva y paso. Si hay demasiadas claves, se olvidan las más viejas (no todas de golpe).
const llamadas = new Map<string, number[]>();
function demasiadas(clave: string, maximo: number) {
  const ahora = Date.now();
  const recientes = (llamadas.get(clave) ?? []).filter((t) => ahora - t < 60_000);
  recientes.push(ahora);
  llamadas.delete(clave); // vuelve al final: las primeras del Map son las más viejas
  llamadas.set(clave, recientes);
  while (llamadas.size > 5000) {
    const vieja = llamadas.keys().next().value;
    if (vieja === undefined) break;
    llamadas.delete(vieja);
  }
  return recientes.length > maximo;
}

// IP que puso el servidor (Vercel la sobrescribe); el primer valor de x-forwarded-for lo puede
// inventar cualquiera, así que se usa el último salto
function ipDe(req: Request) {
  return (
    req.headers.get("x-real-ip")?.trim() ||
    req.headers.get("x-forwarded-for")?.split(",").pop()?.trim() ||
    "desconocida"
  );
}

async function dejarParaReintentar(supabase: SupabaseClient, clave: string, codigo: string, tipo: string | null) {
  const { error } = tipo
    ? await supabase.rpc("push_reintentar_paso", { p_clave: clave, p_codigo: codigo, p_tipo: tipo })
    : await supabase.rpc("push_reintentar", { p_clave: clave, p_codigo: codigo });
  if (error) console.error("avisos push: no se pudo dejar para reintentar:", error.message);
}

export async function POST(req: Request) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const publica = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const privada = process.env.VAPID_PRIVATE_KEY;
  const clave = process.env.PUSH_CLAVE;
  // Sin configurar: no hay avisos, pero tampoco es un error para quien lo pide
  if (!url || !anon || !publica || !privada || !clave) return NextResponse.json({ enviados: 0, configurado: false });

  if (demasiadas(`ip:${ipDe(req)}`, 20)) return NextResponse.json({ error: "demasiadas" }, { status: 429 });

  let codigo = "";
  let tipo: string | null = null;
  try {
    const cuerpo = (await req.json()) as { codigo?: unknown; tipo?: unknown };
    codigo = String(cuerpo.codigo ?? "")
      .trim()
      .toUpperCase();
    if (cuerpo.tipo !== undefined && cuerpo.tipo !== null) tipo = String(cuerpo.tipo);
  } catch {}
  if (!/^[A-Z0-9]{4,12}$/.test(codigo)) return NextResponse.json({ error: "codigo_invalido" }, { status: 400 });
  if (tipo !== null && !TIPOS.has(tipo)) return NextResponse.json({ error: "tipo_invalido" }, { status: 400 });
  if (demasiadas(`r:${codigo}:${tipo ?? ""}`, 6)) return NextResponse.json({ error: "demasiadas" }, { status: 429 });

  const supabase = createClient(url, anon, { auth: { persistSession: false } });
  const { data, error } = tipo
    ? await supabase.rpc("push_aviso_paso", { p_clave: clave, p_codigo: codigo, p_tipo: tipo })
    : await supabase.rpc("push_aviso_reserva", { p_clave: clave, p_codigo: codigo });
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
    await dejarParaReintentar(supabase, clave, codigo, tipo);
    return NextResponse.json({ enviados: 0 });
  }
  let enviados = 0;
  let fallidos = 0;
  await Promise.all(
    destinos.map(async (d) => {
      try {
        await webpush.sendNotification(
          { endpoint: d.push_endpoint, keys: { p256dh: d.push_p256dh, auth: d.push_auth } },
          JSON.stringify({
            titulo: d.titulo,
            cuerpo: d.cuerpo,
            url: d.destino ?? "/panel",
            tag: tipo ? `${tipo}-${codigo}` : `reserva-${codigo}`,
          }),
          { TTL: tipo ? (VIGENCIA[tipo] ?? 3600) : 600, urgency: "high", timeout: 8000 }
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
  if (enviados === 0 && fallidos > 0) await dejarParaReintentar(supabase, clave, codigo, tipo);
  return NextResponse.json({ enviados, fallidos });
}
