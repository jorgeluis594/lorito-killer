import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { Prisma } from "@prisma/client";
import prisma, { basePrisma, withinTransaction } from "@/lib/prisma";
import { find } from "@/order/db_repository";
import { collectibleOrderWhere } from "@/order/collectible";

const db = () => prisma();
const ids = {
  company: randomUUID(),
  other: randomUUID(),
  cashier: randomUUID(),
  shift: randomUUID(),
  product: randomUUID(),
};
const suffix = randomUUID();
const orderIds: string[] = [];

async function createOrder(
  data: Partial<Prisma.OrderUncheckedCreateInput> = {},
) {
  const id = randomUUID();
  orderIds.push(id);
  return db().order.create({
    data: {
      id,
      companyId: ids.company,
      status: "PENDING",
      discountAmount: 0,
      netTotal: 10,
      total: 10,
      documentType: "ticket",
      ...data,
    },
  });
}

const addPayment = (
  orderId: string,
  data: Partial<Prisma.PaymentUncheckedCreateInput> = {},
) =>
  db().payment.create({
    data: {
      id: randomUUID(),
      cashShiftId: ids.shift,
      orderId,
      amount: 5,
      method: "CASH",
      ...data,
    },
  });

const failsWith = async (promise: Promise<unknown>, code: string) => {
  const error = await promise.then(
    () => null,
    (e) => e,
  );
  expect(error).toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
  expect((error as Prisma.PrismaClientKnownRequestError).code).toBe(code);
};

beforeAll(async () => {
  await db().company.createMany({
    data: [
      { id: ids.company, address: "QA" },
      { id: ids.other, address: "QA" },
    ],
  });
  await db().user.create({
    data: {
      id: ids.cashier,
      companyId: ids.company,
      email: `schema-${suffix}@example.test`,
      password: "test",
      name: "Cajera",
      role: "CASHIER",
    },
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
      price: 10,
    },
  });
});

afterAll(async () => {
  await db().document.deleteMany({ where: { orderId: { in: orderIds } } });
  await db().order.deleteMany({ where: { id: { in: orderIds } } });
  await db().cashShift.deleteMany({ where: { id: ids.shift } });
  await db().company.deleteMany({
    where: { id: { in: [ids.company, ids.other] } },
  });
});

describe("migración sobre datos existentes", () => {
  test("los OrderItem existentes quedan con modifiersKey vacío y precio CATALOG, y se leen con modifiers vacío", async () => {
    const order = await createOrder({ status: "COMPLETED" });
    const itemId = randomUUID();
    // Un INSERT como el de antes de la migración: sin ninguna columna nueva.
    await db().$executeRaw`
      INSERT INTO "OrderItem" ("id", "quantity", "discountAmount", "netTotal", "total",
        "productId", "orderId", "productPrice", "updatedAt")
      VALUES (${itemId}, 1, 0, 10, 10, ${ids.product}, ${order.id}, 10, now())`;

    const row = await db().orderItem.findUniqueOrThrow({
      where: { id: itemId },
    });
    expect(row.modifiersKey).toBe("");
    expect(row.priceSource).toBe("CATALOG");
    expect(row.basePrice).toBeNull();
    expect(row.description).toBeNull();
    expect(row.externalRef).toBeNull();

    const result = await find(order.id, ids.company);
    if (!result.success) throw new Error(result.message);
    expect(result.data.orderItems[0]).toMatchObject({
      modifiersKey: "",
      priceSource: "catalog",
      basePrice: null,
      modifiers: [],
    });
  });

  test("OrderPaymentStatus admite PARTIAL", async () => {
    const order = await createOrder({ paymentStatus: "PARTIAL" });
    const result = await find(order.id, ids.company);
    if (!result.success) throw new Error(result.message);
    expect(result.data.paymentStatus).toBe("partial");
  });
});

describe("unicidad de cobros y referencias", () => {
  test("dos pagos del mismo pedido con el mismo collectionId y medio fallan; en otro pedido o con otro medio no", async () => {
    const collectionId = randomUUID();
    const first = await createOrder();
    const second = await createOrder();
    await addPayment(first.id, { collectionId, method: "CASH" });

    await failsWith(
      addPayment(first.id, { collectionId, method: "CASH" }),
      "P2002",
    );
    await addPayment(second.id, { collectionId, method: "CASH" });
    await addPayment(first.id, { collectionId, method: "WALLET" });
  });

  test("los pagos sin collectionId no entran en la unicidad", async () => {
    const order = await createOrder();
    await addPayment(order.id);
    await addPayment(order.id);
    await addPayment(order.id, { collectionId: null });
    expect(await db().payment.count({ where: { orderId: order.id } })).toBe(3);
  });

  test("la referencia del pedido es única por empresa y la de la línea por pedido", async () => {
    const ref = `ref-${randomUUID()}`;
    const order = await createOrder({ externalRef: ref });
    const bare = await createOrder();
    await failsWith(createOrder({ externalRef: ref }), "P2002");
    await createOrder({ companyId: ids.other, externalRef: ref });
    // Varios pedidos del ERP sin referencia conviven.
    await createOrder();

    const line = (orderId: string, externalRef: string | null) =>
      db().orderItem.create({
        data: {
          orderId,
          productId: ids.product,
          quantity: 1,
          productPrice: 10,
          discountAmount: 0,
          netTotal: 10,
          total: 10,
          externalRef,
        },
      });
    await line(order.id, "l1");
    await failsWith(line(order.id, "l1"), "P2002");
    await line(bare.id, "l1");
    await line(order.id, null);
    await line(order.id, null);
  });
});

describe("columnas de pago", () => {
  test("balanceAfter es Decimal sin precisión fija", async () => {
    const order = await createOrder();
    const big = "123456789012345678901234567890.123456789";
    const payment = await addPayment(order.id, {
      balanceAfter: new Prisma.Decimal(big),
    });
    const read = await db().payment.findUniqueOrThrow({
      where: { id: payment.id },
    });
    expect(read.balanceAfter?.toFixed(9)).toBe(big);
  });

  test("borrar a quien anuló deja el abono anulado sin nombre", async () => {
    const auditorId = randomUUID();
    await db().user.create({
      data: {
        id: auditorId,
        companyId: ids.company,
        email: `auditor-${suffix}@example.test`,
        password: "test",
        role: "ADMIN",
      },
    });
    const order = await createOrder();
    const payment = await addPayment(order.id, {
      voidedAt: new Date(),
      voidedById: auditorId,
      voidReason: "Motivo de al menos diez caracteres",
    });

    await db().user.delete({ where: { id: auditorId } });

    const read = await db().payment.findUniqueOrThrow({
      where: { id: payment.id },
    });
    expect(read.voidedById).toBeNull();
    expect(read.voidedAt).not.toBeNull();
    expect(read.voidReason).toBe("Motivo de al menos diez caracteres");
  });

  test("una clave foránea inexistente en voidedById se rechaza", async () => {
    const order = await createOrder();
    await failsWith(
      addPayment(order.id, { voidedById: randomUUID() }),
      "P2003",
    );
  });
});

describe("pedido por cobrar", () => {
  test("un pedido histórico completado no cumple el predicado y uno de la integración sin pagar sí", async () => {
    const historical = await createOrder({ status: "COMPLETED" });
    const historicalPending = await createOrder();
    const collectible = await createOrder({ externalRef: `c-${randomUUID()}` });
    const cancelled = await createOrder({
      externalRef: `x-${randomUUID()}`,
      status: "CANCELLED",
    });
    const completed = await createOrder({
      externalRef: `y-${randomUUID()}`,
      status: "COMPLETED",
    });
    const withDocument = await createOrder({
      externalRef: `d-${randomUUID()}`,
    });
    await db().document.create({
      data: {
        orderId: withDocument.id,
        companyId: ids.company,
        netTotal: 10,
        total: 10,
        documentType: "TICKET",
        series: "NV01",
        number: 7,
        dateOfIssue: new Date(),
        status: "REGISTERED",
      },
    });
    const otherCompany = await createOrder({
      companyId: ids.other,
      externalRef: `o-${randomUUID()}`,
    });

    const candidates = [
      historical,
      historicalPending,
      collectible,
      cancelled,
      completed,
      withDocument,
      otherCompany,
    ];
    const found = await db().order.findMany({
      where: {
        ...collectibleOrderWhere(ids.company),
        id: { in: candidates.map((o) => o.id) },
      },
      select: { id: true },
    });
    expect(found.map((o) => o.id)).toEqual([collectible.id]);
    for (const excluded of [
      historical,
      historicalPending,
      cancelled,
      completed,
      withDocument,
      otherCompany,
    ]) {
      expect(found.map((o) => o.id)).not.toContain(excluded.id);
    }
  });

  test("un pedido con sesión de mesa no está por cobrar", async () => {
    const tableId = randomUUID();
    const zoneId = randomUUID();
    const sessionId = randomUUID();
    await db().zone.create({
      data: { id: zoneId, companyId: ids.company, name: `Zona ${zoneId}` },
    });
    await db().table.create({
      data: {
        id: tableId,
        companyId: ids.company,
        zoneId,
        number: 1,
      },
    });
    await db().tableSession.create({
      data: {
        id: sessionId,
        companyId: ids.company,
        tableId,
        waiterId: ids.cashier,
      },
    });
    const withSession = await createOrder({
      externalRef: `s-${randomUUID()}`,
      tableSessionId: sessionId,
    });
    const found = await db().order.count({
      where: { ...collectibleOrderWhere(ids.company), id: withSession.id },
    });
    expect(found).toBe(0);
    await db().order.delete({ where: { id: withSession.id } });
    await db().tableSession.delete({ where: { id: sessionId } });
    await db().table.delete({ where: { id: tableId } });
    await db().zone.delete({ where: { id: zoneId } });
  });
});

describe("estructura de la migración", () => {
  test("los índices de las once migraciones existen y ninguno quedó inválido", async () => {
    const names = [
      "Order_companyId_externalRef_key",
      "OrderItem_orderId_externalRef_key",
      "Payment_orderId_collectionId_method_key",
      "Payment_orderId_idx",
      "Payment_cashShiftId_idx",
      "Document_orderId_idx",
      "Document_companyId_series_number_idx",
      "Order_cashShiftId_idx",
      "Order_companyId_createdAt_collectible_idx",
      "Modifier_companyId_lower_name_active_erp_key",
      "ModifierOption_one_active_implicit",
    ];
    const rows = await db().$queryRaw<{ name: string; valid: boolean }[]>`
      SELECT c.relname AS name, i.indisvalid AS valid
      FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
      WHERE c.relname IN (${Prisma.join(names)})`;
    expect(rows.map((r) => r.name).sort()).toEqual([...names].sort());
    expect(rows.every((r) => r.valid)).toBe(true);
  });

  test("la clave foránea de voidedById quedó validada", async () => {
    const rows = await db().$queryRaw<{ validated: boolean }[]>`
      SELECT convalidated AS validated FROM pg_constraint
      WHERE conname = 'Payment_voidedById_fkey'`;
    expect(rows).toEqual([{ validated: true }]);
  });
});

describe("basePrisma", () => {
  test("devuelve el cliente raíz aunque un withinTransaction esté en curso", async () => {
    const root = basePrisma();
    expect(prisma()).toBe(root);

    let activeInside: unknown;
    let baseInside: unknown;
    await withinTransaction(async () => {
      activeInside = prisma();
      baseInside = basePrisma();
      return { success: true, data: null };
    });

    expect(activeInside).not.toBe(root);
    expect(baseInside).toBe(root);
    expect(prisma()).toBe(root);
    // Una transacción propia sobre el raíz funciona dentro de otra en curso.
    expect(typeof (baseInside as typeof root).$transaction).toBe("function");
  });
});
