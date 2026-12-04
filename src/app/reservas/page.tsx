import CabeceraSimple from "@/components/CabeceraSimple";
import MisReservas from "@/components/MisReservas";
import ChatsRecientes from "@/components/ChatsRecientes";
import ChatsPartido from "@/components/ChatsPartido";
import MisReportes from "@/components/MisReportes";
import AvisoSancion from "@/components/AvisoSancion";

export const metadata = { title: "Mis reservas" };

export default function PaginaMisReservas() {
  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col gap-5 p-5">
      <CabeceraSimple />
      <h1 className="text-2xl font-bold text-[#1B1B1B]">Mis reservas</h1>
      <AvisoSancion />
      <ChatsRecientes titulo="Chats con las canchas" />
      <ChatsPartido />
      <MisReportes />
      <MisReservas />
    </main>
  );
}
