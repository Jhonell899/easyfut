"use client";

import { useEffect } from "react";

/** Cierra una hoja o ventana al apretar Escape (teclado y lectores de pantalla). */
export function useCerrarConEscape(onCerrar: () => void) {
  useEffect(() => {
    const alApretar = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCerrar();
    };
    window.addEventListener("keydown", alApretar);
    return () => window.removeEventListener("keydown", alApretar);
  }, [onCerrar]);
}
