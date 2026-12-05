"use client";

import { useEffect, useState } from "react";
import { Aviso, Boton, Campo, Tarjeta, cx } from "@/components/ui";
import { supabaseNavegador } from "@/lib/sesionNavegador";
import { soles } from "@/lib/horario";
import { creditos, precioPorCredito } from "@/lib/creditos";
import { EMPRESA } from "@/lib/empresa";
import { DatoCopiable } from "./DatoCopiable";
import { calculadora, formatoCuenta, type Medio, type Paquete, type Saldo } from "./tipos";

// Sin la migración 032 (o sin paquetes activos): montos sueltos a 1 crédito por sol
const MONTOS: Paquete[] = [20, 50, 100].map((m) => ({ id: `monto-${m}`, creditos: m, precio: m }));
const MINIMO = 1;
const MAXIMO = 500;

const ERRORES: Record<string, string> = {
  monto_invalido: "El monto debe ser de S/ 1 a S/ 500.",
  operacion_invalida: "Escribe el número de operación tal como aparece en tu Yape o en tu constancia del BCP.",
  medio_no_disponible: "Ese medio de pago no está disponible ahora. Elige el otro.",
  codigo_invalido: "El código de seguridad de Yape tiene 3 números.",
  operacion_repetida: "Ese número de operación ya se usó en otra recarga.",
  demasiadas_pendientes: "Tienes 3 recargas esperando revisión. Espera a que las aprobemos.",
  paquete_no_disponible: "Ese paquete ya no está disponible. Elige otro.",
  recarga_pendiente: "Ya tienes una recarga en revisión. Podrás recargar de nuevo cuando la confirmemos.",
  requiere_verificacion: "Por seguridad, vuelve a ingresar con el enlace de tu correo para recargar.",
  sin_permiso: "Solo los dueños pueden recargar.",
};

/** Paso a paso para recargar: paquete → medio → datos para pagar → número de operación. */
export function FormularioRecarga({
  saldo,
  alAvisar,
  hayPendiente = false,
}: {
  saldo: Saldo;
  alAvisar: () => void;
  /** Ya tiene una recarga por aprobar o por verificar: solo se permite una (033) */
  hayPendiente?: boolean;
}) {
  const [paquetes, setPaquetes] = useState<Paquete[]>(MONTOS);
  const [conPaquetes, setConPaquetes] = useState(false);
  // No se pudieron cargar los paquetes (y no es porque falte la 032): no se deja pagar a ciegas
  const [errorPaquetes, setErrorPaquetes] = useState(false);
  const [elegido, setElegido] = useState<string>(MONTOS[1].id);
  const [otro, setOtro] = useState("");
  const [operacion, setOperacion] = useState("");
  const [codigo, setCodigo] = useState("");
  const [medioElegido, setMedio] = useState<Medio>("yape");
  const [enviando, setEnviando] = useState(false);
  const [mensaje, setMensaje] = useState<{ tono: "exito" | "error"; texto: string } | null>(null);

  const { bonoPct, creditosDe, reservasDe } = calculadora(saldo);

  // Paquetes que armó el admin (migración 032)
  useEffect(() => {
    supabaseNavegador()
      ?.from("paquetes_creditos")
      .select("id, creditos, precio")
      .eq("activo", true)
      .order("creditos")
      .then(
        ({ data, error }) => {
        if (error) {
          const falta032 = error.code === "PGRST205" || /does not exist|schema cache/i.test(error.message);
          if (!falta032) setErrorPaquetes(true);
          return;
        }
        const lista = ((data ?? []) as Paquete[]).map((p) => ({ ...p, creditos: Number(p.creditos), precio: Number(p.precio) }));
        if (lista.length === 0) return;
        setPaquetes(lista);
        setConPaquetes(true);
        // Por defecto, el del medio (o el único)
        setElegido(lista[Math.min(1, lista.length - 1)].id);
        },
        () => setErrorPaquetes(true)
      );
  }, []);
  // Si EasyFut aún no tiene Yape pero sí BCP, se usa BCP
  const medio: Medio = medioElegido === "yape" && !saldo.yape_numero && saldo.bcp_cuenta ? "bcp" : medioElegido;

  const paquete = paquetes.find((p) => p.id === elegido) ?? paquetes[0];
  const montoFinal = otro ? Number(otro.replace(",", ".")) : paquete.precio;
  // Créditos del paquete (sin promoción); "otro monto" = 1 crédito por sol
  const creditosPaquete = otro ? null : paquete.creditos;
  const recibe = creditosDe(montoFinal, creditosPaquete);
  const montoValido = Number.isFinite(montoFinal) && montoFinal >= MINIMO && montoFinal <= MAXIMO;
  const operacionLimpia = operacion.replace(/[\s-]/g, "").toUpperCase();
  const operacionValida = /^[0-9A-Z]{4,20}$/.test(operacionLimpia);

  if (errorPaquetes) {
    return (
      <Tarjeta titulo="Recargar créditos">
        <Aviso tono="error">No pudimos cargar los paquetes de créditos. Revisa tu conexión y recarga la página.</Aviso>
      </Tarjeta>
    );
  }

  if (hayPendiente) {
    return (
      <Tarjeta titulo="Recargar créditos">
        <Aviso>
          Tienes una recarga en revisión. Por seguridad solo se permite una a la vez: podrás recargar de nuevo apenas la
          confirmemos (normalmente en unas horas).
        </Aviso>
      </Tarjeta>
    );
  }

  if (!saldo.yape_numero && !saldo.bcp_cuenta) {
    return (
      <Tarjeta titulo="Recargar saldo">
        <Aviso>Las recargas aún no están disponibles. Escríbenos a {EMPRESA.contactoEmail}.</Aviso>
      </Tarjeta>
    );
  }

  async function avisar(e: React.FormEvent) {
    e.preventDefault();
    const supabase = supabaseNavegador();
    if (!supabase || !montoValido || !operacionValida) return;
    setEnviando(true);
    setMensaje(null);
    const { data, error } = await supabase.rpc("pedir_recarga", {
      p_monto: montoFinal,
      p_operacion: operacionLimpia,
      p_medio: medio,
      p_codigo_seguridad: medio === "yape" && codigo ? codigo : null,
      // Solo se manda con la 032 (si no, la función vieja no conoce este dato)
      ...(conPaquetes && !otro ? { p_paquete: paquete.id } : {}),
    });
    setEnviando(false);
    if (error) {
      const clave = Object.keys(ERRORES).find((k) => error.message.includes(k));
      return setMensaje({ tono: "error", texto: clave ? ERRORES[clave] : "No se pudo enviar. Inténtalo de nuevo." });
    }
    const alInstante = !!(data as { al_instante: boolean }[] | null)?.[0]?.al_instante;
    setOperacion("");
    setCodigo("");
    setOtro("");
    setMensaje({
      tono: "exito",
      texto: alInstante
        ? `¡Listo! Sumamos ${creditos(recibe)}. Lo verificaremos con tu ${medio === "bcp" ? "transferencia" : "Yape"}.`
        : `¡Listo! Lo confirmaremos apenas veamos tu ${medio === "bcp" ? "transferencia" : "Yape"}. Normalmente toma unas horas.`,
    });
    alAvisar();
  }

  const medios = [
    { clave: "yape" as const, texto: "Yape", detalle: "Al instante", activo: !!saldo.yape_numero },
    { clave: "bcp" as const, texto: "Transferencia BCP", detalle: "O desde otro banco (CCI)", activo: !!saldo.bcp_cuenta },
  ].filter((m) => m.activo);

  return (
    <Tarjeta titulo="Recargar créditos" descripcion="1 crédito = S/ 1 = 1 reserva confirmada">
      <form onSubmit={avisar} className="flex flex-col gap-5">
        {/* 1. Paquete */}
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-sm font-bold">1. Elige un paquete</legend>
          <div className="grid grid-cols-3 gap-2" role="group" aria-label="Paquete de créditos">
            {paquetes.map((p) => {
              const activo = !otro && elegido === p.id;
              const ahorro = p.creditos - p.precio;
              return (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={activo}
                  onClick={() => {
                    setElegido(p.id);
                    setOtro("");
                  }}
                  className={cx(
                    "relative flex flex-col items-center gap-0.5 rounded-xl border px-2 py-3 text-center transition active:scale-[0.98]",
                    activo ? "border-marca bg-marca text-white" : "border-borde bg-superficie text-tinta hover:border-marca"
                  )}
                >
                  {ahorro > 0 && (
                    <span className="absolute -top-2 rounded-full bg-amber-400 px-1.5 text-[10px] font-bold text-amber-950">
                      Ahorras {soles(ahorro)}
                    </span>
                  )}
                  <span className="text-lg font-extrabold leading-tight">{p.creditos}</span>
                  <span className="text-[11px] opacity-80">créditos</span>
                  <span className="text-sm font-bold">{soles(p.precio)}</span>
                  <span className="text-[10px] opacity-80">{precioPorCredito(p.precio, p.creditos)} c/u</span>
                </button>
              );
            })}
          </div>
          <div className="flex items-center gap-2">
            <input
              value={otro}
              onChange={(e) => setOtro(e.target.value.replace(/[^\d.,]/g, ""))}
              inputMode="decimal"
              placeholder="Otro monto"
              aria-label="Otro monto en soles"
              className="w-32 rounded-xl border border-borde px-3 py-2 text-sm outline-none focus:border-marca focus:ring-2 focus:ring-marca/20"
            />
            <span className="text-xs text-tinta-suave">1 crédito por cada sol</span>
          </div>
          {otro && !montoValido && (
            <p className="text-xs text-red-700" role="status">
              De S/ 1 a S/ 500.
            </p>
          )}
          {montoValido && (
            <p className="text-sm text-tinta-suave">
              Pagas <strong className="text-tinta">{soles(montoFinal)}</strong> y recibes{" "}
              <strong className="text-tinta">{creditos(recibe)}</strong> = {reservasDe(montoFinal, creditosPaquete)}{" "}
              reservas
              {bonoPct > 0 && recibe > (creditosPaquete ?? montoFinal) && (
                <span className="text-amber-800"> (incluye la promoción +{bonoPct} %)</span>
              )}
            </p>
          )}
        </fieldset>

        {/* 2. Medio */}
        <fieldset>
          <legend className="mb-2 text-sm font-bold">2. Elige cómo pagar</legend>
          <div className="grid grid-cols-2 gap-2" role="group" aria-label="Medio de pago">
            {medios.map((m) => (
              <button
                key={m.clave}
                type="button"
                aria-pressed={medio === m.clave}
                onClick={() => setMedio(m.clave)}
                className={cx(
                  "rounded-xl border p-3 text-left transition",
                  medio === m.clave ? "border-marca bg-marca-tinte" : "border-borde bg-superficie hover:border-marca"
                )}
              >
                <span className="block font-bold">{m.texto}</span>
                <span className="block text-xs text-tinta-suave">{m.detalle}</span>
              </button>
            ))}
          </div>
        </fieldset>

        {/* 3. A dónde pagar */}
        <Tarjeta tono="marca" como="div">
          {medio === "yape" && saldo.yape_numero ? (
            <>
              <p className="text-sm font-bold">3. Yapea {montoValido ? soles(montoFinal) : "el monto"} a EasyFut</p>
              <DatoCopiable
                grande
                mostrar={saldo.yape_numero.replace(/(\d{3})(\d{3})(\d{3})/, "$1 $2 $3")}
                copiar={saldo.yape_numero}
              />
              {saldo.yape_titular && <p className="text-sm">A nombre de {saldo.yape_titular}</p>}
            </>
          ) : saldo.bcp_cuenta ? (
            <>
              <p className="text-sm font-bold">3. Transfiere {montoValido ? soles(montoFinal) : "el monto"} a EasyFut</p>
              <DatoCopiable etiqueta="Cuenta BCP (soles)" mostrar={formatoCuenta(saldo.bcp_cuenta)} copiar={saldo.bcp_cuenta} />
              {saldo.bcp_cci && (
                <DatoCopiable etiqueta="CCI (desde otros bancos)" mostrar={formatoCuenta(saldo.bcp_cci)} copiar={saldo.bcp_cci} />
              )}
              {saldo.bcp_titular && <p className="text-sm">A nombre de {saldo.bcp_titular}</p>}
            </>
          ) : null}
        </Tarjeta>

        {/* De quién debe venir el pago para que se confirme solo */}
        <Aviso>
          Paga desde <strong>tu propio {medio === "bcp" ? "banco" : "Yape"}</strong>
          {saldo.mi_nombre ? (
            <>
              {" "}
              (a nombre de <strong>{saldo.mi_nombre}</strong>
              {medio === "yape" && saldo.mi_celular ? (
                <>
                  {" "}
                  y desde el <strong>{saldo.mi_celular}</strong>
                </>
              ) : null}
              )
            </>
          ) : null}
          . Así se confirma solo. Si pagas desde la cuenta de otra persona, lo revisamos a mano.
          {Number(saldo.auto_hasta) > 0 && !saldo.recarga_auto_bloqueada && (
            <>
              {" "}
              Las recargas de hasta <strong>{soles(Number(saldo.auto_hasta))}</strong> se suman al instante.
            </>
          )}
        </Aviso>

        {/* 4. Número de operación */}
        <Campo
          etiqueta="4. Escribe el número de operación"
          value={operacion}
          onChange={(e) => setOperacion(e.target.value)}
          placeholder={medio === "bcp" ? "Aparece en la constancia de tu transferencia" : "Lo ves en tu Yape, en el detalle del pago"}
          autoComplete="off"
          error={operacion && !operacionValida ? "Entre 4 y 20 letras o números." : undefined}
        />

        {medio === "yape" && (
          <Campo
            etiqueta="Código de seguridad (3 números, en tu comprobante de Yape)"
            value={codigo}
            onChange={(e) => setCodigo(e.target.value.replace(/\D/g, "").slice(0, 3))}
            inputMode="numeric"
            placeholder="123"
            autoComplete="off"
            className="max-w-xs"
            error={codigo && codigo.length !== 3 ? "Son 3 números." : undefined}
          />
        )}

        {mensaje && <Aviso tono={mensaje.tono}>{mensaje.texto}</Aviso>}

        <Boton type="submit" tamano="lg" ancho cargando={enviando} disabled={!montoValido || !operacionValida || (medio === "yape" && codigo.length > 0 && codigo.length !== 3)}>
          {enviando ? "Enviando…" : medio === "bcp" ? "Ya transferí · Avisar recarga" : "Ya yapeé · Avisar recarga"}
        </Boton>
        <p className="text-center text-xs text-tinta-suave">
          Revisamos cada pago a mano y sumamos el saldo cuando lo vemos. Las transferencias desde otros bancos pueden tardar
          más. Usa tu número de operación real: uno inventado se rechaza.
        </p>
      </form>
    </Tarjeta>
  );
}
