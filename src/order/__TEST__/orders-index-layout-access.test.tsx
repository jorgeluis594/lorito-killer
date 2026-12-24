import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, test, vi } from "vitest";

const getSession = vi.fn();
const findWorkingCashShift = vi.fn();
const getMany = vi.fn();
const findOrder = vi.fn();

vi.mock("@/lib/auth", () => ({ getSession: () => getSession() }));
vi.mock("@/cash-shift/use-cases/find-working-cash-shift", () => ({
  findWorkingCashShift: (...args: unknown[]) => findWorkingCashShift(...args),
}));
vi.mock("@/document/db_repository", () => ({
  getMany: (...args: unknown[]) => getMany(...args),
  findBillingDocumentFor: vi.fn(),
}));
vi.mock("@/order/db_repository", () => ({
  find: (...args: unknown[]) => findOrder(...args),
}));
vi.mock("@/feature-flags/server", () => ({
  isFeatureEnabled: vi.fn().mockResolvedValue(true),
}));
vi.mock("@/order/components/order-item", () => ({
  default: ({ order }: { order: { id: string } }) => (
    <li>venta-{order.id}</li>
  ),
}));
vi.mock("@/order/components/order-data", () => ({
  default: () => <p>detalle-completo</p>,
}));
vi.mock("@/shared/components/sign-out-redirection", () => ({
  default: () => <p>sign-out</p>,
}));
vi.mock("@/shared/components/ui/scroll-area", () => ({
  ScrollArea: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

import OrdersIndexLayout from "@/app/[subdomain]/dashboard/orders/(index)/layout";
import OrderPage from "@/app/[subdomain]/dashboard/orders/(index)/[id]/page";

const userFor = (role: string) => ({
  user: { id: "u1", companyId: "c1", role, active: true },
});

beforeEach(() => {
  vi.clearAllMocks();
  findWorkingCashShift.mockResolvedValue({
    success: true,
    data: { orders: [{ id: "o1" }] },
  });
  getMany.mockResolvedValue({
    success: true,
    data: [{ orderId: "o1", series: "B001", number: "1" }],
  });
  findOrder.mockResolvedValue({ success: true, data: { id: "o1" } });
});

describe("guardas orders:read del índice y del detalle de pedidos", () => {
  test.for(["KITCHEN", "BARTENDER"])(
    "el layout del índice de pedidos no lee la caja ni muestra la lista para %s",
    async (role) => {
      getSession.mockResolvedValue(userFor(role));
      const element = await OrdersIndexLayout({
        children: <p>hijo</p>,
      });
      const html = renderToStaticMarkup(element);

      expect(html).toContain("hijo");
      expect(html).not.toContain("venta-o1");
      expect(findWorkingCashShift).not.toHaveBeenCalled();
      expect(getMany).not.toHaveBeenCalled();
    },
  );

  test.for(["KITCHEN", "BARTENDER"])(
    "el detalle de pedido muestra No encontramos este pedido con Volver a Mesas a %s sin leer el pedido",
    async (role) => {
      getSession.mockResolvedValue(userFor(role));
      const element = await OrderPage({
        params: Promise.resolve({ id: "inventado" }),
      });
      const html = renderToStaticMarkup(element);

      expect(html).toContain("No encontramos este pedido");
      expect(html).toContain("Volver a Mesas");
      expect(html).toContain('href="/dashboard/tables"');
      expect(html).not.toContain("detalle-completo");
      expect(findOrder).not.toHaveBeenCalled();
    },
  );

  test("un cajero sigue viendo la lista de ventas del turno junto al detalle", async () => {
    getSession.mockResolvedValue(userFor("CASHIER"));
    const layout = renderToStaticMarkup(
      await OrdersIndexLayout({ children: <p>hijo</p> }),
    );
    expect(layout).toContain("venta-o1");
    expect(layout).toContain("hijo");
    expect(findWorkingCashShift).toHaveBeenCalledTimes(1);

    const page = renderToStaticMarkup(
      await OrderPage({ params: Promise.resolve({ id: "o1" }) }),
    );
    expect(page).toContain("detalle-completo");
    expect(findOrder).toHaveBeenCalledWith("o1", "c1");
  });
});
