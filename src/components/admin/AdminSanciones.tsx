"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { supabaseNavegador } from "@/lib/sesionNavegador";
import { fmtFecha } from "@/lib/horario";
import { useDialogo } from "@/components/ui/Dialogo";
import BotonSancionar from "@/components/admin/Sancionar";
import {
  ORIGEN_SANCION,
  errorSancion,
  textoHasta,
  textoMotivo,
  type ResumenSanciones,
  type Sancion,
} from "@/lib/sanciones";

type Estado = "activas" | "levantadas" | "todas";
type CuentaEncontrada = { id: string; correo: string | null; nombre: string | null; rol: "cliente" | "dueno"; es_admin: boolean; suspendida: string | null };

const ESTADOS: { clave: Estado; texto: string }[] = [
  { clave: "activas", texto: "Activas" },
  { clave: "levantadas", texto: "Levantadas" },
  { clave: "todas", texto: "Todas" },
];

const fecha = (iso: string) => fmtFecha(iso, { day: "numeric", month: "short", year: "numeric" });

/**
 * Sanciones (migración 044): quién está suspendido, por qué, hasta cuándo y quién lo
 * decidió. Todo por correo y nombre: se busca una cuenta y se suspende o se levanta.
 */
export default function AdminSanciones() {
  const [estado, setEstado] = useState<Estado>("activas");
  const [buscar, setBuscar] = useState("");
  const [lista, setLista] = useState<Sancion[] | null>(null);
  const [resumen, setResumen] = useState<ResumenSanciones | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(false);
  const { pedirTexto } = useDialogo();

  // Última búsqueda pedida: una respuesta vieja no pisa a la nueva
  const ultima = useRef("");
  const cargar = useCallback(async (q: string, e: Estado) => {
    const supabase = supabaseNavegador();
    if (!supabase) return;
    const clave = `${e}|${q}`;
    ultima.current = clave;
    setCargando(true);
    const [l, r] = await Promise.all([
      supabase.rpc("admin_sanciones", { p_buscar: q || null, p_estado: e }),
      supabase.rpc("admin_resumen_sanciones"),
    ]);
    if (ultima.current !== clave) return;
    setCargando(false);
    if (l.error) return setError(errorSancion(l.error.message));
    setError(null);
    setLista((l.data ?? []) as Sancion[]);
    const fila = (r.data as ResumenSanciones[] | null)?.[0];
    if (fila) setResumen(fila);
  }, []);

  useEffect(() => {
    const t = setTimeout(() => cargar(buscar.trim(), estado), 300);
    return () => clearTimeout(t);
  }, [buscar, estado, cargar]);

  const recargar = () => cargar(buscar.trim(), estado);

  async function levantar(s: Sancion) {
    const supabase = supabaseNavegador();
    if (!supabase || !s.correo) return;
    const ok = await pedirTexto({
      titulo: `¿Levantar la sanción de ${s.nombre?.trim() || s.correo}?`,
      mensaje: `Vuelve a reservar y a escribir en los chats${s.canchas_pausadas > 0 ? `, y sus ${s.canchas_pausadas} cancha${s.canchas_pausadas === 1 ? "" : "s"} se vuelven a publicar` : ""}. Su celular se desbloquea.`,
      datos: [
        { etiqueta: "Correo", valor: s.correo },
        { etiqueta: "Motivo", valor: textoMotivo(s.motivo) },
      ],
      campo: { etiqueta: "Por qué se levanta (opcional)", multilinea: true, max: 300 },
      boton: "Levantar sanción",
      accion: async (nota) => {
        const { error } = await supabase.rpc("admin_levantar_sancion", { p_correo: s.correo, p_nota: nota.trim() || null });
        return error ? errorSancion(error.message) : null;
      },
    });
    if (ok) recargar();
  }

  const total = lista?.[0]?.coincidencias ?? 0;
  const numeros: { texto: string; valor: number | undefined; alerta?: boolean }[] = [
    { texto: "Activas", valor: resumen?.activas, alerta: true },
    { texto: "Sin fecha de fin", valor: resumen?.sin_fecha },
    { texto: "Terminan en 7 días", valor: resumen?.vencen_semana },
    { texto: "Puestas en 30 días", valor: resumen?.ultimos_30 },
    { texto: "Reincidentes", valor: resumen?.reincidentes },
  ];

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-3 gap-2 text-center sm:grid-cols-5">
        {numeros.map((n) => (
          <div key={n.texto} className="rounded-2xl bg-white p-3 shadow-sm">
            <p className={`text-2xl font-extrabold ${n.alerta && n.valor ? "text-red-600" : ""}`}>{n.valor ?? "–"}</p>
            <p className="text-xs leading-tight text-[#5A5A5A]">{n.texto}</p>
          </div>
        ))}
      </div>

      <SancionarCuenta onListo={recargar} />

      <section className="flex flex-col gap-3">
        <h3 className="font-bold">Historial</h3>
        <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1" role="group" aria-label="Estado de la sanción">
          {ESTADOS.map((e) => (
            <button
              key={e.clave}
              type="button"
              onClick={() => setEstado(e.clave)}
              aria-pressed={estado === e.clave}
              className={`shrink-0 rounded-full px-3 py-1.5 text-sm font-bold ${
                estado === e.clave ? "bg-[#0A3D2E] text-white" : "bg-white text-[#374151] shadow-sm"
              }`}
            >
              {e.texto}
            </button>
          ))}
        </div>
        <label>
          <span className="sr-only">Buscar en las sanciones</span>
          <input
            type="search"
            value={buscar}
            onChange={(e) => setBuscar(e.target.value)}
            placeholder="Correo, nombre o celular"
            autoComplete="off"
            className="w-full rounded-xl border border-[#E3E3E3] bg-white px-3 py-3 text-base outline-none focus:border-[#6D28D9]"
          />
        </label>

        {error && (
          <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700" role="alert">
            {error}
          </p>
        )}

        {lista === null ? (
          !error && <div className="h-32 animate-pulse rounded-2xl bg-white" />
        ) : lista.length === 0 ? (
          <p className="rounded-2xl bg-white p-4 text-sm text-[#5A5A5A] shadow-sm">
            {buscar.trim()
              ? "Ninguna sanción con esa búsqueda."
              : estado === "activas"
                ? "No hay cuentas suspendidas."
                : "Aún no hay sanciones."}
          </p>
        ) : (
          <>
            {total > lista.length && (
              <p className="text-xs text-[#5A5A5A]">
                Se muestran {lista.length} de {total}. Escribe un correo o nombre para encontrar otras.
              </p>
            )}
            <ul className={`flex flex-col gap-2 ${cargando ? "opacity-60" : ""}`}>
              {lista.map((s) => (
                <FilaSancion key={s.id} s={s} onLevantar={() => levantar(s)} />
              ))}
            </ul>
          </>
        )}
      </section>
    </div>
  );
}

function FilaSancion({ s, onLevantar }: { s: Sancion; onLevantar: () => void }) {
  const nombre = s.nombre?.trim() || (s.correo ?? "").split("@")[0] || "Sin nombre";
  const esDueno = s.rol === "dueno";
  return (
    <li className={`flex flex-col gap-2 rounded-2xl bg-white p-4 text-sm shadow-sm ${s.activa ? "border-2 border-red-200" : ""}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-1.5">
            <span className="truncate font-bold">{nombre}</span>
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${esDueno ? "bg-[#0A2E1F] text-violet-300" : "bg-violet-100 text-violet-800"}`}>
              {esDueno ? "Dueño" : "Jugador"}
            </span>
            {Number(s.sanciones_cuenta) > 1 && (
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-900">
                {s.sanciones_cuenta} sanciones
              </span>
            )}
          </p>
          <p className="truncate text-[#374151]">{s.correo ?? "Sin correo"}</p>
        </div>
        <span
          className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold ${s.activa ? "bg-red-600 text-white" : "bg-[#F4F4F4] text-[#5A5A5A]"}`}
        >
          {s.activa ? "⛔ Suspendida" : "Levantada"}
        </span>
      </div>

      <div className="rounded-xl bg-[#F4F4F4] p-3 text-xs">
        <p className="font-bold text-[#1B1B1B]">{textoMotivo(s.motivo)}</p>
        {s.detalle && <p className="mt-0.5 whitespace-pre-wrap break-words text-[#4A4A4A]">“{s.detalle}”</p>}
        <p className="mt-1 text-[#5A5A5A]">
          Desde el {fecha(s.created_at)} · {s.activa ? textoHasta(s.hasta) : s.dias ? `${s.dias} días` : "sin fecha"}
        </p>
        <p className="text-[#5A5A5A]">
          {ORIGEN_SANCION[s.origen] ?? s.origen}
          {s.creada_por ? ` · la puso ${s.creada_por}` : ""}
        </p>
        {s.canchas_pausadas > 0 && (
          <p className="text-[#5A5A5A]">
            ⚽ {s.canchas_pausadas} cancha{s.canchas_pausadas === 1 ? " pausada" : "s pausadas"} por la sanción
          </p>
        )}
        {!s.activa && s.levantada_en && (
          <p className="mt-1 text-[#0F7A55]">
            Levantada el {fecha(s.levantada_en)}
            {s.levantada_por ? ` por ${s.levantada_por}` : ""}
            {s.nota_levantar ? ` · ${s.nota_levantar}` : ""}
          </p>
        )}
      </div>

      {s.activa && s.correo && (
        <button
          type="button"
          onClick={onLevantar}
          className="self-start rounded-xl border border-[#E3E3E3] px-3 py-2 text-xs font-bold text-[#0F7A55] hover:bg-[#F0FBF6]"
        >
          Levantar sanción
        </button>
      )}
    </li>
  );
}

/** Buscar una cuenta por correo o nombre y suspenderla. */
function SancionarCuenta({ onListo }: { onListo: () => void }) {
  const [q, setQ] = useState("");
  const [cuentas, setCuentas] = useState<CuentaEncontrada[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ultima = useRef("");

  const buscarCuentas = useCallback(async (texto: string) => {
    const supabase = supabaseNavegador();
    if (!supabase) return;
    ultima.current = texto;
    if (texto.length < 3) return setCuentas(null);
    const { data, error } = await supabase.rpc("admin_cuentas", { p_buscar: texto, p_tipo: "todas" });
    if (ultima.current !== texto) return;
    if (error) return setError("No se pudieron buscar las cuentas.");
    setError(null);
    setCuentas(((data ?? []) as CuentaEncontrada[]).slice(0, 6));
  }, []);

  useEffect(() => {
    const t = setTimeout(() => buscarCuentas(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q, buscarCuentas]);

  return (
    <section className="flex flex-col gap-2 rounded-2xl bg-white p-4 shadow-sm">
      <h3 className="font-bold">Sancionar una cuenta</h3>
      <label>
        <span className="sr-only">Buscar la cuenta a sancionar</span>
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Escribe su correo o nombre"
          autoComplete="off"
          className="w-full rounded-xl border border-[#E3E3E3] px-3 py-3 text-base outline-none focus:border-[#6D28D9]"
        />
      </label>
      {error && <p className="text-xs text-red-700">{error}</p>}
      {cuentas && cuentas.length === 0 && <p className="text-xs text-[#5A5A5A]">No hay cuentas con esa búsqueda.</p>}
      {cuentas && cuentas.length > 0 && (
        <ul className="divide-y divide-[#E3E3E3]">
          {cuentas.map((c) => (
            <li key={c.id} className="flex items-center justify-between gap-3 py-2 text-sm">
              <span className="min-w-0">
                <span className="block truncate font-bold">{c.nombre?.trim() || "Sin nombre"}</span>
                <span className="block truncate text-xs text-[#5A5A5A]">
                  {c.correo ?? "Sin correo"} · {c.rol === "dueno" ? "Dueño" : "Jugador"}
                </span>
              </span>
              {c.es_admin ? (
                <span className="shrink-0 text-xs text-[#5A5A5A]">Admin</span>
              ) : (
                <BotonSancionar
                  correo={c.correo}
                  nombre={c.nombre}
                  esDueno={c.rol === "dueno"}
                  suspendida={!!c.suspendida}
                  texto={c.suspendida ? "⛔ Cambiar sanción" : "⛔ Sancionar"}
                  className="shrink-0 rounded-xl border border-red-200 px-3 py-2 text-xs font-bold text-red-700 hover:bg-red-50"
                  onListo={() => {
                    setQ("");
                    setCuentas(null);
                    onListo();
                  }}
                />
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
