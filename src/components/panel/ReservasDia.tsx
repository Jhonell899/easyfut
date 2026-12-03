"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useCerrarConEscape } from "@/hooks/useCerrarConEscape";
import { supabaseNavegador } from "@/lib/sesionNavegador";
import WhatsappCliente from "@/components/panel/WhatsappCliente";
import CobrarEfectivo from "@/components/panel/CobrarEfectivo";
import CancelarConfirmada from "@/components/panel/CancelarConfirmada";
import { BotonBloquear, InsigniaHistorial, useHistorial } from "@/components/panel/HistorialCliente";
import AccionesPagoDueno from "@/components/panel/AccionesPagoDueno";
import { useDialogo } from "@/components/ui/Dialogo";
import { CLASE_TONO, etiquetaFase, fasePago, type ReservaPago } from "@/lib/estadoPago";
import { enlaceAvisoConfirmada } from "@/lib/avisos";
import { COLUMNAS_RESERVA } from "@/lib/columnasReserva";
import {
  aMinutos,
  diaSemana,
  fmtDuracion,
  fmtFecha,
  fmtMinutos,
  hoyLima,
  inicioDia,
  instante,
  soles,
  sumarDias,
} from "@/lib/horario";

type Franja = { dia_semana: number; hora_inicio: string; hora_fin: string; precio_hora: number };
type Reserva = ReservaPago & {
  id: string;
  codigo: string;
  estado: "pendiente" | "confirmada" | "cancelada" | "expirada" | "bloqueo" | "no_asistio";
  inicio: string;
  fin: string;
  monto: number;
  nombre_cliente: string | null;
  celular_cliente: string | null;
  nota: string | null;
  expira_en: string | null;
  pago_avisado_en?: string | null;
  /** Reserva hecha por un jugador en la app (null = la anotó el dueño) */
  cliente_id?: string | null;
  /** Cómo dijo que va a pagar (migración 026) */
  medio_pago?: string | null;
  /** El dueño confirmó si su celular tiene WhatsApp (migración 028) */
  whatsapp_cliente?: string | null;
  /** Pagada en efectivo con el código del jugador (migración 029) */
  pagado_en?: string | null;
};

const MEDIOS: Record<string, string> = { efectivo: "💵 Efectivo", yape: "📱 Yape", plin: "📲 Plin", banco: "🏦 Banco" };

/** El celular del jugador se ve cuando la reserva está confirmada (o si la anotó el propio dueño). */
const celularVisible = (r: Reserva) => r.estado === "confirmada" || r.estado === "no_asistio" || !r.cliente_id;

const ACTIVOS = ["pendiente", "confirmada", "bloqueo", "no_asistio"];
const INACTIVO: Record<string, string> = { cancelada: "Cancelada", expirada: "Vencida" };
const DIA = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];

/** Minutos desde la medianoche de Lima de un instante. */
function minutosLima(iso: string, fecha: string) {
  return Math.round((new Date(iso).getTime() - inicioDia(fecha).getTime()) / 60000);
}

const hora = (iso: string) => fmtFecha(iso, { hour: "2-digit", minute: "2-digit", hour12: false });

export type Nuevo = { ini: number; precioHora: number; finFranja: number };

export default function ReservasDia({
  canchaId,
  canchaNombre,
  duracionTurno,
  franjas,
}: {
  canchaId: string;
  canchaNombre: string;
  duracionTurno: number;
  franjas: Franja[];
}) {
  const hoy = hoyLima();
  const [desde, setDesde] = useState(hoy);
  const [fecha, setFecha] = useState(hoy);
  const [reservas, setReservas] = useState<Reserva[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [recarga, setRecarga] = useState(0);
  const [nuevo, setNuevo] = useState<Nuevo | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const { confirmar } = useDialogo();

  // Último día pedido: si el dueño cambia rápido de día, una respuesta vieja se ignora
  const pedido = useRef("");
  const cargar = useCallback(async () => {
    const supabase = supabaseNavegador();
    if (!supabase) return;
    const clave = `${canchaId}|${fecha}`;
    pedido.current = clave;
    setError(null);
    const { data, error } = await supabase
      .from("reservas")
      .select(COLUMNAS_RESERVA)
      .eq("cancha_id", canchaId)
      .gte("inicio", inicioDia(fecha).toISOString())
      .lt("inicio", inicioDia(sumarDias(fecha, 1)).toISOString())
      .order("inicio");
    if (pedido.current !== clave) return;
    // Si falla, se avisa y se conserva lo que ya se veía (no se muestra el día vacío)
    if (error) return setError("No pudimos cargar las reservas. Revisa tu conexión y vuelve a intentar.");
    setReservas((data ?? []) as unknown as Reserva[]);
  }, [canchaId, fecha]);

  useEffect(() => {
    setReservas(null);
    cargar();
  }, [cargar, recarga]);

  // En vivo: nuevas reservas y avisos de pago aparecen sin recargar
  useEffect(() => {
    const supabase = supabaseNavegador();
    const canal = supabase
      ?.channel(`reservas-${canchaId}-${Math.random().toString(36).slice(2)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "reservas", filter: `cancha_id=eq.${canchaId}` }, () => cargar())
      .subscribe();
    return () => {
      if (canal) supabase?.removeChannel(canal);
    };
  }, [canchaId, cargar]);

  // Turnos del día según el horario; los ocupados se reemplazan por su reserva
  const franjasDia = useMemo(
    () =>
      franjas
        .filter((f) => f.dia_semana === diaSemana(fecha))
        .map((f) => ({ ini: aMinutos(f.hora_inicio), fin: aMinutos(f.hora_fin) || 1440, precio: Number(f.precio_hora) })),
    [franjas, fecha]
  );

  const activas = (reservas ?? []).filter((r) => ACTIVOS.includes(r.estado));
  const { mapa: historial, recargar: recargarHistorial } = useHistorial((reservas ?? []).map((r) => `${r.id}:${r.estado}`));
  const inactivas = (reservas ?? []).filter((r) => !ACTIVOS.includes(r.estado));
  // La hora avanza sola: "vencida", "Pasó" y "Libre" se actualizan con el panel abierto
  const [ahora, setAhora] = useState(() => Date.now());
  useEffect(() => {
    // Cada segundo: los plazos de pago (revisión, diferencia) corren en minutos y segundos
    const t = setInterval(() => setAhora(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const filas = useMemo(() => {
    type Fila = { tipo: "libre"; ini: number; fin: number; precio: number; finFranja: number } | { tipo: "reserva"; r: Reserva; ini: number };
    const lista: Fila[] = activas.map((r) => ({ tipo: "reserva" as const, r, ini: minutosLima(r.inicio, fecha) }));
    for (const f of franjasDia) {
      for (let t = f.ini; t + duracionTurno <= f.fin; t += duracionTurno) {
        const choca = activas.some((r) => minutosLima(r.inicio, fecha) < t + duracionTurno && minutosLima(r.fin, fecha) > t);
        if (!choca)
          lista.push({
            tipo: "libre",
            ini: t,
            fin: t + duracionTurno,
            precio: f.precio,
            finFranja: Math.min(f.fin, ...activas.map((r) => minutosLima(r.inicio, fecha)).filter((m) => m >= t + duracionTurno)),
          });
      }
    }
    return lista.sort((a, b) => a.ini - b.ini);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reservas, franjasDia, duracionTurno, fecha]);

  const confirmado = activas.filter((r) => r.estado === "confirmada").reduce((s, r) => s + Number(r.monto), 0);
  const porCobrar = activas.filter((r) => r.estado === "pendiente").reduce((s, r) => s + Number(r.monto), 0);

  // Solo reservas que anotó el dueño (las de jugadores van por AccionesPagoDueno o CancelarConfirmada)
  async function cambiarEstado(r: Reserva, estado: "confirmada" | "cancelada") {
    if (
      estado === "cancelada" &&
      !(await confirmar({
        titulo: `¿Cancelar la reserva de ${r.nombre_cliente ?? "este horario"}?`,
        mensaje: "El horario quedará libre.",
        peligro: true,
        boton: "Cancelar reserva",
      }))
    )
      return;
    setError(null);
    const supabase = supabaseNavegador();
    if (!supabase) return;
    setOcupado(r.id);
    // .select("id"): si la base no dejó cambiar nada, no hay error pero tampoco filas
    const { data, error } = await supabase.from("reservas").update({ estado, expira_en: null }).eq("id", r.id).select("id");
    setOcupado(null);
    if (error)
      return setError(
        /reserva_vencida/.test(error.message)
          ? "Esa reserva venció: el cliente no avisó el pago a tiempo."
          : "No se pudo actualizar la reserva."
      );
    if (!data?.length) return setError("No se aplicó el cambio: tu sesión puede haber vencido o la reserva cambió. Recarga la página.");
    setRecarga((n) => n + 1);
  }

  // El jugador no llegó. En efectivo (migración 029): falta al jugador y se devuelve el S/ 1
  async function marcarNoAsistio(r: Reserva) {
    const quien = r.nombre_cliente ?? "el jugador";
    const texto =
      r.medio_pago === "efectivo" && r.cliente_id
        ? `¿Marcar que ${quien} no se presentó? Recibe una falta en su cuenta y se te devuelve el S/ 1 de esta reserva.`
        : `¿Marcar que ${quien} no se presentó?`;
    // (Si el jugador dice que sí fue, EasyFut lo revisa: migración 035)
    if (!(await confirmar({ titulo: "¿No se presentó?", mensaje: texto, peligro: true, boton: "No se presentó" }))) return;
    setError(null);
    const supabase = supabaseNavegador();
    if (!supabase) return;
    setOcupado(r.id);
    const { error } = await supabase.rpc("marcar_no_asistio", { p_codigo: r.codigo });
    setOcupado(null);
    if (error)
      return setError(
        /no_aplica/.test(error.message)
          ? "Solo se puede marcar cuando el partido ya empezó."
          : /ya_revisada/.test(error.message)
            ? "EasyFut ya revisó esta reserva: no se puede volver a marcar."
          : /ya_pagada/.test(error.message)
            ? "Esta reserva ya está pagada: el jugador sí vino."
          : /marcar_no_asistio|does not exist|schema cache/i.test(error.message)
            ? "Esta opción todavía no está disponible. Inténtalo más tarde."
            : "No se pudo marcar."
      );
    setRecarga((n) => n + 1);
  }

  async function quitarBloqueo(r: Reserva) {
    const supabase = supabaseNavegador();
    if (!supabase) return;
    setOcupado(r.id);
    const { data, error } = await supabase.from("reservas").delete().eq("id", r.id).select("id");
    setOcupado(null);
    if (error) return setError("No se pudo quitar el bloqueo.");
    if (!data?.length) return setError("No se aplicó el cambio: tu sesión puede haber vencido o la reserva cambió. Recarga la página.");
    setRecarga((n) => n + 1);
  }

  const dias = Array.from({ length: 7 }, (_, i) => sumarDias(desde, i));

  return (
    <div className="flex flex-col gap-3">
      {/* Selector de día */}
      <div className="rounded-2xl bg-white p-3 shadow-sm">
        <div className="mb-2 flex items-center justify-between">
          <button type="button" onClick={() => setDesde(sumarDias(desde, -7))} className="min-h-[40px] min-w-[40px] rounded-lg px-2 py-1 text-[#6D28D9]" aria-label="Semana anterior">
            ‹
          </button>
          <span className="text-sm font-bold first-letter:uppercase">
            {fmtFecha(instante(fecha, 720), { weekday: "long", day: "numeric", month: "long" })}
          </span>
          <button type="button" onClick={() => setDesde(sumarDias(desde, 7))} className="min-h-[40px] min-w-[40px] rounded-lg px-2 py-1 text-[#6D28D9]" aria-label="Semana siguiente">
            ›
          </button>
        </div>
        <div className="grid grid-cols-7 gap-1">
          {dias.map((d) => {
            const sel = d === fecha;
            return (
              <button
                key={d}
                type="button"
                onClick={() => setFecha(d)}
                className={`flex flex-col items-center rounded-xl py-1.5 text-xs ${
                  sel ? "bg-[#6D28D9] font-bold text-white" : d === hoy ? "bg-[#EDE9FE] text-[#6D28D9]" : "text-[#1B1B1B]"
                }`}
              >
                <span>{d === hoy ? "Hoy" : DIA[diaSemana(d)]}</span>
                <span className="text-base font-bold">{Number(d.slice(8))}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Resumen del día */}
      <div className="grid grid-cols-3 gap-2 text-center">
        <Dato valor={String(activas.filter((r) => r.estado !== "bloqueo").length)} etiqueta="Reservas" />
        <Dato valor={soles(confirmado)} etiqueta="Cobrado" />
        <Dato valor={soles(porCobrar)} etiqueta="Por cobrar" resaltar={porCobrar > 0} />
      </div>

      {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700" role="alert">{error}</p>}

      {reservas === null ? (
        <div className="h-40 animate-pulse rounded-2xl bg-white" />
      ) : filas.length === 0 ? (
        <p className="rounded-2xl bg-white p-4 text-sm text-[#5A5A5A]">
          Este día la cancha está cerrada. Puedes abrirlo en la pestaña Horarios.
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {filas.map((f) => {
            if (f.tipo === "libre") {
              const paso = instante(fecha, f.ini).getTime() < ahora;
              return (
                <li key={`l${f.ini}`} className={`flex items-center gap-3 rounded-xl border border-dashed border-[#D5DED9] bg-white/60 px-3 py-2.5 text-sm ${paso ? "opacity-50" : ""}`}>
                  <span className="w-24 font-bold tabular-nums">
                    {fmtMinutos(f.ini)}–{fmtMinutos(f.fin)}
                  </span>
                  <span className="flex-1 text-[#6B7280]">{paso ? "Pasó" : "Libre"}</span>
                  {!paso && (
                    <button
                      type="button"
                      onClick={() => setNuevo({ ini: f.ini, precioHora: f.precio, finFranja: f.finFranja })}
                      className="rounded-lg bg-[#EDE9FE] px-3 py-1.5 text-xs font-bold text-[#6D28D9]"
                    >
                      + Agregar
                    </button>
                  )}
                </li>
              );
            }
            const r = f.r;
            // Qué pasa con el pago (sin aviso, avisado, en revisión, reclamo…; migración 038)
            const etiqueta = etiquetaFase(fasePago(r, ahora), "dueno");
            // El celular solo llega de la base cuando corresponde (migración 034)
            const celular = historial[r.id]?.celular ?? null;
            return (
              <li key={r.id} className="flex flex-col gap-2 rounded-xl bg-white p-3 text-sm shadow-sm">
                <div className="flex items-start gap-3">
                  <span className="w-24 font-bold tabular-nums">
                    {hora(r.inicio)}–{hora(r.fin)}
                  </span>
                  <div className="min-w-0 flex-1">
                    {r.estado === "bloqueo" ? (
                      <p className="font-medium text-[#5A5A5A]">Bloqueado{r.nota ? ` · ${r.nota}` : ""}</p>
                    ) : (
                      <>
                        <p className="truncate font-bold">{r.nombre_cliente}</p>
                        <p className="text-xs text-[#5A5A5A]">
                          {!celularVisible(r) ? (
                            <span title="Se ve cuando confirmas la reserva">Celular al confirmar</span>
                          ) : celular ? (
                            <a href={`https://wa.me/51${celular}`} target="_blank" rel="noopener noreferrer" className="text-[#6D28D9] underline-offset-2 hover:underline">
                              WhatsApp {celular}
                            </a>
                          ) : null}{" "}
                          · {soles(r.monto)} · #{r.codigo}
                          {r.medio_pago && MEDIOS[r.medio_pago] && (
                            <span className="ml-1 rounded-full bg-[#F5F3FF] px-1.5 py-0.5 font-bold text-[#5B21B6]">{MEDIOS[r.medio_pago]}</span>
                          )}
                          {r.pagado_en && (
                            <span className="ml-1 rounded-full bg-[#DCF5EA] px-1.5 py-0.5 font-bold text-[#0F7A55]">✓ Pagada</span>
                          )}
                        </p>
                        {r.nota && <p className="text-xs text-[#5A5A5A]">{r.nota}</p>}
                        {/* Reserva de un jugador ya confirmada: el dueño dice si su número tiene WhatsApp */}
                        {r.cliente_id && (r.estado === "confirmada" || r.estado === "no_asistio") && (
                          <WhatsappCliente reservaId={r.id} valor={r.whatsapp_cliente} />
                        )}
                        <InsigniaHistorial h={historial[r.id]} />
                      </>
                    )}
                  </div>
                  {r.estado === "bloqueo" ? (
                    <span className="shrink-0 rounded-full bg-[#F4F4F4] px-2 py-0.5 text-[11px] font-bold text-[#5A5A5A]">Bloqueo</span>
                  ) : (
                    <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold ${CLASE_TONO[etiqueta.tono]}`}>
                      {etiqueta.texto}
                    </span>
                  )}
                </div>
                {r.estado === "pendiente" ? (
                  <AccionesPagoDueno
                    r={r}
                    ahora={ahora}
                    tamano="sm"
                    onHecho={() => setRecarga((n) => n + 1)}
                    izquierda={
                      <span className="mr-auto">
                        <BotonBloquear
                          reservaId={r.id}
                          hayDatos={!!historial[r.id]}
                          nombre={r.nombre_cliente}
                          bloqueado={!!historial[r.id]?.bloqueado_por_mi}
                          onCambio={recargarHistorial}
                        />
                      </span>
                    }
                  />
                ) : (
                <div className="flex flex-wrap justify-end gap-2">
                  {r.estado !== "bloqueo" && (
                    <span className="mr-auto">
                      <BotonBloquear
                        reservaId={r.id}
                        hayDatos={!!historial[r.id]}
                        nombre={r.nombre_cliente}
                        bloqueado={!!historial[r.id]?.bloqueado_por_mi}
                        onCambio={recargarHistorial}
                      />
                    </span>
                  )}
                  {r.estado === "confirmada" && (
                    <>
                      {r.medio_pago === "efectivo" && r.cliente_id && !r.pagado_en && (
                        <CobrarEfectivo codigo={r.codigo} onPagada={() => setRecarga((n) => n + 1)} />
                      )}
                      {new Date(r.inicio).getTime() <= ahora && !r.pagado_en && (
                        <Accion onClick={() => marcarNoAsistio(r)} disabled={ocupado === r.id}>
                          No se presentó
                        </Accion>
                      )}
                      {/* Reserva de un jugador: se cancela anotando la devolución (migración 030) */}
                      {r.cliente_id ? (
                        new Date(r.inicio).getTime() > ahora && (
                          <CancelarConfirmada
                            codigo={r.codigo}
                            nombre={r.nombre_cliente}
                            onHecho={() => setRecarga((n) => n + 1)}
                          />
                        )
                      ) : (
                        <Accion onClick={() => cambiarEstado(r, "cancelada")} disabled={ocupado === r.id}>
                          Cancelar
                        </Accion>
                      )}
                      {r.cliente_id && (
                        <a
                          href={`/r/${r.codigo}#reporte`}
                          className="rounded-lg border border-[#E3E3E3] px-3 py-1.5 text-xs font-bold text-[#5A5A5A]"
                        >
                          Reportar
                        </a>
                      )}
                      {enlaceAvisoConfirmada({ ...r, celular_cliente: celular }, canchaNombre) && (
                        <a
                          href={enlaceAvisoConfirmada({ ...r, celular_cliente: celular }, canchaNombre)!}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="rounded-lg bg-[#25D366] px-3 py-1.5 text-xs font-bold text-white"
                        >
                          Avisar al cliente
                        </a>
                      )}
                    </>
                  )}
                  {r.estado === "bloqueo" && (
                    <Accion onClick={() => quitarBloqueo(r)} disabled={ocupado === r.id}>
                      Quitar bloqueo
                    </Accion>
                  )}
                </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {inactivas.length > 0 && (
        <details className="rounded-2xl bg-white p-3 text-sm shadow-sm">
          <summary className="cursor-pointer font-bold text-[#5A5A5A]">Canceladas y vencidas ({inactivas.length})</summary>
          <ul className="mt-2 divide-y divide-[#EFEFEF]">
            {inactivas.map((r) => (
              <li key={r.id} className="flex justify-between gap-3 py-2 text-[#5A5A5A]">
                <span>
                  {hora(r.inicio)}–{hora(r.fin)} · {r.nombre_cliente}
                </span>
                <span>{r.pago_tardio || r.pago_rechazado_en ? etiquetaFase(fasePago(r, ahora), "dueno").texto : (INACTIVO[r.estado] ?? r.estado)}</span>
              </li>
            ))}
          </ul>
        </details>
      )}

      {nuevo && (
        <NuevaReserva
          canchaId={canchaId}
          fecha={fecha}
          duracionTurno={duracionTurno}
          datos={nuevo}
          onCerrar={() => setNuevo(null)}
          onCreada={() => {
            setNuevo(null);
            setRecarga((n) => n + 1);
          }}
        />
      )}
    </div>
  );
}

function Dato({ valor, etiqueta, resaltar }: { valor: string; etiqueta: string; resaltar?: boolean }) {
  return (
    <div className="rounded-2xl bg-white p-2.5 shadow-sm">
      <p className={`text-base font-extrabold ${resaltar ? "text-amber-600" : "text-[#1B1B1B]"}`}>{valor}</p>
      <p className="text-xs text-[#5A5A5A]">{etiqueta}</p>
    </div>
  );
}

function Accion({
  principal,
  children,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { principal?: boolean }) {
  return (
    <button
      type="button"
      {...props}
      className={`rounded-lg px-3 py-1.5 text-xs font-bold disabled:opacity-50 ${
        principal ? "bg-[#6D28D9] text-white" : "border border-[#E3E3E3] text-[#1B1B1B]"
      }`}
    >
      {children}
    </button>
  );
}

// ---------------------------------------------------------------------------
// Hoja para registrar una reserva presencial o bloquear un horario

export function NuevaReserva({
  canchaId,
  fecha,
  duracionTurno,
  datos,
  onCerrar,
  onCreada,
}: {
  canchaId: string;
  fecha: string;
  duracionTurno: number;
  datos: Nuevo;
  onCerrar: () => void;
  onCreada: () => void;
}) {
  const [tipo, setTipo] = useState<"presencial" | "bloqueo">("presencial");
  const maxTurnos = Math.max(1, Math.floor((datos.finFranja - datos.ini) / duracionTurno));
  const [turnos, setTurnos] = useState(1);
  const [nombre, setNombre] = useState("");
  const [celular, setCelular] = useState("");
  const [nota, setNota] = useState("");
  const minutos = turnos * duracionTurno;
  const sugerido = Math.round(datos.precioHora * minutos * 100 / 60) / 100;
  const [monto, setMonto] = useState(String(sugerido));
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => setMonto(String(Math.round(datos.precioHora * turnos * duracionTurno * 100 / 60) / 100)), [turnos, datos.precioHora, duracionTurno]);

  async function guardar(e: React.FormEvent) {
    e.preventDefault();
    const supabase = supabaseNavegador();
    if (!supabase) return;
    if (tipo === "presencial" && nombre.trim().length < 2) return setError("Escribe el nombre de quien reserva.");
    setGuardando(true);
    setError(null);
    const { error } = await supabase.from("reservas").insert({
      cancha_id: canchaId,
      inicio: instante(fecha, datos.ini).toISOString(),
      fin: instante(fecha, datos.ini + minutos).toISOString(),
      estado: tipo === "bloqueo" ? "bloqueo" : "confirmada",
      nombre_cliente: tipo === "bloqueo" ? null : nombre.trim(),
      celular_cliente: tipo === "bloqueo" ? null : celular.replace(/\D/g, "") || "-",
      monto: tipo === "bloqueo" ? 0 : Number(monto) || 0,
      nota: nota.trim() || null,
    });
    setGuardando(false);
    if (error) {
      return setError(error.code === "23P01" ? "Ese horario ya está ocupado. Elige menos tiempo." : "No se pudo guardar. Inténtalo de nuevo.");
    }
    onCreada();
  }

  useCerrarConEscape(onCerrar);
  return (
    <div className="fixed inset-0 z-20 flex items-end justify-center bg-black/40 sm:items-center" onClick={onCerrar}>
      <form
        onSubmit={guardar}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="titulo-nueva-reserva"
        className="flex w-full max-w-md flex-col gap-4 rounded-t-3xl bg-white p-5 sm:rounded-3xl"
      >
        <div className="flex items-start justify-between">
          <div>
            <h3 id="titulo-nueva-reserva" className="text-lg font-bold">Agregar a las {fmtMinutos(datos.ini)}</h3>
            <p className="text-sm text-[#5A5A5A] first-letter:uppercase">
              {fmtFecha(instante(fecha, 720), { weekday: "long", day: "numeric", month: "long" })}
            </p>
          </div>
          <button type="button" onClick={onCerrar} className="min-h-[40px] min-w-[40px] p-1 text-[#6B7280]" aria-label="Cerrar">
            ✕
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2 rounded-xl bg-[#F1EFF8] p-1">
          {(["presencial", "bloqueo"] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTipo(t)}
              className={`rounded-lg py-2 text-sm font-bold ${tipo === t ? "bg-white text-[#6D28D9] shadow-sm" : "text-[#5A5A5A]"}`}
            >
              {t === "presencial" ? "Reserva presencial" : "Bloquear horario"}
            </button>
          ))}
        </div>

        <label className="flex flex-col gap-1.5 text-sm font-medium">
          Duración
          <select
            value={turnos}
            onChange={(e) => setTurnos(Number(e.target.value))}
            className="rounded-xl border border-[#E3E3E3] bg-white px-3 py-3 text-base font-normal"
          >
            {Array.from({ length: Math.min(maxTurnos, 8) }, (_, i) => i + 1).map((n) => (
              <option key={n} value={n}>
                {fmtDuracion(n * duracionTurno)} (hasta las {fmtMinutos(datos.ini + n * duracionTurno)})
              </option>
            ))}
          </select>
        </label>

        {tipo === "presencial" ? (
          <>
            <div className="grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-1.5 text-sm font-medium">
                Nombre
                <input value={nombre} onChange={(e) => setNombre(e.target.value)} className="rounded-xl border border-[#E3E3E3] px-3 py-3 text-base font-normal" />
              </label>
              <label className="flex flex-col gap-1.5 text-sm font-medium">
                Celular
                <input inputMode="numeric" value={celular} onChange={(e) => setCelular(e.target.value)} placeholder="Opcional" className="rounded-xl border border-[#E3E3E3] px-3 py-3 text-base font-normal" />
              </label>
            </div>
            <label className="flex flex-col gap-1.5 text-sm font-medium">
              Monto cobrado (S/)
              <input inputMode="decimal" value={monto} onChange={(e) => setMonto(e.target.value.replace(/[^\d.]/g, ""))} className="rounded-xl border border-[#E3E3E3] px-3 py-3 text-base font-normal" />
            </label>
          </>
        ) : (
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            Motivo (opcional)
            <input value={nota} onChange={(e) => setNota(e.target.value)} placeholder="Ej. mantenimiento, torneo" className="rounded-xl border border-[#E3E3E3] px-3 py-3 text-base font-normal" />
          </label>
        )}

        {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700" role="alert">{error}</p>}

        <button type="submit" disabled={guardando} className="rounded-xl bg-[#6D28D9] py-3 font-bold text-white disabled:opacity-50">
          {guardando ? "Guardando…" : tipo === "presencial" ? "Guardar reserva (pagada)" : "Bloquear horario"}
        </button>
      </form>
    </div>
  );
}
