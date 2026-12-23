import { describe, expect, test } from "vitest";
import { summarizeVariants } from "@/product/groups/use-cases/group-summary";

const variant = (
  price: number,
  purchasePrice: number,
  stock: number,
  hidden = false,
) => ({ price, purchasePrice, stock, hidden });

describe("summarizeVariants", () => {
  test("suma el stock, cuenta las variantes en cero y toma el precio más bajo", () => {
    const summary = summarizeVariants([
      variant(189, 100, 3),
      variant(199, 100, 0),
      variant(189, 90, 1),
      variant(209, 100, 0),
    ]);
    expect(summary).toMatchObject({
      count: 4,
      stock: 4,
      outOfStock: 2,
      minPrice: 189,
      maxPrice: 209,
      minPurchasePrice: 90,
      maxPurchasePrice: 100,
      hidden: false,
    });
  });

  test("con todas las variantes en cero lo informa", () => {
    const summary = summarizeVariants([variant(10, 5, 0), variant(10, 5, 0)]);
    expect(summary.stock).toBe(0);
    expect(summary.outOfStock).toBe(summary.count);
  });

  test("el grupo está oculto solo si todas sus variantes lo están", () => {
    expect(
      summarizeVariants([variant(1, 1, 1, true), variant(1, 1, 1)]).hidden,
    ).toBe(false);
    expect(
      summarizeVariants([variant(1, 1, 1, true), variant(1, 1, 1, true)])
        .hidden,
    ).toBe(true);
  });
});
