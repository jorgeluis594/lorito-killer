import type { OrderPaymentStatus, ShiftStatus } from "@prisma/client";
import {
  paymentVoidFailure,
  type PaymentVoidFailure,
} from "@/order/payment-void-schema";

export type PaymentVoidFacts = Readonly<{
  reason: string;
  order: Readonly<{ paymentStatus: OrderPaymentStatus; hasDocument: boolean }>;
  payment: Readonly<{ voidedAt: Date | null }>;
  /** Estado de la caja del abono leído tras bloquearla; `null` si ya no existe. */
  shiftStatus: ShiftStatus | null;
}>;

/**
 * Decisión pura de anular un abono: motivo suficiente, abono vigente, pedido no
 * pagado y caja del abono abierta. Un abono ya anulado responde primero, para
 * que un reintento sea estable aunque el pedido se haya pagado después.
 */
export function decidePaymentVoid(
  facts: PaymentVoidFacts,
): { success: true } | PaymentVoidFailure {
  if (facts.reason.trim().length < 10) {
    return paymentVoidFailure("reason_too_short");
  }
  if (facts.payment.voidedAt) return paymentVoidFailure("already_voided");
  if (facts.order.paymentStatus === "PAID" || facts.order.hasDocument) {
    return paymentVoidFailure("order_paid");
  }
  if (facts.shiftStatus !== "OPEN") return paymentVoidFailure("shift_closed");
  return { success: true };
}
