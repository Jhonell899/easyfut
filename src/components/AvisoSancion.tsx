"use client";

import { useEffect, useState } from "react";
import { supabaseNavegador } from "@/lib/sesionNavegador";
import { textoHasta, textoMotivo, type MiSancion } from "@/lib/sanciones";

/**
 * Si EasyFut suspendió esta cuenta (migración 044): por qué y hasta cuándo. Al abrirse,
 * la base levanta la suspensión si su plazo ya terminó. Sin sanción (o sin la 044) no muestra nada.
 */
export default function AvisoSancion({ dueno = false }: { dueno?: boolean }) {
  const [sancion, setSancion] = useState<MiSancion | null>(null);

  useEffect(() => {
    const supabase = supabaseNavegador();
    if (!supabase) return;
    supabase.rpc("mi_sancion").then(({ data, error }) => {
      if (!error) setSancion(((data ?? []) as MiSancion[])[0] ?? null);
    });
  }, []);

  if (!sancion) return null;
  return (
    <section role="alert" className="flex flex-col gap-1 rounded-2xl border-2 border-red-200 bg-red-50 p-4 text-sm text-red-900">
      <p className="font-extrabold">⛔ Tu cuenta está suspendida {textoHasta(sancion.hasta)}</p>
      <p>Motivo: {textoMotivo(sancion.motivo)}.</p>
      <p>
        Mientras dure no puedes reservar, apuntarte a partidos ni escribir en los chats
        {dueno ? ", y tus canchas están pausadas (vuelven solas al terminar)" : ""}.
      </p>
      <p>
        Si crees que es un error, escríbenos a{" "}
        <a href="mailto:easyfutinquiries@gmail.com" className="font-bold underline">
          easyfutinquiries@gmail.com
        </a>
        .
      </p>
    </section>
  );
}
