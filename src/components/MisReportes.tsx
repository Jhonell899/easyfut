"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { supabaseNavegador } from "@/lib/sesionNavegador";

type Caso = {
  codigo: string;
  cancha: string;
  otra_parte: string | null;
  motivo: string;
  estado: "abierto" | "cerrado";
  ultimo: string | null;
  respuesta_nueva: boolean;
};

const MOTIVOS: Record<string, string> = {
  devolucion: "Devolución",
  no_se_presento: "No se presentó",
  pago: "Pago",
  cancha: "Cancha o dueño",
  comportamiento: "Comportamiento",
  otro: "Otro",
};

/** Reportes del dueño o del jugador (migración 031), con aviso cuando EasyFut respondió. */
export default function MisReportes() {
  const [lista, setLista] = useState<Caso[]>([]);
  const [falla, setFalla] = useState(false);

  useEffect(() => {
    const supabase = supabaseNavegador();
    if (!supabase) return;
    (async () => {
      // Sin sesión no hay reportes que mostrar (y no se consulta)
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session) return;
      const { data, error } = await supabase.rpc("mis_casos");
      if (error) return setFalla(!/permission denied|JWT|does not exist|schema cache/i.test(error.message));
      setLista(((data ?? []) as Caso[]).filter((c) => c.estado === "abierto" || c.respuesta_nueva));
    })();
  }, []);

  if (lista.length === 0) {
    return falla ? <p className="text-xs text-[#6B7280]">No pudimos cargar tus reportes. Recarga la página.</p> : null;
  }

  return (
    <section className="flex flex-col gap-2">
      <h2 className="font-bold">Mis reportes</h2>
      <ul className="divide-y divide-[#E3E3E3] overflow-hidden rounded-2xl bg-white text-sm">
        {lista.map((c) => (
          <li key={c.codigo}>
            <Link href={`/r/${c.codigo}#reporte`} className="flex items-center justify-between gap-3 p-3 hover:bg-[#FAFAFA]">
              <span className="min-w-0">
                <span className="block truncate font-bold">
                  {MOTIVOS[c.motivo] ?? c.motivo} · {c.cancha}
                </span>
                <span className="text-xs text-[#5A5A5A]">
                  #{c.codigo}
                  {c.otra_parte ? ` · ${c.otra_parte}` : ""}
                </span>
              </span>
              {c.respuesta_nueva ? (
                <span className="shrink-0 rounded-full bg-[#6D28D9] px-2 py-0.5 text-[11px] font-bold text-white">
                  EasyFut respondió
                </span>
              ) : (
                <span className="shrink-0 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-800">
                  En revisión
                </span>
              )}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
