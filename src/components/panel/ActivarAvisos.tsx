"use client";

import { useEffect, useState } from "react";
import { supabaseNavegador } from "@/lib/sesionNavegador";
import { activarAvisos, asegurarAvisos, desactivarAvisos, iosSinInstalar, pushDisponible } from "@/lib/avisosPush";

const TEXTOS = {
  dueno: {
    titulo: "🔔 Recibe un aviso en tu celular con cada reserva",
    detalle:
      "Te avisamos cuando un jugador pague o reserve en efectivo, aunque tengas EasyFut cerrado. Actívalo en cada celular o computadora donde quieras recibirlos.",
  },
  jugador: {
    titulo: "🔔 Te avisamos cuando el dueño responda",
    detalle:
      "Recibe un aviso cuando confirme tu pago o si necesita algo de ti (a veces hay poco tiempo para responder), aunque tengas EasyFut cerrado.",
  },
};

/**
 * Avisos en el celular, aunque EasyFut esté cerrado (migración 033).
 * Dueño: cuando un jugador avisa un pago o reserva en efectivo.
 * Jugador (038): cuando el dueño confirma, dice que no le llegó o que llegó otro monto.
 * compacto: una sola línea (para ponerlo dentro de otra tarjeta).
 */
export default function ActivarAvisos({ para = "dueno", compacto = false }: { para?: "dueno" | "jugador"; compacto?: boolean }) {
  const t = TEXTOS[para];
  const [estado, setEstado] = useState<"cargando" | "no_soporta" | "ios" | "apagado" | "activo" | "denegado">("cargando");
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (iosSinInstalar()) return setEstado("ios");
    if (!pushDisponible()) return setEstado("no_soporta");
    if (Notification.permission === "denied") return setEstado("denegado");
    // Si ya recibe avisos, se reasignan a esta cuenta (por si antes entró otra persona)
    const supabase = supabaseNavegador();
    if (!supabase) return setEstado("apagado");
    asegurarAvisos(supabase).then(
      (activo) => setEstado(activo ? "activo" : "apagado"),
      () => setEstado("apagado")
    );
  }, []);

  async function activar() {
    const supabase = supabaseNavegador();
    if (!supabase) return;
    setOcupado(true);
    setError(false);
    const r = await activarAvisos(supabase);
    setOcupado(false);
    if (r === "ok") setEstado("activo");
    else if (r === "denegado") setEstado("denegado");
    else setError(true);
  }

  async function desactivar() {
    const supabase = supabaseNavegador();
    if (!supabase) return;
    setOcupado(true);
    await desactivarAvisos(supabase);
    setOcupado(false);
    setEstado("apagado");
  }

  if (estado === "cargando" || estado === "no_soporta") return null;

  if (compacto) {
    if (estado === "activo") return <p className="text-xs opacity-80">🔔 Te avisaremos en este dispositivo.</p>;
    if (estado === "denegado" || estado === "ios") return null;
    return (
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span>{t.titulo}</span>
        <button
          type="button"
          onClick={activar}
          disabled={ocupado}
          className="rounded-lg bg-white px-3 py-1.5 font-bold text-[#6D28D9] ring-1 ring-[#DDD6FE] disabled:opacity-50"
        >
          {ocupado ? "Activando…" : "Activar avisos"}
        </button>
        {error && <span className="text-red-700" role="alert">No se pudo activar.</span>}
      </div>
    );
  }

  if (estado === "activo") {
    return (
      <p className="flex items-center justify-between gap-2 rounded-2xl bg-white px-4 py-3 text-xs text-[#5A5A5A] shadow-sm">
        <span>🔔 Avisos activados en este dispositivo.</span>
        <button type="button" onClick={desactivar} disabled={ocupado} className="font-bold text-[#6B7280]">
          Desactivar
        </button>
      </p>
    );
  }

  return (
    <section className="flex flex-col gap-2 rounded-2xl border border-[#DDD6FE] bg-[#F5F3FF] p-4 text-sm">
      <p className="font-bold text-[#4C1D95]">{t.titulo}</p>
      {estado === "ios" ? (
        <p className="text-xs text-[#4C1D95]">
          En iPhone: toca <strong>Compartir</strong> → <strong>Agregar a inicio</strong>, abre EasyFut desde ese ícono y
          vuelve aquí para activar los avisos.
        </p>
      ) : estado === "denegado" ? (
        <p className="text-xs text-[#4C1D95]">
          Bloqueaste las notificaciones de EasyFut. Actívalas en los ajustes del navegador (el candado junto a la dirección) y
          recarga la página.
        </p>
      ) : (
        <>
          <p className="text-xs text-[#4C1D95]">{t.detalle}</p>
          <button
            type="button"
            onClick={activar}
            disabled={ocupado}
            className="boton-morado self-start rounded-xl px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
          >
            {ocupado ? "Activando…" : "Activar avisos"}
          </button>
          {error && (
            <p className="text-xs text-red-700" role="alert">
              No se pudo activar. Inténtalo de nuevo.
            </p>
          )}
        </>
      )}
    </section>
  );
}
