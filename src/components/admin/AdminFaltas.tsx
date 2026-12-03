"use client";

import { useCallback, useEffect, useState } from "react";
import { supabaseNavegador } from "@/lib/sesionNavegador";
import { fmtFecha } from "@/lib/horario";
import { useDialogo } from "@/components/ui/Dialogo";

type Detalle = {
  id: string;
  codigo: string | null;
  cancha: string | null;
  inicio: string | null;
  fecha: string;
  /** El jugador dice que sí fue (o el código se bloqueó): no cuenta hasta que decidas (035) */
  en_disputa?: boolean;
  /** El crédito del dueño se devuelve recién si confirmas la falta */
  devolucion_pendiente?: boolean;
  /** Ya la revisaste: no se puede volver a decidir (036) */
  resuelta?: boolean;
};
type Jugador = {
  usuario_id: string;
  nombre: string | null;
  correo: string | null;
  celular: string | null;
  faltas: number;
  en_disputa?: number;
  ultima: string;
  suspendida_en: string | null;
  detalle: Detalle[];
};

function traducir(msg: string) {
  if (/sin_permiso/.test(msg)) return "Tu cuenta no es administradora (o falta verificar este dispositivo).";
  if (/ya_resuelta/.test(msg)) return "Esa falta ya fue resuelta.";
  if (/admin_resolver_falta/.test(msg) && /does not exist|schema cache/i.test(msg))
    return "Falta ejecutar la migración 035 en Supabase.";
  if (/admin_faltas|admin_suspender/.test(msg) && /does not exist|schema cache/i.test(msg))
    return "Falta ejecutar la migración 029 en Supabase.";
  return "No se pudo completar. Inténtalo de nuevo.";
}

/**
 * Faltas de los jugadores (migración 029): no se presentaron a una reserva en efectivo.
 * Solo las ven los admins. Con 2 o 3 faltas se suspende la cuenta a mano.
 */
export default function AdminFaltas() {
  const [lista, setLista] = useState<Jugador[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const { confirmar } = useDialogo();

  const cargar = useCallback(async () => {
    const supabase = supabaseNavegador();
    if (!supabase) return;
    const { data, error } = await supabase.rpc("admin_faltas");
    // Si falla, se avisa y se conserva lo que ya se veía (no "sin faltas")
    if (error) return setError(traducir(error.message));
    setError(null);
    setLista((data ?? []) as Jugador[]);
  }, []);

  useEffect(() => {
    cargar();
  }, [cargar]);

  async function suspender(j: Jugador, suspender: boolean) {
    const supabase = supabaseNavegador();
    if (!supabase) return;
    const quien = j.nombre ?? "este jugador";
    const ok = await confirmar({
      titulo: suspender ? `¿Suspender la cuenta de ${quien}?` : `¿Reactivar la cuenta de ${quien}?`,
      mensaje: suspender ? "Ya no podrá reservar." : undefined,
      datos: [{ etiqueta: "Faltas", valor: j.faltas }],
      peligro: suspender,
      boton: suspender ? "Suspender cuenta" : "Reactivar cuenta",
      accion: async () => {
        setOcupado(j.usuario_id);
        const { error } = await supabase.rpc("admin_suspender_cuenta", { p_usuario: j.usuario_id, p_suspender: suspender });
        setOcupado(null);
        return error ? traducir(error.message) : null;
      },
    });
    if (ok) cargar();
  }

  // vale = la falta se confirma; si no, el jugador sí fue: se anula y se le vuelve a cobrar al dueño
  async function resolver(j: Jugador, d: Detalle, vale: boolean) {
    const supabase = supabaseNavegador();
    if (!supabase) return;
    const reserva = d.codigo ? `la reserva ${d.codigo}` : "la reserva";
    const ok = await confirmar({
      titulo: vale ? `¿Confirmar la falta de ${reserva}?` : `¿El jugador sí fue a ${reserva}?`,
      mensaje: vale
        ? d.devolucion_pendiente
          ? "Se le devuelve el crédito al dueño."
          : undefined
        : `Se anula la falta${d.devolucion_pendiente ? "" : " y se le vuelve a cobrar el crédito al dueño"}.`,
      datos: [
        { etiqueta: "Jugador", valor: j.nombre ?? "Sin nombre" },
        { etiqueta: "Cancha", valor: d.cancha ?? "Cancha" },
      ],
      peligro: vale,
      boton: vale ? "La falta vale" : d.en_disputa ? "Sí fue: anular" : "Anular",
      accion: async () => {
        setOcupado(j.usuario_id);
        const { error } = await supabase.rpc("admin_resolver_falta", { p_falta: d.id, p_vale: vale });
        setOcupado(null);
        return error ? traducir(error.message) : null;
      },
    });
    if (ok) cargar();
  }

  if (lista === null && !error) return <p className="text-sm text-[#5A5A5A]">Cargando…</p>;

  return (
    <div className="flex flex-col gap-3">
      <p className="rounded-xl bg-[#F5F3FF] p-3 text-sm text-[#4C1D95]">
        Se anota una falta cuando el dueño marca que el jugador no se presentó a una reserva en efectivo (y al dueño se
        le devuelve el S/ 1). Si el jugador dice que <strong>sí fue</strong>, la falta queda <strong>en disputa</strong> y
        no cuenta hasta que decidas. Con <strong>2 o 3 faltas</strong>, suspende la cuenta: ya no podrá reservar.
      </p>
      {error && (
        <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700" role="alert">
          {error}
        </p>
      )}
      {lista && lista.length === 0 && !error && (
        <p className="rounded-xl bg-[#F4F4F4] p-4 text-sm text-[#5A5A5A]">Ningún jugador tiene faltas.</p>
      )}
      <ul className="flex flex-col gap-2">
        {lista?.map((j) => (
          <li key={j.usuario_id} className="flex flex-col gap-2 rounded-xl border border-[#E3E3E3] bg-white p-3 text-sm">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate font-bold">{j.nombre ?? "Sin nombre"}</p>
                <p className="truncate text-xs text-[#5A5A5A]">
                  {[j.correo, j.celular].filter(Boolean).join(" · ")}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span
                  className={`rounded-full px-2 py-0.5 text-xs font-bold ${
                    j.faltas >= 2 ? "bg-red-50 text-red-700" : "bg-amber-50 text-amber-800"
                  }`}
                >
                  {j.faltas} falta{j.faltas === 1 ? "" : "s"}
                </span>
                {!!j.en_disputa && (
                  <span className="rounded-full bg-[#EDE9FE] px-2 py-0.5 text-xs font-bold text-[#6D28D9]">
                    {j.en_disputa} en disputa
                  </span>
                )}
                {j.suspendida_en && (
                  <span className="rounded-full bg-[#1B1B1B] px-2 py-0.5 text-xs font-bold text-white">Suspendida</span>
                )}
              </div>
            </div>
            <ul className="flex flex-col gap-1 text-xs text-[#4A4A4A]">
              {j.detalle.map((d) => (
                <li key={d.id} className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    {d.cancha ?? "Cancha"} · #{d.codigo ?? "—"}
                    {d.inicio && <> · {fmtFecha(d.inicio, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false })}</>}
                    {d.en_disputa && (
                      <span className="ml-1 rounded bg-[#EDE9FE] px-1 font-bold text-[#6D28D9]">
                        en disputa{d.devolucion_pendiente ? " · código bloqueado" : ""}
                      </span>
                    )}
                  </span>
                  <span className="flex gap-3">
                    {d.resuelta && <span className="text-[#6B7280]">Revisada: vale</span>}
                    {!d.resuelta && d.en_disputa && (
                      <button
                        type="button"
                        onClick={() => resolver(j, d, true)}
                        disabled={ocupado === j.usuario_id}
                        className="font-bold text-red-700 disabled:opacity-50"
                      >
                        La falta vale
                      </button>
                    )}
                    {!d.resuelta && (
                      <button
                        type="button"
                        onClick={() => resolver(j, d, false)}
                        disabled={ocupado === j.usuario_id}
                        className="font-bold text-[#0F7A55] disabled:opacity-50"
                      >
                        {d.en_disputa ? "Sí fue: anular" : "Anular"}
                      </button>
                    )}
                  </span>
                </li>
              ))}
            </ul>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => suspender(j, !j.suspendida_en)}
                disabled={ocupado === j.usuario_id}
                className={`rounded-lg px-3 py-1.5 text-xs font-bold disabled:opacity-50 ${
                  j.suspendida_en ? "border border-[#E3E3E3] text-[#1B1B1B]" : "bg-red-600 text-white"
                }`}
              >
                {j.suspendida_en ? "Reactivar cuenta" : "Suspender cuenta"}
              </button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
