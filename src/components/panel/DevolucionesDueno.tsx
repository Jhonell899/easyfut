"use client";

import { useCallback, useEffect, useState } from "react";
import { supabaseNavegador } from "@/lib/sesionNavegador";
import { fmtFecha, soles } from "@/lib/horario";

type Devolucion = {
  id: string;
  monto: number;
  porcentaje: number;
  motivo: "cierre" | "cancha" | "jugador" | "pago";
  vence_en: string;
  reclamada_en: string | null;
  reservas: { id: string; codigo: string; nombre_cliente: string | null; medio_pago: string | null; inicio: string } | null;
  /** Celular del jugador (la base lo entrega porque hay devolución; migración 034) */
  celular?: string | null;
};

const MEDIO: Record<string, string> = { yape: "Yape", plin: "Plin", banco: "transferencia", efectivo: "efectivo" };

/**
 * Lo que el dueño debe devolver por reservas que canceló (migración 030) o por pagos que llegaron
 * tarde, incompletos o que EasyFut confirmó (motivo "pago", migración 038). Tiene 48 horas:
 * si no marca "Ya devolví" a tiempo, EasyFut recibe una alerta.
 */
export default function DevolucionesDueno({ duenoId }: { duenoId: string }) {
  const [lista, setLista] = useState<Devolucion[]>([]);
  const [abierta, setAbierta] = useState<string | null>(null);
  const [operacion, setOperacion] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ahora, setAhora] = useState(0);
  // La consulta falló: se avisa en vez de esconder la sección (podría haber una devolución pendiente)
  const [falloCarga, setFalloCarga] = useState(false);
  const [falloCelulares, setFalloCelulares] = useState(false);

  const cargar = useCallback(async () => {
    const supabase = supabaseNavegador();
    if (!supabase) return;
    const { data, error: errorCarga } = await supabase
      .from("devoluciones")
      .select("id, monto, porcentaje, motivo, vence_en, reclamada_en, reservas(id, codigo, nombre_cliente, medio_pago, inicio)")
      .eq("dueno_id", duenoId)
      .is("devuelta_en", null)
      .order("vence_en");
    if (errorCarga) return setFalloCarga(true);
    setFalloCarga(false);
    const lista = (data ?? []) as unknown as Devolucion[];
    const ids = lista.map((d) => d.reservas?.id).filter((x): x is string => !!x);
    if (ids.length) {
      const { data: contactos, error: errorContactos } = await supabase.rpc("contactos_de_reservas", { p_ids: ids });
      setFalloCelulares(!!errorContactos);
      const cel = new Map(((contactos ?? []) as { reserva_id: string; celular: string | null }[]).map((c) => [c.reserva_id, c.celular]));
      for (const d of lista) d.celular = d.reservas ? (cel.get(d.reservas.id) ?? null) : null;
    }
    setLista(lista);
    setAhora(Date.now());
  }, [duenoId]);

  useEffect(() => {
    cargar();
  }, [cargar]);

  async function marcar(d: Devolucion) {
    const supabase = supabaseNavegador();
    if (!supabase) return;
    setOcupado(true);
    setError(null);
    const { error } = await supabase.rpc("marcar_devuelta", { p_devolucion: d.id, p_operacion: operacion });
    setOcupado(false);
    if (error) return setError("No se pudo guardar. Inténtalo de nuevo.");
    setAbierta(null);
    setOperacion("");
    cargar();
  }

  if (falloCarga && lista.length === 0) {
    return (
      <p className="rounded-2xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900" role="alert">
        No pudimos revisar si tienes devoluciones pendientes.{" "}
        <button type="button" onClick={cargar} className="font-bold underline">
          Reintentar
        </button>
      </p>
    );
  }
  if (lista.length === 0) return null;

  return (
    <section className="flex flex-col gap-2 rounded-2xl border-2 border-amber-300 bg-amber-50 p-4">
      <h2 className="font-bold text-amber-950">Devoluciones pendientes</h2>
      {falloCarga && (
        <p className="text-xs font-bold text-red-700" role="alert">
          No pudimos actualizar esta lista; puede estar desactualizada.{" "}
          <button type="button" onClick={cargar} className="underline">
            Reintentar
          </button>
        </p>
      )}
      {falloCelulares && (
        <p className="text-xs text-red-700">No pudimos cargar los celulares de los jugadores. Recarga la página.</p>
      )}
      <p className="text-xs text-amber-900">
        Devuelve este dinero por el mismo medio con que te pagaron y márcalo aquí (reservas que cancelaste o pagos que
        llegaron tarde o incompletos). Si pasan 48 horas sin marcarlo, EasyFut recibe una alerta.
      </p>
      <ul className="flex flex-col gap-2">
        {lista.map((d) => {
          const vencida = new Date(d.vence_en).getTime() < ahora;
          const r = d.reservas;
          return (
            <li key={d.id} className="flex flex-col gap-2 rounded-xl bg-white p-3 text-sm">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-bold">
                    {soles(d.monto)} a {r?.nombre_cliente ?? "el jugador"}
                    {d.porcentaje < 100 && <span className="font-normal text-[#5A5A5A]"> ({d.porcentaje} %)</span>}
                  </p>
                  <p className="text-xs text-[#5A5A5A]">
                    {d.celular && <>Cel. {d.celular} · </>}
                    {r?.medio_pago && MEDIO[r.medio_pago] ? `Pagó por ${MEDIO[r.medio_pago]} · ` : ""}
                    {d.motivo === "pago" ? "Pago tardío o incompleto · " : ""}#{r?.codigo}
                  </p>
                </div>
                <span
                  className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold ${
                    vencida ? "bg-red-50 text-red-700" : "bg-amber-100 text-amber-900"
                  }`}
                >
                  {vencida
                    ? "Plazo vencido"
                    : `Hasta ${fmtFecha(d.vence_en, { weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false })}`}
                </span>
              </div>
              {d.reclamada_en && (
                <p className="text-xs font-bold text-red-700">
                  El jugador avisó a EasyFut que no le llegó.{" "}
                  <a href={`/r/${r?.codigo}#reporte`} className="underline">
                    Responder a EasyFut
                  </a>
                </p>
              )}
              {abierta === d.id ? (
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    placeholder="N.° de operación (opcional)"
                    value={operacion}
                    onChange={(e) => setOperacion(e.target.value.slice(0, 40))}
                    className="min-w-0 flex-1 rounded-lg border border-[#C9C9C9] px-2 py-1.5 text-sm"
                  />
                  <button
                    type="button"
                    onClick={() => marcar(d)}
                    disabled={ocupado}
                    className="rounded-lg bg-[#6D28D9] px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50"
                  >
                    {ocupado ? "Guardando…" : "Confirmar"}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setAbierta(d.id);
                    setOperacion("");
                  }}
                  className="self-start rounded-lg bg-[#0A3D2E] px-3 py-1.5 text-xs font-bold text-white"
                >
                  Ya devolví
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {error && <p className="text-sm text-red-700">{error}</p>}
    </section>
  );
}
