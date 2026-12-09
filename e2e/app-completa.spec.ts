// La app completa en un navegador de verdad (Chromium), contra un Supabase vacío dentro de
// GitHub con todas las migraciones (scripts/ci/app-completa.sh). Un solo recorrido, en orden:
//   1. Visitante: portada, cancha, páginas legales y zonas privadas cerradas
//   2. API pública: sin sesión no se ve nada privado
//   3. Jugador: crea su cuenta con el código del correo
//   4. Jugador: reserva y avisa su pago por Yape
//   5. Dueño: entra desde un dispositivo nuevo (código del correo) y confirma el pago
//   6. Dueño: un QR con enlace se rechaza; sube su QR de pago y lo guarda
//   7. Admin: entra con código y aprueba el QR
//   8. Jugador: en su reserva nueva ve el QR aprobado para pagar
import { test, expect, type Browser, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { codigoDelCorreo, contarPantallas, jugadorNuevo, pngDeQr, qrDePago, vaciarCorreos, variable } from "./ayuda";

test.describe.configure({ mode: "serial" });

const SLUG = variable("E2E_SLUG");
const CANCHA_ID = variable("E2E_CANCHA_ID");
const CANCHA = "Cancha E2E";
const YAPE_DUENO = variable("E2E_YAPE");
const DUENO = { correo: variable("E2E_DUENO_CORREO"), clave: variable("E2E_DUENO_CLAVE") };
const ADMIN = { correo: variable("E2E_ADMIN_CORREO"), clave: variable("E2E_ADMIN_CLAVE") };
const API = variable("SUPABASE_URL");
const ANON = variable("SUPABASE_ANON_KEY");
const JUGADOR = jugadorNuevo();

// Un navegador aparte para cada persona: cada uno es un "dispositivo" distinto
const ctx: Record<string, BrowserContext> = {};
const pag: Record<string, Page | undefined> = {};

async function pantalla(browser: Browser, quien: "visitante" | "jugador" | "dueno" | "admin"): Promise<Page> {
  if (!ctx[quien]) ctx[quien] = await browser.newContext();
  if (!pag[quien] || pag[quien]!.isClosed()) pag[quien] = await ctx[quien].newPage();
  return pag[quien]!;
}

test.afterEach(async ({}, info) => {
  if (info.status !== info.expectedStatus) await contarPantallas(pag, info);
});

test.afterAll(async () => {
  for (const c of Object.values(ctx)) await c.close();
});

/** Ingresar con correo y contraseña. En un dispositivo nuevo pide el código del correo. */
async function ingresar(page: Page, cuenta: { correo: string; clave: string }, destino: string) {
  await page.goto(`/ingresar?next=${encodeURIComponent(destino)}`);
  await page.locator('input[type="email"]').fill(cuenta.correo);
  await page.locator('input[type="password"]').first().fill(cuenta.clave);
  await vaciarCorreos();
  await page.getByRole("button", { name: "Ingresar", exact: true }).click();
  // Dispositivo nuevo: la base exige el código del correo antes de dejarlo entrar al panel
  const campoCodigo = page.getByLabel("Código del correo");
  await expect(campoCodigo).toBeVisible();
  await campoCodigo.fill(await codigoDelCorreo(cuenta.correo));
  await page.getByRole("button", { name: "Confirmar", exact: true }).click();
  await page.waitForURL((u) => u.pathname.startsWith(destino), { timeout: 60_000 });
}

/** En la página de la cancha: forma de pago, mañana, la primera hora libre y "Reservar". Devuelve el código. */
async function reservar(page: Page, medio: RegExp): Promise<string> {
  await page.goto(`/c/${SLUG}`);
  await expect(page.getByRole("heading", { name: "Reserva tu horario" })).toBeVisible();
  await page.getByRole("group", { name: "Forma de pago" }).getByRole("button", { name: medio }).click();

  // Mañana (hoy podría no tener horas libres, según la hora a la que corra la CI)
  const dias = page.getByRole("heading", { name: "Elige el día" }).locator("xpath=ancestor::div[2]").getByRole("button");
  await dias.nth(1).click();
  await expect(dias.nth(1)).toHaveAttribute("aria-pressed", "true");

  const horas = page.getByRole("heading", { name: "Elige la hora de inicio" }).locator("xpath=ancestor::div[2]");
  const libre = horas.locator("button:enabled").first();
  await expect(libre).toBeVisible();
  await libre.click();

  // Sus datos: el nombre y el celular vienen de su cuenta
  const nombre = page.getByLabel("Nombre y apellido");
  await expect(nombre).toBeVisible();
  if (!(await nombre.inputValue()).trim()) await nombre.fill(JUGADOR.nombre);
  const vincular = page.getByLabel(/Vincula tu celular para reservar/);
  if (await vincular.isVisible()) {
    await vincular.fill(JUGADOR.celular);
    await page.getByRole("button", { name: "Guardar en mi cuenta" }).click();
  }
  await expect(page.getByText("Celular vinculado a tu cuenta")).toBeVisible();

  const boton = page.getByRole("button", { name: "Reservar", exact: true });
  await expect(boton).toBeEnabled();
  await boton.click();
  await page.waitForURL(/\/r\/[^/?]+/, { timeout: 60_000 });
  return new URL(page.url()).pathname.split("/")[2];
}

// ---------------------------------------------------------------------------
test("1. Visitante: portada, cancha, páginas legales y zonas privadas cerradas", async ({ browser }) => {
  const page = await pantalla(browser, "visitante");

  await page.goto("/");
  await expect(page.getByText(CANCHA).first()).toBeVisible();

  const respuesta = await page.goto(`/c/${SLUG}`);
  expect(respuesta?.status()).toBe(200);
  await expect(page.getByRole("heading", { name: "Reserva tu horario" })).toBeVisible();
  // El número de Yape del dueño solo se muestra a quien ya reservó
  expect(await page.content()).not.toContain(YAPE_DUENO);

  // Sin cuenta no se reserva: pide ingresar
  const horas = page.getByRole("heading", { name: "Elige la hora de inicio" }).locator("xpath=ancestor::div[2]");
  await page.getByRole("heading", { name: "Elige el día" }).locator("xpath=ancestor::div[2]").getByRole("button").nth(1).click();
  await horas.locator("button:enabled").first().click();
  await expect(page.getByRole("link", { name: "Ingresa para reservar" })).toBeVisible();

  for (const ruta of ["/terminos", "/privacidad"]) {
    const r = await page.goto(ruta);
    expect(r?.status(), ruta).toBe(200);
    await expect(page.locator("h1").first()).toBeVisible();
  }

  // El panel del dueño y el del admin no se abren sin sesión
  for (const ruta of ["/panel", "/admin"]) {
    await page.goto(ruta);
    await expect(page, ruta).toHaveURL(/\/ingresar/);
  }

  const noExiste = await page.goto("/esta-pagina-no-existe");
  expect(noExiste?.status()).toBe(404);
});

// ---------------------------------------------------------------------------
test("2. API pública: sin sesión no se ve nada privado", async () => {
  const h = { apikey: ANON, Authorization: `Bearer ${ANON}`, "Content-Type": "application/json" };

  // Cuentas: nada (ni correos ni celulares)
  const usuarios = await fetch(`${API}/rest/v1/usuarios?select=*`, { headers: h });
  const textoUsuarios = await usuarios.text();
  expect(textoUsuarios).not.toContain(YAPE_DUENO);
  expect(textoUsuarios).not.toContain(DUENO.correo);
  if (usuarios.ok) expect(JSON.parse(textoUsuarios)).toEqual([]);

  // Los números de pago de la cancha no se leen directo (039)
  const pagos = await fetch(`${API}/rest/v1/canchas?select=medios_pago`, { headers: h });
  expect(pagos.ok, "canchas.medios_pago no debe poder leerse sin sesión").toBe(false);

  // Reservas y QR: nada
  for (const tabla of ["reservas", "qr_pagos"]) {
    const r = await fetch(`${API}/rest/v1/${tabla}?select=*`, { headers: h });
    if (r.ok) expect(await r.json(), tabla).toEqual([]);
  }

  // Funciones de admin y de dueño: rechazadas
  for (const [fn, args] of [
    ["admin_qr_pagos", { p_estado: "pendiente" }],
    ["confirmar_pago", { p_codigo: "XXXXXX" }],
    ["subir_qr_pago", { p_imagen: "", p_contenido: "" }],
  ] as const) {
    const r = await fetch(`${API}/rest/v1/rpc/${fn}`, { method: "POST", headers: h, body: JSON.stringify(args) });
    expect(r.ok, `${fn} sin sesión`).toBe(false);
  }
});

// ---------------------------------------------------------------------------
test("3. Jugador: crea su cuenta con el código del correo", async ({ browser }) => {
  const page = await pantalla(browser, "jugador");
  await page.goto(`/registro?next=${encodeURIComponent(`/c/${SLUG}`)}`);
  await page.getByLabel("Nombre y apellido").fill(JUGADOR.nombre);
  await page.getByLabel("Celular").fill(JUGADOR.celular);
  await page.locator('input[type="email"]').fill(JUGADOR.correo);
  await page.locator('input[autocomplete="new-password"]').fill(JUGADOR.clave);
  // Sin aceptar los Términos y la Privacidad el botón no se activa
  const crear = page.getByRole("button", { name: "Crear cuenta", exact: true });
  await expect(crear).toBeDisabled();
  await page.getByRole("checkbox", { name: /acepto los Términos y condiciones/ }).check();
  await vaciarCorreos();
  await crear.click();

  const campoCodigo = page.getByLabel("Código del correo");
  await expect(campoCodigo).toBeVisible();
  // Un código equivocado no entra
  await campoCodigo.fill("000000");
  await page.getByRole("button", { name: "Confirmar", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: /código/i })).toBeVisible();
  // El de verdad sí
  await campoCodigo.fill(await codigoDelCorreo(JUGADOR.correo));
  await page.getByRole("button", { name: "Confirmar", exact: true }).click();
  await expect(campoCodigo).toBeHidden({ timeout: 60_000 });
});

// ---------------------------------------------------------------------------
test("4. Jugador: reserva y avisa su pago por Yape", async ({ browser }) => {
  const page = await pantalla(browser, "jugador");
  await reservar(page, /Yape/);

  // Ya reservó: ahora sí ve a dónde pagar y el tiempo que tiene
  const yape = new RegExp(YAPE_DUENO.replace(/(\d{3})(\d{3})(\d{3})/, "$1\\s?$2\\s?$3"));
  await expect(page.getByText(yape).first()).toBeVisible();
  await expect(page.getByRole("timer")).toBeVisible();

  const titular = page.getByRole("checkbox", { name: /el nombre que apareció fue/ });
  if (await titular.isVisible()) await titular.check();
  await page.getByLabel(/Número de operación/).fill("12345678");
  await page.getByRole("button", { name: "Ya pagué · Avisar al dueño" }).click();
  await expect(page.getByText("Esperando que el dueño confirme tu pago")).toBeVisible();
});

// ---------------------------------------------------------------------------
test("5. Dueño: entra con código en un dispositivo nuevo y confirma el pago", async ({ browser }) => {
  const page = await pantalla(browser, "dueno");
  await ingresar(page, DUENO, "/panel");

  const meLlego = page.getByRole("button", { name: "Sí me llegó", exact: true }).first();
  await expect(meLlego).toBeVisible();
  await meLlego.click();
  await page.getByRole("button", { name: "Sí, me llegó · Confirmar" }).click();
  await expect(page.getByRole("button", { name: "Sí me llegó", exact: true })).toHaveCount(0);

  // El jugador lo ve confirmado (en vivo o al recargar)
  const jugador = await pantalla(browser, "jugador");
  await jugador.reload();
  await expect(jugador.getByText("¡Listo! El dueño confirmó tu pago.")).toBeVisible();

  // Y aparece en sus reservas
  await jugador.goto("/reservas");
  await expect(jugador.getByText(CANCHA).first()).toBeVisible();
});

/**
 * Cambiar a dónde llega el dinero pide la contraseña si no es reciente (requiere_clave): si sale
 * el aviso, la escribe y confirma. Luego tiene que verse `listo` (y no un error de permiso).
 */
async function siPideClave(page: Page, listo: Locator, clave: string) {
  const dialogo = page.getByRole("heading", { name: "Confirma con tu contraseña" });
  await expect(listo.or(dialogo).first()).toBeVisible();
  if (await dialogo.isVisible()) {
    await page.getByLabel("Contraseña de tu cuenta").fill(clave);
    await page.getByRole("button", { name: "Confirmar y guardar" }).click();
    await expect(dialogo).toBeHidden();
  }
  await expect(listo).toBeVisible();
}

// ---------------------------------------------------------------------------
test("6. Dueño: un QR con enlace se rechaza; sube su QR de pago y lo guarda", async ({ browser }) => {
  const page = await pantalla(browser, "dueno");
  await page.goto(`/panel/c/${CANCHA_ID}`);
  await page.getByRole("tab", { name: "Pagos" }).click();
  const archivo = page.locator('input[type="file"][accept*="image/heic"]');

  // Un QR que abre una página no es un pago
  await archivo.setInputFiles({ name: "enlace.png", mimeType: "image/png", buffer: await pngDeQr("https://pagar-aqui.example.com/yape") });
  await expect(page.getByRole("alert").filter({ hasText: "no a un pago" })).toBeVisible();

  // El QR de cobro (EMVCo, como el de Yape o Plin)
  // Entró con el código del correo (sin contraseña en esta sesión): la base pide la contraseña
  await archivo.setInputFiles({ name: "qr-yape.png", mimeType: "image/png", buffer: await pngDeQr(qrDePago(YAPE_DUENO)) });
  await siPideClave(page, page.getByText("En revisión por EasyFut"), DUENO.clave);
  await expect(page.getByRole("img", { name: "Tu QR de pago" })).toBeVisible();

  await page.getByRole("button", { name: "Guardar cambios" }).click();
  await siPideClave(page, page.getByText("Cambios guardados."), DUENO.clave);
});

// ---------------------------------------------------------------------------
test("7. Admin: entra con código y aprueba el QR", async ({ browser }) => {
  const page = await pantalla(browser, "admin");
  await ingresar(page, ADMIN, "/admin");

  await page.getByRole("button", { name: /1 QR de pago por aprobar/ }).click();
  await page.getByRole("button", { name: "Aprobar", exact: true }).first().click();
  await page.locator("dialog[open]").getByRole("button", { name: "Aprobar", exact: true }).click();
  await expect(page.getByText("No hay QR en esta lista.")).toBeVisible();
});

// ---------------------------------------------------------------------------
test("8. Jugador: en su reserva nueva ve el QR aprobado para pagar", async ({ browser }) => {
  const page = await pantalla(browser, "jugador");
  await reservar(page, /Yape/);

  await page.getByRole("button", { name: "Ver QR para pagar" }).click();
  const qr = page.getByRole("img", { name: "QR para pagar" });
  await expect(qr).toBeVisible();
  expect(await qr.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(100);
});
