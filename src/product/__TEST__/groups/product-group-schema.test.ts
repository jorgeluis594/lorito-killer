import { describe, expect, test } from "vitest";
import { randomUUID } from "node:crypto";
import {
  ProductGroupOptionsSchema,
  SaveProductGroupSchema,
} from "@/product/groups/schema";

const option = (n: number, values = 1) => ({
  id: randomUUID(),
  name: `Opción ${n}`,
  values: Array.from({ length: values }, (_, i) => ({
    id: randomUUID(),
    name: `V${i}`,
  })),
});

const variant = (price = 10) => ({
  kind: "new" as const,
  productId: randomUUID(),
  valueIds: [randomUUID()],
  sku: null,
  price,
  purchasePrice: null,
  hidden: false,
  initialStock: 0,
});

const valid = () => ({
  groupId: randomUUID(),
  name: "Adidas F50 Club",
  description: "",
  categoryIds: [],
  options: [option(1, 2)],
  variants: [variant()],
  deletedProductIds: [],
});

describe("esquema de grupo de productos", () => {
  test("rechaza más de 3 opciones, 30 valores o 100 variantes", () => {
    expect(SaveProductGroupSchema.safeParse(valid()).success).toBe(true);
    expect(
      SaveProductGroupSchema.safeParse({
        ...valid(),
        options: [1, 2, 3, 4].map((n) => option(n)),
      }).success,
    ).toBe(false);
    expect(
      SaveProductGroupSchema.safeParse({ ...valid(), options: [option(1, 31)] })
        .success,
    ).toBe(false);
    expect(
      SaveProductGroupSchema.safeParse({
        ...valid(),
        variants: Array.from({ length: 101 }, () => variant()),
      }).success,
    ).toBe(false);
    expect(
      SaveProductGroupSchema.safeParse({
        ...valid(),
        variants: Array.from({ length: 100 }, () => variant()),
      }).success,
    ).toBe(true);
  });

  test("rechaza un precio con tres decimales en lugar de redondearlo", () => {
    expect(
      SaveProductGroupSchema.safeParse({
        ...valid(),
        variants: [variant(10.005)],
      }).success,
    ).toBe(false);
    expect(
      SaveProductGroupSchema.safeParse({
        ...valid(),
        variants: [variant(189.9)],
      }).success,
    ).toBe(true);
    expect(
      SaveProductGroupSchema.safeParse({ ...valid(), variants: [variant(0)] })
        .success,
    ).toBe(false);
  });

  test("rechaza opciones guardadas con una forma desconocida", () => {
    expect(ProductGroupOptionsSchema.safeParse([option(1)]).success).toBe(true);
    expect(
      ProductGroupOptionsSchema.safeParse({ Color: ["Rojo"] }).success,
    ).toBe(false);
    expect(
      ProductGroupOptionsSchema.safeParse([{ id: randomUUID(), name: "Color" }])
        .success,
    ).toBe(false);
    expect(ProductGroupOptionsSchema.safeParse([]).success).toBe(false);
    expect(
      ProductGroupOptionsSchema.safeParse([
        {
          id: randomUUID(),
          name: "",
          values: [{ id: randomUUID(), name: "x" }],
        },
      ]).success,
    ).toBe(false);
  });
});
