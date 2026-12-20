import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import type { OrderItemModifierSnapshot } from "@/order/types";

/**
 * Persistencia de los pedidos `PROVIDED` de la API de integraciones (§5.14).
 * Toda función recibe el `tx` de una transacción explícita y nunca usa
 * `prisma()`: las lecturas y escrituras de un mismo caso de uso viajan juntas.
 * Todo se filtra por `companyId`.
 */
type Tx = Prisma.TransactionClient;

export type ProvidedItemRecord = Readonly<{
  id: string;
  externalRef: string;
  productId: string;
  quantity: Prisma.Decimal;
  unitPrice: Prisma.Decimal;
  description: string | null;
  notes: string | null;
  modifiersKey: string;
  modifiers: ReadonlyArray<OrderItemModifierSnapshot>;
}>;

export type ProvidedOrderRecord = Readonly<{
  id: string;
  externalRef: string;
  total: Prisma.Decimal;
  status: string;
  paymentStatus: string;
  clientRevisionRef: string | null;
  clientRevision: number | null;
  hasDocument: boolean;
  /** En el orden en que se guardaron (el del cuerpo al crear). */
  items: ReadonlyArray<ProvidedItemRecord>;
}>;

export type ProvidedLineWrite = Readonly<{
  id: string;
  externalRef: string;
  productId: string;
  quantity: Prisma.Decimal;
  unitPrice: Prisma.Decimal;
  /** cantidad × precio unitario, redondeado a 2 decimales. */
  subtotal: Prisma.Decimal;
  description: string | null;
  notes: string | null;
  modifiersKey: string;
  modifiers: ReadonlyArray<OrderItemModifierSnapshot>;
}>;

export type ProductForLines = Readonly<{
  id: string;
  unitType: "UNIT" | "KG" | null;
}>;

const itemsInclude = {
  orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  include: { modifiers: { orderBy: [{ sortOrder: "asc" }, { id: "asc" }] } },
} satisfies Prisma.Order$orderItemsArgs;

type OrderRow = Prisma.OrderGetPayload<{
  include: {
    orderItems: typeof itemsInclude;
    documents: { select: { id: true } };
  };
}>;

const toRecord = (row: OrderRow): ProvidedOrderRecord => ({
  id: row.id,
  externalRef: row.externalRef as string,
  total: row.total,
  status: row.status,
  paymentStatus: row.paymentStatus,
  clientRevisionRef: row.clientRevisionRef,
  clientRevision: row.clientRevision,
  hasDocument: row.documents.length > 0,
  items: row.orderItems.map((item) => ({
    id: item.id,
    externalRef: item.externalRef as string,
    productId: item.productId,
    quantity: item.quantity,
    unitPrice: item.productPrice,
    description: item.description,
    notes: item.notes,
    modifiersKey: item.modifiersKey,
    modifiers: item.modifiers.map((m) => ({
      modifierId: m.modifierId,
      optionId: m.optionId,
      modifierName: m.modifierName,
      optionName: m.optionName,
      quantity: m.quantity,
      cost: m.cost.toNumber(),
      modifierExternalRef: m.modifierExternalRef,
      optionExternalRef: m.optionExternalRef,
      sortOrder: m.sortOrder,
    })),
  })),
});

/** Pedido por (`companyId`, `externalRef`) con sus líneas y copias; `null` si no existe. */
export async function findProvidedOrder(
  tx: Tx,
  companyId: string,
  externalRef: string,
): Promise<ProvidedOrderRecord | null> {
  const row = await tx.order.findFirst({
    where: { companyId, externalRef },
    include: { orderItems: itemsInclude, documents: { select: { id: true } } },
  });
  return row ? toRecord(row) : null;
}

/**
 * Bloquea la fila del pedido (`FOR UPDATE`) y lo lee. Serializa las revisiones
 * del mismo pedido y un cobro que lo toque.
 */
export async function lockProvidedOrder(
  tx: Tx,
  companyId: string,
  externalRef: string,
): Promise<ProvidedOrderRecord | null> {
  const locked = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "Order"
    WHERE "companyId" = ${companyId} AND "externalRef" = ${externalRef}
    FOR UPDATE`;
  if (locked.length === 0) return null;
  return findProvidedOrder(tx, companyId, externalRef);
}

/** Productos de la empresa en una sola consulta (`id IN`). */
export async function findProductsForLines(
  tx: Tx,
  companyId: string,
  productIds: ReadonlyArray<string>,
): Promise<ProductForLines[]> {
  if (productIds.length === 0) return [];
  return tx.product.findMany({
    where: { companyId, id: { in: [...new Set(productIds)] } },
    select: { id: true, unitType: true },
  });
}

export async function customerExists(
  tx: Tx,
  companyId: string,
  customerId: string,
): Promise<boolean> {
  return (
    (await tx.customer.count({ where: { id: customerId, companyId } })) > 0
  );
}

export async function sellerExists(
  tx: Tx,
  companyId: string,
  sellerId: string,
): Promise<boolean> {
  return (await tx.user.count({ where: { id: sellerId, companyId } })) > 0;
}

const modifierRows = (
  companyId: string,
  lines: ReadonlyArray<ProvidedLineWrite>,
): Prisma.OrderItemModifierCreateManyInput[] =>
  lines.flatMap((line) =>
    line.modifiers.map((m) => ({
      id: randomUUID(),
      companyId,
      orderItemId: line.id,
      modifierId: m.modifierId,
      optionId: m.optionId,
      modifierName: m.modifierName,
      optionName: m.optionName,
      quantity: m.quantity,
      cost: m.cost,
      modifierExternalRef: m.modifierExternalRef,
      optionExternalRef: m.optionExternalRef,
      sortOrder: m.sortOrder,
    })),
  );

/**
 * `createdAt` crece una milésima por línea: así la relectura (`ORDER BY
 * createdAt`) devuelve las líneas en el orden del cuerpo aunque el `createMany`
 * comparta el instante de la transacción.
 */
const itemRows = (
  orderId: string,
  lines: ReadonlyArray<ProvidedLineWrite>,
  base: Date,
): Prisma.OrderItemCreateManyInput[] =>
  lines.map((line, index) => ({
    id: line.id,
    orderId,
    productId: line.productId,
    quantity: line.quantity,
    discountAmount: 0,
    netTotal: line.subtotal,
    total: line.subtotal,
    productPrice: line.unitPrice,
    basePrice: null,
    priceSource: "PROVIDED",
    notes: line.notes,
    description: line.description,
    externalRef: line.externalRef,
    modifiersKey: line.modifiersKey,
    createdAt: new Date(base.getTime() + index),
  }));

export type CreateProvidedOrderInput = Readonly<{
  companyId: string;
  externalRef: string;
  customerId: string | null;
  sellerId: string | null;
  total: Prisma.Decimal;
  lines: ReadonlyArray<ProvidedLineWrite>;
}>;

/**
 * Pedido de la API: `RETAIL`, `PENDING`, `PENDING`, sin caja, con `externalRef`;
 * líneas `PROVIDED` y copias en un `createMany` cada una. Devuelve el id.
 */
export async function createProvidedOrder(
  tx: Tx,
  input: CreateProvidedOrderInput,
): Promise<string> {
  const orderId = randomUUID();
  await tx.order.create({
    data: {
      id: orderId,
      companyId: input.companyId,
      customerId: input.customerId,
      sellerId: input.sellerId,
      discountAmount: 0,
      netTotal: input.total,
      total: input.total,
      status: "PENDING",
      paymentStatus: "PENDING",
      orderType: "RETAIL",
      externalRef: input.externalRef,
    },
  });
  await tx.orderItem.createMany({
    data: itemRows(orderId, input.lines, new Date()),
  });
  await tx.orderItemModifier.createMany({
    data: modifierRows(input.companyId, input.lines),
  });
  return orderId;
}

export type ReplaceProvidedLinesInput = Readonly<{
  companyId: string;
  orderId: string;
  /** Líneas que ya existían y siguen en el cuerpo. */
  updated: ReadonlyArray<ProvidedLineWrite>;
  /** Subconjunto de `updated` cuyas copias cambian (se borran y se recrean). */
  updatedWithNewModifiers: ReadonlyArray<string>;
  added: ReadonlyArray<ProvidedLineWrite>;
  removedItemIds: ReadonlyArray<string>;
}>;

/**
 * Un número fijo de enunciados: `deleteMany` de las líneas ausentes y de las
 * copias que cambian, un `UPDATE … FROM (VALUES …)` de las emparejadas y un
 * `createMany` de las líneas y otro de las copias nuevas.
 */
export async function replaceProvidedLines(
  tx: Tx,
  input: ReplaceProvidedLinesInput,
): Promise<void> {
  const { orderId, companyId } = input;

  if (input.removedItemIds.length > 0) {
    await tx.orderItem.deleteMany({
      where: {
        orderId,
        order: { companyId },
        id: { in: [...input.removedItemIds] },
      },
    });
  }
  if (input.updatedWithNewModifiers.length > 0) {
    await tx.orderItemModifier.deleteMany({
      where: {
        companyId,
        orderItemId: { in: [...input.updatedWithNewModifiers] },
      },
    });
  }
  if (input.updated.length > 0) {
    const values = input.updated.map(
      (line) => Prisma.sql`(${line.id}::text, ${line.productId}::text,
        ${line.quantity.toString()}::numeric, ${line.unitPrice.toString()}::numeric,
        ${line.subtotal.toString()}::numeric, ${line.notes}::text,
        ${line.description}::text, ${line.modifiersKey}::text)`,
    );
    await tx.$executeRaw`
      UPDATE "OrderItem" AS o SET
        "productId" = v."productId", "quantity" = v."quantity",
        "productPrice" = v."productPrice", "netTotal" = v."total", "total" = v."total",
        "notes" = v."notes", "description" = v."description",
        "modifiersKey" = v."modifiersKey", "updatedAt" = now()
      FROM (VALUES ${Prisma.join(values)})
        AS v("id", "productId", "quantity", "productPrice", "total", "notes", "description", "modifiersKey")
      WHERE o."id" = v."id" AND o."orderId" = ${orderId}
        AND EXISTS (SELECT 1 FROM "Order" ord WHERE ord."id" = ${orderId} AND ord."companyId" = ${companyId})`;
  }
  if (input.added.length > 0) {
    await tx.orderItem.createMany({
      data: itemRows(orderId, input.added, new Date()),
    });
  }
  const withNewCopies = [
    ...input.added,
    ...input.updated.filter((line) =>
      input.updatedWithNewModifiers.includes(line.id),
    ),
  ];
  await tx.orderItemModifier.createMany({
    data: modifierRows(companyId, withNewCopies),
  });
}

/**
 * Guarda siempre `total`, la revisión y `revisedAt = now()` en la fila `Order`,
 * aunque el total no cambie: la escritura incondicional hace que un cobro
 * `Serializable` concurrente reciba `40001` y reintente con el saldo nuevo
 * (§5.10). `paymentStatus` no cambia.
 */
export async function setClientRevision(
  tx: Tx,
  input: Readonly<{
    companyId: string;
    orderId: string;
    total: Prisma.Decimal;
    revisionRef: string;
    revisionNumber: number;
  }>,
): Promise<void> {
  await tx.order.update({
    where: { id: input.orderId, companyId: input.companyId },
    data: {
      total: input.total,
      netTotal: input.total,
      clientRevisionRef: input.revisionRef,
      clientRevision: input.revisionNumber,
      revisedAt: new Date(),
    },
  });
}

export const providedOrderRepository = {
  findProvidedOrder,
  lockProvidedOrder,
  findProductsForLines,
  customerExists,
  sellerExists,
  createProvidedOrder,
  replaceProvidedLines,
  setClientRevision,
};
export type ProvidedOrderRepository = typeof providedOrderRepository;
export type ProvidedOrderTx = Tx;
