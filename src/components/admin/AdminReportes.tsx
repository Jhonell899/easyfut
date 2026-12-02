"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { supabaseNavegador } from "@/lib/sesionNavegador";
import { fmtFecha } from "@/lib/horario";

type Lado = "dueno" | "cliente";
type Caso = {
  id: string;
  codigo: string;
  cancha: string;
  dueno_id: string;
  dueno_nombre: string | null;
  dueno_celular: string | null;
  cliente_id: string;
  cliente_nombre: string | null;
  cliente_celular: string | null;
  motivo: string;
  abierto_por: Lado;
  estado: "abierto" | "cerrado";
  creado: string;
  ultimo: string | null;
  espera_dueno: boolean;
  espera_cliente: boolean;
};
type Mensaje = { de_admin: boolean; texto: string; motivo: string | null; fecha: string };
type Detalle = Record<Lado, Mensaje[]>;
type Filtro = "responder" | "dueno" | "cliente" | "cerrados" | "todos";

const MOTIVOS: Record<string, string> = {
  devolucion: "Devolución",
  no_se_presento: "No se presentó",
  pago: "Pago",
  cancha: "Cancha o dueño",
  comportamiento: "Comportamiento",
  otro: "Otro",
};
const FILTROS: [Filtro, string][] = [
  ["responder", "Por responder"],
  ["dueno", "De dueños"],
  ["cliente", "De jugadores"],
  ["cerrados", "Cerrados"],
  ["todos", "Todos"],
];

const fecha = (iso: string) => fmtFecha(iso, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });

function traducir(msg: string) {
  if (/sin_permiso/.test(msg)) return "Tu cuenta no es administradora (o falta verificar este dispositivo).";
  if (/admin_casos|admin_caso|admin_responder|does not exist|schema cache/i.test(msg))
    return "Falta ejecutar la migración 031 en Supabase.";
  return "No se pudo completar. Inténtalo de nuevo.";
}

/**
 * Reportes de dueños y jugadores (migración 031). Cada caso es una reserva; se agrupan
 * por pareja dueño ↔ jugador y cada caso tiene dos conversaciones aisladas.
 */
export default function AdminReportes() {
  const [lista, setLista] = useState<Caso[] | null>(null);
  const [filtro, setFiltro] = useState<Filtro>("responder");
  const [abierto, setAbierto] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const cargar = useCallback(async () => {
    const supabase = supabaseNavegador();
    if (!supabase) return;
    const { data, error } = await supabase.rpc("admin_casos");
    setError(error ? traducir(error.message) : null);
    setLista((data ?? []) as Caso[]);
  }, []);

  useEffect(() => {
    cargar();
  }, [cargar]);

  const visibles = useMemo(
    () =>
      (lista ?? []).filter((c) =>
        filtro === "responder"
          ? c.estado === "abierto" && (c.espera_dueno || c.espera_cliente)
          : filtro === "dueno"
            ? c.abierto_por === "dueno" && c.estado === "abierto"
            : filtro === "cliente"
              ? c.abierto_por === "cliente" && c.estado === "abierto"
              : filtro === "cerrados"
                ? c.estado === "cerrado"
                : true
      ),
    [lista, filtro]
  );

  // Agrupa los casos por pareja dueño ↔ jugador
  const grupos = useMemo(() => {
    const m = new Map<string, Caso[]>();
    for (const c of visibles) {
      const k = `${c.dueno_id}:${c.cliente_id}`;
      m.set(k, [...(m.get(k) ?? []), c]);
    }
    return [...m.values()];
  }, [visibles]);

  if (lista === null && !error) return <p className="text-sm text-[#5A5A5A]">Cargando…</p>;

  return (
    <div className="flex flex-col gap-3">
      <p className="rounded-xl bg-[#F5F3FF] p-3 text-sm text-[#4C1D95]">
        Cada reserva reportada es un caso con <strong>dos conversaciones aparte</strong>: tú con el dueño y tú con el
        jugador. Ninguno ve lo que escribe el otro. Ellos solo pueden enviarte mensajes.
      </p>
      <div className="flex flex-wrap gap-2">
        {FILTROS.map(([f, t]) => (
          <button
            key={f}
            type="button"
            onClick={() => setFiltro(f)}
            className={`rounded-full px-3 py-1 text-xs font-bold ${
              filtro === f ? "bg-[#6D28D9] text-white" : "bg-white text-[#1B1B1B] ring-1 ring-[#E3E3E3]"
            }`}
          >
            {t}
          </button>
        ))}
      </div>
      {error && (
        <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700" role="alert">
          {error}
        </p>
      )}
      {grupos.length === 0 && !error && (
        <p className="rounded-xl bg-[#F4F4F4] p-4 text-sm text-[#5A5A5A]">No hay reportes aquí.</p>
      )}

      {grupos.map((casos) => {
        const p = casos[0];
        return (
          <section key={`${p.dueno_id}:${p.cliente_id}`} className="flex flex-col gap-2 rounded-2xl border border-[#E3E3E3] bg-white p-3">
            <p className="text-xs text-[#5A5A5A]">
              <strong className="text-[#1B1B1B]">Dueño:</strong> {p.dueno_nombre ?? "—"}
              {p.dueno_celular ? ` · ${p.dueno_celular}` : ""} <span className="mx-1">↔</span>
              <strong className="text-[#1B1B1B]">Jugador:</strong> {p.cliente_nombre ?? "—"}
              {p.cliente_celular ? ` · ${p.cliente_celular}` : ""}
            </p>
            {casos.map((c) => (
              <div key={c.id} className="rounded-xl bg-[#FAFAFA] p-2.5">
                <button
                  type="button"
                  onClick={() => setAbierto(abierto === c.id ? null : c.id)}
                  className="flex w-full flex-wrap items-center justify-between gap-2 text-left text-sm"
                >
                  <span>
                    <strong>{MOTIVOS[c.motivo] ?? c.motivo}</strong> · {c.cancha} · #{c.codigo}
                    <span className="block text-xs text-[#5A5A5A]">
                      Lo abrió {c.abierto_por === "dueno" ? "el dueño" : "el jugador"} · {fecha(c.creado)}
                    </span>
                  </span>
                  <span className="flex gap-1">
                    {c.estado === "cerrado" && (
                      <span className="rounded-full bg-[#F4F4F4] px-2 py-0.5 text-[11px] font-bold text-[#5A5A5A]">Cerrado</span>
                    )}
                    {c.estado === "abierto" && c.espera_dueno && (
                      <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-800">Dueño espera</span>
                    )}
                    {c.estado === "abierto" && c.espera_cliente && (
                      <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-800">Jugador espera</span>
                    )}
                  </span>
                </button>
                {abierto === c.id && <DetalleCaso caso={c} onCambio={cargar} />}
              </div>
            ))}
          </section>
        );
      })}
    </div>
  );
}

function DetalleCaso({ caso, onCambio }: { caso: Caso; onCambio: () => void }) {
  const [detalle, setDetalle] = useState<Detalle | null>(null);
  const [error, setError] = useState<string | null>(null);

  const cargar = useCallback(async () => {
    const supabase = supabaseNavegador();
    if (!supabase) return;
    const { data, error } = await supabase.rpc("admin_caso", { p_caso: caso.id });
    if (error) return setError(traducir(error.message));
    setDetalle(data as Detalle);
  }, [caso.id]);

  useEffect(() => {
    cargar();
  }, [cargar]);

  async function cerrar(cerrar: boolean) {
    const supabase = supabaseNavegador();
    if (!supabase) return;
    const { error } = await supabase.rpc("admin_cerrar_caso", { p_caso: caso.id, p_cerrar: cerrar });
    if (error) return setError(traducir(error.message));
    onCambio();
  }

  return (
    <div className="mt-2 flex flex-col gap-3">
      {error && <p className="text-xs text-red-700">{error}</p>}
      <div className="grid gap-3 md:grid-cols-2">
        <Conversacion
          titulo={`Con el dueño · ${caso.dueno_nombre ?? ""}`}
          mensajes={detalle?.dueno ?? []}
          caso={caso.id}
          lado="dueno"
          onEnviado={() => {
            cargar();
            onCambio();
          }}
        />
        <Conversacion
          titulo={`Con el jugador · ${caso.cliente_nombre ?? ""}`}
          mensajes={detalle?.cliente ?? []}
          caso={caso.id}
          lado="cliente"
          onEnviado={() => {
            cargar();
            onCambio();
          }}
        />
      </div>
      <div className="flex justify-end gap-2">
        <a href={`/r/${caso.codigo}`} target="_blank" rel="noopener noreferrer" className="rounded-lg px-3 py-1.5 text-xs font-bold text-[#6D28D9]">
          Ver reserva
        </a>
        <button
          type="button"
          onClick={() => cerrar(caso.estado === "abierto")}
          className="rounded-lg border border-[#E3E3E3] bg-white px-3 py-1.5 text-xs font-bold"
        >
          {caso.estado === "abierto" ? "Cerrar caso" : "Reabrir caso"}
        </button>
      </div>
    </div>
  );
}

function Conversacion({
  titulo,
  mensajes,
  caso,
  lado,
  onEnviado,
}: {
  titulo: string;
  mensajes: Mensaje[];
  caso: string;
  lado: Lado;
  onEnviado: () => void;
}) {
  const [texto, setTexto] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function enviar(e: React.FormEvent) {
    e.preventDefault();
    const supabase = supabaseNavegador();
    if (!supabase || !texto.trim()) return;
    setEnviando(true);
    setError(null);
    const { error } = await supabase.rpc("admin_responder_caso", { p_caso: caso, p_lado: lado, p_texto: texto.trim() });
    setEnviando(false);
    if (error) return setError(traducir(error.message));
    setTexto("");
    onEnviado();
  }

  return (
    <div className="flex flex-col gap-2 rounded-xl border border-[#E3E3E3] bg-white p-2.5 text-sm">
      <p className="text-xs font-bold text-[#5A5A5A]">{titulo}</p>
      {mensajes.length === 0 ? (
        <p className="text-xs text-[#6B7280]">Todavía no escribió. Puedes escribirle tú.</p>
      ) : (
        <ul className="flex max-h-64 flex-col gap-1.5 overflow-y-auto">
          {mensajes.map((m, i) => (
            <li
              key={i}
              className={`max-w-[90%] rounded-lg px-2.5 py-1.5 ${
                m.de_admin ? "self-end bg-[#6D28D9] text-white" : "self-start bg-[#F4F4F4] text-[#1B1B1B]"
              }`}
            >
              {m.motivo && !m.de_admin && (
                <p className="text-[10px] font-bold uppercase">{MOTIVOS[m.motivo] ?? m.motivo}</p>
              )}
              <p className="whitespace-pre-wrap break-words">{m.texto}</p>
              <p className={`text-[10px] ${m.de_admin ? "text-white/70" : "text-[#6B7280]"}`}>{fecha(m.fecha)}</p>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={enviar} className="flex gap-1.5">
        <input
          value={texto}
          onChange={(e) => setTexto(e.target.value.slice(0, 1000))}
          placeholder={lado === "dueno" ? "Responder al dueño…" : "Responder al jugador…"}
          className="min-w-0 flex-1 rounded-lg border border-[#C9C9C9] px-2 py-1.5"
        />
        <button
          type="submit"
          disabled={enviando || !texto.trim()}
          className="rounded-lg bg-[#6D28D9] px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50"
        >
          Enviar
        </button>
      </form>
      {error && <p className="text-xs text-red-700">{error}</p>}
    </div>
  );
}
