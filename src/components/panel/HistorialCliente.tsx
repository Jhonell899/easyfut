"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { supabaseNavegador } from "@/lib/sesionNavegador";
import { useDialogo } from "@/components/ui/Dialogo";

/**
 * Datos del jugador de una reserva (migración 034): su celular SOLO si la reserva está
 * confirmada, la anotó el dueño o tiene devolución; y su historial en toda EasyFut
 * (sin mostrar el número) para saber si es confiable.
 */
export type Historial = {
  reserva_id: string;
  celular: string | null;
  pagadas: number;
  vencidas: number;
  canceladas: number;
  pagos_falsos?: number;
  bloqueado_por_mi: boolean;
  bloqueado_easyfut: boolean;
};

/**
 * Historial y celular (cuando corresponde) de cada reserva, por su id.
 * Recibe "id:estado": así, al confirmar una reserva se vuelve a pedir y aparece su celular.
 */
export function useHistorial(claves: (string | null | undefined)[]) {
  const [mapa, setMapa] = useState<Record<string, Historial>>({});
  const clave = [...new Set(claves.filter((x): x is string => !!x))].sort().join(",");
  // Última clave pedida: una respuesta vieja que llega tarde se ignora
  const pedida = useRef(clave);

  const recargar = useCallback(async () => {
    const supabase = supabaseNavegador();
    if (!supabase || !clave) return setMapa({});
    pedida.current = clave;
    const ids = [...new Set(clave.split(",").map((c) => c.split(":")[0]))];
    const { data, error } = await supabase.rpc("contactos_de_reservas", { p_ids: ids });
    if (pedida.current !== clave) return;
    // Si falla, se conserva lo que ya se veía
    if (error) return;
    const nuevo: Record<string, Historial> = {};
    for (const h of (data ?? []) as Historial[]) nuevo[h.reserva_id] = h;
    setMapa(nuevo);
  }, [clave]);

  useEffect(() => {
    recargar();
  }, [recargar]);

  return { mapa, recargar };
}

/** "⚠ 2 vencidas sin pagar" / "✓ 5 pagadas" / "Nuevo". */
export function InsigniaHistorial({ h }: { h?: Historial }) {
  if (!h) return null;
  const chips: { texto: string; clase: string }[] = [];
  if (h.bloqueado_easyfut) chips.push({ texto: "⛔ Bloqueado por EasyFut", clase: "bg-red-600 text-white" });
  if (h.bloqueado_por_mi) chips.push({ texto: "⛔ Bloqueado", clase: "bg-red-50 text-red-700" });
  if (h.pagos_falsos)
    chips.push({
      texto: `⚠ ${h.pagos_falsos} pago${h.pagos_falsos === 1 ? "" : "s"} falso${h.pagos_falsos === 1 ? "" : "s"}`,
      clase: "bg-red-50 text-red-700",
    });
  if (h.vencidas > 0)
    chips.push({
      texto: `⚠ ${h.vencidas} vencida${h.vencidas === 1 ? "" : "s"} sin pagar`,
      clase: h.vencidas >= 2 ? "bg-amber-100 text-amber-900" : "bg-amber-50 text-amber-800",
    });
  if (h.pagadas > 0)
    chips.push({ texto: `✓ ${h.pagadas} pagada${h.pagadas === 1 ? "" : "s"}`, clase: "bg-[#DCF5EA] text-[#0F7A55]" });
  if (!chips.length) chips.push({ texto: "Cliente nuevo", clase: "bg-[#F4F4F4] text-[#5A5A5A]" });

  return (
    <span className="mt-1 flex flex-wrap gap-1">
      {chips.map((c) => (
        <span key={c.texto} className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${c.clase}`}>
          {c.texto}
        </span>
      ))}
    </span>
  );
}

/** Bloquea o desbloquea en mis canchas al jugador de esta reserva (sin ver su número). */
export function BotonBloquear({
  reservaId,
  nombre,
  bloqueado,
  hayDatos = true,
  onCambio,
}: {
  reservaId: string;
  nombre?: string | null;
  bloqueado: boolean;
  /** Solo se muestra si la base tiene un celular válido para esa reserva */
  hayDatos?: boolean;
  onCambio: () => void;
}) {
  const [ocupado, setOcupado] = useState(false);
  const { confirmar, pedirTexto } = useDialogo();
  if (!hayDatos) return null;

  async function alternar() {
    const supabase = supabaseNavegador();
    if (!supabase) return;
    const quien = nombre ?? "este cliente";
    let hecho: boolean;
    if (!bloqueado) {
      const motivo = await pedirTexto({
        titulo: `¿Bloquear a ${quien}?`,
        mensaje: "Ya no podrá reservar en tus canchas.",
        campo: { etiqueta: "Motivo (opcional)", multilinea: true, max: 300 },
        peligro: true,
        boton: "Bloquear",
        accion: async (texto) => {
          setOcupado(true);
          const { error } = await supabase.rpc("bloquear_cliente_de_reserva", { p_reserva: reservaId, p_motivo: texto });
          setOcupado(false);
          if (!error) return null;
          return /does not exist|schema cache/i.test(error.message) ? "Esta opción todavía no está disponible. Inténtalo más tarde." : "No se pudo bloquear.";
        },
      });
      hecho = motivo !== null;
    } else {
      hecho = await confirmar({
        titulo: `¿Desbloquear a ${quien}?`,
        mensaje: "Podrá volver a reservar en tus canchas.",
        boton: "Desbloquear",
        accion: async () => {
          setOcupado(true);
          const { error } = await supabase.rpc("desbloquear_cliente_de_reserva", { p_reserva: reservaId });
          setOcupado(false);
          return error ? "No se pudo desbloquear. Inténtalo de nuevo." : null;
        },
      });
    }
    if (hecho) onCambio();
  }

  return (
    <button
      type="button"
      onClick={alternar}
      disabled={ocupado}
      className={`rounded-lg px-3 py-1.5 text-xs font-bold disabled:opacity-50 ${
        bloqueado ? "border border-[#E3E3E3] text-[#1B1B1B]" : "text-red-700 hover:bg-red-50"
      }`}
    >
      {bloqueado ? "Desbloquear" : "Bloquear cliente"}
    </button>
  );
}
