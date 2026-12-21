import { Prisma } from "@prisma/client";
import type { response } from "@/lib/types";
import { modifiersKey } from "@/modifier/modifiers-key";
import type { ModifierSelectionInput, SaleModifier } from "@/modifier/types";
import { mergeSaleLine } from "@/modifier/use-cases/merge-sale-line";
import { priceCatalogLine } from "@/modifier/use-cases/price-catalog-line";
import type { OrderItemModifierSnapshot } from "@/order/types";
import type { RoundItem, TableDraftItem } from "../types";

export type DraftProduct = {
  id: string;
  name: string;
  price: Prisma.Decimal;
  isDish: boolean;
  unit: "unit" | "kg";
};

type Priced = Pick<
  TableDraftItem,
  "productPrice" | "modifiersKey" | "modifiers"
>;

const signature = (selections: ReadonlyArray<ModifierSelectionInput>) =>
  JSON.stringify(
    selections
      .map((s) => [s.modifierId, s.optionId ?? "", s.quantity])
      .sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1)),
  );

/**
 * Precio y copia de lo que sí existe en el catálogo, para una línea que no se
 * puede valorar (p. ej. una opción desactivada). Solo se muestra: el envío
 * vuelve a valorar y rechaza.
 */
function partialPricing(
  product: DraftProduct,
  selections: ReadonlyArray<ModifierSelectionInput>,
  catalog: ReadonlyArray<SaleModifier>,
): Priced {
  const modifiers: OrderItemModifierSnapshot[] = [];
  let price = product.price;
  for (const selection of selections) {
    const modifier = catalog.find(
      (m) =>
        m.id === selection.modifierId && m.productId === product.id && m.active,
    );
    const option = modifier?.options.find(
      (o) =>
        o.active &&
        (o.implicit
          ? !selection.optionId || selection.optionId === o.id
          : o.id === selection.optionId),
    );
    if (!modifier || !option) continue;
    price = price.plus(option.cost.mul(selection.quantity));
    modifiers.push({
      modifierId: modifier.id,
      optionId: option.id,
      modifierName: modifier.name,
      optionName: option.implicit ? null : option.name,
      quantity: selection.quantity,
      cost: option.cost.toNumber(),
      modifierExternalRef: modifier.externalRef,
      optionExternalRef: option.externalRef,
      sortOrder: modifiers.length,
    });
  }
  return {
    productPrice: (price.isNegative() ? product.price : price).toNumber(),
    modifiersKey: modifiersKey(
      modifiers.map((m) => ({ optionId: m.optionId!, quantity: m.quantity })),
    ),
    modifiers,
  };
}

/**
 * Arma el borrador que se guarda: relee precio y copia desde el catálogo y
 * fusiona líneas iguales (producto + huella) uniendo sus notas. No rechaza por
 * catálogo cambiado; solo una nota unida de más de 200 caracteres (`LineRejected`).
 */
export function buildTableDraft(input: {
  items: ReadonlyArray<RoundItem>;
  products: ReadonlyMap<string, DraftProduct>;
  catalog: ReadonlyArray<SaleModifier>;
  stored: ReadonlyArray<TableDraftItem>;
}): response<TableDraftItem[]> {
  let lines: TableDraftItem[] = [];
  for (const [lineIndex, item] of input.items.entries()) {
    const product = input.products.get(item.productId)!;
    const selections = item.modifiers ?? [];
    const priced = priceCatalogLine({
      product,
      selections,
      catalog: input.catalog,
    });
    let pricing: Priced;
    if (priced.success) {
      pricing = {
        productPrice: priced.data.productPrice,
        modifiersKey: priced.data.modifiersKey,
        modifiers: priced.data.modifiers,
      };
    } else {
      const previous = input.stored.find(
        (line) =>
          line.productId === item.productId &&
          signature(line.selections ?? []) === signature(selections),
      );
      pricing = previous
        ? {
            productPrice: previous.productPrice,
            modifiersKey: previous.modifiersKey,
            modifiers: previous.modifiers,
          }
        : partialPricing(product, selections, input.catalog);
    }

    const merged = mergeSaleLine<TableDraftItem>(
      lines,
      {
        productId: item.productId,
        productName: product.name,
        quantity: item.quantity,
        notes: item.notes ?? "",
        selections: [...selections],
        isDish: product.isDish,
        unit: product.unit,
        ...pricing,
      },
      {
        editingIndex: null,
        // Una línea sin valorar nunca se fusiona: el envío la rechazará.
        isDish: product.isDish || !priced.success,
        source: "selector",
      },
    );
    if (merged.noteTooLong)
      return {
        success: false,
        type: "LineRejected",
        lineIndex,
        message: `Las notas de «${product.name}» juntas superan los 200 caracteres. Acorta la nota`,
      };
    lines = merged.lines;
  }
  return { success: true, data: lines };
}
