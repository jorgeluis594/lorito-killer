import type { Prisma } from "@prisma/client";
import type { ModifierOptionView } from "@/modifier/types";
import type {
  OptionToCreate,
  OptionToUpdate,
} from "@/modifier/use-cases/plan-modifier-sync";

export type EditOptionInput = Readonly<{
  /** Presente al editar una opción que ya existe. */
  id?: string;
  name: string;
  cost: Prisma.Decimal;
  active: boolean;
}>;

/** Estado del formulario del catálogo del ERP. */
export type EditModifierInput = Readonly<{
  name: string;
  kind: "single" | "options";
  /** Costo único (kind = "single"). */
  cost: Prisma.Decimal | null;
  /** En el orden del formulario (kind = "options"). */
  options: ReadonlyArray<EditOptionInput>;
  minSelect: number;
  maxSelect: number | null;
  active: boolean;
}>;

export type CurrentEditableModifier = Readonly<{
  options: ReadonlyArray<ModifierOptionView>;
}>;

export type ModifierEditRejection = Readonly<{
  reason:
    | "name_required"
    | "duplicate_option"
    | "options_required"
    | "min_above_max"
    | "max_above_options"
    | "min_above_options"
    | "single_range";
  message: string;
  /** Campo del formulario que muestra el error. */
  field: "name" | "options" | "minSelect" | "maxSelect";
}>;

export type ModifierEditPlan = Readonly<{
  modifier: Readonly<{
    name: string;
    minSelect: number;
    maxSelect: number | null;
    active: boolean;
  }>;
  optionsToCreate: ReadonlyArray<OptionToCreate>;
  optionsToUpdate: ReadonlyArray<OptionToUpdate>;
}>;

export type ModifierEditResult =
  | { success: true; plan: ModifierEditPlan }
  | ({ success: false } & ModifierEditRejection);

const reject = (r: ModifierEditRejection): ModifierEditResult => ({
  success: false,
  ...r,
});

const normalize = (text: string) => text.trim().toLocaleLowerCase("es");

/**
 * Reglas del catálogo del ERP (no las de la API, que viven en
 * `planModifierSync`) y plan de escrituras. Pura. Desactiva, no borra: una
 * opción que ya no viene queda inactiva y pasar de costo único a opciones (o
 * al revés) desactiva lo anterior. La unicidad del nombre entre los activos del
 * ERP necesita datos y la garantiza el caso de uso con el índice parcial.
 */
export function planModifierEdit(
  current: CurrentEditableModifier | null,
  input: EditModifierInput,
): ModifierEditResult {
  const name = input.name.trim();
  if (!name) {
    return reject({ reason: "name_required", message: "Escribe un nombre", field: "name" });
  }

  const existing = current?.options ?? [];
  const optionsToCreate: OptionToCreate[] = [];
  const optionsToUpdate: OptionToUpdate[] = [];
  let activeOptions: number;

  if (input.kind === "single") {
    // Costo único: «Opcional» (mínimo 0) o «Siempre incluido» (mínimo 1).
    if (
      input.minSelect < 0 ||
      input.minSelect > 1 ||
      (input.maxSelect !== null && (input.maxSelect < 0 || input.maxSelect > 1))
    ) {
      return reject({
        reason: "single_range",
        message: "Un modificador de costo único se elige 0 o 1 vez",
        field: "minSelect",
      });
    }
    activeOptions = 1;
    const cost = input.cost!;
    const implicit =
      existing.find((o) => o.implicit && o.active) ??
      existing.find((o) => o.implicit);
    if (implicit) {
      const update: { id: string; name?: string; cost?: Prisma.Decimal; active?: boolean } = {
        id: implicit.id,
      };
      if (implicit.name !== name) update.name = name;
      if (!implicit.cost.equals(cost)) update.cost = cost;
      if (!implicit.active) update.active = true;
      if (Object.keys(update).length > 1) optionsToUpdate.push(update);
    } else {
      optionsToCreate.push({
        externalRef: null,
        name,
        cost,
        implicit: true,
        active: true,
        sortOrder: 0,
      });
    }
    for (const option of existing) {
      if (!option.implicit && option.active) {
        optionsToUpdate.push({ id: option.id, active: false });
      }
    }
  } else {
    const active = input.options.filter((o) => o.active);
    const seen = new Set<string>();
    for (const option of input.options) {
      if (!option.name.trim()) {
        return reject({
          reason: "duplicate_option",
          message: "Escribe un nombre para cada opción",
          field: "options",
        });
      }
      const key = normalize(option.name);
      if (option.active) {
        if (seen.has(key)) {
          return reject({
            reason: "duplicate_option",
            message: "Ya hay una opción con ese nombre",
            field: "options",
          });
        }
        seen.add(key);
      }
    }
    activeOptions = active.length;

    if (activeOptions < 2) {
      return reject({
        reason: "options_required",
        message: "Agrega al menos dos opciones",
        field: "options",
      });
    }
    if (input.maxSelect !== null && input.minSelect > input.maxSelect) {
      return reject({
        reason: "min_above_max",
        message: "El mínimo no puede ser mayor que el máximo",
        field: "minSelect",
      });
    }
    if (input.maxSelect !== null && input.maxSelect > activeOptions) {
      return reject({
        reason: "max_above_options",
        message: `El máximo no puede superar las ${activeOptions} opciones activas`,
        field: "maxSelect",
      });
    }
    if (input.minSelect > activeOptions) {
      return reject({
        reason: "min_above_options",
        message: `El mínimo (${input.minSelect}) no puede superar las opciones activas (${activeOptions}). Baja el mínimo o reactiva una opción`,
        field: "minSelect",
      });
    }

    for (const option of existing) {
      if (option.implicit && option.active) {
        optionsToUpdate.push({ id: option.id, active: false });
      }
    }
    const byId = new Map(
      existing.filter((o) => !o.implicit).map((o) => [o.id, o]),
    );
    const kept = new Set<string>();
    input.options.forEach((wanted, sortOrder) => {
      const found = wanted.id ? byId.get(wanted.id) : undefined;
      if (!found) {
        optionsToCreate.push({
          externalRef: null,
          name: wanted.name.trim(),
          cost: wanted.cost,
          implicit: false,
          active: wanted.active,
          sortOrder,
        });
        return;
      }
      kept.add(found.id);
      const update: OptionToUpdate & {
        name?: string;
        cost?: Prisma.Decimal;
        active?: boolean;
        sortOrder?: number;
      } = { id: found.id };
      if (found.name !== wanted.name.trim()) update.name = wanted.name.trim();
      if (!found.cost.equals(wanted.cost)) update.cost = wanted.cost;
      if (found.active !== wanted.active) update.active = wanted.active;
      if (found.sortOrder !== sortOrder) update.sortOrder = sortOrder;
      if (Object.keys(update).length > 1) optionsToUpdate.push(update);
    });
    for (const option of byId.values()) {
      if (!kept.has(option.id) && option.active) {
        optionsToUpdate.push({ id: option.id, active: false });
      }
    }
  }

  // Un producto no puede quedar imposible de vender: el mínimo cabe en lo activo.
  if (input.kind === "single" && input.minSelect > activeOptions) {
    return reject({
      reason: "min_above_options",
      message: "El mínimo no puede superar las opciones activas",
      field: "minSelect",
    });
  }

  return {
    success: true,
    plan: {
      modifier: {
        name,
        minSelect: input.minSelect,
        maxSelect: input.maxSelect,
        active: input.active,
      },
      optionsToCreate,
      optionsToUpdate,
    },
  };
}
