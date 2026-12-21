import { describe, expect, test } from "vitest";
import {
  alwaysIncludedLine,
  baseUnitPrice,
  lineFromSelection,
  mergeTableLine,
  plainLine,
  previewTableMerge,
} from "../use-cases/build-table-line";
import {
  priceSelection,
  stateToSelections,
  initialSelectorState,
  selectorReducer,
  modifiersForProduct,
} from "@/modifier/use-cases/sale-selector";
import {
  CATALOG,
  HAMBURGUESA,
} from "@/modifier/__TEST__/sale-selector-fixtures";

const burger = modifiersForProduct(CATALOG, "hamburguesa");

const chosen = (...optionIds: string[]) => {
  let state = initialSelectorState(burger);
  for (const optionId of optionIds) {
    const modifierId = burger.find((m) =>
      m.options.some((o) => o.id === optionId),
    )!.id;
    state = selectorReducer(
      burger,
      state,
      modifierId === "punto"
        ? { type: "choose", modifierId, optionId }
        : { type: "toggle", modifierId, optionId },
    );
  }
  return stateToSelections(burger, state);
};

const line = (selections: ReturnType<typeof chosen>, quantity = 1, notes = "") => {
  const priced = priceSelection(HAMBURGUESA, burger, selections);
  if (!priced.success) throw new Error("debería valorar");
  return lineFromSelection(HAMBURGUESA, priced.data, selections, quantity, notes);
};

const merge = (lines: ReturnType<typeof line>[], incoming: ReturnType<typeof line>, source: "selector" | "grid" = "selector") =>
  mergeTableLine(lines, incoming, { editingIndex: null, isDish: false, source });

describe("líneas del borrador de mesa con modificadores", () => {
  test("el borrador guarda el precio unitario final, la copia y las elecciones", () => {
    const item = line(chosen("bien-cocido", "queso-implicit", "aji"), 2, "sin cebolla");
    expect(item).toMatchObject({
      productPrice: 29.5,
      quantity: 2,
      notes: "sin cebolla",
    });
    expect(item.modifiers.map((m) => m.modifierName)).toEqual([
      "Punto de cocción",
      "Extra queso",
      "Salsas",
    ]);
    expect(item.selections).toHaveLength(3);
  });

  test("«Jugoso» crea otra línea", () => {
    const first = line(chosen("bien-cocido"));
    const result = merge([first], line(chosen("jugoso")));
    expect(result.lines).toHaveLength(2);
  });

  test("la misma elección de «Limonada» en otro orden se suma", () => {
    const first = line(chosen("jugoso", "mayonesa", "aji"));
    const second = line(chosen("aji", "jugoso", "mayonesa"), 2);
    const result = merge([first], second);
    expect(result.lines).toHaveLength(1);
    expect(result.lines[0].quantity).toBe(3);
  });

  test("con notas distintas el selector avisa antes de agregar", () => {
    const first = line(chosen("jugoso"), 1, "bien helada");
    const preview = previewTableMerge(
      [first],
      {
        productId: "hamburguesa",
        modifiersKey: first.modifiersKey,
        quantity: 1,
        notes: "sin hielo",
      },
      { editingIndex: null, isDish: false },
    );
    expect(preview.noteNotice).toEqual({
      existing: "bien helada",
      result: "bien helada · sin hielo",
    });
    expect(preview.noteTooLong).toBe(false);
  });

  test("una nota unida de más de 200 caracteres lo avisa y no fusiona", () => {
    const first = line(chosen("jugoso"), 1, "a".repeat(120));
    const preview = previewTableMerge(
      [first],
      {
        productId: "hamburguesa",
        modifiersKey: first.modifiersKey,
        quantity: 1,
        notes: "b".repeat(100),
      },
      { editingIndex: null, isDish: false },
    );
    expect(preview.noteTooLong).toBe(true);
  });

  test("sumar desde la grilla con + no cambia la nota existente", () => {
    const first = line(chosen("jugoso"), 1, "bien helada");
    const result = merge([first], line(chosen("jugoso"), 1, "otra"), "grid");
    expect(result.lines[0].notes).toBe("bien helada");
    expect(result.noteNotice).toBeNull();
  });

  test("los platos nunca se fusionan", () => {
    const first = line(chosen("jugoso"));
    const result = mergeTableLine([first], line(chosen("jugoso")), {
      editingIndex: null,
      isDish: true,
      source: "selector",
    });
    expect(result.lines).toHaveLength(2);
  });

  test("Actualizar línea reemplaza la línea editada", () => {
    const first = line(chosen("jugoso"));
    const edited = { ...line(chosen("bien-cocido", "queso-implicit")), quantity: 3 };
    const result = mergeTableLine([first], edited, {
      editingIndex: 0,
      isDish: false,
      source: "selector",
    });
    expect(result.lines).toHaveLength(1);
    expect(result.lines[0]).toMatchObject({ quantity: 3, productPrice: 28 });
  });

  test("un producto con solo «Siempre incluido» se agrega con un toque", () => {
    const cafe = { id: "para-llevar", name: "Café", price: 6 };
    const item = alwaysIncludedLine(cafe, modifiersForProduct(CATALOG, "para-llevar"));
    expect(item).toMatchObject({ productPrice: 6.5, quantity: 1 });
    expect(item?.modifiers.map((m) => m.modifierName)).toEqual(["Cubiertos"]);
  });

  test("el precio base se recupera restando los costos de la copia", () => {
    expect(baseUnitPrice(line(chosen("jugoso", "queso-implicit", "aji")))).toBe(25);
    expect(baseUnitPrice(plainLine({ id: "x", name: "Agua", price: 3 }))).toBe(3);
  });
});

describe("tipo de línea en el borrador", () => {
  test("una línea por peso guarda su unidad y un plato guarda que lo es", () => {
    const kilo = plainLine({ id: "lomo", name: "Lomo fino", price: 40, unit: "kg" });
    const plato = plainLine({ id: "plato", name: "Plato del día", price: 18, isDish: true });
    expect(kilo.unit).toBe("kg");
    expect(plato.isDish).toBe(true);
    // Sin el dato (borrador viejo) no se inventa.
    expect(plainLine({ id: "a", name: "Agua", price: 3 }).unit).toBeUndefined();
  });
});
