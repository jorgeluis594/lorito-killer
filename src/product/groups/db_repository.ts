import prisma, { basePrisma } from "@/lib/prisma";
import { log } from "@/lib/log";
import { Prisma } from "@prisma/client";
import type { response } from "@/lib/types";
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
import { sortVariants } from "@/product/groups/use-cases/variant-identity";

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

/** Lee, bajo bloqueo, lo que el plan necesita. */
const readState = async (
  tx: Prisma.TransactionClient,
  companyId: string,
  input: SaveProductGroupInput,
): Promise<{
  state: ProductGroupState;
  /** Variantes existentes (o el producto que se convierte), por preferencia: de la primera que sobreviva heredan las nuevas. */
  references: { id: string; kitchenId: string | null }[];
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

  const [sold, packs, foreign] = await Promise.all([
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
  const soldIds = new Set(sold.map((row) => row.productId));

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

  const existing = new Set(
    input.variants.filter((v) => v.kind === "existing").map((v) => v.productId),
  );
  const references = [
    ...products.filter((product) => product.groupId === input.groupId),
    ...products.filter(
      (product) =>
        product.groupId !== input.groupId && existing.has(product.id),
    ),
  ].map((product) => ({ id: product.id, kitchenId: product.kitchenId }));

  return {
    references,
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
        packageNames: packs
          .filter((pack) => pack.childProductId === product.id)
          .map((pack) => pack.parentProduct.name),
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
        const { state, references } = await readState(tx, companyId, input);

        stage = "plan";
        const planned = planProductGroupSave(input, state);
        if (!planned.success) throw new GroupSaveRejected(planned);
        const plan = planned.data;
        // Una variante que se elimina en este guardado no sirve de referencia.
        const reference =
          references.find(
            (candidate) => !plan.deletes.includes(candidate.id),
          ) ?? null;
        const previous = new Set(
          state.products
            .filter((product) => product.groupId === input.groupId)
            .map((product) => product.id),
        );

        stage = "kitchen";
        const kitchenId =
          input.kitchenId !== undefined ? input.kitchenId : undefined;
        const visible = [...plan.creates, ...plan.updates].some(
          (variant) => !variant.hidden,
        );
        const effectiveKitchen =
          kitchenId !== undefined ? kitchenId : reference?.kitchenId ?? null;
        if (visible && (kitchenId !== undefined || plan.creates.length > 0)) {
          try {
            await assertActiveKitchen(tx, companyId, effectiveKitchen);
          } catch (error) {
            throw new GroupSaveRejected({
              success: false,
              type: "KitchenConfigurationRequired",
              message:
                error instanceof Error
                  ? error.message
                  : "La cocina no está activa",
            });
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
          await tx.product.update({
            where: { id: variant.productId },
            data: {
              ...fields(variant),
              ...common,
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
        // Sin lista no se toca ningún producto existente; las variantes nuevas
        // copian la lista común de una variante existente o del producto convertido.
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
        const assignTo =
          input.modifierIds !== undefined
            ? written
            : sharedModifiers.length > 0
              ? plan.creates.map((variant) => variant.productId)
              : [];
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
