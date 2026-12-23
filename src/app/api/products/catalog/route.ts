import { NextResponse } from "next/server";
import { protectedRoute } from "@/authorization/server";
import { sortOptions } from "@/product/constants";
import type { ProductSortParams, SortKey } from "@/product/types";
import { getCatalogEntries } from "@/product/groups/catalog-repository";

export const revalidate = 0;

/** Productos agrupados para Nueva venta. Nunca devuelve ocultos. */
export const GET = protectedRoute(
  { resource: "products", action: "read" },
  async (req, user) => {
    const { searchParams } = new URL(req.url);

    const sortKey = searchParams.get("sortBy") as SortKey | null;
    const limit = Number.parseInt(searchParams.get("limit") ?? "", 10);
    const sortBy: ProductSortParams =
      sortKey && sortOptions[sortKey]
        ? sortOptions[sortKey]!.value
        : { createdAt: "desc" };

    const response = await getCatalogEntries({
      companyId: user.companyId,
      q: searchParams.get("q"),
      categoryId: searchParams.get("categoryId"),
      sortBy,
      limit: limit > 0 ? limit : undefined,
      includeHidden: false,
    });

    return NextResponse.json(response, {
      status: response.success ? 200 : 500,
    });
  },
);
