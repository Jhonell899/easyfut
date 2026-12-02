// Pruebas de las políticas de cancelación (src/lib/politicas.ts). Deben dar lo mismo que
// porcentaje_devolucion en la base (migración 030); la prueba completa de la base revisa
// los mismos casos (paso 3.12).
// Correr con: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { politicaDe, porcentajeDevolucion } from "../src/lib/politicas.ts";

const AHORA = Date.UTC(2026, 11, 1, 12, 0, 0);
const en = (horas: number) => new Date(AHORA + horas * 3_600_000).toISOString();

test("moderada: completa desde 24 h, mitad desde 6 h", () => {
  assert.equal(porcentajeDevolucion("moderada", en(25), AHORA), 100);
  assert.equal(porcentajeDevolucion("moderada", en(24), AHORA), 100);
  assert.equal(porcentajeDevolucion("moderada", en(23 + 59 / 60), AHORA), 50);
  assert.equal(porcentajeDevolucion("moderada", en(6), AHORA), 50);
  assert.equal(porcentajeDevolucion("moderada", en(5 + 59 / 60), AHORA), 0);
});

test("flexible: completa desde 12 h, mitad hasta el inicio", () => {
  assert.equal(porcentajeDevolucion("flexible", en(12), AHORA), 100);
  assert.equal(porcentajeDevolucion("flexible", en(11.9), AHORA), 50);
  assert.equal(porcentajeDevolucion("flexible", en(1), AHORA), 50);
});

test("estricta: completa desde 48 h, mitad desde 24 h", () => {
  assert.equal(porcentajeDevolucion("estricta", en(48), AHORA), 100);
  assert.equal(porcentajeDevolucion("estricta", en(47.9), AHORA), 50);
  assert.equal(porcentajeDevolucion("estricta", en(24), AHORA), 50);
  assert.equal(porcentajeDevolucion("estricta", en(23), AHORA), 0);
});

test("si el partido ya empezó, no hay devolución", () => {
  assert.equal(porcentajeDevolucion("flexible", en(-1), AHORA), 0);
  assert.equal(porcentajeDevolucion("moderada", en(0), AHORA), 0);
});

test("una política desconocida se trata como moderada", () => {
  assert.equal(politicaDe("cualquiera"), "moderada");
  assert.equal(politicaDe(null), "moderada");
  assert.equal(politicaDe("estricta"), "estricta");
});
