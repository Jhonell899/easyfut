// Pruebas de las sanciones (migración 044 y src/lib/sanciones.ts).
// Revisan los textos y que la migración siga las reglas de seguridad de EasyFut.
// Correr con: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  ERRORES_SANCION,
  MOTIVOS_SANCION,
  PLAZOS,
  errorSancion,
  falta044,
  motivoDesdeReporte,
  textoHasta,
  textoMotivo,
} from "../src/lib/sanciones.ts";
import { ERRORES_PARTIDO } from "../src/lib/partidos.ts";

const sql = readFileSync(new URL("../supabase/migraciones/044_sanciones.sql", import.meta.url), "utf8");
const espejo = readFileSync(new URL("../supabase/migrations/044_sanciones.sql", import.meta.url), "utf8");

const funciones = [...sql.matchAll(/create (?:or replace )?function (\w+)\(([\s\S]*?)\$\$;/g)].map((m) => ({
  nombre: m[1],
  cuerpo: m[0],
}));
const funcion = (nombre: string) => {
  const f = funciones.find((x) => x.nombre === nombre);
  assert.ok(f, `existe ${nombre}`);
  return f!.cuerpo;
};

test("la copia en supabase/migrations es idéntica", () => {
  assert.equal(espejo, sql);
});

test("cada error del admin tiene un texto; los del jugador ya lo tenían", () => {
  for (const f of funciones) {
    const errores = [...f.cuerpo.matchAll(/raise exception '([a-z_]+)'/g)].map((m) => m[1]);
    for (const e of errores) {
      // apuntarme_partido es de la 043 y la ve el jugador; cuenta_suspendida también es del jugador
      const textos = f.nombre === "apuntarme_partido" || e === "cuenta_suspendida" ? ERRORES_PARTIDO : ERRORES_SANCION;
      assert.ok(textos[e], `${f.nombre}: falta el texto de ${e}`);
    }
  }
  // Los motivos de la base son los de la pantalla
  const motivos = sql.match(/motivo in \(([^)]*)\)/)![1].match(/'(\w+)'/g)!.map((m) => m.slice(1, -1));
  assert.deepEqual(motivos, MOTIVOS_SANCION.map((m) => m.clave));
});

test("las pantallas de chats y canchas explican la suspensión", () => {
  const chat = readFileSync(new URL("../src/components/ChatReserva.tsx", import.meta.url), "utf8");
  const rentador = readFileSync(new URL("../src/lib/rentador.ts", import.meta.url), "utf8");
  assert.match(chat, /cuenta_suspendida:/);
  assert.match(rentador, /cuenta_suspendida/);
});

test("textos de las sanciones", () => {
  assert.equal(errorSancion("P0001: cuenta_no_existe"), ERRORES_SANCION.cuenta_no_existe);
  assert.equal(errorSancion("no_a_admin"), ERRORES_SANCION.no_a_admin);
  assert.equal(errorSancion("Could not find the function public.admin_sancionar in the schema cache"), "Falta ejecutar la migración 044 en Supabase.");
  assert.match(errorSancion('relation "x" violates something'), /No se pudo/);
  assert.ok(falta044("function admin_sanciones does not exist"));
  assert.equal(textoHasta(null), "sin fecha de fin");
  assert.match(textoHasta("2026-12-11T20:00:00Z"), /^hasta el .*11.*15:00/);
  assert.equal(textoMotivo("estafa"), "Estafa / pide plata por fuera");
  assert.equal(motivoDesdeReporte("acoso"), "acoso");
  assert.equal(motivoDesdeReporte("otro"), "otro");
  assert.equal(motivoDesdeReporte("raro"), "otro");
  // Los plazos de la pantalla caben en la base (1 a 365 días o sin fecha)
  for (const p of PLAZOS) assert.ok(p.dias === null || (p.dias >= 1 && p.dias <= 365));
});

// ---------------------------------------------------------------- Seguridad de la 044
test("sin SQL dinámico: nada de lo que se escribe se ejecuta", () => {
  assert.deepEqual([...sql.matchAll(/\bexecute\s+(?!on\s+function|function)/gi)].map((m) => m[0]), []);
  assert.doesNotMatch(sql, /\bformat\s*\(/i);
});

test("cada función fija su search_path y se le quita el permiso público", () => {
  assert.ok(funciones.length >= 15, `se leyeron ${funciones.length} funciones`);
  for (const f of funciones) {
    if (/security definer/.test(f.cuerpo)) assert.match(f.cuerpo, /set search_path = public/, `${f.nombre} sin search_path`);
    assert.match(sql, new RegExp(`revoke execute on function ${f.nombre}\\([^)]*\\) from public`), `${f.nombre} sin revoke`);
  }
});

test("las piezas internas no las llama nadie desde la app", () => {
  for (const nombre of [
    "sancion_poner",
    "sancion_quitar",
    "vencer_suspensiones",
    "cuenta_suspendida",
    "rechazar_cuenta_suspendida",
    "rechazar_mensaje_chat_suspendido",
    "rechazar_mensaje_partido_suspendido",
    "rechazar_cancha_suspendida",
  ]) {
    assert.match(sql, new RegExp(`revoke execute on function ${nombre}\\([^)]*\\) from public, anon, authenticated`), `${nombre} sin revoke`);
    assert.doesNotMatch(sql, new RegExp(`grant execute on function ${nombre}\\(`), `${nombre} no debe tener grant`);
  }
});

test("las funciones del admin revisan que sea admin antes de todo", () => {
  for (const nombre of [
    "admin_sancionar",
    "admin_levantar_sancion",
    "admin_suspender_cuenta",
    "admin_sanciones",
    "admin_resumen_sanciones",
    "admin_clientes",
    "admin_dias_cuadre",
  ]) {
    const cuerpo = funcion(nombre);
    const inicio = cuerpo.slice(cuerpo.indexOf("begin"));
    assert.match(inicio, /^begin\s+if not es_admin\(\) then raise exception 'sin_permiso'; end if;/, `${nombre} no revisa primero`);
  }
});

test("sin cuenta no se usa nada; con cuenta solo lo propio", () => {
  assert.doesNotMatch(sql, /to anon/);
  const conCuenta = [...sql.matchAll(/grant execute on function (\w+)\([^)]*\) to authenticated/g)].map((m) => m[1]).sort();
  assert.deepEqual(conCuenta, [
    "admin_clientes",
    "admin_dias_cuadre",
    "admin_levantar_sancion",
    "admin_resumen_sanciones",
    "admin_sancionar",
    "admin_sanciones",
    "admin_suspender_cuenta",
    "apuntarme_partido",
    "mi_sancion",
  ]);
  // mi_sancion: solo la propia, sin el detalle interno ni quién la puso
  const mia = funcion("mi_sancion");
  assert.match(mia, /s\.usuario_id = auth\.uid\(\)/);
  assert.doesNotMatch(mia.match(/returns table \(([\s\S]*?)\)/)![1], /detalle|creada_por|celular|correo/);
});

test("la tabla de sanciones no se lee ni se escribe directo", () => {
  assert.match(sql, /alter table sanciones enable row level security/);
  assert.match(sql, /revoke all on sanciones from anon, authenticated/);
  assert.doesNotMatch(sql, /grant \w+ on sanciones/);
  // Una sola activa por cuenta
  assert.match(sql, /create unique index if not exists sanciones_una_activa on sanciones \(usuario_id\) where levantada_en is null/);
});

test("todo lo que escribe el admin pasa por texto_limpio", () => {
  assert.match(funcion("sancion_poner"), /texto_limpio\(p_detalle\)/);
  assert.match(funcion("admin_levantar_sancion"), /texto_limpio\(p_nota\)/);
});

test("la suspensión se mira con su plazo donde se reserva, escribe, se apunta o publica", () => {
  assert.match(funcion("rechazar_cuenta_suspendida"), /cuenta_suspendida\(new\.cliente_id\)/);
  assert.match(funcion("rechazar_mensaje_chat_suspendido"), /cuenta_suspendida\(new\.autor_id\)/);
  assert.match(funcion("rechazar_mensaje_partido_suspendido"), /cuenta_suspendida\(v_autor\)/);
  assert.match(funcion("apuntarme_partido"), /if cuenta_suspendida\(auth\.uid\(\)\) then raise exception 'cuenta_suspendida'/);
  assert.match(funcion("rechazar_cancha_suspendida"), /suspendida_hasta is null or u\.suspendida_hasta > now\(\)/);
  for (const t of ["on mensajes_chat", "on mensajes_partido", "or update of activa on canchas"]) {
    assert.match(sql, new RegExp(`create trigger \\w+ before insert ${t}`), `falta el trigger ${t}`);
  }
});

test("desde un reporte solo se sanciona a alguien de ese chat", () => {
  const f = funcion("admin_sancionar");
  assert.match(f, /v_uid in \(c\.dueno_id, c\.cliente_id\)/);
  assert.match(f, /v_uid in \(c\.jugador1_id, c\.jugador2_id\)/);
  assert.match(f, /raise exception 'no_es_del_reporte'/);
  // Busca la cuenta por el correo exacto (sin comodines)
  assert.match(f, /lower\(au\.email\) = lower\(btrim\(coalesce\(p_correo, ''\)\)\)/);
  assert.doesNotMatch(f, /au\.email\s+i?like/i);
});
