"use client";

import { useCallback, useEffect, useState } from "react";
import { supabaseNavegador } from "@/lib/sesionNavegador";
import { fmtFecha } from "@/lib/horario";

type Lado = "cliente" | "dueno";
type Mensaje = { de_admin: boolean; texto: string; fecha: string };
type Datos = {
  lado: Lado;
  caso: { id: string; estado: "abierto" | "cerrado"; motivo: string; abierto_por: Lado } | null;
  mensajes: Mensaje[];
};

/** Avisa a esta sección que el caso cambió (por ejemplo, tras "No me llegó"). */
export const EVENTO_CASO = "easyfut-caso-actualizado";

const MOTIVOS: Record<Lado, [string, string][]> = {
  cliente: [
    ["devolucion", "No me llegó una devolución"],
    ["cancha", "Problema con la cancha o el dueño"],
    ["pago", "Problema con el pago"],
    ["otro", "Otro"],
  ],
  dueno: [
    ["no_se_presento", "El jugador no se presentó"],
    ["devolucion", "Problema con una devolución"],
    ["pago", "Problema con el pago"],
    ["comportamiento", "Mal comportamiento del jugador"],
    ["otro", "Otro"],
  ],
};

function traducir(msg: string) {
  if (/demasiados_mensajes/.test(msg)) return "Enviaste muchos mensajes hoy. Espera la respuesta de EasyFut.";
  if (/texto_invalido/.test(msg)) return "Escribe un mensaje (máximo 1000 caracteres).";
  if (/enviar_reporte|does not exist|schema cache/i.test(msg)) return "Esta opción todavía no está disponible. Inténtalo más tarde.";
  return "No se pudo enviar. Inténtalo de nuevo.";
}

/**
 * Reportar un problema de esta reserva y conversar con EasyFut (migración 031).
 * La usan el jugador y el dueño: cada uno ve SOLO su conversación con EasyFut.
 * Solo se pueden enviar mensajes de texto.
 */
export default function CasoReporte({ codigo }: { codigo: string }) {
  const [datos, setDatos] = useState<Datos | null>(null);
  const [abierto, setAbierto] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [texto, setTexto] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [falla, setFalla] = useState(false);

  const cargar = useCallback(async () => {
    const supabase = supabaseNavegador();
    if (!supabase) return;
    const { data, error } = await supabase.rpc("mi_caso", { p_codigo: codigo });
    if (error) {
      // Sin sesión o sin ser parte de la reserva: no se muestra nada (es lo esperado)
      if (!/sin_permiso|sin_sesion|reserva_no_existe|JWT|permission denied/i.test(error.message)) setFalla(true);
      return;
    }
    setFalla(false);
    if (data) setDatos(data as Datos);
  }, [codigo]);

  useEffect(() => {
    cargar();
    const alCambiar = () => cargar();
    window.addEventListener(EVENTO_CASO, alCambiar);
    // Revisa respuestas de EasyFut cada 30 segundos mientras la página está abierta
    const t = setInterval(() => {
      if (document.visibilityState === "visible") cargar();
    }, 30000);
    return () => {
      window.removeEventListener(EVENTO_CASO, alCambiar);
      clearInterval(t);
    };
  }, [cargar]);

  // Abre la sección si se llegó con #reporte (enlace "Reportar" del panel)
  useEffect(() => {
    if (window.location.hash === "#reporte") setAbierto(true);
  }, []);

  if (!datos) {
    return falla ? (
      <p className="rounded-2xl bg-[#F4F4F4] p-3 text-xs text-[#5A5A5A]">
        No pudimos cargar tu reporte a EasyFut. Recarga la página.
      </p>
    ) : null;
  }
  const { lado, caso, mensajes } = datos;

  async function enviar(e: React.FormEvent) {
    e.preventDefault();
    const supabase = supabaseNavegador();
    if (!supabase || !texto.trim()) return;
    if (!caso && !motivo) return setError("Elige el motivo.");
    setEnviando(true);
    setError(null);
    const { error } = await supabase.rpc("enviar_reporte", {
      p_codigo: codigo,
      p_texto: texto.trim(),
      p_motivo: caso ? null : motivo,
    });
    setEnviando(false);
    if (error) return setError(traducir(error.message));
    setTexto("");
    cargar();
  }

  const conversacion = caso !== null;
  const esperando = conversacion && mensajes.length > 0 && !mensajes[mensajes.length - 1].de_admin;

  return (
    <section id="reporte" className="flex scroll-mt-20 flex-col gap-3 rounded-2xl border border-[#E3E3E3] bg-white p-4 text-sm">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-bold">{conversacion ? "Tu reporte a EasyFut" : "¿Algún problema con esta reserva?"}</h2>
        {conversacion && (
          <span
            className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
              caso.estado === "abierto" ? "bg-amber-50 text-amber-800" : "bg-[#F4F4F4] text-[#5A5A5A]"
            }`}
          >
            {caso.estado === "abierto" ? "Abierto" : "Cerrado"}
          </span>
        )}
      </div>

      {!conversacion && !abierto && (
        <button
          type="button"
          onClick={() => setAbierto(true)}
          className="self-start rounded-lg border border-[#E3E3E3] px-3 py-1.5 text-xs font-bold text-[#1B1B1B]"
        >
          Reportar a EasyFut
        </button>
      )}

      {conversacion && (
        <ul className="flex max-h-80 flex-col gap-2 overflow-y-auto">
          {mensajes.map((m, i) => (
            <li
              key={i}
              className={`max-w-[85%] rounded-xl px-3 py-2 ${
                m.de_admin ? "self-start bg-[#F5F3FF] text-[#2E1065]" : "self-end bg-[#0A3D2E] text-white"
              }`}
            >
              {m.de_admin && <p className="text-[11px] font-bold text-[#6D28D9]">EasyFut</p>}
              <p className="whitespace-pre-wrap break-words">{m.texto}</p>
              <p className={`mt-0.5 text-[11px] ${m.de_admin ? "text-[#5A5A5A]" : "text-white/90"}`}>
                {fmtFecha(m.fecha, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false })}
              </p>
            </li>
          ))}
        </ul>
      )}
      {esperando && <p className="text-xs text-[#5A5A5A]">EasyFut revisará tu caso y te responderá aquí.</p>}

      {(conversacion || abierto) && (
        <form onSubmit={enviar} className="flex flex-col gap-2">
          {!conversacion && (
            <select
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
              className="rounded-lg border border-[#C9C9C9] px-2 py-2"
              aria-label="Motivo"
            >
              <option value="">Elige el motivo…</option>
              {MOTIVOS[lado].map(([v, t]) => (
                <option key={v} value={v}>
                  {t}
                </option>
              ))}
            </select>
          )}
          <textarea
            value={texto}
            onChange={(e) => setTexto(e.target.value.slice(0, 1000))}
            rows={3}
            placeholder={conversacion ? "Escribe un mensaje a EasyFut…" : "Cuéntanos qué pasó…"}
            aria-label={conversacion ? "Mensaje a EasyFut" : "Cuéntanos qué pasó"}
            className="rounded-lg border border-[#C9C9C9] px-2 py-2"
          />
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-[#6B7280]">
              Solo tú y EasyFut ven estos mensajes{lado === "cliente" ? "; el dueño no." : "; el jugador no."}
            </span>
            <button
              type="submit"
              disabled={enviando || !texto.trim() || (!conversacion && !motivo)}
              className="shrink-0 rounded-lg bg-[#6D28D9] px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
            >
              {enviando ? "Enviando…" : conversacion ? "Enviar" : "Enviar reporte"}
            </button>
          </div>
          {error && (
            <p className="text-xs text-red-700" role="alert">
              {error}
            </p>
          )}
        </form>
      )}
    </section>
  );
}
