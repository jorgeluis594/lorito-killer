import { describe, expect, test } from "vitest";
import { negativePriceRisk } from "@/modifier/use-cases/negative-price-risk";

const cost = (value: string) => ({ active: true, cost: value });

describe("negativePriceRisk", () => {
  test("avisa cuando los costos negativos elegibles dejan el precio bajo cero", () => {
    expect(
      negativePriceRisk("5.00", [
        { active: true, maxSelect: 1, options: [cost("-8.00")] },
      ]),
    ).toBe(true);
    expect(
      negativePriceRisk("5.00", [
        { active: true, maxSelect: 1, options: [cost("-3.00")] },
        { active: true, maxSelect: 1, options: [cost("-3.00")] },
      ]),
    ).toBe(true);
  });

  test("no avisa cuando el costo negativo no alcanza el precio", () => {
    expect(
      negativePriceRisk("25.00", [
        { active: true, maxSelect: 1, options: [cost("-2.00")] },
      ]),
    ).toBe(false);
    expect(negativePriceRisk("5.00", [])).toBe(false);
    expect(
      negativePriceRisk("5.00", [
        { active: true, maxSelect: 1, options: [cost("-5.00")] },
      ]),
    ).toBe(false);
  });

  test("solo suma los más negativos hasta el máximo de opciones", () => {
    const options = [cost("-4.00"), cost("-3.00"), cost("-2.00")];
    expect(negativePriceRisk("6.00", [{ active: true, maxSelect: 1, options }])).toBe(false);
    expect(negativePriceRisk("6.00", [{ active: true, maxSelect: 2, options }])).toBe(true);
    expect(negativePriceRisk("6.00", [{ active: true, maxSelect: null, options }])).toBe(true);
  });

  test("ignora los modificadores y opciones inactivos y los costos positivos", () => {
    expect(
      negativePriceRisk("5.00", [
        { active: false, maxSelect: 1, options: [cost("-20.00")] },
        {
          active: true,
          maxSelect: 2,
          options: [{ active: false, cost: "-20.00" }, cost("3.00")],
        },
      ]),
    ).toBe(false);
  });
});
