// Prueba en navegador de la app completa (docs/ci-cd.md). Solo corre en la CI, contra un
// Supabase vacío dentro de GitHub: scripts/ci/app-completa.sh lo prepara y la lanza.
// Playwright y qrcode se instalan ahí con "npm install --no-save" (no están en package.json).
import { defineConfig, devices } from "@playwright/test";

const PUERTO = 3000;
const URL_APP = `http://localhost:${PUERTO}`;

export default defineConfig({
  testDir: ".",
  // Un solo recorrido, en orden: cada paso usa lo que dejó el anterior
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 180_000,
  expect: { timeout: 25_000 },
  outputDir: "../test-results",
  reporter: [
    ["list"],
    ["github"],
    ["html", { open: "never", outputFolder: "../playwright-report" }],
    ["json", { outputFile: "../e2e-resultados.json" }],
  ],
  use: {
    ...devices["Desktop Chrome"],
    // Del tamaño de un celular: así la usan los jugadores
    viewport: { width: 430, height: 900 },
    baseURL: URL_APP,
    locale: "es-PE",
    timezoneId: "America/Lima",
    actionTimeout: 25_000,
    navigationTimeout: 60_000,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
  },
  // La app ya compilada (npm run build) con la dirección y la clave pública del Supabase local
  webServer: {
    command: `npm start -- -p ${PUERTO}`,
    cwd: "..",
    url: URL_APP,
    timeout: 120_000,
    reuseExistingServer: false,
    stdout: "ignore",
    stderr: "pipe",
    env: { TZ: "America/Lima" },
  },
});
