"use server";

import {OpenCashShift, ClosedCashShift, Expense, GrossProfit} from "@/cash-shift/types";
import cashShiftCreator from "@/cash-shift/use-cases/cash-shift-creator";
import * as repository from "@/cash-shift/db_repository";
import { findWorkingCashShift } from "@/cash-shift/use-cases/find-working-cash-shift";
import { response } from "@/lib/types";
import { protectedAction } from "@/authorization/server";
import { requireFeature } from "@/feature-flags/server";
import { listUnpaidFulfillmentOrders } from "@/delivery/db_repository";

export const createCashShift = protectedAction(
  { resource: "cash_shifts", action: "create" },
  async (user, initialAmount: number): Promise<response<OpenCashShift>> => {
    const cashShift: OpenCashShift = {
      id: crypto.randomUUID(),
      userId: user.id,
      companyId: user.companyId,
      userName: user.name || "Usuario sin nombre",
      initialAmount: initialAmount,
      amountInCashRegister: initialAmount,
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
    };

    return await cashShiftCreator(cashShift);
  },
);

// Solo se opera sobre la caja de trabajo del usuario (en restaurantes, la de
// la empresa; en el resto, la suya); nunca se confía en la caja del cliente.
const findOwnWorkingCashShift = async (
  user: { id: string; companyId: string },
  cashShiftId: string,
): Promise<response<OpenCashShift>> => {
  const found = await findWorkingCashShift(user);
  if (!found.success || found.data.id !== cashShiftId) {
    return { success: false, message: "No se encontró la caja abierta" };
  }
  return found;
};

export const closeCashShift = protectedAction(
  { resource: "cash_shifts", action: "update" },
  async (
    user,
    cashShiftId: string,
    finalAmount: number,
  ): Promise<response<ClosedCashShift>> => {
    const found = await findOwnWorkingCashShift(user, cashShiftId);
    if (!found.success) return found;

    const closedCashShift: ClosedCashShift = {
      ...found.data,
      status: "closed",
      finalAmount: finalAmount,
      closedAt: new Date(),
    };

    const response = await repository.saveCashShift(closedCashShift);
    if (!response.success) {
      return {
        success: false,
        message: "No se pudo cerrar caja, comuniquese con soporte",
      };
    }

    return response;
  },
);

export const addExpense = protectedAction(
  { resource: "cash_shifts", action: "update" },
  async (user, expense: Expense): Promise<response<Expense>> => {
    const found = await findOwnWorkingCashShift(user, expense.cashShiftId);
    if (!found.success) return found;

    return await repository.addExpense(expense);
  },
);

export const findOrderItems = async (
  id: string,
): Promise<response<GrossProfit>> => {
  const orderItemsResponse = await repository.findOrderItems(id,);

  if(!orderItemsResponse.success) {
    throw new Error("Order items not found");
  }

  const totalDifferenceSum = orderItemsResponse.data.reduce((acc, item) => {
    return acc + item.totalDifference;
  }, 0);

  const grossProfit: GrossProfit = {
    utility: totalDifferenceSum,
  };

  return { success: true, data: grossProfit}
};

// Aviso previo al cierre: la empresa sale de la sesión, nunca del cliente.
export const getUnpaidFulfillmentOrders = protectedAction(
  { resource: "cash_shifts", action: "update" },
  async (user) => {
    const feature = await requireFeature(user.companyId, "restaurants");
    if (!feature.success) return { success: true as const, data: [] };
    return listUnpaidFulfillmentOrders(user.companyId);
  },
);
