import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import SaleLineModifiers from "@/modifier/components/sale-line-modifiers";
import type { OrderItemModifierSnapshot } from "@/order/types";

const snapshot = (
  overrides: Partial<OrderItemModifierSnapshot>,
): OrderItemModifierSnapshot => ({
  modifierId: "mod",
  optionId: "opt",
  modifierName: "Modificador",
  optionName: null,
  quantity: 1,
  cost: 0,
  modifierExternalRef: null,
  optionExternalRef: null,
  sortOrder: 0,
  ...overrides,
});

const modifiers = [
  snapshot({
    modifierId: "punto",
    modifierName: "Punto de cocción",
    optionName: "Bien cocido",
    sortOrder: 0,
  }),
  snapshot({
    modifierId: "queso",
    modifierName: "Extra queso",
    quantity: 2,
    cost: 3,
    sortOrder: 1,
  }),
  snapshot({
    modifierId: "salsas",
    optionId: "mayonesa",
    modifierName: "Salsas",
    optionName: "Mayonesa",
    sortOrder: 2,
  }),
  snapshot({
    modifierId: "salsas",
    optionId: "aji",
    modifierName: "Salsas",
    optionName: "Ají",
    sortOrder: 3,
  }),
  snapshot({
    modifierId: "papas",
    modifierName: "Sin papas",
    cost: -2,
    sortOrder: 4,
  }),
];

const text = (html: string) =>
  html.replace(/<[^>]+>/g, "|").replace(/\u00a0/g, " ");

const rows = (element: React.ReactElement) =>
  renderToStaticMarkup(element)
    .split("</li>")
    .filter((part) => part.includes("<li"))
    .map((part) =>
      text(part.slice(part.indexOf("<li")))
        .split("|")
        .filter(Boolean)
        .join(" | "),
    );

describe("SaleLineModifiers", () => {
  test("muestra las sublíneas en el orden de la ficha y el costo solo en CATALOG", () => {
    expect(
      rows(<SaleLineModifiers modifiers={modifiers} priceSource="catalog" />),
    ).toEqual([
      "· Punto de cocción: Bien cocido",
      "· Extra queso ×2 | + S/ 6.00",
      "· Salsas: Mayonesa, Ají",
      "· Sin papas | − S/ 2.00",
    ]);
  });

  test("en una línea PROVIDED no muestra ningún costo", () => {
    expect(
      rows(<SaleLineModifiers modifiers={modifiers} priceSource="provided" />),
    ).toEqual([
      "· Punto de cocción: Bien cocido",
      "· Extra queso ×2",
      "· Salsas: Mayonesa, Ají",
      "· Sin papas",
    ]);
  });

  test("un costo de cero no se muestra y la nota va como Obs", () => {
    const element = (
      <SaleLineModifiers
        modifiers={[modifiers[0]]}
        priceSource="catalog"
        notes="sin cebolla"
      />
    );

    expect(rows(element)).toEqual(["· Punto de cocción: Bien cocido"]);
    expect(renderToStaticMarkup(element)).toContain("Obs: sin cebolla");
  });

  test("sin modificadores ni nota no dibuja nada", () => {
    expect(renderToStaticMarkup(<SaleLineModifiers modifiers={[]} />)).toBe("");
  });
});
