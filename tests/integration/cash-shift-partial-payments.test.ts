import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { PrismaClient } from "@prisma/client";
import prisma, { setPrismaClient } from "@/lib/prisma";
import {
  countedShiftPaymentWhere,
  findCashShift,
  listShiftReportData,
} from "@/cash-shift/db_repository";
import {
  buildShiftReport,
  type ShiftOrder,
} from "@/cash-shift/use-cases/build-shift-report";
import type { CashShift } from "@/cash-shift/types";
import { listUnpaidFulfillmentOrders } from "@/delivery/db_repository";
import {
  findDashboardKpis,
  findPaymentBreakdown,
  findRecentSales,
} from "@/dashboard/db_repository";
import {
  countSalesReportRows,
  findSalesReportRows,
} from "@/sale_report/db_repository";
import type { DashboardQuery } from "@/dashboard/types";

// Datos ficticios: una tienda web que sincroniza pedidos por cobrar.
const suffix = randomUUID();
const ids = {
  company: randomUUID(),
  cashier: randomUUID(),
  voider: randomUUID(),
  // Turnos
  shift10: randomUUID(), // 10/12, cerrado: abono de 400.00
  shift20: randomUUID(), // 20/12, abierto: saldo de 578.00
  shiftVoid: randomUUID(), // 12/12: venta anulada y abono
  shiftSame: randomUUID(), // 13/12: abono y emisión el mismo día
  shiftIssue: randomUUID(), // 22/12: emisión sin pago
  shiftHistoric: randomUUID(), // 05/12: pagos de un pedido de otra caja
  shiftPlain: randomUUID(), // 06/12: solo ventas normales
  shiftCash: randomUUID(), // 15/12: efectivo esperado y anulados
  shiftOther: randomUUID(),
  // Pedidos
  web1001: randomUUID(),
  webVoidSale: randomUUID(),
  webVoidAbono: randomUUID(),
  webSame: randomUUID(),
  webIssue: randomUUID(),
  webCashAbono: randomUUID(),
  webCashPaid: randomUUID(),
  retailVoided: randomUUID(),
  retailPlain: randomUUID(),
  historic: randomUUID(),
  partialDelivery: randomUUID(),
};
const allShiftIds = [
  ids.shift10,
  ids.shift20,
  ids.shiftVoid,
  ids.shiftSame,
  ids.shiftIssue,
  ids.shiftHistoric,
  ids.shiftPlain,
  ids.shiftCash,
  ids.shiftOther,
];

const day = (date: string) => new Date(`${date}T15:00:00.000Z`);
const range = (
  date: string,
): Pick<DashboardQuery, "startDate" | "endDate"> => ({
  startDate: new Date(`${date}T00:00:00.000Z`),
  endDate: new Date(`${date}T23:59:59.999Z`),
});

async function createShift(
  id: string,
  date: string,
  options: {
    initialAmount?: number;
    finalAmount?: number;
    open?: boolean;
  } = {},
) {
  const open = options.open ?? false;
  await prisma().cashShift.create({
    data: {
      id,
      userId: ids.cashier,
      companyId: ids.company,
      initialAmount: options.initialAmount ?? 100,
      finalAmount: open ? null : options.finalAmount ?? null,
      status: open ? "OPEN" : "CLOSED",
      openedAt: new Date(`${date}T08:00:00.000Z`),
      closedAt: open ? null : new Date(`${date}T22:00:00.000Z`),
    },
  });
}

async function createOrder(input: {
  id: string;
  total: number;
  date: string;
  externalRef?: string;
  cashShiftId?: string | null;
  status?: "PENDING" | "COMPLETED" | "CANCELLED";
  paymentStatus?: "PENDING" | "PARTIAL" | "PAID";
  paidAt?: Date | null;
  orderType?: "RETAIL" | "DELIVERY";
}) {
  await prisma().order.create({
    data: {
      id: input.id,
      companyId: ids.company,
      cashShiftId: input.cashShiftId ?? null,
      sellerId: ids.cashier,
      externalRef: input.externalRef ?? null,
      orderType: input.orderType ?? "RETAIL",
      status: input.status ?? "COMPLETED",
      paymentStatus: input.paymentStatus ?? "PAID",
      paidAt: input.paidAt ?? null,
      documentType: "ticket",
      discountAmount: 0,
      netTotal: input.total,
      total: input.total,
      createdAt: day(input.date),
    },
  });
}

async function createPayment(input: {
  orderId: string;
  cashShiftId: string;
  amount: number;
  date: string;
  method?: "CASH" | "WALLET" | "DEBIT_CARD" | "CREDIT_CARD";
  balanceAfter?: number | null;
  voided?: { reason: string };
}) {
  return prisma().payment.create({
    data: {
      orderId: input.orderId,
      cashShiftId: input.cashShiftId,
      amount: input.amount,
      method: input.method ?? "CASH",
      balanceAfter: input.balanceAfter ?? null,
      createdAt: day(input.date),
      ...(input.voided
        ? {
            voidedAt: new Date(`${input.date}T18:00:00.000Z`),
            voidedById: ids.voider,
            voidReason: input.voided.reason,
          }
        : {}),
    },
  });
}

const toShiftOrder = (order: CashShift["orders"][number]): ShiftOrder => ({
  id: order.id!,
  externalRef: order.externalRef ?? null,
  cancelled: order.status === "cancelled",
  paid: order.paymentStatus === "paid",
  total: order.total,
});

async function loadShift(id: string) {
  const found = await findCashShift<CashShift>(id);
  if (!found.success) throw new Error(found.message);
  return found.data;
}

async function loadReport(id: string) {
  const shift = await loadShift(id);
  const data = await listShiftReportData(id);
  const report = buildShiftReport({
    cashShiftId: id,
    initialAmount: shift.initialAmount,
    orders: shift.orders.map(toShiftOrder),
    ...data,
  });
  return { shift, report };
}

const dashboardQuery = (
  date: string,
  cashShiftId?: string,
): DashboardQuery => ({
  companyId: ids.company,
  period: "custom",
  bucket: "day",
  timezone: "UTC",
  ...(cashShiftId ? { cashShiftId } : {}),
  ...range(date),
});

const salesQuery = (date: string) => ({
  companyId: ids.company,
  ...range(date),
  status: "paid" as const,
  sellerMode: "all" as const,
});

beforeAll(async () => {
  const db = prisma();
  await db.company.create({ data: { id: ids.company, address: "QA" } });
  await db.user.createMany({
    data: [
      [ids.cashier, "Cajero de prueba", "CASHIER"],
      [ids.voider, "Ana de prueba", "ADMIN"],
    ].map(([id, name, role]) => ({
      id,
      companyId: ids.company,
      email: `partial-${id}-${suffix}@example.test`,
      password: "test",
      name,
      role: role as "CASHIER" | "ADMIN",
    })),
  });

  // 10/12 y 20/12: pedido web-1001 de 978.00 con un abono y su saldo.
  await createShift(ids.shift10, "2026-12-10", { finalAmount: 500 });
  await createShift(ids.shift20, "2026-12-20", {
    open: true,
    initialAmount: 0,
  });
  await createOrder({
    id: ids.web1001,
    total: 978,
    date: "2026-12-09",
    externalRef: "web-1001",
    cashShiftId: ids.shift20,
    paidAt: day("2026-12-20"),
  });
  await createPayment({
    orderId: ids.web1001,
    cashShiftId: ids.shift10,
    amount: 400,
    date: "2026-12-10",
    balanceAfter: 578,
  });
  await createPayment({
    orderId: ids.web1001,
    cashShiftId: ids.shift20,
    amount: 578,
    date: "2026-12-20",
    method: "WALLET",
    balanceAfter: 0,
  });

  // 12/12: venta normal anulada de 80.00 y un abono de 400.00.
  await createShift(ids.shiftVoid, "2026-12-12", { initialAmount: 0 });
  await createOrder({
    id: ids.retailVoided,
    total: 80,
    date: "2026-12-12",
    cashShiftId: ids.shiftVoid,
    status: "CANCELLED",
  });
  await createPayment({
    orderId: ids.retailVoided,
    cashShiftId: ids.shiftVoid,
    amount: 80,
    date: "2026-12-12",
  });
  await createOrder({
    id: ids.webVoidAbono,
    total: 900,
    date: "2026-12-12",
    externalRef: "web-2002",
    status: "PENDING",
    paymentStatus: "PARTIAL",
  });
  await createPayment({
    orderId: ids.webVoidAbono,
    cashShiftId: ids.shiftVoid,
    amount: 400,
    date: "2026-12-12",
    balanceAfter: 500,
  });

  // 13/12: abono de 400.00 por la mañana y emisión por la tarde, mismo turno.
  await createShift(ids.shiftSame, "2026-12-13", { initialAmount: 0 });
  await createOrder({
    id: ids.webSame,
    total: 400,
    date: "2026-12-13",
    externalRef: "web-3003",
    cashShiftId: ids.shiftSame,
    paidAt: day("2026-12-13"),
  });
  await createPayment({
    orderId: ids.webSame,
    cashShiftId: ids.shiftSame,
    amount: 400,
    date: "2026-12-13",
    balanceAfter: 100,
  });

  // 22/12: emisión sin pago de un pedido abonado el 11/12 en otra caja.
  await createShift(ids.shiftOther, "2026-12-11", { initialAmount: 0 });
  await createShift(ids.shiftIssue, "2026-12-22", {
    open: true,
    initialAmount: 0,
  });
  await createOrder({
    id: ids.webIssue,
    total: 400,
    date: "2026-12-11",
    externalRef: "web-4004",
    cashShiftId: ids.shiftIssue,
    paidAt: day("2026-12-22"),
  });
  await createPayment({
    orderId: ids.webIssue,
    cashShiftId: ids.shiftOther,
    amount: 400,
    date: "2026-12-11",
    balanceAfter: 0,
  });

  // 05/12: turno histórico sin integración con un pago de un pedido de otra caja
  // (el de la caja del 11/12).
  await createShift(ids.shiftHistoric, "2026-12-05", { initialAmount: 50 });
  await createOrder({
    id: ids.historic,
    total: 30,
    date: "2026-12-05",
    cashShiftId: ids.shiftOther,
  });
  await createPayment({
    orderId: ids.historic,
    cashShiftId: ids.shiftHistoric,
    amount: 30,
    date: "2026-12-05",
  });
  // 06/12: turno con solo ventas normales.
  await createShift(ids.shiftPlain, "2026-12-06", { initialAmount: 0 });
  await createOrder({
    id: ids.retailPlain,
    total: 45,
    date: "2026-12-06",
    cashShiftId: ids.shiftPlain,
  });
  await createPayment({
    orderId: ids.retailPlain,
    cashShiftId: ids.shiftPlain,
    amount: 45,
    date: "2026-12-06",
  });

  // 15/12: efectivo esperado: abono vigente de 400.00, abono anulado de 150.00
  // y un pedido pagado con un abono anulado y su pago vigente.
  await createShift(ids.shiftCash, "2026-12-15", {
    initialAmount: 100,
    finalAmount: 500,
  });
  await createOrder({
    id: ids.webCashAbono,
    total: 700,
    date: "2026-12-15",
    externalRef: "web-5005",
    status: "PENDING",
    paymentStatus: "PARTIAL",
  });
  await createPayment({
    orderId: ids.webCashAbono,
    cashShiftId: ids.shiftCash,
    amount: 400,
    date: "2026-12-15",
    balanceAfter: 300,
  });
  await createPayment({
    orderId: ids.webCashAbono,
    cashShiftId: ids.shiftCash,
    amount: 150,
    date: "2026-12-15",
    balanceAfter: 450,
    voided: { reason: "monto mal digitado" },
  });
  await createOrder({
    id: ids.webCashPaid,
    total: 200,
    date: "2026-12-15",
    externalRef: "web-6006",
    cashShiftId: ids.shiftCash,
    paidAt: day("2026-12-15"),
  });
  await createPayment({
    orderId: ids.webCashPaid,
    cashShiftId: ids.shiftCash,
    amount: 50,
    date: "2026-12-15",
    voided: { reason: "monto mal digitado" },
  });
  await createPayment({
    orderId: ids.webCashPaid,
    cashShiftId: ids.shiftCash,
    amount: 200,
    date: "2026-12-15",
    method: "WALLET",
    balanceAfter: 0,
  });

  // Pedido por cobrar parcial de entrega, sin sesión.
  await createOrder({
    id: ids.partialDelivery,
    total: 100,
    date: "2026-12-15",
    externalRef: "web-7007",
    status: "PENDING",
    paymentStatus: "PARTIAL",
    orderType: "DELIVERY",
  });
});

afterAll(async () => {
  const db = prisma();
  const orders = { companyId: ids.company };
  await db.payment.deleteMany({ where: { order: orders } });
  await db.order.deleteMany({ where: orders });
  await db.cashShift.deleteMany({ where: { id: { in: allShiftIds } } });
  await db.user.deleteMany({ where: { companyId: ids.company } });
  await db.company.deleteMany({ where: { id: ids.company } });
});

describe("caja y reportes con abonos de pedidos por cobrar", () => {
  test("un abono entra en el cierre de caja del turno en que se cobró [P39]", async () => {
    const { shift, report } = await loadReport(ids.shift10);

    expect(shift.totalCashSales).toBe(400);
    expect(shift.totalSales).toBe(400);
    expect(shift.amountInCashRegister).toBe(500);
    expect(report.totals.totalSales).toBe(400);
  });

  test("el reporte del turno lista el abono en Abonos de pedidos por cobrar con el saldo que quedó [P39]", async () => {
    const { shift, report } = await loadReport(ids.shift10);

    expect(shift.orders).toEqual([]);
    expect(report.abonos).toHaveLength(1);
    expect(report.abonos[0]).toMatchObject({
      orderRef: "web-1001",
      method: "CASH",
      amount: 400,
      balanceAfter: 578,
      voided: null,
    });
    expect(report.reconciliation).toMatchObject({
      ingreso: 400,
      collectedInSales: 0,
      abonos: 400,
      matches: true,
    });
  });

  test("el turno del saldo lista la venta con cobrado en este turno y abonos anteriores [P40]", async () => {
    const { shift, report } = await loadReport(ids.shift20);

    expect(shift.totalWalletSales).toBe(578);
    expect(shift.totalSales).toBe(578);
    expect(shift.amountInCashRegister).toBe(578);
    expect(report.sales).toEqual([
      {
        orderId: ids.web1001,
        cancelled: false,
        collectedInShift: 578,
        priorAbonos: 400,
        showAggregate: true,
      },
    ]);
    expect(report.abonos).toEqual([]);
    expect(report.reconciliation.matches).toBe(true);
  });

  test("la venta saldada aparece en reportes y dashboard una sola vez con la fecha del pago que salda [P40]", async () => {
    const onPaymentDay = await findSalesReportRows(salesQuery("2026-12-20"));
    const onPaymentDayCount = await countSalesReportRows(
      salesQuery("2026-12-20"),
    );
    const onAbonoDay = await countSalesReportRows(salesQuery("2026-12-10"));
    const kpis20 = await findDashboardKpis(dashboardQuery("2026-12-20"));
    const kpis10 = await findDashboardKpis(dashboardQuery("2026-12-10"));
    if (!onPaymentDay.success || !onPaymentDayCount.success)
      throw new Error("consulta de ventas fallida");
    if (!onAbonoDay.success) throw new Error("consulta de ventas fallida");
    if (!kpis20.success || !kpis10.success)
      throw new Error("consulta del dashboard fallida");

    expect(
      onPaymentDay.data.filter((row) => row.orderId === ids.web1001),
    ).toHaveLength(1);
    expect(onPaymentDayCount.data).toBeGreaterThanOrEqual(1);
    // Filtrar por el día del abono no lista la venta saldada después.
    expect(onAbonoDay.data).toBe(0);
    expect(kpis20.data.paidSalesCount).toBe(1);
    expect(kpis20.data.paidSalesTotal).toBe(978);
    expect(kpis10.data.paidSalesCount).toBe(0);
  });

  test("el aviso de pedidos sin cobrar del cierre no lista pedidos sin sesión [P41]", async () => {
    const listed = await listUnpaidFulfillmentOrders(ids.company);
    if (!listed.success) throw new Error(listed.message);

    expect(listed.data.map((order) => order.orderId)).not.toContain(
      ids.partialDelivery,
    );
    expect(listed.data.map((order) => order.orderId)).not.toContain(
      ids.webVoidAbono,
    );
  });

  test("un turno cerrado con pagos históricos conserva sus totales", async () => {
    const { shift, report } = await loadReport(ids.shiftPlain);

    expect(shift.totalSales).toBe(45);
    expect(shift.amountInCashRegister).toBe(45);
    expect(report.reconciliation.matches).toBe(true);
    expect(report.abonos).toEqual([]);
  });

  test("una venta anulada y un abono en el mismo turno: el ingreso es el del abono [P42]", async () => {
    const { shift, report } = await loadReport(ids.shiftVoid);

    expect(shift.totalSales).toBe(400);
    expect(shift.totalCashSales).toBe(400);
    expect(report.sales).toEqual([
      expect.objectContaining({
        orderId: ids.retailVoided,
        cancelled: true,
        collectedInShift: 0,
      }),
    ]);
    expect(report.reconciliation).toEqual({
      ingreso: 400,
      collectedInSales: 0,
      abonos: 400,
      matches: true,
    });
  });

  test("abono y emisión en el mismo turno cuentan una sola vez en Ventas [P44]", async () => {
    const { shift, report } = await loadReport(ids.shiftSame);

    expect(shift.totalSales).toBe(400);
    expect(report.sales).toEqual([
      expect.objectContaining({
        orderId: ids.webSame,
        collectedInShift: 400,
        priorAbonos: 0,
        showAggregate: true,
      }),
    ]);
    expect(report.abonos).toEqual([]);
    expect(report.reconciliation.matches).toBe(true);
  });

  test("la emisión sin pago lista la venta con cobrado en este turno cero [P47]", async () => {
    const { shift, report } = await loadReport(ids.shiftIssue);

    expect(shift.totalSales).toBe(0);
    expect(report.sales).toEqual([
      expect.objectContaining({
        orderId: ids.webIssue,
        collectedInShift: 0,
        priorAbonos: 400,
        showAggregate: true,
      }),
    ]);
    expect(report.reconciliation.matches).toBe(true);
  });

  test("el reporte del turno cerrado no cambia al saldar el pedido en otro turno [P40]", async () => {
    const { report } = await loadReport(ids.shift10);
    // web-1001 ya está saldado en el turno del 20/12 y el reporte del 10/12 es el mismo.
    expect(report.totals.totalSales).toBe(400);
    expect(report.abonos.map((abono) => abono.orderRef)).toEqual(["web-1001"]);
    expect(report.sales).toEqual([]);
  });

  test("un turno histórico con pagos de un pedido en otra caja conserva amountInCashRegister y sus totales [P42]", async () => {
    const shift = await loadShift(ids.shiftHistoric);

    expect(shift.totalSales).toBe(0);
    expect(shift.totalCashSales).toBe(0);
    expect(shift.amountInCashRegister).toBe(50);
  });

  test("el efectivo esperado del dashboard cuenta los abonos en efectivo y excluye los anulados, igual que el cierre", async () => {
    const kpis = await findDashboardKpis(
      dashboardQuery("2026-12-15", ids.shiftCash),
    );
    if (!kpis.success) throw new Error(kpis.message);
    const { shift } = await loadReport(ids.shiftCash);

    // 100.00 iniciales + 400.00 del abono vigente; el de 150.00 y el de 50.00
    // anulados no suman.
    expect(kpis.data.cash.expectedCash).toBe(500);
    expect(kpis.data.cash.difference).toBe(0);
    expect(shift.totalCashSales).toBe(400);
    expect(shift.amountInCashRegister).toBe(100 + 400 + 200);
  });

  test("el desglose por medio y la lista de ventas del dashboard no muestran abonos anulados", async () => {
    const query = dashboardQuery("2026-12-15", ids.shiftCash);
    const breakdown = await findPaymentBreakdown(query);
    const recent = await findRecentSales(query);
    if (!breakdown.success || !recent.success)
      throw new Error("consulta del dashboard fallida");

    // web-6006 es la única venta del rango: su pago vigente es billetera y su
    // abono anulado en efectivo no figura.
    expect(breakdown.data.map((row) => [row.method, row.total])).toEqual([
      ["WALLET", 200],
    ]);
    const sale = recent.data.find((row) => row.orderId === ids.webCashPaid);
    expect(sale?.paymentMethods).toBe("Billetera digital");
  });

  test("los pagos contados de la consulta coinciden con los totales de cada turno", async () => {
    for (const shiftId of [
      ids.shift10,
      ids.shift20,
      ids.shiftVoid,
      ids.shiftSame,
      ids.shiftIssue,
      ids.shiftHistoric,
      ids.shiftPlain,
      ids.shiftCash,
    ]) {
      const shift = await loadShift(shiftId);
      const counted = await prisma().payment.aggregate({
        where: countedShiftPaymentWhere(shiftId),
        _sum: { amount: true },
      });

      expect(counted._sum.amount?.toNumber() ?? 0, shiftId).toBe(
        shift.totalSales,
      );
    }
  });

  test("una caja sin pagos de pedidos ajenos no hace consultas nuevas al calcular sus totales", async () => {
    const original = prisma();
    const calls: unknown[] = [];
    const counting = original.$extends({
      query: {
        order: {
          async findMany({ args, query }) {
            calls.push(args);
            return query(args);
          },
        },
      },
    });
    setPrismaClient(counting as unknown as PrismaClient);
    try {
      await findCashShift(ids.shiftPlain);
      expect(calls).toHaveLength(0);

      // Con pagos de un pedido de otra caja, una sola lectura por id.
      await findCashShift(ids.shiftHistoric);
      expect(calls).toHaveLength(1);
      expect(calls[0]).toMatchObject({
        select: { id: true, externalRef: true, status: true },
      });
    } finally {
      setPrismaClient(original);
    }
  });
});
