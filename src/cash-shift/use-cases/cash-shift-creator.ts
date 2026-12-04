"use server";

import { OpenCashShift } from "@/cash-shift/types";
import { createCashShift } from "@/cash-shift/db_repository";
import { findWorkingCashShift } from "@/cash-shift/use-cases/find-working-cash-shift";
import { response } from "@/lib/types";
import { revalidatePath } from "next/cache";

export default async function cashShiftCreator<T extends OpenCashShift>(
  cashShift: T,
): Promise<response<T>> {
  const foundCashShiftResponse = await findWorkingCashShift({
    id: cashShift.userId,
    companyId: cashShift.companyId,
  });
  if (foundCashShiftResponse.success) {
    return { success: false, message: "Ya existe una caja abierta" };
  }
  revalidatePath("/dashboard/cash_shifts");

  return await createCashShift(cashShift);
}
