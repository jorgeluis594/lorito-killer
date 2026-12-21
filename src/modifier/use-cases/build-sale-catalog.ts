import type {
  SaleModifierView,
  SaleModifiersCatalog,
} from "@/modifier/use-cases/sale-selector";
import { isAlwaysIncluded } from "@/modifier/use-cases/sale-selector";

/** Fila de `ProductModifier` con su modificador y las opciones activas. */
export type SaleCatalogRow = {
  productId: string;
  modifier: {
    id: string;
    name: string;
    minSelect: number;
    maxSelect: number | null;
    options: ReadonlyArray<{
      id: string;
      name: string;
      cost: { toNumber(): number } | number;
      implicit: boolean;
      sortOrder: number;
    }>;
  };
};

const toNumber = (value: { toNumber(): number } | number) =>
  typeof value === "number" ? value : value.toNumber();

/**
 * Normaliza las asignaciones para vender (§5.7): cada modificador viaja una vez
 * con sus opciones activas aunque esté en muchos productos; `modifierIds` sigue
 * el orden de las filas (el de la ficha); `needsSelector` es falso si todos los
 * modificadores del producto son «Siempre incluido». Pura.
 */
export function buildSaleCatalog(
  rows: ReadonlyArray<SaleCatalogRow>,
): SaleModifiersCatalog {
  const catalog: SaleModifiersCatalog = { modifiers: {}, products: {} };
  const views = new Map<string, SaleModifierView>();

  for (const { productId, modifier } of rows) {
    if (!views.has(modifier.id)) {
      const view: SaleModifierView = {
        id: modifier.id,
        name: modifier.name,
        minSelect: modifier.minSelect,
        maxSelect: modifier.maxSelect,
        options: modifier.options.map((option) => ({
          id: option.id,
          name: option.name,
          cost: toNumber(option.cost),
          implicit: option.implicit,
          sortOrder: option.sortOrder,
        })),
      };
      views.set(modifier.id, view);
      const { id: _id, ...rest } = view;
      catalog.modifiers[modifier.id] = rest;
    }
    const entry = (catalog.products[productId] ??= {
      modifierIds: [],
      needsSelector: false,
    });
    if (!entry.modifierIds.includes(modifier.id)) {
      entry.modifierIds.push(modifier.id);
    }
    if (!isAlwaysIncluded(views.get(modifier.id)!)) entry.needsSelector = true;
  }
  return catalog;
}
