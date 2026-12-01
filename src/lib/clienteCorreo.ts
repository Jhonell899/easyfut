"use client";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

// Cliente SOLO para pedir correos (crear cuenta, entrar desde un dispositivo nuevo).
// Usa el flujo "implícito": el enlace del correo trae la sesión en la propia
// dirección, así que funciona aunque se abra en otro navegador (por ejemplo,
// el navegador interno de Gmail en el celular). No guarda sesión por sí mismo:
// la página /auth/confirmar la pasa al cliente normal de la app.
let cliente: SupabaseClient | null | undefined;

export function clienteCorreo(): SupabaseClient | null {
  if (cliente !== undefined) return cliente;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  cliente =
    url && key
      ? createClient(url, key, {
          auth: { flowType: "implicit", persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
        })
      : null;
  return cliente;
}

/**
 * Cliente de un solo uso para la sesión que trae un enlace del correo, guardada SOLO en
 * memoria: el navegador no la guarda y las otras pestañas no la ven. La página del enlace
 * la pasa al cliente normal recién cuando corresponde (por ejemplo, después de crear la
 * contraseña nueva al recuperar la cuenta).
 */
export function clienteTemporal(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  return url && key
    ? createClient(url, key, {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
          detectSessionInUrl: false,
          storageKey: "easyfut-enlace-temporal",
        },
      })
    : null;
}

/**
 * Dirección a la que vuelve el enlace del correo.
 * `solicitud`: ingreso desde un dispositivo nuevo que espera aprobación (migración 025).
 * `registro`: confirmar una cuenta nueva. `recuperar`: crear una contraseña nueva.
 */
export function enlaceDeVuelta(
  destino: string,
  extra: { solicitud?: string | null; registro?: boolean; recuperar?: boolean } = {}
): string {
  const params = new URLSearchParams({ next: destino });
  if (extra.solicitud) params.set("solicitud", extra.solicitud);
  if (extra.registro) params.set("registro", "1");
  if (extra.recuperar) params.set("recuperar", "1");
  return `${window.location.origin}/auth/confirmar?${params.toString()}`;
}
