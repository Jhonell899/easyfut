"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { supabaseNavegador } from "@/lib/sesionNavegador";
import { Boton, Aviso } from "@/components/ui";
import { MOTIVOS_SANCION, PLAZOS, errorSancion, type MotivoSancion, type OrigenSancion } from "@/lib/sanciones";

type Props = {
  correo: string | null;
  nombre: string | null;
  esDueno?: boolean;
  origen?: OrigenSancion;
  /** El reporte desde el que se sanciona (origen reporte_chat o reporte_partido) */
  referencia?: string;
  motivoInicial?: MotivoSancion;
  /** Ya tiene una sanción activa: la nueva la reemplaza */
  suspendida?: boolean;
  texto?: string;
  className?: string;
  onListo?: () => void;
};

const MAX_DETALLE = 300;

/**
 * Botón «Sancionar» (migración 044): abre una ventana con motivo, plazo y detalle, y
 * suspende la cuenta POR SU CORREO. Sin correo no se muestra.
 */
export default function BotonSancionar(props: Props) {
  const [abierto, setAbierto] = useState(false);
  if (!props.correo) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => setAbierto(true)}
        className={props.className ?? "rounded-xl border border-red-200 px-3 py-2 text-xs font-bold text-red-700 hover:bg-red-50"}
      >
        {props.texto ?? "⛔ Sancionar"}
      </button>
      {abierto && (
        <DialogoSancion
          {...props}
          correo={props.correo}
          onCerrar={(listo) => {
            setAbierto(false);
            if (listo) props.onListo?.();
          }}
        />
      )}
    </>
  );
}

function DialogoSancion({
  correo,
  nombre,
  esDueno,
  origen = "manual",
  referencia,
  motivoInicial,
  suspendida,
  onCerrar,
}: Props & { correo: string; onCerrar: (listo: boolean) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [motivo, setMotivo] = useState<MotivoSancion | null>(motivoInicial ?? null);
  // undefined = aún sin elegir; null = sin fecha
  const [dias, setDias] = useState<number | null | undefined>(undefined);
  const [detalle, setDetalle] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const id = useId();

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    return () => {
      if (d?.open) d.close();
    };
  }, []);

  async function guardar(e: FormEvent) {
    e.preventDefault();
    if (ocupado) return;
    if (!motivo) return setError("Elige un motivo.");
    if (dias === undefined) return setError("Elige cuánto dura.");
    if (motivo === "otro" && !detalle.trim()) return setError("Escribe brevemente qué pasó.");
    const supabase = supabaseNavegador();
    if (!supabase) return;
    setOcupado(true);
    setError(null);
    const { error } = await supabase.rpc("admin_sancionar", {
      p_correo: correo,
      p_motivo: motivo,
      p_dias: dias,
      p_detalle: detalle.trim() || null,
      p_origen: origen,
      p_referencia: referencia ?? null,
    });
    setOcupado(false);
    if (error) return setError(errorSancion(error.message));
    onCerrar(true);
  }

  const chip =
    "cursor-pointer rounded-full border border-[#E3E3E3] bg-white px-3 py-1.5 text-sm font-bold text-[#374151] has-[:checked]:border-red-600 has-[:checked]:bg-red-600 has-[:checked]:text-white has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-red-300";

  return (
    <dialog
      ref={ref}
      aria-labelledby={`${id}-titulo`}
      onCancel={(e) => {
        e.preventDefault();
        if (!ocupado) onCerrar(false);
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !ocupado) onCerrar(false);
      }}
      className="fixed inset-0 m-0 h-full max-h-none w-full max-w-none items-end justify-center bg-transparent p-0 backdrop:bg-black/40 open:flex sm:items-center"
    >
      <form
        onSubmit={guardar}
        className="flex max-h-[92dvh] w-full max-w-md animate-aparecer flex-col gap-4 overflow-y-auto rounded-t-3xl bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-[#1B1B1B] shadow-xl sm:rounded-3xl"
      >
        <div>
          <h2 id={`${id}-titulo`} className="text-lg font-bold leading-snug">
            Sancionar a {nombre?.trim() || correo.split("@")[0]}
          </h2>
          <p className="break-all text-sm text-[#5A5A5A]">{correo}</p>
        </div>

        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-sm font-bold">Motivo</legend>
          <div className="flex flex-wrap gap-2">
            {MOTIVOS_SANCION.map((m) => (
              <label key={m.clave} className={chip}>
                <input
                  type="radio"
                  name={`${id}-motivo`}
                  value={m.clave}
                  checked={motivo === m.clave}
                  onChange={() => {
                    setMotivo(m.clave);
                    setError(null);
                  }}
                  className="sr-only"
                />
                {m.texto}
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-sm font-bold">¿Cuánto dura?</legend>
          <div className="flex flex-wrap gap-2">
            {PLAZOS.map((p) => (
              <label key={p.texto} className={chip}>
                <input
                  type="radio"
                  name={`${id}-plazo`}
                  value={p.dias ?? "sin"}
                  checked={dias === p.dias}
                  onChange={() => {
                    setDias(p.dias);
                    setError(null);
                  }}
                  className="sr-only"
                />
                {p.texto}
              </label>
            ))}
          </div>
        </fieldset>

        <label className="flex flex-col gap-1 text-sm">
          <span className="font-bold">
            Qué pasó <span className="font-normal text-[#5A5A5A]">{motivo === "otro" ? "(obligatorio)" : "(opcional, solo lo ve EasyFut)"}</span>
          </span>
          <textarea
            value={detalle}
            onChange={(e) => setDetalle(e.target.value.slice(0, MAX_DETALLE))}
            maxLength={MAX_DETALLE}
            rows={2}
            disabled={ocupado}
            className="rounded-xl border border-[#E3E3E3] px-3 py-2 text-base outline-none focus:border-red-400"
          />
        </label>

        <ul className="flex list-disc flex-col gap-1 rounded-2xl bg-red-50 py-3 pl-8 pr-3 text-xs text-red-900">
          <li>No podrá reservar, apuntarse a partidos ni escribir en los chats.</li>
          {esDueno && <li>Sus canchas publicadas se pausan y vuelven solas cuando termine la sanción.</li>}
          <li>Su celular queda bloqueado en EasyFut mientras dure. Verá en su cuenta el motivo y hasta cuándo.</li>
          {suspendida && <li className="font-bold">Ya está suspendida: esta sanción reemplaza a la anterior.</li>}
          {origen.startsWith("reporte_") && <li>El reporte queda como revisado.</li>}
        </ul>

        {error && <Aviso tono="error">{error}</Aviso>}

        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => onCerrar(false)}
            disabled={ocupado}
            className="flex-1 rounded-xl border border-[#E3E3E3] py-3 text-sm font-bold text-[#1B1B1B] disabled:opacity-50"
          >
            Volver
          </button>
          <Boton type="submit" variante="peligroFuerte" tamano="lg" cargando={ocupado} className="flex-[2] text-sm">
            Suspender la cuenta
          </Boton>
        </div>
      </form>
    </dialog>
  );
}
