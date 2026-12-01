/**
 * Dueño de la cancha en la página pública. Su celular no se muestra aquí (migración 026):
 * el jugador lo ve cuando el dueño confirma su reserva, y desde ahí puede escribirle en el
 * chat o llamarlo. Así todo pasa por la app.
 */
export default function ContactoDueno({ nombre, verificado }: { nombre: string | null; verificado: boolean }) {
  const visible = nombre?.trim() || "Dueño de la cancha";

  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-xl font-bold text-[#1B1B1B]">Dueño</h2>
      <div className="flex flex-col gap-3 rounded-2xl border border-[#E3E3E3] bg-white p-4">
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#EDE9FE] text-lg font-bold text-[#6D28D9]">
            {visible.charAt(0).toUpperCase()}
          </span>
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 truncate font-bold text-[#1B1B1B]">
              {visible}
              {verificado && (
                <span className="rounded-full bg-[#DCF5EA] px-1.5 py-0.5 text-[10px] font-bold text-[#0F7A55]">
                  ✓ WhatsApp verificado
                </span>
              )}
            </p>
            <p className="text-sm text-[#5A5A5A]">
              Podrás escribirle y llamarle cuando confirme tu reserva, desde el chat de EasyFut.
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
