import { beforeEach, describe, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  session: { user: { companyId: "c1", role: "ADMIN" } } as {
    user?: { companyId: string; role: string };
  },
  integration: false,
  hasOrders: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ getSession: async () => mocks.session }));
vi.mock("@/lib/log", () => ({ log: { error: vi.fn() } }));
vi.mock("@/integration/auth", () => ({
  isIntegrationCompany: () => mocks.integration,
}));
vi.mock("@/order/collection-repository", () => ({
  hasCollectibleOrders: mocks.hasOrders,
}));

import { showCollectibleOrdersMenu } from "../collectible-menu";

beforeEach(() => {
  mocks.session = { user: { companyId: "c1", role: "ADMIN" } };
  mocks.integration = false;
  mocks.hasOrders.mockReset().mockResolvedValue(false);
});

describe("showCollectibleOrdersMenu", () => {
  test("la entrada Pedidos por cobrar solo aparece en la empresa de la integración o con pedidos por cobrar", async () => {
    expect(await showCollectibleOrdersMenu()).toBe(false);
    mocks.hasOrders.mockResolvedValue(true);
    expect(await showCollectibleOrdersMenu()).toBe(true);
  });

  test("la empresa de la integración la ve sin consultar pedidos", async () => {
    mocks.integration = true;
    expect(await showCollectibleOrdersMenu()).toBe(true);
    expect(mocks.hasOrders).not.toHaveBeenCalled();
  });

  test("un mozo no la ve y no se consulta nada", async () => {
    mocks.session = { user: { companyId: "c1", role: "WAITER" } };
    mocks.integration = true;
    expect(await showCollectibleOrdersMenu()).toBe(false);
    expect(mocks.hasOrders).not.toHaveBeenCalled();
  });

  test("si la consulta falla la entrada se oculta y la página no se rompe", async () => {
    mocks.hasOrders.mockRejectedValue(new Error("db"));
    expect(await showCollectibleOrdersMenu()).toBe(false);
  });
});
