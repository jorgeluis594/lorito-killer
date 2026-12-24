import { hasPermission } from "@/authorization/helpers";
import type { UserRole } from "@/authorization/types";

/** Origen que la pantalla de partida pone en `?from=` al abrir el detalle. */
export const ORDER_DETAIL_ORIGINS = [
  "pending_orders",
  "cash_shift",
  "sales",
] as const;

export type OrderDetailOrigin = (typeof ORDER_DETAIL_ORIGINS)[number];

export type OrderDetailExit = Readonly<{ label: string; href: string }>;

type Input = Readonly<{
  /** Valor crudo de `?from=`; cualquier otro texto cuenta como sin origen. */
  from: string | null | undefined;
  role: UserRole;
  /** El pedido está por cobrar (de la integración, sin comprobante, no anulado). */
  isCollectible: boolean;
  hasRestaurant: boolean;
}>;

const PENDING_ORDERS: OrderDetailExit = {
  label: "Volver a Pedidos por cobrar",
  href: "/dashboard/pending_orders",
};
const CASH_SHIFTS: OrderDetailExit = {
  label: "Volver a Caja chica",
  href: "/dashboard/cash_shifts",
};
const SALES: OrderDetailExit = {
  label: "Volver a Ventas",
  href: "/dashboard/sales_reports",
};
const TABLES: OrderDetailExit = {
  label: "Volver a Mesas",
  href: "/dashboard/tables",
};
const HOME: OrderDetailExit = { label: "Ir al inicio", href: "/dashboard" };

const isOrigin = (value: unknown): value is OrderDetailOrigin =>
  ORDER_DETAIL_ORIGINS.includes(value as OrderDetailOrigin);

/**
 * Destino de la flecha del detalle y del botón de «No encontramos este
 * pedido». Vuelve al origen si el rol puede abrirlo y, si no, a la primera
 * pantalla que el rol sí abre. Pura: no lee nada.
 */
export function resolveOrderDetailExit({
  from,
  role,
  isCollectible,
  hasRestaurant,
}: Input): OrderDetailExit {
  const can = (resource: Parameters<typeof hasPermission>[1], action: "read" | "create") =>
    hasPermission(role, resource, action);

  const available: Record<OrderDetailOrigin | "tables", OrderDetailExit | null> = {
    pending_orders: can("payments", "create") ? PENDING_ORDERS : null,
    cash_shift: can("cash_shifts", "read") ? CASH_SHIFTS : null,
    sales: can("reports", "read") ? SALES : null,
    tables: hasRestaurant && can("tables", "read") ? TABLES : null,
  };

  if (isOrigin(from) && available[from]) return available[from];
  if (isCollectible && available.pending_orders) return available.pending_orders;
  return (
    available.sales ?? available.cash_shift ?? available.tables ?? HOME
  );
}
