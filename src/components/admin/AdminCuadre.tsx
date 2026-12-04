"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabaseNavegador } from "@/lib/sesionNavegador";
import { fmtFecha, hoyLima, soles, sumarDias } from "@/lib/horario";
import { creditos } from "@/lib/creditos";
import { useDialogo } from "@/components/ui/Dialogo";

type Fila = {
  id: string;
  creada: string;
  dueno_nombre: string | null;
  medio: "yape" | "bcp";
  operacion: string;
  codigo_seguridad: string | null;
  pagador_nombre: string | null;
  monto: number;
  creditos: number;
  estado: "pendiente" | "aprobada" | "rechazada";
  verificacion: string;
  cuadrada_en: string | null;
};

/** Un día con recargas (admin_dias_cuadre, migración 044). */
type DiaCuadre = { dia: string; recargas: number; aprobadas: number; por_cuadrar: number; por_aprobar: number; monto: number };

function traducir(msg: string) {
  if (/sin_permiso/.test(msg)) return "Tu cuenta no es administradora (o falta verificar este dispositivo).";
  if (/admin_cuadre|admin_cuadrar|does not exist|schema cache/i.test(msg)) return "Falta ejecutar la migración 033 en Supabase.";
  return "No se pudo completar. Inténtalo de nuevo.";
}

const hora = (iso: string) => fmtFecha(iso, { hour: "2-digit", minute: "2-digit", hour12: false });
// "2026-12-03" → "mié 3 dic" (a mediodía de Lima: nunca cae en otro día)
const diaCorto = (d: string) => fmtFecha(`${d}T12:00:00-05:00`, { weekday: "short", day: "numeric", month: "short" });

/**
 * Cuadre diario (migración 033): las recargas de un día para compararlas con el Yape y
 * el BCP de EasyFut. El admin marca las que vio; las "por verificar" quedan verificadas.
 */
export default function AdminCuadre() {
  const [dia, setDia] = useState(hoyLima());
  const [filas, setFilas] = useState<Fila[] | null>(null);
  const [elegidas, setElegidas] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [dias, setDias] = useState<DiaCuadre[] | null>(null);
  const { confirmar } = useDialogo();
  // Día pedido por última vez: una respuesta tardía de otro día se ignora
  const diaPedido = useRef(dia);

  const cargar = useCallback(async () => {
    const supabase = supabaseNavegador();
    if (!supabase) return;
    diaPedido.current = dia;
    const { data, error } = await supabase.rpc("admin_cuadre", { p_dia: dia });
    if (diaPedido.current !== dia) return;
    if (error) return setError(traducir(error.message));
    setError(null);
    setFilas(((data ?? []) as Fila[]).map((f) => ({ ...f, monto: Number(f.monto), creditos: Number(f.creditos) })));
    setElegidas([]);
  }, [dia]);

  useEffect(() => {
    cargar();
  }, [cargar]);

  // Los últimos días con recargas (sin la 044 no se muestran y el resto sigue igual)
  const cargarDias = useCallback(async () => {
    const supabase = supabaseNavegador();
    if (!supabase) return;
    const { data, error } = await supabase.rpc("admin_dias_cuadre", { p_dias: 31 });
    if (error) return setDias(null);
    setDias(((data ?? []) as DiaCuadre[]).map((d) => ({ ...d, recargas: Number(d.recargas), por_cuadrar: Number(d.por_cuadrar), por_aprobar: Number(d.por_aprobar) })));
  }, []);

  useEffect(() => {
    cargarDias();
  }, [cargarDias]);

  // Totales que deberían aparecer en el Yape y en el BCP (lo que se sumó ese día)
  const totales = useMemo(() => {
    const t = { yape: 0, bcp: 0, cuadradas: 0, porCuadrar: 0 };
    for (const f of filas ?? []) {
      if (f.estado !== "aprobada") continue;
      t[f.medio] += f.monto;
      if (f.cuadrada_en) t.cuadradas++;
      else t.porCuadrar++;
    }
    return t;
  }, [filas]);

  async function cuadrar() {
    const supabase = supabaseNavegador();
    if (!supabase || elegidas.length === 0) return;
    setOcupado(true);
    const { error } = await supabase.rpc("admin_cuadrar", { p_ids: elegidas });
    setOcupado(false);
    if (error) return setError(traducir(error.message));
    cargar();
    cargarDias();
  }

  async function noLlego(f: Fila) {
    const supabase = supabaseNavegador();
    if (!supabase) return;
    const ok = await confirmar({
      titulo: `¿El pago NO está en tu ${f.medio === "bcp" ? "BCP" : "Yape"}?`,
      mensaje: "Se le quitan los créditos al dueño y se le apagan las recargas al instante.",
      datos: [
        { etiqueta: "Monto", valor: soles(f.monto) },
        { etiqueta: "Operación", valor: f.operacion, mono: true },
        { etiqueta: "Dueño", valor: f.dueno_nombre ?? "Dueño" },
      ],
      peligro: true,
      boton: "No llegó · Anular",
      accion: async () => {
        setOcupado(true);
        const { error } = await supabase.rpc("admin_verificar_recarga", { p_id: f.id, p_llego: false, p_nota: "No apareció en el cuadre diario" });
        setOcupado(false);
        return error ? traducir(error.message) : null;
      },
    });
    if (ok) {
      cargar();
      cargarDias();
    }
  }

  const alternar = (id: string) => setElegidas((l) => (l.includes(id) ? l.filter((x) => x !== id) : [...l, id]));
  const porCuadrar = (filas ?? []).filter((f) => f.estado === "aprobada" && !f.cuadrada_en);

  return (
    <div className="flex flex-col gap-3">
      <p className="rounded-xl bg-[#F5F3FF] p-3 text-sm text-[#4C1D95]">
        Abre tu Yape y tu BCP, busca cada pago por su número de operación y marca los que viste. Si uno{" "}
        <strong>no está</strong>, toca &quot;No llegó&quot;: se anulan esos créditos. Todo queda en el registro de dinero.
      </p>
      <p className="-mt-1 text-xs text-[#5A5A5A]">
        Cada recarga sale en el día en que el dueño la <strong>envió</strong> (hora de Lima), aunque la hayas aprobado otro día.
      </p>

      {dias && dias.length > 0 && (
        <div className="flex flex-col gap-1">
          <p className="text-xs font-bold text-[#5A5A5A]">Días con recargas (último mes)</p>
          <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
            {dias.map((d) => {
              const activo = d.dia === dia;
              const falta = d.por_cuadrar + d.por_aprobar;
              return (
                <button
                  key={d.dia}
                  type="button"
                  onClick={() => setDia(d.dia)}
                  aria-pressed={activo}
                  className={`shrink-0 rounded-xl px-3 py-1.5 text-left text-xs shadow-sm ${activo ? "bg-[#0A3D2E] text-white" : "bg-white text-[#374151]"}`}
                >
                  <span className="block font-bold first-letter:uppercase">{diaCorto(d.dia)}</span>
                  <span className={`block ${activo ? "text-white/80" : falta > 0 ? "font-bold text-amber-700" : "text-[#0F7A55]"}`}>
                    {d.recargas} recarga{d.recargas === 1 ? "" : "s"} · {falta > 0 ? `${falta} por revisar` : "✓ al día"}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => setDia(sumarDias(dia, -1))} className="rounded-lg border border-[#E3E3E3] bg-white px-3 py-1.5 text-sm">
          ←
        </button>
        <input
          type="date"
          value={dia}
          max={hoyLima()}
          onChange={(e) => e.target.value && setDia(e.target.value)}
          className="rounded-lg border border-[#E3E3E3] bg-white px-2 py-1.5 text-sm"
        />
        <button
          type="button"
          disabled={dia >= hoyLima()}
          onClick={() => setDia(sumarDias(dia, 1))}
          className="rounded-lg border border-[#E3E3E3] bg-white px-3 py-1.5 text-sm disabled:opacity-40"
        >
          →
        </button>
      </div>

      {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      {filas && (
        <div className="grid grid-cols-3 gap-2 text-center text-sm">
          <div className="rounded-xl bg-white p-3 shadow-sm">
            <p className="text-lg font-extrabold">{soles(totales.yape)}</p>
            <p className="text-xs text-[#5A5A5A]">Debe haber en Yape</p>
          </div>
          <div className="rounded-xl bg-white p-3 shadow-sm">
            <p className="text-lg font-extrabold">{soles(totales.bcp)}</p>
            <p className="text-xs text-[#5A5A5A]">Debe haber en BCP</p>
          </div>
          <div className={`rounded-xl p-3 shadow-sm ${totales.porCuadrar > 0 ? "bg-amber-50" : "bg-[#DCF5EA]"}`}>
            <p className="text-lg font-extrabold">
              {totales.cuadradas}/{totales.cuadradas + totales.porCuadrar}
            </p>
            <p className="text-xs text-[#5A5A5A]">Cuadradas</p>
          </div>
        </div>
      )}

      {filas && filas.length === 0 && !error && (
        <div className="flex flex-col gap-2 rounded-xl bg-[#F4F4F4] p-4 text-sm text-[#5A5A5A]">
          <p>No hubo recargas enviadas este día.</p>
          {dias && dias.length > 0 && dias[0].dia !== dia && (
            <button type="button" onClick={() => setDia(dias[0].dia)} className="self-start font-bold text-[#6D28D9]">
              Ver la más reciente: <span className="first-letter:uppercase">{diaCorto(dias[0].dia)}</span> →
            </button>
          )}
        </div>
      )}

      {filas && filas.length > 0 && (
        <ul className="divide-y divide-[#E3E3E3] overflow-hidden rounded-2xl bg-white text-sm shadow-sm">
          {filas.map((f) => {
            const puede = f.estado === "aprobada" && !f.cuadrada_en;
            return (
              <li key={f.id} className={`flex items-start gap-3 p-3 ${f.estado === "rechazada" ? "opacity-50" : ""}`}>
                <input
                  type="checkbox"
                  disabled={!puede}
                  checked={!!f.cuadrada_en || elegidas.includes(f.id)}
                  onChange={() => alternar(f.id)}
                  className="mt-1 h-5 w-5 shrink-0 accent-[#6D28D9]"
                  aria-label={`Vi el pago ${f.operacion}`}
                />
                <div className="min-w-0 flex-1">
                  <p className="font-bold">
                    {soles(f.monto)} · {f.medio === "bcp" ? "BCP" : "Yape"} · op. <span className="font-mono">{f.operacion}</span>
                    {f.codigo_seguridad && <span className="font-normal text-[#5A5A5A]"> · cód. {f.codigo_seguridad}</span>}
                  </p>
                  <p className="text-xs text-[#5A5A5A]">
                    {hora(f.creada)} · {f.dueno_nombre ?? "Dueño"}
                    {f.pagador_nombre && f.pagador_nombre !== f.dueno_nombre ? ` · pagó ${f.pagador_nombre}` : ""} ·{" "}
                    {creditos(f.creditos)}
                  </p>
                  <p className="text-xs">
                    {f.estado === "pendiente"
                      ? "⏳ Por aprobar (apruébala en Recargas)"
                      : f.estado === "rechazada"
                        ? "✗ Rechazada o anulada"
                        : f.cuadrada_en
                          ? `✓ Cuadrada ${hora(f.cuadrada_en)}`
                          : f.verificacion === "por_verificar"
                            ? "Sumada al instante · falta verla en el banco"
                            : "Aprobada · falta verla en el banco"}
                  </p>
                </div>
                {puede && f.verificacion === "por_verificar" && (
                  <button type="button" disabled={ocupado} onClick={() => noLlego(f)} className="shrink-0 text-xs font-bold text-red-700">
                    No llegó
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {porCuadrar.length > 0 && (
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setElegidas(elegidas.length === porCuadrar.length ? [] : porCuadrar.map((f) => f.id))}
            className="text-xs font-bold text-[#6D28D9]"
          >
            {elegidas.length === porCuadrar.length ? "Quitar todas" : "Marcar todas"}
          </button>
          <button
            type="button"
            disabled={ocupado || elegidas.length === 0}
            onClick={cuadrar}
            className="boton-morado rounded-xl px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
          >
            {ocupado ? "Guardando…" : `Vi estos ${elegidas.length} pagos en el banco`}
          </button>
        </div>
      )}
    </div>
  );
}
