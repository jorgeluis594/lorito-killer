import type { response } from "@/lib/types";
import type { Photo, Product, SortKey } from "@/product/types";
import type { CatalogEntry } from "@/product/groups/types";

export type GetCatalogParams = {
  q?: string | null;
  categoryId?: string | null;
  limit?: number;
  sortBy?: SortKey;
};

const reviveProduct = <T extends Product>(product: T): T => ({
  ...product,
  createdAt: new Date(product.createdAt!),
  updatedAt: new Date(product.updatedAt!),
  photos: (product.photos || []).map(
    (photo): Photo => ({ ...photo, createdAt: new Date(photo.createdAt!) }),
  ),
});

export const getCatalog = async (
  params: GetCatalogParams = {},
): Promise<response<CatalogEntry[]>> => {
  const searchParams: Record<string, string> = {};
  if (params.q) searchParams["q"] = params.q;
  if (params.categoryId) searchParams["categoryId"] = params.categoryId;
  if (params.sortBy) searchParams["sortBy"] = params.sortBy;
  if (params.limit) searchParams["limit"] = String(params.limit);

  const res = await fetch(
    `/api/products/catalog?${new URLSearchParams(searchParams)}`,
    { method: "GET" },
  );
  if (!res.ok) return { success: false, message: "Error fetching products" };

  const data = (await res.json()) as response<CatalogEntry[]>;
  if (!data.success) return data;

  return {
    ...data,
    data: data.data.map(
      (entry): CatalogEntry =>
        entry.kind === "product"
          ? { kind: "product", product: reviveProduct(entry.product) }
          : {
              kind: "group",
              group: {
                ...entry.group,
                updatedAt: new Date(entry.group.updatedAt),
              },
              variants: entry.variants.map(reviveProduct),
            },
    ),
  };
};
