// Ayudas de la prueba en navegador (e2e/app-completa.spec.ts). Solo corre en la CI:
// un Supabase vacío dentro de GitHub, nunca testfut ni producción.
import type { Page, TestInfo } from "@playwright/test";
import { crc16 } from "../src/lib/qrPago";

export const MAILPIT = process.env.MAILPIT_URL ?? "http://127.0.0.1:54324";

/** Una variable que deja scripts/ci/app-completa.sh (sembrar). Sin ella la prueba no tiene sentido. */
export function variable(nombre: string): string {
  const v = process.env[nombre];
  if (!v) throw new Error(`Falta ${nombre}: la deja "bash scripts/ci/app-completa.sh sembrar".`);
  return v;
}

/** Vacía el buzón de prueba (Mailpit) antes de pedir un correo nuevo. */
export async function vaciarCorreos(): Promise<void> {
  await fetch(`${MAILPIT}/api/v1/messages`, { method: "DELETE" });
}

type Mensaje = { ID: string; Subject: string; To: { Address: string }[] };

/** El código de 6 dígitos del último correo que llegó a esa dirección (espera hasta 60 s). */
export async function codigoDelCorreo(correo: string): Promise<string> {
  const destino = correo.toLowerCase();
  for (let i = 0; i < 60; i++) {
    const r = await fetch(`${MAILPIT}/api/v1/messages?limit=20`);
    if (r.ok) {
      const { messages } = (await r.json()) as { messages: Mensaje[] | null };
      const m = (messages ?? []).find((x) => x.To?.some((t) => t.Address.toLowerCase() === destino));
      if (m) {
        // El asunto lo trae (lo pone app-completa.sh); si no, se busca en el cuerpo
        const enAsunto = m.Subject.match(/\b(\d{6})\b/);
        if (enAsunto) return enAsunto[1];
        const d = (await (await fetch(`${MAILPIT}/api/v1/message/${m.ID}`)).json()) as { Text?: string; HTML?: string };
        const texto = `${d.Text ?? ""} ${(d.HTML ?? "").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ")}`;
        const enCuerpo = texto.match(/(?:^|\s)(\d{6})(?:\s|$)/);
        if (enCuerpo) return enCuerpo[1];
        throw new Error(`El correo "${m.Subject}" no trae un código de 6 dígitos.`);
      }
    }
    await new Promise((ok) => setTimeout(ok, 1000));
  }
  throw new Error(`No llegó ningún correo a ${correo} en 60 segundos.`);
}

/** Un QR de pago EMVCo de prueba (Yape/Plin usan este formato), con su código de control. */
export function qrDePago(comercio: string): string {
  const campo = (id: string, valor: string) => `${id}${String(valor.length).padStart(2, "0")}${valor}`;
  const cuenta = campo("00", "PE.EASYFUT.E2E") + campo("01", comercio);
  const sinCrc =
    campo("00", "01") +
    campo("01", "11") +
    campo("26", cuenta) +
    campo("52", "4829") +
    campo("53", "604") +
    campo("58", "PE") +
    campo("59", "EASYFUT E2E") +
    campo("60", "LIMA") +
    "6304";
  return sinCrc + crc16(sinCrc);
}

/** PNG con un QR que dice ese texto (como la captura que sube el dueño). */
export async function pngDeQr(texto: string): Promise<Buffer> {
  // Se instala solo en la CI (npm install --no-save): no está en package.json
  const QRCode = (await import("qrcode")).default as { toBuffer(t: string, o: object): Promise<Buffer> };
  return QRCode.toBuffer(texto, { type: "png", width: 480, margin: 4, errorCorrectionLevel: "M" });
}

/** Correo, celular y contraseña nuevos para el jugador de esta corrida. */
export function jugadorNuevo() {
  const n = `${Date.now()}`.slice(-8);
  return {
    nombre: "Jugador E2E",
    correo: `jugador-${n}@easyfut.test`,
    celular: `9${n}`,
    clave: `E2e-${Math.random().toString(36).slice(2)}-${n}`,
  };
}

/** Lo que había en cada pantalla cuando algo falló: sale como error en GitHub (Annotations). */
export async function contarPantallas(paginas: Record<string, Page | undefined>, info: TestInfo): Promise<void> {
  for (const [quien, pagina] of Object.entries(paginas)) {
    if (!pagina || pagina.isClosed()) continue;
    let texto = "";
    try {
      texto = (await pagina.locator("body").innerText({ timeout: 3000 })).replace(/\s+/g, " ").trim();
    } catch {
      texto = "(no se pudo leer la pantalla)";
    }
    const mensaje = `${pagina.url()} | ${texto.slice(0, 700)}`.replace(/%/g, "%25").replace(/\r?\n/g, "%0A");
    console.log(`::error title=${info.title} · pantalla de ${quien}::${mensaje}`);
    try {
      await info.attach(`pantalla-${quien}`, { body: await pagina.screenshot({ fullPage: true }), contentType: "image/png" });
    } catch {
      // sin captura
    }
  }
}
