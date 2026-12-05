"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { supabaseNavegador } from "@/lib/sesionNavegador";
import { BotonBloquear, InsigniaHistorial, useHistorial } from "@/components/panel/HistorialCliente";
import AccionesPagoDueno, { type ReservaDueno } from "@/components/panel/AccionesPagoDueno";
import { COLUMNAS_RESERVA } from "@/lib/columnasReserva";
import { CLASE_TONO, etiquetaFase, fasePago, prioridadDueno } from "@/lib/estadoPago";
import { fmtFecha, soles } from "@/lib/horario";
import { pitarAviso } from "@/lib/audio";

type Pendiente = ReservaDueno & { canchas: { id: string; nombre: string } | null };

const MEDIOS: Record<string, string> = { efectivo: "💵 Efectivo", yape: "📱 Yape", plin: "📲 Plin", banco: "🏦 Banco" };
const hora = (iso: string) => fmtFecha(iso, { hour: "2-digit", minute: "2-digit", hour12: false });

// Fases que se muestran aquí (las vencidas se cierran solas al cargar)
const VISIBLES = new Set([
  "por_pagar",
  "efectivo_esperando",
  "esperando_dueno",
  "en_revision",
  "revision_vencida",
  "reclamado",
  "en_easyfut",
  "monto_incompleto",
  "diferencia_vencida",
  "pago_tardio",
]);

/** Lo que merece un aviso: un pago avisado, un reclamo, la diferencia pagada o un pago tardío */
function novedad(r: Pendiente) {
  if (r.pago_tardio === "esperando") return `${r.id}:tardio:${r.pago_tardio_en}`;
  if (r.estado !== "pendiente" || !r.pago_avisado_en) return null;
  return `${r.id}:${r.pago_avisado_en}:${r.reclamo_en ?? ""}:${r.diferencia_avisada_en ?? ""}`;
}

/** Notificación del navegador con la app abierta. En Android "new Notification" no existe:
 *  se usa el service worker (y nunca rompe la lista si falla). */
async function notificar(titulo: string, cuerpo: string, etiqueta: string) {
  try {
    if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
    const reg = "serviceWorker" in navigator ? await navigator.serviceWorker.getRegistration("/sw.js") : undefined;
    if (reg) await reg.showNotification(titulo, { body: cuerpo, tag: etiqueta, icon: "/iconos/192" });
    else new Notification(titulo, { body: cuerpo, tag: etiqueta });
  } catch {}
}

/**
 * Reservas que esperan al dueño, en vivo: aparecen al instante cuando un cliente reserva,
 * avisa "Ya pagué", responde un "No me llegó" o paga la diferencia, con sonido y aviso.
 */
export default function PendientesEnVivo({ duenoId, puedeBloquear = true }: { duenoId: string; puedeBloquear?: boolean }) {
  const [lista, setLista] = useState<Pendiente[] | null>(null);
  const [ahora, setAhora] = useState<number | null>(null);
  // La última carga falló: se avisa y se conserva la lista anterior (sin falsas alarmas)
  const [falloCarga, setFalloCarga] = useState(false);
  const vistas = useRef<Set<string> | null>(null);
  const ultimoCierre = useRef(0);
  const { mapa: historial, recargar: recargarHistorial } = useHistorial((lista ?? []).map((r) => r.id));

  const cargar = useCallback(async () => {
    const supabase = supabaseNavegador();
    if (!supabase) return;
    // Lo que ya venció se cierra con su resultado (sin reloj en el servidor; migración 038)
    if (Date.now() - ultimoCierre.current > 20_000) {
      ultimoCierre.current = Date.now();
      const { error: errorCierre } = await supabase.rpc("cerrar_vencidas");
      if (errorCierre && !/does not exist|schema cache|Could not find/i.test(errorCierre.message))
        console.warn("No se pudieron cerrar las reservas vencidas:", errorCierre.message);
    }
    const ahoraIso = new Date().toISOString();
    const { data, error: errorCarga } = await supabase
      .from("reservas")
      .select(`${COLUMNAS_RESERVA}, canchas!inner(id, nombre, dueno_id)`)
      .eq("canchas.dueno_id", duenoId)
      .or(`and(estado.eq.pendiente,fin.gte."${ahoraIso}"),pago_tardio.eq.esperando`)
      .order("inicio", { ascending: true })
      .limit(40);
    if (errorCarga) return setFalloCarga(true);
    setFalloCarga(false);
    const nuevas = (data ?? []) as unknown as Pendiente[];
    setLista(nuevas);

    // Aviso solo por lo que aparece después de abrir el panel
    const claves = new Set(nuevas.map(novedad).filter((c): c is string => !!c));
    const antes = vistas.current;
    vistas.current = claves;
    if (!antes) return;
    const recien = nuevas.filter((r) => {
      const c = novedad(r);
      return c && !antes.has(c);
    });
    if (recien.length === 0) return;
    pitarAviso();
    for (const r of recien) {
      const titulo = r.pago_tardio
        ? "💸 Pago que llegó tarde"
        : r.reclamo_en
          ? "🔁 Dice que sí pagó"
          : r.diferencia_avisada_en
            ? "💸 Pagó la diferencia"
            : r.medio_pago === "efectivo"
              ? "💵 Reserva en efectivo por confirmar"
              : "💸 Pago por confirmar";
      void notificar(titulo, `${r.nombre_cliente ?? "Jugador"} · ${soles(Number(r.monto))} · ${r.canchas?.nombre} ${hora(r.inicio)}`, `reserva-${r.codigo}`);
    }
  }, [duenoId]);

  useEffect(() => {
    setAhora(Date.now());
    cargar();
    const reloj = setInterval(() => setAhora(Date.now()), 1000);
    const respaldo = setInterval(cargar, 30000); // por si se corta la conexión en vivo

    const supabase = supabaseNavegador();
    // Nombre único: si el panel se vuelve a montar rápido, no reutiliza un canal que se está cerrando
    const canal = supabase
      ?.channel(`pendientes-${duenoId}-${Math.random().toString(36).slice(2)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "reservas" }, () => cargar())
      .subscribe();

    return () => {
      clearInterval(reloj);
      clearInterval(respaldo);
      if (canal) supabase?.removeChannel(canal);
    };
  }, [cargar, duenoId]);

  if (!lista || ahora === null) return null;

  const visibles = lista
    .map((r) => ({ r, f: fasePago(r, ahora) }))
    .filter(({ f }) => VISIBLES.has(f.fase) && !(f.fase === "pago_tardio" && f.respuesta !== "esperando"))
    .sort((a, b) => prioridadDueno(a.f) - prioridadDueno(b.f) || a.r.inicio.localeCompare(b.r.inicio));
  // Contador del título (idea de Alonso): cuántas ya avisaron que pagaron, o cuántas hay
  const conAvisoTotal = visibles.filter(({ r, f }) => !!r.pago_avisado_en || f.fase === "pago_tardio").length;

  return (
    <section className="flex flex-col gap-2" aria-labelledby="titulo-por-confirmar">
      <h2 id="titulo-por-confirmar" className="flex items-center gap-2 font-bold">
        <span className="relative flex h-2.5 w-2.5" aria-hidden="true">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#18A058] opacity-75" />
          <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-[#18A058]" />
        </span>
        Por confirmar
        {visibles.length > 0 && (
          <span className="rounded-full bg-[#EDE9FE] px-2 py-0.5 text-xs font-extrabold text-[#6D28D9]">
            {conAvisoTotal > 0 ? `${conAvisoTotal} con aviso` : visibles.length}
          </span>
        )}
      </h2>

      {falloCarga && (
        <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs font-bold text-amber-900" role="alert">
          No pudimos actualizar las reservas por confirmar. Revisa tu conexión; seguimos intentando.
        </p>
      )}
      {visibles.length === 0 ? (
        <p className="rounded-2xl bg-white p-4 text-sm text-[#5A5A5A]">
          Nada pendiente. Cuando un cliente reserve o avise que pagó, aparecerá aquí al instante.
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {visibles.map(({ r, f }) => {
            const etiqueta = etiquetaFase(f, "dueno");
            const urgente = f.fase === "reclamado" || (f.fase === "esperando_dueno" && f.atrasado);
            const conAviso = !!r.pago_avisado_en || f.fase === "pago_tardio";
            return (
              <li
                key={r.id}
                className={`flex flex-col gap-3 rounded-2xl p-4 text-sm shadow-sm ${
                  urgente ? "border-2 border-red-400 bg-white" : conAviso ? "border-2 border-[#18A058] bg-white" : "bg-white/70"
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-bold">
                      {r.nombre_cliente} · {soles(Number(r.monto))}
                      {r.medio_pago && MEDIOS[r.medio_pago] && (
                        <span className="ml-1.5 rounded-full bg-[#F5F3FF] px-1.5 py-0.5 text-[11px] font-bold text-[#5B21B6]">
                          {MEDIOS[r.medio_pago]}
                        </span>
                      )}
                    </p>
                    <p className="text-[#5A5A5A] first-letter:uppercase">
                      {fmtFecha(r.inicio, { weekday: "short", day: "numeric", month: "short" })} · {hora(r.inicio)}–{hora(r.fin)}
                    </p>
                    <Link href={`/panel/c/${r.canchas?.id}`} className="text-xs text-[#6B7280] hover:underline">
                      {r.canchas?.nombre} · #{r.codigo}
                    </Link>
                    <InsigniaHistorial h={historial[r.id]} />
                  </div>
                  <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-bold ${CLASE_TONO[etiqueta.tono]}`}>
                    {etiqueta.texto}
                  </span>
                </div>
                <AccionesPagoDueno
                  r={r}
                  ahora={ahora}
                  onHecho={cargar}
                  conAccionesSinAviso={false}
                  izquierda={
                    puedeBloquear && conAviso ? (
                      <BotonBloquear
                        reservaId={r.id}
                        hayDatos={!!historial[r.id]}
                        nombre={r.nombre_cliente}
                        bloqueado={!!historial[r.id]?.bloqueado_por_mi}
                        onCambio={recargarHistorial}
                      />
                    ) : undefined
                  }
                />
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
