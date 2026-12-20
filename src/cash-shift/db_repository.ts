import prisma from "@/lib/prisma";
import {
  $Enums,
  CashShift as PrismaCashSift,
  Order,
  Payment,
  Expense as PrismaExpense,
  Prisma,
  ShiftStatus,
} from "@prisma/client";
import {
  OpenCashShift,
  CashShiftWithOutOrders,
  CashShift,
  CashShiftBase,
  Expense,
  CashShiftResponse,
  OrderItemType,
} from "./types";
import { response } from "@/lib/types";
import {
  mapPrismaPaymentToPayment,
  transformOrdersData,
} from "@/order/db_repository";
import { User } from "@/user/types";
import { plus } from "@/lib/utils";
import { log } from "@/lib/log";
import {
  currentPaymentWhere,
  isCurrentPayment,
} from "@/order/current-payments";
import {
  calculateShiftTotals,
  type PriorPayment,
  type ShiftOrder,
  type ShiftPayment,
} from "@/cash-shift/use-cases/build-shift-report";

// improve this
export const userExists = async (userId: string) => {
  return !!(await prisma().user.findUnique({ where: { id: userId } }));
};

export const userByEmail = async (email: string): Promise<response<User>> => {
  try {
    const persistedUser = await prisma().user.findUnique({
      where: { email },
    });

    if (!persistedUser) return { success: false, message: "User not found" };

    const { password, ...user } = persistedUser;

    return {
      success: true,
      data: { ...user, companyId: user.companyId || "some_company_id" },
    };
  } catch (error: any) {
    return { success: false, message: error.message };
  }
};

export const createCashShift = async <T extends CashShift>(
  cashShift: T,
): Promise<response<T>> => {
  try {
    const persistedCashShift = await prisma().cashShift.create({
      data: cashShiftToPrisma(cashShift),
      include: { orders: true, payments: true, expenses: true },
    });

    return {
      success: true,
      data: await prismaCashShiftToCashShift<T>(persistedCashShift),
    };
  } catch (error: any) {
    return { success: false, message: error.message };
  }
};

export const saveCashShift = async <T extends CashShift>(
  cashShift: T,
): Promise<response<T>> => {
  try {
    const persistedCashShift = await prisma().cashShift.update({
      where: { id: cashShift.id },
      data: cashShiftToPrisma(cashShift),
      include: { orders: true, payments: true, expenses: true },
    });

    return {
      success: true,
      data: await prismaCashShiftToCashShift<T>(persistedCashShift),
    };
  } catch (error: any) {
    return { success: false, message: error.message };
  }
};

export const getManyCashShifts = async (
  companyId: string,
  pagination?: { page: number; pageSize: number },
): Promise<response<CashShiftWithOutOrders[]>> => {
  const cashShifts = await prisma().cashShift.findMany({
    where: { companyId },
    include: { orders: true, expenses: true },
    orderBy: { openedAt: "desc" },
    skip: pagination ? (pagination.page - 1) * pagination.pageSize : undefined,
    take: pagination?.pageSize,
  });

  const users = await prisma().user.findMany({ where: { companyId } });
  const mappedUsers = users.reduce((acc: Record<string, typeof user>, user) => {
    acc[user.id] = user;
    return acc;
  }, {});

  return {
    success: true,
    data: cashShifts.map((prismaCashShift) => ({
      ...prismaCashShift,
      userName: mappedUsers[prismaCashShift.userId].name || "sin nombre",
      companyId: prismaCashShift.companyId || "some_company_id",
      status: prismaCashShift.status == "OPEN" ? "open" : "closed",
      expenses: prismaCashShift.expenses.map(
        (expense): Expense => ({
          id: expense.id,
          cashShiftId: expense.cashShiftId,
          amount: Number(expense.amount),
          description: expense.description || undefined,
          createdAt: expense.createdAt,
        }),
      ),
      initialAmount: Number(prismaCashShift.initialAmount),
      amountInCashRegister: plus(prismaCashShift.initialAmount.toNumber())(
        prismaCashShift.orders.reduce(
          (total, order) => plus(total)(order.total.toNumber()),
          0,
        ),
      ),
      finalAmount: prismaCashShift.finalAmount
        ? Number(prismaCashShift.finalAmount)
        : undefined,
    })),
  };
};

export const countCashShifts = (companyId: string) =>
  prisma().cashShift.count({ where: { companyId } });

export const getLastOpenCashShift = (
  userId: string,
): Promise<response<OpenCashShift>> => findLastOpenCashShift({ userId });

// Un restaurante trabaja con una sola caja: la abierta de la empresa.
export const getOpenCompanyCashShift = (
  companyId: string,
): Promise<response<OpenCashShift>> => findLastOpenCashShift({ companyId });

const findLastOpenCashShift = async (
  where: { userId: string } | { companyId: string },
): Promise<response<OpenCashShift>> => {
  const cashShift = await prisma().cashShift.findFirst({
    where: { ...where, status: "OPEN" },
    // Mismo orden que el cobro de mesas, para elegir siempre la misma caja.
    orderBy: [{ openedAt: "desc" }, { id: "asc" }],
    include: { orders: true, payments: true, expenses: true },
  });

  if (!cashShift) {
    return { success: false, message: "No se encontró ninguna caja abierta" };
  }

  return {
    success: true,
    data: await prismaCashShiftToCashShift<OpenCashShift>(cashShift),
  };
};

export const findCashShift = async <T extends CashShift>(
  id: string,
): Promise<response<T>> => {
  const cashShift = await prisma().cashShift.findUnique({
    where: { id },
    include: { orders: true, payments: true, expenses: true },
  });

  if (!cashShift) {
    return { success: false, message: "No se encontró la caja" };
  }

  return {
    success: true,
    data: await prismaCashShiftToCashShift<T>(cashShift),
  };
};

// todo: refactor this, the logic to calculate totals should be manage in its own use case
export const prismaCashShiftToCashShift = async <T extends CashShift>(
  prismaCashShift: PrismaCashSift & {
    orders: Order[];
    payments: Payment[];
    expenses: PrismaExpense[];
  },
): Promise<T> => {
  const user = await prisma().user.findUnique({
    where: { id: prismaCashShift.userId },
  });

  if (!user) {
    throw new Error("User not found");
  }

  // Pagos de esta caja cuyo pedido es de otra caja (abonos y saldos de pedidos
  // por cobrar): una sola lectura por id y solo si los hay.
  const shiftOrderIds = new Set(prismaCashShift.orders.map((o) => o.id));
  const foreignIds = [
    ...new Set(
      prismaCashShift.payments
        .map((payment) => payment.orderId)
        .filter((orderId) => !shiftOrderIds.has(orderId)),
    ),
  ];
  const foreignOrders =
    foreignIds.length === 0
      ? []
      : await prisma().order.findMany({
          where: {
            id: { in: foreignIds },
            // Nunca entre empresas: sin empresa (turnos antiguos) el alcance
            // son los pedidos con pagos en esta misma caja.
            payments: { some: { cashShiftId: prismaCashShift.id } },
            ...(prismaCashShift.companyId
              ? { companyId: prismaCashShift.companyId }
              : {}),
          },
          select: { id: true, externalRef: true, status: true },
        });

  const totals = calculateShiftTotals({
    initialAmount: prismaCashShift.initialAmount,
    orders: prismaCashShift.orders.map(prismaOrderToShiftOrder),
    otherOrders: foreignOrders.map((order) => ({
      id: order.id,
      externalRef: order.externalRef,
      cancelled: order.status === "CANCELLED",
      paid: false,
      total: 0,
    })),
    payments: prismaCashShift.payments.map(prismaPaymentToShiftPayment),
  });

  const expenses = prismaCashShift.expenses.map(
    (expense): Expense => ({
      id: expense.id,
      cashShiftId: expense.cashShiftId,
      amount: Number(expense.amount),
      description: expense.description || undefined,
      createdAt: expense.createdAt,
    }),
  );

  const baseCashShift: CashShiftBase = {
    id: prismaCashShift.id,
    userId: prismaCashShift.userId,
    companyId: prismaCashShift.companyId || "some_company_id",
    userName: user.name || "sin nombre",
    initialAmount: Number(prismaCashShift.initialAmount),
    ...totals,
    expenses,
    orders: (await transformOrdersData(prismaCashShift.orders || [])).sort(
      (a, b) => b.createdAt!.getTime() - a.createdAt!.getTime(),
    ),
    payments: (prismaCashShift.payments || [])
      .filter(isCurrentPayment)
      .map(mapPrismaPaymentToPayment),
  };

  log.info("cashshift_base_created", { baseCashShift });

  if (prismaCashShift.status === "OPEN") {
    return {
      ...baseCashShift,
      openedAt: prismaCashShift.openedAt,
      status: "open",
    } as T;
  } else {
    return {
      ...baseCashShift,
      status: "closed",
      openedAt: prismaCashShift.openedAt,
      finalAmount: Number(prismaCashShift.finalAmount),
      closedAt: prismaCashShift.closedAt!,
    } as T;
  }
};

const cashShiftStatusToPrisma = (status: CashShift["status"]): ShiftStatus =>
  cashShiftMapper[status];

const cashShiftToPrisma = (
  cashShift: CashShift,
): Omit<PrismaCashSift, "createdAt" | "updatedAt"> => ({
  id: cashShift.id,
  userId: cashShift.userId,
  companyId: cashShift.companyId,
  openedAt: cashShift.openedAt,
  initialAmount: new Prisma.Decimal(cashShift.initialAmount),
  finalAmount:
    cashShift.status == "open"
      ? null
      : new Prisma.Decimal(cashShift.finalAmount),
  status: cashShiftStatusToPrisma(cashShift.status),
  closedAt: cashShift.status == "open" ? null : cashShift.closedAt,
});

const cashShiftMapper: { open: "OPEN"; closed: "CLOSED" } = {
  open: "OPEN",
  closed: "CLOSED",
};

export const addExpense = async (
  expense: Expense,
): Promise<response<Expense>> => {
  try {
    const persistedExpense = await prisma().expense.create({
      data: {
        cashShiftId: expense.cashShiftId,
        amount: expense.amount,
        description: expense.description,
        createdAt: expense.createdAt,
      },
    });

    return {
      success: true,
      data: {
        id: persistedExpense.id,
        cashShiftId: persistedExpense.cashShiftId,
        amount: persistedExpense.amount.toNumber(),
        description: persistedExpense.description || undefined,
        createdAt: persistedExpense.createdAt,
      },
    };
  } catch (error: any) {
    return { success: false, message: error.message };
  }
};

export const findOrderItems = async (
  id: string,
): Promise<response<OrderItemType[]>> => {
  const orderItems = await prisma().cashShift.findUnique({
    where: {
      id: id,
    },
    include: {
      orders: {
        include: {
          orderItems: {
            where: { quantity: { gt: 0 } },
            include: {
              product: true,
            },
          },
        },
      },
    },
  });

  const itemsArray = orderItems!.orders.flatMap((order) => order.orderItems);

  const OrderItemsMapped = itemsArray.map((o) => {
    const purchaseTotal = +o.product.purchasePrice! * +o.quantity || 0;
    const totalDifference = +o.total - purchaseTotal || 0;

    return {
      id: o.id,
      name: o.product.name || "",
      purchasePrice: +o.product.purchasePrice! || 0,
      price: +o.productPrice || 0,
      quantity: +o.quantity || 0,
      total: +o.total || 0,
      totalDifference: totalDifference,
      createdAt: o.createdAt,
    };
  });

  return {
    success: true,
    data: OrderItemsMapped,
  };
};

const prismaOrderToShiftOrder = (
  order: Pick<Order, "id" | "externalRef" | "status" | "paymentStatus" | "total">,
): ShiftOrder => ({
  id: order.id,
  externalRef: order.externalRef,
  cancelled: order.status === "CANCELLED",
  paid: order.paymentStatus === "PAID",
  total: order.total,
});

const prismaPaymentToShiftPayment = (payment: Payment): ShiftPayment => ({
  id: payment.id,
  orderId: payment.orderId,
  method: payment.method,
  amount: payment.amount,
  balanceAfter: payment.balanceAfter,
  createdAt: payment.createdAt,
  voidedAt: payment.voidedAt,
  voidReason: payment.voidReason,
});

/**
 * Pagos que cuentan en una caja (§5.11): vigentes, de un pedido no cancelado
 * que es de la caja y está pagado, o que tiene `externalRef` (abonos y pagos
 * que saldan pedidos por cobrar, de la caja que sea). Un pago que cumple las
 * dos condiciones cuenta una vez.
 */
export const countedShiftPaymentWhere = (
  shiftId: string,
): Prisma.PaymentWhereInput => ({
  cashShiftId: shiftId,
  ...currentPaymentWhere,
  order: {
    status: { not: "CANCELLED" },
    OR: [
      { cashShiftId: shiftId, paymentStatus: "PAID" },
      { externalRef: { not: null } },
    ],
  },
});

export type ShiftReportData = {
  /** Pagos de la caja, vigentes y anulados, con el nombre de quien anuló. */
  payments: ShiftPayment[];
  /** Pedidos de otras cajas a los que pertenecen esos pagos. */
  otherOrders: ShiftOrder[];
  /** Pagos vigentes de las ventas de la caja con `externalRef`, de todas las cajas. */
  priorPayments: PriorPayment[];
  /** Cliente de cada pedido con pagos en la caja, también los de la propia caja. */
  customerNames: Record<string, string>;
};

/** Lecturas que solo necesita la página del reporte de la caja (no cada render). */
export const listShiftReportData = async (
  shiftId: string,
): Promise<ShiftReportData> => {
  const [rows, priorRows] = await Promise.all([
    prisma().payment.findMany({
      where: { cashShiftId: shiftId },
      select: {
        id: true,
        orderId: true,
        method: true,
        amount: true,
        balanceAfter: true,
        createdAt: true,
        voidedAt: true,
        voidReason: true,
        voidedBy: { select: { name: true } },
        order: {
          select: {
            id: true,
            externalRef: true,
            status: true,
            paymentStatus: true,
            total: true,
            cashShiftId: true,
            customer: { select: { legalName: true } },
          },
        },
      },
      orderBy: { createdAt: "asc" },
    }),
    prisma().payment.findMany({
      where: {
        ...currentPaymentWhere,
        order: { cashShiftId: shiftId, externalRef: { not: null } },
      },
      select: { orderId: true, cashShiftId: true, amount: true },
    }),
  ]);

  const customerNames: Record<string, string> = {};
  const otherOrders = new Map<string, ShiftOrder>();
  for (const row of rows) {
    if (row.order.customer?.legalName)
      customerNames[row.order.id] = row.order.customer.legalName;
    if (row.order.cashShiftId === shiftId) continue;
    otherOrders.set(row.order.id, {
      ...prismaOrderToShiftOrder(row.order),
      customerName: row.order.customer?.legalName ?? null,
    });
  }

  return {
    payments: rows.map((row) => ({
      id: row.id,
      orderId: row.orderId,
      method: row.method,
      amount: row.amount,
      balanceAfter: row.balanceAfter,
      createdAt: row.createdAt,
      voidedAt: row.voidedAt,
      voidReason: row.voidReason,
      voidedByName: row.voidedBy?.name ?? null,
    })),
    otherOrders: [...otherOrders.values()],
    priorPayments: priorRows,
    customerNames,
  };
};
