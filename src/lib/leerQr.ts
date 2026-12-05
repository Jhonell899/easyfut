// Leer, recortar y revisar un QR de pago en el navegador (migración 045).
// jsQR se carga solo al subir o ver un QR. Nada de esto reemplaza a la base: la base
// vuelve a revisar todo al subir y decide quién lo ve; esto evita subir algo que no sirve
// y revisa que lo que llega para mostrar diga lo mismo que se aprobó.

import { LIMITES_QR, formatoQr, medidasValidas, pngMedidas, type FormatoQr } from "./qrPago";

/** Error con la clave de ERRORES_QR como mensaje. */
export class ErrorQr extends Error {}

type Lectura = { data: string; location: Record<string, { x: number; y: number }> };

async function leerEn(fuente: CanvasImageSource, ancho: number, alto: number): Promise<Lectura | null> {
  const jsQR = (await import("jsqr")).default;
  const c = document.createElement("canvas");
  c.width = ancho;
  c.height = alto;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, ancho, alto);
  ctx.drawImage(fuente, 0, 0, ancho, alto);
  const { data } = ctx.getImageData(0, 0, ancho, alto);
  return jsQR(data, ancho, alto, { inversionAttempts: "attemptBoth" }) as Lectura | null;
}

function aBase64(blob: Blob): Promise<string> {
  return new Promise((ok, mal) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).split(",")[1] ?? "");
    r.onerror = () => mal(new ErrorQr("qr_invalido"));
    r.readAsDataURL(blob);
  });
}

export type QrPreparado = { base64: string; contenido: string; formato: FormatoQr };

/**
 * De la captura que elige el dueño a lo que se sube: lee el QR, revisa lo que dice (sin
 * enlaces), recorta solo el código con su margen blanco, lo dibuja de nuevo en un PNG
 * limpio (sin datos de la foto ni nada escondido) y confirma que se sigue leyendo igual.
 */
export async function prepararQr(archivo: File): Promise<QrPreparado> {
  if (!archivo.type.startsWith("image/") || /svg|gif/i.test(archivo.type)) throw new ErrorQr("qr_invalido");
  if (archivo.size > LIMITES_QR.maxBytesOriginal) throw new ErrorQr("qr_muy_grande");

  let foto: ImageBitmap;
  try {
    foto = await createImageBitmap(archivo);
  } catch {
    throw new ErrorQr("qr_invalido");
  }
  try {
    if (
      foto.width < LIMITES_QR.minLado ||
      foto.height < LIMITES_QR.minLado ||
      foto.width * foto.height > LIMITES_QR.maxPixelesOriginal
    )
      throw new ErrorQr("qr_medidas");

    // 1. Leer el QR en una copia de hasta 1600 px
    const escala = Math.min(1, 1600 / Math.max(foto.width, foto.height));
    const codigo = await leerEn(foto, Math.round(foto.width * escala), Math.round(foto.height * escala));
    if (!codigo) throw new ErrorQr("no_es_qr");
    const contenido = codigo.data.trim();
    const formato = formatoQr(contenido);
    if (formato === "enlace") throw new ErrorQr("qr_con_enlace");
    if (!formato) throw new ErrorQr("qr_contenido_invalido");

    // 2. Solo el QR, con un margen blanco alrededor (en medidas de la foto original)
    const esquinas = ["topLeftCorner", "topRightCorner", "bottomLeftCorner", "bottomRightCorner"].map(
      (k) => codigo.location[k]
    );
    const xs = esquinas.map((p) => p.x);
    const ys = esquinas.map((p) => p.y);
    const lado = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
    const mitad = lado / 2 + lado * 0.12;
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
    const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    const sx = (cx - mitad) / escala;
    const sy = (cy - mitad) / escala;
    const sl = (2 * mitad) / escala;

    // 3. Un PNG cuadrado de 320 a 1000 px; si pesa mucho, se achica y se vuelve a probar
    let salida = Math.round(Math.min(1000, Math.max(320, sl)));
    while (salida >= LIMITES_QR.minLado) {
      const c = document.createElement("canvas");
      c.width = salida;
      c.height = salida;
      const ctx = c.getContext("2d");
      if (!ctx) throw new ErrorQr("qr_invalido");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, salida, salida);
      // Al agrandar, sin suavizar: los cuadritos quedan nítidos
      ctx.imageSmoothingEnabled = sl >= salida;
      ctx.drawImage(foto, sx, sy, sl, sl, 0, 0, salida, salida);

      // 4. Lo que se guarda tiene que decir exactamente lo mismo
      const otra = await leerEn(c, salida, salida);
      if (!otra || otra.data.trim() !== contenido) throw new ErrorQr("no_es_qr");

      const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, "image/png"));
      if (!blob) throw new ErrorQr("qr_invalido");
      if (blob.size <= LIMITES_QR.maxBytes) {
        const medidas = pngMedidas(new Uint8Array(await blob.arrayBuffer()));
        if (!medidas || !medidasValidas(medidas[0], medidas[1])) throw new ErrorQr("qr_medidas");
        return { base64: await aBase64(blob), contenido, formato };
      }
      salida = Math.round(salida * 0.75);
    }
    throw new ErrorQr("qr_muy_grande");
  } finally {
    foto.close();
  }
}

/**
 * Revisa en el navegador un QR que llega de la base antes de mostrarlo: que sea un PNG
 * completo, que se lea, que diga lo mismo que se aprobó y que no lleve a ningún enlace.
 * Si todo está bien, devuelve la imagen como Blob (para mostrarla sin ningún enlace web).
 */
export async function revisarQr(base64: string, esperado: string): Promise<Blob | null> {
  try {
    const bytes = Uint8Array.from(atob(base64.replace(/\s/g, "")), (c) => c.charCodeAt(0));
    if (!pngMedidas(bytes)) return null;
    const blob = new Blob([bytes], { type: "image/png" });
    const img = await createImageBitmap(blob);
    try {
      const r = await leerEn(img, img.width, img.height);
      const leido = r?.data.trim() ?? "";
      const formato = formatoQr(leido);
      if (!r || leido !== esperado.trim() || !formato || formato === "enlace") return null;
    } finally {
      img.close();
    }
    return blob;
  } catch {
    return null;
  }
}
