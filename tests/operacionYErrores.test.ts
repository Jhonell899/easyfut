// Pruebas del número de operación (src/lib/operacion.ts) y de los mensajes de error del pago
// (src/lib/erroresPago.ts). Correr con: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { limpiarOperacion, operacionValida } from "../src/lib/operacion.ts";
import { mensajeErrorPago } from "../src/lib/erroresPago.ts";

test("número de operación: sin espacios ni guiones, en mayúsculas, de 4 a 20", () => {
  assert.equal(limpiarOperacion("12 34-56 78"), "12345678");
  assert.equal(limpiarOperacion("ab12"), "AB12");
  assert.equal(operacionValida("1234"), true);
  assert.equal(operacionValida("1".repeat(20)), true);
  assert.equal(operacionValida("123"), false);
  assert.equal(operacionValida("1".repeat(21)), false);
  assert.equal(operacionValida("12#45"), false);
  assert.equal(operacionValida(""), false);
});

test("errores: cada código con su mensaje y según quién lo ve", () => {
  assert.match(mensajeErrorPago("reserva_vencida", "jugador"), /tu reserva/);
  assert.match(mensajeErrorPago("reserva_vencida", "dueno"), /ya venció/);
  assert.match(mensajeErrorPago("sin_permiso", "jugador"), /cuenta con la que hiciste/);
  assert.match(mensajeErrorPago("sin_permiso", "admin"), /administradora/);
  assert.match(mensajeErrorPago("usar_no_me_llego", "dueno"), /No me llegó/);
  assert.match(mensajeErrorPago("ERROR: P0001: monto_invalido", "dueno"), /menos que el total/);
});

test("errores: falta la migración, sin conexión y desconocidos", () => {
  // El nombre de la función no se confunde con un código
  assert.match(mensajeErrorPago("Could not find the function public.rechazar_pago(p_codigo) in the schema cache", "admin"), /038/);
  assert.match(mensajeErrorPago("Could not find the function public.rechazar_pago(p_codigo) in the schema cache", "dueno"), /no está disponible/);
  assert.match(mensajeErrorPago("ERROR: falta_operacion", "jugador"), /número de operación/);
  assert.match(mensajeErrorPago("ya_deshecho", "dueno"), /Ya deshiciste/);
  assert.match(mensajeErrorPago("TypeError: Failed to fetch", "jugador"), /conexión/);
  assert.equal(mensajeErrorPago("algo raro", "jugador"), "No se pudo completar. Inténtalo de nuevo.");
  assert.equal(mensajeErrorPago(null, "jugador", "Otro texto"), "Otro texto");
});
