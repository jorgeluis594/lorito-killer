import { beforeEach, describe, expect, test, vi } from "vitest";
import type { OpenCashShift } from "@/cash-shift/types";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  cashShiftCreator: vi.fn(),
  findWorkingCashShift: vi.fn(),
  saveCashShift: vi.fn(),
  addExpense: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ getSession: mocks.getSession }));
vi.mock("@/cash-shift/use-cases/cash-shift-creator", () => ({
  default: mocks.cashShiftCreator,
}));
vi.mock("@/cash-shift/db_repository", () => ({
  saveCashShift: mocks.saveCashShift,
  addExpense: mocks.addExpense,
  findOrderItems: vi.fn(),
}));
vi.mock("@/cash-shift/use-cases/find-working-cash-shift", () => ({
  findWorkingCashShift: mocks.findWorkingCashShift,
}));
vi.mock("@/delivery/db_repository", () => ({
  listUnpaidFulfillmentOrders: vi.fn(),
}));
vi.mock("@/feature-flags/server", () => ({ requireFeature: vi.fn() }));

import {
  addExpense,
  closeCashShift,
  createCashShift,
} from "@/cash-shift/components/actions";

const sessionAs = (role: string) =>
  mocks.getSession.mockResolvedValue({
    user: {
      id: `${role.toLowerCase()}-1`,
      name: "Rosmery",
      email: "caja@example.com",
      companyId: "company-1",
      role,
      active: true,
    },
  });

const openShift = (id = "shift-1", companyId = "company-1") =>
  ({
    id,
    userId: "cashier-1",
    companyId,
    userName: "Rosmery",
    initialAmount: 0,
    amountInCashRegister: 0,
    totalSales: 0,
    totalCashSales: 0,
    totalDebitCardSales: 0,
    totalCreditCardSales: 0,
    totalWalletSales: 0,
    orders: [],
    payments: [],
    expenses: [],
    status: "open",
    openedAt: new Date(),
  }) satisfies OpenCashShift;

const expense = {
  id: "expense-1",
  cashShiftId: "shift-1",
  amount: 5,
  description: "Hielo",
  createdAt: new Date(),
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.cashShiftCreator.mockImplementation(async (shift) => ({
    success: true,
    data: shift,
  }));
  mocks.saveCashShift.mockImplementation(async (shift) => ({
    success: true,
    data: shift,
  }));
  mocks.addExpense.mockImplementation(async (e) => ({ success: true, data: e }));
});

describe("createCashShift", () => {
  test("rechaza abrir caja a un usuario sin permiso cash_shifts:create", async () => {
    sessionAs("WAITER");

    const result = await createCashShift(0);

    expect(result).toMatchObject({
      success: false,
      type: "AuthorizationError",
    });
    expect(mocks.cashShiftCreator).not.toHaveBeenCalled();
  });

  test("abre la caja a nombre del usuario de la sesión", async () => {
    sessionAs("CASHIER");

    const result = await createCashShift(50);

    expect(result.success).toBe(true);
    expect(mocks.cashShiftCreator).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: "cashier-1",
        companyId: "company-1",
        initialAmount: 50,
        status: "open",
      }),
    );
  });
});

describe("closeCashShift", () => {
  test("rechaza cerrar caja a un usuario sin permiso cash_shifts:update", async () => {
    sessionAs("WAITER");

    const result = await closeCashShift("shift-1", 0);

    expect(result).toMatchObject({
      success: false,
      type: "AuthorizationError",
    });
    expect(mocks.saveCashShift).not.toHaveBeenCalled();
  });

  test("rechaza cerrar otra caja de su empresa que no es su caja de trabajo", async () => {
    sessionAs("CASHIER");
    mocks.findWorkingCashShift.mockResolvedValue({
      success: true,
      data: openShift("shift-1"),
    });

    const result = await closeCashShift("shift-2", 0);

    expect(result.success).toBe(false);
    expect(mocks.saveCashShift).not.toHaveBeenCalled();
  });

  test("rechaza cerrar si el usuario no tiene caja de trabajo abierta", async () => {
    sessionAs("CASHIER");
    mocks.findWorkingCashShift.mockResolvedValue({
      success: false,
      message: "No se encontró ninguna caja abierta",
    });

    const result = await closeCashShift("shift-1", 0);

    expect(result.success).toBe(false);
    expect(mocks.saveCashShift).not.toHaveBeenCalled();
  });

  test("cierra su caja de trabajo con el monto final", async () => {
    sessionAs("ADMIN");
    mocks.findWorkingCashShift.mockResolvedValue({
      success: true,
      data: openShift(),
    });

    const result = await closeCashShift("shift-1", 120);

    expect(result.success).toBe(true);
    expect(mocks.findWorkingCashShift).toHaveBeenCalledWith(
      expect.objectContaining({ id: "admin-1", companyId: "company-1" }),
    );
    expect(mocks.saveCashShift).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "shift-1",
        status: "closed",
        finalAmount: 120,
      }),
    );
  });
});

describe("addExpense", () => {
  test("rechaza registrar gastos a un usuario sin permiso cash_shifts:update", async () => {
    sessionAs("WAITER");

    const result = await addExpense(expense);

    expect(result).toMatchObject({
      success: false,
      type: "AuthorizationError",
    });
    expect(mocks.addExpense).not.toHaveBeenCalled();
  });

  test("rechaza registrar un gasto en otra caja de su empresa que no es su caja de trabajo", async () => {
    sessionAs("CASHIER");
    mocks.findWorkingCashShift.mockResolvedValue({
      success: true,
      data: openShift("shift-2"),
    });

    const result = await addExpense(expense);

    expect(result.success).toBe(false);
    expect(mocks.addExpense).not.toHaveBeenCalled();
  });

  test("registra el gasto en su caja de trabajo", async () => {
    sessionAs("CASHIER");
    mocks.findWorkingCashShift.mockResolvedValue({
      success: true,
      data: openShift(),
    });

    const result = await addExpense(expense);

    expect(result.success).toBe(true);
    expect(mocks.addExpense).toHaveBeenCalledWith(expense);
  });
});
