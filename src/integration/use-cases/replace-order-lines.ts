import { Prisma } from "@prisma/client";
import type { PresentableOrder } from "@/integration/presenters";
import type { ReplaceOrderLinesBody } from "@/integration/schemas";
import type {
  IntegrationContext,
  IntegrationResponse,
} from "@/integration/types";
import { decideRevision } from "@/integration/use-cases/decide-revision";
import {
  failure,
  toLineWrite,
  toPresentable,
  validateLines,
  type IntegrationOrderDeps,
} from "@/integration/use-cases/provided-order-support";

/**
 * Reemplaza las líneas de un pedido de la API (`api-integraciones.md §5.3`,
 * diseño §5.14): una transacción con el pedido bloqueado (`FOR UPDATE`).
 * `decideRevision` va primero (reintento, conflicto, obsoleta, comprobante);
 * si aplica, empareja por `referenciaExterna`, valida igual que al crear
 * (un modificador u opción inactivo se acepta solo en una línea que ya lo
 * tenía), compara el total y guarda siempre `total`, la revisión y
 * `revisedAt` en la fila `Order`. No traduce ningún `P2002`.
 */
export async function replaceIntegrationOrderLines(
  deps: IntegrationOrderDeps,
  context: IntegrationContext,
  orderExternalRef: string,
  body: ReplaceOrderLinesBody,
): Promise<IntegrationResponse<PresentableOrder>> {
  const { companyId } = context;
  const { repo } = deps;

  return deps.runInTransaction(async (tx) => {
    const order = await repo.lockProvidedOrder(tx, companyId, orderExternalRef);
    if (!order) {
      return failure(
        "NO_ENCONTRADO",
        "El pedido no existe o no fue creado por la API",
        [{ campo: "referenciaExterna", valor: orderExternalRef }],
      );
    }

    const decision = decideRevision({
      applied: { ref: order.clientRevisionRef, number: order.clientRevision },
      incoming: { ref: body.revisionReferencia, number: body.revisionNumero },
      hasDocument: order.hasDocument,
    });
    if (decision.outcome === "reject")
      return failure(decision.code, decision.message);
    if (decision.outcome === "replay") {
      return {
        success: true,
        data: toPresentable(order, {
          reused: true,
          // El reintento repite la revisión aplicada: sus líneas salen en el orden del cuerpo.
          requestOrder: body.lineas.map((l) => l.referenciaExterna),
          appliedRevision: order.clientRevision ?? body.revisionNumero,
        }),
      };
    }

    const existingByRef = new Map(
      order.items.map((item) => [item.externalRef, item]),
    );
    const validated = await validateLines({
      tx,
      repo,
      companyId,
      lines: body.lineas,
      total: body.total,
      existingByRef: new Map(
        order.items.map((item) => [
          item.externalRef,
          item.modifiers.map((m) => ({
            modifierId: m.modifierId,
            optionId: m.optionId,
          })),
        ]),
      ),
    });
    if (!("lines" in validated)) return validated;

    const updated: ReturnType<typeof toLineWrite>[] = [];
    const added: ReturnType<typeof toLineWrite>[] = [];
    const changedModifiers: string[] = [];
    for (const line of validated.lines) {
      const current = existingByRef.get(line.body.referenciaExterna);
      if (!current) {
        added.push(toLineWrite(line));
        continue;
      }
      updated.push(toLineWrite(line, current.id));
      // Copias congeladas: solo se rehacen si cambió la elección.
      if (current.modifiersKey !== line.modifiersKey)
        changedModifiers.push(current.id);
    }
    const keptRefs = new Set(body.lineas.map((l) => l.referenciaExterna));

    await repo.replaceProvidedLines(tx, {
      companyId,
      orderId: order.id,
      updated,
      updatedWithNewModifiers: changedModifiers,
      added,
      removedItemIds: order.items
        .filter((i) => !keptRefs.has(i.externalRef))
        .map((i) => i.id),
    });
    await repo.setClientRevision(tx, {
      companyId,
      orderId: order.id,
      total: new Prisma.Decimal(body.total),
      revisionRef: body.revisionReferencia,
      revisionNumber: body.revisionNumero,
    });

    const revised = await repo.findProvidedOrder(
      tx,
      companyId,
      orderExternalRef,
    );
    if (!revised) throw new Error("El pedido revisado no se pudo releer");
    return {
      success: true,
      data: toPresentable(revised, {
        reused: false,
        requestOrder: body.lineas.map((l) => l.referenciaExterna),
        appliedRevision: body.revisionNumero,
      }),
    };
  });
}
