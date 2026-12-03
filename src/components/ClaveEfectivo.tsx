"use client";

import { useEffect, useState } from "react";
import { supabaseNavegador } from "@/lib/sesionNavegador";
import { soles } from "@/lib/horario";

/**
 * Código de pago de una reserva en efectivo (migración 029). Solo lo ve el jugador de la
 * reserva: en la cancha paga y se lo dicta al dueño, que con él la marca como pagada.
 */
export default function ClaveEfectivo({ codigo, monto }: { codigo: string; monto: number }) {
  const [clave, setClave] = useState<string | null>(null);
  const [falla, setFalla] = useState<string | null>(null);

  useEffect(() => {
    const supabase = supabaseNavegador();
    if (!supabase) return;
    supabase.rpc("clave_efectivo", { p_codigo: codigo }).then(({ data, error }) => {
      if (error) {
        // Otra cuenta (o sin sesión): el código es solo del jugador de la reserva
        if (/sin_permiso|sin_sesion|no_aplica|JWT/i.test(error.message)) return;
        setFalla(
          /clave_efectivo|does not exist|schema cache/i.test(error.message)
            ? "Esta opción todavía no está disponible. Inténtalo más tarde."
            : "No pudimos cargar tu código de pago. Recarga la página."
        );
        return;
      }
      if (typeof data === "string") setClave(data);
    });
  }, [codigo]);

  if (falla) return <p className="rounded-2xl bg-red-50 p-4 text-sm text-red-700">{falla}</p>;
  if (!clave) return null;

  return (
    <section className="flex flex-col gap-2 rounded-2xl border-2 border-[#0A3D2E] bg-white p-4 text-sm">
      <p className="text-xs font-bold uppercase tracking-wide text-[#0A3D2E]">Tu código de pago</p>
      <p className="font-mono text-4xl font-extrabold tracking-[0.2em] text-[#14231D]">
        {clave.slice(0, 3)} {clave.slice(3)}
      </p>
      <p className="text-[#4A4A4A]">
        Al llegar, paga <strong>{soles(monto)}</strong> en efectivo y <strong>díctale este código al dueño</strong>: con él
        marca tu reserva como pagada. No se lo des antes de pagar.
      </p>
    </section>
  );
}
