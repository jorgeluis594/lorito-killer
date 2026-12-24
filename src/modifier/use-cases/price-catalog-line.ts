import { Prisma } from "@prisma/client";
import { modifiersKey } from "@/modifier/modifiers-key";
import type {
  ModifierOptionView,
  ModifierSelectionInput,
  SaleModifier,
} from "@/modifier/types";
import type { OrderItemModifierSnapshot } from "@/order/types";
import type { successResponse } from "@/lib/types";

export const MAX_OPTION_QUANTITY = 10;

export type CatalogLineRejection = Readonly<{
  reason:
    | "option_unavailable"
    | "modifier_unavailable"
    | "option_required"
    | "min_not_met"
    | "max_exceeded"
    | "quantity_exceeded"
    | "option_not_applicable"
    | "negative_price";
  message: string;
}>;

export type CatalogPricedLine = Readonly<{
  basePrice: number;
  productPrice: number;
  modifiersKey: string;
  modifiers: OrderItemModifierSnapshot[];
}>;

export type CatalogLineResult =
  | successResponse<CatalogPricedLine>
  | ({ success: false } & CatalogLineRejection);

type Input = {
  product: { id: string; name: string; price: Prisma.Decimal };
  selections: ReadonlyArray<ModifierSelectionInput>;
  catalog: ReadonlyArray<SaleModifier>;
};

type Chosen = {
  modifier: SaleModifier;
  option: ModifierOptionView;
  quantity: number;
};

const reject = (
  reason: CatalogLineRejection["reason"],
  message: string,
): CatalogLineResult => ({ success: false, reason, message });

const optionsText = (count: number) =>
  `${count} ${count === 1 ? "opción" : "opciones"}`;

const unavailableModifier = (name?: string) =>
  reject(
    "modifier_unavailable",
    name
      ? `El modificador «${name}» ya no está disponible. Edita la línea`
      : "Un modificador ya no está disponible. Edita la línea",
  );

const unavailableOption = (name?: string) =>
  reject(
    "option_unavailable",
    name
      ? `La opción «${name}» ya no está disponible. Edita la línea`
      : "Una opción ya no está disponible. Edita la línea",
  );

/**
 * Precio `CATALOG` de una línea: valida lo elegido contra el catálogo del
 * producto y suma `cost × quantity` al precio base. Pura: no lee la base ni
 * confía en ningún importe del cliente. El precio es por unidad de venta; en un
 * producto por peso el costo se suma al precio por kilo.
 */
export function priceCatalogLine({
  product,
  selections,
  catalog,
}: Input): CatalogLineResult {
  const assigned = catalog.filter(
    (modifier) => modifier.productId === product.id,
  );

  // La misma opción repetida suma sus cantidades: una opción, una elección.
  const merged = new Map<string, ModifierSelectionInput>();
  for (const selection of selections) {
    const key = `${selection.modifierId}\u0000${selection.optionId ?? ""}`;
    const previous = merged.get(key);
    merged.set(
      key,
      previous
        ? { ...previous, quantity: previous.quantity + selection.quantity }
        : selection,
    );
  }

  const chosen: Chosen[] = [];
  for (const selection of merged.values()) {
    const modifier = assigned.find((m) => m.id === selection.modifierId);
    if (!modifier || !modifier.active) {
      return unavailableModifier(
        modifier?.name ??
          catalog.find((m) => m.id === selection.modifierId)?.name,
      );
    }

    const implicit = modifier.options.find((o) => o.implicit && o.active);
    let option: ModifierOptionView | undefined;
    if (implicit) {
      if (selection.optionId && selection.optionId !== implicit.id) {
        return reject("option_not_applicable", "Edita la línea");
      }
      option = implicit;
    } else {
      if (!selection.optionId) {
        return reject(
          "option_required",
          `Elige ${optionsText(Math.max(modifier.minSelect, 1))} en «${modifier.name}»`,
        );
      }
      option = modifier.options.find(
        (o) => o.id === selection.optionId && !o.implicit,
      );
      if (!option || !option.active) {
        const known =
          option ??
          catalog
            .flatMap((m) => m.options)
            .find((o) => o.id === selection.optionId);
        return unavailableOption(known?.name);
      }
    }

    if (
      !Number.isInteger(selection.quantity) ||
      selection.quantity < 1 ||
      selection.quantity > MAX_OPTION_QUANTITY
    ) {
      return reject(
        "quantity_exceeded",
        selection.quantity > MAX_OPTION_QUANTITY
          ? `«${modifier.name}» admite como máximo ${MAX_OPTION_QUANTITY} por opción`
          : `La cantidad de «${modifier.name}» debe ser un entero entre 1 y ${MAX_OPTION_QUANTITY}`,
      );
    }

    chosen.push({ modifier, option, quantity: selection.quantity });
  }

  for (const modifier of assigned.filter((m) => m.active)) {
    const distinct = chosen.filter((c) => c.modifier.id === modifier.id).length;
    if (distinct < modifier.minSelect) {
      return reject(
        "min_not_met",
        `Elige ${optionsText(modifier.minSelect)} en «${modifier.name}»`,
      );
    }
    if (modifier.maxSelect !== null && distinct > modifier.maxSelect) {
      return reject(
        "max_exceeded",
        `«${modifier.name}» admite como máximo ${optionsText(modifier.maxSelect)}`,
      );
    }
  }

  // Orden de la ficha: modificador y, dentro de él, opción.
  const position = (modifier: SaleModifier) => assigned.indexOf(modifier);
  chosen.sort(
    (a, b) =>
      a.modifier.sortOrder - b.modifier.sortOrder ||
      position(a.modifier) - position(b.modifier) ||
      a.option.sortOrder - b.option.sortOrder,
  );

  const basePrice = product.price;
  const productPrice = chosen.reduce(
    (total, c) => total.plus(c.option.cost.mul(c.quantity)),
    basePrice,
  );
  if (productPrice.isNegative()) {
    return reject(
      "negative_price",
      `El precio de ${product.name} no puede quedar negativo con estos modificadores`,
    );
  }

  const modifiers: OrderItemModifierSnapshot[] = chosen.map((c, index) => ({
    modifierId: c.modifier.id,
    optionId: c.option.id,
    modifierName: c.modifier.name,
    optionName: c.option.implicit ? null : c.option.name,
    quantity: c.quantity,
    cost: c.option.cost.toNumber(),
    modifierExternalRef: c.modifier.externalRef,
    optionExternalRef: c.option.externalRef,
    sortOrder: index,
  }));

  return {
    success: true,
    data: {
      basePrice: basePrice.toNumber(),
      productPrice: productPrice.toNumber(),
      modifiersKey: modifiersKey(
        chosen.map((c) => ({ optionId: c.option.id, quantity: c.quantity })),
      ),
      modifiers,
    },
  };
}
