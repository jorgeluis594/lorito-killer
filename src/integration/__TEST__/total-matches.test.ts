import { describe, expect, test } from "vitest";
import { sumLines, totalMatches } from "@/integration/use-cases/total-matches";

describe("totalMatches", () => {
  test("compara el total con la suma exacta de cantidad por precio, con cantidades decimales", () => {
    const lines = [
      { quantity: 6, unitPrice: "33.00" },
      { quantity: 16, unitPrice: "38.00" },
      { quantity: 4, unitPrice: "43.00" },
    ];
    expect(totalMatches(lines, "978.00")).toBe(true);
    expect(totalMatches(lines, "978.01")).toBe(false);

    const byWeight = [{ quantity: 0.5, unitPrice: "40.00" }, { quantity: 0.25, unitPrice: "10.00" }];
    expect(sumLines(byWeight).toFixed(2)).toBe("22.50");
    expect(totalMatches(byWeight, "22.50")).toBe(true);
  });

  test("no tiene error de punto flotante", () => {
    expect(totalMatches([{ quantity: 3, unitPrice: "0.10" }], "0.30")).toBe(true);
    expect(totalMatches([{ quantity: 0.1, unitPrice: "0.20" }, { quantity: 0.2, unitPrice: "0.10" }], "0.04")).toBe(true);
  });

  test("no redondea: una cantidad con cuatro decimales exige el total exacto", () => {
    expect(totalMatches([{ quantity: 0.3333, unitPrice: "10.00" }], "3.33")).toBe(false);
    expect(totalMatches([{ quantity: 0.3333, unitPrice: "10.00" }], "3.333")).toBe(true);
  });

  test("las líneas de total cero suman cero", () => {
    expect(totalMatches([{ quantity: 2, unitPrice: "0.00" }], "0.00")).toBe(true);
  });
});
