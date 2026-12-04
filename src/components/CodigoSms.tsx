"use client";

import { useEffect, useRef, useState } from "react";
import { supabaseNavegador } from "@/lib/sesionNavegador";

const ESPERA = 60;

export type Canal = "sms" | "whatsapp";

export function errorCodigoCelular(msg: string, code?: string): string {
  if (/whatsapp_no_configurado|hook/i.test(msg))
    return "La verificación por WhatsApp todavía no está disponible. Inténtalo más tarde.";
  if (/provider|sms|twilio|messagebird|vonage|textlocal/i.test(msg) || code === "phone_provider_disabled")
    return "La verificación del celular todavía no está disponible. Inténtalo más tarde.";
  // Supabase ya tiene ese número en otra cuenta, o la base lo rechazó (040: celular_en_uso)
  if (/already|exists|registered|celular_en_uso|database error/i.test(msg) || code === "phone_exists")
    return "Ese número ya está verificado en otra cuenta. Si es tuyo, ingresa con esa cuenta.";
  if (/celular_invalido/i.test(msg)) return "Usa un celular de Perú: 9 dígitos que empiezan con 9.";
  if (/rate limit|too many|security purposes/i.test(msg)) return "Espera un momento antes de pedir otro código.";
  if (/expired|invalid|token/i.test(msg)) return "El código no es válido o ya expiró. Pide uno nuevo.";
  return "No pudimos completar la verificación. Inténtalo de nuevo.";
}

/**
 * Verifica un celular con un código (Supabase Auth: updateUser({ phone }) + verifyOtp "phone_change").
 * Al confirmar, la base copia el número a usuarios.celular_verificado (migración 040).
 */
export default function CodigoSms({
  celularInicial,
  canal = "sms",
  etiqueta = "Tu celular",
  onVerificado,
  onCancelar,
}: {
  celularInicial?: string | null;
  canal?: Canal;
  etiqueta?: string;
  onVerificado: (celular: string) => void;
  onCancelar?: () => void;
}) {
  const [celular, setCelular] = useState((celularInicial ?? "").replace(/\D/g, "").slice(-9));
  const [enviado, setEnviado] = useState(false);
  const [codigo, setCodigo] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [espera, setEspera] = useState(0);
  const codigoRef = useRef<HTMLInputElement>(null);
  const limpio = celular.replace(/\D/g, "");
  const valido = /^9\d{8}$/.test(limpio);
  const telefono = `+51${limpio}`;
  const porDonde = canal === "whatsapp" ? "WhatsApp" : "SMS";

  useEffect(() => {
    if (espera <= 0) return;
    const t = setTimeout(() => setEspera((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [espera]);

  async function enviar() {
    const supabase = supabaseNavegador();
    if (!supabase || !valido || ocupado) return;
    setOcupado(true);
    setError(null);
    const { error } = await supabase.auth.updateUser({ phone: telefono });
    setOcupado(false);
    if (error) return setError(errorCodigoCelular(error.message, error.code));
    setEnviado(true);
    setCodigo("");
    setEspera(ESPERA);
    setTimeout(() => codigoRef.current?.focus(), 50);
  }

  async function verificar(token: string) {
    const supabase = supabaseNavegador();
    if (!supabase || token.length < 6 || ocupado) return;
    setOcupado(true);
    setError(null);
    const { error } = await supabase.auth.verifyOtp({ phone: telefono, token, type: "phone_change" });
    setOcupado(false);
    if (error) {
      setCodigo("");
      return setError(errorCodigoCelular(error.message, error.code));
    }
    onVerificado(limpio);
  }

  // Este bloque puede estar dentro de otro formulario: Enter no debe enviarlo
  function alPresionar(e: React.KeyboardEvent<HTMLInputElement>, accion: () => void) {
    if (e.key !== "Enter") return;
    e.preventDefault();
    accion();
  }

  return (
    <div className="flex flex-col gap-3">
      {!enviado ? (
        <>
          <label className="flex flex-col gap-1.5 text-sm font-medium text-[#1B1B1B]">
            {etiqueta}
            <div className="flex items-stretch overflow-hidden rounded-xl border border-[#E3E3E3] bg-white focus-within:border-[#6D28D9]">
              <span className="flex items-center bg-[#F1EFF8] px-3 text-base font-normal text-[#5A5A5A]">+51</span>
              <input
                inputMode="numeric"
                autoComplete="tel-national"
                placeholder="987 654 321"
                maxLength={11}
                value={celular}
                onChange={(e) => setCelular(e.target.value)}
                onKeyDown={(e) => alPresionar(e, enviar)}
                className="min-w-0 flex-1 px-3 py-3 text-base font-normal outline-none"
              />
            </div>
            {celular && !valido && (
              <span className="text-xs font-normal text-red-700">Debe tener 9 dígitos y empezar con 9.</span>
            )}
          </label>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={enviar}
              disabled={!valido || ocupado}
              className={`flex-1 rounded-xl py-3 font-bold text-white disabled:opacity-50 ${
                canal === "whatsapp" ? "bg-[#25D366]" : "boton-morado"
              }`}
            >
              {ocupado ? "Enviando…" : `Enviarme un código por ${porDonde}`}
            </button>
            {onCancelar && (
              <button type="button" onClick={onCancelar} className="rounded-xl px-3 py-3 text-sm font-bold text-[#5A5A5A]">
                Cancelar
              </button>
            )}
          </div>
        </>
      ) : (
        <>
          <p className="text-sm text-[#5A5A5A]">
            Te enviamos un código por {porDonde} al <strong className="text-[#1B1B1B]">+51 {limpio}</strong>. Escríbelo
            aquí:
          </p>
          <input
            ref={codigoRef}
            inputMode="numeric"
            autoComplete="one-time-code"
            placeholder="••••••"
            maxLength={6}
            value={codigo}
            disabled={ocupado}
            onChange={(e) => {
              const v = e.target.value.replace(/\D/g, "").slice(0, 6);
              setCodigo(v);
              if (v.length === 6) verificar(v);
            }}
            onKeyDown={(e) => alPresionar(e, () => verificar(codigo))}
            aria-label={`Código de ${porDonde}`}
            className="w-full rounded-2xl border-2 border-[#E3E3E3] bg-white py-4 text-center font-mono text-3xl tracking-[0.5em] outline-none focus:border-[#6D28D9] disabled:opacity-60"
          />
          <button
            type="button"
            onClick={() => verificar(codigo)}
            disabled={codigo.length < 6 || ocupado}
            className="boton-morado rounded-xl py-3 font-bold text-white disabled:opacity-50"
          >
            {ocupado ? "Verificando…" : "Verificar"}
          </button>
          <div className="flex justify-between text-sm">
            <button
              type="button"
              onClick={() => {
                setEnviado(false);
                setError(null);
              }}
              className="text-[#5A5A5A]"
            >
              Cambiar número
            </button>
            <button
              type="button"
              onClick={enviar}
              disabled={espera > 0 || ocupado}
              className="font-bold text-[#6D28D9] disabled:font-normal disabled:text-[#6B7280]"
            >
              {espera > 0 ? `Reenviar en ${espera} s` : "Reenviar código"}
            </button>
          </div>
        </>
      )}

      {error && (
        <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
