"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePermission } from "@/authorization/server";
import { enqueueDocumentTaxDispatch } from "@/document/tax-dispatch-outbox";
import { log } from "@/lib/log";
import type { ErrorResponse, successResponse } from "@/lib/types";
import {
  CollectionFailedError,
  collectOrderPayment,
  findCollectibleOrder,
  findCollectionResult,
  listCollectibleOrders,
} from "@/order/collection-repository";
import {
  collectionFailure,
  COLLECTION_MESSAGES,
  CollectOrderPaymentSchema,
  VerifyOrderCollectionSchema,
  type CollectibleListResult,
  type CollectibleOrderView,
  type CollectionResponse,
  type VerifyCollectionResponse,
} from "@/order/collection-schema";

const REVALIDATED_PATHS = [
  "/[subdomain]/dashboard/pending_orders",
  "/[subdomain]/dashboard",
  "/[subdomain]/dashboard/cash_shifts",
] as const;

const ListQuerySchema = z
  .object({
    search: z.string().max(100).optional(),
    state: z
      .enum(["pending", "partial", "overpaid", "zero_balance"])
      .optional(),
    page: z.number().int().min(1).max(10000).optional(),
  })
  .strict();

const notCollectible = () =>
  collectionFailure("not_collectible", COLLECTION_MESSAGES.not_collectible());

/** Lista de Pedidos por cobrar con su resumen (`payments:create`). */
export async function loadCollectibleOrders(
  query: unknown = {},
): Promise<successResponse<CollectibleListResult> | ErrorResponse> {
  const auth = await requirePermission("payments", "create");
  if (!auth.success) return auth;
  const parsed = ListQuerySchema.safeParse(query ?? {});
  if (!parsed.success)
    return { success: false, message: "Revisa la búsqueda de pedidos" };
  return {
    success: true,
    data: await listCollectibleOrders(auth.data.companyId, parsed.data),
  };
}

/** Un pedido por cobrar para la pantalla de cobro; uno ajeno o que no cumple el predicado no existe. */
export async function loadCollectibleOrder(
  orderId: string,
): Promise<successResponse<CollectibleOrderView> | ErrorResponse> {
  const auth = await requirePermission("payments", "create");
  if (!auth.success) return auth;
  if (!z.string().uuid().safeParse(orderId).success) return notCollectible();
  const order = await findCollectibleOrder(auth.data.companyId, orderId);
  return order ? { success: true, data: order } : notCollectible();
}

/** Cobra un abono, salda el pedido o emite su comprobante. */
export async function confirmOrderCollection(
  input: unknown,
): Promise<CollectionResponse | ErrorResponse> {
  const auth = await requirePermission("payments", "create");
  if (!auth.success) return auth;
  const user = auth.data;

  const parsed = CollectOrderPaymentSchema.safeParse(input);
  if (!parsed.success)
    return { success: false, message: "Revisa los datos del cobro" };
  const data = parsed.data;

  const startedAt = Date.now();
  try {
    const { response, replayed } = await collectOrderPayment(user, data);
    if (!response.success) {
      log.info("order_payment_rejected", {
        companyId: user.companyId,
        orderId: data.orderId,
        userId: user.id,
        reason: response.reason,
      });
      return response;
    }
    const result = response.data;
    if (replayed) {
      // Reenvío de lo ya registrado: no se cobra, no se vuelve a encolar el envío.
      log.info("order_payment_replayed", {
        companyId: user.companyId,
        orderId: data.orderId,
        userId: user.id,
        collectionId: data.collectionId,
        kind: result.kind,
      });
      return response;
    }
    log.info("order_payment_collected", {
      companyId: user.companyId,
      orderId: data.orderId,
      userId: user.id,
      cashShiftId: data.cashShiftId,
      collectionId: data.collectionId,
      kind: result.kind,
      amount: data.amount,
      balanceAfter: result.kind === "abono" ? result.balance : 0,
      documentId: result.kind === "abono" ? null : result.documentId,
    });
    for (const path of REVALIDATED_PATHS) revalidatePath(path, "page");
    // Nada se imprime tras un abono; el comprobante electrónico sale por la outbox.
    if (result.kind !== "abono" && result.documentType !== "ticket")
      await enqueueDocumentTaxDispatch(result.documentId, user.companyId);
    return response;
  } catch (error) {
    const failed = error instanceof CollectionFailedError ? error : undefined;
    log.error("order_payment_failed", {
      companyId: user.companyId,
      orderId: data.orderId,
      collectionId: data.collectionId,
      attempts: failed?.attempts ?? 1,
      stage: failed?.stage ?? "lock",
      code: failed?.code ?? (error as { code?: string }).code ?? null,
      durationMs: Date.now() - startedAt,
    });
    return {
      success: false,
      message:
        "No se pudo registrar el cobro. Consulta el estado del pago antes de reintentar.",
    };
  }
}

/** «Consultar estado del pago» tras una falta de respuesta. */
export async function verifyOrderCollection(
  input: unknown,
): Promise<VerifyCollectionResponse | ErrorResponse> {
  const auth = await requirePermission("payments", "create");
  if (!auth.success) return auth;
  const user = auth.data;
  const parsed = VerifyOrderCollectionSchema.safeParse(input);
  if (!parsed.success) return notCollectible();
  const { orderId, collectionId, kind } = parsed.data;

  const found = await findCollectionResult(
    user.companyId,
    orderId,
    collectionId,
    kind,
  );
  // Un pedido de otra empresa responde como inexistente.
  if (!found) return notCollectible();
  if (found.result) {
    log.info("order_payment_verified", {
      companyId: user.companyId,
      orderId,
      collectionId,
      registered: true,
    });
    return { success: true, data: { registered: true, result: found.result } };
  }
  const order = await findCollectibleOrder(user.companyId, orderId);
  log.info("order_payment_verified", {
    companyId: user.companyId,
    orderId,
    collectionId,
    registered: false,
  });
  if (!order) return notCollectible();
  return { success: true, data: { registered: false, order } };
}
