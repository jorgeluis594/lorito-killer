import { describeChoiceSummary } from "@/modifier/use-cases/describe-modifier";
import type { CatalogModifierDto } from "@/modifier/use-cases/describe-modifier";
import type { ModifierFormInput } from "@/modifier/schema";

/** Opción en el formulario; `key` es estable para el orden y el foco. */
export type FormOption = {
  key: string;
  id?: string;
  name: string;
  /** Texto: admite «-» y dos decimales. */
  cost: string;
  active: boolean;
};

export type ModifierFormState = {
  name: string;
  kind: "single" | "options";
  cost: string;
  alwaysIncluded: boolean;
  options: FormOption[];
  /** Texto: vacío = 0. */
  minSelect: string;
  /** Texto: vacío = sin límite. */
  maxSelect: string;
  active: boolean;
};

let optionCounter = 0;
export const newOptionKey = () => `new-option-${++optionCounter}`;

export const emptyOption = (): FormOption => ({
  key: newOptionKey(),
  name: "",
  cost: "0.00",
  active: true,
});

export function emptyFormState(): ModifierFormState {
  return {
    name: "",
    kind: "single",
    cost: "0.00",
    alwaysIncluded: false,
    options: [],
    minSelect: "0",
    maxSelect: "",
    active: true,
  };
}

export function toFormState(modifier: CatalogModifierDto): ModifierFormState {
  return {
    name: modifier.name,
    kind: modifier.kind,
    cost: modifier.cost ?? "0.00",
    alwaysIncluded: modifier.kind === "single" && modifier.minSelect >= 1,
    options: modifier.options.map((option) => ({
      key: option.id,
      id: option.id,
      name: option.name,
      cost: option.cost,
      active: option.active,
    })),
    minSelect: String(modifier.minSelect),
    maxSelect: modifier.maxSelect === null ? "" : String(modifier.maxSelect),
    active: modifier.active,
  };
}

/** Cambiar el tipo conserva lo escrito; al pasar a opciones aparecen dos filas vacías. */
export function changeKind(
  state: ModifierFormState,
  kind: ModifierFormState["kind"],
): ModifierFormState {
  if (state.kind === kind) return state;
  const options =
    kind === "options" && !state.options.some((option) => option.active)
      ? [...state.options, emptyOption(), emptyOption()]
      : state.options;
  return { ...state, kind, options };
}

export function moveOption(
  options: FormOption[],
  index: number,
  direction: -1 | 1,
): FormOption[] {
  const target = index + direction;
  if (target < 0 || target >= options.length) return options;
  const next = [...options];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

const parseCount = (text: string): number | null => {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  return Number(trimmed);
};

/** Mínimo y máximo del formulario; `null` en un campo = número inválido. */
export function parseSelectRange(state: ModifierFormState): {
  minSelect: number | null;
  maxSelect: number | null | undefined;
} {
  if (state.kind === "single") {
    return { minSelect: state.alwaysIncluded ? 1 : 0, maxSelect: 1 };
  }
  const minText = state.minSelect.trim();
  const maxText = state.maxSelect.trim();
  return {
    minSelect: minText === "" ? 0 : parseCount(minText),
    // `undefined` = ilimitado; `null` = no es un número.
    maxSelect: maxText === "" ? undefined : parseCount(maxText),
  };
}

export type FormFieldErrors = Partial<
  Record<"name" | "cost" | "options" | "minSelect" | "maxSelect", string>
>;

/** Traduce el formulario al cuerpo de `saveModifier`; `errors` si un número no se entiende. */
export function toSaveInput(
  state: ModifierFormState,
  base?: { id: string; updatedAt: string },
): { input: ModifierFormInput; errors: FormFieldErrors } {
  const errors: FormFieldErrors = {};
  const { minSelect, maxSelect } = parseSelectRange(state);
  if (minSelect === null) errors.minSelect = "Escribe un número entero";
  if (maxSelect === null) errors.maxSelect = "Escribe un número entero";

  return {
    errors,
    input: {
      id: base?.id,
      expectedUpdatedAt: base?.updatedAt,
      name: state.name,
      kind: state.kind,
      cost: state.kind === "single" ? state.cost : undefined,
      options:
        state.kind === "options"
          ? state.options.map((option) => ({
              id: option.id,
              name: option.name,
              cost: option.cost,
              active: option.active,
            }))
          : // Un costo único conserva sus opciones propias anteriores sin tocarlas.
            [],
      minSelect: minSelect ?? 0,
      maxSelect:
        maxSelect === undefined || maxSelect === null ? null : maxSelect,
      active: state.active,
    },
  };
}

/** Resumen de elección en vivo, con el mismo texto del catálogo. */
export function liveChoiceSummary(state: ModifierFormState): string {
  const { minSelect, maxSelect } = parseSelectRange(state);
  return describeChoiceSummary({
    kind: state.kind,
    minSelect: minSelect ?? 0,
    maxSelect: maxSelect === undefined || maxSelect === null ? null : maxSelect,
  });
}

const comparable = (state: ModifierFormState) =>
  JSON.stringify({
    ...state,
    name: state.name.trim(),
    options: state.options.map(({ key: _key, ...option }) => option),
  });

export const isFormDirty = (a: ModifierFormState, b: ModifierFormState) =>
  comparable(a) !== comparable(b);
