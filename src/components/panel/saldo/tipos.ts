import { creditosDeRecarga } from "@/lib/creditos";

export type Saldo = {
  saldo: number;
  precio_reserva: number;
  reservas_disponibles: number;
  yape_numero: string | null;
  yape_titular: string | null;
  bcp_cuenta: string | null;
  bcp_cci: string | null;
  bcp_titular: string | null;
  bono_porcentaje: number;
  bono_desde: number;
  bono_hasta: string | null;
  reservas_mes: number;
  gastado_mes: number;
  /** Recargas de hasta este monto se suman al instante (022) */
  auto_hasta: number;
  recarga_auto_bloqueada: boolean;
  /** El pago debe venir de este nombre y número (022) */
  mi_nombre: string | null;
  mi_celular: string | null;
};

export type Recarga = {
  id: string;
  monto: number;
  /** Créditos del paquete (032); vacío = 1 crédito por sol */
  creditos?: number | null;
  medio: string;
  operacion: string;
  estado: string;
  /** no_aplica, por_verificar (sumada al instante), verificada o fallida (022) */
  verificacion: string;
  nota: string | null;
  created_at: string;
};

export type Movimiento = { id: string; tipo: string; monto: number; detalle: string | null; created_at: string };

export type Medio = "yape" | "bcp";

/** Paquete de créditos que arma el admin (032). */
export type Paquete = { id: string; creditos: number; precio: number };

/** Créditos que da una recarga (paquete + promoción, con tope de S/ 0.80 por crédito). */
export function calculadora(saldo: Saldo) {
  const precio = Number(saldo.precio_reserva);
  const bonoPct = Number(saldo.bono_porcentaje);
  const bonoDesde = Number(saldo.bono_desde);
  const creditosDe = (pagado: number, paquete: number | null = null) =>
    creditosDeRecarga(pagado, paquete, bonoPct, bonoDesde);
  return {
    precio,
    bonoPct,
    bonoDesde,
    creditosDe,
    reservasDe: (pagado: number, paquete: number | null = null) =>
      precio > 0 ? Math.floor(creditosDe(pagado, paquete) / precio) : 0,
  };
}

/** Cuenta BCP con guiones (191-12345678-0-12) y CCI por bloques. */
export function formatoCuenta(n: string) {
  if (n.length === 14) return n.replace(/(\d{3})(\d{8})(\d)(\d{2})/, "$1-$2-$3-$4");
  if (n.length === 13) return n.replace(/(\d{3})(\d{7})(\d)(\d{2})/, "$1-$2-$3-$4");
  if (n.length === 20) return n.replace(/(\d{3})(\d{3})(\d{12})(\d{2})/, "$1-$2-$3-$4");
  return n;
}
