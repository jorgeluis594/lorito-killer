import { describe, expect, test } from "vitest";
import { lineSubtotal, sumLines, totalMatches } from "@/integration/use-cases/total-matches";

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

  test("cada línea se redondea a 2 decimales (mitad hacia arriba) y el total es la suma de esos subtotales", () => {
    // 0.3333 × 10.00 = 3.333 → 3.33
    expect(lineSubtotal({ quantity: 0.3333, unitPrice: "10.00" }).toFixed(2)).toBe("3.33");
    expect(totalMatches([{ quantity: 0.3333, unitPrice: "10.00" }], "3.33")).toBe(true);
    expect(totalMatches([{ quantity: 0.3333, unitPrice: "10.00" }], "3.333")).toBe(false);
    // 0.125 × 10.00 = 1.25; 0.1005 × 10.00 = 1.005 → 1.01 (mitad hacia arriba)
    expect(lineSubtotal({ quantity: 0.1005, unitPrice: "10.00" }).toFixed(2)).toBe("1.01");
  });

  test("no suma primero y redondea después: la suma de los redondeados puede diferir del redondeo de la suma", () => {
    const lines = [
      { quantity: 0.333, unitPrice: "1.00" },
      { quantity: 0.333, unitPrice: "1.00" },
      { quantity: 0.333, unitPrice: "1.00" },
    ];
    // exacto: 0.999 → 1.00; por línea: 0.33 × 3 = 0.99
    expect(totalMatches(lines, "0.99")).toBe(true);
    expect(totalMatches(lines, "1.00")).toBe(false);
  });

  test("las líneas de total cero suman cero", () => {
    expect(totalMatches([{ quantity: 2, unitPrice: "0.00" }], "0.00")).toBe(true);
  });
});
