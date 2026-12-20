import { randomUUID } from "node:crypto";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vitest";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  failDocument: { current: false },
}));
vi.mock("@/lib/auth", () => ({ getSession: mocks.getSession }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/document/tax-dispatch-outbox", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/document/tax-dispatch-outbox")>()),
  enqueueDocumentTaxDispatch: vi.fn(),
}));
vi.mock("@/document/use_cases/build-and-persist-document", async (original) => {
  const actual =
    await original<
      typeof import("@/document/use_cases/build-and-persist-document")
    >();
  return {
    ...actual,
    buildAndPersistDocument: async (
      ...args: Parameters<typeof actual.buildAndPersistDocument>
    ) => {
      const result = await actual.buildAndPersistDocument(...args);
      // Falla después de escribir el documento: lo escrito debe deshacerse.
      if (mocks.failDocument.current) {
        return { success: false as const, message: "falla simulada" };
      }
      return result;
    },
  };
});

import prisma from "@/lib/prisma";
import { log } from "@/lib/log";
import { create } from "@/order/actions";
import type { Order, OrderItem } from "@/order/types";
import {
  createFixture,
  type RestaurantFixture,
} from "./helpers/restaurant-fixture";

let f: RestaurantFixture;
const db = () => prisma();

const modifierId = randomUUID();
const optionId = randomUUID();
const otherCompany = randomUUID();
const otherModifierId = randomUUID();
const otherOptionId = randomUUID();

beforeAll(async () => {
  f = await createFixture("pos-modifiers");
  await db().company.create({
    data: { id: otherCompany, address: "QA", active: true },
  });
  await db().modifier.create({
    data: {
      id: modifierId,
      companyId: f.ids.company,
      name: "Extra queso",
    },
  });
  await db().modifierOption.create({
    data: {
      id: optionId,
      companyId: f.ids.company,
      modifierId,
      name: "Extra queso",
      implicit: true,
      cost: 3,
    },
  });
  await db().productModifier.create({
    data: {
      companyId: f.ids.company,
      productId: f.ids.productA,
      modifierId,
    },
  });
  await db().modifier.create({
    data: { id: otherModifierId, companyId: otherCompany, name: "Ajeno" },
  });
  await db().modifierOption.create({
    data: {
      id: otherOptionId,
      companyId: otherCompany,
      modifierId: otherModifierId,
      name: "Ajeno",
      implicit: true,
      cost: 1,
    },
  });
});

afterAll(async () => {
  await db().orderItemModifier.deleteMany({
    where: { companyId: f.ids.company },
  });
  await db().productModifier.deleteMany({
    where: { companyId: f.ids.company },
  });
  await db().modifierOption.deleteMany({
    where: { companyId: { in: [f.ids.company, otherCompany] } },
  });
  await db().modifier.deleteMany({
    where: { companyId: { in: [f.ids.company, otherCompany] } },
  });
  await db().company.delete({ where: { id: otherCompany } });
  await f.destroy();
});

let info: ReturnType<typeof vi.spyOn>;

beforeEach(async () => {
  info = vi.spyOn(log, "info").mockImplementation(() => undefined);
  mocks.getSession.mockResolvedValue({ user: f.user("cashier") });
  mocks.failDocument.current = false;
  await f.setStockA(10);
  await db().modifierOption.update({
    where: { id: optionId },
    data: { cost: 3 },
  });
});

const snapshot = (id = modifierId, option = optionId, cost = 3) => ({
  modifierId: id,
  optionId: option,
  modifierName: "Extra queso",
  optionName: null,
  quantity: 1,
  cost,
  modifierExternalRef: null,
  optionExternalRef: null,
  sortOrder: 0,
});

const line = (overrides: Partial<OrderItem> = {}): OrderItem => ({
  id: randomUUID(),
  productId: f.ids.productA,
  productName: "Producto A",
  productPrice: 33,
  quantity: 1,
  unitType: "unit",
  netTotal: 33,
  discountAmount: 0,
  total: 33,
  modifiers: [snapshot()],
  ...overrides,
});

const sale = (items: OrderItem[], extra: Partial<Order> = {}): Order => {
  const total = items.reduce((sum, item) => sum + item.total, 0);
  return {
    companyId: f.ids.company,
    cashShiftId: f.ids.cashShift,
    orderItems: items,
    netTotal: total,
    discountAmount: 0,
    total,
    status: "completed",
    documentType: "ticket",
    payments: [
      { cashShiftId: f.ids.cashShift, amount: total, method: "credit_card" },
    ],
    createdAt: new Date(),
    ...extra,
  };
};

const counts = async () => ({
  orders: await db().order.count({ where: { companyId: f.ids.company } }),
  items: await db().orderItem.count({
    where: { order: { companyId: f.ids.company } },
  }),
  copies: await db().orderItemModifier.count({
    where: { companyId: f.ids.company },
  }),
  documents: await db().document.count({ where: { companyId: f.ids.company } }),
  customers: await db().customer.count({ where: { companyId: f.ids.company } }),
  transfers: await db().stockTransfer.count({
    where: { companyId: f.ids.company },
  }),
  stock: await f.stockA(),
});

async function register(order: Order) {
  const result = await create(f.ids.cashier, order);
  if (result.success && result.data.order.id) {
    f.orderIds.push(result.data.order.id);
  }
  return result;
}

describe("venta del POS con modificadores", () => {
  test("un importe no numérico responde sin lanzar y no registra nada", async () => {
    const before = await counts();
    const result = await register(
      sale([line({ productPrice: "abc" as unknown as number })]),
    );

    expect(result).toMatchObject({ success: false });
    expect(await counts()).toEqual(before);
  });

  test("guarda el precio del servidor, la huella y las copias de lo elegido", async () => {
    const result = await register(
      sale([line({ quantity: 2, netTotal: 66, total: 66 })]),
    );

    expect(result.success).toBe(true);
    if (!result.success) return;
    const item = await db().orderItem.findFirstOrThrow({
      where: { orderId: result.data.order.id },
      include: { modifiers: true },
    });
    expect(item.productPrice.toNumber()).toBe(33);
    expect(item.basePrice?.toNumber()).toBe(30);
    expect(item.priceSource).toBe("CATALOG");
    expect(item.modifiersKey).toBe(`${optionId}:1`);
    expect(item.modifiers).toHaveLength(1);
    expect(item.modifiers[0]).toMatchObject({
      companyId: f.ids.company,
      modifierId,
      optionId,
      modifierName: "Extra queso",
      cost: expect.anything(),
    });
    expect(item.modifiers[0].cost.toNumber()).toBe(3);
    expect(await f.stockA()).toBe(8);
  });

  test("un productPrice alterado no cambia el precio guardado", async () => {
    const before = await counts();
    const result = await register(
      sale([line({ productPrice: 1, netTotal: 1, total: 1 })]),
    );

    expect(result).toMatchObject({ success: false, type: "PriceChanged" });
    expect(await counts()).toEqual(before);
  });

  test("con el costo subido tras agregar la línea responde PriceChanged y no registra nada", async () => {
    const dish = line({
      productId: f.ids.productB,
      productName: "Producto B",
      modifiers: [],
      productPrice: 20,
      netTotal: 20,
      total: 20,
    });
    const order = sale([line(), dish]);
    await db().modifierOption.update({
      where: { id: optionId },
      data: { cost: 4.5 },
    });
    const before = await counts();

    const result = await register(order);

    expect(result).toMatchObject({
      success: false,
      type: "PriceChanged",
      repriced: [{ lineIndex: 0, productPrice: 34.5 }],
      total: 54.5,
      previousTotal: 53,
    });
    expect(await counts()).toEqual(before);
    expect(info).toHaveBeenCalledWith("retail_price_changed", {
      companyId: f.ids.company,
      userId: f.ids.cashier,
      lineCount: 2,
      total: 54.5,
      previousTotal: 53,
    });
  });

  test("un producto sin modificadores se vende con su precio", async () => {
    const result = await register(
      sale([
        line({
          productId: f.ids.productC,
          productName: "Producto C",
          modifiers: [],
          productPrice: 15,
          netTotal: 15,
          total: 15,
        }),
      ]),
    );

    expect(result.success).toBe(true);
    if (!result.success) return;
    const item = await db().orderItem.findFirstOrThrow({
      where: { orderId: result.data.order.id },
      include: { modifiers: true },
    });
    expect(item.modifiersKey).toBe("");
    expect(item.modifiers).toHaveLength(0);
  });

  test("un modificador de otra empresa se rechaza como LineRejected", async () => {
    const before = await counts();
    const result = await register(
      sale([
        line({
          productPrice: 31,
          netTotal: 31,
          total: 31,
          modifiers: [snapshot(otherModifierId, otherOptionId, 1)],
        }),
      ]),
    );
    expect(info).toHaveBeenCalledWith("catalog_line_rejected", {
      companyId: f.ids.company,
      productId: f.ids.productA,
      lineIndex: 0,
      reason: "modifier_unavailable",
    });
    expect(result).not.toHaveProperty("productId");
    expect(result).not.toHaveProperty("reason");

    expect(result).toMatchObject({
      success: false,
      type: "LineRejected",
      lineIndex: 0,
    });
    expect(await counts()).toEqual(before);
  });

  test("una venta con modificadores que falla al generar el comprobante no deja pedido, stock, cliente ni documento", async () => {
    const before = await counts();
    mocks.failDocument.current = true;

    const result = await register(
      sale([line()], {
        customer: {
          _branch: "NaturalCustomer",
          id: "",
          companyId: "",
          fullName: "Cliente de prueba",
        },
      }),
    );

    expect(result).toMatchObject({ success: false, message: "falla simulada" });
    expect(await counts()).toEqual(before);
  });
});
