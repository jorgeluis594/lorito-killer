import type { Prisma } from "@prisma/client";

/** Un abono anulado se conserva en `Payment`; toda suma y lector usa solo los vigentes. */
export const currentPaymentWhere: Prisma.PaymentWhereInput = {
  voidedAt: null,
};

export const isCurrentPayment = (p: { voidedAt?: Date | null }) =>
  p.voidedAt == null;
