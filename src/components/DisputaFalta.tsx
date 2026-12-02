"use client";

import { useState } from "react";
import { supabaseNavegador } from "@/lib/sesionNavegador";
import { EVENTO_CASO } from "@/components/CasoReporte";

/**
 * El dueño marcó "no se presentó" en una reserva en efectivo (migración 035). Si el
 * jugador sí fue, lo dice aquí: la falta queda en disputa (no cuenta para suspender)
 * y EasyFut lo revisa con las dos partes.
 */
export default function DisputaFalta({ codigo, estado }: { codigo: string; estado: "vigente" | "en_disputa" }) {
  const [enDisputa, setEnDisputa] = useState(estado === "en_disputa");
  const [abierto, setAbierto] = useState(false);
  const [texto, setTexto] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function disputar() {
    const supabase = supabaseNavegador();
    if (!supabase) return;
    setOcupado(true);
    setError(null);
    const { error } = await supabase.rpc("disputar_falta", { p_codigo: codigo, p_texto: texto });
    setOcupado(false);
    if (error) {
      return setError(
        /sin_permiso|sin_sesion|JWT/i.test(error.message)
          ? "Ingresa con la cuenta de esta reserva para avisar."
          : /disputar_falta|does not exist|schema cache/i.test(error.message)
            ? "Falta ejecutar la migración 035 en Supabase."
            : "No pudimos enviar tu aviso. Inténtalo de nuevo."
      );
    }
    setEnDisputa(true);
    // Se abrió tu caso con EasyFut: la sección de reporte lo muestra para seguir conversando
    window.dispatchEvent(new Event(EVENTO_CASO));
  }

  if (enDisputa) {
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
            className="rounded-lg border border-amber-300 bg-white px-2 py-2"
          />
          <button
            type="button"
            onClick={disputar}
            disabled={ocupado}
            className="self-start rounded-lg bg-[#6D28D9] px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
          >
            {ocupado ? "Enviando…" : "Sí fui · Avisar a EasyFut"}
          </button>
        </>
      ) : (
        <button
          type="button"
          onClick={() => setAbierto(true)}
          className="self-start rounded-lg border border-[#6D28D9] bg-white px-4 py-2 text-xs font-bold text-[#6D28D9]"
        >
          Sí fui a jugar
        </button>
      )}
      {error && <p className="text-xs text-red-700">{error}</p>}
    </section>
  );
}
