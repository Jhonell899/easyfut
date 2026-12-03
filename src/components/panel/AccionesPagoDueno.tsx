"use client";

import { useState, type ReactNode } from "react";
import { supabaseNavegador } from "@/lib/sesionNavegador";
import { avisarPaso, type PasoAviso } from "@/lib/avisosPush";
import { mensajeErrorPago } from "@/lib/erroresPago";
import { diferencia, fasePago, mmss, validarMontoRecibido, type ReservaPago } from "@/lib/estadoPago";
import { fmtFecha, soles } from "@/lib/horario";
import { useDialogo, type DatoDialogo } from "@/components/ui/Dialogo";

export type ReservaDueno = ReservaPago & {
  id: string;
  codigo: string;
  fin: string;
  nombre_cliente: string | null;
  cliente_id?: string | null;
};

const MEDIO: Record<string, string> = { efectivo: "Efectivo", yape: "Yape", plin: "Plin", banco: "Banco" };
const hora = (ms: number | string) => fmtFecha(new Date(ms), { hour: "2-digit", minute: "2-digit", hour12: false });

/** "hasta las 19:30" o, si falta menos de una hora, "12:04" que corre */
function plazo(hasta: number, ahora: number) {
  return hasta - ahora < 3_600_000 ? `${mmss(hasta - ahora)} (hasta las ${hora(hasta)})` : `hasta las ${hora(hasta)}`;
}

const TAMANOS = {
  sm: "rounded-lg px-3 py-1.5 text-xs",
  md: "rounded-xl px-3 py-2.5 text-sm",
  lg: "rounded-xl px-3 py-3 text-sm",
};

/**
 * Lo que el dueño ve y puede hacer con el pago de una reserva de jugador (migración 038):
 * confirmar, "No me llegó" (30 min en revisión), "Llegó otro monto", "Deshacer",
 * "Sigue sin llegar" (lo decide EasyFut) y el pago tardío. Lo usan Pendientes en vivo,
 * Reservas del día y la Agenda.
 */
export default function AccionesPagoDueno({
  r,
  ahora,
  onHecho,
  tamano = "md",
  soloLectura = false,
  conAccionesSinAviso = true,
  izquierda,
}: {
  r: ReservaDueno;
  ahora: number;
  onHecho: () => void;
  tamano?: "sm" | "md" | "lg";
  /** El admin mirando la agenda de un dueño: solo información */
  soloLectura?: boolean;
  /** Mostrar "Cancelar" y "Confirmar" aunque el jugador todavía no avise que pagó */
  conAccionesSinAviso?: boolean;
  /** Algo a la izquierda de los botones (por ejemplo, bloquear al cliente) */
  izquierda?: ReactNode;
}) {
  const { confirmar, pedirTexto } = useDialogo();
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const f = fasePago(r, ahora);
  const nombre = r.nombre_cliente?.trim() || "El jugador";
  const efectivo = r.medio_pago === "efectivo";
  const monto = Number(r.monto);

  const datos: DatoDialogo[] = [
    { etiqueta: "Monto", valor: soles(monto) },
    { etiqueta: "Jugador", valor: nombre },
    {
      etiqueta: "Partido",
      valor: `${fmtFecha(r.inicio, { weekday: "short", day: "numeric", month: "short" })} · ${hora(r.inicio)}`,
    },
    ...(r.medio_pago ? [{ etiqueta: "Medio", valor: MEDIO[r.medio_pago] ?? r.medio_pago }] : []),
    ...(r.operacion_pago ? [{ etiqueta: "N° de operación", valor: r.operacion_pago, mono: true }] : []),
    { etiqueta: "Código", valor: r.codigo, mono: true },
  ];

  async function rpc(nombreRpc: string, args: Record<string, unknown>): Promise<string | null> {
    const supabase = supabaseNavegador();
    if (!supabase) return "Falta configurar la conexión con la base.";
    const { error } = await supabase.rpc(nombreRpc, args);
    return error ? mensajeErrorPago(error.message, "dueno") : null;
  }

  // Cancelar una reserva sin aviso de pago o rechazar una en efectivo (sin marca de pago falso)
  async function cancelarDirecto(): Promise<string | null> {
    const supabase = supabaseNavegador();
    if (!supabase) return "Falta configurar la conexión con la base.";
    const { data, error } = await supabase
      .from("reservas")
      .update({ estado: "cancelada", expira_en: null })
      .eq("id", r.id)
      .select("id");
    if (error) return mensajeErrorPago(error.message, "dueno", "No se pudo actualizar la reserva.");
    if (!data?.length) return "No se aplicó el cambio: tu sesión puede haber vencido o la reserva cambió. Recarga la página.";
    return null;
  }

  function listo(paso?: PasoAviso) {
    if (paso) avisarPaso(r.codigo, paso);
    onHecho();
  }

  async function confirmarPago() {
    const ok = await confirmar({
      titulo: efectivo ? `¿Confirmar la reserva de ${nombre}?` : `¿Te llegó el pago de ${nombre}?`,
      mensaje: efectivo
        ? "Le separas el horario y pagará al llegar. Se descuenta 1 crédito de tu saldo."
        : "Revisa que el pago esté en tu cuenta. Al confirmar se descuenta 1 crédito de tu saldo y se abre el chat con el jugador.",
      datos,
      boton: efectivo ? "Confirmar reserva" : "Sí, me llegó · Confirmar",
      accion: () => rpc("confirmar_pago", { p_codigo: r.codigo }),
    });
    if (ok) listo("confirmada");
  }

  async function noMeLlego() {
    const ok = await confirmar({
      titulo: `¿No te llegó el pago de ${nombre}?`,
      mensaje: (
        <>
          La reserva <strong>no se cancela todavía</strong>: {nombre} tendrá 30 minutos para mostrarte su pago. Si no
          responde o te da la razón, se cancela y cuenta como pago falso. Mientras tanto puedes deshacerlo.
        </>
      ),
      datos,
      peligro: true,
      boton: "No me llegó",
      accion: () => rpc("rechazar_pago", { p_codigo: r.codigo }),
    });
    if (ok) listo("rechazo");
  }

  async function sigueSinLlegar() {
    const ok = await confirmar({
      titulo: "¿Sigue sin llegarte?",
      mensaje:
        "EasyFut revisará el caso con los dos. Si el jugador demuestra que pagó, la reserva se confirma (o le devuelves el 100 %) y cuenta en tus métricas.",
      datos,
      peligro: true,
      boton: "Sigue sin llegar · Que lo vea EasyFut",
      accion: () => rpc("rechazar_pago", { p_codigo: r.codigo }),
    });
    if (ok) listo("disputa");
  }

  async function otroMonto() {
    const valor = await pedirTexto({
      titulo: "¿Cuánto te llegó?",
      mensaje: `${nombre} tendrá 15 minutos para pagarte la diferencia. Si no la paga, se cancela y le devuelves lo que llegó.`,
      campo: {
        etiqueta: "Monto que te llegó (S/)",
        placeholder: `Menos de ${soles(monto)}`,
        inputMode: "decimal",
        requerido: true,
        validar: (v) => validarMontoRecibido(v, monto).error,
        vistaPrevia: (v) => {
          const x = validarMontoRecibido(v, monto).valor;
          return x ? `Falta ${soles(diferencia(monto, x))}` : null;
        },
      },
      boton: "Avisar al jugador",
      accion: (v) => rpc("pago_incompleto", { p_codigo: r.codigo, p_recibido: validarMontoRecibido(v, monto).valor }),
    });
    if (valor !== null) listo("monto");
  }

  async function cancelarSinAviso() {
    const ok = await confirmar({
      titulo: efectivo && r.pago_avisado_en ? `¿Rechazar la reserva en efectivo de ${nombre}?` : `¿Cancelar la reserva de ${nombre}?`,
      mensaje: "El horario quedará libre para otros jugadores.",
      peligro: true,
      boton: efectivo && r.pago_avisado_en ? "Rechazar" : "Cancelar reserva",
      cancelar: "Volver",
      accion: cancelarDirecto,
    });
    if (ok) listo();
  }

  async function pagoTardio(llego: boolean) {
    const ok = await confirmar(
      llego
        ? {
            titulo: "¿Te llegó el pago?",
            mensaje: `Le devuelves ${soles(monto)} a ${nombre} en 48 horas: queda anotado en tus devoluciones.`,
            datos,
            boton: "Sí me llegó · Lo devolveré",
            accion: () => rpc("responder_pago_tardio", { p_codigo: r.codigo, p_llego: true }),
          }
        : {
            titulo: "¿No te llegó ningún pago?",
            mensaje: `${nombre} podrá reportarlo a EasyFut si tiene su constancia.`,
            datos,
            peligro: true,
            boton: "No me llegó",
            accion: () => rpc("responder_pago_tardio", { p_codigo: r.codigo, p_llego: false }),
          }
    );
    if (ok) listo();
  }

  // Sin ventana: se puede volver a marcar si hace falta
  async function directo(nombreRpc: "deshacer_rechazo" | "cerrar_vencidas") {
    const supabase = supabaseNavegador();
    if (!supabase) return setError("Falta configurar la conexión con la base.");
    setOcupado(true);
    setError(null);
    const { data, error: e } = await supabase.rpc(nombreRpc, { p_codigo: r.codigo });
    setOcupado(false);
    if (e) return setError(mensajeErrorPago(e.message, "dueno"));
    // cerrar_vencidas dice cuántas cerró: 0 = el plazo todavía no vence o la reserva ya cambió
    if (nombreRpc === "cerrar_vencidas" && Number(data) === 0) {
      setError("El plazo todavía no vence o la reserva ya cambió. Recarga la página.");
      return onHecho();
    }
    listo();
  }

  const boton = (texto: string, onClick: () => void, principal = false) => (
    <button
      key={texto}
      type="button"
      onClick={onClick}
      disabled={ocupado || soloLectura}
      className={`${TAMANOS[tamano]} font-bold disabled:opacity-50 ${
        principal ? "flex-[2] bg-[#6D28D9] text-white" : "flex-1 border border-[#E3E3E3] bg-white text-[#1B1B1B]"
      }`}
    >
      {texto}
    </button>
  );

  let info: ReactNode = null;
  let botones: ReactNode[] = [];
  const caja = "rounded-xl px-3 py-2 text-xs";
  const busca = (
    <>
      Busca en tu {r.medio_pago && MEDIO[r.medio_pago] && !efectivo ? MEDIO[r.medio_pago] : "Yape, Plin o banco"} un pago de{" "}
      <strong>{soles(monto)}</strong> con el mensaje <strong className="font-mono">{r.codigo}</strong>
      {r.operacion_pago && (
        <>
          {" "}
          · N° de operación <strong className="font-mono">{r.operacion_pago}</strong>
        </>
      )}
      .
    </>
  );

  switch (f.fase) {
    case "por_pagar":
      info = (
        <p className="text-xs text-[#5A5A5A]">
          {nombre} aún no avisa que pagó{f.vence ? ` (le quedan ${mmss(f.vence - ahora)})` : ""}. Si lo hace, aparecerá
          aquí al instante.
        </p>
      );
      if (conAccionesSinAviso) botones = [boton("Cancelar", cancelarSinAviso), boton("Confirmar pago", confirmarPago, true)];
      break;
    case "efectivo_esperando":
      info = (
        <p className={`${caja} bg-[#F5F3FF] text-[#4C1D95]`}>
          Te pagará <strong>{soles(monto)}</strong> en efectivo al llegar. Confirma para separarle el horario (se descuenta 1
          crédito). En la cancha cobra y escribe el <strong>código de pago</strong> que te dicta; si no viene, márcalo
          &quot;No se presentó&quot; y se te devuelve el crédito.
        </p>
      );
      botones = [boton("Rechazar", cancelarSinAviso), boton("Confirmar reserva", confirmarPago, true)];
      break;
    case "esperando_dueno":
      info = (
        <div className={`${caja} flex flex-col gap-1 ${f.atrasado ? "bg-red-50 text-red-800" : "bg-[#F5F3FF] text-[#4C1D95]"}`}>
          {f.diferencia && (
            <p>
              <strong>{nombre} avisó que pagó la diferencia</strong> (antes te llegó {soles(Number(r.monto_recibido ?? 0))}).
            </p>
          )}
          <p>{busca}</p>
          {f.responderAntes &&
            (f.atrasado ? (
              <p className="font-bold">
                Pasó tu plazo para responder: {nombre} sigue esperando y EasyFut ya fue avisado.
              </p>
            ) : (
              <p>Responde {plazo(f.responderAntes, ahora)}.</p>
            ))}
        </div>
      );
      botones = [
        boton("No me llegó", noMeLlego),
        ...(f.diferencia ? [] : [boton("Llegó otro monto", otroMonto)]),
        boton("Sí me llegó", confirmarPago, true),
      ];
      break;
    case "en_revision":
      info = (
        <p className={`${caja} bg-amber-50 text-amber-900`}>
          Marcaste que no te llegó. {nombre} tiene {plazo(f.hasta, ahora)} para mostrarte su pago. Si te equivocaste, toca{" "}
          <strong>Deshacer</strong>.
        </p>
      );
      botones = [boton(ocupado ? "Deshaciendo…" : "Deshacer", () => directo("deshacer_rechazo")), boton("Sí llegó · Confirmar", confirmarPago, true)];
      break;
    case "revision_vencida":
      info = (
        <p className={`${caja} bg-red-50 text-red-800`}>
          {nombre} no respondió a tiempo: la reserva se cancela y cuenta como pago falso.
        </p>
      );
      botones = [boton("Liberar horario", () => directo("cerrar_vencidas")), boton("Sí llegó · Confirmar", confirmarPago, true)];
      break;
    case "reclamado":
      info = (
        <div className={`${caja} flex flex-col gap-1 bg-amber-50 text-amber-900`}>
          <p>
            <strong>{nombre} dice que sí pagó.</strong>
            {r.operacion_pago && (
              <>
                {" "}
                N° de operación <strong className="font-mono">{r.operacion_pago}</strong>.
              </>
            )}
          </p>
          {r.reclamo_nota && <p className="italic">«{r.reclamo_nota}»</p>}
          <p>Búscalo de nuevo en tu cuenta{f.responderAntes ? ` y responde ${plazo(f.responderAntes, ahora)}` : ""}.</p>
        </div>
      );
      botones = [boton("Sigue sin llegar", sigueSinLlegar), boton("Sí llegó · Confirmar", confirmarPago, true)];
      break;
    case "en_easyfut":
      info = (
        <p className={`${caja} bg-[#F5F3FF] text-[#4C1D95]`}>
          EasyFut está revisando este pago con los dos. Si lo encuentras, todavía puedes confirmarlo.
        </p>
      );
      botones = [boton("Sí llegó · Confirmar", confirmarPago, true)];
      break;
    case "monto_incompleto":
      info = (
        <p className={`${caja} bg-amber-50 text-amber-900`}>
          Te llegó {soles(f.recibido)}; falta <strong>{soles(f.falta)}</strong>. {nombre} tiene {plazo(f.vence, ahora)} para
          pagarla. Si no lo hace, se cancela y le devuelves lo que llegó.
        </p>
      );
      botones = [boton("Confirmar igual", confirmarPago, true)];
      break;
    case "diferencia_vencida":
      info = (
        <p className={`${caja} bg-[#F4F4F4] text-[#5A5A5A]`}>
          {nombre} no completó el pago a tiempo: se cancela y le devuelves {soles(Number(r.monto_recibido ?? 0))}.
        </p>
      );
      botones = [boton("Liberar horario", () => directo("cerrar_vencidas")), boton("Confirmar igual", confirmarPago, true)];
      break;
    case "vencida":
    case "efectivo_vencida":
      if (r.estado === "pendiente") botones = [boton("Liberar horario", () => directo("cerrar_vencidas"))];
      break;
    case "pago_tardio":
      if (f.respuesta === "esperando") {
        info = (
          <p className={`${caja} bg-amber-50 text-amber-900`}>
            {nombre} avisó que pagó {soles(monto)} cuando el horario ya no estaba
            {r.operacion_pago ? ` (N° de operación ${r.operacion_pago})` : ""}. ¿Te llegó? Si llegó, se lo devuelves.
          </p>
        );
        botones = [boton("No me llegó", () => pagoTardio(false)), boton("Sí llegó · Lo devolveré", () => pagoTardio(true), true)];
      } else if (f.respuesta === "llego") {
        info = (
          <p className={`${caja} bg-[#F5F3FF] text-[#4C1D95]`}>
            Devuélvele {soles(monto)} a {nombre}: está en tus devoluciones (48 horas).
          </p>
        );
      }
      break;
  }

  if (!info && botones.length === 0 && !izquierda) return null;
  return (
    <div className="flex flex-col gap-2">
      {info}
      {error && (
        <p className="rounded-xl bg-red-50 p-2 text-xs text-red-700" role="alert">
          {error}
        </p>
      )}
      {(botones.length > 0 || izquierda) && (
        <div className="flex flex-wrap items-center gap-2">
          {izquierda}
          {!soloLectura && botones}
        </div>
      )}
    </div>
  );
}
