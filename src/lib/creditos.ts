// Créditos de los dueños (migración 032): 1 crédito = S/ 1 = 1 reserva confirmada.
// Se venden en paquetes con descuento, pero nunca a menos de S/ 0.80 por crédito.

export const PRECIO_MINIMO_CREDITO = 0.8;

/** "1 crédito", "37 créditos", "12.5 créditos". */
export function creditos(n: number): string {
  const v = Math.round(n * 100) / 100;
  const texto = Number.isInteger(v) ? String(v) : v.toFixed(2).replace(/0$/, "");
  return `${texto} crédito${v === 1 ? "" : "s"}`;
}

/**
 * Créditos que da una recarga: los del paquete (o 1 por sol) más la promoción,
 * con tope de 1 crédito por cada S/ 0.80 pagado (igual que sumar_recarga en la base).
 */
export function creditosDeRecarga(pagado: number, creditosPaquete: number | null, bonoPct: number, bonoDesde: number) {
  const base = creditosPaquete ?? pagado;
  const promo = bonoPct > 0 && pagado >= bonoDesde ? Math.round(pagado * bonoPct) / 100 : 0;
  const tope = Math.floor(pagado * 125) / 100; // pagado / 0.80
  return Math.min(base + promo, tope);
}

/** Precio de cada crédito en un paquete: "S/ 0.80". */
export function precioPorCredito(precio: number, cantidad: number) {
  return `S/ ${(precio / cantidad).toFixed(2)}`;
}
