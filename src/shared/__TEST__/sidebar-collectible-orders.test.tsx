import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, test, vi } from "vitest";

const state = vi.hoisted(() => ({ role: "ADMIN" as string }));
vi.mock("next/navigation", () => ({ usePathname: () => "/dashboard" }));
vi.mock("@/feature-flags/client", () => ({
  useOptionalFeatureEnabled: () => true,
}));
vi.mock("@/authorization/client", async () => {
  const { hasPermission } = await import("@/authorization/helpers");
  return {
    usePermission: (resource: never, action: never) =>
      hasPermission(state.role as never, resource, action),
  };
});

import { DashboardNav } from "../dashboard-nav";
import { NavVisibilityProvider } from "../nav-visibility";
import { navItems } from "@/constants/data";

function titles(collectibleOrders: boolean | null) {
  const nav = <DashboardNav items={navItems} />;
  const html = renderToStaticMarkup(
    collectibleOrders === null ? (
      nav
    ) : (
      <NavVisibilityProvider value={{ collectibleOrders }}>
        {nav}
      </NavVisibilityProvider>
    ),
  );
  return [...html.matchAll(/<span>([^<]+)<\/span>/g)].map((m) => m[1]);
}

beforeEach(() => {
  state.role = "ADMIN";
});

describe("entrada «Pedidos por cobrar» del menú", () => {
  test("la entrada solo aparece si la empresa es la de la integración o tiene pedidos por cobrar", () => {
    expect(titles(true)).toContain("Pedidos por cobrar");
    expect(titles(false)).not.toContain("Pedidos por cobrar");
    // Sin el proveedor (pantallas que no lo calculan) tampoco aparece.
    expect(titles(null)).not.toContain("Pedidos por cobrar");
  });

  test("va después de Ventas", () => {
    const list = titles(true);
    expect(list.indexOf("Pedidos por cobrar")).toBe(list.indexOf("Ventas") + 1);
  });

  test("administrador, cajero y vendedor la ven; mozo, cocina y barra no", () => {
    for (const role of ["ADMIN", "CASHIER", "SELLER"]) {
      state.role = role;
      expect(titles(true)).toContain("Pedidos por cobrar");
    }
    for (const role of ["WAITER", "KITCHEN", "BARTENDER"]) {
      state.role = role;
      expect(titles(true)).not.toContain("Pedidos por cobrar");
    }
  });
});
