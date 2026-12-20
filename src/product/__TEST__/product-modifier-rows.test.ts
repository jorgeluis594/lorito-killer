import { describe, expect, test } from "vitest";
import {
  appendModifiers,
  buildAssignedRows,
  duplicateNameFlags,
  flagsFromRejection,
  moveAssignment,
  pickerCandidates,
  productNegativePriceRisk,
} from "@/product/use-cases/product-modifier-rows";
import type { CatalogModifierDto } from "@/modifier/use-cases/describe-modifier";

const modifier = (
  id: string,
  name: string,
  overrides: Partial<CatalogModifierDto> = {},
): CatalogModifierDto => ({
  id,
  name,
  kind: "single",
  cost: "1.00",
  minSelect: 0,
  maxSelect: 1,
  active: true,
  externalRef: null,
  managed: false,
  productCount: 0,
  updatedAt: "2026-01-01T00:00:00.000Z",
  options: [],
  ...overrides,
});

const catalog = [
  modifier("queso", "Extra queso", { cost: "3.00" }),
  modifier("punto", "Punto de cocción", {
    kind: "options",
    cost: null,
    minSelect: 1,
    maxSelect: 1,
  }),
  modifier("papas", "Sin papas", { cost: "-8.00" }),
  modifier("salsas-tienda", "Salsas", {
    externalRef: "ext-salsas",
    managed: true,
  }),
  modifier("salsas-erp", "salsas"),
  modifier("viejo", "Descontinuado", { active: false }),
];

describe("filas de la sección «Modificadores»", () => {
  test("las asignaciones gestionadas van primero, con candado, y las del ERP después en su orden", () => {
    const rows = buildAssignedRows(
      ["queso", "salsas-tienda", "punto"],
      catalog,
    );
    expect(rows.map((r) => [r.modifier.id, r.locked])).toEqual([
      ["salsas-tienda", true],
      ["queso", false],
      ["punto", false],
    ]);
  });

  test("ignora un id que ya no está en el catálogo", () => {
    expect(buildAssignedRows(["fantasma", "queso"], catalog)).toHaveLength(1);
  });

  test("las flechas mueven solo entre las del ERP y nunca cruzan las gestionadas", () => {
    const ids = ["salsas-tienda", "queso", "punto"];
    expect(moveAssignment(ids, catalog, "punto", -1)).toEqual([
      "salsas-tienda",
      "punto",
      "queso",
    ]);
    expect(moveAssignment(ids, catalog, "queso", -1)).toEqual(ids);
    expect(moveAssignment(ids, catalog, "salsas-tienda", 1)).toEqual(ids);
    expect(moveAssignment(ids, catalog, "punto", 1)).toEqual(ids);
  });

  test("agregar suma al final sin repetir", () => {
    expect(appendModifiers(["queso"], ["punto", "queso"])).toEqual([
      "queso",
      "punto",
    ]);
  });
});

describe("buscador de la ficha", () => {
  test("ofrece solo activos del ERP que el producto todavía no tiene", () => {
    const names = pickerCandidates(catalog, ["queso"]).map(
      (c) => c.modifier.id,
    );
    expect(names).toEqual(
      ["punto", "papas", "salsas-erp"].sort((a, b) => {
        const byName = (id: string) => catalog.find((m) => m.id === id)!.name;
        return byName(a).localeCompare(byName(b), "es");
      }),
    );
    expect(names).not.toContain("viejo");
    expect(names).not.toContain("salsas-tienda");
  });

  test("marca un nombre repetido con un gestionado, sin distinguir mayúsculas", () => {
    const candidate = pickerCandidates(catalog, ["salsas-tienda"]).find(
      (c) => c.modifier.id === "salsas-erp",
    );
    expect(candidate?.duplicateOf).toBe(
      "Este producto ya tiene un modificador llamado «salsas». Cambia el nombre de uno de los dos",
    );
  });

  test("filtra por texto", () => {
    expect(
      pickerCandidates(catalog, [], "COCC").map((c) => c.modifier.id),
    ).toEqual(["punto"]);
  });
});

describe("aviso de precio negativo", () => {
  test("avisa cuando un costo negativo deja el precio bajo cero", () => {
    const rows = buildAssignedRows(["papas"], catalog);
    expect(productNegativePriceRisk(5, rows)).toBe(true);
    expect(productNegativePriceRisk(10, rows)).toBe(false);
  });

  test("no cuenta un modificador inactivo", () => {
    const inactive = [
      modifier("x", "Inactivo", { cost: "-50.00", active: false }),
    ];
    expect(
      productNegativePriceRisk(5, buildAssignedRows(["x"], inactive)),
    ).toBe(false);
  });
});

describe("marcas tras rechazar el guardado", () => {
  test("ModifierUnavailable marca cada fila con el motivo", () => {
    expect(
      flagsFromRejection({
        type: "ModifierUnavailable",
        modifierIds: ["a", "b"],
        message: "Este modificador ya no se puede asignar",
      }),
    ).toEqual({
      a: "Este modificador ya no se puede asignar",
      b: "Este modificador ya no se puede asignar",
    });
  });

  test("otro rechazo no marca filas", () => {
    expect(flagsFromRejection({ type: "AuthError", message: "x" })).toEqual({});
  });
});

describe("nombres repetidos ya asignados", () => {
  test("marca las dos filas con el aviso", () => {
    const rows = buildAssignedRows(
      ["salsas-tienda", "salsas-erp", "queso"],
      catalog,
    );
    const flags = duplicateNameFlags(rows);
    expect(Object.keys(flags).sort()).toEqual(["salsas-erp", "salsas-tienda"]);
    expect(flags["salsas-erp"]).toBe(
      "Este producto ya tiene un modificador llamado «salsas». Cambia el nombre de uno de los dos",
    );
  });

  test("sin repetidos no marca nada", () => {
    expect(
      duplicateNameFlags(buildAssignedRows(["queso", "punto"], catalog)),
    ).toEqual({});
  });
});
