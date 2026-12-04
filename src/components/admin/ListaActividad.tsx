"use client";

import { useEffect, useRef, useState } from "react";
import { supabaseNavegador } from "@/lib/sesionNavegador";
import { fmtFecha } from "@/lib/horario";
import { type Categoria, type Evento, textoActor, textoEvento, textoMonto } from "@/lib/actividad";

type Props = {
  categoria?: Categoria | null;
  /** Solo lo de esta cuenta (su historial) */
  usuario?: string | null;
  buscar?: string;
  desde?: string | null;
  limite?: number;
  /** Dentro de una cuenta: no repite a la misma persona en cada fila */
  compacta?: boolean;
  /** Tocar el nombre de una persona (para ver solo lo suyo) */
  onPersona?: (id: string, nombre: string) => void;
};

function traducir(msg: string) {
  if (/sin_permiso/.test(msg)) return "Tu cuenta no es administradora o esta sesión no está verificada.";
  if (/admin_actividad|does not exist|schema cache/i.test(msg)) return "Falta ejecutar la migración 042 en Supabase.";
  return "No se pudo cargar la actividad. Inténtalo de nuevo.";
}

const dia = (d: string) => fmtFecha(d, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const hora = (d: string) => fmtFecha(d, { hour: "2-digit", minute: "2-digit", hour12: false });
const partido = (d: string) => fmtFecha(d, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });

/** Lista de lo que pasó en EasyFut, lo más nuevo primero y agrupado por día. */
export default function ListaActividad({ categoria = null, usuario = null, buscar = "", desde = null, limite = 200, compacta = false, onPersona }: Props) {
  const [lista, setLista] = useState<Evento[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(false);

  // Última consulta pedida: una respuesta vieja no pisa a la nueva
  const ultima = useRef("");
  useEffect(() => {
    const supabase = supabaseNavegador();
    if (!supabase) return;
    const clave = JSON.stringify([categoria, usuario, buscar, desde, limite]);
    ultima.current = clave;
    setCargando(true);
    const t = setTimeout(async () => {
      const { data, error } = await supabase.rpc("admin_actividad", {
        p_categoria: categoria,
        p_usuario: usuario,
        p_buscar: buscar.trim() || null,
        p_desde: desde,
        p_limite: limite,
      });
      if (ultima.current !== clave) return;
      setCargando(false);
      if (error) return setError(traducir(error.message));
      setError(null);
      setLista((data ?? []) as Evento[]);
    }, buscar ? 300 : 0);
    return () => clearTimeout(t);
  }, [categoria, usuario, buscar, desde, limite]);

  if (error && !lista) {
    return (
      <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700" role="alert">
        {error}
      </p>
    );
  }
  if (!lista) return <div className="h-32 animate-pulse rounded-2xl bg-white" />;

  // Agrupar por día (de Lima)
  const grupos: { dia: string; filas: Evento[] }[] = [];
  for (const e of lista) {
    const d = dia(e.cuando);
    const g = grupos[grupos.length - 1];
    if (g?.dia === d) g.filas.push(e);
    else grupos.push({ dia: d, filas: [e] });
  }

  return (
    <div className={`flex flex-col gap-3 ${cargando ? "opacity-60" : ""}`} aria-busy={cargando}>
      {error && (
        <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700" role="alert">
          {error}
        </p>
      )}
      {lista.length === 0 ? (
        <p className="rounded-2xl bg-white p-4 text-sm text-[#5A5A5A]">
          No hay actividad{buscar.trim() ? " con esa búsqueda" : ""} en este periodo.
        </p>
      ) : (
        grupos.map((g) => (
          <section key={g.dia} className="flex flex-col gap-1.5">
            <h3 className="px-1 text-xs font-bold uppercase tracking-wide text-[#6B7280] first-letter:uppercase">{g.dia}</h3>
            <ul className="flex flex-col divide-y divide-[#F0F0F0] overflow-hidden rounded-2xl bg-white shadow-sm">
              {g.filas.map((e, i) => (
                <FilaEvento key={`${e.cuando}-${e.evento}-${i}`} e={e} usuario={usuario} compacta={compacta} onPersona={onPersona} />
              ))}
            </ul>
          </section>
        ))
      )}
      {lista.length >= limite && (
        <p className="text-center text-xs text-[#5A5A5A]">
          Se muestran los últimos {limite} movimientos. Elige un periodo más corto o busca para ver los demás.
        </p>
      )}
    </div>
  );
}

export function FilaEvento({
  e,
  usuario,
  compacta,
  onPersona,
}: {
  e: Evento;
  usuario: string | null;
  compacta: boolean;
  onPersona?: (id: string, nombre: string) => void;
}) {
  const t = textoEvento(e.evento);
  const monto = textoMonto(e);
  const negativo = monto.startsWith("−");

  // Personas: quién (usuario) y con quién (otro). En el historial de una cuenta, solo "el otro".
  const personas = [
    { id: e.usuario_id, nombre: e.usuario_nombre, correo: e.usuario_correo, tipo: e.usuario_tipo },
    { id: e.otro_id, nombre: e.otro_nombre, correo: e.otro_correo, tipo: e.otro_tipo },
  ].filter((p, i, todas) => p.id && !(compacta && p.id === usuario) && todas.findIndex((q) => q.id === p.id) === i);

  return (
    <li className="flex gap-3 p-3 text-sm">
      <span
        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-base ${t.alerta ? "bg-amber-100" : "bg-[#F4F4F4]"}`}
        aria-hidden="true"
      >
        {t.icono}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-2">
          <p className={`font-bold ${t.alerta ? "text-amber-900" : ""}`}>{t.texto}</p>
          <span className="shrink-0 text-xs text-[#6B7280]">{hora(e.cuando)}</span>
        </div>
        {e.detalle && <p className="text-[#374151]">{e.detalle}</p>}

        {personas.length > 0 && (
          <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs">
            {personas.map((p, i) => (
              <span key={p.id} className="flex items-center gap-1">
                {i > 0 && <span className="text-[#9CA3AF]" aria-hidden="true">↔</span>}
                {onPersona ? (
                  <button
                    type="button"
                    onClick={() => onPersona(p.id!, p.nombre || p.correo || "Cuenta")}
                    className="font-bold text-[#6D28D9] underline-offset-2 hover:underline"
                    title={p.correo ?? undefined}
                  >
                    {p.nombre || p.correo || "Cuenta borrada"}
                  </button>
                ) : (
                  <span className="font-bold" title={p.correo ?? undefined}>
                    {p.nombre || p.correo || "Cuenta borrada"}
                  </span>
                )}
                {p.tipo && <span className="rounded-full bg-violet-50 px-1.5 text-[10px] font-bold text-violet-800">{p.tipo}</span>}
              </span>
            ))}
          </p>
        )}

        <p className="mt-0.5 flex flex-wrap gap-x-2 text-xs text-[#6B7280]">
          {e.cancha && <span>⚽ {e.cancha}</span>}
          {e.partido && <span>Partido {partido(e.partido)}</span>}
          {e.referencia && (
            <span>
              Ref. <span className="font-mono">{e.referencia}</span>
            </span>
          )}
          {textoActor(e.actor) && <span>· {textoActor(e.actor)}</span>}
        </p>
      </div>
      {monto && (
        <span className={`shrink-0 self-center text-sm font-extrabold ${negativo ? "text-red-700" : "text-[#0F7A55]"}`}>{monto}</span>
      )}
    </li>
  );
}
