"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { supabaseNavegador } from "@/lib/sesionNavegador";
import { fmtFecha } from "@/lib/horario";
import { useDialogo } from "@/components/ui/Dialogo";
import { falta043 } from "@/lib/partidos";
import BotonSancionar from "@/components/admin/Sancionar";
import { motivoDesdeReporte } from "@/lib/sanciones";

type Persona = { rol: string; nombre: string | null; correo: string | null; esDueno: boolean };

/** Un reporte de cualquiera de los dos chats, con la misma forma. */
type Reporte = {
  tipo: "cancha" | "partido";
  id: string;
  chat_id: string;
  motivo: string;
  detalle: string | null;
  estado: "pendiente" | "revisado";
  nota_admin: string | null;
  created_at: string;
  reporta: string;
  personas: [Persona, Persona];
  /** Del partido: cancha y hora */
  partido: { cancha: string; inicio: string } | null;
  cerrado: boolean;
  /** Se puede reabrir: el chat lo cerró EasyFut (en un partido, nunca uno que cerró el dueño) */
  reabrible: boolean;
  mensajes: number;
};
type Mensaje = { id: string; autor: string; autor_nombre: string | null; texto: string; created_at: string };

// Lo que devuelve la base (023 y 043)
type FilaCancha = {
  id: string;
  chat_id: string;
  motivo: string;
  detalle: string | null;
  estado: "pendiente" | "revisado";
  nota_admin: string | null;
  created_at: string;
  reporta_nombre: string | null;
  reporta_correo: string | null;
  dueno_nombre: string | null;
  dueno_correo: string | null;
  cliente_nombre: string | null;
  cliente_correo: string | null;
  chat_bloqueado: boolean;
  mensajes: number;
};
type FilaPartido = Omit<FilaCancha, "dueno_nombre" | "dueno_correo" | "cliente_nombre" | "cliente_correo" | "chat_bloqueado"> & {
  j1_nombre: string | null;
  j1_correo: string | null;
  j2_nombre: string | null;
  j2_correo: string | null;
  cancha: string;
  inicio: string;
  chat_cerrado: boolean;
  cerrado_por: "dueno" | "admin" | null;
};

const MOTIVO: Record<string, string> = {
  acoso: "Insultos o acoso",
  estafa: "Estafa / pide plata por fuera",
  spam: "Spam o publicidad",
  otro: "Otro motivo",
};

const TIPOS = [
  { clave: "todos", texto: "Todos" },
  { clave: "cancha", texto: "Dueño ↔ jugador" },
  { clave: "partido", texto: "Entre jugadores" },
] as const;
const ESTADOS = [
  { clave: "pendiente", texto: "Por revisar" },
  { clave: "revisado", texto: "Revisados" },
  { clave: "todos", texto: "Todos" },
] as const;

const fecha = (iso: string) => fmtFecha(iso, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });
const plano = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

function desdeCancha(r: FilaCancha): Reporte {
  return {
    tipo: "cancha",
    id: r.id,
    chat_id: r.chat_id,
    motivo: r.motivo,
    detalle: r.detalle,
    estado: r.estado,
    nota_admin: r.nota_admin,
    created_at: r.created_at,
    reporta: r.reporta_nombre ?? r.reporta_correo ?? "—",
    personas: [
      { rol: "Dueño", nombre: r.dueno_nombre, correo: r.dueno_correo, esDueno: true },
      { rol: "Jugador", nombre: r.cliente_nombre, correo: r.cliente_correo, esDueno: false },
    ],
    partido: null,
    cerrado: r.chat_bloqueado,
    reabrible: r.chat_bloqueado,
    mensajes: Number(r.mensajes),
  };
}

function desdePartido(r: FilaPartido): Reporte {
  return {
    tipo: "partido",
    id: r.id,
    chat_id: r.chat_id,
    motivo: r.motivo,
    detalle: r.detalle,
    estado: r.estado,
    nota_admin: r.nota_admin,
    created_at: r.created_at,
    reporta: r.reporta_nombre ?? r.reporta_correo ?? "—",
    personas: [
      { rol: "Jugador 1 (reservó)", nombre: r.j1_nombre, correo: r.j1_correo, esDueno: false },
      { rol: "Jugador 2 (se apuntó)", nombre: r.j2_nombre, correo: r.j2_correo, esDueno: false },
    ],
    partido: { cancha: r.cancha, inicio: r.inicio },
    cerrado: r.chat_cerrado,
    reabrible: r.chat_cerrado && r.cerrado_por === "admin",
    mensajes: Number(r.mensajes),
  };
}

function autor(tipo: Reporte["tipo"], m: Mensaje) {
  if (m.autor === "sistema") return "EasyFut";
  const rol =
    tipo === "cancha" ? (m.autor === "dueno" ? "dueño" : "jugador") : m.autor === "j1" ? "jugador 1" : "jugador 2";
  return `${m.autor_nombre ?? rol} (${rol})`;
}

/**
 * Chats reportados: los del dueño con el jugador (023) y los de dos jugadores de un partido
 * (043), con filtros. Solo aquí el admin puede leer un chat, y solo si alguien lo reportó.
 */
export default function AdminChats() {
  const supabase = supabaseNavegador();
  const [reportes, setReportes] = useState<Reporte[] | null>(null);
  const [errores, setErrores] = useState<string[]>([]);
  const [tipo, setTipo] = useState<(typeof TIPOS)[number]["clave"]>("todos");
  const [estado, setEstado] = useState<(typeof ESTADOS)[number]["clave"]>("pendiente");
  const [buscar, setBuscar] = useState("");
  const [abierto, setAbierto] = useState<string | null>(null);
  const [mensajes, setMensajes] = useState<Mensaje[] | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const { pedirTexto } = useDialogo();

  const cargar = useCallback(async () => {
    if (!supabase) return;
    const [c, p] = await Promise.all([supabase.rpc("admin_reportes_chat"), supabase.rpc("admin_reportes_partido")]);
    const problemas: string[] = [];
    if (c.error)
      problemas.push(/sin_permiso/.test(c.error.message) ? "Tu cuenta no es administradora." : "No se pudieron cargar los chats con las canchas (migración 023).");
    if (p.error && !/sin_permiso/.test(p.error.message))
      problemas.push(
        falta043(p.error.message)
          ? "Falta ejecutar la migración 043 en Supabase para ver los chats entre jugadores."
          : "No se pudieron cargar los chats entre jugadores."
      );
    setErrores(problemas);
    const lista = [
      ...((c.data ?? []) as FilaCancha[]).map(desdeCancha),
      ...((p.data ?? []) as FilaPartido[]).map(desdePartido),
    ].sort((a, b) => Number(b.estado === "pendiente") - Number(a.estado === "pendiente") || b.created_at.localeCompare(a.created_at));
    setReportes(lista);
  }, [supabase]);

  useEffect(() => {
    cargar();
  }, [cargar]);

  const visibles = useMemo(() => {
    const q = plano(buscar.trim());
    return (reportes ?? []).filter(
      (r) =>
        (tipo === "todos" || r.tipo === tipo) &&
        (estado === "todos" || r.estado === estado) &&
        (!q ||
          plano(
            [r.reporta, r.detalle, r.partido?.cancha, ...r.personas.flatMap((p) => [p.nombre, p.correo])].filter(Boolean).join(" ")
          ).includes(q))
    );
  }, [reportes, tipo, estado, buscar]);

  const cuenta = (t: Reporte["tipo"] | "todos") =>
    (reportes ?? []).filter((r) => r.estado === "pendiente" && (t === "todos" || r.tipo === t)).length;

  async function verMensajes(r: Reporte) {
    if (!supabase) return;
    if (abierto === r.id) return setAbierto(null);
    setAbierto(r.id);
    setMensajes(null);
    const { data, error } = await supabase.rpc(r.tipo === "cancha" ? "admin_mensajes_chat" : "admin_mensajes_partido", {
      p_chat: r.chat_id,
    });
    setMensajes(error ? [] : ((data ?? []) as Mensaje[]));
  }

  async function revisar(r: Reporte, cerrar: boolean | null) {
    if (!supabase) return;
    setOcupado(r.id);
    await pedirTexto({
      titulo: cerrar === true ? "¿Cerrar el chat?" : cerrar === false ? "¿Reabrir el chat?" : "¿Marcar el reporte como revisado?",
      mensaje:
        cerrar === true
          ? "Se cerrará el chat: ninguno de los dos podrá escribir."
          : cerrar === false
            ? "Se volverá a abrir el chat."
            : undefined,
      campo: { etiqueta: "Nota interna (opcional)", multilinea: true, max: 300 },
      peligro: cerrar === true,
      boton: cerrar === true ? "Cerrar el chat" : cerrar === false ? "Reabrir chat" : "Revisado, todo bien",
      accion: async (nota) => {
        const { error } =
          r.tipo === "cancha"
            ? await supabase.rpc("admin_revisar_reporte_chat", { p_id: r.id, p_nota: nota, p_bloquear: cerrar })
            : await supabase.rpc("admin_revisar_reporte_partido", { p_id: r.id, p_nota: nota, p_cerrar: cerrar });
        return error ? "No se pudo guardar." : null;
      },
    });
    setOcupado(null);
    // Se recarga al cerrar la ventana, también si falló: así se ve el estado real del reporte
    cargar();
  }

  if (reportes === null) return <div className="h-32 animate-pulse rounded-2xl bg-white" />;

  const chip = (activo: boolean) =>
    `shrink-0 rounded-full px-3 py-1.5 text-sm font-bold transition ${
      activo ? "bg-[#0A3D2E] text-white" : "bg-white text-[#374151] shadow-sm hover:bg-[#FAFAFA]"
    }`;

  return (
    <div className="flex flex-col gap-3">
      <p className="rounded-2xl bg-white p-4 text-sm text-[#5A5A5A] shadow-sm">
        Los chats son privados: entre el dueño y el jugador, o entre dos jugadores de un partido. Solo puedes leer los que alguien
        reportó. Si hay acoso o estafa, cierra el chat y toca <strong>Sancionar</strong> en la persona que lo hizo: se suspende su
        cuenta (por su correo) y queda en <strong>Sanciones</strong>.
      </p>

      <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1" role="group" aria-label="Tipo de chat">
        {TIPOS.map((t) => (
          <button key={t.clave} type="button" onClick={() => setTipo(t.clave)} aria-pressed={tipo === t.clave} className={chip(tipo === t.clave)}>
            {t.texto}
            {cuenta(t.clave) > 0 && (
              <span className="ml-1.5 rounded-full bg-amber-400 px-1.5 text-[11px] font-extrabold text-amber-950">{cuenta(t.clave)}</span>
            )}
          </button>
        ))}
      </div>
      <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1" role="group" aria-label="Estado del reporte">
        {ESTADOS.map((e) => (
          <button
            key={e.clave}
            type="button"
            onClick={() => setEstado(e.clave)}
            aria-pressed={estado === e.clave}
            className={`shrink-0 rounded-full border px-3 py-1 text-xs font-bold ${
              estado === e.clave ? "border-[#6D28D9] bg-[#EDE9FE] text-[#5B21B6]" : "border-[#E3E3E3] bg-white text-[#5A5A5A]"
            }`}
          >
            {e.texto}
          </button>
        ))}
      </div>
      <label>
        <span className="sr-only">Buscar en los reportes</span>
        <input
          type="search"
          value={buscar}
          onChange={(e) => setBuscar(e.target.value)}
          placeholder="Nombre, correo o cancha"
          autoComplete="off"
          className="w-full rounded-xl border border-[#E3E3E3] bg-white px-3 py-3 text-base outline-none focus:border-[#6D28D9]"
        />
      </label>

      {errores.map((e) => (
        <p key={e} className="rounded-xl bg-red-50 p-3 text-sm text-red-700" role="alert">
          {e}
        </p>
      ))}
      {visibles.length === 0 && (
        <p className="rounded-2xl bg-white p-4 text-sm text-[#5A5A5A] shadow-sm">
          {reportes.length === 0 ? "No hay chats reportados." : "Ningún reporte con estos filtros."}
        </p>
      )}

      <ul className="flex flex-col gap-2">
        {visibles.map((r) => (
          <li
            key={`${r.tipo}-${r.id}`}
            className={`flex flex-col gap-3 rounded-2xl bg-white p-4 text-sm shadow-sm ${r.estado === "pendiente" ? "border border-amber-200" : ""}`}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="font-bold">{MOTIVO[r.motivo] ?? r.motivo}</p>
                {r.detalle && <p className="mt-1 whitespace-pre-wrap break-words text-[#4A4A4A]">“{r.detalle}”</p>}
                <p className="mt-1 text-xs text-[#5A5A5A]">
                  Reportó {r.reporta} · {fecha(r.created_at)}
                </p>
              </div>
              <span className="flex shrink-0 flex-col items-end gap-1">
                <span
                  className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                    r.estado === "pendiente" ? "bg-amber-50 text-amber-800" : "bg-[#DCF5EA] text-[#0F7A55]"
                  }`}
                >
                  {r.estado === "pendiente" ? "Por revisar" : "Revisado"}
                </span>
                <span className="rounded-full bg-violet-50 px-2 py-0.5 text-[10px] font-bold text-violet-800">
                  {r.tipo === "cancha" ? "Dueño ↔ jugador" : "Entre jugadores"}
                </span>
              </span>
            </div>

            {r.partido && (
              <p className="text-xs text-[#5A5A5A]">
                ⚽ {r.partido.cancha} · Partido {fecha(r.partido.inicio)}
              </p>
            )}
            <div className="grid grid-cols-2 gap-2 rounded-xl bg-[#F4F4F4] p-3 text-xs">
              {r.personas.map((p) => (
                <div key={p.rol} className="flex min-w-0 flex-col items-start gap-1.5">
                  <p className="w-full min-w-0">
                    <span className="block text-[#5A5A5A]">{p.rol}</span>
                    <span className="block truncate font-bold">{p.nombre ?? "—"}</span>
                    <span className="block truncate">{p.correo ?? "Sin correo"}</span>
                  </p>
                  <BotonSancionar
                    correo={p.correo}
                    nombre={p.nombre}
                    esDueno={p.esDueno}
                    origen={r.tipo === "cancha" ? "reporte_chat" : "reporte_partido"}
                    referencia={r.id}
                    motivoInicial={motivoDesdeReporte(r.motivo)}
                    className="rounded-lg border border-red-200 bg-white px-2.5 py-1.5 text-[11px] font-bold text-red-700 hover:bg-red-50"
                    onListo={cargar}
                  />
                </div>
              ))}
            </div>

            {r.nota_admin && <p className="text-xs text-[#5A5A5A]">Nota: {r.nota_admin}</p>}
            {r.cerrado && (
              <p className="text-xs font-bold text-red-700">{r.reabrible ? "Chat cerrado por EasyFut" : "Chat cerrado por el dueño de la cancha"}</p>
            )}

            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => verMensajes(r)} className="rounded-xl border border-[#6D28D9] px-3 py-2 text-xs font-bold text-[#6D28D9]">
                {abierto === r.id ? "Ocultar mensajes" : `Ver mensajes (${r.mensajes})`}
              </button>
              {r.estado === "pendiente" && (
                <button
                  type="button"
                  disabled={ocupado === r.id}
                  onClick={() => revisar(r, null)}
                  className="rounded-xl bg-[#0F7A55] px-3 py-2 text-xs font-bold text-white disabled:opacity-50"
                >
                  ✓ Revisado, todo bien
                </button>
              )}
              {!r.cerrado ? (
                <button
                  type="button"
                  disabled={ocupado === r.id}
                  onClick={() => revisar(r, true)}
                  className="rounded-xl border border-red-200 px-3 py-2 text-xs font-bold text-red-700 disabled:opacity-50"
                >
                  Cerrar el chat
                </button>
              ) : (
                r.reabrible && (
                  <button
                    type="button"
                    disabled={ocupado === r.id}
                    onClick={() => revisar(r, false)}
                    className="rounded-xl border border-[#E3E3E3] px-3 py-2 text-xs font-bold disabled:opacity-50"
                  >
                    Reabrir chat
                  </button>
                )
              )}
            </div>

            {abierto === r.id && (
              <div className="flex max-h-96 flex-col gap-1.5 overflow-y-auto rounded-xl bg-[#F3F1FA] p-3">
                {mensajes === null ? (
                  <p className="text-xs text-[#5A5A5A]">Cargando…</p>
                ) : mensajes.length === 0 ? (
                  <p className="text-xs text-[#5A5A5A]">No hay mensajes o no se pudieron cargar.</p>
                ) : (
                  mensajes.map((m) => (
                    <p key={m.id} className="text-xs">
                      <span className="font-bold">{autor(r.tipo, m)}</span> <span className="text-[#6B7280]">{fecha(m.created_at)}</span>
                      <span className="block whitespace-pre-wrap break-words">{m.texto}</span>
                    </p>
                  ))
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
