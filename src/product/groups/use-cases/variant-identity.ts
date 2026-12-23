import type { ProductGroupOption } from "@/product/groups/types";

/** Ids ordenados alfabéticamente y unidos con `|`: reordenar opciones no lo cambia. */
export const variantKey = (valueIds: readonly string[]): string =>
  [...valueIds].sort().join("|");

/** Valores en el orden de las opciones, o `null` si la clave no corresponde. */
export const variantValues = (
  options: readonly ProductGroupOption[],
  key: string,
): { id: string; name: string }[] | null => {
  const ids = key.split("|");
  if (ids.length !== options.length) return null;
  const values: { id: string; name: string }[] = [];
  for (const option of options) {
    const matches = option.values.filter((value) => ids.includes(value.id));
    if (matches.length !== 1) return null;
    values.push({ id: matches[0].id, name: matches[0].name });
  }
  return values;
};

/** «Rojo / 42», de la clave y las opciones: un valor puede contener « - », así que no se corta el nombre. */
export const variantLabel = (
  options: readonly ProductGroupOption[] | null | undefined,
  product: { name: string; variantKey: string | null },
): string =>
  (options && product.variantKey
    ? variantValues(options, product.variantKey)
        ?.map((value) => value.name)
        .join(" / ")
    : null) ?? product.name;

/** «Adidas F50 Club - Rojo / 42» */
export const variantFullName = (
  groupName: string,
  values: readonly { name: string }[],
): string => `${groupName} - ${values.map((value) => value.name).join(" / ")}`;

/** Ordena por el orden de las opciones y de sus valores; las claves ajenas van al final. */
export const sortVariants = <T extends { variantKey: string }>(
  options: readonly ProductGroupOption[],
  variants: readonly T[],
): T[] => {
  const positions = (key: string): number[] | null => {
    const values = variantValues(options, key);
    if (!values) return null;
    return options.map((option, index) =>
      option.values.findIndex((value) => value.id === values[index].id),
    );
  };
  const decorated = variants.map((variant) => ({
    variant,
    position: positions(variant.variantKey),
  }));
  decorated.sort((a, b) => {
    if (!a.position || !b.position) return a.position ? -1 : b.position ? 1 : 0;
    for (let i = 0; i < a.position.length; i++) {
      if (a.position[i] !== b.position[i]) return a.position[i] - b.position[i];
    }
    return 0;
  });
  return decorated.map(({ variant }) => variant);
};

/** Por qué no se puede eliminar una variante, o `null` si se puede. */
export const variantDeletionBlock = (product: {
  hasSales: boolean;
  stock: number;
  packageNames: readonly string[];
}): "sales" | "stock" | "package" | null => {
  if (product.hasSales) return "sales";
  if (product.stock !== 0) return "stock";
  if (product.packageNames.length > 0) return "package";
  return null;
};

/** Por qué no se elimina, con la salida que se ofrece: ocultarla. */
export const DELETION_BLOCK_MESSAGE = {
  sales: "ya tiene ventas. Puedes ocultarla",
  stock: "todavía tiene stock. Ajusta el stock a 0 o puedes ocultarla",
  package: "está en un pack. Quítala del pack primero",
} as const;

/** Texto de una opción o valor sin distinguir mayúsculas ni espacios de los bordes. */
export const normalizeOptionText = (value: string) =>
  value.trim().toLowerCase();
