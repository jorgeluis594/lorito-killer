import { describe, expect, test, vi } from "vitest";
import { Prisma } from "@prisma/client";

vi.mock("@/lib/prisma", () => ({
  default: () => ({}),
  basePrisma: () => ({}),
}));
vi.mock("@/feature-flags", () => ({ isFeatureEnabled: vi.fn() }));

import {
  hasCollectibleOrders,
  listCollectibleOrders,
} from "@/order/collection-repository";

const PREDICATE = `"externalRef" IS NOT NULL AND status NOT IN ('CANCELLED', 'COMPLETED')`;

/** `$queryRaw` falso que guarda el texto SQL y los parámetros de cada consulta. */
const fakeDb = (rows: unknown[][] = []) => {
  const queries: { text: string; values: unknown[] }[] = [];
  const queryRaw = vi.fn(
    async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const sql = Prisma.sql(strings, ...values);
      queries.push({ text: sql.text, values: sql.values });
      return rows[queries.length - 1] ?? [];
    },
  );
  return { db: { $queryRaw: queryRaw } as never, queries };
};

describe("consultas de pedidos por cobrar", () => {
  test("la consulta de la lista escribe el predicado del índice parcial como literales", async () => {
    const { db, queries } = fakeDb();
    await listCollectibleOrders(
      "company-1",
      { search: "ped-1", state: "partial", page: 2 },
      db,
    );
    expect(queries).toHaveLength(3);
    for (const query of queries) {
      expect(query.text).toContain(PREDICATE);
      // Solo empresa, búsqueda y desplazamiento son parámetros.
      expect(query.values).not.toContain("CANCELLED");
      expect(query.values).not.toContain("COMPLETED");
      expect(query.values).toContain("company-1");
    }
    expect(queries[0].text).toContain("LIMIT $");
    expect(queries[0].values).toContain(20);
    expect(queries[0].values).toContain(20); // OFFSET de la página 2
  });

  test("hasCollectibleOrders escribe el predicado del índice como literales en un SELECT 1 con LIMIT 1", async () => {
    const { db, queries } = fakeDb([[{ ok: 1 }]]);
    expect(await hasCollectibleOrders("company-1", db)).toBe(true);
    expect(queries[0].text).toContain(PREDICATE);
    expect(queries[0].text).toContain("SELECT 1");
    expect(queries[0].text).toContain("LIMIT 1");
    expect(queries[0].values).toEqual(["company-1"]);
    expect(await hasCollectibleOrders("company-1", fakeDb([[]]).db)).toBe(
      false,
    );
  });

  test("la lista no carga líneas ni modificadores", async () => {
    const { db, queries } = fakeDb();
    await listCollectibleOrders("company-1", {}, db);
    for (const query of queries) {
      expect(query.text).not.toContain('"OrderItem"');
      expect(query.text).not.toContain('"OrderItemModifier"');
    }
  });
});
