"use client";

import { useState } from "react";
import { supabaseNavegador } from "@/lib/sesionNavegador";

/**
 * El dueño confirma si el celular del jugador tiene WhatsApp (migración 028). Se muestra
 * en reservas confirmadas hechas por un jugador en la app: recién ahí el dueño ve el número.
 */
export default function WhatsappCliente({
  reservaId,
  valor,
  onCambio,
}: {
  reservaId: string;
  /** "si", "no" o vacío (todavía no lo dijo) */
  valor: string | null | undefined;
  onCambio?: (valor: "si" | "no") => void;
}) {
  const [actual, setActual] = useState(valor ?? null);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState(false);

  async function guardar(v: "si" | "no") {
    const supabase = supabaseNavegador();
    if (!supabase) return;
    setOcupado(true);
    setError(false);
    const { data, error } = await supabase.from("reservas").update({ whatsapp_cliente: v }).eq("id", reservaId).select("id");
    setOcupado(false);
    if (error || !data?.length) return setError(true);
    setActual(v);
    onCambio?.(v);
  }

  if (actual === "si" || actual === "no") {
    return (
      <span className="inline-flex items-center gap-2 text-xs">
        <span
          className={`rounded-full px-2 py-0.5 font-bold ${
            actual === "si" ? "bg-[#DCF5EA] text-[#0F7A55]" : "bg-amber-50 text-amber-800"
          }`}
        >
          {actual === "si" ? "✓ Tiene WhatsApp" : "✗ Sin WhatsApp"}
        </span>
        <button type="button" onClick={() => setActual(null)} className="text-[#6B7280] underline-offset-2 hover:underline">
          Cambiar
        </button>
      </span>
    );
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-2 text-xs">
      <span className="text-[#5A5A5A]">¿Este número tiene WhatsApp?</span>
      <button
        type="button"
        onClick={() => guardar("si")}
        disabled={ocupado}
        className="rounded-lg bg-[#DCF5EA] px-2.5 py-1 font-bold text-[#0F7A55] disabled:opacity-50"
      >
        Sí
      </button>
      <button
        type="button"
        onClick={() => guardar("no")}
        disabled={ocupado}
        className="rounded-lg bg-[#F4F4F4] px-2.5 py-1 font-bold text-[#5A5A5A] disabled:opacity-50"
      >
        No
      </button>
      {error && <span className="text-red-700">No se pudo guardar.</span>}
    </span>
  );
}
