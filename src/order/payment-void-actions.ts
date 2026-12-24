"use server";

import { revalidatePath } from "next/cache";
import { requirePermission } from "@/authorization/server";
import { log } from "@/lib/log";
import {
  findPaymentVoidStatus,
  voidOrderPayment,
} from "@/order/payment-void-repository";
import {
  paymentVoidFailure,
  VoidOrderPaymentSchema,
  type PaymentVoidResponse,
  type PaymentVoidStatusResponse,
} from "@/order/payment-void-schema";

const REVALIDATED_PATHS = [
  "/[subdomain]/dashboard/pending_orders",
  "/[subdomain]/dashboard",
  "/[subdomain]/dashboard/cash_shifts",
  "/[subdomain]/dashboard/orders/[id]",
] as const;

/** Anula un abono (`payments:update`: administrador y cajero). */
export async function voidOrderPaymentAction(
  input: unknown,
): Promise<PaymentVoidResponse> {
  const auth = await requirePermission("payments", "update");
  if (!auth.success) return paymentVoidFailure("unauthorized");
  const user = auth.data;

  const parsed = VoidOrderPaymentSchema.safeParse(input);
  if (!parsed.success) {
    const onlyReason = parsed.error.issues.every(
      (issue) => issue.path[0] === "reason",
    );
    const failure = paymentVoidFailure(
      onlyReason ? "reason_too_short" : "not_found",
    );
    log.info("order_payment_void_rejected", {
      companyId: user.companyId,
      paymentId:
        typeof (input as { paymentId?: unknown } | null)?.paymentId === "string"
          ? (input as { paymentId: string }).paymentId
          : null,
      userId: user.id,
      reason: failure.reason,
    });
    return failure;
  }

  const { response, audit } = await voidOrderPayment({
    companyId: user.companyId,
    userId: user.id,
    paymentId: parsed.data.paymentId,
    reason: parsed.data.reason,
  });

  if (response.success) {
    log.info("order_payment_voided", {
      companyId: user.companyId,
      orderId: response.data.orderId,
      paymentId: response.data.paymentId,
      userId: user.id,
      cashShiftId: audit?.cashShiftId ?? null,
      amount: audit?.amount ?? null,
    });
    for (const path of REVALIDATED_PATHS) revalidatePath(path, "page");
  } else {
    log.info("order_payment_void_rejected", {
      companyId: user.companyId,
      paymentId: parsed.data.paymentId,
      userId: user.id,
      reason: response.reason,
    });
  }
  return response;
}

/** «Consultar estado» tras una falta de respuesta de la anulación. */
export async function loadPaymentVoidStatus(
  paymentId: string,
): Promise<PaymentVoidStatusResponse> {
  const auth = await requirePermission("payments", "update");
  if (!auth.success) return paymentVoidFailure("unauthorized");
  if (!VoidOrderPaymentSchema.shape.paymentId.safeParse(paymentId).success) {
    return paymentVoidFailure("not_found");
  }
  return findPaymentVoidStatus(auth.data.companyId, paymentId);
}
