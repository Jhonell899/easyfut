import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * ¿Está encendida la verificación del celular por SMS? (migración 040, la enciende el admin)
 * Si la base todavía no tiene la 040 o falla la consulta, se toma como apagada: la app
 * sigue funcionando como antes.
 */
export async function leerSmsActivo(supabase: SupabaseClient): Promise<boolean> {
  const { data, error } = await supabase.rpc("sms_activo");
  return !error && data === true;
}
