"use client";

import { cloneElement, isValidElement, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import Link from "next/link";
import { supabaseNavegador } from "@/lib/sesionNavegador";
import { avisarAlDueno } from "@/lib/avisosPush";
import { guardarCodigo } from "@/lib/misReservas";
import { leerSmsActivo } from "@/lib/sms";
import CodigoSms from "@/components/CodigoSms";
import type { IdMedio } from "@/lib/rentador";
import {
  aMinutos,
  diaSemana,
  fmtFecha,
  fmtMinutos,
  hoyLima,
  instante,
  soles,
  sumarDias,
} from "@/lib/horario";

export type FranjaReserva = {
  dia_semana: number;
  hora_inicio: string;
  hora_fin: string;
  precio_hora: number;
};

type Props = {
  canchaId: string;
  /** Formas de pago que activó el dueño; el jugador elige una primero */
  medios?: { id: IdMedio; texto: string; icono: string }[];
  turnoMin: number;
  franjas: FranjaReserva[];
  /** Días que el dueño cerró (migración 030); hasta vacío = hasta nuevo aviso */
  cierres?: CierreReserva[];
};

export type CierreReserva = { desde: string; hasta: string | null; motivo: string | null };
const SIN_CIERRES: CierreReserva[] = [];

// minutos desde medianoche; en_espera = reservado sin confirmar; libera = cuándo vence (ms) si no avisó pago
type Rango = { ini: number; fin: number; enEspera: boolean; libera: number | null };
// espera: "En espera" (sin confirmar). liberaEn = ms en que se libera, o null si espera al dueño
type Slot = { ini: number; fin: number; monto: number; ocupado: boolean; espera: { liberaEn: number | null } | null };

const DIAS_VISIBLES = 14;

const ERRORES: Record<string, string> = {
  cancha_no_disponible: "Esta cancha ya no está disponible.",
  horario_pasado: "Ese horario ya pasó. Elige otro.",
  datos_invalidos: "Revisa tu nombre y celular (9 dígitos, empieza con 9).",
  duracion_invalida: "La duración elegida no es válida para esta cancha.",
  cruza_medianoche: "La reserva no puede pasar de la medianoche.",
  fuera_de_horario: "Ese horario está fuera de la atención de la cancha.",
  horario_ocupado: "Alguien acaba de reservar ese horario. Elige otro.",
  requiere_cuenta: "Para reservar necesitas ingresar a tu cuenta.",
  sin_celular: "Vincula un celular a tu cuenta para poder reservar.",
  celular_sin_verificar: "Verifica tu celular con el código SMS para poder reservar.",
  cancha_sin_saldo: "Esta cancha no está recibiendo reservas por ahora. Prueba con otra cancha o escríbele al dueño.",
  // Protección contra reservas falsas (migración 009)
  cliente_bloqueado: "Este número no puede hacer reservas aquí. Si crees que es un error, comunícate con la cancha.",
  // Suspendida por un admin por faltas (migración 029)
  cuenta_suspendida:
    "Tu cuenta está suspendida por no presentarte a reservas en efectivo. Escríbenos a easyfutinquiries@gmail.com.",
  pendiente_activa:
    "Ya tienes una reserva sin pagar. Págala y avisa al dueño, o espera a que venza (10 minutos), para separar otra. La encuentras en \"Mis reservas\".",
  demasiadas_sin_confirmar:
    "Tienes 2 reservas esperando que el dueño confirme el pago. Cuando las confirme podrás reservar otra.",
  limite_conexion: "Hay demasiadas reservas sin pagar desde esta conexión. Paga una o espera a que venzan.",
  muy_lejos: "Solo se puede reservar con hasta 30 días de anticipación.",
  cancha_cerrada: "La cancha está cerrada ese día. Elige otra fecha.",
  demasiadas_cancelaciones: "Cancelaste varias reservas hoy. Podrás volver a reservar mañana.",
  demasiadas_vencidas:
    "Dejaste vencer varias reservas sin pagar esta semana, así que no puedes reservar por unos días.",
};

function mensajeError(msg: string): string {
  const clave = Object.keys(ERRORES).find((k) => msg.includes(k));
  return clave ? ERRORES[clave] : "No pudimos crear la reserva. Inténtalo de nuevo.";
}

function textoDuracion(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (!m) return h === 1 ? "1 hora" : `${h} horas`;
  return h ? `${h} h ${m} min` : `${m} min`;
}

const diaLargo = (f: string) =>
  fmtFecha(`${f}T12:00:00Z`, { weekday: "long", day: "numeric", month: "long" });

const conMayuscula = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);


export default function Reservar({ canchaId, medios = [], turnoMin, franjas, cierres }: Props) {
  const router = useRouter();
  const supabase = supabaseNavegador();
  const ruta = usePathname();
  const formRef = useRef<HTMLFormElement & HTMLDivElement>(null);

  const [hoy] = useState(hoyLima);
  const diasConAtencion = useMemo(() => new Set(franjas.map((f) => f.dia_semana)), [franjas]);
  const fechas = useMemo(
    () => Array.from({ length: DIAS_VISIBLES }, (_, i) => sumarDias(hoy, i)),
    [hoy]
  );
  // Un día se puede reservar si la cancha atiende y el dueño no lo cerró
  const listaCierres = cierres ?? SIN_CIERRES;
  const cierreDe = useCallback(
    (f: string) => listaCierres.find((c) => f >= c.desde && (!c.hasta || f <= c.hasta)) ?? null,
    [listaCierres]
  );
  const abre = useCallback((f: string) => diasConAtencion.has(diaSemana(f)) && !cierreDe(f), [diasConAtencion, cierreDe]);
  // Cierres que caen en los días que se muestran (para avisar arriba de las fechas)
  const cierresVisibles = listaCierres.filter(
    (c) => c.desde <= fechas[fechas.length - 1] && (!c.hasta || c.hasta >= fechas[0])
  );

  const [fecha, setFecha] = useState(() => fechas.find((f) => abre(f)) ?? hoy);
  const [duracion, setDuracion] = useState(turnoMin);
  const [elegido, setElegido] = useState<Slot | null>(null);
  const [ocupados, setOcupados] = useState<Rango[] | null>(null);
  const [errorCarga, setErrorCarga] = useState(false);
  const [ahora, setAhora] = useState(0);
  const [recarga, setRecarga] = useState(0);

  const [nombre, setNombre] = useState("");
  // Celular vinculado a la cuenta: la reserva siempre usa este número.
  // Con la verificación por SMS encendida (040), solo cuenta el número verificado.
  const [celularCuenta, setCelularCuenta] = useState<string | null>(null);
  const [celularContacto, setCelularContacto] = useState<string | null>(null);
  const [sms, setSms] = useState(false);
  const [usuarioId, setUsuarioId] = useState<string | null>(null);
  const [editandoCelular, setEditandoCelular] = useState(false);
  const [celular, setCelular] = useState("");
  const [guardandoCelular, setGuardandoCelular] = useState(false);
  const [errorCelular, setErrorCelular] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Paso 1: cómo va a pagar (si el dueño tiene una sola forma de pago, ya queda elegida)
  const [medio, setMedio] = useState<IdMedio | null>(medios.length === 1 ? medios[0].id : null);
  const faltaMedio = medios.length > 0 && !medio;
  // Efectivo: no paga nada antes, así que se compromete a ir (si no va, recibe una falta)
  const [compromiso, setCompromiso] = useState(false);
  const faltaCompromiso = medio === "efectivo" && !compromiso;
  const [conCuenta, setConCuenta] = useState<boolean | null>(null);

  // Si hay sesión, autocompletar con los datos del perfil
  useEffect(() => {
    if (!supabase) return;
    (async () => {
      const { data } = await supabase.auth.getUser();
      if (!data.user) return setConCuenta(false);
      setConCuenta(true);
      setUsuarioId(data.user.id);
      const [{ data: p }, smsActivo] = await Promise.all([
        supabase.from("usuarios").select("nombre, celular, celular_verificado").eq("id", data.user.id).maybeSingle(),
        leerSmsActivo(supabase),
      ]);
      if (p?.nombre) setNombre((n) => n || p.nombre);
      const limpiar = (v?: string | null) => {
        const d = (v ?? "").replace(/\D/g, "");
        return /^9\d{8}$/.test(d) ? d : null;
      };
      const verificado = limpiar(p?.celular_verificado);
      setSms(smsActivo);
      setCelularContacto(limpiar(p?.celular));
      setCelularCuenta(smsActivo ? verificado : (verificado ?? limpiar(p?.celular)));
    })();
  }, [supabase]);

  // Al cambiar de día o de cancha se empieza de cero. Una recarga en segundo plano (otra
  // reserva se liberó) NO borra lo que el jugador eligió ni su formulario.
  useEffect(() => {
    setOcupados(null);
    setElegido(null);
  }, [canchaId, fecha]);

  // Horarios ocupados del día elegido
  useEffect(() => {
    let cancelado = false;
    setErrorCarga(false);
    setAhora(Date.now());

    (async () => {
      if (!supabase) return setErrorCarga(true);
      const desde = instante(fecha, 0);
      const { data, error } = await supabase.rpc("horarios_ocupados", {
        p_cancha_id: canchaId,
        p_desde: desde.toISOString(),
        p_hasta: instante(fecha, 1440).toISOString(),
      });
      if (cancelado) return;
      if (error) return setErrorCarga(true);
      const nuevos = (data as { inicio: string; fin: string; en_espera?: boolean; libera_en?: string | null }[]).map((r) => ({
        ini: (new Date(r.inicio).getTime() - desde.getTime()) / 60_000,
        fin: (new Date(r.fin).getTime() - desde.getTime()) / 60_000,
        enEspera: !!r.en_espera,
        libera: r.libera_en ? new Date(r.libera_en).getTime() : null,
      }));
      setOcupados(nuevos);
      // Si el horario elegido quedó ocupado en la recarga, se deselecciona
      setElegido((e) => (e && nuevos.some((o) => e.ini < o.fin && o.ini < e.fin) ? null : e));
    })();

    return () => {
      cancelado = true;
    };
  }, [supabase, canchaId, fecha, recarga]);

  useEffect(() => setElegido(null), [duracion]);

  // Reloj para la cuenta de "En espera"; al vencer una, se vuelve a consultar
  const [reloj, setReloj] = useState(0);
  useEffect(() => {
    setReloj(Date.now());
    const t = setInterval(() => setReloj(Date.now()), 15000);
    return () => clearInterval(t);
  }, []);
  // Una sola recarga por cada espera vencida: si el reloj del celular va adelantado, el
  // servidor puede seguir devolviéndola un rato y no se debe consultar en bucle
  const reintentado = useRef(0);
  useEffect(() => {
    if (!reloj || !ocupados) return;
    const vencidas = ocupados.filter((o) => o.libera !== null && o.libera <= reloj).map((o) => o.libera as number);
    if (vencidas.length === 0) return;
    const ultima = Math.max(...vencidas);
    if (ultima <= reintentado.current) return;
    reintentado.current = ultima;
    setRecarga((n) => n + 1);
  }, [reloj, ocupados]);

  // Al elegir un horario, llevar al cliente al formulario
  useEffect(() => {
    if (elegido) formRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [elegido]);

  const franjasDelDia = useMemo(
    () =>
      franjas
        .filter((f) => f.dia_semana === diaSemana(fecha))
        .sort((a, b) => aMinutos(a.hora_inicio) - aMinutos(b.hora_inicio)),
    [franjas, fecha]
  );

  const duraciones = useMemo(() => {
    const maxFranja = Math.max(
      0,
      ...franjasDelDia.map((f) => aMinutos(f.hora_fin) - aMinutos(f.hora_inicio))
    );
    return [1, 2, 3].map((k) => k * turnoMin).filter((d) => d <= maxFranja);
  }, [franjasDelDia, turnoMin]);

  // Horarios futuros (los pasados no se muestran)
  const slots = useMemo<Slot[]>(() => {
    if (!ocupados) return [];
    const lista: Slot[] = [];
    for (const f of franjasDelDia) {
      const a = aMinutos(f.hora_inicio);
      const b = aMinutos(f.hora_fin);
      for (let ini = a; ini + duracion <= b; ini += turnoMin) {
        if (instante(fecha, ini).getTime() <= ahora) continue;
        const fin = ini + duracion;
        const choques = ocupados.filter((o) => o.ini < fin && o.fin > ini);
        // "En espera" solo si todo lo que choca está sin confirmar
        const soloEspera = choques.length > 0 && choques.every((o) => o.enEspera);
        lista.push({
          ini,
          fin,
          monto: Math.round((Number(f.precio_hora) * duracion * 100) / 60) / 100,
          ocupado: choques.length > 0,
          espera: soloEspera
            ? { liberaEn: choques.some((o) => o.libera === null) ? null : Math.max(...choques.map((o) => o.libera!)) }
            : null,
        });
      }
    }
    return lista;
  }, [ocupados, franjasDelDia, duracion, turnoMin, fecha, ahora]);

  const siguienteDia = fechas.find((f) => f > fecha && abre(f));

  // La reserva usa el celular de la cuenta; "celular" es solo lo que se escribe para vincularlo
  const celularLimpio = celularCuenta ?? "";
  const nombreValido = nombre.trim().length >= 2;
  const celularValido = /^9\d{8}$/.test(celularLimpio);
  const celularNuevo = celular.replace(/\D/g, "");
  const celularNuevoValido = /^9\d{8}$/.test(celularNuevo);

  async function vincularCelular() {
    if (!supabase || !usuarioId || !celularNuevoValido) return;
    setGuardandoCelular(true);
    setErrorCelular(null);
    const { error } = await supabase.from("usuarios").update({ celular: celularNuevo }).eq("id", usuarioId);
    setGuardandoCelular(false);
    if (error) return setErrorCelular("No se pudo guardar el celular. Inténtalo de nuevo.");
    setCelularCuenta(celularNuevo);
    setEditandoCelular(false);
    setCelular("");
  }

  async function reservar(e: React.FormEvent) {
    e.preventDefault();
    if (!elegido || !supabase || !nombreValido || !celularValido || editandoCelular || faltaMedio || faltaCompromiso) return;
    setEnviando(true);
    setError(null);

    const { data, error } = await supabase.rpc("crear_reserva", {
      p_cancha_id: canchaId,
      p_inicio: instante(fecha, elegido.ini).toISOString(),
      p_fin: instante(fecha, elegido.fin).toISOString(),
      p_nombre: nombre.trim(),
      p_celular: celularLimpio,
    });

    const codigo = (data as { r_codigo: string }[] | null)?.[0]?.r_codigo;
    if (error || !codigo) {
      setEnviando(false);
      setError(mensajeError(error?.message ?? ""));
      if (error?.message.includes("horario_ocupado")) setRecarga((n) => n + 1);
      // El admin encendió el SMS mientras la página estaba abierta: se pide el código
      if (error?.message.includes("celular_sin_verificar")) {
        setSms(true);
        setCelularCuenta(null);
      }
      return;
    }

    guardarCodigo(codigo);
    // Queda guardado en la reserva cómo va a pagar: el dueño lo ve en su panel (migración 026)
    // Si algo de esto falla, la reserva ya existe: se abre igual y se avisa al jugador (035)
    let fallo = false;
    if (medio) {
      const { error: errorMedio } = await supabase.rpc("elegir_medio_pago", { p_codigo: codigo, p_medio: medio });
      if (errorMedio) fallo = true;
    }
    // Efectivo: no hay nada que pagar ahora, así que reservar ya avisa al dueño
    if (medio === "efectivo" && !fallo) {
      const { error: errorAviso } = await supabase.rpc("avisar_pago", { p_codigo: codigo });
      // Aviso push al celular del dueño (migración 033)
      if (errorAviso) fallo = true;
      else avisarAlDueno(codigo);
    }
    // La página de la reserva abre directo con la forma de pago elegida
    const params = new URLSearchParams();
    if (medio) params.set("medio", medio);
    if (fallo) params.set("aviso", "fallo");
    // (toString en vez de .size: .size no existe en iPhone con iOS 16 ni en Android viejos)
    const consulta = params.toString();
    router.push(`/r/${codigo}${consulta ? `?${consulta}` : ""}`);
  }

  // Números de los pasos: el pago va primero cuando hay formas de pago
  const pasoDia = medios.length > 0 ? 2 : 1;
  const pasoHora = pasoDia + (duraciones.length > 1 ? 2 : 1);

  return (
    <section className="flex flex-col gap-6" aria-labelledby="titulo-reserva">
      <h2 id="titulo-reserva" className="text-xl font-bold text-[#1B1B1B]">
        Reserva tu horario
      </h2>

      {/* Paso 1: cómo vas a pagar (lo que activó el dueño) */}
      {medios.length > 0 && (
        <Paso numero={1} titulo="¿Cómo vas a pagar?">
          <div className="grid grid-cols-2 gap-2" role="group" aria-label="Forma de pago">
            {medios.map((m) => {
              const activo = medio === m.id;
              return (
                <button
                  key={`${m.id}-${m.texto}`}
                  type="button"
                  aria-pressed={activo}
                  onClick={() => setMedio(m.id)}
                  className={`flex items-center gap-2 rounded-xl border-2 px-3 py-2.5 text-left text-sm transition-colors ${
                    activo
                      ? "border-[#6D28D9] bg-[#F5F3FF] font-bold text-[#5B21B6]"
                      : "border-[#E3E3E3] bg-white text-[#1B1B1B] hover:border-[#C4B5FD]"
                  }`}
                >
                  <span className="text-lg" aria-hidden="true">
                    {m.icono}
                  </span>
                  <span className="min-w-0 leading-tight">{m.texto}</span>
                </button>
              );
            })}
          </div>
          {medio === "efectivo" && (
            <label className="flex items-start gap-3 rounded-xl border-2 border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
              <input
                type="checkbox"
                checked={compromiso}
                onChange={(e) => setCompromiso(e.target.checked)}
                className="mt-0.5 h-5 w-5 shrink-0 accent-[#6D28D9]"
              />
              <span>
                <strong>Me comprometo a ir.</strong> Pago en efectivo al llegar y le doy al dueño mi código de pago. Si no me
                presento sin cancelar antes, mi cuenta recibe una falta y puede ser suspendida.
              </span>
            </label>
          )}
        </Paso>
      )}

      {/* Paso: día */}
      <Paso numero={pasoDia} titulo="Elige el día" detalle={<span className="capitalize">{fmtFecha(`${fecha}T12:00:00Z`, { month: "long" })}</span>}>
        {cierresVisibles.map((c) => (
          <p key={`${c.desde}-${c.hasta}`} className="rounded-xl bg-[#F4F4F4] px-3 py-2 text-xs text-[#4A4A4A]">
            🔒 Cerrado{" "}
            {c.hasta === c.desde
              ? `el ${fmtFecha(`${c.desde}T12:00:00Z`, { weekday: "long", day: "numeric", month: "long" })}`
              : c.hasta
                ? `del ${fmtFecha(`${c.desde}T12:00:00Z`, { day: "numeric", month: "short" })} al ${fmtFecha(`${c.hasta}T12:00:00Z`, { day: "numeric", month: "short" })}`
                : `desde el ${fmtFecha(`${c.desde}T12:00:00Z`, { day: "numeric", month: "long" })}, hasta nuevo aviso`}
            {c.motivo ? ` · ${c.motivo}` : ""}
          </p>
        ))}
        <div className="sin-scroll -mx-5 flex gap-2 overflow-x-auto px-5">
          {fechas.map((f) => {
            const activo = f === fecha;
            const atiende = abre(f);
            const cerrado = !!cierreDe(f);
            return (
              <button
                key={f}
                type="button"
                disabled={!atiende}
                onClick={() => setFecha(f)}
                aria-pressed={activo}
                className={`flex w-14 shrink-0 flex-col items-center gap-0.5 rounded-2xl border py-2.5 transition-colors ${
                  activo
                    ? "border-[#6D28D9] bg-[#6D28D9] text-white shadow-sm"
                    : "border-[#E3E3E3] bg-white text-[#1B1B1B] hover:border-[#6D28D9]"
                } disabled:border-transparent disabled:bg-[#F4F4F4] disabled:text-[#B0B0B0]`}
              >
                <span className={`text-[11px] capitalize ${activo ? "text-white/80" : "text-[#5A5A5A]"}`}>
                  {f === hoy ? "Hoy" : fmtFecha(`${f}T12:00:00Z`, { weekday: "short" }).replace(".", "")}
                </span>
                <span className="text-lg font-bold leading-none">{Number(f.slice(8))}</span>
                {cerrado && <span className="text-[10px] font-bold uppercase">Cerrado</span>}
              </button>
            );
          })}
        </div>
      </Paso>

      {/* Paso 2: duración */}
      {duraciones.length > 1 && (
        <Paso numero={pasoDia + 1} titulo="¿Cuánto tiempo vas a jugar?">
          <div className="grid grid-cols-3 gap-2">
            {duraciones.map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDuracion(d)}
                aria-pressed={d === duracion}
                className={`rounded-xl border py-2.5 text-sm transition-colors ${
                  d === duracion
                    ? "border-[#6D28D9] bg-[#EDE9FE] font-bold text-[#5B21B6]"
                    : "border-[#E3E3E3] text-[#1B1B1B] hover:border-[#6D28D9]"
                }`}
              >
                {textoDuracion(d)}
              </button>
            ))}
          </div>
        </Paso>
      )}

      {/* Paso 3: hora */}
      <Paso numero={pasoHora} titulo="Elige la hora de inicio">
        {errorCarga ? (
          <p className="rounded-xl bg-red-50 p-4 text-sm text-red-700">
            No pudimos cargar la disponibilidad. Recarga la página.
          </p>
        ) : !ocupados ? (
          <div className="grid grid-cols-3 gap-2" aria-label="Cargando horarios">
            {Array.from({ length: 6 }, (_, i) => (
              <div key={i} className="h-[60px] animate-pulse rounded-xl bg-[#F4F4F4]" />
            ))}
          </div>
        ) : slots.length === 0 || slots.every((s) => s.ocupado) ? (
          <div className="flex flex-col items-start gap-3 rounded-xl bg-[#F7F8F7] p-4 text-sm text-[#4A4A4A]">
            <p>
              {slots.length === 0 && fecha === hoy
                ? "Ya no quedan horarios para hoy."
                : slots.some((s) => s.espera?.liberaEn)
                  ? "Ahora no hay horarios libres, pero algunos están en espera y podrían liberarse en unos minutos."
                  : "No hay horarios libres este día."}
            </p>
            {siguienteDia && (
              <button
                type="button"
                onClick={() => setFecha(siguienteDia)}
                className="font-bold text-[#6D28D9]"
              >
                Ver el {diaLargo(siguienteDia)} →
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-3 gap-2">
            {slots.map((s) => {
              const activo = elegido?.ini === s.ini;
              return (
                <button
                  key={s.ini}
                  type="button"
                  disabled={s.ocupado}
                  onClick={() => setElegido(s)}
                  aria-pressed={activo}
                  className={`flex flex-col items-center rounded-xl border py-2 transition-colors ${
                    activo
                      ? "border-[#6D28D9] bg-[#6D28D9] text-white shadow-sm"
                      : "border-[#E3E3E3] bg-white text-[#1B1B1B] hover:border-[#6D28D9]"
                  } disabled:border-transparent ${
                    s.espera ? "disabled:bg-amber-50 disabled:text-amber-900/60" : "disabled:bg-[#F4F4F4] disabled:text-[#B0B0B0]"
                  }`}
                >
                  <span className="text-base font-bold">{fmtMinutos(s.ini)}</span>
                  <span
                    className={`text-[11px] ${
                      activo ? "text-white/80" : s.espera ? "font-bold text-amber-700" : s.ocupado ? "" : "text-[#5A5A5A]"
                    }`}
                  >
                    {s.espera
                      ? s.espera.liberaEn && reloj
                        ? `En espera · ${Math.max(1, Math.round((s.espera.liberaEn - Math.max(reloj, Date.now())) / 60000))} min`
                        : "En espera"
                      : s.ocupado
                        ? "Ocupado"
                        : soles(s.monto)}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </Paso>

      {/* Paso 4: sin cuenta no se reserva */}
      {elegido && conCuenta === false && (
        <div ref={formRef} className="scroll-mt-6">
          <Paso numero={pasoHora + 1} titulo="Ingresa para reservar">
            <div className="flex flex-col gap-3 rounded-2xl border border-[#E3E3E3] bg-white p-4">
              <p className="text-sm text-[#4A4A4A]">
                Para reservar necesitas una cuenta. Así el dueño sabe quién reservó y tus reservas quedan guardadas.
              </p>
              <div className="flex gap-2">
                <Link
                  href={`/ingresar?next=${encodeURIComponent(ruta)}`}
                  className="boton-morado flex-1 rounded-xl py-3 text-center font-bold text-white"
                >
                  Ingresar
                </Link>
                <Link
                  href={`/registro?next=${encodeURIComponent(ruta)}`}
                  className="flex-1 rounded-xl border border-[#6D28D9] py-3 text-center font-bold text-[#6D28D9]"
                >
                  Crear cuenta
                </Link>
              </div>
            </div>
          </Paso>
        </div>
      )}

      {/* Paso 4: datos */}
      {elegido && conCuenta === true && (
        <form id="form-reserva" ref={formRef} onSubmit={reservar} className="scroll-mt-6">
          <Paso numero={pasoHora + 1} titulo="Tus datos">
            <div className="flex flex-col gap-3">
              <Campo etiqueta="Nombre y apellido">
                <input
                  value={nombre}
                  onChange={(e) => setNombre(e.target.value)}
                  autoComplete="name"
                  placeholder="Ej. Juan Pérez"
                  required
                  className="w-full rounded-xl border border-[#E3E3E3] px-3 py-3 text-base outline-none focus:border-[#6D28D9] focus:ring-2 focus:ring-[#6D28D9]/20"
                />
              </Campo>
              {sms ? (
                // Verificación por SMS encendida (040): se reserva solo con el número verificado
                celularCuenta && !editandoCelular ? (
                  <div className="flex items-center justify-between gap-3 rounded-xl border border-[#E3E3E3] bg-[#F7F8F7] px-3 py-3">
                    <div className="min-w-0">
                      <p className="text-xs text-[#5A5A5A]">Celular verificado de tu cuenta</p>
                      <p className="font-bold text-[#1B1B1B]">
                        <span className="text-[#0F7A55]" aria-hidden="true">
                          ✓{" "}
                        </span>
                        {celularCuenta.replace(/(\d{3})(\d{3})(\d{3})/, "$1 $2 $3")}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setEditandoCelular(true)}
                      className="shrink-0 text-sm font-bold text-[#6D28D9]"
                    >
                      Cambiar
                    </button>
                  </div>
                ) : (
                  <div className="flex flex-col gap-2 rounded-xl border border-[#E3E3E3] p-3">
                    <p className="text-sm font-bold text-[#1B1B1B]">
                      {celularCuenta ? "Cambia tu celular" : "Verifica tu celular para reservar"}
                    </p>
                    <p className="text-xs text-[#5A5A5A]">
                      Te enviamos un código por SMS, solo esta vez. Usa el número donde tienes WhatsApp: por ahí coordinas con
                      el dueño.
                    </p>
                    <CodigoSms
                      celularInicial={celularCuenta ?? celularContacto}
                      onVerificado={(c) => {
                        setCelularCuenta(c);
                        setEditandoCelular(false);
                        setError(null);
                      }}
                      onCancelar={celularCuenta ? () => setEditandoCelular(false) : undefined}
                    />
                  </div>
                )
              ) : celularCuenta && !editandoCelular ? (
                <div className="flex items-center justify-between gap-3 rounded-xl border border-[#E3E3E3] bg-[#F7F8F7] px-3 py-3">
                  <div className="min-w-0">
                    <p className="text-xs text-[#5A5A5A]">Celular vinculado a tu cuenta</p>
                    <p className="font-bold text-[#1B1B1B]">{celularCuenta.replace(/(\d{3})(\d{3})(\d{3})/, "$1 $2 $3")}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setEditandoCelular(true);
                      setCelular(celularCuenta);
                    }}
                    className="shrink-0 text-sm font-bold text-[#6D28D9]"
                  >
                    Cambiar
                  </button>
                </div>
              ) : (
                <div className="flex flex-col gap-2 rounded-xl border border-[#E3E3E3] p-3">
                  <Campo
                    etiqueta={celularCuenta ? "Nuevo celular para tu cuenta" : "Vincula tu celular para reservar"}
                    ayuda={
                      celular && !celularNuevoValido
                        ? "Debe tener 9 dígitos y empezar con 9."
                        : "Se guarda en tu cuenta. Debe tener WhatsApp: por ahí coordinas con el dueño."
                    }
                    error={!!celular && !celularNuevoValido}
                  >
                    <input
                      value={celular}
                      onChange={(e) => setCelular(e.target.value)}
                      inputMode="numeric"
                      autoComplete="tel-national"
                      placeholder="987 654 321"
                      maxLength={11}
                      className="w-full rounded-xl border border-[#E3E3E3] px-3 py-3 text-base outline-none focus:border-[#6D28D9] focus:ring-2 focus:ring-[#6D28D9]/20"
                    />
                  </Campo>
                  {errorCelular && (
                    <p className="text-xs text-red-700" role="alert">
                      {errorCelular}
                    </p>
                  )}
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={vincularCelular}
                      disabled={!celularNuevoValido || guardandoCelular}
                      className="boton-morado flex-1 rounded-xl py-2.5 text-sm font-bold text-white disabled:opacity-50"
                    >
                      {guardandoCelular ? "Guardando…" : "Guardar en mi cuenta"}
                    </button>
                    {celularCuenta && (
                      <button
                        type="button"
                        onClick={() => setEditandoCelular(false)}
                        className="rounded-xl px-3 py-2.5 text-sm font-bold text-[#5A5A5A]"
                      >
                        Cancelar
                      </button>
                    )}
                  </div>
                </div>
              )}
              {/* Ya no lo marca el jugador: el dueño confirma si tiene WhatsApp cuando confirma la reserva */}
              {celularValido && !editandoCelular && (
                <p className="text-xs text-[#5A5A5A]">
                  El dueño verá este número cuando confirme tu reserva. Antes de eso, hablan por el aviso de pago y el chat de EasyFut.
                </p>
              )}
              {error && (
                <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700" role="alert">
                  {error}
                </p>
              )}
            </div>
          </Paso>
        </form>
      )}

      {/* Barra fija con el resumen y el botón */}
      {elegido && (
        <div className="fixed inset-x-0 bottom-0 z-10 border-t border-[#E3E3E3] bg-white/95 backdrop-blur">
          <div className="mx-auto flex max-w-xl items-center justify-between gap-4 px-5 py-3">
            <div className="min-w-0 text-sm">
              <p className="truncate font-medium text-[#1B1B1B]">{conMayuscula(diaLargo(fecha))}</p>
              <p className="text-[#5A5A5A]">
                {fmtMinutos(elegido.ini)} – {fmtMinutos(elegido.fin)} ·{" "}
                <span className="font-bold text-[#1B1B1B]">{soles(elegido.monto)}</span>
              </p>
            </div>
            {conCuenta === false ? (
              <Link
                href={`/ingresar?next=${encodeURIComponent(ruta)}`}
                className="boton-morado shrink-0 rounded-2xl px-6 py-3 font-bold text-white shadow-md"
              >
                Ingresa para reservar
              </Link>
            ) : (
              <button
                type="submit"
                form="form-reserva"
                disabled={
                  conCuenta !== true ||
                  !nombreValido ||
                  !celularValido ||
                  editandoCelular ||
                  faltaMedio ||
                  faltaCompromiso ||
                  enviando
                }
                className="boton-verde shrink-0 rounded-2xl px-6 py-3 font-bold text-white transition-opacity disabled:opacity-40 shadow-md"
              >
                {enviando ? "Reservando…" : "Reservar"}
              </button>
            )}
          </div>
          {faltaMedio && conCuenta === true && (
            <p className="mx-auto max-w-xl px-5 text-xs font-bold text-amber-700">Elige arriba cómo vas a pagar.</p>
          )}
          {!faltaMedio && faltaCompromiso && conCuenta === true && (
            <p className="mx-auto max-w-xl px-5 text-xs font-bold text-amber-700">
              Para pagar en efectivo, marca arriba que te comprometes a ir.
            </p>
          )}
          <p className="mx-auto max-w-xl px-5 pb-3 text-[11px] text-[#5A5A5A]">
            Separamos tu horario por 10 minutos para que pagues y avises al dueño. Al reservar aceptas la <a href="#politica" className="underline">política de cancelación</a> de la cancha.
          </p>
        </div>
      )}
    </section>
  );
}

function Paso({
  numero,
  titulo,
  detalle,
  children,
}: {
  numero: number;
  titulo: string;
  detalle?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#0A3D2E] text-xs font-bold text-white">
          {numero}
        </span>
        <h3 className="flex-1 font-bold text-[#1B1B1B]">{titulo}</h3>
        {detalle && <span className="text-sm text-[#5A5A5A]">{detalle}</span>}
      </div>
      {children}
    </div>
  );
}

function Campo({
  etiqueta,
  ayuda,
  error,
  children,
}: {
  etiqueta: string;
  ayuda?: string;
  error?: boolean;
  children: React.ReactNode;
}) {
  // La ayuda o el error se leen como descripción del campo (no como parte de su nombre)
  const idAyuda = useId();
  const campo = isValidElement<Record<string, unknown>>(children)
    ? cloneElement(children, {
        "aria-describedby": ayuda ? idAyuda : undefined,
        "aria-invalid": error || undefined,
      })
    : children;
  return (
    <div className="flex flex-col gap-1.5">
      <label className="flex flex-col gap-1.5 text-sm font-medium text-[#1B1B1B]">
        {etiqueta}
        {campo}
      </label>
      {ayuda && (
        <span
          id={idAyuda}
          role={error ? "alert" : undefined}
          className={`text-xs font-normal ${error ? "text-red-700" : "text-[#5A5A5A]"}`}
        >
          {error ? "⚠ " : ""}
          {ayuda}
        </span>
      )}
    </div>
  );
}
