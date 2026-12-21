import { describe, expect, test } from "vitest";
import {
  collectHref,
  orderDetailHref,
  pendingOrdersHref,
  readCollectOrigin,
} from "../components/pending-orders/links";

describe("enlaces de Pedidos por cobrar", () => {
  test("la lista conserva búsqueda, filtro y página en la URL", () => {
    expect(pendingOrdersHref({})).toBe("/dashboard/pending_orders");
    expect(
      pendingOrdersHref({ search: " Quispe ", state: "partial", page: 3 }),
    ).toBe("/dashboard/pending_orders?search=Quispe&state=partial&page=3");
    expect(pendingOrdersHref({ state: "all", page: 1 })).toBe(
      "/dashboard/pending_orders",
    );
  });

  test("Cobrar lleva el origen y la consulta de la lista para volver a la misma posición", () => {
    const href = collectHref("o-1", "list", { search: "web", page: 2 });
    expect(href).toBe(
      "/dashboard/pending_orders/o-1/collect?search=web&page=2&from=list",
    );
    const read = readCollectOrigin(
      Object.fromEntries(new URL(href, "http://x").searchParams),
    );
    expect(read).toEqual({
      origin: "list",
      query: { search: "web", state: undefined, page: 2 },
    });
  });

  test("sin origen conocido la flecha trata la entrada como de la lista y el detalle abre desde el detalle", () => {
    expect(readCollectOrigin({}).origin).toBe("list");
    expect(readCollectOrigin({ from: "detail" }).origin).toBe("detail");
    expect(orderDetailHref("o-1")).toBe(
      "/dashboard/orders/o-1?from=pending_orders",
    );
  });
});
