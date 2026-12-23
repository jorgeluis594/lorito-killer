import prisma, { basePrisma } from "@/lib/prisma";
import { setProductModifiers } from "@/modifier/db_repository";
import {
  KG_UNIT_TYPE,
  PackageProduct,
  PackageProductType,
  Photo,
  Product,
  ProductService,
  ServiceProductType,
  ProductSearchParams,
  ProductSortParams,
  SingleProduct,
  SingleProductType,
  TypePackageProductType,
  TypeSingleProductType,
  UNIT_UNIT_TYPE,
  DishProduct,
  DishProductType,
} from "./types";
import type { ErrorResponse, response } from "@/lib/types";
import { log } from "@/lib/log";
import {
  $Enums,
  Category as PrismaCategory,
  Prisma,
  Product as PrismaProduct,
} from "@prisma/client";

interface searchParams {
  q: string;
  categoryId?: string | null;
}

const photoToPrisma = ({ name, size, key, type, url }: Photo) => ({
  name,
  size,
  key,
  type,
  url,
});

export const UNIT_TYPE_MAPPER: Record<
  $Enums.UnitType,
  typeof KG_UNIT_TYPE | typeof UNIT_UNIT_TYPE
> = {
  KG: KG_UNIT_TYPE,
  UNIT: UNIT_UNIT_TYPE,
} as const;

export const PRISMA_UNIT_TYPE_MAPPER: Record<
  typeof KG_UNIT_TYPE | typeof UNIT_UNIT_TYPE,
  $Enums.UnitType
> = {
  kg: "KG",
  unit: "UNIT",
} as const;

const singleProductToPrisma = (
  product: SingleProduct,
): Prisma.ProductCreateInput => {
  const {
    type,
    id,
    photos,
    categories,
    stockConfig,
    companyId,
    kitchenId,
    groupId,
    variantKey,
    ...data
  } = product;

  return {
    ...data,
    company: { connect: { id: companyId } },
    kitchen:
      kitchenId === undefined
        ? undefined
        : kitchenId
          ? { connect: { id: kitchenId } }
          : undefined,
    sku: product.sku || null,
    productType: "SINGLE_PRODUCT",
    price: new Prisma.Decimal(product.price),
    unitType: PRISMA_UNIT_TYPE_MAPPER[product.unitType],
    purchasePrice: product.purchasePrice
      ? new Prisma.Decimal(product.purchasePrice)
      : null,
    stock: new Prisma.Decimal(product.stock),
    targetMovementProductId: stockConfig ? stockConfig.productId : null,
    targetMovementProductStock: stockConfig
      ? new Prisma.Decimal(stockConfig.quantity)
      : null,
  };
};

const createSingleProduct = async (
  product: SingleProduct,
  db: Prisma.TransactionClient = prisma(),
): Promise<response<SingleProduct>> => {
  let productId: string | undefined;
  let stage = "create_product";

  try {
    const { photos, categories, ...productData } = product;

    const createdResponse = await db.product.create({
      data: singleProductToPrisma(product),
    });
    productId = createdResponse.id;
    stage = "load_categories";
    const purchasePrice = !!createdResponse.purchasePrice
      ? createdResponse.purchasePrice.toNumber()
      : 0;

    const productCategories = await db.category.findMany({
      where: { id: { in: categories.map((c) => c.id!) } },
    });

    const createdProduct: SingleProduct = {
      ...createdResponse,
      companyId: createdResponse.companyId || "some_company_id",
      type: SingleProductType,
      sku: createdResponse.sku || undefined,
      stock: createdResponse.stock!.toNumber(),
      price: createdResponse.price.toNumber(),
      purchasePrice: purchasePrice,
      unitType: createdResponse.unitType
        ? UNIT_TYPE_MAPPER[createdResponse.unitType]
        : UNIT_UNIT_TYPE, // Created single product is expected to have a unit type by default
      categories: productCategories.map((c) => ({
        ...c,
        companyId: c.companyId || "some_company_id",
      })),
    };

    return { success: true, data: createdProduct };
  } catch (err) {
    log.error(
      productId ? "create_product_relations_failed" : "create_product_failed",
      {
        companyId: product.companyId,
        productId,
        productType: product.type,
        imageCount: product.photos?.length ?? 0,
        stage,
        err,
      },
    );
    return {
      success: false,
      message: productId
        ? "El producto se creó, pero no se pudieron guardar sus imágenes. Recarga la lista antes de volver a intentarlo."
        : "Ocurrió un error interno. Inténtalo nuevamente.",
    };
  }
};

const packageProductToPrisma = (
  product: PackageProduct,
): Prisma.ProductCreateInput => {
  const {
    type,
    productItems,
    categories,
    photos,
    companyId,
    kitchenId,
    groupId,
    variantKey,
    ...data
  } = product;
  let sku: string | null;

  if (product.sku === undefined) {
    sku = null;
  } else {
    sku = product.sku;
  }

  return {
    ...data,
    company: { connect: { id: companyId } },
    kitchen:
      kitchenId === undefined
        ? undefined
        : kitchenId
          ? { connect: { id: kitchenId } }
          : undefined,
    sku,
    productType: "PACKAGE_PRODUCT",
  };
};

const serviceProductToPrisma = (
  product: ProductService,
): Prisma.ProductCreateInput => {
  const {
    type,
    photos,
    categories,
    companyId,
    kitchenId,
    groupId,
    variantKey,
    ...data
  } = product;

  return {
    ...data,
    company: { connect: { id: companyId } },
    kitchen:
      kitchenId === undefined
        ? undefined
        : kitchenId
          ? { connect: { id: kitchenId } }
          : undefined,
    sku: product.sku || null,
    productType: "SERVICE_PRODUCT",
    price: new Prisma.Decimal(product.price),
    stock: null,
    unitType: null,
    purchasePrice: null,
  };
};

const dishProductToPrisma = (
  product: DishProduct,
): Prisma.ProductCreateInput => {
  const {
    type,
    photos,
    categories,
    companyId,
    kitchenId,
    groupId,
    variantKey,
    ...data
  } = product;
  return {
    ...data,
    company: { connect: { id: companyId } },
    kitchen: kitchenId ? { connect: { id: kitchenId } } : undefined,
    sku: product.sku || null,
    productType: "DISH",
    price: new Prisma.Decimal(product.price),
    stock: null,
    unitType: null,
    purchasePrice: null,
    targetMovementProductId: null,
    targetMovementProductStock: null,
  };
};

class KitchenConfigurationRequiredError extends Error {}

export const assertActiveKitchen = async (
  db: ReturnType<typeof prisma> | Prisma.TransactionClient,
  companyId: string,
  kitchenId?: string | null,
) => {
  if (!kitchenId) return;
  await db.$queryRaw`SELECT id FROM "Kitchen" WHERE id = ${kitchenId} FOR UPDATE`;
  const kitchen = await db.kitchen.findFirst({
    where: { id: kitchenId, companyId, status: "ACTIVE" },
    select: { id: true },
  });
  if (!kitchen)
    throw new KitchenConfigurationRequiredError(
      "La Kitchen no está activa o pertenece a otra empresa",
    );
};

const createDishProduct = async (
  product: DishProduct,
  tx?: Prisma.TransactionClient,
): Promise<response<DishProduct>> => {
  try {
    const run = async (db: Prisma.TransactionClient) => {
      await assertActiveKitchen(db, product.companyId, product.kitchenId);
      const created = await db.product.create({
        data: dishProductToPrisma(product),
      });
      const categories = await db.category.findMany({
        where: {
          id: { in: product.categories.map((category) => category.id!) },
        },
      });
      return { created, categories };
    };
    // Con `tx` participa de la transacción del llamador; sin ella abre la suya.
    const createdProduct = tx
      ? await run(tx)
      : await prisma().$transaction(run, {
          isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        });
    return {
      success: true,
      data: {
        ...createdProduct.created,
        companyId: createdProduct.created.companyId!,
        kitchenId: createdProduct.created.kitchenId,
        type: DishProductType,
        sku: createdProduct.created.sku || undefined,
        price: createdProduct.created.price.toNumber(),
        categories: createdProduct.categories.map((category) => ({
          ...category,
          companyId: category.companyId!,
        })),
      },
    };
  } catch (error) {
    return {
      success: false,
      message:
        error instanceof Error ? error.message : "Error interno del servidor",
    };
  }
};

const createServiceProduct = async (
  product: ProductService,
  db: Prisma.TransactionClient = prisma(),
): Promise<response<ProductService>> => {
  let productId: string | undefined;
  let stage = "create_product";

  try {
    const { photos, categories, ...productData } = product;

    const createdResponse = await db.product.create({
      data: serviceProductToPrisma(product),
    });
    productId = createdResponse.id;
    stage = "load_categories";

    const productCategories = await db.category.findMany({
      where: { id: { in: categories.map((c) => c.id!) } },
    });

    const createdProduct: ProductService = {
      ...createdResponse,
      companyId: createdResponse.companyId || "some_company_id",
      type: ServiceProductType,
      sku: createdResponse.sku || undefined,
      price: createdResponse.price.toNumber(),
      categories: productCategories.map((c) => ({
        ...c,
        companyId: c.companyId || "some_company_id",
      })),
    };

    return { success: true, data: createdProduct };
  } catch (err) {
    log.error(
      productId ? "create_product_relations_failed" : "create_product_failed",
      {
        companyId: product.companyId,
        productId,
        productType: product.type,
        imageCount: product.photos?.length ?? 0,
        stage,
        err,
      },
    );
    return {
      success: false,
      message: productId
        ? "El producto se creó, pero no se pudieron guardar sus imágenes. Recarga la lista antes de volver a intentarlo."
        : "Ocurrió un error interno. Inténtalo nuevamente.",
    };
  }
};

const createPackageProduct = async (
  product: PackageProduct,
  db: Prisma.TransactionClient = prisma(),
): Promise<response<PackageProduct>> => {
  let productId: string | undefined;
  let stage = "create_product";

  try {
    const { photos, categories, ...productData } = product;

    const createdResponse = await db.product.create({
      data: packageProductToPrisma(product),
    });
    productId = createdResponse.id;
    stage = "create_package_items";

    const packageItems = await Promise.all(
      product.productItems.map((item) =>
        db.packageItem.create({
          data: {
            id: item.id,
            parentProductId: createdResponse.id,
            childProductId: item.productId,
            quantity: item.quantity,
          },
        }),
      ),
    );

    stage = "load_categories";
    const productCategories = await db.category.findMany({
      where: { id: { in: categories.map((c) => c.id!) } },
    });

    const createdProduct: PackageProduct = {
      ...createdResponse,
      companyId: createdResponse.companyId || "some_company_id",
      type: PackageProductType,
      sku: createdResponse.sku || undefined,
      price: createdResponse.price.toNumber(),
      productItems: [...product.productItems],
      categories: productCategories.map((c) => ({
        ...c,
        companyId: c.companyId || "some_company_id",
      })),
    };

    return { success: true, data: createdProduct };
  } catch (err) {
    log.error(
      productId ? "create_product_relations_failed" : "create_product_failed",
      {
        companyId: product.companyId,
        productId,
        productType: product.type,
        imageCount: product.photos?.length ?? 0,
        stage,
        err,
      },
    );
    return {
      success: false,
      message: productId
        ? "El producto se creó, pero no se pudieron guardar sus imágenes. Recarga la lista antes de volver a intentarlo."
        : "Ocurrió un error interno. Inténtalo nuevamente.",
    };
  }
};

/** Fallo de escritura que debe deshacer la transacción y responder tal cual. */
class ProductWriteRejected extends Error {
  constructor(readonly rejection: response<never>) {
    super(rejection.success ? "" : rejection.message);
  }
}

const createVariant = (
  product: Product,
  db?: Prisma.TransactionClient,
): Promise<response<Product>> => {
  if (product.type === SingleProductType) {
    return createSingleProduct(product, db);
  } else if (product.type === PackageProductType) {
    return createPackageProduct(product, db);
  } else if (product.type === ServiceProductType) {
    return createServiceProduct(product, db);
  } else if (product.type === DishProductType) {
    return createDishProduct(product, db);
  }
  return Promise.resolve({ success: false, message: "Invalid product type" });
};

/**
 * Crea el producto con el `tx` recibido: valida la Kitchen y llama a la variante
 * del tipo, que escribe todo con `tx`. Las fotos y categorías se guardan después
 * del commit. Si algo falla lanza o devuelve el rechazo: la transacción del
 * llamador se deshace.
 */
export const createProductWithin = async (
  tx: Prisma.TransactionClient,
  input: Product,
): Promise<response<Product>> => {
  // `modifierIds` no es columna: nunca llega a la escritura del producto.
  const { modifierIds: _modifierIds, ...rest } = input;
  const product = rest as Product;
  await assertActiveKitchen(tx, product.companyId, product.kitchenId);
  return createVariant(product, tx);
};

const CREATE_FAILED_MESSAGE = "Ocurrió un error interno. Inténtalo nuevamente.";

/** Crea el producto y sus asignaciones en una sola transacción explícita. */
const createWithModifiers = async (
  product: Product,
  modifierIds: string[],
): Promise<response<Product>> => {
  try {
    return await basePrisma().$transaction(
      async (tx) => {
        const created = await createProductWithin(tx, product);
        if (!created.success) {
          // Todo se deshace: el producto no quedó creado aunque la variante lo crea antes de fallar.
          throw new ProductWriteRejected({
            ...created,
            message: created.message.startsWith("El producto se creó")
              ? CREATE_FAILED_MESSAGE
              : created.message,
          });
        }
        const assigned = await setProductModifiers(
          product.companyId,
          created.data.id!,
          modifierIds,
          tx,
        );
        if (!assigned.success) throw new ProductWriteRejected(assigned);
        return created;
      },
      {
        isolationLevel:
          product.type === DishProductType
            ? Prisma.TransactionIsolationLevel.Serializable
            : Prisma.TransactionIsolationLevel.ReadCommitted,
      },
    );
  } catch (error) {
    if (error instanceof ProductWriteRejected) return error.rejection;
    return {
      success: false,
      message:
        error instanceof Error ? error.message : "Error interno del servidor",
    };
  }
};

export const create = async (input: Product): Promise<response<Product>> => {
  // `modifierIds` no es columna: se aparta antes de escribir el producto.
  const { modifierIds, ...product } = input;
  let response: response<Product>;

  if (modifierIds !== undefined) {
    response = await createWithModifiers(product as Product, modifierIds);
  } else {
    try {
      await assertActiveKitchen(prisma(), product.companyId, product.kitchenId);
    } catch (error) {
      return {
        success: false,
        message:
          error instanceof Error ? error.message : "Error interno del servidor",
      };
    }
    response = await createVariant(product as Product);
  }

  if (!response.success) return response;

  try {
    await prisma().product.update({
      where: { id: response.data.id },
      data: {
        photos: product.photos
          ? { create: product.photos.map(photoToPrisma) }
          : undefined,
        categories: product.categories
          ? { connect: product.categories.map((c) => ({ id: c.id })) }
          : undefined,
      },
    });
  } catch (err) {
    log.error("create_product_relations_failed", {
      companyId: product.companyId,
      productId: response.data.id,
      productType: product.type,
      imageCount: product.photos?.length ?? 0,
      stage: "store_photos_and_categories",
      err,
    });
    return {
      success: false,
      message:
        "El producto se creó, pero no se pudieron guardar sus imágenes. Recarga la lista antes de volver a intentarlo.",
    };
  }

  return { success: true, data: { ...response.data, ...product } as Product };
};

export const getTotal = async ({
  companyId,
  categoryId,
  q,
  productType,
  includeHidden,
  stock,
}: {
  companyId: string;
  categoryId?: searchParams["categoryId"];
  q?: string | null;
  productType?: TypeSingleProductType | TypePackageProductType;
  includeHidden?: boolean;
  stock?: "zero";
}): Promise<response<number>> => {
  try {
    const normalizedSearchQuery = normalizeProductSearchQuery(q);

    if (normalizedSearchQuery) {
      let rows = await findProductIdsBySearchVector({
        companyId,
        categoryId,
        q: normalizedSearchQuery,
        productType,
        includeHidden,
        stock,
      });

      if (rows.length === 0) {
        rows = await findProductIdsBySearchVectorPrefix({
          companyId,
          categoryId,
          q: normalizedSearchQuery,
          productType,
          includeHidden,
          stock,
        });
      }

      if (rows.length > 0) {
        return { success: true, data: rows.length };
      }

      const total = await prisma().product.count({
        where: {
          ...buildProductWhere({
            companyId,
            categoryId,
            productType,
            includeHidden,
            stock,
          }),
          OR: [
            { name: { contains: normalizedSearchQuery, mode: "insensitive" } },
            { sku: { contains: normalizedSearchQuery, mode: "insensitive" } },
            {
              description: {
                contains: normalizedSearchQuery,
                mode: "insensitive",
              },
            },
          ],
        },
      });

      return { success: true, data: total };
    }

    const total = await prisma().product.count({
      where: buildProductWhere({
        companyId,
        categoryId,
        productType,
        includeHidden,
        stock,
      }),
    });

    return { success: true, data: total };
  } catch (error: any) {
    return { success: false, message: error.message };
  }
};

const updateSingleProduct = async (
  db: Prisma.TransactionClient,
  product: SingleProduct,
): Promise<SingleProduct> => {
  await db.product.update({
    where: { id: product.id, companyId: product.companyId },
    data: {
      ...singleProductToPrisma(product),
      kitchen:
        product.kitchenId === undefined
          ? undefined
          : product.kitchenId
            ? { connect: { id: product.kitchenId } }
            : { disconnect: true },
    },
  });
  return product;
};

const updateServiceProduct = async (
  db: Prisma.TransactionClient,
  product: ProductService,
): Promise<ProductService> => {
  await db.product.update({
    where: { id: product.id, companyId: product.companyId },
    data: {
      ...serviceProductToPrisma(product),
      kitchen:
        product.kitchenId === undefined
          ? undefined
          : product.kitchenId
            ? { connect: { id: product.kitchenId } }
            : { disconnect: true },
    },
  });
  return product;
};

const updateDishProduct = async (
  db: Prisma.TransactionClient,
  product: DishProduct,
): Promise<DishProduct> => {
  await db.product.update({
    where: { id: product.id, companyId: product.companyId },
    data: {
      ...dishProductToPrisma(product),
      kitchen:
        product.kitchenId === undefined
          ? undefined
          : product.kitchenId
            ? { connect: { id: product.kitchenId } }
            : { disconnect: true },
    },
  });
  return product;
};

const updatePackageProduct = async (
  db: Prisma.TransactionClient,
  product: PackageProduct,
): Promise<PackageProduct> => {
  await db.product.update({
    where: { id: product.id, companyId: product.companyId },
    data: {
      ...packageProductToPrisma(product),
      kitchen:
        product.kitchenId === undefined
          ? undefined
          : product.kitchenId
            ? { connect: { id: product.kitchenId } }
            : { disconnect: true },
    },
  });

  const previewItems = await db.packageItem.findMany({
    where: { parentProductId: product.id },
  });

  const itemsToDelete = previewItems.filter(
    (item) => !product.productItems.find((i) => i.id === item.id),
  );

  await db.packageItem.deleteMany({
    where: { id: { in: itemsToDelete.map((i) => i.id) } },
  });

  await Promise.all(
    product.productItems.map((item) =>
      db.packageItem.upsert({
        where: { id: item.id },
        create: {
          id: item.id,
          parentProductId: product.id!,
          childProductId: item.productId,
          quantity: item.quantity,
        },
        update: { quantity: item.quantity, childProductId: item.productId },
      }),
    ),
  );

  return product;
};

/**
 * Callback de `update`: valida la Kitchen y escribe el producto con `tx`.
 * Anota en `state` si la edición reactiva un producto oculto, antes de validar
 * la Kitchen: si esa validación lanza, el llamador igual sabe etiquetar el error.
 */
/** Única fuente del rechazo al editar o eliminar como suelto un producto que ya es variante. */
export const productGroupedResponse = (groupName?: string): ErrorResponse => ({
  success: false,
  type: "ProductGrouped",
  message: groupName
    ? `Este producto ahora es una variante de ${groupName}. Recarga la lista`
    : "Este producto ahora es una variante. Recarga la lista",
});

export const findProductGroupedResponse = async (
  companyId: string,
  productId: string,
): Promise<ErrorResponse> => {
  const product = await prisma().product.findFirst({
    where: { id: productId, companyId },
    select: { group: { select: { name: true } } },
  });
  return productGroupedResponse(product?.group?.name);
};

export const updateProductWithin = async (
  db: Prisma.TransactionClient,
  input: Product,
  state: { reactivating: boolean } = { reactivating: false },
): Promise<response<Product>> => {
  // `modifierIds` no es columna: nunca llega a la escritura del producto.
  const { modifierIds: _modifierIds, ...rest } = input;
  const product = rest as Product;
  const current = await db.product.findFirst({
    where: { id: product.id, companyId: product.companyId },
    select: {
      hidden: true,
      kitchenId: true,
      groupId: true,
      group: { select: { name: true } },
    },
  });
  if (!current) return { success: false, message: "Producto no encontrado" };
  if (current.groupId) return productGroupedResponse(current.group?.name);
  state.reactivating = current.hidden && !product.hidden;
  if (!product.hidden)
    await assertActiveKitchen(
      db,
      product.companyId,
      product.kitchenId === undefined ? current.kitchenId : product.kitchenId,
    );

  let updated: Product;
  if (product.type === SingleProductType) {
    updated = await updateSingleProduct(db, product);
  } else if (product.type === PackageProductType) {
    updated = await updatePackageProduct(db, product);
  } else if (product.type === ServiceProductType) {
    updated = await updateServiceProduct(db, product);
  } else if (product.type === DishProductType) {
    updated = await updateDishProduct(db, product);
  } else {
    return { success: false, message: "Invalid product type" };
  }
  return { success: true, data: updated };
};

export const update = async (input: Product): Promise<response<Product>> => {
  // `modifierIds` no es columna: se aparta antes de escribir el producto.
  const { modifierIds, ...rest } = input;
  const product = rest as Product;
  const state = { reactivating: false };
  try {
    // Sin asignaciones que escribir, el cliente es el de siempre; con ellas, el
    // raíz: una transacción propia que nunca anida sobre otra.
    const client = modifierIds === undefined ? prisma() : basePrisma();
    return await client.$transaction(
      async (db) => {
        const updated = await updateProductWithin(db, product, state);
        if (!updated.success || modifierIds === undefined) return updated;
        const assigned = await setProductModifiers(
          product.companyId,
          product.id!,
          modifierIds,
          db,
        );
        if (!assigned.success) throw new ProductWriteRejected(assigned);
        return updated;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  } catch (error) {
    if (error instanceof ProductWriteRejected) return error.rejection;
    return {
      success: false,
      message:
        error instanceof Error ? error.message : "Error interno del servidor",
      ...(state.reactivating &&
      error instanceof KitchenConfigurationRequiredError
        ? { type: "KitchenConfigurationRequired" as const }
        : {}),
    };
  }
};

export const prismaToProduct = async (
  prismaProduct: PrismaProduct & { categories: PrismaCategory[] },
  db: Prisma.TransactionClient = prisma(),
): Promise<Product> => {
  if (prismaProduct.productType === "DISH") {
    return {
      ...prismaProduct,
      companyId: prismaProduct.companyId!,
      type: DishProductType,
      sku: prismaProduct.sku || undefined,
      price: prismaProduct.price.toNumber(),
      categories: prismaProduct.categories.map((category) => ({
        ...category,
        companyId: category.companyId!,
      })),
    };
  } else if (prismaProduct.productType === "SERVICE_PRODUCT") {
    return {
      ...prismaProduct,
      companyId: prismaProduct.companyId || "some_company_id",
      type: ServiceProductType,
      sku: prismaProduct.sku || undefined,
      price: prismaProduct.price.toNumber(),
      categories: prismaProduct.categories.map((c) => ({
        ...c,
        companyId: c.companyId || "some_company_id",
      })),
    };
  } else if (prismaProduct.productType === "PACKAGE_PRODUCT") {
    const productItems = await db.packageItem.findMany({
      where: { parentProductId: prismaProduct.id },
      include: { parentProduct: true },
    });

    return {
      ...prismaProduct,
      companyId: prismaProduct.companyId || "some_company_id",
      type: PackageProductType,
      sku: prismaProduct.sku || undefined,
      price: prismaProduct.price.toNumber(),
      productItems: productItems.map((item) => ({
        id: item.id,
        productId: item.childProductId,
        productName: item.parentProduct!.name,
        quantity: item.quantity,
      })),
      categories: prismaProduct.categories.map((c) => ({
        ...c,
        companyId: c.companyId || "some_company_id",
      })),
    };
  } else {
    const price = prismaProduct.price.toNumber(); // Prisma (DB) returns decimal and Product model expects number
    const purchasePrice = !!prismaProduct.purchasePrice
      ? prismaProduct.purchasePrice.toNumber()
      : 0;
    return {
      ...prismaProduct,
      companyId: prismaProduct.companyId || "some_company_id",
      type: SingleProductType,
      sku: prismaProduct.sku || undefined,
      stock: prismaProduct.stock!.toNumber(),
      unitType: prismaProduct.unitType
        ? UNIT_TYPE_MAPPER[prismaProduct.unitType]
        : UNIT_UNIT_TYPE, // Single product is expected to have a unit type by default
      price,
      categories: prismaProduct.categories.map((c) => ({
        ...c,
        companyId: c.companyId || "some_company_id",
      })),
      stockConfig:
        prismaProduct.targetMovementProductId &&
        prismaProduct.targetMovementProductStock
          ? {
              productId: prismaProduct.targetMovementProductId,
              quantity: prismaProduct.targetMovementProductStock.toNumber(),
            }
          : undefined,
      purchasePrice,
    };
  }
};

export type GetManyParams = {
  companyId: string;
  sortBy?: ProductSortParams;
  categoryId?: searchParams["categoryId"];
  limit?: number;
  pageNumber?: number;
  q?: string | null;
  productType?: TypeSingleProductType | TypePackageProductType;
  includeHidden?: boolean;
  stock?: "zero";
};

type ProductSearchIdRow = {
  id: string;
};

const normalizeProductSearchQuery = (q?: string | null) => {
  const normalized = q?.trim();
  return normalized && normalized.length > 0 ? normalized : null;
};

const buildProductPrefixSearchQuery = (q: string) => {
  const tokens = q.match(/[\p{L}\p{N}_]+/gu) ?? [];
  const prefixTokens = tokens.map((token) => `${token}:*`);

  return prefixTokens.length > 0 ? prefixTokens.join(" & ") : null;
};

const productTypeToPrisma = (
  productType?: TypeSingleProductType | TypePackageProductType,
) => {
  if (!productType) return undefined;

  return productType === PackageProductType
    ? "PACKAGE_PRODUCT"
    : "SINGLE_PRODUCT";
};

const SQL_ORDERABLE_PRODUCT_COLUMNS = {
  companyId: Prisma.sql`p."companyId"`,
  name: Prisma.sql`p."name"`,
  price: Prisma.sql`p."price"`,
  sku: Prisma.sql`p."sku"`,
  description: Prisma.sql`p."description"`,
  updatedAt: Prisma.sql`p."updatedAt"`,
  createdAt: Prisma.sql`p."createdAt"`,
  hidden: Prisma.sql`p."hidden"`,
  productType: Prisma.sql`p."productType"`,
  unitType: Prisma.sql`p."unitType"`,
  purchasePrice: Prisma.sql`p."purchasePrice"`,
  stock: Prisma.sql`p."stock"`,
} satisfies Record<string, Prisma.Sql>;

const buildProductSearchOrderBy = (sortBy?: ProductSortParams) => {
  const orderBy: Prisma.Sql[] = [];

  if (sortBy) {
    for (const [key, direction] of Object.entries(sortBy)) {
      const column =
        SQL_ORDERABLE_PRODUCT_COLUMNS[
          key as keyof typeof SQL_ORDERABLE_PRODUCT_COLUMNS
        ];

      if (!column || (direction !== "asc" && direction !== "desc")) continue;

      orderBy.push(
        direction === "asc"
          ? Prisma.sql`${column} ASC`
          : Prisma.sql`${column} DESC`,
      );
    }
  }

  orderBy.push(Prisma.sql`p."stock" DESC`);

  return Prisma.join(orderBy, ", ");
};

const findProductIdsBySearchVectorQuery = async ({
  companyId,
  sortBy,
  categoryId,
  limit,
  pageNumber,
  searchQuery,
  productType,
  includeHidden,
}: Omit<GetManyParams, "q"> & { searchQuery: Prisma.Sql }) => {
  const where: Prisma.Sql[] = [
    Prisma.sql`p."companyId" = ${companyId}`,
    Prisma.sql`p."searchVector" @@ search_query.value`,
  ];
  const prismaProductType = productTypeToPrisma(productType);

  if (!includeHidden) {
    where.push(Prisma.sql`p."hidden" = false`);
  }

  if (prismaProductType) {
    where.push(Prisma.sql`p."productType"::text = ${prismaProductType}`);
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

  const offset = pageNumber && limit ? (pageNumber - 1) * limit : undefined;

  return prisma().$queryRaw<ProductSearchIdRow[]>(Prisma.sql`
    WITH search_query AS (
      ${searchQuery}
    )
    SELECT p."id"
    FROM "Product" p, search_query
    WHERE ${Prisma.join(where, " AND ")}
    ORDER BY ${buildProductSearchOrderBy(sortBy)}
    ${limit ? Prisma.sql`LIMIT ${limit}` : Prisma.empty}
    ${offset ? Prisma.sql`OFFSET ${offset}` : Prisma.empty}
  `);
};

const findProductIdsBySearchVector = async ({
  q,
  ...params
}: GetManyParams & { q: string }) => {
  return findProductIdsBySearchVectorQuery({
    ...params,
    searchQuery: Prisma.sql`SELECT websearch_to_tsquery('simple', unaccent(${q})) AS value`,
  });
};

const findProductIdsBySearchVectorPrefix = async ({
  q,
  ...params
}: GetManyParams & { q: string }) => {
  const prefixSearchQuery = buildProductPrefixSearchQuery(q);

  if (!prefixSearchQuery) return [];

  return findProductIdsBySearchVectorQuery({
    ...params,
    searchQuery: Prisma.sql`SELECT to_tsquery('simple', unaccent(${prefixSearchQuery})) AS value`,
  });
};

const buildProductWhere = ({
  companyId,
  categoryId,
  productType,
  includeHidden,
  stock,
}: Pick<
  GetManyParams,
  "companyId" | "categoryId" | "productType" | "includeHidden" | "stock"
>): Prisma.ProductWhereInput => {
  const where: Prisma.ProductWhereInput = { companyId };

  if (!includeHidden) {
    where.hidden = false;
  }

  const prismaProductType = productTypeToPrisma(productType);

  if (prismaProductType) {
    where.productType = prismaProductType;
  }

  if (stock === "zero") {
    where.productType = "SINGLE_PRODUCT";
    where.stock = 0;
  }

  if (categoryId) {
    where.categories = { some: { id: categoryId } };
  }

  return where;
};

const findProductsByPartialSearch = async ({
  q,
  companyId,
  sortBy,
  categoryId,
  limit,
  pageNumber,
  productType,
  includeHidden,
  stock,
}: GetManyParams & { q: string }) => {
  const query = {
    where: {
      ...buildProductWhere({
        companyId,
        categoryId,
        productType,
        includeHidden,
        stock,
      }),
      OR: [
        { name: { contains: q, mode: "insensitive" } },
        { sku: { contains: q, mode: "insensitive" } },
        { description: { contains: q, mode: "insensitive" } },
      ],
    },
    orderBy: sortBy ? [{ ...sortBy }, { stock: "desc" }] : { stock: "desc" },
    include: { photos: true, categories: true },
    ...(limit ? { take: limit } : {}),
    ...(pageNumber && limit ? { skip: (pageNumber - 1) * limit } : {}),
  } satisfies Prisma.ProductFindManyArgs;

  return prisma().product.findMany(query);
};

export const getMany = async ({
  companyId,
  sortBy,
  categoryId,
  limit,
  pageNumber,
  q,
  productType,
  includeHidden,
  stock,
}: GetManyParams): Promise<response<Product[]>> => {
  try {
    const normalizedSearchQuery = normalizeProductSearchQuery(q);

    if (normalizedSearchQuery) {
      let rows = await findProductIdsBySearchVector({
        companyId,
        sortBy,
        categoryId,
        limit,
        pageNumber,
        q: normalizedSearchQuery,
        productType,
        includeHidden,
        stock,
      });

      if (rows.length === 0) {
        rows = await findProductIdsBySearchVectorPrefix({
          companyId,
          sortBy,
          categoryId,
          limit,
          pageNumber,
          q: normalizedSearchQuery,
          productType,
          includeHidden,
          stock,
        });
      }

      const ids = rows.map((row) => row.id);

      if (ids.length === 0) {
        const result = await findProductsByPartialSearch({
          companyId,
          sortBy,
          categoryId,
          limit,
          pageNumber,
          q: normalizedSearchQuery,
          productType,
          includeHidden,
          stock,
        });
        const products = await Promise.all(
          result.map((product) => prismaToProduct(product)),
        );

        return { success: true, data: products };
      }

      const result = await prisma().product.findMany({
        where: { id: { in: ids } },
        include: { photos: true, categories: true },
      });
      const productById = new Map(
        result.map((product) => [product.id, product]),
      );
      const orderedResult = ids.flatMap((id) => {
        const product = productById.get(id);
        return product ? [product] : [];
      });
      const products = await Promise.all(
        orderedResult.map((product) => prismaToProduct(product)),
      );

      return { success: true, data: products };
    }

    const query: Prisma.ProductFindManyArgs = {
      where: buildProductWhere({
        companyId,
        categoryId,
        productType,
        includeHidden,
        stock,
      }),
      orderBy: sortBy ? [{ ...sortBy }, { stock: "desc" }] : { stock: "desc" },
    };

    if (limit) query.take = limit;
    if (pageNumber && limit) query.skip = (pageNumber - 1) * limit;
    const result = await prisma().product.findMany({
      ...query,
      include: { photos: true, categories: true },
    });
    const products = await Promise.all(
      result.map((product) => prismaToProduct(product)),
    );

    return { success: true, data: products };
  } catch (error: any) {
    return { success: false, message: error.message };
  }
};

export const find = async (
  id: string,
  companyId?: string,
  db: Prisma.TransactionClient = prisma(),
): Promise<response<Product>> => {
  try {
    const product = await db.product.findUnique({
      where: { id, companyId },
      include: { photos: true, categories: true },
    });

    if (product) {
      return { success: true, data: await prismaToProduct(product, db) };
    } else {
      return { success: false, message: "Product not found" };
    }
  } catch (error: any) {
    return { success: false, message: error.message };
  }
};

export const findBy = async (
  params: ProductSearchParams,
): Promise<response<Product>> => {
  try {
    const { categories, ...rest } = params;
    const searchParams: any = { ...rest };
    if (categories) {
      searchParams.categories = { categories: { id: categories.id } };
    }

    const product = await prisma().product.findFirst({
      where: { ...searchParams },
      include: { photos: true, categories: true },
    });
    if (!product) return { success: false, message: "Product not found" };

    return {
      success: true,
      data: await prismaToProduct(product),
    };
  } catch (error: any) {
    return { success: false, message: error.message };
  }
};

export const deleteProduct = async (
  product: Product,
): Promise<response<Product>> => {
  try {
    // La condición va en el borrado: una variante nunca se elimina como producto suelto.
    const { count } = await prisma().product.deleteMany({
      where: { id: product.id, companyId: product.companyId, groupId: null },
    });
    if (count === 0)
      return findProductGroupedResponse(product.companyId, product.id!);
    return { success: true, data: product };
  } catch (error: any) {
    return { success: false, message: error.message };
  }
};

export const getPhotos = async (
  productId: string,
): Promise<response<Photo[]>> => {
  try {
    const photos = await prisma().photo.findMany({ where: { productId } });
    return { success: true, data: photos };
  } catch (error: any) {
    return { success: false, message: error.message };
  }
};

export const getPhoto = async (
  productId: string,
  photoId: string,
): Promise<response<Photo>> => {
  try {
    const photo = await prisma().photo.findUnique({ where: { id: photoId } });
    if (!photo) return { success: false, message: "Photo not found" };
    return { success: true, data: photo };
  } catch (error: any) {
    return { success: false, message: error.message };
  }
};

export const storePhotos = async (
  productId: string,
  photos: Photo[],
): Promise<response<Photo[]>> => {
  const productPhotosResponse = await getPhotos(productId);

  if (!productPhotosResponse.success) {
    log.error("store_product_photos_failed", {
      productId,
      productType: undefined,
      imageCount: photos.length,
      stage: "load_existing_photos",
      err: new Error(productPhotosResponse.message),
    });
    return {
      success: false,
      message:
        "No se pudo guardar la imagen del producto. Inténtalo nuevamente.",
    };
  }

  const photosToStore = photos.filter(
    (photo) =>
      !(productPhotosResponse.data || []).find((p) => p.key === photo.key),
  );
  try {
    const createdPhotos = await Promise.all(
      photosToStore.map((photo) =>
        prisma().photo.create({
          data: {
            ...photoToPrisma(photo),
            productId,
          },
        }),
      ),
    );
    return { success: true, data: createdPhotos };
  } catch (err) {
    log.error("store_product_photos_failed", {
      productId,
      productType: undefined,
      imageCount: photos.length,
      stage: "store_photos",
      err,
    });
    return {
      success: false,
      message:
        "No se pudo guardar la imagen del producto. Inténtalo nuevamente.",
    };
  }
};

export const removePhoto = async (
  productId: string,
  photoId: string,
): Promise<response<Photo>> => {
  const photoResponse = await getPhoto(productId, photoId);
  if (!photoResponse.success) return photoResponse;

  try {
    await prisma().photo.delete({
      where: { id: photoId, productId: productId },
    });
    return { success: true, data: photoResponse.data };
  } catch (error: any) {
    return { success: false, message: error.message };
  }
};

export const search = async ({
  q,
  categoryId,
}: searchParams): Promise<response<Product[]>> => {
  try {
    const query: Prisma.ProductWhereInput = {
      name: { contains: q, mode: "insensitive" },
      productType: "SINGLE_PRODUCT",
    };
    if (categoryId) query.categories = { some: { id: categoryId } };

    const result = await prisma().product.findMany({
      where: query,
      include: { photos: true, categories: true },
    });

    return {
      success: true,
      data: await Promise.all(
        result.map((product) => prismaToProduct(product)),
      ),
    };
  } catch (error: any) {
    return { success: false, message: error.message } as response;
  }
};

export const orderByProductIdCount = async (
  productId: string,
): Promise<response<number>> => {
  try {
    const count = await prisma().orderItem.count({ where: { productId } });
    return { success: true, data: count };
  } catch (error: any) {
    return { success: false, message: error.message };
  }
};

export const getParentPackages = async (
  productId: string,
): Promise<response<{ id: string; name: string }[]>> => {
  try {
    const packageItems = await prisma().packageItem.findMany({
      where: { childProductId: productId },
      include: { parentProduct: true },
    });
    const packages = packageItems.map((item) => ({
      id: item.parentProduct.id,
      name: item.parentProduct.name,
    }));
    return { success: true, data: packages };
  } catch (error: any) {
    return { success: false, message: error.message };
  }
};
