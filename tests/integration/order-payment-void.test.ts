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

import prisma from "@/lib/prisma";
import {
  findPaymentVoidStatus,
  voidOrderPayment,
} from "@/order/payment-void-repository";
import {
  loadPaymentVoidStatus,
  voidOrderPaymentAction,
} from "@/order/payment-void-actions";

const db = () => prisma();
const suffix = randomUUID();
const company = randomUUID();
const otherCompany = randomUUID();
const users = {
  cashier: randomUUID(),
  seller: randomUUID(),
  other: randomUUID(),
};
const shifts = {
  open: randomUUID(),
  closed: randomUUID(),
  other: randomUUID(),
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

async function createOrder(options: {
  total: number;
  companyId?: string;
  paymentStatus?: "PENDING" | "PARTIAL" | "PAID";
  payments: {
    amount: number;
    shift?: string;
    voidedAt?: Date;
  }[];
}) {
  const orderId = randomUUID();
  const companyId = options.companyId ?? company;
  await db().order.create({
    data: {
      id: orderId,
      companyId,
      cashShiftId: shifts.open,
      status: "PENDING",
      paymentStatus: options.paymentStatus ?? "PARTIAL",
      discountAmount: 0,
      netTotal: options.total,
      total: options.total,
      documentType: "ticket",
      externalRef: `ext-${randomUUID()}`,
    },
  });
  const paymentIds: string[] = [];
  for (const p of options.payments) {
    const id = randomUUID();
    paymentIds.push(id);
    await db().payment.create({
      data: {
        id,
        orderId,
        cashShiftId:
          p.shift ?? (companyId === company ? shifts.open : shifts.other),
        amount: p.amount,
        method: "CASH",
        voidedAt: p.voidedAt,
      },
    });
  }
  return { orderId, paymentIds };
}

beforeAll(async () => {
  await db().company.createMany({
    data: [
      { id: company, address: "QA" },
      { id: otherCompany, address: "QA" },
    ],
  });
  await db().user.createMany({
    data: [
      { id: users.cashier, companyId: company, role: "CASHIER" as const },
      { id: users.seller, companyId: company, role: "SELLER" as const },
      { id: users.other, companyId: otherCompany, role: "CASHIER" as const },
    ].map((u) => ({
      ...u,
      email: `${u.id}-${suffix}@example.test`,
      password: "test",
      name: "Persona de prueba",
    })),
  });
  await db().cashShift.createMany({
    data: [
      {
        id: shifts.open,
        userId: users.cashier,
        companyId: company,
        status: "OPEN" as const,
      },
      {
        id: shifts.closed,
        userId: users.cashier,
        companyId: company,
        status: "CLOSED" as const,
        closedAt: new Date(),
      },
      {
        id: shifts.other,
        userId: users.other,
        companyId: otherCompany,
        status: "OPEN" as const,
      },
    ].map((s) => ({ ...s, initialAmount: 0, openedAt: new Date() })),
  });
});

beforeEach(() => asUser("cashier", "CASHIER"));

afterAll(async () => {
  await db().payment.deleteMany({
    where: { order: { companyId: { in: [company, otherCompany] } } },
  });
  await db().order.deleteMany({
    where: { companyId: { in: [company, otherCompany] } },
  });
  await db().cashShift.deleteMany({
    where: { companyId: { in: [company, otherCompany] } },
  });
  await db().user.deleteMany({
    where: { companyId: { in: [company, otherCompany] } },
  });
  await db().company.deleteMany({
    where: { id: { in: [company, otherCompany] } },
  });
});

describe("anular un abono", () => {
  test("anular un abono lo saca del saldo y del turno, conserva quién, cuándo y el motivo", async () => {
    const { orderId, paymentIds } = await createOrder({
      total: 878,
      payments: [{ amount: 150 }, { amount: 100 }],
    });

    const result = await voidOrderPaymentAction({
      paymentId: paymentIds[0],
      reason: "monto mal digitado",
    });

    expect(result).toEqual({
      success: true,
      data: {
        paymentId: paymentIds[0],
        orderId,
        balance: 778,
        state: "partial",
      },
    });
    const payment = await db().payment.findUniqueOrThrow({
      where: { id: paymentIds[0] },
    });
    expect(payment.voidedAt).toBeInstanceOf(Date);
    expect(payment.voidedById).toBe(users.cashier);
    expect(payment.voidReason).toBe("monto mal digitado");
    const shiftTotal = await db().payment.aggregate({
      where: { cashShiftId: shifts.open, orderId, voidedAt: null },
      _sum: { amount: true },
    });
    expect(shiftTotal._sum.amount?.toNumber()).toBe(100);
    expect(
      (await db().order.findUniqueOrThrow({ where: { id: orderId } }))
        .paymentStatus,
    ).toBe("PARTIAL");
  });

  test("anular el único abono deja el pedido pendiente con el saldo completo", async () => {
    const { orderId, paymentIds } = await createOrder({
      total: 878,
      payments: [{ amount: 150 }],
    });
    const result = await voidOrderPaymentAction({
      paymentId: paymentIds[0],
      reason: "monto mal digitado",
    });
    expect(result).toMatchObject({
      success: true,
      data: { balance: 878, state: "pending" },
    });
    expect(
      (await db().order.findUniqueOrThrow({ where: { id: orderId } }))
        .paymentStatus,
    ).toBe("PENDING");
  });

  test("anular el único abono de un pedido pagado de más lo deja en el estado que corresponde al total", async () => {
    const { paymentIds } = await createOrder({
      total: 100,
      payments: [{ amount: 130 }],
    });
    const result = await voidOrderPaymentAction({
      paymentId: paymentIds[0],
      reason: "se cobró de más por error",
    });
    expect(result).toMatchObject({
      success: true,
      data: { balance: 100, state: "pending" },
    });

    const second = await createOrder({
      total: 100,
      payments: [{ amount: 130 }, { amount: 20 }],
    });
    const partial = await voidOrderPaymentAction({
      paymentId: second.paymentIds[0],
      reason: "se cobró de más por error",
    });
    expect(partial).toMatchObject({
      success: true,
      data: { balance: 80, state: "partial" },
    });
  });

  test("un vendedor no puede anular un abono", async () => {
    const { paymentIds } = await createOrder({
      total: 100,
      payments: [{ amount: 50 }],
    });
    asUser("seller", "SELLER");
    const result = await voidOrderPaymentAction({
      paymentId: paymentIds[0],
      reason: "monto mal digitado",
    });
    expect(result).toMatchObject({ success: false, reason: "unauthorized" });
    expect(await loadPaymentVoidStatus(paymentIds[0])).toMatchObject({
      success: false,
      reason: "unauthorized",
    });
    const payment = await db().payment.findUniqueOrThrow({
      where: { id: paymentIds[0] },
    });
    expect(payment.voidedAt).toBeNull();
  });

  test("no se anula un abono cuya caja se cerró", async () => {
    const { paymentIds } = await createOrder({
      total: 150,
      payments: [{ amount: 115, shift: shifts.closed }],
    });
    const result = await voidOrderPaymentAction({
      paymentId: paymentIds[0],
      reason: "monto mal digitado",
    });
    expect(result).toMatchObject({
      success: false,
      reason: "shift_closed",
      message: expect.stringContaining("La caja de este abono ya se cerró"),
    });
    const payment = await db().payment.findUniqueOrThrow({
      where: { id: paymentIds[0] },
    });
    expect(payment.voidedAt).toBeNull();
  });

  test("un motivo de 5 caracteres responde motivo corto y el abono sigue vigente", async () => {
    const { paymentIds } = await createOrder({
      total: 100,
      payments: [{ amount: 50 }],
    });
    const result = await voidOrderPaymentAction({
      paymentId: paymentIds[0],
      reason: "corto",
    });
    expect(result).toMatchObject({
      success: false,
      reason: "reason_too_short",
    });
    expect(
      (await db().payment.findUniqueOrThrow({ where: { id: paymentIds[0] } }))
        .voidedAt,
    ).toBeNull();
  });

  test("repetir la anulación responde ya anulado, no toca otro abono y la consulta informa la anulación", async () => {
    const { paymentIds } = await createOrder({
      total: 300,
      payments: [{ amount: 100 }, { amount: 80 }],
    });
    const first = await voidOrderPaymentAction({
      paymentId: paymentIds[0],
      reason: "monto mal digitado",
    });
    expect(first.success).toBe(true);
    const again = await voidOrderPaymentAction({
      paymentId: paymentIds[0],
      reason: "monto mal digitado",
    });
    expect(again).toMatchObject({ success: false, reason: "already_voided" });

    const other = await db().payment.findUniqueOrThrow({
      where: { id: paymentIds[1] },
    });
    expect(other.voidedAt).toBeNull();

    const status = await loadPaymentVoidStatus(paymentIds[0]);
    expect(status).toMatchObject({
      success: true,
      data: {
        voided: true,
        voidedById: users.cashier,
        voidReason: "monto mal digitado",
      },
    });
    expect(await loadPaymentVoidStatus(paymentIds[1])).toMatchObject({
      success: true,
      data: { voided: false, voidedAt: null },
    });
  });

  test("no anula un abono de un pedido pagado", async () => {
    const { paymentIds } = await createOrder({
      total: 100,
      paymentStatus: "PAID",
      payments: [{ amount: 100 }],
    });
    const result = await voidOrderPaymentAction({
      paymentId: paymentIds[0],
      reason: "monto mal digitado",
    });
    expect(result).toMatchObject({ success: false, reason: "order_paid" });
  });

  test("una anulación que no cambia paymentStatus igual escribe la fila del pedido", async () => {
    const { orderId, paymentIds } = await createOrder({
      total: 300,
      paymentStatus: "PARTIAL",
      payments: [{ amount: 100 }, { amount: 80 }],
    });
    const before = await db().order.findUniqueOrThrow({
      where: { id: orderId },
    });
    await new Promise((resolve) => setTimeout(resolve, 20));

    const result = await voidOrderPaymentAction({
      paymentId: paymentIds[0],
      reason: "monto mal digitado",
    });
    expect(result.success).toBe(true);

    const after = await db().order.findUniqueOrThrow({
      where: { id: orderId },
    });
    expect(after.paymentStatus).toBe("PARTIAL");
    expect(after.updatedAt.getTime()).toBeGreaterThan(
      before.updatedAt.getTime(),
    );
  });

  test("la anulación recibe el runInTransaction inyectado y no escribe nada si la decisión falla", async () => {
    const { paymentIds } = await createOrder({
      total: 100,
      payments: [{ amount: 50, shift: shifts.closed }],
    });
    let opened = 0;
    const outcome = await voidOrderPayment(
      {
        companyId: company,
        userId: users.cashier,
        paymentId: paymentIds[0],
        reason: "monto mal digitado",
      },
      {
        runInTransaction: (callback) => {
          opened += 1;
          return db().$transaction(callback);
        },
      },
    );
    expect(opened).toBe(1);
    expect(outcome.response).toMatchObject({
      success: false,
      reason: "shift_closed",
    });
    expect(outcome.audit).toBeUndefined();
  });

  test("consultar el estado de la anulación de un pago de otra empresa responde no encontrado", async () => {
    const { paymentIds } = await createOrder({
      total: 100,
      companyId: otherCompany,
      payments: [{ amount: 50 }],
    });
    expect(await findPaymentVoidStatus(company, paymentIds[0])).toMatchObject({
      success: false,
      reason: "not_found",
    });
    expect(await loadPaymentVoidStatus(paymentIds[0])).toMatchObject({
      success: false,
      reason: "not_found",
    });
    // Anular un pago de otra empresa tampoco lo toca.
    const result = await voidOrderPaymentAction({
      paymentId: paymentIds[0],
      reason: "monto mal digitado",
    });
    expect(result).toMatchObject({ success: false, reason: "not_found" });
    expect(
      (await db().payment.findUniqueOrThrow({ where: { id: paymentIds[0] } }))
        .voidedAt,
    ).toBeNull();
  });
});
