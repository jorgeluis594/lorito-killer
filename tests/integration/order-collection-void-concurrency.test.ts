import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/document/tax-dispatch-outbox", () => ({
  enqueueDocumentTaxDispatch: vi.fn(),
}));
vi.mock("@/lib/realtime/config", () => ({
  getRealtimeProvider: async () => ({ broadcast: vi.fn() }),
}));

import { Prisma } from "@prisma/client";
import prisma, { basePrisma } from "@/lib/prisma";
import {
  collectOrderPayment,
  type CollectionDeps,
} from "@/order/collection-repository";
import {
  voidOrderPayment,
  type PaymentVoidDeps,
} from "@/order/payment-void-repository";

// Datos ficticios: producto y personas genéricos.
const db = () => prisma();
const suffix = randomUUID().slice(0, 8);
const company = randomUUID();
const users = { cashierA: randomUUID(), cashierB: randomUUID() };
const shifts = { a: randomUUID(), b: randomUUID() };
const productId = randomUUID();
const billing = {
  billingToken: "test-token",
  customerSearchToken: "test",
  ticketSerialNumber: "NV01",
  receiptSerialNumber: "B001",
  invoiceSerialNumber: "F001",
  establishmentCode: "0000",
};

const userOf = (key: keyof typeof users) => ({
  id: users[key],
  name: key,
  email: `${key}-${suffix}@example.test`,
  companyId: company,
  role: "CASHIER" as const,
  active: true,
});

/** Pedido de S/ 978.00 con abonos de 250.00 y 150.00 (saldo 578.00). */
async function createOrder() {
  const orderId = randomUUID();
  await db().order.create({
    data: {
      id: orderId,
      companyId: company,
      status: "PENDING",
      paymentStatus: "PARTIAL",
      discountAmount: 0,
      netTotal: 978,
      total: 978,
      orderType: "DELIVERY",
      externalRef: `ext-${randomUUID().slice(0, 8)}`,
      orderItems: {
        create: [
          {
            productId,
            quantity: 2,
            productPrice: 489,
            discountAmount: 0,
            netTotal: 978,
            total: 978,
          },
        ],
      },
    },
  });
  const [kept, voidable] = [randomUUID(), randomUUID()];
  for (const [id, amount, balanceAfter] of [
    [kept, 250, 728],
    [voidable, 150, 578],
  ] as const) {
    await db().payment.create({
      data: {
        id,
        orderId,
        cashShiftId: shifts.a,
        amount,
        method: "CASH",
        balanceAfter,
      },
    });
  }
  return { orderId, voidablePaymentId: voidable };
}

const settleInput = (orderId: string) => ({
  collectionId: randomUUID(),
  orderId,
  expectedTotal: 978,
  expectedBalance: 578,
  cashShiftId: shifts.b,
  amount: 578,
  method: "wallet" as const,
  wallet: { name: "Billetera de prueba", operationCode: "OP-1" },
  receipt: { documentType: "receipt" as const },
});

/** Una transacción que, tras su trabajo, espera a `gate` antes de confirmar. */
function gated<T extends "Serializable" | "ReadCommitted">(isolation: T) {
  let reached!: () => void;
  let release!: () => void;
  const atBarrier = new Promise<void>((resolve) => (reached = resolve));
  const gate = new Promise<void>((resolve) => (release = resolve));
  const runInTransaction = <R>(callback: (tx: Prisma.TransactionClient) => Promise<R>) =>
    basePrisma().$transaction(
      async (tx) => {
        const result = await callback(tx);
        reached();
        await gate;
        return result;
      },
      { isolationLevel: isolation, timeout: 30000, maxWait: 10000 },
    );
  return { runInTransaction, atBarrier, release };
}

const realCollectionDeps: CollectionDeps = {
  runInTransaction: (callback) =>
    basePrisma().$transaction(callback, {
      isolationLevel: "Serializable",
      timeout: 15000,
    }),
  isRestaurant: async () => false,
  sleep: async () => undefined,
};

/** Espera, sin dormir a ciegas, a que otra sesión quede bloqueada pidiendo `FOR UPDATE`. */
async function waitUntilSomeoneWaitsForTheOrderLock(orderId: string) {
  for (let i = 0; i < 200; i += 1) {
    const rows = await basePrisma().$queryRaw<{ n: bigint }[]>`
      SELECT count(*) AS n FROM pg_stat_activity
      WHERE datname = current_database()
        AND wait_event_type = 'Lock'
        AND query ILIKE '%FOR UPDATE%'
        AND query LIKE ${`%${orderId}%`}`;
    // Los parámetros no viajan en `query`; basta una sesión esperando un candado.
    if (Number(rows[0]?.n ?? 0) > 0) return;
    const any = await basePrisma().$queryRaw<{ n: bigint }[]>`
      SELECT count(*) AS n FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock'
        AND query ILIKE '%FOR UPDATE%'`;
    if (Number(any[0]?.n ?? 0) > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("nadie quedó esperando el bloqueo del pedido");
}

beforeAll(async () => {
  await db().company.create({
    data: { id: company, address: "QA", active: true, billingCredentials: billing },
  });
  await db().user.createMany({
    data: [
      { id: users.cashierA, role: "CASHIER" as const },
      { id: users.cashierB, role: "CASHIER" as const },
    ].map((u) => ({
      ...u,
      companyId: company,
      email: `${u.id}-${suffix}@example.test`,
      password: "test",
      name: "Persona de prueba",
    })),
  });
  await db().cashShift.createMany({
    data: [
      { id: shifts.a, userId: users.cashierA },
      { id: shifts.b, userId: users.cashierB },
    ].map((s) => ({
      ...s,
      companyId: company,
      status: "OPEN" as const,
      initialAmount: 0,
      openedAt: new Date(),
    })),
  });
  await db().product.create({
    data: {
      id: productId,
      companyId: company,
      name: "Producto de prueba",
      description: "",
      price: 489,
      productType: "SINGLE_PRODUCT",
      unitType: "UNIT",
      stock: 10,
    },
  });
});

afterAll(async () => {
  const orders = { order: { companyId: company } };
  await db().documentTaxDispatch.deleteMany({ where: { document: orders } });
  await db().document.deleteMany({ where: orders });
  await db().payment.deleteMany({ where: orders });
  await db().stockTransfer.deleteMany({ where: { companyId: company } });
  await db().orderItem.deleteMany({ where: orders });
  await db().order.deleteMany({ where: { companyId: company } });
  await db().product.deleteMany({ where: { companyId: company } });
  await db().cashShift.deleteMany({ where: { companyId: company } });
  await db().user.deleteMany({ where: { companyId: company } });
  await db().company.deleteMany({ where: { id: company } });
});

describe("cobro y anulación de un abono sobre el mismo pedido", () => {
  test("una anulación que confirma mientras un cobro espera el bloqueo del pedido hace que el cobro responda saldo cambiado y no registre nada", async () => {
    const { orderId, voidablePaymentId } = await createOrder();
    const voidTx = gated("ReadCommitted");

    const voiding = voidOrderPayment(
      {
        companyId: company,
        userId: users.cashierA,
        paymentId: voidablePaymentId,
        reason: "monto mal digitado",
      },
      { runInTransaction: voidTx.runInTransaction } satisfies PaymentVoidDeps,
    );
    await voidTx.atBarrier; // la anulación escribió y sigue reteniendo el bloqueo

    const collecting = collectOrderPayment(
      userOf("cashierB"),
      settleInput(orderId) as never,
      realCollectionDeps,
    );
    await waitUntilSomeoneWaitsForTheOrderLock(orderId);
    voidTx.release();

    const [voided, collected] = await Promise.all([voiding, collecting]);

    expect(voided.response).toMatchObject({
      success: true,
      data: { balance: 728 },
    });
    expect(collected.response).toMatchObject({
      success: false,
      reason: "balance_changed",
      balance: 728,
    });
    expect(
      await db().payment.count({ where: { orderId, voidedAt: null } }),
    ).toBe(1);
    expect(await db().payment.count({ where: { orderId } })).toBe(2);
    expect(await db().document.count({ where: { orderId } })).toBe(0);
    expect(
      await db().order.findUniqueOrThrow({ where: { id: orderId } }),
    ).toMatchObject({ status: "PENDING", paymentStatus: "PARTIAL" });
  });

  test("un cobro que confirma antes hace que la anulación responda pedido pagado", async () => {
    const { orderId, voidablePaymentId } = await createOrder();
    const collectTx = gated("Serializable");

    const collecting = collectOrderPayment(
      userOf("cashierB"),
      settleInput(orderId) as never,
      { ...realCollectionDeps, runInTransaction: collectTx.runInTransaction },
    );
    await collectTx.atBarrier; // el cobro saldó el pedido y sigue reteniendo el bloqueo

    const voiding = voidOrderPayment({
      companyId: company,
      userId: users.cashierA,
      paymentId: voidablePaymentId,
      reason: "monto mal digitado",
    });
    await waitUntilSomeoneWaitsForTheOrderLock(orderId);
    collectTx.release();

    const [collected, voided] = await Promise.all([collecting, voiding]);

    expect(collected.response).toMatchObject({ success: true });
    expect(voided.response).toMatchObject({
      success: false,
      reason: "order_paid",
    });
    expect(
      (await db().payment.findUniqueOrThrow({ where: { id: voidablePaymentId } }))
        .voidedAt,
    ).toBeNull();
    expect(
      await db().order.findUniqueOrThrow({ where: { id: orderId } }),
    ).toMatchObject({ status: "COMPLETED", paymentStatus: "PAID" });
  });
});
