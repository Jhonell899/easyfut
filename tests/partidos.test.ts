// Pruebas de «Falta un jugador» (migración 043 y src/lib/partidos.ts).
// Revisan los textos de error y que la migración siga las reglas de seguridad de EasyFut.
// Correr con: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ERRORES_PARTIDO, errorPartido, estadoCupo, falta043, textoFaltan } from "../src/lib/partidos.ts";

const sql = readFileSync(new URL("../supabase/migraciones/043_buscan_jugador.sql", import.meta.url), "utf8");
const espejo = readFileSync(new URL("../supabase/migrations/043_buscan_jugador.sql", import.meta.url), "utf8");
// Lo nuevo de la 043 (sin la admin_actividad, que viene de la 042)
const nuevo = sql.slice(0, sql.indexOf("create or replace function public.admin_actividad("));

test("la copia en supabase/migrations es idéntica", () => {
  assert.equal(espejo, sql);
});

test("cada error de la 043 tiene un texto para el usuario", () => {
  const errores = new Set([...nuevo.matchAll(/raise exception '([a-z_]+)'/g)].map((m) => m[1]));
  assert.ok(errores.size > 15, "se leyeron los errores");
  for (const e of errores) assert.ok(ERRORES_PARTIDO[e], `falta el texto de ${e}`);
});

test("los errores se traducen; lo desconocido no muestra el error técnico", () => {
  assert.equal(errorPartido("alerta_completa"), ERRORES_PARTIDO.alerta_completa);
  assert.equal(errorPartido("P0001: ya_apuntado"), ERRORES_PARTIDO.ya_apuntado);
  // "sin_celular" no se confunde con "celular_sin_verificar"
  assert.equal(errorPartido("celular_sin_verificar"), ERRORES_PARTIDO.celular_sin_verificar);
  assert.equal(errorPartido("muy_rapido", { muy_rapido: "Espera" }), "Espera");
  assert.equal(errorPartido("permission denied for function apuntarme_partido"), ERRORES_PARTIDO.requiere_cuenta);
  assert.match(errorPartido('relation "x" violates something'), /No se pudo/);
  assert.ok(falta043("Could not find the function public.partidos_buscan_jugador in the schema cache"));
});

test("textos de cupos", () => {
  assert.equal(textoFaltan(1), "Falta 1 jugador");
  assert.equal(textoFaltan(3), "Faltan 3 jugadores");
  assert.equal(estadoCupo({ estado: "abierto", cerrado_por: null, cupo_libre: false }).texto, "Chat abierto");
  assert.equal(estadoCupo({ estado: "cerrado", cerrado_por: "dueno", cupo_libre: false }).texto, "Chat cerrado");
  assert.equal(estadoCupo({ estado: "cerrado", cerrado_por: "admin", cupo_libre: false }).texto, "Cerrado por EasyFut");
  assert.equal(estadoCupo({ estado: "cerrado", cerrado_por: "dueno", cupo_libre: true }).texto, "Cupo liberado");
});

// ---------------------------------------------------------------- Seguridad de la 043
const funciones = [...nuevo.matchAll(/create or replace function (\w+)\(([\s\S]*?)\$\$;/g)].map((m) => ({
  nombre: m[1],
  cuerpo: m[0],
}));

test("sin SQL dinámico: nada de lo que se escribe se ejecuta", () => {
  // "execute" solo aparece en "grant/revoke execute on function"
  assert.deepEqual([...sql.matchAll(/\bexecute\s+(?!on\s+function)/gi)].map((m) => m[0]), []);
  assert.doesNotMatch(sql, /\bformat\s*\(/i);
});

test("cada función nueva fija su search_path y se le quita el permiso público", () => {
  assert.ok(funciones.length >= 20, `se leyeron ${funciones.length} funciones`);
  for (const f of funciones) {
    if (/security definer/.test(f.cuerpo)) assert.match(f.cuerpo, /set search_path = public/, `${f.nombre} sin search_path`);
    assert.match(nuevo, new RegExp(`revoke execute on function ${f.nombre}\\([^)]*\\) from public`), `${f.nombre} sin revoke`);
  }
});

test("las funciones de dueño, jugador y admin revisan quién llama", () => {
  const revisa: Record<string, RegExp> = {
    poner_alerta_jugador: /es_dueno\(\)/,
    dejar_de_buscar_jugador: /alerta_es_mia\(/,
    cerrar_chat_partido: /alerta_es_mia\(/,
    liberar_cupo_partido: /alerta_es_mia\(/,
    alerta_de_reserva: /es_dueno\(\)/,
    apuntarme_partido: /auth\.uid\(\) is null/,
    datos_chat_partido: /auth\.uid\(\) in \(c\.jugador1_id, c\.jugador2_id\)/,
    enviar_mensaje_partido: /else raise exception 'sin_permiso'/,
    reportar_chat_partido: /es_participante_partido\(/,
    admin_reportes_partido: /es_admin\(\)/,
    admin_mensajes_partido: /es_admin\(\)/,
    admin_revisar_reporte_partido: /es_admin\(\)/,
  };
  for (const [nombre, patron] of Object.entries(revisa)) {
    const f = funciones.find((x) => x.nombre === nombre);
    assert.ok(f, `existe ${nombre}`);
    assert.match(f.cuerpo, patron, `${nombre} no revisa quién llama`);
  }
  // El admin solo lee un chat que alguien reportó
  assert.match(funciones.find((x) => x.nombre === "admin_mensajes_partido")!.cuerpo, /sin_reporte/);
});

test("las tablas nuevas no se leen ni se escriben directo", () => {
  const tablas = [...nuevo.matchAll(/create table if not exists (\w+)/g)].map((m) => m[1]);
  assert.deepEqual(tablas, ["alertas_jugador", "chats_partido", "mensajes_partido", "reportes_partido"]);
  for (const t of tablas) {
    assert.match(nuevo, new RegExp(`alter table ${t} enable row level security`), `${t} sin RLS`);
    assert.match(nuevo, new RegExp(`revoke all on ${t} from anon, authenticated`), `${t} sin revoke`);
  }
  // Lo único directo: LEER los mensajes del propio chat
  assert.deepEqual([...nuevo.matchAll(/grant (\w+) on (\w+) to/g)].map((m) => `${m[1]} ${m[2]}`), ["select mensajes_partido"]);
  assert.match(nuevo, /using \(es_participante_partido\(chat_id\)\)/);
});

test("sin cuenta solo se puede VER la lista de partidos", () => {
  const anon = [...nuevo.matchAll(/grant execute on function (\w+)\([^)]*\) to anon/g)].map((m) => m[1]);
  assert.deepEqual(anon, ["partidos_buscan_jugador"]);
});

test("la lista y el chat no devuelven datos privados", () => {
  const privado = /celular|email|correo|codigo|apellido|cliente_id|jugador_id|jugador1_id|jugador2_id|dueno_id/;
  for (const nombre of ["partidos_buscan_jugador", "datos_chat_partido", "mis_chats_partido"]) {
    const f = funciones.find((x) => x.nombre === nombre)!;
    const columnas = f.cuerpo.match(/returns table \(([\s\S]*?)\)\s*language/)![1];
    assert.doesNotMatch(columnas, privado, `${nombre} devuelve algo privado`);
  }
  // Del otro jugador solo el primer nombre
  for (const nombre of ["datos_chat_partido", "mis_chats_partido", "alerta_de_reserva"]) {
    assert.match(funciones.find((x) => x.nombre === nombre)!.cuerpo, /primer_nombre\(/, `${nombre} sin primer_nombre`);
  }
  // Los mensajes no guardan quién escribió: solo el lado
  const mensajes = nuevo.match(/create table if not exists mensajes_partido \(([\s\S]*?)\);/)![1];
  assert.doesNotMatch(mensajes, /usuario|autor_id|jugador/);
});

test("todo el texto que escriben pasa por texto_limpio", () => {
  for (const [nombre, param] of [
    ["poner_alerta_jugador", "p_nota"],
    ["enviar_mensaje_partido", "p_texto"],
    ["reportar_chat_partido", "p_detalle"],
    ["admin_revisar_reporte_partido", "p_nota"],
  ]) {
    assert.match(funciones.find((x) => x.nombre === nombre)!.cuerpo, new RegExp(`texto_limpio\\(${param}\\)`), `${nombre}: ${param}`);
  }
});
