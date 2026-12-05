"use client";

import { useEffect, useRef, useState } from "react";
import { supabaseNavegador } from "@/lib/sesionNavegador";
import { errorQr } from "@/lib/qrPago";
import { revisarQr } from "@/lib/leerQr";
import { mmss } from "@/lib/estadoPago";

type Visible = { url: string; vence: number };

/**
 * El QR del dueño para pagar una reserva (migración 045). No hay ningún enlace: la base
 * decide si este jugador lo puede ver ahora (su reserva, mientras la tiene que pagar),
 * entrega la imagen con su hora de vencimiento y anota cada vez que se muestra. Antes de
 * mostrarla, el navegador revisa que diga lo mismo que EasyFut aprobó. Se oculta sola.
 */
export default function QrParaPagar({ codigo }: { codigo: string }) {
  const [visible, setVisible] = useState<Visible | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ahora, setAhora] = useState(() => Date.now());
  const actual = useRef<string | null>(null);

  // Se oculta al vencer y la imagen se borra de la memoria del navegador
  useEffect(() => {
    if (!visible) return;
    const reloj = setInterval(() => {
      const t = Date.now();
      setAhora(t);
      if (t >= visible.vence) ocultar();
    }, 1000);
    return () => clearInterval(reloj);
  }, [visible]);

  useEffect(() => () => liberar(), []);

  function liberar() {
    if (actual.current) URL.revokeObjectURL(actual.current);
    actual.current = null;
  }

  function ocultar() {
    liberar();
    setVisible(null);
  }

  async function ver() {
    const supabase = supabaseNavegador();
    if (!supabase) return;
    setOcupado(true);
    setError(null);
    const { data, error } = await supabase.rpc("ver_qr_pago", { p_codigo: codigo });
    const fila = Array.isArray(data) ? (data[0] as { imagen: string; contenido: string; vence_en: string } | undefined) : undefined;
    if (error || !fila) {
      setOcupado(false);
      return setError(errorQr(error?.message ?? "qr_no_disponible"));
    }
    const blob = await revisarQr(fila.imagen, fila.contenido);
    setOcupado(false);
    if (!blob) return setError(errorQr("qr_no_coincide"));
    liberar();
    const url = URL.createObjectURL(blob);
    actual.current = url;
    setAhora(Date.now());
    setVisible({ url, vence: new Date(fila.vence_en).getTime() });
  }

  if (!visible) {
    return (
      <div className="flex flex-col items-center gap-1.5">
        <button
          type="button"
          onClick={ver}
          disabled={ocupado}
          className="rounded-xl border-2 border-[#6D28D9] px-4 py-2 text-sm font-bold text-[#6D28D9] disabled:opacity-50"
        >
          {ocupado ? "Revisando el QR…" : "Ver QR para pagar"}
        </button>
        {error && (
          <p className="text-center text-xs text-red-700" role="alert">
            {error}
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center gap-2">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={visible.url}
        alt="QR para pagar"
        className="h-56 w-56 rounded-xl border border-[#E3E3E3] bg-white object-contain"
        draggable={false}
      />
      <p className="text-center text-xs text-[#5A5A5A]">
        Revisado por EasyFut · se oculta en <strong>{mmss(visible.vence - ahora)}</strong>
      </p>
      <div className="flex gap-3 text-xs font-bold">
        <a href={visible.url} download={`qr-pago-${codigo}.png`} className="text-[#6D28D9] underline-offset-2 hover:underline">
          Guardar imagen
        </a>
        <button type="button" onClick={ocultar} className="text-[#5A5A5A] underline-offset-2 hover:underline">
          Ocultar
        </button>
      </div>
      <p className="text-center text-[11px] text-[#6B7280]">
        Si pagas desde este mismo celular, guarda la imagen y elige «subir QR» o «desde galería» en tu app de pago, si
        la tiene.
      </p>
    </div>
  );
}
