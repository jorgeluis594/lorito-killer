import { Prisma } from "@prisma/client";
import { log } from "@/lib/log";
import { isUniqueViolation } from "@/integration/http";
import type { PresentableOrder } from "@/integration/presenters";
import type { CreateOrderBody } from "@/integration/schemas";
import type {
  IntegrationContext,
  IntegrationResponse,
} from "@/integration/types";
import {
  failure,
  toLineWrite,
  toPresentable,
  validateLines,
  type IntegrationOrderDeps,
} from "@/integration/use-cases/provided-order-support";

/** Transacción de la API (`ReadCommitted`): `timeout` y `maxWait` explícitos. */
export const INTEGRATION_TX_OPTIONS = {
  timeout: 15000,
  maxWait: 5000,
} as const;

/**
 * Crea un pedido de la API (`api-integraciones.md §5.2`, diseño §5.14).
 * Idempotente por (`companyId`, `referenciaExterna`): uno existente responde
 * `reutilizado: true` sin comparar el cuerpo. El cliente y el vendedor se
 * referencian, nunca se crean. Solo un `P2002` de `Order` sobre (`companyId`,
 * `externalRef`) —dos `POST` simultáneos— se traduce a `reutilizado`;
 * cualquier otra excepción sube y la ruta responde `500 ERROR_INTERNO`.
 */
export async function createIntegrationOrder(
  deps: IntegrationOrderDeps,
  context: IntegrationContext,
  body: CreateOrderBody,
): Promise<IntegrationResponse<PresentableOrder>> {
  const { companyId } = context;
  const { repo } = deps;

  try {
    return await deps.runInTransaction(async (tx) => {
      const existing = await repo.findProvidedOrder(
        tx,
        companyId,
        body.referenciaExterna,
      );
      if (existing)
        return {
          success: true,
          data: toPresentable(existing, { reused: true }),
        };

      if (
        body.clienteId &&
        !(await repo.customerExists(tx, companyId, body.clienteId))
      ) {
        return failure("NO_ENCONTRADO", "El cliente no existe en la empresa", [
          { campo: "clienteId", valor: body.clienteId },
        ]);
      }
      if (
        body.vendedorId &&
        !(await repo.sellerExists(tx, companyId, body.vendedorId))
      ) {
        return failure("NO_ENCONTRADO", "El vendedor no existe en la empresa", [
          { campo: "vendedorId", valor: body.vendedorId },
        ]);
      }

      const validated = await validateLines({
        tx,
        repo,
        companyId,
        lines: body.lineas,
        total: body.total,
      });
      if (!("lines" in validated)) return validated;

      const orderId = await repo.createProvidedOrder(tx, {
        companyId,
        externalRef: body.referenciaExterna,
        customerId: body.clienteId ?? null,
        sellerId: body.vendedorId ?? null,
        total: new Prisma.Decimal(body.total),
        lines: validated.lines.map((line) => toLineWrite(line)),
      });

      const created = await repo.findProvidedOrder(
        tx,
        companyId,
        body.referenciaExterna,
      );
      if (!created || created.id !== orderId) {
        throw new Error("El pedido recién creado no se pudo releer");
      }
      return {
        success: true,
        data: toPresentable(created, {
          reused: false,
          requestOrder: body.lineas.map((l) => l.referenciaExterna),
        }),
      };
    });
  } catch (error) {
    if (!isUniqueViolation(error, "Order", ["companyId", "externalRef"]))
      throw error;

    log.info("integration_order_create_race", { route: "POST /orders" });
    const winner = await deps.runInTransaction((tx) =>
      repo.findProvidedOrder(tx, companyId, body.referenciaExterna),
    );
    if (!winner) throw error;
    return { success: true, data: toPresentable(winner, { reused: true }) };
  }
}
