import { describe, expect, test } from "vitest";
import {
  changeKind,
  emptyFormState,
  isFormDirty,
  liveChoiceSummary,
  moveOption,
  toFormState,
  toSaveInput,
} from "@/modifier/use-cases/modifier-form-state";
import type { CatalogModifierDto } from "@/modifier/use-cases/describe-modifier";

const salsas: CatalogModifierDto = {
  id: "mod-salsas",
  name: "Salsas",
  kind: "options",
  cost: null,
  minSelect: 0,
  maxSelect: 2,
  active: true,
  externalRef: null,
  managed: false,
  productCount: 3,
  updatedAt: "2026-02-01T10:00:00.000Z",
  options: [
    { id: "o1", name: "Mayonesa", cost: "1.00", active: true, sortOrder: 0 },
    { id: "o2", name: "Ají", cost: "1.50", active: false, sortOrder: 1 },
  ],
};

describe("estado del formulario del modificador", () => {
  test("abre un modificador existente con lo guardado, opciones inactivas incluidas", () => {
    const state = toFormState(salsas);
    expect(state).toMatchObject({
      name: "Salsas",
      kind: "options",
      minSelect: "0",
      maxSelect: "2",
    });
    expect(state.options.map((o) => [o.name, o.active])).toEqual([
      ["Mayonesa", true],
      ["Ají", false],
    ]);
  });

  test("el cuerpo de guardado lleva la versión que vio quien edita", () => {
    const { input, errors } = toSaveInput(toFormState(salsas), {
      id: salsas.id,
      updatedAt: salsas.updatedAt,
    });
    expect(errors).toEqual({});
    expect(input).toMatchObject({
      id: "mod-salsas",
      expectedUpdatedAt: "2026-02-01T10:00:00.000Z",
      kind: "options",
      minSelect: 0,
      maxSelect: 2,
    });
  });

  test("un costo único «Siempre incluido» guarda mínimo 1 y máximo 1", () => {
    const state = {
      ...emptyFormState(),
      name: "Servicio",
      cost: "5.00",
      alwaysIncluded: true,
    };
    const { input } = toSaveInput(state);
    expect(input).toMatchObject({
      kind: "single",
      cost: "5.00",
      minSelect: 1,
      maxSelect: 1,
    });
    expect(liveChoiceSummary(state)).toBe("Siempre incluido");
  });

  test("máximo vacío es sin límite y un texto que no es número se marca", () => {
    const state = { ...toFormState(salsas), maxSelect: "" };
    expect(toSaveInput(state).input.maxSelect).toBeNull();
    expect(liveChoiceSummary(state)).toBe("Opcional · sin límite");

    const wrong = toSaveInput({ ...state, minSelect: "uno" });
    expect(wrong.errors.minSelect).toBe("Escribe un número entero");
  });

  test("pasar a «Con opciones» ofrece dos filas vacías y conserva lo escrito", () => {
    const state = { ...emptyFormState(), name: "Punto" };
    const next = changeKind(state, "options");
    expect(next.name).toBe("Punto");
    expect(next.options).toHaveLength(2);
    expect(changeKind(next, "options")).toBe(next);
  });

  test("ordena las opciones con las flechas sin salirse de la lista", () => {
    const options = toFormState(salsas).options;
    expect(moveOption(options, 0, 1).map((o) => o.name)).toEqual([
      "Ají",
      "Mayonesa",
    ]);
    expect(moveOption(options, 0, -1)).toBe(options);
    expect(moveOption(options, 1, 1)).toBe(options);
  });

  test("detecta cambios sin contar espacios sobrantes del nombre", () => {
    const original = toFormState(salsas);
    expect(isFormDirty(original, { ...original, name: "Salsas " })).toBe(false);
    expect(isFormDirty(original, { ...original, active: false })).toBe(true);
  });
});
