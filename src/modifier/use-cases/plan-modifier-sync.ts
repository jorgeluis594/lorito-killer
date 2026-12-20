import type { Prisma } from "@prisma/client";
import type { ModifierOptionView } from "@/modifier/types";

export type DesiredSyncOption = Readonly<{
  externalRef: string;
  name: string;
  cost: Prisma.Decimal;
  active: boolean;
  sortOrder: number;
}>;

/** Estado completo que envía la API: con `options` o con `cost`, nunca ambos. */
export type DesiredModifier = Readonly<{
  name: string;
  /** Costo del modificador sin opciones (opción implícita). */
  cost: Prisma.Decimal | null;
  options: ReadonlyArray<DesiredSyncOption> | null;
  minSelect: number;
  maxSelect: number | null;
  active: boolean;
  sortOrder: number;
  productIds: ReadonlyArray<string>;
}>;

export type CurrentModifier = Readonly<{
  id: string;
  name: string;
  minSelect: number;
  maxSelect: number | null;
  active: boolean;
  sortOrder: number;
  options: ReadonlyArray<ModifierOptionView>;
  assignments: ReadonlyArray<{ productId: string; sortOrder: number }>;
}>;

export type OptionToCreate = Readonly<{
  externalRef: string | null;
  name: string;
  cost: Prisma.Decimal;
  implicit: boolean;
  active: boolean;
  sortOrder: number;
}>;

export type OptionToUpdate = Readonly<{
  id: string;
  name?: string;
  cost?: Prisma.Decimal;
  active?: boolean;
  sortOrder?: number;
}>;

export type ModifierSyncPlan = Readonly<{
  /** No existe: hay que crearlo con `modifier`. */
  create: boolean;
  /** Campos del modificador a escribir; null si no cambia ninguno. */
  modifier: Readonly<{
    name: string;
    minSelect: number;
    maxSelect: number | null;
    active: boolean;
    sortOrder: number;
  }> | null;
  optionsToCreate: ReadonlyArray<OptionToCreate>;
  optionsToUpdate: ReadonlyArray<OptionToUpdate>;
  assignmentsToAdd: ReadonlyArray<{ productId: string; sortOrder: number }>;
  assignmentsToRemove: ReadonlyArray<string>;
  assignmentsToReorder: ReadonlyArray<{ productId: string; sortOrder: number }>;
  /** Nada que escribir: la misma respuesta, sin tocar `updatedAt`. */
  isEmpty: boolean;
}>;

/**
 * Plan mínimo de escrituras para dejar un modificador gestionado en el estado
 * que envía la API. Pura. No aplica las reglas propias del catálogo del ERP
 * (dos opciones activas, mínimo ≤ opciones activas, máximo ≤ opciones): el
 * contrato las deja fuera; viven solo en `planModifierEdit`. Lo ausente se
 * desactiva, no se borra. Las asignaciones se reemplazan con el orden del
 * modificador (`sortOrder`).
 */
export function planModifierSync(
  current: CurrentModifier | null,
  desired: DesiredModifier,
): ModifierSyncPlan {
  const productIds = [...new Set(desired.productIds)];
  const existingOptions = current?.options ?? [];

  const optionsToCreate: OptionToCreate[] = [];
  const optionsToUpdate: OptionToUpdate[] = [];

  const diff = (
    existing: ModifierOptionView,
    wanted: {
      name: string;
      cost: Prisma.Decimal;
      active: boolean;
      sortOrder?: number;
    },
  ): OptionToUpdate | null => {
    const update: {
      id: string;
      name?: string;
      cost?: Prisma.Decimal;
      active?: boolean;
      sortOrder?: number;
    } = { id: existing.id };
    if (existing.name !== wanted.name) update.name = wanted.name;
    if (!existing.cost.equals(wanted.cost)) update.cost = wanted.cost;
    if (existing.active !== wanted.active) update.active = wanted.active;
    if (wanted.sortOrder !== undefined && existing.sortOrder !== wanted.sortOrder) {
      update.sortOrder = wanted.sortOrder;
    }
    return Object.keys(update).length > 1 ? update : null;
  };

  if (desired.options === null) {
    // Sin opciones: una sola opción implícita con el nombre y el costo del modificador.
    const cost = desired.cost!;
    const implicit =
      existingOptions.find((o) => o.implicit && o.active) ??
      existingOptions.find((o) => o.implicit);
    if (implicit) {
      const update = diff(implicit, { name: desired.name, cost, active: true });
      if (update) optionsToUpdate.push(update);
    } else {
      optionsToCreate.push({
        externalRef: null,
        name: desired.name,
        cost,
        implicit: true,
        active: true,
        sortOrder: 0,
      });
    }
    for (const option of existingOptions) {
      if (!option.implicit && option.active) {
        optionsToUpdate.push({ id: option.id, active: false });
      }
    }
  } else {
    // Con opciones: se desactiva la implícita y se emparejan las demás por referencia.
    for (const option of existingOptions) {
      if (option.implicit && option.active) {
        optionsToUpdate.push({ id: option.id, active: false });
      }
    }
    const byRef = new Map(
      existingOptions
        .filter((o) => !o.implicit && o.externalRef !== null)
        .map((o) => [o.externalRef as string, o]),
    );
    const wantedRefs = new Set<string>();
    for (const wanted of desired.options) {
      wantedRefs.add(wanted.externalRef);
      const existing = byRef.get(wanted.externalRef);
      if (!existing) {
        optionsToCreate.push({ ...wanted, implicit: false });
        continue;
      }
      const update = diff(existing, wanted);
      if (update) optionsToUpdate.push(update);
    }
    for (const [ref, option] of byRef) {
      if (!wantedRefs.has(ref) && option.active) {
        optionsToUpdate.push({ id: option.id, active: false });
      }
    }
  }

  const assignmentsToAdd: { productId: string; sortOrder: number }[] = [];
  const assignmentsToReorder: { productId: string; sortOrder: number }[] = [];
  const currentAssignments = new Map(
    (current?.assignments ?? []).map((a) => [a.productId, a.sortOrder]),
  );
  for (const productId of productIds) {
    const sortOrder = currentAssignments.get(productId);
    if (sortOrder === undefined) {
      assignmentsToAdd.push({ productId, sortOrder: desired.sortOrder });
    } else if (sortOrder !== desired.sortOrder) {
      assignmentsToReorder.push({ productId, sortOrder: desired.sortOrder });
    }
  }
  const wantedProducts = new Set(productIds);
  const assignmentsToRemove = [...currentAssignments.keys()].filter(
    (productId) => !wantedProducts.has(productId),
  );

  const modifierFields = {
    name: desired.name,
    minSelect: desired.minSelect,
    maxSelect: desired.maxSelect,
    active: desired.active,
    sortOrder: desired.sortOrder,
  };
  const modifierChanged =
    current === null ||
    current.name !== modifierFields.name ||
    current.minSelect !== modifierFields.minSelect ||
    current.maxSelect !== modifierFields.maxSelect ||
    current.active !== modifierFields.active ||
    current.sortOrder !== modifierFields.sortOrder;

  const isEmpty =
    current !== null &&
    !modifierChanged &&
    optionsToCreate.length === 0 &&
    optionsToUpdate.length === 0 &&
    assignmentsToAdd.length === 0 &&
    assignmentsToRemove.length === 0 &&
    assignmentsToReorder.length === 0;

  return {
    create: current === null,
    modifier: modifierChanged ? modifierFields : null,
    optionsToCreate,
    optionsToUpdate,
    assignmentsToAdd,
    assignmentsToRemove,
    assignmentsToReorder,
    isEmpty,
  };
}
