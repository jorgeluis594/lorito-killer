import { describe, expect, test } from "vitest";
import {
  buildShiftReport,
  calculateShiftTotals,
  type ShiftOrder,
  type ShiftPayment,
} from "@/cash-shift/use-cases/build-shift-report";

const SHIFT_10 = "shift-10-12";
const SHIFT_20 = "shift-20-12";

const order = (id: string, extra: Partial<ShiftOrder> = {}): ShiftOrder => ({
  id,
  externalRef: null,
  cancelled: false,
  paid: true,
  total: "0",
  ...extra,
});

let seq = 0;
const payment = (
  orderId: string,
  amount: string,
  extra: Partial<ShiftPayment> = {},
): ShiftPayment => ({
  id: `pay-${++seq}`,
  orderId,
  method: "CASH",
  amount,
  createdAt: new Date(`2026-12-10T10:${String(seq % 60).padStart(2, "0")}:00Z`),
  ...extra,
});

// Pedido por cobrar ficticio de 978.00: abono de 400.00 el 10/12 y saldo de
// 578.00 por billetera el 20/12.
const webOrder = (extra: Partial<ShiftOrder> = {}) =>
  order("web-1001", {
    externalRef: "web-1001",
    total: "978.00",
    customerName: "Cliente de prueba",
    ...extra,
  });
const abono = payment("web-1001", "400.00", { balanceAfter: "578.00" });
const saldo = payment("web-1001", "578.00", {
  method: "WALLET",
  balanceAfter: "0.00",
});

describe("buildShiftReport", () => {
  test("un abono entra en el cierre de caja del turno en que se cobró [P39]", () => {
    const report = buildShiftReport({
      cashShiftId: SHIFT_10,
      initialAmount: "100.00",
      orders: [],
      otherOrders: [webOrder({ paid: false })],
      payments: [abono],
    });

    expect(report.totals.totalCashSales).toBe(400);
    expect(report.totals.totalSales).toBe(400);
    expect(report.totals.amountInCashRegister).toBe(500);
    expect(report.sales).toEqual([]);
    expect(report.abonos).toHaveLength(1);
    expect(report.abonos[0]).toMatchObject({
      orderRef: "web-1001",
      customerName: "Cliente de prueba",
      amount: 400,
      balanceAfter: 578,
      voided: null,
    });
  });

  test("la venta saldada lista lo cobrado en el turno y los abonos anteriores [P40]", () => {
    const report = buildShiftReport({
      cashShiftId: SHIFT_20,
      initialAmount: "0",
      orders: [webOrder()],
      payments: [saldo],
      priorPayments: [
        { orderId: "web-1001", cashShiftId: SHIFT_10, amount: "400.00" },
        { orderId: "web-1001", cashShiftId: SHIFT_20, amount: "578.00" },
      ],
    });

    expect(report.sales).toEqual([
      {
        orderId: "web-1001",
        cancelled: false,
        collectedInShift: 578,
        priorAbonos: 400,
        showAggregate: true,
      },
    ]);
    expect(report.totals.totalWalletSales).toBe(578);
    expect(report.abonos).toEqual([]);
  });

  test("el ingreso es igual a lo cobrado en ventas más los abonos vigentes [P40]", () => {
    const sale = order("sale-1", { total: "50.00" });
    const report = buildShiftReport({
      cashShiftId: SHIFT_20,
      initialAmount: "0",
      orders: [sale, webOrder()],
      otherOrders: [webOrder({ id: "web-2002", externalRef: "web-2002", paid: false })],
      payments: [
        payment("sale-1", "50.00"),
        saldo,
        payment("web-2002", "120.00", { balanceAfter: "30.00" }),
      ],
      priorPayments: [
        { orderId: "web-1001", cashShiftId: SHIFT_10, amount: "400.00" },
        { orderId: "web-1001", cashShiftId: SHIFT_20, amount: "578.00" },
      ],
    });

    expect(report.totals.totalSales).toBe(748);
    expect(report.reconciliation).toEqual({
      ingreso: 748,
      collectedInSales: 628,
      abonos: 120,
      matches: true,
    });
  });

  test("un abono anulado no suma y sigue listado como anulado [P49]", () => {
    const voided = payment("web-1001", "150.00", {
      balanceAfter: "828.00",
      voidedAt: new Date("2026-12-10T12:00:00Z"),
      voidedByName: "Cajero de prueba",
      voidReason: "Monto digitado mal",
    });
    const report = buildShiftReport({
      cashShiftId: SHIFT_10,
      initialAmount: "0",
      orders: [],
      otherOrders: [webOrder({ paid: false })],
      payments: [abono, voided],
    });

    expect(report.totals.totalSales).toBe(400);
    expect(report.totals.totalCashSales).toBe(400);
    expect(report.abonos).toHaveLength(2);
    expect(report.abonos.find((a) => a.voided)).toMatchObject({
      amount: 150,
      voided: {
        byName: "Cajero de prueba",
        reason: "Monto digitado mal",
      },
    });
    expect(report.reconciliation.abonos).toBe(400);
    expect(report.reconciliation.matches).toBe(true);
  });

  test("la emisión sin pago lista la venta con cobrado en este turno cero [P47]", () => {
    const report = buildShiftReport({
      cashShiftId: SHIFT_20,
      initialAmount: "0",
      orders: [webOrder({ total: "0" })],
      payments: [],
    });

    expect(report.sales[0]).toMatchObject({
      collectedInShift: 0,
      priorAbonos: 0,
      showAggregate: true,
    });
    expect(report.totals.totalSales).toBe(0);
  });

  test("un abono y el saldo o la emisión en el mismo turno van solo en Ventas, una vez [P44]", () => {
    const report = buildShiftReport({
      cashShiftId: SHIFT_10,
      initialAmount: "0",
      orders: [webOrder({ total: "400.00" })],
      payments: [payment("web-1001", "400.00", { balanceAfter: "0.00" })],
      priorPayments: [
        { orderId: "web-1001", cashShiftId: SHIFT_10, amount: "400.00" },
      ],
    });

    // Un abono que dejó saldo 0 en el mismo turno de la emisión.
    expect(report.abonos).toEqual([]);
    expect(report.sales[0]).toMatchObject({
      collectedInShift: 400,
      priorAbonos: 0,
    });
    expect(report.totals.totalSales).toBe(400);

    const withAbono = buildShiftReport({
      cashShiftId: SHIFT_10,
      initialAmount: "0",
      orders: [webOrder({ total: "400.00" })],
      payments: [payment("web-1001", "400.00", { balanceAfter: "100.00" })],
      priorPayments: [
        { orderId: "web-1001", cashShiftId: SHIFT_10, amount: "400.00" },
      ],
    });
    // Un abono con saldo en el turno de la emisión muestra el agregado.
    expect(withAbono.sales[0].showAggregate).toBe(true);
    expect(withAbono.abonos).toEqual([]);
    expect(withAbono.reconciliation.matches).toBe(true);
  });

  test("una venta saldada con un solo pago no muestra el agregado y cuenta su total", () => {
    const report = buildShiftReport({
      cashShiftId: SHIFT_20,
      initialAmount: "0",
      orders: [webOrder({ total: "300.00" })],
      payments: [payment("web-1001", "300.00", { balanceAfter: "0.00" })],
      priorPayments: [
        { orderId: "web-1001", cashShiftId: SHIFT_20, amount: "300.00" },
      ],
    });

    expect(report.sales[0]).toMatchObject({
      collectedInShift: 300,
      showAggregate: false,
    });
  });

  test("una venta anulada queda fuera del ingreso y de los dos lados de la comprobación [P42]", () => {
    const report = buildShiftReport({
      cashShiftId: SHIFT_10,
      initialAmount: "0",
      orders: [order("sale-void", { total: "80.00", cancelled: true })],
      otherOrders: [webOrder({ paid: false })],
      payments: [payment("sale-void", "80.00"), abono],
    });

    expect(report.totals.totalSales).toBe(400);
    expect(report.sales[0]).toMatchObject({
      cancelled: true,
      collectedInShift: 0,
    });
    expect(report.reconciliation).toEqual({
      ingreso: 400,
      collectedInSales: 0,
      abonos: 400,
      matches: true,
    });
  });

  test("sin pedidos de la integración los totales son los de la regla actual [P42]", () => {
    const orders = [
      order("a", { total: "30.00" }),
      order("b", { total: "20.50" }),
      order("pending", { total: "99.00", paid: false }),
      order("cancelled", { total: "10.00", cancelled: true }),
    ];
    const payments = [
      payment("a", "30.00"),
      payment("b", "20.50", { method: "DEBIT_CARD" }),
      payment("pending", "99.00"),
      payment("cancelled", "10.00"),
    ];

    const totals = calculateShiftTotals({
      initialAmount: "10.00",
      orders,
      payments,
    });

    expect(totals).toEqual({
      totalSales: 50.5,
      totalCashSales: 30,
      totalDebitCardSales: 20.5,
      totalCreditCardSales: 0,
      totalWalletSales: 0,
      amountInCashRegister: 60.5,
    });
  });

  test("una venta saldada en el turno suma lo cobrado en él a amountInCashRegister, no su total", () => {
    const totals = calculateShiftTotals({
      initialAmount: "100.00",
      orders: [webOrder()],
      payments: [saldo],
    });

    expect(totals.amountInCashRegister).toBe(678);
    expect(totals.totalSales).toBe(578);
  });

  test("la clasificación de un turno cerrado no cambia cuando el pedido se salda después [P40]", () => {
    const base = {
      cashShiftId: SHIFT_10,
      initialAmount: "0",
      payments: [abono],
    };
    // El 10/12 el pedido estaba por cobrar en otra caja (aún no PAID)…
    const before = buildShiftReport({
      ...base,
      orders: [],
      otherOrders: [webOrder({ paid: false })],
    });
    // …y el 20/12 se salda en otra caja: sigue sin pertenecer a la del 10/12.
    const after = buildShiftReport({
      ...base,
      orders: [],
      otherOrders: [webOrder({ paid: true })],
    });

    expect(after).toEqual(before);
    expect(after.abonos).toHaveLength(1);
    expect(after.totals.totalSales).toBe(400);
  });

  test("un abono anulado se lista aunque su pedido se haya pagado en el mismo turno", () => {
    const voided = payment("web-1001", "150.00", {
      balanceAfter: "828.00",
      voidedAt: new Date("2026-12-20T09:00:00Z"),
    });
    const report = buildShiftReport({
      cashShiftId: SHIFT_20,
      initialAmount: "0",
      orders: [webOrder()],
      payments: [voided, saldo],
      priorPayments: [
        { orderId: "web-1001", cashShiftId: SHIFT_20, amount: "578.00" },
      ],
    });

    expect(report.abonos.map((a) => a.paymentId)).toEqual([voided.id]);
    expect(report.totals.totalSales).toBe(578);
    expect(report.reconciliation.matches).toBe(true);
  });

  test("los pagos de un pedido cancelado no cuentan", () => {
    const report = buildShiftReport({
      cashShiftId: SHIFT_10,
      initialAmount: "0",
      orders: [],
      otherOrders: [webOrder({ cancelled: true, paid: false })],
      payments: [abono],
    });

    expect(report.totals.totalSales).toBe(0);
    expect(report.abonos).toEqual([]);
  });
});
