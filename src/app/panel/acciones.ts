"use server";

import { revalidatePath } from "next/cache";
import { usuarioActual } from "@/lib/sesionServidor";

/**
 * Refresca las páginas públicas para que los cambios del rentador se vean al instante.
 * Solo para dueños o admin con sesión: así nadie puede regenerar páginas en bucle.
 */
export async function refrescarPublico(slug?: string) {
  const sesion = await usuarioActual();
  if (!sesion || (sesion.perfil?.rol !== "dueno" && !sesion.perfil?.es_admin)) return;
  revalidatePath("/");
  if (slug && /^[a-z0-9-]{1,80}$/.test(slug)) revalidatePath(`/c/${slug}`);
}
