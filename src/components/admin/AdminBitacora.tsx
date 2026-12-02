"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { supabaseNavegador } from "@/lib/sesionNavegador";
import { fmtFecha } from "@/lib/horario";

type Entrada = {
  id: number;
  creado_en: string;
  actor_nombre: string | null;
  por_admin: boolean;
  tabla: string;
  accion: "insert" | "update" | "delete";
  registro: string | null;
  dueno_nombre: string | null;
  antes: Record<string, unknown> | null;
  despues: Record<string, unknown> | null;
};

const TABLAS: Record<string, string> = {
  recargas_saldo: "Recarga",
  movimientos_saldo: "Movimiento de créditos",
  paquetes_creditos: "Paquete",
  ajustes_easyfut: "Ajustes de EasyFut",
  secretos_easyfut: "Clave secreta",
  devoluciones: "Devolución",
  usuarios: "Cuenta",
  reservas: "Reserva",
};
const ACCIONES = { insert: "creó", update: "cambió", delete: "borró" };
// Campos que no aportan al leer el registro
const OCULTOS = new Set(["id", "created_at", "dueno_id", "recarga_id", "reserva_id", "creado_por", "revisada_por", "cuadrada_por"]);

function traducir(msg: string) {
  if (/sin_permiso/.test(msg)) return "Tu cuenta no es administradora (o falta verificar este dispositivo).";
  if (/admin_bitacora|does not exist|schema cache/i.test(msg)) return "Falta ejecutar la migración 033 en Supabase.";
  return "No se pudo cargar el registro.";
}

function valor(v: unknown) {
  if (v === null || v === undefined) return "—";
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

/** Registro de dinero (migración 033): todo cambio en recargas, créditos y ajustes. No se edita ni se borra. */
export default function AdminBitacora() {
  const [lista, setLista] = useState<Entrada[] | null>(null);
  const [tabla, setTabla] = useState<string>("todas");
  const [error, setError] = useState<string | null>(null);

  const cargar = useCallback(async () => {
    const supabase = supabaseNavegador();
    if (!supabase) return;
    const { data, error } = await supabase.rpc("admin_bitacora", { p_dueno: null, p_limite: 300 });
    setError(error ? traducir(error.message) : null);
    setLista((data ?? []) as Entrada[]);
  }, []);

  useEffect(() => {
    cargar();
  }, [cargar]);

  const visibles = useMemo(() => (lista ?? []).filter((e) => tabla === "todas" || e.tabla === tabla), [lista, tabla]);

  return (
    <div className="flex flex-col gap-3">
      <p className="rounded-xl bg-[#F5F3FF] p-3 text-sm text-[#4C1D95]">
        Cada cambio de dinero queda aquí con quién lo hizo y qué cambió. Nadie puede editarlo ni borrarlo, ni siquiera el
        admin. &quot;Sistema&quot; = aviso del banco o tarea automática.
      </p>
      <div className="flex flex-wrap gap-2">
        {["todas", ...Object.keys(TABLAS)].map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTabla(t)}
            className={`rounded-full px-3 py-1 text-xs font-bold ${
              tabla === t ? "bg-[#6D28D9] text-white" : "bg-white text-[#1B1B1B] ring-1 ring-[#E3E3E3]"
            }`}
          >
            {t === "todas" ? "Todo" : TABLAS[t]}
          </button>
        ))}
      </div>
      {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {lista && visibles.length === 0 && !error && (
        <p className="rounded-xl bg-[#F4F4F4] p-4 text-sm text-[#5A5A5A]">Todavía no hay cambios registrados.</p>
      )}
      <ul className="flex flex-col gap-1.5">
        {visibles.map((e) => {
          const datos = e.accion === "update" ? e.despues : e.accion === "insert" ? e.despues : e.antes;
          const campos = Object.keys(datos ?? {}).filter((k) => !OCULTOS.has(k));
          return (
            <li key={e.id} className="rounded-xl bg-white p-2.5 text-xs shadow-sm">
              <p>
                <strong>{e.actor_nombre ?? "Alguien"}</strong>
                {e.por_admin && <span className="ml-1 rounded bg-[#EDE9FE] px-1 font-bold text-[#6D28D9]">admin</span>}{" "}
                {ACCIONES[e.accion]} · <strong>{TABLAS[e.tabla] ?? e.tabla}</strong>
                {e.dueno_nombre && <> · de {e.dueno_nombre}</>}
                <span className="float-right text-[#6B7280]">
                  {fmtFecha(e.creado_en, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false })}
                </span>
              </p>
              {campos.length > 0 && (
                <p className="mt-1 break-words text-[#4A4A4A]">
                  {campos.map((k, i) => (
                    <span key={k}>
                      {i > 0 && " · "}
                      {k}:{" "}
                      {e.accion === "update" ? (
                        <>
                          <span className="text-red-700 line-through">{valor(e.antes?.[k])}</span> →{" "}
                          <span className="text-[#0F7A55]">{valor(e.despues?.[k])}</span>
                        </>
                      ) : (
                        valor(datos?.[k])
                      )}
                    </span>
                  ))}
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
