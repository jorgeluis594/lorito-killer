import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { getDefaultRouteForRole } from "../default-route";
import { hasPermission } from "../helpers";
import { getRoutePermission, routePermissions } from "../route-permissions";
import { USER_ROLES, type UserRole } from "../types";

// Devuelve a dónde iría el rol en el proxy: null si entra, o su inicio.
function accessFor(role: UserRole, pathname: string): string | null {
  const permission = getRoutePermission(pathname);
  if (!permission) return null;
  return hasPermission(role, permission.resource, permission.action)
    ? null
    : getDefaultRouteForRole(role);
}

describe("route-permissions", () => {
  test("un cajero puede abrir Configuración · Modificadores y no el resto de Configuración", () => {
    expect(accessFor("CASHIER", "/dashboard/settings/modifiers")).toBeNull();
    expect(accessFor("ADMIN", "/dashboard/settings/modifiers")).toBeNull();
    expect(accessFor("CASHIER", "/dashboard/settings")).toBe(
      "/dashboard/orders/new",
    );
    expect(accessFor("CASHIER", "/dashboard/settings/company")).toBe(
      "/dashboard/orders/new",
    );
    expect(accessFor("ADMIN", "/dashboard/settings")).toBeNull();
    for (const role of ["SELLER", "WAITER", "KITCHEN", "BARTENDER"] as const) {
      expect(accessFor(role, "/dashboard/settings/modifiers")).toBe(
        getDefaultRouteForRole(role),
      );
    }
  });

  test("cocina y barra llegan al detalle de un pedido y no a la lista ni a Nueva venta", () => {
    for (const role of ["KITCHEN", "BARTENDER"] as const) {
      expect(accessFor(role, "/dashboard/orders/ord_123")).toBeNull();
      expect(accessFor(role, "/dashboard/orders/inventado")).toBeNull();
      expect(accessFor(role, "/dashboard/orders")).toBe("/dashboard/tables");
      expect(accessFor(role, "/dashboard/orders/new")).toBe(
        "/dashboard/tables",
      );
    }
    for (const role of ["ADMIN", "CASHIER", "SELLER", "WAITER"] as const) {
      expect(accessFor(role, "/dashboard/orders/ord_123")).toBeNull();
      expect(accessFor(role, "/dashboard/orders")).toBeNull();
    }
    expect(accessFor("CASHIER", "/dashboard/orders/new")).toBeNull();
  });

  test("una ruta nueva de un solo segmento bajo orders necesita su entrada antes de la excepción", () => {
    const base = join(
      process.cwd(),
      "src/app/[subdomain]/dashboard/orders",
    );
    const isSegment = (name: string) =>
      !name.startsWith("(") && !name.startsWith("[") && !name.startsWith("_");
    const directories = (path: string) =>
      readdirSync(path, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name);
    const segments = new Set(
      [base, ...directories(base).filter((n) => n.startsWith("(")).map((n) => join(base, n))]
        .flatMap((path) => directories(path))
        .filter(isSegment),
    );

    expect(segments.size).toBeGreaterThan(0);
    for (const segment of segments) {
      expect(
        routePermissions.some(
          (route) => route.path === `/dashboard/orders/${segment}`,
        ),
        `falta la entrada de /dashboard/orders/${segment}`,
      ).toBe(true);
    }
  });

  test("Pedidos por cobrar exige payments:create: entran administrador, cajero y vendedor; mozo, cocina y barra no", () => {
    for (const path of [
      "/dashboard/pending_orders",
      "/dashboard/pending_orders/ord_1/collect",
    ]) {
      for (const role of ["ADMIN", "CASHIER", "SELLER"] as const) {
        expect(accessFor(role, path)).toBeNull();
      }
      for (const role of ["WAITER", "KITCHEN", "BARTENDER"] as const) {
        expect(accessFor(role, path)).toBe("/dashboard/tables");
      }
    }
  });

  test("las rutas existentes conservan su permiso", () => {
    const expected: Array<[string, string, string]> = [
      ["/dashboard/orders/new", "orders", "create"],
      ["/dashboard/orders", "orders", "read"],
      ["/dashboard/orders/new/otro", "orders", "create"],
      ["/dashboard/orders/a/b", "orders", "read"],
      ["/dashboard/products", "products", "create"],
      ["/dashboard/products/x", "products", "create"],
      ["/dashboard/sales_reports", "reports", "read"],
      ["/dashboard/cash_shifts", "cash_shifts", "read"],
      ["/dashboard/stock_adjustments", "stock", "read"],
      ["/dashboard/settings", "company", "read"],
      ["/dashboard/settings/company", "company", "read"],
      ["/dashboard", "reports", "read"],
    ];
    for (const [path, resource, action] of expected) {
      expect(getRoutePermission(path), path).toEqual({ resource, action });
    }
    expect(getRoutePermission("/dashboard/tables")).toBeNull();
    expect(getRoutePermission("/dashboard/settings/modifiers")).toEqual({
      resource: "products",
      action: "update",
    });
    expect(USER_ROLES.length).toBe(6);
  });
});
