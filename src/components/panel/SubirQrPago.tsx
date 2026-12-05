"use client";

import { useEffect, useRef, useState } from "react";
import { supabaseNavegador } from "@/lib/sesionNavegador";
import ConfirmarClave from "@/components/panel/ConfirmarClave";
import { ESTADOS_QR, errorQr, idDeRef, refQr, type EstadoQr } from "@/lib/qrPago";
import { ErrorQr, prepararQr, revisarQr, type QrPreparado } from "@/lib/leerQr";

type Vista = { url: string | null; estado: EstadoQr; motivo: string | null };

const TONO: Record<EstadoQr, string> = {
  pendiente: "bg-amber-100 text-amber-900",
  aprobado: "bg-[#DCFCE7] text-[#166534]",
  rechazado: "bg-red-100 text-red-800",
  bloqueado: "bg-red-100 text-red-800",
};

/**
 * El QR de pago del dueño (migración 045). La app lee la captura, revisa que sea un QR de
 * pago (sin enlaces), recorta solo el código y lo sube; la base vuelve a revisar todo, pide
 * la contraseña de los últimos 10 minutos y lo deja "en revisión" hasta que EasyFut lo
 * aprueba. `valor` es "qr:<id>" (o "" sin QR); al subir otro se avisa con onCambio.
 */
export default function SubirQrPago({ valor, onCambio }: { valor: string; onCambio: (ref: string) => void }) {
  const [vista, setVista] = useState<Vista | null>(null);
  const [cargando, setCargando] = useState(false);
  const [subiendo, setSubiendo] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pideClave, setPideClave] = useState(false);
  const preparado = useRef<QrPreparado | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const id = idDeRef(valor);
  const antiguo = !!valor && !id;

  // El QR guardado: la base solo se lo entrega a su dueño (o al admin)
  useEffect(() => {
    let url: string | null = null;
    let cancelado = false;
    setVista(null);
    const supabase = supabaseNavegador();
    if (!id || !supabase) return;
    setCargando(true);
    supabase.rpc("qr_pago_imagen", { p_id: id }).then(async ({ data, error }) => {
      const fila = Array.isArray(data)
        ? (data[0] as { imagen: string; contenido: string; estado: EstadoQr; motivo: string | null } | undefined)
        : undefined;
      if (cancelado) return;
      if (error || !fila) {
        setCargando(false);
        return setError(errorQr(error?.message ?? "qr_no_existe"));
      }
      const blob = await revisarQr(fila.imagen, fila.contenido);
      if (cancelado) return;
      url = blob ? URL.createObjectURL(blob) : null;
      setVista({ url, estado: fila.estado, motivo: fila.motivo });
      setCargando(false);
    });
    return () => {
      cancelado = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [id]);

  async function enviar(qr: QrPreparado) {
    const supabase = supabaseNavegador();
    if (!supabase) return;
    setSubiendo(true);
    const { data, error } = await supabase.rpc("subir_qr_pago", { p_imagen: qr.base64, p_contenido: qr.contenido });
    setSubiendo(false);
    if (error) {
      if (/requiere_clave/.test(error.message)) {
        preparado.current = qr;
        return setPideClave(true);
      }
      return setError(errorQr(error.message));
    }
    preparado.current = null;
    setError(null);
    onCambio(refQr(String(data)));
  }

  async function elegir(archivo?: File) {
    if (input.current) input.current.value = "";
    if (!archivo) return;
    setError(null);
    setSubiendo(true);
    try {
      await enviar(await prepararQr(archivo));
    } catch (e) {
      setSubiendo(false);
      setError(errorQr(e instanceof ErrorQr ? e.message : "qr_invalido"));
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-3">
        {vista?.url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={vista.url} alt="Tu QR de pago" className="h-24 w-24 rounded-xl border border-[#E3E3E3] bg-white object-contain" />
        ) : (
          <div className="flex h-24 w-24 items-center justify-center rounded-xl border-2 border-dashed border-[#C9BFEA] p-1 text-center text-xs text-[#6B7280]">
            {cargando ? "Cargando…" : antiguo ? "QR antiguo" : "Sin QR"}
          </div>
        )}
        <div className="flex flex-col items-start gap-1">
          {vista && (
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${TONO[vista.estado]}`}>
              {ESTADOS_QR[vista.estado]}
            </span>
          )}
          <button
            type="button"
            onClick={() => input.current?.click()}
            disabled={subiendo}
            className="rounded-xl border border-[#6D28D9] px-3 py-2 text-sm font-bold text-[#6D28D9] disabled:opacity-50"
          >
            {subiendo ? "Revisando el QR…" : valor ? "Cambiar QR" : "Subir QR"}
          </button>
          {valor && (
            <button type="button" onClick={() => onCambio("")} className="text-xs text-red-700">
              Quitar
            </button>
          )}
        </div>
      </div>

      {vista?.estado === "pendiente" && (
        <p className="text-xs text-amber-900">
          EasyFut lo revisa antes de mostrarlo. Mientras tanto, tus jugadores ven tu número para pagar.
        </p>
      )}
      {(vista?.estado === "rechazado" || vista?.estado === "bloqueado") && (
        <p className="text-xs text-red-700">
          {vista.motivo ? `${vista.motivo}. ` : ""}Tus jugadores no lo ven: sube otro QR.
        </p>
      )}
      {vista && !vista.url && (
        <p className="text-xs text-red-700">No pudimos revisar la imagen de este QR. Sube otro.</p>
      )}
      {antiguo && (
        <p className="text-xs text-amber-900">Tu QR anterior ya no se muestra: vuelve a subirlo para que EasyFut lo revise.</p>
      )}
      <p className="text-xs text-[#5A5A5A]">
        Sube una captura de tu QR de Yape o Plin. Guardamos solo el código (lo recortamos), sin enlaces: EasyFut lo
        revisa y tus jugadores lo ven solo mientras pagan su reserva.
      </p>
      {error && (
        <p className="rounded-xl bg-red-50 p-2 text-xs text-red-700" role="alert">
          {error}
        </p>
      )}
      <input
        ref={input}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/heic,image/heif"
        className="hidden"
        onChange={(e) => elegir(e.target.files?.[0])}
      />

      {pideClave && (
        <ConfirmarClave
          motivo="Vas a cambiar el QR con el que te pagan tus clientes. Por seguridad, escribe tu contraseña."
          onCancelar={() => {
            setPideClave(false);
            preparado.current = null;
          }}
          onListo={() => {
            setPideClave(false);
            const qr = preparado.current;
            if (qr) void enviar(qr);
          }}
        />
      )}
    </div>
  );
}
