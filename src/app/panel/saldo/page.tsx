import { redirect } from "next/navigation";
import { usuarioActual } from "@/lib/sesionServidor";
import MarcoPanel from "@/components/panel/MarcoPanel";
import SaldoDueno from "@/components/panel/SaldoDueno";

export const metadata = { title: "Créditos y recargas" };
export const dynamic = "force-dynamic";

export default async function Saldo() {
  const sesion = await usuarioActual();
  if (!sesion) redirect("/ingresar?next=/panel/saldo");
  if (sesion.perfil?.rol !== "dueno") redirect("/panel");

  return (
    <MarcoPanel subtitulo="1 crédito = S/ 1 = 1 reserva confirmada" titulo="Créditos y recargas" volver={{ href: "/panel", texto: "Mi panel" }}>
      <SaldoDueno />
    </MarcoPanel>
  );
}
