import type { ProductGroupOption } from "@/product/groups/types";
import { variantValues } from "@/product/groups/use-cases/variant-identity";

type Chosen = Readonly<Record<string, string>>;
type VariantRef = { variantKey: string; hidden?: boolean };

/** Ids de valor de la variante por id de opción, o `null` si la clave no corresponde. */
const valuesByOption = (
  options: readonly ProductGroupOption[],
  variant: VariantRef,
): Record<string, string> | null => {
  const values = variantValues(options, variant.variantKey);
  if (!values) return null;
  return Object.fromEntries(
    options.map((option, index) => [option.id, values[index].id]),
  );
};

/**
 * Valores disponibles en el selector por opción, según lo elegido en las
 * demás. Un valor sin ninguna variante visible para lo ya elegido no está.
 */
export const selectableValues = (
  options: readonly ProductGroupOption[],
  variants: readonly VariantRef[],
  chosen: Chosen,
): Record<string, string[]> => {
  const rows = variants
    .filter((variant) => !variant.hidden)
    .map((variant) => valuesByOption(options, variant))
    .filter((row): row is Record<string, string> => row !== null);

  return Object.fromEntries(
    options.map((option) => {
      const compatible = rows.filter((row) =>
        options.every(
          (other) =>
            other.id === option.id ||
            !chosen[other.id] ||
            row[other.id] === chosen[other.id],
        ),
      );
      return [
        option.id,
        option.values
          .map((value) => value.id)
          .filter((id) => compatible.some((row) => row[option.id] === id)),
      ];
    }),
  );
};

/** La variante visible de la combinación completa, o `null` si falta una opción o no existe. */
export const findChosenVariant = <T extends VariantRef>(
  options: readonly ProductGroupOption[],
  variants: readonly T[],
  chosen: Chosen,
): T | null => {
  if (options.some((option) => !chosen[option.id])) return null;
  return (
    variants.find((variant) => {
      if (variant.hidden) return false;
      const row = valuesByOption(options, variant);
      return !!row && options.every((o) => row[o.id] === chosen[o.id]);
    }) ?? null
  );
};
