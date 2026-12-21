import { z } from "zod";
import type { successResponse } from "@/lib/types";
import type { CollectibleState } from "@/order/collectible";

export const VoidOrderPaymentSchema = z
  .object({
    paymentId: z.string().uuid(),
    reason: z.string().trim().min(10).max(200),
  })
  .strict();

export type VoidOrderPaymentInput = z.infer<typeof VoidOrderPaymentSchema>;

export type PaymentVoidResult = Readonly<{
  paymentId: string;
  orderId: string;
  /** Saldo tras la anulación. `number` solo al presentar; el cálculo es Decimal. */
  balance: number;
  state: CollectibleState;
}>;

export type PaymentVoidFailure = Readonly<{
  success: false;
  message: string;
  reason:
    | "reason_too_short"
    | "shift_closed"
    | "order_paid"
    | "already_voided"
    | "not_found"
    | "unauthorized";
}>;

export type PaymentVoidResponse =
  | successResponse<PaymentVoidResult>
  | PaymentVoidFailure;

/** Lo que responde «Consultar estado» tras una falta de respuesta. */
export type PaymentVoidStatus = Readonly<{
  paymentId: string;
  orderId: string;
  voided: boolean;
  voidedAt: Date | null;
  voidedById: string | null;
  voidReason: string | null;
}>;

export type PaymentVoidStatusResponse =
  | successResponse<PaymentVoidStatus>
  | PaymentVoidFailure;

export const PAYMENT_VOID_MESSAGES: Record<
  PaymentVoidFailure["reason"],
  string
> = {
  reason_too_short: "Escribe el motivo (al menos 10 caracteres)",
  shift_closed:
    "La caja de este abono ya se cerró y no se puede corregir desde el ERP. Antes de cobrar el saldo, confirma con el cliente cuánto pagó. Si el monto está mal, no cobres el saldo y avisa al administrador",
  order_paid: "El pedido ya está pagado",
  already_voided: "Este abono ya fue anulado",
  not_found: "No encontramos este abono",
  unauthorized: "No tienes permiso para anular abonos",
};

export const paymentVoidFailure = (
  reason: PaymentVoidFailure["reason"],
): PaymentVoidFailure => ({
  success: false,
  reason,
  message: PAYMENT_VOID_MESSAGES[reason],
});
