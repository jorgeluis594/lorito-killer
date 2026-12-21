import { describe, expect, test } from "vitest";
import { resolveProvidedSelections } from "@/modifier/use-cases/resolve-provided-selections";
import { managedModifier, option } from "@/modifier/__TEST__/helpers";

const sauces = managedModifier({
  id: "m-sauces",
  name: "Salsas",
  externalRef: "mod-salsas",
  options: [
    option({ id: "o-mayo", name: "Mayonesa", cost: "1.00", externalRef: "opc-1" }),
    option({ id: "o-chili", name: "Ají", cost: "1.50", externalRef: "opc-2", sortOrder: 1 }),
  ],
});
const cooking = managedModifier({
  id: "m-cooking",
  name: "Punto de cocción",
  externalRef: "mod-coccion",
  options: [
    option({ id: "o-juicy", name: "Jugoso", cost: 0, externalRef: "opc-1" }),
    option({ id: "o-well", name: "Bien cocido", cost: 0, externalRef: "opc-2" }),
  ],
});
const cheese = managedModifier({
  id: "m-cheese",
  name: "Extra queso",
  externalRef: "mod-extra-queso",
  options: [
    option({ id: "o-cheese", name: "Extra queso", cost: "3.00", implicit: true }),
  ],
});
const managed = [sauces, cooking, cheese];

describe("resolveProvidedSelections", () => {
  test("la misma referenciaExterna de opción puede existir en dos modificadores y cada línea resuelve la de su modificador", () => {
    const result = resolveProvidedSelections(
      [
        {
          index: 0,
          selections: [
            { modificadorReferencia: "mod-salsas", opcionReferencia: "opc-1", cantidad: 1 },
            { modificadorReferencia: "mod-coccion", opcionReferencia: "opc-1", cantidad: 1 },
          ],
        },
      ],
      managed,
    );
    if (!result.success) throw new Error("se esperaba éxito");

    expect(result.lines[0].modifiers.map((m) => m.optionName)).toEqual([
      "Mayonesa",
      "Jugoso",
    ]);
    expect(result.lines[0].modifiers.map((m) => m.optionExternalRef)).toEqual([
      "opc-1",
      "opc-1",
    ]);
    expect(result.lines[0].modifiersKey).toBe("o-juicy:1|o-mayo:1");
  });

  test("copia nombre, costo y referencias; la opción implícita no tiene nombre", () => {
    const result = resolveProvidedSelections(
      [
        {
          index: 0,
          selections: [{ modificadorReferencia: "mod-extra-queso", cantidad: 2 }],
        },
      ],
      managed,
    );
    if (!result.success) throw new Error("se esperaba éxito");
    expect(result.lines[0].modifiers).toEqual([
      {
        modifierId: "m-cheese",
        optionId: "o-cheese",
        modifierName: "Extra queso",
        optionName: null,
        quantity: 2,
        cost: 3,
        modifierExternalRef: "mod-extra-queso",
        optionExternalRef: null,
        sortOrder: 0,
      },
    ]);
  });

  test("una línea sin modificadores tiene huella vacía", () => {
    const result = resolveProvidedSelections([{ index: 0, selections: [] }], managed);
    expect(result).toEqual({
      success: true,
      lines: [{ index: 0, modifiersKey: "", modifiers: [] }],
    });
  });

  test("un modificador u opción inactivo en una línea nueva responde MODIFICADOR_INACTIVO / OPCION_INACTIVA, y se acepta en una línea que ya lo tenía", () => {
    const inactiveModifier = { ...cheese, active: false };
    const inactiveOption = {
      ...sauces,
      options: [{ ...sauces.options[1], active: false }, sauces.options[0]],
    };
    const selections = [
      { modificadorReferencia: "mod-extra-queso", cantidad: 1 },
      { modificadorReferencia: "mod-salsas", opcionReferencia: "opc-2", cantidad: 1 },
    ];

    const fresh = resolveProvidedSelections(
      [{ index: 1, selections }],
      [inactiveModifier, inactiveOption],
    );
    expect(fresh).toEqual({
      success: false,
      errors: [
        {
          code: "MODIFICADOR_INACTIVO",
          campo: "lineas[1].modificadores[0].modificadorReferencia",
          valor: "mod-extra-queso",
        },
        {
          code: "OPCION_INACTIVA",
          campo: "lineas[1].modificadores[1].opcionReferencia",
          valor: "opc-2",
        },
      ],
    });

    const existing = resolveProvidedSelections(
      [
        {
          index: 1,
          selections,
          existing: [
            { modifierId: "m-cheese", optionId: "o-cheese" },
            { modifierId: "m-sauces", optionId: "o-chili" },
          ],
        },
      ],
      [inactiveModifier, inactiveOption],
    );
    expect(existing.success).toBe(true);
  });

  test("lo que ya tenía otra línea no habilita lo inactivo en una línea nueva", () => {
    const inactive = { ...cheese, active: false };
    const result = resolveProvidedSelections(
      [
        {
          index: 0,
          selections: [{ modificadorReferencia: "mod-extra-queso", cantidad: 1 }],
          existing: [{ modifierId: "otro", optionId: "otro" }],
        },
      ],
      [inactive],
    );
    expect(result.success).toBe(false);
  });

  test("informa juntas todas las referencias con problema con su campo", () => {
    const result = resolveProvidedSelections(
      [
        {
          index: 0,
          selections: [
            { modificadorReferencia: "mod-fantasma", cantidad: 1 },
            { modificadorReferencia: "mod-salsas", opcionReferencia: "opc-77", cantidad: 1 },
            { modificadorReferencia: "mod-coccion", cantidad: 1 },
            { modificadorReferencia: "mod-extra-queso", opcionReferencia: "opc-1", cantidad: 1 },
          ],
        },
      ],
      managed,
    );
    expect(result).toEqual({
      success: false,
      errors: [
        {
          code: "MODIFICADOR_DESCONOCIDO",
          campo: "lineas[0].modificadores[0].modificadorReferencia",
          valor: "mod-fantasma",
        },
        {
          code: "OPCION_DESCONOCIDA",
          campo: "lineas[0].modificadores[1].opcionReferencia",
          valor: "opc-77",
        },
        {
          code: "OPCION_REQUERIDA",
          campo: "lineas[0].modificadores[2].opcionReferencia",
          valor: undefined,
        },
        {
          code: "OPCION_NO_APLICA",
          campo: "lineas[0].modificadores[3].opcionReferencia",
          valor: "opc-1",
        },
      ],
    });
  });

  test("no valida asignación al producto ni mínimos ni máximos", () => {
    const strict = { ...sauces, minSelect: 2, maxSelect: 1 };
    const result = resolveProvidedSelections(
      [
        {
          index: 0,
          selections: [
            { modificadorReferencia: "mod-salsas", opcionReferencia: "opc-1", cantidad: 1 },
            { modificadorReferencia: "mod-salsas", opcionReferencia: "opc-2", cantidad: 1 },
          ],
        },
      ],
      [strict],
    );
    expect(result.success).toBe(true);
  });

  test("la misma opción repetida en una línea suma su cantidad", () => {
    const result = resolveProvidedSelections(
      [
        {
          index: 0,
          selections: [
            { modificadorReferencia: "mod-extra-queso", cantidad: 1 },
            { modificadorReferencia: "mod-extra-queso", cantidad: 2 },
          ],
        },
      ],
      managed,
    );
    if (!result.success) throw new Error("se esperaba éxito");
    expect(result.lines[0].modifiers).toHaveLength(1);
    expect(result.lines[0].modifiers[0].quantity).toBe(3);
    expect(result.lines[0].modifiersKey).toBe("o-cheese:3");
  });
});
