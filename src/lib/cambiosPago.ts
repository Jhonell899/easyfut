// Cambios de medios de pago en el admin (migración 047): qué cambió, filtros y avisos.
// Sin imports de la app: lo prueba tests/cambiosPago.test.ts con node.

export type Cambio = {
  id: string;
  cuando: string;
  cancha_id: string;
  cancha_nombre: string;
  dueno_nombre: string | null;
  autor_nombre: string | null;
  autor_correo: string | null;
  autor_es_dueno: boolean | null;
  antes: Record<string, string> | null;
  despues: Record<string, string> | null;
  // 047 (no vienen si falta la migración)
  revisado_en?: string | null;
  revisado_por?: string | null;
};

/** Cada dato de los medios de pago, en el orden en que se muestra. */
export const CAMPOS: { clave: string; texto: string }[] = [
  { clave: "yape", texto: "Yape" },
  { clave: "plin", texto: "Plin" },
  { clave: "titular", texto: "Titular" },
  { clave: "banco", texto: "Banco" },
  { clave: "cuenta", texto: "Cuenta" },
  { clave: "cci", texto: "CCI" },
  { clave: "deposito", texto: "Depósito" },
  { clave: "qr", texto: "QR" },
  { clave: "efectivo", texto: "Efectivo" },
];

export type Medio = "yape" | "plin" | "banco" | "qr" | "efectivo" | "deposito";

/** Los botones del filtro «Medio» y qué datos cuenta cada uno. */
export const MEDIOS: { clave: Medio; texto: string; campos: string[] }[] = [
  { clave: "yape", texto: "Yape", campos: ["yape"] },
  { clave: "plin", texto: "Plin", campos: ["plin"] },
  { clave: "banco", texto: "Banco", campos: ["banco", "cuenta", "cci", "titular"] },
  { clave: "deposito", texto: "Depósito", campos: ["deposito"] },
  { clave: "qr", texto: "QR", campos: ["qr"] },
  { clave: "efectivo", texto: "Efectivo", campos: ["efectivo"] },
];

export type Filtro = {
  estado: "pendientes" | "todos";
  medio: Medio | "todos";
  quien: "todos" | "ajeno" | "primera";
  periodo: "todo" | "24h" | "7d" | "30d";
  texto: string;
};

export const FILTRO_INICIAL: Filtro = { estado: "pendientes", medio: "todos", quien: "todos", periodo: "todo", texto: "" };

const HORAS: Record<Filtro["periodo"], number | null> = { todo: null, "24h": 24, "7d": 24 * 7, "30d": 24 * 30 };

const valor = (m: Record<string, string> | null | undefined, clave: string) => (m?.[clave] ?? "").trim();

/** Las claves cuyo valor cambió (las que se agregaron, quitaron o cambiaron). */
export function camposCambiados(c: Cambio): string[] {
  return CAMPOS.map((f) => f.clave).filter((k) => valor(c.antes, k) !== valor(c.despues, k));
}

/** La primera vez que la cancha pone sus medios de pago. */
export function esPrimera(c: Cambio): boolean {
  return c.antes === null || Object.keys(c.antes).length === 0;
}

/** Lo cambió alguien que no es el dueño de la cancha. */
export function esAjeno(c: Cambio): boolean {
  return c.autor_es_dueno === false;
}

export function estaPendiente(c: Cambio): boolean {
  return !c.revisado_en;
}

/** Qué pasó con un dato: se agregó, se quitó o cambió (null si quedó igual). */
export function tipoDeCambio(c: Cambio, clave: string): "agregado" | "quitado" | "cambiado" | null {
  const antes = valor(c.antes, clave);
  const despues = valor(c.despues, clave);
  if (antes === despues) return null;
  if (!antes) return "agregado";
  if (!despues) return "quitado";
  return "cambiado";
}

function normalizar(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
}

/** Aplica los filtros del admin. */
export function filtrarCambios(lista: Cambio[], f: Filtro, ahora: Date = new Date()): Cambio[] {
  const horas = HORAS[f.periodo];
  const desde = horas === null ? null : ahora.getTime() - horas * 3600_000;
  const texto = normalizar(f.texto);
  const medio = MEDIOS.find((m) => m.clave === f.medio);
  return lista.filter((c) => {
    if (f.estado === "pendientes" && !estaPendiente(c)) return false;
    if (f.quien === "ajeno" && !esAjeno(c)) return false;
    if (f.quien === "primera" && !esPrimera(c)) return false;
    if (desde !== null && new Date(c.cuando).getTime() < desde) return false;
    if (medio && !camposCambiados(c).some((k) => medio.campos.includes(k))) return false;
    if (texto) {
      const donde = normalizar(
        [c.cancha_nombre, c.dueno_nombre, c.autor_nombre, c.autor_correo, ...Object.values(c.despues ?? {})].join(" ")
      );
      if (!donde.includes(texto)) return false;
    }
    return true;
  });
}

/** Sin la 047 la base no sabe qué está revisado: el admin sigue viendo la lista sin avisos. */
export function falta047(msg: string): boolean {
  return /does not exist|schema cache|Could not find the function/i.test(msg);
}
