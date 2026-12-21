import Decimal from "decimal.js";
import type { ModifierSelectionInput } from "@/modifier/types";
import {
  mergeSaleLine,
  type MergeResult,
} from "@/modifier/use-cases/merge-sale-line";
import type { CatalogPricedLine } from "@/modifier/use-cases/price-catalog-line";
import {
  alwaysIncludedSelections,
  priceSelection,
  type SaleModifierView,
} from "@/modifier/use-cases/sale-selector";
import type { TableDraftItem } from "../types";

type ProductRef = {
  id: string;
  name: string;
  isDish?: boolean;
  unit?: "unit" | "kg";
};

const kind = (product: ProductRef) => ({
  ...(product.isDish !== undefined ? { isDish: product.isDish } : {}),
  ...(product.unit ? { unit: product.unit } : {}),
});

/** Línea del borrador (o de la ronda de acciones) con lo elegido en el selector. */
export function lineFromSelection(
  product: ProductRef,
  line: CatalogPricedLine,
  selections: ModifierSelectionInput[],
  quantity: number,
  notes: string,
): TableDraftItem {
  return {
    productId: product.id,
    productName: product.name,
    productPrice: line.productPrice,
    quantity,
    notes,
    modifiersKey: line.modifiersKey,
    modifiers: line.modifiers,
    selections,
    ...kind(product),
  };
}

/** Línea de un producto sin modificadores: se agrega desde la grilla como hoy. */
export const plainLine = (
  product: ProductRef & { price: number },
): TableDraftItem => ({
  productId: product.id,
  productName: product.name,
  productPrice: product.price,
  quantity: 1,
  notes: "",
  modifiersKey: "",
  modifiers: [],
  selections: [],
  ...kind(product),
});

/**
 * Línea de un producto que solo tiene «Siempre incluido»: se agrega con un
 * toque, con esos modificadores. Null si no se puede valorar (se abre el selector).
 */
export function alwaysIncludedLine(
  product: ProductRef & { price: number },
  modifiers: ReadonlyArray<SaleModifierView>,
): TableDraftItem | null {
  const selections = alwaysIncludedSelections(modifiers);
  const priced = priceSelection(product, modifiers, selections);
  if (!priced.success) return null;
  return lineFromSelection(product, priced.data, selections, 1, "");
}

/** Precio base de una línea: su precio unitario menos lo que suman los modificadores. */
export function baseUnitPrice(
  item: Pick<TableDraftItem, "productPrice" | "modifiers">,
): number {
  return item.modifiers
    .reduce(
      (base, modifier) =>
        base.minus(new Decimal(modifier.cost).mul(modifier.quantity)),
      new Decimal(item.productPrice),
    )
    .toNumber();
}

type MergeOptions = {
  editingIndex: number | null;
  isDish: boolean;
  source: "selector" | "grid";
};

/** Agrega o actualiza una línea del borrador con la regla única de `mergeSaleLine`. */
export const mergeTableLine = (
  lines: TableDraftItem[],
  incoming: TableDraftItem,
  options: MergeOptions,
): MergeResult<TableDraftItem> => mergeSaleLine(lines, incoming, options);

/** Qué pasaría con las notas si el selector agregara o actualizara esta línea. */
export function previewTableMerge(
  lines: TableDraftItem[],
  candidate: Pick<
    TableDraftItem,
    "productId" | "modifiersKey" | "quantity" | "notes"
  >,
  options: Omit<MergeOptions, "source">,
) {
  const incoming = {
    ...(options.editingIndex !== null
      ? lines[options.editingIndex]
      : plainLine({ id: candidate.productId, name: "", price: 0 })),
    ...candidate,
  } as TableDraftItem;
  const result = mergeSaleLine(lines, incoming, {
    ...options,
    source: "selector",
  });
  return { noteNotice: result.noteNotice, noteTooLong: result.noteTooLong };
}
