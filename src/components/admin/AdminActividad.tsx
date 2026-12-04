"use client";

import { useMemo, useState } from "react";
import ListaActividad from "@/components/admin/ListaActividad";
import { CATEGORIAS, type Categoria, type Periodo, desdePeriodo } from "@/lib/actividad";

const PERIODOS: { clave: Periodo; texto: string }[] = [
  { clave: "hoy", texto: "Hoy" },
  { clave: "7", texto: "7 días" },
  { clave: "30", texto: "30 días" },
  { clave: "90", texto: "90 días" },
  { clave: "todo", texto: "Todo" },
];

/** Todo lo que pasa en EasyFut: cuentas creadas, reservas, pagos, recargas, reportes y accesos. */
export default function AdminActividad({ categoriaInicial = null }: { categoriaInicial?: Categoria | null }) {
  const [categoria, setCategoria] = useState<Categoria | null>(categoriaInicial);
  const [periodo, setPeriodo] = useState<Periodo>("7");
  const [buscar, setBuscar] = useState("");
  const [persona, setPersona] = useState<{ id: string; nombre: string } | null>(null);

  // Con una persona elegida se ve todo su historial (sin límite de fecha)
  const desde = useMemo(() => (persona ? desdePeriodo("todo") : desdePeriodo(periodo)), [periodo, persona]);

  const chip = (activo: boolean) =>
    `shrink-0 rounded-full px-3 py-1.5 text-sm font-bold transition ${
      activo ? "bg-[#0A3D2E] text-white" : "bg-white text-[#374151] shadow-sm hover:bg-[#FAFAFA]"
    }`;

  return (
    <div className="flex flex-col gap-3">
      <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 sm:flex-wrap sm:overflow-visible" role="group" aria-label="Qué ver">
        <button type="button" onClick={() => setCategoria(null)} aria-pressed={categoria === null} className={chip(categoria === null)}>
          Todo
        </button>
        {CATEGORIAS.map((c) => (
          <button
            key={c.clave}
            type="button"
            onClick={() => setCategoria(c.clave)}
            aria-pressed={categoria === c.clave}
            className={chip(categoria === c.clave)}
          >
            <span aria-hidden="true">{c.icono}</span> {c.texto}
          </button>
        ))}
      </div>

      {persona ? (
        <p className="flex items-center justify-between gap-2 rounded-2xl bg-violet-50 px-3 py-2 text-sm">
          <span>
            Solo lo de <b>{persona.nombre}</b>, desde que creó su cuenta
          </span>
          <button type="button" onClick={() => setPersona(null)} className="shrink-0 rounded-full bg-white px-3 py-1 text-xs font-bold text-[#6D28D9]">
            Ver de todos ✕
          </button>
        </p>
      ) : (
        <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1" role="group" aria-label="Periodo">
          {PERIODOS.map((p) => (
            <button
              key={p.clave}
              type="button"
              onClick={() => setPeriodo(p.clave)}
              aria-pressed={periodo === p.clave}
              className={`shrink-0 rounded-full border px-3 py-1 text-xs font-bold ${
                periodo === p.clave ? "border-[#6D28D9] bg-[#EDE9FE] text-[#5B21B6]" : "border-[#E3E3E3] bg-white text-[#5A5A5A]"
              }`}
            >
              {p.texto}
            </button>
          ))}
        </div>
      )}

      <label>
        <span className="sr-only">Buscar en la actividad</span>
        <input
          type="search"
          value={buscar}
          onChange={(e) => setBuscar(e.target.value)}
          placeholder="Correo, nombre, cancha o código de reserva"
          autoComplete="off"
          className="w-full rounded-xl border border-[#E3E3E3] bg-white px-3 py-3 text-base outline-none focus:border-[#6D28D9]"
        />
      </label>

      <ListaActividad
        categoria={categoria}
        usuario={persona?.id ?? null}
        buscar={buscar}
        desde={desde}
        limite={300}
        onPersona={(id, nombre) => {
          setPersona({ id, nombre });
          window.scrollTo({ top: 0, behavior: "smooth" });
        }}
      />
    </div>
  );
}
