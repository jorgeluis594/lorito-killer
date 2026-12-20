import type { Action, Resource, UserRole } from "./types";
import { hasPermission } from "./helpers";

export type RoutePermission = { resource: Resource; action: Action };

// La primera entrada que coincide manda: las rutas más específicas van antes.
// Toda ruta nueva de un solo segmento bajo /dashboard/orders/ debe añadir su
// entrada ANTES de la excepción del detalle (`/dashboard/orders/<id>`), que no
// pide permiso en el proxy y lo resuelven el layout y la página.
export const routePermissions: Array<{
  path: string;
  permission: RoutePermission;
}> = [
  {
    path: "/dashboard/orders/new",
    permission: { resource: "orders", action: "create" },
  },
  {
    path: "/dashboard/orders",
    permission: { resource: "orders", action: "read" },
  },
  {
    path: "/dashboard/pending_orders",
    permission: { resource: "payments", action: "create" },
  },
  {
    path: "/dashboard/products",
    permission: { resource: "products", action: "create" },
  },
  {
    path: "/dashboard/sales_reports",
    permission: { resource: "reports", action: "read" },
  },
  {
    path: "/dashboard/cash_shifts",
    permission: { resource: "cash_shifts", action: "read" },
  },
  {
    path: "/dashboard/stock_adjustments",
    permission: { resource: "stock", action: "read" },
  },
  {
    path: "/dashboard/settings/modifiers",
    permission: { resource: "products", action: "update" },
  },
  {
    path: "/dashboard/settings",
    permission: { resource: "company", action: "read" },
  },
];

const ORDERS_PREFIX = "/dashboard/orders/";

function isOrderDetail(pathname: string): boolean {
  if (!pathname.startsWith(ORDERS_PREFIX)) return false;
  const rest = pathname.slice(ORDERS_PREFIX.length).replace(/\/+$/, "");
  return rest !== "" && !rest.includes("/");
}

export function getRoutePermission(pathname: string): RoutePermission | null {
  for (const route of routePermissions) {
    if (pathname === route.path || pathname.startsWith(route.path + "/")) {
      // Excepción: el detalle (un solo segmento sin entrada propia) no pide
      // permiso aquí; el layout del índice y la página guardan `orders:read`.
      if (route.path === "/dashboard/orders" && isOrderDetail(pathname)) {
        return null;
      }
      return route.permission;
    }
  }

  // /dashboard exacto: solo ADMIN (resumen de reportes)
  if (pathname === "/dashboard") {
    return { resource: "reports", action: "read" };
  }

  return null;
}

const SETTINGS_ENTRIES = [
  "/dashboard/settings",
  "/dashboard/settings/modifiers",
];

// Primera entrada de Configuración que el rol puede abrir, o null.
export function settingsEntryFor(role: UserRole): string | null {
  for (const href of SETTINGS_ENTRIES) {
    const permission = getRoutePermission(href);
    if (!permission || hasPermission(role, permission.resource, permission.action)) {
      return href;
    }
  }
  return null;
}
