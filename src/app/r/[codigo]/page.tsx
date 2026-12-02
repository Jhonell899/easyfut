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

// El estado de una reserva cambia (pago, expiración): siempre datos frescos
export const dynamic = "force-dynamic";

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
};

const hora = (iso: string) => fmtFecha(iso, { hour: "2-digit", minute: "2-digit", hour12: false });

const ESTADOS: Record<string, { texto: string; clase: string }> = {
  pendiente: { texto: "Pendiente de pago", clase: "bg-amber-50 text-amber-800" },
  revision: { texto: "Pago en revisión", clase: "bg-[#EDE9FE] text-[#6D28D9]" },
  confirmada: { texto: "Confirmada", clase: "bg-[#DCF5EA] text-[#0F7A55]" },
  cancelada: { texto: "Cancelada", clase: "bg-red-50 text-red-700" },
  expirada: { texto: "Expirada", clase: "bg-[#F4F4F4] text-[#5A5A5A]" },
  no_asistio: { texto: "No se presentó", clase: "bg-[#F4F4F4] text-[#5A5A5A]" },
};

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

  // Una pendiente cuyo plazo ya venció se muestra como expirada aunque
  // la tarea automática todavía no la haya marcado.
  // (En efectivo, también si el dueño no la confirmó a tiempo; migración 034.)
  const vencida =
    reserva.estado === "pendiente" &&
    reserva.expira_en !== null &&
    new Date(reserva.expira_en).getTime() < Date.now();
  const finMs = new Date(reserva.fin).getTime();
  const jugado = finMs < Date.now();
  const enEfectivo = reserva.medio_pago === "efectivo";
  const haceMenosDe30Dias = Date.now() - finMs < 30 * 24 * 3600 * 1000;

  const estado =
    ESTADOS[vencida ? "expirada" : reserva.estado === "pendiente" && reserva.pago_avisado_en ? "revision" : reserva.estado];

  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col gap-5 p-5">
      <Link href="/" className="text-sm font-medium text-[#6D28D9]">
        ← Todas las canchas
      </Link>

      <div className="flex flex-col gap-2">
        <span className={`self-start rounded-full px-3 py-1 text-xs font-medium ${estado.clase}`}>
          {estado.texto}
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

      {reserva.estado === "pendiente" && !vencida && (
        <PagoReserva
          codigo={reserva.codigo}
          monto={Number(reserva.monto)}
          expiraEn={reserva.expira_en}
          pagoAvisadoEn={reserva.pago_avisado_en ?? null}
          pagos={reserva.medios_pago}
          medioInicial={reserva.medio_pago ?? medio}
          falloAviso={aviso === "fallo"}
          ahoraServidor={Date.now()}
          duenoNombre={reserva.dueno_nombre ?? null}
          duenoCelular={reserva.dueno_celular ?? null}
          nombreCliente={reserva.nombre_cliente ?? null}
          canchaNombre={reserva.cancha_nombre}
          canchaId={reserva.cancha_id ?? ""}
          pagosCambiadoEn={reserva.medios_pago_cambiado_en ?? null}
          cuando={`${fmtFecha(reserva.inicio, { weekday: "long", day: "numeric", month: "long" })}, ${hora(reserva.inicio)} – ${hora(reserva.fin)}`}
        />
      )}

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

      {vencida && (
        <p className="rounded-2xl bg-[#F4F4F4] p-4 text-sm text-[#5A5A5A]">
          {reserva.pago_avisado_en
            ? "El dueño no confirmó a tiempo tu reserva en efectivo y el horario se liberó. Puedes hacer una nueva reserva."
            : "Pasaron los 10 minutos sin aviso de pago y el horario se liberó. Puedes hacer una nueva reserva."}
        </p>
      )}

      {reserva.estado === "cancelada" &&
        (reserva.cancelada_por ? (
          <EstadoDevolucion
            codigo={reserva.codigo}
            canceladaPor={reserva.cancelada_por}
            motivo={reserva.motivo_cancelacion ?? null}
            monto={reserva.devolucion_monto == null ? null : Number(reserva.devolucion_monto)}
            venceEn={reserva.devolucion_vence_en ?? null}
            devueltaEn={reserva.devuelta_en ?? null}
            reclamadaEn={reserva.devolucion_reclamada_en ?? null}
            enEfectivo={enEfectivo}
          />
        ) : (
          <p className="rounded-2xl bg-red-50 p-4 text-sm text-red-700">
            Esta reserva fue cancelada y el horario quedó libre.
          </p>
        ))}

      {(reserva.estado === "confirmada" || (reserva.estado === "pendiente" && !!reserva.pago_avisado_en)) && (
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
      {reserva.estado !== "expirada" && <CasoReporte codigo={reserva.codigo} />}

      <AccionesReserva
        codigo={reserva.codigo}
        canchaNombre={reserva.cancha_nombre}
        direccion={reserva.direccion}
        inicio={reserva.inicio}
        fin={reserva.fin}
        cuando={`${fmtFecha(reserva.inicio, { weekday: "long", day: "numeric", month: "long" })}, ${hora(reserva.inicio)} – ${hora(reserva.fin)}`}
        puedeCancelar={reserva.estado === "pendiente" && !vencida && !reserva.pago_avisado_en}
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
