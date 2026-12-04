"use client";

import { useEffect, useState } from "react";
import { supabaseNavegador } from "@/lib/sesionNavegador";
import { leerSmsActivo } from "@/lib/sms";
import ComprobarWhatsapp from "@/components/ComprobarWhatsapp";
import CodigoSms from "@/components/CodigoSms";

// Tres formas de confirmar el celular del rentador:
//  · Con la verificación por SMS encendida en /admin (migración 040): código por SMS y listo.
//  · Con Meta configurado (migración 007), NEXT_PUBLIC_VERIFICACION_AUTOMATICA=1: código por WhatsApp.
//  · Si no: el rentador comprueba que su número tiene WhatsApp y EasyFut lo aprueba en /admin.
const AUTOMATICO = process.env.NEXT_PUBLIC_VERIFICACION_AUTOMATICA === "1";
const COMPROBADO = "easyfut:whatsapp-comprobado";

export default function VerificarCelular({ celularInicial }: { celularInicial?: string | null }) {
  const [celular, setCelular] = useState((celularInicial ?? "").replace(/\D/g, "").slice(-9));
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sms, setSms] = useState<boolean | null>(AUTOMATICO ? false : null);
  const limpio = celular.replace(/\D/g, "");
  const valido = /^9\d{8}$/.test(limpio);

  useEffect(() => {
    if (AUTOMATICO) return;
    const supabase = supabaseNavegador();
    if (!supabase) return setSms(false);
    leerSmsActivo(supabase).then(setSms);
  }, []);

  // Número que el rentador ya comprobó; queda esperando la aprobación de EasyFut en /admin
  const [comprobado, setComprobado] = useState<string | null>(null);
  useEffect(() => {
    try {
      setComprobado(localStorage.getItem(COMPROBADO));
    } catch {}
  }, []);

  async function confirmarPropio() {
    const supabase = supabaseNavegador();
    if (!supabase || !valido) return;
    setOcupado(true);
    setError(null);
    const {
      data: { user },
    } = await supabase.auth.getUser();
    // Se guarda como celular de contacto; el administrador lo aprueba en /admin
    const { error } = user
      ? await supabase.from("usuarios").update({ celular: limpio }).eq("id", user.id)
      : { error: new Error("sin_sesion") };
    setOcupado(false);
    if (error) return setError("No pudimos guardar tu número. Inténtalo de nuevo.");
    try {
      localStorage.setItem(COMPROBADO, limpio);
    } catch {}
    setComprobado(limpio);
  }

  const conCodigo = AUTOMATICO || sms === true;

  return (
    <section className="flex flex-col gap-4 rounded-2xl bg-white p-5 shadow-sm">
      <div className="flex items-start gap-3">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#EDE9FE] text-[#6D28D9]">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <rect x="6" y="2" width="12" height="20" rx="2" />
            <path d="M11 18h2" />
          </svg>
        </span>
        <div>
          <h2 className="font-bold">{sms ? "Confirma tu celular" : "Confirma tu WhatsApp"}</h2>
          <p className="text-sm text-[#5A5A5A]">
            {sms
              ? "Para publicar canchas confirma tu número con un código por SMS. Usa el número donde tienes WhatsApp: ahí te escribirán los clientes y se mostrará en la página de tu cancha."
              : "Para publicar canchas necesitas un número con WhatsApp: ahí te avisarán los clientes cuando paguen, y se mostrará en la página de tu cancha."}
          </p>
        </div>
      </div>

      {sms === null ? (
        <div className="h-24 animate-pulse rounded-xl bg-[#F4F4F4]" aria-label="Cargando" />
      ) : conCodigo ? (
        // El servidor vuelve a leer el perfil con el número ya verificado
        <CodigoSms
          celularInicial={celularInicial}
          canal={AUTOMATICO ? "whatsapp" : "sms"}
          etiqueta={AUTOMATICO ? "Número de WhatsApp" : "Tu celular (con WhatsApp)"}
          onVerificado={() => window.location.reload()}
        />
      ) : comprobado ? (
        <div className="flex flex-col gap-2 rounded-xl bg-[#EDE9FE] p-4 text-sm text-[#6D28D9]">
          <p className="font-bold">✓ +51 {comprobado} tiene WhatsApp. Falta la aprobación de EasyFut.</p>
          <p className="text-[#4C1D95]">Te avisaremos por WhatsApp cuando esté aprobado; después ya podrás publicar tu cancha.</p>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            <button type="button" onClick={() => window.location.reload()} className="font-bold underline-offset-2 hover:underline">
              Ya me aprobaron · Actualizar
            </button>
            <button
              type="button"
              onClick={() => {
                try {
                  localStorage.removeItem(COMPROBADO);
                } catch {}
                setComprobado(null);
              }}
              className="text-[#5A5A5A]"
            >
              Cambiar número
            </button>
          </div>
        </div>
      ) : (
        <>
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            Tu número de WhatsApp
            <div className="flex items-stretch overflow-hidden rounded-xl border border-[#E3E3E3] focus-within:border-[#6D28D9]">
              <span className="flex items-center bg-[#F1EFF8] px-3 text-base font-normal text-[#5A5A5A]">+51</span>
              <input
                inputMode="numeric"
                autoComplete="tel-national"
                placeholder="987 654 321"
                maxLength={11}
                value={celular}
                onChange={(e) => setCelular(e.target.value)}
                className="min-w-0 flex-1 px-3 py-3 text-base font-normal outline-none"
              />
            </div>
            {celular && !valido && <span className="text-xs font-normal text-red-700">Debe tener 9 dígitos y empezar con 9.</span>}
          </label>
          <ComprobarWhatsapp numero={limpio} confirmado={false} ocupado={ocupado} onCambio={(si) => si && confirmarPropio()} />
        </>
      )}

      {error && (
        <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
