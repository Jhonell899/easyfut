"use client";

import { useCallback, useEffect, useState } from "react";
import { supabaseNavegador } from "@/lib/sesionNavegador";
import AdminRentadores from "@/components/admin/AdminRentadores";
import AdminClientes from "@/components/admin/AdminClientes";
import AdminCuentas from "@/components/admin/AdminCuentas";
import AdminActividad from "@/components/admin/AdminActividad";
import ResumenAdmin from "@/components/admin/ResumenAdmin";
import type { Categoria } from "@/lib/actividad";
import { falta043 } from "@/lib/partidos";
import { falta045 } from "@/lib/qrPago";
import { falta047 } from "@/lib/cambiosPago";
import AdminCanchas from "@/components/admin/AdminCanchas";
import AdminCambiosPagos from "@/components/admin/AdminCambiosPagos";
import AdminQrPagos from "@/components/admin/AdminQrPagos";
import AdminResenas from "@/components/admin/AdminResenas";
import AdminAccesos from "@/components/admin/AdminAccesos";
import AdminRecargas from "@/components/admin/AdminRecargas";
import AdminPaquetes from "@/components/admin/AdminPaquetes";
import AdminCuadre from "@/components/admin/AdminCuadre";
import AdminBitacora from "@/components/admin/AdminBitacora";
import AdminChats from "@/components/admin/AdminChats";
import AdminPagosSinConfirmar from "@/components/admin/AdminPagosSinConfirmar";
import AdminFaltas from "@/components/admin/AdminFaltas";
import AdminDevoluciones from "@/components/admin/AdminDevoluciones";
import AdminReportes from "@/components/admin/AdminReportes";
import AdminPagosDisputa from "@/components/admin/AdminPagosDisputa";
import AdminSanciones from "@/components/admin/AdminSanciones";

type Clave =
  | "actividad"
  | "disputas"
  | "recargas"
  | "cuadre"
  | "registro"
  | "devoluciones"
  | "pagos"
  | "qr"
  | "canchas"
  | "cuentas"
  | "rentadores"
  | "clientes"
  | "faltas"
  | "sanciones"
  | "reportes"
  | "resenas"
  | "chats"
  | "accesos";

const SECCIONES: { clave: Clave; icono: string; titulo: string; detalle: string; grupo: string }[] = [
  { clave: "actividad", icono: "🕒", titulo: "Actividad", detalle: "Todo lo que pasa: cuentas creadas, reservas, pagos, recargas, reportes y accesos", grupo: "Revisar todo" },
  { clave: "cuentas", icono: "🔎", titulo: "Cuentas", detalle: "Busca cualquier cuenta: su tipo, celular, créditos e historial", grupo: "Revisar todo" },
  { clave: "disputas", icono: "⚖️", titulo: "Pagos en disputa", detalle: "«No me llegó» discutidos, dueños que no responden y cómo responde cada uno", grupo: "Dinero" },
  { clave: "recargas", icono: "💰", titulo: "Recargas", detalle: "Aprueba los pagos (Yape o BCP) y mira el saldo de cada dueño", grupo: "Dinero" },
  { clave: "cuadre", icono: "🧮", titulo: "Cuadre diario", detalle: "Compara las recargas del día con tu Yape y tu BCP", grupo: "Dinero" },
  { clave: "registro", icono: "📜", titulo: "Registro de dinero", detalle: "Todo cambio de recargas y créditos, sin poder borrarse", grupo: "Dinero" },
  { clave: "devoluciones", icono: "↩️", titulo: "Devoluciones", detalle: "Dueños que no devolvieron a tiempo o que el jugador reclamó", grupo: "Dinero" },
  { clave: "pagos", icono: "🔁", titulo: "Cambios de pago", detalle: "Yape, Plin, cuentas, QR o efectivo que una cancha puso o cambió: revísalos", grupo: "Dinero" },
  { clave: "qr", icono: "🔳", titulo: "QR de pago", detalle: "Aprueba los QR de los dueños antes de que los vean los jugadores", grupo: "Dinero" },
  { clave: "canchas", icono: "⚽", titulo: "Canchas", detalle: "Publica, pausa y revisa todas las canchas", grupo: "Canchas y personas" },
  { clave: "rentadores", icono: "🏟️", titulo: "Dueños", detalle: "Confirma su WhatsApp para que puedan publicar", grupo: "Canchas y personas" },
  { clave: "clientes", icono: "👤", titulo: "Jugadores", detalle: "Historial de reservas y bloqueos", grupo: "Canchas y personas" },
  { clave: "reportes", icono: "📨", titulo: "Reportes", detalle: "Casos de dueños y jugadores, cada uno en su conversación", grupo: "Confianza y seguridad" },
  { clave: "faltas", icono: "🚩", titulo: "Faltas", detalle: "Jugadores que no se presentaron y suspensión de cuentas", grupo: "Confianza y seguridad" },
  { clave: "sanciones", icono: "⛔", titulo: "Sanciones", detalle: "Cuentas suspendidas: por qué, hasta cuándo y quién. Suspende o levanta por correo", grupo: "Confianza y seguridad" },
  { clave: "resenas", icono: "⭐", titulo: "Reseñas", detalle: "Oculta las reseñas falsas o denunciadas", grupo: "Confianza y seguridad" },
  { clave: "chats", icono: "💬", titulo: "Chats reportados", detalle: "Revisa los chats que alguien reportó", grupo: "Confianza y seguridad" },
  { clave: "accesos", icono: "🔒", titulo: "Accesos", detalle: "Dispositivos, IPs y actividad rara", grupo: "Confianza y seguridad" },
];

const GRUPOS = ["Revisar todo", "Dinero", "Canchas y personas", "Confianza y seguridad"];

type Pendientes = Partial<Record<Clave, number>>;

/** Qué hay que revisar en cada sección, en palabras simples. */
const AVISOS: { clave: Clave; texto: (n: number) => string; ayuda: string }[] = [
  {
    clave: "disputas",
    texto: (n) => `${n} pago${n === 1 ? "" : "s"} por decidir`,
    ayuda: "El dueño dice que no le llegó y el jugador que sí, o el dueño no responde a tiempo.",
  },
  {
    clave: "recargas",
    texto: (n) => `${n} recarga${n === 1 ? "" : "s"} por aprobar o verificar`,
    ayuda: "Busca cada pago en tu Yape o en tu BCP y apruébalo o recházalo.",
  },
  {
    clave: "qr",
    texto: (n) => `${n} QR de pago por aprobar`,
    ayuda: "Los jugadores no los ven hasta que los apruebes; mientras, pagan con el número.",
  },
  {
    clave: "pagos",
    texto: (n) => `${n} cambio${n === 1 ? "" : "s"} de medios de pago por revisar`,
    ayuda: "Una cancha puso o cambió su Yape, Plin, cuenta, QR o efectivo: revisa que sea del dueño.",
  },
  {
    clave: "devoluciones",
    texto: (n) => `${n} devolución${n === 1 ? "" : "es"} con problemas`,
    ayuda: "El dueño no la marcó en 48 horas o el jugador dice que no le llegó.",
  },
  {
    clave: "reportes",
    texto: (n) => `${n} reporte${n === 1 ? "" : "s"} esperando respuesta`,
    ayuda: "Un dueño o un jugador te escribió y todavía no le respondes.",
  },
  {
    clave: "rentadores",
    texto: (n) => `${n} dueño${n === 1 ? "" : "s"} sin WhatsApp confirmado`,
    ayuda: "No pueden publicar canchas hasta que lo confirmes.",
  },
  {
    clave: "resenas",
    texto: (n) => `${n} reseña${n === 1 ? "" : "s"} denunciada${n === 1 ? "" : "s"}`,
    ayuda: "Revisa si son falsas y ocúltalas.",
  },
  {
    clave: "chats",
    texto: (n) => `${n} chat${n === 1 ? "" : "s"} reportado${n === 1 ? "" : "s"}`,
    ayuda: "Lee el chat y decide si cerrarlo.",
  },
  {
    clave: "canchas",
    texto: (n) => `${n} cancha${n === 1 ? "" : "s"} con algo incompleto`,
    ayuda: "Sin fotos, horarios, medios de pago o WhatsApp del dueño.",
  },
];

function leerSeccion(): Clave | null {
  if (typeof window === "undefined") return null;
  const h = window.location.hash.slice(1);
  return SECCIONES.some((s) => s.clave === h) ? (h as Clave) : null;
}

/** Inicio del administrador: lo pendiente arriba y las secciones agrupadas abajo. */
export default function PestanasAdmin() {
  const [seccion, setSeccion] = useState<Clave | null>(null);
  // Qué mostrar al abrir "Actividad" desde un cuadro del resumen
  const [catActividad, setCatActividad] = useState<Categoria | null>(null);
  const [pendientes, setPendientes] = useState<Pendientes | null>(null);
  // Secciones cuya cuenta falló: no se puede decir "todo al día" sin saberlo
  const [fallidas, setFallidas] = useState<string[]>([]);

  useEffect(() => {
    setSeccion(leerSeccion());
    const alCambiar = () => setSeccion(leerSeccion());
    window.addEventListener("hashchange", alCambiar);
    return () => window.removeEventListener("hashchange", alCambiar);
  }, []);

  function abrir(clave: Clave | null, categoria: Categoria | null = null) {
    setCatActividad(categoria);
    window.location.hash = clave ?? "";
    setSeccion(clave);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  const contar = useCallback(async () => {
    const supabase = supabaseNavegador();
    if (!supabase) return;
    const [rec, ren, res, can, cha, dev, cas, dis, par, qrs, cpg] = await Promise.all([
      supabase.rpc("admin_recargas"),
      supabase.rpc("admin_rentadores"),
      supabase.rpc("admin_resenas"),
      supabase.rpc("admin_canchas"),
      supabase.rpc("admin_reportes_chat"),
      supabase.rpc("admin_devoluciones"),
      supabase.rpc("admin_casos"),
      supabase.rpc("admin_pagos_en_disputa"),
      supabase.rpc("admin_reportes_partido"),
      supabase.rpc("admin_qr_pagos"),
      supabase.rpc("admin_historial_medios_pago", { p_solo_pendientes: true }),
    ]);
    type Fila = Record<string, unknown>;
    const filas = (r: { data: unknown }) => (Array.isArray(r.data) ? (r.data as Fila[]) : []);
    const nombres = ["Recargas", "Dueños", "Reseñas", "Canchas", "Chats", "Devoluciones", "Reportes", "Pagos en disputa", "Chats de partidos", "QR de pago", "Cambios de pago"];
    setFallidas(
      // Sin la 043 todavía no hay chats de partidos, sin la 045 QR de pago ni sin la 047 cambios
      // de pago por revisar: eso no es una falla
      [rec, ren, res, can, cha, dev, cas, dis, par, qrs, cpg].flatMap((r, i) =>
        r.error &&
        !(i === 8 && falta043(r.error.message)) &&
        !(i === 9 && falta045(r.error.message)) &&
        !(i === 10 && falta047(r.error.message))
          ? [nombres[i]]
          : []
      )
    );
    setPendientes({
      disputas: filas(dis).length,
      recargas: filas(rec).filter((r) => r.estado === "pendiente" || r.verificacion === "por_verificar").length,
      rentadores: filas(ren).filter((r) => !r.celular_verificado).length,
      resenas: filas(res).filter((r) => Number(r.reportes) > 0 && !r.oculta).length,
      chats: [...filas(cha), ...filas(par)].filter((r) => r.estado === "pendiente").length,
      devoluciones: filas(dev).length,
      qr: filas(qrs).length,
      pagos: filas(cpg).length,
      reportes: filas(cas).filter((c) => c.estado === "abierto" && (c.espera_dueno || c.espera_cliente)).length,
      canchas: filas(can).filter(
        (c) => !c.dueno_whatsapp || Number(c.tarifas_horarias) === 0 || !c.tiene_pagos || !c.foto
      ).length,
    });
  }, []);

  // Se vuelve a contar cada vez que regresas al inicio
  useEffect(() => {
    if (seccion === null) contar();
  }, [seccion, contar]);

  const actual = SECCIONES.find((s) => s.clave === seccion);

  if (actual) {
    return (
      <div className="flex flex-col gap-4">
        <button
          type="button"
          onClick={() => abrir(null)}
          className="self-start rounded-full bg-white px-4 py-2 text-sm font-bold text-[#6D28D9] shadow-sm"
        >
          ← Inicio del admin
        </button>
        {/* Saltar a otra sección sin volver al inicio */}
        <nav className="sin-scroll -mx-5 flex gap-1.5 overflow-x-auto px-5 pb-1" aria-label="Otras secciones del admin">
          {SECCIONES.map((s) => {
            const activa = s.clave === actual.clave;
            return (
              <button
                key={s.clave}
                type="button"
                onClick={() => abrir(s.clave)}
                aria-current={activa ? "page" : undefined}
                className={`shrink-0 rounded-full border px-3 py-1.5 text-xs font-bold ${
                  activa ? "border-[#6D28D9] bg-[#6D28D9] text-white" : "border-[#E3E0EE] bg-white text-[#3F3F46] hover:border-[#C4B5FD]"
                }`}
              >
                <span aria-hidden="true">{s.icono}</span> {s.titulo}
              </button>
            );
          })}
        </nav>
        <div className="flex items-center gap-3 rounded-2xl bg-white p-4 shadow-sm">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#EDE9FE] text-2xl" aria-hidden="true">
            {actual.icono}
          </span>
          <div className="min-w-0">
            <h2 className="text-lg font-extrabold">{actual.titulo}</h2>
            <p className="text-sm text-[#5A5A5A]">{actual.detalle}</p>
          </div>
        </div>
        {actual.clave === "actividad" ? (
          <AdminActividad key={catActividad ?? "todo"} categoriaInicial={catActividad} />
        ) : actual.clave === "disputas" ? (
          <AdminPagosDisputa />
        ) : actual.clave === "recargas" ? (
          <div className="flex flex-col gap-4">
            <AdminPaquetes />
            <AdminRecargas />
          </div>
        ) : actual.clave === "pagos" ? (
          <AdminCambiosPagos />
        ) : actual.clave === "qr" ? (
          <AdminQrPagos />
        ) : actual.clave === "canchas" ? (
          <AdminCanchas />
        ) : actual.clave === "cuentas" ? (
          <AdminCuentas />
        ) : actual.clave === "rentadores" ? (
          <AdminRentadores />
        ) : actual.clave === "clientes" ? (
          <AdminClientes />
        ) : actual.clave === "cuadre" ? (
          <AdminCuadre />
        ) : actual.clave === "registro" ? (
          <AdminBitacora />
        ) : actual.clave === "devoluciones" ? (
          <AdminDevoluciones />
        ) : actual.clave === "reportes" ? (
          <AdminReportes />
        ) : actual.clave === "faltas" ? (
          <AdminFaltas />
        ) : actual.clave === "sanciones" ? (
          <AdminSanciones />
        ) : actual.clave === "chats" ? (
          <AdminChats />
        ) : actual.clave === "resenas" ? (
          <AdminResenas />
        ) : (
          <AdminAccesos />
        )}
      </div>
    );
  }

  const avisos = AVISOS.filter((a) => (pendientes?.[a.clave] ?? 0) > 0);

  return (
    <div className="flex flex-col gap-6">
      {/* Números del día; cada cuadro abre su detalle */}
      <ResumenAdmin onAbrir={(s, categoria) => abrir(s as Clave, categoria ?? null)} />

      {/* Todas las secciones en cuadros pequeños: se ven de una vez, sin bajar */}
      <section className="flex flex-col gap-3 rounded-3xl bg-white p-4 shadow-sm" aria-label="Todas las funciones">
        <h2 className="font-extrabold">Funciones</h2>
        {GRUPOS.map((grupo) => (
          <div key={grupo} className="flex flex-col gap-1.5">
            <h3 className="text-xs font-bold uppercase tracking-wide text-[#6B7280]">{grupo}</h3>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-6">
              {SECCIONES.filter((s) => s.grupo === grupo).map((s) => {
                const n = pendientes?.[s.clave] ?? 0;
                return (
                  <button
                    key={s.clave}
                    type="button"
                    onClick={() => abrir(s.clave)}
                    title={s.detalle}
                    className="relative flex min-h-[76px] flex-col items-center justify-center gap-1 rounded-2xl border border-[#EEEBF7] bg-[#F7F5FC] px-1.5 py-2.5 text-center transition hover:border-[#C4B5FD] hover:bg-[#EDE9FE]"
                  >
                    <span className="text-2xl leading-none" aria-hidden="true">
                      {s.icono}
                    </span>
                    <span className="text-xs font-bold leading-tight text-[#1B1B1B]">{s.titulo}</span>
                    <span className="sr-only">: {s.detalle}</span>
                    {n > 0 && (
                      <span className="absolute right-1.5 top-1.5 min-w-[20px] rounded-full bg-amber-500 px-1.5 text-[11px] font-extrabold leading-5 text-white">
                        {n}
                        <span className="sr-only"> pendientes</span>
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </section>

      {/* Lo que hay que revisar */}
      <section className="flex flex-col gap-2">
        <h2 className="font-bold">Para revisar</h2>
        {fallidas.length > 0 && (
          <p className="rounded-2xl bg-amber-50 p-3 text-sm font-bold text-amber-900" role="alert">
            No pudimos revisar: {fallidas.join(", ")}. Recarga la página para intentarlo de nuevo.
          </p>
        )}
        {pendientes === null ? (
          <div className="h-20 animate-pulse rounded-2xl bg-white" />
        ) : avisos.length === 0 && fallidas.length === 0 ? (
          <p className="flex items-center gap-3 rounded-2xl bg-[#DCF5EA] p-4 text-sm font-bold text-[#0F7A55]">
            <span className="text-2xl" aria-hidden="true">
              ✓
            </span>
            Todo al día. No hay nada pendiente.
          </p>
        ) : (
          <ul className="grid grid-cols-1 gap-2 lg:grid-cols-2">
            {avisos.map((a) => {
              const n = pendientes[a.clave] ?? 0;
              return (
                <li key={a.clave}>
                  <button
                    type="button"
                    onClick={() => abrir(a.clave)}
                    className="flex h-full w-full items-center gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-3 text-left"
                  >
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-amber-500 text-lg font-extrabold text-white">
                      {n}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-bold text-amber-900">{a.texto(n)}</span>
                      <span className="block text-xs text-amber-800">{a.ayuda}</span>
                    </span>
                    <span className="shrink-0 text-sm font-bold text-amber-900" aria-hidden="true">
                      Revisar →
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Reservas en efectivo que el dueño no confirma hace más de 2 h (las digitales van en «Pagos en disputa») */}
      <AdminPagosSinConfirmar />
    </div>
  );
}
