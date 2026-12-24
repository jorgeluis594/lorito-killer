import { Prisma } from "@prisma/client";
import type { CollectibleSummary } from "@/order/collection-schema";

/**
 * Resumen de Pedidos por cobrar (producto §2). Regla pura que la consulta SQL
 * de `listCollectibleOrders` replica y una prueba de integración compara:
 *
 * - «Saldo por cobrar» suma y cuenta «Pendiente» y «Pago parcial» (pagado < total).
 * - «Abonos recibidos sin saldar» suma lo pagado en «Pago parcial» y «Por emitir
 *   comprobante» (pagado ≤ total, incluido 0 = 0).
 * - «Pagado de más» va aparte, con su suma (pagado − total) y su cuenta.
 *
 * Calcula con `Prisma.Decimal`; la conversión a `number` es solo para presentar.
 */
export function summarizeCollectibleOrders(
  orders: ReadonlyArray<{
    total: Prisma.Decimal.Value;
    paid: Prisma.Decimal.Value;
  }>,
): CollectibleSummary {
  let balanceDue = new Prisma.Decimal(0);
  let balanceDueCount = 0;
  let unsettledAbonos = new Prisma.Decimal(0);
  let overpaid = new Prisma.Decimal(0);
  let overpaidCount = 0;

  for (const order of orders) {
    const total = new Prisma.Decimal(order.total);
    const paid = new Prisma.Decimal(order.paid);
    if (paid.gt(total)) {
      overpaid = overpaid.plus(paid.sub(total));
      overpaidCount += 1;
      continue;
    }
    unsettledAbonos = unsettledAbonos.plus(paid);
    if (paid.lt(total)) {
      balanceDue = balanceDue.plus(total.sub(paid));
      balanceDueCount += 1;
    }
  }

  return {
    balanceDue: balanceDue.toNumber(),
    balanceDueCount,
    unsettledAbonos: unsettledAbonos.toNumber(),
    overpaid: overpaid.toNumber(),
    overpaidCount,
  };
}
