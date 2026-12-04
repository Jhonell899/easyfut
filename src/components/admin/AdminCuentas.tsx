"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { supabaseNavegador } from "@/lib/sesionNavegador";
import { fmtFecha } from "@/lib/horario";
import { creditos } from "@/lib/creditos";
import ListaActividad from "@/components/admin/ListaActividad";
import BotonSancionar from "@/components/admin/Sancionar";
import { useDialogo } from "@/components/ui/Dialogo";
import { errorSancion } from "@/lib/sanciones";

type Cuenta = {
  id: string;
  correo: string | null;
  nombre: string | null;
  tipo: string;
  rol: "cliente" | "dueno";
  es_admin: boolean;
  celular: string | null;
  celular_verificado: string | null;
  creditos: number | null;
  canchas: number;
  reservas: number;
  suspendida: string | null;
  correo_confirmado: boolean;
  creada: string;
  ultimo_ingreso: string | null;
  coincidencias: number;
};

type Resumen = {
  total: number;
  duenos: number;
  jugadores: number;
  admins: number;
  suspendidas: number;
  sin_confirmar: number;
  nuevas_semana: number;
};

type Tipo = "todas" | "dueno" | "jugador" | "admin" | "suspendida" | "sin_confirmar";

const FILTROS: { clave: Tipo; texto: string; campo: keyof Resumen; alerta?: boolean }[] = [
  { clave: "todas", texto: "Todas", campo: "total" },
  { clave: "dueno", texto: "Dueños", campo: "duenos" },
  { clave: "jugador", texto: "Jugadores", campo: "jugadores" },
  { clave: "admin", texto: "Admins", campo: "admins" },
  { clave: "suspendida", texto: "Suspendidas", campo: "suspendidas", alerta: true },
  { clave: "sin_confirmar", texto: "Correo sin confirmar", campo: "sin_confirmar", alerta: true },
];

function traducir(msg: string) {
  if (/sin_permiso/.test(msg)) return "Tu cuenta no es administradora o esta sesión no está verificada.";
  if (/admin_cuentas|admin_resumen_cuentas|does not exist|schema cache/i.test(msg)) return "Falta ejecutar la migración 041 en Supabase.";
  return "No se pudo cargar. Inténtalo de nuevo.";
}

const celular = (c: string) => c.replace(/^(\d{3})(\d{3})(\d{3})$/, "$1 $2 $3");
const fecha = (d: string) => fmtFecha(d, { day: "numeric", month: "short", year: "numeric" });
const referencia = (id: string) => id.replace(/-/g, "").slice(0, 6).toUpperCase();

/** Todas las cuentas de EasyFut: buscar por correo, nombre, celular o referencia. Solo lee. */
export default function AdminCuentas() {
  const [buscar, setBuscar] = useState("");
  const [tipo, setTipo] = useState<Tipo>("todas");
  const [lista, setLista] = useState<Cuenta[] | null>(null);
  const [resumen, setResumen] = useState<Resumen | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(false);

  useEffect(() => {
    const supabase = supabaseNavegador();
    if (!supabase) return;
    supabase.rpc("admin_resumen_cuentas").then(({ data, error }) => {
      if (error) return setError(traducir(error.message));
      const fila = (data as Resumen[] | null)?.[0];
      if (fila) setResumen(fila);
    });
  }, []);

  // Última búsqueda pedida: una respuesta vieja ("ab") no pisa a la nueva ("abc")
  const ultima = useRef("");
  const cargar = useCallback(async (q: string, t: Tipo) => {
    const supabase = supabaseNavegador();
    if (!supabase) return;
    const clave = `${t}|${q}`;
    ultima.current = clave;
    setCargando(true);
    const { data, error } = await supabase.rpc("admin_cuentas", { p_buscar: q || null, p_tipo: t });
    if (ultima.current !== clave) return;
    setCargando(false);
    // Si falla, se avisa y se conserva lo que ya se veía
    if (error) return setError(traducir(error.message));
    setError(null);
    setLista((data ?? []) as Cuenta[]);
  }, []);

  // Busca al dejar de escribir
  useEffect(() => {
    const t = setTimeout(() => cargar(buscar.trim(), tipo), 300);
    return () => clearTimeout(t);
  }, [buscar, tipo, cargar]);

  const total = lista?.[0]?.coincidencias ?? 0;

  return (
    <div className="flex flex-col gap-4">
      {/* Cuántas hay de cada tipo (tocar filtra) */}
      <div className="grid grid-cols-3 gap-2 text-center sm:grid-cols-6">
        {FILTROS.map((f) => {
          const n = resumen ? Number(resumen[f.campo]) : null;
          const activo = tipo === f.clave;
          return (
            <button
              key={f.clave}
              type="button"
              onClick={() => setTipo(f.clave)}
              aria-pressed={activo}
              className={`rounded-2xl p-3 shadow-sm ${activo ? "bg-[#0A3D2E] text-white" : "bg-white"}`}
            >
              <p className={`text-2xl font-extrabold ${f.alerta && n && !activo ? "text-amber-600" : ""}`}>{n ?? "–"}</p>
              <p className={`text-xs leading-tight ${activo ? "text-white/70" : "text-[#5A5A5A]"}`}>{f.texto}</p>
            </button>
          );
        })}
      </div>
      {resumen && resumen.nuevas_semana > 0 && (
        <p className="-mt-2 text-xs text-[#5A5A5A]">
          {resumen.nuevas_semana} cuenta{resumen.nuevas_semana === 1 ? " nueva" : "s nuevas"} en los últimos 7 días.
        </p>
      )}

      <label className="flex flex-col gap-1">
        <span className="sr-only">Buscar cuenta</span>
        <input
          type="search"
          value={buscar}
          onChange={(e) => setBuscar(e.target.value)}
          placeholder="Correo, nombre, celular o referencia"
          autoComplete="off"
          className="rounded-xl border border-[#E3E3E3] bg-white px-3 py-3 text-base outline-none focus:border-[#6D28D9]"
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
        <p className="rounded-2xl bg-white p-4 text-sm text-[#5A5A5A]">
          No hay cuentas{buscar.trim() ? " con esa búsqueda" : tipo !== "todas" ? " de este tipo" : ""}.
        </p>
      ) : (
        <>
          <p className={`text-xs text-[#5A5A5A] ${cargando ? "opacity-60" : ""}`} aria-live="polite">
            {total > lista.length
              ? `Se muestran las ${lista.length} más recientes de ${total}. Escribe más para encontrar otras.`
              : `${total} cuenta${total === 1 ? "" : "s"}`}
          </p>
          <ul className={`flex flex-col gap-2 ${cargando ? "opacity-60" : ""}`}>
            {lista.map((c) => (
              <FilaCuenta key={c.id} c={c} onCambio={() => cargar(buscar.trim(), tipo)} />
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

function FilaCuenta({ c, onCambio }: { c: Cuenta; onCambio: () => void }) {
  const [historial, setHistorial] = useState(false);
  const { pedirTexto } = useDialogo();
  const esDueno = c.rol === "dueno";
  const nombre = c.nombre?.trim() || (c.correo ?? "").split("@")[0] || "Sin nombre";
  const sinCreditos = esDueno && (c.creditos ?? 0) <= 0;

  async function levantar() {
    const supabase = supabaseNavegador();
    if (!supabase || !c.correo) return;
    const ok = await pedirTexto({
      titulo: `¿Levantar la suspensión de ${nombre}?`,
      mensaje: "Vuelve a reservar y a escribir en los chats; si es dueño, sus canchas pausadas por la sanción se vuelven a publicar.",
      datos: [{ etiqueta: "Correo", valor: c.correo }],
      campo: { etiqueta: "Por qué se levanta (opcional)", multilinea: true, max: 300 },
      boton: "Levantar suspensión",
      accion: async (nota) => {
        const { error } = await supabase.rpc("admin_levantar_sancion", { p_correo: c.correo, p_nota: nota.trim() || null });
        return error ? errorSancion(error.message) : null;
      },
    });
    if (ok) onCambio();
  }

  return (
    <li className={`flex flex-col gap-3 rounded-2xl bg-white p-4 text-sm shadow-sm ${c.suspendida ? "border-2 border-red-200" : ""}`}>
      <div className="flex items-start gap-3">
        <span
          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-sm font-black ${
            esDueno ? "bg-[#0A2E1F] text-violet-300" : "bg-violet-100 text-violet-800"
          }`}
          aria-hidden="true"
        >
          {nombre.charAt(0).toUpperCase()}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <p className="truncate font-bold">{nombre}</p>
            {c.es_admin && <span className="rounded-full bg-[#6D28D9] px-2 py-0.5 text-[11px] font-bold text-white">Admin</span>}
            <span
              className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                esDueno ? "bg-[#0A2E1F] text-violet-300" : "bg-violet-100 text-violet-800"
              }`}
            >
              {esDueno ? "Dueño" : "Jugador"}
            </span>
            {c.suspendida && (
              <span className="rounded-full bg-red-600 px-2 py-0.5 text-[11px] font-bold text-white">
                ⛔ Suspendida {fmtFecha(c.suspendida, { day: "numeric", month: "short" })}
              </span>
            )}
          </div>
          <p className="truncate text-[#374151]">{c.correo ?? "Sin correo"}</p>
          <p className="text-xs text-[#6B7280]">
            Ref. <span className="font-mono">{referencia(c.id)}</span> · Creada {fecha(c.creada)} ·{" "}
            {c.ultimo_ingreso ? `último ingreso ${fecha(c.ultimo_ingreso)}` : "nunca entró"}
          </p>
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5 text-xs">
        {c.celular_verificado ? (
          <span className="rounded-full bg-[#DCF5EA] px-2.5 py-1 font-bold text-[#0F7A55]">📱 {celular(c.celular_verificado)} ✓</span>
        ) : c.celular ? (
          <span className="rounded-full bg-[#F4F4F4] px-2.5 py-1 text-[#5A5A5A]">📱 {celular(c.celular)} · sin verificar</span>
        ) : (
          <span className="rounded-full bg-[#F4F4F4] px-2.5 py-1 text-[#5A5A5A]">Sin celular</span>
        )}
        {!c.correo_confirmado && <span className="rounded-full bg-amber-100 px-2.5 py-1 font-bold text-amber-900">Correo sin confirmar</span>}
        {esDueno ? (
          <>
            <span
              className={`rounded-full px-2.5 py-1 font-bold ${
                sinCreditos ? "bg-red-600 text-white" : "bg-[#0A3D2E] text-white"
              }`}
            >
              🪙 {creditos(c.creditos ?? 0)}
            </span>
            <span className="rounded-full bg-[#F4F4F4] px-2.5 py-1 text-[#374151]">
              ⚽ {c.canchas} cancha{Number(c.canchas) === 1 ? "" : "s"}
            </span>
          </>
        ) : null}
        <span className="rounded-full bg-[#F4F4F4] px-2.5 py-1 text-[#374151]">
          📅 {c.reservas} reserva{Number(c.reservas) === 1 ? "" : "s"} como jugador
        </span>
      </div>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setHistorial((v) => !v)}
          aria-expanded={historial}
          className="rounded-lg border border-[#E3E3E3] px-3 py-1.5 text-xs font-bold text-[#6D28D9] hover:bg-[#F5F3FF]"
        >
          {historial ? "Ocultar historial" : "🕒 Ver historial: reservas, pagos, recargas y reportes"}
        </button>
        {!c.es_admin && (
          <BotonSancionar
            correo={c.correo}
            nombre={c.nombre}
            esDueno={esDueno}
            suspendida={!!c.suspendida}
            texto={c.suspendida ? "⛔ Cambiar sanción" : "⛔ Sancionar"}
            className="rounded-lg border border-red-200 px-3 py-1.5 text-xs font-bold text-red-700 hover:bg-red-50"
            onListo={onCambio}
          />
        )}
        {c.suspendida && c.correo && (
          <button
            type="button"
            onClick={levantar}
            className="rounded-lg border border-[#E3E3E3] px-3 py-1.5 text-xs font-bold text-[#0F7A55] hover:bg-[#F0FBF6]"
          >
            Levantar suspensión
          </button>
        )}
      </div>
      {historial && (
        <div className="rounded-2xl bg-[#F7F8F7] p-2">
          <ListaActividad usuario={c.id} compacta limite={200} />
        </div>
      )}
    </li>
  );
}
