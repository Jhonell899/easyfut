import Link from "next/link";
import { notFound } from "next/navigation";
import { supabaseServidor } from "@/lib/sesionServidor";
import AvisoConfig from "@/components/AvisoConfig";
import { fmtFecha, soles } from "@/lib/horario";
import PagoReserva from "@/components/PagoReserva";
import AccionesReserva from "@/components/AccionesReserva";
import PedirCancelacion from "@/components/PedirCancelacion";
import CalificarReserva from "@/components/CalificarReserva";
import EnlaceChat from "@/components/EnlaceChat";
import ClaveEfectivo from "@/components/ClaveEfectivo";
import EstadoDevolucion from "@/components/EstadoDevolucion";
import CasoReporte from "@/components/CasoReporte";
import DisputaFalta from "@/components/DisputaFalta";
import { CLASE_TONO, etiquetaFase, fasePago, type FasePago } from "@/lib/estadoPago";

// El estado de una reserva cambia (pago, expiración): siempre datos frescos
export const dynamic = "force-dynamic";

// Página privada de cada reserva: con título, pero sin aparecer en buscadores
export const metadata = { title: "Tu reserva", robots: { index: false, follow: false } };

type Reserva = {
  codigo: string;
  estado: "pendiente" | "confirmada" | "cancelada" | "expirada" | "bloqueo" | "no_asistio";
  inicio: string;
  fin: string;
  monto: number;
  cancha_nombre: string;
  direccion: string;
  expira_en: string | null;
  // Desde la migración 006
  cancha_id?: string;
  cancha_slug?: string;
  nombre_cliente?: string | null;
  medios_pago?: unknown;
  dueno_nombre?: string | null;
  dueno_celular?: string | null;
  pago_avisado_en?: string | null;
  medios_pago_cambiado_en?: string | null; // migración 015 (019: nombre nuevo)
  politica_cancelacion?: string | null; // migración 016
  medio_pago?: string | null; // migración 026: cómo dijo que va a pagar
  pagado_en?: string | null; // migración 029: el dueño recibió el efectivo con el código
  // Migración 030: cancelación del dueño y devolución
  cancelada_por?: "cancha" | "jugador" | null;
  motivo_cancelacion?: string | null;
  devolucion_monto?: number | null;
  devolucion_vence_en?: string | null;
  devuelta_en?: string | null;
  devolucion_reclamada_en?: string | null;
  // Migración 034: ¿quien mira es el jugador, el dueño o el admin? Si no, sin datos personales
  es_parte?: boolean;
  // Migración 035: quien mira es el jugador, y si tiene una falta en esta reserva
  soy_jugador?: boolean;
  falta_estado?: "vigente" | "en_disputa" | "resuelta" | "anulada" | null;
  // Migración 038: los pasos del pago
  operacion_pago?: string | null;
  responder_antes?: string | null;
  rechazo_en?: string | null;
  reclamo_en?: string | null;
  reclamo_nota?: string | null;
  rechazo_mantenido_en?: string | null;
  monto_recibido?: number | null;
  diferencia_avisada_en?: string | null;
  pago_tardio?: "esperando" | "llego" | "no_llego" | null;
  pago_tardio_en?: string | null;
  pago_rechazado_en?: string | null;
  devolucion_motivo?: "cierre" | "cancha" | "jugador" | "pago" | null;
};

// Fases en las que el jugador ve la tarjeta de pago (pagar, esperar, responder…)
const FASES_PAGO = new Set<FasePago["fase"]>([
  "por_pagar",
  "vencida",
  "efectivo_vencida",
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

const hora = (iso: string) => fmtFecha(iso, { hour: "2-digit", minute: "2-digit", hour12: false });

export default async function PaginaReserva({
  params,
  searchParams,
}: {
  params: Promise<{ codigo: string }>;
  searchParams: Promise<{ medio?: string; aviso?: string }>;
}) {
  const { codigo } = await params;
  // Forma de pago que el jugador eligió al reservar (efectivo, yape, plin, banco)
  const { medio, aviso } = await searchParams;

  // Con la sesión de quien mira: así la base decide si puede ver los datos personales (034)
  const supabase = await supabaseServidor();
  if (!supabase) {
    return (
      <main className="mx-auto flex min-h-screen max-w-xl flex-col gap-4 p-5">
        <AvisoConfig />
      </main>
    );
  }

  // Lo que ya venció se cierra con su resultado antes de mostrarlo (sin reloj en el servidor; 038)
  const { error: errorCierre } = await supabase.rpc("cerrar_vencidas", { p_codigo: codigo });
  if (errorCierre && !/does not exist|schema cache|Could not find/i.test(errorCierre.message))
    console.error("No se pudo cerrar la reserva vencida:", errorCierre.message);

  const { data, error } = await supabase.rpc("obtener_reserva", { p_codigo: codigo });
  const reserva = (data as Reserva[] | null)?.[0];

  if (error) {
    return (
      <main className="mx-auto flex min-h-screen max-w-xl flex-col gap-4 p-5">
        <p className="rounded-xl bg-red-50 p-4 text-sm text-red-700">
          No pudimos consultar la reserva. Inténtalo de nuevo en unos minutos.
        </p>
      </main>
    );
  }
  if (!reserva || reserva.estado === "bloqueo") notFound();
  if (reserva.es_parte === false) return <ReservaAjena reserva={reserva} />;

  // En qué punto del pago está (migración 038). Una pendiente cuyo plazo ya venció se ve
  // como vencida aunque todavía no se haya cerrado.
  const ahora = Date.now();
  const fase = fasePago(reserva, ahora);
  const etiqueta = etiquetaFase(fase, "jugador");
  const vencida = fase.fase === "vencida" || fase.fase === "efectivo_vencida";
  const finMs = new Date(reserva.fin).getTime();
  const jugado = finMs < ahora;
  const enEfectivo = reserva.medio_pago === "efectivo";
  const haceMenosDe30Dias = ahora - finMs < 30 * 24 * 3600 * 1000;
  // Ya avisó el pago y espera al dueño (puede pedir cancelar)
  const esperandoDueno = fase.fase === "esperando_dueno" || fase.fase === "efectivo_esperando";
  const hayDevolucion = reserva.devolucion_monto != null;

  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col gap-5 p-5">
      <Link href="/" className="text-sm font-medium text-[#6D28D9]">
        ← Todas las canchas
      </Link>

      <div className="flex flex-col gap-2">
        <span className={`self-start rounded-full px-3 py-1 text-xs font-bold ${CLASE_TONO[etiqueta.tono]}`}>
          {etiqueta.texto}
        </span>
        <h1 className="text-2xl font-bold text-[#1B1B1B]">Reserva {reserva.codigo}</h1>
        <p className="text-sm text-[#5A5A5A]">
          Guarda este código: lo necesitas para consultar tu reserva.
        </p>
      </div>

      <dl className="divide-y divide-[#E3E3E3] rounded-2xl border border-[#E3E3E3] bg-white text-sm">
        <Fila nombre="Cancha" valor={reserva.cancha_nombre} />
        <Fila nombre="Dirección" valor={reserva.direccion} />
        <Fila
          nombre="Fecha"
          valor={fmtFecha(reserva.inicio, { weekday: "long", day: "numeric", month: "long" })}
        />
        <Fila
          nombre="Hora"
          valor={`${fmtFecha(reserva.inicio, { hour: "2-digit", minute: "2-digit", hour12: false })} – ${fmtFecha(reserva.fin, { hour: "2-digit", minute: "2-digit", hour12: false })}`}
        />
        <Fila nombre="Total" valor={soles(reserva.monto)} fuerte />
      </dl>

      {/* El pago: solo su jugador lo ve y lo responde (el dueño lo hace desde su panel) */}
      {FASES_PAGO.has(fase.fase) &&
        (reserva.soy_jugador ? (
          <PagoReserva
            codigo={reserva.codigo}
            r={reserva}
            pagos={reserva.medios_pago}
            medioInicial={reserva.medio_pago ?? medio}
            falloAviso={aviso === "fallo"}
            ahoraServidor={ahora}
            duenoNombre={reserva.dueno_nombre ?? null}
            pagosCambiadoEn={reserva.medios_pago_cambiado_en ?? null}
          />
        ) : (
          reserva.estado === "pendiente" && (
            <p className="rounded-2xl bg-[#F5F3FF] p-4 text-sm text-[#4C1D95]">
              Esta es la página del jugador. Responde su pago desde{" "}
              <Link href="/panel" className="font-bold underline">
                tu panel
              </Link>
              .
            </p>
          )
        ))}

      {reserva.estado === "confirmada" && !jugado && (
        <p className="rounded-2xl bg-[#DCF5EA] p-4 text-sm font-medium text-[#0F7A55]">
          {!enEfectivo
            ? "¡Listo! El dueño confirmó tu pago. Te esperamos en la cancha."
            : reserva.pagado_en
              ? "¡Listo! Pagaste en efectivo y el dueño lo confirmó."
              : `¡Listo! El dueño confirmó tu reserva. Lleva ${soles(reserva.monto)} en efectivo.`}
        </p>
      )}

      {/* Efectivo: el código de pago que el jugador le dicta al dueño en la cancha */}
      {enEfectivo &&
        !reserva.pagado_en &&
        !jugado &&
        (reserva.estado === "confirmada" || (reserva.estado === "pendiente" && !!reserva.pago_avisado_en)) && (
          <ClaveEfectivo codigo={reserva.codigo} monto={Number(reserva.monto)} />
        )}

      {/* Chat con el dueño: solo aparece para el dueño o el jugador, cuando el pago se confirmó en la app */}
      {reserva.estado === "confirmada" && <EnlaceChat codigo={reserva.codigo} />}

      {/* Después del partido: calificar la cancha (solo reservas pagadas, hasta 30 días) */}
      {reserva.estado === "confirmada" && jugado && haceMenosDe30Dias && (
        <CalificarReserva codigo={reserva.codigo} canchaNombre={reserva.cancha_nombre} />
      )}

      {/* Devolución: el dueño canceló, o un pago que llegó tarde o incompleto (030 y 038) */}
      {((reserva.estado === "cancelada" && reserva.cancelada_por) || hayDevolucion) ? (
        <EstadoDevolucion
          codigo={reserva.codigo}
          canceladaPor={reserva.cancelada_por ?? "cancha"}
          titulo={
            reserva.devolucion_motivo === "pago"
              ? reserva.pago_tardio === "llego"
                ? "Tu pago llegó cuando el horario ya no estaba: el dueño te lo devuelve."
                : reserva.estado === "cancelada"
                  ? "Tu reserva se canceló."
                  : undefined
              : undefined
          }
          motivo={reserva.motivo_cancelacion ?? null}
          monto={reserva.devolucion_monto == null ? null : Number(reserva.devolucion_monto)}
          venceEn={reserva.devolucion_vence_en ?? null}
          devueltaEn={reserva.devuelta_en ?? null}
          reclamadaEn={reserva.devolucion_reclamada_en ?? null}
          enEfectivo={enEfectivo}
        />
      ) : (
        reserva.estado === "cancelada" &&
        (fase.fase === "cancelada" && fase.pagoFalso ? (
          <p className="rounded-2xl bg-red-50 p-4 text-sm text-red-700">
            La reserva se canceló porque el dueño no recibió el pago
            {reserva.motivo_cancelacion ? ` (${reserva.motivo_cancelacion.toLowerCase()})` : ""}. Si sí pagaste,
            repórtalo a EasyFut abajo con tu constancia.
          </p>
        ) : (
          <p className="rounded-2xl bg-red-50 p-4 text-sm text-red-700">
            Esta reserva fue cancelada y el horario quedó libre.
          </p>
        ))
      )}

      {(reserva.estado === "confirmada" || esperandoDueno) && (
        <PedirCancelacion
          codigo={reserva.codigo}
          inicio={reserva.inicio}
          monto={Number(reserva.monto)}
          politica={reserva.politica_cancelacion}
          canchaNombre={reserva.cancha_nombre}
          cuando={`${fmtFecha(reserva.inicio, { weekday: "long", day: "numeric", month: "long" })}, ${hora(reserva.inicio)}`}
          duenoCelular={reserva.dueno_celular ?? null}
          enEfectivo={enEfectivo}
        />
      )}

      {/* No se presentó: el jugador puede decir "Sí fui" (035) */}
      {(reserva.estado === "no_asistio" || reserva.falta_estado === "anulada") && reserva.soy_jugador && reserva.falta_estado && (
        <DisputaFalta codigo={reserva.codigo} estado={reserva.falta_estado} />
      )}

      {/* Reportar a EasyFut (jugador o dueño, cada uno con su conversación aparte) */}
      {(reserva.estado !== "expirada" || !!reserva.pago_tardio) && <CasoReporte codigo={reserva.codigo} />}

      <AccionesReserva
        codigo={reserva.codigo}
        canchaNombre={reserva.cancha_nombre}
        direccion={reserva.direccion}
        inicio={reserva.inicio}
        fin={reserva.fin}
        cuando={`${fmtFecha(reserva.inicio, { weekday: "long", day: "numeric", month: "long" })}, ${hora(reserva.inicio)} – ${hora(reserva.fin)}`}
        puedeCancelar={fase.fase === "por_pagar"}
        activa={reserva.estado === "confirmada" || (reserva.estado === "pendiente" && !vencida)}
      />

      <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm font-medium text-[#6D28D9]">
        <Link href="/reservas">Ver mis reservas</Link>
        {reserva.cancha_slug && <Link href={`/c/${reserva.cancha_slug}`}>Reservar otra vez en esta cancha</Link>}
      </div>
    </main>
  );
}

function Fila({ nombre, valor, fuerte }: { nombre: string; valor: string; fuerte?: boolean }) {
  return (
    <div className="flex justify-between gap-4 p-4">
      <dt className="text-[#5A5A5A]">{nombre}</dt>
      <dd className={`text-right ${fuerte ? "font-bold" : ""} text-[#1B1B1B]`}>
        {valor}
      </dd>
    </div>
  );
}

/** Reserva vista por alguien que no es su jugador ni el dueño: sin datos personales (034). */
function ReservaAjena({ reserva }: { reserva: Reserva }) {
  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col gap-5 p-5">
      <Link href="/" className="text-sm font-medium text-[#6D28D9]">
        ← Todas las canchas
      </Link>
      <h1 className="text-2xl font-bold text-[#1B1B1B]">Reserva {reserva.codigo}</h1>
      <dl className="divide-y divide-[#E3E3E3] rounded-2xl border border-[#E3E3E3] bg-white text-sm">
        <Fila nombre="Cancha" valor={reserva.cancha_nombre} />
        <Fila nombre="Fecha" valor={fmtFecha(reserva.inicio, { weekday: "long", day: "numeric", month: "long" })} />
        <Fila nombre="Hora" valor={`${hora(reserva.inicio)} – ${hora(reserva.fin)}`} />
      </dl>
      <div className="flex flex-col gap-2 rounded-2xl bg-[#F5F3FF] p-4 text-sm text-[#4C1D95]">
        <p>
          Para ver los detalles, pagar o hablar con la cancha, ingresa con la cuenta con la que hiciste esta reserva.
        </p>
        <Link
          href={`/ingresar?next=${encodeURIComponent(`/r/${reserva.codigo}`)}`}
          className="boton-morado self-start rounded-xl px-4 py-2 font-bold text-white"
        >
          Ingresar
        </Link>
      </div>
    </main>
  );
}
