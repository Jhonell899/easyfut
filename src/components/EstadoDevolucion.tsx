"use client";

import { useState } from "react";
import { supabaseNavegador } from "@/lib/sesionNavegador";
import { fmtFecha, soles } from "@/lib/horario";
import { EVENTO_CASO } from "@/components/CasoReporte";

const cuando = (iso: string) =>
  fmtFecha(iso, { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", hour12: false });

/**
 * Reserva cancelada por el dueño (migración 030): quién la canceló y cómo va la
 * devolución. El dueño tiene 48 horas; si no cumple, EasyFut recibe una alerta.
 */
export default function EstadoDevolucion({
  codigo,
  canceladaPor,
  motivo,
  monto,
  venceEn,
  devueltaEn,
  reclamadaEn,
  enEfectivo,
  titulo,
}: {
  codigo: string;
  canceladaPor: "cancha" | "jugador";
  /** Otro título (por ejemplo, un pago que llegó tarde: migración 038) */
  titulo?: string;
  motivo: string | null;
  monto: number | null;
  venceEn: string | null;
  devueltaEn: string | null;
  reclamadaEn: string | null;
  enEfectivo: boolean;
}) {
  const [reclamado, setReclamado] = useState(!!reclamadaEn);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const vencida = !!venceEn && new Date(venceEn).getTime() < Date.now();

  async function reclamar() {
    const supabase = supabaseNavegador();
    if (!supabase) return;
    setOcupado(true);
    setError(null);
    const { data, error } = await supabase.rpc("reclamar_devolucion", { p_codigo: codigo });
    setOcupado(false);
    if (error)
      return setError(
        /sin_permiso|sin_sesion|JWT/i.test(error.message)
          ? "Ingresa con la cuenta de esta reserva para avisar."
          : "No pudimos registrar tu aviso. Inténtalo de nuevo."
      );
    if (!data) return setError("No pudimos registrar tu aviso. Recarga la página e inténtalo de nuevo.");
    setReclamado(true);
    // Se abrió el caso: la sección de reporte lo muestra para seguir conversando
    window.dispatchEvent(new Event(EVENTO_CASO));
  }

  return (
    <section className="flex flex-col gap-2 rounded-2xl bg-red-50 p-4 text-sm text-red-900">
      <p className="font-bold">
        {titulo ?? (canceladaPor === "cancha" ? "La cancha canceló tu reserva." : "Tu reserva se canceló a tu pedido.")}
        {motivo && <span className="font-normal"> Motivo: {motivo}.</span>}
      </p>

      {!monto ? (
        <p>
          {enEfectivo
            ? "Ibas a pagar en efectivo, así que no hay nada que devolver. No cuenta como falta."
            : "Según la política de la cancha no corresponde devolución."}
        </p>
      ) : devueltaEn ? (
        <p>
          El dueño marcó que te devolvió <strong>{soles(monto)}</strong> el {cuando(devueltaEn)}.
        </p>
      ) : vencida ? (
        <p>
          Te corresponde <strong>{soles(monto)}</strong> y el dueño no marcó la devolución a tiempo.{" "}
          <strong>EasyFut ya fue avisado</strong> y lo revisará.
        </p>
      ) : (
        <p>
          Te corresponde una devolución de <strong>{soles(monto)}</strong>. El dueño tiene hasta el{" "}
          {venceEn ? cuando(venceEn) : "plazo de 48 horas"} para hacerla por el mismo medio con que pagaste.
        </p>
      )}

      {!!monto && (devueltaEn || vencida) && (
        reclamado ? (
          <p className="rounded-xl bg-white/70 p-2 text-xs">
            Avisaste a EasyFut que no te llegó. Lo revisaremos con el dueño; puedes contarnos más en{" "}
            <a href="#reporte" className="font-bold underline">tu reporte</a>.
          </p>
        ) : (
          <button
            type="button"
            onClick={reclamar}
            disabled={ocupado}
            className="self-start rounded-lg border border-red-700 px-3 py-1.5 text-xs font-bold text-red-700 disabled:opacity-50"
          >
            {ocupado ? "Avisando…" : "No me llegó · Avisar a EasyFut"}
          </button>
        )
      )}
      {error && (
        <p className="text-xs" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
