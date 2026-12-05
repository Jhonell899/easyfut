import test from "node:test";
import assert from "node:assert/strict";
import { aMinutos, diaSemana, fmtDuracion, fmtMinutos, soles, sumarDias } from "../src/lib/horario.ts";
import { politicaDe, porcentajeDevolucion } from "../src/lib/politicas.ts";
import { EMPRESA } from "../src/lib/empresa.ts";

test("horario: conversiones de minutos y formato de duración", () => {
  assert.equal(aMinutos("08:30:00"), 510);
  assert.equal(aMinutos("24:00:00"), 1440);
  assert.equal(fmtMinutos(510), "08:30");
  assert.equal(fmtMinutos(1440), "24:00");
  assert.equal(fmtDuracion(60), "1 h");
  assert.equal(fmtDuracion(90), "1 h 30 min");
  assert.equal(soles(50), "S/ 50.00");
});

test("horario: suma de días y día de la semana", () => {
  assert.equal(sumarDias("2026-11-30", 1), "2026-12-01");
  // 2026-11-30 es lunes (1)
  assert.equal(diaSemana("2026-11-30"), 1);
  assert.equal(diaSemana("2026-11-29"), 0);
});

test("politicas: cálculo de devolución según anticipación", () => {
  const ahora = new Date("2026-11-30T12:00:00-05:00").getTime();
  const en30h = new Date(ahora + 30 * 3_600_000).toISOString();
  const en10h = new Date(ahora + 10 * 3_600_000).toISOString();
  const en2h = new Date(ahora + 2 * 3_600_000).toISOString();

  assert.equal(politicaDe("desconocida"), "moderada");
  assert.equal(porcentajeDevolucion("flexible", en30h, ahora), 100);
  assert.equal(porcentajeDevolucion("flexible", en10h, ahora), 50);
  assert.equal(porcentajeDevolucion("moderada", en30h, ahora), 100);
  assert.equal(porcentajeDevolucion("moderada", en10h, ahora), 50);
  assert.equal(porcentajeDevolucion("moderada", en2h, ahora), 0);
  assert.equal(porcentajeDevolucion("estricta", en30h, ahora), 50);
});

test("empresa: configuración centralizada tiene valores válidos", () => {
  assert.ok(EMPRESA.nombre.length > 0);
  assert.ok(EMPRESA.contactoEmail.includes("@"));
});
