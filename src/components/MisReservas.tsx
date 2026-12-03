"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { leerCodigos } from "@/lib/misReservas";
import { supabaseNavegador } from "@/lib/sesionNavegador";
import { fmtFecha, soles } from "@/lib/horario";
import { COLUMNAS_RESERVA } from "@/lib/columnasReserva";
import { CLASE_TONO, esperaAlJugador, etiquetaFase, fasePago, type ReservaPago } from "@/lib/estadoPago";

type ReservaCuenta = ReservaPago & {
  codigo: string;
  fin: string;
  canchas: { nombre: string } | null;
};

const hora = (iso: string) => fmtFecha(iso, { hour: "2-digit", minute: "2-digit", hour12: false });

export default function MisReservas() {
  const router = useRouter();
  const [codigos, setCodigos] = useState<string[]>([]);
  const [codigo, setCodigo] = useState("");
  const [cuenta, setCuenta] = useState<"cargando" | "sin-sesion" | "error" | ReservaCuenta[]>("cargando");
  const [intento, setIntento] = useState(0);

  useEffect(() => {
    setCodigos(leerCodigos());
    const supabase = supabaseNavegador();
    if (!supabase) return setCuenta("sin-sesion");
    (async () => {
      const { data: u } = await supabase.auth.getUser();
      if (!u.user) return setCuenta("sin-sesion");
      // Lo que ya venció se cierra con su resultado antes de mostrarlo (migración 038)
      const { error: errorCierre } = await supabase.rpc("cerrar_vencidas");
      if (errorCierre) console.warn("No se pudieron cerrar las reservas vencidas:", errorCierre.message);
      const { data, error } = await supabase
        .from("reservas")
        .select(`${COLUMNAS_RESERVA}, canchas(nombre)`)
        .eq("cliente_id", u.user.id)
        .order("inicio", { ascending: false })
        .limit(50);
      if (error) return setCuenta("error");
      setCuenta((data ?? []) as unknown as ReservaCuenta[]);
    })();
  }, [intento]);

  function buscar(e: React.FormEvent) {
    e.preventDefault();
    const c = codigo.trim().toUpperCase();
    if (c) router.push(`/r/${encodeURIComponent(c)}`);
  }

  const enCuenta = Array.isArray(cuenta) ? cuenta : [];
  const soloLocales = codigos.filter((c) => !enCuenta.some((r) => r.codigo === c));

  return (
    <>
      {/* Reservas de la cuenta */}
      {cuenta === "cargando" ? (
        <div className="h-20 animate-pulse rounded-2xl bg-white" />
      ) : cuenta === "sin-sesion" ? (
        <div className="flex items-center justify-between gap-3 rounded-2xl bg-white p-4 text-sm">
          <p className="text-[#4A4A4A]">Ingresa para ver tus reservas en cualquier dispositivo.</p>
          <Link
            href="/ingresar?next=/reservas"
            className="shrink-0 rounded-xl bg-[#6D28D9] px-4 py-2 font-bold text-white"
          >
            Ingresar
          </Link>
        </div>
      ) : cuenta === "error" ? (
        <div className="flex items-center justify-between gap-3 rounded-2xl bg-amber-50 p-4 text-sm text-amber-900" role="alert">
          <p>No pudimos cargar tus reservas. Revisa tu conexión.</p>
          <button
            type="button"
            onClick={() => {
              setCuenta("cargando");
              setIntento((n) => n + 1);
            }}
            className="shrink-0 rounded-xl border border-amber-300 bg-white px-4 py-2 font-bold"
          >
            Reintentar
          </button>
        </div>
      ) : (
        <section className="flex flex-col gap-2">
          <h2 className="text-lg font-bold text-[#1B1B1B]">En tu cuenta</h2>
          {enCuenta.length === 0 ? (
            <p className="rounded-2xl bg-white p-4 text-sm text-[#5A5A5A]">
              Aún no tienes reservas.{" "}
              <Link href="/" className="font-bold text-[#6D28D9]">
                Buscar canchas
              </Link>
            </p>
          ) : (
            <ul className="divide-y divide-[#E3E3E3] overflow-hidden rounded-2xl bg-white">
              {enCuenta.map((r) => {
                // En qué punto del pago está (038); lo que necesita su respuesta se resalta
                const fase = fasePago(r, Date.now());
                const e = etiquetaFase(fase, "jugador");
                const urgente = esperaAlJugador(fase) && fase.fase !== "por_pagar";
                return (
                  <li key={r.codigo}>
                    <Link
                      href={`/r/${r.codigo}`}
                      className={`flex items-center justify-between gap-3 p-4 text-sm ${urgente ? "bg-red-50/60" : ""}`}
                    >
                      <span className="min-w-0">
                        <span className="block truncate font-bold">{r.canchas?.nombre}</span>
                        <span className="block text-[#5A5A5A] first-letter:uppercase">
                          {fmtFecha(r.inicio, { weekday: "short", day: "numeric", month: "short" })} ·{" "}
                          {hora(r.inicio)}–{hora(r.fin)}
                        </span>
                      </span>
                      <span className="flex shrink-0 flex-col items-end gap-1">
                        <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${CLASE_TONO[e.tono]}`}>
                          {e.texto}
                        </span>
                        <span className="font-bold">{soles(Number(r.monto))}</span>
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {/* Buscar por código */}
      <form onSubmit={buscar} className="flex flex-col gap-2">
        <label htmlFor="codigo" className="text-sm text-[#1B1B1B]">
          Consulta una reserva con su código
        </label>
        <div className="flex gap-2">
          <input
            id="codigo"
            value={codigo}
            onChange={(e) => setCodigo(e.target.value)}
            placeholder="Ej. 3F9A1C0B"
            maxLength={10}
            className="min-w-0 flex-1 rounded-xl border border-[#E3E3E3] bg-white px-3 py-2 text-base uppercase"
          />
          <button type="submit" className="rounded-xl bg-[#6D28D9] px-4 py-2 font-bold text-white">
            Buscar
          </button>
        </div>
      </form>

      {/* Hechas sin cuenta en este dispositivo */}
      {soloLocales.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-lg font-bold text-[#1B1B1B]">Hechas en este dispositivo</h2>
          <ul className="divide-y divide-[#E3E3E3] rounded-2xl border border-[#E3E3E3] bg-white">
            {soloLocales.map((c) => (
              <li key={c}>
                <Link href={`/r/${c}`} className="flex justify-between p-4 text-sm text-[#1B1B1B]">
                  <span className="font-mono font-bold">{c}</span>
                  <span className="text-[#6D28D9]">Ver →</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
