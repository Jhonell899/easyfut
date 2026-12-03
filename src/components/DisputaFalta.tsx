"use client";

import { useState } from "react";
import { supabaseNavegador } from "@/lib/sesionNavegador";
import { EVENTO_CASO } from "@/components/CasoReporte";

type EstadoFalta = "vigente" | "en_disputa" | "resuelta" | "anulada";

/**
 * El dueño marcó "no se presentó" en una reserva en efectivo (migraciones 035 y 036).
 * Si el jugador sí fue, lo dice aquí UNA vez: la falta queda en disputa (no cuenta para
 * suspender) y EasyFut lo revisa. Después de la revisión ya no se puede reabrir.
 */
export default function DisputaFalta({ codigo, estado }: { codigo: string; estado: EstadoFalta }) {
  const [actual, setActual] = useState<EstadoFalta>(estado);
  const [abierto, setAbierto] = useState(false);
  const [texto, setTexto] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function disputar() {
    const supabase = supabaseNavegador();
    if (!supabase) return setError("No pudimos conectarnos. Recarga la página.");
    setOcupado(true);
    setError(null);
    const { data, error } = await supabase.rpc("disputar_falta", { p_codigo: codigo, p_texto: texto });
    setOcupado(false);
    if (error) {
      return setError(
        /sin_permiso|sin_sesion|JWT/i.test(error.message)
          ? "Ingresa con la cuenta de esta reserva para avisar."
          : /no_aplica/.test(error.message)
            ? "Esta falta ya fue revisada por EasyFut o ya la disputaste."
            : /disputar_falta|does not exist|schema cache/i.test(error.message)
              ? "Esta opción todavía no está disponible. Inténtalo más tarde."
              : "No pudimos enviar tu aviso. Inténtalo de nuevo."
      );
    }
    if (data !== true) return setError("No pudimos enviar tu aviso. Recarga la página e inténtalo de nuevo.");
    setActual("en_disputa");
    // Se abrió tu caso con EasyFut: la sección de reporte lo muestra para seguir conversando
    window.dispatchEvent(new Event(EVENTO_CASO));
  }

  if (actual === "anulada") {
    return (
      <section className="rounded-2xl bg-[#DCF5EA] p-4 text-sm text-[#0F7A55]">
        <p className="font-bold">EasyFut confirmó que sí fuiste.</p>
        <p>Esta falta se anuló y no cuenta en tu cuenta.</p>
      </section>
    );
  }

  if (actual === "resuelta") {
    return (
      <section className="rounded-2xl bg-[#F4F4F4] p-4 text-sm text-[#4A4A4A]">
        <p className="font-bold">EasyFut revisó tu caso y la falta se mantiene.</p>
        <p>
          Si tienes más pruebas, escríbenos en <a href="#reporte" className="font-bold underline">tu reporte</a>.
        </p>
      </section>
    );
  }

  if (actual === "en_disputa") {
    return (
      <section className="rounded-2xl bg-[#F5F3FF] p-4 text-sm text-[#4C1D95]">
        <p className="font-bold">Avisaste que sí fuiste.</p>
        <p>
          EasyFut lo está revisando con el dueño. Mientras tanto esta falta <strong>no cuenta</strong> en tu cuenta. Puedes
          contarnos más en <a href="#reporte" className="font-bold underline">tu reporte</a>.
        </p>
      </section>
    );
  }

  return (
    <section className="flex flex-col gap-2 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
      <p className="font-bold">El dueño marcó que no te presentaste.</p>
      <p>Eso suma una falta en tu cuenta. Si sí fuiste a jugar, avísanos y lo revisamos con el dueño.</p>
      {abierto ? (
        <>
          <textarea
            value={texto}
            onChange={(e) => setTexto(e.target.value.slice(0, 900))}
            rows={3}
            placeholder="Opcional: a qué hora llegaste, con quién jugaste, si pagaste…"
            aria-label="Cuéntanos qué pasó (opcional)"
            className="rounded-lg border border-amber-300 bg-white px-2 py-2"
          />
          <button
            type="button"
            onClick={disputar}
            disabled={ocupado}
            className="min-h-[40px] self-start rounded-lg bg-[#6D28D9] px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
          >
            {ocupado ? "Enviando…" : "Sí fui · Avisar a EasyFut"}
          </button>
        </>
      ) : (
        <button
          type="button"
          onClick={() => setAbierto(true)}
          className="min-h-[40px] self-start rounded-lg border border-[#6D28D9] bg-white px-4 py-2 text-xs font-bold text-[#6D28D9]"
        >
          Sí fui a jugar
        </button>
      )}
      {error && (
        <p className="text-xs text-red-700" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
