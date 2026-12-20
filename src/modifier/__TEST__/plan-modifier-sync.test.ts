import { describe, expect, test } from "vitest";
import { Prisma } from "@prisma/client";
import {
  planModifierSync,
  type CurrentModifier,
  type DesiredModifier,
} from "@/modifier/use-cases/plan-modifier-sync";
import { option } from "@/modifier/__TEST__/helpers";

const d = (value: string | number) => new Prisma.Decimal(value);

const desiredOptions = (
  overrides: Partial<DesiredModifier> = {},
): DesiredModifier => ({
  name: "Punto de cocción",
  cost: null,
  options: [
    { externalRef: "coc-jugoso", name: "Jugoso", cost: d("0.00"), active: true, sortOrder: 1 },
    { externalRef: "coc-bien", name: "Bien cocido", cost: d("0.00"), active: true, sortOrder: 2 },
  ],
  minSelect: 1,
  maxSelect: 1,
  active: true,
  sortOrder: 1,
  productIds: ["prod-1", "prod-2"],
  ...overrides,
});

const desiredCost = (overrides: Partial<DesiredModifier> = {}): DesiredModifier => ({
  name: "Extra queso",
  cost: d("3.00"),
  options: null,
  minSelect: 0,
  maxSelect: 1,
  active: true,
  sortOrder: 2,
  productIds: ["prod-1"],
  ...overrides,
});

const currentFrom = (desired: DesiredModifier): CurrentModifier => ({
  id: "mod-1",
  name: desired.name,
  minSelect: desired.minSelect,
  maxSelect: desired.maxSelect,
  active: desired.active,
  sortOrder: desired.sortOrder,
  options:
    desired.options?.map((o, index) =>
      option({
        id: `opt-${index}`,
        name: o.name,
        cost: o.cost.toString(),
        externalRef: o.externalRef,
        active: o.active,
        sortOrder: o.sortOrder,
      }),
    ) ?? [
      option({
        id: "opt-implicit",
        name: desired.name,
        cost: desired.cost!.toString(),
        implicit: true,
      }),
    ],
  assignments: desired.productIds.map((productId) => ({
    productId,
    sortOrder: desired.sortOrder,
  })),
});

describe("planModifierSync", () => {
  test("un modificador nuevo se crea con sus opciones y asignaciones", () => {
    const plan = planModifierSync(null, desiredOptions());
    expect(plan.create).toBe(true);
    expect(plan.isEmpty).toBe(false);
    expect(plan.optionsToCreate.map((o) => o.externalRef)).toEqual(["coc-jugoso", "coc-bien"]);
    expect(plan.assignmentsToAdd).toEqual([
      { productId: "prod-1", sortOrder: 1 },
      { productId: "prod-2", sortOrder: 1 },
    ]);
  });

  test("un modificador sin opciones nuevo crea su opción implícita", () => {
    const plan = planModifierSync(null, desiredCost());
    expect(plan.optionsToCreate).toEqual([
      {
        externalRef: null,
        name: "Extra queso",
        cost: d("3.00"),
        implicit: true,
        active: true,
        sortOrder: 0,
      },
    ]);
  });

  test("sincronizar dos veces el mismo modificador no duplica ni cambia nada", () => {
    for (const desired of [desiredOptions(), desiredCost()]) {
      const plan = planModifierSync(currentFrom(desired), desired);
      expect(plan.isEmpty).toBe(true);
      expect(plan.create).toBe(false);
      expect(plan.modifier).toBeNull();
      expect(plan.optionsToCreate).toEqual([]);
      expect(plan.optionsToUpdate).toEqual([]);
    }
  });

  test("un costo igual con otra escala decimal no cuenta como cambio", () => {
    const desired = desiredCost({ cost: d("3") });
    const current = currentFrom(desiredCost({ cost: d("3.00") }));
    expect(planModifierSync(current, desired).isEmpty).toBe(true);
  });

  test("una opción ausente del cuerpo se desactiva y no se borra", () => {
    const before = desiredOptions();
    const desired = desiredOptions({ options: [before.options![0]] });
    const plan = planModifierSync(currentFrom(before), desired);

    expect(plan.optionsToUpdate).toEqual([{ id: "opt-1", active: false }]);
    expect(plan.optionsToCreate).toEqual([]);
  });

  test("una opción ya desactivada y ausente no genera cambios", () => {
    const before = desiredOptions();
    const current = currentFrom(before);
    const inactive = {
      ...current,
      options: [current.options[0], { ...current.options[1], active: false }],
    };
    const plan = planModifierSync(inactive, desiredOptions({ options: [before.options![0]] }));
    expect(plan.isEmpty).toBe(true);
  });

  test("actualiza el nombre, el costo, el estado y el orden de una opción emparejada por referencia", () => {
    const before = desiredOptions();
    const desired = desiredOptions({
      options: [
        { ...before.options![0], name: "Muy jugoso", cost: d("1.00"), sortOrder: 5, active: false },
        before.options![1],
      ],
    });
    const plan = planModifierSync(currentFrom(before), desired);
    expect(plan.optionsToUpdate).toEqual([
      { id: "opt-0", name: "Muy jugoso", cost: d("1.00"), active: false, sortOrder: 5 },
    ]);
  });

  test("pasar de costo único a opciones desactiva la implícita y crea las opciones", () => {
    const plan = planModifierSync(
      currentFrom(desiredCost({ name: "Punto de cocción" })),
      desiredOptions({ sortOrder: 2, minSelect: 0, maxSelect: 1, productIds: ["prod-1"] }),
    );
    expect(plan.optionsToUpdate).toContainEqual({ id: "opt-implicit", active: false });
    expect(plan.optionsToCreate.map((o) => o.externalRef)).toEqual(["coc-jugoso", "coc-bien"]);
  });

  test("pasar de opciones a costo único desactiva las opciones y crea la implícita", () => {
    const plan = planModifierSync(currentFrom(desiredOptions()), desiredCost({ name: "Punto de cocción" }));
    expect(plan.optionsToUpdate).toEqual([
      { id: "opt-0", active: false },
      { id: "opt-1", active: false },
    ]);
    expect(plan.optionsToCreate).toHaveLength(1);
    expect(plan.optionsToCreate[0]).toMatchObject({ implicit: true, cost: d("3.00") });
  });

  test("al volver a costo único reactiva la implícita anterior en vez de crear otra", () => {
    const current = currentFrom(desiredOptions());
    const withOldImplicit = {
      ...current,
      options: [
        ...current.options,
        option({ id: "old-implicit", name: "Punto de cocción", cost: "1.00", implicit: true, active: false }),
      ],
    };
    const plan = planModifierSync(withOldImplicit, desiredCost({ name: "Punto de cocción" }));
    expect(plan.optionsToCreate).toEqual([]);
    expect(plan.optionsToUpdate).toContainEqual({
      id: "old-implicit",
      cost: d("3.00"),
      active: true,
    });
  });

  test("acepta opciones con un solo elemento y no aplica las reglas del catálogo del ERP", () => {
    const desired = desiredOptions({
      options: [desiredOptions().options![0]],
      minSelect: 3,
      maxSelect: 1,
    });
    const plan = planModifierSync(null, desired);
    expect(plan.create).toBe(true);
    expect(plan.optionsToCreate).toHaveLength(1);
    expect(plan.modifier).toMatchObject({ minSelect: 3, maxSelect: 1 });
  });

  test("reemplaza las asignaciones: agrega, quita y reordena", () => {
    const before = desiredOptions({ productIds: ["prod-1", "prod-2"] });
    const desired = desiredOptions({
      productIds: ["prod-2", "prod-3", "prod-3"],
      sortOrder: 4,
    });
    const plan = planModifierSync(currentFrom(before), desired);

    expect(plan.assignmentsToAdd).toEqual([{ productId: "prod-3", sortOrder: 4 }]);
    expect(plan.assignmentsToRemove).toEqual(["prod-1"]);
    expect(plan.assignmentsToReorder).toEqual([{ productId: "prod-2", sortOrder: 4 }]);
    expect(plan.modifier).toMatchObject({ sortOrder: 4 });
  });

  test("un cambio del modificador sin tocar opciones ni asignaciones escribe solo el modificador", () => {
    const before = desiredOptions();
    const plan = planModifierSync(currentFrom(before), desiredOptions({ active: false }));
    expect(plan.modifier).toMatchObject({ active: false });
    expect(plan.optionsToUpdate).toEqual([]);
    expect(plan.isEmpty).toBe(false);
  });
});
