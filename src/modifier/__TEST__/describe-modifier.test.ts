import { Prisma } from "@prisma/client";
import { describe, expect, test } from "vitest";
import {
  describeChoiceSummary,
  describeCostSummary,
  describeOptionNames,
  formatSignedCost,
  toCatalogModifierDto,
  type CatalogModifierDto,
} from "@/modifier/use-cases/describe-modifier";
import type { CatalogModifier } from "@/modifier/types";

const dto = (overrides: Partial<CatalogModifierDto> = {}): CatalogModifierDto => ({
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
    const extraQueso = dto({ name: "Extra queso", kind: "single", cost: "3.00" });
    const salsas = dto({
      name: "Salsas",
      maxSelect: 2,
      options: [option("Mayonesa", "1.00"), option("Ají", "1.50")],
    });

    expect(plain(describeCostSummary(extraQueso))).toBe("+ S/ 3.00");
    expect(describeChoiceSummary(extraQueso)).toBe("Opcional");
    expect(plain(describeCostSummary(salsas))).toBe("2 opciones: S/ 1.00 a S/ 1.50");
    expect(describeChoiceSummary(salsas)).toBe("Opcional · hasta 2");
  });

  test("el signo va en el monto: positivo con +, negativo con −, cero sin signo", () => {
    expect(plain(formatSignedCost("3"))).toBe("+ S/ 3.00");
    expect(plain(formatSignedCost("-2"))).toBe("− S/ 2.00");
    expect(plain(formatSignedCost("0.00"))).toBe("S/ 0.00");
  });

  test("un costo único «Siempre incluido» lo dice en la elección", () => {
    expect(
      describeChoiceSummary(dto({ kind: "single", cost: "1.00", minSelect: 1, maxSelect: 1 })),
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
