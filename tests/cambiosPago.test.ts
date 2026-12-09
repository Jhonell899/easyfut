// Pruebas de los cambios de medios de pago del admin (src/lib/cambiosPago.ts, migración 047).
// Correr con: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  CAMPOS,
  FILTRO_INICIAL,
  camposCambiados,
  esAjeno,
  esPrimera,
  falta047,
  filtrarCambios,
  tipoDeCambio,
  type Cambio,
} from "../src/lib/cambiosPago.ts";

const AHORA = new Date("2026-12-09T15:00:00Z");

function cambio(p: Partial<Cambio>): Cambio {
  return {
    id: "x",
    cuando: "2026-12-09T14:00:00Z",
    cancha_id: "c",
    cancha_nombre: "Cancha Uno",
    dueno_nombre: "Dueño Uno",
    autor_nombre: "Dueño Uno",
    autor_correo: "uno@easyfut.test",
    autor_es_dueno: true,
    antes: { yape: "911111111" },
    despues: { yape: "911111111" },
    revisado_en: null,
    revisado_por: null,
    ...p,
  };
}

test("cada medio que acepta la base (validar_fotos_y_pagos) tiene su texto", () => {
  const sql = readFileSync(new URL("../supabase/migraciones/045_qr_de_pago.sql", import.meta.url), "utf8");
  const lista = sql.match(/v_clave not in \(([^)]+)\)/)?.[1] ?? "";
  const claves = [...lista.matchAll(/'([a-z]+)'/g)].map((m) => m[1]);
  assert.ok(claves.length >= 9, "no se encontró la lista de medios en la 045");
  for (const k of claves) assert.ok(CAMPOS.some((f) => f.clave === k), `falta el campo ${k}`);
});

test("agregado, quitado y cambiado", () => {
  const c = cambio({
    antes: { yape: "911111111", plin: "922222222" },
    despues: { yape: "933333333", efectivo: "si" },
  });
  assert.equal(tipoDeCambio(c, "yape"), "cambiado");
  assert.equal(tipoDeCambio(c, "plin"), "quitado");
  assert.equal(tipoDeCambio(c, "efectivo"), "agregado");
  assert.equal(tipoDeCambio(c, "banco"), null);
  assert.deepEqual(camposCambiados(c).sort(), ["efectivo", "plin", "yape"]);
});

test("primera vez y no fue el dueño", () => {
  assert.equal(esPrimera(cambio({ antes: null })), true);
  assert.equal(esPrimera(cambio({ antes: {} })), true);
  assert.equal(esPrimera(cambio({})), false);
  assert.equal(esAjeno(cambio({ autor_es_dueno: false })), true);
  assert.equal(esAjeno(cambio({ autor_es_dueno: null })), false);
});

test("filtros: por revisar, medio, quién, periodo y texto", () => {
  const lista = [
    cambio({ id: "a", antes: { yape: "1" }, despues: { yape: "2" } }),
    cambio({ id: "b", antes: {}, despues: { plin: "922222222" }, revisado_en: "2026-12-09T14:30:00Z" }),
    cambio({ id: "c", despues: { yape: "911111111", banco: "BCP" }, autor_es_dueno: false, cuando: "2026-11-20T10:00:00Z" }),
    cambio({ id: "d", cancha_nombre: "La Bombonera", despues: { yape: "911111111", efectivo: "si" } }),
  ];
  const ids = (l: Cambio[]) => l.map((c) => c.id);
  assert.deepEqual(ids(filtrarCambios(lista, FILTRO_INICIAL, AHORA)), ["a", "c", "d"]);
  const todos = { ...FILTRO_INICIAL, estado: "todos" as const };
  assert.deepEqual(ids(filtrarCambios(lista, todos, AHORA)), ["a", "b", "c", "d"]);
  assert.deepEqual(ids(filtrarCambios(lista, { ...todos, medio: "yape" }, AHORA)), ["a"]);
  assert.deepEqual(ids(filtrarCambios(lista, { ...todos, medio: "banco" }, AHORA)), ["c"]);
  assert.deepEqual(ids(filtrarCambios(lista, { ...todos, medio: "efectivo" }, AHORA)), ["d"]);
  assert.deepEqual(ids(filtrarCambios(lista, { ...todos, quien: "ajeno" }, AHORA)), ["c"]);
  assert.deepEqual(ids(filtrarCambios(lista, { ...todos, quien: "primera" }, AHORA)), ["b"]);
  assert.deepEqual(ids(filtrarCambios(lista, { ...todos, periodo: "7d" }, AHORA)), ["a", "b", "d"]);
  assert.deepEqual(ids(filtrarCambios(lista, { ...todos, texto: "bombonera" }, AHORA)), ["d"]);
  assert.deepEqual(ids(filtrarCambios(lista, { ...todos, texto: "dueno uno" }, AHORA)), ["a", "b", "c", "d"]);
  assert.deepEqual(ids(filtrarCambios(lista, { ...todos, texto: "922222222" }, AHORA)), ["b"]);
});

test("sin la 047 no es una falla", () => {
  assert.equal(falta047("Could not find the function public.admin_historial_medios_pago(p_solo_pendientes) in the schema cache"), true);
  assert.equal(falta047("sin_permiso"), false);
});
