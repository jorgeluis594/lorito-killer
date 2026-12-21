import { beforeEach, describe, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  permission: { success: false } as Record<string, unknown>,
  user: { success: true, data: { role: "WAITER" } } as Record<string, unknown>,
  load: vi.fn(),
  loadOne: vi.fn(),
  shift: vi.fn(),
  company: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`);
  },
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock("@/authorization/server", () => ({
  requirePermission: async () => mocks.permission,
  getAuthorizedUser: async () => mocks.user,
}));
vi.mock("@/order/collection-actions", () => ({
  loadCollectibleOrders: mocks.load,
  loadCollectibleOrder: mocks.loadOne,
  confirmOrderCollection: vi.fn(),
  verifyOrderCollection: vi.fn(),
}));
vi.mock("@/cash-shift/use-cases/find-working-cash-shift", () => ({
  findWorkingCashShift: mocks.shift,
}));
vi.mock("@/company/db_repository", () => ({ getCompany: mocks.company }));
vi.mock("@/customer/actions", () => ({}));
vi.mock("@/printing/print-order-receipt", () => ({}));
vi.mock("@/integration/auth", () => ({ isIntegrationCompany: () => false }));
vi.mock("@/lib/log", () => ({ log: { error: vi.fn(), info: vi.fn() } }));

import PendingOrdersPage from "@/app/[subdomain]/dashboard/(dashboard)/pending_orders/page";
import CollectOrderPage from "@/app/[subdomain]/dashboard/(dashboard)/pending_orders/[orderId]/collect/page";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.permission = {
    success: false,
    message: "No tienes permiso",
    type: "AuthorizationError",
  };
  mocks.user = { success: true, data: { role: "WAITER" } };
});

describe("acceso a Pedidos por cobrar en el servidor", () => {
  test("la lista sin payments:create redirige al inicio del rol y no lee pedidos", async () => {
    await expect(
      PendingOrdersPage({ searchParams: Promise.resolve({}) }),
    ).rejects.toThrow("REDIRECT:/dashboard/tables");
    expect(mocks.load).not.toHaveBeenCalled();
  });

  test("la pantalla de cobro sin payments:create redirige al inicio del rol y no lee el pedido", async () => {
    mocks.user = { success: true, data: { role: "KITCHEN" } };
    await expect(
      CollectOrderPage({
        params: Promise.resolve({ orderId: "o-1" }),
        searchParams: Promise.resolve({}),
      }),
    ).rejects.toThrow("REDIRECT:/dashboard/tables");
    expect(mocks.loadOne).not.toHaveBeenCalled();
    expect(mocks.shift).not.toHaveBeenCalled();
  });

  test("sin sesión vuelve al login", async () => {
    mocks.user = { success: false };
    await expect(
      PendingOrdersPage({ searchParams: Promise.resolve({}) }),
    ).rejects.toThrow("REDIRECT:/login");
  });

  test("con payments:create la lista se lee con la búsqueda y el filtro de la URL", async () => {
    mocks.permission = {
      success: true,
      data: { role: "CASHIER", companyId: "c1" },
    };
    mocks.load.mockResolvedValue({ success: false, message: "x" });
    await PendingOrdersPage({
      searchParams: Promise.resolve({
        search: "Quispe",
        state: "partial",
        page: "2",
      }),
    });
    expect(mocks.load).toHaveBeenCalledWith({
      search: "Quispe",
      state: "partial",
      page: 2,
    });
  });
});
