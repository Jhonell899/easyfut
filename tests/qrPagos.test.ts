// Pruebas del QR de pago (migración 045 y src/lib/qrPago.ts).
// Revisan los filtros del QR y que la migración siga las reglas de seguridad de EasyFut.
// Correr con: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  DOMINIOS,
  ERRORES_QR,
  ESQUEMAS_PROHIBIDOS,
  LIMITES_QR,
  crc16,
  errorQr,
  falta045,
  formatoQr,
  idDeRef,
  medidasValidas,
  pngMedidas,
  refQr,
} from "../src/lib/qrPago.ts";

const sql = readFileSync(new URL("../supabase/migraciones/045_qr_de_pago.sql", import.meta.url), "utf8");
const espejo = readFileSync(new URL("../supabase/migrations/045_qr_de_pago.sql", import.meta.url), "utf8");

const funciones = [...sql.matchAll(/create (?:or replace )?function (\w+)\(([\s\S]*?)\$\$;/g)].map((m) => ({
  nombre: m[1],
  cuerpo: m[0],
}));
const funcion = (nombre: string) => {
  const f = funciones.find((x) => x.nombre === nombre);
  assert.ok(f, `existe ${nombre}`);
  return f!.cuerpo;
};

/** Un QR de pago EMVCo de ejemplo con su CRC correcto. */
const emv = (cuerpo: string) => {
  const sinCrc = `000201010211${cuerpo}6304`;
  return sinCrc + crc16(sinCrc);
};

/** Un PNG mínimo: firma, IHDR con las medidas, un IDAT de relleno y IEND. */
function png(ancho: number, alto: number, extra: number[] = []) {
  const b = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  return new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, ...b(ancho), ...b(alto), 8, 6, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 4, 0x49, 0x44, 0x41, 0x54, 1, 2, 3, 4, 0, 0, 0, 0,
    0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
    ...extra,
  ]);
}

test("la copia en supabase/migrations es idéntica", () => {
  assert.equal(espejo, sql);
});

// ---------------------------------------------------------------- Lo que dice el QR
test("CRC-16/CCITT: valor de referencia", () => {
  assert.equal(crc16("123456789"), "29B1");
});

test("un QR de pago EMVCo con su CRC correcto es de pago; con otro CRC no sirve", () => {
  const bueno = emv("26340016pe.com.yape.app0110987654321525400005303604540510.005802PE5910JUAN PEREZ6004LIMA");
  assert.equal(formatoQr(bueno), "emv");
  // El identificador "pe.com.yape" de un QR EMVCo no se confunde con una página web
  assert.equal(formatoQr(bueno.toLowerCase()), null); // el CRC ya no coincide
  const malo = bueno.slice(0, -4) + (bueno.endsWith("0000") ? "0001" : "0000");
  assert.equal(formatoQr(malo), null);
  assert.equal(formatoQr("000201010211sin-codigo-de-control"), null);
});

test("nada que abra otra cosa: web, teléfono, SMS, correo, wifi, contactos, apps", () => {
  for (const t of [
    "https://yape-pago.com/xyz",
    "http://192.168.0.1/pagar",
    "HTTPS://EJEMPLO.PE",
    "www.pagos-falsos.pe",
    "tel:+51987654321",
    "SMSTO:987654321:hola",
    "mailto:alguien@ejemplo.com",
    "WIFI:S:casa;T:WPA;P:clave;;",
    "BEGIN:VCARD FN:Juan END:VCARD",
    "intent://scan/#Intent;scheme=zxing;end",
    "javascript:alert(1)",
    "geo:-12.04,-77.04",
    "whatsapp://send?phone=51987654321",
    "pagos-falsos.com/cobro",
    "paga aquí: cobros.xyz",
    // Un QR EMVCo con un enlace pegado tampoco pasa
    `${emv("5802PE")}https://malo.com`,
  ])
    assert.equal(formatoQr(t), "enlace", t);
  // Con saltos de línea (como un contacto de varias líneas) ni siquiera es texto válido
  assert.equal(formatoQr("BEGIN:VCARD\nFN:Juan\nEND:VCARD"), null);
});

test("otro texto sin enlaces se acepta como 'otro' (lo decide el admin)", () => {
  assert.equal(formatoQr("YAPE-PAGO-987654321-JUAN"), "otro");
  assert.equal(formatoQr("  ID 123456789 Juan Perez  "), "otro");
});

test("largo y caracteres: de 10 a 600, sin caracteres de control", () => {
  assert.equal(formatoQr("corto"), null);
  assert.equal(formatoQr("x".repeat(601)), null);
  assert.equal(formatoQr("texto\u0000con nulo dentro"), null);
  assert.equal(formatoQr("texto\u0007con campana"), null);
  assert.equal(formatoQr(null), null);
  assert.equal(formatoQr("x".repeat(600)), "otro");
});

// ---------------------------------------------------------------- La imagen
test("PNG: firma, cabecera y final; nada pegado al final", () => {
  assert.deepEqual(pngMedidas(png(400, 400)), [400, 400]);
  assert.equal(pngMedidas(png(400, 400, [1, 2, 3])), null);
  const jpeg = png(400, 400);
  jpeg[0] = 0xff;
  assert.equal(pngMedidas(jpeg), null);
  assert.equal(pngMedidas(new Uint8Array(20)), null);
});

test("medidas: de 160 a 1200 px y casi cuadrado", () => {
  assert.ok(medidasValidas(400, 400));
  assert.ok(medidasValidas(500, 420));
  assert.ok(!medidasValidas(159, 159));
  assert.ok(!medidasValidas(1201, 1201));
  assert.ok(!medidasValidas(800, 400));
  assert.equal(LIMITES_QR.maxBytes, 153600);
});

test("referencia en los medios de pago: qr:<id>", () => {
  const id = "0f8c7a52-3b1e-4c11-9a3e-2d7f5b6c8e90";
  assert.equal(refQr(id), `qr:${id}`);
  assert.equal(idDeRef(refQr(id)), id);
  assert.equal(idDeRef("https://x.supabase.co/storage/v1/object/public/canchas/a.jpg"), null);
  assert.equal(idDeRef(""), null);
});

// ---------------------------------------------------------------- La base usa las mismas reglas
test("la base y la app filtran igual (esquemas, dominios, medidas y tamaño)", () => {
  const f = funcion("formato_qr");
  for (const e of ESQUEMAS_PROHIBIDOS) assert.ok(f.includes(`|${e}|`) || f.includes(`(${e}|`) || f.includes(`|${e})`), `esquema ${e}`);
  for (const d of DOMINIOS) assert.ok(f.includes(`|${d}|`) || f.includes(`(${d}|`) || f.includes(`|${d})`), `dominio ${d}`);
  assert.match(f, /char_length\(p\) not between 10 and 600/);
  assert.match(f, /\(https\?:\/\/\|www\\\.\)/);
  const subir = funcion("subir_qr_pago");
  assert.match(subir, /not between 160 and 1200/);
  assert.match(subir, /octet_length\(v_img\) > 153600/);
  assert.match(subir, /abs\(v_medidas\[1\] - v_medidas\[2\]\) \* 5 > greatest/);
  assert.match(funcion("png_medidas"), /'\\x89504e470d0a1a0a0000000d49484452'::bytea/);
  assert.match(funcion("png_medidas"), /'\\x0000000049454e44ae426082'::bytea/);
});

test("cada error de la 045 tiene un texto", () => {
  for (const f of funciones) {
    for (const m of f.cuerpo.matchAll(/raise exception '([a-z_]+)'/g)) assert.ok(ERRORES_QR[m[1]], `${f.nombre}: falta el texto de ${m[1]}`);
  }
  assert.equal(errorQr("P0001: qr_con_enlace"), ERRORES_QR.qr_con_enlace);
  assert.equal(errorQr("qr_no_disponible"), ERRORES_QR.qr_no_disponible);
  assert.equal(errorQr("Could not find the function public.ver_qr_pago in the schema cache"), "Falta ejecutar la migración 045 en Supabase.");
  assert.ok(falta045("function subir_qr_pago does not exist"));
  assert.match(errorQr("algo raro"), /No se pudo/);
});

// ---------------------------------------------------------------- Seguridad de la 045
test("sin SQL dinámico: nada de lo que se escribe se ejecuta", () => {
  assert.deepEqual([...sql.matchAll(/\bexecute\s+(?!on\s+function|function)/gi)].map((m) => m[0]), []);
  assert.doesNotMatch(sql, /\bformat\s*\(/i);
});

test("cada función fija su search_path y se le quita el permiso público", () => {
  assert.ok(funciones.length >= 12, `se leyeron ${funciones.length} funciones`);
  for (const f of funciones) {
    assert.match(f.cuerpo, /set search_path = public/, `${f.nombre} sin search_path`);
    assert.match(sql, new RegExp(`revoke execute on function ${f.nombre}\\([^)]*\\) from public`), `${f.nombre} sin revoke`);
  }
});

test("las piezas internas no las llama nadie desde la app", () => {
  for (const nombre of ["qr_pagos_inmutable", "clave_reciente", "png_medidas", "formato_qr", "medios_para_jugador", "validar_fotos_y_pagos"]) {
    assert.match(sql, new RegExp(`revoke execute on function ${nombre}\\([^)]*\\) from public, anon, authenticated`), `${nombre} sin revoke`);
    assert.doesNotMatch(sql, new RegExp(`grant execute on function ${nombre}\\(`), `${nombre} no debe tener grant`);
  }
});

test("sin cuenta solo se ve la reserva (como antes); el QR siempre pide cuenta", () => {
  const anon = [...sql.matchAll(/grant execute on function (\w+)\([^)]*\) to anon/g)].map((m) => m[1]);
  assert.deepEqual(anon, ["obtener_reserva"]);
  const conCuenta = [...sql.matchAll(/grant execute on function (\w+)\([^)]*\) to (?:anon, )?authenticated/g)].map((m) => m[1]).sort();
  assert.deepEqual(conCuenta, ["admin_qr_pagos", "admin_revisar_qr", "obtener_reserva", "qr_pago_imagen", "subir_qr_pago", "ver_qr_pago"]);
});

test("las tablas del QR no se leen ni se escriben directo", () => {
  for (const t of ["qr_pagos", "qr_vistas"]) {
    assert.match(sql, new RegExp(`alter table ${t} enable row level security`));
    assert.match(sql, new RegExp(`revoke all on ${t} from anon, authenticated`));
    assert.doesNotMatch(sql, new RegExp(`grant \\w+ on ${t}`));
    assert.doesNotMatch(sql, new RegExp(`create policy \\w+ on ${t}`));
  }
  // Un QR subido no se cambia
  assert.match(sql, /create trigger qr_pagos_inmutable before update on qr_pagos/);
  assert.match(funcion("qr_pagos_inmutable"), /raise exception 'qr_inmutable'/);
});

test("subir: sesión, dueño verificado, sin suspensión, celular y contraseña, en ese orden", () => {
  const f = funcion("subir_qr_pago");
  const orden = [
    "if auth.uid() is null then raise exception 'sin_sesion'",
    "if not es_dueno() then raise exception 'sin_permiso'",
    "if cuenta_suspendida(auth.uid()) then raise exception 'cuenta_suspendida'",
    "raise exception 'celular_sin_verificar'",
    "if not clave_reciente() then raise exception 'requiere_clave'",
    "pg_advisory_xact_lock(hashtext('qr_pago:'",
    "raise exception 'demasiados_qr'",
    "raise exception 'qr_de_otra_cuenta'",
    "insert into qr_pagos",
  ].map((t) => f.indexOf(t));
  assert.ok(orden.every((i) => i > 0), `falta algo: ${orden}`);
  assert.deepEqual([...orden].sort((a, b) => a - b), orden, "fuera de orden");
  // La contraseña reciente es la misma regla de guardar_medios_pago: 10 minutos
  assert.match(funcion("clave_reciente"), /a ->> 'method' = 'password'/);
  assert.match(funcion("clave_reciente"), /extract\(epoch from now\(\)\) - 600/);
  // Topes
  assert.match(f, />= 5\s+or \(select count\(\*\) from qr_pagos where dueno_id = auth\.uid\(\)\) >= 30/);
});

test("ver: el jugador solo su reserva, mientras la paga, verificado; el dueño lo suyo; el admin todo", () => {
  const f = funcion("ver_qr_pago");
  assert.match(f, /if auth\.uid\(\) is null then raise exception 'sin_sesion'/);
  assert.match(f, /if not sesion_verificada\(\) then raise exception 'sesion_sin_verificar'/);
  assert.match(f, /v_jugador := v\.cliente_id is not distinct from auth\.uid\(\)/);
  assert.match(f, /if not \(v_jugador or \(v_dueno = auth\.uid\(\) and es_dueno\(\)\) or es_admin\(\)\) then\s+raise exception 'sin_permiso'/);
  assert.match(f, /v\.estado <> 'pendiente'/);
  assert.match(f, /v\.medio_pago is not distinct from 'efectivo'/);
  assert.match(f, /v\.expira_en is not null and v\.expira_en <= now\(\)/);
  assert.match(f, /if cuenta_suspendida\(auth\.uid\(\)\) then raise exception 'cuenta_suspendida'/);
  assert.match(f, /raise exception 'demasiadas_vistas'/);
  // Solo el QR aprobado del mismo dueño, y cada vista queda anotada
  assert.match(f, /x\.dueno_id = v_dueno/);
  assert.match(f, /q\.estado <> 'aprobado' then raise exception 'qr_no_disponible'/);
  assert.match(f, /insert into qr_vistas/);
  assert.match(f, /interval '10 minutes'/);
  // La imagen del panel: solo su dueño o el admin
  assert.match(funcion("qr_pago_imagen"), /es_admin\(\)\s+or \(es_dueno\(\) and exists \(select 1 from qr_pagos q where q\.id = p_id and q\.dueno_id = auth\.uid\(\)\)\)/);
});

test("la reserva ya no entrega el QR: solo si hay uno aprobado", () => {
  const f = funcion("obtener_reserva");
  assert.match(f, /case when x\.parte then medios_para_jugador\(c\.medios_pago, c\.dueno_id\) end/);
  assert.doesNotMatch(f, /then c\.medios_pago end/);
  const m = funcion("medios_para_jugador");
  assert.match(m, /\(p - 'qr'\)/);
  assert.match(m, /q\.estado = 'aprobado'/);
  assert.match(m, /q\.dueno_id = p_dueno/);
});

test("medios de pago: el QR tiene que ser de ese mismo dueño y no rechazado", () => {
  const f = funcion("validar_fotos_y_pagos");
  assert.match(f, /security definer/);
  assert.match(f, /q\.dueno_id = new\.dueno_id/);
  assert.match(f, /q\.estado in \('pendiente', 'aprobado'\)/);
  // Los QR antiguos (enlace público) se quitan
  assert.match(sql, /set medios_pago = medios_pago - 'qr'/);
});

test("las funciones del admin revisan que sea admin antes de todo; nadie revisa su propio QR", () => {
  for (const nombre of ["admin_qr_pagos", "admin_revisar_qr"]) {
    const cuerpo = funcion(nombre);
    const inicio = cuerpo.slice(cuerpo.indexOf("begin"));
    assert.match(inicio, /^begin\s+if not es_admin\(\) then raise exception 'sin_permiso'; end if;/, `${nombre} no revisa primero`);
  }
  const r = funcion("admin_revisar_qr");
  assert.match(r, /if q\.dueno_id = auth\.uid\(\) then raise exception 'no_propio'/);
  assert.match(r, /v_motivo := texto_limpio\(p_motivo\)/);
  assert.match(r, /if v_motivo is null then raise exception 'falta_motivo'/);
});
