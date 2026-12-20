import { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import type {
  CurrentModifier,
  ModifierSyncPlan,
} from "@/modifier/use-cases/plan-modifier-sync";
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

// ---------------------------------------------------------------------------
// Escritura de la API de integraciones (T2). Todas reciben `tx`: corren dentro
// de la transacción que abre el caso de uso, con un número fijo de enunciados.
// ---------------------------------------------------------------------------

/**
 * Cuántos de los productos existen en la empresa (un `count`). Los ids deben
 * venir sin repetir.
 */
export async function countCompanyProducts(
  companyId: string,
  productIds: string[],
  db: Db,
): Promise<number> {
  if (!productIds.length) return 0;
  return db.product.count({ where: { companyId, id: { in: productIds } } });
}

/** Ids de esos productos que no existen en la empresa (solo en la ruta de error). */
export async function findMissingCompanyProducts(
  companyId: string,
  productIds: string[],
  db: Db,
): Promise<string[]> {
  const found = await db.product.findMany({
    where: { companyId, id: { in: productIds } },
    select: { id: true },
  });
  const present = new Set(found.map((p) => p.id));
  return productIds.filter((id) => !present.has(id));
}

/**
 * Bloquea (`FOR UPDATE`) el modificador gestionado por (`companyId`,
 * `externalRef`) y lo lee con opciones y asignaciones. `null` si no existe: no
 * hay fila que bloquear y de la carrera de dos altas se encarga la unicidad.
 */
export async function findManagedModifierForUpdate(
  companyId: string,
  externalRef: string,
  db: Db,
): Promise<CurrentModifier | null> {
  const locked = await db.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT "id" FROM "Modifier"
    WHERE "companyId" = ${companyId} AND "externalRef" = ${externalRef}
    FOR UPDATE`);
  if (!locked.length) return null;

  const row = await db.modifier.findUniqueOrThrow({
    where: { id: locked[0].id },
    include: {
      options: { orderBy: optionsOrder },
      products: { select: { productId: true, sortOrder: true } },
    },
  });
  return {
    id: row.id,
    name: row.name,
    minSelect: row.minSelect,
    maxSelect: row.maxSelect,
    active: row.active,
    sortOrder: row.sortOrder,
    options: row.options.map(toOptionView),
    assignments: row.products.map((p) => ({
      productId: p.productId,
      sortOrder: p.sortOrder,
    })),
  };
}

export type AppliedModifierSync = Readonly<{
  modifierId: string;
  /** Opciones propias de la API (sin la implícita), desactivadas incluidas. */
  options: ReadonlyArray<{ id: string; externalRef: string; active: boolean }>;
}>;

/**
 * Aplica el plan en lotes: el modificador (alta o cambio), `createMany` de
 * opciones nuevas, un `UPDATE … FROM (VALUES …)` de las que cambian,
 * `createMany` / `deleteMany` / `updateMany` de las asignaciones y una lectura
 * final de las opciones. Un plan vacío no escribe nada.
 */
export async function applyModifierSyncPlan(
  companyId: string,
  externalRef: string,
  current: CurrentModifier | null,
  plan: ModifierSyncPlan,
  db: Db,
): Promise<AppliedModifierSync> {
  let modifierId = current?.id;

  if (plan.create) {
    if (!plan.modifier) throw new Error("El alta de un modificador exige sus campos");
    const created = await db.modifier.create({
      data: { companyId, externalRef, ...plan.modifier },
      select: { id: true },
    });
    modifierId = created.id;
  } else if (!plan.isEmpty && modifierId) {
    // `updatedAt` cambia con cualquier escritura del plan: es la versión del catálogo.
    await db.modifier.update({
      where: { id: modifierId },
      data: { ...(plan.modifier ?? {}), updatedAt: new Date() },
      select: { id: true },
    });
  }
  if (!modifierId) throw new Error("Modificador sin id");

  if (plan.optionsToCreate.length) {
    await db.modifierOption.createMany({
      data: plan.optionsToCreate.map((option) => ({
        companyId,
        modifierId: modifierId as string,
        ...option,
      })),
    });
  }

  if (plan.optionsToUpdate.length) {
    const rows = plan.optionsToUpdate.map(
      (u) => Prisma.sql`(${u.id}::text, ${u.name ?? null}::text, ${
        u.cost !== undefined ? u.cost.toString() : null
      }::numeric, ${u.active ?? null}::boolean, ${u.sortOrder ?? null}::integer)`,
    );
    await db.$executeRaw(Prisma.sql`
      UPDATE "ModifierOption" AS o SET
        "name" = COALESCE(v."name", o."name"),
        "cost" = COALESCE(v."cost", o."cost"),
        "active" = COALESCE(v."active", o."active"),
        "sortOrder" = COALESCE(v."sortOrder", o."sortOrder"),
        "updatedAt" = now()
      FROM (VALUES ${Prisma.join(rows)}) AS v("id", "name", "cost", "active", "sortOrder")
      WHERE o."id" = v."id"
        AND o."modifierId" = ${modifierId}
        AND o."companyId" = ${companyId}`);
  }

  if (plan.assignmentsToAdd.length) {
    await db.productModifier.createMany({
      data: plan.assignmentsToAdd.map((a) => ({
        companyId,
        modifierId: modifierId as string,
        ...a,
      })),
    });
  }
  if (plan.assignmentsToRemove.length) {
    await db.productModifier.deleteMany({
      where: {
        companyId,
        modifierId,
        productId: { in: [...plan.assignmentsToRemove] },
      },
    });
  }
  if (plan.assignmentsToReorder.length) {
    // Todas las asignaciones de un modificador comparten su `sortOrder`.
    await db.productModifier.updateMany({
      where: {
        companyId,
        modifierId,
        productId: { in: plan.assignmentsToReorder.map((a) => a.productId) },
      },
      data: { sortOrder: plan.assignmentsToReorder[0].sortOrder },
    });
  }

  const options = await db.modifierOption.findMany({
    where: { companyId, modifierId, implicit: false },
    orderBy: optionsOrder,
    select: { id: true, externalRef: true, active: true },
  });
  return {
    modifierId,
    options: options.map((o) => ({
      id: o.id,
      externalRef: o.externalRef as string,
      active: o.active,
    })),
  };
}
