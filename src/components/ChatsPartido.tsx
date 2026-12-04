"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { supabaseNavegador } from "@/lib/sesionNavegador";
import { fmtFecha } from "@/lib/horario";
import { type MiChatPartido } from "@/lib/partidos";

/** Chats de partidos (043): con quien se apuntó a mi partido o con quien reservó el partido al que me apunté. */
export default function ChatsPartido() {
  const [chats, setChats] = useState<MiChatPartido[] | null>(null);

  useEffect(() => {
    const supabase = supabaseNavegador();
    if (!supabase) return;
    const cargar = () =>
      supabase.rpc("mis_chats_partido").then(({ data, error }) => setChats(error ? [] : ((data ?? []) as MiChatPartido[])));
    cargar();
    // Un mensaje nuevo en cualquiera de mis chats (la base solo manda los míos) actualiza la lista
    const canal = supabase
      .channel(`mis-partidos-${Math.random().toString(36).slice(2)}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "mensajes_partido" }, () => cargar())
      .subscribe();
    return () => {
      supabase.removeChannel(canal);
    };
  }, []);

  if (!chats || chats.length === 0) return null;
  const sinLeer = chats.reduce((t, c) => t + Number(c.no_leidos), 0);

  return (
    <section className="flex flex-col gap-2" aria-labelledby="titulo-chats-partido">
      <h2 id="titulo-chats-partido" className="flex items-center gap-2 font-bold">
        🙋 Chats de partidos
        {sinLeer > 0 && <span className="rounded-full bg-[#6D28D9] px-2 text-xs font-extrabold text-white">{sinLeer}</span>}
      </h2>
      <ul className="divide-y divide-[#E3E3E3] overflow-hidden rounded-2xl bg-white shadow-sm">
        {chats.slice(0, 10).map((c) => (
          <li key={c.chat_id}>
            <Link href={`/partido/${c.chat_id}`} className="flex items-center justify-between gap-3 p-4 text-sm hover:bg-[#FAFAFA]">
              <span className="min-w-0">
                <span className="block truncate font-bold">{c.otro_nombre ?? "Jugador"}</span>
                <span className="block truncate text-xs text-[#5A5A5A] first-letter:uppercase">
                  {c.soy === "j1" ? "Se apuntó a tu partido" : "Te apuntaste"} ·{" "}
                  {fmtFecha(c.inicio, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false })} ·{" "}
                  {c.cancha}
                </span>
                {c.ultimo_texto && <span className="block truncate text-xs text-[#6B7280]">{c.ultimo_texto}</span>}
              </span>
              <span className="flex shrink-0 flex-col items-end gap-1">
                {Number(c.no_leidos) > 0 ? (
                  <span className="rounded-full bg-[#6D28D9] px-2 py-0.5 text-[11px] font-extrabold text-white">{c.no_leidos}</span>
                ) : !c.abierto ? (
                  <span className="text-[11px] text-[#6B7280]">Cerrado</span>
                ) : null}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
