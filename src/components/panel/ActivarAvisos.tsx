"use client";

import { useEffect, useState } from "react";
import { supabaseNavegador } from "@/lib/sesionNavegador";
import { activarAvisos, asegurarAvisos, desactivarAvisos, iosSinInstalar, pushDisponible } from "@/lib/avisosPush";

/**
 * El dueño activa los avisos en su celular (migración 033): le llega una notificación
 * cuando un jugador avisa un pago o reserva en efectivo, aunque tenga EasyFut cerrado.
 */
export default function ActivarAvisos() {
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
      <p className="font-bold text-[#4C1D95]">🔔 Recibe un aviso en tu celular con cada reserva</p>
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
          <p className="text-xs text-[#4C1D95]">
            Te avisamos cuando un jugador pague o reserve en efectivo, aunque tengas EasyFut cerrado. Actívalo en cada
            celular o computadora donde quieras recibirlos.
          </p>
          <button
            type="button"
            onClick={activar}
            disabled={ocupado}
            className="boton-morado self-start rounded-xl px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
          >
            {ocupado ? "Activando…" : "Activar avisos"}
          </button>
          {error && <p className="text-xs text-red-700">No se pudo activar. Inténtalo de nuevo.</p>}
        </>
      )}
    </section>
  );
}
