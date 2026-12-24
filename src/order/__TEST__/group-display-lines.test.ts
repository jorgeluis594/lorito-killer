import { describe, expect, test } from "vitest";
import {
  groupDisplayLines,
  type DisplayLine,
} from "@/order/use-cases/group-display-lines";

type Line = DisplayLine & { notes: string | null; description: string | null };

const modifier = (cost: number, optionId = "extra-queso") => ({
  modifierId: "m",
  optionId,
  modifierName: "Extra queso",
  optionName: null,
  quantity: 1,
  cost,
  modifierExternalRef: null,
  optionExternalRef: null,
  sortOrder: 0,
});

const line = (overrides: Partial<Line> = {}): Line => ({
  id: "i-1",
  productId: "limonada",
  quantity: 1,
  productPrice: 5,
  basePrice: 5,
  priceSource: "catalog",
  modifiersKey: "",
  modifiers: [],
  externalRef: null,
  discountAmount: 0,
  netTotal: 5,
  total: 5,
  notes: null,
  description: null,
  createdAt: new Date("2026-12-20T10:00:00Z"),
  ...overrides,
});

const options = { isDish: () => false };

describe("groupDisplayLines", () => {
  test("agrupa líneas iguales de rondas distintas en una con la cantidad y los importes sumados", () => {
    const result = groupDisplayLines(
      [
        line({ id: "a" }),
        line({ id: "b", quantity: 2, netTotal: 10, total: 10, discountAmount: 1 }),
      ],
      options,
    );
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      id: "a",
      quantity: 3,
      productPrice: 5,
      netTotal: 15,
      total: 15,
      discountAmount: 1,
    });
  });

  test("líneas iguales a precios distintos quedan separadas", () => {
    const result = groupDisplayLines(
      [
        line({ id: "a" }),
        line({ id: "b", productPrice: 5.5, basePrice: 5.5, netTotal: 5.5, total: 5.5 }),
      ],
      options,
    );
    expect(result.map((l) => l.id)).toEqual(["a", "b"]);
  });

  test("no agrupa platos, líneas PROVIDED ni líneas con referencia externa", () => {
    const dish = groupDisplayLines(
      [line({ id: "a" }), line({ id: "b" })],
      { isDish: () => true },
    );
    expect(dish).toHaveLength(2);

    const provided = groupDisplayLines(
      [
        line({ id: "a", priceSource: "provided" }),
        line({ id: "b", priceSource: "provided" }),
      ],
      options,
    );
    expect(provided).toHaveLength(2);

    const external = groupDisplayLines(
      [line({ id: "a", externalRef: "lin-1" }), line({ id: "b", externalRef: "lin-1" })],
      options,
    );
    expect(external).toHaveLength(2);
  });

  test("la línea agrupada lleva la nota de la línea enviada primero", () => {
    const result = groupDisplayLines(
      [
        line({
          id: "b",
          notes: "con hielo",
          description: "segunda",
          createdAt: new Date("2026-12-20T10:30:00Z"),
        }),
        line({
          id: "a",
          notes: "sin hielo",
          description: "primera",
          createdAt: new Date("2026-12-20T10:00:00Z"),
        }),
      ],
      options,
    );
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      id: "a",
      notes: "sin hielo",
      description: "primera",
    });
  });

  test("con la misma fecha desempata por id", () => {
    const result = groupDisplayLines(
      [line({ id: "z", notes: "z" }), line({ id: "m", notes: "m" })],
      options,
    );
    expect(result[0]).toMatchObject({ id: "m", notes: "m" });
  });

  test("no agrupa líneas del mismo precio final con distinto precio base o costo de modificador", () => {
    const cheese = (base: number, cost: number, id: string) =>
      line({
        id,
        productId: "hamburguesa",
        basePrice: base,
        productPrice: 28,
        modifiersKey: "extra-queso:1",
        modifiers: [modifier(cost)],
      });

    expect(
      groupDisplayLines([cheese(25, 3, "a"), cheese(24, 4, "b")], options),
    ).toHaveLength(2);

    expect(
      groupDisplayLines([cheese(25, 3, "a"), cheese(25, 3, "b")], options),
    ).toHaveLength(1);

    const sameBaseOtherCost = [cheese(25, 3, "a"), { ...cheese(25, 3, "b"), modifiers: [modifier(2)] }];
    expect(groupDisplayLines(sameBaseOtherCost, options)).toHaveLength(2);
  });

  test("no agrupa el mismo producto con otra huella de modificadores", () => {
    const result = groupDisplayLines(
      [line({ id: "a", modifiersKey: "x:1" }), line({ id: "b", modifiersKey: "y:1" })],
      options,
    );
    expect(result).toHaveLength(2);
  });

  test("descarta las líneas con cantidad cero tras una cancelación", () => {
    const result = groupDisplayLines(
      [
        line({ id: "a", quantity: 0, netTotal: 0, total: 0 }),
        line({ id: "b" }),
        line({ id: "c", priceSource: "provided", quantity: 0 }),
      ],
      options,
    );
    expect(result.map((l) => l.id)).toEqual(["b"]);
  });

  test("conserva el orden de aparición y suma sin error de redondeo", () => {
    const result = groupDisplayLines(
      [
        line({ id: "a", productId: "café", quantity: 0.1, netTotal: 0.1, total: 0.1 }),
        line({ id: "b" }),
        line({ id: "c", productId: "café", quantity: 0.2, netTotal: 0.2, total: 0.2 }),
      ],
      options,
    );
    expect(result.map((l) => l.productId)).toEqual(["café", "limonada"]);
    expect(result[0].quantity).toBe(0.3);
    expect(result[0].total).toBe(0.3);
  });

  test("no modifica las líneas recibidas", () => {
    const lines = [line({ id: "a" }), line({ id: "b" })];
    groupDisplayLines(lines, options);
    expect(lines[0].quantity).toBe(1);
  });
});
