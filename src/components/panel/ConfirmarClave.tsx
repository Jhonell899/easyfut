"use client";

import { useEffect, useRef, useState } from "react";
import { supabaseNavegador } from "@/lib/sesionNavegador";
import { BotonVerClave, useVerClave } from "@/components/ui/VerClave";

// Lo que responde confirmar_clave cuando no puede comprobarla
const ERRORES: Record<string, string> = {
  sin_sesion: "Tu sesión expiró. Vuelve a ingresar.",
  sin_permiso: "Por seguridad, vuelve a ingresar a tu cuenta con el código de tu correo.",
  demasiados_intentos: "Demasiados intentos. Espera 15 minutos y vuelve a intentarlo.",
};

/**
 * Pide la contraseña de la cuenta antes de una acción delicada (cambiar a dónde
 * llega el dinero, subir el QR de pago). La base de datos la comprueba dentro de
 * la sesión actual (confirmar_clave, migración 046): no abre otra sesión. Al
 * acertar, esta sesión queda con "contraseña reciente" durante 10 minutos.
 */
export default function ConfirmarClave({
  motivo,
  onListo,
  onCancelar,
}: {
  motivo: string;
  onListo: () => void;
  onCancelar: () => void;
}) {
  const [clave, setClave] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const ver = useVerClave();

  useEffect(() => input.current?.focus(), []);

  async function confirmar(e: React.FormEvent) {
    e.preventDefault();
    const supabase = supabaseNavegador();
    if (!supabase || !clave) return;
    setOcupado(true);
    setError(null);
    const { data, error } = await supabase.rpc("confirmar_clave", { p_clave: clave });
    setOcupado(false);
    if (error || data !== true) {
      setClave("");
      if (!error) return setError("Contraseña incorrecta.");
      const codigo = Object.keys(ERRORES).find((c) => error.message.includes(c));
      return setError(
        codigo
          ? ERRORES[codigo]
          : /jwt expired/i.test(error.message)
            ? ERRORES.sin_sesion
            : "No pudimos comprobar tu contraseña. Inténtalo de nuevo."
      );
    }
    onListo();
  }

  return (
    <div className="fixed inset-0 z-30 flex items-end justify-center bg-black/50 sm:items-center" onClick={onCancelar}>
      <form
        onSubmit={confirmar}
        onClick={(e) => e.stopPropagation()}
        className="flex w-full max-w-md flex-col gap-4 rounded-t-3xl bg-white p-5 sm:rounded-3xl"
      >
        <div className="flex items-start gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#EDE9FE] text-[#6D28D9]">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <rect x="4" y="10" width="16" height="11" rx="2" />
              <path d="M8 10V7a4 4 0 0 1 8 0v3" />
            </svg>
          </span>
          <div>
            <h3 className="text-lg font-bold">Confirma con tu contraseña</h3>
            <p className="text-sm text-[#5A5A5A]">{motivo}</p>
          </div>
        </div>

        <label className="flex flex-col gap-1.5 text-sm font-medium">
          Contraseña de tu cuenta
          <div className="relative">
            <input
              ref={input}
              type={ver.tipo}
              autoComplete="current-password"
              value={clave}
              onChange={(e) => setClave(e.target.value)}
              className="w-full rounded-xl border border-[#E3E3E3] px-3 py-3 pr-12 text-base font-normal outline-none focus:border-[#6D28D9]"
            />
            <BotonVerClave {...ver} />
          </div>
        </label>

        {error && (
          <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700" role="alert">
            {error}
          </p>
        )}

        <div className="flex gap-2">
          <button type="button" onClick={onCancelar} className="flex-1 rounded-xl border border-[#E3E3E3] py-3 font-bold">
            Cancelar
          </button>
          <button
            type="submit"
            disabled={!clave || ocupado}
            className="boton-morado flex-[2] rounded-xl py-3 font-bold text-white disabled:opacity-50"
          >
            {ocupado ? "Comprobando…" : "Confirmar y guardar"}
          </button>
        </div>
      </form>
    </div>
  );
}
