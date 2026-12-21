import Decimal from "decimal.js";
import { Prisma } from "@prisma/client";
import {
  MAX_OPTION_QUANTITY,
  priceCatalogLine,
  type CatalogLineResult,
} from "@/modifier/use-cases/price-catalog-line";
import type {
  ModifierSelectionInput,
  SaleModifier,
} from "@/modifier/types";
import type { OrderItemModifierSnapshot } from "@/order/types";

/**
 * Lógica pura del selector de modificadores (Nueva venta, Mesas, Para llevar y
 * Delivery). No importa nada de servidor: la usan el selector, los atajos de
 * «agregar directo» y las pruebas. El precio que se guarda lo recalcula el
 * servidor; aquí solo se arma el total que ve el mozo.
 */

export type SaleOptionView = {
  id: string;
  name: string;
  cost: number;
  implicit: boolean;
  sortOrder: number;
};

export type SaleModifierView = {
  id: string;
  name: string;
  minSelect: number;
  maxSelect: number | null;
  options: SaleOptionView[];
};

/** Respuesta normalizada de `listSaleModifiers` (§5.7). */
export type SaleModifiersCatalog = {
  modifiers: Record<string, Omit<SaleModifierView, "id">>;
  products: Record<string, { modifierIds: string[]; needsSelector: boolean }>;
};

export const EMPTY_SALE_CATALOG: SaleModifiersCatalog = {
  modifiers: {},
  products: {},
};

/** Cómo se elige un grupo. */
export type GroupControl =
  /** «Siempre incluido»: marcado, deshabilitado, suma su costo. */
  | "always"
  /** «Costo único» opcional: una casilla con contador. */
  | "single"
  /** Máximo 1: botones de radio (con «Ninguna» si es opcional). */
  | "radio"
  /** Máximo mayor que 1 o sin límite: casillas con contador. */
  | "checks";

/** `{ [modifierId]: { [optionId]: cantidad } }`; una opción ausente no está elegida. */
export type SelectorState = Record<string, Record<string, number>>;

export type SelectorAction =
  | { type: "choose"; modifierId: string; optionId: string | null }
  | { type: "toggle"; modifierId: string; optionId: string }
  | { type: "quantity"; modifierId: string; optionId: string; quantity: number };

export const NONE_OPTION_LABEL = "Ninguna";

export function modifiersForProduct(
  catalog: SaleModifiersCatalog,
  productId: string,
): SaleModifierView[] {
  const entry = catalog.products[productId];
  if (!entry) return [];
  return entry.modifierIds.flatMap((id) => {
    const modifier = catalog.modifiers[id];
    return modifier ? [{ id, ...modifier }] : [];
  });
}

export const implicitOption = (modifier: SaleModifierView) =>
  modifier.options.find((option) => option.implicit);

export const isAlwaysIncluded = (modifier: SaleModifierView) =>
  !!implicitOption(modifier) && modifier.minSelect >= 1;

export function groupControl(modifier: SaleModifierView): GroupControl {
  if (isAlwaysIncluded(modifier)) return "always";
  if (implicitOption(modifier)) return "single";
  if (modifier.maxSelect === 1) return "radio";
  return "checks";
}

/** `needsSelector` del servidor: falso si todo lo activo del producto es «Siempre incluido». */
export function productNeedsSelector(
  catalog: SaleModifiersCatalog,
  productId: string,
): boolean {
  return catalog.products[productId]?.needsSelector ?? false;
}

/**
 * Qué hacer al tocar un producto: `plain` (sin modificadores: se agrega como
 * hoy), `direct` (solo «Siempre incluido»: se agrega con ellos sin abrir el
 * selector), `selector` (hay algo que elegir) o `wait` (las opciones están
 * cargando: el selector muestra la espera).
 *
 * Si el catálogo no cargó (`error`) el producto se agrega como hoy, sin
 * opciones: un producto sin modificadores nunca queda bloqueado por el
 * catálogo. La guarda de los obligatorios es el servidor (`LineRejected`).
 */
export type ProductEntry = "plain" | "direct" | "selector" | "wait";

export function productEntry(
  status: "loading" | "ready" | "error",
  catalog: SaleModifiersCatalog,
  productId: string,
): ProductEntry {
  if (status === "loading") return "wait";
  if (status === "error") return "plain";
  const entry = catalog.products[productId];
  if (!entry || entry.modifierIds.length === 0) return "plain";
  return entry.needsSelector ? "selector" : "direct";
}

const optionsText = (count: number) =>
  `${count} ${count === 1 ? "opción" : "opciones"}`;

/** Resumen de elección del título del grupo. */
export function describeChoice(modifier: SaleModifierView): string {
  const control = groupControl(modifier);
  if (control === "always") return "Siempre incluido";
  if (control === "single") return "Opcional";
  const { minSelect, maxSelect } = modifier;
  if (minSelect >= 1) {
    if (maxSelect === minSelect) return `Obligatorio · elige ${minSelect}`;
    if (maxSelect === null) return `Obligatorio · elige al menos ${minSelect}`;
    return `Obligatorio · elige de ${minSelect} a ${maxSelect}`;
  }
  return maxSelect === null
    ? "Opcional · sin límite"
    : `Opcional · hasta ${maxSelect}`;
}

export function missingMessage(modifier: SaleModifierView): string {
  return `Elige ${optionsText(Math.max(modifier.minSelect, 1))}`;
}

export function maxReachedMessage(modifier: SaleModifierView): string {
  return `Máximo ${modifier.maxSelect}`;
}

const chosenOptionIds = (state: SelectorState, modifierId: string) =>
  Object.keys(state[modifierId] ?? {});

/**
 * Estado inicial: «Siempre incluido» marcado; el resto, de las elecciones dadas
 * (al editar una línea) o vacío. Una elección sin `optionId` es la de un
 * modificador de costo único.
 */
export function initialSelectorState(
  modifiers: ReadonlyArray<SaleModifierView>,
  selections: ReadonlyArray<ModifierSelectionInput> = [],
): SelectorState {
  const state: SelectorState = {};
  for (const modifier of modifiers) {
    const implicit = implicitOption(modifier);
    if (isAlwaysIncluded(modifier)) {
      state[modifier.id] = { [implicit!.id]: 1 };
      continue;
    }
    const chosen: Record<string, number> = {};
    for (const selection of selections) {
      if (selection.modifierId !== modifier.id) continue;
      const optionId = selection.optionId ?? implicit?.id;
      if (!optionId) continue;
      if (!modifier.options.some((option) => option.id === optionId)) continue;
      chosen[optionId] = Math.min(
        MAX_OPTION_QUANTITY,
        (chosen[optionId] ?? 0) + selection.quantity,
      );
    }
    state[modifier.id] = chosen;
  }
  return state;
}

export function selectorReducer(
  modifiers: ReadonlyArray<SaleModifierView>,
  state: SelectorState,
  action: SelectorAction,
): SelectorState {
  const modifier = modifiers.find((m) => m.id === action.modifierId);
  if (!modifier || isAlwaysIncluded(modifier)) return state;
  const current = state[modifier.id] ?? {};

  if (action.type === "choose") {
    return {
      ...state,
      [modifier.id]: action.optionId ? { [action.optionId]: 1 } : {},
    };
  }

  if (action.type === "toggle") {
    if (action.optionId in current) {
      const { [action.optionId]: _removed, ...rest } = current;
      return { ...state, [modifier.id]: rest };
    }
    if (
      modifier.maxSelect !== null &&
      Object.keys(current).length >= modifier.maxSelect
    ) {
      return state;
    }
    return { ...state, [modifier.id]: { ...current, [action.optionId]: 1 } };
  }

  if (!(action.optionId in current)) return state;
  const quantity = Math.min(
    MAX_OPTION_QUANTITY,
    Math.max(1, Math.trunc(action.quantity) || 1),
  );
  return { ...state, [modifier.id]: { ...current, [action.optionId]: quantity } };
}

/** Elecciones para el servidor, en el orden de la ficha. La opción implícita va sin `optionId`. */
export function stateToSelections(
  modifiers: ReadonlyArray<SaleModifierView>,
  state: SelectorState,
): ModifierSelectionInput[] {
  return modifiers.flatMap((modifier) =>
    modifier.options
      .filter((option) => (state[modifier.id]?.[option.id] ?? 0) > 0)
      .map((option) =>
        option.implicit
          ? { modifierId: modifier.id, quantity: state[modifier.id][option.id] }
          : {
              modifierId: modifier.id,
              optionId: option.id,
              quantity: state[modifier.id][option.id],
            },
      ),
  );
}

/** Elecciones de un producto que solo tiene «Siempre incluido»: se agrega sin abrir el selector. */
export const alwaysIncludedSelections = (
  modifiers: ReadonlyArray<SaleModifierView>,
) => stateToSelections(modifiers, initialSelectorState(modifiers));

/** Grupos con un obligatorio sin cubrir: `modifierId` → mensaje. */
export function validateSelectorState(
  modifiers: ReadonlyArray<SaleModifierView>,
  state: SelectorState,
): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const modifier of modifiers) {
    if (chosenOptionIds(state, modifier.id).length < modifier.minSelect) {
      errors[modifier.id] = missingMessage(modifier);
    }
  }
  return errors;
}

/** Costo de lo elegido por unidad de venta (por kilo en productos por peso). */
export function selectionsCost(
  modifiers: ReadonlyArray<SaleModifierView>,
  state: SelectorState,
): number {
  let total = new Decimal(0);
  for (const modifier of modifiers) {
    for (const option of modifier.options) {
      const quantity = state[modifier.id]?.[option.id] ?? 0;
      if (quantity > 0) total = total.plus(new Decimal(option.cost).mul(quantity));
    }
  }
  return total.toNumber();
}

/** Precio unitario y total de la línea que se está armando. */
export function selectorTotals(
  basePrice: number,
  modifiers: ReadonlyArray<SaleModifierView>,
  state: SelectorState,
  quantity: number,
): { unitPrice: number; total: number } {
  const unit = new Decimal(basePrice).plus(selectionsCost(modifiers, state));
  return {
    unitPrice: unit.toNumber(),
    total: unit.mul(quantity).toDecimalPlaces(2).toNumber(),
  };
}

/** Texto del botón principal: «Agregar 2 · S/ 59.00», «Agregar · S/ 29.50» o «Actualizar línea». */
export function primaryActionLabel(args: {
  editing: boolean;
  byWeight: boolean;
  quantity: number;
  formattedTotal: string;
}): string {
  if (args.editing) return "Actualizar línea";
  return !args.byWeight && args.quantity > 1
    ? `Agregar ${args.quantity} · ${args.formattedTotal}`
    : `Agregar · ${args.formattedTotal}`;
}

/** Lo que `priceCatalogLine` necesita: el catálogo del producto con costos `Decimal`. */
export function toSaleModifiers(
  modifiers: ReadonlyArray<SaleModifierView>,
  productId: string,
): SaleModifier[] {
  return modifiers.map((modifier, index) => ({
    id: modifier.id,
    productId,
    name: modifier.name,
    minSelect: modifier.minSelect,
    maxSelect: modifier.maxSelect,
    active: true,
    sortOrder: index,
    externalRef: null,
    options: modifier.options.map((option) => ({
      id: option.id,
      name: option.name,
      cost: new Prisma.Decimal(option.cost),
      implicit: option.implicit,
      active: true,
      sortOrder: option.sortOrder,
      externalRef: null,
    })),
  }));
}

/**
 * Precio de la línea con la misma regla del servidor (`priceCatalogLine`): da la
 * copia de lo elegido, la huella y el precio unitario final. El servidor vuelve
 * a valorar al enviar; este resultado solo arma la línea que ve el mozo.
 */
export function priceSelection(
  product: { id: string; name: string; price: number },
  modifiers: ReadonlyArray<SaleModifierView>,
  selections: ReadonlyArray<ModifierSelectionInput>,
): CatalogLineResult {
  return priceCatalogLine({
    product: { ...product, price: new Prisma.Decimal(product.price) },
    selections,
    catalog: toSaleModifiers(modifiers, product.id),
  });
}

/**
 * Elecciones que dieron una copia de la línea (para **Editar opciones**): una
 * copia sin `optionName` es la opción implícita del modificador, que va sin
 * `optionId`.
 */
export function selectionsFromSnapshot(
  modifiers: ReadonlyArray<OrderItemModifierSnapshot> = [],
): ModifierSelectionInput[] {
  return modifiers.flatMap((modifier) => {
    if (!modifier.modifierId) return [];
    return modifier.optionName === null || !modifier.optionId
      ? [{ modifierId: modifier.modifierId, quantity: modifier.quantity }]
      : [
          {
            modifierId: modifier.modifierId,
            optionId: modifier.optionId,
            quantity: modifier.quantity,
          },
        ];
  });
}
