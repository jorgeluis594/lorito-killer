import type { Product, SingleProduct } from "@/product/types";

export type ProductGroupOption = Readonly<{
  id: string;
  name: string;
  values: readonly Readonly<{ id: string; name: string }>[];
}>;

export type ProductGroup = Readonly<{
  id: string;
  companyId: string;
  name: string;
  options: readonly ProductGroupOption[];
  updatedAt: Date;
}>;

export type ProductVariant = SingleProduct &
  Readonly<{ groupId: string; variantKey: string }>;

/** Una fila del catálogo: un producto suelto o un modelo con sus variantes en orden. */
export type CatalogEntry =
  | Readonly<{ kind: "product"; product: Product }>
  | Readonly<{
      kind: "group";
      group: ProductGroup;
      variants: readonly ProductVariant[];
    }>;
