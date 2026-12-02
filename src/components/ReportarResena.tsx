"use client";

import { useState } from "react";
import { supabase } from "@/lib/supabase";

/** Botón para avisar a EasyFut de una reseña ofensiva o falsa. */
export default function ReportarResena({ id }: { id: string }) {
  const [hecho, setHecho] = useState(false);

  async function reportar() {
    const motivo = prompt("¿Por qué reportas esta reseña? (ofensiva, falsa, datos personales…)");
    if (motivo === null || !supabase) return;
    const { error } = await supabase.rpc("reportar_resena", { p_id: id, p_motivo: motivo });
    if (error) return alert("No pudimos enviar tu reporte. Inténtalo de nuevo.");
    setHecho(true);
  }

  return hecho ? (
    <span className="text-[11px] text-[#6B7280]">Reportada. Gracias.</span>
  ) : (
    <button type="button" onClick={reportar} className="text-[11px] text-[#6B7280] hover:underline">
      Reportar
    </button>
  );
}
