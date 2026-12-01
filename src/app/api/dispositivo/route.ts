import { NextResponse, type NextRequest } from "next/server";
import { supabaseServidor } from "@/lib/sesionServidor";
import {
  crearTokenDispositivo,
  dispositivoEsConfiable,
  ponerCookieDispositivo,
  tokenDispositivo,
} from "@/lib/dispositivoServidor";

export const dynamic = "force-dynamic";

// GET: ¿este dispositivo es de confianza para la cuenta con sesión?
//   { confiable: true | false | null }   (null = migración 018 pendiente)
export async function GET(request: NextRequest) {
  const supabase = await supabaseServidor();
  if (!supabase) return NextResponse.json({ confiable: null });
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ confiable: false });
  const confiable = await dispositivoEsConfiable(supabase, tokenDispositivo(request.cookies, user.id), request.headers);
  return NextResponse.json({ confiable }, { headers: { "Cache-Control": "no-store" } });
}

// POST: marcar este dispositivo como de confianza: justo después de entrar con el
// enlace del correo, o con { secreto } de una solicitud de ingreso aprobada (migración 025)
export async function POST(request: NextRequest) {
  const supabase = await supabaseServidor();
  if (!supabase) return NextResponse.json({ ok: false, error: "sin_configurar" }, { status: 500 });
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ ok: false, error: "sin_sesion" }, { status: 401 });
  let secreto: string | null = null;
  try {
    const cuerpo = (await request.json()) as { secreto?: unknown };
    if (typeof cuerpo?.secreto === "string" && /^[0-9a-f]{64}$/.test(cuerpo.secreto)) secreto = cuerpo.secreto;
  } catch {
    // sin cuerpo: entró con el enlace del correo
  }
  const { token, error } = await crearTokenDispositivo(supabase, request.headers, secreto);
  if (!token) {
    const codigo = error === "migracion_pendiente"
      ? "migracion_pendiente"
      : /demasiados_intentos/.test(error ?? "")
        ? "demasiados_intentos"
        : /requiere_(codigo|enlace)/.test(error ?? "")
          ? "requiere_enlace"
          : /sin_aprobacion/.test(error ?? "")
            ? "sin_aprobacion"
            : "error";
    return NextResponse.json({ ok: false, error: codigo }, { status: codigo === "migracion_pendiente" ? 200 : 400 });
  }
  const respuesta = NextResponse.json({ ok: true });
  ponerCookieDispositivo(respuesta, token, user.id);
  return respuesta;
}
