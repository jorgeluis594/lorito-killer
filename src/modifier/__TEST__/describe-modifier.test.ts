import { Prisma } from "@prisma/client";
import { describe, expect, test } from "vitest";
import {
  describeChoiceSummary,
  describeProductCount,
  filterCatalog,
  managedBadgeText,
  managedPanelNotice,
  describeCostSummary,
  describeOptionNames,
  formatSignedCost,
  toCatalogModifierDto,
  type CatalogModifierDto,
} from "@/modifier/use-cases/describe-modifier";
import type { CatalogModifier } from "@/modifier/types";

const dto = (
  overrides: Partial<CatalogModifierDto> = {},
): CatalogModifierDto => ({
  id: "mod-1",
  name: "Modificador",
  kind: "options",
  cost: null,
  minSelect: 0,
  maxSelect: null,
  active: true,
  externalRef: null,
  managed: false,
  productCount: 0,
  updatedAt: "2026-01-01T00:00:00.000Z",
  options: [],
  ...overrides,
});

const option = (name: string, cost: string, active = true) => ({
  id: name,
  name,
  cost,
  active,
  sortOrder: 0,
});

const plain = (text: string) => text.replace(/\u00a0/g, " ");

describe("resumen del catálogo de modificadores", () => {
  test("lista costo único y opciones con su resumen de elección", () => {
    const extraQueso = dto({
      name: "Extra queso",
      kind: "single",
      cost: "3.00",
    });
    const salsas = dto({
      name: "Salsas",
      maxSelect: 2,
      options: [option("Mayonesa", "1.00"), option("Ají", "1.50")],
    });

    expect(plain(describeCostSummary(extraQueso))).toBe("+ S/ 3.00");
    expect(describeChoiceSummary(extraQueso)).toBe("Opcional");
    expect(plain(describeCostSummary(salsas))).toBe(
      "2 opciones: S/ 1.00 a S/ 1.50",
    );
    expect(describeChoiceSummary(salsas)).toBe("Opcional · hasta 2");
  });

  test("el signo va en el monto: positivo con +, negativo con −, cero sin signo", () => {
    expect(plain(formatSignedCost("3"))).toBe("+ S/ 3.00");
    expect(plain(formatSignedCost("-2"))).toBe("− S/ 2.00");
    expect(plain(formatSignedCost("0.00"))).toBe("S/ 0.00");
  });

  test("un costo único «Siempre incluido» lo dice en la elección", () => {
    expect(
      describeChoiceSummary(
        dto({ kind: "single", cost: "1.00", minSelect: 1, maxSelect: 1 }),
      ),
    ).toBe("Siempre incluido");
  });

  test("resume la elección de un modificador con opciones", () => {
    expect(describeChoiceSummary(dto({ minSelect: 1, maxSelect: 1 }))).toBe(
      "Obligatorio · elige 1",
    );
    expect(describeChoiceSummary(dto({ minSelect: 0, maxSelect: null }))).toBe(
      "Opcional · sin límite",
    );
    expect(describeChoiceSummary(dto({ minSelect: 2, maxSelect: 3 }))).toBe(
      "Obligatorio · elige de 2 a 3",
    );
    expect(describeChoiceSummary(dto({ minSelect: 1, maxSelect: null }))).toBe(
      "Obligatorio · elige al menos 1",
    );
  });

  test("solo cuenta y muestra las opciones activas", () => {
    const m = dto({
      options: [
        option("Jugoso", "0.00"),
        option("Término medio", "0.00"),
        option("Bien cocido", "0.00", false),
      ],
    });
    expect(plain(describeCostSummary(m))).toBe("2 opciones: S/ 0.00");
    expect(describeOptionNames(m)).toBe("Opciones: Jugoso, Término medio");
  });

  test("convierte la fila del catálogo en un objeto plano para el cliente", () => {
    const row: CatalogModifier = {
      id: "mod-1",
      name: "Extra queso",
      minSelect: 0,
      maxSelect: 1,
      active: true,
      sortOrder: 0,
      externalRef: "ext-queso",
      productCount: 4,
      updatedAt: new Date("2026-03-01T10:00:00.000Z"),
      options: [
        {
          id: "o1",
          name: "Extra queso",
          cost: new Prisma.Decimal("3"),
          implicit: true,
          active: true,
          sortOrder: 0,
          externalRef: null,
        },
      ],
    };
    const result = toCatalogModifierDto(row);
    expect(result).toMatchObject({
      kind: "single",
      cost: "3.00",
      managed: true,
      productCount: 4,
      updatedAt: "2026-03-01T10:00:00.000Z",
      options: [],
    });
    expect(JSON.parse(JSON.stringify(result))).toEqual(result);
  });
});

describe("filtros y textos del catálogo", () => {
  const rows = [
    dto({ id: "a", name: "Salsas", active: true }),
    dto({ id: "b", name: "Extra queso", active: false }),
    dto({ id: "c", name: "Punto de cocción", managed: true, externalRef: "x" }),
  ];
  const filters = { query: "", status: "active", origin: "all" } as const;

  test("por defecto solo los activos, en orden alfabético", () => {
    expect(filterCatalog(rows, filters).map((m) => m.id)).toEqual(["c", "a"]);
  });

  test("filtra por estado, origen y nombre sin distinguir mayúsculas", () => {
    expect(
      filterCatalog(rows, { ...filters, status: "inactive" }).map((m) => m.id),
    ).toEqual(["b"]);
    expect(filterCatalog(rows, { ...filters, status: "all" })).toHaveLength(3);
    expect(
      filterCatalog(rows, { ...filters, origin: "integration" }).map(
        (m) => m.id,
      ),
    ).toEqual(["c"]);
    expect(
      filterCatalog(rows, { ...filters, origin: "erp" }).map((m) => m.id),
    ).toEqual(["a"]);
    expect(
      filterCatalog(rows, { ...filters, status: "all", query: "QUESO" }).map(
        (m) => m.id,
      ),
    ).toEqual(["b"]);
  });

  test("la insignia y el aviso nombran la integración configurada o no la nombran", () => {
    expect(managedBadgeText("Tienda Web")).toBe("Gestionado por Tienda Web");
    expect(managedBadgeText(" ")).toBe("Lo administra una integración externa");
    expect(managedPanelNotice("Tienda Web")).toBe(
      "Este modificador lo administra Tienda Web. Los cambios se hacen en esa aplicación",
    );
    expect(managedPanelNotice(null)).toBe(
      "Este modificador lo administra una integración externa. Los cambios se hacen en esa aplicación",
    );
  });

  test("cuenta productos en singular y plural", () => {
    expect(describeProductCount(0)).toBe("En 0 productos");
    expect(describeProductCount(1)).toBe("En 1 producto");
    expect(describeProductCount(4)).toBe("En 4 productos");
  });
});
