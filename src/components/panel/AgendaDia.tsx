"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useCerrarConEscape } from "@/hooks/useCerrarConEscape";
import { supabaseNavegador } from "@/lib/sesionNavegador";
import CobrarEfectivo from "@/components/panel/CobrarEfectivo";
import CancelarConfirmada from "@/components/panel/CancelarConfirmada";
import WhatsappCliente from "@/components/panel/WhatsappCliente";
import BuscarJugadorDueno from "@/components/panel/BuscarJugadorDueno";
import { aMinutos, diaSemana, fmtFecha, fmtMinutos, hoyLima, inicioDia, instante, soles, sumarDias } from "@/lib/horario";
import { NuevaReserva, type Nuevo } from "@/components/panel/ReservasDia";
import { BotonBloquear, InsigniaHistorial, useHistorial } from "@/components/panel/HistorialCliente";
import AccionesPagoDueno from "@/components/panel/AccionesPagoDueno";
import { useDialogo } from "@/components/ui/Dialogo";
import { enlaceAvisoConfirmada } from "@/lib/avisos";
import { COLUMNAS_RESERVA } from "@/lib/columnasReserva";
import { etiquetaFase, fasePago, type ReservaPago, type TonoFase } from "@/lib/estadoPago";

type Franja = { dia_semana: number; hora_inicio: string; hora_fin: string; precio_hora: number };
type Cancha = { id: string; nombre: string; duracion_turno_min: number; activa: boolean; franjas: Franja[] };
type Reserva = ReservaPago & {
  id: string;
  codigo: string;
  cancha_id: string;
  estado: "pendiente" | "confirmada" | "cancelada" | "expirada" | "bloqueo" | "no_asistio";
  inicio: string;
  fin: string;
  monto: number;
  nombre_cliente: string | null;
  celular_cliente: string | null;
  nota: string | null;
  expira_en: string | null;
  pago_avisado_en: string | null;
  cliente_id?: string | null;
  whatsapp_cliente?: string | null;
  pagado_en?: string | null; // migración 029: pagada en efectivo con el código del jugador
};

const MEDIOS: Record<string, string> = { efectivo: "💵 Efectivo", yape: "📱 Yape", plin: "📲 Plin", banco: "🏦 Banco" };

const PX_MIN = 1.1; // alto en píxeles por minuto (1 h ≈ 66 px)
const DIA = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];
const hora = (iso: string) => fmtFecha(iso, { hour: "2-digit", minute: "2-digit", hour12: false });

/**
 * Agenda de un día con TODAS las canchas de un dueño: una columna por cancha.
 * La usan el dueño (puede bloquear clientes y responder pagos) y el administrador (solo mira).
 */
export default function AgendaDia({
  duenoId,
  puedeBloquearClientes,
  soloLectura = false,
}: {
  duenoId: string;
  puedeBloquearClientes: boolean;
  /** El administrador mirando la agenda de un dueño: sin botones de pago */
  soloLectura?: boolean;
}) {
  const hoy = hoyLima();
  const [desde, setDesde] = useState(hoy);
  const [fecha, setFecha] = useState(hoy);
  const [canchas, setCanchas] = useState<Cancha[] | null>(null);
  const [reservas, setReservas] = useState<Reserva[] | null>(null);
  const [ahora, setAhora] = useState<number | null>(null);
  const [nuevo, setNuevo] = useState<(Nuevo & { cancha: Cancha }) | null>(null);
  // Se guarda el id: la hoja muestra siempre la reserva al día (si se borra, se cierra)
  const [detalleId, setDetalleId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setAhora(Date.now());
    const t = setInterval(() => setAhora(Date.now()), 30000);
    return () => clearInterval(t);
  }, []);

  // Canchas del dueño con sus horarios
  useEffect(() => {
    supabaseNavegador()
      ?.from("canchas")
      .select("id, nombre, duracion_turno_min, activa, franjas:tarifas_horarias(dia_semana, hora_inicio, hora_fin, precio_hora)")
      .eq("dueno_id", duenoId)
      .order("created_at")
      .then(({ data, error }) => {
        if (error) return setError("No pudimos cargar tus canchas. Revisa tu conexión y recarga la página.");
        setCanchas((data ?? []) as Cancha[]);
      });
  }, [duenoId]);

  // Reservas del día de todas sus canchas
  const detalle = (reservas ?? []).find((x) => x.id === detalleId) ?? null;
  const pedido = useRef("");
  const ultimoCierre = useRef(0);
  const cargar = useCallback(async () => {
    const supabase = supabaseNavegador();
    if (!supabase) return;
    // Lo que ya venció se cierra con su resultado (migración 038), como mucho cada 20 s
    if (!soloLectura && Date.now() - ultimoCierre.current > 20_000) {
      ultimoCierre.current = Date.now();
      const { error: errorCierre } = await supabase.rpc("cerrar_vencidas");
      if (errorCierre && !/does not exist|schema cache|Could not find/i.test(errorCierre.message))
        console.warn("No se pudieron cerrar las reservas vencidas:", errorCierre.message);
    }
    // Último día pedido: si el dueño cambia rápido de día, una respuesta vieja se ignora
    const clave = `${duenoId}|${fecha}`;
    pedido.current = clave;
    const { data, error } = await supabase
      .from("reservas")
      .select(`${COLUMNAS_RESERVA}, canchas!inner(dueno_id)`)
      .eq("canchas.dueno_id", duenoId)
      .in("estado", ["pendiente", "confirmada", "bloqueo"])
      .gte("inicio", inicioDia(fecha).toISOString())
      .lt("inicio", inicioDia(sumarDias(fecha, 1)).toISOString())
      .order("inicio");
    if (pedido.current !== clave) return;
    // Si falla, se avisa y se conserva lo que ya se veía (no se muestra la agenda vacía)
    if (error) return setError("No pudimos cargar las reservas. Revisa tu conexión y vuelve a intentar.");
    setError(null);
    setReservas((data ?? []) as unknown as Reserva[]);
  }, [duenoId, fecha, soloLectura]);

  useEffect(() => {
    setReservas(null);
    cargar();
  }, [cargar]);

  // En vivo: cualquier cambio en las reservas recarga la agenda
  useEffect(() => {
    const supabase = supabaseNavegador();
    const canal = supabase
      // Nombre único: si la agenda se vuelve a montar rápido, no reutiliza un canal que se está cerrando
      ?.channel(`agenda-${duenoId}-${Math.random().toString(36).slice(2)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "reservas" }, () => cargar())
      .subscribe();
    return () => {
      if (canal) supabase?.removeChannel(canal);
    };
  }, [duenoId, cargar]);

  // Reservas que siguen vigentes (una pendiente vencida sin aviso ya no ocupa)
  const vigentes = useMemo(
    () =>
      (reservas ?? []).filter(
        (r) => !(r.estado === "pendiente" && r.expira_en && ahora && new Date(r.expira_en).getTime() < ahora)
      ),
    [reservas, ahora]
  );

  const minutos = (iso: string) => Math.round((new Date(iso).getTime() - inicioDia(fecha).getTime()) / 60000);
  const dow = diaSemana(fecha);

  // Rango de horas a dibujar: desde la primera apertura hasta el último cierre del día
  const rango = useMemo(() => {
    const inicios: number[] = [];
    const finales: number[] = [];
    for (const c of canchas ?? [])
      for (const f of c.franjas.filter((f) => f.dia_semana === dow)) {
        inicios.push(aMinutos(f.hora_inicio));
        finales.push(aMinutos(f.hora_fin) || 1440);
      }
    for (const r of vigentes) {
      inicios.push(minutos(r.inicio));
      finales.push(minutos(r.fin));
    }
    if (!inicios.length) return null;
    return { ini: Math.floor(Math.min(...inicios) / 60) * 60, fin: Math.ceil(Math.max(...finales) / 60) * 60 };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canchas, vigentes, dow, fecha]);

  const historial = useHistorial(vigentes.map((r) => `${r.id}:${r.estado}`));

  const pagadas = vigentes.filter((r) => r.estado === "confirmada");
  const porCobrar = vigentes.filter((r) => r.estado === "pendiente");
  const dias = Array.from({ length: 7 }, (_, i) => sumarDias(desde, i));

  return (
    <div className="flex flex-col gap-3">
      {/* Día */}
      <div className="rounded-2xl bg-white p-3 shadow-sm">
        <div className="mb-2 flex items-center justify-between">
          <button type="button" onClick={() => setDesde(sumarDias(desde, -7))} className="rounded-lg px-2 py-1 text-[#6D28D9]" aria-label="Semana anterior">
            ‹
          </button>
          <span className="text-sm font-bold first-letter:uppercase">
            {fmtFecha(instante(fecha, 720), { weekday: "long", day: "numeric", month: "long" })}
          </span>
          <button type="button" onClick={() => setDesde(sumarDias(desde, 7))} className="rounded-lg px-2 py-1 text-[#6D28D9]" aria-label="Semana siguiente">
            ›
          </button>
        </div>
        <div className="grid grid-cols-7 gap-1">
          {dias.map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => setFecha(d)}
              className={`flex flex-col items-center rounded-xl py-1.5 text-xs ${
                d === fecha ? "bg-[#6D28D9] font-bold text-white" : d === hoy ? "bg-[#EDE9FE] text-[#6D28D9]" : "text-[#1B1B1B]"
              }`}
            >
              <span>{d === hoy ? "Hoy" : DIA[diaSemana(d)]}</span>
              <span className="text-base font-bold">{Number(d.slice(8))}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Resumen */}
      <div className="grid grid-cols-3 gap-2 text-center">
        <Dato valor={String(vigentes.filter((r) => r.estado !== "bloqueo").length)} etiqueta="Reservas" />
        <Dato valor={soles(pagadas.reduce((s, r) => s + Number(r.monto), 0))} etiqueta="Cobrado" />
        <Dato valor={soles(porCobrar.reduce((s, r) => s + Number(r.monto), 0))} etiqueta="Por cobrar" resaltar={porCobrar.length > 0} />
      </div>

      <Leyenda />

      {error && (
        <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700" role="alert">
          {error}
        </p>
      )}

      {canchas === null || reservas === null ? (
        <div className="h-72 animate-pulse rounded-2xl bg-white" />
      ) : canchas.length === 0 ? (
        <p className="rounded-2xl bg-white p-4 text-sm text-[#5A5A5A]">Aún no hay canchas publicadas.</p>
      ) : !rango ? (
        <p className="rounded-2xl bg-white p-4 text-sm text-[#5A5A5A]">Este día todas las canchas están cerradas.</p>
      ) : (
        <div className="overflow-x-auto rounded-2xl bg-white p-2 shadow-sm">
          <div className="flex min-w-max">
            {/* Eje de horas */}
            <div className="sticky left-0 z-[1] w-12 shrink-0 bg-white pt-10">
              <div className="relative" style={{ height: (rango.fin - rango.ini) * PX_MIN }}>
                {Array.from({ length: (rango.fin - rango.ini) / 60 + 1 }, (_, i) => rango.ini + i * 60).map((m) => (
                  <span key={m} className="absolute -translate-y-1/2 text-[11px] tabular-nums text-[#6B7280]" style={{ top: (m - rango.ini) * PX_MIN }}>
                    {fmtMinutos(m)}
                  </span>
                ))}
              </div>
            </div>

            {/* Una columna por cancha */}
            {canchas.map((c) => {
              const franjas = c.franjas
                .filter((f) => f.dia_semana === dow)
                .map((f) => ({ ini: aMinutos(f.hora_inicio), fin: aMinutos(f.hora_fin) || 1440, precio: Number(f.precio_hora) }));
              const suyas = vigentes.filter((r) => r.cancha_id === c.id);
              const libres: { ini: number; fin: number; precio: number; finFranja: number }[] = [];
              for (const f of franjas)
                for (let t = f.ini; t + c.duracion_turno_min <= f.fin; t += c.duracion_turno_min) {
                  const fin = t + c.duracion_turno_min;
                  if (!suyas.some((r) => minutos(r.inicio) < fin && minutos(r.fin) > t))
                    libres.push({
                      ini: t,
                      fin,
                      precio: f.precio,
                      // hasta el cierre o hasta la siguiente reserva, lo que llegue primero
                      finFranja: Math.min(f.fin, ...suyas.map((r) => minutos(r.inicio)).filter((m) => m >= fin)),
                    });
                }

              return (
                <div key={c.id} className="w-36 shrink-0 border-l border-[#EFEFEF] px-1">
                  <div className="flex h-10 flex-col justify-center px-1">
                    <p className="truncate text-sm font-bold" title={c.nombre}>
                      {c.nombre}
                    </p>
                    {!c.activa && <p className="text-[10px] text-[#6B7280]">Pausada</p>}
                  </div>
                  <div
                    className="relative"
                    style={{
                      height: (rango.fin - rango.ini) * PX_MIN,
                      backgroundImage: `repeating-linear-gradient(to bottom, #F2F2F2 0 1px, transparent 1px ${60 * PX_MIN}px)`,
                    }}
                  >
                    {/* Fuera de horario */}
                    {franjas.length === 0 && (
                      <p className="absolute inset-x-0 top-4 text-center text-xs text-[#6B7280]">Cerrada</p>
                    )}

                    {libres.map((l) => {
                      const paso = ahora !== null && instante(fecha, l.ini).getTime() < ahora;
                      return (
                        <button
                          key={`l${l.ini}`}
                          type="button"
                          disabled={paso}
                          onClick={() => setNuevo({ ini: l.ini, precioHora: l.precio, finFranja: l.finFranja, cancha: c })}
                          className="absolute inset-x-0.5 flex flex-col items-start justify-center rounded-lg border border-dashed border-[#CFDCD5] px-2 text-left text-[11px] text-[#5A5A5A] hover:border-[#6D28D9] hover:bg-[#F5F3FF] disabled:border-transparent disabled:bg-[#FAFAFA] disabled:text-[#C4C4C4]"
                          style={{ top: (l.ini - rango.ini) * PX_MIN + 1, height: (l.fin - l.ini) * PX_MIN - 2 }}
                        >
                          <span className="font-bold">{fmtMinutos(l.ini)}</span>
                          {!paso && <span>Libre · {soles(l.precio * (c.duracion_turno_min / 60))}</span>}
                        </button>
                      );
                    })}

                    {suyas.map((r) => {
                      const ini = minutos(r.inicio);
                      const fin = minutos(r.fin);
                      const estilo = estiloReserva(r, ahora ?? Date.now());
                      return (
                        <button
                          key={r.id}
                          type="button"
                          onClick={() => setDetalleId(r.id)}
                          className={`absolute inset-x-0.5 overflow-hidden rounded-lg px-2 py-1 text-left text-[11px] shadow-sm ${estilo.clase}`}
                          style={{ top: (ini - rango.ini) * PX_MIN + 1, height: Math.max(24, (fin - ini) * PX_MIN - 2) }}
                        >
                          <span className="block font-bold">
                            {hora(r.inicio)}–{hora(r.fin)}
                          </span>
                          <span className="block truncate">{r.estado === "bloqueo" ? r.nota ?? "Bloqueado" : r.nombre_cliente}</span>
                          <span className="block truncate opacity-80">{estilo.texto}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {nuevo && (
        <NuevaReserva
          canchaId={nuevo.cancha.id}
          fecha={fecha}
          duracionTurno={nuevo.cancha.duracion_turno_min}
          datos={nuevo}
          onCerrar={() => setNuevo(null)}
          onCreada={() => {
            setNuevo(null);
            cargar();
          }}
        />
      )}

      {detalle && (
        <DetalleReserva
          r={detalle}
          cancha={canchas?.find((c) => c.id === detalle.cancha_id)?.nombre ?? ""}
          historial={historial}
          puedeBloquearClientes={puedeBloquearClientes}
          soloLectura={soloLectura}
          onCerrar={() => setDetalleId(null)}
          onCambio={() => {
            setDetalleId(null);
            cargar();
          }}
        />
      )}
    </div>
  );
}

// Color del bloque en la agenda según lo que pasa con el pago (migración 038)
const BLOQUE: Record<TonoFase, string> = {
  amarillo: "bg-amber-100 text-amber-900",
  morado: "bg-[#18A058] text-white ring-2 ring-[#C4B5FD]",
  rojo: "bg-red-600 text-white",
  verde: "bg-[#0F7A55] text-white",
  gris: "bg-[#E8E8E8] text-[#5A5A5A]",
};

function estiloReserva(r: Reserva, ahora: number): { texto: string; clase: string } {
  if (r.estado === "bloqueo") return { texto: "Bloqueado", clase: BLOQUE.gris };
  if (r.estado === "confirmada") {
    // En efectivo se cobra en la cancha: no está pagada hasta que el dueño escribe el código
    if (r.medio_pago === "efectivo" && !r.pagado_en)
      return { texto: `Efectivo · cobra ${soles(r.monto)}`, clase: "bg-[#0F7A55]/80 text-white" };
    return { texto: `Pagada · ${soles(r.monto)}`, clase: BLOQUE.verde };
  }
  const e = etiquetaFase(fasePago(r, ahora), "dueno");
  return { texto: e.texto, clase: BLOQUE[e.tono] };
}

function Leyenda() {
  const items = [
    { texto: "Libre", clase: "border border-dashed border-[#CFDCD5] bg-white" },
    { texto: "Esperando pago", clase: "bg-amber-100" },
    { texto: "Por confirmar", clase: "bg-[#18A058]" },
    { texto: "Responde ya", clase: "bg-red-600" },
    { texto: "Pagada", clase: "bg-[#0F7A55]" },
    { texto: "Bloqueado", clase: "bg-[#E8E8E8]" },
  ];
  return (
    <div className="flex flex-wrap gap-x-3 gap-y-1 px-1 text-[11px] text-[#5A5A5A]">
      {items.map((i) => (
        <span key={i.texto} className="flex items-center gap-1">
          <span className={`h-3 w-3 rounded ${i.clase}`} aria-hidden="true" />
          {i.texto}
        </span>
      ))}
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

// ---------------------------------------------------------------------------
// Hoja con el detalle de una reserva y sus acciones

function DetalleReserva({
  r,
  cancha,
  historial,
  puedeBloquearClientes,
  soloLectura,
  onCerrar,
  onCambio,
}: {
  r: Reserva;
  cancha: string;
  historial: ReturnType<typeof useHistorial>;
  puedeBloquearClientes: boolean;
  soloLectura: boolean;
  onCerrar: () => void;
  onCambio: () => void;
}) {
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { confirmar } = useDialogo();
  // Reloj propio: los plazos del pago corren en minutos y segundos
  const [ahora, setAhora] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setAhora(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const h = historial.mapa[r.id];
  // El celular solo llega de la base cuando corresponde (migración 034)
  const celular = h?.celular ?? null;

  // Solo reservas que anotó el dueño (las de jugadores van por AccionesPagoDueno o CancelarConfirmada)
  async function cancelarPropia() {
    if (
      !(await confirmar({
        titulo: `¿Cancelar la reserva de ${r.nombre_cliente ?? "este horario"}?`,
        mensaje: "El horario quedará libre.",
        peligro: true,
        boton: "Cancelar reserva",
      }))
    )
      return;
    const supabase = supabaseNavegador();
    if (!supabase) return setError("Falta configurar la conexión con la base.");
    setError(null);
    setOcupado(true);
    const { data, error } = await supabase.from("reservas").update({ estado: "cancelada", expira_en: null }).eq("id", r.id).select("id");
    setOcupado(false);
    if (error) return setError("No se pudo cancelar la reserva.");
    if (!data?.length) return setError("No se aplicó el cambio: tu sesión puede haber vencido o la reserva cambió. Recarga la página.");
    onCambio();
  }

  async function quitarBloqueo() {
    const supabase = supabaseNavegador();
    if (!supabase) return setError("Falta configurar la conexión con la base.");
    setError(null);
    setOcupado(true);
    const { data, error } = await supabase.from("reservas").delete().eq("id", r.id).select("id");
    setOcupado(false);
    if (error) return setError("No se pudo quitar el bloqueo.");
    if (!data?.length) return setError("No se aplicó el cambio: tu sesión puede haber vencido o la reserva cambió. Recarga la página.");
    onCambio();
  }

  useCerrarConEscape(onCerrar);
  const estilo = estiloReserva(r, ahora);
  return (
    <div className="fixed inset-0 z-20 flex items-end justify-center bg-black/40 sm:items-center" onClick={onCerrar}>
      <div
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="titulo-detalle-reserva"
        className="flex max-h-[92dvh] w-full max-w-md flex-col gap-4 overflow-y-auto rounded-t-3xl bg-white p-5 sm:rounded-3xl"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${estilo.clase}`}>{estilo.texto}</span>
            <h3 id="titulo-detalle-reserva" className="mt-2 text-lg font-bold">
              {r.estado === "bloqueo" ? "Horario bloqueado" : r.nombre_cliente}
            </h3>
            <p className="text-sm text-[#5A5A5A] first-letter:uppercase">
              {cancha} · {fmtFecha(r.inicio, { weekday: "long", day: "numeric", month: "short" })} · {hora(r.inicio)}–{hora(r.fin)}
            </p>
          </div>
          <button type="button" onClick={onCerrar} className="min-h-[40px] min-w-[40px] p-1 text-[#6B7280]" aria-label="Cerrar">
            ✕
          </button>
        </div>

        {r.estado !== "bloqueo" && (
          <div className="flex flex-col gap-1 text-sm">
            {/* El celular del jugador se ve al confirmar (o si la reserva la anotó el dueño) */}
            {r.cliente_id && r.estado !== "confirmada" && r.estado !== "no_asistio" ? (
              <p className="text-xs text-[#6B7280]">Su celular aparece cuando confirmas la reserva.</p>
            ) : celular && (
              <a
                href={`https://wa.me/51${celular}`}
                target="_blank"
                rel="noopener noreferrer"
                className="font-bold text-[#128C4A] underline-offset-2 hover:underline"
              >
                WhatsApp +51 {celular}
              </a>
            )}
            <p className="text-[#5A5A5A]">
              {soles(r.monto)} · Código #{r.codigo}
              {r.medio_pago && MEDIOS[r.medio_pago] && <> · {MEDIOS[r.medio_pago]}</>}
              {r.pagado_en && <strong className="text-[#0F7A55]"> · ✓ Pagada</strong>}
            </p>
            {r.cliente_id && (r.estado === "confirmada" || r.estado === "no_asistio") && (
              <WhatsappCliente reservaId={r.id} valor={r.whatsapp_cliente} />
            )}
            {r.estado === "confirmada" && r.medio_pago === "efectivo" && r.cliente_id && !r.pagado_en && (
              <CobrarEfectivo codigo={r.codigo} onPagada={onCambio} />
            )}
            {r.cliente_id && (r.estado === "confirmada" || r.estado === "no_asistio" || r.estado === "cancelada") && (
              <a href={`/r/${r.codigo}#reporte`} className="self-start text-xs font-bold text-[#6D28D9] underline-offset-2 hover:underline">
                Reportar a EasyFut
              </a>
            )}
            <InsigniaHistorial h={h} />
          </div>
        )}
        {r.nota && <p className="text-sm text-[#5A5A5A]">{r.nota}</p>}
        {/* «Falta un jugador» (043): solo en reservas confirmadas de un jugador con cuenta */}
        {!soloLectura && r.estado === "confirmada" && r.cliente_id && (
          <BuscarJugadorDueno reservaId={r.id} inicio={r.inicio} jugador={r.nombre_cliente} />
        )}
        {/* Pago de un jugador: confirmar, "No me llegó", otro monto, deshacer… (migración 038) */}
        {r.estado === "pendiente" && (
          <AccionesPagoDueno r={r} ahora={ahora} tamano="lg" soloLectura={soloLectura} onHecho={onCambio} />
        )}

        {error && (
          <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700" role="alert">
            {error}
          </p>
        )}

        {!soloLectura && (
        <div className="flex flex-wrap gap-2">
          {r.estado === "confirmada" && (
            <>
              {r.cliente_id ? (
                <CancelarConfirmada codigo={r.codigo} nombre={r.nombre_cliente} onHecho={onCambio} grande />
              ) : (
                <button type="button" disabled={ocupado} onClick={cancelarPropia} className="flex-1 rounded-xl border border-[#E3E3E3] py-3 font-bold disabled:opacity-50">
                  Cancelar reserva
                </button>
              )}
              {enlaceAvisoConfirmada({ ...r, celular_cliente: celular }, cancha) && (
                <a
                  href={enlaceAvisoConfirmada({ ...r, celular_cliente: celular }, cancha)!}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex-[2] rounded-xl bg-[#25D366] py-3 text-center font-bold text-white"
                >
                  Avisar al cliente
                </a>
              )}
            </>
          )}
          {r.estado === "bloqueo" && (
            <button type="button" disabled={ocupado} onClick={quitarBloqueo} className="flex-1 rounded-xl border border-[#E3E3E3] py-3 font-bold disabled:opacity-50">
              Quitar bloqueo
            </button>
          )}
        </div>
        )}
        {puedeBloquearClientes && r.estado !== "bloqueo" && (
          <div className="flex justify-end">
            <BotonBloquear
              reservaId={r.id}
              hayDatos={!!h}
              nombre={r.nombre_cliente}
              bloqueado={!!h?.bloqueado_por_mi}
              onCambio={historial.recargar}
            />
          </div>
        )}
      </div>
    </div>
  );
}
