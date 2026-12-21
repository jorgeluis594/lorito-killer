import { basePrisma } from "@/lib/prisma";
import { providedOrderRepository } from "@/order/provided-order-repository";
import { INTEGRATION_TX_OPTIONS } from "@/integration/use-cases/create-order";
import type { IntegrationOrderDeps } from "@/integration/use-cases/provided-order-support";

/**
 * Dependencias reales de las rutas de pedidos: transacción interactiva sobre el
 * cliente raíz (`basePrisma`, nunca el de un `withinTransaction`), `ReadCommitted`
 * y `timeout` de 15 s.
 */
export const integrationOrderDeps: IntegrationOrderDeps = {
  runInTransaction: (fn) =>
    basePrisma().$transaction(fn, INTEGRATION_TX_OPTIONS),
  repo: providedOrderRepository,
};
