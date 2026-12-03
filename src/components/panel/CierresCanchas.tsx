"use client";

import { useCallback, useEffect, useState } from "react";
import { supabaseNavegador } from "@/lib/sesionNavegador";
import { fmtFecha, hoyLima, soles, sumarDias } from "@/lib/horario";
import { useDialogo } from "@/components/ui/Dialogo";

type Cancha = { id: string; nombre: string };
type Cierre = { id: string; cancha_id: string; desde: string; hasta: string | null; motivo: string | null };
type Resumen = { canceladas: number; devoluciones: number; total_devolver: number; por_revisar: number };
type Tipo = "dia" | "varios" | "indefinido";

const MOTIVOS = ["Mantenimiento", "Lluvia", "Evento privado", "Vacaciones", "Feriado"];

const dia = (f: string) => fmtFecha(`${f}T12:00:00Z`, { weekday: "short", day: "numeric", month: "short" });

/** Texto del periodo: "sáb 6 dic", "6 dic – 10 dic" o "desde 6 dic, hasta nuevo aviso". */
export function textoCierre(c: { desde: string; hasta: string | null }) {
  if (!c.hasta) return `Desde ${dia(c.desde)}, hasta nuevo aviso`;
  if (c.hasta === c.desde) return dia(c.desde);
  return `${dia(c.desde)} – ${dia(c.hasta)}`;
}

function traducir(msg: string) {
  if (/hay_pagos_por_revisar/.test(msg))
    return "Hay jugadores que avisaron un pago en esos días: confírmalo o recházalo primero en \"Por confirmar\".";
  if (/fecha_pasada/.test(msg)) return "La fecha de inicio no puede ser anterior a hoy.";
  if (/fechas_invalidas/.test(msg)) return "La fecha final debe ser igual o posterior a la inicial.";
  if (/sin_permiso/.test(msg)) return "No puedes cerrar esa cancha (o falta verificar este dispositivo).";
  if (/cerrar_canchas|abrir_cierre|cierres_cancha|does not exist|schema cache/i.test(msg))
    return "Esta opción todavía no está disponible. Inténtalo más tarde.";
  return "No se pudo completar. Inténtalo de nuevo.";
}

/**
 * Cerrar canchas un día, varios días o hasta nuevo aviso, sin borrarlas (migración 030).
 * Antes de cerrar muestra qué reservas se cancelan y cuánto hay que devolver.
 */
export default function CierresCanchas({ canchas }: { canchas: Cancha[] }) {
  const [cierres, setCierres] = useState<Cierre[] | null>(null);
  const [abierto, setAbierto] = useState(false);
  const [elegidas, setElegidas] = useState<string[]>(canchas.length === 1 ? [canchas[0].id] : []);
  const [tipo, setTipo] = useState<Tipo>("dia");
  const [desde, setDesde] = useState(hoyLima());
  const [hasta, setHasta] = useState(hoyLima());
  const [motivo, setMotivo] = useState(MOTIVOS[0]);
  const [resumen, setResumen] = useState<Resumen | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  // "dialogo.confirmar": llamar() ya tiene un parámetro que se llama confirmar
  const dialogo = useDialogo();

  const ids = canchas.map((c) => c.id).join(",");
  const cargar = useCallback(async () => {
    const supabase = supabaseNavegador();
    if (!supabase || !ids) return;
    const { data, error } = await supabase
      .from("cierres_cancha")
      .select("id, cancha_id, desde, hasta, motivo")
      .in("cancha_id", ids.split(","))
      .or(`hasta.is.null,hasta.gte.${hoyLima()}`)
      .order("desde");
    // Si falla, se avisa y se conserva lo que ya se veía (no se finge que no hay cierres)
    if (error) return setError(traducir(error.message));
    setError(null);
    setCierres((data ?? []) as Cierre[]);
  }, [ids]);

  useEffect(() => {
    cargar();
  }, [cargar]);

  const hastaFinal = tipo === "indefinido" ? null : tipo === "dia" ? desde : hasta;

  async function llamar(confirmar: boolean) {
    const supabase = supabaseNavegador();
    if (!supabase) return null;
    setOcupado(true);
    setError(null);
    // Lo que ya venció (por ejemplo un "No me llegó" sin respuesta) se cierra antes de contar
    // los pagos por revisar, para que no bloquee el cierre (038; sin la 038 no hace nada)
    const { error: errorVencidas } = await supabase.rpc("cerrar_vencidas");
    if (errorVencidas) console.warn("No se pudieron cerrar las reservas vencidas:", errorVencidas.message);
    const { data, error } = await supabase.rpc("cerrar_canchas", {
      p_canchas: elegidas,
      p_desde: desde,
      p_hasta: hastaFinal,
      p_motivo: motivo,
      p_confirmar: confirmar,
    });
    setOcupado(false);
    if (error) {
      setError(traducir(error.message));
      return null;
    }
    return data as Resumen;
  }

  async function revisar() {
    if (elegidas.length === 0) return setError("Elige al menos una cancha.");
    const r = await llamar(false);
    if (r) setResumen(r);
  }

  async function cerrar() {
    const r = await llamar(true);
    if (!r) return;
    setAviso(
      r.devoluciones > 0
        ? `Listo. Se cancelaron ${r.canceladas} reserva(s). Tienes 48 horas para devolver ${soles(r.total_devolver)}: márcalo en "Devoluciones pendientes".`
        : r.canceladas > 0
          ? `Listo. Se cancelaron ${r.canceladas} reserva(s) y se avisó a los jugadores en su reserva.`
          : "Listo. La cancha quedó cerrada en esos días."
    );
    setResumen(null);
    setAbierto(false);
    cargar();
  }

  async function reabrir(c: Cierre) {
    const supabase = supabaseNavegador();
    if (!supabase) return;
    const ok = await dialogo.confirmar({
      titulo: `¿Abrir de nuevo ${nombre(c.cancha_id)}?`,
      datos: [
        { etiqueta: "Cierre", valor: textoCierre(c) },
        ...(c.motivo ? [{ etiqueta: "Motivo", valor: c.motivo }] : []),
      ],
      boton: "Abrir de nuevo",
      accion: async () => {
        const { error } = await supabase.rpc("abrir_cierre", { p_cierre: c.id });
        return error ? traducir(error.message) : null;
      },
    });
    if (ok) cargar();
  }

  const nombre = (id: string) => canchas.find((c) => c.id === id)?.nombre ?? "Cancha";
  const alternar = (id: string) => {
    setResumen(null);
    setElegidas((l) => (l.includes(id) ? l.filter((x) => x !== id) : [...l, id]));
  };

  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <h2 className="font-bold">Cierres</h2>
        {!abierto && (
          <button
            type="button"
            onClick={() => {
              setAbierto(true);
              setAviso(null);
            }}
            className="rounded-lg border border-[#6D28D9] px-3 py-1.5 text-xs font-bold text-[#6D28D9]"
          >
            Cerrar días
          </button>
        )}
      </div>

      {aviso && <p className="rounded-xl bg-[#DCF5EA] p-3 text-sm text-[#0F7A55]">{aviso}</p>}
      {error && !abierto && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      {cierres && cierres.length > 0 && (
        <ul className="divide-y divide-[#E3E3E3] overflow-hidden rounded-2xl bg-white text-sm">
          {cierres.map((c) => (
            <li key={c.id} className="flex items-center justify-between gap-3 p-3">
              <span className="min-w-0">
                <span className="block font-bold">{nombre(c.cancha_id)}</span>
                <span className="text-[#5A5A5A]">
                  {textoCierre(c)}
                  {c.motivo ? ` · ${c.motivo}` : ""}
                </span>
              </span>
              <button type="button" onClick={() => reabrir(c)} className="shrink-0 text-xs font-bold text-[#6D28D9]">
                Abrir
              </button>
            </li>
          ))}
        </ul>
      )}
      {cierres && cierres.length === 0 && !abierto && (
        <p className="text-xs text-[#5A5A5A]">
          ¿Mantenimiento, lluvia o vacaciones? Cierra tus canchas unos días o hasta nuevo aviso sin borrarlas.
        </p>
      )}

      {abierto && (
        <div className="flex flex-col gap-3 rounded-2xl bg-white p-4 text-sm shadow-sm">
          {canchas.length > 1 && (
            <fieldset className="flex flex-col gap-1.5">
              <legend className="mb-1 text-xs font-bold text-[#5A5A5A]">Canchas</legend>
              {canchas.map((c) => (
                <label key={c.id} className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={elegidas.includes(c.id)}
                    onChange={() => alternar(c.id)}
                    className="h-4 w-4 accent-[#6D28D9]"
                  />
                  {c.nombre}
                </label>
              ))}
            </fieldset>
          )}

          <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Cuánto tiempo">
            {(
              [
                ["dia", "Un día"],
                ["varios", "Varios días"],
                ["indefinido", "Hasta nuevo aviso"],
              ] as [Tipo, string][]
            ).map(([t, texto]) => (
              <button
                key={t}
                type="button"
                role="radio"
                aria-checked={tipo === t}
                onClick={() => {
                  setTipo(t);
                  setResumen(null);
                }}
                className={`rounded-xl border-2 px-2 py-2 text-xs font-bold ${
                  tipo === t ? "border-[#6D28D9] bg-[#F5F3FF] text-[#5B21B6]" : "border-[#E3E3E3]"
                }`}
              >
                {texto}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap gap-3">
            <label className="flex flex-col gap-1 text-xs font-bold text-[#5A5A5A]">
              {tipo === "dia" ? "Día" : "Desde"}
              <input
                type="date"
                min={hoyLima()}
                value={desde}
                onChange={(e) => {
                  setDesde(e.target.value);
                  if (hasta < e.target.value) setHasta(e.target.value);
                  setResumen(null);
                }}
                className="rounded-lg border border-[#C9C9C9] px-2 py-1.5 text-sm font-normal text-[#1B1B1B]"
              />
            </label>
            {tipo === "varios" && (
              <label className="flex flex-col gap-1 text-xs font-bold text-[#5A5A5A]">
                Hasta
                <input
                  type="date"
                  min={desde}
                  max={sumarDias(desde, 365)}
                  value={hasta}
                  onChange={(e) => {
                    setHasta(e.target.value);
                    setResumen(null);
                  }}
                  className="rounded-lg border border-[#C9C9C9] px-2 py-1.5 text-sm font-normal text-[#1B1B1B]"
                />
              </label>
            )}
            <label className="flex flex-col gap-1 text-xs font-bold text-[#5A5A5A]">
              Motivo (lo ven los jugadores)
              <select
                value={motivo}
                onChange={(e) => setMotivo(e.target.value)}
                className="rounded-lg border border-[#C9C9C9] px-2 py-1.5 text-sm font-normal text-[#1B1B1B]"
              >
                {MOTIVOS.map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </select>
            </label>
          </div>

          {resumen && (
            <div className="rounded-xl bg-amber-50 p-3 text-amber-950">
              {resumen.por_revisar > 0 ? (
                <p>
                  <strong>{resumen.por_revisar} jugador(es) avisaron un pago</strong> en esos días. Confírmalo o recházalo
                  primero en &quot;Por confirmar&quot;.
                </p>
              ) : resumen.canceladas === 0 ? (
                <p>No hay reservas en esos días. Nadie se ve afectado.</p>
              ) : (
                <p>
                  Se cancelarán <strong>{resumen.canceladas} reserva(s)</strong> y cada jugador lo verá en su reserva.
                  {resumen.devoluciones > 0 && (
                    <>
                      {" "}
                      Debes <strong>devolver {soles(resumen.total_devolver)}</strong> a {resumen.devoluciones} jugador(es)
                      en 48 horas (la comisión de S/ 1 no se devuelve).
                    </>
                  )}
                </p>
              )}
            </div>
          )}

          {error && <p className="rounded-xl bg-red-50 p-3 text-red-700">{error}</p>}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setAbierto(false);
                setResumen(null);
                setError(null);
              }}
              className="rounded-lg px-3 py-2 text-xs font-bold text-[#5A5A5A]"
            >
              Cancelar
            </button>
            {resumen && resumen.por_revisar === 0 ? (
              <button
                type="button"
                onClick={cerrar}
                disabled={ocupado}
                className="rounded-lg bg-red-600 px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
              >
                {ocupado ? "Cerrando…" : "Cerrar la cancha"}
              </button>
            ) : (
              <button
                type="button"
                onClick={revisar}
                disabled={ocupado || elegidas.length === 0}
                className="rounded-lg bg-[#6D28D9] px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
              >
                {ocupado ? "Revisando…" : "Revisar"}
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
