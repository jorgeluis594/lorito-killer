import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";

const session = vi.hoisted(() => ({ user: undefined as unknown }));
vi.mock("@/lib/auth", () => ({
  getSession: async () => ({ user: session.user }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import prisma from "@/lib/prisma";
import { submitOrderRound } from "@/order/rounds/db_repository";
import { cancelOrder } from "@/order/actions";

const ids = {
  company: randomUUID(),
  user: randomUUID(),
  zone: randomUUID(),
  table: randomUUID(),
  tableWithSession: randomUUID(),
  session: randomUUID(),
  managedOrder: randomUUID(),
  sessionOrder: randomUUID(),
  paidOrder: randomUUID(),
  document: randomUUID(),
  product: randomUUID(),
};

const db = () => prisma();

beforeAll(async () => {
  await db().company.create({ data: { id: ids.company, address: "QA" } });
  await db().user.create({
    data: {
      id: ids.user,
      companyId: ids.company,
      email: `guards-${ids.user}@example.test`,
      password: "test",
      name: "Ana",
      role: "ADMIN",
    },
  });
  session.user = {
    id: ids.user,
    name: "Ana",
    email: `guards-${ids.user}@example.test`,
    companyId: ids.company,
    role: "ADMIN",
    active: true,
  };
  await db().zone.create({
    data: { id: ids.zone, companyId: ids.company, name: "Salón" },
  });
  await db().table.createMany({
    data: [
      { id: ids.table, companyId: ids.company, zoneId: ids.zone, number: 1 },
      {
        id: ids.tableWithSession,
        companyId: ids.company,
        zoneId: ids.zone,
        number: 2,
      },
    ],
  });
  await db().product.create({
    data: {
      id: ids.product,
      companyId: ids.company,
      name: "Limonada",
      description: "",
      price: 8,
      productType: "SERVICE_PRODUCT",
    },
  });
  // Pedido gestionado sin sesión, como lo crea la API de integraciones.
  await db().order.create({
    data: {
      id: ids.managedOrder,
      companyId: ids.company,
      orderType: "DELIVERY",
      status: "PENDING",
      externalRef: "ext-order-1",
      discountAmount: 0,
      netTotal: 0,
      total: 0,
    },
  });
  // Pedido gestionado ya saldado, con su comprobante y dentro de la ventana de anulación.
  await db().order.create({
    data: {
      id: ids.paidOrder,
      companyId: ids.company,
      orderType: "RETAIL",
      status: "COMPLETED",
      paymentStatus: "PAID",
      externalRef: "ext-order-3",
      discountAmount: 0,
      netTotal: 10,
      total: 10,
    },
  });
  await db().document.create({
    data: {
      id: ids.document,
      orderId: ids.paidOrder,
      companyId: ids.company,
      documentType: "TICKET",
      series: "NV01",
      number: 1,
      dateOfIssue: new Date(),
      netTotal: 10,
      total: 10,
      status: "REGISTERED",
    },
  });
  // Un pedido gestionado que (por error de datos) tuviera sesión: la ronda
  // tampoco puede escribirle líneas.
  await db().tableSession.create({
    data: {
      id: ids.session,
      companyId: ids.company,
      tableId: ids.tableWithSession,
      waiterId: ids.user,
    },
  });
  await db().order.create({
    data: {
      id: ids.sessionOrder,
      companyId: ids.company,
      tableSessionId: ids.session,
      orderType: "DINE_IN",
      status: "PENDING",
      externalRef: "ext-order-2",
      discountAmount: 0,
      netTotal: 0,
      total: 0,
    },
  });
});

afterAll(async () => {
  await db().document.deleteMany({ where: { companyId: ids.company } });
  await db().orderRoundItem.deleteMany({
    where: { orderRound: { order: { companyId: ids.company } } },
  });
  await db().orderItem.deleteMany({
    where: { order: { companyId: ids.company } },
  });
  await db().orderRound.deleteMany({
    where: { order: { companyId: ids.company } },
  });
  await db().order.deleteMany({ where: { companyId: ids.company } });
  await db().tableSession.deleteMany({ where: { companyId: ids.company } });
  await db().product.deleteMany({ where: { companyId: ids.company } });
  await db().table.deleteMany({ where: { companyId: ids.company } });
  await db().zone.deleteMany({ where: { companyId: ids.company } });
  await db().user.deleteMany({ where: { companyId: ids.company } });
  await db().company.delete({ where: { id: ids.company } });
});

const request = (extra: Record<string, unknown>) => ({
  companyId: ids.company,
  userId: ids.user,
  roundId: randomUUID(),
  items: [{ productId: ids.product, quantity: 1 }],
  ...extra,
});

describe("rondas sobre pedidos gestionados", () => {
  test("una ronda no puede agregar líneas a un pedido gestionado sin sesión [P38]", async () => {
    // Sin sesión no hay a qué mesa ni sesión apuntar: la ronda no encuentra el pedido.
    const byTable = await submitOrderRound(request({ tableId: ids.table }));
    const bySession = await submitOrderRound(
      request({ sessionId: randomUUID(), draftRevision: 0 }),
    );

    expect(byTable).toMatchObject({
      success: false,
      type: "SessionUnavailable",
    });
    expect(bySession).toMatchObject({
      success: false,
      type: "SessionUnavailable",
    });
    expect(
      await db().orderItem.count({ where: { orderId: ids.managedOrder } }),
    ).toBe(0);
    expect(
      await db().orderRound.count({ where: { orderId: ids.managedOrder } }),
    ).toBe(0);
  });

  test("un pedido gestionado con sesión rechaza la ronda con el mensaje de la integración", async () => {
    const previous = process.env.INTEGRATION_NAME;
    process.env.INTEGRATION_NAME = "Tienda Web";
    try {
      const result = await submitOrderRound(
        request({ tableId: ids.tableWithSession }),
      );
      expect(result).toEqual({
        success: false,
        type: "ManagedExternally",
        message: "Lo administra una integración externa (Tienda Web)",
      });
    } finally {
      if (previous === undefined) delete process.env.INTEGRATION_NAME;
      else process.env.INTEGRATION_NAME = previous;
    }
    expect(
      await db().orderItem.count({ where: { orderId: ids.sessionOrder } }),
    ).toBe(0);
  });
});

describe("anulación de pedidos gestionados", () => {
  test("anular un pedido gestionado pagado responde el mensaje de la integración y no cambia nada [P38]", async () => {
    const previous = process.env.INTEGRATION_NAME;
    process.env.INTEGRATION_NAME = "Tienda Web";
    try {
      expect(await cancelOrder(ids.paidOrder, "Duplicado")).toEqual({
        success: false,
        type: "ManagedExternally",
        message:
          "Este pedido lo administra Tienda Web y no se puede anular desde el ERP",
      });
    } finally {
      if (previous === undefined) delete process.env.INTEGRATION_NAME;
      else process.env.INTEGRATION_NAME = previous;
    }
    const order = await db().order.findUniqueOrThrow({
      where: { id: ids.paidOrder },
    });
    expect(order).toMatchObject({
      status: "COMPLETED",
      paymentStatus: "PAID",
      cancellationReason: null,
    });
    expect(
      (await db().document.findUniqueOrThrow({ where: { id: ids.document } }))
        .status,
    ).toBe("REGISTERED");
  });

  test("un pedido gestionado sin comprobante también se rechaza con ese mensaje", async () => {
    expect(await cancelOrder(ids.managedOrder, "Duplicado")).toMatchObject({
      success: false,
      type: "ManagedExternally",
    });
  });
});
