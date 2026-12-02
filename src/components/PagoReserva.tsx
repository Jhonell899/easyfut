"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { supabaseNavegador } from "@/lib/sesionNavegador";
import { avisarAlDueno } from "@/lib/avisosPush";
import { pagosDe } from "@/lib/rentador";
import { fmtFecha, soles } from "@/lib/horario";

type Props = {
  codigo: string;
  monto: number;
  expiraEn: string | null;
  pagoAvisadoEn: string | null;
  pagos: unknown;
  duenoNombre: string | null;
  duenoCelular: string | null;
  nombreCliente: string | null;
  canchaNombre: string;
  canchaId: string;
  cuando: string; // "sábado 15 de noviembre, 19:00 – 20:00"
  /** Última vez que el dueño cambió sus medios de pago (migración 015). */
  pagosCambiadoEn?: string | null;
  /** Forma de pago elegida al reservar: efectivo, yape, plin o banco */
  medioInicial?: string;
  /** Al reservar no se pudo guardar la forma de pago o avisar al dueño (035) */
  falloAviso?: boolean;
  /** Hora del servidor al armar la página: corrige un reloj del celular adelantado o atrasado */
  ahoraServidor?: number;
};

type Medio = { id: string; clave: string; titulo: string; dato: string; detalle?: string; sinCopiar?: boolean };

function mmss(ms: number) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** Pago de una reserva pendiente: medios del dueño + "Ya pagué" (aviso por WhatsApp). */
export default function PagoReserva(p: Props) {
  const router = useRouter();
  const pagos = pagosDe(p.pagos);
  // null hasta montar en el navegador (evita diferencias con el HTML del servidor)
  const [ahora, setAhora] = useState<number | null>(null);
  const desfase = useRef(0);
  const refrescado = useRef(false);
  const [avisando, setAvisando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiado, setCopiado] = useState<string | null>(null);
  // El cliente debe confirmar que el nombre que le muestra Yape/Plin coincide
  const [nombreVerificado, setNombreVerificado] = useState(false);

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
  const supabase = supabaseNavegador();
  const [medio, setMedio] = useState((medios.find((m) => m.id === p.medioInicial) ?? medios[0])?.clave ?? "");

  // Guarda en la reserva cómo va a pagar, para que el dueño lo vea en su panel (migración 026)
  // Último medio que la base guardó: si un cambio falla, se vuelve a ESTE (no a uno viejo)
  const medioGuardado = useRef(medio);
  const [falloAviso, setFalloAviso] = useState(!!p.falloAviso);
  function elegirMedio(m: Medio) {
    setMedio(m.clave);
    const deshacer = () => {
      setMedio((actual) => (actual === m.clave ? medioGuardado.current : actual));
      setError("No pudimos guardar tu forma de pago. Inténtalo de nuevo.");
    };
    supabase?.rpc("elegir_medio_pago", { p_codigo: p.codigo, p_medio: m.id }).then(({ error }) => {
      if (error) return deshacer();
      medioGuardado.current = m.clave;
      setFalloAviso(false);
      setError(null);
    }, deshacer);
  }
  const enEfectivo = medio === "Efectivo";

  const avisado = !!p.pagoAvisadoEn;
  const restante = p.expiraEn && ahora !== null ? new Date(p.expiraEn).getTime() - ahora : null;

  // Reloj y actualización del estado en tiempo real (cuando el dueño confirme)
  useEffect(() => {
    // Diferencia entre el reloj del celular y el del servidor (se cuenta con la hora del servidor)
    desfase.current = p.ahoraServidor ? p.ahoraServidor - Date.now() : 0;
    setAhora(Date.now() + desfase.current);
    const reloj = setInterval(() => setAhora(Date.now() + desfase.current), 1000);

    // Actualización inmediata al volver a la pestaña (por ejemplo tras pagar en Yape/Plin)
    const alVolver = () => {
      if (document.visibilityState === "visible") router.refresh();
    };
    window.addEventListener("focus", alVolver);
    document.addEventListener("visibilitychange", alVolver);

    // Escucha en tiempo real si el dueño confirma o cancela la reserva
    const canal = supabase
      ?.channel(`reserva-${p.codigo}`)
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "reservas", filter: `codigo=eq.${p.codigo}` },
        () => router.refresh()
      )
      .subscribe();

    // Respaldo periódico espaciado por si la conexión de sockets se corta
    const respaldo = setInterval(() => router.refresh(), 45000);

    return () => {
      clearInterval(reloj);
      clearInterval(respaldo);
      window.removeEventListener("focus", alVolver);
      document.removeEventListener("visibilitychange", alVolver);
      if (canal) supabase?.removeChannel(canal);
    };
  }, [router, p.codigo]);

  // Al vencer se recarga UNA vez (no cada segundo)
  useEffect(() => {
    if (restante !== null && restante <= 0 && !avisado && !refrescado.current) {
      refrescado.current = true;
      router.refresh();
    }
  }, [restante, avisado, router]);

  // "hace 3 horas" si el dueño cambió sus medios de pago en las últimas 48 h
  const cambioReciente = (() => {
    if (!p.pagosCambiadoEn || ahora === null) return null;
    const horas = (ahora - new Date(p.pagosCambiadoEn).getTime()) / 3600000;
    if (horas < 0 || horas > 48) return null;
    if (horas < 1) return "hace menos de una hora";
    if (horas < 24) return `hace ${Math.round(horas)} hora${Math.round(horas) === 1 ? "" : "s"}`;
    return "ayer";
  })();

  // El aviso llega al dueño en su panel, en vivo (ya no por WhatsApp: su celular se
  // ve recién al confirmar la reserva, así todo pasa por la app)
  async function yaPague() {
    if (!supabase) return;
    setAvisando(true);
    setError(null);
    const { error } = await supabase.rpc("avisar_pago", { p_codigo: p.codigo });
    setAvisando(false);
    if (error) {
      return setError(
        /reserva_vencida/.test(error.message)
          ? "El plazo de 10 minutos ya venció y el horario se liberó."
          : /sin_permiso|permission denied|JWT|not authorized/i.test(error.message)
            ? "Ingresa con la cuenta con la que hiciste esta reserva para avisar el pago."
            : /avisar_pago|does not exist|schema cache/i.test(error.message)
              ? "Falta ejecutar la migración 006 en Supabase."
              : "No pudimos registrar tu aviso. Inténtalo de nuevo."
      );
    }
    // Aviso push al celular del dueño (migración 033)
    avisarAlDueno(p.codigo);
    router.refresh();
  }

  async function copiar(texto: string) {
    try {
      await navigator.clipboard.writeText(texto);
      setCopiado(texto);
      setTimeout(() => setCopiado(null), 1500);
    } catch {}
  }

  // --- Ya avisó: esperando al dueño -----------------------------------------
  if (avisado) {
    return (
      <section className="flex flex-col gap-3 rounded-2xl bg-[#EDE9FE] p-4 text-sm text-[#6D28D9]">
        <div className="flex items-center gap-3">
          <span className="relative flex h-3 w-3">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#18A058] opacity-75" />
            <span className="relative inline-flex h-3 w-3 rounded-full bg-[#18A058]" />
          </span>
          <p className="font-bold">
            {enEfectivo
              ? "Tu horario está separado. Esperando que el dueño confirme tu reserva."
              : "Tu horario está separado. Esperando que el dueño confirme tu pago."}
          </p>
        </div>
        <p className="text-[#4C1D95]">
          {enEfectivo ? (
            <>
              Pagarás {soles(p.monto)} en efectivo al llegar a la cancha. Lleva el monto exacto.
              {p.expiraEn && (
                <>
                  {" "}
                  Si el dueño no la confirma antes del{" "}
                  {fmtFecha(p.expiraEn, { weekday: "long", hour: "2-digit", minute: "2-digit", hour12: false })}, el horario se
                  libera.
                </>
              )}{" "}
              Esta página se actualiza sola.
            </>
          ) : (
            <>
              Ya no se cae: queda reservado hasta que {p.duenoNombre?.split(" ")[0] ?? "el dueño"} revise su{" "}
              {medio || "cuenta"} y lo confirme. Esta página se actualiza sola.
            </>
          )}
        </p>
        <p className="text-xs text-[#4C1D95]">
          El dueño ya ve tu aviso en su panel. Cuando confirme, aquí aparecerán su contacto y el chat. Si no responde,
          escríbenos a <strong>easyfutinquiries@gmail.com</strong>.
        </p>
      </section>
    );
  }

  // --- Venció sin aviso ------------------------------------------------------
  if (restante !== null && restante <= 0) {
    return (
      <p className="rounded-2xl bg-[#F4F4F4] p-4 text-sm text-[#5A5A5A]">
        Pasaron los 10 minutos sin aviso de pago y el horario se liberó. Puedes hacer una nueva reserva.
      </p>
    );
  }

  // --- Pendiente: pagar ------------------------------------------------------
  return (
    <section className="flex flex-col gap-4 rounded-2xl border border-[#E3E3E3] bg-white p-4">
      {falloAviso && (
        <p className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900" role="alert">
          No pudimos guardar tu forma de pago o avisar al dueño. Elígela de nuevo abajo y toca el botón para avisarle.
        </p>
      )}
      <div className="flex items-center justify-between gap-3 rounded-xl bg-amber-50 px-3 py-2 text-amber-900">
        <span className="text-sm">{enEfectivo ? "Avisa al dueño antes de" : "Paga y avisa antes de"}</span>
        <span className="font-mono text-xl font-bold tabular-nums">{restante !== null ? mmss(restante) : "--:--"}</span>
      </div>

      <div>
        <p className="text-sm text-[#5A5A5A]">{enEfectivo ? "Pagarás al llegar a la cancha" : "Paga exactamente"}</p>
        <button type="button" onClick={() => copiar(String(p.monto))} className="text-3xl font-extrabold text-[#1B1B1B]">
          {soles(p.monto)}
        </button>
      </div>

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
                className={`flex w-full items-center justify-between gap-3 rounded-xl border-2 px-3 py-2.5 text-left ${
                  medio === m.clave ? "border-[#6D28D9] bg-[#F5F3FF]" : "border-[#E3E3E3]"
                }`}
              >
                <span>
                  <span className="block text-xs text-[#5A5A5A]">{m.titulo}</span>
                  <span className={m.sinCopiar ? "text-base font-bold" : "font-mono text-base font-bold tracking-wide"}>
                    {m.dato}
                  </span>
                </span>
                <span className="text-xs font-bold text-[#6D28D9]">
                  {m.sinCopiar ? (medio === m.clave ? "✓ Elegido" : "Elegir") : copiado === m.dato ? "¡Copiado!" : "Copiar"}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        !pagos.qr && (
          <p className="rounded-xl bg-[#F4F4F4] p-3 text-sm text-[#5A5A5A]">
            Coordina el pago con el dueño por WhatsApp.
          </p>
        )
      )}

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

      <button
        type="button"
        onClick={yaPague}
        disabled={avisando || (!!pagos.titular && !nombreVerificado && !enEfectivo)}
        className="boton-morado flex items-center justify-center gap-2 rounded-xl py-3.5 font-bold text-white disabled:opacity-60"
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
          <path d="M20 6L9 17l-5-5" />
        </svg>
        {avisando
          ? "Avisando…"
          : enEfectivo
            ? "Pagaré en efectivo · Avisar al dueño"
            : "Ya pagué · Avisar al dueño"}
      </button>
      <p className="text-center text-xs text-[#5A5A5A]">
        {enEfectivo
          ? "Al avisar, tu horario queda separado hasta que el dueño confirme tu reserva. Lleva el monto exacto."
          : "Al avisar, tu horario queda separado hasta que el dueño confirme el pago."}
      </p>

      {error && (
        <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
