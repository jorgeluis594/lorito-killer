import { Prisma } from "@prisma/client";
import type { response } from "@/lib/types";
import type { Payment } from "@/order/types";
import { validatePayments } from "@/order/use-cases/split-payments";
import { walletPaymentDetailsSchema } from "@/order/wallet-payment";

export type BuildPaymentsInput = Readonly<{
  method: "debit_card" | "credit_card" | "wallet" | "cash" | "combine";
  cashShiftId: string;
  cashReceived?: number;
  contributions?: Readonly<{
    cash: number;
    debit_card: number;
    credit_card: number;
    wallet: number;
  }>;
  wallet?: Readonly<{ name: string; operationCode: string }>;
}>;

/**
 * Arma los `Payment` de un cobro por `amount` (el total en una mesa, el
 * importe del abono o del saldo en un pedido por cobrar): reglas de medios,
 * efectivo recibido y vuelto sobre ese importe, y suma igual a `amount`.
 * Mismos mensajes que el cobro de mesas.
 */
export function buildPayments(
  input: BuildPaymentsInput,
  amount: number,
  canCollectCash: boolean,
): response<Payment[]> {
  const amounts: Partial<Record<string, number>> | undefined =
    input.method === "combine"
      ? input.contributions
      : { [input.method]: amount };
  if (!amounts)
    return {
      success: false,
      message: "Ingresa los importes del pago combinado.",
    };

  const payments: Payment[] = [];
  for (const [method, contribution] of Object.entries(amounts)) {
    if (!contribution) continue;
    const base = { amount: contribution, cashShiftId: input.cashShiftId };
    if (method === "cash") {
      const received =
        input.method === "combine"
          ? input.cashReceived ?? contribution
          : input.cashReceived;
      if (!canCollectCash || received === undefined || received < contribution)
        return {
          success: false,
          message: "El efectivo recibido debe cubrir el aporte en efectivo.",
        };
      payments.push({
        ...base,
        method: "cash",
        received_amount: received,
        change: new Prisma.Decimal(received).minus(contribution).toNumber(),
      });
    } else if (method === "wallet") {
      const details = canCollectCash
        ? walletPaymentDetailsSchema.safeParse(input.wallet)
        : null;
      if (details && !details.success)
        return { success: false, message: details.error.issues[0].message };
      payments.push({
        ...base,
        method: "wallet",
        ...(details?.success ? details.data : {}),
      });
    } else if (method === "debit_card" || method === "credit_card") {
      payments.push({ ...base, method });
    }
  }

  const validation = validatePayments(amount, payments);
  if (!validation.success) return validation;
  if (input.method === "combine" && payments.length < 2)
    return {
      success: false,
      message: "El pago combinado requiere al menos dos medios.",
    };
  return { success: true, data: payments };
}

/** `Payment.data` de un pago nuevo: quién lo confirmó, el origen y los detalles del medio. */
export function paymentRecordData(
  payment: Payment,
  context: { confirmedById: string; source: string },
) {
  return {
    confirmedById: context.confirmedById,
    source: context.source,
    ...(payment.method === "cash"
      ? { received_amount: payment.received_amount, change: payment.change }
      : payment.method === "wallet"
        ? {
            name: payment.name ?? null,
            operationCode: payment.operationCode ?? null,
          }
        : {}),
  };
}

export const toPrismaPaymentMethod = (method: Payment["method"]) =>
  method.toUpperCase() as Prisma.PaymentCreateInput["method"];
