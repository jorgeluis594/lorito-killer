import { expect, test, vi } from "vitest";

const db = vi.hoisted(() => ({ findFirst: vi.fn() }));
vi.mock("@/lib/prisma", () => ({
  default: () => ({ table: { findFirst: db.findFirst } }),
}));
import { findTable } from "../db_repository";

const now = new Date("2026-01-01T00:00:00Z");

test("la lectura de la mesa trae la copia de modificadores de cada línea enviada", async () => {
  db.findFirst.mockResolvedValue({
    id: "t",
    companyId: "c",
    number: 4,
    label: null,
    capacity: 4,
    zoneId: "z",
    active: true,
    createdAt: now,
    updatedAt: now,
    zone: null,
    sessions: [
      {
        id: "s",
        companyId: "c",
        tableId: "t",
        waiterId: "w",
        status: "OPEN",
        current: true,
        draft: [],
        openedAt: now,
        createdAt: now,
        updatedAt: now,
        order: {
          id: "o",
          rounds: [{ id: "r", number: 1, createdAt: now, responsibleUser: { id: "w", name: "W" }, items: [{ id: "ri", orderItemId: "i", quantity: 2, cancellations: [], kitchen: null }] }],
          orderItems: [
            {
              id: "i",
              productId: "p",
              productPrice: 29.5,
              quantity: 2,
              total: 59,
              notes: "sin cebolla",
              priceSource: "CATALOG",
              modifiersKey: "a:1",
              product: { name: "Hamburguesa clásica" },
              modifiers: [
                { id: "row", companyId: "c", orderItemId: "i", modifierId: "m", optionId: "o1", modifierName: "Extra queso", optionName: null, quantity: 1, cost: 3, modifierExternalRef: null, optionExternalRef: null, sortOrder: 0 },
              ],
            },
          ],
        },
      },
    ],
  });

  const result = await findTable("t", "c");
  if (!result.success) throw new Error(result.message);

  const include = db.findFirst.mock.calls[0][0].include.sessions.include.order.include;
  expect(include.orderItems.include.modifiers).toBeDefined();
  const item = result.data.activeSession!.order!.orderItems[0];
  expect(item.modifiers).toEqual([
    { modifierId: "m", optionId: "o1", modifierName: "Extra queso", optionName: null, quantity: 1, cost: 3, modifierExternalRef: null, optionExternalRef: null, sortOrder: 0 },
  ]);
  expect(item.modifiersKey).toBe("a:1");
});
