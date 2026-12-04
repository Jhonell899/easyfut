"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { EmailOtpType, SupabaseClient } from "@supabase/supabase-js";
import { supabaseNavegador } from "@/lib/sesionNavegador";
import { clienteTemporal } from "@/lib/clienteCorreo";
import { confiarDispositivo, esConfiable, esperaParaEnviar, registrarEnvio } from "@/lib/dispositivo";
import {
  borrarEspera,
  CANAL_ENLACE,
  estadoAprobacion,
  traducirErrorClave,
  type MensajeEnlace,
  type TipoEnlace,
} from "@/lib/aprobacion";
import { Aviso, Boton } from "@/components/ui";
import CampoTexto from "@/components/CampoTexto";

// Cada enlace dura 10 minutos (migración 025)
const DIEZ_MIN = 10 * 60_000;

type Final = "rechazada" | "vencida" | "usada" | "entrar_a_mano" | "nueva_clave";

// Con qué tipo se revisa el código del correo en Supabase (verifyOtp)
const TIPO_CODIGO: Record<TipoEnlace, EmailOtpType> = {
  registro: "email",
  dispositivo: "email",
  recuperacion: "recovery",
};

function errorCodigo(msg: string): string {
  if (/rate limit|too many|security purposes/i.test(msg)) return "Demasiados intentos. Espera unos minutos y vuelve a probar.";
  if (/expired|invalid|not found|otp/i.test(msg))
    return "Ese código no es correcto o ya venció. Usa el del correo más reciente o pide otro con “Reenviar correo”.";
  if (/fetch|network|load failed/i.test(msg)) return "Sin conexión. Revisa tu internet e inténtalo de nuevo.";
  return "No pudimos revisar el código. Inténtalo de nuevo.";
}

/**
 * "Revisa tu correo": la persona escribe aquí el código del correo (crear cuenta, dispositivo
 * nuevo o recuperar la cuenta), o toca el botón del correo en este dispositivo o en otro
 * (por ejemplo, el celular), y entonces continúa sola.
 *
 * · Con el código: se revisa con Supabase en un cliente solo en memoria y sigue igual que
 *   si se hubiera abierto el enlace en este navegador.
 * · En este navegador: la pestaña que abre el enlace se lo entrega a esta pantalla y todo
 *   sigue aquí (crear la contraseña nueva o entrar); la otra pestaña solo avisa.
 * · En otro dispositivo: pregunta a la base cada pocos segundos con su `secreto`
 *   (migración 025). Al quedar aprobada, entra con la `clave` (si se dio) y deja
 *   este dispositivo de confianza. Al recuperar la cuenta, pide la contraseña nueva
 *   que se creó con el enlace y entra con ella, sin otro correo.
 */
export default function EsperarEnlace({
  correo,
  destino,
  tipo,
  secreto,
  solicitud,
  clave,
  explicacion,
  errorInicial,
  reenviar,
  onVolver,
}: {
  correo: string;
  destino: string;
  /** registro = crear cuenta; dispositivo = entrar desde un dispositivo nuevo; recuperacion = olvidé mi contraseña */
  tipo: TipoEnlace;
  /** Secreto de la solicitud. Sin él, solo funciona abriendo el enlace en este navegador. */
  secreto?: string | null;
  /** Solicitud de ingreso o de recuperación (migración 025): se aprueba al usar el código. */
  solicitud?: string | null;
  /** Contraseña escrita en esta pantalla (solo en memoria), para entrar al aprobarse. */
  clave?: string;
  explicacion?: string;
  errorInicial?: string | null;
  /** Vuelve a mandar el correo. Devuelve un mensaje de error o null. */
  reenviar: () => Promise<string | null>;
  onVolver?: () => void;
}) {
  const [final, setFinal] = useState<Final | null>(null);
  const [entrando, setEntrando] = useState(false);
  const [pausado, setPausado] = useState(false);
  const [error, setError] = useState<string | null>(errorInicial ?? null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [espera, setEspera] = useState(0);
  const [reenviando, setReenviando] = useState(false);
  const [nuevaClave, setNuevaClave] = useState("");
  // Recuperar la cuenta con el enlace abierto en otra pestaña de este navegador:
  // la sesión del enlace queda solo en memoria hasta guardar la contraseña nueva
  const [recuperacion, setRecuperacion] = useState<{ temp: SupabaseClient; solicitud: string | null } | null>(null);
  const [claveCreada, setClaveCreada] = useState("");
  const [codigo, setCodigo] = useState("");
  const ocupado = useRef(false);
  const terminado = useRef(false);
  const vueltasConSesion = useRef(0);

  const irAdentro = useCallback(() => {
    terminado.current = true;
    borrarEspera();
    window.location.assign(`/auth/destino?next=${encodeURIComponent(destino)}`);
  }, [destino]);

  /** Guarda en el navegador la sesión que trajo el enlace (desde aquí, entra). */
  const adoptar = useCallback(async (temp: SupabaseClient) => {
    const supabase = supabaseNavegador();
    const sesion = (await temp.auth.getSession()).data.session;
    if (!supabase || !sesion) return false;
    const { error } = await supabase.auth.setSession({ access_token: sesion.access_token, refresh_token: sesion.refresh_token });
    return !error;
  }, []);

  // Ya hay sesión del correo (enlace o código) en un cliente solo en memoria: sigue aquí
  const conSesion = useCallback(
    async (temp: SupabaseClient, motivo: TipoEnlace, solicitudCorreo: string | null) => {
      terminado.current = true; // deja de revisar
      // Recuperar la cuenta: primero la contraseña nueva, aquí mismo; nadie entra antes
      if (motivo === "recuperacion") {
        setEntrando(false);
        return setRecuperacion({ temp, solicitud: solicitudCorreo });
      }
      // Crear cuenta o dispositivo nuevo: el correo prueba que eres tú, así que entra
      if (solicitudCorreo) {
        await temp.rpc("aprobar_ingreso", { p_solicitud: solicitudCorreo, p_aprobar: true, p_este_dispositivo: true });
      }
      if (!(await adoptar(temp))) {
        ocupado.current = false;
        setEntrando(false);
        return setError("No pudimos iniciar tu sesión. Ingresa de nuevo.");
      }
      await confiarDispositivo();
      irAdentro();
    },
    [adoptar, irAdentro]
  );

  // La pestaña del enlace (este mismo navegador) entrega la sesión: todo sigue aquí
  const recibirEnlace = useCallback(
    async (m: MensajeEnlace) => {
      terminado.current = true; // deja de revisar
      ocupado.current = true;
      setEntrando(true);
      setError(null);
      const temp = clienteTemporal();
      const { error } = temp
        ? await temp.auth.setSession({ access_token: m.access_token, refresh_token: m.refresh_token })
        : { error: new Error("sin_configurar") };
      if (!temp || error) {
        ocupado.current = false;
        terminado.current = false;
        setEntrando(false);
        setPausado(true);
        return setError("Ese enlace ya venció o ya se usó. Pide otro con “Reenviar correo”.");
      }
      await conSesion(temp, m.motivo, m.solicitud);
    },
    [conSesion]
  );

  // El código de 6 dígitos del correo, escrito en esta pantalla
  async function confirmarCodigo(e: React.FormEvent) {
    e.preventDefault();
    const token = codigo.replace(/\D/g, "");
    if (token.length < 6) return setError("Escribe el código completo que te llegó al correo.");
    if (ocupado.current || terminado.current) return;
    const temp = clienteTemporal();
    if (!temp) return setError("La app no está conectada a la base de datos.");
    ocupado.current = true; // mientras tanto, no se revisa la solicitud
    setEntrando(true);
    setError(null);
    setAviso(null);
    const { error } = await temp.auth.verifyOtp({ email: correo.trim(), token, type: TIPO_CODIGO[tipo] });
    if (error) {
      ocupado.current = false;
      setEntrando(false);
      return setError(errorCodigo(error.message));
    }
    await conSesion(temp, tipo, solicitud ?? null);
  }

  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const canal = new BroadcastChannel(CANAL_ENLACE);
    canal.onmessage = (ev: MessageEvent) => {
      const m = ev.data as MensajeEnlace | null;
      if (m?.tipo !== "enlace" || m.correo !== correo.trim().toLowerCase() || terminado.current) return;
      canal.postMessage({ tipo: "recibido", id: m.id });
      recibirEnlace(m);
    };
    return () => canal.close();
  }, [correo, recibirEnlace]);

  // Contraseña nueva creada aquí: se guarda, se cierran las otras sesiones y entra
  async function guardarClaveCreada(e: React.FormEvent) {
    e.preventDefault();
    if (!recuperacion) return;
    if (claveCreada.length < 8) return setError("La contraseña debe tener al menos 8 caracteres.");
    setEntrando(true);
    setError(null);
    const { temp, solicitud } = recuperacion;
    const { error } = await temp.auth.updateUser({ password: claveCreada });
    if (error) {
      setEntrando(false);
      return setError(traducirErrorClave(error.message));
    }
    await temp.auth.signOut({ scope: "others" });
    if (solicitud) {
      await temp.rpc("aprobar_ingreso", { p_solicitud: solicitud, p_aprobar: true, p_este_dispositivo: true });
    }
    if (!(await adoptar(temp))) {
      setEntrando(false);
      return setError("Tu contraseña se cambió. Ingresa con tu contraseña nueva.");
    }
    await confiarDispositivo();
    irAdentro();
  }

  const terminar = useCallback((estado: Final) => {
    terminado.current = true;
    setFinal(estado);
  }, []);

  // Aprobado: entra (con la contraseña si hace falta) y deja este dispositivo de confianza
  const continuar = useCallback(async () => {
    const supabase = supabaseNavegador();
    if (!supabase || ocupado.current || terminado.current) return;
    // Recuperar la cuenta: la contraseña nueva se creó con el enlace; se pide aquí
    if (tipo === "recuperacion" && !clave) return terminar("nueva_clave");
    ocupado.current = true;
    setEntrando(true);
    if (clave) {
      const { error } = await supabase.auth.signInWithPassword({ email: correo, password: clave });
      if (error) {
        ocupado.current = false;
        setEntrando(false);
        // El correo se acaba de confirmar: se vuelve a intentar en la siguiente vuelta
        if (/email not confirmed/i.test(error.message)) return;
        return terminar("entrar_a_mano");
      }
    }
    if (secreto) await confiarDispositivo(secreto);
    irAdentro();
  }, [tipo, clave, correo, secreto, irAdentro, terminar]);

  const revisar = useCallback(async () => {
    const supabase = supabaseNavegador();
    if (!supabase || ocupado.current || terminado.current) return;

    // ¿El enlace se abrió en otra pestaña de este navegador y ya entró?
    const {
      data: { session },
    } = await supabase.auth.getSession();
    const mismaCuenta = session?.user.email?.toLowerCase() === correo.toLowerCase();
    if (mismaCuenta && (await esConfiable()) !== false) return irAdentro();
    // Aquí no había sesión (se entra con la contraseña): si apareció una, otra pestaña
    // abrió el enlace y está terminando. Se le dan unos segundos antes de seguir por aquí.
    if (mismaCuenta && clave && vueltasConSesion.current++ < 3) return;

    if (!secreto) return;
    const estado = await estadoAprobacion(supabase, secreto);
    if (estado === "aprobada") return continuar();
    if (estado === "usada") return mismaCuenta ? irAdentro() : terminar("usada");
    if (estado === "rechazada") return terminar("rechazada");
    if (estado === "vencida" || estado === "no_existe") return terminar("vencida");
  }, [correo, clave, secreto, continuar, irAdentro, terminar]);

  // Revisa cada 3 s (15 s si la pestaña está oculta) durante 10 minutos,
  // y al volver a esta pestaña o cuando otra pestaña inicia sesión.
  useEffect(() => {
    if (final || pausado) return;
    const supabase = supabaseNavegador();
    let vivo = true;
    let temporizador: ReturnType<typeof setTimeout>;
    const inicio = Date.now();

    const ciclo = async () => {
      if (!vivo) return;
      await revisar();
      if (!vivo || terminado.current) return;
      if (Date.now() - inicio > DIEZ_MIN) return setPausado(true);
      temporizador = setTimeout(ciclo, document.hidden ? 15_000 : 3_000);
    };
    temporizador = setTimeout(ciclo, 2_000);

    const alVolver = () => {
      if (!document.hidden) revisar();
    };
    document.addEventListener("visibilitychange", alVolver);
    window.addEventListener("focus", alVolver);
    const suscripcion = supabase?.auth.onAuthStateChange((evento) => {
      // Fuera del aviso de Supabase, para no bloquear su cliente
      if (evento === "SIGNED_IN") setTimeout(revisar, 0);
    });

    return () => {
      vivo = false;
      clearTimeout(temporizador);
      document.removeEventListener("visibilitychange", alVolver);
      window.removeEventListener("focus", alVolver);
      suscripcion?.data.subscription.unsubscribe();
    };
  }, [revisar, final, pausado]);

  // Espera entre correos (1, 2 y 5 minutos; ver lib/dispositivo)
  useEffect(() => {
    setEspera(esperaParaEnviar(correo));
  }, [correo]);
  useEffect(() => {
    if (espera <= 0) return;
    const t = setTimeout(() => setEspera((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [espera]);

  async function alReenviar() {
    const falta = esperaParaEnviar(correo);
    if (falta > 0) return setEspera(falta);
    setReenviando(true);
    setError(null);
    setAviso(null);
    registrarEnvio(correo);
    const fallo = await reenviar();
    setReenviando(false);
    setEspera(esperaParaEnviar(correo) || 60);
    if (fallo) return setError(fallo);
    setAviso("Te enviamos un correo nuevo. Usa el más reciente.");
  }

  // Recuperar la cuenta: entra aquí con la contraseña nueva y este dispositivo queda de confianza
  async function entrarConNueva(e: React.FormEvent) {
    e.preventDefault();
    const supabase = supabaseNavegador();
    if (!supabase || !nuevaClave) return;
    setEntrando(true);
    setError(null);
    const { error } = await supabase.auth.signInWithPassword({ email: correo, password: nuevaClave });
    if (error) {
      setEntrando(false);
      return setError("Esa no es la contraseña nueva que creaste. Revísala e inténtalo otra vez.");
    }
    if (secreto) await confiarDispositivo(secreto);
    irAdentro();
  }

  // El enlace llegó a esta pestaña: aquí mismo se crea la contraseña nueva
  if (recuperacion) {
    return (
      <form onSubmit={guardarClaveCreada} className="flex flex-col gap-4">
        <div className="flex flex-col items-center gap-2 text-center">
          <span className="flex h-14 w-14 items-center justify-center rounded-full bg-marca-tinte text-2xl" aria-hidden="true">
            🔑
          </span>
          <h2 className="text-lg font-bold">Crea tu contraseña nueva</h2>
          <p className="text-sm text-tinta-suave">Abriste el enlace del correo. Escribe tu contraseña nueva para entrar.</p>
        </div>
        <CampoTexto
          etiqueta="Contraseña nueva"
          type="password"
          autoComplete="new-password"
          value={claveCreada}
          onChange={(e) => setClaveCreada(e.target.value)}
          ayuda="Mínimo 8 caracteres. Mejor si mezclas letras y números."
          minLength={8}
          required
          autoFocus
        />
        {error && <Aviso tono="error">{error}</Aviso>}
        <Boton type="submit" ancho tamano="lg" cargando={entrando}>
          Guardar y entrar
        </Boton>
      </form>
    );
  }

  if (final === "nueva_clave") {
    return (
      <form onSubmit={entrarConNueva} className="flex flex-col gap-4">
        <Aviso tono="exito" titulo="Tu contraseña se cambió">
          Escribe la contraseña nueva que creaste para entrar aquí.
        </Aviso>
        <CampoTexto
          etiqueta="Contraseña nueva"
          type="password"
          autoComplete="current-password"
          value={nuevaClave}
          onChange={(e) => setNuevaClave(e.target.value)}
          required
          autoFocus
        />
        {error && <Aviso tono="error">{error}</Aviso>}
        <Boton type="submit" ancho cargando={entrando}>
          Entrar
        </Boton>
      </form>
    );
  }

  if (final) {
    const otraVez =
      tipo === "registro"
        ? "Regístrate de nuevo para recibir otro."
        : tipo === "recuperacion"
          ? "Pide la recuperación de nuevo para recibir otro."
          : "Vuelve a ingresar para recibir otro.";
    const textos: Record<Exclude<Final, "nueva_clave">, { tono: "error" | "aviso" | "info"; titulo: string; detalle: string }> = {
      rechazada: {
        tono: "error",
        titulo: tipo === "recuperacion" ? "Se anuló la recuperación" : "Este ingreso fue rechazado",
        detalle:
          tipo === "recuperacion"
            ? "Desde el enlace del correo se respondió “No pedí esto”. La contraseña no cambió."
            : "Desde el enlace del correo se respondió “No fui yo”, así que este dispositivo no puede entrar.",
      },
      vencida: {
        tono: "aviso",
        titulo: "Este código ya no sirve",
        detalle: `Venció (dura 10 minutos) o pediste uno más nuevo. ${otraVez}`,
      },
      usada: {
        tono: "info",
        titulo: "Ya entraste desde otro lugar",
        detalle: "Este ingreso se completó en otra pestaña o dispositivo. Si quieres entrar aquí, ingresa de nuevo.",
      },
      entrar_a_mano: {
        tono: "info",
        titulo: tipo === "registro" ? "Tu cuenta quedó confirmada" : "Ya está aprobado",
        detalle: "Ingresa con tu correo y contraseña para continuar.",
      },
    };
    const t = textos[final];
    return (
      <div className="flex flex-col gap-4">
        <Aviso tono={t.tono} titulo={t.titulo}>
          {t.detalle}
        </Aviso>
        {onVolver && final !== "entrar_a_mano" ? (
          <Boton ancho onClick={onVolver}>
            {tipo === "registro" ? "Volver a registrarme" : tipo === "recuperacion" ? "Pedir otro código" : "Volver a ingresar"}
          </Boton>
        ) : (
          <Boton ancho href={`/ingresar?next=${encodeURIComponent(destino)}`}>
            Ir a Ingresar
          </Boton>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col items-center gap-3 text-center">
        <span className="flex h-14 w-14 items-center justify-center rounded-full bg-marca-tinte">
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#6D28D9" strokeWidth="2" aria-hidden="true">
            <rect x="3" y="5" width="18" height="14" rx="2" />
            <path d="M3 7l9 6 9-6" />
          </svg>
        </span>
        <h2 className="text-lg font-bold">Revisa tu correo</h2>
        {explicacion && <p className="rounded-xl bg-marca-tinte px-3 py-2 text-sm text-marca-texto">{explicacion}</p>}
        <p className="text-sm text-tinta-suave">
          Te enviamos un código a <strong className="text-tinta">{correo}</strong>. Si no lo ves, revisa spam.
        </p>
      </div>

      <form onSubmit={confirmarCodigo} className="flex flex-col gap-3">
        <CampoTexto
          etiqueta="Código del correo"
          inputMode="numeric"
          autoComplete="one-time-code"
          value={codigo}
          onChange={(e) => {
            setCodigo(e.target.value.replace(/\D/g, "").slice(0, 10));
            setError(null);
          }}
          placeholder="123456"
          ayuda={
            tipo === "recuperacion"
              ? "Después vas a crear tu contraseña nueva. El código dura 10 minutos."
              : "El código dura 10 minutos."
          }
          className="text-center font-mono text-2xl! tracking-[0.4em]"
          autoFocus
        />
        <Boton type="submit" ancho tamano="lg" cargando={entrando} disabled={codigo.length < 6}>
          {tipo === "recuperacion" ? "Continuar" : "Confirmar"}
        </Boton>
      </form>

      <p className="text-center text-xs text-tinta-suave">
        {/* Sin secreto (sin la migración 025 o entrando sin contraseña) el botón solo sirve en este navegador */}
        ¿El correo trae un botón? También puedes tocarlo
        {secreto ? ", aquí o en tu celular: esta pantalla seguirá sola." : " en este mismo navegador."}
      </p>

      <div className="flex items-center justify-center gap-3 rounded-xl border border-borde p-3 text-sm" role="status" aria-live="polite">
        {pausado ? (
          <>
            <span className="text-tinta-suave">¿Ya tocaste el botón del correo?</span>
            <Boton
              tamano="sm"
              variante="suave"
              onClick={() => {
                setPausado(false);
                revisar();
              }}
            >
              Revisar ahora
            </Boton>
          </>
        ) : (
          <>
            <span className="h-5 w-5 shrink-0 animate-spin rounded-full border-[3px] border-marca-tinte border-t-marca" aria-hidden="true" />
            <span className="font-medium text-tinta">{entrando ? "Revisando…" : "Esperando el código o el botón del correo…"}</span>
          </>
        )}
      </div>

      {error && <Aviso tono="error">{error}</Aviso>}
      {aviso && !error && <Aviso tono="exito">{aviso}</Aviso>}

      <div className="flex flex-col items-center gap-2 text-sm">
        <button
          type="button"
          onClick={alReenviar}
          disabled={espera > 0 || reenviando}
          className="font-bold text-marca disabled:font-normal disabled:text-tinta-tenue"
        >
          {reenviando ? "Enviando…" : espera > 0 ? `Reenviar correo en ${espera} s` : "Reenviar correo"}
        </button>
        {onVolver && (
          <button type="button" onClick={onVolver} className="text-tinta-suave underline-offset-2 hover:underline">
            {tipo === "dispositivo" ? "Volver" : "Usar otro correo"}
          </button>
        )}
      </div>
    </div>
  );
}
