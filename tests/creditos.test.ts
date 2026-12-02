// Pruebas de los créditos (src/lib/creditos.ts). Deben dar lo mismo que sumar_recarga
// en la base (migración 032): 1 crédito = S/ 1, nunca menos de S/ 0.80 por crédito.
// Correr con: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { creditos, creditosDeRecarga, precioPorCredito } from "../src/lib/creditos.ts";

test("texto de créditos", () => {
  assert.equal(creditos(1), "1 crédito");
  assert.equal(creditos(37), "37 créditos");
  assert.equal(creditos(12.5), "12.5 créditos");
});

test("paquetes: 100 créditos por S/ 80 es el máximo descuento", () => {
  assert.equal(creditosDeRecarga(80, 100, 0, 0), 100);
  assert.equal(creditosDeRecarga(45, 50, 0, 0), 50);
  assert.equal(creditosDeRecarga(20, 20, 0, 0), 20);
});

test("otro monto: 1 crédito por sol", () => {
  assert.equal(creditosDeRecarga(20, null, 0, 0), 20);
  assert.equal(creditosDeRecarga(37.5, null, 0, 0), 37.5);
});

test("la promoción nunca baja de S/ 0.80 por crédito", () => {
  // 25 % de S/ 20 = 5 → 25 créditos (justo el tope)
  assert.equal(creditosDeRecarga(20, null, 25, 10), 25);
  // 30 % daría 26: se recorta a 25
  assert.equal(creditosDeRecarga(20, null, 30, 10), 25);
  // Paquete + promoción: tampoco pasa de S/ 80 / 0.80 = 100
  assert.equal(creditosDeRecarga(80, 100, 10, 50), 100);
  // Debajo del mínimo de la promoción no hay bono
  assert.equal(creditosDeRecarga(20, null, 10, 50), 20);
});

test("sin errores de redondeo con céntimos (8.04 × 1.25 = 10.05)", () => {
  assert.equal(creditosDeRecarga(8.04, 10.05, 0, 0), 10.05);
  assert.equal(creditosDeRecarga(8.04, 11, 0, 0), 10.05);
  for (const pagado of [8.12, 16.08, 16.24, 32.12, 32.16]) {
    const esperado = Math.floor(Math.round(pagado * 100) * 1.25) / 100;
    assert.equal(creditosDeRecarga(pagado, 999, 0, 0), esperado, `pagando ${pagado}`);
  }
});

test("precio por crédito", () => {
  assert.equal(precioPorCredito(80, 100), "S/ 0.80");
  assert.equal(precioPorCredito(45, 50), "S/ 0.90");
});
