import { Prisma } from "@prisma/client";
import prisma, { basePrisma } from "@/lib/prisma";
import { log } from "@/lib/log";
import { isSerializationConflict } from "@/lib/prisma-errors";
import { isFeatureEnabled } from "@/feature-flags";
import type { AuthorizedUser } from "@/authorization/server";
import type { BillingCredentials } from "@/document/types";
import type { Order, OrderItemModifierSnapshot } from "@/order/types";
import { collectibleOrderWhere, collectibleState } from "@/order/collectible";
import type { CollectibleState } from "@/order/collectible";
import { currentPaymentWhere } from "@/order/current-payments";
import { decideCollection } from "@/order/use-cases/decide-collection";
import {
  buildPayments,
  paymentRecordData,
  toPrismaPaymentMethod,
} from "@/order/use-cases/build-payments";
import {
  groupDisplayLines,
  type DisplayLine,
} from "@/order/use-cases/group-display-lines";
import { settleOrder, stockLineItem } from "@/order/settle-order-repository";
import {
  COLLECTION_MESSAGES,
  collectionFailure,
  type CollectibleListResult,
  type CollectibleOrderRow,
  type CollectibleOrderView,
  type CollectionFailure,
  type CollectionResponse,
  type CollectionResult,
  type CollectOrderPaymentInput,
} from "@/order/collection-schema";

type Tx = Prisma.TransactionClient;

export const COLLECTIBLE_PAGE_SIZE = 20;
const MAX_ATTEMPTS = 3;

// ---------------------------------------------------------------------------
// Predicado en SQL. El del índice parcial
// (`"externalRef" IS NOT NULL AND status NOT IN ('CANCELLED', 'COMPLETED')`)
// va escrito como literales, nunca como parámetros, para que el planificador
// use `Order_companyId_createdAt_collectible_idx` también con planes
// genéricos. Solo `companyId` es parámetro.
// ---------------------------------------------------------------------------
const collectibleWhereSql = (companyId: string) => Prisma.sql`
  "companyId" = ${companyId}
  AND "externalRef" IS NOT NULL AND status NOT IN ('CANCELLED', 'COMPLETED')
  AND "tableSessionId" IS NULL
  AND NOT EXISTS (SELECT 1 FROM "Document" d WHERE d."orderId" = "Order".id)`;

/** ¿La empresa tiene algún pedido por cobrar? Un `SELECT 1 … LIMIT 1` sobre el índice parcial. */
export async function hasCollectibleOrders(
  companyId: string,
  db: Pick<Prisma.TransactionClient, "$queryRaw"> = prisma(),
): Promise<boolean> {
  const rows = await db.$queryRaw<{ ok: number }[]>`
    SELECT 1 AS ok FROM "Order" WHERE ${collectibleWhereSql(companyId)} LIMIT 1`;
  return rows.length > 0;
}

export type CollectibleListQuery = Readonly<{
  search?: string;
  state?: Exclude<CollectibleState, "paid">;
  page?: number;
}>;

const toDecimal = (value: unknown) => new Prisma.Decimal(String(value ?? 0));

const stateFilterSql = (state: CollectibleListQuery["state"]) => {
  switch (state) {
    case "pending":
      return Prisma.sql`AND pay.paid = 0 AND c.total > 0`;
    case "partial":
      return Prisma.sql`AND pay.paid > 0 AND pay.paid < c.total`;
    case "overpaid":
      return Prisma.sql`AND pay.paid > c.total`;
    case "zero_balance":
      return Prisma.sql`AND pay.paid = c.total`;
    default:
      return Prisma.empty;
  }
};

/**
 * Pedidos por cobrar de la empresa: una consulta SQL paginada (20, los más
 * antiguos primero) que no carga líneas, y el resumen de §2 (agregados sobre
 * todo el conjunto, sin paginar ni filtrar). `summarizeCollectibleOrders`
 * fija la regla y esta consulta la replica.
 */
export async function listCollectibleOrders(
  companyId: string,
  query: CollectibleListQuery = {},
  db: Pick<Prisma.TransactionClient, "$queryRaw"> = prisma(),
): Promise<CollectibleListResult> {
  const page = Math.max(1, Math.floor(query.page ?? 1));
  const offset = (page - 1) * COLLECTIBLE_PAGE_SIZE;
  const term = query.search?.trim();
  const like = term ? `%${term.replace(/[\\%_]/g, "\\$&")}%` : null;
  const searchSql = like
    ? Prisma.sql`AND (c."externalRef" ILIKE ${like} OR cu."legalName" ILIKE ${like} OR cu."documentNumber" ILIKE ${like})`
    : Prisma.empty;
  const stateSql = stateFilterSql(query.state);

  const base = Prisma.sql`
    WITH c AS (
      SELECT id, "externalRef", "createdAt", total, "customerId", "sellerId"
      FROM "Order"
      WHERE ${collectibleWhereSql(companyId)}
    )`;
  const joins = Prisma.sql`
    FROM c
    LEFT JOIN "Customer" cu ON cu.id = c."customerId"
    LEFT JOIN "User" u ON u.id = c."sellerId"
    LEFT JOIN LATERAL (
      SELECT COALESCE(SUM(p.amount), 0) AS paid FROM "Payment" p
      WHERE p."orderId" = c.id AND p."voidedAt" IS NULL
    ) pay ON true`;

  const [rows, counted, summaryRows] = await Promise.all([
    db.$queryRaw<
      {
        id: string;
        externalRef: string | null;
        createdAt: Date;
        total: unknown;
        paid: unknown;
        customerName: string | null;
        sellerName: string | null;
      }[]
    >`${base} SELECT c.id, c."externalRef", c."createdAt", c.total, pay.paid,
        cu."legalName" AS "customerName", u.name AS "sellerName"
      ${joins} WHERE true ${searchSql} ${stateSql}
      ORDER BY c."createdAt" ASC, c.id ASC
      LIMIT ${COLLECTIBLE_PAGE_SIZE} OFFSET ${offset}`,
    db.$queryRaw<{ n: number }[]>`${base} SELECT COUNT(*)::int AS n
      ${joins} WHERE true ${searchSql} ${stateSql}`,
    db.$queryRaw<
      {
        balanceDue: unknown;
        balanceDueCount: number;
        unsettledAbonos: unknown;
        overpaid: unknown;
        overpaidCount: number;
      }[]
    >`${base} SELECT
        COALESCE(SUM(c.total - pay.paid) FILTER (WHERE pay.paid < c.total), 0) AS "balanceDue",
        (COUNT(*) FILTER (WHERE pay.paid < c.total))::int AS "balanceDueCount",
        COALESCE(SUM(pay.paid) FILTER (WHERE pay.paid <= c.total), 0) AS "unsettledAbonos",
        COALESCE(SUM(pay.paid - c.total) FILTER (WHERE pay.paid > c.total), 0) AS "overpaid",
        (COUNT(*) FILTER (WHERE pay.paid > c.total))::int AS "overpaidCount"
      ${joins}`,
  ]);

  const summaryRow = summaryRows[0];
  return {
    rows: rows.map((row): CollectibleOrderRow => {
      const total = toDecimal(row.total);
      const paid = toDecimal(row.paid);
      return {
        id: row.id,
        externalRef: row.externalRef,
        customerName: row.customerName,
        sellerName: row.sellerName,
        total: total.toNumber(),
        paid: paid.toNumber(),
        balance: total.sub(paid).toNumber(),
        state: collectibleState({ total, paid, hasDocument: false }),
        createdAt: row.createdAt,
      };
    }),
    page,
    pageSize: COLLECTIBLE_PAGE_SIZE,
    totalRows: counted[0]?.n ?? 0,
    summary: {
      balanceDue: toDecimal(summaryRow?.balanceDue).toNumber(),
      balanceDueCount: summaryRow?.balanceDueCount ?? 0,
      unsettledAbonos: toDecimal(summaryRow?.unsettledAbonos).toNumber(),
      overpaid: toDecimal(summaryRow?.overpaid).toNumber(),
      overpaidCount: summaryRow?.overpaidCount ?? 0,
    },
    loadedAt: new Date(),
  };
}

// ---------------------------------------------------------------------------
// Lectura de un pedido por cobrar para la pantalla de cobro.
// ---------------------------------------------------------------------------

const paymentMethodOf = (method: string) =>
  method.toLowerCase() as "cash" | "credit_card" | "debit_card" | "wallet";

type CollectibleLine = DisplayLine & {
  name: string;
  notes: string | null;
  description: string | null;
  isDish: boolean;
};

/** Pedido por cobrar con líneas agrupadas, pagos y estado; `null` si no cumple el predicado o es de otra empresa. */
export async function findCollectibleOrder(
  companyId: string,
  orderId: string,
): Promise<CollectibleOrderView | null> {
  const db = prisma();
  const order = await db.order.findFirst({
    where: { id: orderId, ...collectibleOrderWhere(companyId) },
    select: {
      id: true,
      externalRef: true,
      createdAt: true,
      status: true,
      paymentStatus: true,
      total: true,
      customer: {
        select: {
          id: true,
          legalName: true,
          documentType: true,
          documentNumber: true,
          address: true,
        },
      },
      seller: { select: { id: true, name: true } },
      orderItems: {
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: {
          id: true,
          productId: true,
          quantity: true,
          productPrice: true,
          basePrice: true,
          priceSource: true,
          modifiersKey: true,
          externalRef: true,
          description: true,
          notes: true,
          discountAmount: true,
          netTotal: true,
          total: true,
          createdAt: true,
          product: { select: { name: true, productType: true } },
          modifiers: {
            orderBy: [{ sortOrder: "asc" }, { modifierName: "asc" }],
          },
        },
      },
      payments: {
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: {
          id: true,
          method: true,
          amount: true,
          balanceAfter: true,
          createdAt: true,
          cashShiftId: true,
          data: true,
          voidedAt: true,
          voidedById: true,
          voidReason: true,
          cashShift: { select: { status: true } },
        },
      },
    },
  });
  if (!order) return null;

  const userIds = order.payments.flatMap((p) => [
    ...((p.data as { confirmedById?: string } | null)?.confirmedById
      ? [(p.data as { confirmedById: string }).confirmedById]
      : []),
    ...(p.voidedById ? [p.voidedById] : []),
  ]);
  const names = new Map<string, string | null>();
  if (userIds.length) {
    const users = await db.user.findMany({
      where: { id: { in: [...new Set(userIds)] } },
      select: { id: true, name: true },
    });
    for (const user of users) names.set(user.id, user.name);
  }

  const current = order.payments.filter((p) => p.voidedAt === null);
  const paid = current.reduce(
    (sum, p) => sum.plus(p.amount),
    new Prisma.Decimal(0),
  );
  const lines: CollectibleLine[] = order.orderItems.map((item) => ({
    id: item.id,
    productId: item.productId,
    name: item.product.name,
    quantity: item.quantity.toNumber(),
    productPrice: item.productPrice.toNumber(),
    basePrice: item.basePrice?.toNumber() ?? null,
    priceSource: item.priceSource.toLowerCase() as "catalog" | "provided",
    modifiersKey: item.modifiersKey,
    modifiers: item.modifiers.map(
      (m): OrderItemModifierSnapshot => ({
        modifierId: m.modifierId,
        optionId: m.optionId,
        modifierName: m.modifierName,
        optionName: m.optionName,
        quantity: m.quantity,
        cost: m.cost.toNumber(),
        modifierExternalRef: m.modifierExternalRef,
        optionExternalRef: m.optionExternalRef,
        sortOrder: m.sortOrder,
      }),
    ),
    externalRef: item.externalRef,
    description: item.description,
    notes: item.notes,
    discountAmount: item.discountAmount.toNumber(),
    netTotal: item.netTotal.toNumber(),
    total: item.total.toNumber(),
    createdAt: item.createdAt,
    isDish: item.product.productType === "DISH",
  }));

  return {
    id: order.id,
    externalRef: order.externalRef,
    createdAt: order.createdAt,
    status: order.status,
    paymentStatus: order.paymentStatus,
    customer: order.customer
      ? {
          id: order.customer.id,
          name: order.customer.legalName,
          documentType: order.customer.documentType,
          documentNumber: order.customer.documentNumber,
          address: order.customer.address,
        }
      : null,
    seller: order.seller,
    total: order.total.toNumber(),
    paid: paid.toNumber(),
    balance: order.total.sub(paid).toNumber(),
    state: collectibleState({ total: order.total, paid, hasDocument: false }),
    lines: groupDisplayLines(lines, { isDish: (line) => line.isDish }).map(
      (line) => ({
        id: line.id,
        productId: line.productId,
        name: line.name,
        description: line.description,
        notes: line.notes,
        quantity: line.quantity,
        unitPrice: line.productPrice,
        total: line.total,
        modifiers: line.modifiers,
      }),
    ),
    payments: order.payments.map((p) => {
      const confirmedById = (p.data as { confirmedById?: string } | null)
        ?.confirmedById;
      return {
        id: p.id,
        method: paymentMethodOf(p.method),
        amount: p.amount.toNumber(),
        balanceAfter: p.balanceAfter?.toNumber() ?? null,
        createdAt: p.createdAt,
        cashShiftId: p.cashShiftId,
        shiftClosed: p.cashShift.status === "CLOSED",
        collectedByName: confirmedById
          ? names.get(confirmedById) ?? null
          : null,
        voidedAt: p.voidedAt,
        voidedByName: p.voidedById ? names.get(p.voidedById) ?? null : null,
        voidReason: p.voidReason,
      };
    }),
    hasClosedShiftAbonos: current.some((p) => p.cashShift.status === "CLOSED"),
    loadedAt: new Date(),
  };
}

// ---------------------------------------------------------------------------
// «Consultar estado del pago».
// ---------------------------------------------------------------------------

type OrderForResult = {
  id: string;
  total: Prisma.Decimal;
};

/**
 * Lo registrado con ese `collectionId`, acotado al pedido: un `collectionId`
 * de otro pedido nunca se consulta ni se devuelve. Una emisión no deja pago:
 * se reconoce porque el pedido ya tiene documento.
 */
async function recordedResult(
  tx: Pick<Tx, "payment" | "document">,
  order: OrderForResult,
  collectionId: string,
  { emission }: { emission: boolean },
): Promise<CollectionResult | null> {
  const payments = await tx.payment.findMany({
    where: { orderId: order.id, collectionId },
    select: { amount: true, method: true, balanceAfter: true },
  });
  if (payments.length) {
    const amount = payments.reduce(
      (sum, p) => sum.plus(p.amount),
      new Prisma.Decimal(0),
    );
    const balanceAfter = payments[0].balanceAfter ?? new Prisma.Decimal(0);
    if (balanceAfter.eq(0)) {
      const document = await tx.document.findFirst({
        where: { orderId: order.id },
        select: { id: true, documentType: true },
      });
      if (document)
        return {
          kind: "settled",
          orderId: order.id,
          documentId: document.id,
          documentType: document.documentType.toLowerCase(),
          total: order.total.toNumber(),
        };
    }
    return {
      kind: "abono",
      orderId: order.id,
      amount: amount.toNumber(),
      method:
        payments.length > 1 ? "combine" : payments[0].method.toLowerCase(),
      balance: balanceAfter.toNumber(),
    };
  }
  if (!emission) return null;
  const document = await tx.document.findFirst({
    where: { orderId: order.id },
    select: { id: true, documentType: true },
  });
  return document
    ? {
        kind: "emitted",
        orderId: order.id,
        documentId: document.id,
        documentType: document.documentType.toLowerCase(),
        total: order.total.toNumber(),
      }
    : null;
}

/** Busca lo registrado por un intento; `undefined` si el pedido no existe en la empresa. */
export async function findCollectionResult(
  companyId: string,
  orderId: string,
  collectionId: string,
  kind: "collect" | "emit",
): Promise<{ result: CollectionResult | null } | undefined> {
  const db = prisma();
  const order = await db.order.findFirst({
    where: { id: orderId, companyId },
    select: { id: true, total: true, externalRef: true, tableSessionId: true },
  });
  if (!order) return undefined;
  // Solo un intento de emisión sobre un pedido por cobrar (de la integración,
  // sin sesión) se reconoce por el documento; un cobro exige su pago.
  const emission =
    kind === "emit" &&
    order.externalRef !== null &&
    order.tableSessionId === null;
  return {
    result: await recordedResult(db, order, collectionId, { emission }),
  };
}

// ---------------------------------------------------------------------------
// Caja del cobro.
// ---------------------------------------------------------------------------

/**
 * Bloquea (`FOR UPDATE`) la caja de trabajo: la abierta de la empresa en
 * restaurantes, la abierta del usuario en el resto; solo `id` y `status`.
 * Nunca carga el turno completo. El orden de bloqueo es pedido → caja.
 */
export async function lockWorkingCashShift(
  tx: Pick<Tx, "$queryRaw">,
  user: Pick<AuthorizedUser, "id" | "companyId">,
  scope: { restaurant: boolean },
): Promise<{ id: string; status: string } | null> {
  const owner = scope.restaurant
    ? Prisma.sql`"companyId" = ${user.companyId}`
    : Prisma.sql`"userId" = ${user.id}`;
  const rows = await tx.$queryRaw<{ id: string; status: string }[]>`
    SELECT id, status FROM "CashShift"
    WHERE ${owner} AND status = 'OPEN'
    ORDER BY "openedAt" DESC, id ASC LIMIT 1 FOR UPDATE`;
  return rows[0] ?? null;
}

// ---------------------------------------------------------------------------
// Cobrar o emitir.
// ---------------------------------------------------------------------------

/** Rechazo de negocio: revierte la transacción y responde `failure`. */
class CollectionRejected extends Error {
  constructor(readonly failure: CollectionFailure) {
    super(failure.message);
  }
}

/** Falla inesperada con la etapa, para registrarla una sola vez en el borde. */
export class CollectionFailedError extends Error {
  constructor(
    readonly stage: "lock" | "decide" | "payments" | "settle" | "document",
    readonly code: string | undefined,
    readonly attempts: number,
    readonly original: unknown,
  ) {
    super(
      original instanceof Error ? original.message : "order collection failed",
    );
  }
}

export type CollectionDeps = Readonly<{
  /** Abre una transacción `Serializable` sobre el cliente raíz. */
  runInTransaction: <T>(callback: (tx: Tx) => Promise<T>) => Promise<T>;
  isRestaurant: (companyId: string) => Promise<boolean>;
  sleep: (ms: number) => Promise<void>;
}>;

const defaultDeps: CollectionDeps = {
  runInTransaction: (callback) =>
    basePrisma().$transaction(callback, {
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      timeout: 15000,
      maxWait: 5000,
    }),
  isRestaurant: (companyId) => isFeatureEnabled(companyId, "restaurants"),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

/** `P2002` del índice único parcial (`orderId`, `collectionId`, `method`): envío duplicado simultáneo. */
export function isCollectionIdConflict(error: unknown): boolean {
  if ((error as { code?: string }).code !== "P2002") return false;
  const target = (error as { meta?: { target?: unknown } }).meta?.target;
  return Array.isArray(target)
    ? target.includes("collectionId")
    : typeof target === "string" && target.includes("collectionId");
}

type OrderHeader = {
  id: string;
  total: Prisma.Decimal;
  netTotal: Prisma.Decimal;
  discountAmount: Prisma.Decimal;
  paymentStatus: "PENDING" | "PARTIAL" | "PAID";
  status: "PENDING" | "COMPLETED" | "CANCELLED";
  externalRef: string | null;
  tableSessionId: string | null;
  customerId: string | null;
  sellerId: string | null;
  cashShiftId: string | null;
  createdAt: Date;
};

export type CollectionOutcome = Readonly<{
  response: CollectionResponse;
  /** Intentos usados y si un envío duplicado simultáneo se reintentó. */
  attempts: number;
  duplicateRetried: boolean;
  /** La respuesta es lo ya registrado para ese `collectionId`: no se escribió nada. */
  replayed: boolean;
}>;

const randomBackoff = (attempt: number) =>
  (50 + Math.floor(Math.random() * 101)) * attempt;

/**
 * Cobra, salda o emite un pedido por cobrar. Bloquea el pedido
 * (`SELECT … FOR UPDATE`), devuelve lo registrado si el `collectionId` ya se
 * usó en ese pedido, decide con `decideCollection`, bloquea la caja y escribe:
 * un abono solo toca pagos y `paymentStatus`; saldar o emitir llama a
 * `settleOrder` (stock, `PAID`, `COMPLETED`, `paidAt`, documento y outbox) en la
 * misma transacción `Serializable`. Hasta tres intentos ante un conflicto de
 * serialización o el `P2002` del `collectionId`.
 */
export async function collectOrderPayment(
  user: AuthorizedUser,
  input: CollectOrderPaymentInput,
  deps: CollectionDeps = defaultDeps,
): Promise<CollectionOutcome> {
  const restaurant = await deps.isRestaurant(user.companyId);
  let duplicateRetried = false;
  let replayed = false;
  let stage: CollectionFailedError["stage"] = "lock";

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    try {
      replayed = false;
      const response = await deps.runInTransaction((tx) => {
        stage = "lock";
        return collectInTransaction(
          tx,
          user,
          input,
          restaurant,
          (s) => {
            stage = s;
          },
          () => {
            replayed = true;
          },
        );
      });
      return { response, attempts: attempt, duplicateRetried, replayed };
    } catch (error) {
      if (error instanceof CollectionRejected)
        return {
          response: error.failure,
          attempts: attempt,
          duplicateRetried,
          replayed: false,
        };
      const duplicate = isCollectionIdConflict(error);
      if (
        (duplicate || isSerializationConflict(error)) &&
        attempt < MAX_ATTEMPTS
      ) {
        if (duplicate) {
          duplicateRetried = true;
          log.info("order_payment_duplicate_submission", {
            companyId: user.companyId,
            orderId: input.orderId,
            collectionId: input.collectionId,
            attempt,
          });
        }
        await deps.sleep(randomBackoff(attempt));
        continue;
      }
      throw new CollectionFailedError(
        stage,
        (error as { code?: string }).code,
        attempt,
        error,
      );
    }
  }
  /* c8 ignore next */
  throw new CollectionFailedError(stage, undefined, MAX_ATTEMPTS, undefined);
}

async function collectInTransaction(
  tx: Tx,
  user: AuthorizedUser,
  input: CollectOrderPaymentInput,
  restaurant: boolean,
  setStage: (stage: CollectionFailedError["stage"]) => void,
  onReplay: () => void,
): Promise<CollectionResponse> {
  const reject = (failure: CollectionFailure): never => {
    throw new CollectionRejected(failure);
  };
  const emission = input.amount === 0;

  // 1. Bloquea el pedido de la empresa; solo columnas de cabecera.
  const headers = await tx.$queryRaw<OrderHeader[]>`
    SELECT id, total, "netTotal", "discountAmount", "paymentStatus", status,
      "externalRef", "tableSessionId", "customerId", "sellerId", "cashShiftId",
      "createdAt"
    FROM "Order"
    WHERE id = ${input.orderId} AND "companyId" = ${user.companyId}
    FOR UPDATE`;
  const order = headers[0];
  if (!order)
    return collectionFailure(
      "not_collectible",
      COLLECTION_MESSAGES.not_collectible(),
    );
  const total = new Prisma.Decimal(order.total);

  // 2. Un `collectionId` ya registrado en este pedido devuelve lo registrado.
  setStage("decide");
  const recorded = await recordedResult(
    tx,
    { id: order.id, total },
    input.collectionId,
    { emission: false },
  );
  if (recorded) {
    onReplay();
    return { success: true, data: recorded };
  }

  // 3. PAID y predicado. El pedido de la integración sin sesión es el único
  //    que se puede cobrar; uno histórico responde `not_collectible`.
  const document = await tx.document.findFirst({
    where: { orderId: order.id },
    select: { id: true },
  });
  const managed = order.externalRef !== null && order.tableSessionId === null;
  const isCollectible =
    managed &&
    !document &&
    order.status !== "CANCELLED" &&
    order.status !== "COMPLETED";

  // 4. Solo `amount`, `method` y `voidedAt` de los pagos vigentes.
  const current = await tx.payment.findMany({
    where: { orderId: order.id, ...currentPaymentWhere },
    select: { amount: true, method: true, voidedAt: true },
  });
  const paid = current.reduce(
    (sum, p) => sum.plus(p.amount),
    new Prisma.Decimal(0),
  );

  // 5. Decisión pura.
  const decision = decideCollection({
    order: {
      total,
      paid,
      isPaid: managed && (order.paymentStatus === "PAID" || !!document),
      isCollectible,
      documentId: document?.id ?? null,
    },
    input: {
      expectedTotal: input.expectedTotal,
      expectedBalance: input.expectedBalance,
      amount: input.amount,
      receiptDocumentType: input.receipt?.documentType,
    },
  });
  if (!decision.success) return reject(decision);

  // 6. Caja: bloqueada después del pedido.
  const shift = await lockWorkingCashShift(tx, user, { restaurant });
  if (!shift || shift.id !== input.cashShiftId)
    return reject(
      collectionFailure("no_cash_shift", COLLECTION_MESSAGES.no_cash_shift()),
    );

  // 7. Medios de pago (salvo emisión) y pagos nuevos.
  setStage("payments");
  const canCollectCash = user.role === "ADMIN" || user.role === "CASHIER";
  let payments: ReturnType<typeof buildPayments> | null = null;
  if (decision.kind !== "emit") {
    if (!input.method)
      return reject(
        collectionFailure("payment_invalid", "Elige el medio de pago"),
      );
    if (
      !canCollectCash &&
      (input.method === "cash" || input.method === "combine")
    )
      return reject(
        collectionFailure(
          "payment_invalid",
          "El efectivo y los pagos combinados se cobran en caja.",
        ),
      );
    payments = buildPayments(
      {
        method: input.method,
        cashShiftId: shift.id,
        cashReceived: input.cashReceived,
        contributions: input.contributions,
        wallet: input.wallet,
      },
      decision.amount.toNumber(),
      canCollectCash,
    );
    if (!payments.success)
      return reject(collectionFailure("payment_invalid", payments.message));
    for (const payment of payments.data)
      await tx.payment.create({
        data: {
          orderId: order.id,
          cashShiftId: shift.id,
          amount: payment.amount,
          method: toPrismaPaymentMethod(payment.method),
          collectionId: input.collectionId,
          balanceAfter: decision.balanceAfter,
          data: paymentRecordData(payment, {
            confirmedById: user.id,
            source: "order",
          }),
        },
      });
  }

  // 8a. Abono: solo `PARTIAL`; no lee líneas ni productos.
  if (decision.kind === "abono") {
    await tx.order.update({
      where: { id: order.id },
      data: { paymentStatus: "PARTIAL" },
    });
    return {
      success: true,
      data: {
        kind: "abono",
        orderId: order.id,
        amount: decision.amount.toNumber(),
        method: input.method!,
        balance: decision.balanceAfter.toNumber(),
      },
    };
  }

  // 8b. Saldo o emisión: comprobante y stock.
  setStage("settle");
  const receipt = input.receipt!;
  const company = await tx.company.findUnique({
    where: { id: user.companyId },
    select: { billingCredentials: true },
  });
  const config = {
    ticketSerialNumber: "NV01",
    ...(company?.billingCredentials as unknown as Partial<BillingCredentials>),
  } as BillingCredentials;
  if (
    (receipt.documentType === "invoice" && !config.invoiceSerialNumber) ||
    (receipt.documentType === "receipt" && !config.receiptSerialNumber)
  )
    return reject(
      collectionFailure(
        "document_failed",
        emission
          ? COLLECTION_MESSAGES.document_failed_emit(
              "el comprobante elegido no está configurado",
            )
          : COLLECTION_MESSAGES.document_failed_settle(
              "el comprobante elegido no está configurado",
            ),
      ),
    );

  // Cliente del comprobante: solo si los datos difieren del cliente del pedido.
  // Una dirección vacía no difiere: no hay nada distinto que imprimir.
  let documentCustomerId = order.customerId;
  if (receipt.documentType !== "ticket" && receipt.customer) {
    const existing = order.customerId
      ? await tx.customer.findUnique({
          where: { id: order.customerId },
          select: {
            documentType: true,
            documentNumber: true,
            legalName: true,
            address: true,
          },
        })
      : null;
    const same =
      existing &&
      existing.documentType === receipt.customer.documentType &&
      existing.documentNumber === receipt.customer.documentNumber &&
      existing.legalName === receipt.customer.legalName &&
      (receipt.customer.address === "" ||
        (existing.address ?? "").trim() === receipt.customer.address);
    if (!same) {
      const created = await tx.customer.create({
        data: { ...receipt.customer, companyId: user.companyId },
      });
      documentCustomerId = created.id;
    }
  }

  const lines = await tx.orderItem.findMany({
    where: { orderId: order.id },
    select: { id: true, productId: true, quantity: true },
  });
  const domainOrder: Order = {
    id: order.id,
    companyId: user.companyId,
    customerId: documentCustomerId ?? undefined,
    cashShiftId: shift.id,
    sellerId: order.sellerId,
    documentType: receipt.documentType,
    status: "pending",
    createdAt: order.createdAt,
    total: total.toNumber(),
    netTotal: new Prisma.Decimal(order.netTotal).toNumber(),
    discountAmount: new Prisma.Decimal(order.discountAmount).toNumber(),
    payments: payments?.success ? payments.data : [],
    orderItems: lines
      .filter((line) => line.quantity.gt(0))
      .map((line) =>
        stockLineItem({
          id: line.id,
          productId: line.productId,
          quantity: line.quantity.toNumber(),
        }),
      ),
  };
  const settled = await settleOrder(tx, {
    user,
    order: domainOrder,
    receipt,
    documentCustomerId,
    shiftId: shift.id,
    config,
    status: "COMPLETED",
  });
  if (!settled.success) {
    if (settled.reason === "stock")
      return reject(
        collectionFailure(
          "stock",
          COLLECTION_MESSAGES.stock({
            productName: settled.productName,
            available: settled.available,
            required: settled.required,
          }),
          {
            productName: settled.productName,
            available: settled.available,
            required: settled.required,
          },
        ),
      );
    if (settled.reason === "stock_unverifiable")
      return reject(
        collectionFailure(
          "stock_unverifiable",
          COLLECTION_MESSAGES.stock_unverifiable(),
        ),
      );
    setStage("document");
    return reject(
      collectionFailure(
        "document_failed",
        emission
          ? COLLECTION_MESSAGES.document_failed_emit(settled.message)
          : COLLECTION_MESSAGES.document_failed_settle(settled.message),
      ),
    );
  }

  return {
    success: true,
    data: {
      kind: emission ? "emitted" : "settled",
      orderId: order.id,
      documentId: settled.document.id,
      documentType: receipt.documentType,
      total: total.toNumber(),
    },
  };
}
