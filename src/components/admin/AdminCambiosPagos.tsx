"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { supabaseNavegador } from "@/lib/sesionNavegador";
import { fmtFecha } from "@/lib/horario";
import {
  CAMPOS,
  FILTRO_INICIAL,
  MEDIOS,
  esAjeno,
  esPrimera,
  estaPendiente,
  filtrarCambios,
  tipoDeCambio,
  type Cambio,
  type Filtro,
} from "@/lib/cambiosPago";

const FECHA = { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false } as const;

/** Un botón de filtro (activo en morado). */
function Chip({ activo, onClick, children }: { activo: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={activo}
      className={`shrink-0 rounded-full border px-3 py-1.5 text-xs font-bold ${
        activo ? "border-[#6D28D9] bg-[#6D28D9] text-white" : "border-[#E3E0EE] bg-white text-[#3F3F46] hover:border-[#C4B5FD]"
      }`}
    >
      {children}
    </button>
  );
}

/** Cómo se ve un valor (el QR y el efectivo no son números). */
function mostrar(clave: string, v?: string): string {
  if (!v) return "—";
  if (clave === "qr") return "QR subido";
  if (clave === "efectivo" || clave === "deposito") return v === "si" ? "Sí" : v;
  return v;
}

/**
 * Cambios en los medios de pago de todas las canchas. Desde la 047 cada cambio queda
 * «por revisar» (sale como aviso en el inicio del admin) hasta que se marca revisado.
 */
export default function AdminCambiosPagos({ onRevisados }: { onRevisados?: () => void }) {
  const [lista, setLista] = useState<Cambio[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filtro, setFiltro] = useState<Filtro>(FILTRO_INICIAL);
  const [marcando, setMarcando] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);

  const cargar = useCallback(async () => {
    const supabase = supabaseNavegador();
    if (!supabase) return;
    const { data, error } = await supabase.rpc("admin_historial_medios_pago");
    if (error) {
      setError(/sin_permiso/.test(error.message) ? "Tu cuenta no es administradora." : "No pudimos cargar los cambios. Recarga la página.");
      return setLista([]);
    }
    const filas = (data ?? []) as Cambio[];
    setError(null);
    setLista(filas);
    return filas;
  }, []);

  useEffect(() => {
    cargar().then((filas) => {
      // Si no hay nada por revisar, se abre en «Todos»
      if (filas && !filas.some(estaPendiente)) setFiltro((f) => ({ ...f, estado: "todos" }));
    });
  }, [cargar]);

  // Sin la 047 las filas no traen «revisado_en»: se ve la lista, sin revisar ni avisos
  const conRevision = lista === null || lista.length === 0 || lista.some((c) => "revisado_en" in c);
  const visibles = useMemo(
    () => (lista ? filtrarCambios(lista, conRevision ? filtro : { ...filtro, estado: "todos" }) : []),
    [lista, filtro, conRevision]
  );
  const pendientes = lista?.filter(estaPendiente).length ?? 0;
  const pendientesVisibles = visibles.filter(estaPendiente);

  function cambiar<K extends keyof Filtro>(clave: K, v: Filtro[K]) {
    setFiltro((f) => ({ ...f, [clave]: v }));
  }

  async function marcar(ids: string[], quien: string) {
    const supabase = supabaseNavegador();
    if (!supabase || ids.length === 0) return;
    setMarcando(quien);
    setAviso(null);
    const { data, error } = await supabase.rpc("admin_revisar_cambios_pago", { p_ids: ids });
    setMarcando(null);
    if (error) return setAviso("No se pudo marcar. Inténtalo de nuevo.");
    const n = Number(data ?? 0);
    setAviso(n === 1 ? "1 cambio marcado como revisado." : `${n} cambios marcados como revisados.`);
    await cargar();
    onRevisados?.();
  }

  if (lista === null) return <div className="h-32 animate-pulse rounded-2xl bg-white" />;

  return (
    <div className="flex flex-col gap-3">
      <p className="rounded-2xl bg-white p-4 text-sm text-[#5A5A5A] shadow-sm">
        Cada vez que una cancha pone o cambia a dónde llega el dinero queda aquí, <strong>por revisar</strong>. Fíjate
        que el número, la cuenta o el QR sean del dueño, sobre todo si <strong>no lo cambió el dueño</strong>.
      </p>

      {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {!conRevision && (
        <p className="rounded-xl bg-amber-50 p-3 text-sm font-bold text-amber-900">
          Falta ejecutar la migración 047 para marcar los cambios como revisados.
        </p>
      )}

      {/* Filtros */}
      <div className="flex flex-col gap-2 rounded-2xl bg-white p-3 shadow-sm">
        <input
          type="search"
          value={filtro.texto}
          onChange={(e) => cambiar("texto", e.target.value)}
          placeholder="Buscar cancha, dueño, número o cuenta…"
          aria-label="Buscar en los cambios de pago"
          className="w-full rounded-xl border border-[#E3E3E3] px-3 py-2 text-sm outline-none focus:border-[#6D28D9]"
        />
        <div className="sin-scroll flex gap-1.5 overflow-x-auto" role="group" aria-label="Estado">
          {conRevision && (
            <Chip activo={filtro.estado === "pendientes"} onClick={() => cambiar("estado", "pendientes")}>
              Por revisar ({pendientes})
            </Chip>
          )}
          <Chip activo={filtro.estado === "todos" || !conRevision} onClick={() => cambiar("estado", "todos")}>
            Todos ({lista.length})
          </Chip>
          <span className="mx-1 w-px shrink-0 bg-[#E3E0EE]" aria-hidden="true" />
          <Chip activo={filtro.quien === "ajeno"} onClick={() => cambiar("quien", filtro.quien === "ajeno" ? "todos" : "ajeno")}>
            ⚠ No fue el dueño
          </Chip>
          <Chip activo={filtro.quien === "primera"} onClick={() => cambiar("quien", filtro.quien === "primera" ? "todos" : "primera")}>
            Primera vez
          </Chip>
        </div>
        <div className="sin-scroll flex gap-1.5 overflow-x-auto" role="group" aria-label="Medio de pago">
          <Chip activo={filtro.medio === "todos"} onClick={() => cambiar("medio", "todos")}>
            Todos los medios
          </Chip>
          {MEDIOS.map((m) => (
            <Chip key={m.clave} activo={filtro.medio === m.clave} onClick={() => cambiar("medio", m.clave)}>
              {m.texto}
            </Chip>
          ))}
        </div>
        <div className="sin-scroll flex gap-1.5 overflow-x-auto" role="group" aria-label="Cuándo">
          {(
            [
              ["todo", "Siempre"],
              ["24h", "Últimas 24 h"],
              ["7d", "7 días"],
              ["30d", "30 días"],
            ] as const
          ).map(([clave, texto]) => (
            <Chip key={clave} activo={filtro.periodo === clave} onClick={() => cambiar("periodo", clave)}>
              {texto}
            </Chip>
          ))}
        </div>
      </div>

      {aviso && (
        <p className="rounded-xl bg-[#DCF5EA] p-3 text-sm font-bold text-[#0F7A55]" role="status">
          {aviso}
        </p>
      )}

      {conRevision && pendientesVisibles.length > 1 && (
        <button
          type="button"
          onClick={() => marcar(pendientesVisibles.map((c) => c.id), "todos")}
          disabled={marcando !== null}
          className="self-start rounded-xl border-2 border-[#6D28D9] bg-white px-4 py-2 text-sm font-bold text-[#6D28D9] disabled:opacity-50"
        >
          {marcando === "todos" ? "Marcando…" : `Marcar los ${pendientesVisibles.length} mostrados como revisados`}
        </button>
      )}

      {!error && visibles.length === 0 && (
        <p className="rounded-2xl bg-white p-4 text-sm text-[#5A5A5A]">
          {lista.length === 0
            ? "Todavía no hay cambios registrados."
            : filtro.estado === "pendientes" && conRevision
              ? "No hay cambios por revisar con estos filtros."
              : "Ningún cambio coincide con estos filtros."}
        </p>
      )}

      <ul className="grid grid-cols-1 gap-2 lg:grid-cols-2">
        {visibles.map((c) => {
          const primera = esPrimera(c);
          const ajeno = esAjeno(c);
          const pendiente = conRevision && estaPendiente(c);
          const cambios = CAMPOS.filter((f) => tipoDeCambio(c, f.clave) !== null);
          return (
            <li
              key={c.id}
              className={`flex flex-col gap-2 rounded-2xl bg-white p-4 text-sm shadow-sm ${
                ajeno ? "border-2 border-amber-300" : pendiente ? "border-2 border-[#C4B5FD]" : ""
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <Link href={`/panel/c/${c.cancha_id}`} className="block truncate font-bold hover:underline">
                    {c.cancha_nombre}
                  </Link>
                  <p className="truncate text-xs text-[#5A5A5A]">
                    Dueño: {c.dueno_nombre ?? "sin nombre"} · Cambió: {c.autor_nombre ?? c.autor_correo ?? "desconocido"}
                  </p>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <span className="text-xs text-[#6B7280]">{fmtFecha(c.cuando, FECHA)}</span>
                  {ajeno ? (
                    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-900">⚠ No fue el dueño</span>
                  ) : primera ? (
                    <span className="rounded-full bg-[#F4F4F4] px-2 py-0.5 text-[11px] font-bold text-[#5A5A5A]">Primera vez</span>
                  ) : (
                    <span className="rounded-full bg-[#EDE9FE] px-2 py-0.5 text-[11px] font-bold text-[#6D28D9]">Cambio</span>
                  )}
                </div>
              </div>

              <ul className="flex flex-col gap-1 rounded-xl bg-[#F7F8F7] p-3 text-xs">
                {cambios.length === 0 && <li className="text-[#6B7280]">Sin diferencias visibles.</li>}
                {cambios.map((f) => {
                  const tipo = tipoDeCambio(c, f.clave);
                  const antes = c.antes?.[f.clave];
                  const despues = c.despues?.[f.clave];
                  return (
                    <li key={f.clave} className="flex flex-wrap items-center gap-x-2">
                      <span className="w-16 shrink-0 font-bold text-[#5A5A5A]">{f.texto}</span>
                      {tipo === "agregado" ? (
                        <>
                          <span className="rounded bg-[#DCF5EA] px-1.5 text-[10px] font-bold text-[#0F7A55]">AGREGADO</span>
                          <span className="font-bold text-[#0F7A55]">{mostrar(f.clave, despues)}</span>
                        </>
                      ) : tipo === "quitado" ? (
                        <>
                          <span className="rounded bg-red-50 px-1.5 text-[10px] font-bold text-red-700">QUITADO</span>
                          <span className="text-red-700 line-through">{mostrar(f.clave, antes)}</span>
                        </>
                      ) : (
                        <>
                          <span className="text-red-700 line-through">{mostrar(f.clave, antes)}</span>
                          <span aria-hidden="true">→</span>
                          <span className="font-bold text-[#0F7A55]">{mostrar(f.clave, despues)}</span>
                        </>
                      )}
                    </li>
                  );
                })}
              </ul>

              {conRevision &&
                (pendiente ? (
                  <button
                    type="button"
                    onClick={() => marcar([c.id], c.id)}
                    disabled={marcando !== null}
                    className="self-start rounded-xl bg-[#6D28D9] px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
                  >
                    {marcando === c.id ? "Marcando…" : "✓ Marcar revisado"}
                  </button>
                ) : (
                  <p className="text-xs text-[#0F7A55]">
                    ✓ Revisado{c.revisado_por ? ` por ${c.revisado_por}` : ""}
                    {c.revisado_en ? ` · ${fmtFecha(c.revisado_en, FECHA)}` : ""}
                  </p>
                ))}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
