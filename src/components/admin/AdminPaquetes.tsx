"use client";

import { useCallback, useEffect, useState } from "react";
import { supabaseNavegador } from "@/lib/sesionNavegador";
import { soles } from "@/lib/horario";
import { PRECIO_MINIMO_CREDITO, precioPorCredito } from "@/lib/creditos";

type Paquete = { id: string; creditos: number; precio: number; activo: boolean };

function traducir(msg: string) {
  if (/precio_bajo_minimo|paquete_precio_valido/.test(msg)) return "Muy barato: el mínimo es S/ 0.80 por crédito.";
  if (/precio_mayor_al_valor/.test(msg)) return "No puede costar más que S/ 1 por crédito.";
  if (/paquete_repetido/.test(msg)) return "Ya hay un paquete activo con esa cantidad de créditos.";
  if (/creditos_invalidos/.test(msg)) return "Los créditos van de 1 a 500.";
  if (/sin_permiso/.test(msg)) return "Tu cuenta no es administradora (o falta verificar este dispositivo).";
  if (/admin_guardar_paquete|paquetes_creditos|does not exist|schema cache/i.test(msg))
    return "Falta ejecutar la migración 032 en Supabase.";
  return "No se pudo guardar. Inténtalo de nuevo.";
}

/**
 * Paquetes de créditos (migración 032): 1 crédito = S/ 1. El admin pone el precio de cada
 * paquete; nunca menos de S/ 0.80 por crédito (100 créditos por S/ 80 es lo más barato).
 */
export default function AdminPaquetes() {
  const [lista, setLista] = useState<Paquete[] | null>(null);
  const [creditos, setCreditos] = useState("");
  const [precio, setPrecio] = useState("");
  const [editando, setEditando] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const cargar = useCallback(async () => {
    const supabase = supabaseNavegador();
    if (!supabase) return;
    const { data, error } = await supabase.from("paquetes_creditos").select("id, creditos, precio, activo").order("creditos");
    if (error) {
      setError(traducir(error.message));
      return setLista([]);
    }
    setLista(((data ?? []) as Paquete[]).map((p) => ({ ...p, creditos: Number(p.creditos), precio: Number(p.precio) })));
  }, []);

  useEffect(() => {
    cargar();
  }, [cargar]);

  const nCreditos = Number(creditos);
  const nPrecio = Number(precio.replace(",", "."));
  const minimo = Math.round(nCreditos * PRECIO_MINIMO_CREDITO * 100) / 100;
  const valido = nCreditos >= 1 && nCreditos <= 500 && nPrecio >= minimo && nPrecio <= nCreditos;

  async function guardar(id: string | null, c: number, p: number, activo: boolean) {
    const supabase = supabaseNavegador();
    if (!supabase) return;
    setOcupado(true);
    setError(null);
    const { error } = await supabase.rpc("admin_guardar_paquete", { p_id: id, p_creditos: c, p_precio: p, p_activo: activo });
    setOcupado(false);
    if (error) return setError(traducir(error.message));
    setCreditos("");
    setPrecio("");
    setEditando(null);
    cargar();
  }

  return (
    <section className="flex flex-col gap-3 rounded-2xl bg-white p-4 shadow-sm">
      <div>
        <h2 className="font-bold">Paquetes de créditos</h2>
        <p className="text-xs text-[#5A5A5A]">
          1 crédito = S/ 1 = 1 reserva confirmada. Puedes dar descuento por volumen, pero nunca menos de{" "}
          <strong>S/ 0.80 por crédito</strong> (ni sumando la promoción).
        </p>
      </div>

      {lista && lista.length > 0 && (
        <ul className="divide-y divide-[#E3E3E3] rounded-xl border border-[#E3E3E3] text-sm">
          {lista.map((p) => (
            <li key={p.id} className={`flex items-center justify-between gap-3 p-3 ${p.activo ? "" : "opacity-50"}`}>
              <span>
                <strong>{p.creditos} créditos</strong> · {soles(p.precio)}
                <span className="block text-xs text-[#5A5A5A]">
                  {precioPorCredito(p.precio, p.creditos)} c/u
                  {p.creditos > p.precio ? ` · ahorra ${soles(p.creditos - p.precio)}` : " · sin descuento"}
                  {!p.activo && " · oculto"}
                </span>
              </span>
              <span className="flex gap-3 text-xs font-bold">
                <button
                  type="button"
                  onClick={() => {
                    setEditando(p.id);
                    setCreditos(String(p.creditos));
                    setPrecio(String(p.precio));
                  }}
                  className="text-[#6D28D9]"
                >
                  Editar
                </button>
                <button type="button" disabled={ocupado} onClick={() => guardar(p.id, p.creditos, p.precio, !p.activo)} className="text-[#5A5A5A]">
                  {p.activo ? "Ocultar" : "Mostrar"}
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (valido) guardar(editando, nCreditos, nPrecio, true);
        }}
        className="flex flex-wrap items-end gap-2 text-sm"
      >
        <label className="flex flex-col gap-1">
          <span className="text-xs text-[#5A5A5A]">Créditos</span>
          <input
            value={creditos}
            onChange={(e) => setCreditos(e.target.value.replace(/\D/g, "").slice(0, 3))}
            inputMode="numeric"
            placeholder="100"
            className="w-24 rounded-xl border border-[#E3E3E3] px-3 py-2 outline-none focus:border-[#6D28D9]"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs text-[#5A5A5A]">Precio (S/)</span>
          <input
            value={precio}
            onChange={(e) => setPrecio(e.target.value.replace(/[^\d.,]/g, ""))}
            inputMode="decimal"
            placeholder="80"
            className="w-24 rounded-xl border border-[#E3E3E3] px-3 py-2 outline-none focus:border-[#6D28D9]"
          />
        </label>
        <button
          type="submit"
          disabled={!valido || ocupado}
          className="boton-morado rounded-xl px-4 py-2 font-bold text-white disabled:opacity-50"
        >
          {editando ? "Guardar cambios" : "Agregar paquete"}
        </button>
        {editando && (
          <button
            type="button"
            onClick={() => {
              setEditando(null);
              setCreditos("");
              setPrecio("");
            }}
            className="px-2 py-2 text-xs font-bold text-[#5A5A5A]"
          >
            Cancelar
          </button>
        )}
      </form>
      {nCreditos > 0 && precio && !valido && (
        <p className="text-xs text-red-700">
          Para {nCreditos} créditos el precio va de {soles(minimo)} a {soles(Math.min(nCreditos, 500))}.
        </p>
      )}
      {error && <p className="text-xs text-red-700">{error}</p>}
    </section>
  );
}
