import { describe, expect, test, vi } from "vitest";

vi.mock("@/cash-shift/db_repository", () => ({
  getLastOpenCashShift: vi.fn(),
  getOpenCompanyCashShift: vi.fn(),
}));
vi.mock("@/feature-flags", () => ({ isFeatureEnabled: vi.fn() }));

import { findWorkingCashShift } from "@/cash-shift/use-cases/find-working-cash-shift";

const user = { id: "waiter-1", companyId: "company-1" };
const found = { success: true as const, data: { id: "shift-1" } as never };

const deps = (isRestaurant: boolean) => ({
  isRestaurant: vi.fn().mockResolvedValue(isRestaurant),
  findUserShift: vi.fn().mockResolvedValue(found),
  findCompanyShift: vi.fn().mockResolvedValue(found),
});

describe("findWorkingCashShift", () => {
  test("en un restaurante usa la caja abierta de la empresa, sea de quien sea", async () => {
    const d = deps(true);

    const result = await findWorkingCashShift(user, d);

    expect(result).toBe(found);
    expect(d.findCompanyShift).toHaveBeenCalledWith("company-1");
    expect(d.findUserShift).not.toHaveBeenCalled();
  });

  test("fuera de restaurantes usa la caja abierta del propio usuario", async () => {
    const d = deps(false);

    const result = await findWorkingCashShift(user, d);

    expect(result).toBe(found);
    expect(d.findUserShift).toHaveBeenCalledWith("waiter-1");
    expect(d.findCompanyShift).not.toHaveBeenCalled();
  });
});
