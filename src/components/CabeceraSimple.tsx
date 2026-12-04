import Link from "next/link";
import Logo from "@/components/Logo";

/** Arriba de las páginas internas: el logo (vuelve al inicio) y, si hace falta, un enlace para volver. */
export default function CabeceraSimple({ volver }: { volver?: { href: string; texto: string } }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <Logo />
      {volver && (
        <Link href={volver.href} className="text-sm font-medium text-[#6D28D9]">
          ← {volver.texto}
        </Link>
      )}
    </div>
  );
}
