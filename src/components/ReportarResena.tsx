"use client";

import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { useDialogo } from "@/components/ui/Dialogo";

/** Botón para avisar a EasyFut de una reseña ofensiva o falsa. */
export default function ReportarResena({ id }: { id: string }) {
  const [hecho, setHecho] = useState(false);
  const { pedirTexto } = useDialogo();

  async function reportar() {
    const cliente = supabase;
    if (!cliente) return;
    const motivo = await pedirTexto({
      titulo: "¿Por qué reportas esta reseña?",
      campo: {
        etiqueta: "Motivo",
        placeholder: "Ofensiva, falsa, datos personales…",
        multilinea: true,
        // La base guarda hasta 200 caracteres
        max: 200,
      },
      boton: "Enviar reporte",
      accion: async (texto) => {
        const { error } = await cliente.rpc("reportar_resena", { p_id: id, p_motivo: texto });
        return error ? "No pudimos enviar tu reporte. Inténtalo de nuevo." : null;
      },
    });
    if (motivo !== null) setHecho(true);
  }

  return hecho ? (
    <span className="text-[11px] text-[#6B7280]">Reportada. Gracias.</span>
  ) : (
    <button type="button" onClick={reportar} className="text-[11px] text-[#6B7280] hover:underline">
      Reportar
    </button>
  );
}
