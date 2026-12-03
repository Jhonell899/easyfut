"use client";

import { useCallback, useEffect, useState } from "react";
import { supabaseNavegador } from "@/lib/sesionNavegador";
import { fmtFecha } from "@/lib/horario";
import { useDialogo } from "@/components/ui/Dialogo";

// El número se ve oculto (solo los 3 últimos): la base ya no entrega celulares completos (034)
type Bloqueo = { id: string; celular_oculto: string; nombre: string | null; motivo: string | null; created_at: string };

/** Clientes que el dueño bloqueó en sus canchas. */
export default function BloqueadosDueno({ duenoId }: { duenoId: string }) {
  const [lista, setLista] = useState<Bloqueo[] | null>(null);
  const { confirmar } = useDialogo();

  const cargar = useCallback(async () => {
    const supabase = supabaseNavegador();
    if (!supabase) return;
    const { data } = await supabase.rpc("mis_bloqueados");
    setLista((data ?? []) as Bloqueo[]);
  }, []);

  useEffect(() => {
    cargar();
  }, [cargar, duenoId]);

  async function desbloquear(b: Bloqueo) {
    const ok = await confirmar({
      titulo: `¿Desbloquear a ${b.nombre ?? "este cliente"}?`,
      mensaje: "Podrá volver a reservar en tus canchas.",
      boton: "Desbloquear",
      accion: async () => {
        const res = await supabaseNavegador()?.from("clientes_bloqueados").delete().eq("id", b.id).select("id");
        if (!res || res.error || !res.data?.length) return "No se pudo desbloquear. Recarga la página e inténtalo de nuevo.";
        return null;
      },
    });
    if (ok) cargar();
  }

  if (!lista || lista.length === 0) return null;

  return (
    <details className="rounded-2xl bg-white p-4 text-sm shadow-sm">
      <summary className="cursor-pointer font-bold">Clientes bloqueados ({lista.length})</summary>
      <ul className="mt-2 divide-y divide-[#EFEFEF]">
        {lista.map((b) => (
          <li key={b.id} className="flex items-center justify-between gap-3 py-2">
            <span className="min-w-0">
              <span className="font-bold">{b.nombre ?? "Cliente"}</span>{" "}
              <span className="font-mono text-xs text-[#5A5A5A]">{b.celular_oculto}</span>
              <span className="block truncate text-xs text-[#5A5A5A]">
                {b.motivo ?? "Sin motivo"} · {fmtFecha(b.created_at, { day: "numeric", month: "short" })}
              </span>
            </span>
            <button
              type="button"
              onClick={() => desbloquear(b)}
              className="shrink-0 rounded-lg border border-[#E3E3E3] px-3 py-1.5 text-xs font-bold"
            >
              Desbloquear
            </button>
          </li>
        ))}
      </ul>
    </details>
  );
}
