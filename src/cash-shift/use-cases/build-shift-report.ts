import { Prisma } from "@prisma/client";

/**
 * Totales y reporte de una caja (§5.11). Puro: no lee la base.
 *
 * Los pagos contados se parten en dos mitades disjuntas por `externalRef`:
 * - sin `externalRef`: la regla de siempre (pagos de pedidos de la caja `PAID`
 *   y no cancelados);
 * - con `externalRef`: los pagos vigentes de pedidos no cancelados, sean del
 *   pedido de la caja o de otra (abonos y saldos de pedidos por cobrar).
 */

type Amount = Prisma.Decimal.Value;

export type ShiftPaymentMethod =
  | "CASH"
  | "DEBIT_CARD"
  | "CREDIT_CARD"
  | "WALLET";

export type ShiftOrder = {
  id: string;
  externalRef: string | null;
  cancelled: boolean;
  /** `paymentStatus = PAID`. */
  paid: boolean;
  total: Amount;
  customerName?: string | null;
};

export type ShiftPayment = {
  id: string;
  orderId: string;
  method: ShiftPaymentMethod;
  amount: Amount;
  balanceAfter?: Amount | null;
  createdAt: Date;
  voidedAt?: Date | null;
  voidedByName?: string | null;
  voidReason?: string | null;
};

export type ShiftTotals = {
  /** «Ingreso»: suma de los pagos contados. */
  totalSales: number;
  totalCashSales: number;
  totalDebitCardSales: number;
  totalCreditCardSales: number;
  totalWalletSales: number;
  amountInCashRegister: number;
};

type TotalsInput = {
  initialAmount: Amount;
  /** Pedidos de la caja (`cashShift.orders`), de cualquier estado. */
  orders: ShiftOrder[];
  /** Pagos de la caja, vigentes y anulados. */
  payments: ShiftPayment[];
  /** Pedidos de otras cajas a los que pertenecen pagos de esta. */
  otherOrders?: ShiftOrder[];
};

const ZERO = new Prisma.Decimal(0);

const isCurrent = (payment: ShiftPayment) => payment.voidedAt == null;

const sum = (values: Amount[]) =>
  values.reduce<Prisma.Decimal>((total, v) => total.add(v), ZERO);

function indexOrders(orders: ShiftOrder[], otherOrders: ShiftOrder[] = []) {
  const shiftOrders = new Map(orders.map((o) => [o.id, o]));
  const known = new Map([
    ...otherOrders.map((o) => [o.id, o] as const),
    ...shiftOrders,
  ]);
  return { shiftOrders, known };
}

/** Pagos que cuentan en la caja y su clasificación por mitad. */
function countedPayments({
  orders,
  payments,
  otherOrders,
}: Pick<TotalsInput, "orders" | "payments" | "otherOrders">) {
  const { shiftOrders, known } = indexOrders(orders, otherOrders);
  const validOrderIds = new Set(
    orders.filter((o) => o.paid && !o.cancelled).map((o) => o.id),
  );

  const counted: Array<{ payment: ShiftPayment; managed: boolean }> = [];
  for (const payment of payments) {
    if (!isCurrent(payment)) continue;
    const order = known.get(payment.orderId);
    if (!order) continue;
    if (order.externalRef != null) {
      if (!order.cancelled) counted.push({ payment, managed: true });
    } else if (validOrderIds.has(payment.orderId) && shiftOrders.has(order.id)) {
      counted.push({ payment, managed: false });
    }
  }
  return { counted, validOrderIds, shiftOrders, known };
}

export function calculateShiftTotals(input: TotalsInput): ShiftTotals {
  const { counted, validOrderIds } = countedPayments(input);

  const byMethod = (method: ShiftPaymentMethod) =>
    sum(
      counted.filter((c) => c.payment.method === method).map((c) => c.payment.amount),
    ).toNumber();

  const unmanagedSales = sum(
    input.orders
      .filter((o) => validOrderIds.has(o.id) && o.externalRef == null)
      .map((o) => o.total),
  );
  const managedPayments = sum(
    counted.filter((c) => c.managed).map((c) => c.payment.amount),
  );

  return {
    totalSales: sum(counted.map((c) => c.payment.amount)).toNumber(),
    totalCashSales: byMethod("CASH"),
    totalDebitCardSales: byMethod("DEBIT_CARD"),
    totalCreditCardSales: byMethod("CREDIT_CARD"),
    totalWalletSales: byMethod("WALLET"),
    amountInCashRegister: new Prisma.Decimal(input.initialAmount)
      .add(unmanagedSales)
      .add(managedPayments)
      .toNumber(),
  };
}

export type PriorPayment = {
  orderId: string;
  cashShiftId: string;
  amount: Amount;
};

export type ReportSale = {
  orderId: string;
  cancelled: boolean;
  /** Pagos contados del pedido en esta caja. */
  collectedInShift: number;
  /** Pagos vigentes del pedido en otras cajas. */
  priorAbonos: number;
  /** Muestra «Cobrado en este turno · Abonos anteriores». */
  showAggregate: boolean;
};

export type ReportAbono = {
  paymentId: string;
  orderId: string;
  orderRef: string | null;
  customerName: string | null;
  method: ShiftPaymentMethod;
  amount: number;
  /** Saldo que quedó después del abono. */
  balanceAfter: number | null;
  createdAt: Date;
  voided: { at: Date; byName: string | null; reason: string | null } | null;
};

export type ShiftReport = {
  totals: ShiftTotals;
  sales: ReportSale[];
  abonos: ReportAbono[];
  /** `ingreso = Σ collectedInShift (ventas no anuladas) + Σ abonos vigentes`. */
  reconciliation: {
    ingreso: number;
    collectedInSales: number;
    abonos: number;
    matches: boolean;
  };
};

export type BuildShiftReportInput = TotalsInput & {
  cashShiftId: string;
  /** Pagos vigentes de las ventas de la caja con `externalRef`, de todas las cajas. */
  priorPayments?: PriorPayment[];
};

export function buildShiftReport(input: BuildShiftReportInput): ShiftReport {
  const { cashShiftId, orders, payments, priorPayments = [] } = input;
  const { counted, shiftOrders, known } = countedPayments(input);
  const totals = calculateShiftTotals(input);

  const paidHere = (orderId: string) => {
    const order = shiftOrders.get(orderId);
    return !!order && order.paid;
  };

  const sales = orders.map((order): ReportSale => {
    if (order.cancelled) {
      return {
        orderId: order.id,
        cancelled: true,
        collectedInShift: 0,
        priorAbonos: 0,
        showAggregate: false,
      };
    }
    const own = counted.filter(
      (c) => c.payment.orderId === order.id && (!c.managed || order.paid),
    );
    const collected = sum(own.map((c) => c.payment.amount));
    const others = priorPayments.filter(
      (p) => p.orderId === order.id && p.cashShiftId !== cashShiftId,
    );
    const prior = sum(others.map((p) => p.amount));

    let showAggregate = false;
    if (order.externalRef != null) {
      const inShift = payments.filter(
        (p) => p.orderId === order.id && isCurrent(p),
      );
      const [only] = inShift;
      const settledWithOnePayment =
        inShift.length === 1 &&
        others.length === 0 &&
        (only.balanceAfter == null ||
          new Prisma.Decimal(only.balanceAfter).lte(0));
      showAggregate = !settledWithOnePayment;
    }

    return {
      orderId: order.id,
      cancelled: false,
      collectedInShift: collected.toNumber(),
      priorAbonos: prior.toNumber(),
      showAggregate,
    };
  });

  const toAbono = (payment: ShiftPayment): ReportAbono => {
    const order = known.get(payment.orderId);
    return {
      paymentId: payment.id,
      orderId: payment.orderId,
      orderRef: order?.externalRef ?? null,
      customerName: order?.customerName ?? null,
      method: payment.method,
      amount: new Prisma.Decimal(payment.amount).toNumber(),
      balanceAfter:
        payment.balanceAfter == null
          ? null
          : new Prisma.Decimal(payment.balanceAfter).toNumber(),
      createdAt: payment.createdAt,
      voided: payment.voidedAt
        ? {
            at: payment.voidedAt,
            byName: payment.voidedByName ?? null,
            reason: payment.voidReason ?? null,
          }
        : null,
    };
  };

  const liveAbonos = counted
    .filter((c) => c.managed && !paidHere(c.payment.orderId))
    .map((c) => c.payment);
  const voidedAbonos = payments.filter(
    (p) => !isCurrent(p) && known.get(p.orderId)?.externalRef != null,
  );
  const abonos = [...liveAbonos, ...voidedAbonos]
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
    .map(toAbono);

  const collectedInSales = sum(sales.map((s) => s.collectedInShift));
  const liveAbonosTotal = sum(liveAbonos.map((p) => p.amount));

  return {
    totals,
    sales,
    abonos,
    reconciliation: {
      ingreso: totals.totalSales,
      collectedInSales: collectedInSales.toNumber(),
      abonos: liveAbonosTotal.toNumber(),
      matches: collectedInSales
        .add(liveAbonosTotal)
        .equals(new Prisma.Decimal(totals.totalSales)),
    },
  };
}
