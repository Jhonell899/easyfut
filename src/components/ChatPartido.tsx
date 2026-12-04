"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { supabaseNavegador } from "@/lib/sesionNavegador";
import { fmtFecha } from "@/lib/horario";
import ReportarChat from "@/components/ReportarChat";
import { type DatosChatPartido, type MensajePartido, MAX_MENSAJE, errorPartido } from "@/lib/partidos";

const hora = (iso: string) => fmtFecha(iso, { hour: "2-digit", minute: "2-digit", hour12: false });
const dia = (iso: string) => fmtFecha(iso, { weekday: "short", day: "numeric", month: "short" });

/**
 * Chat de un partido (migración 043): SOLO entre el jugador que reservó (j1) y el que se
 * apuntó (j2). Cada uno ve el primer nombre del otro, la cancha y la hora; nada más.
 * El dueño no lo lee; el admin solo si alguien lo reporta.
 */
export default function ChatPartido({ chatId }: { chatId: string }) {
  const supabase = supabaseNavegador();
  const [datos, setDatos] = useState<DatosChatPartido | null | undefined>(undefined);
  const [mensajes, setMensajes] = useState<MensajePartido[]>([]);
  const [texto, setTexto] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [falloCarga, setFalloCarga] = useState(false);
  const fin = useRef<HTMLDivElement>(null);
  const enviandoRef = useRef(false);

  const cargarDatos = useCallback(async () => {
    if (!supabase) return;
    const { data, error } = await supabase.rpc("datos_chat_partido", { p_chat: chatId });
    setDatos(error ? null : (((data ?? []) as DatosChatPartido[])[0] ?? null));
  }, [supabase, chatId]);

  useEffect(() => {
    cargarDatos();
  }, [cargarDatos]);

  const participa = !!datos;

  const cargarMensajes = useCallback(async () => {
    if (!supabase || !participa) return;
    const { data, error } = await supabase
      .from("mensajes_partido")
      .select("id, lado, texto, created_at")
      .eq("chat_id", chatId)
      .order("created_at", { ascending: false })
      .limit(300);
    if (error) return setFalloCarga(true);
    setFalloCarga(false);
    setMensajes(((data ?? []) as MensajePartido[]).reverse());
    supabase.rpc("marcar_leido_partido", { p_chat: chatId });
  }, [supabase, chatId, participa]);

  // Mensajes y mensajes nuevos en vivo (la base solo manda los de este chat a sus dos jugadores)
  useEffect(() => {
    if (!supabase || !participa) return;
    cargarMensajes();
    const canal = supabase
      .channel(`partido-${chatId}-${Math.random().toString(36).slice(2)}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "mensajes_partido", filter: `chat_id=eq.${chatId}` },
        (cambio) => {
          const nuevo = cambio.new as MensajePartido;
          setMensajes((lista) => (lista.some((m) => m.id === nuevo.id) ? lista : [...lista, nuevo]));
          supabase.rpc("marcar_leido_partido", { p_chat: chatId });
          // Un aviso del sistema (el dueño cerró el chat…) cambia el estado: se vuelve a leer
          if (nuevo.lado === "sistema") cargarDatos();
        }
      )
      .subscribe();
    return () => {
      supabase.removeChannel(canal);
    };
  }, [supabase, chatId, participa, cargarMensajes, cargarDatos]);

  useEffect(() => {
    fin.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [mensajes.length]);

  async function enviar(e: React.FormEvent) {
    e.preventDefault();
    const limpio = texto.trim();
    if (!supabase || !limpio || enviandoRef.current) return;
    enviandoRef.current = true;
    setEnviando(true);
    setError(null);
    const { error } = await supabase.rpc("enviar_mensaje_partido", { p_chat: chatId, p_texto: limpio });
    enviandoRef.current = false;
    setEnviando(false);
    if (error) {
      setError(errorPartido(error.message, { muy_rapido: "Estás enviando muy rápido. Espera un momento." }));
      if (/chat_cerrado/.test(error.message)) cargarDatos();
      return;
    }
    setTexto("");
    cargarMensajes();
  }

  if (datos === undefined) return <div className="h-40 animate-pulse rounded-2xl bg-white" />;
  if (datos === null)
    return (
      <div className="flex flex-col gap-3 rounded-2xl bg-white p-5 text-sm shadow-sm">
        <p className="font-bold">Este chat no está disponible</p>
        <p className="text-[#5A5A5A]">Solo lo ven los dos jugadores del partido.</p>
      </div>
    );

  const yo = datos.soy;
  const cerrado =
    datos.cerrado_por === "admin"
      ? "EasyFut cerró este chat después de revisar un reporte. Puedes leer los mensajes, pero ya no escribir."
      : datos.cerrado_por === "dueno"
        ? "El dueño de la cancha cerró este chat. Puedes leer los mensajes, pero ya no escribir."
        : "El partido ya pasó: el chat quedó cerrado.";

  return (
    <div className="flex flex-col gap-4">
      <section className="flex flex-col gap-2 rounded-2xl bg-white p-4 text-sm shadow-sm">
        <p className="text-xs text-[#5A5A5A]">{yo === "j1" ? "Se apuntó a tu partido" : "Reservó la cancha"}</p>
        <p className="truncate text-lg font-extrabold">{datos.otro_nombre ?? "Jugador"}</p>
        <div className="rounded-xl bg-[#F4F4F4] px-3 py-2 text-xs">
          <p className="font-bold text-[#1B1B1B]">⚽ {datos.cancha}</p>
          <p className="first-letter:uppercase">
            {dia(datos.inicio)} · {hora(datos.inicio)}–{hora(datos.fin)}
          </p>
          <p className="text-[#5A5A5A]">
            {datos.direccion}, {datos.distrito}
          </p>
          {datos.nota && <p className="mt-1 whitespace-pre-wrap break-words text-[#4A4A4A]">“{datos.nota}”</p>}
        </div>
        <p className="text-[11px] text-[#6B7280]">
          EasyFut no comparte sus celulares ni correos. El dueño de la cancha no lee este chat.
        </p>
        <ReportarChat chatId={chatId} funcion="reportar_chat_partido" />
      </section>

      <section aria-label="Mensajes" aria-live="polite" className="flex flex-col gap-2 pb-2">
        {falloCarga && (
          <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs font-bold text-amber-900" role="alert">
            No pudimos cargar los mensajes. Revisa tu conexión y recarga la página.
          </p>
        )}
        {mensajes.length === 0 && !falloCarga && <p className="text-center text-sm text-[#5A5A5A]">Aún no hay mensajes.</p>}
        {mensajes.map((m) =>
          m.lado === "sistema" ? (
            <p key={m.id} className="mx-auto max-w-[90%] rounded-xl bg-[#EDE9FE] px-3 py-2 text-center text-xs text-[#4C1D95]">
              {m.texto}
            </p>
          ) : (
            <div key={m.id} className={`flex ${m.lado === yo ? "justify-end" : "justify-start"}`}>
              <p
                className={`max-w-[80%] whitespace-pre-wrap break-words rounded-2xl px-3 py-2 text-sm shadow-sm ${
                  m.lado === yo ? "rounded-br-md bg-[#6D28D9] text-white" : "rounded-bl-md bg-white text-[#1B1B1B]"
                }`}
              >
                {m.texto}
                <span className={`mt-1 block text-right text-[10px] ${m.lado === yo ? "text-white/70" : "text-[#6B7280]"}`}>
                  {dia(m.created_at)} · {hora(m.created_at)}
                </span>
              </p>
            </div>
          )
        )}
        <div ref={fin} />
      </section>

      {datos.abierto ? (
        <form
          onSubmit={enviar}
          className="sticky bottom-0 -mx-5 flex flex-col gap-1 border-t border-[#E3E3E3] bg-white/95 px-5 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 backdrop-blur"
        >
          {error && (
            <p role="alert" className="text-xs text-red-700">
              {error}
            </p>
          )}
          <div className="flex items-end gap-2">
            <textarea
              value={texto}
              onChange={(e) => setTexto(e.target.value.slice(0, MAX_MENSAJE))}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  e.currentTarget.form?.requestSubmit();
                }
              }}
              rows={1}
              maxLength={MAX_MENSAJE}
              placeholder="Escribe un mensaje…"
              aria-label="Mensaje"
              className="max-h-32 min-h-[44px] flex-1 resize-none rounded-2xl border border-[#E3E3E3] px-3 py-2.5 text-base outline-none focus:border-[#6D28D9]"
            />
            <button
              type="submit"
              disabled={!texto.trim() || enviando}
              className="boton-morado shrink-0 rounded-2xl px-4 py-2.5 font-bold text-white disabled:opacity-50"
            >
              Enviar
            </button>
          </div>
          <p className="text-[11px] text-[#6B7280]">No compartas contraseñas ni códigos de Yape por aquí.</p>
        </form>
      ) : (
        <p className="rounded-2xl bg-[#F4F4F4] p-3 text-center text-sm text-[#5A5A5A]">{cerrado}</p>
      )}
    </div>
  );
}
