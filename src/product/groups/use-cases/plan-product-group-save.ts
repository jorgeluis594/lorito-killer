import type { ErrorResponse, response } from "@/lib/types";
import type { SaveProductGroupInput } from "@/product/groups/schema";
import type { ProductGroup, ProductGroupOption } from "@/product/groups/types";
import {
  variantDeletionBlock,
  variantFullName,
  variantKey,
  variantValues,
} from "@/product/groups/use-cases/variant-identity";

export type ProductGroupState = Readonly<{
  /** null al crear o convertir. */
  group: ProductGroup | null;
  /** Productos del grupo y los que la entrada quiere vincular. */
  products: ReadonlyArray<{
    id: string;
    groupId: string | null;
    groupName: string | null;
    variantKey: string | null;
    productType:
      | "SINGLE_PRODUCT"
      | "PACKAGE_PRODUCT"
      | "SERVICE_PRODUCT"
      | "DISH";
    unitType: "UNIT" | "KG" | null;
    name: string;
    stock: number;
    hasSales: boolean;
    packageNames: readonly string[];
  }>;
  /** Productos ajenos a la entrada que ya usan alguno de sus códigos. */
  skuOwners: ReadonlyArray<{ sku: string; productName: string }>;
}>;

export type PlannedVariant = Readonly<{
  productId: string;
  name: string;
  variantKey: string;
  sku: string | null;
  price: number;
  purchasePrice: number | null;
  hidden: boolean;
}>;

export type ProductGroupPlan = Readonly<{
  options: readonly ProductGroupOption[];
  creates: ReadonlyArray<PlannedVariant & { stock: number }>;
  updates: readonly PlannedVariant[];
  deletes: readonly string[];
}>;

type Row = NonNullable<ErrorResponse["rows"]>[number];

const normalize = (text: string) => text.trim().toLowerCase();

const invalid = (message: string, rows?: Row[]): response<never> => ({
  success: false,
  type: "ProductGroupInvalid",
  message,
  ...(rows && rows.length > 0 ? { rows } : {}),
});

const BLOCK_MESSAGE = {
  sales: "ya tiene ventas. Puedes ocultarla",
  stock: "todavía tiene stock. Ajusta el stock a 0 o puedes ocultarla",
  package: "está en un pack. Quítala del pack o puedes ocultarla",
} as const;

/** Decide si el guardado es válido y qué se escribe. Pura: no lee ni escribe nada. */
export const planProductGroupSave = (
  input: SaveProductGroupInput,
  state: ProductGroupState,
): response<ProductGroupPlan> => {
  const { group } = state;

  // 1. Versión.
  if (group) {
    if (!input.expectedUpdatedAt)
      return {
        success: false,
        type: "ProductGroupExists",
        message: "Este producto ya fue creado",
      };
    if (
      new Date(input.expectedUpdatedAt).getTime() !== group.updatedAt.getTime()
    )
      return {
        success: false,
        type: "ProductGroupChanged",
        message:
          "Este producto cambió mientras lo editabas. Recarga para ver la versión actual y vuelve a aplicar tus cambios",
      };
  } else if (input.expectedUpdatedAt) {
    return {
      success: false,
      type: "ProductGroupChanged",
      message:
        "Este producto cambió mientras lo editabas. Recarga para ver la versión actual y vuelve a aplicar tus cambios",
    };
  }

  // 2. Opciones.
  const optionIds = new Set<string>();
  const optionNames = new Set<string>();
  for (const option of input.options) {
    const name = normalize(option.name);
    if (optionNames.has(name))
      return invalid(`La opción «${option.name.trim()}» está repetida`);
    optionNames.add(name);
    const valueNames = new Set<string>();
    for (const value of [{ id: option.id, name: "" }, ...option.values]) {
      if (optionIds.has(value.id))
        return invalid("Hay ids repetidos en las opciones");
      optionIds.add(value.id);
      if (value.name === "") continue;
      const valueName = normalize(value.name);
      if (valueNames.has(valueName))
        return invalid(
          `El valor «${value.name.trim()}» está repetido en ${option.name.trim()}`,
        );
      valueNames.add(valueName);
    }
  }
  const submitted = new Set(input.options.map((option) => option.id));
  if (group?.options.some((option) => !submitted.has(option.id)))
    return invalid("No se puede quitar una opción guardada");

  const productsById = new Map(state.products.map((p) => [p.id, p]));
  const inGroup = state.products.filter(
    (p) => group !== null && p.groupId === group.id,
  );
  const rows: Row[] = [];
  const fullNames = new Map<string, string>();
  const keys = new Set<string>();
  const productIds = new Set<string>();
  const planned: Array<{
    kind: "new" | "existing";
    variant: PlannedVariant;
    stock: number;
  }> = [];

  // 3 a 5. Cada variante.
  for (const variant of input.variants) {
    const row = (field: Row["field"], message: string) =>
      rows.push({ productId: variant.productId, field, message });
    if (productIds.has(variant.productId)) {
      row("product", "Este producto está repetido en la ficha");
      continue;
    }
    productIds.add(variant.productId);

    const ids = new Set(variant.valueIds);
    const matched = input.options.every(
      (option) =>
        option.values.filter((value) => ids.has(value.id)).length === 1,
    );
    if (
      !matched ||
      ids.size !== variant.valueIds.length ||
      variant.valueIds.length !== input.options.length
    ) {
      row("product", "La combinación no corresponde a las opciones");
      continue;
    }
    const key = variantKey(variant.valueIds);
    if (keys.has(key)) {
      row("product", "Esta combinación está repetida");
      continue;
    }
    keys.add(key);

    const current = productsById.get(variant.productId);
    if (variant.kind === "new") {
      if (current) {
        row("product", "Este producto ya existe");
        continue;
      }
    } else {
      if (!current) {
        row("product", "El producto no existe");
        continue;
      }
      if (group !== null && current.groupId === group.id) {
        const kept = (current.variantKey ?? "").split("|");
        if (!kept.every((id) => ids.has(id))) {
          row(
            "product",
            "No se puede cambiar la combinación de una variante guardada",
          );
          continue;
        }
      } else if (current.groupId !== null) {
        row(
          "product",
          `Este producto ya es variante de ${current.groupName ?? "otro producto"}`,
        );
        continue;
      } else if (
        current.productType !== "SINGLE_PRODUCT" ||
        current.unitType !== "UNIT"
      ) {
        row("product", "Solo se vinculan productos con inventario por unidad");
        continue;
      }
    }

    const values = variantValues(input.options, key);
    if (!values) {
      row("product", "La combinación no corresponde a las opciones");
      continue;
    }
    const name = variantFullName(input.name.trim(), values);
    fullNames.set(variant.productId, name);
    planned.push({
      kind: variant.kind,
      stock: variant.kind === "new" ? variant.initialStock : 0,
      variant: {
        productId: variant.productId,
        name,
        variantKey: key,
        sku: variant.sku,
        price: variant.price,
        purchasePrice: variant.purchasePrice,
        hidden: variant.hidden,
      },
    });
  }

  // 6 y 7. Omitidos y eliminados.
  const deleted = new Set(input.deletedProductIds);
  const inGroupIds = new Set(inGroup.map((p) => p.id));
  for (const id of deleted) {
    if (!inGroupIds.has(id) || productIds.has(id))
      return invalid("Solo se eliminan variantes guardadas del producto");
  }
  for (const product of inGroup) {
    if (!productIds.has(product.id) && !deleted.has(product.id))
      return invalid("La ficha omite una variante guardada sin eliminarla");
    if (deleted.has(product.id)) {
      const block = variantDeletionBlock(product);
      if (block)
        rows.push({
          productId: product.id,
          field: "delete",
          message: `${product.name.split(" - ").pop()} ${BLOCK_MESSAGE[block]}`,
        });
    }
  }
  if (planned.length === 0 && rows.length === 0)
    return invalid("El producto necesita al menos una variante");

  // 8. Ocultar.
  for (const { variant } of planned) {
    const current = productsById.get(variant.productId);
    if (variant.hidden && current && current.packageNames.length > 0)
      rows.push({
        productId: variant.productId,
        field: "hidden",
        message: `No se puede ocultar: está en el pack ${current.packageNames.join(", ")}`,
      });
  }

  // 9. Códigos.
  const owners = new Map(
    state.skuOwners.map((owner) => [normalize(owner.sku), owner.productName]),
  );
  const seen = new Map<string, string>();
  for (const { variant } of planned) {
    if (!variant.sku) continue;
    const sku = normalize(variant.sku);
    const owner = owners.get(sku);
    const repeated = seen.get(sku);
    if (owner)
      rows.push({
        productId: variant.productId,
        field: "sku",
        message: `Ya usas este código en ${owner}`,
      });
    else if (repeated)
      rows.push({
        productId: variant.productId,
        field: "sku",
        message: `Ya usas este código en ${repeated}`,
      });
    else seen.set(sku, variant.name);
  }

  if (rows.length > 0) return invalid("Revisa las filas marcadas", rows);

  // 10. Valores sin variantes.
  const used = new Set(
    planned.flatMap(({ variant }) => variant.variantKey.split("|")),
  );
  const options = input.options.map((option) => ({
    ...option,
    values: option.values.filter((value) => used.has(value.id)),
  }));

  return {
    success: true,
    data: {
      options,
      creates: planned
        .filter((p) => p.kind === "new")
        .map(({ variant, stock }) => ({ ...variant, stock })),
      updates: planned
        .filter((p) => p.kind === "existing")
        .map((p) => p.variant),
      deletes: [...deleted],
    },
  };
};
