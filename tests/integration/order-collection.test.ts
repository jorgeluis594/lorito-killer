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

const session = vi.hoisted(() => ({ user: undefined as unknown }));
vi.mock("@/lib/auth", () => ({
  getSession: async () => ({ user: session.user }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/document/tax-dispatch-outbox", () => ({
  enqueueDocumentTaxDispatch: vi.fn(),
}));
vi.mock("@/lib/realtime/config", () => ({
  getRealtimeProvider: async () => ({ broadcast: vi.fn() }),
}));

import { Prisma } from "@prisma/client";
import prisma, { basePrisma } from "@/lib/prisma";
import { enqueueDocumentTaxDispatch } from "@/document/tax-dispatch-outbox";
import {
  collectOrderPayment,
  COLLECTIBLE_PAGE_SIZE,
  CollectionFailedError,
  findCollectibleOrder,
  hasCollectibleOrders,
  listCollectibleOrders,
  type CollectionDeps,
} from "@/order/collection-repository";
import {
  confirmOrderCollection,
  loadCollectibleOrder,
  verifyOrderCollection,
} from "@/order/collection-actions";
import { summarizeCollectibleOrders } from "@/order/use-cases/summarize-collectible-orders";
import { POST as createApiOrder } from "@/app/api/integrations/v1/orders/route";
import { getTablePaymentData } from "@/table/payment-repository";
import {
  createFixture,
  type RestaurantFixture,
} from "./helpers/restaurant-fixture";

// Datos ficticios: productos y personas genéricos.
const db = () => prisma();
const suffix = randomUUID().slice(0, 8);
const TOKEN = "token-de-prueba-t6";
const company = randomUUID();
const otherCompany = randomUUID();
const noInvoiceCompany = randomUUID();
const users = {
  cashierA: randomUUID(),
  cashierB: randomUUID(),
  cashierNoShift: randomUUID(),
  seller: randomUUID(),
  other: randomUUID(),
  assigned: randomUUID(),
};
const shifts = {
  a: randomUUID(),
  b: randomUUID(),
  other: randomUUID(),
  seller: randomUUID(),
};
const ids = {
  limonada: randomUUID(),
  combo: randomUUID(),
  gaseosa: randomUUID(),
  customer: randomUUID(),
};
const billing = {
  billingToken: "test-token",
  customerSearchToken: "test",
  ticketSerialNumber: "NV01",
  receiptSerialNumber: "B001",
  invoiceSerialNumber: "F001",
  establishmentCode: "0000",
};

const asUser = (key: keyof typeof users, role: string, companyId = company) => {
  session.user = {
    id: users[key],
    name: key,
    email: `${key}-${suffix}@example.test`,
    companyId,
    role,
    active: true,
  };
};
const userOf = (
  key: keyof typeof users,
  role: string,
  companyId = company,
) => ({
  id: users[key],
  name: key,
  email: `${key}-${suffix}@example.test`,
  companyId,
  role: role as "CASHIER",
  active: true,
});

type NewOrder = {
  total: number;
  items?: { productId?: string; quantity: number; price: number }[];
  paid?: { amount: number; shift?: string; collectionId?: string }[];
  status?: "PENDING" | "COMPLETED";
  externalRef?: string | null;
  companyId?: string;
  sellerId?: string | null;
  customerId?: string | null;
  createdAt?: Date;
};

async function createOrder(options: NewOrder) {
  const id = randomUUID();
  const owner = options.companyId ?? company;
  await db().order.create({
    data: {
      id,
      companyId: owner,
      status: options.status ?? "PENDING",
      paymentStatus: options.paid?.length ? "PARTIAL" : "PENDING",
      discountAmount: 0,
      netTotal: options.total,
      total: options.total,
      orderType: "DELIVERY",
      externalRef:
        options.externalRef === undefined
          ? `ext-${randomUUID().slice(0, 8)}`
          : options.externalRef,
      sellerId: options.sellerId ?? users.seller,
      customerId:
        options.customerId === undefined ? ids.customer : options.customerId,
      createdAt: options.createdAt,
      orderItems: {
        create: (options.items ?? []).map((item) => ({
          productId: item.productId ?? ids.limonada,
          quantity: item.quantity,
          productPrice: item.price,
          discountAmount: 0,
          netTotal: item.price * item.quantity,
          total: item.price * item.quantity,
        })),
      },
    },
  });
  for (const p of options.paid ?? []) {
    await db().payment.create({
      data: {
        orderId: id,
        cashShiftId: p.shift ?? shifts.a,
        amount: p.amount,
        method: "CASH",
        collectionId: p.collectionId,
        balanceAfter: options.total - p.amount,
      },
    });
  }
  return id;
}

const standard = () =>
  createOrder({
    total: 978,
    items: [{ quantity: 2, price: 489 }],
  });

const input = (orderId: string, over: Record<string, unknown> = {}) => ({
  collectionId: randomUUID(),
  orderId,
  expectedTotal: 978,
  expectedBalance: 978,
  cashShiftId: shifts.a,
  amount: 400,
  method: "cash",
  cashReceived: 500,
  ...over,
});
const settleInput = (orderId: string, over: Record<string, unknown> = {}) =>
  input(orderId, {
    expectedBalance: 578,
    amount: 578,
    method: "wallet",
    cashReceived: undefined,
    wallet: { name: "Yape", operationCode: "OP-1" },
    receipt: { documentType: "receipt" },
    ...over,
  });

const counts = async (orderId: string) => ({
  payments: await db().payment.count({ where: { orderId } }),
  documents: await db().document.count({ where: { orderId } }),
  dispatches: await db().documentTaxDispatch.count({
    where: { document: { orderId } },
  }),
  transfers: await db().stockTransfer.count({
    where: { companyId: company, productId: ids.limonada },
  }),
});
const stockOf = async (productId: string) =>
  (
    await db().product.findUniqueOrThrow({ where: { id: productId } })
  ).stock?.toNumber();
const orderOf = (id: string) => db().order.findUniqueOrThrow({ where: { id } });

/** `tx` que falla al tocar una tabla: simula una falla tras escribir lo anterior. */
const failingOn =
  (
    table: "documentTaxDispatch" | "document",
  ): CollectionDeps["runInTransaction"] =>
  (callback) =>
    basePrisma().$transaction(
      (tx) =>
        callback(
          new Proxy(tx, {
            get(target, prop, receiver) {
              const value = Reflect.get(target, prop, receiver);
              if (prop !== table) return value;
              return new Proxy(value, {
                get(delegate, method, delegateReceiver) {
                  if (method === "create")
                    return async () => {
                      throw new Error("falla forzada");
                    };
                  return Reflect.get(delegate, method, delegateReceiver);
                },
              });
            },
          }),
        ),
      { isolationLevel: "Serializable", timeout: 15000 },
    );
const realDeps = (over: Partial<CollectionDeps> = {}): CollectionDeps => ({
  runInTransaction: (callback) =>
    basePrisma().$transaction(callback, {
      isolationLevel: "Serializable",
      timeout: 15000,
    }),
  isRestaurant: async () => false,
  sleep: async () => undefined,
  ...over,
});

let restaurant: RestaurantFixture;

beforeAll(async () => {
  vi.stubEnv("INTEGRATION_API_TOKEN", TOKEN);
  vi.stubEnv("INTEGRATION_COMPANY_ID", company);
  await db().company.createMany({
    data: [
      { id: company, address: "QA", active: true, billingCredentials: billing },
      {
        id: otherCompany,
        address: "QA",
        active: true,
        billingCredentials: billing,
      },
      {
        id: noInvoiceCompany,
        address: "QA",
        active: true,
        billingCredentials: { ...billing, invoiceSerialNumber: undefined },
      },
    ],
  });
  await db().user.createMany({
    data: [
      { id: users.cashierA, companyId: company, role: "CASHIER" as const },
      { id: users.cashierB, companyId: company, role: "CASHIER" as const },
      {
        id: users.cashierNoShift,
        companyId: company,
        role: "CASHIER" as const,
      },
      { id: users.seller, companyId: company, role: "SELLER" as const },
      { id: users.other, companyId: otherCompany, role: "CASHIER" as const },
      { id: users.assigned, companyId: company, role: "SELLER" as const },
    ].map((u) => ({
      ...u,
      email: `${u.id}-${suffix}@example.test`,
      password: "test",
      name: "Persona de prueba",
    })),
  });
  await db().cashShift.createMany({
    data: [
      { id: shifts.a, userId: users.cashierA, companyId: company },
      { id: shifts.b, userId: users.cashierB, companyId: company },
      { id: shifts.other, userId: users.other, companyId: otherCompany },
      { id: shifts.seller, userId: users.seller, companyId: company },
    ].map((s) => ({
      ...s,
      status: "OPEN" as const,
      initialAmount: 0,
      openedAt: new Date(),
    })),
  });
  await db().customer.create({
    data: {
      id: ids.customer,
      companyId: company,
      legalName: "Cliente de prueba",
    },
  });
  await db().product.createMany({
    data: [
      {
        id: ids.limonada,
        companyId: company,
        name: "Limonada",
        description: "",
        price: 489,
        productType: "SINGLE_PRODUCT",
        unitType: "UNIT",
        stock: 10,
      },
      {
        id: ids.gaseosa,
        companyId: company,
        name: "Gaseosa",
        description: "",
        price: 5,
        productType: "SINGLE_PRODUCT",
        unitType: "UNIT",
        stock: 3,
      },
      {
        id: ids.combo,
        companyId: company,
        name: "Combo",
        description: "",
        price: 30,
        productType: "PACKAGE_PRODUCT",
      },
    ],
  });
  await db().packageItem.create({
    data: {
      parentProductId: ids.combo,
      childProductId: ids.gaseosa,
      quantity: 2,
    },
  });
  restaurant = await createFixture("order-collection");
});

afterAll(async () => {
  const owners = [company, otherCompany, noInvoiceCompany];
  await db().stockTransfer.deleteMany({ where: { companyId: { in: owners } } });
  await db().documentTaxDispatch.deleteMany({
    where: { companyId: { in: owners } },
  });
  await db().document.deleteMany({ where: { companyId: { in: owners } } });
  await db().payment.deleteMany({
    where: { order: { companyId: { in: owners } } },
  });
  await db().order.deleteMany({ where: { companyId: { in: owners } } });
  await db().packageItem.deleteMany({ where: { parentProductId: ids.combo } });
  await db().product.deleteMany({ where: { companyId: { in: owners } } });
  await db().customer.deleteMany({ where: { companyId: { in: owners } } });
  await db().cashShift.deleteMany({ where: { companyId: { in: owners } } });
  await db().user.deleteMany({ where: { companyId: { in: owners } } });
  await db().company.deleteMany({ where: { id: { in: owners } } });
  await restaurant.destroy();
  vi.unstubAllEnvs();
});

beforeEach(() => {
  vi.mocked(enqueueDocumentTaxDispatch).mockClear();
  asUser("cashierA", "CASHIER");
  // Cada prueba parte con la existencia conocida de la limonada.
  return db().product.update({
    where: { id: ids.limonada },
    data: { stock: 10 },
  });
});

describe("cobro de pedidos por cobrar", () => {
  test("un pedido creado por la API se cobra en caja y emite comprobante igual que uno del POS", async () => {
    const externalRef = `api-${randomUUID().slice(0, 8)}`;
    const created = await createApiOrder(
      new Request("https://erp.test/api/integrations/v1/orders", {
        method: "POST",
        headers: { authorization: `Bearer ${TOKEN}` },
        body: JSON.stringify({
          referenciaExterna: externalRef,
          total: "978.00",
          lineas: [
            {
              referenciaExterna: `lin-${randomUUID().slice(0, 8)}`,
              productoId: ids.limonada,
              cantidad: 2,
              precioUnitario: "489.00",
            },
          ],
        }),
      }),
    );
    expect(created.status).toBe(201);
    const order = await db().order.findFirstOrThrow({
      where: { companyId: company, externalRef },
    });

    // Abono de S/ 400.00 en efectivo con S/ 500.00 recibidos.
    const abono = await confirmOrderCollection(
      input(order.id, { expectedBalance: 978 }),
    );
    expect(abono).toEqual({
      success: true,
      data: {
        kind: "abono",
        orderId: order.id,
        amount: 400,
        method: "cash",
        balance: 578,
      },
    });
    expect(await orderOf(order.id)).toMatchObject({ paymentStatus: "PARTIAL" });
    expect(await counts(order.id)).toMatchObject({
      documents: 0,
      dispatches: 0,
    });
    expect(await stockOf(ids.limonada)).toBe(10);
    const payment = await db().payment.findFirstOrThrow({
      where: { orderId: order.id },
    });
    expect(payment.balanceAfter?.toNumber()).toBe(578);
    expect(payment.collectionId).toBeTruthy();
    expect(payment.data).toMatchObject({
      confirmedById: users.cashierA,
      source: "order",
      received_amount: 500,
      change: 100,
    });

    // El saldo con boleta y Yape en otra caja.
    asUser("cashierB", "CASHIER");
    const settled = await confirmOrderCollection(
      settleInput(order.id, { cashShiftId: shifts.b }),
    );
    expect(settled).toMatchObject({
      success: true,
      data: {
        kind: "settled",
        orderId: order.id,
        documentType: "receipt",
        total: 978,
      },
    });
    const after = await orderOf(order.id);
    expect(after).toMatchObject({
      paymentStatus: "PAID",
      status: "COMPLETED",
      cashShiftId: shifts.b,
      sellerId: null,
      customerId: null,
    });
    expect(after.paidAt).toBeInstanceOf(Date);
    const document = await db().document.findFirstOrThrow({
      where: { orderId: order.id },
    });
    expect(document.total.toNumber()).toBe(978);
    expect(
      await db().documentTaxDispatch.count({
        where: { documentId: document.id },
      }),
    ).toBe(1);
    expect(await stockOf(ids.limonada)).toBe(8);
    expect(enqueueDocumentTaxDispatch).toHaveBeenCalledWith(
      document.id,
      company,
    );
  });

  test("un abono deja el pedido en pago parcial y no emite comprobante", async () => {
    const orderId = await standard();
    const result = await confirmOrderCollection(input(orderId));
    expect(result).toMatchObject({
      success: true,
      data: { kind: "abono", balance: 578 },
    });
    expect(await orderOf(orderId)).toMatchObject({
      paymentStatus: "PARTIAL",
      status: "PENDING",
    });
    expect(await counts(orderId)).toMatchObject({
      payments: 1,
      documents: 0,
      dispatches: 0,
    });
    expect(await stockOf(ids.limonada)).toBe(10);
    expect(enqueueDocumentTaxDispatch).not.toHaveBeenCalled();
  });

  test("el pago que salda emite el comprobante en la misma transacción", async () => {
    const orderId = await standard();
    await confirmOrderCollection(input(orderId));
    const result = await confirmOrderCollection(settleInput(orderId));
    expect(result).toMatchObject({ success: true, data: { kind: "settled" } });
    expect(await counts(orderId)).toMatchObject({
      payments: 2,
      documents: 1,
      dispatches: 1,
    });
    expect(await orderOf(orderId)).toMatchObject({
      paymentStatus: "PAID",
      status: "COMPLETED",
    });
  });

  test("el cobro conserva el vendedor y el cliente del pedido", async () => {
    const orderId = await createOrder({
      total: 100,
      items: [{ quantity: 1, price: 100 }],
      sellerId: users.assigned,
      customerId: ids.customer,
    });
    const result = await confirmOrderCollection(
      settleInput(orderId, {
        expectedTotal: 100,
        expectedBalance: 100,
        amount: 100,
      }),
    );
    expect(result.success).toBe(true);
    expect(await orderOf(orderId)).toMatchObject({
      sellerId: users.assigned,
      customerId: ids.customer,
    });
  });

  test("los datos del comprobante quedan en el documento y no cambian el cliente del pedido", async () => {
    const orderId = await createOrder({
      total: 100,
      items: [{ quantity: 1, price: 100 }],
    });
    const result = await confirmOrderCollection(
      settleInput(orderId, {
        expectedTotal: 100,
        expectedBalance: 100,
        amount: 100,
        receipt: {
          documentType: "invoice",
          customer: {
            documentType: "RUC",
            documentNumber: "20123456789",
            legalName: "Empresa Cliente SAC",
            address: "Av. Fiscal 456",
          },
        },
      }),
    );
    expect(result.success).toBe(true);
    const order = await orderOf(orderId);
    const document = await db().document.findFirstOrThrow({
      where: { orderId },
    });
    expect(order.customerId).toBe(ids.customer);
    expect(document.customerId).toBeTruthy();
    expect(document.customerId).not.toBe(ids.customer);
    const customer = await db().customer.findUniqueOrThrow({
      where: { id: document.customerId! },
    });
    expect(customer).toMatchObject({
      legalName: "Empresa Cliente SAC",
      documentNumber: "20123456789",
      companyId: company,
    });
  });

  test.each([
    { documentType: "receipt" as const, address: "" },
    { documentType: "receipt" as const, address: "Av. Fiscal 789" },
    { documentType: "invoice" as const, address: "Av. Fiscal 789" },
  ])(
    "un comprobante $documentType con los datos del cliente del pedido (dirección «$address») no crea otro cliente",
    async ({ documentType, address }) => {
      const customer = await db().customer.create({
        data: {
          companyId: company,
          documentType: "RUC",
          documentNumber: "20987654321",
          legalName: "Cliente Con Direccion SAC",
          address: "Av. Fiscal 789",
        },
      });
      const orderId = await createOrder({
        total: 100,
        items: [{ quantity: 1, price: 100 }],
        customerId: customer.id,
      });
      // La pantalla precarga la dirección del cliente.
      expect((await findCollectibleOrder(company, orderId))?.customer).toEqual({
        id: customer.id,
        name: "Cliente Con Direccion SAC",
        documentType: "RUC",
        documentNumber: "20987654321",
        address: "Av. Fiscal 789",
      });
      const before = await db().customer.count({
        where: { companyId: company },
      });
      const result = await confirmOrderCollection(
        settleInput(orderId, {
          expectedTotal: 100,
          expectedBalance: 100,
          amount: 100,
          receipt: {
            documentType,
            customer: {
              documentType: "RUC",
              documentNumber: "20987654321",
              legalName: "Cliente Con Direccion SAC",
              address,
            },
          },
        }),
      );
      expect(result.success).toBe(true);
      const document = await db().document.findFirstOrThrow({
        where: { orderId },
      });
      expect(document.customerId).toBe(customer.id);
      expect(
        await db().customer.count({ where: { companyId: company } }),
      ).toBe(before);
    },
  );

  test("un pedido histórico completado sin pagos no está por cobrar y cobrarlo se rechaza", async () => {
    const historic = await createOrder({
      total: 100,
      externalRef: null,
      status: "COMPLETED",
      items: [{ quantity: 1, price: 100 }],
    });
    const managedDone = await createOrder({ total: 100, status: "COMPLETED" });
    for (const orderId of [historic, managedDone]) {
      expect(
        await confirmOrderCollection(
          input(orderId, {
            expectedTotal: 100,
            expectedBalance: 100,
            amount: 50,
          }),
        ),
      ).toMatchObject({
        success: false,
        reason: "not_collectible",
        message: "Este pedido no está por cobrar",
      });
      expect(await counts(orderId)).toMatchObject({
        payments: 0,
        documents: 0,
      });
    }
  });

  test("un pedido de otra empresa responde como inexistente", async () => {
    const foreign = await createOrder({ total: 100, companyId: otherCompany });
    expect(
      await confirmOrderCollection(
        input(foreign, {
          expectedTotal: 100,
          expectedBalance: 100,
          amount: 50,
        }),
      ),
    ).toMatchObject({ success: false, reason: "not_collectible" });
    expect(await db().payment.count({ where: { orderId: foreign } })).toBe(0);
    expect(await loadCollectibleOrder(foreign)).toMatchObject({
      success: false,
      reason: "not_collectible",
    });
  });

  test("dos cobros simultáneos del mismo saldo registran uno solo y el segundo ve ya pagado", async () => {
    const orderId = await createOrder({
      total: 978,
      items: [{ quantity: 2, price: 489 }],
      paid: [{ amount: 400 }],
    });
    const run = (key: "cashierA" | "cashierB", shift: string) =>
      collectOrderPayment(
        userOf(key, "CASHIER"),
        settleInput(orderId, { cashShiftId: shift }) as never,
        realDeps(),
      );
    const [first, second] = await Promise.all([
      run("cashierA", shifts.a),
      run("cashierB", shifts.b),
    ]);
    const responses = [first.response, second.response];
    expect(responses.filter((r) => r.success)).toHaveLength(1);
    expect(responses.find((r) => !r.success)).toMatchObject({
      reason: "already_paid",
    });
    expect(await counts(orderId)).toMatchObject({
      payments: 2,
      documents: 1,
      dispatches: 1,
    });
    expect(await stockOf(ids.limonada)).toBe(8);
  });

  test("reenviar un cobro con el mismo collectionId devuelve el registrado sin otro pago", async () => {
    const orderId = await standard();
    const body = input(orderId);
    const first = await confirmOrderCollection(body);
    const second = await confirmOrderCollection(body);
    expect(second).toEqual(first);
    expect(await db().payment.count({ where: { orderId } })).toBe(1);

    // Reenviar el pago que salda devuelve el comprobante registrado.
    const settle = settleInput(orderId);
    const settled = await confirmOrderCollection(settle);
    const again = await confirmOrderCollection(settle);
    expect(again).toEqual(settled);
    expect(await counts(orderId)).toMatchObject({ payments: 2, documents: 1 });
    const status = await verifyOrderCollection({
      orderId,
      collectionId: (settle as { collectionId: string }).collectionId,
      kind: "collect",
    });
    expect(status).toMatchObject({
      success: true,
      data: { registered: true, result: { kind: "settled" } },
    });
  });

  test("un collectionId usado en otro pedido no devuelve el resultado de ese pedido", async () => {
    const first = await standard();
    const second = await standard();
    const shared = randomUUID();
    await confirmOrderCollection(input(first, { collectionId: shared }));
    const result = await confirmOrderCollection(
      input(second, { collectionId: shared }),
    );
    expect(result).toMatchObject({
      success: true,
      data: { kind: "abono", orderId: second },
    });
    expect(await db().payment.count({ where: { orderId: second } })).toBe(1);
    const status = await verifyOrderCollection({
      orderId: second,
      collectionId: randomUUID(),
      kind: "collect",
    });
    expect(status).toMatchObject({
      success: true,
      data: { registered: false },
    });
  });

  test("verificar el cobro de un pedido de otra empresa responde como inexistente", async () => {
    const foreign = await createOrder({ total: 100, companyId: otherCompany });
    expect(
      await verifyOrderCollection({
        orderId: foreign,
        collectionId: randomUUID(),
        kind: "collect",
      }),
    ).toMatchObject({ success: false, reason: "not_collectible" });
  });

  test("consultar un cobro que no registró nada no responde emitido aunque otro cajero saldó el pedido", async () => {
    const orderId = await standard();
    await confirmOrderCollection(
      settleInput(orderId, { expectedBalance: 978, amount: 978 }),
    );
    expect(await db().document.count({ where: { orderId } })).toBe(1);
    // El abono del cajero A se perdió sin respuesta y nunca se registró.
    expect(
      await verifyOrderCollection({
        orderId,
        collectionId: randomUUID(),
        kind: "collect",
      }),
    ).toMatchObject({ success: false, reason: "not_collectible" });
    // Una emisión no registrada del mismo pedido sí se reconoce por su documento.
    expect(
      await verifyOrderCollection({
        orderId,
        collectionId: randomUUID(),
        kind: "emit",
      }),
    ).toMatchObject({
      success: true,
      data: { registered: true, result: { kind: "emitted" } },
    });
  });

  test("consultar una emisión de un pedido con documento que no es por cobrar no responde emitido", async () => {
    const historic = await createOrder({
      total: 100,
      externalRef: null,
      status: "COMPLETED",
    });
    await db().document.create({
      data: {
        orderId: historic,
        companyId: company,
        documentType: "TICKET",
        series: "NV01",
        number: 9000 + Math.floor(Math.random() * 900),
        dateOfIssue: new Date(),
        netTotal: 100,
        total: 100,
        status: "REGISTERED",
      },
    });
    expect(
      await verifyOrderCollection({
        orderId: historic,
        collectionId: randomUUID(),
        kind: "emit",
      }),
    ).toMatchObject({ success: false, reason: "not_collectible" });
  });

  test("reenviar un cobro ya registrado no vuelve a encolar el envío ni cambia la outbox", async () => {
    const orderId = await standard();
    const body = settleInput(orderId, { expectedBalance: 978, amount: 978 });
    await confirmOrderCollection(body);
    expect(enqueueDocumentTaxDispatch).toHaveBeenCalledTimes(1);
    const dispatch = await db().documentTaxDispatch.findFirstOrThrow({
      where: { document: { orderId } },
    });
    await db().documentTaxDispatch.update({
      where: { id: dispatch.id },
      data: { status: "FAILED", lastError: "x" },
    });
    const again = await confirmOrderCollection(body);
    expect(again).toMatchObject({ success: true, data: { kind: "settled" } });
    expect(enqueueDocumentTaxDispatch).toHaveBeenCalledTimes(1);
    expect(
      (
        await db().documentTaxDispatch.findUniqueOrThrow({
          where: { id: dispatch.id },
        })
      ).status,
    ).toBe("FAILED");
    expect(await db().document.count({ where: { orderId } })).toBe(1);
  });

  test("una línea con un producto que no se puede verificar responde su propia falla y no registra nada", async () => {
    const foreignProduct = randomUUID();
    await db().product.create({
      data: {
        id: foreignProduct,
        companyId: otherCompany,
        name: "Ajeno",
        description: "",
        price: 10,
        productType: "SINGLE_PRODUCT",
        unitType: "UNIT",
        stock: 5,
      },
    });
    const orderId = await createOrder({
      total: 100,
      items: [{ productId: foreignProduct, quantity: 1, price: 100 }],
    });
    const result = await confirmOrderCollection(
      settleInput(orderId, {
        expectedTotal: 100,
        expectedBalance: 100,
        amount: 100,
      }),
    );
    expect(result).toMatchObject({
      success: false,
      reason: "stock_unverifiable",
    });
    expect((result as { message: string }).message).not.toContain(
      "comprobante",
    );
    expect(await counts(orderId)).toMatchObject({ payments: 0, documents: 0 });
  });

  test("un cobro con el total cambiado por una revisión no registra nada", async () => {
    const orderId = await createOrder({
      total: 1021,
      items: [{ quantity: 1, price: 1021 }],
      paid: [{ amount: 400 }],
    });
    const result = await confirmOrderCollection(
      settleInput(orderId, {
        expectedTotal: 978,
        expectedBalance: 578,
        amount: 578,
      }),
    );
    expect(result).toMatchObject({
      success: false,
      reason: "total_changed",
      total: 1021,
      balance: 621,
    });
    // Mismo total, otro saldo.
    const other = await createOrder({
      total: 978,
      items: [{ quantity: 2, price: 489 }],
      paid: [{ amount: 800 }],
    });
    expect(
      await confirmOrderCollection(settleInput(other, { amount: 100 })),
    ).toMatchObject({
      success: false,
      reason: "balance_changed",
      balance: 178,
    });
    expect(await db().payment.count({ where: { orderId } })).toBe(1);
  });

  test("un cobro con una pantalla vieja tras una revisión que subió el total recibe total cambiado y no se registra nada", async () => {
    const orderId = await createOrder({
      total: 978,
      items: [{ quantity: 2, price: 489 }],
      paid: [{ amount: 400 }],
    });
    // La revisión confirma antes del cobro con una pantalla vieja.
    await db().order.update({
      where: { id: orderId },
      data: { total: 1021, netTotal: 1021 },
    });
    const result = await confirmOrderCollection(settleInput(orderId));
    expect(result).toMatchObject({
      success: false,
      reason: "total_changed",
      balance: 621,
    });
    expect(await db().payment.count({ where: { orderId } })).toBe(1);
  });

  test("una factura que no se puede generar no registra el pago", async () => {
    const orderId = await createOrder({
      total: 100,
      items: [{ quantity: 1, price: 100 }],
    });
    const result = await collectOrderPayment(
      userOf("cashierA", "CASHIER"),
      settleInput(orderId, {
        expectedTotal: 100,
        expectedBalance: 100,
        amount: 100,
      }) as never,
      realDeps({ runInTransaction: failingOn("document") }),
    );
    expect(result.response).toMatchObject({
      success: false,
      reason: "document_failed",
    });
    expect(await counts(orderId)).toMatchObject({ payments: 0, documents: 0 });
    expect(await stockOf(ids.limonada)).toBe(10);
    expect(await orderOf(orderId)).toMatchObject({
      paymentStatus: "PENDING",
      status: "PENDING",
    });
  });

  test("falta de stock al saldar no registra el pago; tras un ingreso se completa y descuenta", async () => {
    await db().product.update({
      where: { id: ids.limonada },
      data: { stock: 2 },
    });
    const orderId = await createOrder({
      total: 500,
      items: [{ quantity: 5, price: 100 }],
      paid: [{ amount: 100 }],
    });
    const body = settleInput(orderId, {
      expectedTotal: 500,
      expectedBalance: 400,
      amount: 400,
    });
    const rejected = await confirmOrderCollection(body);
    expect(rejected).toMatchObject({
      success: false,
      reason: "stock",
      productName: "Limonada",
      available: 2,
      required: 5,
    });
    expect(await counts(orderId)).toMatchObject({
      payments: 1,
      documents: 0,
      dispatches: 0,
    });
    expect(await stockOf(ids.limonada)).toBe(2);
    expect(await orderOf(orderId)).toMatchObject({ paymentStatus: "PARTIAL" });

    await db().product.update({
      where: { id: ids.limonada },
      data: { stock: 5 },
    });
    const done = await confirmOrderCollection(
      settleInput(orderId, {
        expectedTotal: 500,
        expectedBalance: 400,
        amount: 400,
      }),
    );
    expect(done).toMatchObject({ success: true, data: { kind: "settled" } });
    expect(await stockOf(ids.limonada)).toBe(0);
  });

  test("falta de stock en un componente de un paquete informa el componente, su disponible y la cantidad necesaria", async () => {
    const orderId = await createOrder({
      total: 60,
      items: [{ productId: ids.combo, quantity: 2, price: 30 }],
    });
    const result = await confirmOrderCollection(
      settleInput(orderId, {
        expectedTotal: 60,
        expectedBalance: 60,
        amount: 60,
      }),
    );
    // 2 combos × 2 gaseosas = 4, y la gaseosa tiene 3.
    expect(result).toMatchObject({
      success: false,
      reason: "stock",
      productName: "Gaseosa",
      available: 3,
      required: 4,
    });
    expect(await stockOf(ids.gaseosa)).toBe(3);
  });

  test("emitir comprobante con saldo cero deja el pedido pagado sin pago nuevo, en la caja abierta y con su fecha", async () => {
    const orderId = await createOrder({
      total: 400,
      items: [{ quantity: 1, price: 400 }],
      paid: [{ amount: 400, shift: shifts.b }],
    });
    const result = await confirmOrderCollection({
      collectionId: randomUUID(),
      orderId,
      expectedTotal: 400,
      expectedBalance: 0,
      cashShiftId: shifts.a,
      amount: 0,
      receipt: { documentType: "receipt" },
    });
    expect(result).toMatchObject({
      success: true,
      data: { kind: "emitted", total: 400 },
    });
    const order = await orderOf(orderId);
    expect(order).toMatchObject({
      paymentStatus: "PAID",
      status: "COMPLETED",
      cashShiftId: shifts.a,
    });
    expect(order.paidAt).toBeInstanceOf(Date);
    expect(await counts(orderId)).toMatchObject({
      payments: 1,
      documents: 1,
      dispatches: 1,
    });
    expect(await stockOf(ids.limonada)).toBe(9);

    // Sin caja abierta la emisión se rechaza.
    const other = await createOrder({
      total: 400,
      items: [{ quantity: 1, price: 400 }],
      paid: [{ amount: 400 }],
    });
    asUser("cashierNoShift", "CASHIER");
    expect(
      await confirmOrderCollection({
        collectionId: randomUUID(),
        orderId: other,
        expectedTotal: 400,
        expectedBalance: 0,
        cashShiftId: shifts.a,
        amount: 0,
        receipt: { documentType: "receipt" },
      }),
    ).toMatchObject({
      success: false,
      reason: "no_cash_shift",
      message: "Abre la caja para cobrar",
    });
    expect(await counts(other)).toMatchObject({ documents: 0 });
  });

  test("reenviar una emisión ya registrada responde ya pagado con el comprobante y no emite otro", async () => {
    const orderId = await createOrder({
      total: 400,
      items: [{ quantity: 1, price: 400 }],
      paid: [{ amount: 400 }],
    });
    const body = {
      collectionId: randomUUID(),
      orderId,
      expectedTotal: 400,
      expectedBalance: 0,
      cashShiftId: shifts.a,
      amount: 0,
      receipt: { documentType: "receipt" },
    };
    await confirmOrderCollection(body);
    // Una emisión nueva con comprobante electrónico encola el envío.
    expect(enqueueDocumentTaxDispatch).toHaveBeenCalledTimes(1);
    const document = await db().document.findFirstOrThrow({
      where: { orderId },
    });
    expect(await confirmOrderCollection(body)).toMatchObject({
      success: false,
      reason: "already_paid",
      documentId: document.id,
    });
    expect(enqueueDocumentTaxDispatch).toHaveBeenCalledTimes(1);
    expect(
      await verifyOrderCollection({
        orderId,
        collectionId: body.collectionId,
        kind: "emit",
      }),
    ).toMatchObject({
      success: true,
      data: {
        registered: true,
        result: { kind: "emitted", documentId: document.id },
      },
    });
    expect(await db().document.count({ where: { orderId } })).toBe(1);
  });

  test("un pedido de total cero se cierra solo con nota de venta", async () => {
    const orderId = await createOrder({ total: 0 });
    const zero = (documentType: string) => ({
      collectionId: randomUUID(),
      orderId,
      expectedTotal: 0,
      expectedBalance: 0,
      cashShiftId: shifts.a,
      amount: 0,
      receipt: { documentType },
    });
    expect(await confirmOrderCollection(zero("receipt"))).toMatchObject({
      success: false,
      reason: "zero_total_document",
    });
    expect(await confirmOrderCollection(zero("ticket"))).toMatchObject({
      success: true,
      data: { kind: "emitted", documentType: "ticket", total: 0 },
    });
    expect(enqueueDocumentTaxDispatch).not.toHaveBeenCalled();
  });

  test("falta de stock al emitir no emite nada ni descuenta", async () => {
    await db().product.update({
      where: { id: ids.limonada },
      data: { stock: 1 },
    });
    const orderId = await createOrder({
      total: 300,
      items: [{ quantity: 3, price: 100 }],
      paid: [{ amount: 300 }],
    });
    const result = await confirmOrderCollection({
      collectionId: randomUUID(),
      orderId,
      expectedTotal: 300,
      expectedBalance: 0,
      cashShiftId: shifts.a,
      amount: 0,
      receipt: { documentType: "receipt" },
    });
    expect(result).toMatchObject({
      success: false,
      reason: "stock",
      available: 1,
      required: 3,
    });
    expect(await counts(orderId)).toMatchObject({
      documents: 0,
      dispatches: 0,
    });
    expect(await stockOf(ids.limonada)).toBe(1);
    expect(await orderOf(orderId)).toMatchObject({ status: "PENDING" });
  });

  test("una falla después del stock, el documento y la outbox al saldar no deja pago, movimiento de stock, cliente, documento ni fila de outbox", async () => {
    const orderId = await createOrder({
      total: 100,
      items: [{ quantity: 1, price: 100 }],
    });
    const customersBefore = await db().customer.count({
      where: { companyId: company },
    });
    const transfersBefore = await db().stockTransfer.count({
      where: { companyId: company },
    });
    const body = settleInput(orderId, {
      expectedTotal: 100,
      expectedBalance: 100,
      amount: 100,
      receipt: {
        documentType: "receipt",
        customer: {
          documentType: "DNI",
          documentNumber: "12345678",
          legalName: "Persona de prueba",
          address: "",
        },
      },
    });
    await expect(
      collectOrderPayment(
        userOf("cashierA", "CASHIER"),
        body as never,
        realDeps({ runInTransaction: failingOn("documentTaxDispatch") }),
      ),
    ).rejects.toBeInstanceOf(CollectionFailedError);
    expect(await counts(orderId)).toMatchObject({
      payments: 0,
      documents: 0,
      dispatches: 0,
    });
    expect(
      await db().stockTransfer.count({ where: { companyId: company } }),
    ).toBe(transfersBefore);
    expect(await db().customer.count({ where: { companyId: company } })).toBe(
      customersBefore,
    );
    expect(await stockOf(ids.limonada)).toBe(10);
    expect(await orderOf(orderId)).toMatchObject({
      paymentStatus: "PENDING",
      status: "PENDING",
      paidAt: null,
    });
  });

  test("saldar y emitir un pedido de 100 líneas termina dentro del tiempo de la transacción", async () => {
    await db().product.update({
      where: { id: ids.limonada },
      data: { stock: 1000 },
    });
    const lines = Array.from({ length: 100 }, () => ({
      quantity: 1,
      price: 1,
    }));
    const settleId = await createOrder({ total: 100, items: lines });
    const emitId = await createOrder({
      total: 100,
      items: lines,
      paid: [{ amount: 100 }],
    });
    const started = Date.now();
    const settled = await confirmOrderCollection(
      settleInput(settleId, {
        expectedTotal: 100,
        expectedBalance: 100,
        amount: 100,
      }),
    );
    const emitted = await confirmOrderCollection({
      collectionId: randomUUID(),
      orderId: emitId,
      expectedTotal: 100,
      expectedBalance: 0,
      cashShiftId: shifts.a,
      amount: 0,
      receipt: { documentType: "receipt" },
    });
    expect(settled.success).toBe(true);
    expect(emitted.success).toBe(true);
    expect(Date.now() - started).toBeLessThan(15000);
    expect(await stockOf(ids.limonada)).toBe(1000 - 200);
  });

  test("un reenvío simultáneo con el mismo collectionId registra un solo pago", async () => {
    const orderId = await standard();
    const body = input(orderId) as never;
    const results = await Promise.all([
      collectOrderPayment(userOf("cashierA", "CASHIER"), body, realDeps()),
      collectOrderPayment(userOf("cashierA", "CASHIER"), body, realDeps()),
    ]);
    expect(results.map((r) => r.response.success)).toEqual([true, true]);
    expect(await db().payment.count({ where: { orderId } })).toBe(1);
  });

  test("un abono sobre un pedido con total de 9 dígitos enteros guarda su saldo", async () => {
    const orderId = await createOrder({ total: 123456789 });
    const result = await confirmOrderCollection({
      collectionId: randomUUID(),
      orderId,
      expectedTotal: 123456789,
      expectedBalance: 123456789,
      cashShiftId: shifts.a,
      amount: 1000,
      method: "debit_card",
    });
    expect(result).toMatchObject({
      success: true,
      data: { kind: "abono", balance: 123455789 },
    });
    const payment = await db().payment.findFirstOrThrow({ where: { orderId } });
    expect(payment.balanceAfter?.toString()).toBe("123455789");
  });

  test("con abonos de 100.10 y 200.20 sobre 978.00 un pago de 677.70 salda", async () => {
    const orderId = await createOrder({
      total: 978,
      items: [{ quantity: 2, price: 489 }],
      paid: [{ amount: 100.1 }, { amount: 200.2 }],
    });
    const result = await confirmOrderCollection(
      settleInput(orderId, { expectedBalance: 677.7, amount: 677.7 }),
    );
    expect(result).toMatchObject({ success: true, data: { kind: "settled" } });
  });

  test("un vendedor no cobra en efectivo y sin caja abierta no cobra", async () => {
    const orderId = await standard();
    asUser("seller", "SELLER");
    expect(
      await confirmOrderCollection(
        input(orderId, { cashShiftId: shifts.seller }),
      ),
    ).toMatchObject({ success: false, reason: "payment_invalid" });
    asUser("cashierNoShift", "CASHIER");
    expect(await confirmOrderCollection(input(orderId))).toMatchObject({
      success: false,
      reason: "no_cash_shift",
    });
    expect(await db().payment.count({ where: { orderId } })).toBe(0);
  });

  test("un usuario sin permiso de cobro no puede cobrar", async () => {
    const orderId = await standard();
    asUser("seller", "WAITER");
    expect(await confirmOrderCollection(input(orderId))).toMatchObject({
      success: false,
    });
    expect(await db().payment.count({ where: { orderId } })).toBe(0);
  });
});

describe("pedidos por cobrar: lectura", () => {
  test("la lista paginada de pedidos por cobrar y su resumen coinciden con summarizeCollectibleOrders", async () => {
    const lonely = randomUUID();
    await db().company.create({ data: { id: lonely, address: "QA" } });
    // Empresa aislada con sus propios pedidos.
    const lonelyShift = randomUUID();
    const lonelyUser = randomUUID();
    await db().user.create({
      data: {
        id: lonelyUser,
        companyId: lonely,
        email: `${lonelyUser}@example.test`,
        password: "x",
        name: "Aislada",
        role: "CASHIER",
      },
    });
    await db().cashShift.create({
      data: {
        id: lonelyShift,
        userId: lonelyUser,
        companyId: lonely,
        status: "OPEN",
        initialAmount: 0,
        openedAt: new Date(),
      },
    });
    const make = async (total: number, paid: number, minutes: number) => {
      const id = await createOrder({
        companyId: lonely,
        total,
        customerId: null,
        sellerId: null,
        createdAt: new Date(Date.UTC(2026, 0, 1, 12, minutes)),
      });
      if (paid)
        await db().payment.create({
          data: {
            orderId: id,
            cashShiftId: lonelyShift,
            amount: paid,
            method: "CASH",
          },
        });
      return id;
    };
    try {
      expect(await hasCollectibleOrders(lonely)).toBe(false);
      const pending = await make(100, 0, 1);
      const parcial = await make(978, 400, 2);
      const toEmit = await make(400, 400, 3);
      const over = await make(350, 400, 4);
      // Con un abono anulado el saldo no cambia.
      await db().payment.create({
        data: {
          orderId: parcial,
          cashShiftId: lonelyShift,
          amount: 99,
          method: "CASH",
          voidedAt: new Date(),
        },
      });
      expect(await hasCollectibleOrders(lonely)).toBe(true);

      const list = await listCollectibleOrders(lonely);
      expect(list.rows.map((r) => r.id)).toEqual([
        pending,
        parcial,
        toEmit,
        over,
      ]);
      expect(list.rows.map((r) => r.state)).toEqual([
        "pending",
        "partial",
        "zero_balance",
        "overpaid",
      ]);
      expect(list.summary).toEqual({
        balanceDue: 678,
        balanceDueCount: 2,
        unsettledAbonos: 800,
        overpaid: 50,
        overpaidCount: 1,
      });
      // Parcial (578.00 · 1) como en el criterio, sin el pendiente.
      expect(
        summarizeCollectibleOrders([
          { total: 978, paid: 400 },
          { total: 400, paid: 400 },
          { total: 350, paid: 400 },
        ]),
      ).toMatchObject({
        balanceDue: 578,
        balanceDueCount: 1,
        unsettledAbonos: 800,
        overpaid: 50,
      });
      expect(list.summary).toEqual(
        summarizeCollectibleOrders(
          list.rows.map((r) => ({ total: r.total, paid: r.paid })),
        ),
      );

      // Filtros, búsqueda y paginación.
      expect(
        (await listCollectibleOrders(lonely, { state: "overpaid" })).rows,
      ).toHaveLength(1);
      expect(
        (await listCollectibleOrders(lonely, { search: "no-existe" })).rows,
      ).toHaveLength(0);
      for (let i = 0; i < COLLECTIBLE_PAGE_SIZE; i += 1)
        await make(10, 0, 10 + i);
      const first = await listCollectibleOrders(lonely, { page: 1 });
      const second = await listCollectibleOrders(lonely, { page: 2 });
      expect(first.rows).toHaveLength(COLLECTIBLE_PAGE_SIZE);
      expect(second.rows).toHaveLength(4);
      expect(first.totalRows).toBe(24);
      expect(second.summary.balanceDueCount).toBe(
        list.summary.balanceDueCount + COLLECTIBLE_PAGE_SIZE,
      );
    } finally {
      await db().payment.deleteMany({
        where: { order: { companyId: lonely } },
      });
      await db().order.deleteMany({ where: { companyId: lonely } });
      await db().cashShift.deleteMany({ where: { companyId: lonely } });
      await db().user.deleteMany({ where: { companyId: lonely } });
      await db().company.delete({ where: { id: lonely } });
    }
  });

  test("un pedido con abonos de cajas cerradas lo marca hasClosedShiftAbonos y deja cobrar", async () => {
    const closed = randomUUID();
    await db().cashShift.create({
      data: {
        id: closed,
        userId: users.cashierB,
        companyId: company,
        status: "CLOSED",
        initialAmount: 0,
        openedAt: new Date(),
        closedAt: new Date(),
      },
    });
    const orderId = await createOrder({
      total: 978,
      items: [{ quantity: 2, price: 489 }],
      paid: [{ amount: 400, shift: closed }],
    });
    const view = await findCollectibleOrder(company, orderId);
    expect(view).toMatchObject({
      hasClosedShiftAbonos: true,
      paid: 400,
      balance: 578,
      state: "partial",
    });
    expect(view?.payments[0]).toMatchObject({ shiftClosed: true, amount: 400 });
    expect(await confirmOrderCollection(settleInput(orderId))).toMatchObject({
      success: true,
      data: { kind: "settled" },
    });
  });
});

describe("cuenta de la mesa", { timeout: 30000 }, () => {
  test("la cuenta de la mesa muestra en una línea la misma línea enviada en dos rondas al mismo precio", async () => {
    const orderId = await restaurant.createOrder({
      items: [{ productId: restaurant.ids.productA, quantity: 1 }],
    });
    const second = await restaurant.addRound(orderId, [
      { productId: restaurant.ids.productA, quantity: 2 },
    ]);
    expect(second.success).toBe(true);
    const data = await getTablePaymentData(restaurant.ids.company, {
      sessionId: restaurant.sessionOf(orderId),
    });
    expect(data).toMatchObject({ success: true });
    if (!data.success) return;
    const rows = data.data.items.filter((i) => i.name === "Producto A");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ quantity: 3, total: 90, modifiers: [] });
  });

  test("el cobro de una mesa sin stock conserva su mensaje actual", async () => {
    const orderId = await restaurant.createOrder({
      items: [{ productId: restaurant.ids.productA, quantity: 2 }],
    });
    await restaurant.setStockA(1);
    const result = await restaurant.pay(orderId);
    expect(result).toMatchObject({
      success: false,
      message: "Stock insuficiente: Producto A. Solicita una revisión en caja.",
    });
    expect(await db().payment.count({ where: { orderId } })).toBe(0);
    expect(await restaurant.stockA()).toBe(1);
  });

  test("el cobro de una mesa sigue descontando stock y emitiendo el comprobante", async () => {
    await restaurant.setStockA(10);
    const orderId = await restaurant.createOrder({
      items: [{ productId: restaurant.ids.productA, quantity: 2 }],
    });
    const result = await restaurant.pay(orderId);
    expect(result).toMatchObject({
      success: true,
      data: { state: "paid", total: 65 },
    });
    expect(await restaurant.stockA()).toBe(8);
    expect(await db().document.count({ where: { orderId } })).toBe(1);
    expect(await orderOf(orderId)).toMatchObject({ paymentStatus: "PAID" });
    expect((await orderOf(orderId)).paidAt).toBeInstanceOf(Date);
  });
});
