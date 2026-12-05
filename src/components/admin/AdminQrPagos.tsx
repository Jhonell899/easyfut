"use client";

import { useCallback, useEffect, useState } from "react";
import { supabaseNavegador } from "@/lib/sesionNavegador";
import { fmtFecha } from "@/lib/horario";
import { ESTADOS_QR, errorQr, type EstadoQr } from "@/lib/qrPago";
import { revisarQr } from "@/lib/leerQr";
import { useDialogo } from "@/components/ui/Dialogo";

type Fila = {
  id: string;
  dueno_id: string;
  dueno_nombre: string | null;
  dueno_correo: string | null;
  en_canchas: string | null;
  estado: EstadoQr;
  formato: "emv" | "otro";
  contenido: string;
  motivo: string | null;
  subido_en: string;
  revisado_en: string | null;
  revisado_por: string | null;
  vistas: number;
  kb: number;
};

type Filtro = EstadoQr | "todos";
const FILTROS: { clave: Filtro; texto: string }[] = [
  { clave: "pendiente", texto: "Por revisar" },
  { clave: "aprobado", texto: "Aprobados" },
  { clave: "rechazado", texto: "Rechazados" },
  { clave: "bloqueado", texto: "Bloqueados" },
  { clave: "todos", texto: "Todos" },
];

const fecha = (iso: string) =>
  fmtFecha(iso, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });

/** Imagen de un QR para el admin: la base la entrega y el navegador revisa que diga lo guardado. */
function VerQr({ fila }: { fila: Fila }) {
  const [estado, setEstado] = useState<"cerrado" | "cargando" | "ok" | "mal">("cerrado");
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => () => {
    if (url) URL.revokeObjectURL(url);
  }, [url]);

  async function abrir() {
    const supabase = supabaseNavegador();
    if (!supabase) return;
    setEstado("cargando");
    setError(null);
    const { data, error } = await supabase.rpc("qr_pago_imagen", { p_id: fila.id });
    const d = Array.isArray(data) ? (data[0] as { imagen: string; contenido: string } | undefined) : undefined;
    if (error || !d) {
      setEstado("cerrado");
      return setError(errorQr(error?.message ?? "qr_no_existe"));
    }
    const blob = await revisarQr(d.imagen, d.contenido);
    if (!blob) return setEstado("mal");
    setUrl(URL.createObjectURL(blob));
    setEstado("ok");
  }

  if (estado === "cerrado")
    return (
      <div className="flex flex-col gap-1">
        <button type="button" onClick={abrir} className="self-start text-sm font-bold text-[#6D28D9] hover:underline">
          Ver el QR
        </button>
        {error && <p className="text-xs text-red-700">{error}</p>}
      </div>
    );
  if (estado === "cargando") return <div className="h-40 w-40 animate-pulse rounded-xl bg-[#F4F4F4]" />;
  if (estado === "mal")
    return (
      <p className="rounded-xl bg-red-50 p-2 text-xs font-bold text-red-800">
        ⚠ La imagen no se lee igual que lo guardado o lleva a un enlace. No la apruebes.
      </p>
    );
  return (
    <div className="flex items-start gap-3">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={url ?? ""} alt="QR del dueño" className="h-40 w-40 rounded-xl border border-[#E3E3E3] bg-white object-contain" />
      <p className="text-xs text-[#166534]">✓ La imagen se lee y dice lo mismo que lo guardado.</p>
    </div>
  );
}

/**
 * QR de pago de los dueños (migración 045): ninguno llega a un jugador sin que un admin lo
 * apruebe. Aquí se revisan, se aprueban, se rechazan o se bloquean (con motivo).
 */
export default function AdminQrPagos() {
  const [filtro, setFiltro] = useState<Filtro>("pendiente");
  const [lista, setLista] = useState<Fila[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { confirmar, pedirTexto } = useDialogo();

  const cargar = useCallback(async () => {
    const supabase = supabaseNavegador();
    if (!supabase) return;
    const { data, error } = await supabase.rpc("admin_qr_pagos", { p_estado: filtro });
    setError(error ? errorQr(error.message) : null);
    setLista((data ?? []) as Fila[]);
  }, [filtro]);

  useEffect(() => {
    setLista(null);
    cargar();
  }, [cargar]);

  async function revisar(f: Fila, decision: "aprobar" | "rechazar" | "bloquear") {
    const supabase = supabaseNavegador();
    if (!supabase) return;
    const enviar = async (motivo: string | null) => {
      const { error } = await supabase.rpc("admin_revisar_qr", { p_id: f.id, p_decision: decision, p_motivo: motivo });
      if (error) return errorQr(error.message);
      await cargar();
    };
    if (decision === "aprobar") {
      await confirmar({
        titulo: "¿Aprobar este QR?",
        mensaje: "Los jugadores de sus canchas lo verán para pagar. Revisa que sea un QR de pago de este dueño.",
        datos: [
          { etiqueta: "Dueño", valor: f.dueno_nombre ?? "—" },
          { etiqueta: "Formato", valor: f.formato === "emv" ? "Pago EMVCo (código de control correcto)" : "Otro formato" },
        ],
        boton: "Aprobar",
        accion: () => enviar(null),
      });
    } else {
      await pedirTexto({
        titulo: decision === "rechazar" ? "Rechazar este QR" : "Bloquear este QR",
        mensaje:
          decision === "rechazar"
            ? "El dueño verá el motivo y tendrá que subir otro."
            : "Deja de mostrarse al instante a los jugadores. El dueño verá el motivo.",
        campo: { etiqueta: "Motivo", placeholder: "Ej. No es un QR de pago / no es del titular", max: 300, requerido: true },
        boton: decision === "rechazar" ? "Rechazar" : "Bloquear",
        peligro: true,
        accion: (motivo) => enviar(motivo),
      });
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="rounded-2xl bg-white p-4 text-sm text-[#5A5A5A] shadow-sm">
        Ningún QR llega a un jugador sin tu aprobación. Abre cada uno: la app revisa que la imagen diga lo mismo que lo
        guardado y que no lleve a un enlace. Apruébalo solo si es un QR de pago del dueño. Mientras tanto, los jugadores
        pagan con el número.
      </p>

      <div className="flex flex-wrap gap-2">
        {FILTROS.map((x) => (
          <button
            key={x.clave}
            type="button"
            onClick={() => setFiltro(x.clave)}
            aria-pressed={filtro === x.clave}
            className={`rounded-full px-3 py-1.5 text-sm font-bold ${
              filtro === x.clave ? "bg-[#6D28D9] text-white" : "bg-white text-[#6D28D9] shadow-sm"
            }`}
          >
            {x.texto}
          </button>
        ))}
      </div>

      {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {lista === null ? (
        <div className="h-32 animate-pulse rounded-2xl bg-white" />
      ) : lista.length === 0 ? (
        <p className="rounded-2xl bg-white p-4 text-sm text-[#5A5A5A]">No hay QR en esta lista.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {lista.map((f) => (
            <li key={f.id} className="flex flex-col gap-2 rounded-2xl bg-white p-4 text-sm shadow-sm">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-bold">{f.dueno_nombre ?? "Sin nombre"}</p>
                  <p className="text-xs text-[#5A5A5A]">{f.dueno_correo ?? "—"}</p>
                  <p className="text-xs text-[#5A5A5A]">
                    {f.en_canchas ? `En: ${f.en_canchas}` : "Todavía no está en ninguna cancha"} · subido {fecha(f.subido_en)} ·{" "}
                    {f.kb} KB · {f.vistas} {f.vistas === 1 ? "vista" : "vistas"}
                  </p>
                </div>
                <div className="flex flex-col items-end gap-1">
                  <span className="rounded-full bg-[#EDE9FE] px-2 py-0.5 text-xs font-bold text-[#6D28D9]">
                    {ESTADOS_QR[f.estado]}
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                      f.formato === "emv" ? "bg-[#DCFCE7] text-[#166534]" : "bg-amber-100 text-amber-900"
                    }`}
                  >
                    {f.formato === "emv" ? "✓ Pago EMVCo" : "⚠ Otro formato: revisa bien"}
                  </span>
                </div>
              </div>

              <p className="break-all rounded-lg bg-[#F4F4F4] p-2 font-mono text-[11px] text-[#374151]">{f.contenido}</p>
              {f.motivo && <p className="text-xs text-red-700">Motivo: {f.motivo}</p>}
              {f.revisado_en && (
                <p className="text-xs text-[#6B7280]">
                  Revisado {fecha(f.revisado_en)}
                  {f.revisado_por ? ` por ${f.revisado_por}` : ""}
                </p>
              )}

              <VerQr fila={f} />

              <div className="flex flex-wrap gap-2">
                {(f.estado === "pendiente" || f.estado === "bloqueado") && (
                  <button
                    type="button"
                    onClick={() => revisar(f, "aprobar")}
                    className="rounded-xl bg-[#18A058] px-3 py-1.5 text-sm font-bold text-white"
                  >
                    {f.estado === "bloqueado" ? "Volver a aprobar" : "Aprobar"}
                  </button>
                )}
                {f.estado === "pendiente" && (
                  <button
                    type="button"
                    onClick={() => revisar(f, "rechazar")}
                    className="rounded-xl border border-red-300 px-3 py-1.5 text-sm font-bold text-red-700"
                  >
                    Rechazar
                  </button>
                )}
                {f.estado === "aprobado" && (
                  <button
                    type="button"
                    onClick={() => revisar(f, "bloquear")}
                    className="rounded-xl border border-red-300 px-3 py-1.5 text-sm font-bold text-red-700"
                  >
                    Bloquear
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
