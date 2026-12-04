"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { supabaseNavegador } from "@/lib/sesionNavegador";
import { creditos } from "@/lib/creditos";

type SaldoCorto = { saldo: number; reservas: number };

/**
 * Créditos del dueño, siempre a la vista en la cabecera (junto al menú de la cuenta).
 * Se actualiza al volver a la pestaña y cada minuto. Toca para ir a Créditos y recargas.
 */
export default function SaldoArriba({ claro = false }: { claro?: boolean }) {
  const [s, setS] = useState<SaldoCorto | null>(null);

  useEffect(() => {
    const supabase = supabaseNavegador();
    if (!supabase) return;
    let vivo = true;

    async function cargar() {
      const { data, error } = await supabase!.rpc("mi_saldo");
      const fila = (data as { saldo: number; reservas_disponibles: number }[] | null)?.[0];
      if (!vivo || error || !fila) return;
      setS({ saldo: Number(fila.saldo), reservas: Number(fila.reservas_disponibles) });
    }

    cargar();
    const alVolver = () => document.visibilityState === "visible" && cargar();
    document.addEventListener("visibilitychange", alVolver);
    const t = setInterval(cargar, 60_000);
    return () => {
      vivo = false;
      document.removeEventListener("visibilitychange", alVolver);
      clearInterval(t);
    };
  }, []);

  if (!s) return <span className={`h-8 w-20 animate-pulse rounded-full ${claro ? "bg-white/15" : "bg-[#E3E3E3]"}`} />;
  return <PastillaSaldo saldo={s.saldo} reservas={s.reservas} claro={claro} />;
}

/** La pastilla en sí: roja sin créditos, ámbar con 3 reservas o menos. */
export function PastillaSaldo({ saldo, reservas, claro = false }: SaldoCorto & { claro?: boolean }) {
  const sinCreditos = reservas <= 0;
  const pocos = !sinCreditos && reservas <= 3;
  const numero = Math.round(saldo * 100) / 100;
  const tono = sinCreditos
    ? "bg-red-600 text-white ring-2 ring-red-300"
    : pocos
      ? "bg-amber-400 text-amber-950"
      : claro
        ? "bg-white text-[#0A3D2E]"
        : "bg-[#0A3D2E] text-white";

  return (
    <Link
      href="/panel/saldo"
      aria-label={`${creditos(saldo)}: ${
        sinCreditos ? "tus canchas no reciben reservas, recarga" : `alcanza para ${reservas} reserva${reservas === 1 ? "" : "s"}`
      }`}
      title={sinCreditos ? "Sin créditos: tus canchas no reciben reservas" : "Créditos para reservas"}
      className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-extrabold shadow-sm transition hover:-translate-y-0.5 ${tono}`}
    >
      <span aria-hidden="true">🪙</span>
      <span>{numero}</span>
      <span className="hidden text-xs font-bold sm:inline">{sinCreditos ? "· Recargar" : `crédito${numero === 1 ? "" : "s"}`}</span>
      {sinCreditos && <span className="text-xs font-bold sm:hidden">Recargar</span>}
    </Link>
  );
}
