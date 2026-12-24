import { describe, expect, test } from "vitest";
import {
  alwaysIncludedSelections,
  describeChoice,
  groupControl,
  initialSelectorState,
  modifiersForProduct,
  priceSelection,
  primaryActionLabel,
  productEntry,
  productNeedsSelector,
  selectorReducer,
  selectionsFromSnapshot,
  selectorTotals,
  stateToSelections,
  validateSelectorState,
  type SaleModifierView,
  type SelectorAction,
  type SelectorState,
} from "@/modifier/use-cases/sale-selector";
import { mergeSaleLine } from "@/modifier/use-cases/merge-sale-line";
import {
  CATALOG,
  CUBIERTOS,
  EXTRA_KILO,
  HAMBURGUESA,
  PUNTO,
  QUESO,
  SALSAS,
  SALSA_UNICA,
} from "./sale-selector-fixtures";

const apply = (
  modifiers: SaleModifierView[],
  actions: SelectorAction[],
  start: SelectorState = initialSelectorState(modifiers),
) => actions.reduce((state, action) => selectorReducer(modifiers, state, action), start);

const burger = modifiersForProduct(CATALOG, "hamburguesa");

describe("sale-selector", () => {
  test("lista los modificadores del producto en el orden de la ficha", () => {
    expect(burger.map((m) => m.id)).toEqual(["punto", "queso", "salsas"]);
    expect(modifiersForProduct(CATALOG, "sin-modificadores")).toEqual([]);
  });

  test("un producto sin modificadores nunca queda bloqueado por el catálogo", () => {
    // Cargando, el toque espera; si el catálogo falla se agrega como hoy.
    expect(productEntry("loading", CATALOG, "sin-modificadores")).toBe("wait");
    expect(productEntry("error", CATALOG, "sin-modificadores")).toBe("plain");
    expect(productEntry("error", CATALOG, "hamburguesa")).toBe("plain");
    expect(productEntry("ready", CATALOG, "sin-modificadores")).toBe("plain");
    expect(productEntry("ready", CATALOG, "hamburguesa")).toBe("selector");
    expect(productEntry("ready", CATALOG, "para-llevar")).toBe("direct");
  });

  test("un producto con solo «Siempre incluido» no abre el selector", () => {
    expect(productNeedsSelector(CATALOG, "para-llevar")).toBe(false);
    expect(productNeedsSelector(CATALOG, "hamburguesa")).toBe(true);
    expect(productNeedsSelector(CATALOG, "sin-modificadores")).toBe(false);
  });

  test("un modificador Siempre incluido es obligatorio y suma su costo", () => {
    const modifiers = modifiersForProduct(CATALOG, "para-llevar");
    expect(groupControl(CUBIERTOS)).toBe("always");
    const selections = alwaysIncludedSelections(modifiers);
    expect(selections).toEqual([{ modifierId: "cubiertos", quantity: 1 }]);

    const priced = priceSelection(
      { id: "para-llevar", name: "Café", price: 6 },
      modifiers,
      selections,
    );
    expect(priced).toMatchObject({
      success: true,
      data: { productPrice: 6.5, basePrice: 6 },
    });
  });

  test("Siempre incluido no se puede quitar", () => {
    const modifiers = [CUBIERTOS];
    const state = apply(modifiers, [
      { type: "toggle", modifierId: "cubiertos", optionId: "cubiertos-implicit" },
    ]);
    expect(state.cubiertos).toEqual({ "cubiertos-implicit": 1 });
  });

  test("describe la elección de cada grupo", () => {
    expect(describeChoice(PUNTO)).toBe("Obligatorio · elige 1");
    expect(describeChoice(SALSAS)).toBe("Opcional · hasta 2");
    expect(describeChoice(CUBIERTOS)).toBe("Siempre incluido");
    expect(describeChoice(QUESO)).toBe("Opcional");
    expect(describeChoice({ ...SALSAS, maxSelect: null })).toBe(
      "Opcional · sin límite",
    );
  });

  test("un obligatorio sin elegir marca el grupo con «Elige 1 opción»", () => {
    expect(validateSelectorState(burger, initialSelectorState(burger))).toEqual({
      punto: "Elige 1 opción",
    });
    const state = apply(burger, [
      { type: "choose", modifierId: "punto", optionId: "jugoso" },
    ]);
    expect(validateSelectorState(burger, state)).toEqual({});
    expect(
      validateSelectorState([{ ...SALSAS, minSelect: 2 }], { salsas: {} }),
    ).toEqual({ salsas: "Elige 2 opciones" });
  });

  test("las casillas respetan el máximo y el contador llega a 10", () => {
    const modifiers = [SALSAS];
    let state = apply(modifiers, [
      { type: "toggle", modifierId: "salsas", optionId: "mayonesa" },
      { type: "toggle", modifierId: "salsas", optionId: "aji" },
      { type: "toggle", modifierId: "salsas", optionId: "ketchup" },
    ]);
    expect(Object.keys(state.salsas)).toEqual(["mayonesa", "aji"]);

    state = apply(
      modifiers,
      [{ type: "quantity", modifierId: "salsas", optionId: "aji", quantity: 14 }],
      state,
    );
    expect(state.salsas.aji).toBe(10);
    state = apply(
      modifiers,
      [{ type: "quantity", modifierId: "salsas", optionId: "aji", quantity: 0 }],
      state,
    );
    expect(state.salsas.aji).toBe(1);
  });

  test("una elección única opcional ofrece Ninguna: marcarla quita la salsa", () => {
    const modifiers = [SALSA_UNICA];
    expect(groupControl(SALSA_UNICA)).toBe("radio");
    let state = apply(modifiers, [
      { type: "choose", modifierId: "salsa-unica", optionId: "rocoto" },
    ]);
    expect(stateToSelections(modifiers, state)).toEqual([
      { modifierId: "salsa-unica", optionId: "rocoto", quantity: 1 },
    ]);
    state = apply(
      modifiers,
      [{ type: "choose", modifierId: "salsa-unica", optionId: null }],
      state,
    );
    expect(stateToSelections(modifiers, state)).toEqual([]);
  });

  test("agrega 2 hamburguesas con queso y ají a S/ 59.00", () => {
    const state = apply(burger, [
      { type: "choose", modifierId: "punto", optionId: "bien-cocido" },
      { type: "toggle", modifierId: "queso", optionId: "queso-implicit" },
      { type: "toggle", modifierId: "salsas", optionId: "aji" },
    ]);
    const totals = selectorTotals(25, burger, state, 2);
    expect(totals).toEqual({ unitPrice: 29.5, total: 59 });
    expect(
      primaryActionLabel({
        editing: false,
        byWeight: false,
        quantity: 2,
        formattedTotal: "S/ 59.00",
      }),
    ).toBe("Agregar 2 · S/ 59.00");
    expect(
      primaryActionLabel({
        editing: false,
        byWeight: false,
        quantity: 1,
        formattedTotal: "S/ 29.50",
      }),
    ).toBe("Agregar · S/ 29.50");
    expect(
      primaryActionLabel({
        editing: true,
        byWeight: false,
        quantity: 1,
        formattedTotal: "S/ 29.50",
      }),
    ).toBe("Actualizar línea");

    const priced = priceSelection(HAMBURGUESA, burger, stateToSelections(burger, state));
    expect(priced).toMatchObject({ success: true, data: { productPrice: 29.5 } });
  });

  test("en un producto por peso, 0.500 kg a S/ 40.00 con un extra de S/ 4.00 / kg suma S/ 22.00", () => {
    const modifiers = [EXTRA_KILO];
    const state = apply(modifiers, [
      { type: "toggle", modifierId: "extra-kilo", optionId: "extra-kilo-implicit" },
    ]);
    expect(selectorTotals(40, modifiers, state, 0.5)).toEqual({
      unitPrice: 44,
      total: 22,
    });
    expect(
      primaryActionLabel({
        editing: false,
        byWeight: true,
        quantity: 0.5,
        formattedTotal: "S/ 22.00",
      }),
    ).toBe("Agregar · S/ 22.00");
  });

  test("la misma elección en otro orden da la misma huella y se suma", () => {
    const first = apply(burger, [
      { type: "choose", modifierId: "punto", optionId: "jugoso" },
      { type: "toggle", modifierId: "salsas", optionId: "mayonesa" },
      { type: "toggle", modifierId: "salsas", optionId: "aji" },
    ]);
    const second = apply(burger, [
      { type: "toggle", modifierId: "salsas", optionId: "aji" },
      { type: "toggle", modifierId: "salsas", optionId: "mayonesa" },
      { type: "choose", modifierId: "punto", optionId: "jugoso" },
    ]);
    const a = priceSelection(HAMBURGUESA, burger, stateToSelections(burger, first));
    const b = priceSelection(HAMBURGUESA, burger, stateToSelections(burger, second));
    if (!a.success || !b.success) throw new Error("debería valorar");
    expect(a.data.modifiersKey).toBe(b.data.modifiersKey);

    const line = (data: typeof a.data, quantity: number) => ({
      productId: "limonada",
      modifiersKey: data.modifiersKey,
      quantity,
      notes: null,
    });
    const merged = mergeSaleLine([line(a.data, 1)], line(b.data, 2), {
      editingIndex: null,
      isDish: false,
      source: "selector",
    });
    expect(merged.lines).toHaveLength(1);
    expect(merged.lines[0].quantity).toBe(3);
  });

  test("Jugoso y Bien cocido son líneas distintas", () => {
    const price = (optionId: string) => {
      const state = apply(burger, [
        { type: "choose", modifierId: "punto", optionId },
      ]);
      const priced = priceSelection(HAMBURGUESA, burger, stateToSelections(burger, state));
      if (!priced.success) throw new Error("debería valorar");
      return priced.data.modifiersKey;
    };
    expect(price("jugoso")).not.toBe(price("bien-cocido"));
  });

  test("al editar, parte de lo elegido en la línea", () => {
    const state = initialSelectorState(burger, [
      { modifierId: "punto", optionId: "jugoso", quantity: 1 },
      { modifierId: "queso", quantity: 2 },
    ]);
    expect(state.punto).toEqual({ jugoso: 1 });
    expect(state.queso).toEqual({ "queso-implicit": 2 });
  });

  test("rechaza un precio unitario negativo por costos negativos", () => {
    const modifiers: SaleModifierView[] = [
      {
        id: "dto",
        name: "Descuento",
        minSelect: 0,
        maxSelect: 1,
        options: [
          { id: "dto-implicit", name: "Descuento", cost: -30, implicit: true, sortOrder: 0 },
        ],
      },
    ];
    const state = apply(modifiers, [
      { type: "toggle", modifierId: "dto", optionId: "dto-implicit" },
    ]);
    const priced = priceSelection(HAMBURGUESA, modifiers, stateToSelections(modifiers, state));
    expect(priced).toMatchObject({ success: false, reason: "negative_price" });
  });
});

describe("selectionsFromSnapshot", () => {
  test("una copia sin nombre de opción es la opción implícita y va sin optionId", () => {
    const snapshot = (overrides: object) => ({
      modifierId: "m",
      optionId: "o",
      modifierName: "M",
      optionName: null,
      quantity: 1,
      cost: 0,
      modifierExternalRef: null,
      optionExternalRef: null,
      sortOrder: 0,
      ...overrides,
    });
    expect(
      selectionsFromSnapshot([
        snapshot({ modifierId: "queso", optionId: "queso-implicit", quantity: 2 }),
        snapshot({ modifierId: "punto", optionId: "jugoso", optionName: "Jugoso" }),
        snapshot({ modifierId: null }),
      ]),
    ).toEqual([
      { modifierId: "queso", quantity: 2 },
      { modifierId: "punto", optionId: "jugoso", quantity: 1 },
    ]);
  });
});
