import { Prisma } from "@prisma/client";
import { basePrisma } from "@/lib/prisma";
import { collectibleOrderWhere, collectibleState } from "@/order/collectible";
import { currentPaymentWhere } from "@/order/current-payments";
import { decidePaymentVoid } from "@/order/use-cases/decide-payment-void";
import {
  paymentVoidFailure,
  type PaymentVoidResponse,
  type PaymentVoidStatusResponse,
} from "@/order/payment-void-schema";

type Tx = Prisma.TransactionClient;

export type PaymentVoidDeps = Readonly<{
  /** Abre una transacción propia sobre el cliente raíz (`ReadCommitted`). */
  runInTransaction: <T>(callback: (tx: Tx) => Promise<T>) => Promise<T>;
}>;

const defaultDeps: PaymentVoidDeps = {
  runInTransaction: (callback) =>
    basePrisma().$transaction(callback, {
      isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
      timeout: 15000,
      maxWait: 5000,
    }),
};

/** Datos de auditoría para el borde; no forman parte de la respuesta a la pantalla. */
export type PaymentVoidOutcome = Readonly<{
  response: PaymentVoidResponse;
  audit?: Readonly<{ cashShiftId: string | null; amount: number }>;
}>;

export type VoidOrderPaymentCommand = Readonly<{
  companyId: string;
  userId: string;
  paymentId: string;
  reason: string;
}>;

/**
 * Anula un abono. Bloquea (`FOR UPDATE`) pedido → pago → caja, lee el estado de
 * la caja después del bloqueo y escribe siempre la fila `Order`: un cobro
 * `Serializable` que esperaba el bloqueo del pedido debe fallar con `40001` y
 * releer el saldo, aunque `paymentStatus` no cambie.
 */
export async function voidOrderPayment(
  command: VoidOrderPaymentCommand,
  deps: PaymentVoidDeps = defaultDeps,
): Promise<PaymentVoidOutcome> {
  const { companyId, userId, paymentId } = command;
  const reason = command.reason.trim();

  return deps.runInTransaction(async (tx): Promise<PaymentVoidOutcome> => {
    const reject = (r: Parameters<typeof paymentVoidFailure>[0]) => ({
      response: paymentVoidFailure(r),
    });

    // Identifica el pedido del pago acotado a la empresa; no bloquea nada.
    const located = await tx.payment.findFirst({
      where: { id: paymentId, order: { companyId } },
      select: { orderId: true },
    });
    if (!located) return reject("not_found");
    const orderId = located.orderId;

    await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${orderId} AND "companyId" = ${companyId} FOR UPDATE`;
    const lockedPayment = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM "Payment" WHERE id = ${paymentId} FOR UPDATE`;
    if (!lockedPayment.length) return reject("not_found");

    const payment = await tx.payment.findUnique({
      where: { id: paymentId },
      select: {
        amount: true,
        voidedAt: true,
        cashShiftId: true,
        orderId: true,
      },
    });
    if (!payment || payment.orderId !== orderId) return reject("not_found");

    let shiftStatus: "OPEN" | "CLOSED" | null = null;
    if (payment.cashShiftId) {
      await tx.$queryRaw`SELECT id FROM "CashShift" WHERE id = ${payment.cashShiftId} FOR UPDATE`;
      const shift = await tx.cashShift.findUnique({
        where: { id: payment.cashShiftId },
        select: { status: true },
      });
      shiftStatus = shift?.status ?? null;
    }

    const order = await tx.order.findFirst({
      where: { id: orderId, companyId },
      select: {
        total: true,
        paymentStatus: true,
        documents: { select: { id: true }, take: 1 },
      },
    });
    if (!order) return reject("not_found");
    const hasDocument = order.documents.length > 0;

    // Un pedido que se pagó (o emitió comprobante) mientras esperábamos el
    // bloqueo responde «pagado»; uno que nunca fue por cobrar, no existe aquí.
    const paidOrDocumented = order.paymentStatus === "PAID" || hasDocument;
    if (!paidOrDocumented) {
      const collectible = await tx.order.count({
        where: { id: orderId, ...collectibleOrderWhere(companyId) },
      });
      if (!collectible) return reject("not_found");
    }

    const decision = decidePaymentVoid({
      reason,
      order: { paymentStatus: order.paymentStatus, hasDocument },
      payment: { voidedAt: payment.voidedAt },
      shiftStatus,
    });
    if (!decision.success) return { response: decision };

    await tx.payment.update({
      where: { id: paymentId },
      data: { voidedAt: new Date(), voidedById: userId, voidReason: reason },
    });

    const remaining = await tx.payment.aggregate({
      where: { orderId, ...currentPaymentWhere },
      _sum: { amount: true },
      _count: { _all: true },
    });
    const paid = remaining._sum.amount ?? new Prisma.Decimal(0);

    // Escritura incondicional: aunque `paymentStatus` no cambie, `updatedAt` sí.
    await tx.order.update({
      where: { id: orderId },
      data: {
        paymentStatus: remaining._count._all > 0 ? "PARTIAL" : "PENDING",
        updatedAt: new Date(),
      },
    });

    return {
      response: {
        success: true,
        data: {
          paymentId,
          orderId,
          balance: order.total.minus(paid).toNumber(),
          state: collectibleState({ total: order.total, paid, hasDocument }),
        },
      },
      audit: {
        cashShiftId: payment.cashShiftId,
        amount: payment.amount.toNumber(),
      },
    };
  });
}

/** «Consultar estado» tras una falta de respuesta; solo pagos de la empresa. */
export async function findPaymentVoidStatus(
  companyId: string,
  paymentId: string,
): Promise<PaymentVoidStatusResponse> {
  const payment = await basePrisma().payment.findFirst({
    where: { id: paymentId, order: { companyId } },
    select: {
      id: true,
      orderId: true,
      voidedAt: true,
      voidedById: true,
      voidReason: true,
    },
  });
  if (!payment) return paymentVoidFailure("not_found");
  return {
    success: true,
    data: {
      paymentId: payment.id,
      orderId: payment.orderId,
      voided: payment.voidedAt !== null,
      voidedAt: payment.voidedAt,
      voidedById: payment.voidedById,
      voidReason: payment.voidReason,
    },
  };
}
