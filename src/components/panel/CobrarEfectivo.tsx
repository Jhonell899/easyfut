"use client";

import { useState } from "react";
import { supabaseNavegador } from "@/lib/sesionNavegador";

/**
 * Reserva confirmada en efectivo (migración 029): el dueño cobra en la cancha y escribe
 * el código de pago que le dicta el jugador. Solo así queda "pagada".
 */
export default function CobrarEfectivo({ codigo, onPagada }: { codigo: string; onPagada: () => void }) {
  const [abierto, setAbierto] = useState(false);
  const [clave, setClave] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirmar(e: React.FormEvent) {
    e.preventDefault();
    const supabase = supabaseNavegador();
    if (!supabase || clave.length !== 6) return;
    setOcupado(true);
    setError(null);
    const { data, error } = await supabase.rpc("marcar_pagada_efectivo", { p_codigo: codigo, p_clave: clave });
    setOcupado(false);
    if (error) {
      return setError(
        /no_aplica/.test(error.message)
          ? "Esta reserva ya no se puede marcar como pagada."
          : /marcar_pagada_efectivo|does not exist|schema cache/i.test(error.message)
            ? "Esta opción todavía no está disponible. Inténtalo más tarde."
            : "No se pudo marcar. Inténtalo de nuevo."
      );
    }
    if (data === "ok") return onPagada();
    setClave("");
    setError(
      data === "incorrecta"
        ? "Ese código no es. Pídele al jugador que lo revise en su reserva."
        : data === "bloqueada"
          ? "Se equivocaron 5 veces y el código se bloqueó. Escríbenos a easyfutinquiries@gmail.com."
          : data === "sin_clave"
            ? "El jugador todavía no abrió su reserva: pídele que la abra en EasyFut para ver su código."
            : "No se pudo revisar el código. Inténtalo de nuevo."
    );
  }

  if (!abierto) {
    return (
      <button
        type="button"
        onClick={() => setAbierto(true)}
        className="min-h-[36px] rounded-lg bg-[#0A3D2E] px-3 py-1.5 text-xs font-bold text-white"
      >
        💵 Cobrar con código
      </button>
    );
  }

  return (
    <form onSubmit={confirmar} className="flex w-full flex-col gap-1.5 rounded-xl bg-[#F7F8F7] p-2.5">
      <label className="text-xs text-[#4A4A4A]" htmlFor={`clave-${codigo}`}>
        Recibe el efectivo y escribe el <strong>código de pago</strong> que te dicta el jugador:
      </label>
      <div className="flex gap-2">
        <input
          id={`clave-${codigo}`}
          inputMode="numeric"
          autoComplete="off"
          placeholder="123456"
          value={clave}
          onChange={(e) => setClave(e.target.value.replace(/\D/g, "").slice(0, 6))}
          className="w-28 rounded-lg border border-[#C9C9C9] bg-white px-2 py-1.5 font-mono text-base tracking-widest"
          autoFocus
        />
        <button
          type="submit"
          disabled={clave.length !== 6 || ocupado}
          className="min-h-[40px] rounded-lg bg-[#6D28D9] px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50"
        >
          {ocupado ? "Revisando…" : "Marcar pagada"}
        </button>
        <button type="button" onClick={() => setAbierto(false)} className="min-h-[40px] px-2 text-xs text-[#5A5A5A]">
          Cerrar
        </button>
      </div>
      {error && (
        <p className="text-xs text-red-700" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
