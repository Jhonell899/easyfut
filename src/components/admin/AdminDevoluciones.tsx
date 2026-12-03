"use client";

import { useCallback, useEffect, useState } from "react";
import { supabaseNavegador } from "@/lib/sesionNavegador";
import { fmtFecha, soles } from "@/lib/horario";
import { useDialogo } from "@/components/ui/Dialogo";

type Alerta = {
  id: string;
  codigo: string;
  cancha: string;
  dueno_nombre: string | null;
  dueno_celular: string | null;
  jugador_nombre: string | null;
  jugador_celular: string | null;
  monto: number;
  motivo: "cierre" | "cancha" | "jugador" | "pago";
  vence_en: string;
  devuelta_en: string | null;
  operacion: string | null;
  reclamada_en: string | null;
};

const MOTIVO: Record<string, string> = {
  cierre: "Cierre de la cancha",
  cancha: "La cancha canceló",
  jugador: "El jugador pidió cancelar",
  pago: "Pago tardío, incompleto o confirmado por EasyFut",
};

const fecha = (iso: string) =>
  fmtFecha(iso, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });

function traducir(msg: string) {
  if (/sin_permiso/.test(msg)) return "Tu cuenta no es administradora (o falta verificar este dispositivo).";
  if (/admin_devoluciones|admin_resolver|does not exist|schema cache/i.test(msg))
    return "Falta ejecutar la migración 030 en Supabase.";
  return "No se pudo completar. Inténtalo de nuevo.";
}

/**
 * Alertas de devoluciones (migración 030): el dueño no marcó la devolución en 48 horas,
 * o el jugador avisó que no le llegó. El admin habla con ambos y la da por resuelta.
 */
export default function AdminDevoluciones() {
  const [lista, setLista] = useState<Alerta[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const { pedirTexto } = useDialogo();

  const cargar = useCallback(async () => {
    const supabase = supabaseNavegador();
    if (!supabase) return;
    const { data, error } = await supabase.rpc("admin_devoluciones");
    if (error) return setError(traducir(error.message));
    setError(null);
    setLista((data ?? []) as Alerta[]);
  }, []);

  useEffect(() => {
    cargar();
  }, [cargar]);

  async function resolver(a: Alerta) {
    setOcupado(a.id);
    const nota = await pedirTexto({
      titulo: "¿Cómo se resolvió?",
      mensaje: `Devolución de ${soles(a.monto)} · reserva ${a.codigo}`,
      campo: { etiqueta: "Nota (opcional)", multilinea: true, max: 300, placeholder: "Ej. El dueño mandó la captura del Yape." },
      boton: "Dar por resuelta",
      accion: async (texto) => {
        const supabase = supabaseNavegador();
        if (!supabase) return "Falta configurar la conexión con la base.";
        const { error } = await supabase.rpc("admin_resolver_devolucion", { p_devolucion: a.id, p_nota: texto });
        return error ? traducir(error.message) : null;
      },
    });
    setOcupado(null);
    if (nota !== null) cargar();
  }

  if (lista === null && !error) return <p className="text-sm text-[#5A5A5A]">Cargando…</p>;

  return (
    <div className="flex flex-col gap-3">
      <p className="rounded-xl bg-[#F5F3FF] p-3 text-sm text-[#4C1D95]">
        Cuando un dueño cancela una reserva pagada, tiene <strong>48 horas</strong> para devolver el dinero y marcarlo.
        Aquí aparecen las que vencieron sin marcar y las que el jugador dice que no le llegaron.
      </p>
      {error && (
        <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700" role="alert">
          {error}
        </p>
      )}
      {lista && lista.length === 0 && !error && (
        <p className="rounded-xl bg-[#F4F4F4] p-4 text-sm text-[#5A5A5A]">No hay devoluciones con problemas.</p>
      )}
      <ul className="flex flex-col gap-2">
        {lista?.map((a) => (
          <li key={a.id} className="flex flex-col gap-1.5 rounded-xl border border-[#E3E3E3] bg-white p-3 text-sm">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <p className="font-bold">
                {soles(a.monto)} · {a.cancha} · #{a.codigo}
              </p>
              <span className="rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-bold text-red-700">
                {a.reclamada_en ? "El jugador reclamó" : "Plazo vencido"}
              </span>
            </div>
            <p className="text-xs text-[#5A5A5A]">{MOTIVO[a.motivo] ?? a.motivo}</p>
            <p className="text-xs">
              <strong>Dueño:</strong> {a.dueno_nombre ?? "—"}
              {a.dueno_celular && (
                <>
                  {" · "}
                  <a href={`https://wa.me/51${a.dueno_celular}`} target="_blank" rel="noopener noreferrer" className="text-[#6D28D9] underline">
                    {a.dueno_celular}
                  </a>
                </>
              )}
            </p>
            <p className="text-xs">
              <strong>Jugador:</strong> {a.jugador_nombre ?? "—"}
              {a.jugador_celular && /^9\d{8}$/.test(a.jugador_celular) && (
                <>
                  {" · "}
                  <a href={`https://wa.me/51${a.jugador_celular}`} target="_blank" rel="noopener noreferrer" className="text-[#6D28D9] underline">
                    {a.jugador_celular}
                  </a>
                </>
              )}
            </p>
            <p className="text-xs text-[#5A5A5A]">
              Plazo: {fecha(a.vence_en)}
              {a.devuelta_en && (
                <>
                  {" · "}El dueño la marcó el {fecha(a.devuelta_en)}
                  {a.operacion ? ` (op. ${a.operacion})` : ""}
                </>
              )}
              {a.reclamada_en && <> · Reclamó el {fecha(a.reclamada_en)}</>}
            </p>
            <button
              type="button"
              onClick={() => resolver(a)}
              disabled={ocupado === a.id}
              className="self-end rounded-lg bg-[#6D28D9] px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50"
            >
              Marcar resuelta
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
