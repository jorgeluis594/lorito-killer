import { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { log } from "@/lib/log";
import type { response } from "@/lib/types";
import {
  PackageProductType,
  SingleProductType,
  type Product,
  type ProductSortParams,
} from "@/product/types";
import { prismaToProduct, type GetManyParams } from "@/product/db_repository";
import { ProductGroupOptionsSchema } from "@/product/groups/schema";
import { sortVariants } from "@/product/groups/use-cases/variant-identity";
import type { CatalogEntry, ProductVariant } from "@/product/groups/types";

type CatalogParams = GetManyParams;

/** Cómo se busca el texto: los tres pasos de `getMany`, en el mismo orden. */
type SearchMode = "vector" | "prefix" | "partial";

const GROUP_KEY = Prisma.sql`COALESCE(p."groupId", p."id")`;

/** Columnas por las que se puede ordenar y su agregado por fila del catálogo. */
const SQL_ORDERABLE_CATALOG_COLUMNS = {
  name: Prisma.sql`MIN(COALESCE(g."name", p."name"))`,
  stock: Prisma.sql`SUM(p."stock")`,
  createdAt: Prisma.sql`MAX(p."createdAt")`,
} satisfies Record<string, Prisma.Sql>;

const buildCatalogOrderBy = (sortBy?: ProductSortParams) => {
  const orderBy: Prisma.Sql[] = [];

  for (const [key, direction] of Object.entries(sortBy ?? {})) {
    const column =
      SQL_ORDERABLE_CATALOG_COLUMNS[
        key as keyof typeof SQL_ORDERABLE_CATALOG_COLUMNS
      ];
    if (!column || (direction !== "asc" && direction !== "desc")) continue;
    orderBy.push(
      direction === "asc"
        ? Prisma.sql`${column} ASC`
        : Prisma.sql`${column} DESC`,
    );
  }

  orderBy.push(Prisma.sql`SUM(p."stock") DESC`, Prisma.sql`${GROUP_KEY} ASC`);

  return Prisma.join(orderBy, ", ");
};

const normalizeQuery = (q?: string | null) => {
  const normalized = q?.trim();
  return normalized ? normalized : null;
};

const prefixTsQuery = (q: string) => {
  const tokens = q.match(/[\p{L}\p{N}_]+/gu) ?? [];
  return tokens.length > 0 ? tokens.map((t) => `${t}:*`).join(" & ") : null;
};

const escapeLike = (value: string) => value.replace(/[\\%_]/g, "\\$&");

const searchCondition = (mode: SearchMode | null, q: string | null) => {
  if (!mode || !q) return { cte: Prisma.empty, from: Prisma.empty, where: [] };

  if (mode === "partial") {
    const pattern = `%${escapeLike(q)}%`;
    return {
      cte: Prisma.empty,
      from: Prisma.empty,
      where: [
        Prisma.sql`(p."name" ILIKE ${pattern} OR p."sku" ILIKE ${pattern} OR p."description" ILIKE ${pattern})`,
      ],
    };
  }

  const query =
    mode === "vector"
      ? Prisma.sql`SELECT websearch_to_tsquery('simple', unaccent(${q})) AS value`
      : Prisma.sql`SELECT to_tsquery('simple', unaccent(${prefixTsQuery(q)})) AS value`;

  return {
    cte: Prisma.sql`WITH search_query AS (${query})`,
    from: Prisma.sql`CROSS JOIN search_query`,
    where: [Prisma.sql`p."searchVector" @@ search_query.value`],
  };
};

const buildSource = (
  { companyId, categoryId, productType, includeHidden, stock }: CatalogParams,
  mode: SearchMode | null,
  q: string | null,
) => {
  const search = searchCondition(mode, q);
  const where: Prisma.Sql[] = [
    Prisma.sql`p."companyId" = ${companyId}`,
    ...search.where,
  ];

  if (!includeHidden) where.push(Prisma.sql`p."hidden" = false`);

  if (productType) {
    where.push(
      Prisma.sql`p."productType"::text = ${
        productType === PackageProductType
          ? "PACKAGE_PRODUCT"
          : "SINGLE_PRODUCT"
      }`,
    );
  }

  if (stock === "zero") {
    where.push(
      Prisma.sql`p."productType"::text = 'SINGLE_PRODUCT'`,
      Prisma.sql`p."stock" = 0`,
    );
  }

  if (categoryId) {
    where.push(
      Prisma.sql`EXISTS (
        SELECT 1
        FROM "_CategoryToProduct" category_product
        WHERE category_product."A" = ${categoryId}
          AND category_product."B" = p."id"
      )`,
    );
  }

  return {
    cte: search.cte,
    from: Prisma.sql`FROM "Product" p LEFT JOIN "ProductGroup" g ON g."id" = p."groupId" AND g."companyId" = p."companyId" ${search.from}`,
    where: Prisma.sql`WHERE ${Prisma.join(where, " AND ")}`,
  };
};

const countKeys = async (
  params: CatalogParams,
  mode: SearchMode | null,
  q: string | null,
) => {
  const { cte, from, where } = buildSource(params, mode, q);
  const rows = await prisma().$queryRaw<{ count: number }[]>(Prisma.sql`
    ${cte}
    SELECT COUNT(DISTINCT ${GROUP_KEY})::int AS count
    ${from}
    ${where}
  `);
  return rows[0]?.count ?? 0;
};

/** Primer paso de búsqueda con resultados, y cuántas filas del catálogo da. */
const resolveSearch = async (
  params: CatalogParams,
  q: string | null,
): Promise<{ mode: SearchMode | null; count: number }> => {
  if (!q) return { mode: null, count: await countKeys(params, null, null) };

  const modes: SearchMode[] = prefixTsQuery(q)
    ? ["vector", "prefix", "partial"]
    : ["vector", "partial"];
  let count = 0;
  for (const mode of modes) {
    count = await countKeys(params, mode, q);
    if (count > 0) return { mode, count };
  }
  return { mode: "partial", count: 0 };
};

export const getCatalogTotal = async (
  params: Omit<CatalogParams, "sortBy" | "limit" | "pageNumber">,
): Promise<response<number>> => {
  try {
    const { count } = await resolveSearch(params, normalizeQuery(params.q));
    return { success: true, data: count };
  } catch (error: any) {
    log.error("product_catalog_failed", {
      companyId: params.companyId,
      stage: "count",
      err: error,
    });
    return { success: false, message: error.message };
  }
};

const findKeys = async (
  params: CatalogParams,
  mode: SearchMode | null,
  q: string | null,
) => {
  const { cte, from, where } = buildSource(params, mode, q);
  const { limit, pageNumber, sortBy } = params;
  const offset = pageNumber && limit ? (pageNumber - 1) * limit : undefined;

  const rows = await prisma().$queryRaw<{ key: string }[]>(Prisma.sql`
    ${cte}
    SELECT ${GROUP_KEY} AS "key"
    ${from}
    ${where}
    GROUP BY ${GROUP_KEY}
    ORDER BY ${buildCatalogOrderBy(sortBy)}
    ${limit ? Prisma.sql`LIMIT ${limit}` : Prisma.empty}
    ${offset ? Prisma.sql`OFFSET ${offset}` : Prisma.empty}
  `);
  return rows.map((row) => row.key);
};

const isVariant = (product: Product): product is ProductVariant =>
  product.type === SingleProductType &&
  typeof product.groupId === "string" &&
  typeof product.variantKey === "string";

export const getCatalogEntries = async (
  params: CatalogParams,
): Promise<response<CatalogEntry[]>> => {
  const { companyId, includeHidden } = params;
  let stage = "keys";

  try {
    const q = normalizeQuery(params.q);
    // Sin texto no hace falta contar: la consulta de claves ya trae la página.
    const mode = q ? (await resolveSearch(params, q)).mode : null;
    const keys = await findKeys(params, mode, q);
    if (keys.length === 0) return { success: true, data: [] };

    stage = "load";
    const [rows, groupRows] = await Promise.all([
      prisma().product.findMany({
        where: {
          companyId,
          OR: [
            { id: { in: keys }, groupId: null },
            {
              groupId: { in: keys },
              ...(includeHidden ? {} : { hidden: false }),
            },
          ],
        },
        include: { photos: true, categories: true },
      }),
      prisma().productGroup.findMany({
        where: { companyId, id: { in: keys } },
      }),
    ]);
    // `prismaToProduct` solo consulta la base para los packs, igual que `getMany`.
    const products = await Promise.all(rows.map((row) => prismaToProduct(row)));

    const productsByKey = new Map<string, Product[]>();
    for (const product of products) {
      const key = product.groupId ?? product.id!;
      productsByKey.set(key, [...(productsByKey.get(key) ?? []), product]);
    }
    const groupsById = new Map(groupRows.map((group) => [group.id, group]));

    const entries: CatalogEntry[] = [];
    for (const key of keys) {
      const members = productsByKey.get(key) ?? [];
      const row = groupsById.get(key);
      const options = row
        ? ProductGroupOptionsSchema.safeParse(row.options)
        : null;

      if (row && options?.success) {
        const variants = sortVariants(options.data, members.filter(isVariant));
        // Sin variantes visibles al cargar: no hay fila que mostrar.
        if (variants.length === 0) continue;
        entries.push({
          kind: "group",
          group: {
            id: row.id,
            companyId: row.companyId,
            name: row.name,
            options: options.data,
            updatedAt: row.updatedAt,
          },
          variants,
        });
        continue;
      }

      if (row) {
        log.error("product_group_options_invalid", {
          companyId,
          groupId: row.id,
        });
      }
      for (const product of members) entries.push({ kind: "product", product });
    }

    return { success: true, data: entries };
  } catch (error: any) {
    log.error("product_catalog_failed", { companyId, stage, err: error });
    return { success: false, message: error.message };
  }
};
