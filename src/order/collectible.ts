import { Prisma } from "@prisma/client";

/**
 * Pedido por cobrar: de la integración (`externalRef`), sin sesión de mesa,
 * sin comprobante y ni anulado ni completado. Predicado único de la lista, el
 * cobro y la anulación.
 */
export const collectibleOrderWhere = (
  companyId: string,
): Prisma.OrderWhereInput => ({
  companyId,
  externalRef: { not: null },
  tableSession: null,
  documents: { none: {} },
  status: { notIn: ["CANCELLED", "COMPLETED"] },
});

export type CollectibleState =
  | "pending"
  | "partial"
  | "overpaid"
  | "zero_balance"
  | "paid";

/**
 * Estado visible derivado del total y de los pagos vigentes (nunca de
 * `paymentStatus`, que una revisión o una anulación dejan atrás).
 * Calcula con `Prisma.Decimal`.
 */
export function collectibleState(input: {
  total: Prisma.Decimal;
  paid: Prisma.Decimal;
  hasDocument: boolean;
}): CollectibleState {
  const { total, paid, hasDocument } = input;
  if (hasDocument) return "paid";
  if (paid.gt(total)) return "overpaid";
  if (paid.eq(total)) return "zero_balance";
  if (paid.gt(0)) return "partial";
  return "pending";
}
