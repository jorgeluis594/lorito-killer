import { describe, expect, test } from "vitest";
import { resolveOrderDetailExit } from "@/order/use-cases/order-detail-exit";

const base = { isCollectible: false, hasRestaurant: true } as const;

describe("resolveOrderDetailExit", () => {
  test("vuelve al origen: Pedidos por cobrar, Caja chica o Ventas", () => {
    expect(
      resolveOrderDetailExit({ ...base, from: "pending_orders", role: "CASHIER" }),
    ).toEqual({
      label: "Volver a Pedidos por cobrar",
      href: "/dashboard/pending_orders",
    });
    expect(
      resolveOrderDetailExit({ ...base, from: "cash_shift", role: "CASHIER" }),
    ).toEqual({ label: "Volver a Caja chica", href: "/dashboard/cash_shifts" });
    expect(
      resolveOrderDetailExit({ ...base, from: "sales", role: "ADMIN" }),
    ).toEqual({ label: "Volver a Ventas", href: "/dashboard/sales_reports" });
  });

  test("desde Caja chica la flecha vuelve a Caja chica", () => {
    for (const role of ["ADMIN", "CASHIER", "SELLER"] as const) {
      expect(
        resolveOrderDetailExit({ ...base, from: "cash_shift", role }).label,
      ).toBe("Volver a Caja chica");
    }
  });

  test("sin origen, cada rol va a una pantalla que puede abrir", () => {
    const exit = (role: Parameters<typeof resolveOrderDetailExit>[0]["role"]) =>
      resolveOrderDetailExit({ ...base, from: null, role }).label;
    expect(exit("ADMIN")).toBe("Volver a Ventas");
    expect(exit("CASHIER")).toBe("Volver a Caja chica");
    expect(exit("SELLER")).toBe("Volver a Caja chica");
    expect(exit("WAITER")).toBe("Volver a Mesas");
  });

  test("un pedido por cobrar lleva a Pedidos por cobrar a quien puede cobrar", () => {
    for (const role of ["ADMIN", "CASHIER", "SELLER"] as const) {
      expect(
        resolveOrderDetailExit({ ...base, from: null, role, isCollectible: true })
          .label,
      ).toBe("Volver a Pedidos por cobrar");
    }
    expect(
      resolveOrderDetailExit({
        ...base,
        from: null,
        role: "WAITER",
        isCollectible: true,
      }).label,
    ).toBe("Volver a Mesas");
  });

  test("un origen que el rol no puede abrir cae al destino del rol", () => {
    expect(
      resolveOrderDetailExit({ ...base, from: "sales", role: "SELLER" }).label,
    ).toBe("Volver a Caja chica");
    expect(
      resolveOrderDetailExit({ ...base, from: "cash_shift", role: "WAITER" })
        .label,
    ).toBe("Volver a Mesas");
  });

  test("un origen desconocido se trata como sin origen", () => {
    expect(
      resolveOrderDetailExit({ ...base, from: "otro", role: "ADMIN" }).label,
    ).toBe("Volver a Ventas");
  });

  test("cocina y barra reciben no encontrado con Volver a Mesas", () => {
    for (const role of ["KITCHEN", "BARTENDER"] as const) {
      expect(
        resolveOrderDetailExit({ ...base, from: "sales", role }),
      ).toEqual({ label: "Volver a Mesas", href: "/dashboard/tables" });
    }
  });

  test("sin restaurante ni destino del rol, Ir al inicio", () => {
    expect(
      resolveOrderDetailExit({
        from: null,
        role: "WAITER",
        isCollectible: false,
        hasRestaurant: false,
      }),
    ).toEqual({ label: "Ir al inicio", href: "/dashboard" });
  });
});
