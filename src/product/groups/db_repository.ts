import prisma, { basePrisma } from "@/lib/prisma";
import { log } from "@/lib/log";
import { Prisma } from "@prisma/client";
import type { ErrorResponse, response } from "@/lib/types";
import { setProductModifiers } from "@/modifier/db_repository";
import { assertActiveKitchen, prismaToProduct } from "@/product/db_repository";
import type { Photo } from "@/product/types";
import {
  ProductGroupOptionsSchema,
  type SaveProductGroupInput,
} from "@/product/groups/schema";
import type { ProductGroup, ProductVariant } from "@/product/groups/types";
import {
  planProductGroupSave,
  type ProductGroupState,
} from "@/product/groups/use-cases/plan-product-group-save";
import {
  DELETION_BLOCK_MESSAGE,
  sortVariants,
  variantDeletionBlock,
  variantLabel,
} from "@/product/groups/use-cases/variant-identity";

/** Un rechazo de la transacción: se deshace todo y se devuelve tal cual. */
class GroupSaveRejected extends Error {
  constructor(readonly rejection: response<never>) {
    super(rejection.success ? "" : rejection.message);
  }
}

const reject = (
  message: string,
  type: "ProductGroupInvalid" = "ProductGroupInvalid",
) => new GroupSaveRejected({ success: false, type, message });

const saveTimeout = () => {
  const value = Number(process.env.PRODUCT_GROUP_SAVE_TIMEOUT_MS);
  return Number.isFinite(value) && value > 0 ? value : 20_000;
};

const photoData = ({ name, size, key, type, url }: Photo) => ({
  name,
  size,
  key,
  type,
  url,
});

const readGroup = (row: {
  id: string;
  companyId: string;
  name: string;
  options: unknown;
  updatedAt: Date;
}): ProductGroup | null => {
  const options = ProductGroupOptionsSchema.safeParse(row.options);
  if (!options.success) {
    log.error("product_group_options_invalid", {
      companyId: row.companyId,
      groupId: row.id,
    });
    return null;
  }
  return {
    id: row.id,
    companyId: row.companyId,
    name: row.name,
    options: options.data,
    updatedAt: row.updatedAt,
  };
};

/** El grupo con todas sus variantes, también las ocultas, en el orden de las opciones. */
export const findProductGroup = async (
  companyId: string,
  groupId: string,
): Promise<response<{ group: ProductGroup; variants: ProductVariant[] }>> => {
  try {
    const row = await prisma().productGroup.findFirst({
      where: { id: groupId, companyId },
      include: {
        products: { include: { photos: true, categories: true } },
      },
    });
    if (!row) return { success: false, message: "Producto no encontrado" };
    const group = readGroup(row);
    if (!group)
      return {
        success: false,
        message: "No se pudo leer el producto. Contacta a soporte.",
      };
    const variants = await Promise.all(
      row.products.map((product) => prismaToProduct(product)),
    );
    return {
      success: true,
      data: {
        group,
        variants: sortVariants(group.options, variants as ProductVariant[]),
      },
    };
  } catch (error) {
    log.error("product_group_find_failed", { companyId, groupId, err: error });
    return { success: false, message: "Error interno del servidor" };
  }
};

export type SavedProductGroup = {
  groupId: string;
  updatedAt: Date;
  created: number;
  updated: number;
  linked: number;
  deleted: number;
};

/** Ventas y packs de unos productos, para decidir si se pueden eliminar u ocultar. */
const salesAndPacks = async (tx: Prisma.TransactionClient, ids: string[]) => {
  const [sold, packs] = await Promise.all([
    tx.orderItem.groupBy({
      by: ["productId"],
      where: { productId: { in: ids } },
    }),
    tx.packageItem.findMany({
      where: { childProductId: { in: ids } },
      select: {
        childProductId: true,
        parentProduct: { select: { name: true } },
      },
    }),
  ]);
  return {
    soldIds: new Set(sold.map((row) => row.productId)),
    packNames: (productId: string) =>
      packs
        .filter((pack) => pack.childProductId === productId)
        .map((pack) => pack.parentProduct.name),
  };
};

/** Lee, bajo bloqueo, lo que el plan necesita. */
const readState = async (
  tx: Prisma.TransactionClient,
  companyId: string,
  input: SaveProductGroupInput,
): Promise<{
  state: ProductGroupState;
  /** Variantes existentes y, después, los productos que se convierten o vinculan en el orden de la ficha: de la primera que sobreviva heredan las nuevas y los vinculados. */
  references: { id: string; kitchenId: string | null }[];
  /** Cada producto leído, con su destino y si hoy está oculto. */
  known: Map<string, { kitchenId: string | null; hidden: boolean }>;
}> => {
  const [lockedGroup] = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "ProductGroup"
    WHERE id = ${input.groupId} AND "companyId" = ${companyId} FOR UPDATE`;
  const groupRow = lockedGroup
    ? await tx.productGroup.findFirst({
        where: { id: input.groupId, companyId },
      })
    : null;
  const group = groupRow ? readGroup(groupRow) : null;
  if (groupRow && !group)
    throw reject("No se pudo leer el producto. Contacta a soporte.");

  const requested = [
    ...input.variants.map((variant) => variant.productId),
    ...input.deletedProductIds,
  ];
  await tx.$queryRaw`
    SELECT id FROM "Product"
    WHERE "companyId" = ${companyId}
      AND ("groupId" = ${input.groupId} OR id = ANY(${requested}))
    ORDER BY id FOR UPDATE`;

  const products = await tx.product.findMany({
    where: {
      companyId,
      OR: [{ groupId: input.groupId }, { id: { in: requested } }],
    },
    include: { group: { select: { name: true } } },
    orderBy: { createdAt: "asc" },
  });
  const ids = products.map((product) => product.id);

  const [{ soldIds, packNames }, foreign] = await Promise.all([
    salesAndPacks(tx, ids),
    tx.product.findMany({
      where: {
        id: {
          in: input.variants
            .filter((v) => v.kind === "new")
            .map((v) => v.productId),
        },
        NOT: { companyId },
      },
      select: { id: true },
    }),
  ]);
  if (foreign.length > 0)
    throw new GroupSaveRejected({
      success: false,
      type: "ProductGroupInvalid",
      message: "Revisa las filas marcadas",
      rows: foreign.map((product) => ({
        productId: product.id,
        field: "product" as const,
        message: "Este producto ya existe",
      })),
    });

  const skus = input.variants.flatMap((variant) =>
    variant.sku ? [variant.sku.toLowerCase()] : [],
  );
  const owners = skus.length
    ? await tx.$queryRaw<{ sku: string; name: string }[]>`
        SELECT sku, name FROM "Product"
        WHERE "companyId" = ${companyId}
          AND lower(sku) = ANY(${skus})
          AND NOT (id = ANY(${requested}))`
    : [];

  // Las variantes guardadas primero; después, en el orden de la ficha, los
  // productos que se convierten o vinculan: el primero es el producto de la ficha.
  const byId = new Map(products.map((product) => [product.id, product]));
  const references = [
    ...products.filter((product) => product.groupId === input.groupId),
    ...input.variants
      .filter((variant) => variant.kind === "existing")
      .flatMap((variant) => {
        const product = byId.get(variant.productId);
        return product && product.groupId !== input.groupId ? [product] : [];
      }),
  ].map((product) => ({ id: product.id, kitchenId: product.kitchenId }));

  return {
    references,
    known: new Map(
      products.map((product) => [
        product.id,
        { kitchenId: product.kitchenId, hidden: product.hidden },
      ]),
    ),
    state: {
      group,
      products: products.map((product) => ({
        id: product.id,
        groupId: product.groupId,
        groupName: product.group?.name ?? null,
        variantKey: product.variantKey,
        productType: product.productType,
        unitType: product.unitType,
        name: product.name,
        stock: product.stock?.toNumber() ?? 0,
        hasSales: soldIds.has(product.id),
        packageNames: packNames(product.id),
      })),
      skuOwners: owners.map((owner) => ({
        sku: owner.sku,
        productName: owner.name,
      })),
    },
  };
};

/**
 * Guarda el grupo y todas sus variantes en una transacción: crea, convierte,
 * vincula, edita y elimina. Nunca escribe el stock de una variante guardada.
 */
export const saveProductGroup = async (
  companyId: string,
  input: SaveProductGroupInput,
): Promise<response<SavedProductGroup>> => {
  const startedAt = Date.now();
  let stage = "start";
  try {
    return await basePrisma().$transaction(
      async (tx) => {
        stage = "read_state";
        const { state, references, known } = await readState(
          tx,
          companyId,
          input,
        );

        stage = "plan";
        const planned = planProductGroupSave(input, state);
        if (!planned.success) throw new GroupSaveRejected(planned);
        const plan = planned.data;
        // El producto de la ficha: una variante guardada o, si no hay, el primero que se convierte o vincula.
        // Aunque se elimine en este guardado, su destino y sus modificadores se leen antes de borrar.
        const reference = references[0] ?? null;
        const previous = new Set(
          state.products
            .filter((product) => product.groupId === input.groupId)
            .map((product) => product.id),
        );

        stage = "kitchen";
        const kitchenId =
          input.kitchenId !== undefined ? input.kitchenId : undefined;
        // Una sola regla: toda variante que queda visible y es nueva, vinculada, pasa de oculta a visible
        // o cambia de destino valida el destino con el que termina. Una guardada que ya era visible y lo conserva, no.
        const toValidate = new Map<string, string[]>();
        for (const variant of [...plan.creates, ...plan.updates]) {
          if (variant.hidden) continue;
          const prior = known.get(variant.productId);
          const arrives = !prior || !previous.has(variant.productId);
          if (!arrives && !prior.hidden && kitchenId === undefined) continue;
          const ends =
            kitchenId !== undefined
              ? kitchenId
              : arrives
                ? reference?.kitchenId ?? null
                : prior!.kitchenId;
          if (ends)
            toValidate.set(ends, [
              ...(toValidate.get(ends) ?? []),
              variant.productId,
            ]);
        }
        for (const [kitchen, productIds] of toValidate) {
          try {
            await assertActiveKitchen(tx, companyId, kitchen);
          } catch {
            const labels = new Map(
              [...plan.creates, ...plan.updates].map((variant) => [
                variant.productId,
                variantLabel(plan.options, {
                  name: variant.name,
                  variantKey: variant.variantKey,
                }),
              ]),
            );
            throw rejectRows(
              "Revisa las filas marcadas",
              productIds.map((productId) => ({
                productId,
                field: "product" as const,
                message: `${labels.get(productId)}: el destino de preparación no está activo. Un administrador puede elegir otro, o desoculta el producto desde la lista para elegir uno`,
              })),
              "KitchenConfigurationRequired",
            );
          }
        }

        stage = "categories";
        const categoryIds = [...new Set(input.categoryIds)];
        const found = categoryIds.length
          ? await tx.category.count({
              where: {
                id: { in: categoryIds },
                OR: [{ companyId }, { companyId: null }],
              },
            })
          : 0;
        if (found !== categoryIds.length)
          throw reject("Una categoría no existe o pertenece a otra empresa");

        stage = "group";
        const groupData = {
          name: input.name.trim(),
          options: plan.options as unknown as Prisma.InputJsonValue,
        };
        let groupRow;
        if (state.group) {
          groupRow = await tx.productGroup.update({
            where: { id: input.groupId },
            data: { ...groupData, updatedAt: new Date() },
          });
        } else {
          try {
            groupRow = await tx.productGroup.create({
              data: { id: input.groupId, companyId, ...groupData },
            });
          } catch (error) {
            if (
              error instanceof Prisma.PrismaClientKnownRequestError &&
              error.code === "P2002"
            )
              throw new GroupSaveRejected({
                success: false,
                type: "ProductGroupExists",
                message: "Este producto ya fue creado",
              });
            throw error;
          }
        }

        stage = "modifiers_read";
        const sharedModifiers =
          input.modifierIds === undefined && reference
            ? (
                await tx.productModifier.findMany({
                  where: {
                    productId: reference.id,
                    companyId,
                    modifier: { externalRef: null, active: true },
                  },
                  orderBy: { sortOrder: "asc" },
                  select: { modifierId: true },
                })
              ).map((row) => row.modifierId)
            : [];

        stage = "write_products";
        if (plan.deletes.length > 0)
          await tx.product.deleteMany({
            where: {
              id: { in: [...plan.deletes] },
              companyId,
              groupId: input.groupId,
            },
          });

        const common = {
          description: input.description,
          categories: { set: categoryIds.map((id) => ({ id })) },
          ...(kitchenId !== undefined
            ? {
                kitchen: kitchenId
                  ? { connect: { id: kitchenId } }
                  : { disconnect: true },
              }
            : {}),
        };
        const fields = (variant: (typeof plan.updates)[number]) => ({
          name: variant.name,
          variantKey: variant.variantKey,
          sku: variant.sku,
          price: new Prisma.Decimal(variant.price),
          purchasePrice:
            variant.purchasePrice === null
              ? null
              : new Prisma.Decimal(variant.purchasePrice),
          hidden: variant.hidden,
        });
        for (const variant of plan.updates) {
          // Un vinculado toma el destino de la ficha: el indicado o, sin indicar, el del producto de la ficha.
          const linked = !previous.has(variant.productId);
          const inherited =
            linked && kitchenId === undefined
              ? reference?.kitchenId
                ? { kitchen: { connect: { id: reference.kitchenId } } }
                : { kitchen: { disconnect: true } }
              : {};
          await tx.product.update({
            where: { id: variant.productId },
            data: {
              ...fields(variant),
              ...common,
              ...inherited,
              group: { connect: { id: input.groupId } },
            },
          });
        }
        for (const variant of plan.creates) {
          await tx.product.create({
            data: {
              ...fields(variant),
              id: variant.productId,
              company: { connect: { id: companyId } },
              group: { connect: { id: input.groupId } },
              description: input.description,
              productType: "SINGLE_PRODUCT",
              unitType: "UNIT",
              stock: new Prisma.Decimal(variant.stock),
              categories: common.categories && {
                connect: categoryIds.map((id) => ({ id })),
              },
              ...(kitchenId !== undefined
                ? kitchenId
                  ? { kitchen: { connect: { id: kitchenId } } }
                  : {}
                : reference?.kitchenId
                  ? { kitchen: { connect: { id: reference.kitchenId } } }
                  : {}),
            },
          });
        }

        const written = [...plan.updates, ...plan.creates].map(
          (variant) => variant.productId,
        );

        stage = "photo";
        if (input.photo !== undefined) {
          await tx.photo.deleteMany({ where: { productId: { in: written } } });
          if (input.photo !== null) {
            const photo = photoData(input.photo as Photo);
            await tx.photo.createMany({
              data: written.map((productId) => ({ ...photo, productId })),
            });
          }
        }

        stage = "modifiers";
        // Sin lista no se tocan las variantes guardadas; las nuevas y las
        // vinculadas toman la lista del producto de la ficha.
        const linkedIds = plan.updates
          .filter(
            (variant) =>
              !previous.has(variant.productId) &&
              variant.productId !== reference?.id,
          )
          .map((variant) => variant.productId);
        const assignTo =
          input.modifierIds !== undefined
            ? written
            : [
                ...(sharedModifiers.length > 0
                  ? plan.creates.map((variant) => variant.productId)
                  : []),
                ...(reference ? linkedIds : []),
              ];
        for (const productId of assignTo) {
          const assigned = await setProductModifiers(
            companyId,
            productId,
            input.modifierIds ?? sharedModifiers,
            tx,
          );
          if (!assigned.success) throw new GroupSaveRejected(assigned);
        }

        return {
          success: true as const,
          data: {
            groupId: groupRow.id,
            updatedAt: groupRow.updatedAt,
            created: plan.creates.length,
            updated: plan.updates.filter((variant) =>
              previous.has(variant.productId),
            ).length,
            linked: plan.updates.filter(
              (variant) => !previous.has(variant.productId),
            ).length,
            deleted: plan.deletes.length,
          },
        };
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
        timeout: saveTimeout(),
        maxWait: 10_000,
      },
    );
  } catch (error) {
    if (error instanceof GroupSaveRejected) return error.rejection;
    log.error("product_group_save_failed", {
      companyId,
      groupId: input.groupId,
      stage,
      variantCount: input.variants.length,
      durationMs: Date.now() - startedAt,
      err: error,
    });
    return {
      success: false,
      message: "No se pudo guardar. Inténtalo nuevamente.",
    };
  }
};

/** Bloquea el grupo y sus productos, de la empresa, y los devuelve. */
const lockGroup = async (
  tx: Prisma.TransactionClient,
  companyId: string,
  groupId: string,
) => {
  const [group] = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "ProductGroup"
    WHERE id = ${groupId} AND "companyId" = ${companyId} FOR UPDATE`;
  if (!group)
    throw new GroupSaveRejected({
      success: false,
      message: "Producto no encontrado",
    });
  await tx.$queryRaw`
    SELECT id FROM "Product"
    WHERE "companyId" = ${companyId} AND "groupId" = ${groupId}
    ORDER BY id FOR UPDATE`;
  const row = await tx.productGroup.findFirst({
    where: { id: groupId, companyId },
  });
  return {
    options: (row && readGroup(row)?.options) || null,
    products: await tx.product.findMany({
      where: { companyId, groupId },
      orderBy: { createdAt: "asc" },
    }),
  };
};

type Locked = Awaited<ReturnType<typeof lockGroup>>["products"];
type Options = Awaited<ReturnType<typeof lockGroup>>["options"];

/** Una operación sobre todo el grupo, en una transacción, con el mismo manejo de rechazos que el guardado. */
const lifecycle = async <T>(
  stage: string,
  companyId: string,
  groupId: string,
  run: (
    tx: Prisma.TransactionClient,
    products: Locked,
    options: Options,
  ) => Promise<T>,
): Promise<response<T>> => {
  const startedAt = Date.now();
  try {
    return await basePrisma().$transaction(
      async (tx) => {
        const { products, options } = await lockGroup(tx, companyId, groupId);
        return {
          success: true as const,
          data: await run(tx, products, options),
        };
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
        timeout: saveTimeout(),
        maxWait: 10_000,
      },
    );
  } catch (error) {
    if (error instanceof GroupSaveRejected) return error.rejection;
    log.error("product_group_save_failed", {
      companyId,
      groupId,
      stage,
      durationMs: Date.now() - startedAt,
      err: error,
    });
    return {
      success: false,
      message: "No se pudo completar la acción. Inténtalo nuevamente.",
    };
  }
};

const rejectRows = (
  message: string,
  rows: NonNullable<ErrorResponse["rows"]>,
  type:
    | "ProductGroupInvalid"
    | "KitchenConfigurationRequired" = "ProductGroupInvalid",
) =>
  new GroupSaveRejected({
    success: false,
    type,
    message,
    rows,
  });

/**
 * Oculta o desoculta todas las variantes. Al ocultar rechaza si una está en un
 * pack; al desocultar valida el destino (`kitchenId` lo reemplaza en todas).
 */
export const setProductGroupHidden = (
  companyId: string,
  groupId: string,
  hidden: boolean,
  kitchenId?: string | null,
): Promise<response<{ groupId: string }>> =>
  lifecycle("hidden", companyId, groupId, async (tx, products, options) => {
    if (hidden) {
      const { packNames } = await salesAndPacks(
        tx,
        products.map((product) => product.id),
      );
      const rows = products.flatMap((product) => {
        const packs = packNames(product.id);
        return packs.length > 0
          ? [
              {
                productId: product.id,
                field: "hidden" as const,
                message: `${variantLabel(options, product)} está en el pack ${packs.join(", ")}. Quítala del pack para ocultar el producto`,
              },
            ]
          : [];
      });
      if (rows.length > 0)
        throw rejectRows("No se puede ocultar el producto", rows);
    } else {
      try {
        await assertActiveKitchen(
          tx,
          companyId,
          kitchenId !== undefined ? kitchenId : products[0]?.kitchenId,
        );
      } catch (error) {
        throw new GroupSaveRejected({
          success: false,
          type: "KitchenConfigurationRequired",
          message:
            error instanceof Error ? error.message : "La cocina no está activa",
        });
      }
    }
    await tx.product.updateMany({
      where: { companyId, groupId },
      data: {
        hidden,
        ...(kitchenId !== undefined && !hidden ? { kitchenId } : {}),
      },
    });
    // Una ficha abierta antes de este cambio recibe el aviso de cambio.
    await tx.productGroup.update({
      where: { id: groupId },
      data: { updatedAt: new Date() },
    });
    return { groupId };
  });

/** Las variantes vuelven a ser productos sueltos con su nombre completo, y el grupo se borra. */
export const ungroupProducts = (
  companyId: string,
  groupId: string,
): Promise<response<{ productIds: string[] }>> =>
  lifecycle("ungroup", companyId, groupId, async (tx, products) => {
    await tx.product.updateMany({
      where: { companyId, groupId },
      data: { groupId: null, variantKey: null },
    });
    await tx.productGroup.delete({ where: { id: groupId } });
    return { productIds: products.map((product) => product.id) };
  });

/** Elimina el grupo y sus variantes si todas cumplen `variantDeletionBlock`. */
export const deleteProductGroup = (
  companyId: string,
  groupId: string,
): Promise<response<{ productIds: string[] }>> =>
  lifecycle("delete", companyId, groupId, async (tx, products, options) => {
    const { soldIds, packNames } = await salesAndPacks(
      tx,
      products.map((product) => product.id),
    );
    const rows = products.flatMap((product) => {
      const block = variantDeletionBlock({
        hasSales: soldIds.has(product.id),
        stock: product.stock?.toNumber() ?? 0,
        packageNames: packNames(product.id),
      });
      return block
        ? [
            {
              productId: product.id,
              field: "delete" as const,
              message: `${variantLabel(options, product)} ${DELETION_BLOCK_MESSAGE[block]}`,
            },
          ]
        : [];
    });
    if (rows.length > 0)
      throw rejectRows("No se puede eliminar el producto", rows);
    await tx.product.deleteMany({ where: { companyId, groupId } });
    await tx.productGroup.delete({ where: { id: groupId } });
    return { productIds: products.map((product) => product.id) };
  });
