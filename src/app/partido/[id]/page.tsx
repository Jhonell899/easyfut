import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { usuarioActual } from "@/lib/sesionServidor";
import ChatPartido from "@/components/ChatPartido";

export const metadata = { title: "Chat del partido" };
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Chat entre el jugador que reservó y uno que se apuntó al partido (migración 043). */
export default async function PaginaChatPartido({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const sesion = await usuarioActual();
  if (!sesion) redirect(`/ingresar?next=${encodeURIComponent(`/partido/${id}`)}`);

  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col gap-4 p-5 pb-0">
      <Link href="/reservas" className="text-sm font-medium text-[#6D28D9]">
        ← Mis reservas
      </Link>
      <h1 className="text-2xl font-bold text-[#1B1B1B]">Chat del partido</h1>
      <ChatPartido chatId={id.toLowerCase()} />
    </main>
  );
}
