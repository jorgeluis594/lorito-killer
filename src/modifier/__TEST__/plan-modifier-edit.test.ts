import { describe, expect, test } from "vitest";
import { Prisma } from "@prisma/client";
import {
  planModifierEdit,
  type EditModifierInput,
} from "@/modifier/use-cases/plan-modifier-edit";
import { option } from "@/modifier/__TEST__/helpers";

const d = (value: string | number) => new Prisma.Decimal(value);

const withOptions = (
  names: string[],
  overrides: Partial<EditModifierInput> = {},
): EditModifierInput => ({
  name: "Salsas",
  kind: "options",
  cost: null,
  options: names.map((name) => ({ name, cost: d("1.00"), active: true })),
  minSelect: 0,
  maxSelect: 2,
  active: true,
  ...overrides,
});

describe("planModifierEdit", () => {
  test("exige al menos dos opciones activas en un modificador con opciones", () => {
    const one = planModifierEdit(null, withOptions(["Mayonesa"], { maxSelect: 1 }));
    expect(one).toMatchObject({
      success: false,
      reason: "options_required",
      message: "Agrega al menos dos opciones",
      field: "options",
    });

    const inactive = planModifierEdit(
      null,
      withOptions(["A", "B"], {
        options: [
          { name: "A", cost: d(1), active: true },
          { name: "B", cost: d(1), active: false },
        ],
        maxSelect: 1,
      }),
    );
    expect(inactive).toMatchObject({ success: false, reason: "options_required" });

    expect(planModifierEdit(null, withOptions(["A", "B"])).success).toBe(true);
  });

  test("rechaza desactivar una opción que deja el mínimo por encima de las activas", () => {
    const current = {
      options: [
        option({ id: "a", name: "Mayonesa" }),
        option({ id: "b", name: "Ají" }),
        option({ id: "c", name: "Rocoto" }),
      ],
    };
    const result = planModifierEdit(current, {
      ...withOptions([]),
      options: [
        { id: "a", name: "Mayonesa", cost: d(1), active: true },
        { id: "b", name: "Ají", cost: d(1), active: false },
        { id: "c", name: "Rocoto", cost: d(1), active: false },
      ],
      minSelect: 2,
      maxSelect: null,
    });
    // Con una sola activa ya falla antes por falta de opciones; con dos activas, por el mínimo.
    expect(result.success).toBe(false);

    const three = planModifierEdit(current, {
      ...withOptions([]),
      options: [
        { id: "a", name: "Mayonesa", cost: d(1), active: true },
        { id: "b", name: "Ají", cost: d(1), active: true },
        { id: "c", name: "Rocoto", cost: d(1), active: false },
      ],
      minSelect: 3,
      maxSelect: null,
    });
    expect(three).toMatchObject({
      success: false,
      reason: "min_above_options",
      message:
        "El mínimo (3) no puede superar las opciones activas (2). Baja el mínimo o reactiva una opción",
    });
  });

  test("rechaza un mínimo mayor que el máximo o un máximo mayor que las opciones activas", () => {
    expect(
      planModifierEdit(null, withOptions(["A", "B", "C"], { minSelect: 2, maxSelect: 1 })),
    ).toMatchObject({
      reason: "min_above_max",
      message: "El mínimo no puede ser mayor que el máximo",
    });
    expect(
      planModifierEdit(null, withOptions(["A", "B", "C"], { maxSelect: 4 })),
    ).toMatchObject({
      reason: "max_above_options",
      message: "El máximo no puede superar las 3 opciones activas",
    });
  });

  test("rechaza un nombre vacío y una opción repetida", () => {
    expect(planModifierEdit(null, withOptions(["A", "B"], { name: "  " }))).toMatchObject({
      reason: "name_required",
      message: "Escribe un nombre",
    });
    expect(planModifierEdit(null, withOptions(["Ají", " AJÍ "]))).toMatchObject({
      success: false,
    });
    expect(planModifierEdit(null, withOptions(["Ají", "Ají"]))).toMatchObject({
      reason: "duplicate_option",
      message: "Ya hay una opción con ese nombre",
    });
  });

  test("un modificador de costo único crea su opción implícita; «Siempre incluido» es mínimo 1", () => {
    const result = planModifierEdit(null, {
      name: "Extra queso",
      kind: "single",
      cost: d("-2.00"),
      options: [],
      minSelect: 1,
      maxSelect: 1,
      active: true,
    });
    if (!result.success) throw new Error("se esperaba éxito");
    expect(result.plan.optionsToCreate).toEqual([
      { externalRef: null, name: "Extra queso", cost: d("-2.00"), implicit: true, active: true, sortOrder: 0 },
    ]);
    expect(result.plan.modifier).toMatchObject({ minSelect: 1, maxSelect: 1 });
  });

  test("pasar de costo único a opciones desactiva la implícita sin borrarla", () => {
    const current = {
      options: [option({ id: "imp", name: "Salsas", implicit: true, cost: "1.00" })],
    };
    const result = planModifierEdit(current, withOptions(["A", "B"]));
    if (!result.success) throw new Error("se esperaba éxito");
    expect(result.plan.optionsToUpdate).toEqual([{ id: "imp", active: false }]);
    expect(result.plan.optionsToCreate.map((o) => o.name)).toEqual(["A", "B"]);
  });

  test("una opción que ya no viene se desactiva y el orden del formulario fija sortOrder", () => {
    const current = {
      options: [
        option({ id: "a", name: "A", sortOrder: 0, cost: "1.00" }),
        option({ id: "b", name: "B", sortOrder: 1, cost: "1.00" }),
        option({ id: "c", name: "C", sortOrder: 2, cost: "1.00" }),
      ],
    };
    const result = planModifierEdit(current, {
      ...withOptions([]),
      options: [
        { id: "b", name: "B", cost: d("1.00"), active: true },
        { id: "a", name: "A", cost: d("1.00"), active: true },
      ],
      maxSelect: 2,
    });
    if (!result.success) throw new Error("se esperaba éxito");
    expect(result.plan.optionsToUpdate).toEqual([
      { id: "b", sortOrder: 0 },
      { id: "a", sortOrder: 1 },
      { id: "c", active: false },
    ]);
  });

  test("repetir el mismo guardado no genera escrituras de opciones", () => {
    const current = {
      options: [
        option({ id: "a", name: "A", sortOrder: 0, cost: "1.00" }),
        option({ id: "b", name: "B", sortOrder: 1, cost: "1.00" }),
      ],
    };
    const result = planModifierEdit(current, {
      ...withOptions([]),
      options: [
        { id: "a", name: "A", cost: d("1.00"), active: true },
        { id: "b", name: "B", cost: d("1.00"), active: true },
      ],
    });
    if (!result.success) throw new Error("se esperaba éxito");
    expect(result.plan.optionsToCreate).toEqual([]);
    expect(result.plan.optionsToUpdate).toEqual([]);
  });
});
