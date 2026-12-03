"use client";

import Link from "next/link";
import { useConsulta } from "@/hooks/useConsulta";
import { fmtFecha, soles } from "@/lib/horario";
import { COLUMNAS_RESERVA } from "@/lib/columnasReserva";

type Pendiente = {
  id: string;
  codigo: string;
  inicio: string;
  monto: number;
  nombre_cliente: string | null;
  pago_avisado_en: string;
  medio_pago?: string | null;
  canchas: { id: string; nombre: string } | null;
};

const DOS_HORAS = 2 * 3600 * 1000;
const MEDIOS: Record<string, string> = { efectivo: "Efectivo", yape: "Yape", plin: "Plin", banco: "Banco" };

function haceCuanto(iso: string): string {
  const h = Math.floor((Date.now() - new Date(iso).getTime()) / 3600000);
  return h < 24 ? `hace ${h} h` : `hace ${Math.floor(h / 24)} d`;
}

/**
 * Reservas en efectivo que el jugador avisó hace más de 2 horas y el dueño todavía no confirma.
 * Los pagos por Yape, Plin o banco sin respuesta están en «Pagos en disputa» (migración 038).
 */
export default function AdminPagosSinConfirmar() {
  const { datos, cargando } = useConsulta<Pendiente[]>(
    (sb) =>
      sb
        .from("reservas")
        .select(`${COLUMNAS_RESERVA}, canchas(id, nombre)`)
        .eq("estado", "pendiente")
        .eq("medio_pago", "efectivo")
        .not("pago_avisado_en", "is", null)
        .lt("pago_avisado_en", new Date(Date.now() - DOS_HORAS).toISOString())
        .gte("fin", new Date().toISOString())
        .order("pago_avisado_en")
        .limit(30) as unknown as PromiseLike<{ data: Pendiente[] | null; error: { message: string } | null }>,
    []
  );

  if (cargando || !datos?.length) return null;

  return (
    <section className="flex flex-col gap-2">
      <h2 className="font-bold">Efectivo sin confirmar (más de 2 horas)</h2>
      <p className="text-xs text-[#5A5A5A]">
        El jugador avisó que pagará en efectivo y el dueño no confirma. Si no lo hace a tiempo, el horario se libera.
      </p>
      <ul className="flex flex-col gap-2">
        {datos.map((r) => (
          <li key={r.id} className="flex items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-3 text-sm">
            <div className="min-w-0">
              <p className="truncate font-bold text-amber-900">
                {r.canchas?.nombre ?? "Cancha"} · {soles(r.monto)}
                {r.medio_pago && MEDIOS[r.medio_pago] ? ` · ${MEDIOS[r.medio_pago]}` : ""}
              </p>
              <p className="truncate text-xs text-amber-800 first-letter:uppercase">
                {r.nombre_cliente} · partido {fmtFecha(r.inicio, { weekday: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false })} · avisó {haceCuanto(r.pago_avisado_en)} · #{r.codigo}
              </p>
            </div>
            {r.canchas?.id && (
              <Link href={`/panel/c/${r.canchas.id}`} className="shrink-0 text-xs font-bold text-amber-900 underline-offset-2 hover:underline">
                Ver →
              </Link>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
