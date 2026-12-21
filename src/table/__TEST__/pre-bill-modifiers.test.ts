import { describe, expect, test, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ default: () => ({}) }));

import {
  buildPreBillCommands,
  preBillPrintStrategy,
  type PreBillSnapshot,
} from "../print-strategy";

const option = (
  modifierName: string,
  optionName: string | null,
  cost: number,
  sortOrder: number,
  quantity = 1,
) => ({
  modifierId: `m${sortOrder}`,
  optionId: optionName ? `o${sortOrder}` : null,
  modifierName,
  optionName,
  quantity,
  cost,
  modifierExternalRef: null,
  optionExternalRef: null,
  sortOrder,
});

const row = (overrides: Record<string, unknown> = {}) => ({
  id: "i1",
  productId: "burger",
  quantity: 1,
  productPrice: 28,
  basePrice: 25,
  priceSource: "CATALOG",
  modifiersKey: "k",
  externalRef: null,
  description: null,
  discountAmount: 0,
  netTotal: 28,
  total: 28,
  createdAt: new Date("2026-12-20T10:00:00Z"),
  product: { name: "Hamburguesa clásica", productType: "SINGLE_PRODUCT" },
  modifiers: [
    option("Punto de cocción", "Jugoso", 0, 0),
    option("Extra queso", null, 3, 1),
  ],
  ...overrides,
});

const snapshotFor = async (orderItems: unknown[]) => {
  const db = {
    tableSession: {
      findFirst: vi.fn().mockResolvedValue({
        guestCount: 2,
        table: { label: "7", number: 7 },
        waiter: { name: "Ana", email: "ana@example.com" },
        order: { netTotal: 28, discountAmount: 0, total: 28, orderItems },
      }),
    },
  };
  return preBillPrintStrategy.buildSnapshot(db as never, "company-1", "s1");
};

const printed = (preBill: PreBillSnapshot, columns = 48) =>
  buildPreBillCommands(preBill, columns).map((c) =>
    c.type === "text" ? c.value : "",
  );

describe("precuenta con modificadores", () => {
  test("la precuenta muestra descripción y sublíneas igual que el ticket", async () => {
    const preBill = await snapshotFor([row()]);
    const lines = printed(preBill);
    expect(lines).toContain("1 x Hamburguesa clásica");
    expect(lines.find((l) => l.includes("Punto de cocción"))!.trim()).toBe(
      "· Punto de cocción: Jugoso",
    );
    expect(lines.find((l) => l.includes("Extra queso"))).toMatch(
      /· Extra queso\s+\+ S\/ 3\.00$/,
    );
  });

  test("dos rondas con la misma Limonada a S/ 5.00 dan un ítem de cantidad 2; a S/ 5.00 y S/ 5.50, dos", async () => {
    const limonada = (id: string, price: number, at: string) =>
      row({
        id,
        productId: "limonada",
        productPrice: price,
        basePrice: price,
        netTotal: price,
        total: price,
        modifiersKey: "",
        modifiers: [],
        createdAt: new Date(at),
        product: { name: "Limonada", productType: "SINGLE_PRODUCT" },
      });
    const same = await snapshotFor([
      limonada("a", 5, "2026-12-20T10:00:00Z"),
      limonada("b", 5, "2026-12-20T10:30:00Z"),
    ]);
    expect(same.items).toHaveLength(1);
    expect(same.items[0]).toMatchObject({ name: "Limonada", quantity: 2, unitPrice: 5, netTotal: 10 });

    const different = await snapshotFor([
      limonada("a", 5, "2026-12-20T10:00:00Z"),
      limonada("b", 5.5, "2026-12-20T10:30:00Z"),
    ]);
    expect(different.items.map((i) => i.quantity)).toEqual([1, 1]);
  });

  test("dos líneas iguales con descuentos distintos (una sin descuento) suman el descuento", async () => {
    const limonada = (id: string, discountAmount: number, at: string) =>
      row({
        id,
        productId: "limonada",
        productPrice: 5,
        basePrice: 5,
        netTotal: 5,
        discountAmount,
        total: 5 - discountAmount,
        modifiersKey: "",
        modifiers: [],
        createdAt: new Date(at),
        product: { name: "Limonada", productType: "SINGLE_PRODUCT" },
      });
    const preBill = await snapshotFor([
      limonada("a", 0, "2026-12-20T10:00:00Z"),
      limonada("b", 1, "2026-12-20T10:30:00Z"),
    ]);
    expect(preBill.items).toEqual([
      expect.objectContaining({ quantity: 2, netTotal: 10, discountAmount: 1 }),
    ]);
    expect(printed(preBill).some((l) => /Descuento\s+- 1\.00/.test(l))).toBe(true);
  });

  test("los platos no se agrupan y las líneas canceladas no salen", async () => {
    const dish = (id: string) =>
      row({ id, modifiers: [], modifiersKey: "", product: { name: "Lomo", productType: "DISH" } });
    const preBill = await snapshotFor([dish("a"), dish("b"), row({ id: "c", quantity: 0 })]);
    expect(preBill.items).toHaveLength(2);
  });

  test("una precuenta guardada antes de los modificadores se imprime igual", () => {
    const old: PreBillSnapshot = {
      tableLabel: "7",
      waiterName: "Ana",
      guestCount: null,
      printedAt: "2026-10-19T20:30:00.000Z",
      items: [{ name: "Chicha", quantity: 1, unitPrice: 10, netTotal: 10, discountAmount: 0 }],
      subtotal: 10,
      discountAmount: 0,
      total: 10,
    };
    expect(printed(old).join("\n")).not.toContain("·");
  });
});
