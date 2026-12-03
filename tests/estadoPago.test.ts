// Pruebas de las fases del pago (src/lib/estadoPago.ts), que interpretan las columnas de la
// migración 038. La prueba completa de la base revisa los mismos pasos (sección 9).
// Correr con: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  diferencia,
  esperaAlDueno,
  etiquetaFase,
  fasePago,
  mmss,
  prioridadDueno,
  validarMontoRecibido,
  type ReservaPago,
} from "../src/lib/estadoPago.ts";

const AHORA = Date.UTC(2026, 11, 1, 12, 0, 0);
const en = (min: number) => new Date(AHORA + min * 60_000).toISOString();

const base: ReservaPago = { estado: "pendiente", medio_pago: "yape", inicio: en(600), monto: 60, expira_en: en(5) };

test("sin aviso: por pagar y luego vencida (rescatable si es digital y falta para el partido)", () => {
  assert.equal(fasePago(base, AHORA).fase, "por_pagar");
  const vencida = fasePago({ ...base, expira_en: en(-1) }, AHORA);
  assert.deepEqual(vencida, { fase: "vencida", rescatable: true });
  assert.deepEqual(fasePago({ ...base, estado: "expirada", expira_en: en(-30) }, AHORA), { fase: "vencida", rescatable: true });
  // Efectivo no se rescata; tampoco si el partido empieza en menos de 15 min o venció hace más de 24 h
  assert.deepEqual(fasePago({ ...base, medio_pago: "efectivo", expira_en: en(-1) }, AHORA), { fase: "vencida", rescatable: false });
  assert.deepEqual(fasePago({ ...base, inicio: en(14), expira_en: en(-1) }, AHORA), { fase: "vencida", rescatable: false });
  assert.deepEqual(fasePago({ ...base, inicio: en(3000), expira_en: en(-25 * 60) }, AHORA), { fase: "vencida", rescatable: false });
});

test("aviso digital: espera al dueño, y se atrasa cuando pasa su plazo", () => {
  const avisada = { ...base, expira_en: null, pago_avisado_en: en(-5), responder_antes: en(115) };
  assert.deepEqual(fasePago(avisada, AHORA), {
    fase: "esperando_dueno",
    responderAntes: AHORA + 115 * 60_000,
    atrasado: false,
    diferencia: false,
  });
  const atrasada = fasePago({ ...avisada, responder_antes: en(-1) }, AHORA);
  assert.equal(atrasada.fase === "esperando_dueno" && atrasada.atrasado, true);
  assert.equal(etiquetaFase(atrasada, "dueno").texto, "¡Responde ya!");
  // Justo en el límite todavía no está atrasado
  const justo = fasePago({ ...avisada, responder_antes: en(0) }, AHORA);
  assert.equal(justo.fase === "esperando_dueno" && justo.atrasado, false);
});

test("efectivo avisado: espera al dueño y vence si no confirma", () => {
  const efectivo = { ...base, medio_pago: "efectivo", pago_avisado_en: en(-5), expira_en: en(60) };
  assert.equal(fasePago(efectivo, AHORA).fase, "efectivo_esperando");
  assert.equal(fasePago({ ...efectivo, expira_en: en(-1) }, AHORA).fase, "efectivo_vencida");
  assert.equal(fasePago({ ...efectivo, estado: "expirada" }, AHORA).fase, "efectivo_vencida");
});

test("No me llegó: 30 minutos en revisión, reclamo y EasyFut", () => {
  const revision = { ...base, pago_avisado_en: en(-20), rechazo_en: en(-10), expira_en: en(20) };
  assert.deepEqual(fasePago(revision, AHORA), { fase: "en_revision", hasta: AHORA + 20 * 60_000 });
  assert.equal(fasePago({ ...revision, expira_en: en(-1) }, AHORA).fase, "revision_vencida");
  const reclamo = { ...revision, expira_en: null, reclamo_en: en(-2), responder_antes: en(100) };
  assert.equal(fasePago(reclamo, AHORA).fase, "reclamado");
  // EasyFut manda sobre todo lo demás
  assert.equal(fasePago({ ...reclamo, rechazo_mantenido_en: en(-1) }, AHORA).fase, "en_easyfut");
  // Confirmada gana siempre
  assert.equal(fasePago({ ...reclamo, estado: "confirmada" }, AHORA).fase, "confirmada");
});

test("Llegó otro monto: falta la diferencia, avisa que la pagó o vence", () => {
  const incompleto = { ...base, pago_avisado_en: en(-20), monto_recibido: 40, expira_en: en(15) };
  assert.deepEqual(fasePago(incompleto, AHORA), { fase: "monto_incompleto", recibido: 40, falta: 20, vence: AHORA + 15 * 60_000 });
  assert.equal(fasePago({ ...incompleto, expira_en: en(-1) }, AHORA).fase, "diferencia_vencida");
  const pagada = fasePago({ ...incompleto, expira_en: null, diferencia_avisada_en: en(-1) }, AHORA);
  assert.equal(pagada.fase === "esperando_dueno" && pagada.diferencia, true);
});

test("cancelada, pago falso, pago tardío y no se presentó", () => {
  assert.deepEqual(fasePago({ ...base, estado: "cancelada" }, AHORA), { fase: "cancelada", pagoFalso: false });
  assert.deepEqual(fasePago({ ...base, estado: "cancelada", pago_rechazado_en: en(-1) }, AHORA), {
    fase: "cancelada",
    pagoFalso: true,
  });
  assert.deepEqual(fasePago({ ...base, estado: "expirada", pago_tardio: "esperando" }, AHORA), {
    fase: "pago_tardio",
    respuesta: "esperando",
  });
  assert.equal(fasePago({ ...base, estado: "no_asistio" }, AHORA).fase, "no_asistio");
  // pago_tardio solo cuenta si la reserva ya no está viva
  assert.equal(fasePago({ ...base, pago_tardio: "esperando" }, AHORA).fase, "por_pagar");
});

test("el dueño ve primero lo que necesita su respuesta", () => {
  const fases = [
    fasePago({ ...base }, AHORA),
    fasePago({ ...base, expira_en: null, pago_avisado_en: en(-5), responder_antes: en(60) }, AHORA),
    fasePago({ ...base, expira_en: null, pago_avisado_en: en(-5), responder_antes: en(-1) }, AHORA),
    fasePago({ ...base, expira_en: null, pago_avisado_en: en(-30), rechazo_en: en(-20), reclamo_en: en(-1) }, AHORA),
  ];
  const orden = [...fases].sort((a, b) => prioridadDueno(a) - prioridadDueno(b)).map((f) => f.fase);
  assert.deepEqual(orden, ["reclamado", "esperando_dueno", "esperando_dueno", "por_pagar"]);
  assert.equal(esperaAlDueno(fases[3]), true);
  assert.equal(esperaAlDueno(fases[0]), false);
});

test("montos: diferencia sin errores de decimales y validación de lo recibido", () => {
  assert.equal(diferencia(60, 59.99), 0.01);
  assert.equal(diferencia("80.10", "40.05"), 40.05);
  assert.deepEqual(validarMontoRecibido("40,5", 60), { valor: 40.5, error: null });
  assert.deepEqual(validarMontoRecibido("S/ 40.50", 60), { valor: 40.5, error: null });
  assert.notEqual(validarMontoRecibido("0", 60).error, null);
  assert.notEqual(validarMontoRecibido("60", 60).error, null);
  assert.notEqual(validarMontoRecibido("40.555", 60).error, null);
  assert.notEqual(validarMontoRecibido("abc", 60).error, null);
});

test("mmss: minutos y segundos que faltan", () => {
  assert.equal(mmss(0), "0:00");
  assert.equal(mmss(-5000), "0:00");
  assert.equal(mmss(61_000), "1:01");
  assert.equal(mmss(59_001), "1:00");
});
