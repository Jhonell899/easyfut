"use client";

import { useCallback, useEffect, useState } from "react";
import { supabaseNavegador } from "@/lib/sesionNavegador";
import { fmtFecha } from "@/lib/horario";

type Detalle = { id: string; codigo: string | null; cancha: string | null; inicio: string | null; fecha: string };
type Jugador = {
  usuario_id: string;
  nombre: string | null;
  correo: string | null;
  celular: string | null;
  faltas: number;
  ultima: string;
  suspendida_en: string | null;
  detalle: Detalle[];
};

function traducir(msg: string) {
  if (/sin_permiso/.test(msg)) return "Tu cuenta no es administradora (o falta verificar este dispositivo).";
  if (/admin_faltas|admin_suspender|admin_quitar|does not exist|schema cache/i.test(msg))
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

  const cargar = useCallback(async () => {
    const supabase = supabaseNavegador();
    if (!supabase) return;
    const { data, error } = await supabase.rpc("admin_faltas");
    setError(error ? traducir(error.message) : null);
    setLista((data ?? []) as Jugador[]);
  }, []);

  useEffect(() => {
    cargar();
  }, [cargar]);

  async function suspender(j: Jugador, suspender: boolean) {
    const texto = suspender
      ? `¿Suspender la cuenta de ${j.nombre ?? "este jugador"}? Ya no podrá reservar.`
      : `¿Reactivar la cuenta de ${j.nombre ?? "este jugador"}?`;
    if (!confirm(texto)) return;
    const supabase = supabaseNavegador();
    if (!supabase) return;
    setOcupado(j.usuario_id);
    const { error } = await supabase.rpc("admin_suspender_cuenta", { p_usuario: j.usuario_id, p_suspender: suspender });
    setOcupado(null);
    if (error) return setError(traducir(error.message));
    cargar();
  }

  async function quitarFalta(j: Jugador, d: Detalle) {
    if (!confirm(`¿Quitar la falta de la reserva ${d.codigo ?? ""}? (por ejemplo, si el dueño se equivocó)`)) return;
    const supabase = supabaseNavegador();
    if (!supabase) return;
    setOcupado(j.usuario_id);
    const { error } = await supabase.rpc("admin_quitar_falta", { p_falta: d.id });
    setOcupado(null);
    if (error) return setError(traducir(error.message));
    cargar();
  }

  if (lista === null && !error) return <p className="text-sm text-[#5A5A5A]">Cargando…</p>;

  return (
    <div className="flex flex-col gap-3">
      <p className="rounded-xl bg-[#F5F3FF] p-3 text-sm text-[#4C1D95]">
        Se anota una falta cuando el dueño marca que el jugador no se presentó a una reserva en efectivo (y al dueño se
        le devuelve el S/ 1). Con <strong>2 o 3 faltas</strong>, suspende la cuenta: ya no podrá reservar.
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
                {j.suspendida_en && (
                  <span className="rounded-full bg-[#1B1B1B] px-2 py-0.5 text-xs font-bold text-white">Suspendida</span>
                )}
              </div>
            </div>
            <ul className="flex flex-col gap-1 text-xs text-[#4A4A4A]">
              {j.detalle.map((d) => (
                <li key={d.id} className="flex items-center justify-between gap-2">
                  <span>
                    {d.cancha ?? "Cancha"} · #{d.codigo ?? "—"}
                    {d.inicio && <> · {fmtFecha(d.inicio, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false })}</>}
                  </span>
                  <button
                    type="button"
                    onClick={() => quitarFalta(j, d)}
                    disabled={ocupado === j.usuario_id}
                    className="text-[#8A968F] underline-offset-2 hover:underline disabled:opacity-50"
                  >
                    Quitar
                  </button>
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
