"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as EventoTeclado,
  type ReactNode,
} from "react";
import { usePathname } from "next/navigation";
import { Boton } from "./Boton";
import { Campo, CampoTexto } from "./Campo";
import { Aviso } from "./Aviso";
import { cx } from "./cx";

// Ventanas propias de EasyFut en vez de confirm(), prompt() y alert() del navegador:
//   const { confirmar, pedirTexto, avisar } = useDialogo();
//   if (await confirmar({ titulo: "¿Cancelar?", peligro: true, accion: () => cancelar() })) …
// "accion" corre con la ventana abierta: si devuelve un texto, es un error y la ventana lo
// muestra sin cerrarse (así el dueño ve qué pasó y puede reintentar).

export type DatoDialogo = { etiqueta: string; valor: ReactNode; mono?: boolean };

type Base = {
  titulo: string;
  mensaje?: ReactNode;
  /** Filas "etiqueta: valor" para revisar antes de confirmar (monto, nombre, hora…) */
  datos?: DatoDialogo[];
  /** Texto del botón principal (por defecto "Confirmar") */
  boton?: string;
  /** Texto del botón para volver (por defecto "Volver") */
  cancelar?: string;
  /** Acción que no se deshace fácil: botón rojo y el foco empieza en "Volver" */
  peligro?: boolean;
};

export type OpcionesConfirmar = Base & {
  accion?: () => Promise<string | null | void>;
};

export type CampoDialogo = {
  etiqueta: string;
  inicial?: string;
  placeholder?: string;
  ayuda?: ReactNode;
  inputMode?: "text" | "numeric" | "decimal";
  multilinea?: boolean;
  max?: number;
  requerido?: boolean;
  validar?: (valor: string) => string | null;
  vistaPrevia?: (valor: string) => ReactNode;
};

export type OpcionesPedirTexto = Base & {
  campo: CampoDialogo;
  accion?: (valor: string) => Promise<string | null | void>;
};

export type OpcionesAvisar = { titulo: string; mensaje?: ReactNode; datos?: DatoDialogo[]; boton?: string };

type Pedido =
  | { id: number; tipo: "confirmar"; op: OpcionesConfirmar; resolver: (v: boolean) => void }
  | { id: number; tipo: "texto"; op: OpcionesPedirTexto; resolver: (v: string | null) => void }
  | { id: number; tipo: "avisar"; op: OpcionesAvisar; resolver: () => void };

type ApiDialogo = {
  confirmar: (op: OpcionesConfirmar) => Promise<boolean>;
  pedirTexto: (op: OpcionesPedirTexto) => Promise<string | null>;
  avisar: (op: OpcionesAvisar) => Promise<void>;
};

const Contexto = createContext<ApiDialogo | null>(null);

function textoPlano(nodo: ReactNode): string {
  return typeof nodo === "string" || typeof nodo === "number" ? String(nodo) : "";
}

// Si falta el proveedor (no debería pasar), se usan las ventanas del navegador
const RESPALDO: ApiDialogo = {
  async confirmar(op) {
    if (process.env.NODE_ENV !== "production") console.warn("useDialogo sin <ProveedorDialogo>");
    if (!window.confirm([op.titulo, textoPlano(op.mensaje)].filter(Boolean).join("\n\n"))) return false;
    const error = op.accion ? await op.accion() : null;
    if (typeof error === "string" && error) {
      window.alert(error);
      return false;
    }
    return true;
  },
  async pedirTexto(op) {
    const valor = window.prompt(op.titulo, op.campo.inicial ?? "");
    if (valor === null) return null;
    const error = op.accion ? await op.accion(valor) : null;
    if (typeof error === "string" && error) {
      window.alert(error);
      return null;
    }
    return valor;
  },
  async avisar(op) {
    window.alert([op.titulo, textoPlano(op.mensaje)].filter(Boolean).join("\n\n"));
  },
};

/** Ventanas de confirmación, texto y aviso de EasyFut. */
export function useDialogo(): ApiDialogo {
  return useContext(Contexto) ?? RESPALDO;
}

/** Atajo: const confirmar = useConfirmar(); */
export function useConfirmar() {
  return useDialogo().confirmar;
}

export function ProveedorDialogo({ children }: { children: ReactNode }) {
  const [cola, setCola] = useState<Pedido[]>([]);
  const siguienteId = useRef(1);
  const pathname = usePathname();

  const agregar = useCallback((p: Omit<Pedido, "id">) => {
    setCola((c) => [...c, { ...p, id: siguienteId.current++ } as Pedido]);
  }, []);

  const api = useMemo<ApiDialogo>(
    () => ({
      confirmar: (op) => new Promise<boolean>((resolver) => agregar({ tipo: "confirmar", op, resolver })),
      pedirTexto: (op) => new Promise<string | null>((resolver) => agregar({ tipo: "texto", op, resolver })),
      avisar: (op) => new Promise<void>((resolver) => agregar({ tipo: "avisar", op, resolver })),
    }),
    [agregar]
  );

  // Al cambiar de página, lo que quedaba abierto se da por cancelado (menos lo que ya se está
  // guardando: eso termina solo y le avisa a quien lo pidió si salió bien)
  const colaRef = useRef(cola);
  colaRef.current = cola;
  useEffect(() => {
    return () => {
      for (const p of colaRef.current) if (!EN_CURSO.has(p)) resolverCancelado(p);
      setCola([]);
    };
  }, [pathname]);

  const actual = cola[0];
  const quitar = useCallback((id: number) => setCola((c) => c.filter((p) => p.id !== id)), []);

  return (
    <Contexto.Provider value={api}>
      {children}
      {actual && <Ventana key={actual.id} pedido={actual} alTerminar={() => quitar(actual.id)} />}
    </Contexto.Provider>
  );
}

/** Ventanas cuya acción se está guardando en este momento */
const EN_CURSO = new WeakSet<Pedido>();

function resolverCancelado(p: Pedido) {
  if (p.tipo === "confirmar") p.resolver(false);
  else if (p.tipo === "texto") p.resolver(null);
  else p.resolver();
}

const ENFOCABLES =
  'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

function Ventana({ pedido, alTerminar }: { pedido: Pedido; alTerminar: () => void }) {
  const dialogo = useRef<HTMLDialogElement>(null);
  const botonPrincipal = useRef<HTMLButtonElement>(null);
  const botonVolver = useRef<HTMLButtonElement>(null);
  const campoRef = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const resuelto = useRef(false);
  const montada = useRef(true);
  // Dónde empezó el clic: arrastrar una selección de texto hasta el fondo no cierra la ventana
  const inicioClic = useRef<EventTarget | null>(null);
  const idTitulo = useId();
  const idMensaje = useId();

  const op = pedido.op;
  const campo = pedido.tipo === "texto" ? pedido.op.campo : null;
  const peligro = pedido.tipo !== "avisar" && !!(op as Base).peligro;
  const [valor, setValor] = useState(campo?.inicial ?? "");
  const [tocado, setTocado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const errorCampo = campo
    ? campo.requerido && !valor.trim()
      ? "Este dato es obligatorio."
      : campo.max && valor.length > campo.max
        ? `Máximo ${campo.max} caracteres.`
        : (campo.validar?.(valor) ?? null)
    : null;

  const terminar = useCallback(
    (aceptado: boolean, texto?: string) => {
      if (resuelto.current) return;
      resuelto.current = true;
      if (pedido.tipo === "confirmar") pedido.resolver(aceptado);
      else if (pedido.tipo === "texto") pedido.resolver(aceptado ? (texto ?? "") : null);
      else pedido.resolver();
      alTerminar();
    },
    [pedido, alTerminar]
  );

  const cancelar = useCallback(() => {
    if (!ocupado) terminar(false);
  }, [ocupado, terminar]);

  // Abrir: se recuerda dónde estaba el foco para devolverlo al cerrar
  useLayoutEffect(() => {
    // En desarrollo React monta, desmonta y vuelve a montar: sin esto la ventana creía
    // estar cerrada y, si la acción fallaba, se cerraba sin mostrar el error
    montada.current = true;
    const d = dialogo.current;
    const previo = document.activeElement as HTMLElement | null;
    const scrollAntes = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    try {
      if (d && !d.open) d.showModal();
    } catch {
      d?.setAttribute("open", "");
    }
    if (campoRef.current) {
      campoRef.current.focus();
      campoRef.current.select?.();
    } else if (peligro) botonVolver.current?.focus();
    else botonPrincipal.current?.focus();

    return () => {
      montada.current = false;
      document.documentElement.style.overflow = scrollAntes;
      if (d?.open) d.close();
      if (previo && previo.isConnected) previo.focus({ preventScroll: true });
    };
    // Solo al abrir y cerrar esta ventana
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function alTeclear(e: EventoTeclado<HTMLDialogElement>) {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      cancelar();
      return;
    }
    if (e.key !== "Tab" || !dialogo.current) return;
    // El foco da la vuelta dentro de la ventana
    const enfocables = Array.from(dialogo.current.querySelectorAll<HTMLElement>(ENFOCABLES));
    if (enfocables.length === 0) return;
    const primero = enfocables[0];
    const ultimo = enfocables[enfocables.length - 1];
    if (e.shiftKey && document.activeElement === primero) {
      e.preventDefault();
      ultimo.focus();
    } else if (!e.shiftKey && document.activeElement === ultimo) {
      e.preventDefault();
      primero.focus();
    }
  }

  async function aceptar(e: FormEvent) {
    e.preventDefault();
    if (ocupado) return;
    if (pedido.tipo === "avisar") return terminar(true);
    if (campo) {
      setTocado(true);
      if (errorCampo) {
        campoRef.current?.focus();
        return;
      }
    }
    if (pedido.op.accion) {
      setOcupado(true);
      setError(null);
      let resultado: string | null | void;
      EN_CURSO.add(pedido);
      try {
        resultado = pedido.tipo === "texto" ? await pedido.op.accion!(valor) : await pedido.op.accion!();
      } catch {
        resultado = "No se pudo completar. Revisa tu conexión e inténtalo de nuevo.";
      } finally {
        EN_CURSO.delete(pedido);
      }
      if (typeof resultado === "string" && resultado) {
        // La ventana ya se cerró (cambió de página): quien la pidió sabe que no se hizo
        if (!montada.current) return terminar(false);
        setError(resultado);
        setOcupado(false);
        return;
      }
    }
    terminar(true, valor);
  }

  const datos = op.datos;
  const textoBoton = op.boton ?? (pedido.tipo === "avisar" ? "Entendido" : "Confirmar");
  const textoVolver = pedido.tipo !== "avisar" ? ((op as Base).cancelar ?? "Volver") : null;

  return (
    <dialog
      ref={dialogo}
      role={peligro ? "alertdialog" : "dialog"}
      aria-modal="true"
      aria-labelledby={idTitulo}
      aria-describedby={op.mensaje ? idMensaje : undefined}
      aria-busy={ocupado || undefined}
      onKeyDown={alTeclear}
      onCancel={(e) => {
        e.preventDefault();
        cancelar();
      }}
      onClose={() => {
        // El navegador la cerró por su cuenta (por ejemplo, el botón "atrás" de Android)
        if (!resuelto.current && !dialogo.current?.open) terminar(false);
      }}
      onMouseDown={(e) => {
        inicioClic.current = e.target;
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && inicioClic.current === e.currentTarget) cancelar();
      }}
      className="fixed inset-0 m-0 h-full max-h-none w-full max-w-none items-end justify-center bg-transparent p-0 backdrop:bg-black/40 open:flex sm:items-center"
    >
      <form
        onSubmit={aceptar}
        className="flex max-h-[90dvh] w-full max-w-md animate-aparecer flex-col gap-4 overflow-y-auto rounded-t-3xl bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-[#1B1B1B] shadow-xl sm:rounded-3xl"
      >
        <h2 id={idTitulo} className="text-lg font-bold leading-snug">
          {op.titulo}
        </h2>
        {op.mensaje && (
          <div id={idMensaje} className="text-sm text-[#4A4A4A]">
            {op.mensaje}
          </div>
        )}
        {datos && datos.length > 0 && (
          <dl className="divide-y divide-[#E3E3E3] rounded-2xl border border-[#E3E3E3] text-sm">
            {datos.map((d) => (
              <div key={d.etiqueta} className="flex justify-between gap-4 px-3 py-2.5">
                <dt className="text-[#5A5A5A]">{d.etiqueta}</dt>
                <dd className={cx("text-right font-bold", d.mono && "font-mono tracking-wide")}>{d.valor}</dd>
              </div>
            ))}
          </dl>
        )}
        {campo &&
          (campo.multilinea ? (
            <CampoTexto
              ref={campoRef}
              etiqueta={campo.etiqueta}
              placeholder={campo.placeholder}
              ayuda={campo.ayuda}
              error={tocado ? errorCampo : null}
              value={valor}
              maxLength={campo.max}
              onChange={(e) => setValor(e.target.value)}
              disabled={ocupado}
            />
          ) : (
            <Campo
              ref={campoRef}
              etiqueta={campo.etiqueta}
              placeholder={campo.placeholder}
              ayuda={campo.ayuda}
              error={tocado ? errorCampo : null}
              inputMode={campo.inputMode}
              autoComplete="off"
              value={valor}
              maxLength={campo.max}
              onChange={(e) => setValor(e.target.value)}
              disabled={ocupado}
            />
          ))}
        {campo?.vistaPrevia && !errorCampo && valor.trim() && (
          <p className="text-sm font-bold text-[#6D28D9]">{campo.vistaPrevia(valor)}</p>
        )}
        {error && <Aviso tono="error">{error}</Aviso>}
        <div className="flex gap-2">
          {textoVolver && (
            <button
              ref={botonVolver}
              type="button"
              onClick={cancelar}
              disabled={ocupado}
              className="flex-1 rounded-xl border border-[#E3E3E3] py-3 text-sm font-bold text-[#1B1B1B] disabled:opacity-50"
            >
              {textoVolver}
            </button>
          )}
          <Boton
            ref={botonPrincipal}
            type="submit"
            variante={peligro ? "peligroFuerte" : "principal"}
            tamano="lg"
            cargando={ocupado}
            className="flex-[2] text-sm"
          >
            {textoBoton}
          </Boton>
        </div>
      </form>
    </dialog>
  );
}
