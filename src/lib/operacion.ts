// Número de operación de un Yape, Plin o transferencia. Igual que en la base (pedir_recarga y
// avisar_pago de la 038): sin espacios ni guiones, en mayúsculas, de 4 a 20 letras o números.
// Sin imports: se prueba directo con node (tests/operacion.test.ts).

export function limpiarOperacion(texto: string): string {
  return texto.replace(/[\s-]/g, "").toUpperCase();
}

export function operacionValida(texto: string): boolean {
  return /^[0-9A-Z]{4,20}$/.test(limpiarOperacion(texto));
}

/** Dónde encontrar el número según cómo pagó */
export function ayudaOperacion(medio?: string | null): string {
  if (medio === "plin" || medio === "Plin") return "En Plin aparece como «Código de operación» en la constancia.";
  if (medio === "banco" || (medio && /transfer|cuenta|cci|dep/i.test(medio)))
    return "Está en la constancia de la transferencia o del depósito («N° de operación»).";
  return "En Yape aparece como «Nro. de operación» en la constancia del pago.";
}
