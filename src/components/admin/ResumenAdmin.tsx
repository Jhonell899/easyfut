"use client";

import { useEffect, useState } from "react";
import { supabaseNavegador } from "@/lib/sesionNavegador";
import type { Categoria } from "@/lib/actividad";

export type Resumen = {
  cuentas_hoy: number;
  cuentas_semana: number;
  reservas_hoy: number;
  reservas_semana: number;
  partidos_hoy: number;
  canceladas_semana: number;
  recargas_por_aprobar: number;
  recargado_semana: number;
  creditos_usados_semana: number;
  reportes_abiertos: number;
};

type Cuadro = {
  titulo: string;
  valor: (r: Resumen) => string;
  nota: (r: Resumen) => string;
  abrir: { seccion: "actividad"; categoria: Categoria } | { seccion: "cuentas" | "recargas" | "reportes" };
  alerta?: (r: Resumen) => boolean;
};

const CUADROS: Cuadro[] = [
  {
    titulo: "Cuentas nuevas",
    valor: (r) => String(r.cuentas_hoy),
    nota: (r) => `hoy · ${r.cuentas_semana} en 7 días`,
    abrir: { seccion: "actividad", categoria: "cuentas" },
  },
  {
    titulo: "Reservas hechas",
    valor: (r) => String(r.reservas_hoy),
    nota: (r) => `hoy · ${r.reservas_semana} en 7 días`,
    abrir: { seccion: "actividad", categoria: "reservas" },
  },
  {
    titulo: "Partidos hoy",
    valor: (r) => String(r.partidos_hoy),
    nota: (r) => `${r.canceladas_semana} cancelada${Number(r.canceladas_semana) === 1 ? "" : "s"} en 7 días`,
    abrir: { seccion: "actividad", categoria: "reservas" },
  },
  {
    titulo: "Recargado",
    valor: (r) => `S/ ${Number(r.recargado_semana).toFixed(0)}`,
    nota: (r) =>
      Number(r.recargas_por_aprobar) > 0
        ? `en 7 días · ${r.recargas_por_aprobar} por aprobar`
        : `en 7 días · ${Number(r.creditos_usados_semana)} créditos usados`,
    abrir: { seccion: "actividad", categoria: "recargas" },
    alerta: (r) => Number(r.recargas_por_aprobar) > 0,
  },
  {
    titulo: "Reportes abiertos",
    valor: (r) => String(r.reportes_abiertos),
    nota: () => "esperando respuesta o decisión",
    abrir: { seccion: "reportes" },
    alerta: (r) => Number(r.reportes_abiertos) > 0,
  },
];

/** Números del día arriba del inicio del admin; cada cuadro abre su detalle. */
export default function ResumenAdmin({ onAbrir }: { onAbrir: (seccion: string, categoria?: Categoria) => void }) {
  const [r, setR] = useState<Resumen | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    const supabase = supabaseNavegador();
    if (!supabase) return;
    supabase.rpc("admin_resumen_actividad").then(({ data, error }) => {
      const fila = (data as Resumen[] | null)?.[0];
      if (error || !fila) return setError(true);
      setR(fila);
    });
  }, []);

  // Sin la 042 (o sin permiso) no se muestra: el resto del admin sigue igual
  if (error) return null;
  return <CuadrosResumen r={r} onAbrir={onAbrir} />;
}

/** Los cuadros en sí (r = null mientras carga). */
export function CuadrosResumen({ r, onAbrir }: { r: Resumen | null; onAbrir: (seccion: string, categoria?: Categoria) => void }) {
  return (
    // En una tarjeta blanca: el título queda legible aunque suba sobre la cabecera verde
    <section className="flex flex-col gap-3 rounded-3xl bg-white p-4 shadow-sm">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="font-extrabold">Resumen</h2>
        <button type="button" onClick={() => onAbrir("actividad")} className="text-sm font-bold text-[#6D28D9]">
          Ver toda la actividad →
        </button>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {CUADROS.map((c) => {
          const alerta = r && c.alerta?.(r);
          return (
            <button
              key={c.titulo}
              type="button"
              onClick={() => onAbrir(c.abrir.seccion, "categoria" in c.abrir ? c.abrir.categoria : undefined)}
              className={`flex flex-col rounded-2xl border p-3 text-left transition hover:-translate-y-0.5 ${
                alerta ? "border-amber-200 bg-amber-50" : "border-[#EEEBF7] bg-[#F7F5FC]"
              }`}
            >
              <span className="text-xs font-bold text-[#5A5A5A]">{c.titulo}</span>
              {r ? (
                <span className={`text-2xl font-extrabold ${alerta ? "text-amber-700" : ""}`}>{c.valor(r)}</span>
              ) : (
                <span className="my-1 h-6 w-12 animate-pulse rounded bg-[#EEE]" />
              )}
              <span className="text-[11px] leading-tight text-[#6B7280]">{r ? c.nota(r) : " "}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
