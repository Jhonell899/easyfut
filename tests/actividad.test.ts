// Pruebas de los textos de la Actividad del admin (src/lib/actividad.ts).
// Revisa que cada evento que puede devolver admin_actividad (migración 042) tenga su texto.
// Correr con: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { EVENTOS, desdePeriodo, textoActor, textoEvento, textoMonto } from "../src/lib/actividad.ts";

const sql042 = readFileSync(new URL("../supabase/migraciones/042_actividad_admin.sql", import.meta.url), "utf8");
const sql038 = readFileSync(new URL("../supabase/migraciones/038_pago_completo.sql", import.meta.url), "utf8");
// De la 043 solo la nueva admin_actividad (el resto tiene errores con nombres parecidos)
const sql043 = readFileSync(new URL("../supabase/migraciones/043_buscan_jugador.sql", import.meta.url), "utf8");
const actividad043 = sql043.slice(sql043.indexOf("create or replace function public.admin_actividad("));

const EVENTO_LITERAL = /'((?:cuenta|reserva|devolucion|recarga|reporte|chat|resena|alerta|jugador)_[a-z_]+|falta)'/g;

test("cada evento escrito en la 042 tiene su texto", () => {
  const literales = new Set([...sql042.matchAll(EVENTO_LITERAL)].map((m) => m[1]));
  assert.ok(literales.size > 10, "se leyeron los eventos de la 042");
  for (const e of literales) assert.ok(EVENTOS[e], `falta el texto de ${e}`);
});

test("la admin_actividad de la 043 tiene texto para todos sus eventos (también los nuevos)", () => {
  assert.ok(actividad043.length > 1000, "se encontró la admin_actividad de la 043");
  const literales = new Set([...actividad043.matchAll(EVENTO_LITERAL)].map((m) => m[1]));
  for (const nuevo of ["alerta_jugador", "jugador_apuntado", "chat_partido_cerrado", "chat_partido_reportado"])
    assert.ok(literales.has(nuevo), `la 043 escribe ${nuevo}`);
  for (const e of literales) assert.ok(EVENTOS[e], `falta el texto de ${e}`);
  // La 043 no pierde ningún evento de la 042
  for (const m of sql042.matchAll(EVENTO_LITERAL)) assert.ok(literales.has(m[1]), `la 043 perdió ${m[1]}`);
});

test("cada evento armado con || tiene su texto", () => {
  // Estados de la reserva (sin "bloqueo", que no sale en la actividad)
  for (const s of ["pendiente", "confirmada", "cancelada", "expirada", "no_asistio"]) {
    assert.ok(EVENTOS[`reserva_${s}`], `reserva_${s}`);
  }
  // Pasos del pago (historial_pago de la 038), menos "confirmada", que sale como reserva_confirmada
  const lista = sql038.match(/evento\s+text\s+not null check \(evento in \(([\s\S]*?)\)\)/);
  assert.ok(lista, "se leyó la lista de historial_pago");
  const pasos = [...lista[1].matchAll(/'([a-z_]+)'/g)].map((m) => m[1]).filter((p) => p !== "confirmada");
  assert.ok(pasos.length > 10);
  for (const p of pasos) assert.ok(EVENTOS[`pago_${p}`], `pago_${p}`);
  // Movimientos de créditos y accesos
  for (const t of ["regalo", "recarga", "bono", "reserva", "ajuste"]) assert.ok(EVENTOS[`creditos_${t}`], `creditos_${t}`);
  for (const a of ["confiado", "ip_nueva", "revocado", "limite"]) assert.ok(EVENTOS[`acceso_${a}`], `acceso_${a}`);
});

test("un evento nuevo que no conocemos se muestra igual", () => {
  assert.equal(textoEvento("algo_nuevo").texto, "algo nuevo");
  assert.equal(textoEvento("cuenta_creada").texto, "Cuenta creada");
});

test("montos: créditos con signo y soles con 2 decimales", () => {
  assert.equal(textoMonto({ evento: "creditos_reserva", monto: -1 }), "−1 crédito");
  assert.equal(textoMonto({ evento: "creditos_recarga", monto: 25 }), "+25 créditos");
  assert.equal(textoMonto({ evento: "recarga_pedida", monto: 20 }), "S/ 20.00");
  assert.equal(textoMonto({ evento: "cuenta_creada", monto: null }), "");
});

test("quién lo hizo", () => {
  assert.equal(textoActor("dueno"), "lo hizo el dueño");
  assert.equal(textoActor("sistema"), "automático");
  assert.equal(textoActor(null), "");
});

test("'hoy' empieza a la medianoche de Lima", () => {
  // 3-dic 03:00 UTC = 2-dic 22:00 en Lima → el día empezó el 2-dic 05:00 UTC
  assert.equal(desdePeriodo("hoy", new Date("2026-12-03T03:00:00Z")), "2026-12-02T05:00:00.000Z");
  // 3-dic 15:00 UTC = 3-dic 10:00 en Lima
  assert.equal(desdePeriodo("hoy", new Date("2026-12-03T15:00:00Z")), "2026-12-03T05:00:00.000Z");
  assert.equal(desdePeriodo("7", new Date("2026-12-10T00:00:00Z")), "2026-12-03T00:00:00.000Z");
});
