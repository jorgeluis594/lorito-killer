import { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import type { ErrorResponse, successResponse } from "@/lib/types";
import { isManagedExternally, managedMessage } from "@/modifier/use-cases/managed";
import {
  planModifierEdit,
  type ModifierEditRejection,
} from "@/modifier/use-cases/plan-modifier-edit";
import type { ModifierFormValues } from "@/modifier/schema";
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

// ---------------------------------------------------------------------------
// Escrituras de sesión del catálogo y de la ficha de producto (T11). Reciben
// `tx`: corren dentro de la transacción que abre la acción o el producto.
// ---------------------------------------------------------------------------

/** Índice único parcial: nombre único entre los modificadores activos del ERP. */
export const MODIFIER_NAME_INDEX = "Modifier_companyId_lower_name_active_erp_key";

/** `true` si el `P2002` viene del índice del nombre y no de otra restricción. */
export function isModifierNameViolation(error: unknown): boolean {
  if (
    !(error instanceof Prisma.PrismaClientKnownRequestError) ||
    error.code !== "P2002"
  ) {
    return false;
  }
  const target = (error.meta as { target?: unknown } | undefined)?.target;
  return Array.isArray(target)
    ? target.includes(MODIFIER_NAME_INDEX)
    : target === MODIFIER_NAME_INDEX;
}

export const MODIFIER_CHANGED_MESSAGE =
  "Este modificador cambió mientras lo editabas. Recarga para ver la versión actual y vuelve a aplicar tus cambios";
export const DUPLICATE_MODIFIER_NAME_MESSAGE = "Ya hay un modificador con ese nombre";
export const MODIFIER_UNAVAILABLE_MESSAGE = "Este modificador ya no se puede asignar";

export type ModifierFormField = ModifierEditRejection["field"] | "cost";

/** Rechazo de una escritura de catálogo; `field` dice qué campo marcar. */
export type ModifierSaveFailure = ErrorResponse & { field?: ModifierFormField };
export type ModifierSaveResult =
  | successResponse<CatalogModifier>
  | ModifierSaveFailure;

const normalizeName = (name: string) => name.trim().toLocaleLowerCase("es");

/**
 * Crea o edita un modificador del ERP. Bloquea la fila, rechaza lo gestionado,
 * compara la versión (`updatedAt`) con la que vio quien edita y aplica
 * `planModifierEdit`. Desactiva, no borra, y toca siempre `updatedAt`.
 * El nombre único entre los activos del ERP lo garantiza el índice parcial; la
 * lectura previa solo da el mensaje sin abortar la transacción.
 */
export async function saveCatalogModifier(
  companyId: string,
  form: ModifierFormValues,
  db: Db,
  integrationName?: string | null,
): Promise<ModifierSaveResult> {
  let currentOptions: ModifierOptionView[] = [];

  if (form.id) {
    const locked = await db.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT "id" FROM "Modifier"
      WHERE "id" = ${form.id} AND "companyId" = ${companyId}
      FOR UPDATE`);
    if (!locked.length) {
      return { success: false, message: "No encontramos este modificador" };
    }
    const row = await db.modifier.findUniqueOrThrow({
      where: { id: form.id },
      include: { options: { orderBy: optionsOrder } },
    });
    if (isManagedExternally(row)) {
      return {
        success: false,
        type: "ManagedExternally",
        message: managedMessage(integrationName),
      };
    }
    if (
      !form.expectedUpdatedAt ||
      row.updatedAt.getTime() !== new Date(form.expectedUpdatedAt).getTime()
    ) {
      return {
        success: false,
        type: "ModifierChanged",
        message: MODIFIER_CHANGED_MESSAGE,
      };
    }
    currentOptions = row.options.map(toOptionView);
  }

  const planned = planModifierEdit(
    form.id ? { options: currentOptions } : null,
    {
      name: form.name,
      kind: form.kind,
      cost: form.cost !== undefined ? new Prisma.Decimal(form.cost) : null,
      options: form.options.map((option) => ({
        id: option.id,
        name: option.name,
        cost: new Prisma.Decimal(option.cost),
        active: option.active,
      })),
      minSelect: form.minSelect,
      maxSelect: form.maxSelect,
      active: form.active,
    },
  );
  if (!planned.success) {
    return { success: false, message: planned.message, field: planned.field };
  }
  const { plan } = planned;

  if (plan.modifier.active) {
    const clash = await db.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT "id" FROM "Modifier"
      WHERE "companyId" = ${companyId}
        AND "externalRef" IS NULL
        AND "active" = true
        AND lower("name") = lower(${plan.modifier.name})
        AND "id" <> ${form.id ?? ""}
      LIMIT 1`);
    if (clash.length) {
      return {
        success: false,
        message: DUPLICATE_MODIFIER_NAME_MESSAGE,
        field: "name",
      };
    }
  }

  let modifierId = form.id;
  if (modifierId) {
    // El filtro `externalRef: null` va en la propia escritura: lo gestionado nunca se toca.
    const updated = await db.modifier.updateMany({
      where: { id: modifierId, companyId, externalRef: null },
      data: { ...plan.modifier, updatedAt: new Date() },
    });
    if (updated.count !== 1) {
      return {
        success: false,
        type: "ManagedExternally",
        message: managedMessage(integrationName),
      };
    }
  } else {
    const created = await db.modifier.create({
      data: { companyId, externalRef: null, ...plan.modifier },
      select: { id: true },
    });
    modifierId = created.id;
  }

  if (plan.optionsToCreate.length) {
    await db.modifierOption.createMany({
      data: plan.optionsToCreate.map((option) => ({
        companyId,
        modifierId: modifierId as string,
        ...option,
      })),
    });
  }
  for (const { id, ...data } of plan.optionsToUpdate) {
    await db.modifierOption.updateMany({
      where: { id, modifierId, companyId, externalRef: null },
      data,
    });
  }

  const saved = await findCatalogModifier(companyId, modifierId, db);
  if (!saved) throw new Error("El modificador guardado no se pudo leer");
  return { success: true, data: saved };
}

export type ProductModifiersFailure = ErrorResponse & {
  type: "ModifierUnavailable" | "DuplicateModifierName";
  modifierIds: string[];
};
export type SetProductModifiersResult =
  | successResponse<{ modifierIds: string[] }>
  | ProductModifiersFailure
  | (ErrorResponse & { type?: undefined });

/**
 * Ids asignados a un producto en el orden de la ficha: primero los gestionados
 * por la integración (por su orden), después los del ERP.
 */
export async function findProductModifierIds(
  companyId: string,
  productId: string,
  db: Db = prisma(),
): Promise<string[]> {
  const rows = await db.productModifier.findMany({
    where: { companyId, productId },
    orderBy: [{ sortOrder: "asc" }, { modifierId: "asc" }],
    select: {
      modifierId: true,
      modifier: { select: { externalRef: true, companyId: true } },
    },
  });
  const own = rows.filter((row) => row.modifier.companyId === companyId);
  const managed = own.filter((row) => row.modifier.externalRef != null);
  const erp = own.filter((row) => row.modifier.externalRef == null);
  return [...managed, ...erp].map((row) => row.modifierId);
}

/**
 * Escribe las asignaciones del ERP de un producto en el orden recibido y
 * conserva las gestionadas, que van primero. Relee los modificadores dentro de
 * la transacción: rechaza (sin guardar nada) uno de otra empresa, uno nuevo
 * inactivo o gestionado (`ModifierUnavailable`) y un nombre que ya tiene otro
 * modificador del producto (`DuplicateModifierName`). Una asignación que ya
 * existía y pasó a inactiva se conserva.
 */
export async function setProductModifiers(
  companyId: string,
  productId: string,
  modifierIds: ReadonlyArray<string>,
  db: Db,
): Promise<SetProductModifiersResult> {
  const requested = [...new Set(modifierIds)];

  const product = await db.product.findFirst({
    where: { id: productId, companyId },
    select: { id: true },
  });
  if (!product) return { success: false, message: "Producto no encontrado" };

  const assigned = await db.productModifier.findMany({
    where: { productId, companyId },
    select: {
      modifierId: true,
      sortOrder: true,
      modifier: { select: { name: true, externalRef: true } },
    },
  });
  const assignedIds = new Set(assigned.map((a) => a.modifierId));
  const managedAssigned = assigned
    .filter((a) => a.modifier.externalRef != null)
    .sort((a, b) => a.sortOrder - b.sortOrder);

  const found = requested.length
    ? await db.modifier.findMany({
        where: { id: { in: requested }, companyId },
        select: { id: true, name: true, active: true, externalRef: true },
      })
    : [];
  const byId = new Map(found.map((modifier) => [modifier.id, modifier]));

  const unavailable = requested.filter((id) => {
    const modifier = byId.get(id);
    if (!modifier) return true;
    if (assignedIds.has(id)) return false;
    return !modifier.active || modifier.externalRef != null;
  });
  if (unavailable.length) {
    return {
      success: false,
      type: "ModifierUnavailable",
      modifierIds: unavailable,
      message: MODIFIER_UNAVAILABLE_MESSAGE,
    };
  }

  const erpIds = requested.filter((id) => byId.get(id)!.externalRef == null);

  // Nombre repetido en el producto: gestionados que se conservan + lista del ERP.
  const finalSet = [
    ...managedAssigned.map((a) => ({
      id: a.modifierId,
      name: a.modifier.name,
    })),
    ...erpIds.map((id) => ({ id, name: byId.get(id)!.name })),
  ];
  for (const id of erpIds.filter((id) => !assignedIds.has(id))) {
    const added = byId.get(id)!;
    const key = normalizeName(added.name);
    const clashes = finalSet.filter(
      (other) => other.id !== id && normalizeName(other.name) === key,
    );
    if (clashes.length) {
      return {
        success: false,
        type: "DuplicateModifierName",
        modifierIds: [id, ...clashes.map((other) => other.id)],
        message: `Este producto ya tiene un modificador llamado «${added.name}». Cambia el nombre de uno de los dos`,
      };
    }
  }

  await db.productModifier.deleteMany({
    where: {
      productId,
      companyId,
      modifierId: { notIn: erpIds },
      modifier: { externalRef: null },
    },
  });

  // Las del ERP van después de las gestionadas: su orden parte del mayor orden gestionado.
  const offset =
    managedAssigned.reduce((max, a) => Math.max(max, a.sortOrder), -1) + 1;
  const currentOrder = new Map(assigned.map((a) => [a.modifierId, a.sortOrder]));
  const toCreate: { modifierId: string; sortOrder: number }[] = [];
  for (const [index, id] of erpIds.entries()) {
    const sortOrder = offset + index;
    if (!assignedIds.has(id)) {
      toCreate.push({ modifierId: id, sortOrder });
    } else if (currentOrder.get(id) !== sortOrder) {
      await db.productModifier.update({
        where: { productId_modifierId: { productId, modifierId: id } },
        data: { sortOrder },
      });
    }
  }
  if (toCreate.length) {
    await db.productModifier.createMany({
      data: toCreate.map((row) => ({ ...row, productId, companyId })),
    });
  }

  return {
    success: true,
    data: {
      modifierIds: [...managedAssigned.map((a) => a.modifierId), ...erpIds],
    },
  };
}
