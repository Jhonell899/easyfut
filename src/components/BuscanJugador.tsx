"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { supabaseNavegador } from "@/lib/sesionNavegador";
import { fmtFecha } from "@/lib/horario";
import { type Punto, cercania, fmtDistancia } from "@/lib/ubicacion";
import { useDialogo } from "@/components/ui/Dialogo";
import { type PartidoBusca, errorPartido, falta043, textoFaltan } from "@/lib/partidos";

const dia = (iso: string) => fmtFecha(iso, { weekday: "long", day: "numeric", month: "short" });
const hora = (iso: string) => fmtFecha(iso, { hour: "2-digit", minute: "2-digit", hour12: false });
const VISIBLES = 6;

/**
 * «Buscan jugador» (migración 043): partidos donde el dueño publicó que falta gente.
 * Solo en pantalla (sin avisos). Primero los más cercanos (con ubicación) o los del
 * distrito elegido; los de otros distritos, al final. Solo se ve la cancha y la hora:
 * nada de quien reservó.
 */
export default function BuscanJugador({ punto, distrito }: { punto: Punto | null; distrito: string }) {
  const [lista, setLista] = useState<PartidoBusca[] | null>(null);
  const [todos, setTodos] = useState(false);
  const { confirmar } = useDialogo();
  const router = useRouter();
  // Unos 100 m de precisión bastan para ordenar por cercanía
  const lat = punto ? Math.round(punto.lat * 1000) / 1000 : null;
  const lng = punto ? Math.round(punto.lng * 1000) / 1000 : null;

  const cargar = useCallback(async () => {
    const supabase = supabaseNavegador();
    if (!supabase) return;
    const { data, error } = await supabase.rpc("partidos_buscan_jugador", {
      p_lat: lat,
      p_lng: lng,
      p_distrito: distrito || null,
    });
    if (error) {
      // Sin la 043 (o sin conexión) la sección no aparece; el resto de la página sigue
      if (!falta043(error.message)) console.warn("No se pudieron cargar los partidos que buscan jugador:", error.message);
      return setLista((l) => l ?? []);
    }
    setLista((data ?? []) as PartidoBusca[]);
  }, [lat, lng, distrito]);

  useEffect(() => {
    cargar();
    const t = setInterval(cargar, 60_000);
    return () => clearInterval(t);
  }, [cargar]);

  async function apuntarme(p: PartidoBusca) {
    const supabase = supabaseNavegador();
    if (!supabase) return;
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (!session) {
      router.push(`/ingresar?next=${encodeURIComponent("/#buscan-jugador")}`);
      return;
    }
    const resultado = { chat: "" };
    const ok = await confirmar({
      titulo: `¿Te apuntas al partido en ${p.cancha}?`,
      datos: [
        { etiqueta: "Cuándo", valor: `${dia(p.inicio)} · ${hora(p.inicio)}–${hora(p.fin)}` },
        { etiqueta: "Dónde", valor: `${p.direccion}, ${p.distrito}` },
      ],
      mensaje:
        "Se abre un chat solo con el jugador que reservó para ponerse de acuerdo (cuánto pone cada uno, a qué hora llegar). EasyFut no comparte tu celular ni tu correo.",
      boton: "Me apunto",
      accion: async () => {
        const { data, error } = await supabase.rpc("apuntarme_partido", { p_alerta: p.alerta_id });
        if (error) return errorPartido(error.message);
        resultado.chat = String(data ?? "");
        return null;
      },
    });
    if (ok && resultado.chat) router.push(`/partido/${resultado.chat}`);
    else cargar();
  }

  if (!lista || lista.length === 0) return null;
  const visibles = todos ? lista : lista.slice(0, VISIBLES);

  return (
    <section id="buscan-jugador" aria-labelledby="titulo-buscan-jugador" className="flex scroll-mt-4 flex-col gap-3">
      <div className="flex items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 id="titulo-buscan-jugador" className="text-lg font-extrabold text-slate-900">
            🙋 Buscan jugador
          </h2>
          <p className="text-xs text-slate-500">
            {punto ? "Los más cercanos primero." : distrito ? `Primero los de ${distrito}.` : "Activa tu ubicación para ver primero los cercanos."}{" "}
            Apúntate y coordina por chat con quien reservó.
          </p>
        </div>
        <span className="shrink-0 rounded-full bg-violet-50 px-2.5 py-0.5 text-xs font-bold text-violet-700">{lista.length}</span>
      </div>

      <ul className="sin-scroll -mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-1 sm:mx-0 sm:grid sm:grid-cols-2 sm:overflow-visible sm:px-0 lg:grid-cols-3">
        {visibles.map((p) => {
          const km = p.km == null ? null : Number(p.km);
          const cerca = km == null ? null : cercania(km);
          return (
            <li key={p.alerta_id} className="w-[85%] shrink-0 snap-start sm:w-auto">
              <article className="flex h-full flex-col gap-2 rounded-2xl border border-slate-100 bg-white p-4 text-sm shadow-sm">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-extrabold text-amber-900">{textoFaltan(p.faltan)}</span>
                  {cerca && km != null && (
                    <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${cerca.clase}`}>
                      {cerca.texto} · {fmtDistancia(km)}
                    </span>
                  )}
                </div>
                <div className="min-w-0">
                  <h3 className="truncate font-extrabold text-slate-900">{p.cancha}</h3>
                  <p className="truncate text-xs text-slate-500">
                    {p.distrito} · {p.direccion}
                  </p>
                </div>
                <p className="font-bold text-[#4C1D95] first-letter:uppercase">
                  {dia(p.inicio)} · {hora(p.inicio)}–{hora(p.fin)}
                </p>
                {p.nota && <p className="line-clamp-2 break-words text-xs text-slate-600">“{p.nota}”</p>}
                <div className="mt-auto pt-1">
                  {p.mio ? (
                    <Link href="/reservas" className="block rounded-xl bg-slate-100 py-2.5 text-center text-sm font-bold text-slate-600">
                      Es tu partido · Ver chats
                    </Link>
                  ) : p.apuntado ? (
                    <Link href="/reservas" className="block rounded-xl bg-[#DCF5EA] py-2.5 text-center text-sm font-bold text-[#0F7A55]">
                      ✓ Ya te apuntaste · Ver chat
                    </Link>
                  ) : (
                    <button
                      type="button"
                      onClick={() => apuntarme(p)}
                      className="boton-morado w-full rounded-xl py-2.5 text-sm font-bold text-white"
                    >
                      Me apunto
                    </button>
                  )}
                </div>
              </article>
            </li>
          );
        })}
      </ul>
      {lista.length > VISIBLES && (
        <button type="button" onClick={() => setTodos((v) => !v)} className="self-center text-xs font-bold text-violet-700 underline-offset-2 hover:underline">
          {todos ? "Ver menos" : `Ver los ${lista.length} partidos`}
        </button>
      )}
    </section>
  );
}
