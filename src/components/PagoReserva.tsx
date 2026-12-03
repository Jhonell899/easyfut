"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { supabaseNavegador } from "@/lib/sesionNavegador";
import { avisarAlDueno, avisarPaso } from "@/lib/avisosPush";
import { pagosDe } from "@/lib/rentador";
import { fmtFecha, soles } from "@/lib/horario";
import { mensajeErrorPago } from "@/lib/erroresPago";
import { fasePago, mmss, type ReservaPago } from "@/lib/estadoPago";
import { ayudaOperacion, limpiarOperacion, operacionValida } from "@/lib/operacion";
import { useDialogo } from "@/components/ui/Dialogo";
import ActivarAvisos from "@/components/panel/ActivarAvisos";

type Props = {
  codigo: string;
  /** La reserva con los datos del pago (migración 038) */
  r: ReservaPago;
  pagos: unknown;
  duenoNombre: string | null;
  /** Última vez que el dueño cambió sus medios de pago (migración 015). */
  pagosCambiadoEn?: string | null;
  /** Forma de pago elegida al reservar: efectivo, yape, plin o banco */
  medioInicial?: string;
  /** Al reservar no se pudo guardar la forma de pago o avisar al dueño (035) */
  falloAviso?: boolean;
  /** Hora del servidor al armar la página: corrige un reloj del celular adelantado o atrasado */
  ahoraServidor: number;
};

type Medio = { id: string; clave: string; titulo: string; dato: string; detalle?: string; sinCopiar?: boolean };

const hora = (ms: number) => fmtFecha(new Date(ms), { hour: "2-digit", minute: "2-digit", hour12: false });

/** "12:04 (hasta las 19:30)" si falta menos de una hora; si no, "hasta las 19:30" */
function plazo(hasta: number, ahora: number) {
  return hasta - ahora < 3_600_000 ? `${mmss(hasta - ahora)} (hasta las ${hora(hasta)})` : `hasta las ${hora(hasta)}`;
}

/**
 * El pago de una reserva, visto por su jugador (migración 038): pagar y avisar "Ya pagué" (con
 * número de operación), esperar al dueño, responder un "No me llegó", completar un pago
 * incompleto o avisar un pago que se hizo tarde.
 */
export default function PagoReserva(p: Props) {
  const router = useRouter();
  const { confirmar } = useDialogo();
  const pagos = pagosDe(p.pagos);
  // Empieza con la hora del servidor (igual en el HTML y en el navegador) y luego corre sola
  const [ahora, setAhora] = useState(p.ahoraServidor);
  const desfase = useRef(0);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiado, setCopiado] = useState<string | null>(null);
  // El cliente debe confirmar que el nombre que le muestra Yape/Plin coincide
  const [nombreVerificado, setNombreVerificado] = useState(false);
  const [operacion, setOperacion] = useState(p.r.operacion_pago ?? "");
  const [nota, setNota] = useState("");
  const supabase = supabaseNavegador();
  const dueno = p.duenoNombre?.split(" ")[0] || "El dueño";

  const conDeposito = !!pagos.deposito && !!pagos.cuenta;
  const medios: Medio[] = [
    pagos.yape && { id: "yape", clave: "Yape", titulo: "Yape", dato: pagos.yape },
    pagos.plin && { id: "plin", clave: "Plin", titulo: "Plin", dato: pagos.plin },
    pagos.cuenta && {
      id: "banco",
      clave: conDeposito ? "transferencia o depósito" : "Transferencia",
      titulo: `Cuenta ${pagos.banco}${conDeposito ? " · transferencia o depósito" : ""}`,
      dato: pagos.cuenta,
    },
    pagos.cci && { id: "banco", clave: "Transferencia", titulo: "CCI", dato: pagos.cci },
    // Efectivo: no hay nada que copiar, se paga al llegar a la cancha
    pagos.efectivo && { id: "efectivo", clave: "Efectivo", titulo: "Efectivo en la cancha", dato: "Pagas al llegar", sinCopiar: true },
  ].filter(Boolean) as Medio[];
  // Empieza con la forma de pago que eligió al reservar
  // Se identifica por el título (único): la cuenta y el CCI comparten "Transferencia"
  const [medio, setMedio] = useState((medios.find((m) => m.id === p.medioInicial) ?? medios[0])?.titulo ?? "");
  const medioId = medios.find((m) => m.titulo === medio)?.id ?? p.r.medio_pago ?? null;

  // Guarda en la reserva cómo va a pagar, para que el dueño lo vea en su panel (migración 026)
  // Último medio que la base guardó: si un cambio falla, se vuelve a ESTE (no a uno viejo)
  const medioGuardado = useRef(medio);
  // Los cambios se guardan en orden; "Ya pagué" espera al último (si no, podría avisarse un
  // pago por Yape cuando el jugador acaba de elegir efectivo, o al revés)
  const guardandoMedio = useRef<Promise<void> | null>(null);
  const falloMedio = useRef(false);
  const [falloAviso, setFalloAviso] = useState(!!p.falloAviso);
  function elegirMedio(m: Medio) {
    setMedio(m.titulo);
    if (!supabase) return;
    const deshacer = () => {
      falloMedio.current = true;
      setMedio((actual) => (actual === m.titulo ? medioGuardado.current : actual));
      setError("No pudimos guardar tu forma de pago. Inténtalo de nuevo.");
    };
    const anterior = guardandoMedio.current ?? Promise.resolve();
    guardandoMedio.current = anterior.then(() =>
      supabase.rpc("elegir_medio_pago", { p_codigo: p.codigo, p_medio: m.id }).then(({ error }) => {
        if (error) return deshacer();
        falloMedio.current = false;
        medioGuardado.current = m.titulo;
        setFalloAviso(false);
        setError(null);
      }, deshacer)
    );
  }
  const enEfectivo = p.r.pago_avisado_en ? p.r.medio_pago === "efectivo" : medioId === "efectivo";

  const f = fasePago(p.r, ahora);

  // Diferencia entre el reloj del celular y el del servidor (se recalibra con cada actualización)
  useEffect(() => {
    desfase.current = p.ahoraServidor - Date.now();
  }, [p.ahoraServidor]);

  // Reloj (se cuenta con la hora del servidor)
  useEffect(() => {
    const reloj = setInterval(() => setAhora(Date.now() + desfase.current), 1000);
    return () => clearInterval(reloj);
  }, []);

  // Actualización del estado en tiempo real (cuando el dueño responda). No depende de la hora
  // del servidor: así el canal no se rehace con cada actualización y no se pierde ningún cambio.
  useEffect(() => {
    // Actualización inmediata al volver a la pestaña (por ejemplo tras pagar en Yape/Plin)
    const alVolver = () => {
      if (document.visibilityState === "visible") router.refresh();
    };
    window.addEventListener("focus", alVolver);
    document.addEventListener("visibilitychange", alVolver);

    // Escucha en tiempo real si el dueño confirma, dice "No me llegó" o cancela
    const sb = supabaseNavegador();
    const canal = sb
      ?.channel(`reserva-${p.codigo}-${Math.random().toString(36).slice(2)}`)
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "reservas", filter: `codigo=eq.${p.codigo}` },
        () => router.refresh()
      )
      .subscribe();

    // Respaldo periódico espaciado por si la conexión en vivo se corta
    const respaldo = setInterval(() => router.refresh(), 45000);

    return () => {
      clearInterval(respaldo);
      window.removeEventListener("focus", alVolver);
      document.removeEventListener("visibilitychange", alVolver);
      if (canal) sb?.removeChannel(canal);
    };
  }, [router, p.codigo]);

  // Cuando vence un plazo se recarga UNA vez (la página cierra lo vencido al cargar)
  const vence = p.r.expira_en ? new Date(p.r.expira_en).getTime() : null;
  const refrescado = useRef<number | null>(null);
  useEffect(() => {
    if (vence !== null && ahora > vence && refrescado.current !== vence) {
      refrescado.current = vence;
      router.refresh();
    }
  }, [ahora, vence, router]);

  // El dueño no responde a tiempo: recordatorio a él y, 30 minutos después, alerta a EasyFut.
  // La base decide si corresponde y los manda una sola vez (llamar de más no hace nada).
  const atrasado = (f.fase === "esperando_dueno" || f.fase === "reclamado") && f.atrasado;
  const responderAntes = f.fase === "esperando_dueno" || f.fase === "reclamado" ? f.responderAntes : null;
  const alertaLista = atrasado && responderAntes !== null && ahora > responderAntes + 30 * 60_000;
  const recordado = useRef(false);
  const alertado = useRef(false);
  useEffect(() => {
    if (atrasado && !recordado.current) {
      recordado.current = true;
      avisarPaso(p.codigo, "recordatorio");
    }
    if (alertaLista && !alertado.current) {
      alertado.current = true;
      avisarPaso(p.codigo, "alerta");
    }
  }, [atrasado, alertaLista, p.codigo]);

  // "hace 3 horas" si el dueño cambió sus medios de pago en las últimas 48 h
  const cambioReciente = (() => {
    if (!p.pagosCambiadoEn) return null;
    const horas = (ahora - new Date(p.pagosCambiadoEn).getTime()) / 3600000;
    if (horas < 0 || horas > 48) return null;
    if (horas < 1) return "hace menos de una hora";
    if (horas < 24) return `hace ${Math.round(horas)} hora${Math.round(horas) === 1 ? "" : "s"}`;
    return "ayer";
  })();

  async function copiar(texto: string) {
    try {
      await navigator.clipboard.writeText(texto);
      setCopiado(texto);
      setTimeout(() => setCopiado(null), 1500);
    } catch {
      setError("No se pudo copiar. Mantén presionado el dato para copiarlo.");
    }
  }

  /** Llama a la base; si falla, muestra el mensaje y devuelve null */
  async function llamar(nombre: string, args: Record<string, unknown>): Promise<string | null> {
    if (!supabase) {
      setError("Falta configurar la conexión con la base.");
      return null;
    }
    setOcupado(true);
    setError(null);
    const { data, error } = await supabase.rpc(nombre, args);
    setOcupado(false);
    if (error) {
      setError(mensajeErrorPago(error.message, "jugador", "No pudimos registrar tu respuesta. Inténtalo de nuevo."));
      return null;
    }
    return typeof data === "string" ? data : "ok";
  }

  /** Número de operación limpio, o null si está vacío. Si no es válido, avisa y devuelve false. */
  function operacionLista(obligatoria: boolean): string | null | false {
    const op = limpiarOperacion(operacion);
    if (!op) {
      if (obligatoria) {
        setError("Escribe el número de operación de tu pago.");
        return false;
      }
      return null;
    }
    if (!operacionValida(op)) {
      setError("El número de operación tiene de 4 a 20 letras o números (sin espacios).");
      return false;
    }
    return op;
  }

  // "Ya pagué" (a tiempo, o tarde si se le pasaron los 10 minutos)
  const avisoEnviado = useRef(false);
  async function yaPague(tarde = false) {
    // Espera a que se guarde la forma de pago que acaba de elegir
    if (guardandoMedio.current) {
      setOcupado(true);
      await guardandoMedio.current;
      setOcupado(false);
    }
    if (falloMedio.current) return setError("No pudimos guardar tu forma de pago. Elígela de nuevo.");
    const id = p.r.pago_avisado_en
      ? p.r.medio_pago
      : (medios.find((m) => m.titulo === medioGuardado.current)?.id ?? p.r.medio_pago ?? null);
    const efectivo = id === "efectivo";
    const op = efectivo ? null : operacionLista(tarde);
    if (op === false) return;
    // La forma de pago que venía marcada al abrir todavía no está en la base: se guarda primero
    if (!tarde && id && id !== p.r.medio_pago && !p.r.pago_avisado_en) {
      if (!(await llamar("elegir_medio_pago", { p_codigo: p.codigo, p_medio: id }))) return;
    }
    const res = await llamar("avisar_pago", { p_codigo: p.codigo, p_operacion: op });
    if (!res) return;
    // Aviso push al dueño (una sola vez): un pago nuevo (033) o uno que llegó tarde (038)
    if (res === "tardio") avisarPaso(p.codigo, "tardio");
    else if (res !== "confirmada" && !avisoEnviado.current) {
      avisoEnviado.current = true;
      avisarAlDueno(p.codigo);
    }
    router.refresh();
  }

  // Agregar el número de operación después de avisar
  async function agregarOperacion() {
    const op = operacionLista(true);
    if (op === false || op === null) return;
    if (await llamar("avisar_pago", { p_codigo: p.codigo, p_operacion: op })) router.refresh();
  }

  // A un "No me llegó": "Sí pagué"
  async function siPague() {
    const op = operacionLista(false);
    if (op === false) return;
    const texto = nota.trim();
    if (!op && !texto && !p.r.operacion_pago)
      return setError("Escribe tu número de operación o cuéntale al dueño cómo pagaste.");
    if (texto.length > 300) return setError("Tu mensaje puede tener hasta 300 caracteres.");
    const res = await llamar("responder_rechazo", { p_codigo: p.codigo, p_pague: true, p_operacion: op, p_nota: texto || null });
    if (!res) return;
    avisarPaso(p.codigo, "reclamo");
    router.refresh();
  }

  // A un "No me llegó": "Tienes razón"
  async function tienesRazon() {
    const ok = await confirmar({
      titulo: "¿No llegaste a pagar?",
      mensaje: "La reserva se cancela y el horario queda libre. Cuenta como pago no realizado en tu historial.",
      peligro: true,
      boton: "Sí, cancelar mi reserva",
      accion: async () => {
        if (!supabase) return "Falta configurar la conexión con la base.";
        const { error } = await supabase.rpc("responder_rechazo", { p_codigo: p.codigo, p_pague: false });
        return error ? mensajeErrorPago(error.message, "jugador") : null;
      },
    });
    if (ok) router.refresh();
  }

  // A un "Llegó otro monto": pagó la diferencia
  async function pagueDiferencia() {
    if (await llamar("responder_monto", { p_codigo: p.codigo, p_completo: true })) {
      avisarPaso(p.codigo, "diferencia");
      router.refresh();
    }
  }

  // A un "Llegó otro monto": "Pagué todo" → lo revisa EasyFut con los dos
  async function pagueTodo() {
    const op = operacionLista(false);
    if (op === false) return;
    const texto = nota.trim();
    if (!op && !texto && !p.r.operacion_pago)
      return setError("Escribe tu número de operación o cuéntanos cómo pagaste.");
    if (texto.length > 300) return setError("Tu mensaje puede tener hasta 300 caracteres.");
    const res = await llamar("reclamar_monto", { p_codigo: p.codigo, p_operacion: op, p_nota: texto || null });
    if (!res) return;
    avisarPaso(p.codigo, "disputa");
    router.refresh();
  }

  // A un "Llegó otro monto": prefiere que le devuelvan lo que pagó
  async function prefieroDevolucion(recibido: number) {
    const ok = await confirmar({
      titulo: "¿Prefieres que te devuelvan lo que pagaste?",
      mensaje: `La reserva se cancela y ${dueno} te devuelve ${soles(recibido)} en 48 horas.`,
      peligro: true,
      boton: "Cancelar y que me devuelvan",
      accion: async () => {
        if (!supabase) return "Falta configurar la conexión con la base.";
        const { error } = await supabase.rpc("responder_monto", { p_codigo: p.codigo, p_completo: false });
        return error ? mensajeErrorPago(error.message, "jugador") : null;
      },
    });
    if (ok) router.refresh();
  }

  const mensajeError = error && (
    <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700" role="alert">
      {error}
    </p>
  );

  const avisos = <ActivarAvisos para="jugador" compacto />;

  const campoOperacion = (obligatorio: boolean, etiqueta = "Número de operación") => (
    <label className="flex flex-col gap-1 text-sm">
      <span className="font-bold text-[#1B1B1B]">
        {etiqueta} {!obligatorio && <span className="font-normal text-[#5A5A5A]">(opcional)</span>}
      </span>
      <input
        value={operacion}
        onChange={(e) => setOperacion(e.target.value.toUpperCase())}
        inputMode="text"
        autoComplete="off"
        maxLength={30}
        placeholder="Ej. 12345678"
        aria-describedby={`ayuda-op-${p.codigo}`}
        className="rounded-xl border border-[#D5D5D5] bg-white px-3 py-2.5 font-mono text-base tracking-wide text-[#1B1B1B] focus:border-[#6D28D9]"
      />
      <span id={`ayuda-op-${p.codigo}`} className="text-xs text-[#5A5A5A]">
        {ayudaOperacion(medioId)} Ayuda al dueño a encontrar tu pago.
      </span>
    </label>
  );

  // Los datos para pagar (titular, QR, código para el mensaje y medios del dueño)
  const datosPago = (
    <>
      {/* Aviso si el dueño cambió sus datos de pago en las últimas 48 horas */}
      {cambioReciente && (
        <p className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900" role="alert">
          <strong>Atención:</strong> los datos de pago de esta cancha se actualizaron {cambioReciente}. Antes de pagar,
          comprueba el nombre del titular.
        </p>
      )}

      {/* Verificación del titular: evita pagar a un número equivocado (no aplica al efectivo) */}
      {pagos.titular && !enEfectivo && (
        <div className="flex flex-col gap-2 rounded-xl border-2 border-[#6D28D9] bg-[#F5F3FF] p-3">
          <p className="text-xs font-bold uppercase tracking-wide text-[#6D28D9]">Paga solo si el nombre coincide</p>
          <p className="text-xl font-extrabold leading-tight text-[#14231D]">{pagos.titular}</p>
          <p className="text-xs text-[#5A5A5A]">
            Yape y Plin muestran el nombre de quien recibe antes de confirmar el pago. Si aparece otro nombre,{" "}
            <strong>no pagues</strong>.
          </p>
        </div>
      )}

      {pagos.qr && !enEfectivo && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={pagos.qr} alt="QR para pagar" className="mx-auto h-56 w-56 rounded-xl border border-[#E3E3E3] object-contain" />
      )}

      {/* Referencia única: el dueño la busca en su app para conciliar el pago */}
      <div className="flex items-center justify-between gap-3 rounded-xl bg-[#0A3D2E] px-3 py-2.5 text-white">
        <span className="text-sm leading-tight">
          {enEfectivo ? (
            <>
              Muestra este <strong>código</strong> al llegar a la cancha
            </>
          ) : (
            <>
              Escribe este código en el <strong>mensaje</strong> del Yape, Plin o depósito
            </>
          )}
        </span>
        <button
          type="button"
          onClick={() => copiar(p.codigo)}
          className="shrink-0 rounded-lg bg-white/15 px-3 py-1.5 font-mono text-base font-bold tracking-wider ring-1 ring-white/30"
        >
          {copiado === p.codigo ? "¡Copiado!" : p.codigo}
        </button>
      </div>

      {medios.length > 0 ? (
        <ul className="flex flex-col gap-2">
          {medios.map((m) => (
            <li key={m.titulo}>
              <button
                type="button"
                onClick={() => {
                  elegirMedio(m);
                  if (!m.sinCopiar) copiar(m.dato);
                }}
                aria-pressed={medio === m.titulo}
                className={`flex w-full items-center justify-between gap-3 rounded-xl border-2 px-3 py-2.5 text-left ${
                  medio === m.titulo ? "border-[#6D28D9] bg-[#F5F3FF]" : "border-[#E3E3E3]"
                }`}
              >
                <span>
                  <span className="block text-xs text-[#5A5A5A]">{m.titulo}</span>
                  <span className={m.sinCopiar ? "text-base font-bold" : "font-mono text-base font-bold tracking-wide"}>
                    {m.dato}
                  </span>
                </span>
                <span className="text-xs font-bold text-[#6D28D9]">
                  {m.sinCopiar ? (medio === m.titulo ? "✓ Elegido" : "Elegir") : copiado === m.dato ? "¡Copiado!" : "Copiar"}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        !pagos.qr && (
          <p className="rounded-xl bg-[#F4F4F4] p-3 text-sm text-[#5A5A5A]">
            Esta cancha no tiene medios de pago publicados. Escríbele a EasyFut si no sabes cómo pagar.
          </p>
        )
      )}
    </>
  );

  const caja = (clase: string, hijos: ReactNode) => (
    <section className={`flex flex-col gap-3 rounded-2xl p-4 text-sm ${clase}`} aria-live="polite">
      {hijos}
    </section>
  );

  const botonPrincipal = (texto: string, onClick: () => void, deshabilitado = false) => (
    <button
      type="button"
      onClick={onClick}
      disabled={ocupado || deshabilitado}
      className="boton-morado flex items-center justify-center gap-2 rounded-xl py-3.5 font-bold text-white disabled:opacity-60"
    >
      {ocupado ? "Enviando…" : texto}
    </button>
  );

  const botonSecundario = (texto: string, onClick: () => void) => (
    <button
      type="button"
      onClick={onClick}
      disabled={ocupado}
      className="rounded-xl border border-[#D5D5D5] bg-white py-3 font-bold text-[#1B1B1B] disabled:opacity-60"
    >
      {texto}
    </button>
  );

  const enVivo = (
    <span className="relative flex h-3 w-3 shrink-0" aria-hidden="true">
      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#18A058] opacity-75" />
      <span className="relative inline-flex h-3 w-3 rounded-full bg-[#18A058]" />
    </span>
  );

  switch (f.fase) {
    // --- Pendiente: pagar ------------------------------------------------------
    case "por_pagar": {
      const restante = f.vence !== null ? f.vence - ahora : null;
      return (
        <section className="flex flex-col gap-4 rounded-2xl border border-[#E3E3E3] bg-white p-4">
          {falloAviso && (
            <p className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900" role="alert">
              No pudimos guardar tu forma de pago o avisar al dueño. Elígela de nuevo abajo y toca el botón para avisarle.
            </p>
          )}
          <div className="flex items-center justify-between gap-3 rounded-xl bg-amber-50 px-3 py-2 text-amber-900">
            <span className="text-sm">{enEfectivo ? "Avisa al dueño antes de" : "Paga y avisa antes de"}</span>
            <span className="font-mono text-xl font-bold tabular-nums" role="timer" aria-live="off">
              {restante !== null ? mmss(restante) : "--:--"}
            </span>
          </div>

          <div>
            <p className="text-sm text-[#5A5A5A]">{enEfectivo ? "Pagarás al llegar a la cancha" : "Paga exactamente"}</p>
            <button type="button" onClick={() => copiar(String(p.r.monto))} className="text-3xl font-extrabold text-[#1B1B1B]">
              {soles(Number(p.r.monto))}
            </button>
          </div>

          {datosPago}

          {pagos.titular && !enEfectivo && (
            <label className="flex items-start gap-3 rounded-xl bg-[#F7F8F7] p-3 text-sm">
              <input
                type="checkbox"
                checked={nombreVerificado}
                onChange={(e) => setNombreVerificado(e.target.checked)}
                className="mt-0.5 h-5 w-5 shrink-0 accent-[#6D28D9]"
              />
              <span>
                Al pagar, el nombre que apareció fue <strong>{pagos.titular}</strong>.
              </span>
            </label>
          )}

          {!enEfectivo && campoOperacion(false)}

          {botonPrincipal(
            enEfectivo ? "Pagaré en efectivo · Avisar al dueño" : "Ya pagué · Avisar al dueño",
            () => yaPague(false),
            !!pagos.titular && !nombreVerificado && !enEfectivo
          )}
          <p className="text-center text-xs text-[#5A5A5A]">
            {enEfectivo
              ? "Al avisar, tu horario queda separado hasta que el dueño confirme tu reserva. Lleva el monto exacto."
              : "Al avisar, tu horario queda separado hasta que el dueño confirme el pago."}
          </p>
          {mensajeError}
        </section>
      );
    }

    // --- Venció sin aviso: si ya pagó, puede avisar igual --------------------
    case "vencida":
      if (!f.rescatable)
        return caja(
          "bg-[#F4F4F4] text-[#5A5A5A]",
          <p>
            Pasaron los 10 minutos sin aviso de pago y el horario se liberó. Puedes hacer una nueva reserva. Si pagaste
            igual, repórtalo a EasyFut abajo con tu constancia.
          </p>
        );
      return caja(
        "border border-amber-300 bg-amber-50 text-amber-950",
        <>
          <p className="font-bold">Pasaron los 10 minutos sin aviso de pago.</p>
          <p>
            ¿Ya pagaste? Avisa igual con tu número de operación. Si el horario sigue libre, recuperas tu reserva; si otro
            jugador ya lo tomó, {dueno} revisa tu pago y, si le llegó, te lo devuelve completo.
          </p>
          {campoOperacion(true)}
          {botonPrincipal("Ya pagué · Avisar igual", () => yaPague(true))}
          {mensajeError}
        </>
      );

    case "efectivo_vencida":
      return caja(
        "bg-[#F4F4F4] text-[#5A5A5A]",
        <p>El dueño no confirmó a tiempo tu reserva en efectivo y el horario se liberó. Puedes hacer una nueva reserva.</p>
      );

    // --- Efectivo avisado: esperando al dueño --------------------------------
    case "efectivo_esperando":
      return caja(
        "bg-[#EDE9FE] text-[#4C1D95]",
        <>
          <div className="flex items-center gap-3">
            {enVivo}
            <p className="font-bold text-[#6D28D9]">Tu horario está separado. Esperando que el dueño confirme tu reserva.</p>
          </div>
          <p>
            Pagarás {soles(Number(p.r.monto))} en efectivo al llegar a la cancha. Lleva el monto exacto.
            {f.vence !== null && (
              <>
                {" "}
                Si el dueño no la confirma antes del{" "}
                {fmtFecha(new Date(f.vence), { weekday: "long", hour: "2-digit", minute: "2-digit", hour12: false })}, el
                horario se libera.
              </>
            )}{" "}
            Esta página se actualiza sola.
          </p>
          {avisos}
        </>
      );

    // --- Pago avisado: esperando al dueño -------------------------------------
    case "esperando_dueno":
      return caja(
        f.atrasado ? "border border-amber-300 bg-amber-50 text-amber-950" : "bg-[#EDE9FE] text-[#4C1D95]",
        <>
          <div className="flex items-center gap-3">
            {enVivo}
            <p className="font-bold">
              {f.diferencia
                ? "Avisaste que pagaste la diferencia. Esperando que el dueño lo confirme."
                : "Tu horario está separado. Esperando que el dueño confirme tu pago."}
            </p>
          </div>
          {f.atrasado ? (
            <p>
              {dueno} todavía no responde. Ya le recordamos y, si sigue sin responder, EasyFut lo revisará.{" "}
              <strong>Tu reserva no se cae</strong> mientras tanto.
            </p>
          ) : (
            <p>
              Ya no se cae: queda separado hasta que {dueno} revise su cuenta y lo confirme
              {f.responderAntes ? ` (tiene ${plazo(f.responderAntes, ahora)})` : ""}. Esta página se actualiza sola.
            </p>
          )}
          {p.r.operacion_pago ? (
            <p className="text-xs">
              N° de operación que enviaste: <strong className="font-mono">{p.r.operacion_pago}</strong>
            </p>
          ) : (
            <details className="rounded-xl bg-white/70 p-3 text-[#1B1B1B]">
              <summary className="cursor-pointer text-xs font-bold text-[#6D28D9]">Agregar el número de operación</summary>
              <div className="mt-2 flex flex-col gap-2">
                {campoOperacion(true)}
                {botonSecundario("Enviar número de operación", agregarOperacion)}
              </div>
            </details>
          )}
          {mensajeError}
          {avisos}
        </>
      );

    // --- "No me llegó": el jugador responde -----------------------------------
    case "en_revision":
      return caja(
        "border-2 border-red-300 bg-red-50 text-red-950",
        <>
          <p className="text-base font-bold">{dueno} dice que no le llegó tu pago.</p>
          <p>
            Tu horario sigue separado. Tienes <strong className="tabular-nums">{plazo(f.hasta, ahora)}</strong> para
            responder; si no respondes, la reserva se cancela.
          </p>
          <div className="flex flex-col gap-3 rounded-xl bg-white p-3 text-[#1B1B1B]">
            {campoOperacion(false, "Tu número de operación")}
            <label className="flex flex-col gap-1 text-sm">
              <span className="font-bold">
                Mensaje para {dueno} <span className="font-normal text-[#5A5A5A]">(opcional)</span>
              </span>
              <textarea
                value={nota}
                onChange={(e) => setNota(e.target.value)}
                maxLength={300}
                rows={2}
                placeholder="Ej. Pagué por Yape a las 18:05 desde el número de mi mamá."
                className="rounded-xl border border-[#D5D5D5] px-3 py-2 text-sm focus:border-[#6D28D9]"
              />
              <span className="text-right text-xs text-[#5A5A5A]">{nota.length}/300</span>
            </label>
            {botonPrincipal("Sí pagué · Enviar", siPague)}
            {botonSecundario("Tienes razón, no pagué", tienesRazon)}
          </div>
          <p className="text-xs">
            Si después de tu respuesta tampoco lo encuentra, EasyFut revisará el caso con los dos.
          </p>
          {mensajeError}
        </>
      );

    case "revision_vencida":
      return caja(
        "bg-red-50 text-red-900",
        <p>
          No respondiste a tiempo cuando {dueno} dijo que no le llegó tu pago, así que la reserva se cancela. Si sí
          pagaste, repórtalo a EasyFut abajo con tu constancia.
        </p>
      );

    case "reclamado":
      return caja(
        "bg-[#EDE9FE] text-[#4C1D95]",
        <>
          <div className="flex items-center gap-3">
            {enVivo}
            <p className="font-bold">Le enviaste tu respuesta a {dueno}.</p>
          </div>
          <p>
            Está buscando tu pago de nuevo
            {f.responderAntes && !f.atrasado ? ` (tiene ${plazo(f.responderAntes, ahora)})` : ""}. Si sigue sin
            encontrarlo, EasyFut lo revisará con los dos. Tu horario sigue separado.
          </p>
          {p.r.operacion_pago && (
            <p className="text-xs">
              N° de operación: <strong className="font-mono">{p.r.operacion_pago}</strong>
            </p>
          )}
          {avisos}
        </>
      );

    case "en_easyfut":
      return caja(
        "bg-[#EDE9FE] text-[#4C1D95]",
        <>
          <p className="font-bold">EasyFut está revisando tu pago con {dueno}.</p>
          <p>
            Tu horario sigue separado mientras lo revisamos. Si tienes la captura de tu pago, agrégala en tu reporte (más
            abajo). Si pagaste, se confirma tu reserva o te devuelven el 100 %.
          </p>
          {avisos}
        </>
      );

    // --- Llegó otro monto: completar la diferencia ----------------------------
    case "monto_incompleto":
      return (
        <section className="flex flex-col gap-4 rounded-2xl border-2 border-amber-300 bg-white p-4 text-sm" aria-live="polite">
          <div className="flex flex-col gap-1 rounded-xl bg-amber-50 p-3 text-amber-950">
            <p className="text-base font-bold">A {dueno} le llegaron {soles(f.recibido)} de {soles(Number(p.r.monto))}.</p>
            <p>
              Paga la diferencia de <strong>{soles(f.falta)}</strong> en{" "}
              <strong className="tabular-nums">{plazo(f.vence, ahora)}</strong>. Si no la pagas, la reserva se cancela y te
              devuelven lo que pagaste.
            </p>
          </div>
          {datosPago}
          {botonPrincipal(`Ya pagué los ${soles(f.falta)}`, pagueDiferencia)}
          {botonSecundario("Prefiero que me devuelvan", () => prefieroDevolucion(f.recibido))}
          {/* Si pagó el total, no tiene que pagar de nuevo: lo revisa EasyFut */}
          <details className="rounded-xl border border-[#E3E3E3] p-3">
            <summary className="cursor-pointer font-bold text-[#1B1B1B]">
              Pagué los {soles(Number(p.r.monto))} completos
            </summary>
            <div className="mt-3 flex flex-col gap-3">
              <p className="text-[#4A4A4A]">
                EasyFut revisará tu pago con {dueno}. Tu horario sigue separado mientras tanto.
              </p>
              {campoOperacion(false, "Tu número de operación")}
              <label className="flex flex-col gap-1 text-sm">
                <span className="font-bold">
                  Cuéntanos cómo pagaste <span className="font-normal text-[#5A5A5A]">(opcional)</span>
                </span>
                <textarea
                  value={nota}
                  onChange={(e) => setNota(e.target.value)}
                  maxLength={300}
                  rows={2}
                  placeholder="Ej. Pagué los S/ 50 en un solo Yape a las 18:05."
                  className="rounded-xl border border-[#D5D5D5] px-3 py-2 text-sm focus:border-[#6D28D9]"
                />
                <span className="text-right text-xs text-[#5A5A5A]">{nota.length}/300</span>
              </label>
              {botonSecundario("Pagué todo · Que EasyFut lo revise", pagueTodo)}
            </div>
          </details>
          {mensajeError}
        </section>
      );

    case "diferencia_vencida":
      return caja(
        "bg-[#F4F4F4] text-[#5A5A5A]",
        <p>
          No completaste el pago a tiempo: la reserva se cancela y {dueno} te devuelve{" "}
          {soles(Number(p.r.monto_recibido ?? 0))}.
        </p>
      );

    // --- Avisó el pago cuando el horario ya no estaba ---------------------------
    case "pago_tardio":
      if (f.respuesta === "esperando")
        return caja(
          "bg-amber-50 text-amber-950",
          <>
            <p className="font-bold">Avisaste tu pago cuando el horario ya no estaba disponible.</p>
            <p>
              {dueno} revisará si le llegó: si llegó, te lo devuelve completo en 48 horas. Te avisaremos aquí.
            </p>
            {avisos}
          </>
        );
      if (f.respuesta === "no_llego")
        return caja(
          "bg-red-50 text-red-900",
          <p>
            {dueno} dice que no le llegó tu pago. Si tienes la constancia, repórtalo a EasyFut abajo y lo revisaremos.
          </p>
        );
      return null;

    default:
      return null;
  }
}
