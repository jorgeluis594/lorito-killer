import { describe, expect, test } from "vitest";
import {
  buildSaleCatalog,
  type SaleCatalogRow,
} from "@/modifier/use-cases/build-sale-catalog";

const salsas = {
  id: "salsas",
  name: "Salsas",
  minSelect: 0,
  maxSelect: 2,
  options: [
    { id: "mayo", name: "Mayonesa", cost: { toNumber: () => 1 }, implicit: false, sortOrder: 0 },
  ],
};
const cubiertos = {
  id: "cubiertos",
  name: "Cubiertos",
  minSelect: 1,
  maxSelect: 1,
  options: [
    { id: "cub", name: "Cubiertos", cost: 0.5, implicit: true, sortOrder: 0 },
  ],
};

describe("buildSaleCatalog", () => {
  test("cada modificador viaja una vez aunque esté en varios productos", () => {
    const rows: SaleCatalogRow[] = [
      { productId: "p1", modifier: salsas },
      { productId: "p2", modifier: salsas },
    ];
    const catalog = buildSaleCatalog(rows);
    expect(Object.keys(catalog.modifiers)).toEqual(["salsas"]);
    expect(catalog.products.p1.modifierIds).toEqual(["salsas"]);
    expect(catalog.products.p2.modifierIds).toEqual(["salsas"]);
    expect(catalog.modifiers.salsas.options[0].cost).toBe(1);
  });

  test("needsSelector es falso si todos son «Siempre incluido»", () => {
    const catalog = buildSaleCatalog([
      { productId: "p1", modifier: cubiertos },
      { productId: "p2", modifier: cubiertos },
      { productId: "p2", modifier: salsas },
    ]);
    expect(catalog.products.p1.needsSelector).toBe(false);
    expect(catalog.products.p2.needsSelector).toBe(true);
    expect(catalog.products.p2.modifierIds).toEqual(["cubiertos", "salsas"]);
  });
});
