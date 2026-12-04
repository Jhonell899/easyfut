"use client";

import { useCallback, useEffect, useState } from "react";
import { supabaseNavegador } from "@/lib/sesionNavegador";
import { fmtFecha } from "@/lib/horario";
import { useDialogo } from "@/components/ui/Dialogo";
import {
  type AlertaDueno,
  type CupoChat,
  MAX_CUPOS,
  MAX_NOTA,
  errorPartido,
  estadoCupo,
  falta043,
  textoFaltan,
} from "@/lib/partidos";

const hora = (iso: string) => fmtFecha(iso, { weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false });

/**
 * «Falta un jugador» (migración 043), en el detalle de una reserva confirmada de un jugador.
 * El dueño publica cuántos faltan; cada jugador que se apunta abre un chat SOLO con quien
 * reservó. El dueño no lee esos chats: si algo va mal, primero cierra el chat y después
 * decide si vuelve a poner ese cupo disponible.
 */
export default function BuscarJugadorDueno({
  reservaId,
  inicio,
  jugador,
}: {
  reservaId: string;
  inicio: string;
  /** Nombre de quien reservó (el jugador 1) */
  jugador: string | null;
}) {
  // undefined = cargando · null = sin alerta todavía
  const [alerta, setAlerta] = useState<AlertaDueno | null | undefined>(undefined);
  const [disponible, setDisponible] = useState(true);
  const [editando, setEditando] = useState(false);
  const [cupos, setCupos] = useState(1);
  const [nota, setNota] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { confirmar } = useDialogo();
  const futuro = new Date(inicio).getTime() > Date.now();
  const quien = jugador?.trim().split(/\s+/)[0] || "quien reservó";

  const cargar = useCallback(async () => {
    const supabase = supabaseNavegador();
    if (!supabase) return;
    const { data, error } = await supabase.rpc("alerta_de_reserva", { p_reserva: reservaId });
    if (error) {
      // Sin la 043 en esta base, la función todavía no existe: no se muestra nada
      if (falta043(error.message)) return setDisponible(false);
      setError(errorPartido(error.message));
      return setAlerta((a) => a ?? null);
    }
    setAlerta(((data ?? []) as AlertaDueno[])[0] ?? null);
  }, [reservaId]);

  useEffect(() => {
    cargar();
  }, [cargar]);

  if (!disponible) return null;
  if (alerta === undefined) return <div className="h-14 animate-pulse rounded-2xl bg-violet-50" />;
  // Partido ya jugado y nunca se buscó a nadie: nada que mostrar
  if (!alerta && !futuro) return null;

  const minimo = Math.max(1, alerta?.ocupados ?? 0);
  const libres = alerta ? Math.max(0, alerta.cupos - alerta.ocupados) : 0;

  function abrirFormulario() {
    setCupos(Math.max(alerta?.cupos ?? 1, minimo));
    setNota(alerta?.nota ?? "");
    setError(null);
    setEditando(true);
  }

  async function publicar(e: React.FormEvent) {
    e.preventDefault();
    const supabase = supabaseNavegador();
    if (!supabase || ocupado) return;
    setOcupado(true);
    setError(null);
    const { error } = await supabase.rpc("poner_alerta_jugador", {
      p_reserva: reservaId,
      p_cupos: cupos,
      p_nota: nota.trim() || null,
    });
    setOcupado(false);
    if (error) return setError(errorPartido(error.message));
    setEditando(false);
    cargar();
  }

  /** Corre una función de la 043 dentro de la ventana de confirmación (muestra el error ahí). */
  async function accion(nombre: string, args: Record<string, unknown>) {
    const supabase = supabaseNavegador();
    if (!supabase) return "Falta configurar la conexión con la base.";
    const { error } = await supabase.rpc(nombre, args);
    return error ? errorPartido(error.message) : null;
  }

  async function cerrarChat(c: CupoChat) {
    const ok = await confirmar({
      titulo: `¿Cerrar el chat con ${c.jugador ?? "este jugador"}?`,
      mensaje:
        "Ninguno de los dos podrá escribir más. Tú no ves los mensajes. Después podrás volver a poner este cupo disponible para otro jugador.",
      peligro: true,
      boton: "Cerrar chat",
      accion: () => accion("cerrar_chat_partido", { p_chat: c.id }),
    });
    if (ok) cargar();
  }

  async function liberarCupo(c: CupoChat) {
    const ok = await confirmar({
      titulo: "¿Poner el cupo disponible otra vez?",
      mensaje: `${c.jugador ?? "Este jugador"} deja de contar para el partido y otro jugador podrá apuntarse.`,
      boton: "Poner disponible",
      accion: () => accion("liberar_cupo_partido", { p_chat: c.id }),
    });
    if (ok) cargar();
  }

  async function dejarDeBuscar() {
    if (!alerta) return;
    const ok = await confirmar({
      titulo: "¿Dejar de buscar jugadores?",
      mensaje: "El partido sale de la lista. Los chats que ya están abiertos siguen abiertos.",
      boton: "Dejar de buscar",
      accion: () => accion("dejar_de_buscar_jugador", { p_alerta: alerta.alerta_id }),
    });
    if (ok) cargar();
  }

  async function volverABuscar() {
    if (!alerta) return;
    setOcupado(true);
    setError(null);
    const err = await accion("poner_alerta_jugador", {
      p_reserva: reservaId,
      p_cupos: Math.max(alerta.cupos, minimo),
      p_nota: alerta.nota,
    });
    setOcupado(false);
    if (err) return setError(err);
    cargar();
  }

  const botonChico = "rounded-xl px-3 py-2 text-xs font-bold disabled:opacity-50";

  return (
    <section aria-labelledby={`buscar-jugador-${reservaId}`} className="flex flex-col gap-2 rounded-2xl border border-violet-200 bg-violet-50/60 p-3 text-sm">
      <h4 id={`buscar-jugador-${reservaId}`} className="font-bold text-[#4C1D95]">
        🙋 Falta un jugador
      </h4>

      {editando ? (
        <form onSubmit={publicar} className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3">
            <span id={`cupos-${reservaId}`} className="font-bold">
              ¿Cuántos faltan?
            </span>
            <div className="flex items-center gap-2" role="group" aria-labelledby={`cupos-${reservaId}`}>
              <button
                type="button"
                onClick={() => setCupos((n) => Math.max(minimo, n - 1))}
                disabled={cupos <= minimo}
                aria-label="Uno menos"
                className="h-10 w-10 rounded-xl border border-violet-200 bg-white text-lg font-bold text-[#6D28D9] disabled:opacity-40"
              >
                −
              </button>
              <output aria-live="polite" className="w-8 text-center text-lg font-extrabold">
                {cupos}
              </output>
              <button
                type="button"
                onClick={() => setCupos((n) => Math.min(MAX_CUPOS, n + 1))}
                disabled={cupos >= MAX_CUPOS}
                aria-label="Uno más"
                className="h-10 w-10 rounded-xl border border-violet-200 bg-white text-lg font-bold text-[#6D28D9] disabled:opacity-40"
              >
                +
              </button>
            </div>
          </div>
          <label className="flex flex-col gap-1">
            <span className="font-bold">
              Nota <span className="font-normal text-[#5A5A5A]">(opcional)</span>
            </span>
            <textarea
              value={nota}
              onChange={(e) => setNota(e.target.value.slice(0, MAX_NOTA))}
              rows={2}
              maxLength={MAX_NOTA}
              placeholder="Ej.: falta un arquero, cada uno pone S/ 10"
              className="rounded-xl border border-[#E3E3E3] bg-white px-3 py-2 text-base outline-none focus:border-[#6D28D9]"
            />
            <span className="self-end text-[11px] text-[#6B7280]">
              {nota.length}/{MAX_NOTA}
            </span>
          </label>
          <p className="text-xs text-[#5A5A5A]">
            Los jugadores verán la cancha, el día y la hora (no ven el nombre ni el celular de {quien}). Cada uno que se apunte
            tendrá un chat solo con {quien}. Tú no lees esos chats, pero puedes cerrarlos.
          </p>
          {error && (
            <p role="alert" className="text-xs text-red-700">
              {error}
            </p>
          )}
          <div className="flex gap-2">
            <button type="submit" disabled={ocupado} className="boton-morado flex-1 rounded-xl py-2.5 font-bold text-white disabled:opacity-50">
              {ocupado ? "Publicando…" : alerta ? "Guardar" : "Publicar"}
            </button>
            <button type="button" onClick={() => setEditando(false)} className="rounded-xl px-3 py-2 font-bold text-[#5A5A5A]">
              Cancelar
            </button>
          </div>
        </form>
      ) : !alerta ? (
        <>
          <p className="text-xs text-[#5A5A5A]">
            ¿Al equipo de {quien} le falta gente? Publícalo y los jugadores cercanos podrán apuntarse desde EasyFut.
          </p>
          {error && (
            <p role="alert" className="text-xs text-red-700">
              {error}
            </p>
          )}
          <button type="button" onClick={abrirFormulario} className="boton-morado self-start rounded-xl px-4 py-2 text-sm font-bold text-white">
            Buscar jugadores
          </button>
        </>
      ) : (
        <>
          <p className="font-bold">
            {alerta.estado === "cerrada"
              ? "Ya no buscas jugadores"
              : libres > 0
                ? `Buscando · ${textoFaltan(libres)} (de ${alerta.cupos})`
                : `Completo · se apuntaron ${alerta.cupos}`}
          </p>
          {alerta.nota && <p className="whitespace-pre-wrap break-words text-xs text-[#4A4A4A]">“{alerta.nota}”</p>}

          {alerta.chats.length > 0 && (
            <ul className="flex flex-col gap-1.5">
              {alerta.chats.map((c) => {
                const e = estadoCupo(c);
                return (
                  <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white px-3 py-2">
                    <span className="min-w-0">
                      <span className="block truncate font-bold">{c.jugador ?? "Jugador"}</span>
                      <span className="block text-[11px] text-[#6B7280] first-letter:uppercase">Se apuntó {hora(c.desde)}</span>
                    </span>
                    <span className="flex flex-wrap items-center gap-1.5">
                      <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${e.clase}`}>{e.texto}</span>
                      {c.estado === "abierto" && (
                        <button type="button" onClick={() => cerrarChat(c)} className={`${botonChico} border border-red-200 text-red-700`}>
                          Cerrar chat
                        </button>
                      )}
                      {c.estado === "cerrado" && !c.cupo_libre && futuro && (
                        <button type="button" onClick={() => liberarCupo(c)} className={`${botonChico} border border-violet-300 text-[#6D28D9]`}>
                          Poner cupo disponible
                        </button>
                      )}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
          {alerta.chats.length === 0 && alerta.estado === "abierta" && (
            <p className="text-xs text-[#5A5A5A]">Aún no se apunta nadie. Se ve en EasyFut para los jugadores cercanos.</p>
          )}

          {error && (
            <p role="alert" className="text-xs text-red-700">
              {error}
            </p>
          )}

          {futuro && (
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={abrirFormulario} className={`${botonChico} border border-violet-300 bg-white text-[#6D28D9]`}>
                Cambiar cuántos faltan
              </button>
              {alerta.estado === "abierta" ? (
                <button type="button" onClick={dejarDeBuscar} className={`${botonChico} border border-[#E3E3E3] bg-white`}>
                  Dejar de buscar
                </button>
              ) : (
                <button type="button" disabled={ocupado} onClick={volverABuscar} className={`${botonChico} boton-morado text-white`}>
                  Volver a buscar
                </button>
              )}
            </div>
          )}
          <p className="text-[11px] text-[#6B7280]">
            Los chats son solo entre {quien} y cada jugador. Si uno va mal, ciérralo; después puedes poner su cupo disponible.
          </p>
        </>
      )}
    </section>
  );
}
