"use client";

import { useCallback, useEffect, useState } from "react";
import { supabaseNavegador } from "@/lib/sesionNavegador";
import { fmtFecha, soles } from "@/lib/horario";
import { avisarPaso } from "@/lib/avisosPush";
import { mensajeErrorPago } from "@/lib/erroresPago";
import { useDialogo, type DatoDialogo, type OpcionesConfirmar } from "@/components/ui/Dialogo";

type Situacion = "disputa" | "reclamo" | "sin_respuesta" | "tardio" | "tardio_reclamo" | "marca";

type Pago = {
  codigo: string;
  cancha: string;
  inicio: string;
  monto: number;
  monto_recibido: number | null;
  medio_pago: string | null;
  operacion_pago: string | null;
  situacion: Situacion;
  dueno_id: string;
  dueno_nombre: string | null;
  dueno_celular: string | null;
  jugador_nombre: string | null;
  jugador_celular: string | null;
  pago_avisado_en: string | null;
  responder_antes: string | null;
  rechazo_en: string | null;
  reclamo_en: string | null;
  reclamo_nota: string | null;
  estado: string;
  caso_id: string | null;
};

type Metrica = {
  dueno_id: string;
  dueno_nombre: string | null;
  avisos: number;
  confirmadas: number;
  minutos_respuesta: number | null;
  sin_responder_ahora: number;
  rechazos: number;
  rechazos_revertidos: number;
  pagos_falsos: number;
};

const SITUACION: Record<Situacion, { texto: string; ayuda: string; clase: string }> = {
  disputa: {
    texto: "En disputa",
    ayuda: "El jugador dice que pagó y el dueño mantiene que no le llegó (o que le llegó menos). Pide la captura a los dos.",
    clase: "bg-red-50 text-red-700",
  },
  reclamo: {
    texto: "Reclamo sin respuesta",
    ayuda: "El jugador respondió «Sí pagué» y el dueño no revisó a tiempo.",
    clase: "bg-red-50 text-red-700",
  },
  sin_respuesta: {
    texto: "El dueño no responde",
    ayuda: "El jugador avisó que pagó y pasó el plazo del dueño. Escríbele al dueño.",
    clase: "bg-amber-50 text-amber-800",
  },
  tardio: {
    texto: "Pago tardío sin respuesta",
    ayuda: "El jugador pagó cuando el horario ya no estaba y el dueño no dice si le llegó.",
    clase: "bg-amber-50 text-amber-800",
  },
  tardio_reclamo: {
    texto: "Pago tardío reclamado",
    ayuda: "El dueño dijo que no le llegó y el jugador lo reportó.",
    clase: "bg-amber-50 text-amber-800",
  },
  marca: {
    texto: "Pago falso reclamado",
    ayuda: "La reserva se canceló como pago falso y el jugador abrió un reporte.",
    clase: "bg-[#EDE9FE] text-[#6D28D9]",
  },
};

const MEDIO: Record<string, string> = { efectivo: "Efectivo", yape: "Yape", plin: "Plin", banco: "Banco" };
const fecha = (iso: string) =>
  fmtFecha(iso, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });
const wa = (cel: string | null) => (cel && /^9\d{8}$/.test(cel) ? `https://wa.me/51${cel}` : null);

/**
 * Pagos que necesitan a EasyFut (migración 038): un "No me llegó" que el jugador discute, un
 * dueño que no responde, pagos tardíos y marcas de pago falso reclamadas. Abajo, cómo responde
 * cada dueño (últimos 30 días).
 */
export default function AdminPagosDisputa() {
  const { confirmar } = useDialogo();
  const [lista, setLista] = useState<Pago[] | null>(null);
  const [metricas, setMetricas] = useState<Metrica[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [errorMetricas, setErrorMetricas] = useState<string | null>(null);

  const cargar = useCallback(async () => {
    const supabase = supabaseNavegador();
    if (!supabase) return setError("Falta configurar la conexión con la base.");
    const [pagos, met] = await Promise.all([supabase.rpc("admin_pagos_en_disputa"), supabase.rpc("admin_metricas_pago")]);
    if (pagos.error) setError(mensajeErrorPago(pagos.error.message, "admin", "No pudimos cargar los pagos."));
    else {
      setError(null);
      setLista((pagos.data ?? []) as Pago[]);
    }
    if (met.error) setErrorMetricas(mensajeErrorPago(met.error.message, "admin", "No pudimos cargar las métricas."));
    else {
      setErrorMetricas(null);
      setMetricas((met.data ?? []) as Metrica[]);
    }
  }, []);

  useEffect(() => {
    cargar();
  }, [cargar]);

  const datosDe = (p: Pago): DatoDialogo[] => [
    { etiqueta: "Reserva", valor: p.codigo, mono: true },
    { etiqueta: "Cancha", valor: p.cancha },
    { etiqueta: "Partido", valor: fecha(p.inicio) },
    { etiqueta: "Monto", valor: soles(Number(p.monto)) },
    ...(p.monto_recibido != null ? [{ etiqueta: "Le llegó al dueño", valor: soles(Number(p.monto_recibido)) }] : []),
    ...(p.operacion_pago ? [{ etiqueta: "N° de operación", valor: p.operacion_pago, mono: true }] : []),
    { etiqueta: "Dueño", valor: p.dueno_nombre ?? "—" },
    { etiqueta: "Jugador", valor: p.jugador_nombre ?? "—" },
  ];

  async function decidir(p: Pago, opciones: Omit<OpcionesConfirmar, "accion">, rpc: string, args: Record<string, unknown>) {
    let resultado: unknown = null;
    const ok = await confirmar({
      ...opciones,
      datos: datosDe(p),
      accion: async () => {
        const supabase = supabaseNavegador();
        if (!supabase) return "Falta configurar la conexión con la base.";
        const { data, error } = await supabase.rpc(rpc, args);
        if (error) return mensajeErrorPago(error.message, "admin");
        resultado = data;
        return null;
      },
    });
    if (!ok) return;
    // Si quedó confirmada, el jugador recibe el aviso
    if (resultado === "confirmada") avisarPaso(p.codigo, "confirmada");
    cargar();
  }

  const pagado = (p: Pago) => {
    const empezo = new Date(p.inicio).getTime() <= Date.now();
    return decidir(
      p,
      {
        titulo: "¿El jugador sí pagó?",
        mensaje:
          p.situacion === "marca"
            ? "Se quita la marca de pago falso y el dueño le devuelve el 100 % en 48 horas."
            : empezo
              ? "El partido ya empezó: la reserva se cancela sin marca y el dueño le devuelve el 100 % en 48 horas."
              : "La reserva se confirma (se descuenta 1 crédito al dueño) y el jugador recibe el aviso.",
        boton: p.situacion === "marca" || empezo ? "Sí pagó · Que le devuelvan" : "Sí pagó · Confirmar",
      },
      "admin_resolver_pago",
      { p_codigo: p.codigo, p_pagado: true }
    );
  };

  const noPagado = (p: Pago) =>
    decidir(
      p,
      {
        titulo: "¿El pago no llegó?",
        mensaje:
          p.situacion === "marca"
            ? "La marca de pago falso se mantiene y el reporte se cierra."
            : p.monto_recibido != null
              ? `No llegó el pago completo: la reserva se cancela sin marca y el dueño devuelve ${soles(Number(p.monto_recibido))} en 48 horas.`
              : "La reserva se cancela con la marca de pago falso y el horario queda libre.",
        peligro: true,
        boton: p.situacion === "marca" ? "No pagó · Mantener" : "No pagó · Cancelar",
      },
      "admin_resolver_pago",
      { p_codigo: p.codigo, p_pagado: false }
    );

  const tardio = (p: Pago, llego: boolean) =>
    decidir(
      p,
      llego
        ? {
            titulo: "¿El pago tardío sí llegó?",
            mensaje: `El dueño le devuelve ${soles(Number(p.monto))} al jugador en 48 horas (queda en sus devoluciones).`,
            boton: "Sí llegó · Que lo devuelva",
          }
        : {
            titulo: "¿El pago tardío no llegó?",
            mensaje: "Queda anotado que no llegó. El jugador todavía puede reportarlo con su constancia.",
            peligro: true,
            boton: "No llegó",
          },
      "responder_pago_tardio",
      { p_codigo: p.codigo, p_llego: llego }
    );

  return (
    <div className="flex flex-col gap-4">
      {error && (
        <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700" role="alert">
          {error}
        </p>
      )}

      {lista === null && !error ? (
        <div className="h-32 animate-pulse rounded-2xl bg-white" />
      ) : lista && lista.length === 0 ? (
        <p className="rounded-2xl bg-[#DCF5EA] p-4 text-sm font-bold text-[#0F7A55]">No hay pagos por decidir.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {(lista ?? []).map((p) => {
            const s = SITUACION[p.situacion] ?? SITUACION.disputa;
            const waDueno = wa(p.dueno_celular);
            const waJugador = wa(p.jugador_celular);
            const tardioCaso = p.situacion === "tardio" || p.situacion === "tardio_reclamo";
            return (
              <li key={p.codigo} className="flex flex-col gap-3 rounded-2xl bg-white p-4 text-sm shadow-sm">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-bold">
                      {p.cancha} · {soles(Number(p.monto))}
                      {p.medio_pago && MEDIO[p.medio_pago] ? ` · ${MEDIO[p.medio_pago]}` : ""}
                    </p>
                    <p className="text-xs text-[#5A5A5A] first-letter:uppercase">
                      Partido {fecha(p.inicio)} · <span className="font-mono">#{p.codigo}</span>
                    </p>
                  </div>
                  <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-bold ${s.clase}`}>{s.texto}</span>
                </div>
                <p className="text-xs text-[#5A5A5A]">{s.ayuda}</p>

                <dl className="grid grid-cols-1 gap-x-4 gap-y-1 rounded-xl bg-[#FAFAFA] p-3 text-xs sm:grid-cols-2">
                  <div>
                    <dt className="inline text-[#5A5A5A]">Dueño: </dt>
                    <dd className="inline font-bold">
                      {p.dueno_nombre ?? "—"}
                      {waDueno && (
                        <a href={waDueno} target="_blank" rel="noopener noreferrer" className="ml-1 text-[#128C4A] underline">
                          WhatsApp
                        </a>
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt className="inline text-[#5A5A5A]">Jugador: </dt>
                    <dd className="inline font-bold">
                      {p.jugador_nombre ?? "—"}
                      {waJugador && (
                        <a href={waJugador} target="_blank" rel="noopener noreferrer" className="ml-1 text-[#128C4A] underline">
                          WhatsApp
                        </a>
                      )}
                    </dd>
                  </div>
                  {p.pago_avisado_en && (
                    <div>
                      <dt className="inline text-[#5A5A5A]">Avisó el pago: </dt>
                      <dd className="inline">{fecha(p.pago_avisado_en)}</dd>
                    </div>
                  )}
                  {p.responder_antes && (
                    <div>
                      <dt className="inline text-[#5A5A5A]">Plazo del dueño: </dt>
                      <dd className="inline">{fecha(p.responder_antes)}</dd>
                    </div>
                  )}
                  {p.operacion_pago && (
                    <div>
                      <dt className="inline text-[#5A5A5A]">N° de operación: </dt>
                      <dd className="inline font-mono font-bold">{p.operacion_pago}</dd>
                    </div>
                  )}
                  {p.monto_recibido != null && (
                    <div>
                      <dt className="inline text-[#5A5A5A]">Le llegó: </dt>
                      <dd className="inline">{soles(Number(p.monto_recibido))}</dd>
                    </div>
                  )}
                  {p.reclamo_nota && (
                    <div className="sm:col-span-2">
                      <dt className="inline text-[#5A5A5A]">El jugador escribió: </dt>
                      <dd className="inline italic">«{p.reclamo_nota}»</dd>
                    </div>
                  )}
                </dl>

                <div className="flex flex-wrap items-center gap-2">
                  <a href={`/r/${p.codigo}`} className="mr-auto text-xs font-bold text-[#6D28D9] underline-offset-2 hover:underline">
                    Ver reserva →
                  </a>
                  {p.caso_id && (
                    <a href="#reportes" className="text-xs font-bold text-[#6D28D9] underline-offset-2 hover:underline">
                      Ver reporte →
                    </a>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  {tardioCaso ? (
                    <>
                      {p.situacion === "tardio" && (
                        <button
                          type="button"
                          onClick={() => tardio(p, false)}
                          className="flex-1 rounded-xl border border-[#E3E3E3] px-3 py-2.5 font-bold"
                        >
                          No llegó
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => tardio(p, true)}
                        className="flex-[2] rounded-xl bg-[#6D28D9] px-3 py-2.5 font-bold text-white"
                      >
                        Sí llegó · Que lo devuelva
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => noPagado(p)}
                        className="flex-1 rounded-xl border border-red-300 px-3 py-2.5 font-bold text-red-700"
                      >
                        {p.situacion === "marca" ? "No pagó · Mantener" : "No pagó"}
                      </button>
                      <button
                        type="button"
                        onClick={() => pagado(p)}
                        className="flex-[2] rounded-xl bg-[#6D28D9] px-3 py-2.5 font-bold text-white"
                      >
                        Sí pagó
                      </button>
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {/* Cómo responde cada dueño */}
      <section className="flex flex-col gap-2 rounded-2xl bg-white p-4 shadow-sm" aria-labelledby="titulo-metricas-pago">
        <h3 id="titulo-metricas-pago" className="font-bold">
          Cómo responde cada dueño (30 días)
        </h3>
        <p className="text-xs text-[#5A5A5A]">
          «Revertidos» son los «No me llegó» que al final sí eran pagos (deshecho, confirmado o resuelto a favor del
          jugador). Muchos revertidos o muchos sin responder: conviene hablar con el dueño.
        </p>
        {errorMetricas ? (
          <p className="text-sm text-red-700" role="alert">
            {errorMetricas}
          </p>
        ) : metricas === null ? (
          <div className="h-16 animate-pulse rounded-xl bg-[#FAFAFA]" />
        ) : metricas.length === 0 ? (
          <p className="text-sm text-[#5A5A5A]">Todavía no hay pagos en los últimos 30 días.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-xs">
              <thead className="text-[#5A5A5A]">
                <tr>
                  <th scope="col" className="py-1.5 pr-2 font-bold">Dueño</th>
                  <th scope="col" className="px-2 py-1.5 text-right font-bold">Avisos</th>
                  <th scope="col" className="px-2 py-1.5 text-right font-bold">Confirmadas</th>
                  <th scope="col" className="px-2 py-1.5 text-right font-bold">Tarda (min)</th>
                  <th scope="col" className="px-2 py-1.5 text-right font-bold">Sin responder</th>
                  <th scope="col" className="px-2 py-1.5 text-right font-bold">No me llegó</th>
                  <th scope="col" className="px-2 py-1.5 text-right font-bold">Revertidos</th>
                  <th scope="col" className="py-1.5 pl-2 text-right font-bold">Pagos falsos</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFEFEF]">
                {metricas.map((m) => {
                  const alerta = Number(m.rechazos_revertidos) >= 2 || Number(m.sin_responder_ahora) > 0;
                  return (
                    <tr key={m.dueno_id} className={alerta ? "bg-amber-50" : undefined}>
                      <th scope="row" className="py-1.5 pr-2 font-bold">{m.dueno_nombre ?? "—"}</th>
                      <td className="px-2 py-1.5 text-right tabular-nums">{m.avisos}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{m.confirmadas}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{m.minutos_respuesta ?? "—"}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{m.sin_responder_ahora}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{m.rechazos}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{m.rechazos_revertidos}</td>
                      <td className="py-1.5 pl-2 text-right tabular-nums">{m.pagos_falsos}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
