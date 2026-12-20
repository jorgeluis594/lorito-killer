import type { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import type {
  CatalogModifier,
  ManagedModifier,
  ModifierOptionView,
  SaleModifier,
} from "./types";

/** Cliente raíz o `tx` de una transacción explícita. */
type Db = Prisma.TransactionClient;

const optionsOrder = [
  { sortOrder: "asc" },
  { createdAt: "asc" },
  { id: "asc" },
] satisfies Prisma.ModifierOptionOrderByWithRelationInput[];

type OptionRow = Prisma.ModifierOptionGetPayload<object>;

const toOptionView = (option: OptionRow): ModifierOptionView => ({
  id: option.id,
  name: option.name,
  cost: option.cost,
  implicit: option.implicit,
  active: option.active,
  sortOrder: option.sortOrder,
  externalRef: option.externalRef,
});

/**
 * Modificadores asignados a cada producto, con todas sus opciones (también las
 * inactivas, para que la validación distinga «desconocida» de «inactiva»).
 * Un modificador asignado a varios productos aparece una vez por producto; el
 * orden del resultado es el de la ficha (`ProductModifier.sortOrder`). Solo lee: no valida ni filtra por actividad.
 */
export async function findSaleModifiers(
  companyId: string,
  productIds: string[],
  db: Db = prisma(),
): Promise<SaleModifier[]> {
  const uniqueProductIds = [...new Set(productIds)];
  if (!uniqueProductIds.length) return [];

  const assignments = await db.productModifier.findMany({
    where: { companyId, productId: { in: uniqueProductIds } },
    orderBy: [{ sortOrder: "asc" }, { modifierId: "asc" }],
    include: {
      modifier: { include: { options: { orderBy: optionsOrder } } },
    },
  });

  return assignments
    .filter((assignment) => assignment.modifier.companyId === companyId)
    .map(({ productId, modifier }) => ({
      id: modifier.id,
      productId,
      name: modifier.name,
      minSelect: modifier.minSelect,
      maxSelect: modifier.maxSelect,
      active: modifier.active,
      sortOrder: modifier.sortOrder,
      externalRef: modifier.externalRef,
      options: modifier.options.map(toOptionView),
    }));
}

/**
 * Modificadores gestionados por la integración que coinciden con las
 * referencias, con las ids de sus productos asignados.
 */
export async function findManagedModifiersByRefs(
  companyId: string,
  externalRefs: string[],
  db: Db = prisma(),
): Promise<ManagedModifier[]> {
  const refs = [...new Set(externalRefs)];
  if (!refs.length) return [];

  const rows = await db.modifier.findMany({
    where: { companyId, externalRef: { in: refs } },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    include: {
      options: { orderBy: optionsOrder },
      products: {
        select: { productId: true },
        orderBy: [{ sortOrder: "asc" }, { productId: "asc" }],
      },
    },
  });

  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    minSelect: row.minSelect,
    maxSelect: row.maxSelect,
    active: row.active,
    sortOrder: row.sortOrder,
    externalRef: row.externalRef as string,
    options: row.options.map(toOptionView),
    productIds: row.products.map((p) => p.productId),
  }));
}

const catalogInclude = {
  options: { orderBy: optionsOrder },
  _count: { select: { products: true } },
} satisfies Prisma.ModifierInclude;

type CatalogRow = Prisma.ModifierGetPayload<{ include: typeof catalogInclude }>;

const toCatalogModifier = (row: CatalogRow): CatalogModifier => ({
  id: row.id,
  name: row.name,
  minSelect: row.minSelect,
  maxSelect: row.maxSelect,
  active: row.active,
  sortOrder: row.sortOrder,
  externalRef: row.externalRef,
  options: row.options.map(toOptionView),
  productCount: row._count.products,
  updatedAt: row.updatedAt,
});

/** Catálogo de Configuración: activos e inactivos, del ERP y gestionados. */
export async function listCatalogModifiers(
  companyId: string,
  db: Db = prisma(),
): Promise<CatalogModifier[]> {
  const rows = await db.modifier.findMany({
    where: { companyId },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }, { id: "asc" }],
    include: catalogInclude,
  });
  return rows.map(toCatalogModifier);
}

export async function findCatalogModifier(
  companyId: string,
  id: string,
  db: Db = prisma(),
): Promise<CatalogModifier | null> {
  const row = await db.modifier.findFirst({
    where: { id, companyId },
    include: catalogInclude,
  });
  return row ? toCatalogModifier(row) : null;
}
