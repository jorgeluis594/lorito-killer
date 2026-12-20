import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { findManagedModifiersByRefs } from "@/modifier/db_repository";
import { resolveProvidedSelections } from "@/modifier/use-cases/resolve-provided-selections";
import type { IntegrationLineBody } from "@/integration/schemas";
import type {
  IntegrationErrorCode,
  IntegrationFailure,
} from "@/integration/types";
import {
  lineSubtotal,
  totalMatches,
} from "@/integration/use-cases/total-matches";
import type { PresentableOrder } from "@/integration/presenters";
import type {
  ProvidedLineWrite,
  ProvidedOrderRecord,
  ProvidedOrderRepository,
  ProvidedOrderTx,
} from "@/order/provided-order-repository";

/** Dependencias de los casos de uso: la ruta inyecta la transacción real. */
export type IntegrationOrderDeps = Readonly<{
  runInTransaction: <T>(fn: (tx: ProvidedOrderTx) => Promise<T>) => Promise<T>;
  repo: ProvidedOrderRepository;
}>;

export const failure = (
  code: IntegrationErrorCode,
  message: string,
  details?: IntegrationFailure["details"],
): IntegrationFailure => ({
  success: false,
  code,
  message,
  ...(details && details.length > 0 ? { details } : {}),
});

type ValidateInput = Readonly<{
  tx: ProvidedOrderTx;
  repo: ProvidedOrderRepository;
  companyId: string;
  lines: ReadonlyArray<IntegrationLineBody>;
  total: string;
  /** Elecciones que cada línea ya tenía, por `referenciaExterna` (revisión). */
  existingByRef?: ReadonlyMap<
    string,
    ReadonlyArray<{ modifierId: string | null; optionId: string | null }>
  >;
}>;

export type ValidatedLine = Readonly<{
  requestIndex: number;
  body: IntegrationLineBody;
  quantity: Prisma.Decimal;
  unitPrice: Prisma.Decimal;
  subtotal: Prisma.Decimal;
  modifiersKey: string;
  modifiers: ProvidedLineWrite["modifiers"];
}>;

/**
 * Validaciones comunes de crear y revisar, en este orden: productos (404),
 * cantidad (422), precio (422), elecciones (422, todas juntas) y total (422).
 * Los códigos de cantidad y precio los fija este caso de uso: Zod deja pasar el
 * número y el signo para que lleguen aquí.
 */
export async function validateLines(
  input: ValidateInput,
): Promise<{ success: true; lines: ValidatedLine[] } | IntegrationFailure> {
  const { tx, repo, companyId, lines } = input;

  const products = await repo.findProductsForLines(
    tx,
    companyId,
    lines.map((l) => l.productoId),
  );
  const productById = new Map(products.map((p) => [p.id, p]));
  const missing = lines.flatMap((line, i) =>
    productById.has(line.productoId)
      ? []
      : [{ campo: `lineas[${i}].productoId`, valor: line.productoId }],
  );
  if (missing.length > 0) {
    return failure(
      "NO_ENCONTRADO",
      "Un producto no existe en la empresa",
      missing,
    );
  }

  const badQuantity = lines.flatMap((line, i) => {
    const isWeight = productById.get(line.productoId)?.unitType === "KG";
    const valid =
      Number.isFinite(line.cantidad) &&
      line.cantidad > 0 &&
      (isWeight || Number.isInteger(line.cantidad));
    return valid
      ? []
      : [{ campo: `lineas[${i}].cantidad`, valor: line.cantidad }];
  });
  if (badQuantity.length > 0) {
    return failure(
      "CANTIDAD_INVALIDA",
      "La cantidad debe ser mayor que 0, y entera si el producto es por unidad",
      badQuantity,
    );
  }

  const badPrice = lines.flatMap((line, i) =>
    new Prisma.Decimal(line.precioUnitario).isNegative()
      ? [{ campo: `lineas[${i}].precioUnitario`, valor: line.precioUnitario }]
      : [],
  );
  if (badPrice.length > 0) {
    return failure(
      "PRECIO_INVALIDO",
      "El precio unitario no puede ser negativo",
      badPrice,
    );
  }

  const refs = [
    ...new Set(
      lines.flatMap((l) => l.modificadores.map((m) => m.modificadorReferencia)),
    ),
  ];
  const managed = await findManagedModifiersByRefs(companyId, refs, tx);
  const resolved = resolveProvidedSelections(
    lines.map((line, index) => ({
      index,
      selections: line.modificadores,
      existing: input.existingByRef?.get(line.referenciaExterna),
    })),
    managed,
  );
  if (!resolved.success) {
    return failure(
      resolved.errors[0].code,
      "Una elección de modificador no es válida",
      resolved.errors.map((e) => ({
        campo: e.campo,
        ...(e.valor !== undefined ? { valor: e.valor } : {}),
      })),
    );
  }

  const validated = lines.map<ValidatedLine>((body, index) => {
    const quantity = new Prisma.Decimal(body.cantidad);
    const unitPrice = new Prisma.Decimal(body.precioUnitario);
    const selection = resolved.lines[index];
    return {
      requestIndex: index,
      body,
      quantity,
      unitPrice,
      subtotal: lineSubtotal({ quantity, unitPrice }),
      modifiersKey: selection.modifiersKey,
      modifiers: selection.modifiers,
    };
  });

  if (!totalMatches(validated, input.total)) {
    return failure(
      "TOTAL_NO_COINCIDE",
      "El total no coincide con la suma de los subtotales de las líneas (cantidad × precio unitario, cada uno redondeado a 2 decimales)",
      [{ campo: "total", valor: input.total }],
    );
  }
  return { success: true, lines: validated };
}

export const toLineWrite = (
  line: ValidatedLine,
  id: string = randomUUID(),
): ProvidedLineWrite => ({
  id,
  externalRef: line.body.referenciaExterna,
  productId: line.body.productoId,
  quantity: line.quantity,
  unitPrice: line.unitPrice,
  subtotal: line.subtotal,
  description: line.body.descripcion ?? null,
  notes: line.body.notas ?? null,
  modifiersKey: line.modifiersKey,
  modifiers: line.modifiers,
});

/**
 * Del registro a lo que presenta la API. `requestOrder` (referencias en el orden
 * del cuerpo) fija el orden de las líneas; sin él, el de la base.
 */
export function toPresentable(
  record: ProvidedOrderRecord,
  options: {
    reused: boolean;
    requestOrder?: ReadonlyArray<string>;
    appliedRevision?: number;
  },
): PresentableOrder {
  const position = new Map(options.requestOrder?.map((ref, i) => [ref, i]));
  return {
    id: record.id,
    externalRef: record.externalRef,
    reused: options.reused,
    total: record.total,
    status: record.status,
    paymentStatus: record.paymentStatus,
    ...(options.appliedRevision !== undefined
      ? { appliedRevision: options.appliedRevision }
      : {}),
    lines: record.items.map((item, storedIndex) => ({
      id: item.id,
      externalRef: item.externalRef,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      description: item.description,
      notes: item.notes,
      modifiers: item.modifiers,
      requestIndex: position.get(item.externalRef) ?? storedIndex,
    })),
  };
}
