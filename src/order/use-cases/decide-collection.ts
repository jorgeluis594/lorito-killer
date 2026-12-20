import { Prisma } from "@prisma/client";
import {
  COLLECTION_MESSAGES,
  collectionFailure,
  type CollectionFailure,
} from "@/order/collection-schema";

type Money = Prisma.Decimal.Value;

export type CollectionFacts = Readonly<{
  order: Readonly<{
    total: Prisma.Decimal;
    /** Suma de los pagos vigentes. */
    paid: Prisma.Decimal;
    isPaid: boolean;
    isCollectible: boolean;
    documentId: string | null;
  }>;
  input: Readonly<{
    expectedTotal: Money;
    expectedBalance: Money;
    amount: Money;
    receiptDocumentType?: "ticket" | "receipt" | "invoice";
  }>;
}>;

export type CollectionDecision =
  | Readonly<{
      success: true;
      kind: "abono" | "settle" | "emit";
      amount: Prisma.Decimal;
      balance: Prisma.Decimal;
      /** Saldo que queda tras cobrar `amount`. */
      balanceAfter: Prisma.Decimal;
    }>
  | CollectionFailure;

const D = (value: Money) => new Prisma.Decimal(value);

/**
 * Decisión pura de cobrar o emitir un pedido por cobrar. Todo importe es
 * `Prisma.Decimal` (`plus`, `sub`, `eq`, `lt`, `gt`): con `number`, abonos de
 * 100.10 y 200.20 sobre 978.00 dejarían 677.7000000000001. La primera regla
 * que aplica gana, en cobro y en emisión (`amount` = 0). No decide la caja, los
 * medios de pago, el stock ni el comprobante: eso ocurre en la transacción.
 */
export function decideCollection(facts: CollectionFacts): CollectionDecision {
  const { order, input } = facts;
  const total = order.total;
  const balance = total.sub(order.paid);
  const amount = D(input.amount);
  const emit = amount.eq(0);

  // 1. Ya pagado (con su comprobante) o fuera del predicado.
  if (order.isPaid)
    return collectionFailure(
      "already_paid",
      COLLECTION_MESSAGES.already_paid(),
      order.documentId ? { documentId: order.documentId } : {},
    );
  if (!order.isCollectible)
    return collectionFailure(
      "not_collectible",
      COLLECTION_MESSAGES.not_collectible(),
    );

  // 2. Pagado de más, aunque la pantalla esté desactualizada.
  if (balance.lt(0))
    return collectionFailure(
      "overpaid",
      COLLECTION_MESSAGES.overpaid({ excess: balance.neg().toNumber() }),
      { total: total.toNumber(), balance: balance.toNumber() },
    );

  // 3. Sin saldo: solo se emite el comprobante.
  if (amount.gt(0) && balance.eq(0))
    return collectionFailure(
      "zero_balance",
      COLLECTION_MESSAGES.zero_balance(),
      { total: total.toNumber(), balance: 0 },
    );

  // 4. El total cambió.
  if (!D(input.expectedTotal).eq(total))
    return collectionFailure(
      "total_changed",
      COLLECTION_MESSAGES.total_changed({
        total: total.toNumber(),
        balance: balance.toNumber(),
        emit,
      }),
      { total: total.toNumber(), balance: balance.toNumber() },
    );

  // 5. Mismo total, otro saldo: otro cobro o una anulación.
  if (!D(input.expectedBalance).eq(balance))
    return collectionFailure(
      "balance_changed",
      COLLECTION_MESSAGES.balance_changed({ balance: balance.toNumber() }),
      { total: total.toNumber(), balance: balance.toNumber() },
    );

  // 6. Importe.
  if (
    amount.lt(0) ||
    amount.gt(balance) ||
    (emit && balance.gt(0))
  )
    return collectionFailure(
      "invalid_amount",
      COLLECTION_MESSAGES.invalid_amount({ balance: balance.toNumber() }),
      { total: total.toNumber(), balance: balance.toNumber() },
    );

  const kind = emit ? "emit" : amount.eq(balance) ? "settle" : "abono";

  // 7. Comprobante al saldar o emitir.
  if (kind !== "abono") {
    if (!input.receiptDocumentType)
      return collectionFailure(
        "receipt_required",
        COLLECTION_MESSAGES.receipt_required(),
      );
    if (total.eq(0) && input.receiptDocumentType !== "ticket")
      return collectionFailure(
        "zero_total_document",
        COLLECTION_MESSAGES.zero_total_document(),
      );
  }

  return {
    success: true,
    kind,
    amount,
    balance,
    balanceAfter: balance.sub(amount),
  };
}
