import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import prisma from "@/lib/prisma";
import { find, findReceiptPrintOrder } from "@/order/db_repository";
import { getMany } from "@/document/db_repository";

const db = () => prisma();
const ids = {
  company: randomUUID(),
  cashier: randomUUID(),
  auditor: randomUUID(),
  shift: randomUUID(),
  product: randomUUID(),
  order: randomUUID(),
  item: randomUUID(),
  document: randomUUID(),
  current: randomUUID(),
  voided: randomUUID(),
};
const suffix = randomUUID();
const voidedAt = new Date("2026-12-20T15:00:00.000Z");

beforeAll(async () => {
  await db().company.create({ data: { id: ids.company, address: "QA" } });
  await db().user.createMany({
    data: [
      ["cashier", "Cajera Quispe", ids.cashier],
      ["auditor", "Supervisor Rojas", ids.auditor],
    ].map(([key, name, id]) => ({
      id,
      companyId: ids.company,
      email: `${key}-${suffix}@example.test`,
      password: "test",
      name,
      role: "CASHIER" as const,
    })),
  });
  await db().cashShift.create({
    data: {
      id: ids.shift,
      userId: ids.cashier,
      companyId: ids.company,
      initialAmount: 0,
      status: "OPEN",
      openedAt: new Date(),
    },
  });
  await db().product.create({
    data: {
      id: ids.product,
      companyId: ids.company,
      name: "Producto de prueba",
      description: "",
      price: 100,
    },
  });
  await db().order.create({
    data: {
      id: ids.order,
      companyId: ids.company,
      cashShiftId: ids.shift,
      status: "COMPLETED",
      paymentStatus: "PAID",
      discountAmount: 0,
      netTotal: 100,
      total: 100,
      documentType: "ticket",
      externalRef: `ext-${suffix}`,
      clientRevision: 3,
      paidAt: voidedAt,
    },
  });
  await db().orderItem.create({
    data: {
      id: ids.item,
      orderId: ids.order,
      productId: ids.product,
      quantity: 1,
      productPrice: 100,
      discountAmount: 0,
      netTotal: 100,
      total: 100,
      basePrice: 90,
      priceSource: "PROVIDED",
      modifiersKey: "k1",
      description: "Detalle del cliente",
      externalRef: "line-1",
    },
  });
  await db().orderItemModifier.createMany({
    data: [
      {
        companyId: ids.company,
        orderItemId: ids.item,
        modifierName: "Segundo",
        optionName: "B",
        cost: 2,
        quantity: 2,
        sortOrder: 2,
        modifierExternalRef: "m2",
      },
      {
        companyId: ids.company,
        orderItemId: ids.item,
        modifierName: "Primero",
        cost: 1.5,
        sortOrder: 1,
      },
    ],
  });
  await db().payment.createMany({
    data: [
      {
        id: ids.current,
        cashShiftId: ids.shift,
        orderId: ids.order,
        amount: 100,
        method: "CASH",
        data: { received_amount: 100, change: 0, confirmedById: ids.cashier },
        collectionId: randomUUID(),
        balanceAfter: 0,
        createdAt: new Date("2026-12-20T14:00:00.000Z"),
      },
      {
        id: ids.voided,
        cashShiftId: ids.shift,
        orderId: ids.order,
        amount: 40.1,
        method: "WALLET",
        data: { name: "Billetera", operationCode: "OP-1" },
        balanceAfter: 59.9,
        voidedAt,
        voidedById: ids.auditor,
        voidReason: "Se cobró dos veces por error",
        createdAt: new Date("2026-12-20T13:00:00.000Z"),
      },
    ],
  });
  await db().document.create({
    data: {
      id: ids.document,
      orderId: ids.order,
      companyId: ids.company,
      netTotal: 100,
      total: 100,
      documentType: "TICKET",
      series: "NV01",
      number: 1,
      dateOfIssue: new Date(),
      status: "REGISTERED",
    },
  });
});

afterAll(async () => {
  // OrderItem y Document tienen SetNull sobre columnas obligatorias: se
  // borran antes que el pedido y el producto.
  await db().document.deleteMany({ where: { orderId: ids.order } });
  await db().order.deleteMany({ where: { id: ids.order } });
  await db().cashShift.deleteMany({ where: { id: ids.shift } });
  await db().company.deleteMany({ where: { id: ids.company } });
});

describe("lectura de pagos vigentes y anulados", () => {
  test("la lectura del pedido lleva solo pagos vigentes y los anulados van aparte con quién y por qué", async () => {
    const result = await find(ids.order, ids.company);
    expect(result.success).toBe(true);
    if (!result.success) return;
    const order = result.data;

    expect(order.payments.map((p) => p.id)).toEqual([ids.current]);
    expect(order.payments[0]).toMatchObject({
      method: "cash",
      amount: 100,
      balanceAfter: 0,
      collectedById: ids.cashier,
      collectedByName: "Cajera Quispe",
    });
    expect(order.voidedPayments).toHaveLength(1);
    expect(order.voidedPayments![0]).toMatchObject({
      id: ids.voided,
      method: "wallet",
      amount: 40.1,
      balanceAfter: 59.9,
      voidedById: ids.auditor,
      voidedByName: "Supervisor Rojas",
      voidReason: "Se cobró dos veces por error",
    });
    expect(order.voidedPayments![0].voidedAt).toEqual(voidedAt);
  });

  test("la lectura del pedido trae los campos de integración y las copias de modificadores en orden", async () => {
    const result = await find(ids.order, ids.company);
    if (!result.success) throw new Error(result.message);
    const order = result.data;

    expect(order).toMatchObject({
      externalRef: `ext-${suffix}`,
      clientRevision: 3,
      revisedAt: null,
      paymentStatus: "paid",
    });
    expect(order.paidAt).toEqual(voidedAt);
    const [item] = order.orderItems;
    expect(item).toMatchObject({
      basePrice: 90,
      priceSource: "provided",
      modifiersKey: "k1",
      description: "Detalle del cliente",
      externalRef: "line-1",
    });
    expect(item.modifiers?.map((m) => [m.modifierName, m.cost])).toEqual([
      ["Primero", 1.5],
      ["Segundo", 2],
    ]);
    expect(item.modifiers?.[1]).toMatchObject({
      optionName: "B",
      quantity: 2,
      modifierExternalRef: "m2",
      modifierId: null,
    });
  });

  test("la copia impresa del pedido trae pagos vigentes, anulados aparte y modificadores", async () => {
    const result = await findReceiptPrintOrder(ids.order, ids.company);
    if (!result.success) throw new Error(result.message);
    expect(result.data.payments.map((p) => p.id)).toEqual([ids.current]);
    expect(result.data.voidedPayments?.map((p) => p.id)).toEqual([ids.voided]);
    expect(result.data.orderItems[0].modifiers).toHaveLength(2);
  });

  test("la lectura del documento solo lleva pagos vigentes, así que el reporte de ventas y la hoja SIRE no muestran un abono anulado", async () => {
    const result = await getMany({
      companyId: ids.company,
      orderId: ids.order,
      pageNumber: 1,
      pageSize: 10,
    });
    if (!result.success) throw new Error(result.message);
    expect(result.data).toHaveLength(1);
    expect(result.data[0].payments?.map((p) => p.id)).toEqual([ids.current]);
  });
});
