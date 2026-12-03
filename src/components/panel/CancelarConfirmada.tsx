"use client";

import { useState } from "react";
import { supabaseNavegador } from "@/lib/sesionNavegador";
import { soles } from "@/lib/horario";
import { useDialogo } from "@/components/ui/Dialogo";

/**
 * Cancelar una reserva confirmada de un jugador (migración 030). El dueño dice quién
 * cancela: si es la cancha, devuelve todo; si lo pidió el jugador, según la política.
 * La comisión de S/ 1 no se devuelve. La devolución queda con plazo de 48 horas.
 */
export default function CancelarConfirmada({
  codigo,
  nombre,
  onHecho,
  grande,
}: {
  codigo: string;
  nombre: string | null;
  onHecho: () => void;
  /** Botón grande (hoja de detalle de la agenda) */
  grande?: boolean;
}) {
  const [abierto, setAbierto] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { avisar } = useDialogo();

  async function cancelar(quien: "cancha" | "jugador") {
    const supabase = supabaseNavegador();
    if (!supabase) return;
    setOcupado(true);
    setError(null);
    const { data, error } = await supabase.rpc("cancelar_reserva_dueno", { p_codigo: codigo, p_quien: quien, p_motivo: null });
    setOcupado(false);
    if (error) {
      return setError(
        /usar_no_me_llego/.test(error.message)
          ? "El jugador avisó un pago: usa \"No me llegó\" o confírmalo primero."
          : /no_aplica/.test(error.message)
            ? "Esta reserva ya no se puede cancelar."
            : /cancelar_reserva_dueno|does not exist|schema cache/i.test(error.message)
              ? "Esta opción todavía no está disponible. Inténtalo más tarde."
              : "No se pudo cancelar. Inténtalo de nuevo."
      );
    }
    const devolver = Number(data ?? 0);
    // Igual que antes: se cierra y se recarga recién cuando el dueño leyó el aviso
    await avisar({
      titulo: "Reserva cancelada",
      mensaje:
        devolver > 0
          ? `Devuelve ${soles(devolver)} a ${nombre ?? "el jugador"} en 48 horas y márcalo en "Devoluciones pendientes".`
          : "No hay nada que devolver.",
    });
    setAbierto(false);
    onHecho();
  }

  if (!abierto) {
    return (
      <button
        type="button"
        onClick={() => setAbierto(true)}
        className={
          grande
            ? "flex-1 rounded-xl border border-[#E3E3E3] py-3 font-bold"
            : "rounded-lg border border-[#E3E3E3] px-3 py-1.5 text-xs font-bold text-[#1B1B1B]"
        }
      >
        {grande ? "Cancelar reserva" : "Cancelar"}
      </button>
    );
  }

  return (
    <div className="flex w-full flex-col gap-2 rounded-xl border border-[#E3E3E3] bg-[#FAFAFA] p-3 text-sm">
      <p className="font-bold">¿Por qué se cancela la reserva de {nombre ?? "este jugador"}?</p>
      <button
        type="button"
        disabled={ocupado}
        onClick={() => cancelar("cancha")}
        className="rounded-lg border border-[#E3E3E3] bg-white px-3 py-2 text-left disabled:opacity-50"
      >
        <span className="block font-bold">La cancha no puede</span>
        <span className="text-xs text-[#5A5A5A]">Le devuelves todo lo que pagó.</span>
      </button>
      <button
        type="button"
        disabled={ocupado}
        onClick={() => cancelar("jugador")}
        className="rounded-lg border border-[#E3E3E3] bg-white px-3 py-2 text-left disabled:opacity-50"
      >
        <span className="block font-bold">El jugador pidió cancelar</span>
        <span className="text-xs text-[#5A5A5A]">Le devuelves según tu política de cancelación.</span>
      </button>
      <p className="text-xs text-[#5A5A5A]">La comisión de S/ 1 de esta reserva no se devuelve.</p>
      {error && <p className="text-xs text-red-700">{error}</p>}
      <button type="button" onClick={() => setAbierto(false)} className="self-end text-xs font-bold text-[#5A5A5A]">
        Volver
      </button>
    </div>
  );
}
